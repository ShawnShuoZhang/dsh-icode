"""Project native iCode records and live deltas into DSH Web v4 view data.

This journal is disposable. Only iCode persists and feeds conversation history
to the model. No DSH agent, system prompt or synthetic tool result is executed.
"""
import json
import re
import time
from datetime import datetime
from uuid import uuid4, uuid5, NAMESPACE_URL

from chrys.foundation.models.history_markers import HistoryMarkerKind as Marker
from chrys.foundation.models.todos import parse_todo_items, serialize_todo_items
from chrys.service.session.runtime_metadata import SessionRuntimeMetadata
from helpers import req_dict, req_int
import i18n


def now():
    return int(time.time() * 1000)


def text_block(text):
    return {"type": "text", "text": text}


def text_of(blocks):
    return "".join(b.get("text", "") for b in blocks if isinstance(b, dict) and b.get("type") == "text")


def projection_tool_name(name):
    """Use DSH's real toolview keys for the two adapted host tools.

    iCode prefixes every shared DSH tool with dsh_ for its model schema.
    DSH's GenUI client registers its keyed toolview under render_ui, and the
    iCode client registers the sidebar opener under sidebar_open, so only
    those projection events use the unprefixed wire name. The model schema
    and iCode native transcript keep dsh_render_ui / dsh_sidebar_open.
    """
    return {"dsh_render_ui": "render_ui", "dsh_sidebar_open": "sidebar_open"}.get(name, name)


def replayed_presentation_meta(name, arguments, failed):
    """Rebuild GenUI presentation metadata from the persisted tool call."""
    if failed or name not in ("dsh_render_ui", "render_ui"):
        return None
    args = arguments
    if isinstance(args, str):
        try:
            args = json.loads(args)
        except (TypeError, ValueError):
            return None
    if not isinstance(args, dict):
        return None
    spec = args.get("spec")
    if isinstance(spec, str):
        try:
            spec = json.loads(spec)
        except (TypeError, ValueError):
            return None
    return spec if isinstance(spec, dict) and spec.get("items") else None


def summary_text(text):
    """Show reference labels in plain-text titles, even for truncated native previews."""
    if not isinstance(text, str) or not text:
        return ""
    def label(match):
        return "@" + re.sub(r"\\([\\\]])", r"\1", match[1])
    return re.sub(r"@\[((?:\\.|[^\]\\])*)\]\(dsh-(?:session|plugin):[^\s)]*\)?", label, text)


def replay_result(part):
    """Use the same visible tool text for history and search, without decoding media."""
    value = part.get("items") or part.get("result") or ""
    images = []
    if isinstance(value, list) and all(isinstance(v, dict) for v in value):
        images = [i for i in value if (i.get("uri") or "").startswith("data:image/")]
        if images or any("text" in v for v in value):
            value = "\n".join(i["text"] for i in value if i.get("text"))
    return (value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, default=str))[:65536], images


def user_message(content, request_id=None):
    source = {"kind": "user"}
    if request_id:
        source["rpcId"] = request_id
    return {"content": content, "source": source, "role": "user", "id": str(uuid4())}


def creation_time(value, fallback):
    if isinstance(value, str):
        try:
            return int(datetime.fromisoformat(value).timestamp() * 1000)
        except ValueError:
            pass
    return fallback


class Journal:
    def __init__(self, sid, cwd, model, preset, publish, created=None):
        self.id, self.cwd, self.model, self.preset = sid, cwd, model, preset
        self.created = self.updated = created or now()
        self.publish = publish
        self.title = None
        self.blank = True
        self.running = False
        self.loaded = True
        self.queue = []
        self.last_prompt = None
        self.reset_records()

    def reset_records(self):
        self.records = []
        self.interrupted_seq = None
        self.retryable = False
        self.has_folds = False
        self.turn = self.step = self.revision = 0
        self.answer_number = 0
        self.active = None
        self.blocks = []
        self.calls = {}
        self.outline = []
        self.step_open = False
        self.tokens = dict(uncachedInputTokens=0, outputTokens=0, cacheReadTokens=0, cacheWriteTokens=0)
        self.timings = dict(llmMs=0, toolMs=0, ttftMs=0, ttftSteps=0, decodeMs=0, decodeTokens=0)
        self.started = self.first_token = self.last_token = 0
        self.before_tokens = 0
        self.pressure = {}
        self.steps = 0
        self.used = None
        self.replaying = False

    @property
    def selection(self):
        return {"model": self.model, "provider": "icode"}

    @property
    def seq(self):
        return len(self.records) - 1

    @property
    def continuation(self):
        # DSH's existing Continue button addresses a turn/end event. Inbox
        # changes can advance the cursor without changing that target.
        if self.running or self.interrupted_seq is None:
            return None
        # W2/P2-20: only host-verified retryability is shown. A released chat
        # uses the value captured before shutdown, never optimistic native_id.
        allowed = bool(self.host.engine.can_retry) if self.host else self.retryable
        return self.interrupted_seq if allowed else None

    def values(self):
        return {
            "title": self.title, "workingDirectory": self.cwd,
            "agentPreset": self.preset, "agentPresetSelectable": not self.running,
            "permissions": {"currentValue": "icode-" + self.mode},
            "modelSelection": {"lastUsed": self.used, "next": self.selection},
            "sessionListMetadata": {"blank": self.blank, "lastPromptAt": self.last_prompt},
            "inbox": {"next-turn": [i["message"] for i in self.queue],
                      "next-step": list(self.injections.values())},
            "userQuestions": {"active": [], "settled": []},
            "tokenUsage": self.tokens, "contextPressure": self.pressure,
            "turnOutline": self.outline, "conversationContinuation": self.continuation,
            "sessionStats": {"turns": self.turn, "steps": self.steps, **self.timings},
        }

    def projections(self):
        return {"asOfSeq": self.seq, "values": self.values()}

    def summary(self):
        return {"sessionId": self.id, "agentAvailable": True, "formatStatus": "current",
                "running": self.running, "blank": self.blank, "cwd": self.cwd,
                "updatedAt": self.updated,
                "projections": {"kind": "sequenced" if self.loaded else "cached", **self.projections()}}

    def page(self, request):
        req = req_dict(request, "分页参数必须是对象")
        raw_before = req.get("beforeSeq")
        raw_through = req.get("throughSeq")
        raw_max = req.get("maxMessages")
        before = len(self.records) if raw_before is None else req_int(raw_before, "beforeSeq 必须是整数")
        through = self.seq if raw_through is None else req_int(raw_through, "throughSeq 必须是整数")
        max_messages = 500 if raw_max is None else req_int(raw_max, "maxMessages 必须是整数")
        end = max(0, min(len(self.records), before, through + 1))
        maximum = max(1, min(500, max_messages))
        start = end
        messages = turns = 0
        raw_window = req.get("turnWindow")
        has_window = raw_window is not None
        min_turns = min_messages = 0
        if has_window:
            window = req_dict(raw_window, "turnWindow 必须是对象")
            raw_min_turns = window.get("minTurns")
            raw_min_messages = window.get("minMessages")
            if raw_min_turns is not None:
                min_turns = req_int(raw_min_turns, "turnWindow.minTurns 必须是整数")
            if raw_min_messages is not None:
                min_messages = req_int(raw_min_messages, "turnWindow.minMessages 必须是整数")
        while start:
            start -= 1
            kind = self.records[start]["event"]["type"]
            if kind in ("assistant/message", "user/message"):
                messages += 1
                if messages >= maximum:
                    break
            if kind == "turn/start":
                turns += 1
                if has_window and turns >= min_turns and messages >= min_messages:
                    break
        return {"records": self.records[start:end], "hasMore": start > 0}

    def snapshot(self, request=None):
        stream = {"revision": self.revision}
        if self.active:
            stream["activeAttempt"] = self.active
        return {"type": "snapshot", "header": {"version": 4, "id": self.id, "createdAt": self.created,
                "cwd": self.cwd, "isSeeded": False, "agentPreset": self.preset},
                "cursor": self.seq, **self.page(request or {}),
                "projections": self.projections(), "assistantStream": stream}

    def emit(self, channel, frame):
        if not self.replaying:
            self.publish(channel, frame, self.id)

    def notify(self, name, *args):
        self.emit("$events", {"type": "emit", "event": "api-session/" + name, "args": list(args)})

    def replace_history(self):
        """Ask all viewers to reopen this history, never send two opening cursors."""
        self.emit("$events", {"type": "emit", "event": "icode/history-reset", "args": [self.id]})
        self.notify("added", self.summary())
        self.project()

    def project(self, *keys):
        if self.replaying:
            return
        values = self.values()
        changes = [{"key": key, "val": values[key]} for key in keys or values]
        self.emit("session/control", {"type": "projection", "sessionId": self.id,
                                      "seq": self.seq, "changes": changes})

    def event(self, name, data, **extra):
        event = {"type": name, "seq": self.seq + 1, "time": self.updated if self.replaying else now(),
                 "data": data, **extra}
        record = {"type": "event", "event": event}
        self.records.append(record)
        self.emit("session/follow", record)
        return event["seq"]

    def begin(self, msg):
        self.turn += 1
        self.interrupted_seq = None
        self.retryable = False
        self.step = 0
        self.answer_number = 0
        self.blank = False
        if not self.replaying:
            self.last_prompt = self.updated = now()
        seq = self.event("turn/start", {"turn": self.turn})
        prompt = summary_text(text_of(msg["content"]))
        self.outline.append({"turn": self.turn, "seq": seq, "prompt": prompt[:180], "response": ""})
        self.start_step()
        user_seq = self.event("user/message", msg, surfaceOp="append")
        if not self.title:
            self.title = " ".join(prompt.split())[:48] or "iCode"
            self.event("session/title", {"title": self.title, "messageSeqs": [user_seq],
                                         "source": {"kind": "fallback"}})
        self.notify("activity", self.id, self.updated)
        self.project()

    def start_step(self):
        if self.step_open:
            return
        self.step += 1
        self.steps += 1
        self.step_open = True
        self.started = time.monotonic()
        self.first_token = 0.0
        self.last_token = 0.0
        self.before_tokens = self.tokens["outputTokens"]
        self.used = self.selection
        self.event("step/start", {"turn": self.turn, "step": self.step})

    def end_step(self):
        if self.step_open:
            if not self.replaying and self.first_token:
                self.timings["llmMs"] += max(0, int((self.last_token - self.started) * 1000))
                self.timings["ttftMs"] += max(0, int((self.first_token - self.started) * 1000))
                self.timings["ttftSteps"] += 1
                self.timings["decodeMs"] += max(0, int((self.last_token - self.first_token) * 1000))
                self.timings["decodeTokens"] += max(0, self.tokens["outputTokens"] - self.before_tokens)
            self.event("step/end", {"turn": self.turn, "step": self.step})
            self.step_open = False

    def stream(self, kind, **fields):
        self.revision += 1
        self.emit("session/follow", {"type": "assistant-stream", "frame": {
            "type": kind, "attemptId": self.active["attemptId"], "revision": self.revision, **fields}})

    def chunk(self, block):
        active = self.active
        stamp = now()
        self.stream("chunk", time=stamp, index=active["nextIndex"], chunk=block)
        active["stream"].append({"type": "chunk", "time": stamp, "chunk": block})
        active["nextIndex"] += 1

    def delta(self, text, kind="text"):
        if not text:
            return
        self.start_step()
        self.last_token = time.monotonic()
        if not self.first_token:
            self.first_token = self.last_token
        if not self.active:
            self.blocks = []
            self.active = dict(attemptId=str(uuid4()), startedAfterSeq=self.seq,
                               turn=self.turn, step=self.step, nextIndex=0, stream=[])
            self.stream("start", startedAfterSeq=self.seq, turn=self.turn, step=self.step)
        if not self.blocks or self.blocks[-1]["type"] != kind:
            self.close_block()
            self.blocks.append({"type": kind, "text": ""})
            self.chunk({"type": "block-start", "index": len(self.blocks)-1, "blockType": kind})
        self.blocks[-1]["text"] += text
        self.chunk({"type": kind + "-delta", "index": len(self.blocks)-1, "text": text})

    def close_block(self):
        if self.blocks:
            self.chunk({"type": "block-end", "index": len(self.blocks)-1, "block": self.blocks[-1]})

    def assistant(self, content, stream=None):
        self.start_step()
        text = text_of(content)
        message_id = uuid4()
        if text:
            self.answer_number += 1
            message_id = uuid5(NAMESPACE_URL, f"{self.id}/{self.turn}/{self.answer_number}/{text}")
        message = {"role": "assistant", "id": str(message_id), "content": list(content),
                   "source": {"kind": "model", **self.selection}}
        # The v4 client iterates stream even on tool-only or restored messages,
        # while finalized content blocks live in message["content"]; omit raw
        # per-token chunks from committed records to prevent unbounded growth.
        data = {"turn": self.turn, "step": self.step, "message": message, "stream": []}
        if self.outline and text:
            self.outline[-1]["response"] = text[:180]
        return self.event("assistant/message", data, surfaceOp="append")

    def settle(self, discard=False):
        if not self.active:
            return
        outcome = {"kind": "abandoned"}
        if not discard:
            self.close_block()
            self.chunk({"type": "finish", "reason": {"kind": "stop"}})
            seq = self.assistant(self.blocks)
            outcome = {"kind": "committed", "eventType": "assistant/message", "seq": seq}
        else:
            self.first_token = 0.0
            self.last_token = 0.0
        self.stream("end", index=self.active["nextIndex"], outcome=outcome)
        self.active = None
        self.blocks = []

    def tool(self, call_id, name, arguments):
        if not call_id or call_id in self.calls:
            return
        self.settle()
        self.start_step()
        shown = projection_tool_name(name)
        raw = arguments if isinstance(arguments, str) else json.dumps(arguments, ensure_ascii=False, default=str)
        self.assistant([{"type": "tool-call", "id": call_id, "name": shown, "arguments": raw}])
        seq = self.event("tool/call", {"turn": self.turn, "step": self.step, "callId": call_id,
                                        "name": shown, "arguments": raw})
        self.calls[call_id] = (seq, self.step)

    def result(self, call_id, text, failed=False, images=(), meta=None):
        if call_id not in self.calls:
            return
        seq, step = self.calls.pop(call_id)
        safe_text = "" if text is None else (text if isinstance(text, str) else str(text))
        parts = [i if isinstance(i, dict) else {"uri": getattr(i, "uri", "")} for i in images]
        extra = self.media.replay(parts, "") if parts else []
        message = {"role": "tool", "source": {"kind": "tool", "callId": call_id}, "id": str(uuid4()),
                   "toolCallId": call_id, "isError": failed, "content": [text_block(safe_text[:65536]), *extra]}
        data = {"turn": self.turn, "step": step, "message": message}
        if meta is not None and not failed:
            data["meta"] = meta
        self.event("tool/result", data,
                   surfaceOp="append", sourceEventSeqs=[seq])
        if not self.calls:
            self.end_step()

    def finish(self, reason):
        self.settle()
        for call_id in list(self.calls):
            self.result(call_id, i18n.translate("iCode 已停止此工具调用"), True)
        self.end_step()
        seq = self.event("turn/end", {"turn": self.turn, "reason": reason})
        self.interrupted_seq = seq if reason["kind"] in ("aborted", "error") else None
        # Persisted native turn outcome determines cold retryability; while a
        # host is attached continuation still reads engine.can_retry live, and
        # explicit release overwrites this with the live value before shutdown.
        self.retryable = self.interrupted_seq is not None
        self.project("turnOutline", "sessionStats", "contextPressure", "tokenUsage")

    def restore_usage(self, state, model):
        usage = SessionRuntimeMetadata.from_state_dict(state)
        def count(n):
            return max(0, n) if isinstance(n, int) else 0
        cache = count(usage.total_session_cache_hit_tokens)
        self.tokens.update(cacheReadTokens=cache, outputTokens=count(usage.total_session_output_tokens),
                           uncachedInputTokens=max(0, count(usage.total_session_input_tokens) - cache))
        last = count(usage.last_usage_details.get("total_token_count"))
        if last and model:
            self.pressure = {"pressureTokens": last, "contextWindow": model.max_context_tokens}
        self.todos = serialize_todo_items(parse_todo_items(state.get("chrys_todos")))

    def replay(self, saved, plan):
        """Read user-visible messages only. Never send the DSH projection back as a prompt."""
        from chrys.app.tui.widgets.chat import replay as native
        self.reset_records()
        self.restore_usage(saved.state, self.app.models.get(self.model))
        self.has_folds = bool(saved.transcript.folds)
        self.turn = max((f.block.turn_range[1] for f in saved.transcript.folds
                         if f.block and len(getattr(f.block, "turn_range", ())) >= 2), default=0)
        self.replaying = True
        original = self.updated
        reason = {"kind": "completed"}
        started = False
        try:
            self.updated = self.created
            for row in plan.entries:
                self.updated = creation_time(getattr(row, "created_at", None), self.updated)
                if isinstance(row, native.ReplayTurnMarker):
                    if started:
                        self.finish(reason)
                        started = False
                    continue
                if isinstance(row, native.ReplayUserMessage):
                    content = self.media.replay(row.contents, row.text)
                    if not content:
                        continue
                    if started and row.is_injection and reason["kind"] == "completed":
                        self.event("user/message", user_message(content), surfaceOp="append")
                        continue
                    if started:
                        self.finish(reason)
                    self.begin(user_message(content))
                    started, reason = True, {"kind": "completed"}
                elif started and isinstance(row, native.ReplayInterrupted):
                    if row.source == "error" or row.status_code == Marker.STATUS_EXECUTION_FAILED:
                        reason = {"kind": "error", "error": {"code": "ICODE", "message": row.reason[:2000]}}
                    else:
                        reason = {"kind": "aborted", "reason": {"kind": "user"}}
                elif started and isinstance(row, native.ReplayAgentMessage):
                    for part in row.contents:
                        if isinstance(part, dict) and part.get("type") == "text" and part.get("text"):
                            self.assistant([text_block(part["text"])])
                        elif isinstance(part, native.ReplayToolCall):
                            key = part.call_id or str(uuid4())
                            self.tool(key, part.name, part.arguments or {})
                            value, images = replay_result({"result": part.result})
                            failed = (part.canonical_status in ("failed", "interrupted") or
                                      any((part.metadata or {}).get(k) for k in ("failed", "is_error")))
                            self.result(key, value, bool(failed), images=part.image_contents or images,
                                        meta=replayed_presentation_meta(part.name, part.arguments, bool(failed)))
                            if part.duration_ms is not None:
                                self.timings["toolMs"] += part.duration_ms
            if started:
                self.finish(reason)
            self.loaded = True
        finally:
            self.replaying = False
            self.updated = original
