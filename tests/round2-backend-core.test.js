import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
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
    '',
  ].join('\n')
  return execFileSync(PYTHON, ['-I', '-B', '-X', 'utf8', '-c', prologue + code], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  })
}

const CHRYS_STUBS = `
import dataclasses, sys, types

def _ensure_pkg(name):
    parts = name.split(".")
    cur = ""
    parent = None
    for part in parts:
        cur = f"{cur}.{part}" if cur else part
        mod = sys.modules.get(cur)
        if mod is None:
            mod = types.ModuleType(cur)
            mod.__path__ = []
            sys.modules[cur] = mod
            if parent is not None:
                setattr(parent, part, mod)
        parent = mod
    return parent

def install_chrys_stubs():
    ev = _ensure_pkg("chrys.foundation.events.types")
    @dataclasses.dataclass
    class ApprovalRequest:
        session_id: str = "s1"
        request_id: str = "r1"
        tool_name: str = "bash"
        args: dict = dataclasses.field(default_factory=dict)
        intent_summary: str = ""
        caller_name: str = ""
        workspace_cwd: str = "/tmp"
        user_message: str = ""
        reuse_offer: object = None
        tool_kind: str = "other"
        judging: bool = False
        human_only: bool = False
        file_referent: object = None

    @dataclasses.dataclass
    class ApprovalReviewed:
        session_id: str = "s1"
        request_id: str = "r1"
        approved: bool = False
        reason: str = ""
        triggered: bool = False
        failure_reason: str = ""

    @dataclasses.dataclass
    class ApprovalCancelled:
        session_id: str = "s1"
        request_id: str = "r1"

    @dataclasses.dataclass
    class ApprovalAutoFulfillBlocked:
        session_id: str = "s1"
        request_id: str = "r1"

    @dataclasses.dataclass
    class ApprovalResponse:
        session_id: str = "s1"
        request_id: str = "r1"
        outcome: str = ""
        approved: bool = False
        reason: str = ""
        modified_args: object = None
        remember_choice: str = ""

    @dataclasses.dataclass
    class HookConfirmationRequest:
        session_id: str = "s1"
        request_id: str = "h1"
        hook_id: str = "hook"
        reason: str = ""
        input_text: str = ""
        arguments: dict = dataclasses.field(default_factory=dict)
        hook_source: str = ""
        caller_name: str = ""
        changed_arguments: list = dataclasses.field(default_factory=list)

    @dataclasses.dataclass
    class HookConfirmationResponse:
        session_id: str = "s1"
        request_id: str = "h1"
        answer: str = "declined"

    for cls in (
        ApprovalRequest, ApprovalReviewed, ApprovalCancelled,
        ApprovalAutoFulfillBlocked, ApprovalResponse,
        HookConfirmationRequest, HookConfirmationResponse,
    ):
        setattr(ev, cls.__name__, cls)

    tk = _ensure_pkg("chrys.foundation.tool_kinds")
    tk.KIND_FILESYSTEM_WRITE = "fs_write"
    tk.KIND_SUB_AGENT = "sub_agent"

    au = _ensure_pkg("chrys.foundation.models.ask_user")
    @dataclasses.dataclass
    class AskUserAnswer:
        values: tuple = ()
        note: str = ""
        answered: bool = True
    au.AskUserAnswer = AskUserAnswer
    au.validate_ask_user_answers = lambda answers, questions=(): answers

    hm = _ensure_pkg("chrys.foundation.models.history_markers")
    class HistoryMarkerKind:
        STATUS_EXECUTION_FAILED = "failed"
    hm.HistoryMarkerKind = HistoryMarkerKind

    td = _ensure_pkg("chrys.foundation.models.todos")
    td.parse_todo_items = lambda raw: raw or []
    td.serialize_todo_items = lambda items: list(items)

    rm = _ensure_pkg("chrys.service.session.runtime_metadata")
    class SessionRuntimeMetadata:
        @classmethod
        def from_state_dict(cls, state):
            return types.SimpleNamespace(
                total_session_cache_hit_tokens=0,
                total_session_output_tokens=0,
                total_session_input_tokens=0,
                last_usage_details={},
            )
    rm.SessionRuntimeMetadata = SessionRuntimeMetadata
    return ev
`

test('interactions.ApprovalInbox avoids timeout self-cancellation deadlock, supports unsubscribe, re-arms rollback timer, and logs expire errors', () => {
  const out = runPython(CHRYS_STUBS + `
import asyncio, json, types
ev = install_chrys_stubs()
from interactions import ApprovalInbox

class FakeBus:
    def __init__(self):
        self.subs = []
        self.unsubs = []
        self.published = []
        self.fail_publish = 0
        self.fail_unsubscribe_once = False

    async def subscribe(self, kind, fn):
        self.subs.append((kind, fn))

    async def unsubscribe(self, kind, fn):
        if self.fail_unsubscribe_once:
            self.fail_unsubscribe_once = False
            raise RuntimeError("bus unsubscribe glitch")
        self.unsubs.append((kind, fn))

    async def publish(self, event, raise_handler_errors=False):
        # Yield to the event loop so a self-cancelled task would immediately raise CancelledError here.
        await asyncio.sleep(0)
        if self.fail_publish > 0:
            self.fail_publish -= 1
            raise RuntimeError("publish boom")
        self.published.append(event)

def make_host(timeout_seconds):
    bus = FakeBus()
    settings = types.SimpleNamespace(
        approval_defer_while_judging=False,
        approval_timeout_seconds=timeout_seconds,
    )
    host = types.SimpleNamespace(
        event_bus=bus,
        engine=types.SimpleNamespace(settings_handle=types.SimpleNamespace(settings=settings)),
    )
    return host, bus

async def main():
    # 1. CRITICAL: Timeout expiration must NOT self-cancel while publishing ApprovalResponse.
    host, bus = make_host(0.03)
    shown, hidden, logs = [], [], []
    app = types.SimpleNamespace(debug=lambda *a: logs.append(a))
    inbox = ApprovalInbox(host, shown.append, hidden.append, app=app)
    await inbox.subscribe()
    req = ev.ApprovalRequest(session_id="s1", request_id="req-timeout")
    await inbox.receive(req)
    await asyncio.sleep(0.1)
    assert len(bus.published) == 1, bus.published
    resp = bus.published[0]
    assert isinstance(resp, ev.ApprovalResponse)
    assert resp.request_id == "req-timeout" and resp.outcome == "timeout" and resp.approved is False
    assert "req-timeout" not in inbox.active
    assert "req-timeout" not in inbox.expire_tasks
    assert hidden == ["req-timeout"]
    assert logs == [], logs

    # 2. reply() rollback restores state AND re-arms remaining timeout timer.
    host2, bus2 = make_host(0.08)
    shown2, hidden2 = [], []
    inbox2 = ApprovalInbox(host2, shown2.append, hidden2.append)
    req2 = ev.ApprovalRequest(session_id="s2", request_id="req-rollback")
    await inbox2.receive(req2)
    bus2.fail_publish = 1
    failed = False
    try:
        await inbox2.reply(ev.ApprovalResponse(session_id="s2", request_id="req-rollback", approved=True))
    except RuntimeError:
        failed = True
    assert failed
    assert "req-rollback" in inbox2.active
    assert "req-rollback" in inbox2.visible
    assert "req-rollback" in inbox2.timers, "rollback must re-arm remaining timeout timer"
    assert len(shown2) == 2
    # Wait for the re-armed timeout to fire and publish cleanly.
    await asyncio.sleep(0.14)
    assert len(bus2.published) == 1 and bus2.published[0].outcome == "timeout"
    assert "req-rollback" not in inbox2.active

    # 3. expire() logs non-benign exceptions via self.app.debug (including inherited show.__self__.app) and drops cleanly.
    host3, bus3 = make_host(0.02)
    bus3.fail_publish = 10
    logs3 = []
    class Owner:
        def __init__(self):
            self.app = types.SimpleNamespace(debug=lambda *a: logs3.append(a))
            self.hidden = []
        def show(self, e): pass
        def hide(self, uid): self.hidden.append(uid)
    owner = Owner()
    inbox3 = ApprovalInbox(host3, owner.show, owner.hide)
    await inbox3.receive(ev.ApprovalRequest(session_id="s3", request_id="req-fail"))
    await asyncio.sleep(0.09)
    assert "req-fail" not in inbox3.active
    assert "req-fail" not in inbox3.visible
    assert "req-fail" not in inbox3.timers
    assert owner.hidden and owner.hidden[-1] == "req-fail", owner.hidden
    assert len(logs3) == 1 and "req-fail" in logs3[0] and "RuntimeError" in logs3[0], logs3

    # 4. unsubscribe() cancels pending timers/tasks, unsubscribes all listeners, logs bus errors, and is idempotent.
    host4, bus4 = make_host(5.0)
    bus4.fail_unsubscribe_once = True
    logs4, hidden4 = [], []
    app4 = types.SimpleNamespace(debug=lambda *a: logs4.append(a))
    inbox4 = ApprovalInbox(host4, lambda e: None, hidden4.append, app=app4)
    await inbox4.subscribe()
    assert len(bus4.subs) == 3
    await inbox4.receive(ev.ApprovalRequest(session_id="s4", request_id="req-live"))
    assert "req-live" in inbox4.timers
    await inbox4.unsubscribe()
    assert len(bus4.unsubs) == 2, bus4.unsubs  # 1st raised & logged, remaining 2 still unsubscribed
    assert len(logs4) == 1
    assert not inbox4.active and not inbox4.timers and not inbox4.deadlines and not inbox4.expire_tasks
    assert hidden4 == ["req-live"]
    # Second unsubscribe is a clean idempotent no-op.
    await inbox4.unsubscribe()
    assert len(bus4.unsubs) == 2

    print(json.dumps({"ok": True}))

asyncio.run(main())
`)
  assert.equal(JSON.parse(out).ok, true)
})

test('viewlock.ViewWriteLock hardens stale-lock reclamation against concurrent TOCTOU races and preserves symlink/inode semantics', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-icode-r2-lock-'))
  try {
    const target = join(dir, 'view.json')
    const out = runPython(`
import json, os, pathlib, subprocess, sys, time
import viewlock
from viewlock import ViewWriteLock

target = pathlib.Path(${JSON.stringify(target)})
lock_path = target.with_name(target.name + ".lock")
backend_dir = ${JSON.stringify(BACKEND)}

worker_code = """
import os, pathlib, sys, time
sys.path.insert(0, sys.argv[1])
from viewlock import ViewWriteLock
t = pathlib.Path(sys.argv[2])
idx = sys.argv[3]
state = t.with_name("state.txt")
with ViewWriteLock(t, timeout=4.0, stale=15.0):
    marker = f"worker-{idx}-{os.getpid()}"
    state.write_text(marker, encoding="utf-8")
    time.sleep(0.035)
    observed = state.read_text(encoding="utf-8")
    if observed != marker:
        raise AssertionError(f"mutual exclusion violated: expected {marker}, saw {observed}")
    count = int(t.read_text(encoding="utf-8")) if t.exists() else 0
    t.write_text(str(count + 1), encoding="utf-8")
"""

# 1. Multi-process simultaneous stale-lock reclamation race (6 OS processes on 1 stale lock).
lock_path.write_text("999999", encoding="ascii")
old = time.time() - 60
os.utime(lock_path, (old, old))
procs = [
    subprocess.Popen([sys.executable, "-I", "-B", "-c", worker_code, backend_dir, str(target), str(i)],
                     stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    for i in range(6)
]
for p in procs:
    out_p, err_p = p.communicate(timeout=15)
    assert p.returncode == 0, f"worker failed ({p.returncode}): {out_p} {err_p}"
assert target.read_text(encoding="utf-8") == "6"
assert not lock_path.exists()
leftover_tmps = [p.name for p in target.parent.iterdir() if p.name.endswith(".tmp")]
assert not leftover_tmps, leftover_tmps

# 2. Outdated stat signature must NOT overwrite a newer lock in _reclaim_with_replace.
lock_path.write_text("stale", encoding="ascii")
os.utime(lock_path, (old, old))
stale_sig = viewlock._stat_signature(os.lstat(lock_path))
fresh = target.with_name("fresh.tmp")
fresh.write_text("new-owner", encoding="ascii")
os.replace(fresh, lock_path)
probe = ViewWriteLock(target, timeout=0.2, stale=0.0)
assert probe._reclaim_with_replace(stale_sig) == "busy"
assert lock_path.read_text(encoding="ascii") == "new-owner"
lock_path.unlink()

# 3. Non-POSIX fallback (fcntl=None) still reclaims stale locks and rejects fresh locks cleanly.
saved_fcntl = viewlock.fcntl
try:
    viewlock.fcntl = None
    lock_path.write_text("stale-win", encoding="ascii")
    os.utime(lock_path, (old, old))
    with ViewWriteLock(target, timeout=0.5, stale=15.0):
        assert lock_path.exists() and lock_path.read_text(encoding="ascii") == str(os.getpid())
    assert not lock_path.exists()
finally:
    viewlock.fcntl = saved_fcntl

print(json.dumps({"ok": True}))
`)
    assert.equal(JSON.parse(out).ok, true)

    // 4. Dangling symlink is atomically replaced without touching symlink target, and owner inode is checked on exit.
    const target2 = join(dir, 'view2.json')
    const symlinkTarget = join(dir, 'must-not-be-created')
    symlinkSync(symlinkTarget, target2 + '.lock')
    const out2 = runPython(`
import json, os, pathlib
from viewlock import ViewWriteLock
target = pathlib.Path(${JSON.stringify(target2)})
missing = pathlib.Path(${JSON.stringify(symlinkTarget)})
lock_path = target.with_name(target.name + ".lock")
with ViewWriteLock(target, timeout=0.5, stale=0.0):
    assert lock_path.exists() and not lock_path.is_symlink()
    assert not missing.exists()
assert not lock_path.exists()
print(json.dumps({"ok": True}))
`)
    assert.equal(JSON.parse(out2).ok, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('references anchors mentions, skips fenced code blocks, ignores malformed mentions in resolve(), and uses resolve_chat fallback', () => {
  const out = runPython(CHRYS_STUBS + `
import asyncio, json, types
install_chrys_stubs()
import references

class FakeChat:
    def __init__(self, sid, app, title="Other", blank=False, records=None):
        self.id = sid
        self.app = app
        self.title = title
        self.blank = blank
        self.records = records or []
        self.history_loaded = False

    async def history(self):
        self.history_loaded = True

async def main():
    other_records = [{
        "event": {
            "type": "user/message",
            "data": {"role": "user", "content": [{"type": "text", "text": "hello from mode-1 session"}]},
        }
    }]
    # App with async resolve_chat (Mode-1 / unbound session not in chats dict)
    resolved_via = []
    class Mode1App:
        def __init__(self):
            self.chats = {}
            self.management = types.SimpleNamespace(plugin=self._plugin)
            self.remote = FakeChat("mode1-sess", self, title="Mode1Title", records=other_records)
        async def _plugin(self, chat, req):
            if req["argv"][-1] == "user":
                return {"result": {"plugins": [{
                    "plugin_id": "sample/review",
                    "description": "Review helper",
                    "status": "active",
                    "active_roots": ["/repo"],
                }]}}
            return {"result": {"plugins": []}}
        async def resolve_chat(self, sid):
            resolved_via.append(("resolve_chat", sid))
            if sid == "mode1-sess":
                return self.remote
            raise ValueError("not found")
        def chat(self, sid):
            raise AssertionError("should have used resolve_chat first")

    app = Mode1App()
    current = FakeChat("cur-sess", app, title="Current")
    valid_code = references.encode("mode1-sess")

    # 1. Bare dsh-session: / dsh-plugin: in logs/prose MUST NOT trigger resolution or error.
    bare_text = "Log line: dsh-session:not_base64 and dsh-plugin:@sample/review and [x](dsh-session:bad)"
    assert await references.resolve(current, bare_text) == ""
    assert await references.collect(current, bare_text) == []

    # 2. Structured mentions inside fenced code blocks (backticks, 4-backticks, tildes, inline triple backticks) are skipped.
    fenced = "\\n".join([
        "Inspect this example:",
        "\`\`\`markdown",
        f"@[Bad](dsh-session:bad_b64) @[Mode1](dsh-session:{valid_code}) @[Review](dsh-plugin:@sample/review)",
        "\`\`\`",
        "~~~~",
        f"@[Mode1](dsh-session:{valid_code})",
        "~~~~",
        f"Inline \`\`\`@[Bad](dsh-session:bad_b64)\`\`\` done.",
    ])
    assert await references.resolve(current, fenced) == ""
    assert not resolved_via

    # 3. Malformed structured mention in resolve() is ignored gracefully; valid sibling mention still resolves via resolve_chat!
    mixed = f"Ignore @[Broken](dsh-session:not_valid_base64) and quote @[Mode1\\\\]Title](dsh-session:{valid_code}) plus @[sample/review](dsh-plugin:@sample/review)"
    resolved_text = await references.resolve(current, mixed)
    assert "hello from mode-1 session" in resolved_text, resolved_text
    assert "sample/review" in resolved_text and "active_roots" in resolved_text, resolved_text
    assert resolved_via == [("resolve_chat", "mode1-sess")]
    assert app.remote.history_loaded

    # 4. Strict collect() still rejects malformed structured mention.
    rejected = False
    try:
        await references.collect(current, "@[Broken](dsh-session:not_valid_base64)")
    except ValueError:
        rejected = True
    assert rejected

    # 5. Fallback to chat.app.chat(uid) when app has no resolve_chat attribute.
    fallback_hits = []
    class LegacyApp:
        def __init__(self):
            self.target = FakeChat("legacy-1", self, title="Legacy", records=other_records)
        def chat(self, sid):
            fallback_hits.append(sid)
            return self.target
    legacy_app = LegacyApp()
    legacy_cur = FakeChat("legacy-cur", legacy_app)
    legacy_mention = f"See @[Legacy](dsh-session:{references.encode('legacy-1')})"
    legacy_res = await references.resolve(legacy_cur, legacy_mention)
    assert "hello from mode-1 session" in legacy_res
    assert fallback_hits == ["legacy-1"]

    print(json.dumps({"ok": True}))

asyncio.run(main())
`)
  assert.equal(JSON.parse(out).ok, true)
})

test('journal serializes non-JSON tool args with default=str, validates page() ints strictly, and compacts committed assistant stream chunks', () => {
  const out = runPython(CHRYS_STUBS + `
import json
from datetime import datetime, timezone
from pathlib import Path
install_chrys_stubs()
from journal import Journal, replay_result, user_message

published = []
j = Journal("s1", "/tmp", "m1", "Code", lambda ch, frame, sid: published.append((ch, frame, sid)))
j.mode = "manual"
j.host = None
j.injections = {}

# 1. Non-JSON tool arguments and replay_result serialize cleanly via default=str without crashing.
j.begin(user_message([{"type": "text", "text": "run tool"}]))
j.tool("call-1", "write_file", {
    "path": Path("/tmp/demo.txt"),
    "when": datetime(2027, 1, 2, tzinfo=timezone.utc),
    "extra": {"a"},
})
tool_call_ev = [r["event"] for r in j.records if r["event"]["type"] == "tool/call"][-1]
parsed_args = json.loads(tool_call_ev["data"]["arguments"])
assert parsed_args["path"] == "/tmp/demo.txt"
assert "2027-01-02" in parsed_args["when"]
res_text, _ = replay_result({"result": {"file": Path("/tmp/out.log")}})
assert "/tmp/out.log" in res_text

# 2. Compact committed assistant/message stream while keeping live activeAttempt chunks and rendered content blocks intact.
for i in range(40):
    j.delta(f"think-{i} ", kind="reasoning")
for i in range(80):
    j.delta(f"tok-{i} ", kind="text")
mid_snap = j.snapshot()
assert len(mid_snap["assistantStream"]["activeAttempt"]["stream"]) > 100
j.settle()
assert j.active is None and j.blocks == []
committed = [r["event"] for r in j.records if r["event"]["type"] == "assistant/message"][-1]
assert isinstance(committed["data"]["stream"], list)
assert len(committed["data"]["stream"]) == 0, f"expected compacted empty stream, got {len(committed['data']['stream'])}"
blocks = committed["data"]["message"]["content"]
assert len(blocks) == 2
assert blocks[0]["type"] == "reasoning" and "think-0" in blocks[0]["text"] and "think-39" in blocks[0]["text"]
assert blocks[1]["type"] == "text" and "tok-0" in blocks[1]["text"] and "tok-79" in blocks[1]["text"]

# 3. Journal.page() validates beforeSeq, throughSeq, maxMessages, and turnWindow strictly with ValueError (never TypeError).
ok_page = j.page({"beforeSeq": None, "throughSeq": j.seq, "maxMessages": 10, "turnWindow": {"minTurns": 1, "minMessages": 1}})
assert len(ok_page["records"]) > 0
ok_null_win = j.page({"turnWindow": None})
assert len(ok_null_win["records"]) > 0

bad_requests = [
    {"beforeSeq": "3"},
    {"beforeSeq": True},
    {"beforeSeq": 1.5},
    {"throughSeq": "4"},
    {"throughSeq": False},
    {"maxMessages": "10"},
    {"maxMessages": True},
    {"maxMessages": 2.5},
    {"turnWindow": "not-a-dict"},
    {"turnWindow": []},
    {"turnWindow": {"minTurns": "1"}},
    {"turnWindow": {"minTurns": True}},
    {"turnWindow": {"minMessages": 1.2}},
    {"turnWindow": {"minMessages": False}},
    "not-a-dict",
]
for req in bad_requests:
    try:
        j.page(req)
        raise AssertionError(f"expected ValueError for {req!r}")
    except ValueError:
        pass

print(json.dumps({"ok": True}))
`)
  assert.equal(JSON.parse(out).ok, true)
})
