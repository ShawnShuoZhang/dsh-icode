// Independent adversarial checks for the Client-side DSH compatibility
// contract (P0-04 / P1-01 / DSH-INT-05). The real src/client.js factory and
// apply() are executed in an isolated VM. Stub services stand in only for
// DSH's host objects; no implementation helper is imported.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {runInNewContext} from 'node:vm'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const source = readFileSync(new URL('../../src/client.js', import.meta.url), 'utf8')
const i18nSource = readFileSync(new URL('../../src/i18n.js', import.meta.url), 'utf8')

function loadClient({primitives = null, loader = {load(def) { this.definition = def }}} = {}) {
  const issues = []
  let bound
  const panel = {
    writeClipboard: async () => true, installAside() {}, installTraceMenus() {},
    linkStats: () => () => {}, key: 'icode', sessionViews: ['chat'], active: () => null,
    activity() {}, error() {}, alert() {}, status() {}, leftMain() {}, selectionChanged() {},
    chooseFork(id) { return id }, bind(services) { bound = services },
  }
  const react = {
    createElement: (type, props, ...children) => ({type, props, children}),
    useState: value => [value, () => {}], useRef: () => ({current: null}),
    useEffect() {}, useLayoutEffect() {},
  }
  const realPrimitives = primitives ?? new Proxy({}, {get: (_, name) => name === 'then' ? undefined : () => ({})})
  const window = {
    dshIcode: {
      isIcode: true, selected: () => true, current: () => null, activity() {},
      reportCapability(feature, message) { issues.push({feature, message}) },
      panel, sidebar: {observe() {}},
    },
    __ModuleLoader__: loader,
    addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
  }
  class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail } }
  class Event { constructor(type) { this.type = type } }
  // Browser-hosted client code reads the standard `location` global while
  // wiring the official DSH locale. Provide it in this VM exactly as a real
  // browser does; omitting it creates a spurious locale diagnostic.
  runInNewContext(i18nSource+'\n;\n'+source, {window, location: {protocol:'http:',hostname:'127.0.0.1',href:'http://127.0.0.1/'}, console: {warn() {}, log() {}, error() {}}, navigator: {}, CustomEvent, Event})
  const module = loader.definition.factory(name => {
    if (name === 'react') return react
    if (name === '@deepseek-ai/dsh-client-ui-primitives/client') return realPrimitives
    if (name.startsWith('react-dom')) return {}
    throw new Error('unexpected require in QA harness: ' + name)
  })
  return {module, issues, panel, services: () => bound}
}

function optionalServices() {
  const cleanup = () => {}
  return {
    remote: {handlers: {}, $on(event, handler) { this.handlers[event] = handler }},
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
      inject(name, callback) { callback() },
      register() { return cleanup },
      entriesOfSlot() { return [{store: {}, inject: () => ({})}] },
      entries() { return [{options: {id: 'trajectory', label: '轨迹'}}] },
    },
    shortcuts: {registry: {dispatch() {}, invoke() {}}, config: {getSnapshot: () => ({})}},
    configForms: {
      developerTools: {enabled: {getSnapshot: () => true, subscribe: () => cleanup}},
      get: () => ({getSnapshot: () => ({value: {performanceUsage: false}}), subscribe: () => cleanup}),
      describe: () => ({ensure: async () => ({})}),
    },
    sessionPanelActivities: {register: () => cleanup},
    contextMenus: {register: () => cleanup},
    sidebarRightTabs: {register: () => cleanup}, sidebarRight: {},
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
}

function contextFor(services, {remoteOverride} = {}) {
  const remote = remoteOverride ?? services.remote
  const all = {...services, remote}
  const slots = services.slots
  const cleanups = []
  const remember = dispose => { if (typeof dispose === 'function') cleanups.push(dispose); return dispose }
  const ctx = {
    get(name) { return Object.hasOwn(all, name) ? all[name] : undefined },
    on() {},
    remote,
    effect(callback, label) {
      if (typeof callback !== 'function') throw new TypeError('ctx.effect callback is not a function: ' + label)
      return remember(callback())
    },
    inject(names, callback) {
      if (!names.every(name => Object.hasOwn(all, name))) return
      const scope = {
        ...Object.fromEntries(names.map(name => [name, all[name]])),
        effect(callback) {
          if (typeof callback !== 'function') throw new TypeError('scope.effect callback is not a function')
          return remember(callback())
        },
        on() {},
      }
      return callback(scope)
    },
    slots,
  }
  return {ctx, cleanups}
}

function applyWith(mutate = () => {}, options = {}) {
  const harness = loadClient(options)
  const services = optionalServices()
  mutate(services)
  const {ctx, cleanups} = contextFor(services, options)
  const error = (() => { try { harness.module.apply(ctx); return null } catch (caught) { return caught } })()
  return {...harness, error, input: services, cleanups}
}

// --- Regression guards that already behave correctly -----------------------

test('QA guard baseline: real client factory/apply accepts complete DSH service shapes with no diagnostics', () => {
  const result = applyWith()
  assert.equal(result.error, null)
  assert.deepEqual(result.issues, [])
  assert.equal(typeof result.services().select, 'function')
})

test('QA P0-03: missing primitives exports fall back and record a visible diagnostic without crashing apply', () => {
  const result = applyWith(() => {}, {primitives: {}})
  assert.equal(result.error, null)
  assert.equal(result.issues.length, 1)
  assert.equal(result.issues[0].feature, 'ui.primitives')
  assert.match(result.issues[0].message, /缺失导出 \d+\/\d+/)
})

test('QA P0-04 guarded shapes: frozen uiWorkspace, missing selection.subscribe and malformed panelInfo degrade visibly', () => {
  const frozen = applyWith(services => { Object.freeze(services.uiWorkspace) })
  assert.equal(frozen.error, null)
  assert.ok(frozen.issues.some(issue => issue.feature === 'uiWorkspace.forkSession'))
  assert.equal(typeof frozen.input.uiWorkspace.forkSession, 'function')

  const emptySelection = applyWith(services => { services.uiWorkspace.selection = {} })
  assert.equal(emptySelection.error, null)
  assert.ok(emptySelection.issues.some(issue => issue.feature === 'uiWorkspace.selection'))

  const emptyPanelInfo = applyWith(services => { services.layout.panelInfo = {} })
  assert.equal(emptyPanelInfo.error, null)
  assert.ok(emptyPanelInfo.issues.some(issue => issue.feature === 'layout.panelInfo'))
})

test('QA P0-03 round2: one missing used primitives export falls back and names the missing count', () => {
  const allButButton = new Proxy({}, {get: (_, name) => name === 'then' ? undefined : name === 'Button' ? undefined : () => ({})})
  const result = applyWith(() => {}, {primitives: allButButton})
  assert.equal(result.error, null)
  assert.equal(result.issues.length, 1)
  assert.equal(result.issues[0].feature, 'ui.primitives')
  assert.match(result.issues[0].message, /缺失导出 1\/\d+/)
})

test('QA P0-04 round2: missing/throwing/frozen internal slot entries and projections degrade without throwing', () => {
  for (const mutate of [
    services => { services.slots.entriesOfSlot = () => { throw new Error('header shape changed') } },
    services => { services.slots.entries = () => { throw new Error('view shape changed') } },
    services => { services.slots.entries = () => [{options: Object.freeze({id: 'trajectory', label: '轨迹'})}] },
  ]) {
    const result = applyWith(mutate)
    assert.equal(result.error, null, 'apply threw: ' + result.error?.message)
    assert.ok(result.issues.some(issue => issue.feature.startsWith('slots.entries')), 'diagnostic missing')
  }
  for (const mutate of [
    services => { delete services.sessions.retainAgentScope },
    services => { delete services.sessions.binding },
    services => { services.sessions.binding = () => { throw new Error('binding shape changed') } },
    services => { services.sessions.binding = () => ({session: {projections: {}, resync: async () => {}}}) },
  ]) {
    const result = applyWith(mutate)
    assert.equal(result.error, null)
    const reset = result.input.remote.handlers['icode/history-reset']
    assert.equal(typeof reset, 'function')
    assert.doesNotThrow(() => reset('qa-session'))
    assert.ok(result.issues.some(issue => issue.feature === 'sessions.projection'), 'projection diagnostic missing')
  }
})

test('QA P0-04 round2: disposing plugin effects restores the wrapped uiWorkspace.forkSession reference', () => {
  let original
  const result = applyWith(services => { original = services.uiWorkspace.forkSession })
  assert.equal(result.error, null)
  assert.equal(typeof original, 'function')
  assert.notEqual(result.input.uiWorkspace.forkSession, original)
  for (const cleanup of [...result.cleanups].reverse()) cleanup()
  assert.equal(result.input.uiWorkspace.forkSession, original)
})

// --- Contract violations reproduced independently --------------------------

test('QA P0-04: missing commandUi.decorate must degrade, not throw during activation', () => {
  const result = applyWith(services => { services.commandUi = {} })
  assert.equal(result.error, null, 'apply threw: ' + result.error?.message)
  assert.ok(result.issues.some(issue => /commandUi/.test(issue.feature)))
})

test('QA P0-04/P1-01: missing contextMenus.register must degrade, not throw during activation', () => {
  const result = applyWith(services => { services.contextMenus = {} })
  assert.equal(result.error, null, 'apply threw: ' + result.error?.message)
  assert.ok(result.issues.some(issue => /contextMenus/.test(issue.feature)))
})

test('QA P0-04/P1-01: missing sidebarRightTabs.register must degrade, not throw during activation', () => {
  const result = applyWith(services => { services.sidebarRightTabs = {} })
  assert.equal(result.error, null, 'apply threw: ' + result.error?.message)
  assert.ok(result.issues.some(issue => /sidebarRightTabs/.test(issue.feature)))
})

test('QA P0-04: malformed remote shape must not abort plugin activation', () => {
  const result = applyWith(() => {}, {remoteOverride: {}})
  assert.equal(result.error, null, 'apply threw: ' + result.error?.message)
  assert.ok(result.issues.some(issue => /remote/.test(issue.feature)))
})

test('QA P0-04/DSH-INT-30: selecting a session without scope.sessions.refresh() must degrade cleanly', async () => {
  const result = applyWith(services => { delete services.sessions.refresh })
  assert.equal(result.error, null)
  await assert.doesNotReject(() => result.services().select('qa-session'))
})

test('QA P0-04/DSH-INT-29: selecting a session without uiWorkspace.openSession() must degrade cleanly', async () => {
  const result = applyWith(services => { delete services.uiWorkspace.openSession })
  assert.equal(result.error, null)
  await assert.doesNotReject(() => result.services().select('qa-session'))
})

test('QA P1/DSH-INT-05: missing or malformed __ModuleLoader__ is diagnosed instead of throwing', () => {
  for (const loader of [undefined, {}, {load: 'not-a-function'}]) {
    const window = {
      __ModuleLoader__: loader,
      dshIcode: {isIcode: false, reportCapability() {}, panel: {}},
    }
    let thrown
    try { runInNewContext(i18nSource+'\n;\n'+source, {window, console: {warn() {}, log() {}, error() {}}, navigator: {}}) }
    catch (error) { thrown = error }
    assert.equal(thrown, undefined, 'client.js threw while loading with malformed loader: ' + thrown?.message)
  }
})
