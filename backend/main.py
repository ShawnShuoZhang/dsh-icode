"""Private DSH Web transport to iCode's in-process Python API.

This module acts as the composition root and application facade:
- Startup preflight gate (before touching native iCode state/logs)
- ``Backend`` lifecycle facade (catalogs, session reconciliation, alerts, shutdown)
- Wiring ``JsonLineTransport``, ``StreamHub``, and the declarative ``RpcRouter``
"""
import asyncio
import os
import sys
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import i18n
from helpers import ms_timestamp, safe_err_message
from rpc import JsonLineTransport, RpcContext, StreamHub

_PREFLIGHT_REPORT = None
_BRIDGE_STATUS_METHODS = frozenset({"session/tools", "icode/runtime", "backend/info"})


if __name__ == "__main__":
    # W2-R-04: first decide support from lightweight metadata only. A future or
    # unknown version is refused before even importing the native guard.
    import compat
    _version_gate = compat.preflight(evaluate_supported=False)
    if not _version_gate.get("ok"):
        JsonLineTransport().serve_preflight_failure(_version_gate)
        raise SystemExit(0)

from chrys.foundation import guard  # noqa: E402

if __name__ == "__main__":
    # This process is the native agent host. Apply the same startup decision
    # as iCode BEFORE the supported-version API drift probe imports native
    # service modules, and before bootstrap/log/task creation.
    guard.install_at_startup([])
    _preflight = compat.preflight()
    if not _preflight.get("ok"):
        JsonLineTransport().serve_preflight_failure(_preflight)
        raise SystemExit(0)
    _PREFLIGHT_REPORT = _preflight

import compat  # noqa: E402
import support  # noqa: E402
from chrys import __version__ as icode_version  # noqa: E402
from chrys.foundation.config.settings_store import load_settings  # noqa: E402
from chrys.orchestration.startup import bootstrap_runtime  # noqa: E402
from chrys.service.profiles.agents.registration import ACP_SUB_AGENT_DEPTH_LIMIT  # noqa: E402
from chrys.service.profiles.agents.registry import (  # noqa: E402
    AgentProfileRegistry,
    resolve_launch_profile,
)
from chrys.service.profiles.models.registry import ModelProfileRegistry  # noqa: E402
from chrys.service.profiles.models.resolver import resolve_active_profile  # noqa: E402
from chrys.service.profiles.models.schema import is_model_profile_selectable  # noqa: E402
from chrys.service.state.store import JsonFileStateStore  # noqa: E402
from configuration import Configuration  # noqa: E402
from engine import Chat, is_synthetic_model_id  # noqa: E402
from flows import Flows  # noqa: E402
from management import Management  # noqa: E402
from migration import Migration  # noqa: E402
from native_bridge import NativeBridge  # noqa: E402
from routes import build_router  # noqa: E402
from tools_bridge import ToolBridge  # noqa: E402
from workspaces import Workspaces  # noqa: E402


def unique_id():
    return "icode-" + str(uuid4())


class Backend:
    """Application facade coordinating native iCode services and the RPC router."""

    icode_version = icode_version

    def __init__(self, send, compat_report=None, *, transport=None, router=None):
        self.send = send
        self.transport = transport or JsonLineTransport()
        self.stream_hub = StreamHub(send)
        self.streams = self.stream_hub.active
        self.router = router or build_router()
        self.chats = {}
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
        self.settings = None
        self.save_history = False
        self.model_registry = None
        self.models, self.agents, self.default_model, self.default_agent = {}, {}, "", ""
        # Probe the installed private iCode API once, before any user command.
        # A drifted or future iCode stays isolated: no writes, readable reason.
        self.compat = compat_report if compat_report is not None else compat.evaluate()

    @staticmethod
    def sandbox_status():
        return guard.status_report()

    def _require_compat(self):
        if not self.compat["ok"]:
            raise compat.IncompatibleIcode(i18n.translate(self.compat["message"]))

    def _persisted_locale(self):
        return self.settings.locale if self.settings is not None else None

    def mark_answered(self, event_id):
        if not event_id:
            return
        self.answered_events.pop(event_id, None)
        self.answered_events[event_id] = True
        while len(self.answered_events) > 2048:
            self.answered_events.pop(next(iter(self.answered_events)))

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
        ar = AgentProfileRegistry()
        ar.load_all()
        if self.model_registry is not None:
            mr_view = self.model_registry.reload_base()
            mr_view.load_all()
            self.model_registry.install_reload(mr_view)
            mr = self.model_registry
        else:
            mr = ModelProfileRegistry()
            mr.load_all()
            self.model_registry = mr
        self.agents = {a.name: a for a in ar.list_profiles() if not a.acp}
        self.save_history = loaded.settings.prompt_history_enabled
        self.settings = loaded.settings
        self.models = {m.id: m for m in mr.list_profiles() if is_model_profile_selectable(m)}
        real_models = [mid for mid in self.models if not is_synthetic_model_id(mid)]
        agent = resolve_launch_profile(ar, loaded.settings.default_agent)
        self.default_agent = agent.name if agent and agent.name in self.agents else next(iter(self.agents), "Code")
        try:
            self.default_model = resolve_active_profile(mr, loaded.settings).id
        except (KeyError, ValueError, RuntimeError):
            self.default_model = real_models[0] if real_models else ""
        if self.default_model not in self.models or is_synthetic_model_id(self.default_model):
            self.default_model = real_models[0] if real_models else ""

    @staticmethod
    def _chat_is_busy(chat):
        return bool(chat.host or chat.running or chat.queue or chat.lock.locked() or chat.initializing.locked())

    @staticmethod
    def _copy_web_state(previous, fresh):
        """Preserve Web-owned state across external disk refreshes."""
        for attr in (
            "media", "seen", "seen_order", "mode", "retryable",
            "read_state", "child_tools", "hidden_jobs", "hidden_hooks", "timeline",
        ):
            setattr(fresh, attr, getattr(previous, attr))

    def _prune_deleted_chat(self, native_id, chat):
        self.chats.pop(chat.id, None)
        wid = self.spaces.mapping.pop(chat.id, None)
        self.spaces.aliases.pop(native_id, None)
        self.spaces.feedback.pop(chat.id, None)
        self.spaces.tool_filters.pop(chat.id, None)
        if self.native_bridge is not None:
            self.native_bridge.remove_binding(chat.id)
        for values in (self.spaces.archived, self.spaces.pinned, self.spaces.session_order.get(wid, [])):
            if chat.id in values:
                values.remove(chat.id)
        chat.notify("removed", chat.id)

    async def _reconcile_session_meta(self, meta, known):
        chat = known.get(meta.session_id)
        if chat and self._chat_is_busy(chat):
            return
        sid = chat.id if chat else self.spaces.aliases.get(meta.session_id, "icode-" + meta.session_id)
        existing = chat or self.chats.get(sid)
        if existing and self._chat_is_busy(existing):
            return
        self.spaces.assign(meta, sid)
        if chat and chat.updated == ms_timestamp(meta.updated_at):
            return
        raw_binding = self.native_bridge.bindings.get(sid)
        binding = raw_binding if isinstance(raw_binding, dict) else {}

        raw_cwd = binding.get("cwd")
        if isinstance(raw_cwd, str) and raw_cwd.strip() and Path(raw_cwd).is_dir():
            path = raw_cwd
        else:
            path = meta.primary_cwd or str(Path.cwd())

        raw_model = binding.get("model")
        norm_model = raw_model.strip() if isinstance(raw_model, str) else ""
        if norm_model and norm_model not in self.models:
            norm_model = norm_model.removeprefix("icode/")
        if norm_model in self.models and not is_synthetic_model_id(norm_model):
            model = norm_model
        elif meta.model_profile_id in self.models and not is_synthetic_model_id(meta.model_profile_id):
            model = meta.model_profile_id
        else:
            model = self.default_model

        raw_agent = binding.get("agent")
        if isinstance(raw_agent, str) and raw_agent in self.agents:
            agent = raw_agent
        elif meta.agent_profile and meta.agent_profile in self.agents:
            agent = meta.agent_profile
        else:
            agent = meta.agent_profile or self.default_agent

        previous = existing
        chat = Chat(self, sid, path, model, agent, meta)
        if binding.get("mode") in ("manual", "auto", "bypass"):
            chat.mode = binding["mode"]
        raw_custom_title = binding.get("customTitle")
        if isinstance(raw_custom_title, str) and raw_custom_title.strip():
            chat.custom_title = raw_custom_title.strip()[:140]
            chat.title = chat.custom_title
        if previous:
            self._copy_web_state(previous, chat)
        self.chats[sid] = chat
        # An already open reader of an externally updated conversation
        # needs the native transcript, not an increment on a stale log.
        if self.stream_hub.has_subscriber("session/follow", sid):
            try:
                await chat.history()
                chat.replace_history()
            except (ValueError, OSError) as exc:
                self.debug("refresh history failed", sid, safe_err_message(exc)[:160])
        else:
            if previous and previous.loaded:
                chat.emit("$events", {"type": "emit", "event": "icode/history-reset", "args": [sid]})
            chat.notify("added", chat.summary())

    async def refresh(self):
        """Reconcile disk-owned entries, preserving in-flight hosts and UI drafts."""
        async with self.creation:
            await self.spaces.refresh()
            metadata = await self.store.list_sessions(kind="chat")
            stored = {m.session_id for m in metadata}
            known = {c.native_id: c for c in self.chats.values() if c.native_id}

            for meta in metadata:
                await self._reconcile_session_meta(meta, known)

            removed_any = False
            for native_id, chat in known.items():
                if native_id not in stored and not self._chat_is_busy(chat):
                    self._prune_deleted_chat(native_id, chat)
                    removed_any = True
            if removed_any:
                try:
                    self.spaces.save()
                except (OSError, ValueError) as exc:
                    self.debug("refresh view save failed", safe_err_message(exc)[:160])
            self.spaces.replace()
            return {m.session_id: m for m in metadata}

    async def refresh_backend(self):
        before = (self.models, self.agents, self.default_model, self.default_agent)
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
        return [
            {"id": m.id, "name": m.name or m.model_id or m.id, "model": m.model_id}
            for m in self.models.values()
            if not is_synthetic_model_id(m.id) and (not vision or m.vision)
        ]

    def models_catalog(self):
        rows = [{"id": m["id"], "name": m["name"], "description": m["model"]} for m in self.model_options()]
        return {
            "default": {"provider": "icode", "model": self.default_model},
            "routableProviders": ["icode"] if rows else [],
            "groups": [{"id": "icode", "name": "iCode", "models": rows}] if rows else [],
            "failures": [],
            "auxiliarySlots": [],
        }

    def presets(self):
        return [
            {
                "id": p.name, "name": p.display_name or p.name, "order": i,
                "isDefault": p.name == self.default_agent, "description": p.description,
            }
            for i, p in enumerate(self.agents.values())
        ]

    @property
    def new_chat_mode(self):
        # Never silently transfer an existing terminal bypass to new Web
        # tools. Follow exactly the default last confirmed for this view.
        mode = self.settings.default_approval_mode
        return mode if self.spaces.state.get("confirmedApprovalMode") == mode else "manual"

    def publish(self, method, value, session=None):
        self.stream_hub.publish(method, value, session=session)

    def catalog_changed(self):
        self.flows.invalidate()
        for name in ("commands/change", "plugin-manager/changed"):
            self.stream_hub.emit_event(name, [])

    def alert(self, host, name, **target):
        settings = host.engine.settings_handle.settings if host else self.settings
        if not settings.notifications_enabled or not getattr(settings, "notifications_event_" + name):
            return
        info = {
            "type": name,
            "sound": settings.notifications_sound,
            "popup": settings.notifications_desktop,
            "suppress": settings.notifications_suppress_when_focused,
            **target,
        }
        if info["sound"] or info["popup"]:
            self.stream_hub.emit_event("icode/notification", [info])

    def profiles_changed(self):
        self.stream_hub.emit_event("llm/models-updated", [])
        self.stream_hub.emit_event("icode/models-updated", [])
        self.stream_hub.emit_event("settings/document-updated", ["agent-preset-registry"])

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

    async def resolve_optional_chat(self, req):
        """Return an existing/bound Chat or an ephemeral fallback for global iCode panels."""
        sid = str(req.get("sessionId") or "").strip() if isinstance(req, dict) else ""
        if sid and sid in self.chats:
            return self.chats[sid]
        if sid and self.native_bridge is not None:
            chat = await self.native_bridge.resolve_chat(sid)
            if chat is not None:
                return chat
        raw_cwd = req.get("cwd") if isinstance(req, dict) else None
        cwd_text = raw_cwd.strip() if isinstance(raw_cwd, str) else ""
        cwd = cwd_text if cwd_text and Path(cwd_text).is_dir() else str(Path.cwd())
        mode = self.new_chat_mode if self.settings is not None else "manual"
        eff_sid = sid or "__global__"
        def _fallback_selected_tools(tools):
            enabled = self.spaces.tool_filters.get(eff_sid)
            if enabled is None and eff_sid != "__global__":
                enabled = self.spaces.tool_filters.get("__global__")
            return list(tools) if enabled is None else [s for s in tools if s["name"] in enabled]
        return SimpleNamespace(
            id=eff_sid,
            native_id=None,
            cwd=cwd,
            preset=self.default_agent,
            model=self.default_model,
            mode=mode,
            approval_mode=mode,
            host=None,
            app=self,
            running=False,
            sandbox=False,
            pending={},
            title="",
            session_id=None,
            tools=None,
            jobs={},
            hooks=[],
            logs=[],
            selected_tools=_fallback_selected_tools,
        )

    resolve_chat_or_global = resolve_optional_chat

    async def open(self, stream_id, method, args):
        self._require_compat()
        return await self.router.dispatch_stream(self, stream_id, method, args)

    async def create(self, req):
        async with self.creation:
            wid, path = self.spaces.choose(req)
            chat = self.chats.get(req.get("sessionId"))

            def reusable(c):
                return (
                    c.blank and not self._chat_is_busy(c)
                    and self.spaces.mapping.get(c.id) == wid
                    and c.id not in self.spaces.archived
                )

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

    async def _hydrate_bound_chat(self, args, req):
        if not isinstance(req, dict):
            return
        sid = (
            req.get("sessionId")
            or req.get("agentId")
            or (req.get("address") or {}).get("sessionId")
            or (args.get("agentId") if isinstance(args, dict) else None)
            or (args.get("sessionId") if isinstance(args, dict) else None)
        )
        if isinstance(sid, str) and sid and sid not in self.chats and self.native_bridge.has_chat_binding(sid):
            await self.native_bridge.resolve_chat(sid)

    async def command(self, method, args, tools):
        i18n.ensure_locale(args=args, persisted=self._persisted_locale())
        req = args.get("request", args)
        if method != "backend/info" and not method.startswith("bridge/") and self.compat["ok"]:
            await self._hydrate_bound_chat(args, req)
        ctx = RpcContext(app=self, method=method, args=args, req=req, tools=tools)
        return await self.router.dispatch_command(ctx, self._require_compat)

    async def dispatch(self, msg):
        uid, method, args = msg["id"], msg["method"], msg.get("args")
        if not isinstance(args, dict):
            args = {}
        opening = msg["kind"] == "open"
        i18n.set_dispatch_locale(args=args, persisted=self._persisted_locale(), top=msg)
        try:
            if opening:
                await self.open(uid, method, args)
            else:
                if isinstance(msg.get("toolStatus"), dict):
                    self.tool_status = msg["toolStatus"]
                value = await self.command(method, args, msg.get("tools", []))
                if isinstance(value, dict) and method in _BRIDGE_STATUS_METHODS:
                    value.setdefault("bridge", self.tool_status)
                self.send(kind="reply", id=uid, result=value)
        except Exception as exc:
            err_text = safe_err_message(exc)
            self.debug("Failure", method, type(exc).__name__, err_text[:160])
            self.stream_hub.close(uid)
            self.send(kind="end" if opening else "reply", id=uid, error=i18n.translate(err_text)[:1000])

    async def shutdown(self):
        self.stream_hub.clear()
        self.native_bridge.shutdown()
        self.tools.close()
        if self.ops:
            # Let local writes settle. An RPC still awaiting a decision
            # from a disconnected browser must not pin all the session locks.
            _, pending = await asyncio.wait(self.ops, timeout=1.5)
            for operation in pending:
                operation.cancel()
            await asyncio.gather(*pending, return_exceptions=True)
        await asyncio.gather(
            self.flows.shutdown(),
            self.management.shutdown(),
            self.migration.shutdown(),
            *(c.shutdown() for c in list(self.chats.values())),
            return_exceptions=True,
        )
        try:
            await self.history_writer.close()
        except Exception as exc:
            self.debug("history_writer close failed:", type(exc).__name__, safe_err_message(exc)[:160])

    def _spawn_op(self, coro):
        task = asyncio.create_task(coro)
        self.ops.add(task)
        task.add_done_callback(self.ops.discard)
        return task

    async def serve(self):
        try:
            async for msg in self.transport.read_frames(
                on_error=lambda err: self.debug("Invalid stdin frame", err),
            ):
                kind = msg.get("kind")
                if kind == "close":
                    stream_id = msg.get("id")
                    self.stream_hub.close(stream_id)
                    self.native_bridge.on_stream_closed(stream_id)
                elif kind == "tool-result":
                    self.tools.receive(msg)
                elif kind == "bridge-reply":
                    self._spawn_op(self.native_bridge.handle_reply(msg))
                elif kind in ("call", "open") and "id" in msg and "method" in msg:
                    if kind == "open":
                        self.stream_hub.reserve(msg["id"])
                    self._spawn_op(self.dispatch(msg))
        finally:
            await self.shutdown()


async def main():
    # Keep nested chat and workflow agents on native iCode as well.
    # iCode skips external agent registrations once this limit is reached.
    os.environ["CHRYS_ACP_SUBAGENT_DEPTH"] = str(ACP_SUB_AGENT_DEPTH_LIMIT)
    transport = JsonLineTransport(out=sys.stdout.buffer, inp=sys.stdin.buffer)
    sys.stdout = sys.stderr

    report = _PREFLIGHT_REPORT if _PREFLIGHT_REPORT is not None else compat.preflight()
    if not report.get("ok"):
        transport.serve_preflight_failure(report)
        return
    boot = bootstrap_runtime(setup_telemetry=False)
    from chrys.app.tui.screens.logs.screen import install_log_handler
    install_log_handler()
    app = Backend(transport.send, report, transport=transport)
    await app.load(boot.loaded)
    await app.serve()


if __name__ == "__main__":
    asyncio.run(main())
