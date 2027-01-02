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
  const listeners = new Map()
  const window = {
    dshIcode: {
      isIcode: true, selected: () => true, current: () => null, activity() {},
      reportCapability(feature, message) { issues.push({feature, message}) },
      panel, sidebar: {observe() {}},
    },
    __ModuleLoader__: loader,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(fn)
    },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn) },
    dispatchEvent(ev) {
      for (const fn of [...(listeners.get(ev.type) ?? [])]) fn(ev)
      return true
    },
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
  return {module, issues, panel, services: () => bound, window, listeners, CustomEvent}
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
      list: {
        getSnapshot: () => ({byId: {'qa-session': {agentPreset: 'icode'}}}),
        subscribe: () => cleanup,
      },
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
  const onHandlers = new Map()
  const ctx = {
    get(name) { return Object.hasOwn(all, name) ? all[name] : undefined },
    on(event, handler) {
      if (!onHandlers.has(event)) onHandlers.set(event, new Set())
      onHandlers.get(event).add(handler)
      return () => { onHandlers.get(event)?.delete(handler) }
    },
    remote,
    effect(callback, label) {
      if (typeof callback !== 'function') throw new TypeError('ctx.effect callback is not a function: ' + label)
      return remember(callback())
    },
    inject(names, callback) {
      if (!names.every(name => Object.hasOwn(all, name))) return
      const scope = {
        ...Object.fromEntries(names.map(name => [name, all[name]])),
        get(name) { return Object.hasOwn(all, name) ? all[name] : undefined },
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
  return {ctx, cleanups, onHandlers}
}

function applyWith(mutate = () => {}, options = {}) {
  const harness = loadClient(options)
  const services = optionalServices()
  mutate(services)
  const {ctx, cleanups, onHandlers} = contextFor(services, options)
  const error = (() => { try { harness.module.apply(ctx); return null } catch (caught) { return caught } })()
  return {...harness, error, input: services, cleanups, onHandlers}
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

test('QA P0-04 guarded shapes: frozen uiWorkspace stays untouched, missing selection.subscribe and malformed panelInfo degrade visibly', () => {
  let originalFork
  const frozen = applyWith(services => { originalFork = services.uiWorkspace.forkSession; Object.freeze(services.uiWorkspace) })
  assert.equal(frozen.error, null)
  assert.deepEqual(frozen.issues, [])
  assert.equal(frozen.input.uiWorkspace.forkSession, originalFork, 'v2 native client must never monkey-patch uiWorkspace.forkSession')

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
  const badEntriesOfSlot = applyWith(services => {
    services.slots.entriesOfSlot = () => { throw new Error('header shape changed') }
  })
  assert.equal(badEntriesOfSlot.error, null, 'apply threw: ' + badEntriesOfSlot.error?.message)
  assert.ok(badEntriesOfSlot.issues.some(issue => issue.feature === 'slots.entriesOfSlot'), 'entriesOfSlot diagnostic missing')

  // v2 registers its own conversation.view slots without mutating DSH's slots.entries().
  for (const mutate of [
    services => { services.slots.entries = () => { throw new Error('view shape changed') } },
    services => { services.slots.entries = () => [{options: Object.freeze({id: 'trajectory', label: '轨迹'})}] },
  ]) {
    const result = applyWith(mutate)
    assert.equal(result.error, null, 'apply threw: ' + result.error?.message)
    assert.deepEqual(result.issues, [])
  }

  // Native v2 listens to window CustomEvent 'icode:history-reset' and degrades cleanly on malformed sessions shapes.
  for (const mutate of [
    services => { delete services.sessions.retainAgentScope },
    services => { delete services.sessions.binding },
    services => { services.sessions.binding = () => ({session: {projections: {}, resync: async () => {}}}) },
  ]) {
    const result = applyWith(mutate)
    assert.equal(result.error, null)
    assert.doesNotThrow(() => result.window.dispatchEvent(new result.CustomEvent('icode:history-reset', {detail: {id: 'qa-session'}})))
  }
  const throwingBinding = applyWith(services => {
    services.sessions.binding = () => { throw new Error('binding shape changed') }
  })
  assert.equal(throwingBinding.error, null)
  assert.doesNotThrow(() => throwingBinding.window.dispatchEvent(new throwingBinding.CustomEvent('icode:history-reset', {detail: {id: 'qa-session'}})))
  assert.ok(throwingBinding.issues.some(issue => issue.feature === 'sessions.projection'), 'projection diagnostic missing')

  let cleared = 0, resynced = 0, released = 0
  const healthy = applyWith(services => {
    services.sessions.retainAgentScope = () => ({release() { released++ }})
    services.sessions.binding = () => ({session: {projections: {clear() { cleared++ }}, resync: async () => { resynced++ }}})
  })
  assert.equal(healthy.error, null)
  healthy.window.dispatchEvent(new healthy.CustomEvent('icode:history-reset', {detail: {id: 'qa-session'}}))
  assert.deepEqual({cleared, resynced, released}, {cleared: 1, resynced: 1, released: 1})
})

test('QA P0-04 round2: native client never monkey-patches uiWorkspace.forkSession and cleans up listeners on dispose', () => {
  let original
  const result = applyWith(services => { original = services.uiWorkspace.forkSession })
  assert.equal(result.error, null)
  assert.equal(typeof original, 'function')
  assert.equal(result.input.uiWorkspace.forkSession, original, 'uiWorkspace.forkSession must remain unpatched')
  assert.equal(result.listeners.get('icode:history-reset')?.size, 1)
  for (const cleanup of [...result.cleanups].reverse()) cleanup()
  assert.equal(result.input.uiWorkspace.forkSession, original)
  assert.equal(result.listeners.get('icode:history-reset')?.size, 0)
})

// --- Contract violations reproduced independently --------------------------

test('QA P0-04: missing commandUi never throws (uses official command/executed event instead of monkey-patching decorate)', () => {
  const result = applyWith(services => { services.commandUi = {} })
  assert.equal(result.error, null, 'apply threw: ' + result.error?.message)
  assert.deepEqual(result.issues, [])
  assert.equal(result.onHandlers.get('command/executed')?.size, 1)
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
