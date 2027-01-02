"""iCode plugin manager, sandbox, remembered approvals and RSI task controls."""
import asyncio
from dataclasses import replace
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys
from time import monotonic
from types import SimpleNamespace
from uuid import uuid4

from chrys.foundation.platform import get_platform
from chrys.foundation.platform.command_line import split_windows_command_line
from chrys.foundation.config.settings_store import load_settings
from chrys.app.plugin_management import Preview, ToolContext, preview_command
import i18n

from configuration import redact, registry, KEEP
from sessions import require_confirm


# These administrative subcommands own a process-wide CLI runtime. Only the
# four listed modules run, in a dedicated interpreter with their own cwd and
# stdio. No shell, chat/ACP command, credentials in argv or stdout passthrough.
RUN_ADMIN = """
import importlib, json, sys
module, argv = json.load(sys.stdin)
from chrys.app.cli.app import _enable_sandbox
_, *argv = _enable_sandbox([module, *argv])
entry = importlib.import_module('chrys.app.cli.' + module)
raise SystemExit(entry.main(argv))
"""


def error_text(err):
    text = str(err).strip() or type(err).__name__
    return i18n.translate("iCode 拒绝操作，请在本机检查配置。") if redact(text) == KEEP else text[:850]


def safe(data):
    return redact(json.loads(json.dumps(data, default=str, ensure_ascii=False)))


def _seconds_env(name, default):
    try:
        value = float(os.environ.get(name, ""))
        return value if value > 0 else default
    except (TypeError, ValueError):
        return default


# W2/P1-09: bounded administrative runtime, configurable for deployments/tests.
ADMIN_TIMEOUT = _seconds_env("DSH_ICODE_ADMIN_TIMEOUT_SECONDS", 900.0)
# Foreground potentially-long calls return a job handle after this wait while
# the process keeps running as a tracked, pollable/cancellable job.
FOREGROUND_WAIT = _seconds_env("DSH_ICODE_MANAGE_FOREGROUND_SECONDS", 8.0)
LONG_OPERATIONS = {("rsi", "eval"), ("rsi", "optimize"), ("rsi", "start"), ("rsi", "install"), ("rsi", "dataset")}


async def stop_process_tree(proc):
    """Terminate an admin process and its descendants without orphan writers."""
    if proc.returncode is not None:
        return
    if os.name == "nt" and proc.pid:
        try:
            killer = await asyncio.create_subprocess_exec(
                "taskkill", "/pid", str(proc.pid), "/T", "/F",
                stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            await killer.wait()
        except Exception:
            pass
    if proc.returncode is None:
        try:
            proc.kill()
        except ProcessLookupError:
            pass
        await proc.wait()


async def admin(cwd, module, argv, timeout=None):
    if module not in ("sandbox", "approvals", "rsi", "plugin"):
        raise ValueError("未知 iCode 管理操作。")
    total_timeout = ADMIN_TIMEOUT if timeout is None else timeout
    proc = await asyncio.create_subprocess_exec(
        sys.executable, "-I", "-X", "utf8", "-c", RUN_ADMIN, cwd=cwd,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
    timed_out = False
    try:
        try:
            out, err = await asyncio.wait_for(
                proc.communicate(json.dumps([module, argv]).encode()), timeout=total_timeout)
        except TimeoutError:
            timed_out = True
            raise ValueError(f"管理操作超过 {total_timeout:g} 秒，已终止该任务及其子进程。") from None
    finally:
        if proc.returncode is None:
            await stop_process_tree(proc)
    if timed_out:
        raise ValueError(f"管理操作超过 {total_timeout:g} 秒，已终止该任务及其子进程。")
    text = out.decode("utf-8", "replace").strip()
    error = err.decode("utf-8", "replace").strip()
    try:
        value = json.loads(text)
    except ValueError:
        value = text[-500000:]
    if proc.returncode:
        if module == "sandbox" and isinstance(value, dict):
            return {"supported": False, **safe(value)}
        raise ValueError(error_text(error or text or f"iCode 操作未完成 ({proc.returncode})"))
    return safe(value)


def split_line(line):
    return split_windows_command_line(line) if get_platform().is_windows else shlex.split(line)


def arguments(chat, req):
    area, op = req["area"], req["op"]
    native_id = getattr(chat, "native_id", None)
    spaces = getattr(chat.app, "spaces", None)
    match area, op:
        case "sandbox", ("status" | "grants" | "probe"):
            args = [op, "--json"]
            if op == "status" and native_id:
                args += ["--session", native_id]
            if op == "probe":
                require_confirm(req)
            if op == "grants" and req.get("revoke"):
                require_confirm(req)
                args.append("--revoke=" + req["revoke"])
            return "sandbox", args
        case "approval", ("list" | "clear" | "revoke"):
            args = [op, "--json"]
            if op != "list":
                require_confirm(req)
            if op == "revoke":
                args += [pos(req["id"])]
            if req.get("scope") == "session":
                if not native_id:
                    raise ValueError("当前会话尚未保存。")
                args += ["--session", native_id]
            elif req.get("scope") == "workdir":
                args += ["--workdir", chat.cwd]
            elif req.get("scope") == "workspace":
                wid = (spaces.mapping.get(chat.id) or spaces.find(chat.cwd)) if spaces else None
                if not wid:
                    raise ValueError("当前目录未关联工作区。")
                args += ["--workspace", wid]
            elif op == "clear":
                if not req.get("all"):
                    raise ValueError("请选择清除范围。")
                args += ["--all"]
            return "approvals", args
        case "baseline", ("list" | "learn" | "activate" | "revoke"):
            args = ["baseline", op]
            if op != "list":
                require_confirm(req)
                if op != "learn":
                    args += [pos(req["id"])]
                else:
                    args += ["--model="+req.get("model", chat.model), "--anchors="+req.get("anchors", "both")]
                if req.get("scope") == "session" or op == "learn":
                    if not native_id:
                        raise ValueError("当前会话尚未保存。")
                    args += ["--session", native_id]
                elif op == "activate" and req.get("scope") == "workspace":
                    wid = (spaces.mapping.get(chat.id) or spaces.find(chat.cwd)) if spaces else None
                    if not wid:
                        raise ValueError("当前目录未关联工作区。")
                    args += ["--workspace", wid]
                if op == "activate" and req.get("selector"):
                    args.append("--selector="+req["selector"])
            return "approvals", args
        case "rsi", ("list" | "create" | "get" | "start" | "tree" | "delete" | "dataset" | "eval" | "optimize" | "install"):
            if op not in ("list", "get", "tree", "dataset"):
                require_confirm(req)
            args = [op]
            if op == "dataset":
                args.extend(["validate", pos(req["path"])])
            if op in ("get", "tree", "delete", "start", "optimize", "install"):
                args.append(pos(req["id"]))
            options = {
                "create": ("name", "instruction", "dataset", "max-iterations"),
                "eval": ("dataset", "task", "agent", "profile", "model", "timeout", "out"),
                "optimize": ("agent", "profile", "model", "optimizer-model", "epochs", "timeout"),
                "install": ("candidate", "out", "user-dir"),
            }
            if op in ("eval", "optimize") and (req.get("agent") or req.get("profile")):
                if req.get("live") is not True:
                    raise ValueError("请确认允许不经人工审批的真实 Agent 评测。")
                agents = getattr(chat.app, "agents", None) or {}
                if req.get("agent") and req["agent"] not in agents:
                    raise ValueError("请选择 iCode 原生 Agent。")
            for key in options.get(op, ()):
                if req.get(key) not in (None, ""):
                    args.append("--"+key+"="+str(req[key]))
            if op == "eval" and req.get("stub"):
                args.append("--stub")
            if op == "install" and req.get("user-dir"):
                args.append("--user")
            if op == "install" and req.get("force"):
                args.append("--force")
            if op != "delete":
                args.append("--json")
            return "rsi", args
    raise ValueError("未知管理操作。")


def pos(value):
    if not isinstance(value, str) or not value or value.startswith("-"):
        raise ValueError("请选择有效的路径或记录 ID。")
    return value


def plugin_preview(chat, argv):
    agents = getattr(chat.app, "agents", None) or {}
    profile = agents.get(getattr(chat, "preset", ""))
    options = {}
    if argv[0] in ("list", "show") and profile:
        context = ToolContext(load_settings(workdir=Path(chat.cwd)).settings, registry("model"))
        if getattr(chat, "host", None):
            details = chat.host.engine.runtime_details
            context = replace(context, extensions=details.extensions, active_agent=profile,
                              mcp_tools=details.mcp_tools, mcp_catalog_keys=details.mcp_catalog_keys)
        options = {"agent": (profile.name, profile.id), "context": context}
    return preview_command(get_platform().config_dir, Path(chat.cwd), argv, **options)


class Management:
    def __init__(self, app):
        self.app = app
        self.previews = {}
        self.jobs = {}

    def schedule(self, chat, area, op, coroutine):
        while len(self.jobs) >= 12:
            old = next((k for k, r in self.jobs.items() if r[3].done()), None)
            if not old:
                coroutine.close()
                raise ValueError("请等待现有管理任务完成。")
            del self.jobs[old]
        task = asyncio.create_task(coroutine)
        task.add_done_callback(lambda t: None if t.cancelled() else t.exception())
        key = uuid4().hex
        self.jobs[key] = (chat.id, area, op, task)
        return key, task

    async def foreground_or_job(self, chat, area, op, coroutine):
        key, task = self.schedule(chat, area, op, coroutine)
        done, _ = await asyncio.wait({task}, timeout=FOREGROUND_WAIT)
        if not done:
            return {"job": key, "background": True}
        return task.result()

    async def plugin(self, chat, req):
        if req.get("handle"):
            require_confirm(req)
            saved = self.previews.pop(req["handle"], None)
            if not saved or saved[0] != chat.id or saved[1].cwd != Path(chat.cwd) or req.get("digest") != saved[1].digest:
                raise ValueError("计划或工作目录已变化。请重新预览。")
            result = await saved[1].confirm(get_platform().config_dir)
            await self.app.reload_catalogs()
            self.app.catalog_changed()
            return {"result": safe(result), "applied": True}
        argv = req.get("argv") or split_line(req.get("args", "")) or ["list"]
        if not isinstance(argv, list) or not all(isinstance(s, str) and s for s in argv):
            raise ValueError("无效的插件命令。")
        if argv[0] in ("validate", "verify", "scopes", "pack", "export"):
            if argv[0] in ("pack", "export"):
                require_confirm(req)
            work = admin(chat.cwd, "plugin", [*argv, "--json"])
            if argv[0] in ("pack", "export") and req.get("background") is not False:
                # Potentially long output operations are tracked; quick ones
                # still return the familiar synchronous result.
                if req.get("background") is True:
                    key, _task = self.schedule(chat, "plugin", argv[0], work)
                    value = {"job": key, "background": True}
                else:
                    value = await self.foreground_or_job(chat, "plugin", argv[0], work)
                return value if "job" in value else {"result": value}
            return {"result": await admin(chat.cwd, "plugin", [*argv, "--json"])}
        preview = await asyncio.to_thread(plugin_preview, chat, argv)
        if not isinstance(preview, Preview):
            return {"result": safe(preview)}
        self.previews = {k: v for k, v in self.previews.items() if v[1].expires > monotonic()}
        while len(self.previews) >= 12:
            self.previews.pop(next(iter(self.previews)))
        self.previews[preview.handle] = (chat.id, preview)
        return {"handle": preview.handle, "digest": preview.digest, "purpose": preview.purpose,
                "cwd": chat.cwd, "plan": safe(preview.payload)}

    async def _resolve_chat(self, req):
        if callable(getattr(self.app, "resolve_chat_or_global", None)):
            return await self.app.resolve_chat_or_global(req)
        sid = str(req.get("sessionId") or "").strip() if isinstance(req, dict) else ""
        chats = getattr(self.app, "chats", None)
        if sid and isinstance(chats, dict) and sid in chats:
            return chats[sid]
        nb = getattr(self.app, "native_bridge", None)
        if sid and nb is not None:
            chat = await nb.resolve_chat(sid)
            if chat is not None:
                return chat
        if not isinstance(chats, dict) and sid and callable(getattr(self.app, "chat", None)):
            try:
                return self.app.chat(sid)
            except (KeyError, ValueError):
                pass
        raw_cwd = req.get("cwd") if isinstance(req, dict) else None
        cwd = raw_cwd if isinstance(raw_cwd, str) and raw_cwd and Path(raw_cwd).is_dir() else str(Path.cwd())
        return SimpleNamespace(
            id=sid or "__global__",
            native_id=None,
            cwd=cwd,
            preset=getattr(self.app, "default_agent", "Code"),
            model=getattr(self.app, "default_model", ""),
            mode=getattr(self.app, "new_chat_mode", "manual"),
            host=None,
            app=self.app,
        )

    async def command(self, action, req):
        chat = await self._resolve_chat(req)
        if action == "plugin":
            try:
                if req.get("background") and req.get("handle"):
                    key, _task = self.schedule(chat, "plugin", "confirm", self.plugin(chat, req))
                    return {"job": key, "background": True}
                if req.get("handle") and req.get("background") is not False:
                    return await self.foreground_or_job(chat, "plugin", "confirm", self.plugin(chat, req))
                return await self.plugin(chat, req)
            except Exception as exc:
                raise ValueError(error_text(exc)) from None
        if action == "jobs":
            return [{"id": k, "area": row[1], "op": row[2], "active": not row[3].done()}
                    for k, row in self.jobs.items() if row[0] == chat.id]
        if action in ("poll", "cancel"):
            row = self.jobs.get(req["job"])
            if not row or row[0] != chat.id:
                raise ValueError("找不到管理任务。")
            task = row[3]
            if action == "cancel":
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
            if not task.done():
                return {"active": True}
            if task.cancelled():
                return {"cancelled": True}
            return {"result": task.result()}
        if action != "run":
            raise ValueError("未知管理任务。")
        module, argv = arguments(chat, req)
        work = admin(chat.cwd, module, argv)
        if req.get("background") is True:
            key, _task = self.schedule(chat, req["area"], req["op"], work)
            return {"job": key, "background": True}
        if (req["area"], req["op"]) in LONG_OPERATIONS:
            return await self.foreground_or_job(chat, req["area"], req["op"], work)
        return await work

    async def shutdown(self):
        tasks = [row[3] for row in self.jobs.values()]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
