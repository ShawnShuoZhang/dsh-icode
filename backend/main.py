"""Private DSH Web transport to iCode's in-process Python API."""
import asyncio
import json
import os
from pathlib import Path
import sys
from types import SimpleNamespace
from uuid import uuid4

import i18n

_PREFLIGHT_REPORT = None


def _emit_line(out, msg):
    out.write((json.dumps(msg, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
               + "\n").encode("utf-8", "replace"))
    out.flush()


def _serve_preflight_failure(report):
    """Answer the Worker protocol readably without importing native modules.

    Runs before bootstrap_runtime/install_log_handler and before any iCode
    state/log path can be touched. No data directory or log handler is opened.
    """
    message = report.get("message") or "当前 iCode 的私有 API 契约不满足，已停用 iCode 后端。"
    out = sys.stdout.buffer
    for raw in sys.stdin.buffer:
        try:
            msg = json.loads(raw.decode("utf-8"))
        except Exception:
            continue
        kind, ident = msg.get("kind"), msg.get("id")
        msg_locale = i18n.normalize_locale(i18n.explicit_locale(msg, msg.get("args"))) or "zh-Hans"
        localized_report = i18n.localized_report(report, msg_locale)
        localized_message = i18n.translate(message, msg_locale)
        if kind == "call":
            if msg.get("method") == "backend/info":
                _emit_line(out, {"kind": "reply", "id": ident, "result": {
                    "version": report.get("installedVersion", ""), "models": 0, "sandbox": None,
                    "compatibility": localized_report, "tools": []}})
            else:
                _emit_line(out, {"kind": "reply", "id": ident, "error": localized_message})
        elif kind == "open":
            _emit_line(out, {"kind": "end", "id": ident, "error": localized_message})


if __name__ == "__main__":
    # W2-R-04: first decide support from lightweight metadata only. A future or
    # unknown version is refused before even importing the native guard.
    import compat
    _version_gate = compat.preflight(evaluate_supported=False)
    if not _version_gate.get("ok"):
        _serve_preflight_failure(_version_gate)
        raise SystemExit(0)

from chrys.foundation import guard

if __name__ == "__main__":
    # This process is the native agent host. Apply the same startup decision
    # as iCode BEFORE the supported-version API drift probe imports native
    # service modules, and before bootstrap/log/task creation.
    guard.install_at_startup([])
    _preflight = compat.preflight()
    if not _preflight.get("ok"):
        _serve_preflight_failure(_preflight)
        raise SystemExit(0)
    _PREFLIGHT_REPORT = _preflight

from chrys import __version__ as icode_version
from chrys.foundation.config.settings_store import load_settings
from chrys.orchestration.startup import bootstrap_runtime
from chrys.service.profiles.agents.registration import ACP_SUB_AGENT_DEPTH_LIMIT
from chrys.service.profiles.agents.registry import AgentProfileRegistry, resolve_launch_profile
from chrys.service.profiles.models.registry import ModelProfileRegistry
from chrys.service.profiles.models.resolver import resolve_active_profile
from chrys.service.profiles.models.schema import is_model_profile_selectable
from chrys.service.state.store import JsonFileStateStore

import compat
from engine import Chat
from activity import follow_job
from commands import command_rpc
import reports
import references
import support
from feedback import feedback
from tools_bridge import ToolBridge, public_name
from workspaces import Workspaces, recent_directories
from flows import Flows
from configuration import Configuration
from resources import resource_rpc
from management import Management
from migration import Migration
from native_bridge import NativeBridge
from search import search_stream, fold_page


def unique_id():
    return "icode-" + str(uuid4())


class Backend:
    def __init__(self, send, compat_report=None):
        self.send = send
        self.chats = {}
        self.streams = {}
        self.draft_editors = None
        self.answered_events = {}
        self.ops = set()
        self.tools = ToolBridge(send)
        self.tool_status = {}
        self.store = JsonFileStateStore()
        self.spaces = Workspaces(self.store, self.chats, self.publish)
        self.flows = Flows(self)
        self.config = Configuration(self)
        self.management = Management(self)
        self.migration = Migration(self)
        self.native_bridge = NativeBridge(self)
        self.history_writer = support.PromptHistoryWriter()
        self.instance_id = uuid4().hex
        self.creation = asyncio.Lock()
        self.models, self.agents, self.default_model, self.default_agent = {}, {}, "", ""
        # Probe the installed private iCode API once, before any user command.
        # A drifted or future iCode stays isolated: no writes, readable reason.
        self.compat = compat_report if compat_report is not None else compat.evaluate()

    def debug(self, *args):
        if os.getenv("DSH_ICODE_DEBUG") == "1":
            print(*args, file=sys.stderr, flush=True)

    async def load(self, loaded):
        if not self.compat["ok"]:
            self.debug("iCode compatibility gate closed:", self.compat["message"][:200])
            return
        await self.reload_catalogs(loaded)
        await self.refresh()

    async def reload_catalogs(self, loaded=None):
        loaded = loaded or load_settings(workdir=Path.cwd())
        ar, mr = AgentProfileRegistry(), ModelProfileRegistry()
        ar.load_all()
        mr.load_all()
        self.model_registry = mr
        self.agents = {a.name: a for a in ar.list_profiles() if not a.acp}
        self.save_history = loaded.settings.prompt_history_enabled
        self.settings = loaded.settings
        self.models = {m.id: m for m in mr.list_profiles() if is_model_profile_selectable(m)}
        agent = resolve_launch_profile(ar, loaded.settings.default_agent)
        self.default_agent = agent.name if agent and agent.name in self.agents else next(iter(self.agents), "Code")
        try:
            self.default_model = resolve_active_profile(mr, loaded.settings).id
        except (KeyError, ValueError, RuntimeError):
            self.default_model = next(iter(self.models), "")
        if self.default_model not in self.models:
            self.default_model = next(iter(self.models), "")

    async def refresh(self):
        """Reconcile disk-owned entries, preserving the in-flight hosts and UI drafts."""
        async with self.creation:
            await self.spaces.refresh()
            metadata = await self.store.list_sessions(kind="chat")
            stored = {m.session_id for m in metadata}
            known = {c.native_id: c for c in self.chats.values() if c.native_id}
            for meta in metadata:
                chat = known.get(meta.session_id)
                if chat and (chat.host or chat.running or chat.lock.locked() or chat.initializing.locked()):
                    continue
                sid = chat.id if chat else self.spaces.aliases.get(meta.session_id, "icode-" + meta.session_id)
                self.spaces.assign(meta, sid)
                if chat and chat.updated == int(meta.updated_at.timestamp()*1000):
                    continue
                path = meta.primary_cwd or str(Path.cwd())
                model = meta.model_profile_id if meta.model_profile_id in self.models else self.default_model
                previous = chat
                chat = Chat(self, sid, path, model, meta.agent_profile or self.default_agent, meta)
                binding = self.native_bridge.bindings.get(sid)
                if isinstance(binding, dict) and binding.get("mode") in ("manual", "auto", "bypass"):
                    chat.mode = binding["mode"]
                if previous:
                    # Attachments belong to this Web draft, including while a
                    # separate iCode process writes to the same native chat.
                    chat.media, chat.seen = previous.media, previous.seen
                self.chats[sid] = chat
                # An already open reader of an externally updated conversation
                # needs the native transcript, not an increment on a stale log.
                if ("session/follow", sid) in self.streams.values():
                    await chat.history()
                    chat.replace_history()
                else:
                    if previous and previous.loaded:
                        chat.emit("$events", {"type": "emit", "event": "icode/history-reset", "args": [sid]})
                    chat.notify("added", chat.summary())
            for native_id, chat in known.items():
                if (native_id not in stored and not chat.host and not chat.running
                        and not chat.lock.locked() and not chat.initializing.locked()):
                    del self.chats[chat.id]
                    self.spaces.mapping.pop(chat.id, None)
                    chat.notify("removed", chat.id)
            self.spaces.replace()
            return {m.session_id: m for m in metadata}

    async def refresh_backend(self):
        before = self.models, self.agents, self.default_model, self.default_agent
        await self.reload_catalogs()
        if before != (self.models, self.agents, self.default_model, self.default_agent):
            self.catalog_changed()
            self.profiles_changed()
            for chat in self.chats.values():
                if not chat.lock.locked():
                    chat.refresh_choices()
        await self.refresh()

    def model_options(self, *, vision=False):
        """Return display metadata only. Profile ids remain the selection values."""
        return [{"id": m.id, "name": m.name or m.model_id or m.id, "model": m.model_id}
                for m in self.models.values() if not vision or m.vision]

    def models_catalog(self):
        rows = [{"id": m["id"], "name": m["name"], "description": m["model"]} for m in self.model_options()]
        return {"default": {"provider": "icode", "model": self.default_model},
                "routableProviders": ["icode"] if rows else [],
                "groups": [{"id": "icode", "name": "iCode", "models": rows}] if rows else [],
                "failures": [], "auxiliarySlots": []}

    def presets(self):
        return [{"id": p.name, "name": p.display_name or p.name, "order": i,
                 "isDefault": p.name == self.default_agent, "description": p.description}
                for i, p in enumerate(self.agents.values())]

    @property
    def new_chat_mode(self):
        # Never silently transfer an existing terminal bypass to new Web
        # tools. Follow exactly the default last confirmed for this view.
        mode = self.settings.default_approval_mode
        return mode if self.spaces.state.get("confirmedApprovalMode") == mode else "manual"

    def publish(self, method, value, session=None):
        for stream_id, (endpoint, sid) in list(self.streams.items()):
            if endpoint == method and (sid is None or sid == session):
                self.send(kind="data", id=stream_id, value=value)

    def catalog_changed(self):
        self.flows.invalidate()
        for name in ("commands/change", "plugin-manager/changed"):
            self.publish("$events", {"type": "emit", "event": name, "args": []})

    def alert(self, host, name, **target):
        settings = host.engine.settings_handle.settings if host else self.settings
        if not settings.notifications_enabled or not getattr(settings, "notifications_event_" + name):
            return
        info = {"type": name, "sound": settings.notifications_sound, "popup": settings.notifications_desktop,
                "suppress": settings.notifications_suppress_when_focused, **target}
        if info["sound"] or info["popup"]:
            self.publish("$events", {"type": "emit", "event": "icode/notification", "args": [info]})

    def profiles_changed(self):
        self.publish("$events", {"type": "emit", "event": "llm/models-updated", "args": []})
        self.publish("$events", {"type": "emit", "event": "icode/models-updated", "args": []})
        self.publish("$events", {"type": "emit", "event": "settings/document-updated",
                                 "args": ["agent-preset-registry"]})

    def chat(self, sid):
        if sid not in self.chats:
            raise ValueError("找不到 iCode 会话，请刷新页面")
        return self.chats[sid]

    async def resolve_chat(self, sid):
        if sid in self.chats:
            return self.chats[sid]
        chat = await self.native_bridge.resolve_chat(sid)
        if chat is not None:
            return chat
        raise ValueError("找不到 iCode 会话，请刷新页面")

    async def resolve_chat_or_global(self, req):
        sid = str(req.get("sessionId") or "").strip() if isinstance(req, dict) else ""
        chats = getattr(self, "chats", None)
        if sid and isinstance(chats, dict) and sid in chats:
            return chats[sid]
        nb = getattr(self, "native_bridge", None)
        if sid and nb is not None:
            chat = await nb.resolve_chat(sid)
            if chat is not None:
                return chat
        raw_cwd = req.get("cwd") if isinstance(req, dict) else None
        cwd = raw_cwd if isinstance(raw_cwd, str) and raw_cwd and Path(raw_cwd).is_dir() else str(Path.cwd())
        return SimpleNamespace(
            id=sid or "__global__",
            native_id=None,
            cwd=cwd,
            preset=getattr(self, "default_agent", "Code"),
            model=getattr(self, "default_model", ""),
            mode=getattr(self, "new_chat_mode", "manual"),
            host=None,
            app=self,
            hooks=[],
            pending={},
            running=False,
            tokens={},
            pressure={},
        )

    async def open(self, stream_id, method, args):
        req = args.get("request", args)
        if not self.compat["ok"]:
            raise compat.IncompatibleIcode(self.compat["message"])
        if method == "bridge/turn":
            return await self.native_bridge.open_turn(stream_id, args)
        if method == "bridge/llm-stream":
            return await self.native_bridge.open_llm_stream(stream_id, args)
        sid = None
        if method == "session/follow":
            sid = req["address"]["sessionId"]
            chat = await self.resolve_chat(sid)
            await chat.history()
            frame = chat.snapshot(req)
        elif method == "$events":
            frame = {"type": "ready", "clientId": stream_id, "host": {"home": str(Path.home())}}
        elif method == "workspace/follow":
            frame = {"type": "baseline", "value": self.spaces.baseline()}
        elif method == "session/control":
            frame = {"type": "baseline", "value": {"projections": {
                c.id: c.projections() for c in self.chats.values() if c.loaded}}}
        elif method == "sessionStatus/follow":
            frame = {"type": "baseline", "items": [c.read_state for c in self.chats.values()
                                                  if c.read_state["completedTurn"] or c.read_state["manualUnread"]]}
        elif method == "job/list":
            sid = req["sessionId"]
            frame = (await self.resolve_chat(sid)).job_rows()
        elif method == "job/follow":
            return await follow_job(self, stream_id, await self.resolve_chat(req["sessionId"]), req)
        elif method == "session/searchStream":
            return await search_stream(self, stream_id, req)
        else:
            raise ValueError("iCode 未提供此事件源：" + method)
        if stream_id not in self.streams:
            return
        self.streams[stream_id] = (method, sid)
        self.send(kind="data", id=stream_id, value=frame)
        if method == "$events":
            for flow in self.flows.live.values():
                if flow.active:
                    self.send(kind="data", id=stream_id, value={"type": "emit",
                              "event": "icode/workflow", "args": [flow.brief()]})
            for chat in self.chats.values():
                if chat.running:
                    self.send(kind="data", id=stream_id, value={"type": "emit",
                              "event": "api-session/status", "args": [chat.id, True]})
                for key in chat.pending:
                    self.send(kind="data", id=stream_id, value=chat.question_frame(key))
                if chat.pending:
                    self.send(kind="data", id=stream_id, value=chat.pending_frame())

    async def create(self, req):
        async with self.creation:
            wid, path = self.spaces.choose(req)
            chat = self.chats.get(req.get("sessionId"))
            def reusable(c):
                return (c.blank and not c.running and not c.lock.locked() and not c.initializing.locked()
                        and not c.host and self.spaces.mapping.get(c.id) == wid and c.id not in self.spaces.archived)
            if not chat or not reusable(chat):
                chat = next((c for c in self.chats.values() if reusable(c)), None)
            preset = req.get("agentPreset", self.default_agent)
            if preset not in self.agents:
                raise ValueError("未知 iCode Agent")
            if not chat:
                sid = unique_id()
                chat = self.chats[sid] = Chat(self, sid, path, self.default_model, preset)
                chat.mode = self.new_chat_mode
                self.spaces.mapping[sid] = wid
                chat.event("model/selection", chat.selection)
            if "agentPreset" in req:
                chat.sync_choices(preset=preset)
            chat.notify("added", chat.summary())
            self.spaces.update(wid)
            return {"sessionId": chat.id, "agentPreset": chat.preset}

    async def command(self, method, args, tools):
        req = args.get("request", args) if isinstance(args, dict) else {}
        if req is None:
            req = {}
        i18n.ensure_locale(args=args, persisted=getattr(self, "settings", None).locale if getattr(self, "settings", None) is not None else None)
        if method != "backend/info" and not self.compat["ok"]:
            raise compat.IncompatibleIcode(i18n.translate(self.compat["message"]))
        if method.startswith("bridge/"):
            return await self.native_bridge.command(method.split("/", 1)[1], req, tools)
        if isinstance(req, dict):
            addr = req.get("address")
            bound_sid = (req.get("sessionId") or req.get("agentId")
                         or (addr.get("sessionId") if isinstance(addr, dict) else None)
                         or (args.get("agentId") if isinstance(args, dict) else None)
                         or (args.get("sessionId") if isinstance(args, dict) else None))
            if (isinstance(bound_sid, str) and bound_sid and bound_sid not in self.chats
                    and self.native_bridge.has_chat_binding(bound_sid)):
                await self.native_bridge.resolve_chat(bound_sid)
        if method.startswith("workflow/"):
            return await self.flows.command(method.split("/")[1], req, tools)
        if method.startswith("config/"):
            result = await self.config.command(method.split("/")[1], req)
            if method in ("config/saveProfile", "config/removeProfile", "config/saveSettings", "config/mcpImport"):
                self.catalog_changed()
                self.profiles_changed()
            return result
        if method.startswith("resource/"):
            result = await resource_rpc(self, method.split("/")[1], req)
            if method in ("resource/save", "resource/delete"):
                self.catalog_changed()
            return result
        if method.startswith("manage/"):
            return await self.management.command(method.split("/")[1], req)
        if method in ("commands/list", "commands/execute", "skills/list", "icode/manual"):
            return await command_rpc(self, method, args, tools)
        if method == "icode/usage":
            return await asyncio.to_thread(reports.usage, self, req)
        if method == "icode/guide":
            return await asyncio.to_thread(support.guide, req)
        if method == "icode/taskText":
            return await asyncio.to_thread(support.task_text, req)
        if method == "icode/editor":
            if self.draft_editors is None:
                from draft_keys import DraftEditors
                self.draft_editors = DraftEditors()
            return self.draft_editors.handle(self.chat(req["sessionId"]), req)
        if method == "icode/diagram":
            if "source" in req:
                return await asyncio.to_thread(support.diagram, req["source"])
            chat = self.chat(req["sessionId"])
            await chat.history()
            return support.mermaid_sources(chat)
        if method == "icode/history":
            await self.history_writer.flush()
            return await asyncio.to_thread(support.history, req)
        if method == "icode/logs":
            return await asyncio.to_thread(support.logs, req)
        if method == "icode/migration":
            return await self.migration.command(req)
        if method == "icode/defaultApproval":
            current = self.settings.default_approval_mode
            if "mode" in req:
                if req.get("confirm") is not True or req["mode"] not in ("manual", current):
                    raise ValueError("请核对 iCode 默认审批模式后再确认。")
                self.spaces.state["confirmedApprovalMode"] = req["mode"]
                self.spaces.save()
            return {"configured": current, "newChat": self.new_chat_mode}
        if method == "icode/buddy":
            return await reports.interact_buddy(self, req)
        if method == "icode/trace":
            return await reports.trace(self.store, self.chat(req["sessionId"]).native_id, req)
        if method == "icode/runtime":
            chat = self.chat(req["sessionId"])
            async with chat.lock:
                return await reports.runtime(chat, tools)
        if method == "icode/chats":
            stored = await self.refresh()
            return sorted([{"id": c.id, "nativeId": c.native_id, "cwd": c.cwd, "title": c.title,
                            "updated": c.updated, "agent": c.preset, "running": c.running,
                            "turns": getattr(stored.get(c.native_id), "turn_count", 0),
                            "bytes": getattr(stored.get(c.native_id), "size_bytes", 0),
                            "model": getattr(stored.get(c.native_id), "model_id", "") or c.model,
                            "attached": c.host is not None,
                            "archived": c.id in self.spaces.archived, "workspaceId": self.spaces.mapping[c.id]}
                           for c in self.chats.values()], key=lambda c: -c["updated"])
        if method == "backend/refresh":
            return await self.refresh_backend()
        if method == "backend/info":
            if req.get("refresh") and self.compat["ok"]:
                await self.refresh_backend()
            return {"version": icode_version, "models": len(self.models), "sandbox": guard.status_report(),
                    "compatibility": i18n.localized_report(self.compat),
                    "locale": i18n.current_locale(),
                    "warnings": [i18n.translate(self.spaces.recovery)] if self.spaces.recovery else [],
                    "tools": [{"name": public_name(t["name"]), "original": t["name"],
                               "description": t["description"]} for t in tools]}
        if method == "models/catalog":
            return self.models_catalog()
        if method == "agentPresets/list":
            return {"presets": self.presets()}
        if method == "icode/picker":
            chat = self.chat(req["sessionId"])
            if chat.running:
                return {"items": []}
            if req["agents"]:
                return {"current": chat.preset, "items": self.presets()}
            return {"current": chat.model, "items": [m for group in self.models_catalog()["groups"]
                                                      for m in group["models"]]}
        if method == "agentPresets/select":
            chat = self.chat(args["agentId"])
            async with chat.lock:
                return await chat.switch_agent(args["agentPreset"])
        if method == "permissionPresets/catalog":
            options = [{"value": "icode-manual", "name": i18n.translate("iCode 手动审批")},
                       {"value": "icode-auto", "name": i18n.translate("iCode 自动审核"), "description": i18n.translate("由 iCode 评估工具请求")},
                       {"value": "icode-bypass", "name": i18n.translate("iCode 跳过审批"), "description": i18n.translate("允许工具直接执行")}]
            return {"options": options, "defaultOptions": options, "defaultPreset": "icode-"+self.new_chat_mode}
        if method == "permissionPresets/set":
            # Accept both the real DSH payload (args are the request) and the
            # nested {request:{...}} transport form used by the worker tests.
            chat = self.chat(req.get("agentId") or req.get("sessionId"))
            async with chat.lock:
                return await chat.set_mode({"danger-full-access":"bypass", "icode-manual":"manual",
                                            "auto":"auto", "icode-auto":"auto", "icode-bypass":"bypass"
                                            }.get(req.get("value") or req.get("preset")))
        if method == "session/list":
            return {"items": [c.summary() for c in self.chats.values()]}
        if method.startswith("messageFeedback/"):
            chat = self.chat(req["sessionId"])
            await chat.history()
            return feedback(chat, method.split("/")[1], req)
        if method == "sessionReferenceResolver/candidates":
            return references.candidates(self, self.chat(req["agentId"]), req.get("query", ""))
        if method == "pluginManager/listBundles":
            return await references.bundles(self, self.chat(req["sessionId"]))
        if method == "sessionStatus/mark":
            return self.chat(req["sessionId"]).mark_read(req["action"])
        if method == "job/kill":
            chat = self.chat(req["sessionId"])
            if not chat.jobs.get(req["jobId"]) or not chat.jobs[req["jobId"]].running:
                return {"outcome": "already-finished"}
            await chat.control_action({"action": "stopJob", "id": req["jobId"]})
            return {"outcome": "requested"}
        if method == "session/create":
            return await self.create(req)
        if method in ("fileUploads/upload", "session/upload", "session/uploadFile"):
            chat = self.chat(args.get("agentId") or req.get("sessionId") or args.get("sessionId"))
            async with chat.lock:
                return await asyncio.to_thread(chat.media.stage, req)
        if method == "session/attachment":
            chat = self.chat(req["sessionId"])
            await chat.history()
            return await asyncio.to_thread(chat.media.read, req["attachment"])
        if method == "workspace/recentDirectories":
            return await recent_directories(self)
        if method.startswith("workspace/"):
            async with self.creation:
                return await self.spaces.command(method.split("/")[1], req)
        if method == "$events/result":
            if self.streams.get(args.get("clientId")) != ("$events", None):
                raise ValueError("iCode 交互请求已过期")
            target = None
            for chat in self.chats.values():
                if args.get("eventId") in chat.pending:
                    target = chat
                    break
            if target is None:
                # A late answer after cancellation is a harmless no-op for the
                # old shell protocol; an already accepted interaction must not
                # be answered twice.
                if args.get("eventId") in self.answered_events:
                    raise ValueError("当前请求已过期或已由其他窗口处理")
                return None
            for key in ("sessionId", "chatId", "agentId"):
                wanted = args.get(key)
                if wanted and wanted != target.id:
                    raise ValueError("不能回答其他 iCode 会话的待处理请求。")
            await target.answer(args.get("eventId"), args.get("outcome"))
            event_id = args.get("eventId")
            self.answered_events.pop(event_id, None)
            self.answered_events[event_id] = True
            while len(self.answered_events) > 2048:
                self.answered_events.pop(next(iter(self.answered_events)))
            return None
        if method.startswith("session/"):
            sid = req.get("sessionId") or req.get("address", {}).get("sessionId")
            # A header can still be mounted while DSH processes a removal, or a
            # global panel (Hooks / Hook Log / Debug) may open from a DSH/welcome session.
            if method in ("session/header", "session/sidebar") and (not sid or sid not in self.chats):
                return {"missing": True}
            if method == "session/hookLog" and (not sid or sid not in self.chats):
                if req.get("runId"):
                    raise ValueError("此 Hook 的记录已过期")
                return {"records": [], "dropped": 0}
            if method == "session/tools" and (not sid or sid not in self.chats):
                key_id = sid or "__global__"
                if req.get("save"):
                    require_confirm(req)
                    names = {t["name"] for t in tools}
                    allow = names if req.get("all") is True else set(req.get("main", []))
                    if not allow <= names:
                        raise ValueError("工具列表已变化，请刷新后再选择。")
                    if req.get("all") is True:
                        self.spaces.tool_filters.pop(key_id, None)
                    else:
                        self.spaces.tool_filters[key_id] = sorted(allow)
                    self.spaces.save()
                enabled = self.spaces.tool_filters.get(key_id)
                active = {t["name"] for t in tools} if enabled is None else set(enabled)
                return {
                    "all": key_id not in self.spaces.tool_filters,
                    "items": [
                        {
                            "key": t["name"],
                            "name": t["name"],
                            "description": t.get("description", ""),
                            "main": t["name"] in active,
                            "children": False,
                        }
                        for t in tools
                    ],
                }
            chat = self.chat(sid)
            if ((method in ("session/prompt", "session/retry", "session/fork", "session/connect")
                 or method == "session/side" and req.get("question"))
                    and chat.native_id and not chat.host and not chat.running):
                # Another client may have written new turns between release
                # and the next request, even without a browser tab switch.
                await self.refresh()
                chat = self.chat(sid)
            if method == "session/roots":
                workspace = self.spaces.native.get(self.spaces.mapping.get(sid))
                if workspace and workspace.primary_cwd == chat.cwd:
                    return [path for path in workspace.roots if Path(path).is_dir()]
                return [chat.cwd]
            if method == "session/branch":
                return await asyncio.to_thread(support.branch, chat.cwd)
            if method == "session/header":
                info = await asyncio.to_thread(support.branch, chat.cwd)
                sandbox = guard.status_report()
                return {"branch": info["branch"], "toolCount": chat.native_tool_count if chat.host else None,
                        "hookCount": len(chat.hooks), "sandbox": sandbox["state"],
                        "sandboxRequested": sandbox["requested"]}
            if method == "session/filterFinished":
                return chat.filter_finished(req)
            if method == "session/sidebar":
                await chat.history()
                return chat.sidebar(req["tab"], full=req.get("full") is True)
            if method == "session/referencePreview":
                return await references.collect(chat, req["mention"])
            if method == "session/prompt":
                async with chat.lock:
                    return await chat.submit(req, tools)
            if method == "session/selectModel" and req["provider"] == "icode":
                async with chat.lock:
                    return await chat.select(req["model"])
            if method == "session/updateQueue":
                return await chat.update_queue(req)
            if method == "session/resumeQueue":
                return chat.resume_queue()
            if method == "session/monitor":
                await chat.history()
                return chat.monitor()
            if method in ("session/requests", "session/preview", "session/respond"):
                return await chat.interactions(method.split("/")[1], req)
            if method == "session/jobLog":
                return await asyncio.to_thread(chat.job_log, req)
            if method == "session/hookLog":
                return chat.hook_log(req)
            if method == "session/side":
                async with chat.lock:
                    return await chat.side(req)
            if method == "session/inject":
                return await chat.inject(req["text"], req.get("steer", False))
            if method == "session/controlAction":
                return await chat.control_action(req)
            if method == "session/cancel":
                return await chat.cancel()
            if method == "session/projections":
                await chat.history()
                return {"kind": "sequenced", **chat.projections()}
            if method == "session/events":
                await chat.history()
                return chat.page(req)
            if method == "session/folds":
                saved = await self.store.load_session_transcript(chat.native_id, include_folds=True) if chat.native_id else None
                return await asyncio.to_thread(fold_page, saved.folds if saved else [], req)
            if method == "session/export":
                await chat.history()
                return await asyncio.to_thread(reports.conversation_export, reports.export_snapshot(chat),
                                               req.get("zip") is True)
            if method == "session/rename":
                return await chat.rename(req["title"])
            if method == "session/fork":
                # fork() owns its chat.lock scope so it can release it before
                # refreshing/creating (avoids lock-order inversion with
                # workspace edits that hold the creation lock while waiting
                # for chat.lock).
                return await chat.fork(req)
            async with chat.lock:
                result = await chat.session_action(method.split("/")[1], req, tools)
                if method == "session/delete" and sid in self.native_bridge.bindings:
                    self.native_bridge.bindings.pop(sid, None)
                    self.spaces.save()
                return result
        # No DSH account, credential management, computer control or scheduled
        # tasks are delegated through iCode. These describe unavailable features.
        optional = {
            "llm/listProviders": [{"id": "icode", "name": "iCode"}],
            "llm/listConfigurableProviders": [], "credentials/describe": {},
            "dynamicCordisRunner/syncInspectManifest": None, "dynamicCordisRunner/inventory": [],
        }
        if method in optional:
            return optional[method]
        # W2-R-05: these DSH shell surfaces cannot be represented truthfully by
        # iCode. Never return fake []/false/{} success to a direct owner RPC.
        dsh_only = {
            "schedule/catalog": "计划任务",
            "desktopFiles/canOpen": "Desktop 文件能力", "desktopFiles/applications": "Desktop 应用列表",
            "cuaAccess/systemInputConfiguration": "CUA 系统输入配置",
            "cuaAccess/animationsAvailable": "CUA 动画能力", "cuaAccess/previewAvailable": "CUA 预览能力",
            "cuaAccess/applications": "CUA 应用列表", "cuaAccess/applicationIcons": "CUA 应用图标",
            "cuaAccess/systemStatus": "CUA 系统状态",
            "deviceHub/reportBrowserDetails": "设备在线状态", "deviceHub/reportRecognition": "设备识别",
        }
        if method in dsh_only:
            raise ValueError(i18n.translate(f"请在 DSH 标签使用{dsh_only[method]}（iCode 标签未提供 {method}；DSH 原标签不受影响）"))
        raise ValueError(i18n.translate("此功能需要切换至 DSH：") + method)

    async def dispatch(self, msg):
        uid, method, args = msg["id"], msg["method"], msg["args"]
        opening = msg["kind"] == "open"
        i18n.set_dispatch_locale(args=args, persisted=getattr(self, "settings", None).locale if getattr(self, "settings", None) is not None else None, top=msg)
        try:
            if opening:
                await self.open(uid, method, args)
            else:
                if isinstance(msg.get("toolStatus"), dict):
                    self.tool_status = msg["toolStatus"]
                value = await self.command(method, args, msg.get("tools", []))
                if isinstance(value, dict) and method in ("session/tools", "icode/runtime", "backend/info"):
                    value.setdefault("bridge", self.tool_status)
                self.send(kind="reply", id=uid, result=value)
        except Exception as exc:
            self.debug("Failure", method, type(exc).__name__, str(exc)[:160])
            self.streams.pop(uid, None)
            self.send(kind="end" if opening else "reply", id=uid, error=i18n.translate(str(exc))[:1000])

    async def serve(self):
        while line := await asyncio.to_thread(sys.stdin.buffer.readline):
            msg = json.loads(line)
            kind = msg["kind"]
            if kind == "close":
                self.streams.pop(msg["id"], None)
                self.native_bridge.on_stream_closed(msg["id"])
            elif kind == "tool-result":
                self.tools.receive(msg)
            elif kind == "bridge-reply":
                task = asyncio.create_task(self.native_bridge.handle_reply(msg))
                self.ops.add(task)
                task.add_done_callback(self.ops.discard)
            elif kind in ("call", "open"):
                if kind == "open":
                    self.streams[msg["id"]] = ("", None)
                task = asyncio.create_task(self.dispatch(msg))
                self.ops.add(task)
                task.add_done_callback(self.ops.discard)
        self.streams.clear()
        if self.ops:
            # Let local writes settle. An RPC still awaiting a decision
            # from a disconnected browser must not pin all the session locks.
            _, pending = await asyncio.wait(self.ops, timeout=1.5)
            for operation in pending:
                operation.cancel()
            await asyncio.gather(*pending, return_exceptions=True)
        await self.flows.shutdown()
        await self.management.shutdown()
        await self.migration.shutdown()
        await asyncio.gather(*(c.shutdown() for c in self.chats.values()), return_exceptions=True)
        await self.history_writer.close()


async def main():
    # Keep nested chat and workflow agents on native iCode as well.
    # iCode skips external agent registrations once this limit is reached.
    os.environ["CHRYS_ACP_SUBAGENT_DEPTH"] = str(ACP_SUB_AGENT_DEPTH_LIMIT)
    out = sys.stdout.buffer
    sys.stdout = sys.stderr

    def send(**msg):
        out.write((json.dumps(msg, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
                   + "\n").encode("utf-8", "replace"))
        out.flush()

    report = _PREFLIGHT_REPORT if _PREFLIGHT_REPORT is not None else compat.preflight()
    if not report.get("ok"):
        _serve_preflight_failure(report)
        return
    boot = bootstrap_runtime(setup_telemetry=False)
    from chrys.app.tui.screens.logs.screen import install_log_handler
    install_log_handler()
    app = Backend(send, report)
    await app.load(boot.loaded)
    await app.serve()


if __name__ == "__main__":
    asyncio.run(main())
