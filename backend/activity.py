"""Translate engine progress, additional interactions and background jobs."""
import asyncio
import codecs
from dataclasses import asdict
import inspect
from pathlib import Path
import json
from uuid import uuid4

from chrys.foundation.events import types as ev
from chrys.foundation.tool_kinds import KIND_SHELL, KIND_SLEEP

from journal import now, user_message, text_block
from rpc import TypeDispatcher

_DETAIL_FIELDS = (
    "operation", "agent_profile", "display_name", "from_profile", "to_profile", "server_name",
    "current", "total", "failed", "stage", "subject", "detail", "stage_status", "stage_subject",
    "agent_name", "tool_name", "status", "call_id", "tool_call_count", "parent_call_id",
    "duration_ms", "attempt", "max_attempts", "delay_seconds", "total_tokens", "wait_id",
    "tool", "tool_call_id", "outcome", "compaction_id", "compacted_groups", "is_final",
    "extension_id", "action", "key", "approved", "side_call_tokens", "side_call_token_budget",
    "scope", "phase", "path", "code", "access", "compressed_context_id", "freed_messages",
    "image_count",
)
_TEXT_ATTRS = (
    "message", "reason", "last_error", "failure_reason",
    "summary", "outcome", "result", "opening_prompt", "text", "display",
)

# These are session-level subscriptions, including events the turn iterator
# intentionally filters out. Only the public sub-agent lifecycle is projected.
OBSERVE = (
    ev.SessionReady, ev.AgentRuntimeUpdated, ev.ProfileSwitched, ev.SessionSaved,
    ev.PromptCommandsRunning, ev.PromptCommandsEnded,
    ev.HookConfirmationRequest, ev.HookConfirmationWithdrawn, ev.HookExecutionsChanged,
    ev.AskUserTimedOut, ev.SideQuestionsReset, ev.AgentLoadStarted, ev.AgentLoadFinished,
    ev.TodoListUpdated, ev.BackgroundTasksChanged, ev.UserInjectResult, ev.TurnStarted,
    ev.InvocationSideQuestionStarted, ev.InvocationSideQuestionEnded, ev.InvocationSideQuestionFailed,
    ev.InvocationContentDelta, ev.InvocationContentFinished, ev.InvocationSteered, ev.InvocationStarted,
    ev.InvocationMessage, ev.InvocationContextUpdate, ev.InvocationCompactionProgress,
    ev.CompactionProgress, ev.ToolCompacted, ev.UnansweredInputDropped,
    ev.InvocationProgress, ev.InvocationRetryAttempt, ev.InvocationPaused, ev.InvocationResumed,
    ev.InvocationCascadeAborted, ev.InvocationAborted, ev.InvocationToolCallArgsUpdated,
    ev.InvocationToolCallProgress, ev.InvocationToolCallStatusUpdated, ev.InvocationToolCallStart,
    ev.InvocationToolCallResult, ev.InvocationCompactionStarted, ev.InvocationCompactionCommitted,
    ev.InvocationCompactionFinished, ev.ContextCompressed, ev.SandboxAccessDenied,
    ev.Warning, ev.Error, ev.AgentLoadProgress, ev.AgentLoadFailed, ev.ApprovalReviewed,
    ev.ImageAttachmentCompressionFinished, ev.ImageAttachmentCompressionStarted,
    ev.CompactionStarted, ev.CompactionFinished, ev.InvocationContextPressure,
)


_PAUSE_EVENT_ID_SUPPORT = {}


def _supports_pause_event_id(cls):
    supported = _PAUSE_EVENT_ID_SUPPORT.get(cls)
    if supported is None:
        supported = "pause_event_id" in inspect.signature(cls).parameters
        _PAUSE_EVENT_ID_SUPPORT[cls] = supported
    return supported


def encoded(value):
    return json.dumps(value, default=str, ensure_ascii=False)


def job_view(task, owner):
    status = "running" if task.running else "killed" if task.stopped_by else "failed" if task.exit_code else "completed"
    total = 0
    if task.log_path:
        path = Path(task.log_path)
        try:
            total = path.stat().st_size if path.is_file() else 0
        except OSError:
            total = 0
    row = {"id": task.id, "owner": owner, "kind": "shell", "status": status,
           "label": task.command, "description": task.reason or task.command,
           "startedAt": int(task.started_at*1000), "output": {"total": total, "earliest": 0}}
    if task.ended_at:
        row.update(finishedAt=int(task.ended_at*1000), detail=task.stopped_by or "")
    if task.exit_code is not None:
        row["exitCode"] = task.exit_code
    return row


async def follow_job(app, uid, chat, req):
    raw_from = req.get("from")
    offset = max(0, int(0 if raw_from is None else raw_from))
    decoder = codecs.getincrementaldecoder("utf8")(errors="replace")
    started = False
    failed = False
    try:
        while uid in app.streams:
            task = chat.jobs.get(req["jobId"])
            if not task:
                raise ValueError("iCode 后台任务已结束或不属于当前会话")
            view = job_view(task, chat.id)
            if not started:
                app.send(kind="data", id=uid, value={"type": "opened", "job": view, "from": offset})
                started = True
            if offset < view["output"]["total"] and task.log_path:
                try:
                    with Path(task.log_path).open("rb") as f:
                        f.seek(offset)
                        data = f.read(65536)
                except OSError:
                    data = b""
                if data:
                    row = {"at": offset, "text": decoder.decode(data), "channel": "stdout"}
                    offset += len(data)
                    app.send(kind="data", id=uid, value={"type": "output", "chunks": [row], "next": offset})
                    await asyncio.sleep(0)
                    continue
            if not task.running:
                if tail := decoder.decode(b"", final=True):
                    row = {"at": offset, "text": tail, "channel": "stdout"}
                    app.send(kind="data", id=uid, value={"type": "output", "chunks": [row], "next": offset})
                app.send(kind="data", id=uid, value={"type": "status", "job": view})
                break
            await asyncio.sleep(0.25)
    except BaseException:
        failed = True
        raise
    finally:
        if not failed and uid in app.streams:
            app.streams.pop(uid, None)
            app.send(kind="end", id=uid)


class Activity:
    def init_activity(self):
        # DSH reading records describe this host's notifications, not old
        # imported turns. Reconnecting readers see the same completed turn.
        self.read_state = {"sessionId": self.id, "completedTurn": 0, "failed": False,
                           "readTurn": 0, "manualUnread": False}
        self.jobs = {}
        self.hidden_jobs = set()
        self.hidden_hooks = set()
        self.foreground_shells = set()
        self.sleeps = {}
        self.hooks = []
        self.todos = []
        self.asides = {}
        self.injections = {}
        self.paused = {}
        self.pause_ids = {}
        self.wait_id = ""
        self.current_turn = False
        self.native_tool_count = None

    def update_read(self, **values):
        current = {**self.read_state, **values}
        if current != self.read_state:
            self.read_state = current
            self.app.publish("sessionStatus/follow", {"type": "changed", "state": current})

    def mark_read(self, action):
        if action["type"] == "unread":
            self.update_read(manualUnread=True)
        elif action["type"] in ("read", "acknowledge"):
            state = self.read_state
            through = max(state["readTurn"], min(int(action["throughTurn"]), state["completedTurn"]))
            self.update_read(readTurn=through, manualUnread=action["type"] == "acknowledge" and state["manualUnread"])
        else:
            raise ValueError("未知的已读状态")

    async def subscribe(self, host):
        for kind in OBSERVE:
            await host.event_bus.subscribe(kind, self.observe)

    def job_rows(self):
        return {"type": "rows", "jobs": [job_view(t, self.id) for t in self.jobs.values()
                                        if t.id not in self.hidden_jobs]}

    def filter_finished(self, req):
        """View only. Keep native task handles, log files and hook history intact."""
        if req.get("area") == "jobs":
            self.hidden_jobs = set() if req.get("show") else {t.id for t in self.jobs.values() if not t.running}
            self.emit("job/list", self.job_rows())
            return {"hidden": len(self.hidden_jobs)}
        if req.get("area") == "hooks":
            self.hidden_hooks = set() if req.get("show") else {
                r["run_id"] for r in self.hook_log({})["records"] if r["state"] == "ended"}
            return {"hidden": len(self.hidden_hooks)}
        raise ValueError("请选择后台任务或钩子。")

    def job_log(self, req):
        task = self.jobs.get(req["jobId"])
        if not task:
            raise ValueError("未找到该会话的后台任务")
        job = job_view(task, self.id)
        total = job["output"]["total"]
        limit = 128 * 1024
        raw_from = req.get("from")
        offset = max(0, min(total, int(total - limit if raw_from is None else raw_from)))
        data = b""
        if total and task.log_path:
            try:
                with Path(task.log_path).open("rb") as stream:
                    stream.seek(offset)
                    data = stream.read(limit + 3)
            except OSError:
                data = b""
            # Skip any leading UTF-8 continuation bytes when starting mid-file.
            skip = 0
            if offset > 0:
                while skip < len(data) and skip < 3 and (data[skip] & 0xc0) == 0x80:
                    skip += 1
                if skip:
                    offset += skip
                    data = data[skip:]
            # End the page on a complete UTF-8 character. The next page
            # starts at the byte offset after that character.
            length = min(len(data), limit)
            while length < len(data) and (data[length] & 0xc0) == 0x80:
                length += 1
            data = data[:length]
        return {"job": job, "logPath": str(task.log_path or ""), "from": offset, "next": offset + len(data),
                "text": data.decode("utf8", errors="replace")}

    def hook_log(self, req):
        history = self.host.engine.hook_runs if self.host else None
        if uid := req.get("runId"):
            detail = history.detail(uid) if history else None
            if detail is None:
                raise ValueError("此 Hook 的记录已过期")
            return asdict(detail)
        return {"records": [asdict(r) for r in reversed(history.records())] if history else [],
                "dropped": history.dropped if history else 0}

    def _observe_side_question(self, event, origin):
        aside = self.asides.get(origin.invocation_id)
        if aside is None:
            return
        if _SIDE_QUESTION_EVENTS.dispatch(aside, event):
            self.log("SideQuestion", aside["question"], requestId=aside["id"], state=aside["state"])

    def _enrich_timeline_event(self, event, origin):
        details = {}
        if origin:
            details.update(origin=origin.kind, invocation=origin.invocation_id,
                           parent=origin.parent.invocation_id if origin.parent else None)
        _TIMELINE_EFFECTS.dispatch((self, origin, details), event)
        for key in _DETAIL_FIELDS:
            value = getattr(event, key, None)
            if isinstance(value, (int, str, float)) and value != "":
                details[key] = value
        if getattr(event, "lines", None):
            text = "\n".join(event.lines)
        elif getattr(event, "args", None):
            text = encoded(event.args)
        else:
            text = next((getattr(event, k) for k in _TEXT_ATTRS if getattr(event, k, "")), "")
        self.log(type(event).__name__, text, **details)

    async def observe(self, event):
        # Fast path: terminal event handlers that do not fall through to generic logging.
        if (handler := _TERMINAL_EVENTS.resolve(event)) is not None:
            handler(self, event)
            return
        origin = getattr(event, "origin", None)
        if origin and origin.root.kind == "side_question":
            self._observe_side_question(event, origin)
            return
        if isinstance(event, ev.InvocationContentDelta | ev.InvocationContentFinished):
            return
        if isinstance(event, ev.InvocationMessage) and (not origin or origin.kind != "sub_agent"):
            return
        self._enrich_timeline_event(event, origin)

    def pop_injection(self, uid):
        if uid not in self.injections:
            return None
        index = list(self.injections).index(uid)
        msg = self.injections.pop(uid)
        self.event("agent/inbox/spliced", {"target": "next-step", "start": index,
                                           "removedCount": 1, "inserted": []})
        self.project("inbox")
        return msg

    async def inject(self, text, steer=False, uid=None):
        if not self.running or not self.current_turn or self.stopping or not self.host:
            raise ValueError("没有可插入消息的运行中任务")
        if not text.strip():
            raise ValueError("请输入要插入的文字")
        uid = uid or str(uuid4())
        message = user_message([text_block(text)])
        message["id"] = uid
        self.event("agent/inbox/spliced", {"target": "next-step", "start": len(self.injections),
                                           "inserted": [message]})
        self.injections[uid] = message
        self.project("inbox")
        try:
            await self.host.event_bus.publish(ev.UserInject(session_id=self.native_id,
                injection_id=uid, text=text, steer=steer), raise_handler_errors=True)
        except (Exception, asyncio.CancelledError):
            self.pop_injection(uid)
            raise
        return {"accepted": True, "id": uid}

    async def side(self, req):
        # A restored DSH tab can be mounted while the native session belongs
        # to the terminal. Reading history must never acquire the writer lock.
        question = req.get("question")
        question_text = question.strip() if isinstance(question, str) else ""
        if question_text:
            await self.start()
        host = self.host
        if not host:
            from chrys.service.session.side_questions import load_side_questions
            entries = await asyncio.to_thread(load_side_questions, self.app.store.session_dir(self.native_id),
                                              self.native_id) if self.native_id else ()
            return self.side_rows(entries)
        if req.get("cancel"):
            await host.event_bus.publish(ev.SideQuestionCancelled(session_id=self.native_id, request_id=req["cancel"]))
        if question_text:
            if req.get("thread"):
                # A thread selected in a read-only preview may be new to
                # this engine. Let iCode register the saved roots first.
                await host.event_bus.publish(ev.SideQuestionHistoryRequested(session_id=self.native_id))
            uid = uuid4().hex
            event = ev.SideQuestionRequested(session_id=self.native_id, request_id=uid,
                question=question_text, thread_id=req.get("thread") or "")
            self.asides[uid] = {"id": uid, "thread": event.thread_id or uid, "question": event.question,
                                "state": "running", "answer": ""}
            while len(self.asides) > 200:
                removable = next((k for k, v in self.asides.items() if v["state"] in ("done", "failed", "cancelled")), None)
                if not removable:
                    break
                self.asides.pop(removable, None)
            try:
                await host.event_bus.publish(event, raise_handler_errors=True)
                if not event.accepted:
                    raise ValueError("iCode 当前无法接受旁路提问，请等待上一次回答或重新开启话题。")
            finally:
                if not event.accepted:
                    self.asides.pop(uid, None)
            if event.queued:
                self.asides[uid]["state"] = "queued"
        history = ev.SideQuestionHistoryRequested(session_id=self.native_id)
        await host.event_bus.publish(history)
        return self.side_rows(history.entries)

    def side_rows(self, entries):
        return {"history": [{"question": r.question, "answer": r.answer, "time": r.created_at,
                              "thread": r.thread_id or r.created_at} for r in entries],
                "pending": [r for r in self.asides.values() if r["state"] != "done"]}

    async def skip_sleep(self, uid):
        host = self.host
        done = self.sleeps.get(uid)
        # ToolCallStart precedes the per-call SleepSkip subscription. The bus
        # has no delivery receipt. Retry only this call until its result arrives.
        for timeout in (0.05, 0.15, 0.3, 0.5, 1.0):
            if done and done.is_set():
                return {"accepted": True}
            if not done or self.host is not host or self.sleeps.get(uid) is not done:
                raise ValueError("这次休眠已结束")
            await host.event_bus.publish(ev.SleepSkip(session_id=self.native_id, call_id=uid),
                                         raise_handler_errors=True)
            try:
                await asyncio.wait_for(done.wait(), timeout)
                return {"accepted": True}
            except TimeoutError:
                pass
        if done and done.is_set():
            return {"accepted": True}
        raise ValueError("尚未收到休眠结束通知，请检查运行状态后重试")

    async def control_action(self, req):
        if not self.host:
            raise ValueError("尚未启动 iCode")
        action = req.get("action")
        uid = req.get("id", "")
        if action == "skipSleep":
            return await self.skip_sleep(uid)
        def pause_request(cls):
            # iCode 0.43 requires the paused event id to bind a per-card
            # retry/abort to the current pause; older releases lack the field.
            options = {"invocation_id": uid}
            if _supports_pause_event_id(cls):
                options["pause_event_id"] = self.pause_ids.get(uid, "")
            return cls(**options)

        events = {
            "background": ev.ShellToBackground,
            "stopJob": lambda: ev.BackgroundTaskStop(task_id=uid),
            "skipRetry": lambda: ev.RetryWaitSkip(wait_id=uid),
            "retryAgent": lambda: pause_request(ev.InvocationRetryRequested),
            "abortAgent": lambda: pause_request(ev.InvocationAbortRequested),
            "cancelInject": lambda: ev.UserInjectCancel(injection_id=uid),
            "steerInject": lambda: ev.UserInjectSteer(injection_id=uid),
        }
        if action not in events or action == "stopJob" and uid not in self.jobs:
            raise ValueError("未找到对应的运行操作")
        if action == "background" and not self.foreground_shells:
            raise ValueError("当前没有可以转到后台的主会话命令")
        event = events[action]()
        event.session_id = self.native_id
        await self.host.event_bus.publish(event, raise_handler_errors=True)
        if getattr(event, "accepted", True) is False:
            raise ValueError("iCode 已经处理这条消息")
        return {"accepted": True}

    def task_controls(self):
        return {"running": self.running, "background": bool(self.foreground_shells)}

    def sidebar(self, tab, *, full=False):
        """Read only the requested activity. Inspecting a draft must not start an agent."""
        if tab == "tasks":
            # DSH owns the background task cards and the Continue button.
            return {**self.task_controls(), "todos": self.todos, "paused": list(self.paused)}
        if tab == "debug":
            return {"events": self.timeline if full else self.timeline[-100:]}
        if tab == "hooks":
            history = self.hook_log({})
            self.hidden_hooks.intersection_update(r["run_id"] for r in history["records"])
            records = [r for r in history["records"] if r["run_id"] not in self.hidden_hooks]
            return {"running": self.hooks, "records": records if full else records[:40],
                    "hidden": len(self.hidden_hooks), "dropped": history["dropped"]}
        raise ValueError("未知的 iCode 侧栏页")

    def monitor(self):
        profile = self.app.models.get(self.model)
        return {**self.task_controls(), "events": self.timeline, "todos": self.todos,
                "retry": not self.queue and self.continuation is not None,
                "hooks": self.hooks, "jobs": self.job_rows()["jobs"], "paused": self.paused,
                "injections": list(self.injections.values()), "hiddenJobs": len(self.hidden_jobs),
                "waitId": self.wait_id, "sleepIds": list(self.sleeps),
                "mode": self.mode, "model": self.model, "agent": self.preset,
                "modelName": profile.name if profile else self.model,
                "usage": self.tokens, "context": self.pressure, "stats": self.values()["sessionStats"],
                "cwd": self.cwd, "nativeId": self.native_id,
                "gitWrites": (self.host.engine.settings_handle.settings if self.host else
                              self.app.settings).approval_allow_git_writes}


_TERMINAL_EVENTS = TypeDispatcher()
_SIDE_QUESTION_EVENTS = TypeDispatcher()
_TIMELINE_EFFECTS = TypeDispatcher()


@_TERMINAL_EVENTS.on(ev.SessionReady, ev.ProfileSwitched, ev.AgentRuntimeUpdated)
def _on_runtime_ready(chat, event):
    # Match the native TUI's count. DSH plugin tools are authorized
    # separately for each turn and displayed in the tools panel.
    chat.native_tool_count = len(set(event.tool_names).union(event.runtime_details.context_tools))
    chat.log(type(event).__name__, toolCount=chat.native_tool_count, skills=len(event.skill_names))


@_TERMINAL_EVENTS.on(ev.SessionSaved)
def _on_session_saved(chat, _event):
    chat.log("SessionSaved")


@_TERMINAL_EVENTS.on(ev.AskUserTimedOut, ev.HookConfirmationWithdrawn)
def _on_dismiss_request(chat, event):
    chat.dismiss_request(event.request_id)


@_TERMINAL_EVENTS.on(ev.SideQuestionsReset)
def _on_side_reset(chat, _event):
    chat.asides.clear()


@_TERMINAL_EVENTS.on(ev.PromptCommandsRunning, ev.PromptCommandsEnded)
def _on_prompt_commands(chat, event):
    chat.log(type(event).__name__, getattr(event, "outcome", "") or f"{event.count} 条快捷提示命令")


@_TERMINAL_EVENTS.on(ev.HookConfirmationRequest)
def _on_hook_confirm(chat, event):
    if event.claim.try_claim():
        chat.ask(event)


@_TERMINAL_EVENTS.on(ev.TurnStarted)
def _on_turn_started(chat, _event):
    chat.current_turn = True
    chat.log("TurnStarted")


@_TERMINAL_EVENTS.on(ev.UserInjectResult)
def _on_user_inject_result(chat, event):
    msg = chat.pop_injection(event.injection_id)
    if msg:
        if event.consumed:
            chat.event("user/message", msg, surfaceOp="append")
        chat.log("UserInjectResult", event.text, consumed=event.consumed)


@_TERMINAL_EVENTS.on(ev.BackgroundTasksChanged)
def _on_background_tasks(chat, event):
    chat.jobs = {t.id: t for t in event.tasks}
    chat.hidden_jobs.intersection_update(t.id for t in event.tasks if not t.running)
    chat.emit("job/list", chat.job_rows())
    chat.log(type(event).__name__, str(len(chat.jobs)))


@_TERMINAL_EVENTS.on(ev.HookExecutionsChanged)
def _on_hook_executions(chat, event):
    chat.hooks = [asdict(h) for h in event.executions]
    chat.log(type(event).__name__, hookCount=len(chat.hooks))


@_TERMINAL_EVENTS.on(ev.TodoListUpdated)
def _on_todo_list(chat, event):
    chat.todos = [asdict(t) for t in event.items]
    chat.log(type(event).__name__, encoded(chat.todos), source=event.source)


@_SIDE_QUESTION_EVENTS.on(ev.InvocationContentDelta)
def _on_side_delta(aside, event):
    if event.channel == "answer":
        aside["answer"] += event.text
    return False


@_SIDE_QUESTION_EVENTS.on(ev.InvocationContentFinished)
def _on_side_finished(aside, event):
    if event.channel == "answer":
        aside["state"] = "done"
        return True
    return False


@_SIDE_QUESTION_EVENTS.on(ev.InvocationSideQuestionStarted)
def _on_side_started(aside, _event):
    aside["state"] = "running"
    return True


@_SIDE_QUESTION_EVENTS.on(ev.InvocationSideQuestionFailed)
def _on_side_failed(aside, event):
    aside.update(state="failed", error=event.reason or event.kind)
    return True


@_SIDE_QUESTION_EVENTS.on(ev.InvocationSideQuestionEnded)
def _on_side_ended(aside, _event):
    aside["state"] = "cancelled"
    return True


@_TIMELINE_EFFECTS.on(ev.ContextCompressed)
def _eff_context_compressed(ctx, _event):
    chat, _origin, _details = ctx
    chat.has_folds = True


@_TIMELINE_EFFECTS.on(ev.InvocationPaused)
def _eff_paused(ctx, event):
    chat, origin, _details = ctx
    if origin:
        chat.paused[origin.invocation_id] = event.last_error or event.reason
        chat.pause_ids[origin.invocation_id] = str(getattr(event, "event_id", "") or "")


@_TIMELINE_EFFECTS.on(ev.InvocationResumed, ev.InvocationAborted, ev.InvocationCascadeAborted)
def _eff_resumed_or_aborted(ctx, _event):
    chat, origin, _details = ctx
    if origin:
        chat.paused.pop(origin.invocation_id, None)
        chat.pause_ids.pop(origin.invocation_id, None)


@_TIMELINE_EFFECTS.on(ev.InvocationRetryAttempt)
def _eff_retry_attempt(ctx, event):
    chat, _origin, _details = ctx
    chat.wait_id = event.wait_id


@_TIMELINE_EFFECTS.on(ev.InvocationToolCallStart)
def _eff_tool_start(ctx, event):
    chat, origin, _details = ctx
    if origin and origin.kind == "turn" and event.tool_kind == KIND_SHELL:
        chat.foreground_shells.add(event.call_id)
    if event.call_id and (event.tool_kind == KIND_SLEEP or not event.tool_kind and event.tool_name == "sleep"):
        chat.sleeps.setdefault(event.call_id, asyncio.Event())


@_TIMELINE_EFFECTS.on(ev.InvocationToolCallResult)
def _eff_tool_result(ctx, event):
    chat, origin, _details = ctx
    if done := chat.sleeps.pop(event.call_id, None):
        done.set()
    if origin and origin.kind == "turn":
        chat.foreground_shells.discard(event.call_id)
        if event.duration_ms is not None:
            chat.timings["toolMs"] += event.duration_ms


@_TIMELINE_EFFECTS.on(ev.InvocationCompactionProgress, ev.CompactionProgress)
def _eff_compaction_progress(ctx, event):
    _chat, _origin, details = ctx
    details.update(units=event.sample.units)
