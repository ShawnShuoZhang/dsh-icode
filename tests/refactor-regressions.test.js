import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

import { Config } from '../src/config-schema.js'
import { DshHostRuntime } from '../src/host-runtime.js'
import { DshTools } from '../src/tools.js'
import { Worker } from '../src/worker.js'
import { BridgeRegistry, formatToolError, normalizeUsage } from '../src/bridge-utils.js'
import {
  buildDshContextHandoff,
  isConversationalMessage,
  messageKey,
} from '../src/icode-context-handoff.js'
import { IcodeEngineSwitcher } from '../src/icode-engine-switcher.js'
import { DshSessionSync } from '../src/icode-session-sync.js'
import { IcodeTurnBridge } from '../src/icode-turn-bridge.js'
import { isSupportedNode, platformSupport } from '../scripts/runtime.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const BACKEND = join(ROOT, 'backend')
const PYTHON = process.env.DSH_ICODE_PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
const HAS_ICODE_PYTHON = Boolean(process.env.DSH_ICODE_PYTHON)

function runPython(code, env = {}) {
  const prologue = `import sys\nsys.path.insert(0, ${JSON.stringify(BACKEND)})\nsys.path.insert(0, ${JSON.stringify(ROOT)})\n`
  return execFileSync(PYTHON, ['-I', '-B', '-X', 'utf8', '-c', prologue + code], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  })
}

test('Config schema clears implicit empty-array defaults and keeps ~standard non-enumerable', () => {
  const json = Config.toJSON()
  const toolsRef = json.refs[json.refs[json.uid].dict.tools]
  const allowRef = json.refs[toolsRef.dict.allow]
  const denyRef = json.refs[toolsRef.dict.deny]
  assert.equal(allowRef.meta.default, undefined)
  assert.equal(denyRef.meta.default, undefined)
  assert.equal(Object.keys(Config).includes('~standard'), false)
  assert.equal(typeof Config['~standard'].validate, 'function')
})

test('DshHostRuntime releases sessions, recreates shadow agent on cwd change, and drains on dispose', async () => {
  let created = 0
  let disposed = 0
  let releaseCreate
  const gate = new Promise(r => { releaseCreate = r })
  const agents = {
    async create(opts) {
      const idx = ++created
      if (idx === 3) await gate
      return {
        agent: { id: idx, cwd: opts.meta?.cwd || '' },
        async dispose() { disposed++ },
      }
    },
  }
  const rt = new DshHostRuntime({ getAll: () => [], get: () => null }, { warn() {} })
  rt.attach({ agents })
  const a1 = await rt.agentFor('s1', '/tmp/a')
  assert.equal(a1.cwd, '/tmp/a')
  // Same cwd reuses the shadow agent.
  assert.equal(await rt.agentFor('s1', '/tmp/a'), a1)
  // Changing cwd disposes old shadow agent and creates a fresh one.
  const a2 = await rt.agentFor('s1', '/tmp/b')
  assert.notEqual(a2, a1)
  assert.equal(a2.cwd, '/tmp/b')
  assert.equal(disposed, 1)
  // Explicit release disposes s1 cleanly.
  await rt.release('s1')
  assert.equal(disposed, 2)
  // In-flight creation during dispose() is awaited and disposed cleanly.
  const pendingA3 = rt.agentFor('s2', '/tmp/c')
  const disposePromise = rt.dispose()
  releaseCreate()
  await assert.rejects(pendingA3, /closed|released/i)
  await disposePromise
  assert.equal(disposed, 3)
  await assert.rejects(rt.agentFor('s3', '/tmp/d'), /closed/i)
})

test('DshTools.execute handles empty outcome results, avoids double JSON.stringify, and guards non-array content', async () => {
  const received = []
  const fakeTools = {
    getAll: () => [
      { name: 'echo_args', description: 't', parameters: { type: 'object' } },
      { name: 'empty_outcome', description: 't', parameters: { type: 'object' } },
    ],
    get(name) { return this.getAll().find(t => t.name === name) },
    async execute({ calls }) {
      if (calls[0].name === 'empty_outcome') return { results: [] }
      received.push(calls[0].arguments)
      return { results: [{ result: { isError: false, content: 'not-an-array' } }] }
    },
  }
  const bridge = new DshTools(fakeTools, { enabled: true, allow: ['echo_args', 'empty_outcome'] })
  const ac = new AbortController()
  const ok = await bridge.execute('echo_args', { x: 1 }, ac.signal, { sessionId: 's1' })
  assert.equal(received[0], JSON.stringify({ x: 1 }))
  assert.equal(ok, 'Tool completed without text output.')
  await assert.rejects(bridge.execute('empty_outcome', null, ac.signal, { sessionId: 's1' }), /no result/i)
})

test('Worker fails fast instead of hanging when stdin write fails or worker dies during catalog', async () => {
  let worker
  const tools = {
    async catalog() {
      worker.child = null
      return []
    },
  }
  worker = new Worker(tools, { warn() {}, info() {} })
  worker.ensure = () => {
    if (!worker.child) {
      worker.child = {
        killed: false,
        exitCode: null,
        stdin: { writable: false, destroyed: true, write() { return false } },
      }
    }
  }
  await assert.rejects(worker.call('backend/info', {}), /worker|closed|write|进程|iCode/i)
})

test('i18n avoids Object.prototype interpolation, normalizes underscore locales, and writes rawLocal without double prefix', () => {
  const src = readFileSync(join(ROOT, 'src/i18n.js'), 'utf8')
  const rawStore = new Map()
  const rawLocal = {
    getItem: k => rawStore.get(k) ?? null,
    setItem: (k, v) => rawStore.set(k, String(v)),
    removeItem: k => rawStore.delete(k),
  }
  const sandbox = {
    globalThis: {},
    document: { documentElement: { lang: 'en_US' } },
    navigator: { language: 'zh_CN' },
    localStorage: rawLocal,
    sessionStorage: rawLocal,
    console,
  }
  sandbox.window = sandbox
  sandbox.globalThis = sandbox
  vm.runInNewContext(src, sandbox)
  const i18n = sandbox.__DSH_ICODE_I18N__
  assert.equal(i18n.normalize('zh_CN'), 'zh')
  assert.equal(i18n.normalize('en_US'), 'en')
  // Wrap window.localStorage like boot.js does; rememberLocale must keep using captured rawLocal.
  sandbox.localStorage = {
    getItem: k => rawLocal.getItem('dsh-icode:' + k),
    setItem: (k, v) => rawLocal.setItem('dsh-icode:' + k, v),
    removeItem: k => rawLocal.removeItem('dsh-icode:' + k),
  }
  i18n.rememberLocale('en')
  assert.equal(rawStore.get('dsh-icode:i18n-locale'), 'en')
  assert.equal(rawStore.has('dsh-icode:dsh-icode:i18n-locale'), false)
  // Missing template param must not resolve Object.prototype.toString.
  i18n.EN.__testProto = 'hi {toString} {p0}'
  assert.equal(i18n.translate('en', '__testProto', { p0: 'ok' }), 'hi {toString} ok')
})

test('runtime.js rejects prerelease semver bounds and unsupported Windows arch', () => {
  assert.equal(isSupportedNode('24.22.3-rc.1'), false)
  assert.equal(isSupportedNode('26.13.1-beta.0'), false)
  assert.equal(isSupportedNode('24.22.3'), true)
  const winArm = platformSupport('win32', 'arm64')
  assert.deepEqual(Object.keys(winArm).sort(), ['platform', 'reason', 'supported'])
  assert.equal(winArm.supported, false)
  const winX64 = platformSupport('win32', 'x64')
  assert.deepEqual(Object.keys(winX64).sort(), ['platform', 'reason', 'supported'])
  assert.equal(winX64.supported, true)
})

test('backend helpers validate ints strictly and detect Windows reserved names', () => {
  const out = runPython(`
import json
from backend.helpers import req_int, is_windows_reserved_name

errors = []
for bad in (True, False, 1.5, "3", None):
    try:
        req_int(bad, "x")
    except ValueError:
        errors.append(type(bad).__name__)
assert len(errors) == 5, errors
assert req_int(7, "x") == 7
for name in ("CON", "nul.txt", "COM1", "LPT9.json", "aux "):
    assert is_windows_reserved_name(name), name
for name in ("console.py", "normal.txt", "com10"):
    assert not is_windows_reserved_name(name), name
print(json.dumps({"ok": True}))
`)
  assert.equal(JSON.parse(out).ok, true)
})

test('backend viewlock reclaims stale dangling symlinks and preserves owner inode on release', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-icode-lock-'))
  try {
    const target = join(dir, 'view.json')
    const lockPath = target + '.lock'
    symlinkSync(join(dir, 'nonexistent-target'), lockPath)
    const out = runPython(`
import json, os, pathlib
from backend.viewlock import ViewWriteLock

target = pathlib.Path(${JSON.stringify(target)})
lock_path = target.with_name(target.name + '.lock')
with ViewWriteLock(target, timeout=0.5, stale=0.0) as lk:
    assert lock_path.exists() and not lock_path.is_symlink()
    other = target.with_name('other.lock')
    other.write_text('999999', encoding='utf-8')
    os.replace(other, lock_path)
still_there = lock_path.exists()
content = lock_path.read_text(encoding='utf-8') if still_there else ''
lock_path.unlink(missing_ok=True)
print(json.dumps({"still_there": still_there, "other_kept": content == "999999"}))
`)
    const res = JSON.parse(out)
    assert.equal(res.still_there, true, 'release must not delete a lock replaced by another inode')
    assert.equal(res.other_kept, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('backend draft_keys matches English marker labels and workspaces recovers corrupted order / rejects empty resource path', { skip: !HAS_ICODE_PYTHON }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-icode-py-'))
  try {
    const out = runPython(`
import asyncio, json, pathlib, types
from backend.draft_keys import Draft
from backend.workspaces import Workspaces

draft = Draft()
draft.markers = frozenset({"[Quote 1]", "[Image 2]"})
draft.sync({"text": "see [Quote 1] and [Image 2] here", "cursor": 32, "anchor": 32})
spans = draft.editor_unit_spans()
assert len(spans) == 2, spans

root = pathlib.Path(${JSON.stringify(dir)})
vfile = root / 'dsh-icode' / 'view.json'
vfile.parent.mkdir(parents=True, exist_ok=True)
vfile.write_text(json.dumps({"order": "corrupted-not-a-list", "names": {}}), encoding='utf-8')
store = types.SimpleNamespace(sessions_root=root / 'sessions')
ws = Workspaces(store, {}, lambda *a, **k: None)
assert isinstance(ws.state.get("order"), list)
assert ws.recovery != ""
res = asyncio.run(ws.command("checkResources", {"resources": [{"path": ""}, {"path": "   "}]}))
assert len(res["unavailable"]) == 2, res
print(json.dumps({"spans": len(spans), "recovered": bool(ws.recovery), "empty_rejected": True}))
`)
    const res = JSON.parse(out)
    assert.equal(res.spans, 2)
    assert.equal(res.recovered, true)
    assert.equal(res.empty_rejected, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('boot.js sessionStorage memory fallback returns written values and transportBridge.fetch always returns a Promise', async () => {
  const i18nSrc = readFileSync(join(ROOT, 'src/i18n.js'), 'utf8')
  const contractSrc = readFileSync(join(ROOT, 'src/transport-contract.js'), 'utf8')
  const bootSrc = readFileSync(join(ROOT, 'src/boot.js'), 'utf8')
  let failSession = false
  const backing = new Map()
  const sessionRaw = {
    getItem(k) { if (failSession) throw new Error('quota'); return backing.has(k) ? backing.get(k) : null },
    setItem(k, v) { if (failSession) throw new Error('quota'); backing.set(k, String(v)) },
    removeItem(k) { if (failSession) throw new Error('quota'); backing.delete(k) },
  }
  const docEl = { attributes: new Map(), setAttribute(k, v) { this.attributes.set(k, v) }, toggleAttribute() {}, style: { setProperty() {}, removeProperty() {} }, dataset: {} }
  const win = {
    location: { protocol: 'http:', hostname: '127.0.0.1', origin: 'http://127.0.0.1:5555', href: 'http://127.0.0.1:5555/?dsh-icode-view=1' },
    frameElement: { id: 'dsh-icode-view', hidden: false, inert: false },
    document: { baseURI: 'http://127.0.0.1:5555/', documentElement: docEl, body: { append() {} }, readyState: 'complete', createElement: () => ({ setAttribute() {}, append() {}, remove() {}, style: {} }) },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: sessionRaw,
    fetch: async () => Response.json({ ok: true }),
    HTMLAnchorElement: { prototype: { click() {} } },
    navigator: {},
    URL, Request, Response, DOMException, crypto,
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    console: { warn() {} },
  }
  win.window = win
  win.parent = win
  win.globalThis = win
  vm.runInNewContext(i18nSrc, win)
  vm.runInNewContext(contractSrc, win)
  vm.runInNewContext(bootSrc, win)

  failSession = true
  win.sessionStorage.setItem('k', 'v1')
  assert.equal(win.sessionStorage.getItem('k'), 'v1', 'sessionStorage must read back from memory after backing fails')
  const deniedPromise = win.__DSH_TRANSPORT__.fetch('api/unknown/future', { method: 'POST', body: '{"rpcId":"x"}' })
  assert.equal(typeof deniedPromise?.then, 'function', 'transportBridge.fetch must always return a Promise')
  const res = await deniedPromise
  const body = await res.json()
  assert.equal(body.result.ok, false)
  const badJsonRes = await win.__DSH_TRANSPORT__.fetch('api/session/prompt', { method: 'POST', body: '{not-json' })
  assert.equal(badJsonRes.status, 400)
})

test('style.css allows pointer-events on notice action buttons and support-ui avoids element string coercion', () => {
  const style = readFileSync(join(ROOT, 'src/style.css'), 'utf8')
  assert.match(style, /\.di-notice button\s*\{[^}]*pointer-events\s*:\s*auto/)
  const support = readFileSync(join(ROOT, 'src/support-ui.js'), 'utf8')
  assert.doesNotMatch(support, /code\(item\.feature\)\s*\+/)
})

test('backend rpc infrastructure enforces exact-over-prefix precedence, middleware locking, ActionRouter, TypeDispatcher and StreamHub', () => {
  const out = runPython(`
import asyncio, json
from backend.rpc import ActionRouter, RpcContext, RpcRouter, StreamHub, TypeDispatcher, session_route

async def main():
    router = RpcRouter()
    router.register_static({"opt/read": ["ok"]})
    router.register_dsh_only({"schedule/catalog": "计划任务"})

    @router.command("backend/info", require_compat=False)
    def info(ctx):
        return {"compat": False, "method": ctx.method}

    @router.command("session/special")
    def exact_session(ctx):
        return {"route": "exact"}

    @router.prefix("session/")
    def prefix_session(ctx):
        return {"route": "prefix", "action": ctx.action}

    # Duplicate command registration fails fast at boot time.
    dup_rejected = False
    try:
        @router.command("session/special")
        def _dup(ctx):
            return {}
    except ValueError:
        dup_rejected = True
    assert dup_rejected

    # require_compat=False bypasses compat gate; other commands enforce it.
    def fail_compat():
        raise RuntimeError("compat-closed")

    res_info = await router.dispatch_command(RpcContext(None, "backend/info", {}, {}, []), fail_compat)
    assert res_info == {"compat": False, "method": "backend/info"}

    gated = False
    try:
        await router.dispatch_command(RpcContext(None, "session/special", {}, {}, []), fail_compat)
    except RuntimeError:
        gated = True
    assert gated

    # Exact route beats prefix route; unknown session/* falls through to prefix with action set.
    noop = lambda: None
    assert (await router.dispatch_command(RpcContext(None, "session/special", {}, {}, []), noop)) == {"route": "exact"}
    assert (await router.dispatch_command(RpcContext(None, "session/other", {}, {}, []), noop)) == {"route": "prefix", "action": "other"}
    assert (await router.dispatch_command(RpcContext(None, "opt/read", {}, {}, []), noop)) == ["ok"]

    dsh_err = ""
    try:
        await router.dispatch_command(RpcContext(None, "schedule/catalog", {}, {}, []), noop)
    except ValueError as exc:
        dsh_err = str(exc)
    assert "schedule/catalog" in dsh_err

    # session_route middleware: allow_missing, history, lock, refresh_if_detached
    events = []
    class FakeChat:
        def __init__(self, sid):
            self.id = sid
            self.native_id = "n1"
            self.host = None
            self.running = False
            self.lock = asyncio.Lock()
        async def history(self):
            events.append("history")

    class FakeApp:
        def __init__(self):
            self.chats = {"s1": FakeChat("s1")}
        def chat(self, sid):
            return self.chats[sid]
        async def refresh(self):
            events.append("refresh")

    @session_route(lock=True, history=True, refresh_if_detached=True)
    async def guarded(ctx):
        assert ctx.chat.lock.locked()
        events.append("handler")
        return ctx.chat.id

    @session_route(allow_missing=True)
    def optional_missing(ctx):
        return {"found": ctx.chat.id}

    app = FakeApp()
    assert await guarded(RpcContext(app, "session/prompt", {}, {"sessionId": "s1"}, [])) == "s1"
    assert events == ["refresh", "history", "handler"]
    assert await optional_missing(RpcContext(app, "session/header", {}, {"sessionId": "gone"}, [])) == {"missing": True}

    # ActionRouter & TypeDispatcher MRO resolution
    actions = ActionRouter()
    @actions.handle("ping")
    def _ping(v):
        return v + 1
    assert await actions.dispatch("ping", 41) == 42

    class BaseEvt: pass
    class SubEvt(BaseEvt): pass
    td = TypeDispatcher()
    @td.on(BaseEvt)
    def _on_base(acc, obj):
        acc.append(type(obj).__name__)
    seen = []
    td.dispatch(seen, SubEvt())
    assert seen == ["SubEvt"]

    # StreamHub scoped pub/sub
    sent = []
    hub = StreamHub(lambda **m: sent.append(m))
    hub.reserve("st1")
    hub.reserve("st2")
    hub.attach("st1", "session/follow", "s1", {"init": 1})
    hub.attach("st2", "session/follow", "s2", {"init": 2})
    hub.publish("session/follow", {"delta": "x"}, session="s1")
    assert [m for m in sent if m["value"] == {"delta": "x"}] == [{"kind": "data", "id": "st1", "value": {"delta": "x"}}]

    print(json.dumps({"ok": True}))

asyncio.run(main())
`)
  assert.equal(JSON.parse(out).ok, true)
})

test('bridge-utils formatToolError preserves distinct code tokens while deduplicating exact codes, and BridgeRegistry isolates contexts', () => {
  assert.equal(
    formatToolError({ isError: true, error: { message: '', info: { code: 'DENIED', reason: 'approval policy denied' } }, content: [] }),
    'approval policy denied (DENIED)',
  )
  assert.equal(
    formatToolError({ isError: true, error: { message: 'E_FAIL: boom', info: { code: 'E_FAIL' } }, content: [] }),
    'E_FAIL: boom',
  )
  assert.equal(
    formatToolError({ isError: true, error: { message: 'boom', info: { code: 'E_FAIL' } }, content: [] }),
    'boom (E_FAIL)',
  )
  assert.deepEqual(
    normalizeUsage({ input_tokens: 10, output_tokens: 5, cache_read_tokens: 3 }),
    { inputTokens: 10, outputTokens: 5, cacheReadTokens: 3 },
  )

  const agentA = { id: 'session-a' }
  const agentB = { id: 'session-b' }
  const bridgeA = { id: 'A', awaitNativeTool() {} }
  const bridgeB = { id: 'B', awaitNativeTool() {} }
  BridgeRegistry.register(agentA, bridgeA)
  BridgeRegistry.register(agentB, bridgeB)
  try {
    assert.equal(BridgeRegistry.resolve(null, agentA, agentA.id), bridgeA)
    assert.equal(BridgeRegistry.resolve(null, agentB, agentB.id), bridgeB)
    const ctxOverride = { get: key => (key === 'icodeTurnBridge' ? bridgeB : undefined) }
    assert.equal(BridgeRegistry.resolve(ctxOverride, agentA, agentA.id), bridgeB)
  } finally {
    BridgeRegistry.unregister(agentA, bridgeA)
    BridgeRegistry.unregister(agentB, bridgeB)
  }
  assert.equal(BridgeRegistry.resolve(null, agentA, agentA.id), null)
})

test('IcodeTurnBridge flushes intermediate step usage before tool-calls and honors dsh-tool-cancel', async () => {
  const sentResults = []
  let streamSinks = null
  const worker = {
    open(_method, _args, sinks) {
      streamSinks = sinks
      return () => {}
    },
    call: async () => ({}),
    sendToolResult(id, payload) { sentResults.push({ id, payload }) },
    sendBridgeReply() {},
  }
  const fakeCtx = {
    get: () => undefined,
    on: () => () => {},
  }
  const bridge = new IcodeTurnBridge(fakeCtx, worker)
  const agent = { id: 'sess-step-usage', session: { header: { agentPreset: 'icode', cwd: '/tmp' } } }

  const gen = bridge.runStepStream(agent, {
    provider: 'icode',
    model: 'ic-test',
    messages: [{ id: 'u1', role: 'user', content: [{ type: 'text', text: 'go' }] }],
    tools: [],
  })

  // Step 1: emit usage + two DSH tool calls, then cancel the second one out-of-band.
  const firstStepPromise = (async () => {
    const out = []
    for await (const chunk of gen) out.push(chunk)
    return out
  })()

  await new Promise(r => setTimeout(r, 10))
  streamSinks.send({ type: 'usage', usage: { inputTokens: 20, outputTokens: 7 } })
  streamSinks.send({ type: 'dsh-tool-call', bridgeId: 'b1', callId: 'c1', name: 'tool_a', args: {} })
  streamSinks.send({ type: 'dsh-tool-call', bridgeId: 'b2', callId: 'c2', name: 'tool_b', args: {} })
  const step1Chunks = await firstStepPromise
  const usageChunk = step1Chunks.find(c => c.type === 'usage')
  const finishChunk = step1Chunks.at(-1)
  assert.deepEqual(usageChunk, { type: 'usage', usage: { inputTokens: 20, outputTokens: 7 } })
  assert.deepEqual(finishChunk, { type: 'finish', reason: { kind: 'tool-calls' } })

  // Cancel c2 before Step 2 continues; Step 2 must only reply for c1.
  streamSinks.send({ type: 'dsh-tool-cancel', bridgeId: 'b2', callId: 'c2' })
  const step2Promise = (async () => {
    const out = []
    for await (const chunk of bridge.runStepStream(agent, {
      provider: 'icode',
      model: 'ic-test',
      messages: [
        { id: 'u1', role: 'user', content: [{ type: 'text', text: 'go' }] },
        { id: 'a1', role: 'assistant', content: [{ type: 'tool-call', id: 'c1', name: 'tool_a', arguments: '{}' }] },
        { id: 't1', role: 'tool', toolCallId: 'c1', isError: false, content: [{ type: 'text', text: 'ok-1' }] },
      ],
      tools: [],
    })) out.push(chunk)
    return out
  })()

  await new Promise(r => setTimeout(r, 10))
  streamSinks.send({ type: 'turn-end', status: 'completed', finalText: 'done' })
  await step2Promise
  assert.equal(sentResults.length, 1, 'cancelled bridge call c2 must not receive a stale tool-result')
  assert.equal(sentResults[0].id, 'b1')
  assert.equal(sentResults[0].payload.result, 'ok-1')
})

test('Python native_bridge BindingStore handles ViewWriteLock ValueError and convert_llm_messages preserves array ToolMessage tool_call_id', { skip: !HAS_ICODE_PYTHON }, () => {
  const out = runPython(`
import json, types
from backend.native_bridge import BindingStore, convert_llm_messages

class FakeSpaces:
    def __init__(self):
        self.state = {}
        self.aliases = {}
        self.mapping = {}
        self.native = {}
        self.entries = {}
    def save(self):
        raise ValueError("view lock timeout")

debug_logs = []
app = types.SimpleNamespace(spaces=FakeSpaces(), debug=lambda *a: debug_logs.append(a))
store = BindingStore(app)
fake_chat = types.SimpleNamespace(id="dsh-1", native_id="nat-1", cwd="/tmp", model="m1", preset="Code", mode="manual")
# Must swallow ValueError cleanly instead of crashing turn lifecycle.
store.persist(fake_chat)
assert store.get("dsh-1")["nativeId"] == "nat-1"
assert len(debug_logs) == 1

class FakeContent:
    def __init__(self, kind, **kw):
        self.kind = kind
        self.kw = kw
    @classmethod
    def from_text(cls, text): return cls("text", text=text)
    @classmethod
    def from_function_call(cls, **kw): return cls("function_call", **kw)
    @classmethod
    def from_function_result(cls, **kw): return cls("function_result", **kw)

class FakeMessage:
    def __init__(self, role, contents):
        self.role = role
        self.contents = contents

fake_kernel = types.SimpleNamespace(Message=FakeMessage, Content=FakeContent)
msgs = convert_llm_messages({
    "messages": [
        {"role": "user", "content": [{"type": "text", "text": "hi"}]},
        {"role": "assistant", "content": [{"type": "tool-call", "id": "call_9", "name": "demo", "arguments": "{}"}]},
        {"role": "tool", "toolCallId": "call_9", "content": [{"type": "text", "text": "line1"}, {"type": "text", "text": "line2"}]},
    ]
}, kernel_mod=fake_kernel)
assert len(msgs) == 3
assert msgs[2].role == "tool"
assert len(msgs[2].contents) == 1
assert msgs[2].contents[0].kind == "function_result"
assert msgs[2].contents[0].kw == {"call_id": "call_9", "result": "line1\\nline2"}
print(json.dumps({"ok": True}))
`)
  assert.equal(JSON.parse(out).ok, true)
})

test('IcodeTurnBridge unblocks awaitNativeTool on crash/turn-end, resets emittedAnswerText on discard, and parses {agent} on agent/disposed', async () => {
  const listeners = new Map()
  let streamSinks = null
  const worker = {
    open(_method, _args, sinks) {
      streamSinks = sinks
      return () => {}
    },
    call: async () => ({}),
    sendToolResult() {},
    sendBridgeReply() {},
  }
  const fakeCtx = {
    get: () => undefined,
    on(event, fn) {
      listeners.set(event, fn)
      return () => listeners.delete(event)
    },
    effect() {},
  }
  const bridge = new IcodeTurnBridge(fakeCtx, worker)
  bridge.install(fakeCtx)
  const agent = { id: 'sess-unblock', session: { header: { agentPreset: 'icode', cwd: '/tmp' } } }

  const step1 = (async () => {
    const out = []
    for await (const chunk of bridge.runStepStream(agent, {
      provider: 'icode',
      model: 'ic-test',
      messages: [{ id: 'u1', role: 'user', content: [{ type: 'text', text: 'run' }] }],
      tools: [],
    })) out.push(chunk)
    return out
  })()

  await new Promise(r => setTimeout(r, 10))
  streamSinks.send({ type: 'text-delta', text: 'draft-1' })
  streamSinks.send({ type: 'discard' })
  streamSinks.send({ type: 'native-tool-start', callId: 'nat-1', name: 'bash', args: { command: 'echo hi' } })
  const chunks = await step1
  assert.equal(chunks.at(-1)?.reason?.kind, 'tool-calls')

  // Simulate DSH awaiting awaitNativeTool while the Python worker crashes.
  const waiting = bridge.awaitNativeTool('sess-unblock', 'nat-1', new AbortController().signal)
  streamSinks.fail(new Error('worker crashed'))
  const settled = await waiting
  assert.equal(settled.isError, true)
  assert.match(String(settled.result), /worker crashed/i)

  // Verify agent/disposed accepts DSH 0.4 { agent: { id } } payload shape.
  const onDisposed = listeners.get('agent/disposed')
  assert.equal(typeof onDisposed, 'function')
  bridge.sessionMeta.set('sess-unblock', { preset: 'icode' })
  onDisposed({ agent: { id: 'sess-unblock' } })
  assert.equal(bridge.getSessionMeta('sess-unblock'), null)
})

test('scripts/start.js overlay rewrite handles Windows CRLF line endings cleanly', () => {
  const startSrc = readFileSync(join(ROOT, 'scripts/start.js'), 'utf8')
  assert.match(startSrc, /dsh-icode\(\\r\?\)\$\/m/)
  assert.match(startSrc, /dsh-icode\\\/native-tools\(\\r\?\)\$\/m/)
  const crlfPatch = '    - id: dsh-icode\r\n      name: dsh-icode\r\n          - id: t\r\n            name: dsh-icode/native-tools\r\n'
  const rewritten = crlfPatch
    .replace(/^(\s*name:\s*)dsh-icode(\r?)$/m, '$1"file:///entry.js"$2')
    .replace(/^(\s*name:\s*)dsh-icode\/native-tools(\r?)$/m, '$1"file:///native.js"$2')
  assert.match(rewritten, /name: "file:\/\/\/entry\.js"\r\n/)
  assert.match(rewritten, /name: "file:\/\/\/native\.js"\r\n/)
})

test('icode-context-handoff filters non-conversational messages, deduplicates synced keys, and bounds budget', () => {
  assert.equal(isConversationalMessage({ role: 'user', content: [{ type: 'text', text: 'hi' }] }), true)
  assert.equal(isConversationalMessage({ role: 'user', source: { kind: 'command' }, content: [{ type: 'text', text: '/help' }] }), true)
  assert.equal(isConversationalMessage({ role: 'user', source: { kind: 'runtime-context' }, content: [{ type: 'text', text: 'ctx' }] }), false)
  assert.equal(isConversationalMessage({ role: 'developer', content: [{ type: 'text', text: 'dev' }] }), false)
  assert.equal(isConversationalMessage({ role: 'system', content: [{ type: 'text', text: 'sys' }] }), false)

  assert.equal(messageKey({ id: 'msg-42', role: 'user', content: 'x' }, 0), 'msg-42')
  const anonKeyA = messageKey({ role: 'user', content: [{ type: 'text', text: 'same' }] }, 3)
  const anonKeyB = messageKey({ role: 'user', content: [{ type: 'text', text: 'same' }] }, 3)
  assert.equal(anonKeyA, anonKeyB)

  const messages = [
    { id: 'u1', role: 'user', content: [{ type: 'text', text: 'Inspect alpha.js' }] },
    { id: 'rt1', role: 'user', source: { kind: 'runtime-context' }, content: [{ type: 'text', text: 'ephemeral' }] },
    {
      id: 'a1',
      role: 'assistant',
      content: [
        { type: 'text', text: 'Checking file.' },
        { type: 'tool-call', id: 'tc1', name: 'read_file', arguments: JSON.stringify({ file_path: 'src/alpha.js' }) },
      ],
    },
    { id: 't1', role: 'tool', toolCallId: 'tc1', toolName: 'read_file', content: [{ type: 'text', text: 'export const x = 1' }] },
    { id: 'u2', role: 'user', content: [{ type: 'text', text: 'Now refactor it in iCode' }] },
  ]
  const syncedSet = new Set()
  const first = buildDshContextHandoff({ messages, newUserMessages: [messages[4]], syncedSet })
  assert.equal(first.turnCount, 1)
  assert.equal(first.messageCount, 3)
  assert.deepEqual(first.syncedIds, ['u1', 'a1', 't1'])
  assert.match(first.text, /<dsh_context_handoff turns="1">/)
  assert.match(first.text, /Files referenced: src\/alpha\.js/)
  assert.doesNotMatch(first.text, /ephemeral/)

  // Already-synced keys yield empty handoff.
  for (const id of first.syncedIds) syncedSet.add(id)
  const second = buildDshContextHandoff({ messages, newUserMessages: [messages[4]], syncedSet })
  assert.equal(second.text, '')
  assert.equal(second.messageCount, 0)

  // Pure iCode continuation marks prior keys synced without emitting handoff XML.
  const pureSet = new Set()
  const pure = buildDshContextHandoff({
    messages,
    newUserMessages: [messages[4]],
    syncedSet: pureSet,
    pureIcodeContinuation: true,
  })
  assert.equal(pure.text, '')
  assert.equal(pure.pureIcodeSync, true)
  assert.deepEqual(pure.syncedIds, ['u1', 'a1', 't1'])
  assert.equal(pureSet.has('a1'), true)

  // Budget truncation keeps valid closing XML tag within maxChars.
  const longMessages = Array.from({ length: 10 }, (_, idx) => ({
    id: `m-${idx}`,
    role: idx % 2 === 0 ? 'user' : 'assistant',
    content: [{ type: 'text', text: `Turn ${idx}: ` + 'x'.repeat(300) }],
  }))
  const bounded = buildDshContextHandoff({
    messages: [...longMessages, { id: 'new-u', role: 'user', content: [{ type: 'text', text: 'go' }] }],
    newUserMessages: [{ id: 'new-u', role: 'user', content: [{ type: 'text', text: 'go' }] }],
    syncedSet: new Set(),
    maxChars: 900,
  })
  assert.ok(bounded.text.length <= 900, `handoff exceeded maxChars: ${bounded.text.length}`)
  assert.match(bounded.text, /<\/dsh_context_handoff>$/)
})

test('IcodeEngineSwitcher guards busy switches, preserves paired model memory, and tracks incremental handoff counts', async () => {
  const rpcCalls = []
  const broadcasts = []
  let activeTurn = false
  let recomposedTo = null
  let currentModel = { provider: 'deepseek', model: 'deepseek-chat' }
  const agent = {
    id: 'sess-switch',
    ctx: {},
    session: {
      id: 'sess-switch',
      header: { agentPreset: 'standard', cwd: '/repo' },
      messages: [
        { id: 'u1', role: 'user', content: [{ type: 'text', text: 'hello from dsh' }] },
        { id: 'a1', role: 'assistant', content: [{ type: 'text', text: 'hi from dsh' }] },
      ],
    },
    model: {
      current: () => currentModel,
      select: sel => { currentModel = sel },
    },
  }
  const fakeCtx = {
    get(name) {
      if (name === 'agents') return { get: id => (id === 'sess-switch' ? agent : undefined), list: () => [agent] }
      if (name === 'agentPresets') {
        return {
          defaultId: 'standard',
          config: { selectedDefault: { set(val) { this.value = val } } },
          select: async () => { throw new Error('agent-preset/locked') },
          recompose: async (_ctx, preset) => { recomposedTo = preset },
          composedPreset: () => recomposedTo || 'standard',
        }
      }
      if (name === 'llm') {
        return {
          listProviders: () => [{ id: 'deepseek' }, { id: 'icode' }],
          listModels: async provider => provider === 'icode' ? [{ id: 'ic-pro' }] : [{ id: 'deepseek-chat' }],
        }
      }
      return undefined
    },
  }
  const worker = {
    async call(method, args) {
      rpcCalls.push({ method, args })
      if (method === 'bridge/engines') return { defaultEngine: 'dsh', sessions: {} }
      return { ok: true }
    },
  }
  const switcher = new IcodeEngineSwitcher(fakeCtx, worker, {
    isTurnActive: () => activeTurn,
    getDefaultIcodeModel: () => 'ic-pro',
    broadcastSse: (event, payload) => broadcasts.push({ event, payload }),
  })

  // Busy turn blocks switching.
  activeTurn = true
  await assert.rejects(switcher.switchEngine('sess-switch', 'icode'), /切换|运行|turn|busy/i)
  activeTurn = false

  // Switch DSH -> iCode remembers deepseek-chat and selects ic-pro.
  const toIcode = await switcher.switchEngine('sess-switch', 'icode', { setDefault: true })
  assert.equal(toIcode.engine, 'icode')
  assert.equal(toIcode.previousEngine, 'dsh')
  assert.equal(recomposedTo, 'icode')
  assert.deepEqual(currentModel, { provider: 'icode', model: 'ic-pro' })
  assert.deepEqual(toIcode.lastDshModel, { provider: 'deepseek', model: 'deepseek-chat' })
  assert.ok(broadcasts.some(b => b.event === 'icode/engine-changed'))
  assert.ok(broadcasts.some(b => b.event === 'icode/default-engine' && b.payload.engine === 'icode'))

  // Handoff built once for prior DSH turns, then 0 on pure iCode continuation.
  const u2 = { id: 'u2', role: 'user', content: [{ type: 'text', text: 'continue in icode' }] }
  const h1 = switcher.prepareIcodeTurnHandoff('sess-switch', [...agent.session.messages, u2], [u2])
  assert.equal(h1.turnCount, 1)
  assert.match(h1.text, /hello from dsh/)
  switcher.commitIcodeTurnStart('sess-switch', h1, [...agent.session.messages, u2], [u2])
  assert.equal(switcher.getContextStatus('sess-switch', agent).contextHandoffs, 1)

  const u3 = { id: 'u3', role: 'user', content: [{ type: 'text', text: 'next icode step' }] }
  const h2 = switcher.prepareIcodeTurnHandoff('sess-switch', [...agent.session.messages, u2, u3], [u3])
  assert.equal(h2.text, '')
  assert.equal(h2.pureIcodeSync, true)

  // Switch iCode -> DSH restores paired deepseek-chat model.
  const toDsh = await switcher.switchEngine('sess-switch', 'dsh')
  assert.equal(toDsh.engine, 'dsh')
  assert.deepEqual(currentModel, { provider: 'deepseek', model: 'deepseek-chat' })
  assert.deepEqual(toDsh.lastIcodeModel, { provider: 'icode', model: 'ic-pro' })
  assert.ok(rpcCalls.some(c => c.method === 'bridge/setEngine'))
})

test('Worker.restart stops the existing child cleanly, invokes ensure(), and rejects after close()', async () => {
  const worker = new Worker(null, { warn() {}, info() {} })
  let endedStdin = false
  let ensuredCount = 0
  let closeHandler = null
  const fakeChild = {
    stdin: {
      end() {
        endedStdin = true
        queueMicrotask(() => {
          worker.child = undefined
          closeHandler?.()
        })
      },
    },
    once(event, fn) { if (event === 'close') closeHandler = fn },
    kill() {},
  }
  worker.child = fakeChild
  worker.ensure = () => { ensuredCount++ }

  await worker.restart()
  assert.equal(endedStdin, true)
  assert.equal(ensuredCount, 1)

  await worker.close()
  await assert.rejects(worker.restart(), /unloaded/)
})

test('IcodeTurnBridge forwards 4-channel DSH plugin context on turn start and mid-turn step updates', async () => {
  let openArgs = null
  let streamSinks = null
  const sentResults = []
  const rpcCalls = []
  const worker = {
    open(_method, args, sinks) {
      openArgs = args
      streamSinks = sinks
      return () => {}
    },
    async call(method, args) {
      rpcCalls.push({ method, args })
      return {}
    },
    sendToolResult(id, payload) { sentResults.push({ id, payload }) },
    sendBridgeReply() {},
  }
  const bridge = new IcodeTurnBridge({ get: () => undefined, on: () => () => {} }, worker)
  const agent = { id: 'sess-4ch', session: { header: { agentPreset: 'icode', cwd: '/tmp' } } }

  const step1Promise = (async () => {
    const out = []
    for await (const chunk of bridge.runStepStream(agent, {
      provider: 'icode',
      model: 'ic-test',
      systemPrompt: 'Plugin system rule alpha',
      messages: [
        { id: 'dev1', role: 'developer', content: [{ type: 'text', text: 'Skill developer rule beta' }] },
        { id: 'rt1', role: 'user', source: { kind: 'runtime-context' }, content: [{ type: 'text', text: 'Active IDE file: foo.ts' }] },
        { id: 'u1', role: 'user', content: [{ type: 'text', text: 'Run plugin tool' }] },
      ],
      tools: [{ name: 'plugin_check', description: 'Check', parameters: { type: 'object' } }],
    })) out.push(chunk)
    return out
  })()

  await new Promise(r => setTimeout(r, 10))
  assert.deepEqual(openArgs.dshInstructions, ['Plugin system rule alpha', 'Skill developer rule beta'])
  assert.equal(openArgs.dshRuntimeContext, 'Active IDE file: foo.ts')
  assert.deepEqual(openArgs.dshTools.map(t => t.name), ['plugin_check'])

  streamSinks.send({ type: 'dsh-tool-call', bridgeId: 'b1', callId: 'c1', name: 'plugin_check', args: {} })
  await step1Promise

  const step2Promise = (async () => {
    const out = []
    for await (const chunk of bridge.runStepStream(agent, {
      provider: 'icode',
      model: 'ic-test',
      systemPrompt: 'Plugin system rule alpha',
      messages: [
        { id: 'dev1', role: 'developer', content: [{ type: 'text', text: 'Skill developer rule beta' }] },
        { id: 'rt1', role: 'user', source: { kind: 'runtime-context' }, content: [{ type: 'text', text: 'Active IDE file: foo.ts' }] },
        { id: 'u1', role: 'user', content: [{ type: 'text', text: 'Run plugin tool' }] },
        { id: 'a1', role: 'assistant', content: [{ type: 'tool-call', id: 'c1', name: 'plugin_check', arguments: '{}' }] },
        { id: 't1', role: 'tool', toolCallId: 'c1', isError: false, content: [{ type: 'text', text: 'ok' }] },
        { id: 'rt2', role: 'user', source: { kind: 'runtime-context' }, content: [{ type: 'text', text: 'Updated runtime alert: lint changed' }] },
      ],
      tools: [{ name: 'plugin_check', description: 'Check', parameters: { type: 'object' } }],
    })) out.push(chunk)
    return out
  })()

  await new Promise(r => setTimeout(r, 10))
  streamSinks.send({ type: 'turn-end', status: 'completed', finalText: 'done' })
  await step2Promise
  assert.equal(sentResults.length, 1)
  assert.equal(sentResults[0].payload.result, 'ok')
  const steerCall = rpcCalls.find(c => c.method === 'bridge/steer')
  assert.ok(steerCall, 'mid-turn runtime-context update must be forwarded via bridge/steer')
  assert.match(steerCall.args.text, /Updated runtime alert: lint changed/)
})

test('unbound-session allow_missing handles empty sessionId, settings info icon stays upright, and DSH hides iCode-only view tabs', () => {
  const out = runPython(`
import asyncio, json
from backend.rpc import RpcContext, session_route

async def main():
    class FakeApp:
        chats = {}
        async def resolve_chat(self, sid):
            raise ValueError("not found")

    @session_route(allow_missing=True)
    def opt(ctx):
        return {"found": ctx.chat.id}

    assert await opt(RpcContext(FakeApp(), "session/header", {}, {"sessionId": ""}, [])) == {"missing": True}
    assert await opt(RpcContext(FakeApp(), "session/sidebar", {}, {}, [])) == {"missing": True}
    assert await opt(RpcContext(FakeApp(), "session/header", {}, {"sessionId": "unbound-dsh"}, [])) == {"missing": True}
    print(json.dumps({"ok": True}))

asyncio.run(main())
`)
  assert.equal(JSON.parse(out).ok, true)

  const styleCss = readFileSync(join(ROOT, 'src/style.css'), 'utf8')
  const settingsCss = readFileSync(join(ROOT, 'src/settings.css'), 'utf8')
  const panelJs = readFileSync(join(ROOT, 'src/panel.js'), 'utf8')
  const mgmtJs = readFileSync(join(ROOT, 'src/management-ui.js'), 'utf8')
  assert.match(styleCss, /\[data-di-icode-only-tab="true"\]/)
  assert.match(styleCss, /\.di-notice-stack/)
  assert.doesNotMatch(settingsCss, /details\.di-pref-info\[open\]\s+summary\s*\{[^}]*rotate\(180deg\)/)
  assert.match(panelJs, /class:'di-select-trigger'/)
  assert.match(mgmtJs, /tr\('k1797'\)/)
  assert.match(mgmtJs, /tr\('k1798'\)/)

  const clientJs = readFileSync(join(ROOT, 'src/client.js'), 'utf8')
  assert.doesNotMatch(clientJs, /bar\.scrollWidth > bar\.clientWidth \+ 1/)
  assert.doesNotMatch(clientJs, /parentOverflowing/)
})

test('DshSessionSync synchronizes DSH permissions, titles, cwd, and unbinds cleanly on session removal', async () => {
  let currentPreset = 'danger-full-access'
  let currentTitle = { title: 'My Session', source: { kind: 'user' } }
  const rpcCalls = []
  const broadcasts = []
  const session = { id: 'sess-sync-1' }
  const agent = { id: 'sess-sync-1', session, model: { current: () => ({ provider: 'icode', model: 'ic-1' }) } }
  const ctx = {
    get(name) {
      if (name === 'agents') return { get: id => (id === 'sess-sync-1' ? agent : null) }
      if (name === 'permissionPresets') {
        return {
          names: ['workspace-write', 'danger-full-access'],
          current: () => currentPreset,
          specOf: n => ({ approval: n === 'danger-full-access' ? 'never' : 'ask' }),
          set: (_s, next) => { currentPreset = next },
        }
      }
      if (name === 'sessionTitle') {
        return {
          get: () => currentTitle,
          rename: (_s, next) => { currentTitle = { title: next, source: { kind: 'user' } } },
        }
      }
      return null
    },
  }
  const worker = { call: async (method, args) => { rpcCalls.push({ method, args }); return { ok: true } } }
  const sync = new DshSessionSync(ctx, worker, {
    switcher: { isIcodeAgent: () => true },
    resolveCwd: () => '/tmp/demo',
    broadcastSse: (ev, payload) => broadcasts.push({ ev, payload }),
  })

  assert.equal(sync.resolveEffectiveIcodeMode(agent), 'bypass')
  assert.deepEqual(sync.readDshTitle(agent), { title: 'My Session', custom: true })

  // Switching iCode -> manual updates DSH permission preset to workspace-write and emits SSE.
  const res = sync.syncIcodeModeToDsh('sess-sync-1', 'manual')
  assert.deepEqual(res, { synced: true, mode: 'manual' })
  assert.equal(currentPreset, 'workspace-write')
  assert.equal(broadcasts.at(-1)?.ev, 'icode/bridge-state')
  assert.equal(broadcasts.at(-1)?.payload?.mode, 'manual')

  // Reverse title sync updates DSH SessionTitleService cleanly.
  assert.equal(sync.syncIcodeTitleToDsh('sess-sync-1', 'Renamed Title'), true)
  assert.equal(currentTitle.title, 'Renamed Title')

  // Session removal fires bridge/unbind and clears internal tracking.
  sync.forgetSession('sess-sync-1', { unbind: true })
  await new Promise(r => setTimeout(r, 10))
  assert.ok(rpcCalls.some(c => c.method === 'bridge/unbind' && c.args.sessionId === 'sess-sync-1'))
  assert.equal(sync.explicitIcodeMode.has('sess-sync-1'), false)
})
