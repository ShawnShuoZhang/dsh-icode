"""iCode commands and per-submission actions for DSH Web."""
import asyncio
from functools import lru_cache
from uuid import uuid4

from chrys.foundation.events import types as ev
from chrys.service.prompt_shortcuts.loader import load_prompt_shortcuts, prompt_shortcut_folders
from chrys.service.prompt_shortcuts.template import expand_template

from sessions import publish, require_idle
import i18n
from configuration import version
from helpers import resolve_chat_or_fallback, safe_err_message
from rpc import ActionRouter

# Argument hints register DSH's leading-input claims.
BUILTINS = {
    "new": ("新建 iCode 会话", ""),
    "clear": ("清除当前会话并新建", ""),
    "exit": ("离开 iCode，回到 DSH", ""),
    "resume": ("继续最近的 iCode 聊天", "可选会话 ID 或前缀"),
    "fork": ("创建独立的会话分支", ""),
    "btw": ("顺便问，不写入主对话", "问题，可留空以查看历史"),
    "rename": ("重命名当前会话", "新标题"),
    "sessions": ("浏览或打开已有会话", "会话 ID，可留空"),
    "theme": ("调整界面主题", "主题名称"),
    "language": ("切换界面语言", "语言"),
    "workspace": ("管理工作区及附加目录", "new / switch / rename / add-folder / remove-folder / delete"),
    "chdir": ("更改当前会话的工作目录", "目录路径"),
    "copy": ("复制对话内容", "agent 或 user 和条数，或 all"),
    "fold": ("折叠或展开工具执行详情，查看压缩历史", "history 查看压缩历史"),
    "diff": ("查看本次会话的文件变更", ""),
    "rollback": ("按轮次回退对话，可选文件恢复", "回退几轮，或 to 目标轮次"),
    "approval": ("切换本会话的审批模式", "manual / auto / bypass"),
    "models": ("管理模型、服务和参数", "模型 ID"),
    "buddy": ("查看或照顾 iCode 伙伴", "hatch / info / pet / name / mute"),
    "agents": ("管理和切换 Agent", "名称、指令、工具、子 Agent、技能、MCP、记忆、压缩"),
    "reload": ("重新加载 iCode 配置和工具", ""),
    "runtime": ("查看当前模型、工具、技能和记忆", ""),
    "usage": ("按天、模型、目录和来源查看用量", ""),
    "settings": ("编辑 iCode 设置", "general / models / safety / sessions / tools / notifications"),
    "plugins": ("管理 iCode 插件和扩展", "操作及插件名称"),
    "workflow": ("浏览、启动或恢复工作流", "工作流名称"),
    "help": ("iCode 操作指南", ""),
    "man": ("查看命令手册", "命令名"),
}
EXTRA = {
    "retry": ("重试失败或中断的执行", "给重试的补充说明"),
    "inject": ("在本轮的下一次模型请求前补充消息", "要插入的内容"),
    "steer": ("立即调整当前任务的方向", "新的指令"),
    "tasks": ("后台命令、待办、子 Agent 和进度", ""),
    "tools": ("选择当前会话和子 Agent 可调用的 DSH 插件工具", ""),
    "trajectory": ("浏览和导出原生执行轨迹", ""),
    "export": ("下载当前 iCode 会话的 ZIP 日志", ""),
    "logs": ("预览会话日志，下载 ZIP 或复制 Markdown", ""),
    "guide": ("阅读本机 iCode 用户指南", "搜索文字"),
    "history": ("查找历史提示并放回输入框", "搜索文字"),
    "diagnostics": ("按模块和级别查看 iCode 后端日志", ""),
    "migrate": ("预览并复制原生 iCode 会话存储", ""),
    "editor": ("在大文本框中编辑草稿", ""),
    "diagram": ("以 iCode 离线图表查看器打开会话里的 Mermaid", ""),
    "skills": ("管理 iCode 技能", ""),
    "mcp": ("管理 MCP 服务", ""),
    "hooks": ("配置 iCode Hooks", ""),
    "sandbox": ("查看或管理沙箱配置", ""),
    "shortcuts": ("查看或使用快捷提示", ""),
    "grants": ("管理授权记录和审批基线", ""),
    "rsi": ("iCode RSI 评测、优化和候选配置", ""),
    "permission": ("切换审批预设", "icode-manual / icode-auto / icode-bypass"),
}
ALIASES = {"quit": "exit", "cd": "chdir", "config": "agents", "agent": "agents", "details": "runtime"}
NAMES = {**BUILTINS, **EXTRA}
RESERVED = {*NAMES, *ALIASES, "file", "model"}


def descriptor(name, description, hint="", attachments=False):
    item = {"name": name, "description": description}
    if hint:
        item["input"] = {"hint": hint, "attachments": attachments}
    return item


async def shortcuts(chat):
    spaces = chat.app.spaces
    ws = spaces.native.get(spaces.mapping.get(chat.id))
    folders = ws.roots[1:] if ws else ()
    extras = chat.host.engine.runtime_details.extensions if chat.host else {}
    return await asyncio.to_thread(load_prompt_shortcuts, extensions=extras,
                                   **prompt_shortcut_folders(chat.cwd, folders, include_managed=True))


async def catalog(chat):
    result = [descriptor(k, i18n.translate(v[0]), i18n.translate(v[1]) if len(v) > 1 else "") for k, v in NAMES.items()]
    result += [descriptor(k, "/" + name + " · " + i18n.translate(NAMES[name][0]),
                          i18n.translate(NAMES[name][1]) if len(NAMES[name]) > 1 else "") for k, name in ALIASES.items()]
    if chat:
        result += [descriptor(s.name, s.description or i18n.translate("iCode 快捷提示"), i18n.translate("参数"), True)
                   for s in await shortcuts(chat) if s.name not in RESERVED]
    return result


@lru_cache(maxsize=4)
def _manuals_cached(locale=None):
    """Read manual specifications rendered by the real Localizer for locale."""
    from chrys.app.tui.screens.main.commands import MainSlashCommandRegistry
    lang = i18n.target_locale(locale)

    class Metadata:
        def __getattr__(self, name):
            def unavailable(*args):
                raise RuntimeError("terminal-only action")
            return unavailable

    def render(block):
        if hasattr(block, "rows"):
            return "\n".join(prefix + i18n.native_render(ref, lang) for prefix, ref in block.rows)
        if hasattr(block, "text"):
            return i18n.translate(block.text, lang)
        return i18n.native_render(getattr(block, "message", block), lang)

    actions = Metadata()
    rows = []
    for item in MainSlashCommandRegistry(actions=actions, buddy=actions).build():
        blocks = item.man_page if isinstance(item.man_page, tuple) else (item.man_page,)
        description = i18n.translate((BUILTINS.get(item.name) or NAMES.get(item.name) or
                       (getattr(item, "description", "") or "iCode 原生命令", ""))[0], lang)
        usage = i18n.translate(item.synopsis or "/" + item.name, lang)
        body = "\n".join(render(b) for b in blocks if b) + "\n" + \
               "\n".join(i18n.translate(k, lang) + i18n.native_render(v, lang) for k, v in item.options_help or ())
        if not body.strip():
            # Some native 0.43 commands (workflow/help) have no man_page blocks.
            # Keep their localized metadata in a readable non-whitespace body
            # instead of returning only a bare newline.
            lines = ["/" + item.name + " — " + description, i18n.translate("用法：", lang) + usage]
            if item.aliases:
                lines.append(i18n.translate("别名：", lang) + " / ".join(alias for alias in item.aliases))
            lines.append(i18n.translate("iCode 未提供更详细的命令手册正文；以上说明与用法来自原生命令元数据。", lang))
            body = "\n".join(lines) + "\n"
        rows.append({"name": item.name, "description": description,
                     "aliases": item.aliases, "usage": usage, "body": body})
    return rows


def manuals(locale=None):
    return [
        {**row, "aliases": list(row["aliases"])} if isinstance(row.get("aliases"), list) else dict(row)
        for row in _manuals_cached(locale)
    ]


manuals.cache_clear = _manuals_cached.cache_clear
manuals.cache_info = _manuals_cached.cache_info


async def skill_list(chat):
    if not chat:
        return {"skills": []}
    from resources import skills
    rows, _ = await skills(chat)
    return {"skills": [{**row, "modelInvocable": True} for row in rows if row["name"] not in RESERVED]}


async def run_shortcut(chat, name, args, line, tools, attachments, approved):
    from chrys.service.prompt_shortcuts.shell import shell_commands
    if attachments is None:
        attachments = []
    elif not isinstance(attachments, list):
        raise ValueError("附件列表格式无效")
    if chat.native_id and not chat.host and not chat.running:
        await chat.app.refresh()
        chat = chat.app.chat(chat.id)
    item = next((s for s in await shortcuts(chat) if s.name == name), None)
    if not item:
        raise ValueError("这条快捷提示已不可用")
    expansion = expand_template(item.template, args, default_hint=lambda i: "$" + str(i or "ARGUMENTS"))
    commands = shell_commands(expansion.text) if not item.plugin_pin else []
    digest = version([item.path, expansion.text, item.agent, item.model, chat.cwd, commands])
    if expansion.fields or commands and approved != digest:
        return {"panel": "shortcuts", "args": name, "parameters": args, "attachments": attachments,
                "commands": commands, "preview": expansion.text, "fields": bool(expansion.fields),
                "digest": digest}
    async with chat.lock:
        require_idle(chat)
        await chat.start()
        if item.agent or item.model:
            if item.agent and item.agent not in chat.app.agents:
                raise ValueError("快捷提示指定的 iCode Agent 不可用")
            change = ev.SessionOnlySwitch(session_id=chat.native_id, agent=item.agent, model_profile=item.model)
            await publish(chat.host, change)
            if not change.applied:
                raise ValueError("快捷提示的模型或 Agent 选择失败")
            chat.sync_host()
        origin = ev.PromptShortcutRef(name=item.name, path=item.path, plugin_pin=item.plugin_pin, typed_text=line)
        await chat.submit({"content": [{"type": "text", "text": expansion.text}, *attachments],
                           "shortcut": origin, "requestId": str(uuid4())}, tools)
    return {}


_PERMISSION_ALIASES = {
    "manual": "manual", "auto": "auto", "bypass": "bypass", "danger-full-access": "bypass",
}
_BUILTIN_COMMANDS = ActionRouter()
_COMMAND_RPCS = ActionRouter(unknown_error=lambda _: ValueError("未知 iCode 命令"))


@_BUILTIN_COMMANDS.handle("new")
async def _cmd_new(app, chat, _args, _action):
    created = await app.create({"workspaceId": app.spaces.mapping[chat.id], "agentPreset": chat.preset})
    return {"open": created["sessionId"]}


@_BUILTIN_COMMANDS.handle("fork")
async def _cmd_fork(_app, _chat, _args, action):
    child = await action("fork")
    return {"open": child["sessionId"], "forked": True}


@_BUILTIN_COMMANDS.handle("resume")
async def _cmd_resume(app, _chat, args, _action):
    await app.refresh()
    rows = [c for c in app.chats.values() if c.native_id and not c.blank]
    if args:
        matches = [c for c in rows if c.id == args or c.native_id.startswith(args)
                   or c.native_id.replace("-", "").startswith(args.replace("-", ""))]
        if len(matches) != 1:
            raise ValueError("会话 ID 不存在或匹配多个会话")
        return {"open": matches[0].id}
    return {"open": max(rows, key=lambda c: c.updated).id} if rows else {"panel": "sessions"}


@_BUILTIN_COMMANDS.handle("sessions")
async def _cmd_sessions(app, chat, args, action):
    return await _cmd_resume(app, chat, args, action) if args else {"panel": "sessions", "args": args}


@_BUILTIN_COMMANDS.handle("copy")
async def _cmd_copy(_app, _chat, args, action):
    return {"copy": (await action("copy", args=args))["text"]}


@_BUILTIN_COMMANDS.handle("logs")
def _cmd_logs(_app, _chat, _args, _action):
    return {"panel": "export"}


@_BUILTIN_COMMANDS.handle("rename")
async def _cmd_rename(_app, _chat, args, action):
    if not args:
        return {"panel": "rename", "args": args}
    await action("rename", title=args)
    return {"notice": i18n.translate("会话已重命名")}


@_BUILTIN_COMMANDS.handle("permission")
async def _cmd_permission(_app, _chat, args, action):
    if not args:
        return {"panel": "approval", "args": args}
    mode = _PERMISSION_ALIASES.get(args.removeprefix("icode-"))
    if mode is None:
        return {"panel": "approval", "args": args}
    # The DSH bottom permission selector calls /permission <option> directly.
    # Apply immediately so the selector reflects the switch without an extra modal.
    await action("approval", mode=mode)
    return {"notice": i18n.translate("iCode 审批模式 · ") + mode}


_SESSION_AGNOSTIC_COMMANDS = frozenset({
    "reload", "resume", "sessions", "theme", "language", "models", "buddy",
    "agents", "usage", "settings", "plugins", "workflow", "help", "man",
    "guide", "history", "diagnostics", "migrate", "skills", "mcp", "hooks",
    "sandbox", "shortcuts", "grants", "rsi", "tools",
})


def _parse_command(line):
    parts = (line or "").strip().split(maxsplit=1) if isinstance(line, str) else []
    if not parts:
        raise ValueError("请输入有效的 iCode 命令")
    token, *tail = parts
    raw = token.removeprefix("/")
    return ALIASES.get(raw, raw), (tail[0] if tail else "")


async def _reload_global(app):
    if hasattr(app, "refresh_backend"):
        await app.refresh_backend()
    elif hasattr(app, "reload_catalogs"):
        await app.reload_catalogs()
        if hasattr(app, "profiles_changed"):
            app.profiles_changed()
    return {"notice": i18n.translate("已重新加载 iCode 配置")}


@_BUILTIN_COMMANDS.handle("reload")
async def _cmd_reload(app, chat, _args, action):
    chats = getattr(app, "chats", None)
    is_bound = isinstance(chats, dict) and getattr(chat, "id", None) in chats
    if is_bound or hasattr(chat, "reload"):
        await action("reload")
        return {"notice": i18n.translate("已重新加载 iCode 配置")}
    return await _reload_global(app)


@_BUILTIN_COMMANDS.handle("retry")
async def _cmd_retry(_app, _chat, args, action):
    await action("retry", text=args)
    return {"notice": i18n.translate("正在重试")}


@_BUILTIN_COMMANDS.handle("inject")
async def _cmd_inject(_app, chat, args, _action):
    if not args:
        return {"panel": "inject", "args": args}
    await chat.inject(args, False)
    return {"notice": i18n.translate("已提交给当前任务")}


@_BUILTIN_COMMANDS.handle("steer")
async def _cmd_steer(_app, chat, args, _action):
    if not args:
        return {"panel": "steer", "args": args}
    await chat.inject(args, True)
    return {"notice": i18n.translate("已提交给当前任务")}


@_BUILTIN_COMMANDS.handle("models")
async def _cmd_models(app, _chat, args, action):
    if args in app.models and not args.startswith(("__dsh__:", "__effort__:")):
        await action("selectModel", model=args, provider="icode")
        return {"notice": i18n.translate("模型 · ") + args}
    return {"panel": "models", "args": args}


@_BUILTIN_COMMANDS.handle("agents")
async def _cmd_agents(app, _chat, args, action):
    if args in app.agents:
        await action("agent", agent=args)
        return {"notice": "Agent · " + args}
    return {"panel": "agents", "args": args}


async def execute(app, chat, line, tools, attachments=None, approved=False):
    name, args = _parse_command(line)
    if attachments is None:
        attachments = []
    elif isinstance(attachments, tuple):
        attachments = list(attachments)
    elif not isinstance(attachments, list):
        raise ValueError("附件列表格式无效")
    sid = chat.id

    async def action(key, **extra):
        return await app.command("session/" + key, {"sessionId": sid, **extra}, tools)

    if name not in NAMES:
        return await run_shortcut(chat, name, args, line, tools, attachments, approved)
    if attachments:
        raise ValueError("内置命令不接收附件")
    if _BUILTIN_COMMANDS.has(name):
        return await _BUILTIN_COMMANDS.dispatch(name, app, chat, args, action)
    return {"panel": name, "args": args}


@_COMMAND_RPCS.handle("commands/list")
async def _rpc_commands_list(_app, chat, _sid, _req, _tools):
    return await catalog(chat)


@_COMMAND_RPCS.handle("skills/list")
async def _rpc_skills_list(_app, chat, _sid, _req, _tools):
    return await skill_list(chat)


@_COMMAND_RPCS.handle("icode/manual")
async def _rpc_manual(_app, _chat, _sid, _req, _tools):
    return {
        "commands": await asyncio.to_thread(manuals, i18n.current_locale()),
        "extra": {name: tuple(i18n.translate(part) for part in value) for name, value in EXTRA.items()},
    }


@_COMMAND_RPCS.handle("commands/execute")
async def _rpc_execute(app, _chat, sid, req, tools):
    try:
        raw_attachments = req.get("submittedAttachments")
        if raw_attachments is None:
            raw_attachments = req.get("attachments")
        if raw_attachments is None:
            raw_attachments = []
        if not isinstance(raw_attachments, list):
            raise ValueError("附件列表格式无效")
        line = req.get("line", "")
        name, _args = _parse_command(line)
        lookup_req = {**req, "sessionId": sid} if sid and "sessionId" not in req else req
        if name in _SESSION_AGNOSTIC_COMMANDS:
            try:
                chat = await resolve_chat_or_fallback(app, lookup_req)
            except (KeyError, ValueError):
                if name != "reload":
                    raise
                if raw_attachments:
                    raise ValueError("内置命令不接收附件")
                ui = await _reload_global(app)
                return {"commandId": str(uuid4()), "result": {"kind": "success", "ui": {**ui, "sessionId": sid}}}
        else:
            chat = app.chat(sid)
        ui = await execute(app, chat, line, tools, raw_attachments, req.get("approved"))
        result = {"kind": "success", "ui": {**ui, "sessionId": sid}}
    except Exception as exc:
        result = {"kind": "error", "text": i18n.translate(safe_err_message(exc))[:1000]}
    return {"commandId": str(uuid4()), "result": result}


async def command_rpc(app, method, args, tools):
    req = args.get("request", args)
    sid = args.get("agentId") or req.get("sessionId")
    return await _COMMAND_RPCS.dispatch(method, app, app.chats.get(sid), sid, req, tools)
