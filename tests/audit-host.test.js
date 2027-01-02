import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { apply as applyPlugin, createNativeToolsView } from '../src/index.js'
import {
  classifyUserMessage,
  extractLatestRuntimeContext,
  extractStepContextUpdates,
} from '../src/bridge-utils.js'
import { ICODE_COMMAND_DEFINITIONS, registerIcodeCommands } from '../src/icode-commands.js'
import {
  buildDshContextHandoff,
  formatDshContextHandoff,
  isConversationalMessage,
} from '../src/icode-context-handoff.js'
import { IcodeEngineSwitcher } from '../src/icode-engine-switcher.js'
import { IcodeLlmAdapter } from '../src/icode-llm-adapter.js'
import { IcodeTurnBridge } from '../src/icode-turn-bridge.js'
import { DshTools } from '../src/tools.js'
import { Worker } from '../src/worker.js'

const tick = (ms = 10) => new Promise(resolve => setTimeout(resolve, ms))

async function withTimeout(promise, ms, label) {
  let timer = null
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out after ${ms}ms: ${label}`)), ms)
    timer.unref?.()
  })
  try {
    return await Promise.race([promise, timeout])
  } finally {
    if (timer !== null) clearTimeout(timer)
  }
}

async function drainStream(gen) {
  const chunks = []
  for await (const chunk of gen) chunks.push(chunk)
  return chunks
}

function createMockSseRes() {
  const res = new EventEmitter()
  res.statusCode = null
  res.headers = null
  res.headersSent = false
  res.destroyed = false
  res.writableEnded = false
  res.chunks = []
  res.writeHead = (code, headers = {}) => {
    res.statusCode = code
    res.headers = headers
    res.headersSent = true
    return res
  }
  res.flushHeaders = () => {}
  res.flush = () => {}
  res.write = chunk => {
    res.chunks.push(String(chunk))
    return true
  }
  res.end = chunk => {
    if (chunk !== undefined) res.chunks.push(String(chunk))
    res.writableEnded = true
    res.emit('close')
    return res
  }
  return res
}

function createMockRpcReq(body) {
  const buf = Buffer.from(JSON.stringify(body), 'utf8')
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    async *[Symbol.asyncIterator]() {
      yield buf
    },
  }
}

function createMockCordisHarness({
  agentList = [],
  rootTools = [],
  workerCall = async () => ({}),
  workerOpen = () => () => {},
  workerRestart = async () => {},
} = {}) {
  const routes = new Map()
  const registeredCommands = new Map()
  const cleanups = []
  const disposeListeners = []
  const provided = new Map()
  let capturedWorker = null
  let capturedAdapter = null

  const llmService = {
    registerAdapter(_providers, adapter) {
      capturedAdapter = adapter
      capturedWorker = adapter.worker
      capturedWorker.ensure = () => {}
      capturedWorker.call = (...args) => workerCall(...args)
      capturedWorker.open = (...args) => workerOpen(...args)
      capturedWorker.restart = (...args) => workerRestart(...args)
      capturedWorker.close = async () => {}
      return () => {}
    },
  }
  const agentsService = {
    get: id => agentList.find(a => a.id === id),
    list: () => [...agentList],
  }
  const toolsService = {
    getAll: () => [...rootTools],
    get: name => rootTools.find(t => t.name === name),
  }
  const commandsService = {
    register(def) {
      registeredCommands.set(def.name, def)
      return () => { registeredCommands.delete(def.name) }
    },
  }
  const webServerService = {
    register(route) {
      routes.set(route.path, route)
      return () => { routes.delete(route.path) }
    },
  }

  const services = {
    llm: llmService,
    agents: agentsService,
    tools: toolsService,
    commands: commandsService,
    webServer: webServerService,
  }

  const ctx = {
    ...services,
    logger: { warn() {}, info() {}, debug() {} },
    get(key) {
      if (provided.has(key)) return provided.get(key)
      return services[key]
    },
    set(key, val) {
      provided.set(key, val)
    },
    provide() {},
    emit() {},
    on(event, fn) {
      if (event === 'dispose') disposeListeners.push(fn)
      return () => {}
    },
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') cleanups.push(dispose)
      return () => {}
    },
    inject(deps, fn) {
      if (deps.every(d => services[d] !== undefined)) fn(ctx)
      return { dispose() {} }
    },
  }

  return {
    ctx,
    routes,
    registeredCommands,
    get worker() { return capturedWorker },
    get adapter() { return capturedAdapter },
    async disposeAll() {
      while (cleanups.length > 0) {
        await cleanups.pop()?.()
      }
      while (disposeListeners.length > 0) {
        await disposeListeners.pop()?.()
      }
    },
  }
}

// ---------------------------------------------------------------------------
// 1. Audit #1 (JS side): bridge/recordSync & bridge/turn sync state
// ---------------------------------------------------------------------------

test('Audit #1: IcodeEngineSwitcher sends syncedDshMsgIds and monotonic contextHandoffs on bridge/recordSync', async () => {
  const rpcCalls = []
  const worker = {
    async call(method, args) {
      rpcCalls.push({ method, args })
      return { ok: true }
    },
  }
  const switcher = new IcodeEngineSwitcher({ get: () => undefined }, worker)
  const sid = 'sess-audit1-sync'

  const u1 = { id: 'u1', role: 'user', content: [{ type: 'text', text: 'DSH turn 1' }] }
  const a1 = { id: 'a1', role: 'assistant', content: [{ type: 'text', text: 'DSH reply 1' }] }
  const u2 = { id: 'u2', role: 'user', content: [{ type: 'text', text: 'Continue in iCode' }] }

  const h1 = switcher.prepareIcodeTurnHandoff(sid, [u1, a1, u2], [u2])
  assert.ok(h1.text.includes('DSH turn 1'))
  switcher.commitIcodeTurnStart(sid, h1, [u1, a1, u2], [u2])
  await tick()

  const syncCalls1 = rpcCalls.filter(c => c.method === 'bridge/recordSync')
  assert.equal(syncCalls1.length, 1)
  const firstArgs = syncCalls1[0].args
  assert.equal(firstArgs.sessionId, sid)
  assert.equal(firstArgs.syncedMsgIds, undefined, 'must not send legacy syncedMsgIds key')
  assert.ok(Array.isArray(firstArgs.syncedDshMsgIds), 'must send syncedDshMsgIds array')
  assert.ok(firstArgs.syncedDshMsgIds.includes('u1'))
  assert.ok(firstArgs.syncedDshMsgIds.includes('a1'))
  assert.ok(firstArgs.syncedDshMsgIds.includes('u2'))
  assert.equal(firstArgs.contextHandoffs, 1, 'must send monotonic contextHandoffs integer')

  // Simulate an intervening DSH turn and a second iCode handoff.
  const a2 = { id: 'a2', role: 'assistant', content: [{ type: 'text', text: 'iCode reply 1' }] }
  const u3 = { id: 'u3', role: 'user', content: [{ type: 'text', text: 'DSH turn 2' }] }
  const a3 = { id: 'a3', role: 'assistant', content: [{ type: 'text', text: 'DSH reply 2' }] }
  const u4 = { id: 'u4', role: 'user', content: [{ type: 'text', text: 'Back to iCode' }] }

  switcher.onDshStreamPassThrough(sid, { messages: [u1, a1, u2, a2, u3] })
  const h2 = switcher.prepareIcodeTurnHandoff(sid, [u1, a1, u2, a2, u3, a3, u4], [u4])
  assert.ok(h2.text.includes('DSH turn 2'))
  switcher.commitIcodeTurnStart(sid, h2, [u1, a1, u2, a2, u3, a3, u4], [u4])
  await tick()

  const syncCalls2 = rpcCalls.filter(c => c.method === 'bridge/recordSync')
  const latestArgs = syncCalls2.at(-1).args
  assert.ok(Array.isArray(latestArgs.syncedDshMsgIds))
  assert.ok(latestArgs.syncedDshMsgIds.includes('u3'))
  assert.ok(latestArgs.syncedDshMsgIds.includes('a3'))
  assert.equal(latestArgs.contextHandoffs, 2, 'contextHandoffs must increase monotonically')

  // recordStepMessages also uses syncedDshMsgIds.
  const a4 = { id: 'a4', role: 'assistant', content: [{ type: 'text', text: 'iCode step' }] }
  switcher.recordStepMessages(sid, [a4])
  await tick()
  const stepSync = rpcCalls.filter(c => c.method === 'bridge/recordSync').at(-1).args
  assert.equal(stepSync.syncedMsgIds, undefined)
  assert.ok(Array.isArray(stepSync.syncedDshMsgIds) && stepSync.syncedDshMsgIds.includes('a4'))
})

test('Audit #1: IcodeTurnBridge passes syncedDshMsgIds on bridge/turn and avoids false sync on early failure', async () => {
  const u1 = { id: 'u1', role: 'user', content: [{ type: 'text', text: 'prior DSH question' }] }
  const a1 = { id: 'a1', role: 'assistant', content: [{ type: 'text', text: 'prior DSH answer' }] }
  const u2 = { id: 'u2', role: 'user', content: [{ type: 'text', text: 'now run in iCode' }] }
  const makeAgent = id => ({ id, session: { header: { agentPreset: 'icode', cwd: '/tmp' } } })

  // 1a. Synchronous open failure must not mark DSH messages synced.
  {
    const openArgsList = []
    let failFirst = true
    let sinksRef = null
    const worker = {
      open(_method, args, sinks) {
        openArgsList.push(args)
        if (failFirst) {
          failFirst = false
          throw new Error('worker pipe closed')
        }
        sinksRef = sinks
        return () => {}
      },
      call: async () => ({}),
      sendToolResult() {},
      sendBridgeReply() {},
    }
    const bridge = new IcodeTurnBridge({ get: () => undefined, on: () => () => {} }, worker)
    const agent = makeAgent('sess-a1-throw')

    const failedChunks = await drainStream(bridge.runStepStream(agent, {
      provider: 'icode', model: 'ic-1', messages: [u1, a1, u2], tools: [],
    }))
    assert.equal(failedChunks.at(-1)?.reason?.kind, 'error')
    assert.ok(Array.isArray(openArgsList[0].syncedDshMsgIds), 'bridge/turn must include syncedDshMsgIds')
    assert.ok(openArgsList[0].syncedDshMsgIds.includes('u1'))
    assert.ok(openArgsList[0].syncedDshMsgIds.includes('a1'))
    assert.equal(bridge.syncedMessageIds.get(agent.id)?.has('u1') ?? false, false, 'must not mark u1 synced when open throws')
    assert.equal(bridge.syncedMessageIds.get(agent.id)?.has('a1') ?? false, false, 'must not mark a1 synced when open throws')
    assert.equal(bridge.contextHandoffs.get(agent.id) || 0, 0)

    // Retry must still send the full DSH context handoff.
    const retryPromise = drainStream(bridge.runStepStream(agent, {
      provider: 'icode', model: 'ic-1', messages: [u1, a1, u2], tools: [],
    }))
    await tick()
    assert.match(openArgsList[1].contextHandoff || '', /prior DSH question/)
    sinksRef.send({ type: 'delta', text: 'success' })
    sinksRef.send({ type: 'turn-end', status: 'completed', finalText: 'success' })
    const okChunks = await retryPromise
    assert.equal(okChunks.at(-1)?.reason?.kind, 'stop')
    assert.equal(bridge.syncedMessageIds.get(agent.id)?.has('u1'), true)
    assert.equal(bridge.contextHandoffs.get(agent.id), 1)
  }

  // 1b. Immediate stream fail and error turn-end before progress must not leave messages falsely synced.
  for (const mode of ['stream-fail', 'turn-end-error']) {
    const openArgsList = []
    let sinksRef = null
    const worker = {
      open(_method, args, sinks) {
        openArgsList.push(args)
        sinksRef = sinks
        return () => {}
      },
      call: async () => ({}),
      sendToolResult() {},
      sendBridgeReply() {},
    }
    const bridge = new IcodeTurnBridge({ get: () => undefined, on: () => () => {} }, worker)
    const agent = makeAgent(`sess-a1-${mode}`)

    const p1 = drainStream(bridge.runStepStream(agent, {
      provider: 'icode', model: 'ic-1', messages: [u1, a1, u2], tools: [],
    }))
    await tick()
    assert.ok(Array.isArray(openArgsList[0].syncedDshMsgIds))
    assert.ok(openArgsList[0].syncedDshMsgIds.includes('u1'))
    if (mode === 'stream-fail') sinksRef.fail(new Error('backend crashed before progress'))
    else sinksRef.send({ type: 'turn-end', status: 'error', error: 'API 503' })

    const chunks = await p1
    assert.equal(chunks.at(-1)?.reason?.kind, 'error')
    assert.equal(bridge.syncedMessageIds.get(agent.id)?.has('u1') ?? false, false, `${mode}: u1 must not remain synced`)
    assert.equal(bridge.syncedMessageIds.get(agent.id)?.has('a1') ?? false, false, `${mode}: a1 must not remain synced`)
    assert.equal(bridge.contextHandoffs.get(agent.id) || 0, 0, `${mode}: contextHandoffs must remain 0`)

    // Retrying still includes the unsynced DSH context handoff.
    const p2 = drainStream(bridge.runStepStream(agent, {
      provider: 'icode', model: 'ic-1', messages: [u1, a1, u2], tools: [],
    }))
    await tick()
    assert.match(openArgsList[1].contextHandoff || '', /prior DSH question/, `${mode}: retry must re-send handoff`)
    sinksRef.send({ type: 'turn-end', status: 'completed', finalText: 'ok' })
    await p2
  }
})

// ---------------------------------------------------------------------------
// 2. Audit #2: /icode-sandbox enable|disable revision & saveSettings payload
// ---------------------------------------------------------------------------

test('Audit #2: /icode-sandbox enable and disable fetch config/settings revision and call config/saveSettings with { updates, revision, confirm: true }', async () => {
  const registered = new Map()
  const calls = []
  const ctx = {
    commands: {
      register(def) {
        registered.set(def.name, def)
        return () => registered.delete(def.name)
      },
    },
  }
  const worker = {
    async call(method, args) {
      calls.push({ method, args })
      if (method === 'config/settings') return { revision: 'rev-42' }
      if (method === 'config/saveSettings') return { written: Object.keys(args.updates || {}), removed: [] }
      return {}
    },
  }

  const dispose = registerIcodeCommands(ctx, worker, {})
  try {
    const sandboxCmd = registered.get('icode-sandbox')
    assert.ok(sandboxCmd)
    const agent = { id: 'sess-sb', session: { header: { cwd: '/tmp' } } }

    // enable (defaults to process)
    const resEnable = await sandboxCmd.handler({ agent, rawInput: 'enable', signal: new AbortController().signal })
    assert.equal(resEnable.kind, 'success')
    assert.equal(calls.length, 2)
    assert.equal(calls[0].method, 'config/settings')
    assert.equal(calls[1].method, 'config/saveSettings')
    assert.equal(calls[1].args.revision, 'rev-42')
    assert.equal(calls[1].args.confirm, true)
    assert.deepEqual(calls[1].args.updates, {
      'sandbox.backend': 'process',
      'sandbox.enabled': true,
      'sandbox.files.enabled': true,
    })
    assert.equal(calls[1].args.scope, undefined, 'must not pass deprecated scope field')
    assert.equal(calls[1].args.values, undefined, 'must not pass deprecated values field')

    // enable jiuwenbox
    calls.length = 0
    const resBox = await sandboxCmd.handler({ agent, rawInput: 'enable jiuwenbox', signal: new AbortController().signal })
    assert.equal(resBox.kind, 'success')
    assert.equal(calls[0].method, 'config/settings')
    assert.equal(calls[1].method, 'config/saveSettings')
    assert.equal(calls[1].args.revision, 'rev-42')
    assert.equal(calls[1].args.confirm, true)
    assert.deepEqual(calls[1].args.updates, {
      'sandbox.backend': 'jiuwenbox',
      'sandbox.enabled': true,
      'sandbox.files.enabled': false,
    })

    // disable
    calls.length = 0
    const resDisable = await sandboxCmd.handler({ agent, rawInput: 'disable', signal: new AbortController().signal })
    assert.equal(resDisable.kind, 'success')
    assert.equal(calls[0].method, 'config/settings')
    assert.equal(calls[1].method, 'config/saveSettings')
    assert.equal(calls[1].args.revision, 'rev-42')
    assert.equal(calls[1].args.confirm, true)
    assert.deepEqual(calls[1].args.updates, {
      'sandbox.enabled': false,
      'sandbox.files.enabled': false,
    })
    assert.equal(calls[1].args.scope, undefined)
    assert.equal(calls[1].args.values, undefined)
  } finally {
    dispose()
  }
})

// ---------------------------------------------------------------------------
// 3. Audit #5: IcodeTurnBridge terminal race / deadlock prevention
// ---------------------------------------------------------------------------

test('Audit #5: IcodeTurnBridge does not deadlock when native-tool-start is immediately followed by turn-end or __stream-fail', async () => {
  for (const scenario of ['sync-turn-end-error', 'coalesce-turn-end-completed', 'sync-stream-fail']) {
    let sinksRef = null
    const worker = {
      open(_method, _args, sinks) {
        sinksRef = sinks
        return () => {}
      },
      call: async () => ({}),
      sendToolResult() {},
      sendBridgeReply() {},
    }
    const bridge = new IcodeTurnBridge({ get: () => undefined, on: () => () => {} }, worker)
    const agent = { id: `sess-race-${scenario}`, session: { header: { agentPreset: 'icode', cwd: '/tmp' } } }
    const messages = [{ id: 'u1', role: 'user', content: [{ type: 'text', text: 'run bash' }] }]

    const step1Promise = drainStream(bridge.runStepStream(agent, {
      provider: 'icode', model: 'ic-1', messages, tools: [],
    }))

    await tick(5)
    sinksRef.send({ type: 'native-tool-start', callId: 'nat-race-1', name: 'bash', args: { command: 'echo hi' } })
    if (scenario === 'coalesce-turn-end-completed') {
      await tick(2)
      sinksRef.send({ type: 'turn-end', status: 'completed', finalText: 'done' })
    } else if (scenario === 'sync-turn-end-error') {
      sinksRef.send({ type: 'turn-end', status: 'error', error: 'interrupted mid-tool' })
    } else {
      sinksRef.fail(new Error('worker died immediately'))
    }

    const step1Chunks = await withTimeout(step1Promise, 1000, `${scenario} step 1`)
    const finish1 = step1Chunks.at(-1)
    assert.equal(finish1?.type, 'finish')

    if (finish1.reason.kind === 'tool-calls') {
      const toolBlocks = step1Chunks.filter(c => c.type === 'block-end' && c.block?.type === 'tool-call')
      assert.ok(toolBlocks.length >= 1)
      const ac = new AbortController()
      for (const blk of toolBlocks) {
        // Must settle immediately without hanging!
        const outcome = await withTimeout(
          bridge.awaitNativeTool(agent.id, blk.block.id, ac.signal),
          500,
          `${scenario} awaitNativeTool(${blk.block.id})`,
        )
        assert.ok(outcome && typeof outcome === 'object')
      }
      // Step 2 must consume the terminal event and clean up activeTurns.
      const step2Chunks = await withTimeout(
        drainStream(bridge.runStepStream(agent, {
          provider: 'icode',
          model: 'ic-1',
          messages: [
            ...messages,
            { id: 'a1', role: 'assistant', content: toolBlocks.map(b => b.block) },
            ...toolBlocks.map(b => ({ id: `t-${b.block.id}`, role: 'tool', toolCallId: b.block.id, isError: true, content: [{ type: 'text', text: 'ended' }] })),
          ],
          tools: [],
        })),
        1000,
        `${scenario} step 2`,
      )
      const finish2 = step2Chunks.at(-1)
      assert.ok(['stop', 'error', 'aborted'].includes(finish2?.reason?.kind), `${scenario}: unexpected step 2 finish ${JSON.stringify(finish2)}`)
    } else {
      assert.ok(['stop', 'error', 'aborted'].includes(finish1.reason.kind))
    }

    assert.equal(bridge.activeTurns.has(agent.id), false, `${scenario}: active turn must be cleaned up`)
  }
})

// ---------------------------------------------------------------------------
// 4. Audit #9: createNativeToolsView.status(), DshTools null registry, bound tools
// ---------------------------------------------------------------------------

test('Audit #9: createNativeToolsView.status() returns string problem + summary, DshTools handles null registry, worker adapter hides bound tools without hostRuntime', async () => {
  const ctx = {
    get(name) {
      if (name === 'agents') return { get: () => null, list: () => [] }
      if (name === 'tools') {
        return {
          getAll: () => [
            { name: 'portable_tool', host: 'independent', description: 'Portable' },
            { name: 'bound_tool', host: 'bound', description: 'Agent bound' },
          ],
        }
      }
      return undefined
    },
  }

  // Healthy status: string problem === '' (never boolean false) + non-empty summary.
  const healthyView = createNativeToolsView(ctx, () => ({ enabled: true }), false)
  const healthyStatus = healthyView.status()
  assert.equal(typeof healthyStatus.problem, 'string')
  assert.equal(healthyStatus.problem, '')
  assert.notStrictEqual(healthyStatus.problem, false)
  assert.equal(typeof healthyStatus.summary, 'string')
  assert.ok(healthyStatus.summary.length > 0)

  // Safe mode status: non-empty string problem + non-empty summary.
  const safeView = createNativeToolsView(ctx, () => ({ enabled: true }), true)
  const safeStatus = safeView.status()
  assert.equal(safeStatus.enabled, false)
  assert.equal(safeStatus.mode, 'safe-mode')
  assert.equal(typeof safeStatus.problem, 'string')
  assert.ok(safeStatus.problem.length > 0, 'safe mode status().problem must be a non-empty string')
  assert.equal(typeof safeStatus.summary, 'string')
  assert.ok(safeStatus.summary.length > 0)

  // Disabled status: string problem === '' + non-empty summary.
  const disabledView = createNativeToolsView(ctx, () => ({ enabled: false }), false)
  const disabledStatus = disabledView.status()
  assert.equal(disabledStatus.enabled, false)
  assert.equal(disabledStatus.problem, '')
  assert.equal(typeof disabledStatus.summary, 'string')
  assert.ok(disabledStatus.summary.length > 0)

  // DshTools handles null registry safely (both without and with hostRuntime fallback).
  const nullRegTools = new DshTools(null, { enabled: true }, null, { warn() {} })
  const sig = new AbortController().signal
  await assert.rejects(
    nullRegTools.execute('missing_tool', {}, sig),
    err => {
      assert.doesNotMatch(err.message, /Cannot read properties of null|TypeError/i)
      assert.equal(err.modelVisible, true)
      return true
    },
  )
  const runtimeReturningNull = {
    available: () => true,
    definition: async () => undefined,
  }
  const nullRegWithRt = new DshTools(null, { enabled: true }, null, { warn() {} }, runtimeReturningNull)
  await assert.rejects(
    nullRegWithRt.execute('missing_tool', {}, sig, { sessionId: 's1' }),
    err => {
      assert.doesNotMatch(err.message, /Cannot read properties of null|TypeError/i)
      assert.equal(err.modelVisible, true)
      return true
    },
  )

  // Worker adapter created by apply() does not expose host:'bound' tools when hostRuntime is absent.
  const rootTools = [
    { name: 'portable_tool', host: 'independent', description: 'Portable tool', parameters: { type: 'object' } },
    { name: 'bound_tool', host: 'bound', description: 'Bound tool', parameters: { type: 'object' } },
  ]
  const fakeAgent = {
    id: 's1',
    ctx: { tools: { getAll: () => rootTools } },
  }
  const harness = createMockCordisHarness({ agentList: [fakeAgent], rootTools })
  applyPlugin(harness.ctx, {})
  try {
    assert.ok(harness.worker?.tools, 'worker tools adapter must be installed')
    const catalog = await Promise.resolve(harness.worker.tools.catalog({ sessionId: 's1' }))
    const names = catalog.map(t => t.name)
    assert.ok(names.includes('portable_tool'), 'portable independent tool should remain visible')
    assert.equal(names.includes('bound_tool'), false, 'host:bound tool must not be exposed when hostRuntime is absent')
  } finally {
    await harness.disposeAll()
  }
})

// ---------------------------------------------------------------------------
// 5. Audit #10: IcodeLlmAdapter systemPrompt/system, string content, catalog abort isolation
// ---------------------------------------------------------------------------

test('Audit #10: IcodeLlmAdapter forwards systemPrompt/system, keeps string msg.content, and isolates per-caller AbortSignal on _loadCatalog', async () => {
  const openedRequests = []
  const worker = {
    open(_method, args, sinks) {
      openedRequests.push(args)
      queueMicrotask(() => {
        sinks.send({ type: 'delta', text: 'ok' })
        sinks.send({ type: 'done' })
        sinks.end()
      })
      return () => {}
    },
    call: async () => ({ models: [] }),
  }
  const adapter = new IcodeLlmAdapter(worker, { logger: { warn() {} } })

  // 5a. systemPrompt forwarded + string msg.content preserved.
  await drainStream(adapter.stream({
    model: 'ic-1',
    systemPrompt: 'Follow strict system prompt.',
    messages: [{ role: 'user', content: 'Plain string prompt' }],
  }))
  assert.equal(openedRequests.length, 1)
  assert.equal(openedRequests[0].system ?? openedRequests[0].instructions, 'Follow strict system prompt.')
  const msg0Content = openedRequests[0].messages[0].content
  assert.ok(
    msg0Content === 'Plain string prompt'
      || (Array.isArray(msg0Content) && msg0Content.some(b => b?.type === 'text' && b.text === 'Plain string prompt')),
    'string msg.content must not be dropped as empty array',
  )

  // 5b. options.system fallback still works when systemPrompt is omitted.
  await drainStream(adapter.stream({
    model: 'ic-1',
    system: 'Legacy system fallback.',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
  }))
  assert.equal(openedRequests[1].system ?? openedRequests[1].instructions, 'Legacy system fallback.')

  // 5c. Per-caller AbortSignal must NOT abort shared _loadCatalog() for concurrent callers.
  let callCount = 0
  let workerSignalAborted = false
  const catalogDeferred = Promise.withResolvers()
  const sharedWorker = {
    call(_method, _args, signal) {
      callCount++
      if (signal) {
        signal.addEventListener('abort', () => {
          workerSignalAborted = true
          catalogDeferred.reject(signal.reason || new DOMException('Aborted', 'AbortError'))
        }, { once: true })
      }
      return catalogDeferred.promise
    },
  }
  const sharedAdapter = new IcodeLlmAdapter(sharedWorker, { logger: { warn() {} } })
  const acA = new AbortController()
  const acB = new AbortController()

  const pA = sharedAdapter.resolveModel('icode', 'ic-pro', acA.signal)
  const pAReject = assert.rejects(pA, err => err?.name === 'AbortError' || /abort|cancel/i.test(String(err)))
  const pB = sharedAdapter.resolveModel('icode', 'ic-pro', acB.signal)
  acA.abort(new DOMException('Caller A cancelled', 'AbortError'))

  await tick(5)
  assert.equal(workerSignalAborted, false, 'Caller A abort must not abort shared worker.call("bridge/models")')
  catalogDeferred.resolve({
    models: [{ id: 'ic-pro', name: 'iCode Pro', contextWindow: 128000 }],
    defaultModel: 'ic-pro',
  })

  await pAReject
  const resolvedB = await pB
  assert.equal(resolvedB.name, 'iCode Pro')
  assert.equal(resolvedB.context?.contextWindow, 128000)
  assert.equal(callCount, 1, 'concurrent callers should share one bridge/models RPC')
})

// ---------------------------------------------------------------------------
// 6. Audit #11: auto approval mode preservation
// ---------------------------------------------------------------------------

test('Audit #11: auto approval mode survives agent/disposed, startup hydration, and ensureManualApprovalPolicy repair', async () => {
  const listeners = new Map()
  let currentPreset = 'workspace-write'
  let approvalOverride = 'ask'
  const appendedEvents = []

  const session = {
    id: 'sess-auto-1',
    header: { agentPreset: 'icode', cwd: '/tmp' },
    append(type, data) {
      appendedEvents.push({ type, data })
      if (type === 'approval/policy' && data?.policy) approvalOverride = data.policy
    },
  }
  const agent = { id: 'sess-auto-1', session, model: { current: () => ({ provider: 'icode', model: 'ic-1' }) } }

  const permissionPresets = {
    names: ['workspace-write', 'read-only', 'danger-full-access'],
    current: () => currentPreset,
    specOf: name => (name === 'danger-full-access' ? { approval: 'never' }
      : (name === 'workspace-write' || name === 'read-only' ? { approval: 'ask' } : undefined)),
    permissionState: () => ({ approval: approvalOverride }),
    set(_s, next) {
      currentPreset = next
      approvalOverride = next === 'danger-full-access' ? 'never' : 'ask'
    },
  }
  const approvalSvc = {
    config: { policy: 'ask' },
    overrideOf: () => approvalOverride,
  }
  const ctx = {
    get(name) {
      if (name === 'agents') return { get: id => (id === 'sess-auto-1' ? agent : undefined), list: () => [agent] }
      if (name === 'permissionPresets') return permissionPresets
      if (name === 'approval') return approvalSvc
      return undefined
    },
    on(event, fn) {
      listeners.set(event, fn)
      return () => listeners.delete(event)
    },
  }
  const worker = {
    async call(method) {
      if (method === 'bridge/engines') {
        return {
          defaultEngine: 'icode',
          bindings: {
            'sess-auto-1': { engine: 'icode', mode: 'auto', syncedDshMsgIds: [], contextHandoffs: 0 },
          },
        }
      }
      return { ok: true }
    },
  }

  const bridge = new IcodeTurnBridge(ctx, worker)
  const dispose = bridge.install()
  try {
    // 6a. Startup hydration restores mode === 'auto'.
    await bridge.ensureHydrated()
    assert.equal(bridge.explicitIcodeMode.get('sess-auto-1'), 'auto', 'hydration must restore explicitIcodeMode="auto"')
    assert.equal(bridge.resolveEffectiveIcodeMode(agent), 'auto', 'effective mode after hydration must be "auto"')

    // 6b. agent/disposed preserves explicitIcodeMode (unlike api-session/removed).
    const onDisposed = listeners.get('agent/disposed')
    assert.equal(typeof onDisposed, 'function')
    onDisposed({ agent: { id: 'sess-auto-1' } })
    assert.equal(bridge.explicitIcodeMode.get('sess-auto-1'), 'auto', 'agent/disposed must preserve explicitIcodeMode')
    assert.equal(bridge.resolveEffectiveIcodeMode(agent), 'auto')

    // 6c. ensureManualApprovalPolicy preserves 'auto' while repairing approval/policy === 'never'
    // even when permissionPreset is already 'workspace-write'.
    currentPreset = 'workspace-write'
    approvalOverride = 'never'
    bridge.lastSyncedDshPermission.set('sess-auto-1', 'workspace-write:never')
    bridge.explicitIcodeMode.set('sess-auto-1', 'auto')

    bridge.sessionSync.ensureManualApprovalPolicy(agent, 'sess-auto-1')
    assert.equal(approvalOverride, 'ask', 'approval/policy === "never" must be repaired to "ask" even under workspace-write')
    assert.equal(bridge.explicitIcodeMode.get('sess-auto-1'), 'auto', 'ensureManualApprovalPolicy must preserve "auto" mode')
    assert.equal(bridge.resolveEffectiveIcodeMode(agent), 'auto')

    // Explicit removal (api-session/removed) still clears explicitIcodeMode.
    bridge.onSessionRemoved('sess-auto-1')
    assert.equal(bridge.explicitIcodeMode.has('sess-auto-1'), false)
  } finally {
    dispose?.()
  }
})

// ---------------------------------------------------------------------------
// 7. Audit #14: SSE & restartWorker
// ---------------------------------------------------------------------------

test('Audit #14: restartWorker notifies live SSE clients { restarted: true } without dropping them first, and /icode/events returns 503 when upstream fails to open', async () => {
  // 7a. restartWorker delivers { restarted: true } to live SSE client.
  {
    let activeSinks = null
    const harness = createMockCordisHarness({
      workerCall: async method => {
        if (method === 'backend/info') return { version: '0.43.0', sandbox: { state: 'active' } }
        return {}
      },
      workerOpen: (method, _args, sinks) => {
        if (method === '$events') {
          activeSinks = sinks
          return () => { if (activeSinks === sinks) activeSinks = null }
        }
        return () => {}
      },
      workerRestart: async () => {
        // Mimic real Worker.restart(): if $events wasn't detached, killing child fails it.
        if (activeSinks) {
          const s = activeSinks
          activeSinks = null
          s.fail(new Error('worker exited during restart'))
        }
      },
    })
    applyPlugin(harness.ctx, {})
    const peerAc = new AbortController()
    const peer = { principal: { kind: 'owner' }, signal: peerAc.signal }
    try {
      const eventsRoute = harness.routes.get('/icode/events')
      const rpcRoute = harness.routes.get('/icode/rpc')
      assert.ok(eventsRoute && rpcRoute)

      const sseRes = createMockSseRes()
      const sseDone = eventsRoute.handler({ method: 'GET', url: '/icode/events' }, sseRes, peer)
      assert.equal(sseRes.statusCode, 200)

      const rpcRes = createMockSseRes()
      await rpcRoute.handler(
        createMockRpcReq({ rpcId: 'r-restart', method: 'bridge/restartWorker', args: {} }),
        rpcRes,
        peer,
      )
      assert.equal(rpcRes.statusCode, 200)

      const parsedFrames = sseRes.chunks
        .join('')
        .split('\n\n')
        .filter(line => line.startsWith('data: '))
        .map(line => JSON.parse(line.slice(6)))
      const restartedFrame = parsedFrames.find(
        f => f?.type === 'emit' && Array.isArray(f.args) && f.args.some(a => a && a.restarted === true),
      )
      assert.ok(restartedFrame, `live SSE client must receive { restarted: true }, got: ${JSON.stringify(parsedFrames)}`)

      peerAc.abort()
      await withTimeout(sseDone, 500, 'SSE cleanup')
    } finally {
      peerAc.abort()
      await harness.disposeAll()
    }
  }

  // 7b. /icode/events responds with 503 (not fake 200) when worker event stream fails to open.
  {
    const harness = createMockCordisHarness({
      workerOpen: () => {
        throw new Error('iCode worker failed to start')
      },
    })
    applyPlugin(harness.ctx, {})
    const peerAc = new AbortController()
    const peer = { principal: { kind: 'owner' }, signal: peerAc.signal }
    try {
      const eventsRoute = harness.routes.get('/icode/events')
      assert.ok(eventsRoute)
      const res = createMockSseRes()
      await withTimeout(
        Promise.resolve(eventsRoute.handler({ method: 'GET', url: '/icode/events' }, res, peer)),
        500,
        '/icode/events 503 response',
      )
      assert.equal(res.statusCode, 503, 'must respond 503 instead of fake 200 when $events open fails')
      assert.equal(res.writableEnded, true)
    } finally {
      peerAc.abort()
      await harness.disposeAll()
    }
  }
})

// ---------------------------------------------------------------------------
// 8. Audit #15: reconcileAgentEngine preset sync guard & overlay idempotency
// ---------------------------------------------------------------------------

test('Audit #15: reconcileAgentEngine runs under preset sync guard and does not rebuild overlay repeatedly when already synced', async () => {
  // 8a. Preset sync guard prevents re-entrant bridge/setEngine on synchronous agent-preset/selected.
  {
    const rpcCalls = []
    const broadcasts = []
    let bridge = null
    let composed = 'standard'
    const session = { id: 'sess-guard-1', header: { agentPreset: 'standard', cwd: '/tmp' } }
    const agent = {
      id: 'sess-guard-1',
      ctx: {},
      session,
      model: { current: () => ({ provider: 'icode', model: 'ic-1' }) },
    }
    const ctx = {
      get(name) {
        if (name === 'agents') return { get: id => (id === 'sess-guard-1' ? agent : undefined), list: () => [agent] }
        if (name === 'agentPresets') {
          return {
            composedPreset: () => composed,
            select: async (_agent, preset) => {
              composed = preset
              bridge.onSessionEvent(session, { type: 'agent-preset/selected', data: { agentPreset: preset } })
            },
          }
        }
        return undefined
      },
      on: () => () => {},
    }
    const worker = {
      async call(method, args) {
        rpcCalls.push({ method, args })
        if (method === 'bridge/engines') return { bindings: { 'sess-guard-1': { engine: 'icode' } } }
        return { ok: true }
      },
    }
    bridge = new IcodeTurnBridge(ctx, worker, {
      broadcastSse: (event, payload) => broadcasts.push({ event, payload }),
    })
    const dispose = bridge.install()
    try {
      await bridge.ensureHydrated()
      bridge.engineOverrides.set('sess-guard-1', 'icode')

      await bridge.reconcileAgentEngine(agent)
      await tick()

      assert.equal(composed, 'icode')
      assert.equal(
        rpcCalls.some(c => c.method === 'bridge/setEngine'),
        false,
        'reconcileAgentEngine must guard agent-preset/selected from re-calling bridge/setEngine',
      )
      assert.equal(
        broadcasts.some(b => b.event === 'icode/engine-changed'),
        false,
        'reconcileAgentEngine must not emit spurious re-entrant icode/engine-changed',
      )
    } finally {
      dispose?.()
    }
  }

  // 8b. Overlay is built once and not torn down / rebuilt on repeated reconcileAgentEngine calls.
  {
    let restrictCalls = 0
    let unrestrictCalls = 0
    let registerCalls = 0
    let unregisterCalls = 0
    let guardCalls = 0

    const agent = {
      id: 'sess-overlay-1',
      ctx: {
        tools: {
          restrict() {
            restrictCalls++
            return () => { unrestrictCalls++ }
          },
          register() {
            registerCalls++
            return () => { unregisterCalls++ }
          },
        },
      },
      session: { id: 'sess-overlay-1', header: { agentPreset: 'standard', cwd: '/tmp' } },
      model: { current: () => ({ provider: 'icode', model: 'ic-1' }) },
    }
    const ctx = {
      get(name) {
        if (name === 'agentPresets') {
          return {
            composedPreset: () => 'standard',
            select: async () => { throw new Error('agent-preset/locked') },
          }
        }
        return undefined
      },
    }
    const switcher = new IcodeEngineSwitcher(ctx, { call: async () => ({}) }, {
      syncHooks: {
        async runWithPresetSyncGuard(_sid, fn) {
          guardCalls++
          return await fn()
        },
      },
    })
    switcher._hydrated = true
    switcher.engineOverrides.set('sess-overlay-1', 'icode')

    await switcher.reconcileAgentEngine(agent)
    assert.equal(guardCalls, 1)
    assert.equal(restrictCalls, 1)
    assert.ok(registerCalls > 0)
    assert.equal(unrestrictCalls, 0)
    const initialRegisterCalls = registerCalls

    // Calling reconcileAgentEngine again while already synced must be a no-op.
    await switcher.reconcileAgentEngine(agent)
    await switcher.reconcileAgentEngine(agent)
    assert.equal(restrictCalls, 1, 'must not rebuild scoped overlay when already synced')
    assert.equal(unrestrictCalls, 0, 'must not dispose active synced overlay')
    assert.equal(registerCalls, initialRegisterCalls)
    assert.equal(unregisterCalls, 0)
  }
})

// ---------------------------------------------------------------------------
// 9. Audit #16: worker.js env preservation, fail() map snapshot/clear, _stopChild error handling
// ---------------------------------------------------------------------------

test('Audit #16: worker.js preserves backend timeout envs and snapshots/clears maps before invoking fail() callbacks', { skip: process.platform === 'win32' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-icode-worker-audit-'))
  const scriptPath = join(dir, 'fake-worker.mjs')
  const wrapperPath = join(dir, 'fake-python.sh')
  writeFileSync(
    scriptPath,
    [
      "import { createInterface } from 'node:readline'",
      'createInterface({ input: process.stdin }).on("line", line => {',
      '  const msg = JSON.parse(line)',
      '  if (msg.kind === "call" && msg.method === "probe/env") {',
      '    process.stdout.write(JSON.stringify({ kind: "reply", id: msg.id, result: {',
      '      DSH_ICODE_ADMIN_TIMEOUT_SECONDS: process.env.DSH_ICODE_ADMIN_TIMEOUT_SECONDS ?? null,',
      '      DSH_ICODE_MANAGE_FOREGROUND_SECONDS: process.env.DSH_ICODE_MANAGE_FOREGROUND_SECONDS ?? null,',
      '      DSH_ICODE_DISCOVER_TIMEOUT_SECONDS: process.env.DSH_ICODE_DISCOVER_TIMEOUT_SECONDS ?? null,',
      '      DSH_ICODE_DEBUG: process.env.DSH_ICODE_DEBUG ?? null,',
      '      DSH_SECRET_TOKEN: process.env.DSH_SECRET_TOKEN ?? null,',
      '      ELECTRON_RUN_AS_NODE: process.env.ELECTRON_RUN_AS_NODE ?? null,',
      '    } }) + "\\n")',
      '  } else if (msg.kind === "call" && msg.method === "probe/crash") {',
      '    process.exit(2)',
      '  }',
      '})',
    ].join('\n'),
    'utf8',
  )
  writeFileSync(wrapperPath, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(scriptPath)}\n`, 'utf8')
  chmodSync(wrapperPath, 0o755)

  const envKeys = [
    'DSH_ICODE_PYTHON',
    'DSH_ICODE_ADMIN_TIMEOUT_SECONDS',
    'DSH_ICODE_MANAGE_FOREGROUND_SECONDS',
    'DSH_ICODE_DISCOVER_TIMEOUT_SECONDS',
    'DSH_ICODE_DEBUG',
    'DSH_SECRET_TOKEN',
    'ELECTRON_RUN_AS_NODE',
  ]
  const prevEnv = Object.fromEntries(envKeys.map(k => [k, process.env[k]]))
  process.env.DSH_ICODE_PYTHON = wrapperPath
  process.env.DSH_ICODE_ADMIN_TIMEOUT_SECONDS = '120'
  process.env.DSH_ICODE_MANAGE_FOREGROUND_SECONDS = '5'
  process.env.DSH_ICODE_DISCOVER_TIMEOUT_SECONDS = '15'
  process.env.DSH_ICODE_DEBUG = '1'
  process.env.DSH_SECRET_TOKEN = 'must-strip'
  process.env.ELECTRON_RUN_AS_NODE = '1'

  const worker = new Worker(null, { warn() {}, info() {} })
  try {
    // 9a. Env preservation check.
    const envReply = await withTimeout(worker.call('probe/env', {}), 2000, 'probe/env')
    assert.equal(envReply.DSH_ICODE_ADMIN_TIMEOUT_SECONDS, '120')
    assert.equal(envReply.DSH_ICODE_MANAGE_FOREGROUND_SECONDS, '5')
    assert.equal(envReply.DSH_ICODE_DISCOVER_TIMEOUT_SECONDS, '15')
    assert.equal(envReply.DSH_ICODE_DEBUG, '1')
    assert.equal(envReply.DSH_SECRET_TOKEN, null, 'unrelated DSH_* env vars must still be stripped')
    assert.equal(envReply.ELECTRON_RUN_AS_NODE, null, 'ELECTRON_* env vars must still be stripped')

    // 9b. fail() snapshots and clears pending/streams/calls BEFORE invoking callbacks.
    let observedSizes = null
    const inFlightTool = new AbortController()
    worker.calls.set('tool-1', inFlightTool)
    worker.open('$events', {}, {
      send() {},
      end() {},
      fail() {
        observedSizes = {
          pending: worker.pending.size,
          streams: worker.streams.size,
          calls: worker.calls.size,
        }
        // Re-registering inside fail() must not be wiped by a trailing .clear().
        worker.streams.set('reopened-sentinel', { send() {}, end() {}, fail() {} })
      },
    })

    const crashCall = worker.call('probe/crash', {})
    await assert.rejects(withTimeout(crashCall, 2000, 'probe/crash'))
    assert.deepEqual(observedSizes, { pending: 0, streams: 0, calls: 0 }, 'maps must be cleared before fail() invokes callbacks')
    assert.equal(inFlightTool.signal.aborted, true)
    assert.equal(worker.streams.has('reopened-sentinel'), true, 'trailing clear() must not wipe entries registered inside fail() callback')
    worker.streams.delete('reopened-sentinel')
  } finally {
    await worker.close()
    for (const k of envKeys) {
      if (prevEnv[k] === undefined) delete process.env[k]
      else process.env[k] = prevEnv[k]
    }
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Audit #16: worker._stopChild() handles error events without hanging', async () => {
  const worker = new Worker(null, { warn() {}, info() {} })
  const fakeChild = new EventEmitter()
  // Mirror ensure()'s error listener so EventEmitter doesn't throw unhandled on emit('error').
  fakeChild.on('error', () => {})
  fakeChild.stdin = {
    end() {
      queueMicrotask(() => fakeChild.emit('error', new Error('spawn ENOENT')))
    },
  }
  fakeChild.kill = () => {}
  worker.child = fakeChild

  await withTimeout(worker._stopChild(150), 400, 'worker._stopChild() on error event')
})

// ---------------------------------------------------------------------------
// 10. Audit #17: early return() cleanup, recentRendered break, circular meta sanitization
// ---------------------------------------------------------------------------

test('Audit #17: early return() on runStepStream triggers cleanupTurn, while normal tool-calls return preserves active turn', async () => {
  const rpcCalls = []
  let closeCount = 0
  let sinksRef = null
  const worker = {
    open(_method, _args, sinks) {
      sinksRef = sinks
      return () => { closeCount++ }
    },
    async call(method, args) {
      rpcCalls.push({ method, args })
      return {}
    },
    sendToolResult() {},
    sendBridgeReply() {},
  }
  const bridge = new IcodeTurnBridge({ get: () => undefined, on: () => () => {} }, worker)
  const agent = { id: 'sess-early-ret', session: { header: { agentPreset: 'icode', cwd: '/tmp' } } }

  // 10a. Early break / return() mid-stream must call cleanupTurn (and request cancel).
  const gen = bridge.runStepStream(agent, {
    provider: 'icode',
    model: 'ic-1',
    messages: [{ id: 'u1', role: 'user', content: [{ type: 'text', text: 'stream' }] }],
    tools: [],
  })
  const firstNext = gen.next()
  await tick()
  sinksRef.send({ type: 'delta', text: 'partial' })
  const firstChunk = await firstNext
  assert.equal(firstChunk.value?.type, 'block-start')
  assert.equal(bridge.activeTurns.has(agent.id), true)

  await gen.return()
  await tick()
  assert.equal(bridge.activeTurns.has(agent.id), false, 'early return() must clean up active turn')
  assert.equal(closeCount, 1, 'early return() must close underlying worker stream')
  assert.ok(rpcCalls.some(c => c.method === 'bridge/cancel' && c.args.sessionId === agent.id))

  // 10b. Normal finish with tool-calls must keep active turn alive for step 2.
  const agent2 = { id: 'sess-tool-keep', session: { header: { agentPreset: 'icode', cwd: '/tmp' } } }
  const prevClose = closeCount
  const step1Promise = drainStream(bridge.runStepStream(agent2, {
    provider: 'icode',
    model: 'ic-1',
    messages: [{ id: 'u2', role: 'user', content: [{ type: 'text', text: 'tool' }] }],
    tools: [],
  }))
  await tick()
  sinksRef.send({ type: 'dsh-tool-call', bridgeId: 'b1', callId: 'c1', name: 'demo', args: {} })
  const step1Chunks = await step1Promise
  assert.equal(step1Chunks.at(-1)?.reason?.kind, 'tool-calls')
  assert.equal(bridge.activeTurns.has(agent2.id), true, 'normal tool-calls return must keep turn active')
  assert.equal(closeCount, prevClose)
  bridge.cleanupTurn(agent2.id, 'test done')
})

test('Audit #17: formatDshContextHandoff breaks on recentRendered budget overflow instead of skipping middle turns', () => {
  const items = [
    { role: 'user', content: [{ type: 'text', text: 'ALPHA_OLD_SHORT' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'ALPHA_ANS' }] },
    { role: 'user', content: [{ type: 'text', text: 'BETA_MIDDLE_HUGE ' + 'B'.repeat(600) }] },
    { role: 'assistant', content: [{ type: 'text', text: 'BETA_ANS' }] },
    { role: 'user', content: [{ type: 'text', text: 'GAMMA_NEWEST_SHORT' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'GAMMA_ANS' }] },
  ]
  const rendered = formatDshContextHandoff(items, 550)
  assert.ok(rendered.length <= 550)
  assert.match(rendered, /GAMMA_NEWEST_SHORT/, 'newest turn must be preserved')
  assert.doesNotMatch(rendered, /BETA_MIDDLE_HUGE/, 'overflowing middle turn must be omitted')
  assert.doesNotMatch(rendered, /ALPHA_OLD_SHORT/, 'older turn before overflow must not leapfrog skipped middle turn')
  assert.match(rendered, /2 earlier DSH turn\(s\) omitted/)
})

test('Audit #17: _continueTurn safely sanitizes circular and unserializable result.meta', async () => {
  const sentResults = []
  let sinksRef = null
  const worker = {
    open(_method, _args, sinks) {
      sinksRef = sinks
      return () => {}
    },
    call: async () => ({}),
    sendToolResult(id, payload) {
      // Must be strictly JSON-serializable just like Worker.write().
      const encoded = JSON.stringify({ kind: 'tool-result', id, ...payload })
      sentResults.push({ id, payload, encoded })
    },
    sendBridgeReply() {},
  }
  const bridge = new IcodeTurnBridge({ get: () => undefined, on: () => () => {} }, worker)
  const agent = { id: 'sess-circ-meta', session: { header: { agentPreset: 'icode', cwd: '/tmp' } } }

  const step1 = drainStream(bridge.runStepStream(agent, {
    provider: 'icode',
    model: 'ic-1',
    messages: [{ id: 'u1', role: 'user', content: [{ type: 'text', text: 'render card' }] }],
    tools: [{ name: 'render_card', description: 'card', parameters: { type: 'object' } }],
  }))
  await tick()
  sinksRef.send({ type: 'dsh-tool-call', bridgeId: 'b-circ', callId: 'c-circ', name: 'render_card', args: {} })
  await step1

  const circularMeta = { title: 'Release Card', count: 42n }
  circularMeta.self = circularMeta
  bridge.onToolResult(
    { agent, callId: 'c-circ' },
    { isError: false, content: [{ type: 'text', text: 'rendered' }], meta: circularMeta },
  )

  const step2 = drainStream(bridge.runStepStream(agent, {
    provider: 'icode',
    model: 'ic-1',
    messages: [
      { id: 'u1', role: 'user', content: [{ type: 'text', text: 'render card' }] },
      { id: 'a1', role: 'assistant', content: [{ type: 'tool-call', id: 'c-circ', name: 'render_card', arguments: '{}' }] },
      { id: 't1', role: 'tool', toolCallId: 'c-circ', isError: false, content: [{ type: 'text', text: 'rendered' }] },
    ],
    tools: [{ name: 'render_card', description: 'card', parameters: { type: 'object' } }],
  }))
  await tick()
  sinksRef.send({ type: 'turn-end', status: 'completed', finalText: 'done' })
  await step2

  assert.equal(sentResults.length, 1)
  assert.equal(sentResults[0].id, 'b-circ')
  assert.equal(sentResults[0].payload.error, undefined)
  assert.equal(sentResults[0].payload.result?.meta?.title, 'Release Card')
  assert.equal(sentResults[0].payload.result?.meta?.self ?? null, null)
})

// ---------------------------------------------------------------------------
// 11. Audit #20: registerIcodeCommands disposer registered with ctx.effect
// ---------------------------------------------------------------------------

test('Audit #20: registerIcodeCommands returns a disposer and src/index.js registers it with ctx.effect', async () => {
  // Direct registration disposer (immediate commands service).
  const registered = new Map()
  const directCtx = {
    commands: {
      register(def) {
        registered.set(def.name, def)
        return () => registered.delete(def.name)
      },
    },
  }
  const disposeDirect = registerIcodeCommands(directCtx, { call: async () => ({}) }, {})
  assert.equal(typeof disposeDirect, 'function')
  assert.equal(registered.size, ICODE_COMMAND_DEFINITIONS.length)
  disposeDirect()
  assert.equal(registered.size, 0)

  // Deferred registration disposer via ctx.inject(['commands'], ...).
  let subDisposed = false
  const deferredRegistered = new Map()
  const deferredCtx = {
    inject(deps, cb) {
      assert.deepEqual(deps, ['commands'])
      cb({
        commands: {
          register(def) {
            deferredRegistered.set(def.name, def)
            return () => deferredRegistered.delete(def.name)
          },
        },
      })
      return { dispose() { subDisposed = true } }
    },
  }
  const disposeDeferred = registerIcodeCommands(deferredCtx, { call: async () => ({}) }, {})
  assert.equal(deferredRegistered.size, ICODE_COMMAND_DEFINITIONS.length)
  disposeDeferred()
  assert.equal(deferredRegistered.size, 0)
  assert.equal(subDisposed, true)

  // Integration check via src/index.js apply(): plugin effect disposal unregisters all iCode commands.
  const harness = createMockCordisHarness()
  applyPlugin(harness.ctx, {})
  assert.equal(harness.registeredCommands.size, ICODE_COMMAND_DEFINITIONS.length)
  await harness.disposeAll()
  assert.equal(
    harness.registeredCommands.size,
    0,
    'src/index.js must register registerIcodeCommands() disposer with ctx.effect',
  )
})

// ---------------------------------------------------------------------------
// 12. P0-5 / BUG-6 & BUG-5: classifyUserMessage, prompt/handoff hygiene,
//     failed/aborted turn isolation, retry fallback, and dshMessageIds forwarding
// ---------------------------------------------------------------------------

test('BUG-6: classifyUserMessage, runtime context extraction, and handoff filter synthetic DSH user messages', () => {
  assert.equal(classifyUserMessage(null), 'ignore')
  assert.equal(classifyUserMessage({ role: 'assistant', content: 'hi' }), 'ignore')
  assert.equal(classifyUserMessage({ role: 'user', source: { kind: 'user-approval' }, content: [{ type: 'text', text: 'approved' }] }), 'ignore')
  assert.equal(classifyUserMessage({ role: 'user', source: { kind: 'model-selection' }, content: [{ type: 'text', text: '[model changed: a -> b]' }] }), 'ignore')
  assert.equal(classifyUserMessage({ role: 'user', source: { kind: 'model-change' }, content: 'switched' }), 'ignore')
  assert.equal(classifyUserMessage({ role: 'user', source: { kind: 'retry' }, content: [] }), 'ignore')
  assert.equal(
    classifyUserMessage({ role: 'user', content: [{ type: 'text', text: '  [model changed: assistant turns above this point were generated by x; the session continues with y]' }] }),
    'ignore',
  )

  assert.equal(classifyUserMessage({ role: 'user', source: { kind: 'runtime-context' }, content: 'time=now' }), 'context')
  assert.equal(
    classifyUserMessage({ role: 'user', source: { kind: 'skill-catalog' }, content: [{ type: 'text', text: '<system-reminder>\n<available_skills>foo</available_skills>\n</system-reminder>' }] }),
    'context',
  )
  assert.equal(
    classifyUserMessage({ role: 'user', content: [{ type: 'text', text: ' <system-reminder><available_skills>bar</available_skills></system-reminder>' }] }),
    'context',
  )
  assert.equal(classifyUserMessage({ role: 'user', source: { kind: 'agent-instructions' }, content: 'rules' }), 'context')

  assert.equal(classifyUserMessage({ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'hello' }] }), 'human')
  assert.equal(classifyUserMessage({ role: 'user', source: { kind: 'command' }, content: [{ type: 'text', text: '/help' }] }), 'human')
  assert.equal(classifyUserMessage({ role: 'user', content: 'plain prompt' }), 'human')

  // isConversationalMessage and buildDshContextHandoff must strip [model changed: ...] and <system-reminder>.
  const modelChangedTagged = {
    id: 'mc-1',
    role: 'user',
    source: { kind: 'model-selection' },
    content: [{ type: 'text', text: '[model changed: assistant turns above this point were generated by bad-model; the session continues with good-model]' }],
  }
  const modelChangedUntagged = {
    id: 'mc-2',
    role: 'user',
    content: [{ type: 'text', text: '[model changed: assistant turns above this point were generated by legacy; the session continues with next]' }],
  }
  const skillTagged = {
    id: 'sk-1',
    role: 'user',
    source: { kind: 'skill-catalog' },
    content: [{ type: 'text', text: '<system-reminder>\n<available_skills>skill-alpha</available_skills>\n</system-reminder>' }],
  }
  const skillUntagged = {
    id: 'sk-2',
    role: 'user',
    content: [{ type: 'text', text: '<system-reminder><available_skills>skill-beta</available_skills></system-reminder>' }],
  }
  assert.equal(isConversationalMessage(modelChangedTagged), false)
  assert.equal(isConversationalMessage(modelChangedUntagged), false)
  assert.equal(isConversationalMessage(skillTagged), false)
  assert.equal(isConversationalMessage(skillUntagged), false)

  const messages = [
    { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'DSH real question' }] },
    skillTagged,
    modelChangedTagged,
    { id: 'a1', role: 'assistant', content: [{ type: 'text', text: 'DSH real answer' }] },
    modelChangedUntagged,
    skillUntagged,
    { id: 'u2', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'Next iCode question' }] },
  ]
  const handoff = buildDshContextHandoff({ messages, newUserMessages: [messages[6]], syncedSet: new Set() })
  assert.match(handoff.text, /DSH real question/)
  assert.match(handoff.text, /DSH real answer/)
  assert.doesNotMatch(handoff.text, /\[model changed:/)
  assert.doesNotMatch(handoff.text, /<system-reminder>/)
  assert.doesNotMatch(handoff.text, /available_skills/)

  // extractLatestRuntimeContext & extractStepContextUpdates include all 'context' user messages and omit 'ignore'.
  const latestCtx = extractLatestRuntimeContext(messages)
  assert.match(latestCtx, /skill-beta/)
  assert.doesNotMatch(latestCtx, /\[model changed:/)
  const stepCtx = extractStepContextUpdates(messages, 4)
  assert.match(stepCtx, /skill-beta/)
  assert.doesNotMatch(stepCtx, /\[model changed:/)
})

test('BUG-6 & BUG-5: failed/cancelled turns do not concatenate into next prompt, synthetic reminders go to dshRuntimeContext, retry takes only last human, and bridge/turn passes dshMessageIds', async () => {
  const openArgsList = []
  let sinksRef = null
  const worker = {
    open(_method, args, sinks) {
      openArgsList.push(args)
      sinksRef = sinks
      return () => {}
    },
    call: async () => ({}),
    sendToolResult() {},
    sendBridgeReply() {},
  }
  const bridge = new IcodeTurnBridge({ get: () => undefined, on: () => () => {} }, worker)
  const agent = { id: 'sess-bug6-main', session: { header: { agentPreset: 'icode', cwd: '/tmp' } } }

  const u1 = { id: 'msg-u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'S2-TURN1-OK' }] }
  const a1 = { id: 'msg-a1', role: 'assistant', content: [{ type: 'text', text: 'Turn 1 answer' }] }
  const u2 = { id: 'msg-u2', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'S2-TURN2-BAD401' }] }
  const modelChangedTagged = {
    id: 'msg-mc1',
    role: 'user',
    source: { kind: 'model-selection' },
    content: [{ type: 'text', text: '[model changed: assistant turns above this point were generated by bad; the session continues with good]' }],
  }
  const modelChangedUntagged = {
    id: 'msg-mc2',
    role: 'user',
    content: [{ type: 'text', text: '[model changed: assistant turns above this point were generated by old; the session continues with new]' }],
  }
  const skillCatalog = {
    id: 'msg-sk1',
    role: 'user',
    source: { kind: 'skill-catalog' },
    content: [{ type: 'text', text: '<system-reminder>\n<available_skills>deploy-helper</available_skills>\n</system-reminder>' }],
  }
  const untaggedReminder = {
    id: 'msg-sk2',
    role: 'user',
    content: [{ type: 'text', text: '<system-reminder><available_skills>lint-helper</available_skills></system-reminder>' }],
  }
  const u3 = { id: 'msg-u3', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'S2-TURN3-NEW-MSG-AFTER-401' }] }

  // Turn 1 succeeds.
  const p1 = drainStream(bridge.runStepStream(agent, {
    provider: 'icode', model: 'ic-1', messages: [u1], tools: [],
  }))
  await tick()
  assert.equal(openArgsList[0].prompt, 'S2-TURN1-OK')
  assert.deepEqual(openArgsList[0].dshMessageIds, ['msg-u1'])
  sinksRef.send({ type: 'turn-end', status: 'completed', finalText: 'Turn 1 answer' })
  await p1

  // Turn 2 fails with 401 (no assistant message is appended afterwards).
  const p2 = drainStream(bridge.runStepStream(agent, {
    provider: 'icode', model: 'ic-bad', messages: [u1, a1, u2], tools: [],
  }))
  await tick()
  assert.equal(openArgsList[1].prompt, 'S2-TURN2-BAD401')
  assert.deepEqual(openArgsList[1].dshMessageIds, ['msg-u2'])
  sinksRef.send({ type: 'turn-end', status: 'error', error: 'HTTP 401 Unauthorized' })
  const t2Chunks = await p2
  assert.equal(t2Chunks.at(-1)?.reason?.kind, 'error')

  // Turn 3 after model switch + skill reminders + new user message (still no assistant between u2 and u3).
  const p3 = drainStream(bridge.runStepStream(agent, {
    provider: 'icode',
    model: 'ic-good',
    messages: [u1, a1, u2, modelChangedTagged, modelChangedUntagged, skillCatalog, untaggedReminder, u3],
    tools: [],
  }))
  await tick()
  const turn3Args = openArgsList[2]
  assert.equal(turn3Args.prompt, 'S2-TURN3-NEW-MSG-AFTER-401', 'failed Turn 2 prompt and synthetic DSH messages must not pollute Turn 3 prompt')
  assert.doesNotMatch(turn3Args.prompt, /S2-TURN2-BAD401/)
  assert.doesNotMatch(turn3Args.prompt, /\[model changed:/)
  assert.doesNotMatch(turn3Args.prompt, /<system-reminder>/)
  assert.match(turn3Args.dshRuntimeContext || '', /deploy-helper/, 'skill-catalog reminder must be forwarded in dshRuntimeContext')
  assert.match(turn3Args.dshRuntimeContext || '', /lint-helper/, 'untagged <system-reminder> must be forwarded in dshRuntimeContext')
  assert.doesNotMatch(turn3Args.dshRuntimeContext || '', /\[model changed:/, '[model changed: ...] must not enter dshRuntimeContext')
  assert.deepEqual(turn3Args.dshMessageIds, ['msg-u3'], 'bridge/turn must forward exact dshMessageIds for UndoTurn mapping')
  assert.equal(turn3Args.contextHandoff, undefined)
  sinksRef.send({ type: 'turn-end', status: 'completed', finalText: 'Turn 3 answer' })
  await p3

  // Cancelled/aborted Turn 4 must also not concatenate into Turn 5, and explicit retry after two
  // failed turns must send ONLY the single last human message.
  const a3 = { id: 'msg-a3', role: 'assistant', content: [{ type: 'text', text: 'Turn 3 answer' }] }
  const u4 = { id: 'msg-u4', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'S2-TURN4-CANCELLED' }] }
  const u5 = { id: 'msg-u5', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'S2-TURN5-FAILED-RETRY-TARGET' }] }

  const ac4 = new AbortController()
  const p4 = drainStream(bridge.runStepStream(agent, {
    provider: 'icode', model: 'ic-good', messages: [u1, a1, u2, u3, a3, u4], tools: [], signal: ac4.signal,
  }))
  await tick()
  ac4.abort()
  const t4Chunks = await p4
  assert.equal(t4Chunks.at(-1)?.reason?.kind, 'aborted')

  // Turn 5 arrives with u4 still unanswered -> must send ONLY u5.
  const p5 = drainStream(bridge.runStepStream(agent, {
    provider: 'icode', model: 'ic-good', messages: [u1, a1, u2, u3, a3, u4, u5], tools: [],
  }))
  await tick()
  assert.equal(openArgsList[4].prompt, 'S2-TURN5-FAILED-RETRY-TARGET')
  assert.deepEqual(openArgsList[4].dshMessageIds, ['msg-u5'])
  sinksRef.send({ type: 'turn-end', status: 'error', error: 'HTTP 500' })
  await p5

  // Explicit retry without a new user message (DSH appends empty kind:'retry' message) -> ONLY u5!
  const retryTrigger = { id: 'msg-retry-1', role: 'user', source: { kind: 'retry' }, content: [] }
  const pRetry = drainStream(bridge.runStepStream(agent, {
    provider: 'icode', model: 'ic-good', messages: [u1, a1, u2, u3, a3, u4, u5, retryTrigger], tools: [],
  }))
  await tick()
  assert.equal(openArgsList[5].prompt, 'S2-TURN5-FAILED-RETRY-TARGET', 'explicit retry must replay only the single last human message')
  assert.doesNotMatch(openArgsList[5].prompt, /S2-TURN4-CANCELLED/)
  assert.deepEqual(openArgsList[5].dshMessageIds, ['msg-u5'])
  sinksRef.send({ type: 'turn-end', status: 'completed', finalText: 'Recovered' })
  await pRetry

  // Brand-new iCode session where Turn 1 itself fails 401 -> Turn 2 must not leak Turn 1 via prompt OR contextHandoff.
  const freshAgent = { id: 'sess-bug6-fresh', session: { header: { agentPreset: 'icode', cwd: '/tmp' } } }
  const f1 = { id: 'f-u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'FRESH-TURN1-BAD401' }] }
  const f2 = { id: 'f-u2', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'FRESH-TURN2-OK' }] }
  const pf1 = drainStream(bridge.runStepStream(freshAgent, {
    provider: 'icode', model: 'ic-bad', messages: [f1], tools: [],
  }))
  await tick()
  sinksRef.send({ type: 'turn-end', status: 'error', error: 'HTTP 401' })
  await pf1

  const pf2 = drainStream(bridge.runStepStream(freshAgent, {
    provider: 'icode', model: 'ic-good', messages: [f1, modelChangedTagged, f2], tools: [],
  }))
  await tick()
  const freshTurn2Args = openArgsList.at(-1)
  assert.equal(freshTurn2Args.prompt, 'FRESH-TURN2-OK')
  assert.equal(freshTurn2Args.contextHandoff, undefined, 'failed Turn 1 must not leak into contextHandoff on Turn 2')
  assert.deepEqual(freshTurn2Args.dshMessageIds, ['f-u2'])
  sinksRef.send({ type: 'turn-end', status: 'completed', finalText: 'ok' })
  await pf2

  // Lifecycle cleanup: forgetSession and dispose clear dispatchedUserMsgKeys.
  assert.equal(bridge.dispatchedUserMsgKeys.has(agent.id), true)
  bridge.forgetSession(agent.id)
  assert.equal(bridge.dispatchedUserMsgKeys.has(agent.id), false)
  assert.equal(bridge.dispatchedUserMsgKeys.has(freshAgent.id), true)
  bridge.dispose()
  assert.equal(bridge.dispatchedUserMsgKeys.size, 0)
})
