"""Declarative RPC routing, middleware decorators, pub/sub stream hub and NDJSON transport.

Pure standard library (zero ``chrys`` imports) so compatibility AST checks remain
isolated and this infrastructure can be tested independently of the iCode runtime.
"""
from __future__ import annotations

import asyncio
import inspect
import json
import sys
from collections.abc import Callable
from dataclasses import dataclass
from functools import wraps
from typing import Any

import i18n
from helpers import safe_err_message


@dataclass(slots=True)
class RpcContext:
    """Normalized invocation context passed to every registered RPC command handler."""
    app: Any
    method: str
    args: dict[str, Any]
    req: dict[str, Any]
    tools: list[Any]
    action: str = ""
    chat: Any = None


@dataclass(frozen=True, slots=True)
class _RouteSpec:
    handler: Callable[..., Any]
    require_compat: bool = True


def _default_session_id(ctx: RpcContext) -> Any:
    return ctx.req.get("sessionId") or (ctx.req.get("address") or {}).get("sessionId")


async def _resolve_session_chat(app: Any, sid: Any) -> Any:
    resolver = getattr(app, "resolve_chat", None)
    return await resolver(sid) if resolver is not None else app.chat(sid)


async def _invoke_handler(fn: Callable[[RpcContext], Any], ctx: RpcContext) -> Any:
    result = fn(ctx)
    return await result if inspect.isawaitable(result) else result


def session_route(
    *,
    lock: bool = False,
    history: bool = False,
    refresh_if_detached: bool | Callable[[RpcContext], bool] = False,
    allow_missing: bool = False,
    id_resolver: Callable[[RpcContext], Any] = _default_session_id,
):
    """Decorator enforcing session resolution, detachment refresh, history load and locking."""
    def decorator(fn: Callable[[RpcContext], Any]):
        @wraps(fn)
        async def wrapped(ctx: RpcContext):
            sid = id_resolver(ctx)
            if allow_missing and (not sid or sid not in ctx.app.chats):
                if not sid or getattr(ctx.app, "resolve_chat", None) is None:
                    return {"missing": True}
                try:
                    chat = await _resolve_session_chat(ctx.app, sid)
                except ValueError:
                    return {"missing": True}
            else:
                chat = await _resolve_session_chat(ctx.app, sid)

            should_refresh = refresh_if_detached(ctx) if callable(refresh_if_detached) else refresh_if_detached
            if should_refresh and chat.native_id and not chat.host and not chat.running:
                # Another client may have written new turns between release and
                # the next request, even without a browser tab switch.
                await ctx.app.refresh()
                chat = await _resolve_session_chat(ctx.app, sid)
            if history:
                await chat.history()
            ctx.chat = chat
            if lock:
                async with chat.lock:
                    return await _invoke_handler(fn, ctx)
            return await _invoke_handler(fn, ctx)

        return wrapped

    return decorator


class RpcRouter:
    """Declarative Command/Prefix/Stream registry replacing giant if/elif switchboards.

    Resolution precedence for commands:
      1. Exact command match
      2. Prefix handler match (sets ``ctx.action`` to the remainder after prefix)
      3. Static optional fallback response table
      4. Explicit DSH-only unavailable surface table
      5. Default fallback error directing the user to the DSH tab
    """

    def __init__(self):
        self._commands: dict[str, _RouteSpec] = {}
        self._prefixes: list[tuple[str, _RouteSpec]] = []
        self._streams: dict[str, Callable[..., Any]] = {}
        self._static: dict[str, Any] = {}
        self._dsh_only: dict[str, str] = {}

    def command(self, *methods: str, require_compat: bool = True):
        def decorator(fn: Callable[[RpcContext], Any]):
            spec = _RouteSpec(fn, require_compat=require_compat)
            for method in methods:
                if method in self._commands:
                    raise ValueError(f"Duplicate RPC command registration: {method}")
                self._commands[method] = spec
            return fn

        return decorator

    def prefix(self, prefix: str, *, require_compat: bool = True):
        def decorator(fn: Callable[[RpcContext], Any]):
            self._prefixes.append((prefix, _RouteSpec(fn, require_compat=require_compat)))
            return fn

        return decorator

    def stream(self, *methods: str):
        def decorator(fn: Callable[..., Any]):
            for method in methods:
                if method in self._streams:
                    raise ValueError(f"Duplicate RPC stream registration: {method}")
                self._streams[method] = fn
            return fn

        return decorator

    def register_static(self, mapping: dict[str, Any]) -> None:
        self._static.update(mapping)

    def register_dsh_only(self, mapping: dict[str, str]) -> None:
        self._dsh_only.update(mapping)

    def registered_commands(self) -> frozenset[str]:
        return frozenset(self._commands)

    def registered_streams(self) -> frozenset[str]:
        return frozenset(self._streams)

    async def dispatch_command(self, ctx: RpcContext, check_compat: Callable[[], None]):
        spec = self._commands.get(ctx.method)
        if spec is not None:
            if spec.require_compat:
                check_compat()
            result = spec.handler(ctx)
            return await result if inspect.isawaitable(result) else result

        for prefix, pspec in self._prefixes:
            if ctx.method.startswith(prefix):
                if pspec.require_compat:
                    check_compat()
                ctx.action = ctx.method[len(prefix):]
                result = pspec.handler(ctx)
                return await result if inspect.isawaitable(result) else result

        check_compat()
        if ctx.method in self._static:
            return self._static[ctx.method]
        if ctx.method in self._dsh_only:
            feature = self._dsh_only[ctx.method]
            raise ValueError(i18n.translate(
                f"请在 DSH 标签使用{feature}（iCode 标签未提供 {ctx.method}；DSH 原标签不受影响）"
            ))
        raise ValueError(i18n.translate("此功能需要切换至 DSH：") + ctx.method)

    async def dispatch_stream(self, app: Any, stream_id: str, method: str, args: dict[str, Any]):
        handler = self._streams.get(method)
        if handler is None:
            raise ValueError("iCode 未提供此事件源：" + method)
        req = args.get("request", args)
        result = handler(app, stream_id, req, args)
        return await result if inspect.isawaitable(result) else result


class ActionRouter:
    """Lightweight action-name dispatcher for domain controllers."""

    def __init__(self, *, unknown_error: Callable[[str], Exception] | None = None):
        self._handlers: dict[str, Callable[..., Any]] = {}
        self._unknown_error = unknown_error or (lambda name: ValueError(f"Unsupported action: {name}"))

    def handle(self, *names: str):
        def decorator(fn: Callable[..., Any]):
            for name in names:
                if name in self._handlers:
                    raise ValueError(f"Duplicate action registration: {name}")
                self._handlers[name] = fn
            return fn

        return decorator

    def has(self, name: str) -> bool:
        return name in self._handlers

    async def dispatch(self, name: str, *args: Any, **kwargs: Any):
        handler = self._handlers.get(name)
        if handler is None:
            raise self._unknown_error(name)
        result = handler(*args, **kwargs)
        return await result if inspect.isawaitable(result) else result

    def dispatch_sync(self, name: str, *args: Any, **kwargs: Any):
        handler = self._handlers.get(name)
        if handler is None:
            raise self._unknown_error(name)
        return handler(*args, **kwargs)


class TypeDispatcher:
    """MRO-aware type dispatch table replacing long isinstance() ladders."""

    def __init__(self):
        self._handlers: dict[type, Callable[..., Any]] = {}

    def on(self, *event_types: type):
        def decorator(fn: Callable[..., Any]):
            for event_type in event_types:
                self._handlers[event_type] = fn
            return fn

        return decorator

    def resolve(self, obj: Any) -> Callable[..., Any] | None:
        for cls in type(obj).__mro__:
            handler = self._handlers.get(cls)
            if handler is not None:
                return handler
        return None

    def dispatch(self, target: Any, obj: Any):
        handler = self.resolve(obj)
        if handler is not None:
            return handler(target, obj)
        return None


class StreamHub:
    """Mediator managing active stream subscriptions and scoped pub/sub delivery."""

    def __init__(self, send: Callable[..., None]):
        self._send = send
        # Kept as a plain dict so streaming helpers (`activity.follow_job`,
        # `search.search_stream`) can inspect membership and clean up directly.
        self.active: dict[str, tuple[str, str | None]] = {}

    def reserve(self, stream_id: str) -> None:
        self.active[stream_id] = ("", None)

    def close(self, stream_id: str | None) -> None:
        if stream_id is not None:
            self.active.pop(stream_id, None)

    def clear(self) -> None:
        self.active.clear()

    def attach(self, stream_id: str, endpoint: str, sid: str | None, initial_frame: Any) -> bool:
        if stream_id not in self.active:
            return False
        self.active[stream_id] = (endpoint, sid)
        self._send(kind="data", id=stream_id, value=initial_frame)
        return True

    def send_to(self, stream_id: str, value: Any) -> None:
        self._send(kind="data", id=stream_id, value=value)

    def has_subscriber(self, endpoint: str, sid: str | None) -> bool:
        return (endpoint, sid) in self.active.values()

    def is_client_channel(self, client_id: str | None) -> bool:
        return self.active.get(client_id) == ("$events", None)

    def publish(self, endpoint: str, value: Any, session: str | None = None) -> None:
        for stream_id, (sub_endpoint, sid) in list(self.active.items()):
            if sub_endpoint == endpoint and (sid is None or sid == session):
                self._send(kind="data", id=stream_id, value=value)

    def emit_event(self, event: str, args: list[Any], session: str | None = None) -> None:
        self.publish("$events", {"type": "emit", "event": event, "args": args}, session=session)


class JsonLineTransport:
    """Line-delimited JSON stdin/stdout protocol adapter for the Node Worker."""

    def __init__(self, out=None, inp=None):
        self.out = out or sys.stdout.buffer
        self.inp = inp or sys.stdin.buffer

    def send(self, **msg: Any) -> None:
        self.emit(msg)

    def emit(self, msg: dict[str, Any]) -> None:
        try:
            payload = json.dumps(msg, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n"
            self.out.write(payload.encode("utf-8", "replace"))
            self.out.flush()
        except (BrokenPipeError, OSError):
            pass

    async def read_frames(self, on_error: Callable[[str], None] | None = None):
        while line := await asyncio.to_thread(self.inp.readline):
            try:
                msg = json.loads(line)
            except (ValueError, TypeError) as exc:
                if on_error is not None:
                    on_error(safe_err_message(exc)[:120])
                continue
            if isinstance(msg, dict):
                yield msg

    def serve_preflight_failure(self, report: dict[str, Any]) -> None:
        """Answer Worker frames readably without importing native iCode modules."""
        message = report.get("message") or "当前 iCode 的私有 API 契约不满足，已停用 iCode 后端。"
        for raw in self.inp:
            try:
                msg = json.loads(raw.decode("utf-8"))
            except (ValueError, TypeError):
                continue
            if not isinstance(msg, dict):
                continue
            kind, ident = msg.get("kind"), msg.get("id")
            msg_locale = i18n.normalize_locale(i18n.explicit_locale(msg, msg.get("args"))) or "zh-Hans"
            localized_report = i18n.localized_report(report, msg_locale)
            localized_message = i18n.translate(message, msg_locale)
            if kind == "call":
                if msg.get("method") == "backend/info":
                    self.emit({"kind": "reply", "id": ident, "result": {
                        "version": report.get("installedVersion", ""), "models": 0, "sandbox": None,
                        "compatibility": localized_report, "tools": []}})
                else:
                    self.emit({"kind": "reply", "id": ident, "error": localized_message})
            elif kind == "open":
                self.emit({"kind": "end", "id": ident, "error": localized_message})
