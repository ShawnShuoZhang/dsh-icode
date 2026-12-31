// Manual Round-4 real-host transport probe for DSH-INT-14/15/19/34.
// Requires supported Node, real installed DSH Desktop/bundled Web 0.4.0-rc.2 +
// iCode 0.43.0, Playwright-core, Chrome and ws (already a product dependency).
// It uses only a temp fixture profile. Evidence collected:
//  - real owner browser iframe opens /icode/api/remote.mux and exchanges frames
//    (CDP Network.webSocket*), including actual DSH shell stream subscriptions;
//  - real iframe transport.fetch attempts vs actual network requests (shared
//    allowlist native /api/*, denied shell methods return readable errors with
//    no network fallthrough, other methods go to /icode/rpc);
//  - raw wss:// owner/non-owner, oversized/under-limit frames, invalid JSON,
//    binary frame, invalid shape/type/duplicate stream, wrong route rejection;
//  - all seven shell stubs via owner WS and a field-shape comparison with the
//    real DSH Host responses on outer /api/remote.mux.
//   node tests/compat/probe-real-transport.mjs
import assert from 'node:assert/strict'
import {spawn, spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {createRequire} from 'node:module'
import {setTimeout as delay} from 'node:timers/promises'
import WebSocket from 'ws'
import {fixture} from '../fixture.js'
import {findCli, root} from '../../scripts/dsh.js'
import '../../src/transport-contract.js'

const require = createRequire(import.meta.url)
const playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const fx = await fixture()
let child, browser
let failed = null
const LIMIT = 24 * 1024 * 1024
const SHELL = ['remoteAccess/follow', 'cuaAccess/sessionApps', 'productAnalytics/watchPolicy', 'pluginEvents/follow', 'deviceHub/presence', 'account/watch', 'connectorAccounts/watch']
// W1-R-12: every dynamic account/connector/device/product/CUA shell state is
// explicitly unavailable; only remoteAccess/follow and pluginEvents/follow
// keep truthful items.
const DISABLED = new Set(['deviceHub/presence', 'account/watch', 'connectorAccounts/watch', 'cuaAccess/sessionApps', 'productAnalytics/watchPolicy'])
const SHELL_FEATURES = {'cuaAccess/sessionApps': 'CUA 会话应用列表', 'productAnalytics/watchPolicy': 'DSH 产品遥测策略',
  'deviceHub/presence': '设备在线状态', 'account/watch': '账号登录状态', 'connectorAccounts/watch': '连接器账号'}
const transportContract = globalThis.__DSH_ICODE_TRANSPORT_CONTRACT__
const NATIVE_SHARED = new Set(transportContract.nativeShared)
const WORKER_ALLOWED = new Set(transportContract.workerRpc)
const NATIVE_CONDITIONAL = new Map(transportContract.nativeConditional.map(rule => [rule.path, new Set(rule.namespaces)]))
const expectedRoute = attempt => NATIVE_SHARED.has(attempt.path) || NATIVE_CONDITIONAL.get(attempt.path)?.has(attempt.ns) ? 'native'
  : WORKER_ALLOWED.has(attempt.path) ? 'worker' : 'denied'
const report = {node: process.versions.node}

function shape(value) {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value
}
function fieldDiff(stub, real, path = '$') {
  const diffs = []
  if (shape(stub) !== shape(real)) { diffs.push(path + ': stub ' + shape(stub) + ' vs real ' + shape(real)); return diffs }
  if (Array.isArray(stub) && Array.isArray(real) && stub.length && real.length) return fieldDiff(stub[0], real[0], path + '[]')
  if (shape(stub) === 'object') {
    for (const key of Object.keys(stub)) {
      if (!(key in real)) diffs.push(path + '.' + key + ': missing in real DSH frame')
      else diffs.push(...fieldDiff(stub[key], real[key], path + '.' + key))
    }
  }
  return diffs
}
function compact(value, depth = 0) {
  if (value === null) return null
  if (Array.isArray(value)) return depth > 3 ? '[array]' : value.slice(0, 2).map(v => compact(v, depth + 1))
  if (typeof value === 'object') {
    if (depth > 4) return '{object}'
    const out = {}
    for (const [k, v] of Object.entries(value)) {
      if (['entries', 'raw', 'schema', 'records'].includes(k) && Array.isArray(v)) out[k] = 'array(' + v.length + ')'
      else out[k] = compact(v, depth + 1)
    }
    return out
  }
  return typeof value === 'string' && value.length > 90 ? value.slice(0, 87) + '...' : value
}

function connect(url, headers = {}) {
  return new Promise(resolve => {
    const ws = new WebSocket(url, {headers, handshakeTimeout: 5000, perMessageDeflate: false, maxPayload: 64 * 1024 * 1024})
    const state = {ws, open: false, status: null, error: null, close: null, messages: [], unexpected: null}
    let settled = false
    const done = () => { if (!settled) { settled = true; resolve(state) } }
    ws.on('message', (data, isBinary) => state.messages.push({text: data.toString(), binary: isBinary}))
    ws.on('open', () => { state.open = true; done() })
    ws.on('unexpected-response', (_req, res) => { state.status = res.statusCode; res.resume(); done() })
    ws.on('error', error => { state.error = error.message; done() })
    ws.on('close', (code, reason) => { state.close = {code, reason: reason.toString()} })
    setTimeout(done, 6000)
  })
}
async function waitClose(state, timeout = 5000) {
  const stop = Date.now() + timeout
  while (!state.close && !state.error && Date.now() < stop) await delay(25)
  return state.close || state.error
}
async function waitMessages(state, count = 1, timeout = 5000) {
  const stop = Date.now() + timeout
  while (state.messages.length < count && !state.close && Date.now() < stop) await delay(25)
  return state.messages
}
function openFrame(streamId, endpoint) { return JSON.stringify({type: 'open', streamId, endpoint, payload: {args: {}}}) }
function itemsFor(state, streamId) {
  const out = []
  for (const raw of state.messages) {
    try { const frame = JSON.parse(raw.text); if (frame.streamId === streamId) out.push(frame) } catch {}
  }
  return out
}

try {
  child = spawn(process.execPath, [root + '/scripts/start.js', '--patch', fx.patch, '--no-open', '--port', '0'], {
    env: {...fx.env, DSH_CLI: findCli(), DSH_ICODE_WORKDIR: fx.cwd}, cwd: fx.cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  })
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('DSH startup timeout')), 40000)
    let log = ''
    const recv = data => { log += data; const m = log.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+(?=\s)/); if (m) { clearTimeout(timer); resolve(m[0]) } }
    child.stdout.on('data', recv); child.stderr.on('data', recv)
    child.on('exit', code => { clearTimeout(timer); reject(new Error('exit ' + code)) })
  })
  const origin = new URL(url).origin
  const wsOrigin = origin.replace(/^http/, 'ws')
  browser = await playwright.chromium.launch({executablePath: process.env.CHROME_PATH, headless: true})
  const context = await browser.newContext({locale: 'zh-CN', viewport: {width: 1380, height: 865}})
  await context.addInitScript(() => {
    let transport
    Object.defineProperty(window, '__DSH_TRANSPORT__', {configurable: true, get() { return transport }, set(value) {
      if (!value || typeof value.fetch !== 'function') { transport = value; return }
      const native = value.fetch.bind(value)
      value.fetch = async function(input, init) {
        const rec = {input: String(input), networkMethod: init?.method || 'GET'}
        try { rec.ns = JSON.parse(init?.body || 'null')?.payload?.args?.ns } catch {}
        try {
          const res = await native(input, init)
          rec.status = res.status
          rec.ok = res.ok
          rec.contentType = res.headers?.get?.('content-type') || ''
          try { const parsed = await res.clone().json(); const result = parsed?.result; rec.rpcOk = result?.ok; rec.code = result?.error?.code || null; rec.error = result?.error?.message?.slice(0, 220) || null; rec.details = result?.error?.details ?? null; rec.valueShape = result?.value === null ? 'null' : Array.isArray(result?.value) ? 'array' : typeof result?.value } catch {}
          return res
        } catch (error) { rec.error = error.name + ': ' + error.message; throw error }
        finally { (window.__T25_TRANSPORT_LOG__ || (window.__T25_TRANSPORT_LOG__ = [])).push(rec) }
      }
      transport = value
    }})
  })
  const page = await context.newPage()
  page.setDefaultTimeout(18000)
  const pageErrors = []
  page.on('pageerror', error => pageErrors.push(error.message))
  const consoleMessages = []
  page.on('console', message => consoleMessages.push({type: message.type(), text: message.text()}))
  const cdp = await context.newCDPSession(page)
  await cdp.send('Network.enable')
  const sockets = new Map()
  let seq = 0
  cdp.on('Network.webSocketCreated', e => sockets.set(e.requestId, {url: e.url, recv: [], sent: []}))
  cdp.on('Network.webSocketFrameReceived', e => { const s = sockets.get(e.requestId); if (s) s.recv.push(e.response.payloadData) })
  cdp.on('Network.webSocketFrameSent', e => { const s = sockets.get(e.requestId); if (s) s.sent.push(e.response.payloadData) })
  const network = []
  page.on('request', req => {
    const u = req.url()
    let frameUrl = ''
    try { frameUrl = req.frame()?.url() || '' } catch {}
    let method = null
    try { method = JSON.parse(req.postData() || 'null')?.method || null } catch {}
    network.push({frameUrl, pathname: new URL(u).pathname, method: req.method(), rpcMethod: method})
  })
  await page.goto(url, {waitUntil: 'domcontentloaded'})
  await page.getByText('DSH test', {exact: true}).first().waitFor()
  await page.locator('[data-backend=icode]').first().click()
  const ic = page.frameLocator('#dsh-icode-view')
  await ic.getByText('ic-test', {exact: true}).first().waitFor()
  await delay(2200)
  const attempts = await ic.locator('body').evaluate(() => window.__T25_TRANSPORT_LOG__ || [])
  const integration = await ic.locator('body').evaluate(() => window.dshIcode?.integration?.() || [])
  const iframeRequests = network.filter(r => r.frameUrl.includes('dsh-icode-view=1'))
  const iframeRpc = iframeRequests.filter(r => r.pathname === '/icode/rpc')
  const iframeNativePaths = [...new Set(iframeRequests.filter(r => r.pathname.startsWith('/api/')).map(r => r.pathname.slice(5)))].sort()
  const iframeRpcMethods = [...new Set(iframeRpc.map(r => r.rpcMethod).filter(Boolean))].sort()
  const actualSockets = [...sockets.values()].map(s => ({url: s.url, recv: s.recv, sent: s.sent}))
  const iframeSocket = actualSockets.find(s => s.url === wsOrigin + '/icode/api/remote.mux')
  assert.ok(iframeSocket, 'real iCode iframe must open owner /icode/api/remote.mux via its DSH connection; saw ' + JSON.stringify(actualSockets.map(s => s.url)))
  assert.equal(pageErrors.length, 0, 'real iframe page errors: ' + pageErrors.join(' | '))
  const slotProblems = consoleMessages.filter(m => /slot entry crashed|slot item crashed/i.test(m.text))
  assert.deepEqual(slotProblems, [], 'real iframe slot crashes: ' + JSON.stringify(slotProblems))
  assert.deepEqual(integration.filter(i => i.feature?.startsWith('slot.')), [], 'healthy real 0.4.0-rc.2 baseline must not emit false per-slot warnings: ' + JSON.stringify(integration))
  const sentFrames = iframeSocket.sent.map(text => { try { return JSON.parse(text) } catch { return null } }).filter(Boolean)
  const receivedFrames = iframeSocket.recv.map(text => { try { return JSON.parse(text) } catch { return null } }).filter(Boolean)
  const autoEndpoints = [...new Set(sentFrames.filter(f => f.type === 'open' && typeof f.endpoint === 'string').map(f => f.endpoint))]
  const actualShellSamples = {}
  const actualShellErrors = {}
  for (const frame of sentFrames) {
    if (frame.type !== 'open' || !SHELL.includes(frame.endpoint)) continue
    const item = receivedFrames.find(r => r.type === 'item' && r.streamId === frame.streamId)
    if (item) (actualShellSamples[frame.endpoint] || (actualShellSamples[frame.endpoint] = [])).push(item.value)
    const error = receivedFrames.find(r => r.type === 'error' && r.streamId === frame.streamId)
    if (error) (actualShellErrors[frame.endpoint] || (actualShellErrors[frame.endpoint] = [])).push(error.error)
  }
  for (const endpoint of ['remoteAccess/follow', 'pluginEvents/follow', 'deviceHub/presence', 'account/watch', 'connectorAccounts/watch']) {
    assert.ok(autoEndpoints.includes(endpoint), 'real iframe DSH client should subscribe ' + endpoint + '; sent ' + JSON.stringify(autoEndpoints))
    if (DISABLED.has(endpoint)) {
      assert.ok(!actualShellSamples[endpoint]?.length, endpoint + ' must never receive a fabricated item')
      const error = actualShellErrors[endpoint]?.[0]
      assert.ok(error, endpoint + ' must receive an explicit disabled error frame')
      assert.equal(error.code, 'gateway/invocation-unavailable', endpoint)
      assert.deepEqual(error.details, {endpoint}, endpoint)
      assert.ok(error.message.includes('请在 DSH 标签使用' + SHELL_FEATURES[endpoint]) && error.message.includes(endpoint), endpoint + ': ' + error.message)
    } else {
      assert.ok(actualShellSamples[endpoint]?.length, 'real iframe should receive a truthful baseline item for ' + endpoint)
    }
  }
  for (const endpoint of ['cuaAccess/sessionApps', 'productAnalytics/watchPolicy']) assert.ok(!autoEndpoints.includes(endpoint), endpoint + ' was expected to be explicitly opened in the owner-WS stub test, not auto-subscribed on this startup baseline')
  if (autoEndpoints.includes('session/follow')) assert.ok(receivedFrames.some(f => f.type === 'item' && typeof f.streamId === 'string' && f.value && typeof f.value === 'object'), 'session/follow through worker must deliver real iCode projection items')
  console.log('REAL_IFRAME_WS_OK ' + JSON.stringify({urlPath: new URL(iframeSocket.url).pathname, sent: sentFrames.length, received: receivedFrames.length,
    autoEndpoints, shellSamples: Object.fromEntries(Object.entries(actualShellSamples).map(([k, v]) => [k, compact(v[0])])),
    shellErrors: Object.fromEntries(Object.entries(actualShellErrors).map(([k, v]) => [k, compact(v[0])])),
    slotDiagnostics: integration.filter(i => i.feature?.startsWith('slot.')).length, slotCrashes: slotProblems.length}))

  // Transport allowlist audit over the real DSH shell attempts.
  assert.ok(attempts.length >= 20, 'expected real DSH shell transport attempts; got only ' + attempts.length)
  const audit = {shared: [], denied: [], rpc: [], unexpected: []}
  for (const attempt of attempts) {
    const path = attempt.input.replace(/^api\//, '')
    attempt.path = path
    const expected = expectedRoute(attempt)
    if (expected === 'native') {
      assert.ok(NATIVE_SHARED.has(path) || NATIVE_CONDITIONAL.get(path)?.has(attempt.ns), path + ' must be a versioned native allowlist entry')
      assert.equal(attempt.status, 200, path + ' shared native request status')
      assert.ok(iframeNativePaths.includes(path), path + ' must reach real DSH /api/' + path + '; iframe native paths ' + JSON.stringify(iframeNativePaths))
      audit.shared.push(path)
    } else if (expected === 'denied') {
      assert.equal(attempt.status, 200, path + ' denied response transport status')
      assert.equal(attempt.rpcOk, false, path + ' must return ok:false')
      assert.equal(attempt.code, 'gateway/invocation-unavailable', path + ' must use explicit unavailable error code')
      assert.deepEqual(attempt.details, {endpoint: path}, path + ' must carry details.endpoint')
      assert.match(attempt.error || '', /请在 DSH 标签使用/, path + ' must carry explicit DSH-tab guidance')
      assert.ok(!iframeNativePaths.includes(path), path + ' must not fall through to DSH /api/' + path)
      assert.ok(!iframeRpcMethods.includes(path), path + ' must not fall through to iCode RPC')
      audit.denied.push(path)
    } else {
      assert.ok(WORKER_ALLOWED.has(path), path + ' must be an explicit versioned worker allowlist entry')
      assert.equal(attempt.status, 200, path + ' routed request status')
      assert.ok(iframeRpcMethods.includes(path), path + ' must be observed as an actual /icode/rpc POST method; got ' + JSON.stringify(iframeRpcMethods))
      if (attempt.rpcOk === true) audit.rpc.push(path)
      else audit.unexpected.push({path, message: attempt.error, code: attempt.code})
    }
  }
  assert.equal(audit.unexpected.length, 0, 'real startup routed methods should all have a concrete iCode backend result: ' + JSON.stringify(audit.unexpected))
  const deniedNetwork = iframeRequests.filter(r => r.pathname.startsWith('/api/') && !NATIVE_SHARED.has(r.pathname.replace(/^\/api\//, '')) && !NATIVE_CONDITIONAL.has(r.pathname.replace(/^\/api\//, '')))
  assert.equal(deniedNetwork.length, 0, 'denied shell attempts never hit native network: ' + JSON.stringify(deniedNetwork))
  assert.ok(iframeRequests.filter(r => r.pathname === '/icode/rpc').every(r => WORKER_ALLOWED.has(r.rpcMethod)), 'every iframe worker RPC method must be in the versioned contract')
  // W1-R-12: startup auto-opens deviceHub/presence, gets an explicit WS
  // refusal and therefore no longer issues the follow-up deviceHub/list HTTP
  // call. CUA probes still exercise the explicit HTTP allowlist refusals.
  assert.ok(audit.denied.length >= 6, 'startup should exercise denied shell methods; got ' + JSON.stringify(audit.denied))
  assert.ok(audit.denied.some(p => p.startsWith('cuaAccess/')), 'cuaAccess/ denial observed')
  report.runtimeAudit = {contract: transportContract.schema, dshVersion: transportContract.dshVersion, revision: transportContract.revision,
    nativeSharedCount: NATIVE_SHARED.size, workerAllowlistCount: WORKER_ALLOWED.size,
    attempts: attempts.length, shared: [...new Set(audit.shared)].sort(), denied: [...new Set(audit.denied)].sort(), rpc: [...new Set(audit.rpc)].sort(), iframeNativePaths, iframeRpcMethods}
  console.log('REAL_TRANSPORT_ALLOWLIST_OK ' + JSON.stringify(report.runtimeAudit))

  // Real iframe-level probe of a plausible future/re-named RPC: explicit
  // invocation-unavailable with endpoint details and zero native/worker fetch.
  const networkCount = () => network.filter(r => r.frameUrl.includes('dsh-icode-view=1') && (r.pathname === '/icode/rpc' || r.pathname.startsWith('/api/'))).length
  const iframeNetworkBefore = networkCount()
  const futureDenied = await ic.locator('body').evaluate(async () => {
    const response = await window.__DSH_TRANSPORT__.fetch('api/session/futureProbe', {
      method:'POST', headers:{'content-type':'application/json'},
      body:JSON.stringify({type:'client-request',rpcId:'future-probe',method:'session/futureProbe',payload:{args:{}}}),
    })
    return response.json()
  })
  await delay(250)
  assert.equal(futureDenied.result.ok, false)
  assert.equal(futureDenied.result.error.code, 'gateway/invocation-unavailable')
  assert.deepEqual(futureDenied.result.error.details, {endpoint:'session/futureProbe'})
  assert.ok(futureDenied.result.error.message.startsWith('请在 DSH 标签使用'))
  const iframeNetworkAfter = networkCount()
  assert.equal(iframeNetworkAfter, iframeNetworkBefore, 'unlisted future RPC must issue zero native or worker requests')
  console.log('REAL_UNKNOWN_RPC_DENIED_OK ' + JSON.stringify({rpcId: futureDenied.rpcId, code: futureDenied.result.error.code, endpoint: futureDenied.result.error.details.endpoint, networkDelta: iframeNetworkAfter - iframeNetworkBefore}))
  // A known DSH-only shell method (deviceHub/list) is denied by the same real
  // iframe manifest path, even though the startup baseline no longer reaches it.
  const deviceDenied = await ic.locator('body').evaluate(async () => {
    const response = await window.__DSH_TRANSPORT__.fetch('api/deviceHub/list', {
      method:'POST', headers:{'content-type':'application/json'},
      body:JSON.stringify({type:'client-request',rpcId:'device-probe',method:'deviceHub/list',payload:{args:{}}}),
    })
    return response.json()
  })
  await delay(250)
  assert.equal(deviceDenied.result.ok, false)
  assert.equal(deviceDenied.result.error.code, 'gateway/invocation-unavailable')
  assert.deepEqual(deviceDenied.result.error.details, {endpoint:'deviceHub/list'})
  assert.ok(deviceDenied.result.error.message.startsWith('请在 DSH 标签使用'))
  const iframeNetworkDevice = networkCount()
  assert.equal(iframeNetworkDevice, iframeNetworkAfter, 'denied deviceHub/list must issue zero native or worker requests')
  console.log('REAL_DEVICE_RPC_DENIED_OK ' + JSON.stringify({rpcId: deviceDenied.rpcId, code: deviceDenied.result.error.code, endpoint: deviceDenied.result.error.details.endpoint, networkDelta: iframeNetworkDevice - iframeNetworkAfter}))

  // Raw network-level protocol tests against the real Host upgrade route.
  const cookies = await context.cookies()
  assert.ok(cookies.length > 0, 'real owner page must receive at least one session cookie')
  const cookie = cookies.map(c => c.name + '=' + c.value).join('; ')
  const mux = wsOrigin + '/icode/api/remote.mux'
  const nonOwner = await connect(mux)
  assert.equal(nonOwner.open, false, 'no-cookie non-owner must not establish /icode/api/remote.mux')
  const nonOwnerEvidence = {status: nonOwner.status, error: nonOwner.error}
  assert.ok(nonOwner.status !== 101 && nonOwner.open === false)
  console.log('REAL_WS_NON_OWNER_REJECTED ' + JSON.stringify(nonOwnerEvidence))

  const wrongRoute = await connect(wsOrigin + '/icode/api/not-a-route', {Cookie: cookie})
  assert.equal(wrongRoute.open, false, 'unknown upgrade route must not establish a socket')
  console.log('REAL_WS_WRONG_ROUTE_REJECTED ' + JSON.stringify({status: wrongRoute.status, error: wrongRoute.error}))

  const owner = await connect(mux, {Cookie: cookie})
  assert.equal(owner.open, true, 'owner cookie must establish real iCode WS: ' + JSON.stringify({status: owner.status, error: owner.error}))
  // Exercise all seven shell endpoints through the real owner socket.
  const stubFrames = {}
  const stubErrors = {}
  for (const endpoint of SHELL) {
    const id = 'probe-' + randomUUID()
    owner.ws.send(openFrame(id, endpoint))
    let frame
    const stop = Date.now() + 5000
    while (Date.now() < stop && !(frame = itemsFor(owner, id).find(f => f.type === 'item' || f.type === 'error'))) await delay(25)
    assert.ok(frame, endpoint + ' must return an item or error frame; messages=' + JSON.stringify(owner.messages.slice(-2)))
    if (DISABLED.has(endpoint)) {
      assert.equal(frame.type, 'error', endpoint + ' must be an explicit unavailable stream error, never a fake item value: ' + JSON.stringify(frame))
      stubErrors[endpoint] = frame.error
    } else {
      assert.equal(frame.type, 'item', endpoint + ' must keep its consumable baseline item')
      stubFrames[endpoint] = frame.value
    }
  }
  // Compatibility assertions against real DSH 0.4 frontend contract fields.
  assert.deepEqual(stubFrames['remoteAccess/follow'], {type: 'baseline', owner: true})
  for (const [endpoint, feature] of Object.entries(SHELL_FEATURES)) {
    const error = stubErrors[endpoint]
    assert.ok(error, endpoint + ' must be explicitly unavailable')
    assert.equal(error.code, 'gateway/invocation-unavailable')
    assert.equal(error.details.endpoint, endpoint)
    assert.ok(error.message.includes('请在 DSH 标签使用') && error.message.includes(endpoint) && error.message.includes(feature), error.message)
  }
  const graph = stubFrames['pluginEvents/follow']
  assert.equal(graph.type, 'baseline'); assert.equal(typeof graph.graph.rev, 'string'); assert.ok(Array.isArray(graph.graph.entries)); assert.ok(graph.graph.entries.length > 0)
  assert.equal(typeof graph.graph.release?.version, 'string')
  assert.deepEqual(Object.keys(stubFrames).sort(), ['pluginEvents/follow', 'remoteAccess/follow'])
  report.stubs = {frames: Object.fromEntries(Object.entries(stubFrames).map(([k, v]) => [k, compact(v)])),
    explicitErrors: Object.fromEntries(Object.entries(stubErrors).map(([k, v]) => [k, {code: v.code, message: v.message, details: v.details}]))}
  console.log('REAL_WS_OWNER_STUBS_OK ' + JSON.stringify(report.stubs))

  // Real DSH Host responses for the same seven endpoints, as field-shape ground truth.
  const outer = await connect(wsOrigin + '/api/remote.mux', {Cookie: cookie})
  assert.equal(outer.open, true, 'real outer DSH /api/remote.mux must accept owner cookie: ' + JSON.stringify({status: outer.status, error: outer.error}))
  const outerIds = {}
  for (const endpoint of SHELL) {
    const id = 'outer-' + randomUUID()
    outerIds[id] = endpoint
    outer.ws.send(openFrame(id, endpoint))
  }
  await delay(1800)
  const compare = {}
  for (const [id, endpoint] of Object.entries(outerIds)) {
    const frames = itemsFor(outer, id)
    const item = frames.find(f => f.type === 'item')
    if (DISABLED.has(endpoint)) {
      // iCode deliberately exposes no dynamic DSH account/connector/device
      // state. Record what the real Host currently has without requiring a
      // fabricated field-shape match against it.
      compare[endpoint] = {disabled: true, realValue: item ? compact(item.value) : undefined,
        realFrame: item ? null : (frames.find(f => f.type === 'error') || null),
        stubError: stubErrors[endpoint] ? {code: stubErrors[endpoint].code, message: stubErrors[endpoint].message, details: stubErrors[endpoint].details} : null,
        fieldDiffs: []}
      continue
    }
    if (!item) { compare[endpoint] = {realFrame: frames.find(f => f.type === 'error') || null, fieldDiffs: ['no real Host item frame received within 1.8s']}; continue }
    const diffs = fieldDiff(stubFrames[endpoint], item.value)
    compare[endpoint] = {realValue: compact(item.value), stubValue: compact(stubFrames[endpoint]), fieldDiffs: diffs}
  }
  report.stubFieldCompare = compare
  console.log('REAL_STUB_FIELD_COMPARE ' + JSON.stringify(compare))
  for (const [endpoint, row] of Object.entries(compare)) {
    if (DISABLED.has(endpoint)) continue
    if (row.realFrame) { assert.ok(SHELL.includes(endpoint)); continue }
    // Type/key coverage is required for the two truthful lifecycle baselines.
    assert.deepEqual(row.fieldDiffs, [], endpoint + ' stub fields must cover real DSH frame shape: ' + JSON.stringify(row.fieldDiffs))
  }
  // Real Host ground truth: it rejects the args-less CUA call and has no
  // active productAnalytics policy invocation. Dynamic endpoints stay
  // explicitly unavailable in iCode regardless of the real signed-in state.
  assert.equal(compare['cuaAccess/sessionApps'].realFrame?.type, 'error')
  assert.equal(compare['cuaAccess/sessionApps'].realFrame?.error?.code, 'gateway/arguments-invalid')
  assert.equal(compare['productAnalytics/watchPolicy'].realFrame?.type, 'error')
  assert.equal(compare['productAnalytics/watchPolicy'].realFrame?.error?.code, 'gateway/invocation-unavailable')
  for (const endpoint of DISABLED) assert.ok(stubErrors[endpoint], endpoint + ' explicit unavailable error recorded')
  owner.ws.close(); outer.ws.close()

  // Protocol rejection cases on fresh owner sockets.
  const invalidJson = await connect(mux, {Cookie: cookie}); assert.equal(invalidJson.open, true)
  invalidJson.ws.send('{not json')
  const invalidJsonClose = await waitClose(invalidJson)
  assert.equal(invalidJsonClose?.code, 1007, 'invalid JSON must close 1007: ' + JSON.stringify(invalidJsonClose))

  const binary = await connect(mux, {Cookie: cookie}); assert.equal(binary.open, true)
  binary.ws.send(Buffer.from([1, 2, 3]))
  const binaryClose = await waitClose(binary)
  assert.equal(binaryClose?.code, 1008, 'binary frame must close 1008: ' + JSON.stringify(binaryClose))

  const missingId = await connect(mux, {Cookie: cookie}); assert.equal(missingId.open, true)
  missingId.ws.send(JSON.stringify({type: 'open', endpoint: 'remoteAccess/follow'}))
  const missingIdClose = await waitClose(missingId)
  assert.equal(missingIdClose?.code, 1008, 'missing streamId must close 1008: ' + JSON.stringify(missingIdClose))

  const badType = await connect(mux, {Cookie: cookie}); assert.equal(badType.open, true)
  badType.ws.send(JSON.stringify({type: 'bogus-request', streamId: 'bad-type', endpoint: 'remoteAccess/follow'}))
  await delay(250)
  assert.equal(badType.close, null, 'unknown non-open frame type is ignored, not a fatal protocol error')
  assert.equal(badType.ws.readyState, WebSocket.OPEN, 'connection stays usable after ignored unknown type')
  badType.ws.send(openFrame('after-bad-type', 'remoteAccess/follow'))
  await waitMessages(badType, 1, 4000)
  const afterBad = itemsFor(badType, 'after-bad-type').find(f => f.type === 'item')
  assert.deepEqual(afterBad?.value, {type: 'baseline', owner: true}, 'real stream still works after ignored unknown type')
  const badTypeOutcome = {ignored: true, connectionOpen: badType.ws.readyState === WebSocket.OPEN, nextValidFrame: afterBad?.value}
  badType.ws.close()

  const duplicate = await connect(mux, {Cookie: cookie}); assert.equal(duplicate.open, true)
  duplicate.ws.send(openFrame('dup', 'remoteAccess/follow'))
  await waitMessages(duplicate, 1, 3000)
  duplicate.ws.send(openFrame('dup', 'deviceHub/presence'))
  const duplicateClose = await waitClose(duplicate)
  assert.equal(duplicateClose?.code, 1008, 'duplicate streamId must close 1008: ' + JSON.stringify(duplicateClose))

  // Under-limit large frame (~23 MiB) is accepted and produces a real stub item.
  const large = await connect(mux, {Cookie: cookie}); assert.equal(large.open, true)
  const prefix = '{"type":"open","streamId":"large-ok","endpoint":"remoteAccess/follow","payload":{"args":{},"pad":"'
  const suffix = '"}}'
  large.ws.send(prefix + 'x'.repeat(23 * 1024 * 1024 - prefix.length - suffix.length) + suffix)
  await waitMessages(large, 1, 10000)
  const largeItem = itemsFor(large, 'large-ok').find(f => f.type === 'item')
  assert.ok(largeItem, '23 MiB owner frame below 24 MiB limit must be accepted and answered')
  assert.deepEqual(largeItem.value, {type: 'baseline', owner: true})
  assert.equal(large.ws.readyState, WebSocket.OPEN, 'connection must remain open after under-limit frame')
  large.ws.close()

  // >24 MiB frame must be rejected by the ws receiver's maxPayload limit.
  const oversized = await connect(mux, {Cookie: cookie}); assert.equal(oversized.open, true)
  oversized.ws.send('{"type":"open","streamId":"too-big","endpoint":"remoteAccess/follow","payload":{"pad":"' + 'y'.repeat(LIMIT + 1024) + '"}}')
  const oversizedEnd = await waitClose(oversized, 10000)
  const oversizedCode = oversizedEnd?.code
  assert.ok([1009, 1006].includes(oversizedCode) || oversizedEnd instanceof Error, 'over-24MiB frame must close connection (1009) or error: ' + JSON.stringify(oversizedEnd))
  assert.ok(!itemsFor(oversized, 'too-big').length, 'oversized frame must never be processed into an item')
  try { oversized.ws.terminate() } catch {}
  console.log('REAL_WS_PROTOCOL_REJECTIONS_OK ' + JSON.stringify({invalidJson: invalidJsonClose, binary: binaryClose, missingStreamId: missingIdClose, unknownFrameType: badTypeOutcome, duplicateStreamId: duplicateClose,
    underLimitBytes: 23 * 1024 * 1024, underLimitAccepted: true, overLimitBytes: LIMIT + 1024, overLimitOutcome: oversizedEnd instanceof Error ? oversizedEnd.message : oversizedEnd}))
  await page.close()
  console.log('REAL_TRANSPORT_OK ' + JSON.stringify({node: report.node, iframeSocketPath: new URL(iframeSocket.url).pathname, attempts: attempts.length,
    shared: [...new Set(audit.shared)].length, denied: [...new Set(audit.denied)].length, rpc: [...new Set(audit.rpc)].length, stubs: SHELL.length,
    stubShapeDiffs: Object.fromEntries(Object.entries(compare).filter(([k]) => !DISABLED.has(k)).map(([k, v]) => [k, v.fieldDiffs])),
    disabledEndpoints: Object.fromEntries([...DISABLED].map(endpoint => [endpoint, {
      stubFrame: 'error', stubCode: stubErrors[endpoint].code, stubMessage: stubErrors[endpoint].message,
      realHostFrame: compare[endpoint].realFrame?.type || (compare[endpoint].realValue !== undefined ? 'item' : 'none'),
      realHostCode: compare[endpoint].realFrame?.error?.code,
    }])),
    baselineSlotDiagnostics: integration.filter(i => i.feature?.startsWith('slot.')).length,
    baselineSlotCrashes: slotProblems.length}))
} catch (error) {
  failed = error
  console.error('REAL_TRANSPORT_FAIL', error?.stack || error)
} finally {
  await browser?.close()
  if (child && child.exitCode === null) {
    const exited = once(child, 'exit')
    try { spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {windowsHide: true, stdio: 'ignore'}) } catch {}
    await exited
    await delay(1200)
  }
  fx.close()
}
if (failed) process.exitCode = 1
