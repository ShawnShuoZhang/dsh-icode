"""One iCode session host per active chat. iCode owns the complete turn."""
import asyncio
import copy
import dataclasses
import importlib
import inspect
import json
from collections import deque
from contextlib import suppress
from functools import partial
from hashlib import sha256
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4

import i18n
import references
from activity import OBSERVE, Activity
from chrys.foundation.config.settings_store import load_settings
from chrys.foundation.config.spec import Source
from chrys.foundation.events import types as ev
from chrys.foundation.models.ask_user import AskUserAnswer  # noqa: F401 - compat baseline probe
from chrys.foundation.models.session_surface import SessionSurface
from chrys.orchestration import session_host
from chrys.service.approval.policy import ApprovalMode
from chrys.service.profiles.models.resolver import loaded_with_active_model_profile
from commands import RESERVED
from interactions import (
    INVALID_ANSWERS,
    ApprovalInbox,
    approval_reply,
    file_preview,
    normalized_question_answers,
    question_answers,
)
from journal import Journal, now, summary_text, text_of, user_message
from media import Attachments
from sessions import SessionActions
from tools_bridge import DshProvider, child_tools, register_child_provider
from workspaces import record_directories


def failure(message):
    return {"kind": "error", "error": {"code": "ICODE", "message": str(message)[:2000]}}


CANCELLED = {"kind": "aborted", "reason": {"kind": "user"}}
SYNTHETIC_MODEL_PREFIXES = ("__dsh__:", "__effort__:")
MAX_SYNTHETIC_PROFILES = 64


def is_synthetic_model_id(mid) -> bool:
    return isinstance(mid, str) and mid.startswith(SYNTHETIC_MODEL_PREFIXES)


def _positive_int_or(value, default: int) -> int:
    if isinstance(value, int) and not isinstance(value, bool) and value > 0:
        return int(value)
    return default


def _is_loopback_url(raw_url: str) -> bool:
    try:
        parsed = urlsplit(raw_url)
        scheme = (parsed.scheme or "").lower()
        host = (parsed.hostname or "").strip().lower()
        _ = parsed.port
    except ValueError:
        return False
    if scheme not in ("http", "https"):
        return False
    if parsed.username is not None or parsed.password is not None:
        return False
    return host in ("127.0.0.1", "localhost", "::1")


def _referenced_synthetic_ids(app, keep_id: str) -> set[str]:
    in_use: set[str] = {keep_id}
    chats = getattr(app, "chats", None)
    if isinstance(chats, dict):
        for chat in chats.values():
            chat_model = getattr(chat, "model", None)
            if is_synthetic_model_id(chat_model):
                in_use.add(chat_model)
            host = getattr(chat, "host", None)
            engine = getattr(host, "engine", None) if host is not None else None
            active = getattr(engine, "active_model_profile", None) if engine is not None else None
            active_id = getattr(active, "id", None) if active is not None else None
            if is_synthetic_model_id(active_id):
                in_use.add(active_id)
    return in_use


def _evict_synthetic_overflow(mapping: dict, protected: set[str], limit: int) -> list[str]:
    synthetic_ids = [pid for pid in mapping if is_synthetic_model_id(pid)]
    overflow = len(synthetic_ids) - limit
    if overflow <= 0:
        return []
    evicted: list[str] = []
    for pid in synthetic_ids:
        if overflow <= 0:
            break
        if pid in protected:
            continue
        mapping.pop(pid, None)
        evicted.append(pid)
        overflow -= 1
    return evicted


def register_synthetic_profile(app, profile) -> str:
    """Register an in-memory synthetic ModelProfile without touching disk YAML sources."""
    reg = getattr(app, "model_registry", None)
    reg_profiles = getattr(reg, "_profiles", None) if reg is not None else None
    if isinstance(reg_profiles, dict):
        reg_profiles.pop(profile.id, None)
        reg_profiles[profile.id] = profile
        reg.revision = getattr(reg, "revision", 0) + 1
    app.models.pop(profile.id, None)
    app.models[profile.id] = profile

    protected = _referenced_synthetic_ids(app, profile.id)
    evicted_from_models = _evict_synthetic_overflow(app.models, protected, MAX_SYNTHETIC_PROFILES)
    if isinstance(reg_profiles, dict):
        for pid in evicted_from_models:
            reg_profiles.pop(pid, None)
        evicted_from_reg = _evict_synthetic_overflow(reg_profiles, protected, MAX_SYNTHETIC_PROFILES)
        for pid in evicted_from_reg:
            app.models.pop(pid, None)
    return profile.id


def resolve_dsh_proxy_profile(app, dsh_proxy: dict) -> str:
    """Build and register an in-memory ModelProfile routed through DSH's local proxy."""
    if not isinstance(dsh_proxy, dict):
        raise ValueError("Invalid dshProxy configuration")
    base_url = dsh_proxy.get("baseUrl")
    api_key = dsh_proxy.get("apiKey")
    route_model = dsh_proxy.get("routeModel")
    if not (isinstance(base_url, str) and base_url.strip()):
        raise ValueError("dshProxy.baseUrl must be a non-empty string")
    base_url = base_url.strip()
    if not _is_loopback_url(base_url):
        raise ValueError("dshProxy.baseUrl must target a loopback address")
    if not (isinstance(api_key, str) and api_key.strip()):
        raise ValueError("dshProxy.apiKey must be a non-empty string")
    if not (isinstance(route_model, str) and route_model.strip()):
        raise ValueError("dshProxy.routeModel must be a non-empty string")

    api_key = api_key.strip()
    route_model = route_model.strip()
    provider_name = str(dsh_proxy.get("provider") or "").strip()
    model_name = str(dsh_proxy.get("model") or "").strip()
    raw_effort = dsh_proxy.get("reasoningEffort")
    effort = raw_effort.strip() if isinstance(raw_effort, str) and raw_effort.strip() else ""

    digest_input = f"{base_url}|{route_model}|{provider_name}|{model_name}|{effort}"
    pid = "__dsh__:" + sha256(digest_input.encode("utf-8")).hexdigest()[:16]

    raw_name = dsh_proxy.get("name")
    if isinstance(raw_name, str) and raw_name.strip():
        display_name = raw_name.strip()
    elif provider_name and model_name:
        display_name = f"{provider_name}/{model_name}"
    else:
        display_name = model_name or route_model

    raw_ctx = (
        dsh_proxy.get("maxContextTokens")
        if dsh_proxy.get("maxContextTokens") is not None
        else dsh_proxy.get("contextWindow")
    )
    raw_out = (
        dsh_proxy.get("maxOutputTokens")
        if dsh_proxy.get("maxOutputTokens") is not None
        else dsh_proxy.get("maxTokens")
    )
    max_ctx = _positive_int_or(raw_ctx, 200000)
    max_out = _positive_int_or(raw_out, 32000)
    chat_options = json.dumps({"reasoning_effort": effort}, ensure_ascii=False) if effort else ""

    schema = importlib.import_module("chrys.service.profiles.models.schema")
    profile = schema.ModelProfile(
        id=pid,
        name=display_name,
        provider="deepseek-openai",
        api_style="chat_completions",
        model_id=route_model,
        max_context_tokens=max_ctx,
        max_output_tokens=max_out,
        base_url=base_url,
        api_key=api_key,
        bypass_proxy=_is_loopback_url(base_url),
        chat_options=chat_options,
        stream=bool(dsh_proxy.get("stream", True)),
        vision=bool(dsh_proxy.get("vision", False)),
    )
    if not schema.is_model_profile_selectable(profile):
        raise ValueError("Invalid dshProxy model profile")
    return register_synthetic_profile(app, profile)


def resolve_effort_profile(app, base_model_id: str, reasoning_effort) -> str:
    """Clone *base_model_id* into an in-memory ModelProfile with *reasoning_effort* applied."""
    if not isinstance(reasoning_effort, str) or not reasoning_effort.strip():
        return base_model_id
    if not isinstance(base_model_id, str) or base_model_id not in app.models:
        return base_model_id

    effort = reasoning_effort.strip()
    effective_base_id = base_model_id
    if effective_base_id.startswith("__effort__:"):
        inner = effective_base_id.removeprefix("__effort__:")
        candidate, _, _ = inner.rpartition(":")
        if candidate and candidate in app.models and not is_synthetic_model_id(candidate):
            effective_base_id = candidate

    base = app.models[effective_base_id]
    raw_opts = getattr(base, "chat_options", "") or ""
    merged = {}
    if isinstance(raw_opts, str) and raw_opts.strip():
        try:
            parsed = json.loads(raw_opts)
            if isinstance(parsed, dict):
                merged = dict(parsed)
        except ValueError:
            merged = {}
    merged["reasoning_effort"] = effort
    new_chat_options = json.dumps(merged, ensure_ascii=False)
    pid = f"__effort__:{effective_base_id}:{effort}"

    if dataclasses.is_dataclass(base):
        field_names = {f.name for f in dataclasses.fields(base)}
        replace_kwargs = {"id": pid, "chat_options": new_chat_options}
        if "reasoning_effort" in field_names:
            replace_kwargs["reasoning_effort"] = effort
        profile = dataclasses.replace(base, **replace_kwargs)
    else:
        profile = copy.copy(base)
        profile.id = pid
        profile.chat_options = new_chat_options
        if hasattr(profile, "reasoning_effort"):
            profile.reasoning_effort = effort

    return register_synthetic_profile(app, profile)


def chat_host(**options):
    # 0.42's public host omits the assembly flag used by the terminal's
    # hook inspector. Set it just for synchronous construction in this
    # private worker. No other task can run between these assignments.
    original = session_host.assemble_agent_engine
    try:
        session_host.assemble_agent_engine = partial(original, record_hook_runs=True)
        return session_host.ChrysSessionHost(**options)
    finally:
        session_host.assemble_agent_engine = original


class Chat(SessionActions, Activity, Journal):
    def __init__(self, app, sid, cwd, model, preset, meta=None):
        super().__init__(sid, cwd, model, preset, app.publish,
                         int(meta.created_at.timestamp()*1000) if meta else None)
        self.app = app
        self.native_id = meta.session_id if meta else None
        self.host = None
        self.task = None
        self.loading = asyncio.Lock()
        self.lock = asyncio.Lock()
        self.initializing = asyncio.Lock()
        self.mode = "manual"
        self.child_tools = set()
        self.media = Attachments(app.spaces.path.parent, sid)
        self.timeline = []
        self.init_activity()
        self.stopping = False
        self.seen = set()
        self.seen_order = deque()
        self.pending = {}
        self.approvals = None
        self.interaction_delegate = None
        self.custom_title = meta.custom_title if meta else ""
        if meta:
            self.title = meta.custom_title or meta.generated_title or summary_text(meta.title) or None
            self.updated = int(meta.updated_at.timestamp()*1000)
            self.last_prompt = self.updated
            self.blank = False
            self.loaded = False

    async def history(self, *, reconcile=False):
        from chrys.app.tui.widgets.chat.replay import HistoryReplayPlanner
        async with self.loading:
            if not self.loaded or reconcile:
                history = await self.app.store.load_session_for_replay(self.native_id)
                if history is None:
                    raise ValueError("找不到对应的 iCode 会话")
                plan = await asyncio.to_thread(HistoryReplayPlanner().build_plan, history.transcript.messages)
                self.replay(history, plan)

    async def start(self):
        async with self.initializing:
            await self._start()

    async def _start(self):
        if self.host:
            return
        if not Path(self.cwd).is_dir():
            raise ValueError("iCode 工作目录不存在：" + self.cwd)
        profile = self.app.agents.get(self.preset)
        if not profile:
            raise ValueError("当前 iCode Agent 不可用，请在 iCode 中检查配置。")
        model = self.app.models.get(self.model)
        if not model and self.app.default_model and self.app.default_model in self.app.models:
            self.model = self.app.default_model
            model = self.app.models.get(self.model)
        if not model:
            raise ValueError("请先在 iCode 中配置模型并在界面中选择。")
        restoring = self.native_id is not None
        settings = load_settings(workdir=None if restoring else Path(self.cwd))
        settings = loaded_with_active_model_profile(settings, model, Source.CLI)
        spaces = self.app.spaces
        key = spaces.mapping[self.id]
        workspace = key if key in spaces.native else None
        host = chat_host(
            profile_name="" if restoring else profile.name, session_id=self.native_id,
            loaded_settings=settings, model_registry=self.app.model_registry,
            state_store=self.app.store,
            approval_mode=ApprovalMode(self.mode), allow_user_interaction=True,
            cwd=None if restoring or workspace else self.cwd,
            workspace_id=None if restoring else workspace,
            workspace_snapshot=spaces.snapshot if workspace or restoring else None,
            surface=SessionSurface.CLI,
        )
        host.engine.pin_model_profile()
        host.engine.reserve_slash_names(RESERVED)
        prev_native_id = self.native_id
        alias_added = False
        try:
            await self.subscribe(host)
            self.approvals = ApprovalInbox(host, self.ask, self.dismiss_request)
            await self.approvals.subscribe()
            await host.start()
            if host.engine.approval_mode.value != self.mode:
                raise ValueError("iCode 会话审批模式不符，已停止。")
            if not restoring:
                self.native_id = host.session_id
                if self.custom_title:
                    await self.app.store.update_session_titles(self.native_id, custom_title=self.custom_title)
            elif host.session_id != self.native_id:
                raise ValueError("iCode 返回了不同的会话 ID")
            active_id = host.engine.active_model_profile.id if host.engine.active_model_profile else None
            if active_id != model.id:
                await self.switch_host_model(host, model.id)
            record_directories(self.app, host.engine.workspace, self.native_id)
            if not restoring:
                spaces.aliases[self.native_id] = self.id
                alias_added = True
                spaces.save()
            self.host = host
        except BaseException:
            if alias_added and self.native_id:
                spaces.aliases.pop(self.native_id, None)
                with suppress(Exception):
                    spaces.save()
            self.native_id = prev_native_id
            self.clear_questions()
            with suppress(Exception):
                await self.unsubscribe(host)
            if self.approvals:
                self.approvals.reset()
                self.approvals = None
            with suppress(Exception):
                await host.shutdown()
            raise

    async def switch_host_model(self, host, model_id):
        if model_id in self.app.models:
            host_reg = getattr(host, "_model_registry", None)
            if host_reg is not None and isinstance(getattr(host_reg, "_profiles", None), dict):
                if host_reg.get(model_id) != self.app.models[model_id]:
                    host_reg._profiles[model_id] = self.app.models[model_id]
        await host.event_bus.publish(ev.SetModelProfile(session_id=host.session_id, profile_id=model_id))
        if not host.engine.active_model_profile or host.engine.active_model_profile.id != model_id:
            raise ValueError("iCode 未接受该模型选择，当前 Agent 可能固定了模型。")

    async def select(self, model):
        if self.running or model not in self.app.models:
            raise ValueError("请在会话空闲时选择可用的 iCode 模型")
        await self.history()
        active_profile = getattr(getattr(self.host, "engine", None), "active_model_profile", None) if self.host else None
        target_profile = self.app.models.get(model)
        if self.host and (
            model != self.model
            or (active_profile is not None and getattr(active_profile, "id", None) != model)
            or (active_profile is not None and target_profile is not None and active_profile != target_profile)
        ):
            await self.switch_host_model(self.host, model)
        self.sync_choices(model=model)
        return {"selected": self.selection}

    async def submit(self, req, tools):
        await self.history()
        if req["requestId"] in self.seen:
            return {"accepted": True}
        if req.get("interactive") and self.native_id and not self.host and not self.running:
            # Reserve the original log before acknowledging the draft, so
            # another editor cannot make us lose text or consume receipts.
            from handoff import occupied
            if await asyncio.to_thread(occupied, self):
                return {"accepted": False, "inUse": True}
            try:
                await self.start()
            except session_host.HeadlessRunError as exc:
                if exc.event.code == "session_in_use":
                    return {"accepted": False, "inUse": True}
                raise
        if not req["content"]:
            result = await self.session_action("retry", {}, tools)
            self.remember_request(req["requestId"])
            return result
        paths = req.get("imageMode") == "paths"
        if req.get("imageMode") == "ask":
            count = await asyncio.to_thread(self.media.image_count, req["content"], self.cwd)
            model = self.app.models.get(self.model)
            if count and model and not (self.host.vision_enabled if self.host else model.vision):
                options = self.app.model_options(vision=True)
                return {"accepted": False, "imageChoice": {"count": count, "model": model.name,
                        "options": [] if self.running else options}}
        if paths:
            if self.running and self.stopping:
                raise ValueError("正在停止，请稍后再试。")
            blocks, refs = await asyncio.to_thread(self.media.admit, req["content"], vision=False,
                                                 paths=True, cwd=self.cwd)
            req = {**req, "content": blocks, "attachments": refs}
        if (self.running and req.get("mode") == "steer" and not req.get("attachments")
                and all(p["type"] == "text" for p in req["content"])):
            result = await self.inject(text_of(req["content"]), True)
            self.remember_request(req["requestId"])
            return result
        if not paths and any(p.get("type") != "text" for p in req["content"]):
            if self.running and self.stopping:
                raise ValueError("正在停止，请稍后再试。")
            await self.start()
            blocks, refs = await asyncio.to_thread(self.media.admit, req["content"], vision=self.host.vision_enabled)
            req = {**req, "content": blocks, "attachments": refs}
        return self.enqueue(req, tools)

    def enqueue(self, req, tools):
        request_id = req["requestId"]
        if request_id in self.seen:
            return {"accepted": True}
        if self.running and self.stopping:
            raise ValueError("iCode 正在停止上一轮，请稍后再发送。")
        content = req["content"]
        if not text_of(content).strip() and not req.get("attachments"):
            raise ValueError("请输入消息")
        msg = user_message(content, request_id)
        self.remember_request(request_id)
        self.event("agent/inbox/spliced", {"target": "next-turn", "start": len(self.queue), "inserted": [msg]})
        self.queue.append({"message": msg, "tools": tools, "retry": req.get("retry", False),
                           "shortcut": req.get("shortcut"),
                           "guidance": req.get("guidance", ""), "attachments": req.get("attachments", "")})
        self.project("inbox")
        return self.resume_queue()

    def remember_request(self, request_id):
        """Bounded idempotency window (no unbounded growth on a long host)."""
        if request_id in self.seen:
            return
        self.seen.add(request_id)
        self.seen_order.append(request_id)
        while len(self.seen_order) > 4096:
            self.seen.discard(self.seen_order.popleft())

    def resume_queue(self):
        if self.queue and not self.running:
            self.running = True
            self.stopping = False
            self.notify("status", self.id, True)
            self.task = asyncio.create_task(self.drain())
        return {"accepted": True}

    async def update_queue(self, req):
        if req["itemId"] in self.injections:
            action = req["action"]["kind"]
            if action not in ("steer", "remove"):
                raise ValueError("运行中插入的消息可撤回后重发。")
            return await self.control_action({"id": req["itemId"],
                "action": "cancelInject" if action == "remove" else "steerInject"})
        index = next((i for i, item in enumerate(self.queue) if item["message"]["id"] == req["itemId"]), None)
        if index is None:
            raise ValueError("消息已开始执行")
        action = req["action"]
        inserted = []
        if action["kind"] == "steer":
            if not self.running:
                item = self.queue.pop(index)
                self.queue.insert(0, item)
                self.event("agent/inbox/spliced", {"target": "next-turn", "start": 0,
                           "removedCount": index + 1, "inserted": [v["message"] for v in self.queue[:index + 1]]})
                self.project("inbox")
                return self.resume_queue()
            if self.queue[index]["attachments"]:
                raise ValueError("带附件的消息需要在下一轮执行。")
            item = self.queue.pop(index)
            message = item["message"]
            self.event("agent/inbox/spliced", {"target": "next-turn", "start": index,
                                               "removedCount": 1, "inserted": []})
            self.project("inbox")
            try:
                await self.inject(text_of(message["content"]), True, message["id"])
            except (Exception, asyncio.CancelledError):
                index = min(index, len(self.queue))
                self.queue.insert(index, item)
                self.event("agent/inbox/spliced", {"target": "next-turn", "start": index, "inserted": [message]})
                self.project("inbox")
                if not self.running:
                    self.resume_queue()
                raise
            return {"accepted": True}
        if action["kind"] == "remove":
            self.queue.pop(index)
        elif (action["kind"] == "edit" and all(part.get("type") == "text" for part in action["content"])
              and text_of(action["content"]).strip()):
            saved = [p for p in self.queue[index]["message"]["content"] if p["type"] != "text"]
            self.queue[index]["message"]["content"] = action["content"] + saved
            inserted = [self.queue[index]["message"]]
        else:
            raise ValueError("请使用停止按钮中断当前任务，或等待已排队的消息执行。")
        self.event("agent/inbox/spliced", {"target": "next-turn", "start": index, "removedCount": 1, "inserted": inserted})
        self.project("inbox")
        return {"accepted": True}

    async def drain(self):
        replaced = False
        try:
            while self.queue:
                item = self.queue.pop(0)
                self.event("agent/inbox/spliced", {"target": "next-turn", "start": 0, "removedCount": 1, "inserted": []})
                msg = item["message"]
                self.begin(msg)
                try:
                    if not self.stopping:
                        await self.start()
                    if self.stopping:
                        reason = CANCELLED
                    else:
                        reason = await self.run_turn(msg, item)
                except asyncio.CancelledError:
                    self.stopping = True
                    reason = CANCELLED
                except Exception as exc:
                    self.app.debug("turn failure", type(exc).__name__)
                    reason = failure(exc)
                self.clear_questions(turn_only=True)
                self.current_turn = False
                self.foreground_shells.clear()
                self.sleeps.clear()
                # Paused sub-agents cannot outlive their parent turn; drop any
                # stale pause cards when iCode ends a turn without an event.
                self.paused.clear()
                self.pause_ids.clear()
                self.wait_id = ""
                for uid in list(self.injections):
                    self.pop_injection(uid)
                self.updated = now()
                self.finish(reason)
                self.log("TurnFinished", status=reason["kind"])
                if item["retry"] and reason["kind"] == "completed":
                    # The native continuation replaces the interrupted pass.
                    # Reconcile turn IDs before offering fork or rollback.
                    try:
                        await self.history(reconcile=True)
                        replaced = True
                    except (ValueError, OSError):
                        self.log("Warning", i18n.translate("本轮已完成，历史刷新失败。请重新加载此会话。"))
                self.update_read(completedTurn=self.turn, failed=reason["kind"] == "error")
                if reason["kind"] in ("completed", "error"):
                    self.app.alert(self.host, "turn_complete" if reason["kind"] == "completed" else "turn_error",
                                   sessionId=self.id)
                if reason["kind"] == "completed":
                    from chrys.app.features.buddy.actions import record_turn
                    from reports import buddy_status
                    try:
                        buddy = await asyncio.to_thread(record_turn)
                        if buddy:
                            self.emit("$events", {"type": "emit", "event": "icode/buddy",
                                                  "args": [await asyncio.to_thread(buddy_status, buddy)]})
                    except Exception:
                        self.log("Warning", i18n.translate("iCode 伙伴进度未保存"))
                self.project("inbox")
                self.notify("activity", self.id, self.updated)
                # A DSH stop applies to the active turn. Preserve unsent work
                # for editing, removal, or explicit resume from the idle queue.
                if self.stopping or reason["kind"] != "completed":
                    break
                if self.queue and replaced:
                    self.replace_history()
                    replaced = False
        finally:
            self.running = False
            if replaced:
                self.replace_history()
            else:
                self.project("agentPresetSelectable", "conversationContinuation")
            self.notify("status", self.id, False)
            self.task = None

    def log(self, kind, text="", **details):
        # Stable across the initial snapshot and live delivery of the same event.
        seq = self.timeline[-1]["sequence"] + 1 if self.timeline else 1
        row = {"kind": kind, "sequence": seq, "time": now(), "turn": self.turn, "text": str(text)[:16000], **details}
        self.timeline.append(row)
        del self.timeline[:-600]
        self.emit("$events", {"type": "emit", "event": "icode/activity", "args": [self.id, row]})

    async def run_turn(self, msg, item):
        tools = self.selected_tools(item["tools"])
        child = [s for s in tools if s["name"] in self.child_tools]
        if child:
            register_child_provider()
        token = child_tools.set((self.app.tools, child, self.cwd, self.id) if child else None)
        try:
            return await self.stream_turn(msg, item, tools)
        finally:
            child_tools.reset(token)

    async def stream_turn(self, msg, item, tools):
        host = self.host
        body = "\n".join(filter(None, [text_of(msg["content"]), item["attachments"]]))
        refs = await references.resolve(self, body)
        if self.stopping:
            return CANCELLED
        DshProvider(self.app.tools, tools, self.media, refs, cwd=self.cwd, session_id=self.id).install(host)
        shortcut = item.get("shortcut")
        if not item["retry"] and self.app.save_history:
            # Save the typed shortcut, never the expanded contents or
            # attached file payloads, using iCode's own preference and lock.
            typed = shortcut.typed_text if isinstance(shortcut, ev.PromptShortcutRef) else text_of(msg["content"])
            self.app.history_writer.enqueue(typed, session_id=self.native_id, cwd=self.cwd,
                                            instance_id=self.app.instance_id)
        message = ev.UserMessage(text=body, client_message_id=msg["id"],
            prompt_shortcut=shortcut if isinstance(shortcut, ev.PromptShortcutRef) else None)
        answered = False
        events = host.iter_retry_events(item["guidance"]) if item["retry"] else host.iter_turn_events(message)
        async for event in events:
            # iCode can ignore an interrupt before its run task exists, e.g.
            # while loading infrastructure. Reapply it at turn admission.
            if self.stopping and isinstance(event, ev.TurnStarted):
                await host.cancel_current_turn()
                continue
            if isinstance(event, ev.QuestionToUser):
                self.ask(event)
            elif isinstance(event, ev.InvocationContentDelta) and event.origin.kind == "turn":
                if event.channel == "answer":
                    answered = True
                    self.delta(event.text)
                elif event.channel == "reasoning_summary":
                    self.delta(event.text, "reasoning")
            elif isinstance(event, ev.InvocationContentAbandoned | ev.InvocationAnswerWithdrawn) and event.origin.kind == "turn":
                self.settle(discard=True)
                answered = False
            elif isinstance(event, ev.InvocationToolCallStart) and event.origin.kind == "turn":
                self.tool(event.call_id, event.tool_name, event.args)
                answered = False
            elif isinstance(event, ev.InvocationToolCallResult):
                metadata = event.metadata if isinstance(event.metadata, dict) else {}
                self.result(event.call_id, event.result,
                            bool(metadata.get("failed") or metadata.get("errored") or metadata.get("is_error")),
                            images=event.image_contents, meta=metadata.get("dsh_icode_meta"))
                for key, pending in list(self.pending.items()):
                    if getattr(pending, "call_id", None) == event.call_id:
                        self.withdraw(key)
            elif isinstance(event, ev.UsageUpdate) and event.usage_source_id in ("", host.session_id):
                self.pressure = {"pressureTokens": event.total_tokens, "contextWindow": event.max_context_tokens}
                cache = event.total_session_cache_hit_tokens or event.cache_hit_tokens or 0
                self.tokens["cacheReadTokens"] = cache
                self.tokens["uncachedInputTokens"] = max(0, (event.total_session_input_tokens or event.input_tokens) - cache)
                self.tokens["outputTokens"] = event.total_session_output_tokens or event.output_tokens
            elif isinstance(event, ev.SessionTitleUpdated) and event.display_title:
                self.title = event.display_title
                self.event("session/title", {"title": self.title, "source": {"kind": "fallback"}})
                self.project("title")
        outcome = host.last_turn_outcome
        if self.stopping or (outcome is not None and outcome.kind == "cancelled"):
            return CANCELLED
        if outcome is None:
            return failure("iCode 未返回本轮结果")
        if outcome.kind != "end_turn":
            return failure(outcome.error.message if outcome.error else "iCode 执行失败")
        if not answered and outcome.final_text:
            self.delta(outcome.final_text)
        return {"kind": "completed"}

    def question_frame(self, key):
        event = self.pending[key]
        frame = {"type": "waterfall", "eventId": key, "agentId": self.id}
        if isinstance(event, ev.HookConfirmationRequest):
            reason = "\n".join(filter(None, ["iCode Hook · " + event.hook_id, event.reason, event.input_text,
                     event.tool_name, json.dumps(event.arguments, ensure_ascii=False) if event.arguments else ""]))
            return {**frame, "event": "approval/request", "request": {
                "toolName": "Hook · " + event.hook_id, "callId": event.request_id, "reason": reason}}
        if isinstance(event, ev.ApprovalRequest):
            detail = json.dumps(event.args, ensure_ascii=False, indent=2)
            reason = " · ".join(filter(None, ["iCode", event.tool_name, event.workspace_cwd or self.cwd,
                                               event.intent_summary, detail]))
            if verdict := self.approvals.reviews.get(event.request_id):
                reason = i18n.translate("自动审核需要确认 · ") + (verdict["reason"] or verdict["failure"] or "") + "\n" + reason
            elif event.judging:
                reason = i18n.translate("iCode 自动审核中") + chr(10) + reason
            return {**frame, "event": "approval/request", "request": {
                "toolName": event.tool_name, "callId": event.call_id, "reason": reason}}
        questions = [{"id": str(i), "question": q.question, "header": q.header, "multiSelect": q.multi_select,
                      "options": [{"label": o.label, "description": o.description} for o in q.options]}
                     for i, q in enumerate(event.questions)]
        return {**frame, "event": "user-questions/request", "request": {"questions": questions}}

    def ask(self, event):
        if self.interaction_delegate is not None:
            self.interaction_delegate.ask(self, event)
            return
        # Replace a visible "judging" card when the reviewer needs a human.
        self.dismiss_request(event.request_id)
        key = str(uuid4())
        self.pending[key] = event
        self.emit("$events", self.question_frame(key))
        self.emit("$events", self.pending_frame())
        if not (isinstance(event, ev.ApprovalRequest) and self.approvals.details(event)["judging"]):
            self.app.alert(self.host, "ask_user" if isinstance(event, ev.QuestionToUser) else "approval_required",
                           sessionId=self.id)

    def dismiss_request(self, request_id):
        if self.interaction_delegate is not None:
            self.interaction_delegate.dismiss(self, request_id)
            return
        for key, event in list(self.pending.items()):
            if event.request_id == request_id:
                self.withdraw(key)

    def withdraw(self, key):
        if self.interaction_delegate is not None:
            self.interaction_delegate.withdraw(self, key)
            return
        self.pending.pop(key, None)
        self.emit("$events", {"type": "cancel", "eventId": key})
        self.emit("$events", self.pending_frame())

    def pending_frame(self):
        return {"type": "emit", "event": "icode/pending", "args": [self.id, len(self.pending)]}

    async def interactions(self, method, req):
        if method == "requests":
            if not self.approvals:
                return []
            return [{"key": key, **self.approvals.details(event)} for key, event in self.pending.items()]
        key = req["key"]
        event = self.pending.get(key)
        if event is None or not self.host or not self.approvals:
            raise ValueError("当前请求已过期或已由其他窗口处理")
        if method == "preview":
            return await file_preview(event)
        if isinstance(event, ev.QuestionToUser):
            reply = ev.AskUserResponse(session_id=event.session_id, request_id=event.request_id,
                                       answers=question_answers(event, req))
        else:
            reply = approval_reply(event, req)
        if isinstance(reply, ev.ApprovalResponse):
            await self.approvals.reply(reply)
        else:
            await self.host.event_bus.publish(reply, raise_handler_errors=True)
            self.withdraw(key)
        self.app.mark_answered(key)
        return {"remaining": len(self.pending)}

    def clear_questions(self, turn_only=False):
        if self.approvals:
            self.approvals.reset()
        for key in list(self.pending):
            if turn_only and isinstance(self.pending[key], ev.HookConfirmationRequest):
                continue
            self.withdraw(key)

    async def answer(self, key, outcome):
        if key not in self.pending or not self.host or not self.approvals:
            raise ValueError("当前请求已过期或已由其他窗口处理")
        if not isinstance(outcome, dict) or outcome.get("kind") != "result":
            raise ValueError("无效的交互答复格式。")
        event = self.pending[key]
        ids = {"session_id": event.session_id or self.host.session_id, "request_id": event.request_id}
        if isinstance(event, ev.HookConfirmationRequest):
            value = outcome.get("value")
            if value not in ("allowed-once", "rejected"):
                raise ValueError("无效的审批答复。")
            reply = ev.HookConfirmationResponse(**ids,
                answer="approved" if value == "allowed-once" else "declined")
        elif isinstance(event, ev.ApprovalRequest):
            value = outcome.get("value")
            if value not in ("allowed-once", "rejected"):
                raise ValueError("无效的审批答复。")
            approved = value == "allowed-once"
            reply = ev.ApprovalResponse(**ids, approved=approved)
        else:
            value = outcome.get("value")
            if not isinstance(value, dict):
                raise ValueError(INVALID_ANSWERS)
            # Same native validation as session/respond; invalid input raises
            # before withdraw so pending/questions remain available.
            answers = normalized_question_answers(event, value.get("answers", []), dsh_wire=True)
            reply = ev.AskUserResponse(**ids, answers=answers, cancelled=False)
        if isinstance(reply, ev.ApprovalResponse):
            await self.approvals.reply(reply)
        else:
            await self.host.event_bus.publish(reply, raise_handler_errors=True)
            self.withdraw(key)

    async def cancel(self):
        self.stopping = True
        for key, pending in list(self.pending.items()):
            if isinstance(pending, ev.HookConfirmationRequest):
                with suppress(ValueError):
                    await self.answer(key, {"kind": "result", "value": "rejected"})
        self.clear_questions()
        if self.host and self.running:
            await self.host.cancel_current_turn()
        return {"accepted": True}

    async def unsubscribe(self, host=None):
        target = host if host is not None else self.host
        bus = getattr(target, "event_bus", None) if target is not None else None
        if bus is None or not hasattr(bus, "unsubscribe"):
            return
        for kind in OBSERVE:
            with suppress(Exception):
                await bus.unsubscribe(kind, self.observe)
        if self.approvals is not None:
            for kind in (ev.ApprovalRequest, ev.ApprovalReviewed, ev.ApprovalCancelled):
                with suppress(Exception):
                    await bus.unsubscribe(kind, self.approvals.receive)

    async def shutdown(self):
        task = self.task
        try:
            if task:
                with suppress(Exception):
                    await self.cancel()
                try:
                    await asyncio.wait_for(task, timeout=5.0)
                except TimeoutError:
                    task.cancel()
                    with suppress(asyncio.CancelledError, Exception):
                        await task
                except (asyncio.CancelledError, Exception):
                    pass
        finally:
            host = self.host
            with suppress(Exception):
                res = self.unsubscribe()
                if inspect.isawaitable(res):
                    await res
            if self.approvals:
                self.approvals.reset()
                self.approvals = None
            self.host = None
            if host:
                await host.shutdown()
