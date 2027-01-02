import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const BACKEND = join(ROOT, 'backend')
const VENV_PYTHON = '/home/augists/Downloads/zs/dsh-icode/.local/test-env/icode-venv/bin/python'
const PYTHON =
  process.env.DSH_ICODE_PYTHON
  || (existsSync(VENV_PYTHON) ? VENV_PYTHON : (process.platform === 'win32' ? 'python' : 'python3'))

async function runPython(code, env = {}) {
  const prologue = [
    'import sys',
    `sys.path.insert(0, ${JSON.stringify(BACKEND)})`,
    `sys.path.insert(0, ${JSON.stringify(ROOT)})`,
    '',
  ].join('\n')
  const { stdout } = await execFileAsync(PYTHON, ['-I', '-B', '-X', 'utf8', '-c', prologue + code], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  })
  return stdout
}

async function withTempDir(prefix, fn) {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  try {
    return await fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('Backend & Scripts Audit Regressions', { concurrency: true }, () => {

test('Audit #1: bridge/recordSync persists syncedDshMsgIds (and syncedMsgIds alias), keeps contextHandoffs monotonic, survives restart, and avoids double-increment with bridge/turn', async () => {
  await withTempDir('dsh-audit-1-', async dir => {
    const out = await runPython(`
import asyncio, json, pathlib, types
from backend.native_bridge import NativeBridge, _TurnState
from backend.workspaces import Workspaces

async def main():
    root = pathlib.Path(${JSON.stringify(dir)})
    store = types.SimpleNamespace(sessions_root=root / "sessions")

    def make_bridge():
        ws = Workspaces(store, {}, lambda *a, **k: None)
        app = types.SimpleNamespace(
            spaces=ws,
            chats={},
            models={},
            agents={},
            default_model="m1",
            default_agent="Code",
            new_chat_mode="manual",
            save_history=False,
            streams={},
            ops=set(),
            debug=lambda *a: None,
            stream_hub=types.SimpleNamespace(emit_event=lambda *a, **k: None),
            send=lambda **k: None,
        )
        return app, NativeBridge(app)

    app1, bridge1 = make_bridge()

    # 1. Accepts syncedDshMsgIds + legacy syncedMsgIds alias + explicit contextHandoffs
    r1 = await bridge1.command("recordSync", {
        "sessionId": "sess-sync-1",
        "syncedDshMsgIds": ["m1", "m2"],
        "syncedMsgIds": ["m2", "m3"],
        "contextHandoffs": 2,
    })
    assert r1["ok"] is True
    assert r1["syncedCount"] == 3, r1
    assert r1["contextHandoffs"] == 2, r1

    # 2. Monotonic contextHandoffs: lower value must not regress count
    r2 = await bridge1.command("recordSync", {
        "sessionId": "sess-sync-1",
        "syncedDshMsgIds": ["m3", "m4"],
        "contextHandoffs": 1,
    })
    assert r2["syncedCount"] == 4, r2
    assert r2["contextHandoffs"] == 2, r2

    # 3. Verify persisted view.json survives a full restart (new Workspaces + NativeBridge)
    view_data = json.loads(app1.spaces.path.read_text(encoding="utf-8"))
    binding = view_data["dshBindings"]["sess-sync-1"]
    assert binding["syncedDshMsgIds"] == ["m1", "m2", "m3", "m4"], binding
    assert binding["contextHandoffs"] == 2, binding

    app2, bridge2 = make_bridge()
    snap = await bridge2.command("engines", {})
    restarted = snap["bindings"]["sess-sync-1"]
    assert restarted["syncedDshMsgIds"] == ["m1", "m2", "m3", "m4"], restarted
    assert restarted["contextHandoffs"] == 2, restarted

    # 4. No double-increment when bridge/turn credits handoff and bridge/recordSync also runs
    fake_host = types.SimpleNamespace(iter_turn_events=lambda msg: iter(()))
    fake_chat = types.SimpleNamespace(id="sess-sync-1", native_id="nat-1", cwd=str(root), host=fake_host)
    state = _TurnState(
        stream_id="st-1",
        delegate=None,
        emit=lambda _p: None,
        chat=fake_chat,
        handoff_target=3,
    )
    bridge2._turn_states["sess-sync-1"] = state
    bridge2._open_turn_event_stream(state, {"prompt": "hi"}, "handoff\\n\\nhi", None)
    assert state.handoff_credited is True
    assert bridge2.store.get("sess-sync-1")["contextHandoffs"] == 3

    # Follow-up recordSync with incrementHandoff=True during the same turn must NOT double-increment
    r3 = await bridge2.command("recordSync", {
        "sessionId": "sess-sync-1",
        "syncedDshMsgIds": ["m5"],
        "incrementHandoff": True,
    })
    assert r3["contextHandoffs"] == 3, r3
    assert r3["syncedCount"] == 5, r3
    assert state.handoff_credited is False

    # A subsequent standalone incrementHandoff=True increments normally
    r4 = await bridge2.command("recordSync", {
        "sessionId": "sess-sync-1",
        "incrementHandoff": True,
    })
    assert r4["contextHandoffs"] == 4, r4

    print(json.dumps({"ok": True}))

asyncio.run(main())
`)
    assert.equal(JSON.parse(out).ok, true)
  })
})

test('Audit #2: backend/configuration.py enforces { updates, revision, confirm: true } and toggles sandbox enabled/backend with valid revision', async () => {
  await withTempDir('dsh-audit-2-', async dir => {
    const env = {
      HOME: dir,
      USERPROFILE: dir,
      XDG_CONFIG_HOME: join(dir, '.config'),
      XDG_DATA_HOME: join(dir, '.local', 'share'),
      XDG_STATE_HOME: join(dir, '.local', 'state'),
      XDG_CACHE_HOME: join(dir, '.cache'),
    }
    const out = await runPython(`
import json, pathlib
from chrys.orchestration.startup import bootstrap_runtime
import backend.configuration as configuration

root = pathlib.Path(${JSON.stringify(dir)}).resolve()
workdir = root / "work"
workdir.mkdir(parents=True, exist_ok=True)
bootstrap_runtime(setup_telemetry=False)

settings_file = configuration.user_settings_path().resolve()
assert settings_file.is_relative_to(root), f"Refusing to touch non-isolated settings path: {settings_file}"

info = configuration.settings_info(str(workdir))
assert pathlib.Path(info["path"]).resolve() == settings_file
rev = info["revision"]
by_key = {f["key"]: f for f in info["fields"]}
assert "sandbox.enabled" in by_key, list(by_key)
assert "sandbox.backend" in by_key, list(by_key)

# 1. Rejects missing confirm: true
for bad_confirm in ({}, {"confirm": False}, {"confirm": "yes"}):
    try:
        configuration.write_settings({"updates": {"sandbox.enabled": True}, "revision": rev, **bad_confirm})
        raise AssertionError(f"Expected confirm failure for {bad_confirm}")
    except ValueError:
        pass

# 2. Rejects missing or stale revision
for bad_rev in (None, "stale-revision"):
    try:
        req = {"updates": {"sandbox.enabled": True}, "confirm": True}
        if bad_rev is not None:
            req["revision"] = bad_rev
        configuration.write_settings(req)
        raise AssertionError(f"Expected revision failure for {bad_rev}")
    except ValueError:
        pass

# 3. Rejects invalid setting key
try:
    configuration.write_settings({
        "updates": {"sandbox.nonexistent_field": True},
        "revision": rev,
        "confirm": True,
    })
    raise AssertionError("Expected invalid key rejection")
except ValueError:
    pass

# 4. Succeeds with valid revision + confirm: true toggling sandbox.enabled and sandbox.backend
cur_enabled = bool(by_key["sandbox.enabled"]["value"])
next_enabled = not cur_enabled
backend_choices = list(by_key["sandbox.backend"]["choices"] or [])
cur_backend = by_key["sandbox.backend"]["value"]
next_backend = next((c for c in backend_choices if c != cur_backend), cur_backend)

updates = {"sandbox.enabled": next_enabled}
if next_backend is not None:
    updates["sandbox.backend"] = next_backend

res = configuration.write_settings({
    "updates": updates,
    "revision": rev,
    "confirm": True,
})
assert "sandbox.enabled" in res["written"], res
if next_backend is not None:
    assert "sandbox.backend" in res["written"], res
assert settings_file.is_file()

# Read back via settings_info: values and revision both reflect the persisted toggle
after = configuration.settings_info(str(workdir))
after_by_key = {f["key"]: f for f in after["fields"]}
assert after["revision"] != rev
assert after_by_key["sandbox.enabled"]["value"] is next_enabled, after_by_key["sandbox.enabled"]
if next_backend is not None:
    assert after_by_key["sandbox.backend"]["value"] == next_backend, after_by_key["sandbox.backend"]

# Old revision must now be rejected
try:
    configuration.write_settings({
        "updates": {"sandbox.enabled": cur_enabled},
        "revision": rev,
        "confirm": True,
    })
    raise AssertionError("Stale revision should be rejected after write")
except ValueError:
    pass

print(json.dumps({"ok": True}))
`, env)
    assert.equal(JSON.parse(out).ok, true)
  })
})

test('Audit #3: sessionId traversal protection rejects malicious IDs in bridge/bind, _require_session_id, ensure_chat, and Attachments', async () => {
  await withTempDir('dsh-audit-3-', async dir => {
    const out = await runPython(`
import asyncio, json, os, pathlib, types
from backend.media import Attachments
from backend.native_bridge import NativeBridge, _require_session_id

async def main():
    root = pathlib.Path(${JSON.stringify(dir)})
    app = types.SimpleNamespace(
        spaces=types.SimpleNamespace(state={}, mapping={}, aliases={}, native={}, entries={}, snapshot={}, save=lambda: None),
        chats={},
        models={},
        agents={},
        default_model="m1",
        default_agent="Code",
        new_chat_mode="manual",
        debug=lambda *a: None,
    )
    bridge = NativeBridge(app)

    bad_ids = [
        "../evil",
        "..",
        ".",
        "a/b",
        "a\\\\b",
        "bad\\x00id",
        "foo/../bar",
        "nested..dots",
        "",
        "   ",
        "has space",
        123,
    ]
    for bad in bad_ids:
        for label, fn in (
            ("_require_session_id", lambda b=bad: _require_session_id({"sessionId": b})),
            ("Attachments", lambda b=bad: Attachments(root, b)),
        ):
            try:
                fn()
                raise AssertionError(f"{label} accepted bad sessionId: {bad!r}")
            except ValueError:
                pass
        for label, coro in (
            ("ensure_chat", bridge.ensure_chat(bad)),
            ("bridge/bind", bridge.command("bind", {"sessionId": bad})),
        ):
            try:
                await coro
                raise AssertionError(f"{label} accepted bad sessionId: {bad!r}")
            except ValueError:
                pass

    # Symlink escaping uploads/ must also be rejected by Attachments
    uploads = root / "uploads"
    outside = root / "outside"
    uploads.mkdir(parents=True, exist_ok=True)
    outside.mkdir(parents=True, exist_ok=True)
    os.symlink(outside, uploads / "symlink-escape")
    try:
        Attachments(root, "symlink-escape")
        raise AssertionError("Attachments accepted symlink escaping uploads/")
    except ValueError:
        pass

    # Valid sessionId succeeds and stays under uploads/
    att = Attachments(root, "valid_session-01.ok")
    assert att.root.resolve().is_relative_to(uploads.resolve())
    assert _require_session_id({"sessionId": "valid_session-01.ok"}) == "valid_session-01.ok"
    print(json.dumps({"ok": True}))

asyncio.run(main())
`)
    assert.equal(JSON.parse(out).ok, true)
  })
})

test('Audit #4: start.cmd uses strict CRLF line endings and has no node_modules\\ws or npm.cmd ci references', () => {
  const raw = readFileSync(join(ROOT, 'start.cmd'), 'utf8')
  assert.ok(raw.includes('\r\n'), 'start.cmd must use CRLF (\\r\\n) line endings')
  const stripped = raw.replaceAll('\r\n', '')
  assert.equal(stripped.includes('\n'), false, 'start.cmd must not contain bare LF line endings')
  assert.equal(stripped.includes('\r'), false, 'start.cmd must not contain bare CR line endings')
  assert.doesNotMatch(raw, /node_modules\\ws/i, 'start.cmd must not reference node_modules\\ws')
  assert.doesNotMatch(raw, /npm\.cmd\s+ci/i, 'start.cmd must not invoke npm.cmd ci')
  assert.doesNotMatch(raw, /npm\.cmd\s+install/i, 'start.cmd must not invoke npm.cmd install')
  assert.match(raw, /node\s+scripts\\start\.js\s+%\*/i, 'start.cmd must launch scripts\\start.js')
})

test('Audit #8: bridge/unbind cancels & awaits in-flight turn tasks under _bind_lock and _cleanup_turn guards persistence by chat identity', async () => {
  await withTempDir('dsh-audit-8-', async dir => {
    const out = await runPython(`
import asyncio, json, pathlib, types
from backend.native_bridge import NativeBridge, _TurnState
from backend.tools_bridge import ToolBridge
from backend.workspaces import Workspaces

async def main():
    root = pathlib.Path(${JSON.stringify(dir)})
    ws = Workspaces(types.SimpleNamespace(sessions_root=root / "sessions"), {}, lambda *a, **k: None)
    tools = ToolBridge(lambda **k: None)
    shutdown_called = []

    class FakeChat:
        def __init__(self, sid, native_id="nat-8"):
            self.id = sid
            self.native_id = native_id
            self.cwd = str(root)
            self.model = "m1"
            self.preset = "Code"
            self.mode = "manual"
            self.custom_title = ""
            self.running = True
            self.stopping = False
            self.interaction_delegate = None
            self.current_turn = True
            self.foreground_shells = set()
            self.sleeps = {}
            self.paused = {}
            self.pause_ids = {}
            self.injections = {}
            self.wait_id = "w1"
            self.updated = 0
            self.loaded = True
            self.pending = {}
            self.lock = asyncio.Lock()
        def clear_questions(self, turn_only=False):
            self.pending.clear()
        async def shutdown(self):
            shutdown_called.append(self.id)

    app = types.SimpleNamespace(
        spaces=ws,
        chats={},
        tools=tools,
        streams={},
        ops=set(),
        debug=lambda *a: None,
        send=lambda **k: None,
        publish=lambda *a, **k: None,
        stream_hub=types.SimpleNamespace(emit_event=lambda *a, **k: None),
    )
    bridge = NativeBridge(app)
    sid = "sess-unbind"
    chat = FakeChat(sid)
    app.chats[sid] = chat
    ws.mapping[sid] = "w1"
    ws.tool_filters[sid] = ["tool_a"]
    ws.aliases["nat-8"] = sid
    bridge.store.persist(chat)

    # Start a pending ToolBridge call and an in-flight turn task
    pending_tool = asyncio.create_task(tools.call("demo_tool", {}, session_id=sid))
    await asyncio.sleep(0)

    cancelled_inside_turn = False
    async def fake_turn():
        nonlocal cancelled_inside_turn
        try:
            await asyncio.sleep(60)
        except asyncio.CancelledError:
            cancelled_inside_turn = True
            # Verify _bind_lock is held while unbind cancels & awaits this task
            assert bridge._bind_lock.locked()
            raise

    turn_task = asyncio.create_task(fake_turn())
    bridge._turn_tasks[sid] = turn_task
    await asyncio.sleep(0)

    res = await bridge.command("unbind", {"sessionId": sid})
    assert res == {"ok": True, "removed": True, "sessionId": sid}
    assert turn_task.done() and cancelled_inside_turn is True
    assert chat.stopping is True
    assert shutdown_called == [sid]
    assert sid not in app.chats
    assert sid not in bridge.bindings
    assert sid not in ws.mapping
    assert sid not in ws.tool_filters
    assert "nat-8" not in ws.aliases

    # ToolBridge pending call must have been aborted by cancel_for_session
    tool_aborted = False
    try:
        await pending_tool
    except RuntimeError as exc:
        tool_aborted = "unbound" in str(exc).lower()
    assert tool_aborted, "Expected pending tool call to fail with Session unbound"

    # _cleanup_turn must NOT re-persist a chat that was unbound or replaced
    stale_state = _TurnState(stream_id="st-stale", delegate=object(), emit=lambda _p: None, chat=chat, marked_running=True)
    bridge._cleanup_turn(stale_state)
    assert sid not in bridge.bindings, "Unbound chat must not be re-persisted by _cleanup_turn"

    # Replacement chat instance: stale chat cleanup must not overwrite live chat's binding
    replacement = FakeChat(sid, native_id="nat-new")
    replacement.model = "m-new"
    app.chats[sid] = replacement
    bridge.store.persist(replacement)
    stale_state2 = _TurnState(stream_id="st-stale2", delegate=object(), emit=lambda _p: None, chat=chat, marked_running=True)
    bridge._cleanup_turn(stale_state2)
    assert bridge.store.get(sid)["nativeId"] == "nat-new"
    assert bridge.store.get(sid)["model"] == "m-new"

    # Active chat cleanup DOES persist when app.chats.get(chat.id) is chat
    replacement.model = "m-updated"
    live_state = _TurnState(stream_id="st-live", delegate=object(), emit=lambda _p: None, chat=replacement, marked_running=True)
    bridge._cleanup_turn(live_state)
    assert bridge.store.get(sid)["model"] == "m-updated"

    print(json.dumps({"ok": True}))

asyncio.run(main())
`)
    assert.equal(JSON.parse(out).ok, true)
  })
})

test('Audit #9: Mode-1 chat.selected_tools respects session and __global__ filters and routes.py validates list[str]', async () => {
  await withTempDir('dsh-audit-9-', async dir => {
    const out = await runPython(`
import asyncio, json, pathlib, types
from backend.main import Backend
from backend.routes import build_router
from backend.rpc import RpcContext
from backend.sessions import SessionActions
from backend.workspaces import Workspaces

async def main():
    root = pathlib.Path(${JSON.stringify(dir)})
    ws = Workspaces(types.SimpleNamespace(sessions_root=root / "sessions"), {}, lambda *a, **k: None)
    router = build_router()
    tools = [
        {"name": "tool_a", "description": "A"},
        {"name": "tool_b", "description": "B"},
        {"name": "tool_c", "description": "C"},
    ]

    class FakeChat(SessionActions):
        def __init__(self, app, sid):
            self.app = app
            self.id = sid
            self.running = False
            self.queue = []
            self.child_tools = set()
            self.lock = asyncio.Lock()

    app = types.SimpleNamespace(
        spaces=ws,
        chats={},
        resolve_chat=None,
    )
    async def resolve_chat(sid):
        if sid in app.chats:
            return app.chats[sid]
        raise ValueError("missing")
    app.resolve_chat = resolve_chat

    # 1. routes.py _global_tools_view rejects non-list / non-str main & children
    for bad_req in (
        {"save": True, "confirm": True, "main": "tool_a"},
        {"save": True, "confirm": True, "main": [123]},
        {"save": True, "confirm": True, "main": ["tool_a"], "children": "tool_a"},
        {"save": True, "confirm": True, "main": ["tool_a"], "children": [42]},
    ):
        try:
            await router.dispatch_command(
                RpcContext(app, "session/tools", bad_req, bad_req, tools),
                lambda: None,
            )
            raise AssertionError(f"Expected validation failure for {bad_req}")
        except ValueError:
            pass

    # 2. Save __global__ filter via session/tools without sessionId
    saved_global = await router.dispatch_command(
        RpcContext(app, "session/tools", {}, {"save": True, "confirm": True, "main": ["tool_a", "tool_b"], "children": []}, tools),
        lambda: None,
    )
    assert ws.tool_filters["__global__"] == ["tool_a", "tool_b"]
    assert saved_global["all"] is False
    assert [i["key"] for i in saved_global["items"] if i["main"]] == ["tool_a", "tool_b"]

    # 3. Chat without per-session override falls back to __global__
    c1 = FakeChat(app, "sess-1")
    app.chats["sess-1"] = c1
    assert [t["name"] for t in c1.selected_tools(tools)] == ["tool_a", "tool_b"]

    # 4. Per-session filter overrides __global__
    ws.tool_filters["sess-1"] = ["tool_c"]
    assert [t["name"] for t in c1.selected_tools(tools)] == ["tool_c"]

    # 5. Saving all=True on session while __global__ is restricted stores full list instead of falling back to __global__
    res_all = c1.tool_policy({"save": True, "confirm": True, "all": True, "children": []}, tools)
    assert res_all["all"] is True
    assert [t["name"] for t in c1.selected_tools(tools)] == ["tool_a", "tool_b", "tool_c"]

    # 6. Fallback ephemeral chat from Backend.resolve_optional_chat also honors __global__ fallback
    fake_backend = types.SimpleNamespace(
        chats={},
        native_bridge=None,
        spaces=ws,
        settings=None,
        new_chat_mode="manual",
        default_agent="Code",
        default_model="m1",
    )
    fallback_chat = await Backend.resolve_optional_chat(fake_backend, {"sessionId": "unbound-sess"})
    assert [t["name"] for t in fallback_chat.selected_tools(tools)] == ["tool_a", "tool_b"]

    # 7. NativeBridge._setup_turn source actually routes dshTools through chat.selected_tools
    import inspect, backend.native_bridge as nb
    setup_src = inspect.getsource(nb.NativeBridge._setup_turn)
    assert "chat.selected_tools(" in setup_src

    print(json.dumps({"ok": True}))

asyncio.run(main())
`)
    assert.equal(JSON.parse(out).ok, true)
  })
})

test('Audit #12: state reconciliation preserves live chats, clearing customTitle pops view.json, setCwd/setEngine validate before persisting, session/monitor skips disk history while running, and ToolBridge aborts on disconnect', async () => {
  await withTempDir('dsh-audit-12-', async dir => {
    const out = await runPython(`
import asyncio, datetime, json, pathlib, types
from backend.main import Backend
from backend.native_bridge import NativeBridge
from backend.routes import build_router
from backend.rpc import RpcContext
from backend.tools_bridge import ToolBridge
from backend.workspaces import Workspaces

async def main():
    root = pathlib.Path(${JSON.stringify(dir)})
    dir_a = root / "dir_a"
    dir_b = root / "dir_b"
    dir_a.mkdir()
    dir_b.mkdir()
    ws = Workspaces(types.SimpleNamespace(sessions_root=root / "sessions"), {}, lambda *a, **k: None)

    # ---- (a) _reconcile_session_meta restores model/agent/cwd/customTitle & does NOT overwrite live running chat ----
    fake_app = Backend.__new__(Backend)
    fake_app.spaces = ws
    fake_app.chats = {}
    fake_app.models = {"m1": types.SimpleNamespace(id="m1"), "m2": types.SimpleNamespace(id="m2")}
    fake_app.agents = {"Code": types.SimpleNamespace(name="Code"), "Plan": types.SimpleNamespace(name="Plan")}
    fake_app.default_model = "m1"
    fake_app.default_agent = "Code"
    fake_app.settings = types.SimpleNamespace(default_approval_mode="manual")
    fake_app.debug = lambda *a: None
    fake_app.publish = lambda *a, **k: None
    fake_app.stream_hub = types.SimpleNamespace(
        has_subscriber=lambda *a, **k: False,
        emit_event=lambda *a, **k: None,
    )
    fake_app.tools = ToolBridge(lambda **k: None)
    fake_app.ops = set()
    fake_app.streams = {}
    fake_app.send = lambda **k: None
    fake_app.native_bridge = NativeBridge(fake_app)

    ws.aliases["nat-restore"] = "dsh-restore"
    ws.state["dshBindings"] = {
        "dsh-restore": {
            "nativeId": "nat-restore",
            "cwd": str(dir_b),
            "model": "icode/m2",
            "agent": "Plan",
            "mode": "auto",
            "customTitle": "Restored Title",
        },
    }
    now_dt = datetime.datetime.now(datetime.timezone.utc)
    meta_restore = types.SimpleNamespace(
        session_id="nat-restore",
        primary_cwd=str(dir_a),
        model_profile_id="m1",
        agent_profile="Code",
        custom_title="",
        generated_title="Gen",
        title="Raw",
        created_at=now_dt,
        updated_at=now_dt,
        workspace_id=None,
    )
    await fake_app._reconcile_session_meta(meta_restore, {})
    restored = fake_app.chats["dsh-restore"]
    assert restored.model == "m2", restored.model
    assert restored.preset == "Plan", restored.preset
    assert restored.cwd == str(dir_b), restored.cwd
    assert restored.mode == "auto", restored.mode
    assert restored.custom_title == "Restored Title", restored.custom_title

    # Live running chat must NOT be overwritten by _reconcile_session_meta
    restored.running = True
    restored.model = "m1"
    meta_newer = types.SimpleNamespace(**{**meta_restore.__dict__, "updated_at": now_dt + datetime.timedelta(seconds=30)})
    await fake_app._reconcile_session_meta(meta_newer, {"nat-restore": restored})
    assert fake_app.chats["dsh-restore"] is restored
    assert restored.model == "m1"
    restored.running = False

    # ---- (b) Clearing customTitle pops "customTitle" from view.json ----
    fake_app.native_bridge.store.persist(restored)
    assert "customTitle" in json.loads(ws.path.read_text(encoding="utf-8"))["dshBindings"]["dsh-restore"]
    fake_app.store = types.SimpleNamespace(
        update_session_titles=lambda *a, **k: asyncio.sleep(0, result=None),
    )
    await fake_app.native_bridge.command("setTitle", {"sessionId": "dsh-restore", "title": "", "custom": True})
    persisted_after_clear = json.loads(ws.path.read_text(encoding="utf-8"))["dshBindings"]["dsh-restore"]
    assert "customTitle" not in persisted_after_clear, persisted_after_clear

    # ---- (c) setCwd / setEngine validate before persisting ----
    before_cwd = fake_app.native_bridge.store.get("dsh-restore")["cwd"]
    try:
        await fake_app.native_bridge.command("setCwd", {"sessionId": "dsh-restore", "cwd": str(root / "does-not-exist")})
        raise AssertionError("setCwd accepted non-existent directory")
    except ValueError:
        pass
    assert fake_app.native_bridge.store.get("dsh-restore")["cwd"] == before_cwd

    restored.running = True
    try:
        await fake_app.native_bridge.command("setCwd", {"sessionId": "dsh-restore", "cwd": str(dir_a)})
        raise AssertionError("setCwd accepted running chat")
    except ValueError:
        pass
    assert fake_app.native_bridge.store.get("dsh-restore")["cwd"] == before_cwd

    for bad_engine_req in (
        {"sessionId": "dsh-restore", "engine": "invalid"},
        {"sessionId": "dsh-restore", "engine": "icode", "mode": "bogus-mode"},
        {"sessionId": "dsh-restore", "engine": "icode"},  # chat is running
    ):
        try:
            await fake_app.native_bridge.command("setEngine", bad_engine_req)
            raise AssertionError(f"setEngine accepted {bad_engine_req}")
        except ValueError:
            pass
    assert fake_app.native_bridge.store.get("dsh-restore").get("engine") is None
    restored.running = False

    # ---- (d) session/monitor skips disk history() while chat is running ----
    router = build_router()
    history_calls = []
    mon_chat = types.SimpleNamespace(
        id="mon-1",
        running=True,
        history=lambda: asyncio.sleep(0, result=history_calls.append("called")),
        monitor=lambda: {"status": "ok", "running": mon_chat.running},
    )
    mon_app = types.SimpleNamespace(chat=lambda sid: mon_chat)
    res_running = await router.dispatch_command(
        RpcContext(mon_app, "session/monitor", {}, {"sessionId": "mon-1"}, []),
        lambda: None,
    )
    assert res_running["running"] is True
    assert history_calls == [], "session/monitor must skip disk history() while running"

    mon_chat.running = False
    res_idle = await router.dispatch_command(
        RpcContext(mon_app, "session/monitor", {}, {"sessionId": "mon-1"}, []),
        lambda: None,
    )
    assert res_idle["running"] is False
    assert history_calls == ["called"], "session/monitor must call history() when idle"

    # ---- (e) ToolBridge aborts pending calls on stream disconnect without affecting other sessions ----
    call_s1 = asyncio.create_task(fake_app.tools.call("t1", {}, session_id="dsh-restore"))
    call_s2 = asyncio.create_task(fake_app.tools.call("t2", {}, session_id="other-session"))
    await asyncio.sleep(0)
    fake_app.native_bridge._stream_chats["st-disc"] = restored
    fake_app.native_bridge.on_stream_closed("st-disc")

    disconnected = False
    try:
        await call_s1
    except RuntimeError as exc:
        disconnected = "closed" in str(exc).lower()
    assert disconnected, "Pending tool call for disconnected stream must abort"
    assert not call_s2.done(), "Other session's pending tool call must remain active"
    fake_app.tools.close()
    try:
        await call_s2
    except RuntimeError:
        pass

    print(json.dumps({"ok": True}))

asyncio.run(main())
`)
    assert.equal(JSON.parse(out).ok, true)
  })
})

test('Audit #18: activity.follow_job, workspaces._lock_chats, and native_bridge outcome=None / selected=None / single icode/bridge-state', async () => {
  await withTempDir('dsh-audit-18-', async dir => {
    const out = await runPython(`
import asyncio, json, pathlib, types
from backend.activity import follow_job
from backend.native_bridge import NativeBridge, _TurnState, _normalize_bridge_answers
from backend.workspaces import Workspaces
import backend.workspaces as workspaces_mod

async def main():
    root = pathlib.Path(${JSON.stringify(dir)})

    # ---- (a) activity.follow_job handles from=None / negative from, normal end, and no duplicate end on error ----
    log_file = root / "job.log"
    log_file.write_bytes(b"hello world\\n")
    job = types.SimpleNamespace(
        id="j1",
        running=False,
        stopped_by="",
        exit_code=0,
        log_path=str(log_file),
        command="echo hi",
        reason="",
        started_at=1.0,
        ended_at=2.0,
    )
    sent = []
    app_job = types.SimpleNamespace(
        streams={"st-ok": True, "st-err": True},
        send=lambda **m: sent.append(m),
    )
    chat_job = types.SimpleNamespace(id="c1", jobs={"j1": job})
    await follow_job(app_job, "st-ok", chat_job, {"jobId": "j1", "from": None})
    ok_msgs = [m for m in sent if m["id"] == "st-ok"]
    assert ok_msgs[0]["value"]["type"] == "opened" and ok_msgs[0]["value"]["from"] == 0
    assert any(m.get("value", {}).get("type") == "output" and "hello world" in m["value"]["chunks"][0]["text"] for m in ok_msgs)
    assert [m["kind"] for m in ok_msgs].count("end") == 1
    assert "st-ok" not in app_job.streams

    # Negative from clamps to 0
    sent.clear()
    app_job.streams["st-neg"] = True
    await follow_job(app_job, "st-neg", chat_job, {"jobId": "j1", "from": -50})
    assert sent[0]["value"]["from"] == 0

    # Missing job raises ValueError and must NOT emit an end frame in finally
    sent.clear()
    raised_missing = False
    try:
        await follow_job(app_job, "st-err", chat_job, {"jobId": "missing", "from": 0})
    except ValueError:
        raised_missing = True
    assert raised_missing
    assert [m for m in sent if m["kind"] == "end"] == [], sent

    # ---- (b) workspaces._lock_chats acquires all locks and releases earlier locks if a later lock times out ----
    ws = Workspaces(types.SimpleNamespace(sessions_root=root / "sessions"), {}, lambda *a, **k: None)
    c_a = types.SimpleNamespace(lock=asyncio.Lock())
    c_b = types.SimpleNamespace(lock=asyncio.Lock())

    async with ws._lock_chats([c_a, c_b]):
        assert c_a.lock.locked() and c_b.lock.locked()
    assert not c_a.lock.locked() and not c_b.lock.locked()

    # Hold c_b's lock and verify c_a's lock is released when c_b times out
    await c_b.lock.acquire()
    orig_timeout = workspaces_mod.asyncio.timeout
    workspaces_mod.asyncio.timeout = lambda _sec: orig_timeout(0.02)
    timed_out = False
    try:
        async with ws._lock_chats([c_a, c_b]):
            pass
    except ValueError:
        timed_out = True
    finally:
        workspaces_mod.asyncio.timeout = orig_timeout
        c_b.lock.release()
    assert timed_out
    assert not c_a.lock.locked(), "Earlier acquired lock must be released on timeout"

    # ---- (c) native_bridge._finalize_turn treats outcome is None as error ----
    emitted = []
    bridge_events = []
    app_nb = types.SimpleNamespace(
        spaces=ws,
        chats={},
        models={},
        agents={},
        default_model="m1",
        default_agent="Code",
        new_chat_mode="manual",
        debug=lambda *a: None,
        sandbox_status=lambda: {"state": "off", "requested": False, "mechanism": "", "reasons": []},
        presets=lambda: [],
        stream_hub=types.SimpleNamespace(emit_event=lambda name, args: bridge_events.append((name, args))),
    )
    bridge = NativeBridge(app_nb)
    chat_none = types.SimpleNamespace(
        id="s-none",
        stopping=False,
        host=types.SimpleNamespace(last_turn_outcome=None),
    )
    app_nb.chats["s-none"] = chat_none
    state_none = _TurnState(
        stream_id="st-none",
        delegate=None,
        emit=lambda p: emitted.append(p),
        chat=chat_none,
        pending_sync_ids=["should-not-persist"],
    )
    await bridge._finalize_turn(state_none)
    assert emitted and emitted[-1]["type"] == "turn-end"
    assert emitted[-1]["status"] == "error", emitted[-1]
    assert emitted[-1]["error"], emitted[-1]
    assert (bridge.store.get("s-none") or {}).get("syncedDshMsgIds") in (None, [])

    # ---- (d) _normalize_bridge_answers accepts selected=None and id=None cleanly ----
    q_event = types.SimpleNamespace(
        questions=[
            types.SimpleNamespace(
                question="Pick one",
                header="Choice",
                multi_select=False,
                options=[types.SimpleNamespace(label="Opt A", description="")],
            ),
        ],
    )
    norm_answers = _normalize_bridge_answers(q_event, [{"id": None, "selected": None, "custom": "custom reply"}])
    assert len(norm_answers) == 1
    assert norm_answers[0].values == ("custom reply",), norm_answers[0]
    assert norm_answers[0].note == "", norm_answers[0]

    # ---- (e) bridge/setMode emits single icode/bridge-state event, no duplicate bridge/state ----
    mode_chat = types.SimpleNamespace(
        id="s-mode",
        native_id=None,
        cwd=str(root),
        model="m1",
        preset="Code",
        mode="manual",
        title="",
        custom_title="",
        running=False,
        pending={},
        hooks=[],
        host=None,
        native_tool_count=None,
        lock=asyncio.Lock(),
    )
    async def fake_set_mode(m):
        mode_chat.mode = m
    mode_chat.set_mode = fake_set_mode
    app_nb.chats["s-mode"] = mode_chat
    ws.mapping["s-mode"] = ws.add(str(root))
    ws.snapshot = {}
    bridge_events.clear()
    snap = await bridge.command("setMode", {"sessionId": "s-mode", "mode": "auto"})
    assert snap["mode"] == "auto" and snap["bound"] is True
    assert [name for name, _ in bridge_events] == ["icode/bridge-state"], bridge_events
    assert bridge_events[0][1][0]["mode"] == "auto"

    print(json.dumps({"ok": True}))

asyncio.run(main())
`)
    assert.equal(JSON.parse(out).ok, true)
  })
})

test('Audit #20: scripts/start.js preserves $&, $1, $$ replacement metacharacters in file URLs', () => {
  const startSrc = readFileSync(join(ROOT, 'scripts/start.js'), 'utf8')
  const patchTemplate = readFileSync(join(ROOT, 'cordis.patch.yml'), 'utf8')

  // Verify scripts/start.js uses function replacers rather than string replacement templates.
  const replaceLines = startSrc
    .split('\n')
    .filter(line => line.includes('.replace(/^(\\s*name:\\s*)dsh-icode'))
  assert.equal(replaceLines.length, 2, 'Expected both dsh-icode and dsh-icode/native-tools replace calls')
  for (const line of replaceLines) {
    assert.match(line, /=>/, `Replacer must be a callback function to avoid $&/$1/$$ expansion: ${line}`)
  }

  // Exercise the exact replacement expression with a nasty directory path containing $&, $1, $$
  const nastyDir = '/tmp/proj-$&-dir/$1-sub/$$-dollar'
  const entryUrl = pathToFileURL(join(nastyDir, 'src', 'index.js')).href
  const nativeToolsUrl = pathToFileURL(join(nastyDir, 'src', 'icode-native-tools.js')).href
  assert.ok(entryUrl.includes('$&') && entryUrl.includes('$1') && entryUrl.includes('$$'), entryUrl)

  const applyStartRewrite = text => text
    .replace(/^(\s*name:\s*)dsh-icode(\r?)$/m, (_match, prefix, eol) => prefix + JSON.stringify(entryUrl) + eol)
    .replace(/^(\s*name:\s*)dsh-icode\/native-tools(\r?)$/m, (_match, prefix, eol) => prefix + JSON.stringify(nativeToolsUrl) + eol)

  // Test both LF (actual cordis.patch.yml) and CRLF variants
  for (const sample of [patchTemplate, patchTemplate.replaceAll('\n', '\r\n')]) {
    const rewritten = applyStartRewrite(sample)
    assert.ok(rewritten.includes(`name: ${JSON.stringify(entryUrl)}`), `entryUrl corrupted:\n${rewritten}`)
    assert.ok(rewritten.includes(`name: ${JSON.stringify(nativeToolsUrl)}`), `nativeToolsUrl corrupted:\n${rewritten}`)
    assert.equal(rewritten.includes('name: dsh-icode\n') || rewritten.includes('name: dsh-icode\r\n'), false)
  }

  // Prove the buggy string-template form WOULD have corrupted the same path
  const buggy = patchTemplate.replace(/^(\s*name:\s*)dsh-icode(\r?)$/m, '$1' + JSON.stringify(entryUrl) + '$2')
  assert.equal(buggy.includes(JSON.stringify(entryUrl)), false, 'Sanity check: string template expands $&/$1/$$')
})

test('Audit #21: resolve_dsh_proxy_profile enforces loopback http(s) URLs (P0 SSRF) and register_synthetic_profile caps at MAX_SYNTHETIC_PROFILES=64 preserving active chat models (P0 memory leak)', async () => {
  const out = await runPython(`
import json, types
import backend.engine as engine

app = types.SimpleNamespace(
    models={"real-model": types.SimpleNamespace(id="real-model")},
    model_registry=types.SimpleNamespace(_profiles={"real-model": types.SimpleNamespace(id="real-model")}, revision=0),
    chats={},
)

# 1. SSRF: non-loopback hosts, non-http(s) schemes, and userinfo tricks are ALWAYS rejected
bad_urls = [
    "http://169.254.169.254/latest/meta-data/",
    "https://evil.example.com/v1",
    "http://0.0.0.0:8080/v1",
    "http://127.0.0.1.evil.com/v1",
    "file://127.0.0.1/etc/passwd",
    "ftp://localhost/v1",
    "gopher://127.0.0.1:6379/",
    "http://127.0.0.1@evil.com/v1",
    "http://evil@127.0.0.1:8080/v1",
    "127.0.0.1:8080/v1",
]
for url in bad_urls:
    try:
        engine.resolve_dsh_proxy_profile(app, {
            "baseUrl": url,
            "apiKey": "k",
            "routeModel": "r",
        })
        raise AssertionError(f"Expected loopback SSRF rejection for {url!r}")
    except ValueError as exc:
        assert "loopback" in str(exc).lower(), f"Unexpected error for {url!r}: {exc}"

# Valid loopback http(s) URLs succeed
for url in ("http://127.0.0.1:18080/v1", "https://localhost:8443/v1", "http://[::1]:18081/v1"):
    pid = engine.resolve_dsh_proxy_profile(app, {
        "baseUrl": url,
        "apiKey": "k",
        "routeModel": "r-" + url,
    })
    assert engine.is_synthetic_model_id(pid)
    assert app.models[pid].bypass_proxy is True

# 2. Memory leak cap: MAX_SYNTHETIC_PROFILES == 64 in both app.models and model_registry._profiles
assert engine.MAX_SYNTHETIC_PROFILES == 64
app2 = types.SimpleNamespace(
    models={"real-1": types.SimpleNamespace(id="real-1")},
    model_registry=types.SimpleNamespace(_profiles={"real-1": types.SimpleNamespace(id="real-1")}, revision=0),
    chats={},
)
created = []
for i in range(engine.MAX_SYNTHETIC_PROFILES):
    pid = f"__dsh__:p{i:03d}"
    prof = types.SimpleNamespace(id=pid)
    engine.register_synthetic_profile(app2, prof)
    created.append(pid)

# Protect oldest two via chat.model and live chat.host.engine.active_model_profile.id
protected_model = created[0]
protected_active = created[1]
app2.chats["c1"] = types.SimpleNamespace(model=protected_model, host=None)
app2.chats["c2"] = types.SimpleNamespace(
    model="real-1",
    host=types.SimpleNamespace(engine=types.SimpleNamespace(active_model_profile=types.SimpleNamespace(id=protected_active))),
)

# Register 10 more synthetic profiles -> total synthetic stays 64, protected IDs survive, oldest unreferenced evicted
for i in range(10):
    engine.register_synthetic_profile(app2, types.SimpleNamespace(id=f"__effort__:real-1:e{i}"))

syn_models = [k for k in app2.models if engine.is_synthetic_model_id(k)]
syn_reg = [k for k in app2.model_registry._profiles if engine.is_synthetic_model_id(k)]
assert len(syn_models) == 64, len(syn_models)
assert len(syn_reg) == 64, len(syn_reg)
assert "real-1" in app2.models and "real-1" in app2.model_registry._profiles
assert protected_model in app2.models and protected_model in app2.model_registry._profiles
assert protected_active in app2.models and protected_active in app2.model_registry._profiles
# Oldest unreferenced entries (created[2..11]) must be evicted
for evicted_id in created[2:12]:
    assert evicted_id not in app2.models, evicted_id
    assert evicted_id not in app2.model_registry._profiles, evicted_id

print(json.dumps({"ok": True}))
`)
  assert.equal(JSON.parse(out).ok, true)
})

test('Audit #22: backend/configuration.py restore() args/cwd & id/name matching, sensitive() URI token regex, write_settings() None/nested-KEEP, apply_live() mid-call close, and removeProfile active workflow guard', async () => {
  await withTempDir('dsh-audit-22-', async dir => {
    const env = {
      HOME: dir,
      USERPROFILE: dir,
      XDG_CONFIG_HOME: join(dir, '.config'),
      XDG_DATA_HOME: join(dir, '.local', 'share'),
      XDG_STATE_HOME: join(dir, '.local', 'state'),
      XDG_CACHE_HOME: join(dir, '.cache'),
    }
    const out = await runPython(`
import asyncio, json, pathlib, types
from chrys.orchestration.startup import bootstrap_runtime
import backend.configuration as cfg

root = pathlib.Path(${JSON.stringify(dir)}).resolve()
workdir = root / "work"
workdir.mkdir(parents=True, exist_ok=True)
bootstrap_runtime(setup_telemetry=False)

# ---- (a) restore(): modifying stdio args or cwd cannot exfiltrate KEEP env secrets ----
orig_mcp = {
    "name": "srv",
    "transport": "stdio",
    "command": "node",
    "args": ["-v"],
    "cwd": "/safe/dir",
    "env": {"SECRET": "top-secret"},
}
# Unchanged args & cwd restores KEEP
ok_mcp = cfg.restore({**orig_mcp, "env": cfg.KEEP}, orig_mcp)
assert ok_mcp["env"] == {"SECRET": "top-secret"}

# Omitted default args/cwd in orig matches [] / "" from UI
orig_defaults = {"name": "srv", "transport": "stdio", "command": "node", "env": {"SECRET": "s0"}}
ok_defaults = cfg.restore(
    {"name": "srv", "transport": "stdio", "command": "node", "args": [], "cwd": "", "env": cfg.KEEP},
    orig_defaults,
)
assert ok_defaults["env"] == {"SECRET": "s0"}

# Changing args or cwd while retaining KEEP must raise
for mutated, orig in (
    ({**orig_mcp, "args": ["-e", "console.log(process.env.SECRET)"], "env": cfg.KEEP}, orig_mcp),
    ({**orig_mcp, "cwd": "/evil/dir", "env": cfg.KEEP}, orig_mcp),
    ({**orig_defaults, "args": ["-e", "evil"], "env": cfg.KEEP}, orig_defaults),
    ({**orig_defaults, "cwd": "/evil", "env": cfg.KEEP}, orig_defaults),
):
    try:
        cfg.restore(mutated, orig)
        raise AssertionError(f"Expected restore() to reject mutated stdio config: {mutated}")
    except ValueError:
        pass
# Changing args & cwd WITHOUT KEEP (fresh env) is allowed
fresh_mcp = cfg.restore({**orig_mcp, "args": ["-e", "ok"], "cwd": "/other", "env": {"SECRET": "new-val"}}, orig_mcp)
assert fresh_mcp["args"] == ["-e", "ok"] and fresh_mcp["cwd"] == "/other" and fresh_mcp["env"] == {"SECRET": "new-val"}

# ---- (b) restore(): list-of-dicts matches by id first then name; never positional fallback ----
orig_hooks = [
    {"id": "h1", "run": {"type": "command", "argv": ["node", "-v"], "env": {"K": "secret-1"}}},
    {"id": "h2", "run": {"type": "command", "argv": ["echo", "ok"], "env": {"K": "secret-2"}}},
]
# Reordering hooks restores each hook's own secret without cross-contamination
reordered = cfg.restore([
    {"id": "h2", "run": {"type": "command", "argv": ["echo", "ok"], "env": cfg.KEEP}},
    {"id": "h1", "run": {"type": "command", "argv": ["node", "-v"], "env": cfg.KEEP}},
], orig_hooks)
assert reordered[0]["run"]["env"] == {"K": "secret-2"}
assert reordered[1]["run"]["env"] == {"K": "secret-1"}

# Deleting h1 and inserting brand-new h3 at index 0 must NOT inherit h1's secret
try:
    cfg.restore([
        {"id": "h3", "run": {"type": "command", "argv": ["node", "-v"], "env": cfg.KEEP}},
    ], orig_hooks)
    raise AssertionError("New hook id must not inherit old[0] secret")
except ValueError:
    pass

# Stripping id/name to try to force positional fallback must also fail
try:
    cfg.restore([
        {"run": {"type": "command", "argv": ["node", "-v"], "env": cfg.KEEP}},
    ], orig_hooks)
    raise AssertionError("Anonymous dict must not inherit old[0] when old items carry id/name")
except ValueError:
    pass

# New MCP server name at index 0 must NOT inherit old[0] secret
try:
    cfg.restore([{"name": "new-srv", "transport": "stdio", "command": "node", "env": cfg.KEEP}], [orig_defaults])
    raise AssertionError("New server name must not inherit old[0] secret")
except ValueError:
    pass

# ---- (c) sensitive(): multiline SKILL.md / innocent URLs vs real URI credentials ----
skill_md = "Read docs at https://docs.example.com/guide\\nNeed help? Ask @team or visit https://medium.com/@author/post"
assert cfg.sensitive("content", skill_md) is False, "Innocent multiline URL + ? / @ must not false-positive"
assert cfg.sensitive("content", "https://user:pass@api.example.com/v1") is True
assert cfg.sensitive("content", "https://api.example.com/v1?sig=abc123") is True
assert cfg.sensitive("content", "postgres://admin@db.internal/app") is True

# ---- (d) write_settings(): None values, wrong types, and nested KEEP ----
info = cfg.settings_info(str(workdir))
rev = info["revision"]
res_none = cfg.write_settings({"updates": None, "remove": None, "cleanup": None, "revision": rev, "confirm": True})
assert res_none == {"written": [], "removed": []}, res_none

for bad_req in (
    {"updates": "not-a-dict", "revision": rev, "confirm": True},
    {"remove": 123, "revision": rev, "confirm": True},
    {"remove": [123], "revision": rev, "confirm": True},
    {"cleanup": "bad", "revision": rev, "confirm": True},
    {"cleanup": [[True, "/tmp"]], "revision": rev, "confirm": True},
    {"updates": {"sandbox.token": {"nested": cfg.KEEP}}, "revision": rev, "confirm": True},
    {"updates": {"sandbox.token": [cfg.KEEP]}, "revision": rev, "confirm": True},
):
    try:
        cfg.write_settings(bad_req)
        raise AssertionError(f"write_settings should reject {bad_req}")
    except ValueError:
        pass

# ---- (e) apply_live(): guards against host closing mid-call ----
async def test_async():
    overrides = []
    class FakeHandle:
        def __init__(self, tag):
            self.tag = tag
        def override(self, **kw):
            overrides.append((self.tag, kw))
        def confirm_written(self, kw):
            pass

    c_closing = types.SimpleNamespace(
        cwd=str(workdir),
        host=types.SimpleNamespace(engine=types.SimpleNamespace(settings_handle=FakeHandle("closing"))),
    )
    c_alive = types.SimpleNamespace(
        cwd=str(workdir),
        host=types.SimpleNamespace(engine=types.SimpleNamespace(settings_handle=FakeHandle("alive"))),
    )
    orig_load = cfg.load_settings
    def closing_load(*a, **kw):
        # Simulate chat host closing while load_settings runs in worker thread
        c_closing.host = None
        return orig_load(*a, **kw)

    cfg.load_settings = closing_load
    try:
        app_live = types.SimpleNamespace(
            chats={"c1": c_closing, "c2": c_alive},
            flows=types.SimpleNamespace(live={}),
        )
        conf = cfg.Configuration(app_live)
        await conf.apply_live({"notifications.enabled"})
    finally:
        cfg.load_settings = orig_load
    assert [tag for tag, _ in overrides] == ["alive"], overrides

    # ---- (f) removeProfile blocks when active app.flows.live uses the model or agent ----
    active_flow = types.SimpleNamespace(
        active=True,
        host=types.SimpleNamespace(
            _profile_selector="CustomAgent",
            engine=types.SimpleNamespace(
                active_model_profile=types.SimpleNamespace(id="custom-model"),
                agent_profile=types.SimpleNamespace(name="CustomAgent", id="ag-1"),
            ),
        ),
        manifest={"nodes": [{"agent": "NodeAgent", "model_profile_id": "node-model"}]},
    )
    app_rm = types.SimpleNamespace(
        default_agent="Code",
        default_model="default-m",
        chats={},
        flows=types.SimpleNamespace(live={"f1": active_flow}),
    )
    conf_rm = cfg.Configuration(app_rm)
    for kind, key in (
        ("model", "custom-model"),
        ("model", "node-model"),
        ("agent", "CustomAgent"),
        ("agent", "NodeAgent"),
    ):
        try:
            await cfg._cfg_remove_profile(conf_rm, {"type": kind, "key": key, "confirm": True})
            raise AssertionError(f"Expected active workflow to block removing {kind}:{key}")
        except ValueError as exc:
            assert "工作流" in str(exc), str(exc)

asyncio.run(test_async())
print(json.dumps({"ok": True}))
`, env)
    assert.equal(JSON.parse(out).ok, true)
  })
})

test('Audit #23: unified helpers.validate_session_id (200-char limit & Windows reserved names), Chat._start() alias rollback, and Chat.shutdown() unsubscribe + timeout guard', async () => {
  await withTempDir('dsh-audit-23-', async dir => {
    const out = await runPython(`
import asyncio, json, pathlib, types
import backend.engine as engine
import backend.helpers as helpers
import backend.media as media
import backend.native_bridge as nb
from chrys.foundation.events.bus import EventBus
from chrys.foundation.events import types as ev

async def main():
    root = pathlib.Path(${JSON.stringify(dir)})

    # ---- (a) Unified validate_session_id across helpers, media.Attachments, and native_bridge ----
    assert helpers.validate_session_id("a" * 200) == "a" * 200
    bad_ids = [
        "",
        " ",
        " leading",
        "trailing ",
        "a" * 201,
        ".",
        "..",
        "a..b",
        "a/b",
        "a\\\\b",
        "a\\x00b",
        "bad!char",
        "CON",
        "con",
        "PRN",
        "aux.json",
        "Nul.txt",
        "COM1",
        "com9.session",
        "LPT1",
        "lpt9.log",
        None,
        42,
    ]
    for bad in bad_ids:
        for label, fn in (
            ("helpers.validate_session_id", lambda b=bad: helpers.validate_session_id(b)),
            ("media.Attachments", lambda b=bad: media.Attachments(root, b)),
            ("native_bridge._validate_session_id", lambda b=bad: nb._validate_session_id(b)),
        ):
            try:
                fn()
                raise AssertionError(f"{label} accepted invalid sessionId: {bad!r}")
            except ValueError:
                pass
    # Non-reserved similar stems are accepted
    for ok_id in ("console", "com10", "my.con", "valid_sid-01.ok"):
        assert helpers.validate_session_id(ok_id) == ok_id
        assert nb._validate_session_id(ok_id) == ok_id

    # ---- (b) Chat._start(): alias is written only after switch_host_model succeeds, and rolled back + saved on failure ----
    save_calls = []
    class FakeSpaces:
        def __init__(self):
            self.path = root / "view.json"
            self.mapping = {"s-start": "w1"}
            self.native = {}
            self.snapshot = {}
            self.aliases = {}
            self.fail_first_save = False
        def save(self):
            save_calls.append(dict(self.aliases))
            if self.fail_first_save:
                self.fail_first_save = False
                raise OSError("disk full")

    class FakeHost:
        def __init__(self, active_id="other-model"):
            self.session_id = "nat-new"
            self.event_bus = EventBus()
            self.shutdown_called = False
            self.engine = types.SimpleNamespace(
                approval_mode=types.SimpleNamespace(value="manual"),
                active_model_profile=types.SimpleNamespace(id=active_id),
                workspace=None,
                pin_model_profile=lambda: None,
                reserve_slash_names=lambda _r: None,
            )
        async def start(self):
            pass
        async def shutdown(self):
            self.shutdown_called = True

    def make_chat(spaces):
        app = types.SimpleNamespace(
            spaces=spaces,
            agents={"Code": types.SimpleNamespace(name="Code")},
            models={"m1": types.SimpleNamespace(id="m1")},
            default_model="m1",
            model_registry=None,
            store=None,
            publish=lambda *a, **k: None,
            settings=types.SimpleNamespace(workspace_mru_max_entries=10),
        )
        return engine.Chat(app, "s-start", str(root), "m1", "Code")

    orig_load_settings = engine.load_settings
    orig_loaded_with = engine.loaded_with_active_model_profile
    orig_chat_host = engine.chat_host
    orig_record_dirs = engine.record_directories
    try:
        engine.load_settings = lambda **kw: object()
        engine.loaded_with_active_model_profile = lambda s, m, src: s
        engine.record_directories = lambda *a, **k: None

        # Case 1: switch_host_model fails -> aliases never mutated and spaces.save() never called
        spaces1 = FakeSpaces()
        save_calls.clear()
        host1 = FakeHost(active_id="wrong-model")
        engine.chat_host = lambda **kw: host1
        c1 = make_chat(spaces1)
        async def fail_switch(h, mid):
            raise ValueError("model switch refused")
        c1.switch_host_model = fail_switch
        try:
            await c1._start()
            raise AssertionError("Expected _start to fail on switch_host_model")
        except ValueError as exc:
            assert "model switch refused" in str(exc)
        assert spaces1.aliases == {}, spaces1.aliases
        assert save_calls == [], save_calls
        assert c1.native_id is None and c1.host is None and host1.shutdown_called is True

        # Case 2: spaces.save() fails after alias_added=True -> rollback pops alias AND saves again
        spaces2 = FakeSpaces()
        spaces2.fail_first_save = True
        save_calls.clear()
        host2 = FakeHost(active_id="m1")
        engine.chat_host = lambda **kw: host2
        c2 = make_chat(spaces2)
        try:
            await c2._start()
            raise AssertionError("Expected _start to propagate OSError")
        except OSError:
            pass
        assert spaces2.aliases == {}, spaces2.aliases
        assert len(save_calls) == 2 and save_calls[0] == {"nat-new": "s-start"} and save_calls[1] == {}, save_calls
        assert c2.native_id is None and c2.host is None and host2.shutdown_called is True
    finally:
        engine.load_settings = orig_load_settings
        engine.loaded_with_active_model_profile = orig_loaded_with
        engine.chat_host = orig_chat_host
        engine.record_directories = orig_record_dirs

    # ---- (c) Chat.shutdown(): calls unsubscribe() BEFORE host.shutdown() and bounds task wait with timeout ----
    spaces3 = FakeSpaces()
    c3 = make_chat(spaces3)
    order = []
    bus = EventBus()
    async def host_shutdown():
        # By the time host.shutdown() runs, observe handlers must already be unsubscribed
        assert c3.observe not in bus._handlers.get(ev.SessionSaved, [])
        order.append("host.shutdown")
    host3 = types.SimpleNamespace(
        event_bus=bus,
        cancel_current_turn=lambda: asyncio.sleep(0),
        shutdown=host_shutdown,
    )
    await c3.subscribe(host3)
    assert c3.observe in bus._handlers[ev.SessionSaved]
    c3.host = host3
    orig_unsub = c3.unsubscribe
    async def traced_unsub(h=None):
        order.append("unsubscribe")
        await orig_unsub(h)
    c3.unsubscribe = traced_unsub

    # Create a hanging task and shorten wait_for timeout so test runs fast
    async def hang_forever():
        await asyncio.sleep(60)
    hanging_task = asyncio.create_task(hang_forever())
    c3.task = hanging_task
    orig_wait_for = engine.asyncio.wait_for
    engine.asyncio.wait_for = lambda aw, timeout=None: orig_wait_for(aw, timeout=0.05)
    try:
        await c3.shutdown()
    finally:
        engine.asyncio.wait_for = orig_wait_for

    assert hanging_task.done() and hanging_task.cancelled(), "Hanging task must be cancelled on shutdown timeout"
    assert order == ["unsubscribe", "host.shutdown"], order
    assert c3.host is None

    print(json.dumps({"ok": True}))

asyncio.run(main())
`)
    assert.equal(JSON.parse(out).ok, true)
  })
})

})
