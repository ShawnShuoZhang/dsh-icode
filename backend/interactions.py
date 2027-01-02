"""Additional native iCode controls alongside DSH's standard one-time prompt."""
import asyncio
from dataclasses import asdict
from difflib import unified_diff
import inspect

from chrys.foundation.events import types as ev
from chrys.foundation.tool_kinds import KIND_FILESYSTEM_WRITE, KIND_SUB_AGENT
from chrys.foundation.models.ask_user import AskUserAnswer, validate_ask_user_answers
from helpers import safe_err_message


class ApprovalInbox:
    """Arbitrate automatic review and user input on the native event bus.

    The backend starts its judge after publishing ApprovalRequest. Subscribe
    here, before the turn iterator, so even immediate verdicts and withdrawals
    precede subsequent tool events. Hooks have their own native deadline.
    """
    _EVENTS = (ev.ApprovalRequest, ev.ApprovalReviewed, ev.ApprovalCancelled)

    def __init__(self, host, show, hide, app=None):
        self.host = host
        self.show = show
        self.hide = hide
        self.app = app if app is not None else getattr(getattr(show, "__self__", None), "app", None)
        self.active = {}
        self.visible = set()
        self.deciding = set()
        self.reviews = {}
        self.timers = {}
        self.deadlines = {}
        self.expire_tasks = {}
        self._subscribed = []

    def _debug(self, *args):
        debug = getattr(self.app, "debug", None)
        if callable(debug):
            debug(*args)

    @staticmethod
    def _current_task():
        try:
            return asyncio.current_task()
        except RuntimeError:
            return None

    async def subscribe(self):
        for kind in self._EVENTS:
            if kind in self._subscribed:
                continue
            await self.host.event_bus.subscribe(kind, self.receive)
            self._subscribed.append(kind)

    async def unsubscribe(self):
        self.reset()
        bus = getattr(self.host, "event_bus", None)
        remove = getattr(bus, "unsubscribe", None)
        kinds = list(self._subscribed)
        self._subscribed.clear()
        if not callable(remove):
            return
        for kind in kinds:
            try:
                result = remove(kind, self.receive)
                if inspect.isawaitable(result):
                    await result
            except Exception as exc:
                self._debug("Approval unsubscribe failed:", getattr(kind, "__name__", str(kind)),
                            type(exc).__name__, safe_err_message(exc)[:160])

    def details(self, event):
        result = prompt_details(event)
        if isinstance(event, ev.ApprovalRequest):
            verdict = self.reviews.get(event.request_id)
            result.update(judging=event.judging and verdict is None, review=verdict, humanOnly=event.human_only)
        return result

    def _arm_timer(self, uid, request, seconds, *, deadline=None):
        if not seconds or seconds <= 0:
            return
        if old := self.timers.pop(uid, None):
            old.cancel()
        loop = asyncio.get_running_loop()
        self.deadlines[uid] = (loop.time() + seconds) if deadline is None else deadline
        self.timers[uid] = loop.call_later(seconds, self._schedule_expire, uid, request)

    def _rearm_timer(self, uid, request, deadline):
        if deadline is None:
            return
        remaining = deadline - asyncio.get_running_loop().time()
        if remaining > 0:
            self._arm_timer(uid, request, remaining, deadline=deadline)

    def drop(self, uid):
        self.active.pop(uid, None)
        self.reviews.pop(uid, None)
        self.deadlines.pop(uid, None)
        handle = self.timers.pop(uid, None)
        if handle:
            handle.cancel()
        task = self.expire_tasks.pop(uid, None)
        if task and not task.done() and task is not self._current_task():
            task.cancel()
        if uid in self.visible:
            self.visible.remove(uid)
            self.hide(uid)

    def reset(self):
        uids = set(self.active) | set(self.timers) | set(self.expire_tasks) | set(self.visible)
        for uid in list(uids):
            self.drop(uid)

    def _schedule_expire(self, uid, request):
        self.timers.pop(uid, None)
        if uid not in self.active or self.active.get(uid) is not request:
            return
        task = asyncio.create_task(self.expire(request))
        self.expire_tasks[uid] = task
        task.add_done_callback(lambda t, k=uid: self.expire_tasks.pop(k, None) if self.expire_tasks.get(k) is t else None)

    async def receive(self, event):
        uid = event.request_id
        if isinstance(event, ev.ApprovalCancelled):
            self.drop(uid)
            return
        settings = self.host.engine.settings_handle.settings
        if isinstance(event, ev.ApprovalRequest):
            self.active[uid] = event
            if event.judging and settings.approval_defer_while_judging:
                return
        else:
            if uid in self.deciding and event.approved:
                await self.host.event_bus.publish(ev.ApprovalAutoFulfillBlocked(
                    session_id=event.session_id, request_id=uid))
            if uid not in self.active:
                return
            if event.approved:
                self.drop(uid)
                return
            self.reviews[uid] = {"reason": event.reason, "triggered": event.triggered,
                                 "failure": event.failure_reason}
        request = self.active[uid]
        self.visible.add(uid)
        self.show(request)
        seconds = settings.approval_timeout_seconds
        if seconds and seconds > 0 and (not request.judging or uid in self.reviews):
            self._arm_timer(uid, request, seconds)

    async def expire(self, event):
        if self.active.get(event.request_id) is not event:
            return
        try:
            await self.reply(ev.ApprovalResponse(
                session_id=event.session_id, request_id=event.request_id,
                outcome="timeout", approved=False, reason="Human approval request timed out."))
        except Exception as exc:
            self._debug("Approval timeout reply failed:", event.request_id,
                        type(exc).__name__, safe_err_message(exc)[:160])
            if self.active.get(event.request_id) is event:
                self.drop(event.request_id)

    async def reply(self, answer):
        uid = answer.request_id
        if uid not in self.active:
            raise ValueError("审批已结束。")
        saved_event = self.active[uid]
        saved_review = self.reviews.get(uid)
        saved_deadline = self.deadlines.get(uid)
        was_visible = uid in self.visible
        self.deciding.add(uid)
        self.drop(uid)
        try:
            await self.host.event_bus.publish(answer, raise_handler_errors=True)
        except Exception:
            # Restore pending approval if publish failed so the user is not deadlocked.
            if uid not in self.active:
                self.active[uid] = saved_event
                if saved_review is not None:
                    self.reviews[uid] = saved_review
                if was_visible:
                    self.visible.add(uid)
                    self.show(saved_event)
                self._rearm_timer(uid, saved_event, saved_deadline)
            raise
        finally:
            self.deciding.discard(uid)


def reuse_choices(offer):
    if not offer:
        return []
    if offer.kind in ("read_folder", "write_folder"):
        return ["EXACT_TURN", "EXACT_SESSION"] + (["EXACT_WORKDIR"] if offer.kind == "read_folder" else [])
    return ["EXACT_SESSION", "EXACT_WORKSPACE"] + (["PREFIX_SESSION", "PREFIX_WORKSPACE"] if offer.prefix else [])


def prompt_details(event):
    if isinstance(event, ev.HookConfirmationRequest):
        return {"tool": "Hook · " + event.hook_id, "reason": event.reason, "input": event.input_text,
                "args": event.arguments, "source": event.hook_source, "caller": event.caller_name,
                "changes": [asdict(i) for i in event.changed_arguments], "hook": True}
    if isinstance(event, ev.ApprovalRequest):
        return {"tool": event.tool_name, "args": event.args, "reason": event.intent_summary,
                "caller": event.caller_name, "cwd": event.workspace_cwd, "message": event.user_message,
                "offer": asdict(event.reuse_offer) if event.reuse_offer else None,
                "reuse": reuse_choices(event.reuse_offer), "editable": event.tool_kind == KIND_SUB_AGENT,
                "preview": event.tool_kind == KIND_FILESYSTEM_WRITE and event.tool_name in ("write_file", "edit_file")}
    return {"questions": [asdict(q) for q in event.questions]}


async def file_preview(event):
    """Only preview the exact pending iCode write with iCode's own planner."""
    from chrys.app.tui.screens.dialogs.approval.bodies.file_edit import _plan
    from chrys.service.tools.builtins.filesystem import FileToolPreviewError, plan_edit_file, plan_write_file
    if not isinstance(event, ev.ApprovalRequest) or not prompt_details(event)["preview"]:
        raise ValueError("未找到待审批的文件操作")
    args = event.args if isinstance(event.args, dict) else {}
    if event.tool_name == "write_file":
        if "path" not in args or "content" not in args:
            raise ValueError("待审批的文件写入参数不完整")
        values = (plan_write_file, args["path"], args["content"], args.get("overwrite", False))
    else:
        if "path" not in args or "old_string" not in args or "new_string" not in args:
            raise ValueError("待审批的文件编辑参数不完整")
        values = (plan_edit_file, args["path"], args["old_string"], args["new_string"], args.get("replace_all", False))
    plan = await _plan(*values, workspace_cwd=event.workspace_cwd, file_referent=event.file_referent)
    if isinstance(plan, FileToolPreviewError):
        return {"error": plan.kind}
    if event.tool_name == "write_file":
        if plan.content_only_reason:
            return {"path": str(plan.resolved_path), "content": (plan.display_content or "")[:500000]}
        before, after = plan.before_display_content or "", plan.display_content or ""
    else:
        before, after = plan.before_text or "", plan.after_text or ""
    path = str(plan.resolved_path)

    def diff():
        if len(before) + len(after) > 2_000_000:
            return ""
        return "\n".join(unified_diff(before.splitlines(), after.splitlines(), path, path, lineterm=""))[:500000]
    return {"path": path, "patch": await asyncio.to_thread(diff)}


def approval_reply(event, req):
    approved = req.get("approve") is True
    ids = dict(session_id=event.session_id, request_id=event.request_id)
    if isinstance(event, ev.HookConfirmationRequest):
        return ev.HookConfirmationResponse(**ids, answer="approved" if approved else "declined")
    if not isinstance(event, ev.ApprovalRequest):
        raise ValueError("此请求不属于工具审批")
    raw_choice = req.get("remember")
    choice = raw_choice if approved and isinstance(raw_choice, str) else ""
    if choice and choice not in reuse_choices(event.reuse_offer):
        raise ValueError("iCode 没有为此操作提供该授权范围")
    modified = None
    if approved and "prompt" in req and event.tool_kind == KIND_SUB_AGENT and req["prompt"] != event.args.get("prompt"):
        if not isinstance(req["prompt"], str) or not req["prompt"].strip():
            raise ValueError("子 Agent 指令不能为空")
        modified = {"prompt": req["prompt"]}
    raw_reason = req.get("reason")
    reason = "" if raw_reason is None else str(raw_reason)
    return ev.ApprovalResponse(**ids, approved=approved, reason=reason,
                               modified_args=modified, remember_choice=choice)


INVALID_ANSWERS = "回答不合法：请回答每个问题，单选题只能选择一项，多选只能使用提供的选项，自定义回答不能为空。"


def normalized_question_answers(event, raw_answers, *, dsh_wire=False):
    """One validator for session/respond and DSH $events/result question paths.

    Both wire formats are converted to positional AskUserAnswer values and
    passed through iCode's native validate_ask_user_answers. Invalid input
    raises before any pending request is withdrawn or answered.
    """
    if isinstance(raw_answers, (str, bytes, dict)) or not isinstance(raw_answers, (list, tuple)):
        raise ValueError(INVALID_ANSWERS)
    if len(raw_answers) != len(event.questions):
        raise ValueError(INVALID_ANSWERS)
    raw = []
    for index, (row, _question) in enumerate(zip(raw_answers, event.questions)):
        if not isinstance(row, dict):
            raise ValueError(INVALID_ANSWERS)
        if dsh_wire:
            # DSH outer shell shape: positional id + selected labels + custom.
            if not {"id", "selected", "custom"} >= set(row):
                raise ValueError(INVALID_ANSWERS)
            if row.get("id") != str(index):
                raise ValueError(INVALID_ANSWERS)
            selected = row.get("selected", [])
            custom = row.get("custom")
            if not isinstance(selected, (list, tuple)) or not all(isinstance(v, str) for v in selected):
                raise ValueError(INVALID_ANSWERS)
            if custom is not None and not isinstance(custom, str):
                raise ValueError(INVALID_ANSWERS)
            note = (custom or "").strip() if selected else ""
            values = tuple(selected) or ((custom.strip(),) if custom and custom.strip() else ())
            raw.append(AskUserAnswer(values=values, note=note))
        else:
            # iCode/native Web shape used by session/respond and workflows.
            if set(row) - {"values", "note"}:
                raise ValueError(INVALID_ANSWERS)
            values = row.get("values", [])
            note = row.get("note", "")
            if not isinstance(values, (list, tuple)) or not all(isinstance(v, str) for v in values) or not isinstance(note, str):
                raise ValueError(INVALID_ANSWERS)
            raw.append(AskUserAnswer(values=tuple(values), note=note))
    answers = validate_ask_user_answers(tuple(raw), questions=event.questions)
    if not answers or not all(a.answered for a in answers):
        raise ValueError(INVALID_ANSWERS)
    return answers


def question_answers(event, req):
    return normalized_question_answers(event, req.get("answers", []), dsh_wire=False)
