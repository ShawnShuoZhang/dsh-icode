// Round-3 independent evidence tests for residual contract gaps (R2-03/04/05).
// They execute the real Host apply() and file provider modules against
// adversarial shapes; green here is scoped transport/file-boundary evidence,
// not a claim that every real-host/iframe/WS path was exhaustively exercised.
import assert from 'node:assert/strict'
import {mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {runInNewContext} from 'node:vm'
import {apply} from '../../src/index.js'
import {binaryResponse, fileReferences, fileRpc, fileScope, watchFiles} from '../../src/files.js'

const owner = () => ({principal: {kind: 'owner'}, signal: new AbortController().signal})
const guest = () => ({principal: {kind: 'guest'}, signal: new AbortController().signal})
const i18nSource = readFileSync(new URL('../../src/i18n.js', import.meta.url), 'utf8')

function response() {
  const state = {status: null, headers: {}, body: null, ended: false}
  state.writeHead = (status, headers) => { state.status = status; if (headers) state.headers = headers; return state }
  state.end = body => { state.body = body; state.ended = true; return state }
  return state
}

function hostHarness({html = true} = {}) {
  const routes = [], upgrades = [], handlers = new Map(), disposers = [], notices = []
  const logger = {info() {}, warn() {}}
  const graph = {rev: 'qa-graph', entries: [{id: 'dsh-icode'}], batches: []}
  const ctx = {
    on(event, handler) { handlers.set(event, handler) },
    get(name) {
      if (name === 'clientModules') return {graphFor: () => graph}
      return undefined // optional tools/attachments absent on purpose
    },
    logger,
    effect(run) { const dispose = run(); if (typeof dispose === 'function') disposers.push(dispose) },
    webServer: {
      register(route) { routes.push(route) },
      registerUpgrade(route) { upgrades.push(route) },
      async readResource() {
        return new Response(html ? '<!doctype html><title>DSH QA</title>' : '{"not":"html"}',
          {headers: {'Content-Type': html ? 'text/html; charset=utf-8' : 'application/json'}})
      },
    },
  }
  assert.doesNotThrow(() => apply(ctx, {tools: {enabled: false}}))
  const route = path => {
    const found = routes.find(item => item.path === path)
    assert.ok(found, 'missing route ' + path)
    return found
  }
  return {routes, upgrades, handlers, disposers, notices, graph, route}
}

test('R2-04/DSH-INT-14: /dsh-icode-view resource enforces owner, HTML content type and frame policy', async t => {
  const h = hostHarness()
  t.after(() => h.disposers.forEach(dispose => { try { dispose() } catch {} }))
  const view = h.route('/dsh-icode-view')
  assert.equal(view.kind, 'exact')
  assert.equal(view.auth, 'required')
  const request = new Request('http://localhost/dsh-icode-view')
  const denied = await view.resource(request, guest())
  assert.equal(denied.status, 403)
  await denied.body?.cancel()
  const ok = await view.resource(request, owner())
  assert.equal(ok.status, 200)
  assert.equal(ok.headers.get('cache-control'), 'no-store')
  assert.match(ok.headers.get('content-security-policy'), /frame-ancestors 'self'/)
  assert.match(await ok.text(), /DSH QA/)
  const nonHtml = hostHarness({html: false})
  t.after(() => nonHtml.disposers.forEach(dispose => { try { dispose() } catch {} }))
  const unsupported = await nonHtml.route('/dsh-icode-view').resource(request, owner())
  assert.equal(unsupported.status, 503)
  await unsupported.body?.cancel()
  // index-inject is owner-only and emits exactly one style + one body script.
  const rows = []
  h.handlers.get('webserver/index-inject')(rows, guest())
  assert.deepEqual(rows, [])
  h.handlers.get('webserver/index-inject')(rows, owner())
  assert.deepEqual(rows.map(row => row.kind), ['style', 'script'])
  assert.ok(rows.every(row => typeof row.text === 'string' && row.text.length > 500))
})

test('R2-04/DSH-INT-15: upgrade route is registered and destroys non-owner sockets before upgrade', () => {
  const h = hostHarness()
  try {
    assert.equal(h.upgrades.length, 1)
    const upgrade = h.upgrades[0]
    assert.equal(upgrade.path, '/icode/api/remote.mux')
    assert.equal(upgrade.auth, 'required')
    const socket = {destroyed: false, destroy() { this.destroyed = true }}
    upgrade.handler({url: '/icode/api/remote.mux'}, socket, Buffer.alloc(0), guest())
    assert.equal(socket.destroyed, true)
    // Owner path reaches wss.handleUpgrade only with a real socket; the
    // non-owner refusal is the independently reproducible boundary here.
    assert.equal(typeof upgrade.handler, 'function')
  } finally {
    h.disposers.forEach(dispose => { try { dispose() } catch {} })
  }
})

test('R2-04/DSH-INT-16: /icode/rpc rejects non-owner, wrong media/method and malformed or oversized calls', async () => {
  const h = hostHarness()
  const rpc = h.route('/icode/rpc')
  assert.equal(rpc.kind, 'exact')
  assert.equal(rpc.auth, 'required')
  const call = async (req, peer) => {
    const res = response()
    await rpc.handler(req, res, peer)
    return res
  }
  // DSH webServer hands Node/IncomingMessage-shaped requests (plain headers
  // object + async-iterable body), not Fetch Request.
  const wire = (method, contentType, body) => ({
    method, url: '/icode/rpc', headers: contentType ? {'content-type': contentType} : {},
    signal: new AbortController().signal,
    async *[Symbol.asyncIterator]() { if (body !== undefined) yield Buffer.isBuffer(body) ? body : Buffer.from(body) },
  })
  const body = JSON.stringify({type: 'client-request', rpcId: 'qa', method: 'session/list', payload: {args: {}}})
  assert.equal((await call(wire('POST', 'application/json', body), guest())).status, 403)
  assert.equal((await call(wire('GET', 'application/json', undefined), owner())).status, 415)
  assert.equal((await call(wire('POST', 'text/plain', body), owner())).status, 415)
  assert.equal((await call(wire('POST', undefined, body), owner())).status, 415)
  const badBodies = [
    '{not json',
    JSON.stringify({type: 'wrong', rpcId: 'qa', method: 'session/list', payload: {}}),
    JSON.stringify({type: 'client-request', rpcId: 7, method: 'session/list', payload: {}}),
    JSON.stringify({type: 'client-request', rpcId: 'qa', method: 7, payload: {}}),
    JSON.stringify({type: 'client-request', rpcId: 'qa', method: 'session/list'}),
  ]
  for (const text of badBodies) {
    const res = await call(wire('POST', 'application/json', text), owner())
    assert.equal(res.status, 400, text.slice(0, 60))
  }
  const tooLarge = await call(wire('POST', 'application/json', Buffer.alloc(24 * 1024 * 1024 + 16, 0x20)), owner())
  assert.equal(tooLarge.status, 400)
  assert.equal(tooLarge.ended, true)
})

test('R2-04/DSH-INT-33: /icode/session.export refuses non-owner, wrong method, invalid id and never accepts a path', async () => {
  const h = hostHarness()
  try {
    const exp = h.route('/icode/session.export')
    const call = async (url, method, peer) => {
      const res = response()
      await exp.handler({method, url, headers: {}, signal: new AbortController().signal}, res, peer)
      return res
    }
    assert.equal((await call('/icode/session.export?sessionId=icode-ok', 'GET', guest())).status, 403)
    assert.equal((await call('/icode/session.export?sessionId=icode-ok', 'POST', owner())).status, 405)
    for (const bad of ['', '..%2Fsecret', 'icode-ok/../x', 'other-id', 'icode-a%00b']) {
      assert.equal((await call('/icode/session.export?sessionId=' + bad, 'GET', owner())).status, 400, bad)
    }
  } finally {
    h.disposers.forEach(dispose => { try { dispose() } catch {} })
  }
})

test('R2-05/DSH-INT-20: fileScope rejects hostId, relative, outside and junction/symlink escapes', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-icode-evidence-files-'))
  t.after(() => rmSync(dir, {recursive: true, force: true, maxRetries: 8, retryDelay: 120}))
  const root = join(dir, 'root'), extra = join(dir, 'extra'), outside = join(dir, 'outside')
  mkdirSync(root); mkdirSync(extra); mkdirSync(outside)
  writeFileSync(join(root, 'inside.txt'), 'inside-731\n')
  writeFileSync(join(extra, 'extra.txt'), 'extra-731\n')
  writeFileSync(join(outside, 'secret.txt'), 'outside-731\n')
  symlinkSync(outside, join(root, 'escape'), 'junction')
  const worker = {call: async (method, req) => {
    assert.equal(method, 'session/roots')
    assert.equal(req.sessionId, 'qa-session')
    return [root, extra]
  }}
  const scope = (location, options, hostId) => fileScope(worker, {
    workspaceFileScopeId: 'qa-session', location: {path: location, ...(hostId ? {hostId} : {})}, options,
  })
  for (const bad of [
    [join(root, 'inside.txt'), undefined, 'remote-host'],
    ['inside.txt', undefined, undefined],
    ['../outside/secret.txt', join(root, 'inside.txt'), undefined],
    [join(outside, 'secret.txt'), undefined, undefined],
    [join(root, 'escape', 'secret.txt'), undefined, undefined],
  ]) {
    await assert.rejects(scope(...bad), /仅支持本机 iCode 工作区|绝对路径|工作区之外/, JSON.stringify(bad.slice(0, 2)))
  }
  const ok = await scope(join(root, 'inside.txt'))
  assert.deepEqual(ok.scope.roots, [root, extra].map(rootDir => ({host: {kind: 'local'}, rootDir})))
  assert.equal(ok.scope.sessionId, 'qa-session')
  assert.equal(ok.location.path, join(root, 'inside.txt'))
  const second = await scope(join(extra, 'extra.txt'))
  assert.equal(second.scope.sessionId, 'qa-session')
  await assert.rejects(scope(join(root, 'escape', 'secret.txt'), undefined), /工作区之外/)
})

test('R2-05/DSH-INT-20: fileRpc forwards only read-only operations with trusted roots and rejects unknown/aborted calls', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-icode-evidence-rpc-'))
  try {
    const root = join(dir, 'root'); mkdirSync(root)
    const file = join(root, 'note.txt'); writeFileSync(file, '中文-731\n')
    const seen = []
    const files = {
      async list(scope, location, signal) { seen.push(['list', scope, location, signal]); return {entries: [{name: 'note.txt', type: 'file'}]} },
      async search(scope, location, request) { seen.push(['search', scope, location, request]); return {matches: [{path: 'note.txt', type: 'file'}]} },
      async read(scope, location, range, signal) { seen.push(['read', scope, location, range, signal]); return {text: '中文-731'} },
      async stat(scope, location, signal) { seen.push(['stat', scope, location, signal]); return {size: 11} },
      async readBytes(scope, location, range, signal) { seen.push(['readBytes', scope, location, range, signal]); return {data: new Uint8Array([1, 2, 3])} },
    }
    const ctx = {get(name) { assert.equal(name, 'workspaceFiles'); return files }}
    const worker = {call: async (method, req) => {
      assert.equal(method, 'session/roots'); assert.equal(req.sessionId, 'qa-session'); return [root]
    }}
    const args = {workspaceFileScopeId: 'qa-session', location: {path: file}, request: {query: 'not'}, range: {start: 0, end: 4}, options: {range: {start: 0, end: 3}}}
    const signal = new AbortController().signal
    assert.deepEqual(await fileRpc(ctx, worker, 'workspaceFiles/list', args, signal), {entries: [{name: 'note.txt', type: 'file'}]})
    assert.deepEqual(await fileRpc(ctx, worker, 'workspaceFiles/search', args, signal), {matches: [{path: 'note.txt', type: 'file'}]})
    assert.deepEqual(await fileRpc(ctx, worker, 'workspaceFiles/read', args, signal), {text: '中文-731'})
    assert.deepEqual(await fileRpc(ctx, worker, 'workspaceFiles/stat', args, signal), {size: 11})
    assert.deepEqual(await fileRpc(ctx, worker, 'workspaceFiles/readBytes', args, signal), {data: new Uint8Array([1, 2, 3])})
    assert.deepEqual(seen.map(row => row[0]), ['list', 'search', 'read', 'stat', 'readBytes'])
    for (const row of seen) assert.equal(row[1].roots[0].rootDir, root)
    assert.equal(seen[0][3], signal); assert.deepEqual(seen[2][3], {start: 0, end: 4}); assert.deepEqual(seen[4][3], {range: {start: 0, end: 3}})
    await assert.rejects(fileRpc(ctx, worker, 'workspaceFiles/rename', args, signal), /仅支持浏览和预览/)
    await assert.rejects(fileRpc(ctx, worker, 'workspaceFiles/write', args, signal), /仅支持浏览和预览/)
    const aborted = AbortSignal.abort()
    await assert.rejects(fileRpc(ctx, worker, 'workspaceFiles/stat', args, aborted), {name: 'AbortError'})
    const noFiles = {get() { return undefined }}
    await assert.rejects(fileRpc(noFiles, worker, 'workspaceFiles/list', args, signal), /工作区文件插件/)
  } finally {
    rmSync(dir, {recursive: true, force: true, maxRetries: 8, retryDelay: 120})
  }
})

test('R2-05/DSH-INT-20: file references are root-scoped, reject traversal, and binaryResponse keeps Uint8Array multipart framing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-icode-evidence-refs-'))
  try {
    const root = join(dir, 'root'); mkdirSync(join(root, 'src'), {recursive: true})
    writeFileSync(join(root, 'src', 'alpha.js'), 'alpha')
    writeFileSync(join(root, 'src', 'beta.js'), 'beta')
    mkdirSync(join(dir, 'outside')); writeFileSync(join(dir, 'outside', 'secret.js'), 'secret')
    const files = {
      async list(scope, location) {
        assert.ok(location.path.startsWith(root))
        return {entries: [{name: 'alpha.js', type: 'file'}, {name: 'beta.js', type: 'file'}, {name: 'src', type: 'directory'}]}
      },
      async search(scope, location, request) {
        assert.ok(location.path.startsWith(root))
        return {matches: [{path: 'alpha.js', type: 'file'}]}
      },
    }
    const ctx = {get(name) { assert.equal(name, 'workspaceFiles'); return files }}
    const worker = {call: async (method, req) => {
      assert.equal(method, 'session/roots'); assert.equal(req.sessionId, 'qa'); return [root]
    }}
    const signal = new AbortController().signal
    const listed = await fileReferences(ctx, worker, {agentId: 'qa', query: 'src/'}, signal)
    assert.deepEqual(listed.map(row => row.path), ['src/src', 'src/beta.js', 'src/alpha.js'])
    const searched = await fileReferences(ctx, worker, {agentId: 'qa', query: 'src/a'}, signal)
    assert.deepEqual(searched.map(row => row.path), ['src/alpha.js'])
    const traversal = await fileReferences(ctx, worker, {agentId: 'qa', query: 'src/../outside/se'}, signal)
    assert.deepEqual(traversal, [])
    const absolute = await fileReferences(ctx, worker, {agentId: 'qa', query: join(dir, 'outside', 'secret.js')}, signal)
    assert.deepEqual(absolute, [])
    const res = response()
    await binaryResponse(res, {type: 'server-response', rpcId: 'qa', result: {ok: true, value: {kind: 'bytes', data: new Uint8Array([80, 75, 3, 4])}}})
    assert.equal(res.status, 200)
    assert.match(res.headers['Content-Type'], /^multipart\/form-data; boundary=/)
    assert.equal(res.ended, true)
    const text = Buffer.from(res.body).toString('utf8')
    assert.match(text, /name="bytes-0"/)
    assert.match(text, /name="metadata"/)
    assert.match(text, /"attachments":\[\{"path":\["data"\],"codec":"bytes","part":"bytes-0"\}\]/)
    assert.match(text, /"data":null/)
  } finally {
    rmSync(dir, {recursive: true, force: true, maxRetries: 8, retryDelay: 120})
  }
})

test('R2-05/DSH-INT-20: watchFiles streams change frames, ends cleanly, and fails readably without aborting silently', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-icode-evidence-watch-'))
  t.after(() => rmSync(dir, {recursive: true, force: true, maxRetries: 8, retryDelay: 120}))
  const root = join(dir, 'root'); mkdirSync(root)
  const worker = {call: async () => [root]}
  const make = (changes, present = true) => ({get() { return present ? {changes} : undefined }})
  const frames = []
  const done = new Promise(resolve => {
    const sinks = {send: frame => frames.push(frame), end: resolve, fail: error => { frames.push({error}); resolve() }}
    const dispose = watchFiles(make(async function* () { yield {kind: 'created', path: 'a'}; yield {kind: 'changed', path: 'a'} }),
      worker, {workspaceFileScopeId: 'qa', location: {path: root}}, sinks)
    t.after(() => dispose())
  })
  await done
  assert.deepEqual(frames.map(f => f.kind), ['created', 'changed'])
  const missingFrames = []
  await new Promise(resolve => {
    watchFiles(make(null, false), worker, {workspaceFileScopeId: 'qa', location: {path: root}},
      {send: f => missingFrames.push(f), end: () => resolve(), fail: e => { missingFrames.push(e.message); resolve() }})
  })
  assert.match(missingFrames[0], /工作区文件插件不可用/)
})


test('R2-02/DSH-INT-31: real boot.js desktop shortcut binding diagnoses frozen/missing shapes and restores original references', () => {
  const source = readFileSync(new URL('../../src/boot.js', import.meta.url), 'utf8')
  function loadBoot() {
    const storage = new Map()
    const localStorage = {
      getItem: key => storage.has(key) ? storage.get(key) : null,
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: key => storage.delete(key),
    }
    const warnings = []
    const window = {
      frameElement: undefined,
      localStorage,
      sessionStorage: localStorage,
      addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    }
    const location = {protocol: 'dsh-app:', hostname: 'app', href: 'dsh-app://app/'}
      runInNewContext(i18nSource+'\n;\n'+source, {window, location, document: {}, console: {warn: message => warnings.push(String(message)), log() {}, error() {}}, navigator: {}})
    assert.equal(typeof window.dshIcode?.bindShortcuts, 'function')
    return {window, warnings}
  }
  const frozenRegistry = Object.freeze({dispatch() { return 'frozen-dispatch' }, invoke() { return 'frozen-invoke' }})
  for (const shortcuts of [
    {registry: frozenRegistry, config: {getSnapshot: () => ({})}},
    {registry: {}, config: {getSnapshot: () => ({})}},
    {registry: {dispatch() {}, invoke() {}}, config: {}},
    {registry: {dispatch() {}, invoke() {}}},
  ]) {
    const {window, warnings} = loadBoot()
    assert.doesNotThrow(() => window.dshIcode.bindShortcuts(shortcuts))
    assert.ok(window.dshIcode.integration().some(item => item.feature === 'shortcuts.registry'), 'missing/frozen shortcut shape must be diagnosed')
    assert.ok(warnings.some(line => /shortcuts\.registry/.test(line)))
    assert.equal(window.dshIcode.shortcutConfig, undefined)
  }
  // Complete shape: wrapper routes only when iCode is visible; cleanup restores exact references.
  const {window} = loadBoot()
  const calls = []
  const originalDispatch = function (...args) { calls.push(['dispatch', this, args]); return 'orig-dispatch' }
  const originalInvoke = function (...args) { calls.push(['invoke', this, args]); return 'orig-invoke' }
  const registry = {dispatch: originalDispatch, invoke: originalInvoke}
  const config = {getSnapshot: () => ({revision: 7})}
  const cleanup = window.dshIcode.bindShortcuts({registry, config})
  assert.equal(typeof cleanup, 'function')
  assert.notEqual(registry.dispatch, originalDispatch)
  assert.notEqual(registry.invoke, originalInvoke)
  assert.deepEqual(window.dshIcode.shortcutConfig(), {revision: 7})
  assert.equal(registry.dispatch('a', 'b'), 'orig-dispatch')
  assert.deepEqual(calls.at(-1), ['dispatch', registry, ['a', 'b']])
  assert.equal(registry.invoke('c'), 'orig-invoke')
  assert.deepEqual(calls.at(-1), ['invoke', registry, ['c']])
  cleanup()
  assert.equal(registry.dispatch, originalDispatch)
  assert.equal(registry.invoke, originalInvoke)
  assert.equal('shortcutConfig' in window.dshIcode, false)
  assert.equal(registry.dispatch('after-cleanup'), 'orig-dispatch')
})


test('R2-05/DSH-INT-37/27: real client VM shape faults in configForms, sidebarRight and registry.register degrade visibly', () => {
  const clientSource = readFileSync(new URL('../../src/client.js', import.meta.url), 'utf8')
  function applyClient(mutate) {
    const issues = []
    const registered = []
    const panel = {
      writeClipboard: async () => true, linkStats: () => () => {}, key: 'icode',
      sessionViews: {trajectory: '轨迹', tasks: '运行状态'}, active: () => 'qa', current: () => 'qa',
      activity() {}, error() {}, alert() {}, status() {}, leftMain() {}, selectionChanged() {},
      chooseFork(id) { return id }, bind(services) { this.services = services },
      open() {}, close() {}, missingReports() { return [] }, titles: {}, run() {},
      installAside() {}, installTraceMenus() {}, removeReviews() {},
    }
    const react = {
      createElement: (type, props, ...children) => ({type, props, children}),
      useState: value => [value, () => {}], useRef: () => ({current: null}),
      useEffect() {}, useLayoutEffect() {},
    }
    const window = {
      dshIcode: {
        isIcode: true, selected: () => true, current: () => 'qa', activity() {},
        reportCapability(feature, message) { issues.push({feature, message}) }, panel,
        sidebar: {observe() {}},
      },
      __ModuleLoader__: {load(definition) { this.definition = definition }},
      addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    }
      runInNewContext(i18nSource+'\n;\n'+clientSource, {window, location: {protocol:'http:',hostname:'127.0.0.1',href:'http://127.0.0.1/'}, console: {warn() {}, log() {}, error() {}}, navigator: {}})
    const module = window.__ModuleLoader__.definition.factory(name => {
      if (name === 'react') return react
      if (name === '@deepseek-ai/dsh-client-ui-primitives/client') return new Proxy({}, {get: (_, key) => key === 'then' ? undefined : () => ({})})
      return {}
    })
    const cleanup = () => {}
    const services = {
      remote: {$on() {}},
      locale: {
        getSnapshot: () => ({active: 'zh', locales: [{id: 'zh', label: '中文', fallback: 'en'}, {id: 'en', label: 'English'}], revision: 1}),
        subscribe: () => cleanup,
        register(ns, dicts) { this.dicts = dicts; return cleanup },
        bind(ns) { return (key, params) => {
          const template = this.dicts?.zh?.[key] ?? this.dicts?.en?.[key] ?? key
          return params ? template.replace(/\{(\w+)\}/g, (m, name) => name in params ? String(params[name]) : m) : template
        } },
      },
      slots: {
        inject(name, callback) { return callback() },
        register(entry) { registered.push(entry.name + ':' + (entry.id || entry.key || '')); return cleanup },
        entriesOfSlot() { return [{store: {}, inject: () => ({})}] },
        entries() { return [{options: {id: 'trajectory', label: '轨迹', frozen: false}}] },
      },
      shortcuts: {registry: {dispatch() {}, invoke() {}}, config: {getSnapshot: () => ({})}},
      configForms: {
        developerTools: {enabled: {getSnapshot: () => true, subscribe: () => cleanup}},
        get: () => ({getSnapshot: () => ({value: {performanceUsage: false}}), subscribe: () => cleanup}),
        describe: () => ({ensure: async () => ({})}),
      },
      sessionPanelActivities: {register: () => cleanup},
      contextMenus: {register: () => cleanup},
      sidebarRightTabs: {register: () => cleanup}, sidebarRight: {openTab() {}, close() {}},
      commandUi: {decorate: () => cleanup},
      'remote:workspaceFiles': {}, 'remote.workspaceFiles': {},
      sessions: {
        retainAgentScope: () => ({release() {}}),
        binding: () => ({session: {projections: {clear() {}}, resync: async () => {}}}),
        refresh: async () => {},
      },
      uiWorkspace: {
        forkSession: async () => 'forked',
        selection: {subscribe: () => cleanup, getSnapshot: () => ({sessionId: 'qa'})},
        openSession() {},
      },
      layout: {panelInfo: {subscribe: () => cleanup, getSnapshot: () => ({activePanelId: null})}},
    }
    mutate(services)
    const ctx = {
      get(name) { return Object.hasOwn(services, name) ? services[name] : undefined },
      on() {},
      remote: services.remote,
      effect(callback) { return callback() },
      inject(names, callback) {
        if (!names.every(name => Object.hasOwn(services, name))) return
        const scope = {...Object.fromEntries(names.map(name => [name, services[name]])), effect: callback => callback(), on() {}}
        return callback(scope)
      },
      slots: services.slots,
    }
    let error = null
    try { module.apply(ctx) } catch (caught) { error = caught }
    return {error, issues, registered, services}
  }

  const baseline = applyClient(() => {})
  assert.equal(baseline.error, null)
  assert.deepEqual(baseline.issues, [])
  assert.ok(baseline.registered.includes('conversation.view:icode-trajectory'))

  const noForms = applyClient(services => { services.configForms = {} })
  assert.equal(noForms.error, null)
  assert.ok(noForms.issues.some(issue => issue.feature === 'configForms' && /形状不兼容|已关闭/.test(issue.message)))

  const noRight = applyClient(services => { delete services.sidebarRight })
  assert.equal(noRight.error, null)
  assert.ok(noRight.issues.some(issue => issue.feature === 'client.sidebarRight'))
  assert.ok(!noRight.registered.some(name => name === 'sidebar.right.pane.tab:icode-btw' || name === 'sidebar.right.pane.tab:icode-diff'),
    'missing sidebarRight must not half-register right-pane slots')

  const badTabs = applyClient(services => { services.sidebarRightTabs = {register() { throw new Error('right tabs unavailable') }} })
  assert.equal(badTabs.error, null)
  assert.ok(badTabs.issues.some(issue => issue.feature === 'sidebarRightTabs.icode-btw'))
  assert.ok(badTabs.issues.some(issue => issue.feature === 'sidebarRightTabs.icode-diff'))
  assert.ok(!badTabs.issues.some(issue => issue.feature === 'cpp')) // sanity: unrelated labels absent

  const badActivities = applyClient(services => { services.sessionPanelActivities = {register() { throw new Error('activities unavailable') }} })
  assert.equal(badActivities.error, null)
  assert.ok(badActivities.issues.some(issue => issue.feature === 'sessionPanelActivities'))

  const badMenus = applyClient(services => { services.contextMenus = {register() { throw new Error('menus unavailable') }} })
  assert.equal(badMenus.error, null)
  assert.equal(badMenus.issues.filter(issue => /^contextMenus\./.test(issue.feature)).length, 2)
})
