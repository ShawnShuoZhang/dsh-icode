"""Session-local iCode FunctionTools. No TCP server and no profile changes."""
import asyncio
import base64
import hashlib
import importlib
import re
from contextvars import ContextVar
from functools import wraps
from pathlib import Path
from urllib.parse import urlparse
from uuid import uuid4

from chrys.foundation.tool_approval import declare_requires_approval
from chrys.kernel import Content, FunctionInvocationContext, FunctionTool, Message
from chrys.kernel.sessions import ContextProvider
from chrys.service.tools.result_metadata import tool_result_metadata

workflow_tools = ContextVar("dsh_workflow_tools", default=None)
child_tools = ContextVar("dsh_child_tools", default=None)


def register_workflow_provider():
    from chrys.orchestration.workflows import agent_node_build as builder
    register_provider(builder, workflow_tools)


def register_child_provider():
    from chrys.orchestration.sub_agents import tools as builder
    register_provider(builder, child_tools)


def register_provider(builder, scope):
    """Add tools only to newly built runtimes in the opted-in task."""
    original = builder.create_runtime
    if getattr(original, "_dsh_provider", False):
        return

    @wraps(original)
    def create_runtime(owner, shared, *args, **kwargs):
        runtime = original(owner, shared, *args, **kwargs)
        if current := scope.get():
            bridge, schemas, *rest = current
            cwd = rest[0] if rest else None
            session_id = rest[1] if len(rest) > 1 else None
            occupied = {getattr(tool, "name", None) for tool in shared.tools}
            provider = DshProvider(
                bridge,
                [s for s in schemas if public_name(s["name"]) not in occupied],
                cwd=cwd,
                session_id=session_id,
            )
            if provider.tools:
                runtime.agent.context_providers.append(provider)
        return runtime

    create_runtime._dsh_provider = True
    builder.create_runtime = create_runtime


def public_name(name):
    key = "dsh_" + re.sub(r"[^a-zA-Z0-9_-]", "_", name)
    if key != "dsh_" + name or len(key) > 64:
        key = key[:53] + "_" + hashlib.sha256(name.encode()).hexdigest()[:10]
    return key


def native_name(name, occupied=()):
    """Preserve original DSH tool names unless invalid or colliding with occupied names."""
    if isinstance(name, str) and re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", name) and name not in occupied:
        return name
    return public_name(str(name))


def _model_visible_error(message):
    """Wrap post-policy DSH tool failures in chrys ModelVisibleToolError.

    iCode 0.43 replaces any non-ModelVisibleToolError exception raised by a
    FunctionTool with the fixed 'Error: Function failed.' string. Only errors
    explicitly flagged as model-visible across the bridge use this path so
    internal Host exceptions never leak to the model.
    """
    try:
        cls = importlib.import_module("chrys.kernel.exceptions").ModelVisibleToolError
    except (ImportError, AttributeError):
        return RuntimeError(message)
    return cls(str(message))


class ToolBridge:
    def __init__(self, send):
        self.send = send
        self.pending = {}
        self._pending_sessions = {}

    async def call(self, name, args, session_id=None, cwd=None, *, native_emit=None, call_id=None):
        uid = str(uuid4())
        future = self.pending[uid] = asyncio.get_running_loop().create_future()
        self._pending_sessions[uid] = session_id
        effective_call_id = call_id or uid
        try:
            if native_emit is not None:
                native_emit({
                    "type": "dsh-tool-call",
                    "bridgeId": uid,
                    "callId": effective_call_id,
                    "name": name,
                    "args": args,
                })
            else:
                self.send(
                    kind="tool", id=uid, name=name, args=args,
                    **({"sessionId": session_id} if session_id else {}),
                    **({"cwd": cwd} if cwd else {}),
                )
            async with asyncio.timeout(300):
                return await future
        finally:
            self.pending.pop(uid, None)
            self._pending_sessions.pop(uid, None)
            if future.cancelled():
                if native_emit is not None:
                    native_emit({
                        "type": "dsh-tool-cancel",
                        "bridgeId": uid,
                        "callId": effective_call_id,
                    })
                else:
                    self.send(kind="cancel-tool", id=uid)

    def receive(self, message):
        uid = message.get("id") or message.get("bridgeId")
        fut = self.pending.get(uid)
        if fut and not fut.done():
            if message.get("error"):
                exc = (_model_visible_error(message["error"]) if message.get("modelVisible")
                       else RuntimeError(message["error"]))
                fut.set_exception(exc)
            else:
                fut.set_result(message.get("result", ""))

    def cancel_for_session(self, session_id, reason="Bridge stream closed"):
        if not session_id:
            return 0
        cancelled = 0
        for uid, sid in list(self._pending_sessions.items()):
            if sid != session_id:
                continue
            self._pending_sessions.pop(uid, None)
            fut = self.pending.pop(uid, None)
            if fut is not None and not fut.done():
                fut.set_exception(RuntimeError(reason))
                cancelled += 1
        return cancelled

    def close(self, reason="iCode worker shut down"):
        for fut in list(self.pending.values()):
            if not fut.done():
                fut.set_exception(RuntimeError(reason))
        self.pending.clear()
        self._pending_sessions.clear()


def _normalize_instructions(instructions):
    if isinstance(instructions, str):
        cleaned = instructions.strip()
        return [cleaned] if cleaned else []
    if isinstance(instructions, (list, tuple)):
        return [item.strip() for item in instructions if isinstance(item, str) and item.strip()]
    return []


class DshProvider(ContextProvider):
    def __init__(self, bridge, tools, media=None, references="", cwd=None, session_id=None,
                 *, native_mode=False, native_emit=None, instructions=None, runtime_context=""):
        super().__init__("dsh-icode")
        self.bridge = bridge
        self.media = media
        self.references = references
        self.cwd = cwd
        self.session_id = session_id
        self.native_mode = bool(native_mode)
        self.native_emit = native_emit
        self.instructions = _normalize_instructions(instructions)
        self.runtime_context = runtime_context.strip() if isinstance(runtime_context, str) else ""
        self.raw_schemas = list(tools)
        self.exposed_names = set()
        self.tools = [] if self.native_mode else [self.wrap(t) for t in self.raw_schemas]

    @staticmethod
    def attach_meta(meta):
        """Carry DSH's presentation metadata into the live tool-result event."""
        metadata = tool_result_metadata.get(None)
        if isinstance(metadata, dict):
            metadata["dsh_icode_meta"] = meta

    def _resolve_local_sidebar_target(self, raw, title):
        path = Path(raw).expanduser()
        if not path.is_absolute():
            path = Path(self.cwd or ".") / path
        try:
            resolved = path.resolve(strict=True)
        except (OSError, RuntimeError) as exc:
            raise ValueError("sidebar_open target not found: " + raw) from exc
        target = str(resolved)
        if resolved.is_dir():
            kind = "folder"
        elif resolved.is_file():
            kind = "file"
        else:
            raise ValueError("sidebar_open target is not a file or folder: " + raw)
        return kind, target, title or resolved.name or target

    def sidebar_open(self, args):
        raw = args.get("target")
        if not isinstance(raw, str) or not raw.strip():
            raise ValueError("sidebar_open requires a non-empty target")
        raw = raw.strip()
        title = args.get("title")
        title = title.strip() if isinstance(title, str) else ""
        parsed = urlparse(raw)
        if parsed.scheme in ("http", "https"):
            if not parsed.hostname:
                raise ValueError("sidebar_open URL needs a host")
            kind, target = "url", raw
            title = title or parsed.hostname
        elif parsed.scheme and not (len(parsed.scheme) == 1 and parsed.scheme.isalpha()):
            # Windows drive letters parse as a one-letter URL scheme (C:\...);
            # they are local paths, not unsupported URL schemes.
            raise ValueError("sidebar_open accepts only local paths or http(s) URLs")
        else:
            kind, target, title = self._resolve_local_sidebar_target(raw, title)
        meta = {"kind": kind, "target": target, "title": title, "delivered": True}
        text = (f'Dispatched the sidebar request to open {kind} "{title}" '
                f'({target}). Tab visibility is unconfirmed.')
        return {"content": [{"type": "text", "text": text}], "meta": meta}

    @staticmethod
    def _extract_call_id(context):
        meta = getattr(context, "metadata", None)
        return (
            (meta.get("call_id") if isinstance(meta, dict) else None)
            or getattr(context, "call_id", None)
            or getattr(context, "invocation_id", None)
        )

    async def _invoke_tool(self, name, context, kwargs):
        if self.native_mode:
            return await self.bridge.call(
                name,
                kwargs,
                session_id=self.session_id,
                cwd=self.cwd,
                native_emit=self.native_emit,
                call_id=self._extract_call_id(context),
            )
        if name == "sidebar_open":
            # sidebar_open is in better-sidebar, whose native execution needs
            # a DSH Agent/session. Its wire request is already a pure data
            # record, so resolve and emit it here for the active iCode cwd and
            # let the iCode client toolview open the real better-sidebar tab.
            try:
                return self.sidebar_open(kwargs)
            except ValueError as exc:
                raise _model_visible_error(str(exc)) from exc
        return await self.bridge.call(name, kwargs, session_id=self.session_id, cwd=self.cwd)

    async def _format_tool_result(self, result):
        if not isinstance(result, dict):
            return result
        if result.get("isError"):
            metadata = tool_result_metadata.get(None)
            if isinstance(metadata, dict):
                metadata["failed"] = True
        if result.get("meta") is not None:
            self.attach_meta(result["meta"])
        items = []
        for part in result.get("content", []):
            ptype = part["type"]
            if ptype == "text":
                items.append(Content.from_text(part["text"]))
            elif ptype == "file" and self.media is not None:
                uploaded = await asyncio.to_thread(self.media.stage, part)
                _, info, path = self.media.staged.pop(uploaded["receiptId"])
                items.append(Content.from_text(f"{info['name']} · {info['bytes']} bytes · {path}"))
            elif ptype in ("image", "file"):
                items.append(Content.from_data(
                    data=base64.b64decode(part["data"], validate=True),
                    media_type=part.get("mediaType", "application/octet-stream"),
                ))
        return items

    def wrap(self, schema, exposed_name=None):
        name = schema["name"]
        tool_name = exposed_name or public_name(name)

        async def invoke(context: FunctionInvocationContext, **kwargs):
            result = await self._invoke_tool(name, context, kwargs)
            return await self._format_tool_result(result)

        description = schema.get("description", name)
        if not self.native_mode:
            description = "[DSH plugin] " + description
        parameters = schema.get("parameters") or schema.get("inputSchema") or {"type": "object", "properties": {}}
        tool = FunctionTool(
            name=tool_name,
            description=description,
            input_model=parameters,
            func=invoke,
        )
        # In Mode 1 native bridge, DSH's ReactLoopAgent -> ctx.tools.execute()
        # enforces DSH approval and dsh-ops guards, so skip duplicate iCode approval.
        if not self.native_mode:
            declare_requires_approval(tool)
        return tool

    async def before_run(self, *, agent, session, context, state):
        context.extend_tools(self.source_id, self.tools)
        if self.instructions and hasattr(context, "extend_instructions"):
            context.extend_instructions(self.source_id, self.instructions)
        message_parts = [part for part in (self.runtime_context, self.references) if part]
        if message_parts:
            combined = "\n\n".join(message_parts)
            context.extend_messages(self.source_id, [Message("user", [Content.from_text(combined)])])

    def install(self, host):
        # Rebuilds replace the kernel agent. Refresh the snapshot at turn
        # boundaries without accumulating definitions on a long-lived agent.
        agent = host.engine.current.require_loaded().agent
        occupied = {getattr(tool, "name", None) for tool in agent.default_options.get("tools", ())}
        details = getattr(host.engine, "runtime_details", None)
        if details is not None:
            occupied.update(getattr(details, "context_tools", ()) or ())
        if self.native_mode:
            taken = set(occupied)
            built = []
            for schema in self.raw_schemas:
                exposed = native_name(schema["name"], taken)
                if exposed in taken:
                    continue
                taken.add(exposed)
                built.append(self.wrap(schema, exposed_name=exposed))
            self.tools = built
        else:
            self.tools = [tool for tool in self.tools if tool.name not in occupied]
        self.exposed_names = {tool.name for tool in self.tools}
        providers = agent.context_providers
        providers[:] = [p for p in providers if not isinstance(p, DshProvider)]
        if self.tools or self.references or self.instructions or self.runtime_context:
            providers.append(self)
