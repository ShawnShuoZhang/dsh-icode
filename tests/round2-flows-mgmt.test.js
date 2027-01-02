import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const BACKEND = join(ROOT, 'backend')
const PYTHON = process.env.DSH_ICODE_PYTHON || (process.platform === 'win32' ? 'python' : 'python3')

function runPython(code, env = {}) {
  const prologue = [
    'import sys',
    `sys.path.insert(0, ${JSON.stringify(BACKEND)})`,
    `sys.path.insert(0, ${JSON.stringify(ROOT)})`,
  ].join('\n') + '\n'
  return execFileSync(PYTHON, ['-I', '-B', '-X', 'utf8', '-c', prologue + code], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  })
}

const CHRYS_STUBS = `
import types
from dataclasses import dataclass, field

def install_chrys_stubs():
    def mod(name, **attrs):
        parts = name.split(".")
        for i in range(1, len(parts) + 1):
            sub = ".".join(parts[:i])
            if sub not in sys.modules:
                m = types.ModuleType(sub)
                if i < len(parts):
                    m.__path__ = []
                sys.modules[sub] = m
                if i > 1:
                    setattr(sys.modules[".".join(parts[:i - 1])], parts[i - 1], m)
        target = sys.modules[name]
        for k, v in attrs.items():
            setattr(target, k, v)
        return target

    @dataclass
    class FakeEvent:
        session_id: str = ""
        request_id: str = ""
        node_id: str = ""

    @dataclass
    class WorkflowNodeAskUser(FakeEvent):
        run_id: str = "run-1"
        activation_id: str = "act-1"
        questions: list = field(default_factory=list)

    @dataclass
    class WorkflowNodeAnswer(FakeEvent):
        run_id: str = "run-1"
        activation_id: str = "act-1"
        answers: tuple = ()

    @dataclass
    class WorkflowNodeAnswered(FakeEvent):
        pass

    @dataclass
    class QuestionToUser(FakeEvent):
        questions: list = field(default_factory=list)

    @dataclass
    class AskUserResponse(FakeEvent):
        answers: tuple = ()

    @dataclass
    class HookConfirmationRequest(FakeEvent):
        claim: object = None

    @dataclass
    class HookConfirmationResponse(FakeEvent):
        answer: str = "approved"

    @dataclass
    class HookConfirmationWithdrawn(FakeEvent):
        pass

    @dataclass
    class AskUserTimedOut(FakeEvent):
        pass

    @dataclass
    class ApprovalRequest(FakeEvent):
        tool_name: str = "shell"
        args: dict = field(default_factory=dict)

    @dataclass
    class ApprovalResponse(FakeEvent):
        approved: bool = True

    @dataclass
    class WorkflowRunAccepted(FakeEvent):
        run_id: str = "run-1"

    @dataclass
    class WorkflowRunFinished(FakeEvent):
        outcome: str = "completed"

    @dataclass
    class WorkflowNodeStateChanged(FakeEvent):
        activation_id: str = "act-1"
        state: str = "running"
        attempt: int = 1

    @dataclass
    class WorkflowNodeRetryRequest(FakeEvent):
        run_id: str = "run-1"
        activation_id: str = "act-1"
        expected_failed_attempt: int = 1

    @dataclass
    class InvocationContentDelta(FakeEvent):
        channel: str = "answer"
        origin: object = None
        text: str = ""

    @dataclass
    class InvocationToolCallStart(FakeEvent):
        tool_name: str = "tool"
        args: object = None

    @dataclass
    class InvocationToolCallResult(FakeEvent):
        result: object = ""

    @dataclass
    class WarningEvent(FakeEvent):
        message: str = ""

    @dataclass
    class ErrorEvent(FakeEvent):
        message: str = ""

    @dataclass
    class AgentLoadFailed(FakeEvent):
        message: str = ""

    @dataclass
    class WorkflowModelChangeRequest(FakeEvent):
        profile_id: str = ""

    @dataclass
    class WorkflowModelChangeResult(FakeEvent):
        error: str = ""

    @dataclass
    class WorkflowRollbackRequest(FakeEvent):
        run_id: str = ""
        token: str = ""

    @dataclass
    class WorkflowRollbackResult(FakeEvent):
        error: str = ""

    ev = mod(
        "chrys.foundation.events.types",
        WorkflowNodeAskUser=WorkflowNodeAskUser,
        WorkflowNodeAnswer=WorkflowNodeAnswer,
        WorkflowNodeAnswered=WorkflowNodeAnswered,
        QuestionToUser=QuestionToUser,
        AskUserResponse=AskUserResponse,
        HookConfirmationRequest=HookConfirmationRequest,
        HookConfirmationResponse=HookConfirmationResponse,
        HookConfirmationWithdrawn=HookConfirmationWithdrawn,
        AskUserTimedOut=AskUserTimedOut,
        ApprovalRequest=ApprovalRequest,
        ApprovalResponse=ApprovalResponse,
        ApprovalReviewed=FakeEvent,
        ApprovalCancelled=FakeEvent,
        ApprovalAutoFulfillBlocked=FakeEvent,
        WorkflowRunAccepted=WorkflowRunAccepted,
        WorkflowRunFinished=WorkflowRunFinished,
        WorkflowNodeStateChanged=WorkflowNodeStateChanged,
        WorkflowNodeRetryRequest=WorkflowNodeRetryRequest,
        InvocationContentDelta=InvocationContentDelta,
        InvocationToolCallStart=InvocationToolCallStart,
        InvocationToolCallResult=InvocationToolCallResult,
        Warning=WarningEvent,
        Error=ErrorEvent,
        AgentLoadFailed=AgentLoadFailed,
        WorkflowModelChangeRequest=WorkflowModelChangeRequest,
        WorkflowModelChangeResult=WorkflowModelChangeResult,
        WorkflowRollbackRequest=WorkflowRollbackRequest,
        WorkflowRollbackResult=WorkflowRollbackResult,
    )

    @dataclass
    class PreparedWorkflow:
        target: object
        preview: object

    @dataclass
    class Workspace:
        primary_cwd: str
        @classmethod
        def from_cwd(cls, cwd):
            return cls(primary_cwd=str(cwd))

    @dataclass
    class Preview:
        handle: str
        digest: str
        purpose: str
        cwd: object
        expires: float
        payload: dict
        confirm_fn: object = None
        async def confirm(self, config_dir):
            return await self.confirm_fn(config_dir)

    class ToolContext:
        def __init__(self, *args, **kwargs):
            pass

    mod("chrys.foundation.config.settings_store", load_settings=lambda **kw: types.SimpleNamespace(settings=types.SimpleNamespace()), Settings=object, persist=lambda *a, **k: None, specs_by_field=lambda *a, **k: {})
    mod("chrys.foundation.config.spec", Source=types.SimpleNamespace(CLI="cli"))
    mod("chrys.foundation.config.user_settings", user_settings_path=lambda: None)
    mod("chrys.foundation.models.session_surface", SessionSurface=types.SimpleNamespace(CLI="cli"))
    mod("chrys.foundation.models.workflow_session", WorkflowModelSelection=lambda *a: a)
    mod("chrys.foundation.models.workspace", Workspace=Workspace, WorkspaceConfirmation=object)
    mod("chrys.foundation.models.workspace_operations", WorkspaceOperation=object)
    mod("chrys.foundation.models.ask_user", AskUserAnswer=lambda **kw: kw, validate_ask_user_answers=lambda raw, questions=None: raw)
    mod("chrys.foundation.tool_kinds", KIND_FILESYSTEM_WRITE="write", KIND_SUB_AGENT="sub")
    mod("chrys.foundation.platform", get_platform=lambda: types.SimpleNamespace(config_dir="/tmp/cfg", is_windows=False))
    mod("chrys.foundation.platform.command_line", split_windows_command_line=lambda s: s.split())
    mod("chrys.foundation.platform.files", atomic_write_owner_only_text=lambda *a, **k: None)
    mod("chrys.foundation.text.yaml_io", dump_yaml=lambda d: "")
    mod("chrys.orchestration.session_host", ChrysSessionHost=object)
    mod("chrys.orchestration.workflows.preview", PreparedWorkflow=PreparedWorkflow, WorkflowInspection=object, bind_preview=lambda p, a: p)
    mod("chrys.orchestration.workflows.settings", preview_bindings=None)
    mod("chrys.service.approval.policy", ApprovalMode=lambda m: m)
    mod("chrys.service.profiles.models.resolver", loaded_with_active_model_profile=lambda s, m, src: s)
    mod("chrys.service.profiles.models.registry", ModelProfileRegistry=object)
    mod("chrys.service.profiles.models.loader", parse_model_mapping=lambda *a, **k: None)
    mod("chrys.service.profiles.models.schema", VALID_API_STYLES=(), VALID_PROVIDERS=(), VALID_THINKING_BLOCK_BINDINGS=(), ModelProfile=object, is_model_profile_selectable=lambda m: True)
    mod("chrys.service.profiles.models.serializer")
    mod("chrys.service.profiles.agents.registry", AgentProfileRegistry=object)
    mod("chrys.service.profiles.agents.loader", parse_agent_mapping=lambda *a, **k: None)
    mod("chrys.service.profiles.agents.schema", AgentProfile=object)
    mod("chrys.service.profiles.agents.serializer")
    mod("chrys.service.workflows.artifacts", read_node_output=lambda *a, **k: None, read_node_records=lambda *a, **k: types.SimpleNamespace(ok=True), read_run_source=lambda *a, **k: b"", session_runs=lambda d: [])
    mod("chrys.service.workflows.discovery", SOURCE_KIND_BUILTIN="builtin", read_entry_bytes=lambda *a, **k: b"", read_source=lambda *a, **k: None)
    mod("chrys.service.workflows.store", read_run_output=lambda *a, **k: {})
    mod("chrys.service.state.session_migration", plan_session_migration=lambda s, d: None, run_session_migration=lambda p: None)
    mod("chrys.app.plugin_management", Preview=Preview, ToolContext=ToolContext, preview_command=lambda *a, **k: None)
    mod("chrys.app.tui.widgets.workflow.records", read_observed_run=lambda r: None)

    # Lightweight non-chrys sibling modules required at import time.
    mod("reports", trace=None)
    mod("tools_bridge", child_tools=types.SimpleNamespace(set=lambda v: None, reset=lambda t: None),
        workflow_tools=types.SimpleNamespace(set=lambda v: None, get=lambda: None, reset=lambda t: None),
        register_child_provider=lambda: None, register_workflow_provider=lambda: None)
    mod("workspaces", record_directories=lambda *a, **k: None)
    mod("journal", now=lambda: 1000, Journal=object, text_of=lambda x: str(x), summary_text=lambda x: str(x))
    mod("sessions", as_diff=lambda *a, **k: {}, publish=lambda *a, **k: None,
        require_confirm=lambda req: None if req.get("confirm") is True else (_ for _ in ()).throw(ValueError("需要先确认此操作。")))
    return ev, Preview
`

test('flows.py: _starting concurrency race, 24-flow cap, empty id guard, and strict validation', () => {
  const out = runPython(`
${CHRYS_STUBS}
import asyncio, enum, json, tempfile
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path
from types import SimpleNamespace

ev, _Preview = install_chrys_stubs()
import flows
from helpers import PreviewStore

async def main():
    tmp = tempfile.mkdtemp(prefix="dsh-r2-flows-")
    boot_count = 0
    enter_gate = asyncio.Event()
    entered_evt = asyncio.Event()
    release_run = asyncio.Event()

    class FakeBus:
        def __init__(self):
            self.subs = []
            self.unsubs = []
            self.published = []
        async def subscribe(self, kind, fn):
            self.subs.append((kind, fn))
        async def unsubscribe(self, kind, fn):
            self.unsubs.append((kind, fn))
        async def publish(self, msg, **kw):
            self.published.append(msg)

    class FakeHost:
        def __init__(self, target):
            self.event_bus = FakeBus()
            self._target = target
            self.workflow_catalog = SimpleNamespace(is_current=lambda p: True)
        def workflow_target(self, wid):
            return self._target
        def confirm_workflow(self, prepared):
            pass
        async def iter_workflow_events(self, prepared, **kw):
            await release_run.wait()
            if False:
                yield None
        async def cancel_workflow(self):
            release_run.set()

    @dataclass
    class Target:
        workflow_id: str
        session_id: str
        workspace: object
        model: object = None

    @dataclass
    class Env:
        cwd: str = ""

    @dataclass
    class FakePreview:
        manifest: dict
        environment: Env
        warnings: list
        plugin_bindings: dict
        resolved_nodes: list
        spec_digest: str = "dig"

    target = Target("wf-demo", "sid-1", flows.Workspace(tmp), SimpleNamespace(name="m1"))
    preview = FakePreview({"nodes": []}, Env(tmp), [], {}, [{"id": "n1"}])
    prepared = flows.PreparedWorkflow(target, preview)

    app = SimpleNamespace(
        publish=lambda *a, **k: None,
        alert=lambda *a, **k: None,
        tools=None,
        models={},
        spaces=None,
        store=SimpleNamespace(
            list_sessions=lambda kind="workflow": asyncio.sleep(0, result=[SimpleNamespace(session_id="sid-1", primary_cwd=tmp)]),
            delete_session=lambda sid: asyncio.sleep(0),
        ),
        resolve_optional_chat=lambda req: asyncio.sleep(0, result=chat),
    )
    chat = SimpleNamespace(id="c1", mode="manual", cwd=tmp, preset="Code", model="m1", app=app)
    mgr = flows.Flows(app)
    assert isinstance(mgr.previews, PreviewStore)

    async def fake_resolve_nodes(host, t, p):
        return p
    flows.resolve_nodes = fake_resolve_nodes

    @asynccontextmanager
    async def gated_host(c, sid="", directory=""):
        nonlocal boot_count
        boot_count += 1
        entered_evt.set()
        if sid == "sid-1":
            await enter_gate.wait()
        yield FakeHost(target)
    mgr.host = gated_host

    # 1. Empty id & unknown action reject BEFORE booting host.
    for action in ("trace", "diff", "history", "rename", "delete", "model", "rollback"):
        for bad_id in ("", "   ", None):
            try:
                await mgr.command(action, {"id": bad_id}, [])
                raise AssertionError(f"{action} with {bad_id!r} should fail")
            except ValueError:
                pass
    try:
        await mgr.command("nonexistentAction", {}, [])
        raise AssertionError("unknown action should fail")
    except ValueError:
        pass
    assert boot_count == 0, f"expected 0 host boots, got {boot_count}"

    # 2. PreviewStore safely rejects unhashable token (no TypeError) & bad input type.
    for bad_token in ({"a": 1}, ["x"], 123, None):
        try:
            await mgr.start(chat, {"confirm": True, "token": bad_token}, [])
            raise AssertionError("bad token should fail")
        except ValueError:
            pass
    scope = mgr.scope(chat)
    tok1 = mgr.remember(chat, prepared, scope)["token"]
    tok2 = mgr.remember(chat, prepared, scope)["token"]
    for bad_input in (123, True, None, ["x"], {"k": "v"}):
        try:
            await mgr.start(chat, {"confirm": True, "token": tok1, "input": bad_input}, [])
            raise AssertionError(f"bad input {bad_input!r} should fail")
        except ValueError:
            pass

    # 3. Concurrent start race + _starting guard on delete/model/rollback.
    start1 = asyncio.create_task(mgr.start(chat, {"confirm": True, "token": tok1, "input": "hello"}, []))
    await entered_evt.wait()
    assert "sid-1" in mgr._starting
    assert mgr._is_session_running("sid-1") is True

    # Second concurrent start for same sid must be rejected without clearing _starting.
    try:
        await mgr.start(chat, {"confirm": True, "token": tok2, "input": "dup"}, [])
        raise AssertionError("concurrent start for same sid must fail")
    except ValueError:
        pass
    assert "sid-1" in mgr._starting

    # delete/model/rollback must see _is_session_running(sid-1) == True and block before host boot.
    boots_before = boot_count
    for act, extra in (("delete", {"confirm": True}), ("model", {"model": "m1"}), ("rollback", {"run": "r1"})):
        try:
            await mgr.command(act, {"id": "sid-1", **extra}, [])
            raise AssertionError(f"{act} should be blocked during startup")
        except ValueError as exc:
            assert "等待" in str(exc), str(exc)
    assert boot_count == boots_before

    # Finish start1; sid-1 moves from _starting to active live flow seamlessly.
    enter_gate.set()
    brief = await start1
    assert "sid-1" not in mgr._starting
    assert mgr._is_session_running("sid-1") is True

    # Clean up live flow1.
    release_run.set()
    await mgr.live[brief["key"]].task
    assert mgr._is_session_running("sid-1") is False

    # 4. 24 active flows cap: reject without booting host when all 24 are active; evict when 1 is inactive.
    mgr.live.clear()
    for i in range(24):
        mgr.live[f"k{i}"] = SimpleNamespace(active=True, id=f"s-{i}", key=f"k{i}")
    new_target = Target("wf-new", "", flows.Workspace(tmp), SimpleNamespace(name="m1"))
    new_prep = flows.PreparedWorkflow(new_target, preview)
    tok_cap = mgr.remember(chat, new_prep, scope)["token"]
    boots_before = boot_count
    try:
        await mgr.start(chat, {"confirm": True, "token": tok_cap}, [])
        raise AssertionError("25th active flow must raise ValueError")
    except ValueError as exc:
        assert "上限" in str(exc), str(exc)
    assert boot_count == boots_before, "cap rejection must not boot a host"

    # Mark one flow inactive -> eviction allows starting 24th active flow.
    mgr.live["k0"].active = False
    tok_ok = mgr.remember(chat, new_prep, scope)["token"]
    b_evict = await mgr.start(chat, {"confirm": True, "token": tok_ok}, [])
    assert "k0" not in mgr.live
    assert len(mgr.live) == 24
    await mgr.live[b_evict["key"]].task

    # 5. Strict int validation on attempt in read_history & Live.retry.
    fake_live = flows.Live(app, FakeHost(new_target), new_prep)
    fake_live.nodes["act-1"] = {"activation_id": "act-1", "node_id": "n1", "state": "awaiting_retry", "attempt": 1}
    for bad_attempt in (True, False, "1", 1.5, None):
        try:
            await fake_live.retry({"activation": "act-1", "attempt": bad_attempt})
            raise AssertionError(f"bad attempt {bad_attempt!r} should fail")
        except ValueError:
            pass
    await fake_live.retry({"activation": "act-1", "attempt": 1})
    assert len(fake_live.host.event_bus.published) == 1

    # read_history strict int check.
    fake_rec = SimpleNamespace(directory=Path(tmp) / "run-1", header={})
    flows.session_runs = lambda d: [fake_rec]
    sys.modules["chrys.app.tui.widgets.workflow.records"].read_observed_run = lambda r: SimpleNamespace(
        attempts={("act-1", 1): SimpleNamespace(node_id="n1")},
        started=SimpleNamespace(manifest={"nodes": [{"id": "n1", "kind": "llm"}]}),
    )
    for bad_attempt in (True, False, "1", 1.5, None):
        try:
            flows.read_history(Path(tmp), {"run": "run-1", "activation": "act-1", "attempt": bad_attempt})
            raise AssertionError(f"read_history bad attempt {bad_attempt!r} should fail")
        except ValueError:
            pass

    import shutil
    shutil.rmtree(tmp, ignore_errors=True)
    print(json.dumps({"ok": True}))

asyncio.run(main())
`)
  assert.equal(JSON.parse(out).ok, true)
})

test('flows.py: teardown order, snapshot guard, shielded shutdown, double-answer race, and observe/error sanitization', () => {
  const out = runPython(`
${CHRYS_STUBS}
import asyncio, enum, json, math, tempfile
from dataclasses import dataclass
from pathlib import Path
from types import SimpleNamespace

ev, _Preview = install_chrys_stubs()
import flows

async def main():
    order = []
    aexit_started = asyncio.Event()
    aexit_finish = asyncio.Event()
    aexit_completed = False

    class FakeBus:
        def __init__(self):
            self.publish_calls = 0
            self.gate = asyncio.Event()
            self.fail_next = False
        async def subscribe(self, kind, fn):
            pass
        async def unsubscribe(self, kind, fn):
            if "unsub_bus" not in order:
                order.append("unsub_bus")
        async def publish(self, msg, **kw):
            self.publish_calls += 1
            await self.gate.wait()
            if self.fail_next:
                self.fail_next = False
                raise RuntimeError("transient bus failure")

    class FakeHost:
        def __init__(self, fail_exc=None):
            self.event_bus = FakeBus()
            self.fail_exc = fail_exc
        async def iter_workflow_events(self, prepared, **kw):
            if self.fail_exc is not None:
                raise self.fail_exc
            yield ev.InvocationToolCallStart(
                tool_name="write_file",
                args={"p": Path("/tmp/x"), "n": float("nan"), "huge": "A" * 30000},
            )
            yield ev.InvocationToolCallStart(
                tool_name="read_file",
                args={"p": Path("/tmp/y")},
            )
        async def cancel_workflow(self):
            pass

    class FakeCtx:
        def __init__(self, live_ref, wait_gate=False):
            self.live_ref = live_ref
            self.wait_gate = wait_gate
        async def __aexit__(self, *a):
            nonlocal aexit_completed
            order.append(("aexit_start", self.live_ref.approvals is not None, self.live_ref.host is not None))
            aexit_started.set()
            if self.wait_gate:
                await aexit_finish.wait()
            aexit_completed = True
            order.append("aexit_done")

    app = SimpleNamespace(publish=lambda *a, **k: None, alert=lambda *a, **k: None, tools=None)
    prepared = flows.PreparedWorkflow(
        SimpleNamespace(workflow_id="wf", session_id="s1", workspace=SimpleNamespace(primary_cwd="/tmp")),
        SimpleNamespace(manifest={"nodes": []}),
    )

    # 1. Teardown order: unsub_bus & approvals.unsubscribe & reset BEFORE aexit; nulling ONLY AFTER aexit.
    host = FakeHost()
    live = flows.Live(app, host, prepared)
    live.context = FakeCtx(live)
    class FakeApprovals:
        async def subscribe(self): pass
        async def unsubscribe(self): order.append("unsub_approvals")
        def reset(self): order.append("reset_approvals")
        def details(self, e): return {"judging": False}
    live.approvals = FakeApprovals()

    await live.execute(prepared, "", 0, [], False)
    assert order == [
        "unsub_bus",
        "unsub_approvals",
        "reset_approvals",
        ("aexit_start", True, True),
        "aexit_done",
    ], order
    assert live.approvals is None and live.host is None and live.context is None

    # snapshot() must not crash when self.approvals is None even with a pending entry.
    live.pending["r1"] = ev.QuestionToUser(session_id="s1", request_id="r1")
    snap = live.snapshot()
    assert len(snap["requests"]) == 1

    # observe sanitized Path/NaN and bounded huge args.
    huge_row = next(r for r in live.rows if r.get("tool") == "write_file")
    assert huge_row["args"]["_truncated"] is True
    assert len(json.dumps(huge_row["args"])) < 17000
    small_row = next(r for r in live.rows if r.get("tool") == "read_file")
    assert small_row["args"] == {"p": "/tmp/y"}

    # 2. Shielded ctx.__aexit__ survives Flows.shutdown() task.cancel().
    order.clear()
    aexit_started.clear()
    aexit_finish.clear()
    aexit_completed = False
    host2 = FakeHost()
    live2 = flows.Live(app, host2, prepared)
    live2.context = FakeCtx(live2, wait_gate=True)
    # Also test approvals without unsubscribe attribute.
    live2.approvals = SimpleNamespace(subscribe=lambda: asyncio.sleep(0), reset=lambda: order.append("reset_only"))
    live2.task = asyncio.create_task(live2.execute(prepared, "", 0, [], False))
    await aexit_started.wait()
    live2.task.cancel()
    await asyncio.sleep(0.02)
    assert not aexit_completed
    aexit_finish.set()
    await live2.task
    assert aexit_completed is True
    assert live2.approvals is None and live2.host is None

    # 3. Error scrubbing in Live.execute (scrubs secrets + handles empty exc message).
    host_err = FakeHost(fail_exc=RuntimeError("boom sk-1234567890abcdef https://alice:secret@db.internal/x"))
    live_err = flows.Live(app, host_err, prepared)
    live_err.context = None
    live_err.approvals = SimpleNamespace(subscribe=lambda: asyncio.sleep(0), reset=lambda: None)
    await live_err.execute(prepared, "", 0, [], False)
    assert "sk-1234567890abcdef" not in live_err.error
    assert "alice:secret" not in live_err.error
    assert "[REDACTED]" in live_err.error

    host_empty = FakeHost(fail_exc=ValueError(""))
    live_empty = flows.Live(app, host_empty, prepared)
    live_empty.context = None
    live_empty.approvals = SimpleNamespace(subscribe=lambda: asyncio.sleep(0), reset=lambda: None)
    await live_empty.execute(prepared, "", 0, [], False)
    assert live_empty.error == "ValueError"

    # 4. Concurrent double-answer race + restore on publish failure.
    host_ans = FakeHost()
    live_ans = flows.Live(app, host_ans, prepared)
    q_evt = ev.WorkflowNodeAskUser(session_id="s1", request_id="req-1", run_id="r1", activation_id="a1", node_id="n1", questions=[])
    live_ans.pending["req-1"] = q_evt
    flows.question_answers = lambda event, req: ("ok",)

    # Unhashable requestId must raise ValueError, not TypeError.
    for bad_rid in ({"x": 1}, ["x"], None, ""):
        try:
            await live_ans.answer({"requestId": bad_rid})
            raise AssertionError("bad requestId should fail")
        except ValueError:
            pass

    # Two concurrent answers: only one publishes, second fails immediately.
    t1 = asyncio.create_task(live_ans.answer({"requestId": "req-1"}))
    await asyncio.sleep(0)
    try:
        await live_ans.answer({"requestId": "req-1"})
        raise AssertionError("second concurrent answer must fail")
    except ValueError as exc:
        assert "结束" in str(exc)
    host_ans.event_bus.gate.set()
    await t1
    assert host_ans.event_bus.publish_calls == 1
    assert "req-1" not in live_ans.pending

    # Publish failure restores pending request so caller can retry.
    live_ans.pending["req-2"] = ev.WorkflowNodeAskUser(session_id="s1", request_id="req-2", run_id="r1", activation_id="a1", node_id="n1", questions=[])
    host_ans.event_bus.fail_next = True
    try:
        await live_ans.answer({"requestId": "req-2"})
        raise AssertionError("publish failure must propagate")
    except RuntimeError:
        pass
    assert "req-2" in live_ans.pending
    await live_ans.answer({"requestId": "req-2"})
    assert "req-2" not in live_ans.pending

    print(json.dumps({"ok": True}))

asyncio.run(main())
`)
  assert.equal(JSON.parse(out).ok, true)
})

test('management.py: RSI/CLI validation, env bounds, bounded subprocess I/O, shielded stop_process_tree, job/plugin cleanup, and KEEP-free scrubbing', () => {
  const out = runPython(`
${CHRYS_STUBS}
import asyncio, importlib, json, os, tempfile, time
from pathlib import Path
from types import SimpleNamespace

_ev, Preview = install_chrys_stubs()
import management
from helpers import PreviewStore

async def main():
    # 1. positive_float_env rejects inf/nan/<=0.
    for bad in ("inf", "-inf", "nan", "0", "-5", "abc"):
        os.environ["DSH_ICODE_ADMIN_TIMEOUT_SECONDS"] = bad
        os.environ["DSH_ICODE_MANAGE_FOREGROUND_SECONDS"] = bad
        importlib.reload(management)
        assert management.ADMIN_TIMEOUT == 900.0, (bad, management.ADMIN_TIMEOUT)
        assert management.FOREGROUND_WAIT == 8.0, (bad, management.FOREGROUND_WAIT)
    os.environ["DSH_ICODE_ADMIN_TIMEOUT_SECONDS"] = "42.5"
    os.environ["DSH_ICODE_MANAGE_FOREGROUND_SECONDS"] = "1.5"
    importlib.reload(management)
    assert management.ADMIN_TIMEOUT == 42.5
    assert management.FOREGROUND_WAIT == 1.5
    os.environ.pop("DSH_ICODE_ADMIN_TIMEOUT_SECONDS", None)
    os.environ.pop("DSH_ICODE_MANAGE_FOREGROUND_SECONDS", None)

    app = SimpleNamespace(
        agents={
            "Code": SimpleNamespace(name="Code", id="code-id", acp=False, source_path="/agents/code.yaml"),
            "ExternalAcp": SimpleNamespace(name="ExternalAcp", id="acp-id", acp=True, source_path="/agents/acp.yaml"),
        },
        models={"m-good": SimpleNamespace(id="m-good")},
        spaces=None,
    )
    chat = SimpleNamespace(id="c1", native_id="n1", cwd=tempfile.gettempdir(), model="m-good", app=app)

    # 2. _sandbox_args strict str validation.
    for bad in (True, False, None, 123, ["x"]):
        try:
            management._sandbox_args(chat, "grants", {"revoke": bad, "confirm": True})
            raise AssertionError(f"sandbox revoke={bad!r} must fail")
        except ValueError:
            pass
    assert management._sandbox_args(chat, "grants", {"revoke": "g1", "confirm": True}) == ("sandbox", ["grants", "--json", "--revoke=g1"])
    assert management._sandbox_args(chat, "grants", {"revoke": ""}) == ("sandbox", ["grants", "--json"])

    # 3. _baseline_args model validation against chat.app.models & strict str checks.
    for bad in (True, False, None, 123, "", "m-unknown"):
        try:
            management._baseline_args(chat, "learn", {"confirm": True, "model": bad})
            raise AssertionError(f"baseline model={bad!r} must fail")
        except ValueError:
            pass
    for bad in (True, False, None, 123, "bad-anchor"):
        try:
            management._baseline_args(chat, "learn", {"confirm": True, "model": "m-good", "anchors": bad})
            raise AssertionError(f"baseline anchors={bad!r} must fail")
        except ValueError:
            pass
    for bad in (True, False, None, 123):
        try:
            management._baseline_args(chat, "activate", {"confirm": True, "id": "b1", "selector": bad})
            raise AssertionError(f"baseline selector={bad!r} must fail")
        except ValueError:
            pass
    assert management._baseline_args(chat, "learn", {"confirm": True}) == (
        "approvals", ["baseline", "learn", "--model=m-good", "--anchors=both", "--session", "n1"]
    )

    # 4. _rsi_args profile validation (reject unknown/ACP), strict str, and bool user-dir guard.
    for op in ("eval", "optimize"):
        base = {"confirm": True, "live": True, **({"id": "t1"} if op == "optimize" else {})}
        for bad_prof in ("unknown-prof", "ExternalAcp", "/agents/acp.yaml"):
            try:
                management._rsi_args(chat, op, {**base, "profile": bad_prof})
                raise AssertionError(f"rsi {op} profile={bad_prof!r} must fail")
            except ValueError:
                pass
        # Native profile accepted by name or source_path.
        assert "--profile=Code" in management._rsi_args(chat, op, {**base, "profile": "Code"})[1]
        assert "--profile=/agents/code.yaml" in management._rsi_args(chat, op, {**base, "profile": "/agents/code.yaml"})[1]
        # Non-str options rejected (including bool/None).
        for key, bad_val in (("agent", False), ("profile", True), ("timeout", None), ("model", 123)):
            try:
                management._rsi_args(chat, op, {**base, key: bad_val})
                raise AssertionError(f"rsi {op} {key}={bad_val!r} must fail")
            except ValueError:
                pass

    # bool user-dir must NEVER emit --user-dir=True or --user-dir=False.
    for bad_ud in (True, False, None, 123):
        try:
            management._rsi_args(chat, "install", {"confirm": True, "id": "t1", "user-dir": bad_ud})
            raise AssertionError(f"install user-dir={bad_ud!r} must fail")
        except ValueError:
            pass
    mod_name, install_args = management._rsi_args(chat, "install", {"confirm": True, "id": "t1", "user-dir": "/tmp/u"})
    assert mod_name == "rsi" and "--user-dir=/tmp/u" in install_args and "--user" in install_args

    # 5. error_text and safe scrub secrets without leaking KEEP sentinel.
    KEEP = management.KEEP
    msg = management.error_text(RuntimeError("bad sk-1234567890abcdef https://u:pw@host/p " + KEEP))
    assert KEEP not in msg and "sk-1234567890abcdef" not in msg and "u:pw" not in msg and "[REDACTED]" in msg, msg
    cleaned = management.safe({"api_key": "secret", "text": "tok sk-1234567890abcdef " + KEEP, "url": "https://a:b@h/x"})
    dumped = json.dumps(cleaned)
    assert KEEP not in dumped and "secret" not in dumped and "sk-1234567890abcdef" not in dumped and "a:b" not in dumped

    # 6. Bounded stdout/stderr reading in admin() without deadlock or OOM.
    orig_run_admin = management.RUN_ADMIN
    orig_out_lim = management.MAX_ADMIN_STDOUT_BYTES
    orig_err_lim = management.MAX_ADMIN_STDERR_BYTES
    try:
        management.MAX_ADMIN_STDOUT_BYTES = 4096
        management.MAX_ADMIN_STDERR_BYTES = 1024
        management.RUN_ADMIN = "import sys; sys.stdin.read(); sys.stdout.write('A' * 300000 + 'TAIL_END'); sys.stderr.write('E' * 50000)"
        res = await management.admin(tempfile.gettempdir(), "rsi", ["list"], timeout=15)
        assert isinstance(res, str) and len(res) <= 4096 and res.endswith("TAIL_END"), (len(res), res[-20:])

        management.RUN_ADMIN = "import sys; sys.stdin.read(); sys.stderr.write('X' * 50000 + 'ERR_TAIL sk-1234567890abcdef'); raise SystemExit(2)"
        try:
            await management.admin(tempfile.gettempdir(), "rsi", ["list"], timeout=15)
            raise AssertionError("non-zero exit must raise ValueError")
        except ValueError as exc:
            s = str(exc)
            assert "ERR_TAIL" in s and "sk-1234567890abcdef" not in s and KEEP not in s and len(s) <= 850, s
    finally:
        management.RUN_ADMIN = orig_run_admin
        management.MAX_ADMIN_STDOUT_BYTES = orig_out_lim
        management.MAX_ADMIN_STDERR_BYTES = orig_err_lim

    # 7. Shielded stop_process_tree + Windows taskkill timeout.
    wait_started = asyncio.Event()
    wait_release = asyncio.Event()
    proc_killed = False
    proc_waited = False

    class FakeProc:
        def __init__(self):
            self.pid = 0
            self.returncode = None
        def kill(self):
            nonlocal proc_killed
            proc_killed = True
        async def wait(self):
            nonlocal proc_waited
            wait_started.set()
            await wait_release.wait()
            self.returncode = -9
            proc_waited = True

    fp = FakeProc()
    stop_task = asyncio.create_task(management.stop_process_tree(fp))
    await wait_started.wait()
    stop_task.cancel()
    await asyncio.sleep(0.02)
    wait_release.set()
    try:
        await stop_task
        raise AssertionError("cancelled stop_process_tree should re-raise CancelledError after cleanup")
    except asyncio.CancelledError:
        pass
    assert proc_killed and proc_waited

    # Simulate Windows taskkill timeout.
    orig_os_name = management.os.name
    orig_create = management.asyncio.create_subprocess_exec
    orig_tk_timeout = management.TASKKILL_TIMEOUT
    killer_killed = False
    win_proc_killed = False
    class HangKiller:
        def __init__(self):
            self.killed_evt = asyncio.Event()
        def kill(self):
            nonlocal killer_killed
            killer_killed = True
            self.killed_evt.set()
        async def wait(self):
            await self.killed_evt.wait()
    class WinProc:
        pid = 4242
        returncode = None
        def kill(self):
            nonlocal win_proc_killed
            win_proc_killed = True
            self.returncode = 1
        async def wait(self):
            return 1
    try:
        management.os.name = "nt"
        management.TASKKILL_TIMEOUT = 0.04
        async def fake_exec(*a, **kw):
            return HangKiller()
        management.asyncio.create_subprocess_exec = fake_exec
        await management.stop_process_tree(WinProc())
        assert killer_killed and win_proc_killed
    finally:
        management.os.name = orig_os_name
        management.asyncio.create_subprocess_exec = orig_create
        management.TASKKILL_TIMEOUT = orig_tk_timeout

    # 8. foreground_or_job removes fast jobs from self.jobs.
    reload_saw_locked = False
    catalog_events = 0
    profile_events = 0
    cfg_lock = asyncio.Lock()

    async def reload_catalogs():
        nonlocal reload_saw_locked
        reload_saw_locked = cfg_lock.locked()

    def on_catalog():
        nonlocal catalog_events
        catalog_events += 1

    def on_profiles():
        nonlocal profile_events
        profile_events += 1

    mgmt_app = SimpleNamespace(
        config=SimpleNamespace(lock=cfg_lock),
        reload_catalogs=reload_catalogs,
        catalog_changed=on_catalog,
        profiles_changed=on_profiles,
        resolve_optional_chat=lambda req: asyncio.sleep(0, result=chat),
    )
    mgmt = management.Management(mgmt_app)
    assert isinstance(mgmt.previews, PreviewStore)
    management.FOREGROUND_WAIT = 0.2
    async def fast_ok():
        return {"fast": True}
    assert await mgmt.foreground_or_job(chat, "rsi", "eval", fast_ok()) == {"fast": True}
    assert len(mgmt.jobs) == 0, mgmt.jobs

    async def fast_fail():
        raise ValueError("boom")
    try:
        await mgmt.foreground_or_job(chat, "rsi", "eval", fast_fail())
        raise AssertionError("fast_fail must raise")
    except ValueError:
        pass
    assert len(mgmt.jobs) == 0

    # Slow job stays tracked until cancelled.
    slow_gate = asyncio.Event()
    async def slow_job():
        await slow_gate.wait()
        return {"done": True}
    management.FOREGROUND_WAIT = 0.03
    bg = await mgmt.foreground_or_job(chat, "rsi", "eval", slow_job())
    assert bg["background"] is True and bg["job"] in mgmt.jobs
    await mgmt.command("cancel", {"job": bg["job"]})

    # 9. plugin() confirm acquires app.config.lock before reload_catalogs & calls profiles_changed; PreviewStore rejects unhashable handles.
    for bad_handle in (["unhashable"], {"k": 1}):
        try:
            await mgmt.plugin(chat, {"handle": bad_handle, "confirm": True})
            raise AssertionError("unhashable handle must raise ValueError")
        except ValueError:
            pass
    prev = Preview(
        handle="h-1",
        digest="d-1",
        purpose="install",
        cwd=Path(chat.cwd),
        expires=time.monotonic() + 60,
        payload={"ok": True},
        confirm_fn=lambda cfg: asyncio.sleep(0, result={"installed": True}),
    )
    mgmt.previews.put("h-1", (chat.id, prev))
    confirmed = await mgmt.plugin(chat, {"handle": "h-1", "digest": "d-1", "confirm": True})
    assert confirmed["applied"] is True
    assert reload_saw_locked is True, "reload_catalogs must run under app.config.lock"
    assert catalog_events == 1 and profile_events == 1

    print(json.dumps({"ok": True}))

asyncio.run(main())
`)
  assert.equal(JSON.parse(out).ok, true)
})

test('migration.py: symlink/junction/NUL guard, cancellation status, and bounded PreviewStore', () => {
  const out = runPython(`
${CHRYS_STUBS}
import asyncio, json, os, tempfile, time
from pathlib import Path
from types import SimpleNamespace

install_chrys_stubs()
import migration
from helpers import PreviewStore

async def main():
    base = Path(tempfile.mkdtemp(prefix="dsh-r2-mig-")).resolve()
    real_dir = base / "real"
    real_dir.mkdir()
    target_dir = base / "target"
    target_dir.mkdir()
    link_dir = base / "link"
    os.symlink(target_dir, link_dir)

    # 1. path_for rejects NUL, direct symlink, parent symlink, and junctions.
    try:
        migration.path_for(str(real_dir) + "\\x00evil")
        raise AssertionError("NUL byte must be rejected")
    except ValueError:
        pass

    try:
        migration.path_for(str(link_dir))
        raise AssertionError("direct symlink must be rejected")
    except ValueError:
        pass

    try:
        migration.path_for(str(link_dir / "nested" / "not-yet-created"))
        raise AssertionError("parent symlink must be rejected")
    except ValueError:
        pass

    # Mock junction detection.
    orig_is_link = migration._is_link
    try:
        migration._is_link = lambda p: p == real_dir
        try:
            migration.path_for(str(real_dir / "child"))
            raise AssertionError("junction parent must be rejected")
        except ValueError:
            pass
    finally:
        migration._is_link = orig_is_link

    # Normal real path and non-existent child under real dir pass.
    assert migration.path_for(str(real_dir)) == real_dir
    assert migration.path_for(str(real_dir / "future")) == real_dir / "future"

    # 2. Bounded PreviewStore (maxsize=16, ttl=600.0) & unhashable key handling.
    app = SimpleNamespace(
        store=SimpleNamespace(sessions_root=base / "root"),
        refresh=lambda: asyncio.sleep(0),
    )
    mig = migration.Migration(app)
    assert isinstance(mig.plans, PreviewStore)
    assert mig.plans.maxsize == 16 and mig.plans.ttl == 600.0

    dst_dir = base / "dst"
    def fake_plan_for(s, d):
        return SimpleNamespace(source_dir=Path(s), destination_dir=Path(d), items=[], rejected=[])
    migration.plan_for = fake_plan_for

    keys = []
    for _ in range(18):
        res = await mig.command({"action": "preview", "source": str(real_dir), "destination": str(dst_dir)})
        keys.append(res["key"])
    assert len(mig.plans) == 16
    assert mig.plans.get(keys[0]) is None and mig.plans.get(keys[1]) is None
    assert mig.plans.get(keys[-1]) is not None

    for bad_key in ({"a": 1}, ["x"], 123, None, keys[0]):
        try:
            await mig.command({"action": "copy", "confirm": True, "key": bad_key})
            raise AssertionError(f"bad key {bad_key!r} must raise ValueError")
        except ValueError as exc:
            assert "过期" in str(exc)

    # Expired plan rejected via PreviewStore TTL.
    mig.plans.ttl = 0.01
    exp_key = (await mig.command({"action": "preview", "source": str(real_dir), "destination": str(dst_dir)}))["key"]
    time.sleep(0.03)
    try:
        await mig.command({"action": "copy", "confirm": True, "key": exp_key})
        raise AssertionError("expired key must fail")
    except ValueError as exc:
        assert "过期" in str(exc)
    mig.plans.ttl = 600.0

    # 3. CancelledError marks status["error"] = "迁移已取消", running = False, and re-raises.
    copy_key = (await mig.command({"action": "preview", "source": str(real_dir), "destination": str(dst_dir)}))["key"]
    started = asyncio.Event()
    never = asyncio.Event()
    orig_to_thread = migration.asyncio.to_thread
    async def blocking_to_thread(fn, *a, **kw):
        started.set()
        await never.wait()
    migration.asyncio.to_thread = blocking_to_thread
    try:
        st = await mig.command({"action": "copy", "confirm": True, "key": copy_key})
        assert st["running"] is True
        await started.wait()
        mig.task.cancel()
        try:
            await mig.task
            raise AssertionError("CancelledError must be re-raised")
        except asyncio.CancelledError:
            pass
        assert mig.status["error"] == "迁移已取消", mig.status
        assert mig.status["running"] is False, mig.status
    finally:
        migration.asyncio.to_thread = orig_to_thread
        import shutil
        shutil.rmtree(base, ignore_errors=True)

    print(json.dumps({"ok": True}))

asyncio.run(main())
`)
  assert.equal(JSON.parse(out).ok, true)
})

test('static invariants: chrys import baseline (183/265) and function length <= 65 lines', () => {
  const out = runPython(`
import ast, json, pathlib

owned = {"flows.py": (18, 25), "management.py": (4, 6), "migration.py": (1, 2)}
total_stmts = 0
total_names = 0
too_long = []

for p in sorted(pathlib.Path("backend").glob("*.py")):
    tree = ast.parse(p.read_text(encoding="utf-8"))
    stmts = sum(1 for n in ast.walk(tree) if isinstance(n, ast.ImportFrom) and (n.module or "").startswith("chrys"))
    names = sum(len(n.names) for n in ast.walk(tree) if isinstance(n, ast.ImportFrom) and (n.module or "").startswith("chrys"))
    total_stmts += stmts
    total_names += names
    if p.name in owned:
        assert (stmts, names) == owned[p.name], (p.name, stmts, names, owned[p.name])
        for n in ast.walk(tree):
            if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)):
                length = (n.end_lineno or n.lineno) - n.lineno + 1
                if length > 65:
                    too_long.append((p.name, n.name, length))

assert total_stmts == 183, total_stmts
assert total_names == 265, total_names
assert too_long == [], too_long
print(json.dumps({"ok": True, "stmts": total_stmts, "names": total_names}))
`)
  assert.equal(JSON.parse(out).ok, true)
})
