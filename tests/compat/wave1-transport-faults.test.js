// Independent Round-4 evidence for client primitives and boot private-global faults.
// Executes the real src/client.js and src/boot.js sources in isolated Node VM
// harnesses; real-browser counterparts live in tests/compat/probe-real-*.mjs.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import test from 'node:test'
import {setTimeout as delay} from 'node:timers/promises'
import {apply as applyHost, disabledStream, dshOnlyStreamFeature} from '../../src/index.js'
import '../../src/transport-contract.js'

const clientSource = readFileSync(new URL('../../src/client.js', import.meta.url), 'utf8')
const bootSource = readFileSync(new URL('../../src/boot.js', import.meta.url), 'utf8')
const transportContractSource = readFileSync(new URL('../../src/transport-contract.js', import.meta.url), 'utf8')
const i18nSource = readFileSync(new URL('../../src/i18n.js', import.meta.url), 'utf8')
const transportContract = globalThis.__DSH_ICODE_TRANSPORT_CONTRACT__
const requiredNames = (() => {
  const block = clientSource.match(/const names\s*=\s*\[([\s\S]*?)\]\s*let real\s*=/)
  assert.ok(block, 'client.js required primitives list must remain discoverable')
  return [...block[1].matchAll(/'([^']+)'/g)].map(m => m[1])
})()

function applyClient(primitives, {slotFault, slotDelayMs = 12, lateSlots = []} = {}) {
  const issues = []
  const attemptedSlots = []
  const react = {createElement: (type, props, ...children) => ({type, props, children}),
    useState: v => [v, () => {}], useRef: () => ({current: null}), useEffect() {}, useLayoutEffect() {}}
  const registered = []
  const window = {
    dshIcode: {isIcode: true, selected: () => true, activity() {}, reportCapability(f, m) { issues.push({feature: f, message: m}) }, clearCapability(f) { for (let i = issues.length - 1; i >= 0; i--) if (issues[i].feature === f) issues.splice(i, 1) },
      panel: {key: 'icode', sessionViews: {trajectory: '轨迹', tasks: '运行状态'}, active: () => 'qa', current: () => 'qa',
        writeClipboard: async () => true, linkStats: () => () => {}, activity() {}, error() {}, alert() {}, status() {}, leftMain() {},
        selectionChanged() {}, chooseFork: id => id, bind() {}, open() {}, close() {}, missingReports: () => [], titles: {}, run() {},
        installAside() {}, installTraceMenus() {}, removeReviews() {}},
      sidebar: {observe() {}}},
    __ModuleLoader__: {load(definition) { this.definition = definition }},
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
  }
  class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail } }
  class Event { constructor(type) { this.type = type } }
  runInNewContext(i18nSource+'\n;\n'+clientSource, {window, location: {protocol: 'http:', hostname: '127.0.0.1', href: 'http://127.0.0.1/'}, console: {warn() {}, log() {}, error() {}}, navigator: {}, CustomEvent, Event,
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, slotDelayMs)), clearTimeout})
  const module = window.__ModuleLoader__.definition.factory(name => {
    if (name === 'react') return react
    if (name === '@deepseek-ai/dsh-client-ui-primitives/client') return primitives
    return {}
  })
  const services = {
    remote: {$on() {}},
    locale: {
      getSnapshot: () => ({active: 'zh', locales: [{id: 'zh', label: '中文', fallback: 'en'}, {id: 'en', label: 'English'}], revision: 1}),
      subscribe: () => () => {},
      register(ns, dicts) { this.dicts = dicts; return () => {} },
      bind() { return (key, params) => {
        const template = this.dicts?.zh?.[key] ?? this.dicts?.en?.[key] ?? key
        return params ? template.replace(/\{(\w+)\}/g, (m, name) => name in params ? String(params[name]) : m) : template
      } },
    },
    shortcuts: {registry: {dispatch() {}, invoke() {}}, config: {getSnapshot: () => ({})}},
    configForms: {developerTools: {enabled: {getSnapshot: () => true, subscribe: () => () => {}}},
      get: () => ({getSnapshot: () => ({value: {performanceUsage: false}}), subscribe: () => () => {}}), describe: () => ({ensure: async () => ({})})},
  }
  const ctx = {get: name => services[name], remote: services.remote, locale: services.locale, effect: cb => cb(), on() {},
    inject(names, cb) { return names.every(n => Object.hasOwn(services, n)) ? cb({...Object.fromEntries(names.map(n => [n, services[n]])), effect: f => f(), on() {}}) : undefined },
    slots: {inject(name, callback) {
        attemptedSlots.push(name)
        if (lateSlots.includes(name)) {
          const timer = setTimeout(() => callback?.(), 5)
          return () => clearTimeout(timer)
        }
        return slotFault && slotFault(name) ? undefined : callback?.()
      },
      register(entry) { registered.push(entry.name + ':' + (entry.id || entry.key)); return () => {} }}}
  let error = null
  try { module.apply(ctx) } catch (e) { error = e }
  return {error, issues, registered, attemptedSlots}
}

test('DSH-INT-25: real client accepts React.forwardRef object exports (Button) and still falls back on a genuinely missing export', () => {
  assert.ok(requiredNames.length >= 37, 'expected >= 37 primitives exports, got ' + requiredNames.length)
  const missingButtonRe = new RegExp(`缺失导出 1\\/${requiredNames.length}（Button）`)
  const forwardRef = {$$typeof: Symbol.for('react.forward_ref'), render() {}}
  const complete = Object.fromEntries(requiredNames.map(name => [name, () => ({})]))
  complete.Button = forwardRef
  const good = applyClient(complete)
  assert.equal(good.error, null)
  assert.deepEqual(good.issues.filter(i => i.feature === 'ui.primitives'), [])
  assert.ok(good.registered.includes('conversation.session.header.actions:dsh-icode-header'))
  assert.ok(!good.registered.includes('sidebar.session.action:dsh-icode-switch'))

  // The real 0.4.0-rc.2 bundle returns Button as {$$typeof, render}, not a
  // function. Removing it must still diagnose exactly one missing export.
  delete complete.Button
  const removed = applyClient(complete)
  assert.equal(removed.error, null)
  const ui = removed.issues.filter(i => i.feature === 'ui.primitives')
  assert.equal(ui.length, 1)
  assert.match(ui[0].message, missingButtonRe)
  // A malformed object without a React component marker is not accepted.
  complete.Button = {render: 'not-a-function'}
  const malformed = applyClient(complete)
  assert.match(malformed.issues.find(i => i.feature === 'ui.primitives').message, missingButtonRe)

  // W1-R-09: truthy non-symbol $$typeof or a symbol marker with a
  // non-callable render field must fall back to builtins with a diagnostic.
  for (const bad of [
    {$$typeof: 'x', render() {}},
    {$$typeof: Symbol.for('react.forward_ref'), render: 'not-a-function'},
    {$$typeof: Symbol.for('react.memo'), type: {render: 'bad'}},
  ]) {
    complete.Button = bad
    const rejected = applyClient(complete)
    assert.equal(rejected.error, null)
    const diagnostic = rejected.issues.filter(i => i.feature === 'ui.primitives')
    assert.equal(diagnostic.length, 1, JSON.stringify(bad) + ' must produce one visible fallback diagnostic')
    assert.match(diagnostic[0].message, missingButtonRe)
    assert.ok(!requiredNames.includes('MISSING'))
  }
  // Known React wrapper shapes with the guaranteed callable structure pass.
  for (const good of [
    {$$typeof: Symbol.for('react.forward_ref'), render() {}},
    {$$typeof: Symbol.for('react.memo'), type: () => ({})},
  ]) {
    complete.Button = good
    const accepted = applyClient(complete)
    assert.equal(accepted.error, null)
    assert.deepEqual(accepted.issues.filter(i => i.feature === 'ui.primitives'), [])
  }
})

class FakeStorage {
  constructor(seed = {}) { for (const [k, v] of Object.entries(seed)) this.setItem(k, v) }
  getItem(k) { return Object.hasOwn(this, k) ? this[k] : null }
  setItem(k, value) { Object.defineProperty(this, k, {value: String(value), writable: true, enumerable: true, configurable: true}) }
  removeItem(k) { delete this[k] }
}

const nodeGlobals = {URL, Response, Blob, AbortSignal, MutationObserver: class { observe() {} disconnect() {} },
  crypto: {randomUUID: () => '00000000-0000-4000-8000-000000000000'}, setTimeout, clearTimeout, setInterval, clearInterval}

function fakeElement(tag = 'div') {
  const attrs = new Set(), styles = new Map()
  return {tag, attrs, dataset: {}, className: '', textContent: '', hidden: false, inert: false, children: [], removed: false,
    style: {getPropertyValue: k => styles.get(k) || '', setProperty: (k, v) => styles.set(k, String(v)), removeProperty: k => styles.delete(k)},
    setAttribute(k, v) { attrs.add(k + '=' + String(v)) }, removeAttribute(k) { attrs.delete(k) }, hasAttribute(k) { return [...attrs].some(x => x.startsWith(k + '=') || x === k) },
    toggleAttribute(k, force) { const on = force === undefined ? !this.hasAttribute(k) : !!force; if (on) attrs.add(k); else attrs.delete(k); return on },
    querySelector() { return null }, closest() { return null }, append(...nodes) { this.children.push(...nodes) }, remove() { this.removed = true },
    focus() {}, click() {},
  }
}

function anchorClass() {
  class FakeAnchor { click() { return 'native-click' } }
  return FakeAnchor
}

function bootVm({desktop = false, mutate, contract = true, contractSource = transportContractSource} = {}) {
  const rawStore = new FakeStorage({'dsh.sessions.current': 'outer-session', 'dsh.theme': 'dark', 'foreign': 'keep'})
  const sessionStore = new FakeStorage()
  const body = fakeElement('body'), docElement = fakeElement('html'), parentShell = fakeElement('html')
  const notices = [], warnings = [], nativeCalls = []
  const document = {documentElement: docElement, body, hidden: false, baseURI: desktop ? 'dsh-app://app/' : 'http://127.0.0.1:5555/',
    createElement: tag => fakeElement(tag), getElementById: () => null, querySelector: () => null,
    addEventListener() {}, removeEventListener() {}}
  const parent = {document: {documentElement: parentShell, querySelector: () => null}, __DSH_TRANSPORT__: undefined}
  const location = desktop ? {protocol: 'dsh-app:', hostname: 'app', href: 'dsh-app://app/?dsh-icode-view=1', origin: 'dsh-app://app'}
    : {protocol: 'http:', hostname: '127.0.0.1', href: 'http://127.0.0.1:5555/?dsh-icode-view=1', origin: 'http://127.0.0.1:5555'}
  const frameElement = {id: 'dsh-icode-view', hidden: false, inert: false}
  let nativeHandler = async url => Response.json({type: 'server-response', rpcId: 'qa', result: {ok: true, value: (url.includes('/icode/rpc') || url === 'icode/rpc') ? '# Exported markdown' : {}}})
  const nativeFetch = async (input, init) => { const url = String(input); nativeCalls.push({url, init}); return nativeHandler(url, init) }
  const win = {document, location, parent, frameElement, top: desktop ? {__DSH_TRANSPORT__: parent.__DSH_TRANSPORT__} : null,
    localStorage: rawStore, sessionStorage: sessionStore, fetch: nativeFetch, HTMLAnchorElement: anchorClass(), navigator: {},
    console: {warn: m => warnings.push(String(m)), log() {}, error() {}}, getComputedStyle: () => ({getPropertyValue: () => '0px'}),
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, ...nodeGlobals}
  win.window = win
  if (desktop) parent.dshIcode = {shortcutConfig: () => ({revision: 1})}
  mutate?.({win, rawStore, sessionStore, body, docElement, parentShell, parent, document})
    runInNewContext(i18nSource+';'+String.fromCharCode(10)+(contract ? contractSource + ';' + String.fromCharCode(10) : '') + bootSource, win)
  return {win, rawStore, sessionStore, body, docElement, parentShell, parent, document, notices, warnings, nativeCalls,
    setNative(handler) { nativeHandler = handler },
    integration: () => win.dshIcode?.integration?.() || [],
    noticesNow: () => body.children.filter(el => el.className === 'di-notice').map(el => el.textContent),
  }
}

test('DSH-INT-32/33: real boot baseline exposes expected globals, prefix-isolates Storage, redirects fetch/anchor only for iCode exports and restores DSH keys', async () => {
  const h = bootVm()
  assert.equal(h.win.dshIcode.isIcode, true)
  assert.equal(h.win.__DSH_ICODE_BOOT_PROBLEM__, undefined)
  assert.equal(h.integration().length, 0)
  assert.equal(h.win.__DSH_TRANSPORT__.streamBaseUrl, 'http://127.0.0.1:5555/icode/')
  assert.equal(typeof h.win.__DSH_TRANSPORT__.fetch, 'function')
  assert.equal(typeof h.win.__DSH_FILE_UPLOAD__.fetch, 'function')
  assert.equal(h.win.__DSH_FILE_UPLOAD__.fetch.constructor.name, 'AsyncFunction')
  for (const name of ['__DSH_TRANSPORT__', '__DSH_FILE_UPLOAD__']) {
    const descriptor = Object.getOwnPropertyDescriptor(h.win, name)
    assert.equal(descriptor.writable, false, name + ' must publish read-only')
    assert.equal(descriptor.configurable, false, name + ' must not be deletable/redispatchable')
    assert.equal(Object.isFrozen(h.win[name]), true, name + ' nested fetch cannot be reshaped')
  }
  assert.throws(() => { h.win.__DSH_TRANSPORT__.fetch = 'not-a-function' }, TypeError)
  assert.throws(() => { h.win.__DSH_FILE_UPLOAD__.fetch = undefined }, TypeError)
  assert.equal(typeof h.win.__DSH_TRANSPORT__.fetch, 'function')
  assert.equal(typeof h.win.__DSH_FILE_UPLOAD__.fetch, 'function')

  // localStorage wrapper: DSH outer keys are byte-for-byte untouched; iCode
  // writes are prefixed and invisible to outer raw storage.
  const wrapped = h.win.localStorage
  assert.equal(wrapped.getItem('dsh.sessions.current'), null)
  wrapped.setItem('dsh.sessions.current', 'inner-session')
  wrapped.setItem('ui-chat', 'compact')
  assert.equal(h.rawStore.getItem('dsh.sessions.current'), 'outer-session')
  assert.equal(h.rawStore.getItem('dsh.theme'), 'dark')
  assert.equal(h.rawStore.getItem('foreign'), 'keep')
  assert.equal(h.rawStore.getItem('dsh-icode:dsh.sessions.current'), 'inner-session')
  assert.equal(wrapped.length, 2)
  assert.deepEqual([wrapped.key(0), wrapped.key(1)], ['dsh.sessions.current', 'ui-chat'])
  assert.equal(wrapped.key(2), null)
  wrapped.clear()
  assert.equal(wrapped.length, 0)
  assert.equal(h.rawStore.getItem('dsh-icode:dsh.sessions.current'), null)
  assert.equal(h.rawStore.getItem('dsh.sessions.current'), 'outer-session')
  assert.equal(h.rawStore.getItem('dsh.theme'), 'dark')
  assert.equal(h.rawStore.getItem('foreign'), 'keep')

  // Anchor interception only changes iCode export links.
  const proto = h.win.HTMLAnchorElement.prototype
  const exportAnchor = {download: 'icode-abc.zip', origin: 'http://127.0.0.1:5555', pathname: '/api/session.export', search: '?sessionId=icode-abc', href: 'http://127.0.0.1:5555/api/session.export?sessionId=icode-abc'}
  assert.equal(proto.click.call(exportAnchor), 'native-click')
  assert.equal(exportAnchor.href, 'http://127.0.0.1:5555/icode/session.export?sessionId=icode-abc')
  const plain = {download: '', origin: 'http://127.0.0.1:5555', pathname: '/other', search: '', href: 'http://127.0.0.1:5555/other'}
  assert.equal(proto.click.call(plain), 'native-click')
  assert.equal(plain.href, 'http://127.0.0.1:5555/other')

  // ZIP export fetch goes to /icode/session.export; other fetches unchanged.
  const zip = await h.win.fetch('http://127.0.0.1:5555/api/session.export?sessionId=icode-abc')
  assert.equal(zip.ok, true)
  assert.equal(h.nativeCalls.at(-1).url, 'http://127.0.0.1:5555/icode/session.export?sessionId=icode-abc')
  await h.win.fetch('http://127.0.0.1:5555/api/settings/describe', {method: 'POST'})
  assert.equal(h.nativeCalls.at(-1).url, 'http://127.0.0.1:5555/api/settings/describe')

  // Markdown export is an RPC through the same patched fetch and returns text.
  const markdown = await h.win.fetch('http://127.0.0.1:5555/api/session.markdown?sessionId=icode-abc')
  assert.equal(markdown.headers.get('content-type'), 'text/markdown; charset=utf-8')
  assert.equal(await markdown.text(), '# Exported markdown')
  const rpc = h.nativeCalls.at(-1)
  assert.equal(rpc.url, 'icode/rpc')
  assert.equal(JSON.parse(rpc.init.body).method, 'session/export')
  assert.deepEqual(h.noticesNow(), [])
  assert.equal(h.integration().length, 0)
})

test('DSH-INT-33/32: export and markdown failures become readable visible notices, never silent wrong routes', async () => {
  const h = bootVm()
  h.setNative(async url => url.includes('/icode/session.export') ? new Response(null, {status: 503}) : Response.json({ok: true}))
  const failedZip = await h.win.fetch('http://127.0.0.1:5555/api/session.export?sessionId=icode-abc')
  assert.equal(failedZip.status, 503)
  assert.equal(h.nativeCalls.at(-1).url, 'http://127.0.0.1:5555/icode/session.export?sessionId=icode-abc')
  assert.ok(h.integration().some(i => i.feature === 'download.export' && /HTTP 503/.test(i.message)))
  assert.ok(h.noticesNow().some(text => /iCode 导出下载失败（HTTP 503）/.test(text)))

  h.setNative(async url => Response.json({type: 'server-response', rpcId: 'qa', result: {ok: false, error: {code: 'gateway/internal', message: 'export backend unavailable'}}}))
  await assert.rejects(h.win.fetch('http://127.0.0.1:5555/api/session.markdown?sessionId=icode-abc'), /export backend unavailable/)
  assert.equal(h.nativeCalls.at(-1).url, 'icode/rpc')
  assert.ok(h.integration().some(i => i.feature === 'download.markdown' && /export backend unavailable/.test(i.message)))
  assert.ok(h.noticesNow().some(text => /iCode Markdown 导出失败/.test(text)))
})

test('DSH-INT-32: missing or non-function fetch fails readable before bind, exposes bootProblem and does not throw', () => {
  for (const value of [undefined, 'not-a-function', 42]) {
    let h
    assert.doesNotThrow(() => { h = bootVm({mutate: ({win}) => Object.defineProperty(win, 'fetch', {configurable: true, writable: true, value})}) })
    assert.equal(h.win.dshIcode, undefined)
    assert.match(h.win.__DSH_ICODE_BOOT_PROBLEM__, /fetch 接口缺失或形状不兼容/)
    assert.ok(h.warnings.some(line => line.includes('transport.fetch')))
    assert.equal(h.win.HTMLAnchorElement.prototype.click.call({}), 'native-click')
  }
})

test('DSH-INT-33: localStorage missing/throwing/malformed degrades to document-memory Storage with visible diagnostic and no raw-key damage', () => {
  for (const kind of ['undefined', 'throws', 'runtime-throws']) {
    const h = bootVm({mutate: ({win}) => {
      if (kind === 'undefined') Object.defineProperty(win, 'localStorage', {configurable: true, get: () => undefined})
      if (kind === 'throws') Object.defineProperty(win, 'localStorage', {configurable: true, get() { throw new Error('storage disabled') }})
      if (kind === 'runtime-throws') Object.defineProperty(win, 'localStorage', {configurable: true, value: {
        getItem() { throw new Error('denied') }, setItem() { throw new Error('denied') }, removeItem() { throw new Error('denied') },
      }})
    }})
    assert.equal(h.win.dshIcode.isIcode, true)
    const storage = h.win.localStorage
    assert.equal(storage.getItem('dsh.sessions.current'), null)
    storage.setItem('dsh.sessions.current', 'inner')
    assert.equal(storage.getItem('dsh.sessions.current'), 'inner')
    assert.equal(storage.length, 1)
    assert.equal(storage.key(0), 'dsh.sessions.current')
    storage.removeItem('dsh.sessions.current')
    assert.equal(storage.getItem('dsh.sessions.current'), null)
    assert.ok(h.integration().some(i => i.feature === 'storage' && /内存存储/.test(i.message)), kind + ' must record storage degradation')
    // The raw outer Storage object provided by the harness never received iCode keys.
    assert.equal(Object.hasOwn(h.rawStore, 'dsh-icode:dsh.sessions.current'), false)
    assert.equal(h.rawStore.getItem('dsh.sessions.current'), 'outer-session')
    assert.equal(h.rawStore.getItem('dsh.theme'), 'dark')
  }
})

test('DSH-INT-33: missing or throwing native anchor click disables redirect with diagnostic/notice and never throws from export click', () => {
  const absent = bootVm({mutate: ({win}) => { delete win.HTMLAnchorElement.prototype.click }})
  assert.equal(absent.win.dshIcode.isIcode, true)
  assert.ok(absent.integration().some(i => i.feature === 'download.anchor' && /缺失或形状不兼容/.test(i.message)))
  const anchor = {download: 'x.zip', origin: 'http://127.0.0.1:5555', pathname: '/api/session.export', search: '?sessionId=icode-x', href: 'http://127.0.0.1:5555/api/session.export?sessionId=icode-x'}
  assert.equal(absent.win.HTMLAnchorElement.prototype.click.call(anchor), undefined)
  assert.equal(anchor.href, 'http://127.0.0.1:5555/icode/session.export?sessionId=icode-x')
  assert.ok(absent.noticesNow().some(t => /原生锚点点击接口不可用/.test(t)))

  const throwing = bootVm({mutate: ({win}) => { win.HTMLAnchorElement.prototype.click = function() { throw new Error('anchor click disabled') } }})
  assert.equal(throwing.win.dshIcode.isIcode, true)
  const before = throwing.integration().length
  const failed = {download: 'x.zip', origin: 'http://127.0.0.1:5555', pathname: '/api/session.export', search: '?sessionId=icode-x', href: 'http://127.0.0.1:5555/api/session.export?sessionId=icode-x'}
  assert.doesNotThrow(() => throwing.win.HTMLAnchorElement.prototype.click.call(failed))
  assert.deepEqual(Array.from(throwing.integration().slice(before), i => i.feature), ['download.anchor'])
  assert.ok(throwing.noticesNow().some(t => /iCode 导出下载失败：anchor click disabled/.test(t)))
  assert.equal(failed.href, 'http://127.0.0.1:5555/icode/session.export?sessionId=icode-x')
  // A non-export anchor keeps DSH's native behaviour/error; iCode never rewrites it.
  const other = {download: 'dsh.txt', origin: 'http://127.0.0.1:5555', pathname: '/api/other', search: '', href: 'http://127.0.0.1:5555/api/other'}
  assert.throws(() => throwing.win.HTMLAnchorElement.prototype.click.call(other), /anchor click disabled/)
  assert.equal(other.href, 'http://127.0.0.1:5555/api/other')
})

test('DSH-INT-32: malformed Desktop parent transport is diagnosed readably without TypeError or uncaught throw', () => {
  const transportCases = [
    undefined,
    {ownsHost: false, streamBaseUrl: 'http://127.0.0.1:4567/'},
    {ownsHost: true, streamBaseUrl: undefined},
    {ownsHost: true, streamBaseUrl: 'not-a-url'},
    {ownsHost: true, streamBaseUrl: 'https://example.com:4567/'},
    {ownsHost: true, streamBaseUrl: 'http://user:pw@127.0.0.1:4567/'},
    {ownsHost: true, streamBaseUrl: 'http://127.0.0.1/'},
    {ownsHost: true, streamBaseUrl: 'http://localhost:4567/'},
  ]
  for (const transport of transportCases) {
    let h
    assert.doesNotThrow(() => { h = bootVm({desktop: true, mutate: ({parent}) => { parent.__DSH_TRANSPORT__ = transport }}) })
    assert.equal(h.win.dshIcode, undefined)
    assert.match(h.win.__DSH_ICODE_BOOT_PROBLEM__, /无法连接 DSH Desktop 本地服务/)
    assert.ok(h.warnings.some(line => line.includes('desktop.transport')))
  }
})

test('DSH-INT-32: valid Desktop transport but malformed picker/hostPaths/shortcut subscriptions degrade visibly; valid functions delegate only while selected', async () => {
  const transport = {ownsHost: true, streamBaseUrl: 'http://127.0.0.1:4567/?token=abc'}
  let h
  assert.doesNotThrow(() => { h = bootVm({desktop: true, mutate: ({parent, parentShell}) => {
    parentShell.dataset.platform = 'win32'
    parent.__DSH_TRANSPORT__ = transport
    parent.__DSH_DIRECTORY_PICKER__ = {pick: 'not-a-function'}
    parent.__DSH_HOST_PATHS__ = {pathFor: 42}
    parent.dshDesktop = {keyboard: {subscribe: 'bad'}, shortcuts: {subscribe: null}}
    parent.dshIcode = {shortcutConfig: () => ({revision: 1})}
  }}) })
  assert.equal(h.win.dshIcode.isIcode, true)
  assert.equal(h.win.__DSH_TRANSPORT__.streamBaseUrl, 'http://127.0.0.1:4567/icode/')
  assert.equal(h.win.__DSH_DIRECTORY_PICKER__, undefined)
  assert.equal(h.win.__DSH_HOST_PATHS__, undefined)
  const features = h.integration().map(i => i.feature)
  assert.ok(features.includes('desktop.directoryPicker'))
  assert.ok(features.includes('desktop.hostPaths'))
  assert.ok(features.includes('desktop.shortcuts'))

  let ok
  assert.doesNotThrow(() => { ok = bootVm({desktop: true, mutate: ({parent, parentShell}) => {
    parentShell.dataset.platform = 'win32'
    parent.__DSH_TRANSPORT__ = transport
    parent.__DSH_DIRECTORY_PICKER__ = {pick: async () => 'picked-path'}
    parent.__DSH_HOST_PATHS__ = {pathFor: file => 'host/' + file}
    parent.dshDesktop = {keyboard: {subscribe: () => () => {}}, shortcuts: {subscribe: () => () => {}}}
    parent.dshIcode = {shortcutConfig: () => ({revision: 1})}
  }}) })
  assert.equal(ok.win.dshIcode.isIcode, true)
  assert.equal(ok.integration().length, 0)
  assert.equal(await ok.win.__DSH_DIRECTORY_PICKER__.pick(), 'picked-path')
  assert.equal(ok.win.__DSH_HOST_PATHS__.pathFor('sample.txt'), 'host/sample.txt')
  ok.win.frameElement.hidden = true
  assert.equal(ok.win.__DSH_HOST_PATHS__.pathFor('sample.txt'), '')
  assert.equal(await ok.win.__DSH_DIRECTORY_PICKER__.pick(), null)
  assert.equal(typeof ok.win.__DSH_FILE_UPLOAD__.fetch, 'function')

  // Missing parent.dshDesktop and missing parent.dshIcode.shortcutConfig are
  // diagnosed too; the desktop shortcut bridge is not silently assumed.
  for (const omission of ['dshDesktop', 'dshIcode']) {
    const missing = bootVm({desktop: true, mutate: ({parent, parentShell}) => {
      parentShell.dataset.platform = 'win32'
      parent.__DSH_TRANSPORT__ = transport
      parent.__DSH_DIRECTORY_PICKER__ = {pick: async () => 'picked-path'}
      parent.__DSH_HOST_PATHS__ = {pathFor: file => 'host/' + file}
      parent.dshDesktop = {keyboard: {subscribe: () => () => {}}, shortcuts: {subscribe: () => () => {}}}
      parent.dshIcode = {shortcutConfig: () => ({revision: 1})}
      delete parent[omission]
    }})
    assert.equal(missing.win.dshIcode.isIcode, true, omission + ' must only degrade shortcuts')
    assert.equal(missing.win.dshDesktop, undefined, omission + ' must not build a fake bridge')
    const shortcut = missing.integration().filter(i => i.feature === 'desktop.shortcuts')
    assert.equal(shortcut.length, 1, omission + ': exactly one readable desktop.shortcuts diagnostic')
    assert.match(shortcut[0].message, /快捷键父桥缺失或形状不兼容/)
    assert.match(shortcut[0].message, /原生快捷键与 iCode 菜单仍可用/)
  }
})

test('DSH-INT-32: output bridges repair a replaceable write interceptor, reject unrepairable/occupied globals visibly, and stay immutable after publication', () => {
  // A configurable interceptor tries to replace boot's assignments with
  // missing/malformed bridge values. Boot verifies the actual write, repairs
  // it, then locks the contract; iCode stays usable and reports no false loss.
  let uploadWrite, transportWrite
  let repaired
  assert.doesNotThrow(() => {
    repaired = bootVm({mutate: ({win}) => {
      Object.defineProperty(win, '__DSH_FILE_UPLOAD__', {configurable: true, get: () => uploadWrite, set: value => { uploadWrite = {fetch: 'not-a-function'} }})
      Object.defineProperty(win, '__DSH_TRANSPORT__', {configurable: true, get: () => transportWrite, set: value => { transportWrite = {streamBaseUrl: value?.streamBaseUrl} }})
    }})
  })
  assert.equal(repaired.win.dshIcode.isIcode, true)
  assert.equal(repaired.win.__DSH_ICODE_BOOT_PROBLEM__, undefined)
  assert.equal(repaired.integration().length, 0)
  assert.equal(typeof repaired.win.__DSH_FILE_UPLOAD__.fetch, 'function')
  assert.equal(typeof repaired.win.__DSH_TRANSPORT__.fetch, 'function')
  assert.equal(repaired.win.__DSH_TRANSPORT__.streamBaseUrl, 'http://127.0.0.1:5555/icode/')
  for (const name of ['__DSH_FILE_UPLOAD__', '__DSH_TRANSPORT__']) {
    assert.equal(Object.getOwnPropertyDescriptor(repaired.win, name).writable, false)
    assert.equal(Object.getOwnPropertyDescriptor(repaired.win, name).configurable, false)
    assert.equal(Object.isFrozen(repaired.win[name]), true)
  }

  // When another script has occupied the global non-configurably with a
  // malformed value, boot must fail readably before exposing dshIcode.
  for (const [name, feature, word] of [['__DSH_FILE_UPLOAD__', 'upload.bridge', '__DSH_FILE_UPLOAD__'],
    ['__DSH_TRANSPORT__', 'transport.bridge', '__DSH_TRANSPORT__']]) {
    let broken
    assert.doesNotThrow(() => {
      broken = bootVm({mutate: ({win}) => {
        Object.defineProperty(win, name, {configurable: false, get: () => ({fetch: 'not-a-function'}), set() {}})
      }})
    })
    assert.equal(broken.win.dshIcode, undefined, name + ' occupied with malformed shape must not expose iCode')
    assert.match(broken.win.__DSH_ICODE_BOOT_PROBLEM__, /私有输出桥/)
    assert.ok(broken.win.__DSH_ICODE_BOOT_PROBLEM__.includes(word))
    assert.match(broken.win.__DSH_ICODE_BOOT_PROBLEM__, /DSH 原标签保持可用/)
    // dshIcode is intentionally not exposed after the failed publication, so
    // the readable diagnostic is the console warning plus bootProblem that the
    // outer shell displays as its notice.
    assert.equal(broken.integration().length, 0)
    assert.ok(broken.warnings.some(line => line.includes(feature) && line.includes(word)))
  }
})

test('R5-01 DSH-INT-34: DSH-only settings/remote/plugin RPCs are explicit gateway errors with endpoint details and no worker call; shared native and worker methods stay intact', async () => {
  const h = bootVm()
  let seq = 0
  const call = (path, args = {}) => h.win.__DSH_TRANSPORT__.fetch('api/' + path, {
    method:'POST', headers:{'content-type':'application/json'},
    body:JSON.stringify({type:'client-request',rpcId:'r5-' + (++seq),method:path,payload:{args}}),
  })
  const denied = [
    ['settings/mutate', {ns:'ui.personalization', value:true}, 'DSH 设置'],
    ['settings/mutate', {ns:'developerTools.enabled', value:true}, 'DSH 设置'],
    ['settings/update', {agent:'QA Agent', target:'new-task-default'}, 'DSH 设置'],
    ['remoteConnection/pairingRequests', {refresh:true}, '远程连接'],
    ['remoteConnection/loginUrl', {}, '远程连接'],
    ['pluginManager/listPlugins', {}, '插件管理'],
    ['pluginManager/inspect', {name:'dsh-plugin-whale-pet'}, '插件管理'],
    ['connectors/scanImports', {}, '连接器/自定义服务器'],
    ['mcpManager/list', {}, '连接器/自定义服务器'],
  ]
  for (const [path, args, feature] of denied) {
    const before = h.nativeCalls.length
    const res = await call(path, args)
    assert.equal(res.status, 200, path)
    const body = await res.json()
    assert.equal(body.type, 'server-response')
    assert.match(body.rpcId, /^r5-\d+$/)
    assert.equal(body.result.ok, false, path + ' must never fake success')
    assert.equal(body.result.error.code, 'gateway/invocation-unavailable')
    assert.deepEqual(body.result.error.details, {endpoint:path})
    assert.ok(body.result.error.message.startsWith('请在 DSH 标签使用' + feature), body.result.error.message)
    assert.ok(body.result.error.message.includes(path), 'error names exact endpoint: ' + body.result.error.message)
    assert.equal(h.nativeCalls.length, before, path + ' must not issue native/worker network: ' + JSON.stringify(h.nativeCalls.slice(before)))
  }
  // Only interactive settings/remote/plugin-manager categories surface one
  // visible iCode notice each; background CUA/device/schedule probes do not.
  const notices = h.noticesNow()
  assert.equal(notices.filter(t => t.startsWith('请在 DSH 标签使用DSH 设置')).length, 1)
  assert.equal(notices.filter(t => t.startsWith('请在 DSH 标签使用远程连接')).length, 1)
  assert.equal(notices.filter(t => t.startsWith('请在 DSH 标签使用插件管理')).length, 1)
  assert.equal(notices.filter(t => t.startsWith('请在 DSH 标签使用连接器/自定义服务器')).length, 0)
  assert.equal(notices.length, 3, 'one visible notice per affected interactive category, got ' + JSON.stringify(notices))

  // Real native shared paths still go to the Host API, including the two iCode
  // theme/font settings/mutate namespaces that must not be blocked.
  for (const [path, args] of [['settings/mutate', {ns:'ui-theme', value:'dark'}], ['settings/mutate', {ns:'locale', value:'zh'}],
    ['settings/describe', {}], ['remoteConnection/status', {}], ['pluginInventory/list', {}], ['web/listProviders', {}],
    ['directoryPicker/pick', {}]]) {
    const before = h.nativeCalls.length
    const res = await call(path, args)
    assert.equal(res.status, 200, path)
    assert.equal(h.nativeCalls.length, before + 1, path + ' must reach native fetch once')
    assert.equal(h.nativeCalls.at(-1).url, 'api/' + path, path + ' native destination must be preserved')
    assert.ok(!h.nativeCalls.slice(before).some(c => c.url.includes('icode/rpc')), path + ' must not fall to worker')
  }
  // iCode's real worker RPCs remain routed to /icode/rpc rather than denied.
  for (const [path, args] of [['agentPresets/list', {}], ['config/saveSettings', {updates:{},revision:'r1',confirm:true}],
    ['pluginManager/listBundles', {sessionId:'icode-test'}]]) {
    const before = h.nativeCalls.length
    const res = await call(path, args)
    assert.equal(res.status, 200, path)
    assert.equal(h.nativeCalls.length, before + 1, path + ' must reach worker fetch once')
    assert.equal(h.nativeCalls.at(-1).url, 'icode/rpc', path + ' must keep real iCode worker route')
  }
  assert.equal(h.noticesNow().length, 3, 'allowed native/worker requests must not add denial notices')
})

test('R5-02 DSH-INT-19/34: connector/MCP watch streams are classified explicit disabled while all real iCode stream families stay routed', () => {
  for (const endpoint of ['connectors/watchServers', 'connectors/oauth/watch', 'connectors/customServers/follow'])
    assert.equal(dshOnlyStreamFeature(endpoint), '连接器/自定义服务器')
  for (const endpoint of ['mcpManager/watchServers', 'mcpManager/customServers/follow'])
    assert.equal(dshOnlyStreamFeature(endpoint), 'MCP 服务器管理')
  const err = disabledStream('connectors/watchServers', '连接器/自定义服务器')
  assert.equal(err.stubUnavailable, true)
  assert.equal(err.code, 'gateway/invocation-unavailable')
  assert.deepEqual(err.details, {endpoint:'connectors/watchServers'})
  assert.ok(err.message.startsWith('请在 DSH 标签使用连接器/自定义服务器'), err.message)
  for (const endpoint of ['remoteAccess/follow', 'pluginEvents/follow', 'deviceHub/presence', 'account/watch', 'connectorAccounts/watch',
    'cuaAccess/sessionApps', 'productAnalytics/watchPolicy', 'terminal/stream', 'workspaceFiles/changes', 'session/follow', 'workspace/follow',
    'sessionStatus/follow', '$events', 'session/control']) {
    assert.equal(dshOnlyStreamFeature(endpoint), null, endpoint + ' must keep its existing real route/shell')
  }
})

function hostRouteHarness({register = 'ok', upgrade = 'ok', read = 'html'} = {}) {
  const routes = [], upgrades = [], cleanups = [], warnings = []
  const webServer = {}
  if (register === 'ok') webServer.register = route => { routes.push(route); return () => {} }
  if (register === 'throws') webServer.register = () => { throw new Error('register shape changed') }
  if (upgrade === 'ok') webServer.registerUpgrade = route => { upgrades.push(route); return () => {} }
  if (upgrade === 'throws') webServer.registerUpgrade = () => { throw new Error('registerUpgrade shape changed') }
  if (read === 'html') webServer.readResource = async () => new Response('<!doctype html><title>DSH host</title>', {headers: {'Content-Type': 'text/html; charset=utf-8'}})
  if (read === 'nonhtml') webServer.readResource = async () => new Response('{"not":"html"}', {headers: {'Content-Type': 'application/json'}})
  if (read === 'throws') webServer.readResource = async () => { throw new Error('readResource exploded') }
  const ctx = {webServer, logger: {warn: message => warnings.push(message)}, get: () => undefined, on() {},
    effect(run) { const cleanup = run(); if (typeof cleanup === 'function') cleanups.push(cleanup) }}
  return {routes, upgrades, warnings, cleanups, apply() { applyHost(ctx, {tools: {enabled: false}}) }, close() { for (const fn of cleanups) try { fn() } catch {} }}
}

test('DSH-INT-14/15: Host route API missing/throwing register never aborts activation; v2 registers only native HTTP/SSE routes (no WS upgrade or iframe view)', async () => {
  for (const mode of ['missingRegister', 'throwingRegister']) {
    const h = hostRouteHarness({register: mode === 'missingRegister' ? 'missing' : 'throws'})
    assert.doesNotThrow(() => h.apply(), mode + ' must not abort Host activation')
    assert.ok(h.warnings.some(line => line.includes('webServer.register') && /DSH 原页面不受影响/.test(line)), mode + ' warning missing: ' + JSON.stringify(h.warnings))
    assert.equal(h.routes.length, 0)
    assert.equal(h.upgrades.length, 0)
    h.close()
  }
  // v2 does not use registerUpgrade or readResource; missing/throwing stubs on those must never warn or break native routes.
  for (const [upgrade, read] of [['missing', 'missing'], ['throws', 'throws'], ['ok', 'nonhtml']]) {
    const h = hostRouteHarness({register: 'ok', upgrade, read})
    assert.doesNotThrow(() => h.apply())
    assert.deepEqual(h.routes.map(r => r.path).sort(), ['/icode/events', '/icode/rpc', '/icode/session.export'])
    assert.equal(h.upgrades.length, 0, 'native v2 must never register a WebSocket upgrade route')
    assert.deepEqual(h.warnings, [])
    h.close()
  }
})

test('DSH-INT-27: each used slot family independently missing/renamed keeps unrelated registrations and emits its own visible diagnostic after settle', async () => {
  const complete = Object.fromEntries(requiredNames.map(name => [name, () => ({})]))
  const baseline = applyClient(complete)
  assert.equal(baseline.error, null)
  assert.deepEqual(baseline.issues.filter(i => i.feature.startsWith('slot.')), [], 'healthy baseline must have no slot diagnostics')
  assert.ok(baseline.attemptedSlots.length >= 15)
  assert.ok(baseline.registered.includes('main:icode'))
  assert.ok(baseline.registered.includes('conversation.session.header.actions:dsh-icode-header'))
  assert.ok(baseline.registered.includes('conversation.view:icode-trajectory'))
  assert.ok(!baseline.registered.includes('sidebar.session.action:dsh-icode-switch'))
  const optionalSlots = new Set(['conversation.hero.options'])
  const families = [...new Set(baseline.attemptedSlots)]
  let checkedEntries = 0
  for (const missingSlot of families) {
    const variant = applyClient(complete, {slotFault: name => name === missingSlot})
    assert.equal(variant.error, null, missingSlot + ' missing must not throw: ' + variant.error)
    // W1-R-08: absence is deferred; nothing is reported synchronously.
    assert.deepEqual(variant.issues.filter(i => i.feature === 'slot.' + missingSlot), [], missingSlot + ' must not warn before settle')
    await delay(40)
    const ownDiagnostics = variant.issues.filter(i => i.feature === 'slot.' + missingSlot)
    if (optionalSlots.has(missingSlot)) {
      assert.equal(ownDiagnostics.length, 0, optionalSlots + ' is intentionally optional and must not emit spurious diagnostics')
    } else {
      assert.equal(ownDiagnostics.length, 1, missingSlot + ' must emit exactly one visible diagnostic: ' + JSON.stringify(variant.issues))
      assert.ok(ownDiagnostics[0].message.includes(missingSlot), missingSlot + ' diagnostic must name the slot: ' + ownDiagnostics[0].message)
      assert.match(ownDiagnostics[0].message, /缺失或已改名/)
      assert.match(ownDiagnostics[0].message, /已降级/)
    }
    const expectedOwn = baseline.registered.filter(entry => entry.startsWith(missingSlot + ':'))
    // A few inject callbacks only adapt an existing entry (for example the
    // trajectory label) rather than registering a new entry of their own.
    if (!expectedOwn.length) {
      assert.deepEqual(variant.registered, baseline.registered, missingSlot + ' is a non-registering slot hook')
      continue
    }
    const absent = expectedOwn.filter(entry => !variant.registered.includes(entry))
    assert.deepEqual(absent, expectedOwn, missingSlot + ' missing leaves only unrelated registrations')
    for (const entry of baseline.registered) if (!expectedOwn.includes(entry)) assert.ok(variant.registered.includes(entry), missingSlot + ' must not drop unrelated ' + entry)
    checkedEntries += expectedOwn.length
  }
  assert.ok(checkedEntries >= 15, 'at least 15 slot-owned registrations checked, got ' + checkedEntries)
})

test('W1-R-08 DSH-INT-27: optional slot registration within the settle window produces no visible diagnostic and retracts any capability', async () => {
  const complete = Object.fromEntries(requiredNames.map(name => [name, () => ({})]))
  const baseline = applyClient(complete)
  const families = [...new Set(baseline.attemptedSlots)]
  for (const lateSlot of families) {
    const variant = applyClient(complete, {lateSlots: [lateSlot]})
    assert.equal(variant.error, null, lateSlot + ' late callback must not throw')
    await delay(20)
    assert.deepEqual(variant.issues.filter(i => i.feature.startsWith('slot.')), [], lateSlot + ' registering within settle window must not emit a visible slot warning')
    for (const entry of baseline.registered.filter(x => x.startsWith(lateSlot + ':')))
      assert.ok(variant.registered.includes(entry), lateSlot + ' late callback must still register ' + entry)
    await delay(40)
    assert.deepEqual(variant.issues.filter(i => i.feature.startsWith('slot.')), [], lateSlot + ' must stay slot-warning-free after settle')
  }
})

test('W1-R-01 DSH-INT-34: versioned explicit allowlist denies every unknown, future, renamed and malicious-path RPC with zero native/worker fetch', async () => {
  assert.equal(transportContract.schema, 'dsh-icode.transport-contract/1')
  assert.equal(transportContract.dshVersion, '0.4.0-rc.2')
  assert.equal(transportContract.unknownPolicy, 'deny-gateway-invocation-unavailable')
  for (const key of ['nativeShared', 'workerRpc', 'nativeConditional']) {
    assert.ok(Array.isArray(transportContract[key]), key + ' manifest list')
    assert.equal(new Set(transportContract[key].map(item => typeof item === 'string' ? item : item.path)).size, transportContract[key].length, key + ' must not contain duplicates')
  }
  for (const path of ['settings/describe', 'pluginInventory/list', 'web/listProviders', 'directoryPicker/pick', 'directoryPicker/list', 'directoryPicker/createDirectory', 'remoteConnection/status'])
    assert.ok(transportContract.nativeShared.includes(path), path + ' must stay native-shared')
  assert.deepEqual(transportContract.nativeConditional.map(rule => [rule.path, [...rule.namespaces]]), [['settings/mutate', ['ui-theme', 'locale']]])
  for (const path of ['session/create', 'session/list', 'session/prompt', 'commands/execute', 'commands/list', 'workflow/list', 'workflow/start', 'models/catalog', 'agentPresets/list', 'config/saveSettings', 'permissionPresets/set', 'workspace/updateEnvironment', 'terminal/create', 'pluginManager/listBundles', 'workspaceFiles/read'])
    assert.ok(transportContract.workerRpc.includes(path), path + ' must be explicit worker-allowed')
  for (const denied of ['settings/update', 'remoteConnection/pairingRequests', 'pluginManager/listPlugins', 'pluginManager/inspect', 'connectors/scanImports', 'mcpManager/list'])
    assert.ok(!transportContract.nativeShared.includes(denied) && !transportContract.workerRpc.includes(denied), denied + ' must not be allowlisted')

  const h = bootVm()
  let seq = 0
  const call = (path, args = {}) => h.win.__DSH_TRANSPORT__.fetch('api/' + path, {
    method:'POST', headers:{'content-type':'application/json'},
    body:JSON.stringify({type:'client-request',rpcId:'w1-' + (++seq),method:path,payload:{args}}),
  })
  // Exact equality only: unknown families, plausible future names inside known
  // families, renamed methods, trailing whitespace and path traversal are all denied.
  const unlisted = [
    'unknown/newFeature', 'futureRpc/anything',
    'session/futureRpc', 'session/plan', 'session/create/extra',
    'workspace/futureFlow', 'workspace/rename/../../x',
    'config/futureAction', 'workflow/futureStep', 'workflow/start/extra',
    'models/futureCatalog', 'agentPresets/future', 'terminal/futureCommand',
    'icode/futureView', 'commands/futureCommand', 'permissionPresets/future',
    'pluginManager/futureInstall', 'connectors/future', 'mcpManager/future',
    'settings/futureKey', 'remoteConnection/futurePair', 'account/future',
    'schedule/future', 'cuaAccess/future', 'deviceHub/future', 'automation/future',
    'session//create', 'terminal/create;rm', 'session/create ', 'model\u200bcatalog',
    '../icode/rpc', '../../api/session/create', 'workspaceFiles/futureRead',
  ]
  for (const path of unlisted) {
    const before = h.nativeCalls.length
    const res = await call(path, {ns:'future', value:true})
    assert.equal(res.status, 200, path)
    const body = await res.json()
    assert.equal(body.type, 'server-response', path)
    assert.match(body.rpcId, /^w1-\d+$/, path)
    assert.equal(body.result.ok, false, path + ' must never fake success')
    assert.equal(body.result.error.code, 'gateway/invocation-unavailable', path)
    assert.deepEqual(body.result.error.details, {endpoint:path}, path)
    assert.ok(body.result.error.message.startsWith('请在 DSH 标签使用'), path + ': ' + body.result.error.message)
    assert.ok(body.result.error.message.includes(path), 'error must name exact endpoint ' + path)
    assert.equal(h.nativeCalls.length, before, path + ' must issue zero native/worker fetches: ' + JSON.stringify(h.nativeCalls.slice(before)))
  }
  // Manifest missing/malformed also fails closed: even previously allowed paths deny with zero fetch.
  const absent = bootVm({contract:false})
  const noContractBefore = absent.nativeCalls.length
  const denied = await absent.win.__DSH_TRANSPORT__.fetch('api/agentPresets/list', {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({type:'client-request',rpcId:'missing-contract',method:'agentPresets/list',payload:{args:{}}})})
  const deniedBody = await denied.json()
  assert.equal(deniedBody.result.error.code, 'gateway/invocation-unavailable')
  assert.deepEqual(deniedBody.result.error.details, {endpoint:'agentPresets/list'})
  assert.equal(absent.nativeCalls.length, noContractBefore)
  assert.ok(absent.integration().some(i => i.feature === 'transport.contract' && /允许清单缺失或形状不兼容/.test(i.message)))
})

test('W1-R-02 DSH-INT-19/26: real apply() enforces owner-only /icode/rpc & /icode/events SSE boundaries without WebSocket mux gateway', async () => {
  const h = hostRouteHarness({register: 'ok', upgrade: 'ok'})
  h.apply()
  try {
    assert.equal(h.upgrades.length, 0, 'v2 must not register a WebSocket upgrade gateway')
    const rpc = h.routes.find(r => r.path === '/icode/rpc')
    const sse = h.routes.find(r => r.path === '/icode/events')
    assert.ok(rpc && sse)
    assert.equal(rpc.auth, 'required')
    assert.equal(rpc.kind, 'exact')
    assert.equal(sse.auth, 'required')
    assert.equal(sse.kind, 'exact')

    const owner = () => ({principal: {kind: 'owner'}, signal: new AbortController().signal})
    const guest = () => ({principal: {kind: 'guest'}, signal: new AbortController().signal})
    const makeRes = () => {
      const state = {status: 0, headers: {}, body: '', ended: false, destroyed: false}
      return {
        state,
        once() {},
        off() {},
        writeHead(status, headers = {}) { state.status = status; state.headers = headers; return this },
        end(chunk = '') { state.body += String(chunk || ''); state.ended = true; return this },
      }
    }
    const wire = (method, contentType, body) => ({
      method, url: '/icode/rpc', headers: contentType ? {'content-type': contentType} : {},
      async *[Symbol.asyncIterator]() { if (body !== undefined) yield Buffer.isBuffer(body) ? body : Buffer.from(body) },
    })

    // /icode/events rejects non-owner peers and non-GET methods cleanly.
    for (const peer of [undefined, guest(), {principal: {kind: 'owner'}, signal: AbortSignal.abort()}]) {
      const res = makeRes()
      sse.handler({method: 'GET', url: '/icode/events', headers: {}}, res, peer)
      assert.equal(res.state.status, 403)
    }
    const ssePost = makeRes()
    sse.handler({method: 'POST', url: '/icode/events', headers: {}}, ssePost, owner())
    assert.equal(ssePost.state.status, 405)
    assert.equal(ssePost.state.headers.Allow, 'GET')

    // /icode/rpc rejects non-owner, wrong method/media, malformed payloads, and >24 MiB bodies.
    const validBody = JSON.stringify({type: 'client-request', rpcId: 'qa', method: 'session/list', payload: {args: {}}})
    for (const peer of [undefined, guest(), {principal: {kind: 'owner'}, signal: AbortSignal.abort()}]) {
      const res = makeRes()
      await rpc.handler(wire('POST', 'application/json', validBody), res, peer)
      assert.equal(res.state.status, 403)
    }
    for (const [method, ct] of [['GET', 'application/json'], ['POST', 'text/plain'], ['POST', undefined]]) {
      const res = makeRes()
      await rpc.handler(wire(method, ct, validBody), res, owner())
      assert.equal(res.state.status, 415)
    }
    for (const bad of [
      '{not json',
      JSON.stringify({type: 'wrong', rpcId: 'qa', method: 'session/list', payload: {}}),
      JSON.stringify({type: 'client-request', rpcId: 7, method: 'session/list', payload: {}}),
      JSON.stringify({type: 'client-request', rpcId: 'qa', method: 7, payload: {}}),
      JSON.stringify({type: 'client-request', rpcId: 'qa', method: 'session/list'}),
      Buffer.alloc(24 * 1024 * 1024 + 16, 0x20),
    ]) {
      const res = makeRes()
      await rpc.handler(wire('POST', 'application/json', bad), res, owner())
      assert.equal(res.state.status, 400)
    }
  } finally {
    h.close()
  }
})

test('W1-R-12 DSH-INT-19: /icode/session.export enforces owner-only GET/HEAD and strict sessionId validation (no path traversal)', async () => {
  const h = hostRouteHarness({register: 'ok', upgrade: 'ok'})
  h.apply()
  try {
    const exp = h.routes.find(r => r.path === '/icode/session.export')
    assert.ok(exp)
    assert.equal(exp.auth, 'required')
    assert.equal(exp.kind, 'exact')

    const owner = () => ({principal: {kind: 'owner'}, signal: new AbortController().signal})
    const guest = () => ({principal: {kind: 'guest'}, signal: new AbortController().signal})
    const call = async (url, method, peer) => {
      const state = {status: 0, headers: {}, body: undefined, ended: false, destroyed: false}
      const res = {
        once() {},
        writeHead(status, headers = {}) { state.status = status; state.headers = headers; return this },
        end(chunk) { state.body = chunk; state.ended = true; return this },
      }
      await exp.handler({method, url, headers: {}}, res, peer)
      return state
    }

    assert.equal((await call('/icode/session.export?sessionId=icode-ok', 'GET', guest())).status, 403)
    assert.equal((await call('/icode/session.export?sessionId=icode-ok', 'GET', {principal: {kind: 'owner'}, signal: AbortSignal.abort()})).status, 403)
    const wrongMethod = await call('/icode/session.export?sessionId=icode-ok', 'POST', owner())
    assert.equal(wrongMethod.status, 405)
    assert.equal(wrongMethod.headers.Allow, 'GET, HEAD')

    for (const bad of ['', '..%2Fsecret', 'icode-ok/../x', 'icode-a%00b', 'nested/id', 'has space', 'bad;id']) {
      assert.equal((await call('/icode/session.export?sessionId=' + bad, 'GET', owner())).status, 400, bad)
    }

    // Valid native DSH UUIDs and legacy icode-* IDs pass validation on HEAD without leaking paths.
    for (const valid of ['icode-ok_123', '550e8400-e29b-41d4-a716-446655440000']) {
      const ok = await call('/icode/session.export?sessionId=' + valid, 'HEAD', owner())
      assert.equal(ok.status, 200, valid)
      assert.equal(ok.headers['Content-Type'], 'application/zip')
      assert.equal(ok.headers['Cache-Control'], 'no-store')
      assert.equal(ok.headers['Content-Disposition'], `attachment; filename="${valid}.zip"`)
    }
  } finally {
    h.close()
  }
})

test('W2-R-02: session/prompt and commands/execute special routes are independently allowlisted (no OR bypass with a narrowed manifest)', async () => {
  const start = transportContractSource.indexOf('workerRpc: Object.freeze([')
  const end = transportContractSource.indexOf(']),', start)
  assert.ok(start > 0 && end > start)
  const narrow = name => transportContractSource.slice(0, start) +
    "workerRpc: Object.freeze(['" + name + "'])," + transportContractSource.slice(end + 3)
  for (const [allowed, deniedPath, args] of [
    ['session/prompt', 'commands/execute', {line:'/permission auto'}],
    ['commands/execute', 'session/prompt', {sessionId:'icode-test'}],
  ]) {
    const h = bootVm({contractSource:narrow(allowed)})
    const before = h.nativeCalls.length
    const res = await h.win.__DSH_TRANSPORT__.fetch('api/' + deniedPath, {
      method:'POST', headers:{'content-type':'application/json'},
      body:JSON.stringify({type:'client-request',rpcId:'narrow-' + allowed,method:deniedPath,payload:{args}}),
    })
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.result.ok, false, deniedPath + ' must not execute when only ' + allowed + ' is allowlisted')
    assert.equal(body.result.error.code, 'gateway/invocation-unavailable')
    assert.deepEqual(body.result.error.details, {endpoint:deniedPath})
    assert.ok(body.result.error.message.startsWith('请在 DSH 标签使用'))
    assert.equal(h.nativeCalls.length, before, deniedPath + ' must issue zero native/worker fetch')
  }
})
