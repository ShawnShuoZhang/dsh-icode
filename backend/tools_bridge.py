"""Session-local iCode FunctionTools. No TCP server and no profile changes."""
import asyncio
import base64
from contextvars import ContextVar
from functools import wraps
import hashlib
import re
from uuid import uuid4

from chrys.foundation.tool_approval import declare_requires_approval
from chrys.kernel import FunctionTool, Content, Message
from chrys.kernel.sessions import ContextProvider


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
            bridge, schemas = current
            occupied = {getattr(tool, "name", None) for tool in shared.tools}
            provider = DshProvider(bridge, [s for s in schemas if public_name(s["name"]) not in occupied])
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


class ToolBridge:
    def __init__(self, send):
        self.send = send
        self.pending = {}

    async def call(self, name, args):
        uid = str(uuid4())
        future = self.pending[uid] = asyncio.get_running_loop().create_future()
        try:
            self.send(kind="tool", id=uid, name=name, args=args)
            async with asyncio.timeout(300):
                return await future
        finally:
            self.pending.pop(uid, None)
            if future.cancelled():
                self.send(kind="cancel-tool", id=uid)

    def receive(self, message):
        fut = self.pending.get(message.get("id"))
        if fut and not fut.done():
            if message.get("error"):
                fut.set_exception(RuntimeError(message["error"]))
            else:
                fut.set_result(message.get("result", ""))


class DshProvider(ContextProvider):
    def __init__(self, bridge, tools, media=None, references=""):
        super().__init__("dsh-icode")
        self.bridge = bridge
        self.media = media
        self.references = references
        self.tools = [self.wrap(t) for t in tools]

    def wrap(self, schema):
        name = schema["name"]

        async def invoke(**kwargs):
            result = await self.bridge.call(name, kwargs)
            if not isinstance(result, dict):
                return result
            items = []
            for part in result.get("content", []):
                if part["type"] == "text":
                    items.append(Content.from_text(part["text"]))
                elif part["type"] == "file" and self.media is not None:
                    uploaded = await asyncio.to_thread(self.media.stage, part)
                    _, info, path = self.media.staged.pop(uploaded["receiptId"])
                    items.append(Content.from_text(f"{info['name']} · {info['bytes']} bytes · {path}"))
                elif part["type"] in ("image", "file"):
                    items.append(Content.from_data(data=base64.b64decode(part["data"], validate=True),
                                 media_type=part.get("mediaType", "application/octet-stream")))
            return items

        tool = FunctionTool(
            name=public_name(name),
            description="[DSH plugin] " + schema.get("description", name),
            input_model=schema["parameters"],
            func=invoke,
        )
        declare_requires_approval(tool)
        return tool

    async def before_run(self, *, agent, session, context, state):
        context.extend_tools(self.source_id, self.tools)
        if self.references:
            context.extend_messages(self.source_id, [Message("user", [self.references])])

    def install(self, host):
        # Rebuilds replace the kernel agent. Refresh the snapshot at turn
        # boundaries without accumulating definitions on a long-lived agent.
        agent = host.engine.current.require_loaded().agent
        occupied = {getattr(tool, "name", None) for tool in agent.default_options.get("tools", ())}
        self.tools = [tool for tool in self.tools if tool.name not in occupied]
        providers = agent.context_providers
        providers[:] = [p for p in providers if not isinstance(p, DshProvider)]
        if self.tools or self.references:
            providers.append(self)
