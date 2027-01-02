"""Native DSH 0.4 <-> iCode 0.43.0 bridge (session binding, streaming turns, pure LLM calls).

Architecture:
- ``BindingStore``: persists ``dshBindings`` and workspace aliases safely (catching both
  ``OSError`` and ``ValueError`` from view write-lock contention).
- ``NativeInteractionDelegate``: Strategy plugged into ``Chat.interaction_delegate`` during
  active native turns (no instance monkey-patching on ``Chat`` methods).
- ``convert_llm_messages`` + LLM stream helpers: translates DSH ``LlmMessage[]`` (including
  array-content ``tool`` messages) and streams pure completions via ``bridge/llm-stream``.
- ``NativeBridge``: thin facade wiring ``_BRIDGE_ACTIONS`` for ``bridge/*`` commands,
  modular ``open_turn`` / ``open_llm_stream`` pipelines, and tracked cancellation tasks.

Important: this module intentionally contains NO literal ``from chrys...`` import
statements so ``compat.evaluate()`` preserves its exact literal import baseline.
All runtime chrys imports here are registered in ``compat.RUNTIME_EXPORTS``.
"""
from __future__ import annotations

import asyncio
import base64
import importlib
import json
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from uuid import uuid4

import i18n
import references
import reports
import support
from engine import (
    Chat,
    is_synthetic_model_id,
    resolve_dsh_proxy_profile,
    resolve_effort_profile,
)
from helpers import safe_err_message, to_plain, validate_session_id
from interactions import normalized_question_answers
from journal import now
from rpc import ActionRouter
from tools_bridge import DshProvider

VALID_MODES = frozenset({"manual", "auto", "bypass"})
VALID_ENGINES = frozenset({"dsh", "icode"})
_REASONING_EFFORTS = ("low", "medium", "high", "max")
_MAX_DSH_INSTRUCTION_ENTRIES = 64
_MAX_DSH_INSTRUCTION_CHARS = 65536
_MAX_DSH_RUNTIME_CONTEXT_CHARS = 32768


def _normalize_engine(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    cleaned = value.strip().lower()
    return cleaned if cleaned in VALID_ENGINES else None


def _normalize_model_ref(value: Any) -> dict[str, str] | None:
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


def _merge_synced_ids(existing: Any, incoming: Any, cap: int = 500) -> list[str]:
    seen: set[str] = set()
    merged: list[str] = []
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
    return merged[-cap:] if cap > 0 and len(merged) > cap else merged


def _safe_handoff_count(value: Any) -> int:
    if isinstance(value, bool):
        return 0
    if isinstance(value, int):
        return max(0, value)
    try:
        return max(0, int(value or 0))
    except (TypeError, ValueError):
        return 0


def _has_chat_binding(binding: Any) -> bool:
    return isinstance(binding, dict) and (
        bool(binding.get("nativeId"))
        or isinstance(binding.get("model"), str)
        or isinstance(binding.get("agent"), str)
        or isinstance(binding.get("mode"), str)
    )


def _summarize_approval_args(args: Any, limit: int = 240) -> str:
    if not isinstance(args, dict) or not args:
        return ""
    for key in (
        "command", "cmd", "path", "file_path", "target",
        "old_path", "new_path", "url", "pattern", "query",
    ):
        val = args.get(key)
        if isinstance(val, str) and val.strip():
            compact = " ".join(val.strip().split())
            if len(compact) > limit:
                compact = compact[: limit - 1] + "…"
            return f"{key}: {compact}"
    try:
        raw = json.dumps(to_plain(args), ensure_ascii=False)
    except Exception:
        return ""
    if raw == "{}":
        return ""
    return raw if len(raw) <= limit else raw[: limit - 1] + "…"


def _sanitize_dsh_instructions(raw: Any) -> list[str]:
    if isinstance(raw, str):
        items = [raw]
    elif isinstance(raw, (list, tuple)):
        items = list(raw)
    else:
        return []
    result: list[str] = []
    seen: set[str] = set()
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


def _sanitize_dsh_runtime_context(raw: Any) -> str:
    if not isinstance(raw, str):
        return ""
    cleaned = raw.strip()
    return cleaned[:_MAX_DSH_RUNTIME_CONTEXT_CHARS] if cleaned else ""


def _ev():
    return importlib.import_module("chrys.foundation.events.types")


def _kernel():
    return importlib.import_module("chrys.kernel")


def _validate_session_id(session_id: Any) -> str:
    return validate_session_id(session_id)


def _require_session_id(req: dict[str, Any]) -> str:
    session_id = req.get("sessionId")
    if not isinstance(session_id, str) or not session_id.strip():
        raise ValueError("Missing sessionId")
    return _validate_session_id(session_id)


def _positive_int(value: Any) -> int | None:
    if isinstance(value, int) and not isinstance(value, bool) and value > 0:
        return int(value)
    return None


def _normalize_mode(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    cleaned = value.strip().removeprefix("icode-")
    if cleaned == "danger-full-access":
        cleaned = "bypass"
    return cleaned if cleaned in VALID_MODES else None


def _normalize_model_id(app: Any, value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    raw = value.strip()
    if not raw:
        return None
    if raw in app.models:
        return raw
    stripped = raw.removeprefix("icode/")
    return stripped if stripped != raw and stripped in app.models else None


def _extract_default_effort(profile: Any) -> str | None:
    default_effort = getattr(profile, "reasoning_effort", None)
    if isinstance(default_effort, str) and default_effort:
        return default_effort
    raw_opts = getattr(profile, "chat_options", "") or ""
    if not isinstance(raw_opts, str) or not raw_opts.strip():
        return None
    try:
        opts = json.loads(raw_opts)
    except ValueError:
        return None
    if not isinstance(opts, dict):
        return None
    if isinstance(opts.get("reasoning_effort"), str) and opts["reasoning_effort"]:
        return opts["reasoning_effort"]
    reasoning = opts.get("reasoning")
    if isinstance(reasoning, dict) and isinstance(reasoning.get("effort"), str) and reasoning["effort"]:
        return reasoning["effort"]
    return None


def _model_entry(profile: Any) -> dict[str, Any]:
    ctx_raw = getattr(profile, "max_context_tokens", None)
    if ctx_raw is None:
        ctx_raw = getattr(profile, "context_window", None)
    default_effort = _extract_default_effort(profile)
    reasoning_efforts = list(_REASONING_EFFORTS) if default_effort else []
    if default_effort and default_effort not in reasoning_efforts:
        reasoning_efforts.append(default_effort)
    return {
        "id": profile.id,
        "name": profile.name or profile.model_id or profile.id,
        "description": profile.model_id or "",
        "contextWindow": _positive_int(ctx_raw),
        "maxTokens": _positive_int(getattr(profile, "max_output_tokens", None)),
        "vision": bool(getattr(profile, "vision", False)),
        "reasoningEfforts": reasoning_efforts,
        "defaultEffort": default_effort,
    }


def _encode_single_tool_image(item: Any) -> dict[str, str] | None:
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
        return {"data": b64, "mediaType": header or media_type or "image/png"}
    if isinstance(data, (bytes, bytearray)):
        return {"data": base64.b64encode(data).decode("ascii"), "mediaType": media_type or "image/png"}
    if isinstance(data, str) and data:
        return {"data": data, "mediaType": media_type or "image/png"}
    return None


def _encode_tool_images(images: Any) -> list[dict[str, str]]:
    return [encoded for item in (images or ()) if (encoded := _encode_single_tool_image(item)) is not None]


def _order_answer_dict(event: Any, raw_answers: dict[str, Any]) -> list[Any]:
    ordered = []
    for idx, question in enumerate(event.questions):
        val = raw_answers.get(str(idx))
        if val is None and question.header:
            val = raw_answers.get(question.header)
        if val is None:
            val = raw_answers.get(question.question)
        ordered.append(val)
    return ordered


def _normalize_bridge_answers(event: Any, raw_answers: Any):
    if isinstance(raw_answers, dict):
        raw_answers = _order_answer_dict(event, raw_answers)
    if not isinstance(raw_answers, (list, tuple)):
        raise ValueError("Invalid answers format")

    if raw_answers and isinstance(raw_answers[0], dict):
        first = raw_answers[0]
        if "selected" in first or "custom" in first:
            rows = [
                {
                    "id": str(row["id"]) if isinstance(row, dict) and row.get("id") is not None else str(i),
                    "selected": (row.get("selected") or []) if isinstance(row, dict) else [],
                    "custom": row.get("custom") if isinstance(row, dict) else None,
                }
                for i, row in enumerate(raw_answers)
            ]
            return normalized_question_answers(event, rows, dsh_wire=True)
        if "values" in first or "note" in first:
            rows = [
                {
                    "values": (row.get("values") or []) if isinstance(row, dict) else [],
                    "note": ("" if row.get("note") is None else row.get("note")) if isinstance(row, dict) else "",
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


def _decode_data_uri(uri: Any) -> tuple[bytes | None, str | None]:
    if not isinstance(uri, str) or not uri.startswith("data:") or ";base64," not in uri:
        return None, None
    media_type, b64 = uri[5:].split(";base64,", 1)
    return base64.b64decode(b64, validate=True), media_type or "image/png"


def _extract_tool_result_value(part: dict[str, Any]) -> Any:
    result_val = part.get("content")
    if result_val is None:
        result_val = part.get("text") or part.get("result") or ""
    if isinstance(result_val, list):
        return "\n".join(
            p.get("text", "") for p in result_val if isinstance(p, dict) and p.get("type") == "text"
        )
    return result_val


def _convert_tool_message(content_cls: Any, tool_call_id: Any, raw_content: Any) -> list[Any]:
    """Collapse DSH ToolMessage content into Content.from_function_result(call_id=...)."""
    call_id = str(tool_call_id)
    if isinstance(raw_content, str):
        return [content_cls.from_function_result(call_id=call_id, result=raw_content)]
    if not isinstance(raw_content, list):
        return [content_cls.from_function_result(call_id=call_id, result="")]

    explicit_results = [
        part for part in raw_content
        if isinstance(part, dict) and part.get("type") in ("tool-result", "function_result")
    ]
    if explicit_results:
        return [
            content_cls.from_function_result(
                call_id=str(part.get("toolCallId") or part.get("callId") or call_id),
                result=_extract_tool_result_value(part),
            )
            for part in explicit_results
        ]

    text_parts = [
        part if isinstance(part, str) else str(part.get("text") or "")
        for part in raw_content
        if isinstance(part, str) or (isinstance(part, dict) and part.get("type") == "text")
    ]
    return [content_cls.from_function_result(call_id=call_id, result="\n".join(text_parts))]


def _convert_image_part(content_cls: Any, part: dict[str, Any]) -> Any | None:
    if part.get("data"):
        raw = base64.b64decode(part["data"], validate=True)
        return content_cls.from_data(data=raw, media_type=part.get("mediaType") or "image/png")
    if part.get("uri"):
        raw, mtype = _decode_data_uri(part["uri"])
        if raw is not None:
            return content_cls.from_data(data=raw, media_type=mtype)
    return None


def _convert_content_part(content_cls: Any, part: Any) -> Any | None:
    if isinstance(part, str):
        return content_cls.from_text(part)
    if not isinstance(part, dict):
        return None
    kind = part.get("type")
    if kind == "text":
        return content_cls.from_text(str(part.get("text") or ""))
    if kind in ("thinking", "reasoning"):
        return content_cls.from_text_reasoning(text=str(part.get("text") or ""))
    if kind == "image":
        return _convert_image_part(content_cls, part)
    if kind in ("tool-call", "function_call"):
        args_val = part.get("arguments")
        if args_val is None:
            args_val = part.get("args", {})
        return content_cls.from_function_call(
            call_id=str(part.get("id") or part.get("callId") or ""),
            name=str(part.get("name") or ""),
            arguments=args_val,
        )
    if kind in ("tool-result", "function_result"):
        return content_cls.from_function_result(
            call_id=str(part.get("toolCallId") or part.get("callId") or ""),
            result=_extract_tool_result_value(part),
        )
    return None


def convert_llm_messages(req: dict[str, Any], kernel_mod: Any = None) -> list[Any]:
    """Translate DSH LlmMessage[] into chrys kernel Message[] (including array tool results)."""
    kernel = kernel_mod or _kernel()
    message_cls = kernel.Message
    content_cls = kernel.Content
    messages = []

    system_prompt = req.get("system") or req.get("instructions")
    if isinstance(system_prompt, str) and system_prompt.strip():
        messages.append(message_cls(role="system", contents=[content_cls.from_text(system_prompt)]))

    for row in req.get("messages") or ():
        if not isinstance(row, dict):
            continue
        role = str(row.get("role") or "user")
        raw_content = row.get("content")
        tool_call_id = row.get("toolCallId")

        # DSH ToolMessage carries role == "tool", toolCallId, and content: ContentBlock[].
        # Collapse array text blocks into Content.from_function_result so the provider receives
        # a valid tool_call_id association instead of an unlinked text block.
        if role == "tool" and tool_call_id:
            contents = _convert_tool_message(content_cls, tool_call_id, raw_content)
            messages.append(message_cls(role="tool", contents=contents))
            continue

        if isinstance(raw_content, str):
            contents = [content_cls.from_text(raw_content)]
        elif isinstance(raw_content, list):
            contents = [
                block for part in raw_content
                if (block := _convert_content_part(content_cls, part)) is not None
            ]
        else:
            contents = []
        if contents:
            messages.append(message_cls(role=role, contents=contents))

    if not messages and isinstance(req.get("prompt"), str):
        messages.append(message_cls(role="user", contents=[content_cls.from_text(req["prompt"])]))
    return messages


def _build_llm_options(profile: Any, req: dict[str, Any], kernel: Any) -> dict[str, Any]:
    mopts = importlib.import_module("chrys.service.profiles.models.options")
    options: dict[str, Any] = {"model": profile.model_id, **(mopts.effective_chat_options(profile) or {})}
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
    return options


def _emit_llm_usage(profile: Any, final_resp: Any, emit: Callable[[dict[str, Any]], None]) -> None:
    usage = getattr(final_resp, "usage_details", None)
    if not isinstance(usage, dict):
        return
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


def _emit_final_llm_response(
    profile: Any,
    final_resp: Any,
    *,
    saw_text: bool,
    saw_reasoning: bool,
    emit: Callable[[dict[str, Any]], None],
) -> None:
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

    _emit_llm_usage(profile, final_resp, emit)
    finish = getattr(final_resp, "finish_reason", None)
    finish_str = getattr(finish, "value", None) or (str(finish) if finish is not None else "stop")
    emit({
        "type": "done",
        "finishReason": finish_str,
        "text": getattr(final_resp, "text", None) or "",
    })


class BindingStore:
    """Persists DSH sessionId <-> native iCode bindings and engine state in view.json."""

    def __init__(self, app: Any):
        self.app = app

    @property
    def entries(self) -> dict[str, Any]:
        data = self.app.spaces.state.get("dshBindings")
        if not isinstance(data, dict):
            data = {}
            self.app.spaces.state["dshBindings"] = data
        return data

    def get(self, session_id: Any) -> dict[str, Any] | None:
        if not isinstance(session_id, str) or not session_id:
            return None
        entry = self.entries.get(session_id)
        return entry if isinstance(entry, dict) else None

    def ensure_entry(self, session_id: str) -> dict[str, Any]:
        entry = self.get(session_id)
        if entry is None:
            entry = {}
            self.entries[session_id] = entry
        return entry

    def has_chat_binding(self, session_id: Any) -> bool:
        return _has_chat_binding(self.get(session_id))

    def default_engine(self) -> str | None:
        return _normalize_engine(self.app.spaces.state.get("dshDefaultEngine"))

    def set_default_engine(self, engine: str) -> str:
        self.app.spaces.state["dshDefaultEngine"] = engine
        self._save_safely("persist dshDefaultEngine")
        return engine

    def engine_meta(self, session_id: Any) -> dict[str, Any]:
        binding = self.get(session_id) or {}
        synced = _merge_synced_ids(binding.get("syncedDshMsgIds"), None)
        return {
            "engine": _normalize_engine(binding.get("engine")),
            "defaultEngine": self.default_engine(),
            "lastDshModel": _normalize_model_ref(binding.get("lastDshModel")),
            "lastIcodeModel": _normalize_model_ref(binding.get("lastIcodeModel")),
            "syncedCount": len(synced),
            "contextHandoffs": _safe_handoff_count(binding.get("contextHandoffs")),
        }

    def all_engines_snapshot(self) -> dict[str, Any]:
        return {
            "defaultEngine": self.default_engine(),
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
                for sid, b in self.entries.items()
                if isinstance(sid, str) and isinstance(b, dict)
            },
        }

    def set_engine(self, session_id: str, engine: str, req: dict[str, Any]) -> tuple[dict[str, Any], bool]:
        entry = self.ensure_entry(session_id)
        entry["engine"] = engine
        raw_cwd = req.get("cwd")
        if isinstance(raw_cwd, str) and raw_cwd.strip():
            entry["cwd"] = raw_cwd
        req_mode = _normalize_mode(req.get("mode"))
        if req_mode:
            entry["mode"] = req_mode
        self._apply_model_refs(entry, req)
        incoming_sync = _merge_synced_ids(req.get("syncedDshMsgIds"), req.get("syncedMsgIds"))
        if incoming_sync:
            entry["syncedDshMsgIds"] = _merge_synced_ids(entry.get("syncedDshMsgIds"), incoming_sync)
        set_default = req.get("setDefault") is True
        if set_default:
            self.app.spaces.state["dshDefaultEngine"] = engine
        self._save_safely("persist engine switch")
        payload = {
            "sessionId": session_id,
            "engine": engine,
            "defaultEngine": self.default_engine(),
            "lastDshModel": _normalize_model_ref(entry.get("lastDshModel")),
            "lastIcodeModel": _normalize_model_ref(entry.get("lastIcodeModel")),
            "syncedDshMsgIds": _merge_synced_ids(entry.get("syncedDshMsgIds"), None),
            "contextHandoffs": _safe_handoff_count(entry.get("contextHandoffs")),
        }
        return payload, set_default

    def record_sync(self, session_id: str, req: dict[str, Any], *, skip_increment: bool = False) -> dict[str, Any]:
        entry = self.ensure_entry(session_id)
        incoming_ids = _merge_synced_ids(req.get("syncedDshMsgIds"), req.get("syncedMsgIds"))
        entry["syncedDshMsgIds"] = _merge_synced_ids(entry.get("syncedDshMsgIds"), incoming_ids)
        raw_handoffs = req.get("contextHandoffs")
        if isinstance(raw_handoffs, int) and not isinstance(raw_handoffs, bool) and raw_handoffs >= 0:
            entry["contextHandoffs"] = max(_safe_handoff_count(entry.get("contextHandoffs")), raw_handoffs)
        elif req.get("incrementHandoff") is True and not skip_increment:
            entry["contextHandoffs"] = _safe_handoff_count(entry.get("contextHandoffs")) + 1
        self._apply_model_refs(entry, req)
        self._save_safely("persist context sync")
        return {
            "ok": True,
            "sessionId": session_id,
            "syncedCount": len(entry.get("syncedDshMsgIds") or []),
            "contextHandoffs": _safe_handoff_count(entry.get("contextHandoffs")),
        }

    def ensure_handoffs_at_least(self, session_id: str, target: int) -> bool:
        entry = self.ensure_entry(session_id)
        current = _safe_handoff_count(entry.get("contextHandoffs"))
        if target > current:
            entry["contextHandoffs"] = target
            self._save_safely("persist handoff count")
            return True
        return False

    def increment_handoffs(self, session_id: str) -> None:
        entry = self.ensure_entry(session_id)
        entry["contextHandoffs"] = _safe_handoff_count(entry.get("contextHandoffs")) + 1
        self._save_safely("persist handoff count")

    def merge_synced_ids(self, session_id: str, incoming: list[str]) -> None:
        entry = self.ensure_entry(session_id)
        entry["syncedDshMsgIds"] = _merge_synced_ids(entry.get("syncedDshMsgIds"), incoming)
        self._save_safely("persist synced DSH message ids")

    @staticmethod
    def _apply_model_refs(entry: dict[str, Any], req: dict[str, Any]) -> None:
        for field_name in ("lastDshModel", "lastIcodeModel"):
            if field_name in req:
                norm = _normalize_model_ref(req[field_name])
                if norm is not None:
                    entry[field_name] = norm

    def persist(self, chat: Any) -> None:
        existing = self.get(chat.id)
        persisted_model = chat.model
        if is_synthetic_model_id(persisted_model):
            existing_model = existing.get("model") if isinstance(existing, dict) else None
            if isinstance(existing_model, str) and existing_model and not is_synthetic_model_id(existing_model):
                persisted_model = existing_model
            else:
                persisted_model = self.app.default_model
        updates = {
            "nativeId": chat.native_id,
            "cwd": chat.cwd,
            "model": persisted_model,
            "agent": chat.preset,
            "mode": chat.mode,
        }
        merged = {**(existing or {}), **updates}
        custom_title = getattr(chat, "custom_title", "")
        if isinstance(custom_title, str) and custom_title:
            merged["customTitle"] = custom_title
        else:
            merged.pop("customTitle", None)
        raw_msg_turns = getattr(chat, "dsh_message_turns", None)
        if isinstance(raw_msg_turns, dict) and raw_msg_turns:
            clean_turns = {
                k: v for k, v in list(raw_msg_turns.items())[-200:]
                if isinstance(k, str) and k and isinstance(v, int) and not isinstance(v, bool) and v >= 0
            }
            if clean_turns:
                merged["dshMessageTurns"] = clean_turns
        changed = False
        if existing != merged:
            self.entries[chat.id] = merged
            changed = True
        if chat.native_id and self.app.spaces.aliases.get(chat.native_id) != chat.id:
            self.app.spaces.aliases[chat.native_id] = chat.id
            changed = True
        if changed:
            self._save_safely("persist dshBindings")

    def set_title(self, session_id: str, cleaned: str, *, custom: bool, has_chat: bool = False) -> None:
        if self.get(session_id) is None and not has_chat:
            return
        entry = self.ensure_entry(session_id)
        if custom:
            if cleaned:
                entry["customTitle"] = cleaned
            else:
                entry.pop("customTitle", None)
        elif cleaned and not entry.get("customTitle"):
            entry["title"] = cleaned
        self._save_safely("persist session title")

    def set_cwd(self, session_id: str, cwd_str: str) -> None:
        binding = self.get(session_id)
        if binding is None:
            return
        binding["cwd"] = cwd_str
        self._save_safely("persist session cwd")

    def unbind(self, session_id: str) -> bool:
        spaces = self.app.spaces
        changed = False
        if session_id in self.entries:
            self.entries.pop(session_id, None)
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
            self._save_safely("unbind dshBinding")
        return changed

    def remove(self, session_id: str) -> None:
        if session_id in self.entries:
            self.entries.pop(session_id, None)
            self._save_safely("remove dshBinding")

    def ensure_workspace(self, session_id: str, cwd: str) -> str:
        spaces = self.app.spaces
        wid = spaces.mapping.get(session_id)
        if wid and (wid in spaces.native or wid in spaces.entries):
            return wid
        wid = spaces.find(cwd) or spaces.add(cwd)
        spaces.mapping[session_id] = wid
        return wid

    def _save_safely(self, label: str) -> None:
        try:
            self.app.spaces.save()
        except (OSError, ValueError) as exc:
            self.app.debug(f"Failed to {label}:", type(exc).__name__, safe_err_message(exc)[:160])


class NativeInteractionDelegate:
    """Strategy handling Chat.ask/dismiss/withdraw for one active native bridge turn."""

    def __init__(
        self,
        app: Any,
        pending_replies: dict[tuple[str, str], tuple[Chat, Any]],
        emit: Callable[[dict[str, Any]], None],
    ):
        self.app = app
        self.pending_replies = pending_replies
        self.emit = emit

    @staticmethod
    def _build_approval_payload(chat: Chat, event: Any) -> dict[str, Any]:
        req_id = event.request_id
        verdict = chat.approvals.reviews.get(req_id) if chat.approvals else None
        reason_parts = []
        file_referent = getattr(event, "file_referent", None)
        if file_referent:
            ref_text = str(getattr(file_referent, "path", None) or file_referent).strip()
            if ref_text:
                reason_parts.append(f"Sandbox file access: {ref_text}")
        if bool(getattr(event, "human_only", False)):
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
        return {
            "type": "approval-request",
            "requestId": req_id,
            "kind": "tool",
            "callId": getattr(event, "call_id", None),
            "toolName": event.tool_name,
            "reason": "\n".join(reason_parts) or f"iCode · {event.tool_name}",
            "args": to_plain(event.args) if isinstance(event.args, dict) else {},
            "hookId": None,
        }

    @staticmethod
    def _build_hook_payload(event: Any) -> dict[str, Any]:
        req_id = event.request_id
        reason_parts = [p for p in (event.reason, event.input_text) if p]
        return {
            "type": "approval-request",
            "requestId": req_id,
            "kind": "hook",
            "callId": req_id,
            "toolName": event.tool_name or ("Hook · " + event.hook_id),
            "reason": "\n".join(reason_parts) or f"iCode Hook · {event.hook_id}",
            "args": to_plain(event.arguments) if isinstance(event.arguments, dict) else {},
            "hookId": event.hook_id,
        }

    @staticmethod
    def _build_question_payload(event: Any) -> dict[str, Any]:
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
        return {"type": "user-question", "requestId": event.request_id, "questions": questions}

    def _emit_dismiss(self, event: Any, request_id: str) -> None:
        ev = _ev()
        kind = "question-dismiss" if isinstance(event, ev.QuestionToUser) else "approval-dismiss"
        self.emit({"type": kind, "requestId": request_id})

    def ask(self, chat: Chat, event: Any) -> None:
        ev = _ev()
        if isinstance(event, ev.ApprovalRequest):
            verdict = chat.approvals.reviews.get(event.request_id) if chat.approvals else None
            # While iCode's auto-reviewer is still judging, do NOT pop a human approval prompt.
            if event.judging and verdict is None:
                return

        req_id = event.request_id
        if (chat.id, req_id) in self.pending_replies:
            self.dismiss(chat, req_id)

        self.pending_replies[(chat.id, req_id)] = (chat, event)
        chat.pending[req_id] = event
        self.app.publish("$events", chat.pending_frame())
        self.app.alert(
            chat.host,
            "ask_user" if isinstance(event, ev.QuestionToUser) else "approval_required",
            sessionId=chat.id,
        )

        if isinstance(event, ev.ApprovalRequest):
            self.emit(self._build_approval_payload(chat, event))
        elif isinstance(event, ev.HookConfirmationRequest):
            self.emit(self._build_hook_payload(event))
        elif isinstance(event, ev.QuestionToUser):
            self.emit(self._build_question_payload(event))

    def dismiss(self, chat: Chat, request_id: str) -> None:
        removed = self.pending_replies.pop((chat.id, request_id), None)
        popped = False
        for key, ev_obj in list(chat.pending.items()):
            if key == request_id or getattr(ev_obj, "request_id", None) == request_id:
                chat.pending.pop(key, None)
                popped = True
        if popped or removed is not None:
            self.app.publish("$events", chat.pending_frame())
        if removed is not None:
            self._emit_dismiss(removed[1], request_id)

    def withdraw(self, chat: Chat, key: str) -> None:
        ev_obj = chat.pending.pop(key, None)
        req_id = getattr(ev_obj, "request_id", key) if ev_obj is not None else key
        removed = self.pending_replies.pop((chat.id, req_id), None)
        if ev_obj is not None or removed is not None:
            self.app.publish("$events", chat.pending_frame())
        if removed is not None:
            self._emit_dismiss(removed[1], req_id)


@dataclass(slots=True)
class _TurnState:
    """Per-stream mutable state tracked cleanly across one NativeBridge.open_turn call."""

    stream_id: str
    delegate: NativeInteractionDelegate
    emit: Callable[[dict[str, Any]], None]
    chat: Chat | None = None
    marked_running: bool = False
    dsh_exposed: set[str] = field(default_factory=set)
    native_call_ids: set[str] = field(default_factory=set)
    answered: bool = False
    answer_chunks: list[str] = field(default_factory=list)
    pending_sync_ids: list[str] | None = None
    handoff_target: int | None = None
    handoff_credited: bool = False


_BRIDGE_ACTIONS = ActionRouter(
    unknown_error=lambda name: ValueError("未知的 iCode bridge 操作：" + str(name)),
)


@_BRIDGE_ACTIONS.handle("models")
async def _bridge_models(bridge: NativeBridge, req: dict[str, Any]):
    if req.get("refresh"):
        await bridge.app.refresh_backend()
    return bridge.models_catalog()


@_BRIDGE_ACTIONS.handle("engines")
def _bridge_engines(bridge: NativeBridge, _req: dict[str, Any]):
    return bridge.store.all_engines_snapshot()


@_BRIDGE_ACTIONS.handle("setDefaultEngine")
def _bridge_set_default_engine(bridge: NativeBridge, req: dict[str, Any]):
    engine = _normalize_engine(req.get("engine"))
    if not engine:
        raise ValueError("不支持的引擎类型，请选择 dsh 或 icode。")
    bridge.store.set_default_engine(engine)
    bridge.app.stream_hub.emit_event("icode/default-engine", [{"engine": engine}])
    return {"defaultEngine": engine}


@_BRIDGE_ACTIONS.handle("setEngine")
async def _bridge_set_engine(bridge: NativeBridge, req: dict[str, Any]):
    session_id = _require_session_id(req)
    engine = _normalize_engine(req.get("engine"))
    if not engine:
        raise ValueError("不支持的引擎类型，请选择 dsh 或 icode。")
    raw_mode = req.get("mode")
    req_mode = _normalize_mode(raw_mode)
    if raw_mode is not None and raw_mode != "" and req_mode is None:
        raise ValueError("不支持的审批模式")
    chat = bridge.app.chats.get(session_id)
    if chat is not None:
        await bridge._await_stopping_turn(session_id, chat)
        async with chat.lock:
            if chat.running:
                raise ValueError("请等待当前任务完成后再切换引擎。")
            if req_mode and chat.mode != req_mode:
                await chat.set_mode(req_mode)
            payload, set_default = bridge.store.set_engine(session_id, engine, req)
            bridge.store.persist(chat)
    else:
        payload, set_default = bridge.store.set_engine(session_id, engine, req)
    bridge.app.stream_hub.emit_event("icode/engine-changed", [payload])
    if set_default:
        bridge.app.stream_hub.emit_event("icode/default-engine", [{"engine": engine}])
    return payload


@_BRIDGE_ACTIONS.handle("recordSync")
def _bridge_record_sync(bridge: NativeBridge, req: dict[str, Any]):
    session_id = _require_session_id(req)
    active_state = bridge._turn_states.get(session_id)
    skip_increment = False
    if req.get("incrementHandoff") is True and active_state is not None and active_state.handoff_credited:
        active_state.handoff_credited = False
        skip_increment = True
    return bridge.store.record_sync(session_id, req, skip_increment=skip_increment)


@_BRIDGE_ACTIONS.handle("bind")
async def _bridge_bind(bridge: NativeBridge, req: dict[str, Any]):
    session_id = _require_session_id(req)
    chat = await bridge.ensure_chat(
        session_id,
        cwd=req.get("cwd"),
        model=req.get("model"),
        dsh_proxy=req.get("dshProxy"),
        reasoning_effort=req.get("reasoningEffort"),
        agent=req.get("agent"),
        mode=req.get("mode"),
        title=req.get("title"),
        title_custom=bool(req.get("titleCustom")),
    )
    return await bridge.state_snapshot(chat)


@_BRIDGE_ACTIONS.handle("state")
async def _bridge_state(bridge: NativeBridge, req: dict[str, Any]):
    raw_sid = req.get("sessionId")
    if raw_sid is not None and not isinstance(raw_sid, str):
        raise ValueError("Invalid sessionId")
    sid = raw_sid.strip() if isinstance(raw_sid, str) and raw_sid.strip() else None
    if sid is not None:
        _validate_session_id(sid)
    chat = await bridge.resolve_chat(sid) if sid else None
    return await bridge.state_snapshot(chat, session_id=sid, mode=req.get("mode"))


@_BRIDGE_ACTIONS.handle("setMode")
async def _bridge_set_mode(bridge: NativeBridge, req: dict[str, Any]):
    session_id = _require_session_id(req)
    mode = _normalize_mode(req.get("mode"))
    if not mode:
        raise ValueError("不支持的审批模式")
    chat = await bridge.ensure_chat(session_id, cwd=req.get("cwd"))
    await bridge._await_stopping_turn(session_id, chat)
    async with chat.lock:
        await chat.set_mode(mode)
        bridge.store.persist(chat)
    snap = await bridge.state_snapshot(chat)
    bridge.app.stream_hub.emit_event("icode/bridge-state", [snap])
    return snap


@_BRIDGE_ACTIONS.handle("setTitle")
async def _bridge_set_title(bridge: NativeBridge, req: dict[str, Any]):
    session_id = _require_session_id(req)
    cleaned = str(req.get("title") or "").strip()[:140]
    custom = req.get("custom") is not False
    chat = await bridge.resolve_chat(session_id)
    if chat is not None:
        async with chat.lock:
            await bridge.apply_title(chat, cleaned, custom=custom)
            bridge.store.set_title(session_id, cleaned, custom=custom, has_chat=True)
            bridge.store.persist(chat)
            native_id = chat.native_id
    else:
        bridge.store.set_title(session_id, cleaned, custom=custom, has_chat=False)
        native_id = None
    return {
        "ok": True,
        "sessionId": session_id,
        "title": cleaned,
        "custom": custom,
        "nativeId": native_id,
    }


@_BRIDGE_ACTIONS.handle("setCwd")
async def _bridge_set_cwd(bridge: NativeBridge, req: dict[str, Any]):
    session_id = _require_session_id(req)
    raw_cwd = str(req.get("cwd") or "").strip()
    if not raw_cwd:
        raise ValueError("Missing sessionId or cwd")
    folder = Path(raw_cwd).expanduser().resolve()
    if not folder.is_dir():
        raise ValueError("目标目录不存在")
    cwd_str = str(folder)
    chat = await bridge.resolve_chat(session_id)
    if chat is not None:
        await bridge._await_stopping_turn(session_id, chat)
        async with chat.lock:
            if chat.running:
                raise ValueError("请等待当前任务完成或停止任务后再操作。")
            try:
                same_dir = Path(chat.cwd).resolve() == folder
            except OSError:
                same_dir = chat.cwd == cwd_str
            if not same_dir:
                if chat.host or chat.native_id:
                    await chat.move({"cwd": cwd_str, "confirm": True})
                else:
                    chat.cwd = cwd_str
                    bridge.app.spaces.mapping.pop(session_id, None)
                    bridge.store.ensure_workspace(session_id, chat.cwd)
            cwd_str = chat.cwd
            bridge.store.persist(chat)
    else:
        bridge.store.set_cwd(session_id, cwd_str)
    return {"ok": True, "sessionId": session_id, "cwd": cwd_str}


@_BRIDGE_ACTIONS.handle("unbind")
async def _bridge_unbind(bridge: NativeBridge, req: dict[str, Any]):
    raw_sid = req.get("sessionId")
    if raw_sid is not None and not isinstance(raw_sid, str):
        raise ValueError("Invalid sessionId")
    if not isinstance(raw_sid, str) or not raw_sid.strip():
        return {"ok": True, "removed": False}
    session_id = _validate_session_id(raw_sid)
    async with bridge._bind_lock:
        if hasattr(bridge.app, "tools") and hasattr(bridge.app.tools, "cancel_for_session"):
            bridge.app.tools.cancel_for_session(session_id, reason="Session unbound")
        turn_task = bridge._turn_tasks.get(session_id)
        if turn_task is not None and not turn_task.done():
            active_chat = bridge.app.chats.get(session_id)
            if active_chat is not None:
                active_chat.stopping = True
            turn_task.cancel()
            try:
                await asyncio.wait_for(asyncio.shield(turn_task), timeout=2.0)
            except (asyncio.CancelledError, TimeoutError, Exception):
                pass
        chat = bridge.app.chats.pop(session_id, None)
        if chat is not None:
            try:
                await chat.shutdown()
            except Exception as exc:
                bridge.app.debug("bridge/unbind shutdown failed:", type(exc).__name__, safe_err_message(exc)[:160])
        bridge._unwind_locks.pop(session_id, None)
        bridge._unwind_counts.pop(session_id, None)
        bridge.store.unbind(session_id)
    return {"ok": True, "removed": True, "sessionId": session_id}


@_BRIDGE_ACTIONS.handle("setAgent")
async def _bridge_set_agent(bridge: NativeBridge, req: dict[str, Any]):
    session_id = _require_session_id(req)
    agent = req.get("agent")
    if not isinstance(agent, str) or agent not in bridge.app.agents:
        raise ValueError("请选择可用的本地 iCode Agent")
    chat = await bridge.ensure_chat(session_id, cwd=req.get("cwd"))
    await bridge._await_stopping_turn(session_id, chat)
    async with chat.lock:
        await chat.switch_agent(agent)
        bridge.store.persist(chat)
    return await bridge.broadcast_state(chat)


@_BRIDGE_ACTIONS.handle("setModel")
async def _bridge_set_model(bridge: NativeBridge, req: dict[str, Any]):
    session_id = _require_session_id(req)
    model = bridge._resolve_requested_model(
        req.get("model"),
        dsh_proxy=req.get("dshProxy"),
        reasoning_effort=req.get("reasoningEffort"),
    )
    if not model:
        raise ValueError("请在会话空闲时选择可用的 iCode 模型")
    chat = await bridge.ensure_chat(session_id, cwd=req.get("cwd"))
    await bridge._await_stopping_turn(session_id, chat)
    async with chat.lock:
        await bridge.apply_model_selection(chat, model)
        bridge.store.persist(chat)
    return await bridge.broadcast_state(chat)


@_BRIDGE_ACTIONS.handle("cancel")
async def _bridge_cancel(bridge: NativeBridge, req: dict[str, Any]):
    raw_sid = req.get("sessionId")
    if isinstance(raw_sid, str) and raw_sid.strip():
        existing = bridge.app.chats.get(raw_sid.strip())
        if existing is not None and existing.running:
            existing.stopping = True
    chat = await bridge.resolve_chat(raw_sid)
    if chat is None:
        return {"accepted": True}
    if chat.running:
        chat.stopping = True
    return await chat.cancel()


@_BRIDGE_ACTIONS.handle("steer")
async def _bridge_steer(bridge: NativeBridge, req: dict[str, Any]):
    chat = await bridge.resolve_chat(req.get("sessionId"))
    if chat is None:
        raise ValueError("没有可插入消息的运行中任务")
    return await chat.inject(str(req.get("text") or ""), steer=True)


class NativeBridge:
    """Facade coordinating DSH native bindings, streaming turns, and pure LLM calls."""

    def __init__(self, app: Any):
        self.app = app
        self.store = BindingStore(app)
        self.pending_replies: dict[tuple[str, str], tuple[Chat, Any]] = {}
        self._bind_lock = asyncio.Lock()
        self._stream_chats: dict[str, Chat] = {}
        self._turn_tasks: dict[str, asyncio.Task[Any]] = {}
        self._turn_states: dict[str, _TurnState] = {}
        self._llm_tasks: dict[str, asyncio.Task[Any]] = {}
        self._unwind_locks: dict[str, asyncio.Lock] = {}
        self._unwind_counts: dict[str, int] = {}

    @property
    def bindings(self) -> dict[str, Any]:
        return self.store.entries

    def persist_binding(self, chat: Any) -> None:
        self.store.persist(chat)

    def has_chat_binding(self, session_id: Any) -> bool:
        return self.store.has_chat_binding(session_id)

    def remove_binding(self, session_id: str) -> None:
        self.store.remove(session_id)

    def clear_binding_session(self, session_id: str) -> None:
        """Drop stale binding and native aliases when a bound session is cleared."""
        self.store.remove(session_id)
        aliases = getattr(self.app.spaces, "aliases", None)
        if isinstance(aliases, dict):
            removed = False
            for native_id, mapped in list(aliases.items()):
                if mapped == session_id:
                    aliases.pop(native_id, None)
                    removed = True
            if removed:
                self.store._save_safely("clear dshBinding aliases")

    def _stream_emitter(self, stream_id: str) -> Callable[[dict[str, Any]], None]:
        def emit(payload: dict[str, Any]) -> None:
            if stream_id in self.app.streams:
                self.app.send(kind="data", id=stream_id, value=payload)

        return emit

    async def _load_meta(self, native_id: str | None) -> Any | None:
        if not native_id:
            return None
        try:
            meta = await self.app.store.load_session_meta(native_id)
            if meta is not None:
                return meta
        except Exception as exc:
            self.app.debug("load_session_meta fallback:", type(exc).__name__, safe_err_message(exc)[:120])
        try:
            sessions = await self.app.store.list_sessions(kind="chat")
            return next((m for m in sessions if m.session_id == native_id), None)
        except Exception as exc:
            self.app.debug("list_sessions fallback failed:", type(exc).__name__, safe_err_message(exc)[:120])
            return None

    def _resolve_requested_model(
        self,
        req_or_model: Any = None,
        *,
        dsh_proxy: Any = None,
        reasoning_effort: Any = None,
    ) -> str | None:
        if isinstance(req_or_model, dict):
            model = req_or_model.get("model")
            if dsh_proxy is None:
                dsh_proxy = req_or_model.get("dshProxy")
            if reasoning_effort is None:
                reasoning_effort = req_or_model.get("reasoningEffort")
        else:
            model = req_or_model

        if isinstance(dsh_proxy, dict):
            base_url = dsh_proxy.get("baseUrl")
            api_key = dsh_proxy.get("apiKey")
            route_model = dsh_proxy.get("routeModel")
            if (
                isinstance(base_url, str) and base_url.strip()
                and isinstance(api_key, str) and api_key.strip()
                and isinstance(route_model, str) and route_model.strip()
            ):
                eff = dsh_proxy.get("reasoningEffort")
                if (
                    not (isinstance(eff, str) and eff.strip())
                    and isinstance(reasoning_effort, str)
                    and reasoning_effort.strip()
                ):
                    dsh_proxy = {**dsh_proxy, "reasoningEffort": reasoning_effort.strip()}
                return resolve_dsh_proxy_profile(self.app, dsh_proxy)

        base = _normalize_model_id(self.app, model)
        if not base:
            return None
        if isinstance(reasoning_effort, str) and reasoning_effort.strip():
            return resolve_effort_profile(self.app, base, reasoning_effort.strip())
        return base

    async def _switch_chat_model_safely(self, chat: Chat, target_model: str) -> None:
        """Switch *chat* (and live host) to *target_model*, resetting a wedged host on any failure."""
        has_host = chat.host is not None
        has_engine = has_host and hasattr(chat.host, "engine")
        active_profile = (
            getattr(chat.host.engine, "active_model_profile", None)
            if has_engine
            else None
        )
        active_host_model = getattr(active_profile, "id", None) if active_profile is not None else None
        target_profile = self.app.models.get(target_model)
        profile_updated = (
            has_engine
            and active_profile is not None
            and target_profile is not None
            and active_profile != target_profile
        )
        needs_switch = (
            target_model != chat.model
            or (has_engine and active_host_model != target_model)
            or profile_updated
        )
        if not needs_switch:
            return

        if has_host:
            try:
                await chat.switch_host_model(chat.host, target_model)
                if hasattr(chat.host, "engine"):
                    post_profile = getattr(chat.host.engine, "active_model_profile", None)
                    post_id = getattr(post_profile, "id", None) if post_profile is not None else None
                    if post_id != target_model:
                        raise ValueError(f"Host active model stayed on {post_id!r}, expected {target_model!r}")
                    if target_profile is not None and post_profile != target_profile:
                        raise ValueError(f"Host active model profile did not refresh for {target_model!r}")
                chat.sync_choices(model=target_model)
            except Exception as exc:
                self.app.debug(
                    "Model switch failed on live host; resetting host for clean start:",
                    target_model,
                    type(exc).__name__,
                    safe_err_message(exc)[:160],
                )
                try:
                    await chat.shutdown()
                except Exception as shutdown_exc:
                    self.app.debug(
                        "Host shutdown during model reset failed:",
                        type(shutdown_exc).__name__,
                        safe_err_message(shutdown_exc)[:160],
                    )
                    chat.host = None
                if hasattr(chat, "sync_choices"):
                    chat.sync_choices(model=target_model)
                chat.model = target_model
        else:
            if hasattr(chat, "sync_choices"):
                chat.sync_choices(model=target_model)
            chat.model = target_model

    async def _sync_chat_options(
        self,
        chat: Chat,
        *,
        mode=None,
        agent=None,
        model=None,
        dsh_proxy=None,
        reasoning_effort=None,
    ) -> None:
        """Apply validated mode/agent/model updates without duplicating transition logic."""
        req_mode = _normalize_mode(mode)
        if req_mode and req_mode != chat.mode:
            if chat.host:
                await chat.set_mode(req_mode)
            else:
                chat.mode = req_mode

        req_agent = agent if isinstance(agent, str) and agent in self.app.agents else None
        if req_agent and req_agent != chat.preset and not chat.running:
            if chat.host or chat.native_id:
                await chat.switch_agent(req_agent)
            else:
                chat.preset = req_agent

        target_model = self._resolve_requested_model(
            model,
            dsh_proxy=dsh_proxy,
            reasoning_effort=reasoning_effort,
        )
        if target_model and not chat.running:
            await self._switch_chat_model_safely(chat, target_model)

    async def apply_model_selection(
        self,
        chat: Chat,
        model: str,
        *,
        dsh_proxy: Any = None,
        reasoning_effort: Any = None,
    ) -> None:
        """Apply an explicit model selection while holding ``chat.lock``."""
        if chat.running:
            raise ValueError("请在会话空闲时选择可用的 iCode 模型")
        target_model = self._resolve_requested_model(
            model,
            dsh_proxy=dsh_proxy,
            reasoning_effort=reasoning_effort,
        ) or (model if isinstance(model, str) and model in self.app.models else None)
        if not target_model:
            raise ValueError("请在会话空闲时选择可用的 iCode 模型")
        await self._switch_chat_model_safely(chat, target_model)

    async def broadcast_state(self, chat: Chat) -> dict[str, Any]:
        snap = await self.state_snapshot(chat)
        self.app.stream_hub.emit_event("bridge/state", [snap])
        return snap

    async def resolve_chat(self, session_id: Any) -> Chat | None:
        """Return an existing or dshBindings-hydrated Chat without creating an unbound session."""
        if not isinstance(session_id, str) or not session_id.strip():
            return None
        session_id = _validate_session_id(session_id)
        if session_id in self.app.chats:
            return self.app.chats[session_id]
        if not self.store.has_chat_binding(session_id):
            return None
        return await self.ensure_chat(session_id)

    async def apply_title(self, chat: Chat, title: Any, *, custom: bool = True) -> Any:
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
                self.app.debug("update_session_titles failed:", type(exc).__name__, safe_err_message(exc)[:160])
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
                            ),
                        )
                    except Exception:
                        pass
        return meta

    async def _create_bound_chat(
        self,
        session_id: str,
        *,
        cwd: Any,
        req_model: str | None,
        req_agent: str | None,
        req_mode: str | None,
        req_title: str | None = None,
        title_custom: bool = False,
    ) -> Chat:
        binding = self.store.get(session_id) or {}
        bound_cwd = binding.get("cwd") if isinstance(binding.get("cwd"), str) else None
        if cwd:
            resolved_cwd = str(cwd)
        elif bound_cwd and Path(bound_cwd).is_dir():
            resolved_cwd = bound_cwd
        else:
            resolved_cwd = str(Path.cwd())

        raw_bound_model = binding.get("model")
        bound_model = (
            _normalize_model_id(self.app, raw_bound_model)
            if not is_synthetic_model_id(raw_bound_model)
            else None
        )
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
        raw_turns = binding.get("dshMessageTurns")
        if isinstance(raw_turns, dict):
            chat.dsh_message_turns = {
                k: v for k, v in raw_turns.items()
                if isinstance(k, str) and k and isinstance(v, int) and not isinstance(v, bool) and v >= 0
            }
        self.store.ensure_workspace(session_id, chat.cwd)
        self.app.chats[session_id] = chat
        self.store.persist(chat)
        if title_custom and req_title and chat.native_id:
            await self.apply_title(chat, req_title, custom=True)
        elif req_title and not chat.custom_title and chat.native_id:
            await self.apply_title(chat, req_title, custom=False)
        return chat

    async def ensure_chat(
        self,
        session_id: Any,
        *,
        cwd=None,
        model=None,
        dsh_proxy=None,
        reasoning_effort=None,
        agent=None,
        mode=None,
        title=None,
        title_custom: bool = False,
    ) -> Chat:
        if not isinstance(session_id, str) or not session_id.strip():
            raise ValueError("Missing sessionId")
        session_id = _validate_session_id(session_id)
        if getattr(self.app.spaces, "snapshot", None) is None:
            await self.app.spaces.refresh()

        req_model = self._resolve_requested_model(
            model,
            dsh_proxy=dsh_proxy,
            reasoning_effort=reasoning_effort,
        )
        req_agent = agent if isinstance(agent, str) and agent in self.app.agents else None
        req_mode = _normalize_mode(mode)
        req_title = title.strip()[:140] if isinstance(title, str) and title.strip() else None

        async with self._bind_lock:
            chat = self.app.chats.get(session_id)
            if chat is None:
                return await self._create_bound_chat(
                    session_id,
                    cwd=cwd,
                    req_model=req_model,
                    req_agent=req_agent,
                    req_mode=req_mode,
                    req_title=req_title,
                    title_custom=title_custom,
                )

            if cwd and not chat.host and not chat.running and not chat.native_id:
                new_cwd = str(cwd)
                if new_cwd != chat.cwd:
                    chat.cwd = new_cwd
                    self.app.spaces.mapping.pop(session_id, None)
            self.store.ensure_workspace(session_id, chat.cwd)

        # Apply any requested updates under chat.lock (outside _bind_lock) so
        # concurrent bridge/turn or bridge/setMode calls cannot race.
        if (
            mode is not None
            or agent is not None
            or model is not None
            or dsh_proxy is not None
            or reasoning_effort is not None
            or req_title
        ):
            async with chat.lock:
                await self._sync_chat_options(
                    chat,
                    mode=mode,
                    agent=agent,
                    model=model,
                    dsh_proxy=dsh_proxy,
                    reasoning_effort=reasoning_effort,
                )
                if req_title:
                    if title_custom and req_title != chat.custom_title:
                        await self.apply_title(chat, req_title, custom=True)
                    elif not title_custom and not chat.custom_title and req_title != chat.title:
                        await self.apply_title(chat, req_title, custom=False)
                self.store.persist(chat)
        else:
            self.store.persist(chat)
        return chat

    def models_catalog(self) -> dict[str, Any]:
        return {
            "defaultModel": self.app.default_model,
            "defaultAgent": self.app.default_agent,
            "models": [_model_entry(m) for m in self.app.models.values() if not is_synthetic_model_id(m.id)],
            "agents": self.app.presets(),
        }

    def _sandbox_meta(self) -> dict[str, Any]:
        try:
            sandbox = self.app.sandbox_status()
        except Exception as exc:
            self.app.debug("sandbox_status lookup failed:", type(exc).__name__, safe_err_message(exc)[:120])
            sandbox = None
        is_dict = isinstance(sandbox, dict)
        return {
            "sandbox": sandbox.get("state") if is_dict else sandbox,
            "sandboxRequested": bool(sandbox.get("requested")) if is_dict else False,
            "sandboxMechanism": (sandbox.get("mechanism") or "") if is_dict else "",
            "sandboxReasons": list(sandbox.get("reasons") or []) if is_dict else [],
        }

    def unbound_state_snapshot(self, session_id: str | None = None, mode: Any = None) -> dict[str, Any]:
        effective_mode = _normalize_mode(mode) or self.app.new_chat_mode
        return {
            "sessionId": session_id or "",
            "bound": False,
            "defaultModel": self.app.default_model,
            "defaultAgent": self.app.default_agent,
            "defaultMode": effective_mode,
            "mode": effective_mode,
            "agents": self.app.presets(),
            "models": [_model_entry(m) for m in self.app.models.values() if not is_synthetic_model_id(m.id)],
            **self._sandbox_meta(),
            **self.store.engine_meta(session_id),
        }

    async def state_snapshot(
        self,
        chat: Chat | None,
        session_id: str | None = None,
        mode: Any = None,
    ) -> dict[str, Any]:
        if chat is None:
            return self.unbound_state_snapshot(session_id, mode=mode)
        try:
            branch_info = await asyncio.to_thread(support.branch, chat.cwd)
            branch_name = branch_info.get("branch") or ""
        except Exception as exc:
            self.app.debug("state_snapshot branch lookup failed:", type(exc).__name__, safe_err_message(exc)[:120])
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
            "models": [_model_entry(m) for m in self.app.models.values() if not is_synthetic_model_id(m.id)],
            "running": bool(chat.running),
            "pendingCount": len(chat.pending),
            "branch": branch_name,
            "hookCount": len(chat.hooks),
            "toolCount": chat.native_tool_count if chat.host else None,
            **self._sandbox_meta(),
            **self.store.engine_meta(chat.id),
        }

    async def command(self, action: str, req: dict[str, Any], tools=None):
        del tools
        return await _BRIDGE_ACTIONS.dispatch(action, self, req)

    def _is_turn_stopping(self, session_id: str, chat: Chat | None) -> bool:
        if chat is None or not getattr(chat, "running", False):
            return False
        if getattr(chat, "stopping", False):
            return True
        state = self._turn_states.get(session_id)
        streams = getattr(self.app, "streams", None)
        return state is not None and isinstance(streams, dict) and state.stream_id not in streams

    async def _force_reset_wedged_chat(self, session_id: str, chat: Chat, *, timeout: float = 3.0) -> None:
        self.app.debug("Forcing shutdown of wedged stopping chat:", session_id)
        try:
            await asyncio.wait_for(chat.shutdown(), timeout=timeout)
        except (TimeoutError, Exception) as exc:
            self.app.debug(
                "Forced shutdown of stopping chat failed:",
                type(exc).__name__,
                safe_err_message(exc)[:160],
            )
            chat.host = None
        chat.running = False
        chat.stopping = False
        if hasattr(self.app, "tools") and hasattr(self.app.tools, "cancel_for_session"):
            self.app.tools.cancel_for_session(chat.id, reason="Stopping turn force-reset")
        if hasattr(chat, "clear_questions"):
            try:
                chat.clear_questions(turn_only=False)
            except Exception:
                pass
        self._clear_chat_pending_replies(chat)
        chat.interaction_delegate = None
        self._emit_session_status(chat, False)

    async def _await_stopping_turn(
        self,
        session_id: str,
        chat: Chat,
        *,
        soft_timeout: float = 1.5,
        hard_timeout: float = 3.0,
    ) -> None:
        """Wait for a stopping turn to unwind cleanly before mutating session state or starting a new turn.

        Never touches a genuinely active, non-stopping turn.
        """
        if not self._is_turn_stopping(session_id, chat):
            return
        lock = self._unwind_locks.setdefault(session_id, asyncio.Lock())
        self._unwind_counts[session_id] = self._unwind_counts.get(session_id, 0) + 1
        try:
            async with lock:
                if not self._is_turn_stopping(session_id, chat):
                    return
                chat.stopping = True
                current_task = asyncio.current_task()
                task = self._turn_tasks.get(session_id)

                if task is not None and task is not current_task and not task.done():
                    timed_out = False
                    try:
                        await asyncio.wait_for(asyncio.shield(task), timeout=soft_timeout)
                    except TimeoutError:
                        timed_out = True
                    except (asyncio.CancelledError, Exception):
                        pass

                    if timed_out and not task.done():
                        self.app.debug("Stopping turn exceeded soft timeout; cancelling task:", session_id)
                        task.cancel()
                        try:
                            await asyncio.wait_for(asyncio.shield(task), timeout=hard_timeout)
                        except (asyncio.CancelledError, TimeoutError, Exception):
                            pass

                    if task.done():
                        if self._turn_tasks.get(session_id) is task:
                            self._turn_tasks.pop(session_id, None)
                    elif self._turn_tasks.get(session_id) is task:
                        self._turn_tasks.pop(session_id, None)
                        self._turn_states.pop(session_id, None)

                    host = getattr(chat, "host", None)
                    host_run_lock = getattr(host, "_run_lock", None) if host is not None else None
                    host_wedged = bool(host_run_lock is not None and host_run_lock.locked())
                    if chat.running or host_wedged or not task.done():
                        await self._force_reset_wedged_chat(session_id, chat, timeout=hard_timeout)
                    else:
                        chat.stopping = False
                    return

                deadline = asyncio.get_running_loop().time() + max(0.0, float(soft_timeout))
                while chat.running and chat.stopping:
                    if asyncio.get_running_loop().time() >= deadline:
                        break
                    await asyncio.sleep(0.02)
                if chat.running and chat.stopping:
                    await self._force_reset_wedged_chat(session_id, chat, timeout=hard_timeout)
                elif not chat.running:
                    chat.stopping = False
        finally:
            remaining = self._unwind_counts.get(session_id, 1) - 1
            if remaining <= 0:
                self._unwind_counts.pop(session_id, None)
                if self._unwind_locks.get(session_id) is lock and not lock.locked():
                    self._unwind_locks.pop(session_id, None)
            else:
                self._unwind_counts[session_id] = remaining

    def on_stream_closed(self, stream_id: str | None) -> None:
        chat = self._stream_chats.get(stream_id) if stream_id is not None else None
        if chat is None and stream_id is not None:
            for sid, state in list(self._turn_states.items()):
                if state.stream_id == stream_id:
                    chat = state.chat or self.app.chats.get(sid)
                    break
        if chat is not None:
            if hasattr(self.app, "tools") and hasattr(self.app.tools, "cancel_for_session"):
                self.app.tools.cancel_for_session(chat.id, reason="Bridge stream closed")
            if chat.running:
                chat.stopping = True
                task = asyncio.create_task(self._cancel_safely(chat, stream_id=stream_id))
                ops = getattr(self.app, "ops", None)
                if ops is not None:
                    ops.add(task)
                    task.add_done_callback(ops.discard)
        llm_task = self._llm_tasks.get(stream_id) if stream_id is not None else None
        if llm_task is not None and not llm_task.done():
            llm_task.cancel()

    async def _cancel_safely(self, chat: Chat, *, stream_id: str | None = None) -> None:
        try:
            await asyncio.wait_for(chat.cancel(), timeout=1.5)
        except (TimeoutError, Exception) as exc:
            self.app.debug("Native cancel on stream close failed:", type(exc).__name__, safe_err_message(exc)[:160])
        state = self._turn_states.get(chat.id)
        if (
            chat.running
            and chat.stopping
            and (stream_id is None or state is None or state.stream_id == stream_id)
        ):
            try:
                await self._await_stopping_turn(chat.id, chat)
            except (asyncio.CancelledError, Exception) as exc:
                self.app.debug("Native cancel cleanup failed:", type(exc).__name__, safe_err_message(exc)[:160])

    def _clear_chat_pending_replies(self, chat: Chat) -> None:
        """Drop every pending reply belonging to ``chat`` when its native stream ends."""
        for key in [k for k in self.pending_replies if k[0] == chat.id]:
            self.pending_replies.pop(key, None)

    def _find_pending_reply(
        self,
        session_id: str | None,
        request_id: str,
    ) -> tuple[tuple[str, str], Chat, Any] | None:
        if session_id:
            key = (session_id, request_id)
            entry = self.pending_replies.get(key)
            if entry is not None:
                return key, entry[0], entry[1]
        for key, (chat, event) in list(self.pending_replies.items()):
            if key[1] == request_id:
                return key, chat, event
        return None

    async def _publish_bridge_reply(self, key: tuple[str, str], chat: Chat, event: Any, msg: dict[str, Any]) -> None:
        ev = _ev()
        ids = {"session_id": event.session_id or chat.host.session_id, "request_id": event.request_id}
        cancelled = bool(msg.get("cancelled"))
        request_id = key[1]

        if isinstance(event, ev.ApprovalRequest):
            approved = bool(msg.get("approved")) and not cancelled
            reply = ev.ApprovalResponse(
                **ids,
                approved=approved,
                reason=str(msg.get("reason") or ""),
                remember_choice=str(msg.get("remember") or "") if approved else "",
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
            reply = ev.HookConfirmationResponse(**ids, answer="approved" if approved else "declined")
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
                    self.app.debug("Invalid bridge question reply:", safe_err_message(exc)[:160])
                    reply = ev.AskUserResponse(**ids, answers=(), cancelled=True)
            self.pending_replies.pop(key, None)
            chat.pending.pop(request_id, None)
            self.app.publish("$events", chat.pending_frame())
            await chat.host.event_bus.publish(reply)

    async def handle_reply(self, msg: dict[str, Any]) -> None:
        request_id = msg.get("requestId")
        if not request_id:
            return
        found = self._find_pending_reply(msg.get("sessionId"), request_id)
        if found is None:
            return
        key, chat, event = found
        if chat.host is None:
            self.pending_replies.pop(key, None)
            chat.pending.pop(request_id, None)
            self.app.publish("$events", chat.pending_frame())
            return
        try:
            await self._publish_bridge_reply(key, chat, event, msg)
        except Exception as exc:
            self.app.debug("bridge-reply failure:", type(exc).__name__, safe_err_message(exc)[:160])

    @staticmethod
    def _collect_attached_file_lines(req: dict[str, Any], prompt_text: str) -> list[str]:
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
        return extra_lines

    async def _stage_disabled_vision_images(self, chat: Chat, images: list[dict[str, Any]]) -> list[str]:
        lines = []
        for img in images:
            try:
                uploaded = await asyncio.to_thread(chat.media.stage, img)
                _, info, staged_path = chat.media.staged.pop(uploaded["receiptId"])
                lines.append(f"[Attached image (vision disabled): {info['name']} ({staged_path})]")
            except Exception as exc:
                self.app.debug("Staging disabled-vision image failed:", type(exc).__name__, safe_err_message(exc)[:120])
                label = img.get("name") or "image"
                lines.append(f"[Attached image (vision disabled): {label}]")
        return lines

    async def _prepare_turn_input(self, chat: Chat, req: dict[str, Any]) -> tuple[str, list[Any] | None]:
        content_cls = _kernel().Content
        raw_handoff = req.get("contextHandoff")
        handoff_text = raw_handoff.strip() if isinstance(raw_handoff, str) and raw_handoff.strip() else ""
        prompt_text = str(req.get("prompt") or "")
        effective_prompt = (
            f"{handoff_text}\n\n{prompt_text}"
            if (handoff_text and prompt_text)
            else (handoff_text or prompt_text)
        )
        extra_lines = self._collect_attached_file_lines(req, prompt_text)
        images = [img for img in (req.get("images") or ()) if isinstance(img, dict) and img.get("data")]

        if images and chat.host.vision_enabled:
            image_blocks = [
                content_cls.from_data(
                    data=base64.b64decode(img["data"], validate=True),
                    media_type=img.get("mediaType") or "image/png",
                )
                for img in images
            ]
            body = "\n".join(filter(None, [effective_prompt, *extra_lines]))
            return body, [content_cls.from_text(body), *image_blocks]

        if images:
            extra_lines.extend(await self._stage_disabled_vision_images(chat, images))
        body = "\n".join(filter(None, [effective_prompt, *extra_lines]))
        return body, None

    def _emit_session_status(self, chat: Any, running: bool) -> None:
        if hasattr(chat, "notify"):
            chat.notify("status", chat.id, running)
        else:
            self.app.publish("$events", {"type": "emit", "event": "api-session/status", "args": [chat.id, running]})

    async def _setup_turn(self, state: _TurnState, session_id: str, req: dict[str, Any]) -> tuple[str, list[Any] | None]:
        existing_chat = self.app.chats.get(session_id)
        if existing_chat is not None:
            await self._await_stopping_turn(session_id, existing_chat)
        chat = await self.ensure_chat(
            session_id,
            cwd=req.get("cwd"),
            model=req.get("model"),
            dsh_proxy=req.get("dshProxy"),
            reasoning_effort=req.get("reasoningEffort"),
            agent=req.get("agent"),
            mode=req.get("mode"),
            title=req.get("title"),
            title_custom=bool(req.get("titleCustom")),
        )
        if state.stream_id not in self.app.streams:
            raise asyncio.CancelledError()
        state.chat = chat
        await self._await_stopping_turn(session_id, chat)

        # Hold chat.lock only during short setup, never across the streaming turn loop,
        # so session/diff, session/side, bridge/setMode, and icode/runtime remain responsive.
        async with chat.lock:
            if chat.running:
                raise ValueError("请等待当前任务完成或停止任务后再操作。")
            await self._sync_chat_options(
                chat,
                mode=req.get("mode"),
                agent=req.get("agent"),
                model=req.get("model"),
                dsh_proxy=req.get("dshProxy"),
                reasoning_effort=req.get("reasoningEffort"),
            )
            chat.running = True
            chat.stopping = False
            state.marked_running = True
            self._stream_chats[state.stream_id] = chat
            chat.interaction_delegate = state.delegate
            self._emit_session_status(chat, True)

            await chat.start()
            if state.stream_id not in self.app.streams or chat.stopping or self.app.chats.get(chat.id) is not chat:
                raise asyncio.CancelledError()
            raw_turn_title = req.get("title")
            if isinstance(raw_turn_title, str) and raw_turn_title.strip() and chat.native_id:
                if req.get("titleCustom") is True:
                    await self.apply_title(chat, raw_turn_title, custom=True)
                elif not chat.custom_title:
                    await self.apply_title(chat, raw_turn_title, custom=False)
            chat.blank = False
            chat.updated = now()
            self.store.persist(chat)

            body, prepared_contents = await self._prepare_turn_input(chat, req)
            try:
                refs = await references.resolve(chat, body)
            except ValueError:
                refs = ""

            if state.stream_id not in self.app.streams or chat.stopping or self.app.chats.get(chat.id) is not chat:
                raise asyncio.CancelledError()

            dsh_instructions = _sanitize_dsh_instructions(req.get("dshInstructions"))
            dsh_runtime_context = _sanitize_dsh_runtime_context(req.get("dshRuntimeContext"))
            raw_dsh_tools = [
                t for t in (req.get("dshTools") or [])
                if isinstance(t, dict) and isinstance(t.get("name"), str) and t["name"]
            ]
            filtered_dsh_tools = chat.selected_tools(raw_dsh_tools)
            provider = DshProvider(
                self.app.tools,
                filtered_dsh_tools,
                chat.media,
                refs,
                cwd=chat.cwd,
                session_id=chat.id,
                native_mode=True,
                native_emit=state.emit,
                instructions=dsh_instructions,
                runtime_context=dsh_runtime_context,
            )
            provider.install(chat.host)
            state.dsh_exposed = set(provider.exposed_names)
            raw_dsh_msg_ids = req.get("dshMessageIds")
            if isinstance(raw_dsh_msg_ids, list) and raw_dsh_msg_ids:
                turn_before = getattr(getattr(chat.host, "engine", None), "current_turn_number", None)
                if isinstance(turn_before, int) and not isinstance(turn_before, bool) and turn_before >= 0:
                    turns_map = getattr(chat, "dsh_message_turns", None)
                    if not isinstance(turns_map, dict):
                        turns_map = {}
                        chat.dsh_message_turns = turns_map
                    for mid in raw_dsh_msg_ids:
                        if isinstance(mid, str) and mid:
                            turns_map[mid] = turn_before
                    while len(turns_map) > 200:
                        turns_map.pop(next(iter(turns_map)), None)
                    self.store.persist(chat)
            incoming_sync = _merge_synced_ids(req.get("syncedDshMsgIds"), req.get("syncedMsgIds"))
            state.pending_sync_ids = incoming_sync or None
            return body, prepared_contents

    def _open_turn_event_stream(
        self,
        state: _TurnState,
        req: dict[str, Any],
        body: str,
        prepared_contents: list[Any] | None,
    ):
        chat = state.chat
        ev = _ev()
        is_retry = bool(req.get("retry"))
        if not is_retry and self.app.save_history and str(req.get("prompt") or "").strip():
            self.app.history_writer.enqueue(
                str(req.get("prompt") or ""),
                session_id=chat.native_id,
                cwd=chat.cwd,
                instance_id=self.app.instance_id,
            )
        if is_retry:
            return chat.host.iter_retry_events(str(req.get("guidance") or ""))
        message = ev.UserMessage(
            text=body,
            client_message_id=str(uuid4()),
            prepared_contents=prepared_contents,
        )
        events = chat.host.iter_turn_events(message)
        if state.handoff_target is not None:
            if self.store.ensure_handoffs_at_least(chat.id, state.handoff_target):
                state.handoff_credited = True
        return events

    @staticmethod
    def _handle_turn_delta(state: _TurnState, event: Any) -> None:
        if event.channel == "answer" and event.text:
            state.answered = True
            state.answer_chunks.append(event.text)
            state.emit({"type": "delta", "channel": "answer", "text": event.text})
        elif event.channel == "reasoning_summary" and event.text:
            state.emit({"type": "delta", "channel": "reasoning", "text": event.text})

    @staticmethod
    def _handle_turn_tool_start(state: _TurnState, event: Any) -> None:
        state.answered = False
        state.answer_chunks.clear()
        if event.tool_name not in state.dsh_exposed:
            state.native_call_ids.add(event.call_id)
            state.emit({
                "type": "native-tool-start",
                "callId": event.call_id,
                "name": event.tool_name,
                "args": to_plain(event.args) if isinstance(event.args, dict) else {},
            })

    def _handle_turn_tool_result(self, state: _TurnState, event: Any) -> None:
        chat = state.chat
        for (cid, req_id), (_, pending_ev) in list(self.pending_replies.items()):
            if cid == chat.id and getattr(pending_ev, "call_id", None) == event.call_id:
                chat.dismiss_request(req_id)
        if event.call_id not in state.native_call_ids:
            return

        metadata = event.metadata if isinstance(event.metadata, dict) else {}
        is_error = bool(metadata.get("failed") or metadata.get("errored") or metadata.get("is_error"))
        exit_code = metadata.get("process_exit_code")
        if not isinstance(exit_code, int) or isinstance(exit_code, bool):
            exit_code = metadata.get("exit_code")
        payload: dict[str, Any] = {
            "type": "native-tool-result",
            "callId": event.call_id,
            "name": event.tool_name,
            "result": str(event.result or ""),
            "isError": is_error,
            "images": _encode_tool_images(event.image_contents),
            "meta": to_plain(metadata),
        }
        if isinstance(exit_code, int) and not isinstance(exit_code, bool):
            payload["exitCode"] = exit_code
        state.emit(payload)

    @staticmethod
    def _handle_turn_usage(state: _TurnState, event: Any) -> None:
        chat = state.chat
        chat.pressure = {"pressureTokens": event.total_tokens, "contextWindow": event.max_context_tokens}
        sess_cache = event.total_session_cache_hit_tokens or event.cache_hit_tokens or 0
        chat.tokens["cacheReadTokens"] = sess_cache
        chat.tokens["uncachedInputTokens"] = max(
            0, (event.total_session_input_tokens or event.input_tokens or 0) - sess_cache,
        )
        chat.tokens["outputTokens"] = event.total_session_output_tokens or event.output_tokens or 0

        raw_in = int(event.input_tokens or 0)
        raw_out = int(event.output_tokens or 0)
        cache_read = int(event.cache_hit_tokens or 0)
        if not raw_in and not raw_out:
            cache_read = int(event.total_session_cache_hit_tokens or 0)
            raw_in = int(event.total_session_input_tokens or 0)
            raw_out = int(event.total_session_output_tokens or 0)
        total_tok = int(event.total_tokens or (raw_in + raw_out))
        if raw_in or raw_out or cache_read or total_tok:
            state.emit({
                "type": "usage",
                "usage": {
                    "inputTokens": max(0, raw_in - cache_read),
                    "outputTokens": raw_out,
                    "cacheReadTokens": cache_read,
                    "totalTokens": total_tok,
                    "contextWindow": int(event.max_context_tokens or 0) or None,
                },
            })

    def _handle_sandbox_denied(self, state: _TurnState, event: Any) -> None:
        denied_path = str(getattr(event, "path", "") or "")
        denied_tool = str(getattr(event, "tool", "") or "")
        denied_access = str(getattr(event, "access", "") or "")
        denied_outcome = str(getattr(event, "outcome", "") or "")
        detail = f"{denied_tool or 'tool'} · {denied_access or 'access'}"
        if denied_path:
            detail = f"{detail}: {denied_path}"
        self.app.stream_hub.emit_event("icode/notification", [{
            "type": "sandbox_denied",
            "level": "warning",
            "title": i18n.translate("iCode 沙箱拦截"),
            "message": detail,
            "page": "sandbox",
            "sessionId": state.chat.id,
            "path": denied_path,
            "tool": denied_tool,
            "access": denied_access,
            "outcome": denied_outcome,
        }])
        state.emit({
            "type": "sandbox-denied",
            "path": denied_path,
            "tool": denied_tool,
            "access": denied_access,
            "outcome": denied_outcome,
        })

    async def _handle_turn_event(self, state: _TurnState, ev: Any, event: Any) -> None:
        chat = state.chat
        host = chat.host
        sandbox_denied_cls = getattr(ev, "SandboxAccessDenied", None)
        if chat.stopping and isinstance(event, ev.TurnStarted):
            await host.cancel_current_turn()
        elif isinstance(event, ev.QuestionToUser):
            chat.ask(event)
        elif sandbox_denied_cls is not None and isinstance(event, sandbox_denied_cls):
            self._handle_sandbox_denied(state, event)
        elif isinstance(event, ev.InvocationContentDelta) and event.origin.kind == "turn":
            self._handle_turn_delta(state, event)
        elif (
            isinstance(event, ev.InvocationContentAbandoned | ev.InvocationAnswerWithdrawn)
            and event.origin.kind == "turn"
        ):
            state.answered = False
            state.answer_chunks.clear()
            state.emit({"type": "discard"})
        elif isinstance(event, ev.InvocationToolCallStart) and event.origin.kind == "turn":
            self._handle_turn_tool_start(state, event)
        elif isinstance(event, ev.InvocationToolCallResult):
            self._handle_turn_tool_result(state, event)
        elif isinstance(event, ev.UsageUpdate) and event.usage_source_id in ("", host.session_id):
            self._handle_turn_usage(state, event)
        elif isinstance(event, ev.SessionTitleUpdated) and event.display_title:
            chat.title = event.display_title
            state.emit({"type": "title", "title": event.display_title})

    async def _stream_turn_events(self, state: _TurnState, events: Any) -> None:
        ev = _ev()
        try:
            async for event in events:
                await self._handle_turn_event(state, ev, event)
        finally:
            aclose = getattr(events, "aclose", None)
            if callable(aclose):
                try:
                    await aclose()
                except Exception:
                    pass

    async def _record_buddy_turn(self) -> None:
        try:
            buddy_actions = importlib.import_module("chrys.app.features.buddy.actions")
            buddy = await asyncio.to_thread(buddy_actions.record_turn)
            if buddy:
                buddy_data = await asyncio.to_thread(reports.buddy_status, buddy)
                self.app.stream_hub.emit_event("icode/buddy", [buddy_data])
        except Exception as exc:
            self.app.debug("Buddy record_turn failed:", type(exc).__name__, safe_err_message(exc)[:120])

    async def _finalize_turn(self, state: _TurnState) -> None:
        chat = state.chat
        outcome = chat.host.last_turn_outcome
        status = "completed"
        final_text = ""
        error_msg = None

        if chat.stopping or (outcome is not None and outcome.kind == "cancelled"):
            status = "cancelled"
        elif outcome is None:
            status = "error"
            error_msg = "iCode turn ended without outcome"
        elif outcome.kind != "end_turn":
            status = "error"
            err_obj = getattr(outcome, "error", None)
            error_msg = getattr(err_obj, "message", None) or str(err_obj or "iCode turn failed")
        else:
            final_text = getattr(outcome, "final_text", "") or ""
            if not state.answered and final_text:
                state.answer_chunks.append(final_text)
                state.emit({"type": "delta", "channel": "answer", "text": final_text})

        if status == "completed":
            if state.pending_sync_ids and self.app.chats.get(chat.id) is chat:
                self.store.merge_synced_ids(chat.id, state.pending_sync_ids)
            await self._record_buddy_turn()

        state.emit({
            "type": "turn-end",
            "status": status,
            "finalText": final_text or "".join(state.answer_chunks),
            "error": error_msg,
        })

    def _cleanup_turn(self, state: _TurnState) -> None:
        self._stream_chats.pop(state.stream_id, None)
        chat = state.chat
        if chat is not None and state.marked_running:
            if hasattr(self.app, "tools") and hasattr(self.app.tools, "cancel_for_session"):
                self.app.tools.cancel_for_session(chat.id, reason="iCode turn ended")
            chat.clear_questions(turn_only=False)
            self._clear_chat_pending_replies(chat)
            if chat.interaction_delegate is state.delegate:
                chat.interaction_delegate = None
            chat.current_turn = False
            chat.foreground_shells.clear()
            chat.sleeps.clear()
            chat.paused.clear()
            chat.pause_ids.clear()
            chat.injections.clear()
            chat.wait_id = ""
            chat.running = False
            chat.stopping = False
            chat.updated = now()
            if chat.native_id:
                chat.loaded = False
            if self.app.chats.get(chat.id) is chat:
                self.store.persist(chat)
            self._emit_session_status(chat, False)
        if state.stream_id in self.app.streams:
            self.app.send(kind="end", id=state.stream_id)
            self.app.streams.pop(state.stream_id, None)

    async def open_turn(self, stream_id: str, args: Any) -> None:
        req = args.get("request", args) if isinstance(args, dict) else {}
        session_id = _require_session_id(req)
        if stream_id not in self.app.streams:
            return
        self.app.streams[stream_id] = ("bridge/turn", session_id)
        emit = self._stream_emitter(stream_id)
        existing_task = self._turn_tasks.get(session_id)
        if existing_task is not None and not existing_task.done():
            existing_chat = self.app.chats.get(session_id)
            existing_state = self._turn_states.get(session_id)
            stream_closed = existing_state is not None and existing_state.stream_id not in self.app.streams
            if self._is_turn_stopping(session_id, existing_chat):
                await self._await_stopping_turn(session_id, existing_chat)
            elif stream_closed:
                try:
                    await asyncio.wait_for(asyncio.shield(existing_task), timeout=1.5)
                except TimeoutError:
                    existing_task.cancel()
                    try:
                        await asyncio.wait_for(asyncio.shield(existing_task), timeout=3.0)
                    except (asyncio.CancelledError, TimeoutError, Exception):
                        pass
                except (asyncio.CancelledError, Exception):
                    pass
            if stream_id not in self.app.streams:
                return
            existing_task = self._turn_tasks.get(session_id)
        if existing_task is not None and not existing_task.done():
            emit({
                "type": "turn-end",
                "status": "error",
                "finalText": "",
                "error": i18n.translate("请等待当前任务完成或停止任务后再操作。"),
            })
            if stream_id in self.app.streams:
                self.app.send(kind="end", id=stream_id)
                self.app.streams.pop(stream_id, None)
            return
        raw_handoff = req.get("contextHandoff")
        has_handoff = isinstance(raw_handoff, str) and bool(raw_handoff.strip())
        handoff_target = (
            _safe_handoff_count((self.store.get(session_id) or {}).get("contextHandoffs")) + 1
            if has_handoff
            else None
        )
        state = _TurnState(
            stream_id=stream_id,
            delegate=NativeInteractionDelegate(self.app, self.pending_replies, emit),
            emit=emit,
            handoff_target=handoff_target,
        )
        current_task = asyncio.current_task()
        if current_task is not None:
            self._turn_tasks[session_id] = current_task
        self._turn_states[session_id] = state
        try:
            body, prepared_contents = await self._setup_turn(state, session_id, req)
            if stream_id not in self.app.streams or (state.chat is not None and state.chat.stopping):
                raise asyncio.CancelledError()
            events = self._open_turn_event_stream(state, req, body, prepared_contents)
            await self._stream_turn_events(state, events)
            await self._finalize_turn(state)
        except asyncio.CancelledError:
            emit({"type": "turn-end", "status": "cancelled", "finalText": "", "error": None})
        except Exception as exc:
            self.app.debug("Native turn failure:", type(exc).__name__, safe_err_message(exc)[:200])
            emit({
                "type": "turn-end",
                "status": "error",
                "finalText": "",
                "error": i18n.translate(safe_err_message(exc))[:1000],
            })
        finally:
            self._cleanup_turn(state)
            if current_task is not None and self._turn_tasks.get(session_id) is current_task:
                self._turn_tasks.pop(session_id, None)
            if self._turn_states.get(session_id) is state:
                self._turn_states.pop(session_id, None)

    def _resolve_llm_profile(self, req: dict[str, Any]) -> Any:
        model_id = _normalize_model_id(self.app, req.get("model")) or (
            self.app.default_model if not req.get("model") else None
        )
        profile = self.app.models.get(model_id) if model_id else None
        if profile is None:
            raise ValueError(f"找不到可用的 iCode 模型：{req.get('model') or ''}")
        return profile

    async def _consume_llm_response(
        self,
        stream_id: str,
        client: Any,
        profile: Any,
        messages: list[Any],
        options: dict[str, Any],
        emit: Callable[[dict[str, Any]], None],
    ) -> tuple[Any, bool, bool]:
        # Bypass ToolLoopLayer so pure LLM calls return function_call blocks without executing tools.
        target = getattr(client, "inner", client)
        if not getattr(profile, "stream", True):
            return await target.get_response(messages, stream=False, options=options), False, False

        one_shot = importlib.import_module("chrys.service.llm.one_shot")
        saw_text = False
        saw_reasoning = False
        aborted = False
        final_resp = None
        stream = target.get_response(messages, stream=True, options=options)
        try:
            async for update in stream:
                if stream_id not in self.app.streams:
                    aborted = True
                    break
                for content in getattr(update, "contents", None) or ():
                    ctype = getattr(content, "type", None)
                    if ctype == "text" and content.text:
                        saw_text = True
                        emit({"type": "delta", "channel": "answer", "text": content.text})
                    elif ctype == "text_reasoning" and content.text:
                        saw_reasoning = True
                        emit({"type": "delta", "channel": "reasoning", "text": content.text})
            if not aborted:
                final_resp = await stream.get_final_response()
        except BaseException:
            await one_shot.cleanup_response_stream(stream)
            raise
        if aborted:
            await one_shot.cleanup_response_stream(stream)
            return None, saw_text, saw_reasoning
        return final_resp, saw_text, saw_reasoning

    async def open_llm_stream(self, stream_id: str, args: Any) -> None:
        req = args.get("request", args) if isinstance(args, dict) else {}
        if stream_id not in self.app.streams:
            return
        self.app.streams[stream_id] = ("bridge/llm-stream", None)
        emit = self._stream_emitter(stream_id)
        current_task = asyncio.current_task()
        if current_task is not None:
            self._llm_tasks[stream_id] = current_task

        try:
            profile = self._resolve_llm_profile(req)
            messages = convert_llm_messages(req)
            if not messages:
                raise ValueError("LLM 请求缺少消息内容")

            options = _build_llm_options(profile, req, _kernel())
            clients_mod = importlib.import_module("chrys.service.llm.clients")
            headers_mod = importlib.import_module("chrys.foundation.util.chrys_headers")

            async with clients_mod.scoped_client(
                profile,
                request_role=headers_mod.RequestRole.MAIN_AGENT,
            ) as client:
                final_resp, saw_text, saw_reasoning = await self._consume_llm_response(
                    stream_id, client, profile, messages, options, emit,
                )

            if stream_id in self.app.streams and final_resp is not None:
                _emit_final_llm_response(
                    profile,
                    final_resp,
                    saw_text=saw_text,
                    saw_reasoning=saw_reasoning,
                    emit=emit,
                )
                self.app.send(kind="end", id=stream_id)
                self.app.streams.pop(stream_id, None)
        except asyncio.CancelledError:
            if stream_id in self.app.streams:
                self.app.send(kind="end", id=stream_id)
                self.app.streams.pop(stream_id, None)
        except Exception as exc:
            self.app.debug("bridge/llm-stream failure:", type(exc).__name__, safe_err_message(exc)[:200])
            if stream_id in self.app.streams:
                self.app.streams.pop(stream_id, None)
                self.app.send(kind="end", id=stream_id, error=i18n.translate(safe_err_message(exc))[:1000])
        finally:
            self._llm_tasks.pop(stream_id, None)

    def shutdown(self) -> None:
        for task in list(self._turn_tasks.values()):
            if not task.done():
                task.cancel()
        self._turn_tasks.clear()
        self._turn_states.clear()
        for task in list(self._llm_tasks.values()):
            if not task.done():
                task.cancel()
        self._llm_tasks.clear()
        self.pending_replies.clear()
        self._stream_chats.clear()
        self._unwind_locks.clear()
        self._unwind_counts.clear()
