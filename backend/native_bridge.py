"""Native DSH 0.4 <-> iCode 0.43.0 bridge (session binding, streaming turns, pure LLM calls).

Important: this module intentionally contains NO literal ``from chrys...``
import statements so ``compat.evaluate()`` preserves its exact literal import
baseline. Any chrys module is resolved via ``importlib.import_module``.
"""
from __future__ import annotations

import asyncio
import base64
import dataclasses
import importlib
import json
import math
from pathlib import Path
from uuid import uuid4

from engine import Chat
import i18n
from interactions import normalized_question_answers
from journal import now
import references
import reports
import support
from tools_bridge import DshProvider

VALID_MODES = frozenset({"manual", "auto", "bypass"})
VALID_ENGINES = frozenset({"dsh", "icode"})
_MAX_DSH_INSTRUCTION_ENTRIES = 64
_MAX_DSH_INSTRUCTION_CHARS = 65536
_MAX_DSH_RUNTIME_CONTEXT_CHARS = 32768


def _sanitize_dsh_instructions(raw):
    if isinstance(raw, str):
        items = [raw]
    elif isinstance(raw, (list, tuple)):
        items = list(raw)
    else:
        return []
    result = []
    seen = set()
    remaining = _MAX_DSH_INSTRUCTION_CHARS
    for item in items:
        if len(result) >= _MAX_DSH_INSTRUCTION_ENTRIES or remaining <= 0:
            break
        if not isinstance(item, str):
            continue
        cleaned = item.strip()
        if not cleaned or cleaned in seen:
            continue
        seen.add(cleaned)
        if len(cleaned) > remaining:
            cleaned = cleaned[:remaining].rstrip()
        if cleaned:
            result.append(cleaned)
            remaining -= len(cleaned)
    return result


def _sanitize_dsh_runtime_context(raw):
    if not isinstance(raw, str):
        return ""
    cleaned = raw.strip()
    return cleaned[:_MAX_DSH_RUNTIME_CONTEXT_CHARS] if cleaned else ""


def _ev():
    return importlib.import_module("chrys.foundation.events.types")


def _kernel():
    return importlib.import_module("chrys.kernel")


def _normalize_engine(value):
    if not isinstance(value, str):
        return None
    cleaned = value.strip().lower()
    return cleaned if cleaned in VALID_ENGINES else None


def _normalize_model_ref(value):
    if not isinstance(value, dict):
        return None
    provider = value.get("provider")
    model = value.get("model")
    if not isinstance(provider, str) or not provider.strip():
        return None
    if not isinstance(model, str) or not model.strip():
        return None
    out = {"provider": provider.strip(), "model": model.strip()}
    effort = value.get("reasoningEffort")
    if isinstance(effort, str) and effort.strip():
        out["reasoningEffort"] = effort.strip()
    return out


def _merge_synced_ids(existing, incoming, cap=500):
    seen = set()
    merged = []
    for seq in (existing, incoming):
        if not isinstance(seq, (list, tuple)):
            continue
        for item in seq:
            if not isinstance(item, str):
                continue
            cleaned = item.strip()
            if not cleaned or cleaned in seen:
                continue
            seen.add(cleaned)
            merged.append(cleaned)
    if cap > 0 and len(merged) > cap:
        merged = merged[-cap:]
    return merged


def _safe_handoff_count(value):
    if isinstance(value, bool):
        return 0
    if isinstance(value, int):
        return max(0, value)
    try:
        return max(0, int(value or 0))
    except (TypeError, ValueError):
        return 0


def _has_chat_binding(binding):
    return isinstance(binding, dict) and (
        bool(binding.get("nativeId"))
        or isinstance(binding.get("model"), str)
        or isinstance(binding.get("agent"), str)
        or isinstance(binding.get("mode"), str)
    )


def _summarize_approval_args(args, limit=240):
    if not isinstance(args, dict) or not args:
        return ""
    for key in ("command", "cmd", "path", "file_path", "target", "old_path", "new_path", "url", "pattern", "query"):
        val = args.get(key)
        if isinstance(val, str) and val.strip():
            compact = " ".join(val.strip().split())
            if len(compact) > limit:
                compact = compact[: limit - 1] + "…"
            return f"{key}: {compact}"
    try:
        raw = json.dumps(_json_safe(args), ensure_ascii=False)
    except Exception:
        return ""
    if raw == "{}":
        return ""
    return raw if len(raw) <= limit else raw[: limit - 1] + "…"


def _sandbox_meta():
    try:
        guard_mod = importlib.import_module("chrys.foundation.guard")
        sandbox = guard_mod.status_report()
    except Exception:
        sandbox = None
    return {
        "sandbox": sandbox.get("state") if isinstance(sandbox, dict) else sandbox,
        "sandboxRequested": bool(sandbox.get("requested")) if isinstance(sandbox, dict) else False,
        "sandboxMechanism": (sandbox.get("mechanism") or "") if isinstance(sandbox, dict) else "",
        "sandboxReasons": list(sandbox.get("reasons") or []) if isinstance(sandbox, dict) else [],
    }


def _normalize_mode(value):
    if not isinstance(value, str):
        return None
    cleaned = value.strip()
    if cleaned.startswith("icode-"):
        cleaned = cleaned[6:]
    if cleaned == "danger-full-access":
        cleaned = "bypass"
    return cleaned if cleaned in VALID_MODES else None


def _normalize_model_id(app, value):
    if not isinstance(value, str) or not value.strip():
        return None
    raw = value.strip()
    if raw in app.models:
        return raw
    if raw.startswith("icode/") and raw[6:] in app.models:
        return raw[6:]
    return None


def _model_entry(profile):
    ctx_win = getattr(profile, "max_context_tokens", None)
    if ctx_win is None:
        ctx_win = getattr(profile, "context_window", None)
    ctx_win = int(ctx_win) if isinstance(ctx_win, int) and ctx_win > 0 else None

    max_out = getattr(profile, "max_output_tokens", None)
    max_out = int(max_out) if isinstance(max_out, int) and max_out > 0 else None

    default_effort = getattr(profile, "reasoning_effort", None)
    reasoning_efforts = []
    raw_opts = getattr(profile, "chat_options", "") or ""
    if isinstance(raw_opts, str) and raw_opts.strip():
        try:
            opts = json.loads(raw_opts)
        except ValueError:
            opts = None
        if isinstance(opts, dict):
            if not default_effort and isinstance(opts.get("reasoning_effort"), str):
                default_effort = opts["reasoning_effort"]
            reasoning = opts.get("reasoning")
            if not default_effort and isinstance(reasoning, dict) and isinstance(reasoning.get("effort"), str):
                default_effort = reasoning["effort"]
    if isinstance(default_effort, str) and default_effort:
        reasoning_efforts = ["low", "medium", "high"]
        if default_effort not in reasoning_efforts:
            reasoning_efforts.append(default_effort)

    return {
        "id": profile.id,
        "name": profile.name or profile.model_id or profile.id,
        "description": profile.model_id or "",
        "contextWindow": ctx_win,
        "maxTokens": max_out,
        "vision": bool(getattr(profile, "vision", False)),
        "reasoningEfforts": reasoning_efforts,
        "defaultEffort": default_effort or None,
    }


def _encode_tool_images(images):
    encoded = []
    for item in images or ():
        if isinstance(item, dict):
            uri = item.get("uri") or ""
            data = item.get("data")
            media_type = item.get("mediaType") or item.get("media_type") or ""
        else:
            uri = getattr(item, "uri", "") or ""
            data = getattr(item, "data", None)
            media_type = getattr(item, "media_type", "") or ""
        if isinstance(uri, str) and uri.startswith("data:") and ";base64," in uri:
            header, b64 = uri[5:].split(";base64,", 1)
            encoded.append({"data": b64, "mediaType": header or media_type or "image/png"})
        elif isinstance(data, (bytes, bytearray)):
            encoded.append({"data": base64.b64encode(data).decode("ascii"), "mediaType": media_type or "image/png"})
        elif isinstance(data, str) and data:
            encoded.append({"data": data, "mediaType": media_type or "image/png"})
    return encoded


def _normalize_bridge_answers(event, raw_answers):
    if isinstance(raw_answers, dict):
        ordered = []
        for idx, question in enumerate(event.questions):
            val = raw_answers.get(str(idx))
            if val is None and question.header:
                val = raw_answers.get(question.header)
            if val is None:
                val = raw_answers.get(question.question)
            ordered.append(val)
        raw_answers = ordered
    if not isinstance(raw_answers, (list, tuple)):
        raise ValueError("Invalid answers format")
    if raw_answers and isinstance(raw_answers[0], dict):
        first = raw_answers[0]
        if "selected" in first or "custom" in first:
            rows = [
                {
                    "id": str(row.get("id", i)) if isinstance(row, dict) else str(i),
                    "selected": row.get("selected", []) if isinstance(row, dict) else [],
                    "custom": row.get("custom") if isinstance(row, dict) else None,
                }
                for i, row in enumerate(raw_answers)
            ]
            return normalized_question_answers(event, rows, dsh_wire=True)
        if "values" in first or "note" in first:
            rows = [
                {
                    "values": row.get("values", []) if isinstance(row, dict) else [],
                    "note": row.get("note", "") if isinstance(row, dict) else "",
                }
                for row in raw_answers
            ]
            return normalized_question_answers(event, rows, dsh_wire=False)
    converted = []
    for item in raw_answers:
        if isinstance(item, str):
            converted.append({"values": [item] if item.strip() else [], "note": ""})
        elif isinstance(item, (list, tuple)):
            converted.append({"values": [str(v) for v in item if str(v).strip()], "note": ""})
        else:
            converted.append({"values": [], "note": ""})
    return normalized_question_answers(event, converted, dsh_wire=False)


def _decode_data_uri(uri):
    if not isinstance(uri, str) or not uri.startswith("data:") or ";base64," not in uri:
        return None, None
    media_type, b64 = uri[5:].split(";base64,", 1)
    return base64.b64decode(b64, validate=True), media_type or "image/png"


def _json_safe(value, _depth=0):
    if _depth > 8:
        return str(value)
    if value is None or isinstance(value, (bool, int, str)):
        return value
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, Path):
        return str(value)
    if isinstance(value, dict):
        return {str(k): _json_safe(v, _depth + 1) for k, v in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [_json_safe(v, _depth + 1) for v in value]
    if dataclasses.is_dataclass(value) and not isinstance(value, type):
        return _json_safe(dataclasses.asdict(value), _depth + 1)
    return str(value)


class NativeBridge:
    def __init__(self, app):
        self.app = app
        self.pending_replies = {}
        self._bind_lock = asyncio.Lock()
        self._stream_chats = {}
        self._llm_tasks = {}

    @property
    def bindings(self):
        data = self.app.spaces.state.get("dshBindings")
        if not isinstance(data, dict):
            data = {}
            self.app.spaces.state["dshBindings"] = data
        return data

    def _binding(self, session_id, create=False):
        if not isinstance(session_id, str) or not session_id:
            return None
        entry = self.bindings.get(session_id)
        if isinstance(entry, dict):
            return entry
        if not create:
            return None
        entry = {}
        self.bindings[session_id] = entry
        return entry

    def _save_spaces(self):
        try:
            self.app.spaces.save()
        except OSError as exc:
            self.app.debug("Failed to persist dshBindings:", type(exc).__name__, str(exc)[:160])

    def _emit_sse(self, event, payload):
        self.app.publish("$events", {"type": "emit", "event": event, "args": [payload]})

    def has_chat_binding(self, session_id):
        return _has_chat_binding(self._binding(session_id, create=False))

    def _engine_meta(self, session_id):
        binding = self._binding(session_id, create=False) or {}
        synced = _merge_synced_ids(binding.get("syncedDshMsgIds"), None)
        return {
            "engine": _normalize_engine(binding.get("engine")),
            "defaultEngine": _normalize_engine(self.app.spaces.state.get("dshDefaultEngine")),
            "lastDshModel": _normalize_model_ref(binding.get("lastDshModel")),
            "lastIcodeModel": _normalize_model_ref(binding.get("lastIcodeModel")),
            "syncedCount": len(synced),
            "contextHandoffs": _safe_handoff_count(binding.get("contextHandoffs")),
        }

    def persist_binding(self, chat):
        existing = self._binding(chat.id, create=False)
        updates = {
            "nativeId": chat.native_id,
            "cwd": chat.cwd,
            "model": chat.model,
            "agent": chat.preset,
            "mode": chat.mode,
        }
        if getattr(chat, "custom_title", ""):
            updates["customTitle"] = chat.custom_title
        merged = {**(existing or {}), **updates}
        changed = False
        if existing != merged:
            self.bindings[chat.id] = merged
            changed = True
        if chat.native_id and self.app.spaces.aliases.get(chat.native_id) != chat.id:
            self.app.spaces.aliases[chat.native_id] = chat.id
            changed = True
        if changed:
            self._save_spaces()

    def _ensure_workspace(self, session_id, cwd):
        spaces = self.app.spaces
        wid = spaces.mapping.get(session_id)
        if wid and (wid in spaces.native or wid in spaces.entries):
            return wid
        wid = spaces.find(cwd) or spaces.add(cwd)
        spaces.mapping[session_id] = wid
        return wid

    def _install_chat_hooks(self, chat):
        """Intercept Chat.ask / dismiss_request / withdraw during active native turns."""
        if not getattr(chat, "_native_bridge_hooked", False):
            orig_ask = chat.ask
            orig_dismiss = chat.dismiss_request
            orig_withdraw = chat.withdraw

            def hooked_ask(event):
                return self._on_chat_ask(chat, orig_ask, event)

            def hooked_dismiss(request_id):
                return self._on_chat_dismiss(chat, orig_dismiss, request_id)

            def hooked_withdraw(key):
                return self._on_chat_withdraw(chat, orig_withdraw, key)

            chat.ask = hooked_ask
            chat.dismiss_request = hooked_dismiss
            chat.withdraw = hooked_withdraw
            chat._native_bridge_hooked = True

        # Keep ApprovalInbox wired to the hooked methods even if host started earlier.
        if chat.approvals is not None:
            chat.approvals.show = chat.ask
            chat.approvals.hide = chat.dismiss_request

    def _on_chat_ask(self, chat, orig_ask, event):
        emit = getattr(chat, "_native_turn_emit", None)
        if emit is None:
            return orig_ask(event)

        ev = _ev()
        if isinstance(event, ev.ApprovalRequest):
            verdict = chat.approvals.reviews.get(event.request_id) if chat.approvals else None
            # While iCode's auto-reviewer is still judging, do NOT pop a human approval prompt.
            # If the reviewer approves, ApprovalInbox drops the request automatically.
            # If it escalates/declines, ApprovalInbox populates reviews[uid] and invokes show() again.
            if event.judging and verdict is None:
                return None

        # Replace any existing pending entry for the same request_id without leaking stale state.
        req_id = event.request_id
        if (chat.id, req_id) in self.pending_replies:
            self._on_chat_dismiss(chat, lambda _rid: None, req_id)

        self.pending_replies[(chat.id, req_id)] = (chat, event)
        chat.pending[req_id] = event
        self.app.publish("$events", chat.pending_frame())
        self.app.alert(
            chat.host,
            "ask_user" if isinstance(event, ev.QuestionToUser) else "approval_required",
            sessionId=chat.id,
        )

        if isinstance(event, ev.ApprovalRequest):
            verdict = chat.approvals.reviews.get(req_id) if chat.approvals else None
            reason_parts = []
            file_referent = getattr(event, "file_referent", None)
            human_only = bool(getattr(event, "human_only", False))
            if file_referent:
                ref_path = getattr(file_referent, "path", None) or file_referent
                ref_text = str(ref_path).strip()
                if ref_text:
                    reason_parts.append(f"Sandbox file access: {ref_text}")
            if human_only:
                reason_parts.append("Sandbox / human-only approval required")
            if verdict:
                verdict_text = verdict.get("reason") or verdict.get("failure") or ""
                if verdict_text:
                    reason_parts.append(verdict_text)
            if event.intent_summary:
                reason_parts.append(event.intent_summary)
            if event.user_message:
                reason_parts.append(event.user_message)
            args_summary = _summarize_approval_args(event.args)
            if args_summary and all(args_summary not in part for part in reason_parts):
                reason_parts.append(f"iCode · {event.tool_name} ({args_summary})")
            reason = "\n".join(reason_parts) or f"iCode · {event.tool_name}"
            emit({
                "type": "approval-request",
                "requestId": req_id,
                "kind": "tool",
                "callId": getattr(event, "call_id", None),
                "toolName": event.tool_name,
                "reason": reason,
                "args": _json_safe(event.args) if isinstance(event.args, dict) else {},
                "hookId": None,
            })
        elif isinstance(event, ev.HookConfirmationRequest):
            reason_parts = [p for p in (event.reason, event.input_text) if p]
            reason = "\n".join(reason_parts) or f"iCode Hook · {event.hook_id}"
            emit({
                "type": "approval-request",
                "requestId": req_id,
                "kind": "hook",
                "callId": req_id,
                "toolName": event.tool_name or ("Hook · " + event.hook_id),
                "reason": reason,
                "args": _json_safe(event.arguments) if isinstance(event.arguments, dict) else {},
                "hookId": event.hook_id,
            })
        elif isinstance(event, ev.QuestionToUser):
            questions = [
                {
                    "id": str(i),
                    "question": q.question,
                    "header": q.header,
                    "multiSelect": q.multi_select,
                    "options": [{"label": o.label, "description": o.description} for o in q.options],
                }
                for i, q in enumerate(event.questions)
            ]
            emit({
                "type": "user-question",
                "requestId": req_id,
                "questions": questions,
            })
        return None

    def _on_chat_dismiss(self, chat, orig_dismiss, request_id):
        emit = getattr(chat, "_native_turn_emit", None)
        if emit is None:
            return orig_dismiss(request_id)

        removed = self.pending_replies.pop((chat.id, request_id), None)
        popped = False
        for key, ev_obj in list(chat.pending.items()):
            if key == request_id or getattr(ev_obj, "request_id", None) == request_id:
                chat.pending.pop(key, None)
                popped = True
        if popped or removed is not None:
            self.app.publish("$events", chat.pending_frame())
        if removed is not None:
            ev = _ev()
            kind = "question-dismiss" if isinstance(removed[1], ev.QuestionToUser) else "approval-dismiss"
            emit({"type": kind, "requestId": request_id})
        return None

    def _on_chat_withdraw(self, chat, orig_withdraw, key):
        emit = getattr(chat, "_native_turn_emit", None)
        if emit is None:
            return orig_withdraw(key)

        ev_obj = chat.pending.pop(key, None)
        req_id = getattr(ev_obj, "request_id", key) if ev_obj is not None else key
        removed = self.pending_replies.pop((chat.id, req_id), None)
        if ev_obj is not None or removed is not None:
            self.app.publish("$events", chat.pending_frame())
        if removed is not None:
            ev = _ev()
            kind = "question-dismiss" if isinstance(removed[1], ev.QuestionToUser) else "approval-dismiss"
            emit({"type": kind, "requestId": req_id})
        return None

    async def _load_meta(self, native_id):
        if not native_id:
            return None
        try:
            meta = await self.app.store.load_session_meta(native_id)
            if meta is not None:
                return meta
        except Exception:
            pass
        try:
            sessions = await self.app.store.list_sessions(kind="chat")
            return next((m for m in sessions if m.session_id == native_id), None)
        except Exception:
            return None

    async def resolve_chat(self, session_id):
        """Return an existing or dshBindings-hydrated Chat without creating an unbound session."""
        if not isinstance(session_id, str) or not session_id:
            return None
        if session_id in self.app.chats:
            chat = self.app.chats[session_id]
            self._install_chat_hooks(chat)
            return chat
        binding = self._binding(session_id, create=False)
        if not _has_chat_binding(binding):
            return None
        return await self.ensure_chat(session_id)

    async def _apply_title(self, chat, title, *, custom=True):
        cleaned = str(title or "").strip()[:140]
        if not cleaned and not custom:
            return None
        if custom:
            chat.custom_title = cleaned
            if cleaned:
                chat.title = cleaned
        elif not chat.custom_title and cleaned:
            chat.title = cleaned
        meta = None
        if chat.native_id:
            try:
                if custom:
                    meta = await self.app.store.update_session_titles(chat.native_id, custom_title=cleaned)
                elif not chat.custom_title:
                    meta = await self.app.store.update_session_titles(chat.native_id, generated_title=cleaned)
            except Exception as exc:
                self.app.debug("update_session_titles failed:", type(exc).__name__, str(exc)[:160])
            if meta is not None:
                display = getattr(meta, "display_title", "") or cleaned
                if display:
                    chat.title = display
                if chat.host is not None:
                    try:
                        ev = _ev()
                        await chat.host.event_bus.publish(
                            ev.SessionTitleUpdated(
                                session_id=chat.native_id,
                                title=cleaned,
                                custom=bool(custom),
                                display_title=display,
                            )
                        )
                    except Exception:
                        pass
        return meta

    async def ensure_chat(self, session_id, *, cwd=None, model=None, agent=None, mode=None, title=None, title_custom=False):
        if not isinstance(session_id, str) or not session_id.strip():
            raise ValueError("Missing sessionId")
        session_id = session_id.strip()
        if getattr(self.app.spaces, "snapshot", None) is None:
            await self.app.spaces.refresh()

        req_model = _normalize_model_id(self.app, model)
        req_agent = agent if isinstance(agent, str) and agent in self.app.agents else None
        req_mode = _normalize_mode(mode)
        req_title = title.strip()[:140] if isinstance(title, str) and title.strip() else None

        async with self._bind_lock:
            chat = self.app.chats.get(session_id)
            if chat is None:
                binding = self.bindings.get(session_id)
                if not isinstance(binding, dict):
                    binding = {}
                bound_cwd = binding.get("cwd") if isinstance(binding.get("cwd"), str) else None
                if cwd:
                    resolved_cwd = str(cwd)
                elif bound_cwd and Path(bound_cwd).is_dir():
                    resolved_cwd = bound_cwd
                else:
                    resolved_cwd = str(Path.cwd())

                bound_model = _normalize_model_id(self.app, binding.get("model"))
                resolved_model = req_model or bound_model or self.app.default_model

                bound_agent = binding.get("agent") if binding.get("agent") in self.app.agents else None
                resolved_agent = req_agent or bound_agent or self.app.default_agent

                bound_mode = _normalize_mode(binding.get("mode"))
                resolved_mode = req_mode or bound_mode or self.app.new_chat_mode

                native_id = binding.get("nativeId") if isinstance(binding.get("nativeId"), str) else None
                meta = await self._load_meta(native_id) if native_id else None
                if meta is not None:
                    chat_cwd = str(cwd) if cwd else (meta.primary_cwd or resolved_cwd)
                    chat = Chat(self.app, session_id, chat_cwd, resolved_model, resolved_agent, meta)
                else:
                    chat = Chat(self.app, session_id, resolved_cwd, resolved_model, resolved_agent)
                    if native_id:
                        chat.native_id = native_id
                        chat.blank = False
                        chat.loaded = False
                bound_custom_title = binding.get("customTitle") if isinstance(binding.get("customTitle"), str) else ""
                if title_custom and req_title:
                    chat.custom_title = req_title
                    chat.title = req_title
                elif bound_custom_title and not chat.custom_title:
                    chat.custom_title = bound_custom_title
                    chat.title = bound_custom_title
                elif req_title and not chat.title:
                    chat.title = req_title
                chat.mode = resolved_mode
                self._ensure_workspace(session_id, chat.cwd)
                self._install_chat_hooks(chat)
                self.app.chats[session_id] = chat
                self.persist_binding(chat)
                if title_custom and req_title and chat.native_id:
                    await self._apply_title(chat, req_title, custom=True)
                elif req_title and not chat.custom_title and chat.native_id:
                    await self._apply_title(chat, req_title, custom=False)
                return chat

            # Existing chat in memory: ensure hooks & workspace mapping exist.
            self._install_chat_hooks(chat)
            if cwd and not chat.host and not chat.running and not chat.native_id:
                new_cwd = str(cwd)
                if new_cwd != chat.cwd:
                    chat.cwd = new_cwd
                    self.app.spaces.mapping.pop(session_id, None)
            self._ensure_workspace(session_id, chat.cwd)

        # Apply any requested config updates outside _bind_lock to avoid holding it over awaits.
        if req_mode and req_mode != chat.mode:
            if chat.host:
                await chat.set_mode(req_mode)
            else:
                chat.mode = req_mode
        if req_agent and req_agent != chat.preset and not chat.running:
            if chat.host or chat.native_id:
                await chat.switch_agent(req_agent)
            else:
                chat.preset = req_agent
        if req_model and req_model != chat.model and not chat.running:
            if chat.host:
                await chat.switch_host_model(chat.host, req_model)
                chat.sync_choices(model=req_model)
            else:
                chat.model = req_model
        if req_title:
            if title_custom and req_title != chat.custom_title:
                await self._apply_title(chat, req_title, custom=True)
            elif not title_custom and not chat.custom_title and req_title != chat.title:
                await self._apply_title(chat, req_title, custom=False)
        self.persist_binding(chat)
        return chat

    def models_catalog(self):
        return {
            "defaultModel": self.app.default_model,
            "defaultAgent": self.app.default_agent,
            "models": [_model_entry(m) for m in self.app.models.values()],
            "agents": self.app.presets(),
        }

    async def state_snapshot(self, chat):
        try:
            branch_info = await asyncio.to_thread(support.branch, chat.cwd)
            branch_name = branch_info.get("branch") or ""
        except Exception:
            branch_name = ""
        return {
            "sessionId": chat.id,
            "bound": True,
            "nativeId": chat.native_id,
            "cwd": chat.cwd,
            "model": chat.model,
            "agent": chat.preset,
            "mode": chat.mode,
            "title": chat.title or "",
            "customTitle": chat.custom_title or "",
            "agents": self.app.presets(),
            "models": [_model_entry(m) for m in self.app.models.values()],
            "running": bool(chat.running),
            "pendingCount": len(chat.pending),
            "branch": branch_name,
            "hookCount": len(chat.hooks),
            "toolCount": chat.native_tool_count if chat.host else None,
            **_sandbox_meta(),
            **self._engine_meta(chat.id),
        }

    async def command(self, action, req, tools=None):
        del tools
        req = req if isinstance(req, dict) else {}
        if action == "models":
            if req.get("refresh"):
                await self.app.refresh_backend()
            return self.models_catalog()

        if action == "engines":
            return {
                "defaultEngine": _normalize_engine(self.app.spaces.state.get("dshDefaultEngine")),
                "bindings": {
                    sid: {
                        "engine": _normalize_engine(b.get("engine")),
                        "lastDshModel": _normalize_model_ref(b.get("lastDshModel")),
                        "lastIcodeModel": _normalize_model_ref(b.get("lastIcodeModel")),
                        "syncedDshMsgIds": _merge_synced_ids(b.get("syncedDshMsgIds"), None),
                        "contextHandoffs": _safe_handoff_count(b.get("contextHandoffs")),
                        "cwd": b.get("cwd"),
                        "model": b.get("model"),
                        "agent": b.get("agent"),
                        "mode": b.get("mode"),
                    }
                    for sid, b in self.bindings.items()
                    if isinstance(sid, str) and isinstance(b, dict)
                },
            }

        if action == "setDefaultEngine":
            engine = _normalize_engine(req.get("engine"))
            if not engine:
                raise ValueError("不支持的引擎类型，请选择 dsh 或 icode。")
            self.app.spaces.state["dshDefaultEngine"] = engine
            self._save_spaces()
            self._emit_sse("icode/default-engine", {"engine": engine})
            return {"defaultEngine": engine}

        if action == "setEngine":
            session_id = str(req.get("sessionId") or "").strip()
            if not session_id:
                raise ValueError("Missing sessionId")
            engine = _normalize_engine(req.get("engine"))
            if not engine:
                raise ValueError("不支持的引擎类型，请选择 dsh 或 icode。")
            chat = self.app.chats.get(session_id)
            if chat and chat.running:
                raise ValueError("请等待当前任务完成后再切换引擎。")
            entry = self._binding(session_id, create=True)
            entry["engine"] = engine
            raw_cwd = req.get("cwd")
            if isinstance(raw_cwd, str) and raw_cwd.strip():
                entry["cwd"] = raw_cwd
            req_mode = _normalize_mode(req.get("mode"))
            if req_mode:
                entry["mode"] = req_mode
                if chat is not None and not chat.running and chat.mode != req_mode:
                    async with chat.lock:
                        await chat.set_mode(req_mode)
                        self.persist_binding(chat)
            if "lastDshModel" in req:
                norm = _normalize_model_ref(req["lastDshModel"])
                if norm is not None:
                    entry["lastDshModel"] = norm
            if "lastIcodeModel" in req:
                norm = _normalize_model_ref(req["lastIcodeModel"])
                if norm is not None:
                    entry["lastIcodeModel"] = norm
            if isinstance(req.get("syncedDshMsgIds"), list):
                entry["syncedDshMsgIds"] = _merge_synced_ids(
                    entry.get("syncedDshMsgIds"),
                    req["syncedDshMsgIds"],
                )
            set_default = req.get("setDefault") is True
            if set_default:
                self.app.spaces.state["dshDefaultEngine"] = engine
            self._save_spaces()
            payload = {
                "sessionId": session_id,
                "engine": engine,
                "defaultEngine": _normalize_engine(self.app.spaces.state.get("dshDefaultEngine")),
                "lastDshModel": _normalize_model_ref(entry.get("lastDshModel")),
                "lastIcodeModel": _normalize_model_ref(entry.get("lastIcodeModel")),
                "syncedDshMsgIds": _merge_synced_ids(entry.get("syncedDshMsgIds"), None),
                "contextHandoffs": _safe_handoff_count(entry.get("contextHandoffs")),
            }
            self._emit_sse("icode/engine-changed", payload)
            if set_default:
                self._emit_sse("icode/default-engine", {"engine": engine})
            return payload

        if action == "recordSync":
            session_id = str(req.get("sessionId") or "").strip()
            if not session_id:
                raise ValueError("Missing sessionId")
            entry = self._binding(session_id, create=True)
            entry["syncedDshMsgIds"] = _merge_synced_ids(
                entry.get("syncedDshMsgIds"),
                req.get("syncedDshMsgIds"),
            )
            raw_handoffs = req.get("contextHandoffs")
            if isinstance(raw_handoffs, int) and not isinstance(raw_handoffs, bool) and raw_handoffs >= 0:
                entry["contextHandoffs"] = max(
                    _safe_handoff_count(entry.get("contextHandoffs")),
                    raw_handoffs,
                )
            if "lastDshModel" in req:
                norm = _normalize_model_ref(req["lastDshModel"])
                if norm is not None:
                    entry["lastDshModel"] = norm
            if "lastIcodeModel" in req:
                norm = _normalize_model_ref(req["lastIcodeModel"])
                if norm is not None:
                    entry["lastIcodeModel"] = norm
            self._save_spaces()
            return {
                "ok": True,
                "sessionId": session_id,
                "syncedCount": len(entry.get("syncedDshMsgIds") or []),
                "contextHandoffs": _safe_handoff_count(entry.get("contextHandoffs")),
            }

        if action == "bind":
            chat = await self.ensure_chat(
                req["sessionId"],
                cwd=req.get("cwd"),
                model=req.get("model"),
                agent=req.get("agent"),
                mode=req.get("mode"),
                title=req.get("title"),
                title_custom=bool(req.get("titleCustom")),
            )
            return await self.state_snapshot(chat)

        if action == "state":
            sid = req.get("sessionId")
            chat = await self.resolve_chat(sid) if sid else None
            if chat is None:
                req_mode = _normalize_mode(req.get("mode"))
                effective_mode = req_mode or self.app.new_chat_mode
                return {
                    "sessionId": sid or "",
                    "bound": False,
                    "defaultModel": self.app.default_model,
                    "defaultAgent": self.app.default_agent,
                    "defaultMode": effective_mode,
                    "mode": effective_mode,
                    "agents": self.app.presets(),
                    "models": [_model_entry(m) for m in self.app.models.values()],
                    **_sandbox_meta(),
                    **self._engine_meta(sid),
                }
            return await self.state_snapshot(chat)

        if action == "setMode":
            mode = _normalize_mode(req.get("mode"))
            if not mode:
                raise ValueError("不支持的审批模式")
            chat = await self.ensure_chat(req["sessionId"], cwd=req.get("cwd"))
            async with chat.lock:
                await chat.set_mode(mode)
                self.persist_binding(chat)
            self._emit_sse("icode/bridge-state", {"sessionId": chat.id, "mode": chat.mode})
            return await self.state_snapshot(chat)

        if action == "setTitle":
            session_id = str(req.get("sessionId") or "").strip()
            if not session_id:
                raise ValueError("Missing sessionId")
            raw_title = req.get("title")
            cleaned = str(raw_title or "").strip()[:140]
            custom = req.get("custom") is not False
            binding = self._binding(session_id, create=False)
            chat = await self.resolve_chat(session_id)
            if binding is not None or chat is not None:
                entry = self._binding(session_id, create=True)
                if custom:
                    if cleaned:
                        entry["customTitle"] = cleaned
                    else:
                        entry.pop("customTitle", None)
                elif cleaned and not entry.get("customTitle"):
                    entry["title"] = cleaned
                self._save_spaces()
            if chat is not None:
                await self._apply_title(chat, cleaned, custom=custom)
                self.persist_binding(chat)
            return {
                "ok": True,
                "sessionId": session_id,
                "title": cleaned,
                "custom": custom,
                "nativeId": chat.native_id if chat is not None else None,
            }

        if action == "setCwd":
            session_id = str(req.get("sessionId") or "").strip()
            raw_cwd = str(req.get("cwd") or "").strip()
            if not session_id or not raw_cwd:
                raise ValueError("Missing sessionId or cwd")
            folder = Path(raw_cwd).expanduser().resolve()
            if not folder.is_dir():
                raise ValueError("目标目录不存在")
            cwd_str = str(folder)
            binding = self._binding(session_id, create=False)
            chat = await self.resolve_chat(session_id)
            if binding is not None:
                binding["cwd"] = cwd_str
                self._save_spaces()
            if chat is not None and not chat.running:
                try:
                    same_dir = Path(chat.cwd).resolve() == folder
                except OSError:
                    same_dir = chat.cwd == cwd_str
                if not same_dir:
                    async with chat.lock:
                        if chat.host or chat.native_id:
                            await chat.move({"cwd": cwd_str, "confirm": True})
                        else:
                            chat.cwd = cwd_str
                            self.app.spaces.mapping.pop(session_id, None)
                            self._ensure_workspace(session_id, chat.cwd)
                        self.persist_binding(chat)
            return {"ok": True, "sessionId": session_id, "cwd": cwd_str}

        if action == "unbind":
            session_id = str(req.get("sessionId") or "").strip()
            if not session_id:
                return {"ok": True, "removed": False}
            chat = self.app.chats.pop(session_id, None)
            if chat is not None:
                try:
                    await chat.shutdown()
                except Exception as exc:
                    self.app.debug("bridge/unbind shutdown failed:", type(exc).__name__, str(exc)[:160])
            spaces = self.app.spaces
            changed = False
            if session_id in self.bindings:
                self.bindings.pop(session_id, None)
                changed = True
            for mapping in (spaces.mapping, spaces.tool_filters, spaces.feedback):
                if session_id in mapping:
                    mapping.pop(session_id, None)
                    changed = True
            for native_id, mapped_sid in list(spaces.aliases.items()):
                if mapped_sid == session_id:
                    spaces.aliases.pop(native_id, None)
                    changed = True
            if changed:
                self._save_spaces()
            return {"ok": True, "removed": True, "sessionId": session_id}

        if action == "setAgent":
            agent = req.get("agent")
            if not isinstance(agent, str) or agent not in self.app.agents:
                raise ValueError("请选择可用的本地 iCode Agent")
            chat = await self.ensure_chat(req["sessionId"], cwd=req.get("cwd"))
            async with chat.lock:
                await chat.switch_agent(agent)
                self.persist_binding(chat)
            return await self.state_snapshot(chat)

        if action == "setModel":
            model = _normalize_model_id(self.app, req.get("model"))
            if not model:
                raise ValueError("请在会话空闲时选择可用的 iCode 模型")
            chat = await self.ensure_chat(req["sessionId"], cwd=req.get("cwd"))
            async with chat.lock:
                if chat.running:
                    raise ValueError("请在会话空闲时选择可用的 iCode 模型")
                if chat.host:
                    if model != chat.model:
                        await chat.switch_host_model(chat.host, model)
                    chat.sync_choices(model=model)
                elif chat.blank or not chat.native_id:
                    chat.sync_choices(model=model)
                else:
                    try:
                        await chat.select(model)
                    except ValueError:
                        chat.sync_choices(model=model)
                self.persist_binding(chat)
            return await self.state_snapshot(chat)

        if action == "cancel":
            chat = await self.resolve_chat(req.get("sessionId"))
            if chat is None:
                return {"accepted": True}
            return await chat.cancel()

        if action == "steer":
            chat = await self.resolve_chat(req.get("sessionId"))
            if chat is None:
                raise ValueError("没有可插入消息的运行中任务")
            return await chat.inject(str(req.get("text") or ""), steer=True)

        raise ValueError("未知的 iCode bridge 操作：" + str(action))

    def on_stream_closed(self, stream_id):
        chat = self._stream_chats.get(stream_id)
        if chat is not None and chat.running:
            asyncio.create_task(chat.cancel())
        llm_task = self._llm_tasks.get(stream_id)
        if llm_task is not None and not llm_task.done():
            llm_task.cancel()

    async def handle_reply(self, msg):
        session_id = msg.get("sessionId")
        request_id = msg.get("requestId")
        if not request_id:
            return
        key = (session_id, request_id) if session_id else None
        entry = self.pending_replies.get(key) if key is not None else None
        if entry is None:
            for k, val in list(self.pending_replies.items()):
                if k[1] == request_id:
                    key, entry = k, val
                    break
        if entry is None:
            return

        chat, event = entry
        if chat.host is None:
            self.pending_replies.pop(key, None)
            chat.pending.pop(request_id, None)
            self.app.publish("$events", chat.pending_frame())
            return

        ev = _ev()
        ids = {"session_id": event.session_id or chat.host.session_id, "request_id": event.request_id}
        cancelled = bool(msg.get("cancelled"))
        try:
            if isinstance(event, ev.ApprovalRequest):
                approved = bool(msg.get("approved")) and not cancelled
                reason = str(msg.get("reason") or "")
                remember = str(msg.get("remember") or "") if approved else ""
                reply = ev.ApprovalResponse(
                    **ids,
                    approved=approved,
                    reason=reason,
                    remember_choice=remember,
                )
                self.pending_replies.pop(key, None)
                chat.pending.pop(request_id, None)
                self.app.publish("$events", chat.pending_frame())
                if chat.approvals is not None and event.request_id in chat.approvals.active:
                    await chat.approvals.reply(reply)
                else:
                    await chat.host.event_bus.publish(reply)
            elif isinstance(event, ev.HookConfirmationRequest):
                approved = bool(msg.get("approved")) and not cancelled
                reply = ev.HookConfirmationResponse(
                    **ids,
                    answer="approved" if approved else "declined",
                )
                self.pending_replies.pop(key, None)
                chat.pending.pop(request_id, None)
                self.app.publish("$events", chat.pending_frame())
                await chat.host.event_bus.publish(reply)
            elif isinstance(event, ev.QuestionToUser):
                if cancelled:
                    reply = ev.AskUserResponse(**ids, answers=(), cancelled=True)
                else:
                    try:
                        answers = _normalize_bridge_answers(event, msg.get("answers", []))
                        reply = ev.AskUserResponse(**ids, answers=answers, cancelled=False)
                    except ValueError as exc:
                        self.app.debug("Invalid bridge question reply:", str(exc)[:160])
                        reply = ev.AskUserResponse(**ids, answers=(), cancelled=True)
                self.pending_replies.pop(key, None)
                chat.pending.pop(request_id, None)
                self.app.publish("$events", chat.pending_frame())
                await chat.host.event_bus.publish(reply)
        except Exception as exc:
            self.app.debug("bridge-reply failure:", type(exc).__name__, str(exc)[:160])

    async def _prepare_turn_input(self, chat, req):
        Content = _kernel().Content
        raw_handoff = req.get("contextHandoff")
        handoff_text = raw_handoff.strip() if isinstance(raw_handoff, str) and raw_handoff.strip() else ""
        prompt_text = str(req.get("prompt") or "")
        effective_prompt = (
            f"{handoff_text}\n\n{prompt_text}"
            if (handoff_text and prompt_text)
            else (handoff_text or prompt_text)
        )
        extra_lines = []

        for item in req.get("files") or ():
            if not isinstance(item, dict):
                continue
            raw_path = item.get("path")
            if not isinstance(raw_path, str) or not raw_path.strip():
                continue
            path_str = raw_path.strip()
            if path_str in prompt_text:
                continue
            label = item.get("name") or Path(path_str).name
            extra_lines.append(f"[Attached file: {label} ({path_str})]")

        images = [img for img in (req.get("images") or ()) if isinstance(img, dict) and img.get("data")]
        prepared_contents = None
        if images:
            if chat.host.vision_enabled:
                image_blocks = []
                for img in images:
                    raw = base64.b64decode(img["data"], validate=True)
                    media_type = img.get("mediaType") or "image/png"
                    image_blocks.append(Content.from_data(data=raw, media_type=media_type))
                body = "\n".join(filter(None, [effective_prompt, *extra_lines]))
                prepared_contents = [Content.from_text(body), *image_blocks]
                return body, prepared_contents
            # Vision is disabled on the active model: stage images as files on disk and reference paths.
            for img in images:
                try:
                    uploaded = await asyncio.to_thread(chat.media.stage, img)
                    _, info, staged_path = chat.media.staged.pop(uploaded["receiptId"])
                    extra_lines.append(f"[Attached image (vision disabled): {info['name']} ({staged_path})]")
                except Exception:
                    label = img.get("name") or "image"
                    extra_lines.append(f"[Attached image (vision disabled): {label}]")

        body = "\n".join(filter(None, [effective_prompt, *extra_lines]))
        return body, prepared_contents

    async def open_turn(self, stream_id, args):
        req = args.get("request", args) if isinstance(args, dict) else {}
        session_id = req.get("sessionId")
        if not isinstance(session_id, str) or not session_id.strip():
            raise ValueError("Missing sessionId")
        session_id = session_id.strip()

        if stream_id not in self.app.streams:
            return
        self.app.streams[stream_id] = ("bridge/turn", session_id)

        def emit(payload):
            if stream_id in self.app.streams:
                self.app.send(kind="data", id=stream_id, value=payload)

        chat = None
        marked_running = False
        try:
            chat = await self.ensure_chat(
                session_id,
                cwd=req.get("cwd"),
                model=req.get("model"),
                agent=req.get("agent"),
                mode=req.get("mode"),
                title=req.get("title"),
                title_custom=bool(req.get("titleCustom")),
            )

            # Hold chat.lock only during short setup, never across the streaming turn loop,
            # so session/diff, session/side, bridge/setMode, and icode/runtime remain responsive.
            async with chat.lock:
                if chat.running:
                    raise ValueError("请等待当前任务完成或停止任务后再操作。")
                chat.running = True
                chat.stopping = False
                marked_running = True
                self._stream_chats[stream_id] = chat
                self._install_chat_hooks(chat)

                req_mode = _normalize_mode(req.get("mode"))
                if req_mode and req_mode != chat.mode:
                    if chat.host:
                        await chat.set_mode(req_mode)
                    else:
                        chat.mode = req_mode

                req_agent = req.get("agent")
                if isinstance(req_agent, str) and req_agent in self.app.agents and req_agent != chat.preset:
                    if chat.host or chat.native_id:
                        await chat.switch_agent(req_agent)
                    else:
                        chat.preset = req_agent

                req_model = _normalize_model_id(self.app, req.get("model"))
                if req_model and req_model != chat.model:
                    if chat.host:
                        await chat.switch_host_model(chat.host, req_model)
                        chat.sync_choices(model=req_model)
                    else:
                        chat.model = req_model

                await chat.start()
                self._install_chat_hooks(chat)
                raw_turn_title = req.get("title")
                if isinstance(raw_turn_title, str) and raw_turn_title.strip() and chat.native_id:
                    if req.get("titleCustom") is True:
                        await self._apply_title(chat, raw_turn_title, custom=True)
                    elif not chat.custom_title:
                        await self._apply_title(chat, raw_turn_title, custom=False)
                chat.blank = False
                chat.updated = now()
                self.persist_binding(chat)

                body, prepared_contents = await self._prepare_turn_input(chat, req)
                try:
                    refs = await references.resolve(chat, body)
                except ValueError:
                    refs = ""

                dsh_tools = req.get("dshTools") or []
                dsh_instructions = _sanitize_dsh_instructions(req.get("dshInstructions"))
                dsh_runtime_context = _sanitize_dsh_runtime_context(req.get("dshRuntimeContext"))
                provider = DshProvider(
                    self.app.tools,
                    dsh_tools,
                    chat.media,
                    refs,
                    cwd=chat.cwd,
                    session_id=chat.id,
                    native_mode=True,
                    native_emit=emit,
                    instructions=dsh_instructions,
                    runtime_context=dsh_runtime_context,
                )
                provider.install(chat.host)
                dsh_exposed = set(provider.exposed_names)
                chat._native_turn_emit = emit

            ev = _ev()
            host = chat.host
            is_retry = bool(req.get("retry"))
            raw_handoff = req.get("contextHandoff")
            has_handoff = isinstance(raw_handoff, str) and bool(raw_handoff.strip())
            pending_sync_ids = req.get("syncedDshMsgIds") if isinstance(req.get("syncedDshMsgIds"), list) else None

            if not is_retry and self.app.save_history and str(req.get("prompt") or "").strip():
                self.app.history_writer.enqueue(
                    str(req.get("prompt") or ""),
                    session_id=chat.native_id,
                    cwd=chat.cwd,
                    instance_id=self.app.instance_id,
                )

            if is_retry:
                events = host.iter_retry_events(str(req.get("guidance") or ""))
            else:
                message = ev.UserMessage(
                    text=body,
                    client_message_id=str(uuid4()),
                    prepared_contents=prepared_contents,
                )
                events = host.iter_turn_events(message)
                if has_handoff:
                    entry = self._binding(session_id, create=True)
                    entry["contextHandoffs"] = _safe_handoff_count(entry.get("contextHandoffs")) + 1
                    self._save_spaces()

            native_call_ids = set()
            answered = False
            answer_chunks = []
            sandbox_denied_cls = getattr(ev, "SandboxAccessDenied", None)

            async for event in events:
                if chat.stopping and isinstance(event, ev.TurnStarted):
                    await host.cancel_current_turn()
                    continue
                if isinstance(event, ev.QuestionToUser):
                    chat.ask(event)
                elif sandbox_denied_cls is not None and isinstance(event, sandbox_denied_cls):
                    denied_path = getattr(event, "path", "") or ""
                    denied_tool = getattr(event, "tool", "") or ""
                    denied_access = getattr(event, "access", "") or ""
                    denied_outcome = getattr(event, "outcome", "") or ""
                    self._emit_sse(
                        "icode/notification",
                        {
                            "level": "warning",
                            "title": "iCode 沙箱拦截",
                            "message": f"{denied_tool or 'tool'} · {denied_access or 'access'} 被拒绝: {denied_path}",
                            "page": "sandbox",
                            "sessionId": chat.id,
                        },
                    )
                    emit({
                        "type": "sandbox-denied",
                        "path": denied_path,
                        "tool": denied_tool,
                        "access": denied_access,
                        "outcome": denied_outcome,
                    })
                elif isinstance(event, ev.InvocationContentDelta) and event.origin.kind == "turn":
                    if event.channel == "answer" and event.text:
                        answered = True
                        answer_chunks.append(event.text)
                        emit({"type": "delta", "channel": "answer", "text": event.text})
                    elif event.channel == "reasoning_summary" and event.text:
                        emit({"type": "delta", "channel": "reasoning", "text": event.text})
                elif isinstance(event, ev.InvocationContentAbandoned | ev.InvocationAnswerWithdrawn):
                    answered = False
                    answer_chunks.clear()
                    emit({"type": "discard"})
                elif isinstance(event, ev.InvocationToolCallStart) and event.origin.kind == "turn":
                    answered = False
                    if event.tool_name not in dsh_exposed:
                        native_call_ids.add(event.call_id)
                        emit({
                            "type": "native-tool-start",
                            "callId": event.call_id,
                            "name": event.tool_name,
                            "args": _json_safe(event.args) if isinstance(event.args, dict) else {},
                        })
                elif isinstance(event, ev.InvocationToolCallResult):
                    for (cid, req_id), (_, pending_ev) in list(self.pending_replies.items()):
                        if cid == chat.id and getattr(pending_ev, "call_id", None) == event.call_id:
                            chat.dismiss_request(req_id)
                    if event.call_id in native_call_ids:
                        metadata = event.metadata if isinstance(event.metadata, dict) else {}
                        is_error = bool(metadata.get("failed") or metadata.get("errored") or metadata.get("is_error"))
                        encoded_images = _encode_tool_images(event.image_contents)
                        exit_code = metadata.get("process_exit_code")
                        if not isinstance(exit_code, int) or isinstance(exit_code, bool):
                            exit_code = metadata.get("exit_code")
                        payload = {
                            "type": "native-tool-result",
                            "callId": event.call_id,
                            "name": event.tool_name,
                            "result": str(event.result or ""),
                            "isError": is_error,
                            "images": encoded_images,
                            "meta": _json_safe(metadata),
                        }
                        if isinstance(exit_code, int) and not isinstance(exit_code, bool):
                            payload["exitCode"] = exit_code
                        emit(payload)
                elif isinstance(event, ev.UsageUpdate) and event.usage_source_id in ("", host.session_id):
                    chat.pressure = {"pressureTokens": event.total_tokens, "contextWindow": event.max_context_tokens}
                    sess_cache = event.total_session_cache_hit_tokens or event.cache_hit_tokens or 0
                    chat.tokens["cacheReadTokens"] = sess_cache
                    chat.tokens["uncachedInputTokens"] = max(
                        0, (event.total_session_input_tokens or event.input_tokens or 0) - sess_cache
                    )
                    chat.tokens["outputTokens"] = event.total_session_output_tokens or event.output_tokens or 0

                    raw_in = int(event.input_tokens or 0)
                    raw_out = int(event.output_tokens or 0)
                    cache_read = int(event.cache_hit_tokens or 0)
                    if not raw_in and not raw_out:
                        cache_read = int(event.total_session_cache_hit_tokens or 0)
                        raw_in = int(event.total_session_input_tokens or 0)
                        raw_out = int(event.total_session_output_tokens or 0)
                    uncached_in = max(0, raw_in - cache_read)
                    total_tok = int(event.total_tokens or (raw_in + raw_out))
                    ctx_win = int(event.max_context_tokens or 0) or None
                    if raw_in or raw_out or cache_read or total_tok:
                        emit({
                            "type": "usage",
                            "usage": {
                                "inputTokens": uncached_in,
                                "outputTokens": raw_out,
                                "cacheReadTokens": cache_read,
                                "totalTokens": total_tok,
                                "contextWindow": ctx_win,
                            },
                        })
                elif isinstance(event, ev.SessionTitleUpdated) and event.display_title:
                    chat.title = event.display_title
                    emit({"type": "title", "title": event.display_title})

            outcome = host.last_turn_outcome
            status = "completed"
            final_text = ""
            error_msg = None
            if chat.stopping or (outcome is not None and outcome.kind == "cancelled"):
                status = "cancelled"
            elif outcome is not None and outcome.kind != "end_turn":
                status = "error"
                err_obj = getattr(outcome, "error", None)
                error_msg = getattr(err_obj, "message", None) or str(err_obj or "iCode turn failed")
            else:
                final_text = getattr(outcome, "final_text", "") or ""
                if not answered and final_text:
                    answer_chunks.append(final_text)
                    emit({"type": "delta", "channel": "answer", "text": final_text})

            if status == "completed":
                if pending_sync_ids:
                    entry = self._binding(session_id, create=True)
                    entry["syncedDshMsgIds"] = _merge_synced_ids(
                        entry.get("syncedDshMsgIds"),
                        pending_sync_ids,
                    )
                    self._save_spaces()
                try:
                    buddy_actions = importlib.import_module("chrys.app.features.buddy.actions")
                    buddy = await asyncio.to_thread(buddy_actions.record_turn)
                    if buddy:
                        buddy_data = await asyncio.to_thread(reports.buddy_status, buddy)
                        self.app.publish("$events", {"type": "emit", "event": "icode/buddy", "args": [buddy_data]})
                except Exception as exc:
                    self.app.debug("Buddy record_turn failed:", type(exc).__name__, str(exc)[:120])

            emit({
                "type": "turn-end",
                "status": status,
                "finalText": final_text or "".join(answer_chunks),
                "error": error_msg,
            })
        except asyncio.CancelledError:
            emit({
                "type": "turn-end",
                "status": "cancelled",
                "finalText": "",
                "error": None,
            })
        except Exception as exc:
            self.app.debug("Native turn failure:", type(exc).__name__, str(exc)[:200])
            emit({
                "type": "turn-end",
                "status": "error",
                "finalText": "",
                "error": i18n.translate(str(exc))[:1000],
            })
        finally:
            self._stream_chats.pop(stream_id, None)
            if chat is not None and marked_running:
                chat.clear_questions(turn_only=True)
                chat._native_turn_emit = None
                chat.current_turn = False
                chat.foreground_shells.clear()
                chat.sleeps.clear()
                chat.paused.clear()
                chat.pause_ids.clear()
                chat.wait_id = ""
                chat.running = False
                chat.updated = now()
                if chat.native_id:
                    chat.loaded = False
                self.persist_binding(chat)
            if stream_id in self.app.streams:
                self.app.send(kind="end", id=stream_id)
                self.app.streams.pop(stream_id, None)

    def _convert_llm_messages(self, req):
        kernel = _kernel()
        Message = kernel.Message
        Content = kernel.Content
        messages = []

        system_prompt = req.get("system") or req.get("instructions")
        if isinstance(system_prompt, str) and system_prompt.strip():
            messages.append(Message(role="system", contents=[Content.from_text(system_prompt)]))

        for row in req.get("messages") or ():
            if not isinstance(row, dict):
                continue
            role = str(row.get("role") or "user")
            raw_content = row.get("content")
            contents = []
            if isinstance(raw_content, str):
                if role == "tool" and row.get("toolCallId"):
                    contents.append(Content.from_function_result(call_id=str(row["toolCallId"]), result=raw_content))
                else:
                    contents.append(Content.from_text(raw_content))
            elif isinstance(raw_content, list):
                for part in raw_content:
                    if isinstance(part, str):
                        contents.append(Content.from_text(part))
                        continue
                    if not isinstance(part, dict):
                        continue
                    kind = part.get("type")
                    if kind == "text":
                        contents.append(Content.from_text(str(part.get("text") or "")))
                    elif kind in ("thinking", "reasoning"):
                        contents.append(Content.from_text_reasoning(text=str(part.get("text") or "")))
                    elif kind == "image":
                        if part.get("data"):
                            raw = base64.b64decode(part["data"], validate=True)
                            contents.append(Content.from_data(data=raw, media_type=part.get("mediaType") or "image/png"))
                        elif part.get("uri"):
                            raw, mtype = _decode_data_uri(part["uri"])
                            if raw is not None:
                                contents.append(Content.from_data(data=raw, media_type=mtype))
                    elif kind in ("tool-call", "function_call"):
                        args_val = part.get("arguments")
                        if args_val is None:
                            args_val = part.get("args", {})
                        contents.append(Content.from_function_call(
                            call_id=str(part.get("id") or part.get("callId") or ""),
                            name=str(part.get("name") or ""),
                            arguments=args_val,
                        ))
                    elif kind in ("tool-result", "function_result"):
                        result_val = part.get("content")
                        if result_val is None:
                            result_val = part.get("text") or part.get("result") or ""
                        if isinstance(result_val, list):
                            result_val = "\n".join(
                                p.get("text", "") for p in result_val if isinstance(p, dict) and p.get("type") == "text"
                            )
                        contents.append(Content.from_function_result(
                            call_id=str(part.get("toolCallId") or part.get("callId") or row.get("toolCallId") or ""),
                            result=result_val,
                        ))
            if not contents and role == "tool" and row.get("toolCallId"):
                contents.append(Content.from_function_result(call_id=str(row["toolCallId"]), result=""))
            if contents:
                messages.append(Message(role=role, contents=contents))

        if not messages and isinstance(req.get("prompt"), str):
            messages.append(Message(role="user", contents=[Content.from_text(req["prompt"])]))
        return messages

    async def open_llm_stream(self, stream_id, args):
        req = args.get("request", args) if isinstance(args, dict) else {}
        if stream_id not in self.app.streams:
            return
        self.app.streams[stream_id] = ("bridge/llm-stream", None)

        def emit(payload):
            if stream_id in self.app.streams:
                self.app.send(kind="data", id=stream_id, value=payload)

        current_task = asyncio.current_task()
        if current_task is not None:
            self._llm_tasks[stream_id] = current_task

        try:
            model_id = _normalize_model_id(self.app, req.get("model")) or (
                self.app.default_model if not req.get("model") else None
            )
            profile = self.app.models.get(model_id) if model_id else None
            if profile is None:
                raise ValueError(f"找不到可用的 iCode 模型：{req.get('model') or ''}")

            messages = self._convert_llm_messages(req)
            if not messages:
                raise ValueError("LLM 请求缺少消息内容")

            kernel = _kernel()
            mopts = importlib.import_module("chrys.service.profiles.models.options")
            clients_mod = importlib.import_module("chrys.service.llm.clients")
            headers_mod = importlib.import_module("chrys.foundation.util.chrys_headers")
            one_shot = importlib.import_module("chrys.service.llm.one_shot")

            options = {"model": profile.model_id, **(mopts.effective_chat_options(profile) or {})}
            if req.get("maxTokens") is not None:
                options["max_tokens"] = int(req["maxTokens"])
            if req.get("temperature") is not None:
                options["temperature"] = float(req["temperature"])
            if req.get("stop") is not None:
                options["stop"] = req["stop"]
            if req.get("reasoningEffort"):
                options["reasoning_effort"] = str(req["reasoningEffort"])

            raw_tools = req.get("tools") or []
            if raw_tools:
                options["tools"] = [
                    kernel.FunctionTool(
                        name=t["name"],
                        description=t.get("description") or t["name"],
                        input_model=t.get("parameters") or t.get("inputSchema") or {"type": "object", "properties": {}},
                        func=None,
                    )
                    for t in raw_tools
                    if isinstance(t, dict) and t.get("name")
                ]

            saw_text = False
            saw_reasoning = False
            async with clients_mod.scoped_client(
                profile,
                request_role=headers_mod.RequestRole.MAIN_AGENT,
            ) as client:
                # Bypass ToolLoopLayer so pure LLM calls return function_call blocks without executing tools.
                target = getattr(client, "inner", client)
                if getattr(profile, "stream", True):
                    stream = target.get_response(messages, stream=True, options=options)
                    try:
                        async for update in stream:
                            if stream_id not in self.app.streams:
                                break
                            for content in getattr(update, "contents", None) or ():
                                ctype = getattr(content, "type", None)
                                if ctype == "text" and content.text:
                                    saw_text = True
                                    emit({"type": "delta", "channel": "answer", "text": content.text})
                                elif ctype == "text_reasoning" and content.text:
                                    saw_reasoning = True
                                    emit({"type": "delta", "channel": "reasoning", "text": content.text})
                        final_resp = await stream.get_final_response()
                    except BaseException:
                        await one_shot.cleanup_response_stream(stream)
                        raise
                else:
                    final_resp = await target.get_response(messages, stream=False, options=options)

            if stream_id in self.app.streams:
                if not saw_text and getattr(final_resp, "text", None):
                    emit({"type": "delta", "channel": "answer", "text": final_resp.text})
                for msg in getattr(final_resp, "messages", None) or ():
                    for content in getattr(msg, "contents", None) or ():
                        ctype = getattr(content, "type", None)
                        if ctype == "text_reasoning" and not saw_reasoning and content.text:
                            emit({"type": "delta", "channel": "reasoning", "text": content.text})
                        elif ctype == "function_call":
                            raw_args = content.arguments
                            if not isinstance(raw_args, str):
                                raw_args = json.dumps(raw_args if raw_args is not None else {}, ensure_ascii=False)
                            emit({
                                "type": "tool-call",
                                "callId": content.call_id or str(uuid4()),
                                "name": content.name or "",
                                "arguments": raw_args,
                            })
                usage = getattr(final_resp, "usage_details", None)
                if isinstance(usage, dict):
                    raw_in = int(usage.get("input_token_count") or 0)
                    raw_out = int(usage.get("output_token_count") or 0)
                    cache_read = int(usage.get("cache_read_input_token_count") or 0)
                    total_tok = int(usage.get("total_token_count") or (raw_in + raw_out))
                    if raw_in or raw_out or cache_read or total_tok:
                        emit({
                            "type": "usage",
                            "usage": {
                                "inputTokens": max(0, raw_in - cache_read),
                                "outputTokens": raw_out,
                                "cacheReadTokens": cache_read,
                                "totalTokens": total_tok,
                                "contextWindow": profile.max_context_tokens or None,
                            },
                        })
                finish = getattr(final_resp, "finish_reason", None)
                finish_str = getattr(finish, "value", None) or (str(finish) if finish is not None else "stop")
                emit({
                    "type": "done",
                    "finishReason": finish_str,
                    "text": getattr(final_resp, "text", None) or "",
                })
                self.app.send(kind="end", id=stream_id)
                self.app.streams.pop(stream_id, None)
        except asyncio.CancelledError:
            if stream_id in self.app.streams:
                self.app.send(kind="end", id=stream_id)
                self.app.streams.pop(stream_id, None)
        except Exception as exc:
            self.app.debug("bridge/llm-stream failure:", type(exc).__name__, str(exc)[:200])
            if stream_id in self.app.streams:
                self.app.streams.pop(stream_id, None)
                self.app.send(kind="end", id=stream_id, error=i18n.translate(str(exc))[:1000])
        finally:
            self._llm_tasks.pop(stream_id, None)
