"""iCode plugin manager, sandbox, remembered approvals and RSI task controls."""
import asyncio
import json
import os
import shlex
import signal
import subprocess
import sys
from collections import deque
from contextlib import suppress
from dataclasses import replace
from pathlib import Path
from time import monotonic
from uuid import uuid4

from chrys.app.plugin_management import Preview, ToolContext, preview_command
from chrys.foundation.config.settings_store import load_settings
from chrys.foundation.platform import get_platform
from chrys.foundation.platform.command_line import split_windows_command_line
from configuration import KEEP, redact, registry
from helpers import (
    PreviewStore,
    positive_float_env,
    resolve_chat_or_fallback,
    safe_err_message,
    scrub_secret_text,
)
from rpc import ActionRouter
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
    text = err.strip() if isinstance(err, str) else safe_err_message(err)
    if not text:
        text = "iCode 操作未完成"
    return scrub_secret_text(text).replace(KEEP, "[REDACTED]")[:850]


def _scrub_payload(value, key=""):
    if isinstance(value, dict):
        if key and redact(value, key) == KEEP:
            return "[REDACTED]"
        return {k: _scrub_payload(v, str(k)) for k, v in value.items()}
    if isinstance(value, list):
        if key and redact(value, key) == KEEP:
            return "[REDACTED]"
        return [_scrub_payload(v) for v in value]
    if isinstance(value, str):
        if key and redact("x", key) == KEEP:
            return "[REDACTED]"
        return scrub_secret_text(value).replace(KEEP, "[REDACTED]")
    if key and redact(value, key) == KEEP:
        return "[REDACTED]"
    return value


def safe(data):
    return _scrub_payload(json.loads(json.dumps(data, default=str, ensure_ascii=False)))


# W2/P1-09: bounded administrative runtime, configurable for deployments/tests.
ADMIN_TIMEOUT = positive_float_env("DSH_ICODE_ADMIN_TIMEOUT_SECONDS", 900.0, minimum=0.001)
# Foreground potentially-long calls return a job handle after this wait while
# the process keeps running as a tracked, pollable/cancellable job.
FOREGROUND_WAIT = positive_float_env("DSH_ICODE_MANAGE_FOREGROUND_SECONDS", 8.0, minimum=0.001)
TASKKILL_TIMEOUT = 5.0
MAX_ADMIN_STDOUT_BYTES = 2 * 1024 * 1024
MAX_ADMIN_STDERR_BYTES = 256 * 1024
_READ_CHUNK_BYTES = 65536
LONG_OPERATIONS = {("rsi", "eval"), ("rsi", "optimize"), ("rsi", "start"), ("rsi", "install"), ("rsi", "dataset")}


async def _stop_process_tree_impl(proc):
    if proc.returncode is not None:
        return
    if os.name == "nt" and proc.pid:
        with suppress(Exception):
            killer = await asyncio.create_subprocess_exec(
                "taskkill", "/pid", str(proc.pid), "/T", "/F",
                stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            try:
                await asyncio.wait_for(killer.wait(), timeout=TASKKILL_TIMEOUT)
            except TimeoutError:
                with suppress(ProcessLookupError):
                    killer.kill()
                with suppress(Exception):
                    await asyncio.wait_for(killer.wait(), timeout=1.0)
    elif os.name != "nt" and proc.pid:
        with suppress(OSError):
            os.killpg(proc.pid, signal.SIGKILL)
    if proc.returncode is None:
        with suppress(ProcessLookupError):
            proc.kill()
        await proc.wait()


async def stop_process_tree(proc):
    """Terminate an admin process and its descendants without orphan writers."""
    if proc.returncode is not None:
        return
    task = asyncio.ensure_future(_stop_process_tree_impl(proc))
    cancelled = False
    while not task.done():
        try:
            await asyncio.shield(task)
        except asyncio.CancelledError:
            cancelled = True
    task.result()
    if cancelled:
        raise asyncio.CancelledError


async def _write_stdin(stream, payload):
    if stream is None:
        return
    try:
        stream.write(payload)
        await stream.drain()
    except OSError:
        pass
    finally:
        with suppress(Exception):
            stream.close()
        wait_closed = getattr(stream, "wait_closed", None)
        if callable(wait_closed):
            with suppress(Exception):
                await wait_closed()


async def _read_bounded(stream, limit):
    if stream is None:
        return b"", False
    chunks = deque()
    total = 0
    truncated = False
    while True:
        chunk = await stream.read(_READ_CHUNK_BYTES)
        if not chunk:
            break
        if len(chunk) >= limit:
            chunks.clear()
            chunks.append(chunk[-limit:])
            total = limit
            truncated = True
            continue
        chunks.append(chunk)
        total += len(chunk)
        if total > limit:
            truncated = True
            while total > limit and chunks:
                excess = total - limit
                head = chunks[0]
                if len(head) <= excess:
                    chunks.popleft()
                    total -= len(head)
                else:
                    chunks[0] = head[excess:]
                    total -= excess
    return b"".join(chunks), truncated


async def _communicate_bounded(proc, payload):
    _, (out, out_truncated), (err, err_truncated), _rc = await asyncio.gather(
        _write_stdin(proc.stdin, payload),
        _read_bounded(proc.stdout, MAX_ADMIN_STDOUT_BYTES),
        _read_bounded(proc.stderr, MAX_ADMIN_STDERR_BYTES),
        proc.wait(),
    )
    return out, out_truncated, err, err_truncated


async def admin(cwd, module, argv, timeout=None):
    if module not in ("sandbox", "approvals", "rsi", "plugin"):
        raise ValueError("未知 iCode 管理操作。")
    total_timeout = ADMIN_TIMEOUT if timeout is None else timeout
    extra = {"creationflags": getattr(subprocess, "CREATE_NO_WINDOW", 0)} if os.name == "nt" else {"start_new_session": True}
    proc = await asyncio.create_subprocess_exec(
        sys.executable, "-I", "-X", "utf8", "-c", RUN_ADMIN, cwd=cwd,
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE, **extra)
    try:
        try:
            payload = json.dumps([module, argv]).encode()
            out, out_truncated, err, err_truncated = await asyncio.wait_for(
                _communicate_bounded(proc, payload), timeout=total_timeout)
        except TimeoutError:
            raise ValueError(f"管理操作超过 {total_timeout:g} 秒，已终止该任务及其子进程。") from None
    finally:
        if proc.returncode is None:
            await stop_process_tree(proc)
    text = out.decode("utf-8", "replace").strip()
    error = err.decode("utf-8", "replace").strip()
    if out_truncated:
        value = text[-500000:]
    else:
        try:
            value = json.loads(text)
        except ValueError:
            value = text[-500000:]
    if proc.returncode:
        if module == "sandbox" and isinstance(value, dict):
            return {"supported": False, **safe(value)}
        err_msg = (error[-850:] if err_truncated else error) or (text[-850:] if out_truncated else text)
        raise ValueError(error_text(err_msg or f"iCode 操作未完成 ({proc.returncode})"))
    return safe(value)


def split_line(line):
    return split_windows_command_line(line) if get_platform().is_windows else shlex.split(line)


def _append_scope_target(args, chat, scope, *, require_session=False):
    """Append --session / --workdir / --workspace flags for approval/baseline commands."""
    native_id = getattr(chat, "native_id", None)
    spaces = getattr(chat.app, "spaces", None)
    if scope == "session" or require_session:
        if not native_id:
            raise ValueError("当前会话尚未保存。")
        args.extend(["--session", native_id])
    elif scope == "workdir":
        args.extend(["--workdir", chat.cwd])
    elif scope == "workspace":
        wid = (spaces.mapping.get(chat.id) or spaces.find(chat.cwd)) if spaces else None
        if not wid:
            raise ValueError("当前目录未关联工作区。")
        args.extend(["--workspace", wid])


def _opt_str(req, key):
    if key not in req:
        return ""
    value = req[key]
    if not isinstance(value, str):
        raise ValueError(f"参数 {key} 必须是字符串。")
    return value


def _native_agent_profiles(chat):
    agents = getattr(getattr(chat, "app", None), "agents", None) or {}
    allowed = set()
    for key, profile in agents.items():
        if getattr(profile, "acp", False):
            continue
        if isinstance(key, str) and key:
            allowed.add(key)
        for attr in ("name", "id", "source_path", "path"):
            val = getattr(profile, attr, None)
            if isinstance(val, (str, Path)) and str(val):
                allowed.add(str(val))
    return allowed


def _sandbox_args(chat, op, req):
    if op not in ("status", "grants", "probe"):
        raise ValueError("未知管理操作。")
    args = [op, "--json"]
    native_id = getattr(chat, "native_id", None)
    if op == "status" and native_id:
        args.extend(["--session", native_id])
    if op == "probe":
        require_confirm(req)
    if op == "grants":
        revoke = _opt_str(req, "revoke")
        if revoke:
            require_confirm(req)
            args.append("--revoke=" + revoke)
    return "sandbox", args


def _approval_args(chat, op, req):
    if op not in ("list", "clear", "revoke"):
        raise ValueError("未知管理操作。")
    args = [op, "--json"]
    if op != "list":
        require_confirm(req)
    if op == "revoke":
        args.append(pos(req.get("id")))
    scope = req.get("scope")
    if scope in ("session", "workdir", "workspace"):
        _append_scope_target(args, chat, scope)
    elif op == "clear":
        if not req.get("all"):
            raise ValueError("请选择清除范围。")
        args.append("--all")
    return "approvals", args


def _baseline_args(chat, op, req):
    if op not in ("list", "learn", "activate", "revoke"):
        raise ValueError("未知管理操作。")
    args = ["baseline", op]
    if op != "list":
        require_confirm(req)
        if op == "learn":
            model = _opt_str(req, "model") if "model" in req else getattr(chat, "model", "")
            if not isinstance(model, str) or not model:
                raise ValueError("请选择有效的 iCode 模型。")
            models = getattr(getattr(chat, "app", None), "models", None) or {}
            if model not in models:
                raise ValueError("未知 iCode 模型，请刷新模型列表后重新选择。")
            anchors = _opt_str(req, "anchors") if "anchors" in req else "both"
            if anchors not in ("both", "call", "query"):
                raise ValueError("参数 anchors 仅支持 both、call 或 query。")
            args.extend(["--model=" + model, "--anchors=" + anchors])
        else:
            args.append(pos(req.get("id")))
        scope = req.get("scope")
        if scope == "session" or op == "learn":
            _append_scope_target(args, chat, "session", require_session=True)
        elif op == "activate" and scope == "workspace":
            _append_scope_target(args, chat, "workspace")
        if op == "activate":
            selector = _opt_str(req, "selector")
            if selector:
                args.append("--selector=" + selector)
    return "approvals", args


_RSI_OPS = frozenset({"list", "create", "get", "start", "tree", "delete", "dataset", "eval", "optimize", "install"})
_RSI_READ_OPS = frozenset({"list", "get", "tree", "dataset"})
_RSI_ID_OPS = frozenset({"get", "tree", "delete", "start", "optimize", "install"})
_RSI_OPTIONS = {
    "create": ("name", "instruction", "dataset", "max-iterations"),
    "eval": ("dataset", "task", "agent", "profile", "model", "timeout", "out"),
    "optimize": ("agent", "profile", "model", "optimizer-model", "epochs", "timeout"),
    "install": ("candidate", "out", "user-dir"),
}


def _rsi_args(chat, op, req):
    if op not in _RSI_OPS:
        raise ValueError("未知管理操作。")
    if op not in _RSI_READ_OPS:
        require_confirm(req)
    args = [op]
    if op == "dataset":
        args.extend(["validate", pos(req.get("path"))])
    if op in _RSI_ID_OPS:
        args.append(pos(req.get("id")))
    parsed = {key: _opt_str(req, key) for key in _RSI_OPTIONS.get(op, ())}
    if op in ("eval", "optimize"):
        agent, profile = parsed.get("agent", ""), parsed.get("profile", "")
        if agent or profile:
            if req.get("live") is not True:
                raise ValueError("请确认允许不经人工审批的真实 Agent 评测。")
            native = _native_agent_profiles(chat)
            if agent and agent not in native:
                raise ValueError("请选择 iCode 原生 Agent。")
            if profile and profile not in native:
                raise ValueError("请选择 iCode 原生 Agent。")
    for key, value in parsed.items():
        if value:
            args.append("--" + key + "=" + value)
    if op == "eval" and req.get("stub") is True:
        args.append("--stub")
    if op == "install" and parsed.get("user-dir"):
        args.append("--user")
    if op == "install" and req.get("force") is True:
        args.append("--force")
    if op != "delete":
        args.append("--json")
    return "rsi", args


_CLI_ARG_BUILDERS = {
    "sandbox": _sandbox_args,
    "approval": _approval_args,
    "baseline": _baseline_args,
    "rsi": _rsi_args,
}


def arguments(chat, req):
    builder = _CLI_ARG_BUILDERS.get(req["area"])
    if builder is None:
        raise ValueError("未知管理操作。")
    return builder(chat, req["op"], req)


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
        self.previews = PreviewStore(maxsize=12, ttl=900.0)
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
        self.jobs.pop(key, None)
        return task.result()

    async def _confirm_plugin(self, chat, req):
        require_confirm(req)
        handle = req.get("handle")
        saved = self.previews.get(handle)
        if (not saved or saved[0] != chat.id or saved[1].cwd != Path(chat.cwd)
                or req.get("digest") != saved[1].digest or saved[1].expires <= monotonic()):
            if saved and saved[1].expires <= monotonic():
                self.previews.pop(handle, None)
            raise ValueError("计划或工作目录已变化。请重新预览。")
        self.previews.pop(handle, None)
        result = await saved[1].confirm(get_platform().config_dir)
        lock = getattr(getattr(self.app, "config", None), "lock", None)
        if lock is not None:
            async with lock:
                await self.app.reload_catalogs()
        else:
            await self.app.reload_catalogs()
        self.app.catalog_changed()
        profiles_changed = getattr(self.app, "profiles_changed", None)
        if callable(profiles_changed):
            profiles_changed()
        return {"result": safe(result), "applied": True}

    async def plugin(self, chat, req):
        if req.get("handle"):
            return await self._confirm_plugin(chat, req)
        raw_argv = req.get("argv")
        if raw_argv is not None and not isinstance(raw_argv, list):
            raise ValueError("无效的插件命令。")
        raw_args = req.get("args", "")
        if raw_args is not None and not isinstance(raw_args, str):
            raise ValueError("无效的插件命令。")
        argv = raw_argv or split_line(raw_args or "") or ["list"]
        if not isinstance(argv, list) or not all(isinstance(s, str) and s for s in argv):
            raise ValueError("无效的插件命令。")
        if argv[0] in ("validate", "verify", "scopes", "pack", "export"):
            if argv[0] in ("pack", "export"):
                require_confirm(req)
            if argv[0] in ("pack", "export") and req.get("background") is not False:
                work = admin(chat.cwd, "plugin", [*argv, "--json"])
                # Potentially long output operations are tracked; quick ones
                # still return the familiar synchronous result.
                if req.get("background") is True:
                    key, _task = self.schedule(chat, "plugin", argv[0], work)
                    value = {"job": key, "background": True}
                else:
                    value = await self.foreground_or_job(chat, "plugin", argv[0], work)
                return value if isinstance(value, dict) and "job" in value else {"result": value}
            return {"result": await admin(chat.cwd, "plugin", [*argv, "--json"])}
        preview = await asyncio.to_thread(plugin_preview, chat, argv)
        if not isinstance(preview, Preview):
            return {"result": safe(preview)}
        self.previews.put(preview.handle, (chat.id, preview))
        return {"handle": preview.handle, "digest": preview.digest, "purpose": preview.purpose,
                "cwd": chat.cwd, "plan": safe(preview.payload)}

    async def command(self, action, req):
        chat = await resolve_chat_or_fallback(self.app, req)
        return await _MANAGE_ACTIONS.dispatch(action, self, chat, action, req)

    async def shutdown(self):
        tasks = [row[3] for row in self.jobs.values()]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)


_MANAGE_ACTIONS = ActionRouter(unknown_error=lambda _: ValueError("未知管理任务。"))


@_MANAGE_ACTIONS.handle("plugin")
async def _manage_plugin(mgmt, chat, _action, req):
    try:
        if req.get("background") and req.get("handle"):
            key, _task = mgmt.schedule(chat, "plugin", "confirm", mgmt.plugin(chat, req))
            return {"job": key, "background": True}
        if req.get("handle") and req.get("background") is not False:
            return await mgmt.foreground_or_job(chat, "plugin", "confirm", mgmt.plugin(chat, req))
        return await mgmt.plugin(chat, req)
    except Exception as exc:
        raise ValueError(error_text(exc)) from None


@_MANAGE_ACTIONS.handle("jobs")
def _manage_jobs(mgmt, chat, _action, _req):
    return [
        {"id": k, "area": row[1], "op": row[2], "active": not row[3].done()}
        for k, row in mgmt.jobs.items() if row[0] == chat.id
    ]


@_MANAGE_ACTIONS.handle("poll", "cancel")
async def _manage_poll_or_cancel(mgmt, chat, action, req):
    job_id = req.get("job")
    row = mgmt.jobs.get(job_id) if isinstance(job_id, str) else None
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
    try:
        return {"result": task.result()}
    except Exception as exc:
        raise ValueError(error_text(exc)) from None


@_MANAGE_ACTIONS.handle("run")
async def _manage_run(mgmt, chat, _action, req):
    module, argv = arguments(chat, req)
    work = admin(chat.cwd, module, argv)
    if req.get("background") is True:
        key, _task = mgmt.schedule(chat, req["area"], req["op"], work)
        return {"job": key, "background": True}
    if (req["area"], req["op"]) in LONG_OPERATIONS:
        return await mgmt.foreground_or_job(chat, req["area"], req["op"], work)
    return await work
