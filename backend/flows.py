"""Native workflow sessions are independent of chat. A preview is a single-use capability."""
import asyncio
import json
import math
from contextlib import asynccontextmanager
from dataclasses import asdict, replace
from inspect import isawaitable
from pathlib import Path
from uuid import uuid4

import reports
from chrys.foundation.config.settings_store import load_settings
from chrys.foundation.config.spec import Source
from chrys.foundation.events import types as ev
from chrys.foundation.models.session_surface import SessionSurface
from chrys.foundation.models.workflow_session import WorkflowModelSelection
from chrys.foundation.models.workspace import Workspace
from chrys.orchestration.session_host import ChrysSessionHost
from chrys.orchestration.workflows.preview import (
    PreparedWorkflow,
    WorkflowInspection,
    bind_preview,
)
from chrys.service.approval.policy import ApprovalMode
from chrys.service.profiles.models.resolver import loaded_with_active_model_profile
from chrys.service.workflows.artifacts import (
    read_node_output,
    read_node_records,
    read_run_source,
    session_runs,
)
from chrys.service.workflows.discovery import (
    SOURCE_KIND_BUILTIN,
    read_entry_bytes,
    read_source,
)
from chrys.service.workflows.store import read_run_output
from helpers import (
    PreviewStore,
    ms_timestamp,
    req_int,
    req_str,
    resolve_chat_or_fallback,
    safe_err_message,
    scrub_secret_text,
)
from helpers import to_plain as plain
from interactions import ApprovalInbox, approval_reply, file_preview, question_answers
from journal import now
from rpc import ActionRouter
from sessions import as_diff, publish, require_confirm
from tools_bridge import (
    child_tools,
    register_child_provider,
    register_workflow_provider,
    workflow_tools,
)
from workspaces import record_directories


_LIVE_INTERACT_EVENTS = (
    ev.WorkflowNodeAskUser,
    ev.WorkflowNodeAnswered,
    ev.QuestionToUser,
    ev.HookConfirmationRequest,
    ev.HookConfirmationWithdrawn,
    ev.AskUserTimedOut,
)
_SID_REQUIRED_HOST_ACTIONS = frozenset({"model", "rollback"})
_MAX_LIVE_FLOWS = 24
_MAX_ARGS_CHARS = 16000


def uid():
    return uuid4().hex


def _bounded_args(args, limit=_MAX_ARGS_CHARS):
    sanitized = plain(args)
    try:
        encoded = json.dumps(sanitized, ensure_ascii=False)
    except (TypeError, ValueError):
        encoded = str(sanitized)
    if len(encoded) <= limit:
        return sanitized
    return {"_truncated": True, "preview": encoded[:limit]}


async def _shield_cleanup(coro):
    task = asyncio.ensure_future(coro)
    while not task.done():
        try:
            await asyncio.shield(task)
        except asyncio.CancelledError:
            pass
    return task.result()


def _parse_start_options(req):
    text = req_str(req.get("input", ""), "工作流输入必须是文本。")
    raw_timeout = req.get("timeout", 0)
    if isinstance(raw_timeout, bool):
        raise ValueError("超时时间必须是有限的数字秒（0 表示不限），不能使用布尔值。")
    if raw_timeout in (None, ""):
        duration = 0.0
    else:
        try:
            duration = float(raw_timeout)
        except (TypeError, ValueError):
            raise ValueError("超时时间必须是有限的数字秒（0 表示不限）。") from None
    if not math.isfinite(duration) or not 0 <= duration <= 86400 * 30:
        raise ValueError("超时时间必须是 0 到 2592000 秒之间的有限数字。")
    return text, duration


def flow_row(m):
    return {"id": m.session_id, "workflow": m.workflow_id, "title": m.display_title or m.workflow_id,
            "count": m.run_count, "run": m.latest_run_id, "cwd": m.primary_cwd,
            "status": m.latest_run.status if m.latest_run else "", "updated": ms_timestamp(m.updated_at)}


def source_row(source, catalog, ledger):
    return {"workflow": source.workflow_id, "origin": source.source_kind, "layout": source.layout,
            "path": source.canonical_path, "digest": source.source_digest,
            "builtin": source.source_kind == SOURCE_KIND_BUILTIN, "title": catalog.title(source, ledger=ledger) or ""}


def listing(catalog):
    found = catalog.discover()
    ledger = catalog.ledger()
    return {"items": [source_row(s, catalog, ledger) for s in found.sources],
            "skipped": [asdict(e) for e in found.skipped],
            "shadowed": [{"path": s.source.canonical_path, "by": s.shadowed_by.canonical_path}
                         for s in found.shadowed]}


def source_unavailable_message(discovery, workflow):
    """Explain a discovery skip instead of hiding its cause behind a generic stale-source error."""
    reasons = sorted({e.reason for e in discovery.skipped if e.workflow_id == workflow and e.reason})
    if reasons:
        return "工作流来源不可用，已被来源校验跳过：" + "；".join(reasons) + "。请修正来源文件后重新读取源码。"
    return "工作流已移动或更新，请重新读取源码。"


def get_source(catalog, req):
    discovery = catalog.discover()
    source = discovery.find(req["workflow"])
    if not source:
        raise ValueError(source_unavailable_message(discovery, req["workflow"]))
    if req.get("digest") and source.source_digest != req["digest"]:
        raise ValueError("工作流已移动或更新，请重新读取源码。")
    return source


def can_change_directory(source, origin):
    if source.source_kind == SOURCE_KIND_BUILTIN:
        return True
    if source.source_kind == "workdir":
        return False
    try:
        return not Path(source.canonical_path).resolve().is_relative_to(Path(origin).resolve())
    except OSError:
        return False


def inspect(catalog, req):
    source = get_source(catalog, req)
    inspection = WorkflowInspection.read(source)
    return {**source_row(source, catalog, catalog.ledger()), "environment": asdict(inspection.environment),
            "canChangeDirectory": not req.get("id") and can_change_directory(source, catalog.workdir),
            "source": source.source.decode("utf-8-sig", "replace"),
            "files": [f[0] for f in source.package.signature] if source.package else [],
            "readable": list(members(source))}


def members(source):
    if source.package and not source.plugin:
        for name, _, size in source.package.signature:
            if (size <= 1024 * 1024 and Path(name).suffix.lower() in (".py", ".pyw", ".md", ".txt")
                    and name != Path(source.canonical_path).name):
                yield name


def inspect_member(catalog, req):
    """Read one bounded file from the same native package the user is inspecting."""
    from configuration import SECRET_TEXT
    source = get_source(catalog, req)
    if (req.get("path") != source.canonical_path or req.get("digest") != source.source_digest
            or req.get("file") not in members(source)):
        raise ValueError("请从当前工作流来源清单选择可查看的文件。")
    directory = Path(source.package.directory).resolve()
    path = directory.joinpath(*req["file"].split("/"))
    try:
        resolved = path.resolve(strict=True)
    except (OSError, RuntimeError) as exc:
        raise ValueError("请检查工作流文件路径。") from exc
    if (not resolved.is_relative_to(directory) or
            any(p.is_symlink() or p.is_junction() for p in (path, *path.parents) if p.is_relative_to(directory))):
        raise ValueError("请检查工作流文件路径。")
    data = read_entry_bytes(path, source.source_kind)
    if len(data) > 1024 * 1024 or b"\x00" in data:
        raise ValueError("仅支持不超过 1 MiB 的文本文件。")
    fresh = read_source(Path(source.canonical_path), source.source_kind, layout=source.layout)
    if fresh.source_digest != source.source_digest:
        raise ValueError("文件已变化，请重新检查工作流来源。")
    text, count = SECRET_TEXT.subn("[已隐藏]", data.decode("utf-8-sig", "replace"))
    return {"source": text, "masked": bool(count)}


async def reviewed(catalog, req):
    source = await asyncio.to_thread(get_source, catalog, req)
    if req.get("digest") != source.source_digest or req.get("path") != source.canonical_path:
        raise ValueError("请先检查工作流来源和运行环境。")
    if source.source_kind != SOURCE_KIND_BUILTIN:
        require_confirm(req)
    return source


async def validate(catalog, req):
    """Use the same staged validator and report schema as icode workflow validate."""
    from chrys.app.cli.workflow import _report_json
    from chrys.foundation.platform import get_platform
    from chrys.orchestration.workflows.validation import validate_workflow_path
    from configuration import redact
    source = await reviewed(catalog, req)
    if source.plugin or source.source_kind == SOURCE_KIND_BUILTIN:
        raise ValueError("路径检查适用于项目和全局工作流。")
    settings = load_settings(workdir=catalog.workdir).settings
    report = await validate_workflow_path(str(source.canonical_path), config_dir=get_platform().config_dir,
                                          workspace=catalog.workdir, settings=settings)
    if await asyncio.to_thread(get_source, catalog, req) != source:
        raise ValueError("检查期间文件发生变化，请重新打开。")
    return redact(_report_json(report))


async def prepare(host, target, req):
    """Authorize exactly the inspected project entry before iCode executes its Python module."""
    catalog = host.workflow_catalog
    source = await reviewed(catalog, req)

    async def authorize(inspection):
        return inspection.source == source and req.get("confirm") is True

    preview = await catalog.preview(target.workflow_id, timeout=60, authorize=authorize,
                                    expected_identity=getattr(target, "identity", None))
    if preview.source != source:
        raise ValueError("工作流来源发生变化，请重新预览。")
    return PreparedWorkflow(target, await resolve_nodes(host, target, preview))


async def resolve_nodes(host, target, preview):
    # Even a standalone workflow can refer to an agent by id or display
    # name, or refer to a sub-agent. Use the same resolver as a real run.
    from chrys.orchestration.workflows.settings import preview_bindings
    host._load_registries_if_needed()
    admitted = await preview_bindings(
        preview.manifest, workspace=target.workspace, selected=target.model,
        agent_registry=host._agent_registry, model_registry=host._model_registry,
        settings_handle=host.engine.settings_handle, startup=host.engine.loaded_settings,
        workflow=preview.source.route)
    resolved = bind_preview(preview, admitted)
    if any(n.get("acp") for n in resolved.resolved_nodes):
        raise ValueError("此定义包含 ACP 节点。请选择 iCode 原生 Agent。")
    return resolved


def read_history(directory, req):
    from chrys.app.tui.widgets.workflow.records import read_observed_run
    records = session_runs(directory)
    if not req.get("run"):
        return [{"run": r.directory.name, "date": r.header.get("started_at"),
                 "outcome": getattr(r.terminal, "outcome", ""), "title": r.header.get("title", "")} for r in records]
    record = next((r for r in records if r.directory.name == req["run"]), None)
    if not record:
        raise ValueError("此工作流会话中没有该次运行。")
    observed = read_observed_run(record)
    if req.get("activation"):
        activation = req_str(req.get("activation"), "节点激活 ID 必须是字符串。")
        attempt = req_int(req.get("attempt"), "尝试次数必须是整数。")
        key = (activation, attempt)
        if key not in observed.attempts:
            raise ValueError("找不到指定节点或尝试次数。")
        node = observed.attempts[key]
        kind = next((r["kind"] for r in observed.started.manifest["nodes"] if r["id"] == node.node_id), "")
        return plain(asdict(read_node_records(record.directory, *key, node_kind=kind)))
    if req.get("source"):
        return {"source": read_run_source(record.directory).decode("utf-8-sig", "replace")}
    end = asdict(observed.finished) if observed.finished else None
    if end:
        kinds = {n["id"]: n["kind"] for n in observed.started.manifest["nodes"]}
        for item in end["outputs"]:
            try:
                data = read_node_output(record.directory, item["activation_id"], item["attempt"],
                                        node_kind=kinds.get(item["node_id"], ""))
                if data and isinstance(data.get("value"), dict):
                    item["summary_text"] = data["value"].get("text") or item["summary_text"]
            except (OSError, ValueError) as exc:
                item["summary_text"] = item["summary_text"] or str(exc)
    return plain({"start": asdict(observed.started), "end": end,
                  "attempts": [asdict(v) for v in observed.attempts.values()],
                  "events": [{"kind": type(f).__name__, **asdict(f)} for f in observed.facts],
                  "outputs": read_run_output(record.directory),
                  "usage": {k: asdict(v) for k, v in observed.usage.items()}})


class Live:
    def __init__(self, app, host, prepared):
        self.app = app
        self.host = host
        self.cwd = prepared.target.workspace.primary_cwd
        self.workspace = prepared.target.workspace
        self.id = getattr(prepared.target, "session_id", "")
        self.workflow = prepared.target.workflow_id
        self.manifest = plain(prepared.preview.manifest)
        self.run = ""
        self.key = uid()
        self.rows = []
        self.nodes = {}
        self.pending = {}
        self.approvals = ApprovalInbox(host, self.show_approval, self.hide_approval)
        self.end = None
        self.error = ""
        self.started = now()
        self.active = True
        self.entered = False
        self.stop_requested = False
        self.revision = 0

    def brief(self):
        return {"key": self.key, "id": self.id, "workflow": self.workflow, "run": self.run, "time": self.started,
                "pending": len(self.pending), "active": self.active, "revision": self.revision,
                "outcome": self.end["outcome"] if self.end else (
                    "cancelled" if self.stop_requested and not self.active else "failed" if self.error else "running")}

    def changed(self):
        self.revision += 1
        self.app.publish("$events", {"type": "emit", "event": "icode/workflow", "args": [self.brief()]})

    def snapshot(self):
        questions = []
        approvals = self.approvals
        for key, event in self.pending.items():
            item = {"key": key, "node": getattr(event, "node_id", ""), "kind": type(event).__name__}
            if approvals is not None:
                item.update(approvals.details(event))
            questions.append(item)
        return {**self.brief(), "manifest": self.manifest, "events": self.rows, "requests": questions, "end": self.end,
                "error": self.error, "nodes": list(self.nodes.values())}

    def show_approval(self, event):
        if not self.active or self.approvals is None:
            return
        self.pending[event.request_id] = event
        if not self.approvals.details(event)["judging"]:
            self.app.alert(self.host, "approval_required", flow=self.key)
        self.changed()

    def hide_approval(self, uid):
        self.pending.pop(uid, None)
        self.changed()

    async def interact(self, event):
        if not self.active:
            return
        if isinstance(event, ev.HookConfirmationRequest) and not event.claim.try_claim():
            return
        if isinstance(event, ev.AskUserTimedOut | ev.HookConfirmationWithdrawn |
                      ev.WorkflowNodeAnswered):
            self.pending.pop(event.request_id, None)
        else:
            self.pending[event.request_id] = event
            self.app.alert(self.host, "approval_required" if isinstance(event, ev.HookConfirmationRequest)
                           else "ask_user", flow=self.key)
        self.changed()

    async def answer(self, req):
        rid = req.get("requestId")
        event = self.pending.get(rid) if isinstance(rid, str) and rid else None
        if event is None:
            raise ValueError("请求已结束。")
        ids = dict(session_id=event.session_id, request_id=event.request_id)
        if isinstance(event, ev.HookConfirmationRequest | ev.ApprovalRequest):
            reply = approval_reply(event, req)
        else:
            answers = question_answers(event, req)
            if isinstance(event, ev.WorkflowNodeAskUser):
                reply = ev.WorkflowNodeAnswer(run_id=event.run_id, activation_id=event.activation_id,
                    node_id=event.node_id, request_id=event.request_id, answers=answers)
            else:
                reply = ev.AskUserResponse(**ids, answers=answers)
        if isinstance(reply, ev.ApprovalResponse):
            if self.approvals is None:
                raise ValueError("请求已结束。")
            await self.approvals.reply(reply)
            return
        if self.host is None:
            raise ValueError("请求已结束。")
        reserved = self.pending.pop(event.request_id, None)
        if reserved is None:
            raise ValueError("请求已结束。")
        try:
            await self.host.event_bus.publish(reply, raise_handler_errors=True)
        except BaseException:
            if self.active and event.request_id not in self.pending:
                self.pending[event.request_id] = reserved
            raise
        self.changed()

    async def retry(self, req):
        activation = req.get("activation")
        if not isinstance(activation, str) or not activation:
            raise ValueError("没有等待重试的对应节点。")
        attempt = req_int(req.get("attempt"), "尝试次数必须是整数。")
        node = self.nodes.get(activation)
        if not node or node["state"] != "awaiting_retry" or node["attempt"] != attempt:
            raise ValueError("没有等待重试的对应节点。")
        if self.host is None:
            raise ValueError("运行已结束。")
        await self.host.event_bus.publish(ev.WorkflowNodeRetryRequest(
            run_id=self.run, node_id=node["node_id"], activation_id=node["activation_id"],
            request_id=uid(), expected_failed_attempt=node["attempt"]), raise_handler_errors=True)

    def observe(self, event):
        label = type(event).__name__
        row = {"kind": label, "time": now()}
        if isinstance(event, ev.WorkflowRunAccepted):
            self.run, self.id = event.run_id, event.session_id
            record_directories(self.app, self.workspace, self.id)
        elif isinstance(event, ev.WorkflowRunFinished):
            self.end = plain(asdict(event))
            if event.outcome != "cancelled":
                self.app.alert(self.host, "turn_complete" if event.outcome == "completed" else "turn_error",
                               flow=self.key)
        elif isinstance(event, ev.WorkflowNodeStateChanged):
            self.nodes[event.activation_id] = plain(asdict(event))
        elif isinstance(event, ev.InvocationContentDelta):
            if event.channel != "answer":
                return
            inv = event.origin.invocation_id
            if self.rows and self.rows[-1].get("inv") == inv and len(self.rows[-1].get("text", "")) < 20000:
                self.rows[-1]["text"] += event.text
                self.revision += 1
                return
            row.update(inv=inv, text=event.text)
        elif isinstance(event, ev.InvocationToolCallStart):
            row.update(tool=event.tool_name, args=_bounded_args(event.args))
        elif isinstance(event, ev.InvocationToolCallResult):
            row.update(result=str(event.result)[:16000])
        elif isinstance(event, ev.Warning | ev.Error):
            row.update(text=event.message)
        elif not label.startswith("Workflow"):
            return
        for key in ("node_id", "attempt", "iteration", "state", "reason", "error", "message",
                    "summary_text", "verdict", "answer", "outcome"):
            value = getattr(event, key, None)
            if value is not None and value != "":
                row[key] = plain(value) if not isinstance(value, (str, int, float, bool)) else value
        self.rows.append(row)
        del self.rows[:-500]
        self.changed()

    async def _teardown(self):
        bus = getattr(self.host, "event_bus", None)
        unsub_bus = getattr(bus, "unsubscribe", None)
        if callable(unsub_bus):
            for kind in _LIVE_INTERACT_EVENTS:
                try:
                    res = unsub_bus(kind, self.interact)
                    if isawaitable(res):
                        await _shield_cleanup(res)
                except Exception:
                    pass
        if self.approvals is not None:
            unsub_approvals = getattr(self.approvals, "unsubscribe", None)
            if callable(unsub_approvals):
                try:
                    res = unsub_approvals()
                    if isawaitable(res):
                        await _shield_cleanup(res)
                except Exception:
                    pass
            try:
                self.approvals.reset()
            except Exception:
                pass
        self.pending.clear()
        ctx = getattr(self, "context", None)
        try:
            if ctx is not None:
                await _shield_cleanup(ctx.__aexit__(None, None, None))
        except Exception as exc:
            self.error = self.error or scrub_secret_text(safe_err_message(exc))[:2000]
        finally:
            self.approvals = None
            self.host = None
            self.context = None
            self.changed()

    async def execute(self, prepared, text, timeout, tools, children):
        self.entered = True
        scope_sid = self.id or f"icode-flow-{self.key}"
        token = workflow_tools.set((self.app.tools, tools, self.cwd, scope_sid) if tools else None)
        sub = child_tools.set(workflow_tools.get() if children else None)
        try:
            if self.stop_requested:
                raise asyncio.CancelledError
            if tools:
                register_workflow_provider()
                if children:
                    register_child_provider()
            await self.approvals.subscribe()
            for kind in _LIVE_INTERACT_EVENTS:
                await self.host.event_bus.subscribe(kind, self.interact)
            async for event in self.host.iter_workflow_events(prepared, input_text=text, timeout=timeout,
                                                               include_node_activity=True):
                self.observe(event)
        except asyncio.CancelledError:
            self.stop_requested = True
        except Exception as exc:
            self.error = scrub_secret_text(safe_err_message(exc))[:2000]
        finally:
            self.active = False
            child_tools.reset(sub)
            workflow_tools.reset(token)
            await self._teardown()

    async def cancel(self):
        if self.active and not self.stop_requested and self.end is None:
            self.stop_requested = True
            if self.run and self.host is not None:
                await self.host.cancel_workflow()
            elif self.entered and getattr(self, "task", None) is not None:
                # Cancelling an unscheduled task skips its finally block.
                # execute owns the already entered session context.
                self.task.cancel()


class Flows:
    def __init__(self, app):
        self.app = app
        self.previews = PreviewStore(maxsize=12, ttl=900.0)
        self.live = {}
        self._starting: set[str] = set()
        self.generation = 0

    def invalidate(self):
        self.generation += 1
        self.previews.clear()

    def scope(self, chat):
        spaces = getattr(self.app, "spaces", None)
        workspace = spaces.native.get(spaces.mapping.get(chat.id)) if spaces else None
        tool_filter = spaces.tool_filters.get(chat.id) if spaces else None
        return (self.generation, chat.id, chat.mode, chat.cwd, chat.preset, chat.model,
                tool_filter,
                asdict(workspace) if workspace else None)

    @asynccontextmanager
    async def host(self, chat, sid="", directory=""):
        cwd = directory or chat.cwd
        settings = load_settings(workdir=Path(cwd))
        if model := self.app.models.get(chat.model):
            settings = loaded_with_active_model_profile(settings, model, Source.CLI)
        spaces = getattr(self.app, "spaces", None)
        native = spaces.native.get(spaces.mapping.get(chat.id)) if spaces else None
        workspace = native if native and native.primary_cwd == cwd else Workspace.from_cwd(cwd)
        host = ChrysSessionHost(profile_name=chat.preset or self.app.default_agent,
                                loaded_settings=settings, state_store=self.app.store,
                                approval_mode=ApprovalMode(chat.mode), allow_user_interaction=True,
                                workspace=workspace, surface=SessionSurface.CLI)
        try:
            if sid:
                await host.load_workflow_session(sid)
            yield host
        finally:
            await host.shutdown()

    async def shutdown(self):
        flows = list(self.live.values())
        await asyncio.gather(*(f.cancel() for f in flows), return_exceptions=True)
        tasks = [f.task for f in flows if getattr(f, "task", None) is not None]
        if tasks:
            _, pending = await asyncio.wait(tasks, timeout=5.0)
            for task in pending:
                task.cancel()
            if pending:
                await asyncio.gather(*pending, return_exceptions=True)

    def remember(self, chat, prepared, scope):
        if self.scope(chat) != scope:
            raise ValueError("预览期间配置发生变化，请重新检查。")
        token = self.previews.put(uid(), (scope, prepared))
        preview = prepared.preview
        return plain({"token": token, "manifest": preview.manifest,
                      "environment": asdict(preview.environment), "model": getattr(prepared.target.model, "name", ""),
                      "approval": chat.mode, "workspace": asdict(prepared.target.workspace),
                      "warnings": [asdict(w) for w in preview.warnings], "bindings": preview.plugin_bindings,
                      "nodes": preview.resolved_nodes, "digest": preview.spec_digest})

    def _require_live_slot(self):
        while len(self.live) >= _MAX_LIVE_FLOWS:
            oldest = next((k for k, f in self.live.items() if not f.active), None)
            if not oldest:
                raise ValueError("当前运行中的工作流已达上限，请等待部分工作流完成后再启动。")
            self.live.pop(oldest)

    async def _verify_prepared(self, host, chat, prepared, sid, scope):
        if not await asyncio.to_thread(host.workflow_catalog.is_current, prepared.preview):
            raise ValueError("预览后工作流定义有变，请重新检查。")
        if sid and host.workflow_target(prepared.target.workflow_id) != prepared.target:
            raise ValueError("预览后会话模型或工作区发生变化。")
        current = await resolve_nodes(host, prepared.target, prepared.preview)
        if (current.resolved_nodes != prepared.preview.resolved_nodes
                or current.plugin_bindings != prepared.preview.plugin_bindings
                or scope != self.scope(chat)):
            raise ValueError("预览后 Agent、模型、插件或工作区发生变化，请重新检查。")

    async def start(self, chat, req, tools):
        require_confirm(req)
        text, duration = _parse_start_options(req)
        saved = self.previews.pop(req.get("token"), None)
        if not saved or saved[0] != self.scope(chat):
            raise ValueError("工作流预览已失效，请重新检查。")
        scope, prepared = saved
        sid = getattr(prepared.target, "session_id", "")
        if sid and (sid in self._starting or self._is_session_running(sid)):
            raise ValueError("请等待工作流完成。")
        directory = prepared.target.workspace.primary_cwd
        if not Path(directory).is_dir():
            raise ValueError("工作流运行目录已失效，请重新选择。")
        self._require_live_slot()
        if sid:
            self._starting.add(sid)
        try:
            ctx = self.host(chat, sid, directory)
            host = await ctx.__aenter__()
            try:
                await self._verify_prepared(host, chat, prepared, sid, scope)
                host.confirm_workflow(prepared)
                self._require_live_slot()
                flow = Live(self.app, host, prepared)
                flow.context = ctx
                if req.get("dshTools") is True:
                    selector = getattr(chat, "selected_tools", None)
                    allowed = selector(tools) if callable(selector) else list(tools)
                else:
                    allowed = []
                flow.task = asyncio.create_task(
                    flow.execute(prepared, text, duration, allowed, req.get("dshChildren") is True)
                )
                self.live[flow.key] = flow
                return flow.brief()
            except BaseException:
                await _shield_cleanup(ctx.__aexit__(None, None, None))
                raise
        finally:
            if sid:
                self._starting.discard(sid)

    def _is_session_running(self, sid):
        return bool(sid) and (
            sid in self._starting or any(f.active and f.id == sid for f in self.live.values())
        )

    async def _resolve_directory(self, chat, sid, action, req):
        if action not in ("preview", "validate") or not req.get("directory"):
            return ""
        if sid:
            raise ValueError("已保存的工作流会话绑定了运行目录。")
        candidate = (Path(chat.cwd) / Path(req["directory"]).expanduser()).resolve()
        if not candidate.is_dir():
            raise ValueError("请选择有效的工作流运行目录。")
        if candidate != Path(chat.cwd).resolve():
            # A different directory may contain a higher-priority definition.
            # Check both catalogs against the source that the user reviewed.
            async with self.host(chat) as origin:
                source = await reviewed(origin.workflow_catalog, req)
                if not can_change_directory(source, chat.cwd):
                    raise ValueError("项目工作流绑定了来源目录。")
        return str(candidate)

    async def _live_command(self, action, req):
        key = req.get("key")
        flow = self.live.get(key) if isinstance(key, str) else None
        if not flow:
            raise ValueError("请从工作流历史中重新打开。")
        if action != "status" and not flow.active:
            raise ValueError("运行已结束。")
        result = await _LIVE_FLOW_ACTIONS.dispatch(action, flow, req)
        if action == "filePreview":
            return result
        return flow.brief() if req.get("revision") == flow.revision else flow.snapshot()

    async def command(self, action, req, tools):
        if _LIVE_FLOW_ACTIONS.has(action):
            return await self._live_command(action, req)
        chat = await resolve_chat_or_fallback(self.app, req)
        if action == "start":
            return await self.start(chat, req, tools)
        if not _SESSION_FLOW_ACTIONS.has(action) and not _HOST_FLOW_ACTIONS.has(action):
            raise ValueError("未知工作流操作。")
        raw_id = req.get("id", "")
        if raw_id is None:
            raw_id = ""
        if not isinstance(raw_id, str):
            raise ValueError("工作流会话 ID 必须是字符串。")
        sid = raw_id.strip()
        if (_SESSION_FLOW_ACTIONS.has(action) or action in _SID_REQUIRED_HOST_ACTIONS) and not sid:
            raise ValueError("缺少工作流会话 ID。")
        if sid:
            meta = next((m for m in await self.app.store.list_sessions(kind="workflow") if m.session_id == sid), None)
            if not meta:
                raise ValueError("找不到 iCode 工作流会话。")
            if _SESSION_FLOW_ACTIONS.has(action):
                return await _SESSION_FLOW_ACTIONS.dispatch(action, self, sid, meta, req)
            if action in _SID_REQUIRED_HOST_ACTIONS and self._is_session_running(sid):
                raise ValueError("请等待工作流完成。")
        scope = self.scope(chat)
        directory = await self._resolve_directory(chat, sid, action, req)
        async with self.host(chat, sid, directory) as host:
            return await _HOST_FLOW_ACTIONS.dispatch(action, self, host, chat, sid, scope, req)


_LIVE_FLOW_ACTIONS = ActionRouter(unknown_error=lambda _: ValueError("未知工作流操作。"))
_SESSION_FLOW_ACTIONS = ActionRouter(unknown_error=lambda _: ValueError("未知工作流操作。"))
_HOST_FLOW_ACTIONS = ActionRouter(unknown_error=lambda _: ValueError("未知工作流操作。"))


@_LIVE_FLOW_ACTIONS.handle("status")
def _flow_live_status(_flow, _req):
    return None


@_LIVE_FLOW_ACTIONS.handle("filePreview")
async def _flow_live_preview(flow, req):
    rid = req.get("requestId")
    event = flow.pending.get(rid) if isinstance(rid, str) else None
    return await file_preview(event)


@_LIVE_FLOW_ACTIONS.handle("cancel")
async def _flow_live_cancel(flow, _req):
    await flow.cancel()


@_LIVE_FLOW_ACTIONS.handle("answer")
async def _flow_live_answer(flow, req):
    await flow.answer(req)


@_LIVE_FLOW_ACTIONS.handle("retry")
async def _flow_live_retry(flow, req):
    await flow.retry(req)


@_SESSION_FLOW_ACTIONS.handle("trace")
async def _flow_session_trace(flows, sid, _meta, req):
    if req.get("format") not in ("json", "perfetto"):
        raise ValueError("工作流支持 JSON 和 Perfetto 分析导出。")
    return await reports.trace(flows.app.store, sid, req)


@_SESSION_FLOW_ACTIONS.handle("diff")
async def _flow_session_diff(flows, sid, meta, req):
    state = await flows.app.store.load_workflow_session(sid)
    mutations = state.mutations if state is not None else None
    result = await asyncio.to_thread(as_diff, flows.app.store, sid, meta.primary_cwd, req, mutations)
    return {**result, "running": flows._is_session_running(sid)}


@_SESSION_FLOW_ACTIONS.handle("history")
async def _flow_session_history(flows, sid, _meta, req):
    return await asyncio.to_thread(read_history, flows.app.store.session_dir(sid), req)


@_SESSION_FLOW_ACTIONS.handle("rename")
async def _flow_session_rename(flows, sid, _meta, req):
    if flows._is_session_running(sid):
        raise ValueError("请等待工作流完成。")
    raw_title = req.get("title")
    if not isinstance(raw_title, str):
        raise ValueError("标题必须是文本（留空可恢复自动标题）。")
    title = raw_title.strip()
    if len(title) > 140:
        raise ValueError("标题最多 140 个字符（留空可恢复自动标题）。")
    # W2/P2-15: an empty title clears the custom overlay and restores
    # the automatic/workflow title exactly like native Chat.rename.
    meta = await flows.app.store.update_session_titles(sid, custom_title=title)
    return {"title": (meta.display_title or meta.workflow_id or "") if meta else "",
            "custom": bool(title), "cleared": not title}


@_SESSION_FLOW_ACTIONS.handle("delete")
async def _flow_session_delete(flows, sid, _meta, req):
    if flows._is_session_running(sid):
        raise ValueError("请等待工作流完成。")
    require_confirm(req)
    await flows.app.store.delete_session(sid)
    return {"deleted": True}


@_HOST_FLOW_ACTIONS.handle("list")
async def _flow_host_list(flows, host, chat, _sid, _scope, _req):
    catalog = host.workflow_catalog
    result = await asyncio.to_thread(listing, catalog)
    result.update(
        cwd=str(catalog.workdir),
        live=[f.brief() for f in flows.live.values() if f.active],
        sessions=[flow_row(m) for m in await flows.app.store.list_sessions(kind="workflow") if m.run_count],
        models=flows.app.model_options(),
        model=chat.model,
    )
    return result


@_HOST_FLOW_ACTIONS.handle("inspect")
async def _flow_host_inspect(_flows, host, chat, _sid, _scope, req):
    catalog = host.workflow_catalog
    info = await asyncio.to_thread(inspect, catalog, req)
    target = host.workflow_target(req["workflow"])
    info.update(model=target.model.profile_id if target.model else chat.model, cwd=str(catalog.workdir))
    return info


@_HOST_FLOW_ACTIONS.handle("inspectFile")
async def _flow_host_inspect_file(_flows, host, _chat, _sid, _scope, req):
    return await asyncio.to_thread(inspect_member, host.workflow_catalog, req)


@_HOST_FLOW_ACTIONS.handle("validate")
async def _flow_host_validate(_flows, host, _chat, _sid, _scope, req):
    return await validate(host.workflow_catalog, req)


@_HOST_FLOW_ACTIONS.handle("removeSource")
async def _flow_host_remove_source(flows, host, _chat, _sid, _scope, req):
    require_confirm(req)
    catalog = host.workflow_catalog
    source = await asyncio.to_thread(get_source, catalog, req)
    if source.source_digest != req.get("digest") or source.canonical_path != req.get("path"):
        raise ValueError("请先检查文件。")
    await asyncio.to_thread(catalog.delete, source.canonical_path)
    flows.invalidate()
    return {"removed": source.canonical_path}


@_HOST_FLOW_ACTIONS.handle("preview")
async def _flow_host_preview(flows, host, chat, sid, scope, req):
    target = host.workflow_target(req["workflow"])
    if not sid and req.get("model"):
        key = req.get("model")
        if not isinstance(key, str) or key not in flows.app.models:
            raise ValueError("未知 iCode 模型，请刷新模型列表后重新选择。")
        model = flows.app.models[key]
        target = replace(target, model=WorkflowModelSelection(model.id, model.name, model.model_id))
    prepared = await prepare(host, target, req)
    return flows.remember(chat, prepared, scope)


@_HOST_FLOW_ACTIONS.handle("model")
async def _flow_host_model(flows, host, _chat, sid, _scope, req):
    if not sid:
        raise ValueError("未知工作流操作。")
    host._load_registries_if_needed()
    await host.engine.prepare()
    key = req.get("model")
    if not isinstance(key, str) or key not in flows.app.models:
        raise ValueError("未知 iCode 模型，请刷新模型列表后重新选择。")
    model = flows.app.models[key]
    result = await publish(host, ev.WorkflowModelChangeRequest(
        session_id=sid, profile_id=model.id, request_id=uid()), ev.WorkflowModelChangeResult)
    if result.error:
        raise ValueError(result.error)
    return plain(asdict(result))


@_HOST_FLOW_ACTIONS.handle("rollback")
async def _flow_host_rollback(_flows, host, _chat, sid, _scope, req):
    if not sid:
        raise ValueError("未知工作流操作。")
    host._load_registries_if_needed()
    await host.engine.prepare()
    if req.get("token"):
        require_confirm(req)
    result = await publish(host, ev.WorkflowRollbackRequest(
        session_id=sid, run_id=req["run"], token=req.get("token", ""), request_id=uid()),
        ev.WorkflowRollbackResult)
    if result.error:
        raise ValueError(result.error)
    return plain(asdict(result))
