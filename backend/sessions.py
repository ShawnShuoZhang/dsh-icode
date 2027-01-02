"""Chat operations. Always let the iCode engine own changes to a live conversation."""
import asyncio
import difflib
import inspect
from dataclasses import dataclass
from hashlib import sha256
from pathlib import Path
from uuid import uuid4

import compat
from chrys.foundation.events import types as ev
from chrys.foundation.models.workspace import WorkspaceConfirmation
from chrys.foundation.models.workspace_operations import WorkspaceOperation
from chrys.service.approval.policy import ApprovalMode

from helpers import req_int
from rpc import ActionRouter
from journal import Journal, now, text_of, summary_text


async def publish(host, event, *observed):
    """An operation-scoped listener; a refusal must not be confused with success."""
    seen = []
    expected_sid = getattr(event, "session_id", None) or getattr(host, "session_id", None)

    async def capture(row):
        row_sid = getattr(row, "session_id", None)
        if expected_sid and row_sid and row_sid != expected_sid:
            return
        seen.append(row)

    types = (*observed, ev.Error, ev.AgentLoadFailed)
    bus = host.event_bus
    try:
        for kind in types:
            await bus.subscribe(kind, capture)
        await bus.publish(event, raise_handler_errors=True)
    finally:
        for kind in types:
            try:
                await bus.unsubscribe(kind, capture)
            except Exception:
                pass
    result = getattr(event, "result", None)
    # Result dataclasses differ by event (e.g. ApprovalModeResult has no
    # ``error``/``rollback`` in 0.43); inspect the fields they actually expose.
    error = getattr(result, "error", None)
    rollback = getattr(result, "rollback", None)
    if error and not (rollback and getattr(rollback, "reached_target", False)):
        raise ValueError(getattr(error, "message", str(error)))
    for row in reversed(seen):
        if isinstance(row, observed):
            return row
        raise ValueError(getattr(row, "message", "") or "iCode 无法完成操作")
    if observed:
        raise ValueError("iCode 未确认操作完成")
    return result


def require_idle(chat):
    if chat.queue and not chat.running:
        raise ValueError("还有排队消息。请先继续发送队列或移除这些消息。")
    if chat.running:
        raise ValueError("请等待当前任务完成或停止任务后再操作。")


def require_confirm(req):
    if req.get("confirm") is not True:
        raise ValueError("需要先确认此操作。")


def patch_for(item, limit=500000):
    omitted = item.content_omitted or ("binary" if item.is_binary else "")
    if not omitted and len(item.before_text) + len(item.after_text) > 2_000_000:
        omitted = "too_large"
    if not omitted and not limit:
        omitted = "preview_limit"
    patch = ""
    if not omitted:
        patch = "\n".join(difflib.unified_diff(
            item.before_text.splitlines(), item.after_text.splitlines(),
            fromfile=item.old_path or item.rel_path, tofile=item.rel_path, lineterm=""))
        if item.before_text != item.after_text and not patch:
            patch = "行尾或换行符已变化"
    return {"path": item.path, "label": item.rel_path, "oldPath": item.old_path,
            "operation": item.operation.value, "source": item.source, "omitted": omitted,
            "patch": patch[:limit], "truncated": len(patch) > limit}


def as_diff(store, native_id, cwd, req, mutations=None):
    """Compare iCode snapshots. The browser selects a period, never a disk filename."""
    # iCode 0.43 moved this helper from the TUI diff screen to the mutation
    # service.  Resolve new-first and keep the old location as a fallback.
    load_diff_entries_by_period = compat.get_helper("diff.load_diff_entries_by_period")
    data = load_diff_entries_by_period(store, native_id, cwd, mutations_data=mutations)
    raw_period = req.get("period")
    if raw_period is None:
        period = 0
    elif isinstance(raw_period, bool) or not isinstance(raw_period, int):
        # JSON true/false, floats (including 1.5/2.0) and numeric strings are
        # not period integers; reject rather than coercing/truncating them.
        raise ValueError("文件差异轮次参数无效，请选择 0（全部）或 1 到当前轮数之间的整数")
    else:
        period = raw_period
    if period < 0 or (period and period > int(getattr(data, "total_periods", 0) or 0)):
        # Out-of-range periods used to fall through to an empty list and look
        # like a successful "no changes" answer. Reject them explicitly.
        total = int(getattr(data, "total_periods", 0) or 0)
        raise ValueError(f"文件差异轮次 {period} 超出范围（当前有效：0 为全部，1–{total} 为轮次）")
    entries = data.per_period_entries.get(period, []) if period else data.all_entries
    rows = []
    requested = req.get("quote")
    for item in entries:
        identity = sha256("\0".join((item.path, item.before_text, item.after_text)).encode(
            errors="surrogatepass")).hexdigest()
        if requested and requested.get("file") != identity:
            continue
        row = patch_for(item)
        if requested and row["patch"]:
            return diff_quote(item, row["patch"], requested, period)
        rows.append({**row, "id": identity})
    if requested:
        raise ValueError("所选文件差异已变化，请刷新后重新选择。")
    return {"period": period, "total": data.total_periods, "files": rows}


def diff_quote(item, patch, requested, period):
    """Reconstruct a visible row from the store, not a client-supplied file path."""
    from chrys.app.tui.widgets.diff_view.compute import hunks_between
    from chrys.app.tui.widgets.diff_view.quote import build_diff_quote, quote_scope
    from chrys.app.tui.widgets.diff_view.rows import DiffRow, RowKind
    import re

    index = req_int(requested.get("line"), "请在文件变更中选择一行。")
    left = right = 0
    for i, raw in enumerate(patch.split("\n")):
        if match := re.match(r"^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@", raw):
            left, right = map(int, match.groups())
        elif i > 2 and raw and raw[0] in " +-":
            if index == i:
                kind = {"-": RowKind.REMOVED, "+": RowKind.ADDED, " ": RowKind.CONTEXT}[raw[0]]
                row = DiffRow(kind, before=None if raw[0] == "+" else left, after=None if raw[0] == "-" else right)
                lines = item.before_text.splitlines(), item.after_text.splitlines()
                quote = build_diff_quote(row, lines, Path(item.rel_path).as_posix(), quote_scope(period or None),
                                         hunks=hunks_between(*lines))
                if quote:
                    return {"text": quote.content, "line": quote.line, "truncated": quote.truncated,
                            "omitted": quote.context_omitted}
                break
            left += raw[0] != "+"
            right += raw[0] != "-"
    raise ValueError("请在文件变更中选择一行。")


def copy_text(chat, value):
    tokens = value.strip().lower().split()
    role = tokens.pop(0) if tokens and tokens[0] in ("user", "agent", "all") else "agent"
    n = tokens.pop(0) if tokens else ("all" if role == "all" else "1")
    if tokens or (n != "all" and (not n.isdecimal() or int(n) < 1)):
        raise ValueError("用法 /copy [user|agent] [条数|all] 或 /copy all")
    lines = []
    for row in chat.records:
        event = row["event"]
        if event["type"] not in ("assistant/message", "user/message"):
            continue
        msg = event["data"].get("message", event["data"])
        sender = "user" if msg["role"] == "user" else "agent"
        text = text_of(msg["content"])
        if text and role in ("all", sender):
            lines.append((sender + "\n" if role == "all" else "") + text)
    return "\n\n".join(lines if n == "all" else lines[-int(n):])


@dataclass
class RollbackPreview:
    token: str
    expected: dict
    paths: list
    copies: set
    plan: object

    def command(self, req):
        # Never accept an arbitrary output directory or a client-supplied
        # recovery list. iCode chooses the recovery directory and rechecks
        # the plan, including peer changes and move dependencies, at commit.
        save = req.get("saveCopies") is True
        selected = req.get("paths", self.paths) if req.get("revert") or save else []
        if not isinstance(selected, list) or not all(isinstance(p, str) for p in selected):
            raise ValueError("请选择预览中列出的文件")
        selected = list(dict.fromkeys(selected))
        if not set(selected).issubset(self.copies if save else self.paths):
            raise ValueError("只能恢复预览中列出的文件，另存副本需要可用备份。")
        plan = self.plan
        if (selected or save) and (not plan or plan.blocked_by_missing_backup):
            raise ValueError("备份缺失，只能回退对话。")
        recovery = ()
        if selected or save:
            recovery = plan.recovery_only_paths()
            if save:
                if not selected and not plan.recovery_snapshots:
                    raise ValueError("未选择可另存的备份。")
                recovery += tuple(selected)
                selected = []
            elif plan.blocked_selection(set(selected)):
                raise ValueError("所选文件包含缺少来源的移动操作。请一起选中来源文件，或仅另存副本。")
        return ev.UserRollback(**self.expected, revert_changes=bool(selected) or save,
                               selected_paths=selected, recovery_only=recovery)


def project_rollback(tracker, coordinator, target, cwd):
    """Use the same plan and inverse diff as the iCode rollback picker."""
    # 0.43 split the rollback modal helpers into service.mutations.*; old TUI
    # locations remain the fallback for pre-0.43 installations.
    plan_for_target = compat.get_helper("rollback.plan_for_target")
    _entries_for_target = compat.get_helper("rollback.entries_for_target")
    filter_and_dedupe_entries = compat.get_helper("rollback.filter_and_dedupe_entries")
    plan = plan_for_target(tracker, target)
    if plan is None:
        return [], None
    if coordinator:
        plan = coordinator.augment_rollback_plan(tracker, plan, scope_paths=[cwd], fallback_root=cwd)
    plan = tracker.preview_rollback(plan, hide_matched=True)
    rows = []
    if not plan.blocked_by_missing_backup:
        entries = _entries_for_target(tracker, target, cwd, plan=plan)
        remaining = 1000000
        for item in filter_and_dedupe_entries(entries):
            row = patch_for(item, min(remaining, 500000))
            remaining -= len(row["patch"])
            rows.append(row)
    return rows, plan


class SessionActions:
    """Methods run on the session object; the RPC layer serializes edits per chat."""

    def selected_tools(self, tools):
        filters = self.app.spaces.tool_filters
        enabled = filters.get(self.id)
        if enabled is None:
            enabled = filters.get("__global__")
        return tools if enabled is None else [s for s in tools if s["name"] in enabled]

    def tool_policy(self, req, tools):
        from tools_bridge import public_name
        spaces = self.app.spaces
        if req.get("save"):
            require_confirm(req)
            require_idle(self)
            names = {t["name"] for t in tools}
            raw_main = req.get("main", [])
            raw_children = req.get("children", [])
            if req.get("all") is not True and (not isinstance(raw_main, list) or not all(isinstance(x, str) for x in raw_main)):
                raise ValueError("工具列表参数无效。")
            if not isinstance(raw_children, list) or not all(isinstance(x, str) for x in raw_children):
                raise ValueError("工具列表参数无效。")
            allow = names if req.get("all") is True else set(raw_main)
            child = set(raw_children)
            if not child <= allow <= names:
                raise ValueError("工具列表已变化，请刷新后再选择。")
            if req.get("all") is True:
                if "__global__" in spaces.tool_filters:
                    spaces.tool_filters[self.id] = sorted(names)
                else:
                    spaces.tool_filters.pop(self.id, None)
            else:
                spaces.tool_filters[self.id] = sorted(allow)
            spaces.save()
            self.child_tools = child
        active = {s["name"] for s in self.selected_tools(tools)}
        effective_filter = spaces.tool_filters.get(self.id)
        if effective_filter is None:
            effective_filter = spaces.tool_filters.get("__global__")
        is_all = effective_filter is None or (
            self.id in spaces.tool_filters
            and "__global__" in spaces.tool_filters
            and bool(tools)
            and active >= {t["name"] for t in tools}
        )
        return {"all": is_all, "items": [
            {"key": t["name"], "name": public_name(t["name"]), "description": t["description"],
             "main": t["name"] in active, "children": t["name"] in self.child_tools} for t in tools]}

    async def set_mode(self, mode):
        if mode not in {a.value for a in ApprovalMode}:
            raise ValueError("不支持的审批模式")
        await self.history()
        if self.host:
            # 0.43 replaced the old ``persist`` keyword with ``reserve_write``.
            # Never pass ``persist``; omitting reserve_write keeps this change
            # scoped to the live session and never rewrites iCode defaults.
            parameters = inspect.signature(ev.SetApprovalMode).parameters
            options = {"session_id": self.native_id, "mode": mode}
            if "persist" in parameters:
                options["persist"] = False
            changed = await publish(self.host, ev.SetApprovalMode(
                **options), ev.ApprovalModeUpdated)
            mode = changed.mode
            if changed.prejudge_warning:
                self.log("Warning", changed.prejudge_warning.message)
        self.sync_choices(mode=mode)
        return self.values()["permissions"]

    def sync_choices(self, *, preset=None, model=None, mode=None):
        # DSH ignores changes at or below a projection's last journal cursor.
        # Advance that cursor even for changes between two model requests.
        changed = []
        if preset is not None and self.preset != preset:
            self.preset = preset
            self.event("agent-preset/selected", {"agentPreset": self.preset})
            changed.append("agentPreset")
        if model is not None and self.model != model:
            self.model = model
            self.event("model/selection", self.selection)
            changed.append("modelSelection")
        if mode is not None and self.mode != mode:
            self.mode = mode
            self.event("permission/preset", {"preset": "icode-" + mode})
            changed.append("permissions")
        if changed:
            self.project(*changed)

    def sync_host(self):
        engine = self.host.engine
        self.sync_choices(preset=engine.agent_profile.name if engine.agent_profile else None,
                          model=engine.active_model_profile.id if engine.active_model_profile else None,
                          mode=engine.approval_mode.value)

    def refresh_choices(self, *, explicit=False):
        if self.host or self.running:
            return
        preset = self.app.default_agent if self.preset not in self.app.agents and (explicit or self.blank) else None
        self.sync_choices(preset=preset, model=self.app.default_model if self.model not in self.app.models else None)

    async def switch_agent(self, preset):
        require_idle(self)
        if preset not in self.app.agents:
            raise ValueError("请选择可用的本地 iCode Agent")
        await self.history()
        if self.host or self.native_id:
            await self.start()
            event = ev.SessionOnlySwitch(session_id=self.native_id, agent=preset)
            await publish(self.host, event)
            if not event.applied:
                raise ValueError("iCode 未接受该 Agent")
            self.sync_host()
        else:
            self.sync_choices(preset=preset)
        return self.preset

    async def reload(self):
        require_idle(self)
        await self.history()
        await self.app.reload_catalogs()
        if self.host:
            await publish(self.host, ev.SettingsReload(session_id=self.native_id, manual=True,
                                                       session_scoped_model=True), ev.SettingsReloaded)
            self.sync_host()
        else:
            self.refresh_choices(explicit=True)
        self.app.catalog_changed()
        return {"model": self.model, "agent": self.preset}

    async def move(self, req):
        from workspaces import record_directories
        require_idle(self)
        require_confirm(req)
        await self.history()
        spaces = self.app.spaces
        key = req.get("workspaceId")
        target = spaces.native.get(key)
        if key and not target:
            raise ValueError("工作区已变更，请刷新列表。")
        raw = target.primary_cwd if target else (req.get("cwd") or "").strip() if isinstance(req.get("cwd"), str) else ""
        if not raw:
            raise ValueError("请填写工作目录")
        folder = (Path(self.cwd) / Path(raw).expanduser()).resolve()
        if not folder.is_dir():
            raise ValueError("目标目录不存在")
        if self.host or self.native_id:
            await self.start()
            source = self.host.engine.session.session_workspace
            change = ev.WorkspaceChange(session_id=self.native_id, primary_cwd=str(folder),
                workspace_operation=WorkspaceOperation.SELECT if target else WorkspaceOperation.NONE,
                workspace_id=target.id if target else None, workspace_snapshot=spaces.snapshot,
                confirmation=WorkspaceConfirmation.capture(source.id if source else None, str(folder)))
            result = await publish(self.host, change)
            if not result or not result.workspace_update:
                raise ValueError("工作目录切换未生效")
            self.cwd = result.workspace_update.primary_cwd
            record_directories(self.app, self.host.engine.workspace, self.native_id)
            self.sync_host()
        else:
            self.cwd = str(folder)
        spaces.mapping[self.id] = key or spaces.find(self.cwd) or spaces.add(self.cwd)
        await spaces.refresh()
        self.event("workspace-root/change", {"cwd": self.cwd})
        self.project("workingDirectory")
        self.notify("added", self.summary())
        spaces.replace()
        return {"cwd": self.cwd, "sessionId": self.id}

    async def rename(self, title):
        custom = title.strip()
        if len(custom) > 140:
            raise ValueError("标题最多 140 个字符。")
        if self.native_id:
            await self.history()
        meta = None
        if self.native_id:
            meta = await self.app.store.update_session_titles(self.native_id, custom_title=custom)
        self.custom_title = custom
        automatic = (meta.generated_title or summary_text(meta.title)) if meta else ""
        self.title = custom or automatic or None
        if self.host and self.native_id:
            try:
                await self.host.event_bus.publish(
                    ev.SessionTitleUpdated(
                        session_id=self.native_id,
                        title=custom,
                        custom=bool(custom),
                        display_title=self.title or custom,
                    ),
                )
            except Exception:
                pass
        seq = self.event("session/title", {"title": self.title or "", "source": {"kind": "user" if custom else "fallback"}})
        self.project("title")
        return {"title": self.title, "seq": seq}

    async def fork(self, req):
        # Lock ordering: chat.lock is never held while acquiring the global
        # creation lock.  Workspace edits acquire creation first and then the
        # chat locks; holding chat.lock across app.create/app.refresh here made
        # the two operations deadlock.  The RPC layer therefore calls fork
        # without an outer chat.lock and this method scopes it explicitly.
        async with self.lock:
            require_idle(self)
            if self.blank:
                raise ValueError("当前会话还没有可以分叉的对话")
            await self.history()
            await self.start()
            engine = self.host.engine
            current_turn = engine.current_turn_number
            target = current_turn
            if req.get("atSeq") is not None:
                cut = req_int(req["atSeq"], "分叉位置无效")
                if not 0 <= cut <= self.seq:
                    raise ValueError("分叉位置无效")
                completed = [r["event"]["data"]["turn"] for r in self.records[:cut+1]
                             if r["event"]["type"] == "turn/end"]
                target = completed[-1] if completed else 0
                if target < current_turn and target not in await asyncio.to_thread(engine.available_rollback_turns):
                    raise ValueError("iCode 没有保留这个位置的快照")
            workspace_id = self.app.spaces.mapping[self.id]
            preset = self.preset
            new_native_id = ""
            if target != 0:
                event = await publish(self.host, ev.SessionFork(session_id=self.native_id), ev.SessionForked)
                new_native_id = event.new_session_id
        # No chat.lock is held here: refresh/create may take the creation lock
        # while a workspace edit waits for this chat's lock.
        if target == 0:
            return await self.app.create({"workspaceId": workspace_id, "agentPreset": preset})
        await self.app.refresh()
        child = next((c for c in self.app.chats.values() if c.native_id == new_native_id), None)
        if not child:
            raise ValueError("iCode 分支已保存，请刷新会话列表")
        if target < current_turn:
            # Trim only the new branch, never the source or the working tree.
            try:
                async with child.lock:
                    plan = await child.rollback_plan({"target": target})
                    await child.rollback({"token": plan["token"], "confirm": True, "revert": False})
            except Exception:
                try:
                    async with child.lock:
                        await child.remove({"confirm": True})
                except Exception:
                    pass
                raise
        return {"sessionId": child.id}

    async def rollback_plan(self, req):
        require_idle(self)
        if self.blank:
            return {"targets": [], "current": 0}
        await self.history()
        await self.start()
        engine = self.host.engine
        owner = await engine.begin_rollback_projection(session_id=self.native_id,
                                                        session_generation=engine.session_generation)
        if not owner:
            raise ValueError("iCode 正在准备快照，请稍后重试")
        try:
            turns = await asyncio.to_thread(engine.available_rollback_turns)
            current = engine.current_turn_number
            prompts = engine.turn_prompt_previews()
            out = {"targets": [{"value": t, "prompt": prompts.get(t+1, "")} for t in reversed(turns)],
                   "current": current}
            if not turns:
                return out
            if req.get("target") is not None:
                target = req_int(req["target"], "所选轮次没有可用的回滚快照")
            elif req.get("count") is not None:
                target = current - req_int(req["count"], "所选轮次没有可用的回滚快照")
            else:
                target = turns[-1]
            if "messageId" in req:
                # DSH can page or virtualize messages. Resolve the actual
                # durable user row in this projection, never a DOM index.
                msg_id = req["messageId"]
                dsh_turns = getattr(self, "dsh_message_turns", None)
                matched = False
                if isinstance(dsh_turns, dict) and msg_id in dsh_turns:
                    mapped = dsh_turns[msg_id]
                    if isinstance(mapped, int) and not isinstance(mapped, bool) and mapped in turns and mapped < current:
                        target = mapped
                        matched = True
                if not matched:
                    match = None
                    for record in self.records:
                        event = record["event"]
                        if event["type"] == "turn/start":
                            match = event["data"]["turn"] - 1
                        if event["type"] == "user/message" and event["data"].get("id") == msg_id:
                            target = match
                            matched = True
                            break
                if not matched:
                    bridge = getattr(self.app, "native_bridge", None) or getattr(self.app, "bridge", None)
                    if req.get("fallbackLatest") is True or (
                        bridge is not None and hasattr(bridge, "has_chat_binding") and bridge.has_chat_binding(self.id)
                    ):
                        target = turns[-1]
                    else:
                        raise ValueError("这条消息已过期，请重新选择要撤回的提问。")
            if target not in turns or target >= current:
                raise ValueError("所选轮次没有可用的回滚快照")
            tracker = engine.mutation_tracker
            coord = engine.mutation_coordinator
            cwd = engine.workspace_primary_cwd
            files, plan = [], None
            if tracker:
                if coord:
                    await engine.refresh_mutation_attribution(force=True)
                files, plan = await asyncio.to_thread(project_rollback, tracker, coord, target, cwd)
            paths = [item["path"] for item in files]
            available = set(paths)
            copies = {path for path, snap in plan.entries if path in available and snap.content_hash} if plan else set()
            expected = dict(session_id=self.native_id, target_turn=target, expected_current_turn=current,
                            expected_conversation_revision=engine.conversation_revision,
                            expected_build_generation=engine.build_generation, expected_workspace_cwd=cwd)
            token = str(uuid4())
            self.rollback_ticket = RollbackPreview(token, expected, paths, copies, plan)
            return {**out, "target": target, "paths": paths, "files": files, "copies": sorted(copies),
                    "recovery": sorted({s.path for s in plan.recovery_snapshots}) if plan else [],
                    "blocked": bool(plan and plan.blocked_by_missing_backup),
                    "excluded": [(path, reason.value) for path, reason in plan.exclusions] if plan else [],
                    "warnings": [w.message for w in plan.warnings] if plan else [], "token": token}
        finally:
            engine.finish_rollback_projection(owner)

    async def rollback(self, req):
        require_idle(self)
        require_confirm(req)
        ticket = getattr(self, "rollback_ticket", None)
        if not ticket or ticket.token != req.get("token") or not self.host:
            raise ValueError("回滚预览已失效，请重新查看")
        cmd = ticket.command(req)
        self.rollback_ticket = None
        result = await publish(self.host, cmd)
        report = result.rollback if result else None
        if not report or not report.reached_target:
            raise ValueError("回滚未完成")
        if self.host.session_id != self.native_id:
            self.native_id = self.host.session_id
            if self.native_id:
                self.app.spaces.aliases[self.native_id] = self.id
                self.app.spaces.save()
        await self.rebuild_view(report.target_turn)
        return {"kept": report.target_turn, "discarded": report.discarded_turn_count,
                "draft": report.rolled_back_user_text, "restored": report.files_reverted,
                "files": [{"path": r.path, "ok": r.ok, "reason": r.reason} for r in report.restore_results],
                "warnings": [*report.warnings, *([result.error.message] if result.error else [])],
                "excluded": report.exclusions, "recovery": report.recovery_path}

    async def rebuild_view(self, target):
        saved = self.title
        Journal.__init__(self, self.id, self.cwd, self.model, self.preset, self.app.publish, self.created)
        self.title = saved if target else None
        if not target:
            self.custom_title = ""
            self.todos = []
        self.updated = now()
        if target:
            self.loaded = False
            await self.history()
            self.last_prompt = self.updated
        self.sync_host()
        self.update_read(completedTurn=self.turn, readTurn=self.turn, manualUnread=False, failed=False)
        self.replace_history()

    def require_releasable(self):
        require_idle(self)
        if self.pending or any(q["state"] in ("running", "queued") for q in self.asides.values()):
            raise ValueError("请先完成或取消待处理的提问。")
        if self.host and self.host.running_background_tasks or any(j.running for j in self.jobs.values()):
            raise ValueError("请先停止此会话的后台任务")

    async def release(self):
        async with self.initializing:
            self.require_releasable()
            self.child_tools.clear()
            if self.host:
                self.retryable = bool(self.host.engine.can_retry)
                await self.shutdown()
                self.asides.clear()
                self.injections.clear()
                self.hooks.clear()
                self.foreground_shells.clear()
                self.sleeps.clear()
                self.paused.clear()
                self.pause_ids.clear()
                self.wait_id = ""
                self.rollback_ticket = None
                meta = await self.app.store.load_session_meta(self.native_id)
                if meta:
                    self.updated = int(meta.updated_at.timestamp()*1000)
                    self.notify("activity", self.id, self.updated)
            elif not self.native_id:
                self.retryable = False
            # W2/P2-21 product decision: releasing the native host (explicit
            # release or a workspace directory edit) preserves the session's
            # last confirmed approval mode. Next Chat.start reconstructs the
            # host with self.mode; never silently reset auto/bypass to manual.
        return {"released": self.native_id}

    async def remove(self, req):
        require_confirm(req)
        self.require_releasable()
        await self.shutdown()
        spaces = self.app.spaces
        if self.native_id:
            # The native store rejects sessions still locked by another client.
            if await self.app.store.load_session_meta(self.native_id):
                await self.app.store.delete_session(self.native_id)
            await asyncio.to_thread(spaces.registry.remove_session_workspace, self.native_id)
            spaces.aliases.pop(self.native_id, None)
        self.app.chats.pop(self.id, None)
        spaces.feedback.pop(self.id, None)
        spaces.tool_filters.pop(self.id, None)
        wid = spaces.mapping.pop(self.id, None)
        for values in [spaces.archived, spaces.pinned, spaces.session_order.get(wid, [])]:
            if self.id in values:
                values.remove(self.id)
        spaces.save()
        self.notify("removed", self.id)
        spaces.replace()
        return {"removed": self.id, "workspaceId": wid}

    async def session_action(self, method, req, tools):
        return await _SESSION_ACTIONS.dispatch(method, self, req, tools)


_SESSION_ACTIONS = ActionRouter(unknown_error=lambda m: ValueError("iCode 不支持此会话操作：" + m))


@_SESSION_ACTIONS.handle("access")
async def _action_access(chat, _req, _tools):
    from handoff import access
    return await access(chat)


@_SESSION_ACTIONS.handle("requestRelease")
async def _action_request_release(chat, req, _tools):
    from handoff import request_release
    chat.require_releasable()
    return await request_release(chat, req)


@_SESSION_ACTIONS.handle("connect")
async def _action_connect(chat, req, _tools):
    require_confirm(req)
    require_idle(chat)
    if not chat.native_id or chat.native_id != req.get("id"):
        raise ValueError("请重新选择要继续的 iCode 会话。")
    await chat.history()
    await chat.start()
    return {"connected": chat.native_id}


@_SESSION_ACTIONS.handle("tools")
def _action_tools(chat, req, tools):
    return chat.tool_policy(req, tools)


@_SESSION_ACTIONS.handle("release")
async def _action_release(chat, _req, _tools):
    return await chat.release()


@_SESSION_ACTIONS.handle("identity")
async def _action_identity(chat, req, _tools):
    from handoff import session_action
    return await session_action(chat, "identity", req)


@_SESSION_ACTIONS.handle("openFolder")
async def _action_open_folder(chat, req, _tools):
    from handoff import session_action
    return await session_action(chat, "openFolder", req)


@_SESSION_ACTIONS.handle("openTerminal")
async def _action_open_terminal(chat, req, _tools):
    from handoff import session_action
    return await session_action(chat, "openTerminal", req)


@_SESSION_ACTIONS.handle("diff")
async def _action_diff(chat, req, _tools):
    if not chat.native_id:
        return {"files": [], "total": 0, "period": 0, "running": chat.running}
    tracker = chat.host.engine.mutation_tracker if chat.host else None
    mutations = tracker.serialize() if tracker and chat.running else None
    result = await asyncio.to_thread(as_diff, chat.app.store, chat.native_id, chat.cwd, req, mutations)
    return {**result, "running": chat.running}


@_SESSION_ACTIONS.handle("rollbackPlan")
async def _action_rollback_plan(chat, req, _tools):
    return await chat.rollback_plan(req)


@_SESSION_ACTIONS.handle("rollback")
async def _action_rollback(chat, req, _tools):
    return await chat.rollback(req)


@_SESSION_ACTIONS.handle("delete")
async def _action_delete(chat, req, _tools):
    return await chat.remove(req)


@_SESSION_ACTIONS.handle("copy")
async def _action_copy(chat, req, _tools):
    await chat.history()
    return {"text": copy_text(chat, req.get("args", ""))}


@_SESSION_ACTIONS.handle("reload")
async def _action_reload(chat, _req, _tools):
    result = await chat.reload()
    chat.app.profiles_changed()
    return result


@_SESSION_ACTIONS.handle("chdir")
async def _action_chdir(chat, req, _tools):
    return await chat.move(req)


@_SESSION_ACTIONS.handle("agent")
async def _action_agent(chat, req, _tools):
    return await chat.switch_agent(req["agent"])


@_SESSION_ACTIONS.handle("approval")
async def _action_approval(chat, req, _tools):
    return await chat.set_mode(req["mode"])


@_SESSION_ACTIONS.handle("retry")
async def _action_retry(chat, req, tools):
    # iCode marks the interrupted turn retryable before its stream
    # closes. A fast /retry after Stop must observe the final turn.
    if chat.stopping and chat.task:
        await asyncio.wait({chat.task}, timeout=5)
    require_idle(chat)
    await chat.history()
    await chat.start()
    if not chat.host.engine.can_retry:
        raise ValueError("iCode 当前没有可重试的中断或失败任务")
    guidance = req.get("text") if isinstance(req.get("text"), str) else ""
    return chat.enqueue({"content": [{"type": "text", "text": guidance or "重试"}],
                         "requestId": str(uuid4()), "retry": True, "guidance": guidance}, tools)
