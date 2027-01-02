"""Declarative RPC command and stream blueprints for the iCode backend worker.

Organizes all RPC endpoints into cohesive domain blueprints instead of a single
procedural if/elif switchboard. Imports no ``chrys`` modules directly.
"""
from __future__ import annotations

import asyncio
from pathlib import Path

import i18n
import references
import reports
import support
from activity import follow_job
from commands import command_rpc
from configuration import require_confirm
from feedback import feedback
from resources import resource_rpc
from rpc import RpcContext, RpcRouter, session_route
from search import fold_page, search_stream
from tools_bridge import public_name
from workspaces import recent_directories

_CONFIG_CATALOG_MUTATIONS = frozenset({
    "saveProfile", "removeProfile", "saveSettings", "mcpImport",
})
_RESOURCE_CATALOG_MUTATIONS = frozenset({"save", "delete"})
_PERMISSION_MODES = {
    "danger-full-access": "bypass",
    "icode-manual": "manual",
    "auto": "auto",
    "icode-auto": "auto",
    "icode-bypass": "bypass",
}

# Read-only DSH shell capabilities that are optional and safe to describe minimally.
_OPTIONAL_DEFAULTS = {
    "llm/listProviders": [{"id": "icode", "name": "iCode"}],
    "llm/listConfigurableProviders": [],
    "credentials/describe": {},
    "dynamicCordisRunner/syncInspectManifest": None,
    "dynamicCordisRunner/inventory": [],
}

# W2-R-05: DSH shell surfaces that cannot be represented truthfully by iCode.
# Never return fake []/false/{} success to a direct owner RPC.
_DSH_ONLY_SURFACES = {
    "schedule/catalog": "计划任务",
    "desktopFiles/canOpen": "Desktop 文件能力",
    "desktopFiles/applications": "Desktop 应用列表",
    "cuaAccess/systemInputConfiguration": "CUA 系统输入配置",
    "cuaAccess/animationsAvailable": "CUA 动画能力",
    "cuaAccess/previewAvailable": "CUA 预览能力",
    "cuaAccess/applications": "CUA 应用列表",
    "cuaAccess/applicationIcons": "CUA 应用图标",
    "cuaAccess/systemStatus": "CUA 系统状态",
    "deviceHub/reportBrowserDetails": "设备在线状态",
    "deviceHub/reportRecognition": "设备识别",
}


def build_router() -> RpcRouter:
    """Assemble the complete backend RPC router from modular domain blueprints."""
    router = RpcRouter()
    _register_system_routes(router)
    _register_domain_prefix_routes(router)
    _register_icode_routes(router)
    _register_session_query_routes(router)
    _register_session_control_routes(router)
    _register_stream_routes(router)
    router.register_static(_OPTIONAL_DEFAULTS)
    router.register_dsh_only(_DSH_ONLY_SURFACES)
    return router


# ---------------------------------------------------------------------------
# System, Catalog, Presets & Events Blueprint
# ---------------------------------------------------------------------------
def _register_system_routes(router: RpcRouter) -> None:
    @router.command("backend/refresh")
    async def backend_refresh(ctx: RpcContext):
        return await ctx.app.refresh_backend()

    @router.command("backend/info", require_compat=False)
    async def backend_info(ctx: RpcContext):
        if ctx.req.get("refresh") and ctx.app.compat["ok"]:
            await ctx.app.refresh_backend()
        return {
            "version": ctx.app.icode_version,
            "models": len(ctx.app.models),
            "sandbox": ctx.app.sandbox_status(),
            "compatibility": i18n.localized_report(ctx.app.compat),
            "locale": i18n.current_locale(),
            "warnings": [i18n.translate(ctx.app.spaces.recovery)] if ctx.app.spaces.recovery else [],
            "tools": [
                {"name": public_name(t["name"]), "original": t["name"], "description": t["description"]}
                for t in ctx.tools
            ],
        }

    @router.command("models/catalog")
    def models_catalog(ctx: RpcContext):
        return ctx.app.models_catalog()

    @router.command("agentPresets/list")
    def agent_presets_list(ctx: RpcContext):
        return {"presets": ctx.app.presets()}

    @router.command("agentPresets/select")
    @session_route(lock=True, id_resolver=lambda ctx: ctx.args["agentId"])
    async def agent_presets_select(ctx: RpcContext):
        return await ctx.chat.switch_agent(ctx.args["agentPreset"])

    @router.command("permissionPresets/catalog")
    def permission_presets_catalog(ctx: RpcContext):
        options = [
            {"value": "icode-manual", "name": i18n.translate("iCode 手动审批")},
            {"value": "icode-auto", "name": i18n.translate("iCode 自动审核"),
             "description": i18n.translate("由 iCode 评估工具请求")},
            {"value": "icode-bypass", "name": i18n.translate("iCode 跳过审批"),
             "description": i18n.translate("允许工具直接执行")},
        ]
        return {"options": options, "defaultOptions": options, "defaultPreset": "icode-" + ctx.app.new_chat_mode}

    @router.command("permissionPresets/set")
    @session_route(
        lock=True,
        id_resolver=lambda ctx: ctx.args.get("agentId") or ctx.req.get("agentId") or ctx.req.get("sessionId"),
    )
    async def permission_presets_set(ctx: RpcContext):
        # Accept both the real DSH payload (args are the request) and the
        # nested {request:{...}} transport form used by the worker tests.
        return await ctx.chat.set_mode(_PERMISSION_MODES.get(ctx.req.get("value") or ctx.req.get("preset")))

    @router.command("$events/result")
    async def events_result(ctx: RpcContext):
        if not ctx.app.stream_hub.is_client_channel(ctx.args.get("clientId")):
            raise ValueError("iCode 交互请求已过期")
        event_id = ctx.args.get("eventId")
        if event_id in ctx.app.answered_events:
            raise ValueError("当前请求已过期或已由其他窗口处理")
        target = next((chat for chat in ctx.app.chats.values() if event_id in chat.pending), None)
        if target is None:
            return
        for key in ("sessionId", "chatId", "agentId"):
            wanted = ctx.args.get(key)
            if wanted and wanted != target.id:
                raise ValueError("不能回答其他 iCode 会话的待处理请求。")
        # Reserve event_id before awaiting answer() to close concurrent double-answer races.
        ctx.app.mark_answered(event_id)
        try:
            await target.answer(event_id, ctx.args.get("outcome"))
        except BaseException:
            # If validation rejected the reply while the request is still pending, allow retry.
            if event_id in target.pending:
                ctx.app.answered_events.pop(event_id, None)
            raise


# ---------------------------------------------------------------------------
# Domain Prefix Blueprints (Workflow, Config, Resource, Manage, Workspace)
# ---------------------------------------------------------------------------
def _register_domain_prefix_routes(router: RpcRouter) -> None:
    @router.command("commands/list", "commands/execute", "skills/list", "icode/manual")
    async def commands_dispatch(ctx: RpcContext):
        return await command_rpc(ctx.app, ctx.method, ctx.args, ctx.tools)

    @router.command("workspace/recentDirectories")
    async def workspace_recent_directories(ctx: RpcContext):
        return await recent_directories(ctx.app)

    @router.prefix("bridge/")
    async def bridge_prefix(ctx: RpcContext):
        return await ctx.app.native_bridge.command(ctx.action, ctx.req, ctx.tools)

    @router.prefix("workflow/")
    async def workflow_prefix(ctx: RpcContext):
        return await ctx.app.flows.command(ctx.action, ctx.req, ctx.tools)

    @router.prefix("config/")
    async def config_prefix(ctx: RpcContext):
        result = await ctx.app.config.command(ctx.action, ctx.req)
        if ctx.action in _CONFIG_CATALOG_MUTATIONS:
            ctx.app.catalog_changed()
            ctx.app.profiles_changed()
        return result

    @router.prefix("resource/")
    async def resource_prefix(ctx: RpcContext):
        result = await resource_rpc(ctx.app, ctx.action, ctx.req)
        if ctx.action in _RESOURCE_CATALOG_MUTATIONS:
            ctx.app.catalog_changed()
        return result

    @router.prefix("manage/")
    async def manage_prefix(ctx: RpcContext):
        return await ctx.app.management.command(ctx.action, ctx.req)

    @router.prefix("workspace/")
    async def workspace_prefix(ctx: RpcContext):
        async with ctx.app.creation:
            return await ctx.app.spaces.command(ctx.action, ctx.req)


# ---------------------------------------------------------------------------
# iCode Native Tooling & Reports Blueprint
# ---------------------------------------------------------------------------
def _register_icode_routes(router: RpcRouter) -> None:
    @router.command("icode/usage")
    async def icode_usage(ctx: RpcContext):
        return await asyncio.to_thread(reports.usage, ctx.app, ctx.req)

    @router.command("icode/guide")
    async def icode_guide(ctx: RpcContext):
        return await asyncio.to_thread(support.guide, ctx.req)

    @router.command("icode/taskText")
    async def icode_task_text(ctx: RpcContext):
        return await asyncio.to_thread(support.task_text, ctx.req)

    @router.command("icode/editor")
    @session_route()
    def icode_editor(ctx: RpcContext):
        if ctx.app.draft_editors is None:
            from draft_keys import DraftEditors
            ctx.app.draft_editors = DraftEditors()
        return ctx.app.draft_editors.handle(ctx.chat, ctx.req)

    @router.command("icode/diagram")
    async def icode_diagram(ctx: RpcContext):
        if "source" in ctx.req:
            return await asyncio.to_thread(support.diagram, ctx.req["source"])
        chat = await ctx.app.resolve_chat(ctx.req["sessionId"])
        await chat.history()
        return support.mermaid_sources(chat)

    @router.command("icode/history")
    async def icode_history(ctx: RpcContext):
        await ctx.app.history_writer.flush()
        return await asyncio.to_thread(support.history, ctx.req)

    @router.command("icode/logs")
    async def icode_logs(ctx: RpcContext):
        return await asyncio.to_thread(support.logs, ctx.req)

    @router.command("icode/migration")
    async def icode_migration(ctx: RpcContext):
        return await ctx.app.migration.command(ctx.req)

    @router.command("icode/defaultApproval")
    def icode_default_approval(ctx: RpcContext):
        current = ctx.app.settings.default_approval_mode
        if "mode" in ctx.req:
            if ctx.req.get("confirm") is not True or ctx.req["mode"] not in ("manual", current):
                raise ValueError("请核对 iCode 默认审批模式后再确认。")
            ctx.app.spaces.state["confirmedApprovalMode"] = ctx.req["mode"]
            ctx.app.spaces.save()
        return {"configured": current, "newChat": ctx.app.new_chat_mode}

    @router.command("icode/buddy")
    async def icode_buddy(ctx: RpcContext):
        return await reports.interact_buddy(ctx.app, ctx.req)

    @router.command("icode/trace")
    @session_route()
    async def icode_trace(ctx: RpcContext):
        return await reports.trace(ctx.app.store, ctx.chat.native_id, ctx.req)

    @router.command("icode/runtime")
    @session_route(lock=True)
    async def icode_runtime(ctx: RpcContext):
        return await reports.runtime(ctx.chat, ctx.tools)

    @router.command("icode/chats")
    async def icode_chats(ctx: RpcContext):
        stored = await ctx.app.refresh()
        rows = [
            {
                "id": c.id,
                "nativeId": c.native_id,
                "cwd": c.cwd,
                "title": c.title,
                "updated": c.updated,
                "agent": c.preset,
                "running": c.running,
                "turns": getattr(stored.get(c.native_id), "turn_count", 0),
                "bytes": getattr(stored.get(c.native_id), "size_bytes", 0),
                "model": getattr(stored.get(c.native_id), "model_id", "") or c.model,
                "attached": c.host is not None,
                "archived": c.id in ctx.app.spaces.archived,
                "workspaceId": ctx.app.spaces.mapping[c.id],
            }
            for c in ctx.app.chats.values()
        ]
        return sorted(rows, key=lambda c: -c["updated"])

    @router.command("icode/picker")
    @session_route()
    def icode_picker(ctx: RpcContext):
        if ctx.chat.running:
            return {"items": []}
        if ctx.req.get("agents"):
            return {"current": ctx.chat.preset, "items": ctx.app.presets()}
        return {
            "current": ctx.chat.model,
            "items": [m for group in ctx.app.models_catalog()["groups"] for m in group["models"]],
        }


# ---------------------------------------------------------------------------
# Session Read / Inspection Blueprint
# ---------------------------------------------------------------------------
async def _try_resolve_session(ctx: RpcContext):
    """Best-effort chat lookup returning ``(sid, chat_or_none)`` for global-capable endpoints."""
    sid = ctx.req.get("sessionId") or (ctx.req.get("address") or {}).get("sessionId")
    if not sid:
        return "", None
    try:
        return sid, await ctx.app.resolve_chat(sid)
    except ValueError:
        return sid, None


def _global_tools_view(ctx: RpcContext, sid: str) -> dict:
    """Expose and persist DSH tool filters for unbound / welcome sessions."""
    key_id = sid or "__global__"
    tools = ctx.tools or []
    spaces = ctx.app.spaces
    if ctx.req.get("save"):
        require_confirm(ctx.req)
        names = {t["name"] for t in tools}
        raw_main = ctx.req.get("main", [])
        raw_children = ctx.req.get("children", [])
        if ctx.req.get("all") is not True and (
            not isinstance(raw_main, list) or not all(isinstance(x, str) for x in raw_main)
        ):
            raise ValueError("工具列表参数无效。")
        if not isinstance(raw_children, list) or not all(isinstance(x, str) for x in raw_children):
            raise ValueError("工具列表参数无效。")
        allow = names if ctx.req.get("all") is True else set(raw_main)
        child = set(raw_children)
        if not child <= allow <= names:
            raise ValueError("工具列表已变化，请刷新后再选择。")
        if ctx.req.get("all") is True:
            if key_id != "__global__" and "__global__" in spaces.tool_filters:
                spaces.tool_filters[key_id] = sorted(names)
            else:
                spaces.tool_filters.pop(key_id, None)
        else:
            spaces.tool_filters[key_id] = sorted(allow)
        spaces.save()
    enabled = spaces.tool_filters.get(key_id)
    if enabled is None and key_id != "__global__":
        enabled = spaces.tool_filters.get("__global__")
    active = {t["name"] for t in tools} if enabled is None else set(enabled)
    is_all = enabled is None or (
        key_id != "__global__"
        and key_id in spaces.tool_filters
        and "__global__" in spaces.tool_filters
        and bool(tools)
        and active >= {t["name"] for t in tools}
    )
    return {
        "all": is_all,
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


def _register_session_query_routes(router: RpcRouter) -> None:
    @router.command("session/list")
    def session_list(ctx: RpcContext):
        return {"items": [c.summary() for c in ctx.app.chats.values()]}

    @router.prefix("messageFeedback/")
    @session_route(history=True)
    def message_feedback(ctx: RpcContext):
        return feedback(ctx.chat, ctx.action, ctx.req)

    @router.command("sessionReferenceResolver/candidates")
    @session_route(id_resolver=lambda ctx: ctx.req["agentId"])
    def reference_candidates(ctx: RpcContext):
        return references.candidates(ctx.app, ctx.chat, ctx.req.get("query", ""))

    @router.command("pluginManager/listBundles")
    @session_route()
    async def list_bundles(ctx: RpcContext):
        return await references.bundles(ctx.app, ctx.chat)

    @router.command("sessionStatus/mark")
    @session_route()
    def session_status_mark(ctx: RpcContext):
        return ctx.chat.mark_read(ctx.req["action"])

    @router.command("session/attachment")
    @session_route(history=True)
    async def session_attachment(ctx: RpcContext):
        return await asyncio.to_thread(ctx.chat.media.read, ctx.req["attachment"])

    @router.command("session/roots")
    @session_route()
    def session_roots(ctx: RpcContext):
        workspace = ctx.app.spaces.native.get(ctx.app.spaces.mapping.get(ctx.chat.id))
        if workspace and workspace.primary_cwd == ctx.chat.cwd:
            return [path for path in workspace.roots if Path(path).is_dir()]
        return [ctx.chat.cwd]

    @router.command("session/branch")
    @session_route()
    async def session_branch(ctx: RpcContext):
        return await asyncio.to_thread(support.branch, ctx.chat.cwd)

    @router.command("session/header")
    @session_route(allow_missing=True)
    async def session_header(ctx: RpcContext):
        info = await asyncio.to_thread(support.branch, ctx.chat.cwd)
        sandbox = ctx.app.sandbox_status()
        return {
            "branch": info["branch"],
            "toolCount": ctx.chat.native_tool_count if ctx.chat.host else None,
            "hookCount": len(ctx.chat.hooks),
            "sandbox": sandbox["state"],
            "sandboxRequested": sandbox["requested"],
        }

    @router.command("session/filterFinished")
    @session_route()
    def session_filter_finished(ctx: RpcContext):
        return ctx.chat.filter_finished(ctx.req)

    @router.command("session/sidebar")
    @session_route(allow_missing=True, history=True)
    def session_sidebar(ctx: RpcContext):
        return ctx.chat.sidebar(ctx.req["tab"], full=ctx.req.get("full") is True)

    @router.command("session/referencePreview")
    @session_route()
    async def session_reference_preview(ctx: RpcContext):
        return await references.collect(ctx.chat, ctx.req["mention"])

    @router.command("session/monitor")
    @session_route()
    async def session_monitor(ctx: RpcContext):
        if not ctx.chat.running:
            await ctx.chat.history()
        return ctx.chat.monitor()

    @router.command("session/jobLog")
    @session_route()
    async def session_job_log(ctx: RpcContext):
        return await asyncio.to_thread(ctx.chat.job_log, ctx.req)

    @router.command("session/hookLog")
    async def session_hook_log(ctx: RpcContext):
        _sid, chat = await _try_resolve_session(ctx)
        if chat is None:
            if ctx.req.get("runId"):
                raise ValueError("此 Hook 的记录已过期")
            return {"records": [], "dropped": 0}
        return chat.hook_log(ctx.req)

    @router.command("session/tools")
    async def session_tools(ctx: RpcContext):
        sid, chat = await _try_resolve_session(ctx)
        if chat is None:
            return _global_tools_view(ctx, sid)
        async with chat.lock:
            return await chat.session_action("tools", ctx.req, ctx.tools)

    @router.command("session/projections")
    @session_route(history=True)
    def session_projections(ctx: RpcContext):
        return {"kind": "sequenced", **ctx.chat.projections()}

    @router.command("session/events")
    @session_route(history=True)
    def session_events(ctx: RpcContext):
        return ctx.chat.page(ctx.req)

    @router.command("session/folds")
    @session_route()
    async def session_folds(ctx: RpcContext):
        saved = (await ctx.app.store.load_session_transcript(ctx.chat.native_id, include_folds=True)
                 if ctx.chat.native_id else None)
        return await asyncio.to_thread(fold_page, saved.folds if saved else [], ctx.req)

    @router.command("session/export")
    @session_route(history=True)
    async def session_export(ctx: RpcContext):
        return await asyncio.to_thread(
            reports.conversation_export,
            reports.export_snapshot(ctx.chat),
            ctx.req.get("zip") is True,
        )


# ---------------------------------------------------------------------------
# Session Control & Lifecycle Mutation Blueprint
# ---------------------------------------------------------------------------
def _register_session_control_routes(router: RpcRouter) -> None:
    @router.command("session/create")
    async def session_create(ctx: RpcContext):
        return await ctx.app.create(ctx.req)

    @router.command("job/kill")
    @session_route()
    async def job_kill(ctx: RpcContext):
        job_id = ctx.req["jobId"]
        job = ctx.chat.jobs.get(job_id)
        if not job or not job.running:
            return {"outcome": "already-finished"}
        await ctx.chat.control_action({"action": "stopJob", "id": job_id})
        return {"outcome": "requested"}

    @router.command("fileUploads/upload", "session/upload", "session/uploadFile")
    @session_route(
        lock=True,
        id_resolver=lambda ctx: ctx.args.get("agentId") or ctx.req.get("sessionId") or ctx.args.get("sessionId"),
    )
    async def session_upload(ctx: RpcContext):
        return await asyncio.to_thread(ctx.chat.media.stage, ctx.req)

    @router.command("session/prompt")
    @session_route(lock=True, refresh_if_detached=True)
    async def session_prompt(ctx: RpcContext):
        return await ctx.chat.submit(ctx.req, ctx.tools)

    @router.command("session/selectModel")
    @session_route()
    async def session_select_model(ctx: RpcContext):
        if ctx.req.get("provider") != "icode":
            raise ValueError("不支持的模型提供方")
        bridge = getattr(ctx.app, "native_bridge", None)
        if bridge is not None:
            await bridge._await_stopping_turn(ctx.chat.id, ctx.chat)
        async with ctx.chat.lock:
            result = await ctx.chat.select(ctx.req["model"])
            bound = bridge is not None and bridge.has_chat_binding(ctx.chat.id)
            if bound:
                bridge.persist_binding(ctx.chat)
        if bound:
            await bridge.broadcast_state(ctx.chat)
        return result

    @router.command("session/updateQueue")
    @session_route()
    async def session_update_queue(ctx: RpcContext):
        return await ctx.chat.update_queue(ctx.req)

    @router.command("session/resumeQueue")
    @session_route()
    def session_resume_queue(ctx: RpcContext):
        return ctx.chat.resume_queue()

    @router.command("session/requests", "session/preview", "session/respond")
    @session_route()
    async def session_interactions(ctx: RpcContext):
        return await ctx.chat.interactions(ctx.method.split("/", 1)[1], ctx.req)

    @router.command("session/side")
    @session_route(lock=True, refresh_if_detached=lambda ctx: bool(ctx.req.get("question")))
    async def session_side(ctx: RpcContext):
        return await ctx.chat.side(ctx.req)

    @router.command("session/inject")
    @session_route()
    async def session_inject(ctx: RpcContext):
        return await ctx.chat.inject(ctx.req["text"], ctx.req.get("steer", False))

    @router.command("session/controlAction")
    @session_route()
    async def session_control_action(ctx: RpcContext):
        return await ctx.chat.control_action(ctx.req)

    @router.command("session/cancel")
    @session_route()
    async def session_cancel(ctx: RpcContext):
        return await ctx.chat.cancel()

    @router.command("session/rename")
    @session_route(lock=True)
    async def session_rename(ctx: RpcContext):
        return await ctx.chat.rename(ctx.req["title"])

    @router.command("session/clear")
    @session_route()
    async def session_clear(ctx: RpcContext):
        # Lock ordering: release chat.lock before calling app.create()
        # (which acquires app.creation) so workspace edits cannot deadlock.
        async with ctx.chat.lock:
            result = await ctx.chat.remove(ctx.req)
            if ctx.app.native_bridge is not None:
                ctx.app.native_bridge.clear_binding_session(ctx.chat.id)
            preset = ctx.chat.preset
        return await ctx.app.create({"workspaceId": result["workspaceId"], "agentPreset": preset})

    @router.command("session/fork")
    @session_route(refresh_if_detached=True)
    async def session_fork(ctx: RpcContext):
        # fork() owns its chat.lock scope so it can release it before
        # refreshing/creating (avoids lock-order inversion with workspace edits).
        return await ctx.chat.fork(ctx.req)

    @router.prefix("session/")
    @session_route(
        lock=True,
        refresh_if_detached=lambda ctx: ctx.action in ("retry", "connect"),
    )
    async def session_fallback(ctx: RpcContext):
        result = await ctx.chat.session_action(ctx.action, ctx.req, ctx.tools)
        if ctx.action == "delete" and ctx.app.native_bridge is not None:
            ctx.app.native_bridge.remove_binding(ctx.chat.id)
        return result


# ---------------------------------------------------------------------------
# Stream Subscriptions Blueprint
# ---------------------------------------------------------------------------
def _register_stream_routes(router: RpcRouter) -> None:
    @router.stream("bridge/turn")
    async def stream_bridge_turn(app, stream_id, _req, args):
        await app.native_bridge.open_turn(stream_id, args)

    @router.stream("bridge/llm-stream")
    async def stream_bridge_llm(app, stream_id, _req, args):
        await app.native_bridge.open_llm_stream(stream_id, args)

    @router.stream("session/follow")
    async def stream_session_follow(app, stream_id, req, _args):
        sid = req["address"]["sessionId"]
        chat = await app.resolve_chat(sid)
        await chat.history()
        app.stream_hub.attach(stream_id, "session/follow", sid, chat.snapshot(req))

    @router.stream("$events")
    def stream_events(app, stream_id, _req, _args):
        ready = {"type": "ready", "clientId": stream_id, "host": {"home": str(Path.home())}}
        if not app.stream_hub.attach(stream_id, "$events", None, ready):
            return
        for flow in app.flows.live.values():
            if flow.active:
                app.stream_hub.send_to(stream_id, {
                    "type": "emit", "event": "icode/workflow", "args": [flow.brief()],
                })
        for chat in app.chats.values():
            if chat.running:
                app.stream_hub.send_to(stream_id, {
                    "type": "emit", "event": "api-session/status", "args": [chat.id, True],
                })
            for key in chat.pending:
                app.stream_hub.send_to(stream_id, chat.question_frame(key))
            if chat.pending:
                app.stream_hub.send_to(stream_id, chat.pending_frame())

    @router.stream("workspace/follow")
    def stream_workspace_follow(app, stream_id, _req, _args):
        app.stream_hub.attach(stream_id, "workspace/follow", None, {
            "type": "baseline", "value": app.spaces.baseline(),
        })

    @router.stream("session/control")
    def stream_session_control(app, stream_id, _req, _args):
        projections = {c.id: c.projections() for c in app.chats.values() if c.loaded}
        app.stream_hub.attach(stream_id, "session/control", None, {
            "type": "baseline", "value": {"projections": projections},
        })

    @router.stream("sessionStatus/follow")
    def stream_session_status_follow(app, stream_id, _req, _args):
        items = [
            c.read_state for c in app.chats.values()
            if c.read_state["completedTurn"] or c.read_state["manualUnread"]
        ]
        app.stream_hub.attach(stream_id, "sessionStatus/follow", None, {
            "type": "baseline", "items": items,
        })

    @router.stream("job/list")
    async def stream_job_list(app, stream_id, req, _args):
        sid = req["sessionId"]
        chat = await app.resolve_chat(sid)
        app.stream_hub.attach(stream_id, "job/list", sid, chat.job_rows())

    @router.stream("job/follow")
    async def stream_job_follow(app, stream_id, req, _args):
        await follow_job(app, stream_id, await app.resolve_chat(req["sessionId"]), req)

    @router.stream("session/searchStream")
    async def stream_search(app, stream_id, req, _args):
        await search_stream(app, stream_id, req)
