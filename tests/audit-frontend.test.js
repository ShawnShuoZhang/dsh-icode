import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { auditCssSkinHygiene } from './qa/lib/ux-audit.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const readSrc = name => readFileSync(join(ROOT, 'src', name), 'utf8')

// ============================================================================
// Lightweight FakeDOM + VM Sandbox + Mini React Hook Runner
// ============================================================================

function toKebab(camel) {
  return camel.replace(/[A-Z]/g, m => '-' + m.toLowerCase())
}
function toCamel(kebab) {
  return kebab.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase())
}

class FakeEvent {
  constructor(type, init = {}) {
    this.type = type
    this.bubbles = Boolean(init.bubbles)
    this.cancelable = Boolean(init.cancelable)
    this.detail = init.detail !== undefined ? init.detail : null
    this.key = init.key ?? ''
    this.code = init.code ?? ''
    this.keyCode = init.keyCode ?? 0
    this.isComposing = Boolean(init.isComposing)
    this.ctrlKey = Boolean(init.ctrlKey)
    this.metaKey = Boolean(init.metaKey)
    this.altKey = Boolean(init.altKey)
    this.shiftKey = Boolean(init.shiftKey)
    this.clientX = init.clientX ?? 0
    this.clientY = init.clientY ?? 0
    this.target = null
    this.currentTarget = null
    this.defaultPrevented = false
    this._stopped = false
    this._immediateStopped = false
  }
  preventDefault() { this.defaultPrevented = true }
  stopPropagation() { this._stopped = true }
  stopImmediatePropagation() { this._stopped = true; this._immediateStopped = true }
}

class FakeEventTarget {
  constructor() {
    this._listeners = new Map()
  }
  addEventListener(type, fn, opts) {
    if (typeof fn !== 'function') return
    const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture)
    const once = typeof opts === 'object' ? Boolean(opts?.once) : false
    const signal = typeof opts === 'object' ? opts?.signal : null
    if (signal?.aborted) return
    if (!this._listeners.has(type)) this._listeners.set(type, [])
    const list = this._listeners.get(type)
    if (list.some(item => item.fn === fn && item.capture === capture)) return
    const entry = { fn, capture, once }
    list.push(entry)
    if (signal) {
      const onAbort = () => this.removeEventListener(type, fn, { capture })
      signal.addEventListener('abort', onAbort, { once: true })
    }
  }
  removeEventListener(type, fn, opts) {
    const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture)
    const list = this._listeners.get(type)
    if (!list) return
    const idx = list.findIndex(item => item.fn === fn && item.capture === capture)
    if (idx >= 0) list.splice(idx, 1)
    if (!list.length) this._listeners.delete(type)
  }
  listenerCount(type) {
    if (type) return this._listeners.get(type)?.length || 0
    let total = 0
    for (const list of this._listeners.values()) total += list.length
    return total
  }
  _invokePhase(ev, captureOnly) {
    const list = this._listeners.get(ev.type)
    if (list) {
      for (const entry of [...list]) {
        if (entry.capture !== captureOnly) continue
        if (entry.once) this.removeEventListener(ev.type, entry.fn, { capture: entry.capture })
        ev.currentTarget = this
        entry.fn.call(this, ev)
        if (ev._immediateStopped) return
      }
    }
    if (!captureOnly && typeof this['on' + ev.type] === 'function' && !ev._immediateStopped) {
      ev.currentTarget = this
      this['on' + ev.type].call(this, ev)
    }
  }
  _ancestorChain() {
    const chain = []
    let cur = this
    while (cur) {
      chain.unshift(cur)
      cur = cur._eventParent?.() ?? null
    }
    return chain
  }
  dispatchEvent(ev) {
    if (!ev.target) ev.target = this
    const chain = this._ancestorChain()
    // Capture phase (ancestors down to target)
    for (let i = 0; i < chain.length; i++) {
      chain[i]._invokePhase(ev, true)
      if (ev._stopped) return !ev.defaultPrevented
    }
    // Target bubble listeners
    this._invokePhase(ev, false)
    if (ev._stopped || !ev.bubbles) return !ev.defaultPrevented
    // Bubble phase (parent up to window)
    for (let i = chain.length - 2; i >= 0; i--) {
      chain[i]._invokePhase(ev, false)
      if (ev._stopped) break
    }
    return !ev.defaultPrevented
  }
}

function splitTopLevel(str, delim) {
  const parts = []
  let depth = 0
  let cur = ''
  for (const ch of str) {
    if (ch === '(' || ch === '[') depth++
    else if (ch === ')' || ch === ']') depth--
    if (ch === delim && depth === 0) {
      parts.push(cur.trim())
      cur = ''
    } else {
      cur += ch
    }
  }
  if (cur.trim()) parts.push(cur.trim())
  return parts
}

function matchSimpleSelector(el, sel) {
  if (!el || el.nodeType !== 1) return false
  let rest = sel.trim()
  if (!rest || rest === '*') return true

  // :is(...)
  const isRe = /:is\(([^)]+)\)/g
  let m
  while ((m = isRe.exec(rest)) !== null) {
    const inner = splitTopLevel(m[1], ',')
    if (!inner.some(sub => matchSimpleSelector(el, sub))) return false
  }
  rest = rest.replace(isRe, '')

  // :not(...)
  const notRe = /:not\(([^)]+)\)/g
  while ((m = notRe.exec(rest)) !== null) {
    if (matchSimpleSelector(el, m[1])) return false
  }
  rest = rest.replace(notRe, '')

  // Pseudo-classes
  if (rest.includes(':popover-open')) {
    if (!el._popoverOpen) return false
    rest = rest.replace(/:popover-open/g, '')
  }
  if (rest.includes(':focus')) {
    if (el.ownerDocument?.activeElement !== el) return false
    rest = rest.replace(/:focus-visible|:focus/g, '')
  }

  // Attributes [name] or [name="val"] / [name=val]
  const attrRe = /\[\s*([a-zA-Z0-9_-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\]]+)))?\s*\]/g
  while ((m = attrRe.exec(rest)) !== null) {
    const name = m[1]
    const expected = m[2] ?? m[3] ?? m[4]
    const has = el.hasAttribute(name) || (name === 'open' && Boolean(el.open))
    if (!has) return false
    if (expected !== undefined && String(el.getAttribute(name) ?? '') !== expected.trim()) return false
  }
  rest = rest.replace(attrRe, '')

  // IDs #id
  const idRe = /#([a-zA-Z0-9_-]+)/g
  while ((m = idRe.exec(rest)) !== null) {
    if (el.id !== m[1]) return false
  }
  rest = rest.replace(idRe, '')

  // Classes .cls
  const clsRe = /\.([a-zA-Z0-9_-]+)/g
  while ((m = clsRe.exec(rest)) !== null) {
    if (!el.classList.contains(m[1])) return false
  }
  rest = rest.replace(clsRe, '')

  // Remaining tag name
  const tag = rest.trim()
  if (tag && tag !== '*' && el.tagName.toLowerCase() !== tag.toLowerCase()) return false
  return true
}

function matchCompound(el, selector) {
  const groups = splitTopLevel(selector, ',')
  return groups.some(group => {
    // Tokenize descendant and direct child combinators
    const tokens = group.replace(/\s*>\s*/g, ' > ').trim().split(/\s+/)
    let idx = tokens.length - 1
    if (!matchSimpleSelector(el, tokens[idx])) return false
    idx--
    let cur = el.parentElement
    while (idx >= 0) {
      if (tokens[idx] === '>') {
        idx--
        if (!cur || !matchSimpleSelector(cur, tokens[idx])) return false
        cur = cur.parentElement
        idx--
      } else {
        while (cur && !matchSimpleSelector(cur, tokens[idx])) cur = cur.parentElement
        if (!cur) return false
        cur = cur.parentElement
        idx--
      }
    }
    return true
  })
}

class FakeElement extends FakeEventTarget {
  constructor(tag, doc) {
    super()
    this.tagName = String(tag).toUpperCase()
    this.nodeType = 1
    this.ownerDocument = doc
    this.parentNode = null
    this.childNodes = []
    this._attrs = new Map()
    this._visible = true
    this._rect = { left: 24, top: 24, right: 184, bottom: 58, width: 160, height: 34 }
    this._popoverOpen = false
    this.open = false
    this.hidden = false
    this.disabled = false
    this.value = ''
    this.checked = false
    this.type = ''
    this.title = ''
    this.placeholder = ''
    this.scrollTop = 0
    this.scrollLeft = 0
    this.scrollHeight = 120
    this.clientHeight = 120
    this.offsetWidth = 160
    this.focusCount = 0
    this.style = {
      setProperty(k, v) { this[k] = String(v) },
      removeProperty(k) { delete this[k] },
      getPropertyValue(k) { return this[k] || '' },
    }
    this.classList = {
      add: (...names) => {
        const set = new Set((this.className || '').split(/\s+/).filter(Boolean))
        for (const n of names) if (n) set.add(n)
        this.className = [...set].join(' ')
      },
      remove: (...names) => {
        const set = new Set((this.className || '').split(/\s+/).filter(Boolean))
        for (const n of names) set.delete(n)
        this.className = [...set].join(' ')
      },
      toggle: (name, force) => {
        const has = this.classList.contains(name)
        const next = force === undefined ? !has : Boolean(force)
        if (next) this.classList.add(name)
        else this.classList.remove(name)
        return next
      },
      contains: name => (this.className || '').split(/\s+/).filter(Boolean).includes(name),
    }
    const self = this
    this.dataset = new Proxy({}, {
      get(_, prop) {
        if (typeof prop !== 'string') return undefined
        const val = self._attrs.get('data-' + toKebab(prop))
        return val === undefined ? undefined : val
      },
      set(_, prop, val) {
        if (typeof prop === 'string') self._attrs.set('data-' + toKebab(prop), String(val))
        return true
      },
      deleteProperty(_, prop) {
        if (typeof prop === 'string') self._attrs.delete('data-' + toKebab(prop))
        return true
      },
      has(_, prop) {
        return typeof prop === 'string' && self._attrs.has('data-' + toKebab(prop))
      },
    })
  }
  _eventParent() {
    if (this.parentNode) return this.parentNode
    return this === this.ownerDocument?.documentElement ? this.ownerDocument : null
  }
  get parentElement() {
    return this.parentNode?.nodeType === 1 ? this.parentNode : null
  }
  get children() {
    return this.childNodes.filter(n => n && typeof n === 'object' && n.nodeType === 1)
  }
  get childElementCount() { return this.children.length }
  get isConnected() {
    let cur = this
    while (cur) {
      if (cur === this.ownerDocument?.documentElement || cur === this.ownerDocument?.body) return true
      cur = cur.parentNode
    }
    return false
  }
  get id() { return this._attrs.get('id') || '' }
  set id(v) {
    if (v === '' || v == null) this._attrs.delete('id')
    else this._attrs.set('id', String(v))
  }
  get className() { return this._attrs.get('class') || '' }
  set className(v) {
    if (v == null || v === '') this._attrs.delete('class')
    else this._attrs.set('class', String(v))
  }
  get popover() { return this._attrs.get('popover') ?? null }
  set popover(v) {
    if (v == null) this._attrs.delete('popover')
    else this._attrs.set('popover', String(v))
  }
  get control() {
    if (this.tagName !== 'LABEL') return null
    return this.querySelector('button, input, select, textarea')
  }
  get textContent() {
    return this.childNodes.map(n => (typeof n === 'string' ? n : n.textContent || '')).join('')
  }
  set textContent(v) {
    for (const c of this.childNodes) if (c && typeof c === 'object') c.parentNode = null
    this.childNodes = v === '' || v == null ? [] : [String(v)]
  }
  setAttribute(name, val) {
    const key = String(name)
    this._attrs.set(key, String(val))
    if (key === 'open') this.open = true
  }
  getAttribute(name) {
    const key = String(name)
    return this._attrs.has(key) ? this._attrs.get(key) : null
  }
  hasAttribute(name) { return this._attrs.has(String(name)) }
  removeAttribute(name) {
    const key = String(name)
    this._attrs.delete(key)
    if (key === 'open') this.open = false
  }
  _adopt(node) {
    if (node == null || node === false) return null
    if (typeof node !== 'object') return String(node)
    if (node.parentNode) node.remove()
    node.parentNode = this
    return node
  }
  append(...nodes) {
    for (const raw of nodes) {
      const adopted = this._adopt(raw)
      if (adopted !== null) this.childNodes.push(adopted)
    }
  }
  insertBefore(node, ref) {
    const adopted = this._adopt(node)
    if (adopted === null) return node
    const idx = ref ? this.childNodes.indexOf(ref) : -1
    if (idx >= 0) this.childNodes.splice(idx, 0, adopted)
    else this.childNodes.push(adopted)
    return node
  }
  replaceChildren(...nodes) {
    for (const c of this.childNodes) if (c && typeof c === 'object') c.parentNode = null
    this.childNodes = []
    this.append(...nodes)
  }
  remove() {
    if (!this.parentNode) return
    const list = this.parentNode.childNodes
    const idx = list.indexOf(this)
    if (idx >= 0) list.splice(idx, 1)
    this.parentNode = null
  }
  after(...nodes) {
    if (!this.parentNode) return
    const list = this.parentNode.childNodes
    const idx = list.indexOf(this)
    const adopted = nodes.map(n => this.parentNode._adopt(n)).filter(n => n !== null)
    list.splice(idx + 1, 0, ...adopted)
  }
  replaceWith(...nodes) {
    if (!this.parentNode) return
    const parent = this.parentNode
    const idx = parent.childNodes.indexOf(this)
    this.parentNode = null
    const adopted = nodes.map(n => parent._adopt(n)).filter(n => n !== null)
    parent.childNodes.splice(idx, 1, ...adopted)
  }
  contains(other) {
    let cur = other
    while (cur) {
      if (cur === this) return true
      cur = cur.parentNode
    }
    return false
  }
  matches(sel) { return matchCompound(this, sel) }
  closest(sel) {
    let cur = this
    while (cur && cur.nodeType === 1) {
      if (cur.matches(sel)) return cur
      cur = cur.parentElement
    }
    return null
  }
  querySelectorAll(sel) {
    const out = []
    const walk = node => {
      for (const child of node.children) {
        if (child.matches(sel)) out.push(child)
        walk(child)
      }
    }
    walk(this)
    return out
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null }
  getBoundingClientRect() {
    if (!this.isConnected || !this._visible || this.hidden) {
      return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }
    }
    return { ...this._rect }
  }
  getClientRects() {
    if (!this.isConnected || !this._visible || this.hidden) return []
    return [this.getBoundingClientRect()]
  }
  focus() {
    this.focusCount++
    if (this.ownerDocument) this.ownerDocument.activeElement = this
  }
  showModal() {
    this.open = true
    this.setAttribute('open', '')
  }
  close() {
    if (!this.open) return
    this.open = false
    this.removeAttribute('open')
    this.onclose?.()
  }
  showPopover() {
    if (!this.isConnected) throw new Error('Popover element must be connected')
    this._popoverOpen = true
  }
  hidePopover() {
    this._popoverOpen = false
  }
  scrollIntoView() {}
  select() {}
  click() {
    if (this.disabled) return
    const ev = new FakeEvent('click', { bubbles: true, cancelable: true })
    this.dispatchEvent(ev)
    // Native browser <label> activation forwards non-prevented clicks to its control
    if (!ev.defaultPrevented) {
      const label = this.closest('label')
      if (label && label.control && !label.control.contains(this)) {
        label.control.click()
      }
    }
  }
}

function createFakeDomEnv(opts = {}) {
  const timers = []
  let nextTimerId = 1
  const manualTimers = Boolean(opts.manualTimers)
  let fakeNow = opts.startTime ?? 1_700_000_000_000

  const setTimer = (fn, delay = 0) => {
    const id = nextTimerId++
    if (manualTimers) {
      timers.push({ id, fn, delay: Number(delay) || 0, active: true })
      return id
    }
    const handle = setTimeout(fn, delay)
    timers.push({ id, handle, delay: Number(delay) || 0, active: true })
    return id
  }
  const clearTimer = id => {
    const entry = timers.find(t => t.id === id)
    if (!entry) return
    entry.active = false
    if (entry.handle) clearTimeout(entry.handle)
  }

  class FakeWindow extends FakeEventTarget {
    constructor() {
      super()
      this.innerWidth = 1280
      this.innerHeight = 800
    }
    _eventParent() { return null }
  }

  class FakeDocument extends FakeEventTarget {
    constructor(win) {
      super()
      this._win = win
      this.baseURI = opts.baseURI || 'http://127.0.0.1:4123/'
      this.hidden = false
      this.activeElement = null
      this.documentElement = new FakeElement('html', this)
      this.body = new FakeElement('body', this)
      this.documentElement.append(this.body)
    }
    _eventParent() { return this._win }
    hasFocus() { return opts.hasFocus !== undefined ? opts.hasFocus() : true }
    createElement(tag) { return new FakeElement(tag, this) }
    createElementNS(_ns, tag) { return new FakeElement(tag, this) }
    getElementById(id) { return this.documentElement.querySelector('#' + id) }
    querySelector(sel) { return this.documentElement.querySelector(sel) }
    querySelectorAll(sel) { return this.documentElement.querySelectorAll(sel) }
  }

  const win = new FakeWindow()
  const doc = new FakeDocument(win)
  const storage = new Map()
  const localStorage = {
    getItem: k => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: k => storage.delete(k),
  }

  const sandbox = {
    window: win,
    self: win,
    top: win,
    globalThis: null,
    document: doc,
    HTMLElement: FakeElement,
    Event: FakeEvent,
    CustomEvent: FakeEvent,
    localStorage,
    sessionStorage: localStorage,
    navigator: { language: opts.language || 'zh-CN', languages: [opts.language || 'zh-CN'] },
    location: { protocol: 'http:', hostname: '127.0.0.1', href: doc.baseURI },
    console: { warn() {}, log() {}, error() {} },
    confirm: opts.confirm || (() => true),
    URL,
    Blob,
    Response,
    ReadableStream,
    TextEncoder,
    TextDecoder,
    AbortController,
    AbortSignal,
    crypto: globalThis.crypto,
    performance: { now: () => fakeNow },
    Date: opts.fakeDate ? Object.assign(function (...a) { return new Date(...a) }, { now: () => fakeNow, parse: Date.parse }) : Date,
    setTimeout: setTimer,
    clearTimeout: clearTimer,
    setInterval: (fn, delay) => setTimer(fn, delay),
    clearInterval: clearTimer,
    requestAnimationFrame: fn => setTimer(() => fn(fakeNow), 0),
    cancelAnimationFrame: clearTimer,
    structuredClone,
  }
  win.document = doc
  win.HTMLElement = FakeElement
  win.Event = FakeEvent
  win.CustomEvent = FakeEvent
  win.confirm = sandbox.confirm
  win.top = win
  win.localStorage = localStorage
  win.sessionStorage = localStorage
  win.setTimeout = setTimer
  win.clearTimeout = clearTimer
  win.performance = sandbox.performance
  if (opts.transport) {
    win.__DSH_TRANSPORT__ = opts.transport
    sandbox.__DSH_TRANSPORT__ = opts.transport
  }
  sandbox.dispatchEvent = ev => win.dispatchEvent(ev)
  sandbox.addEventListener = (...a) => win.addEventListener(...a)
  sandbox.removeEventListener = (...a) => win.removeEventListener(...a)
  sandbox.globalThis = sandbox

  const ctx = vm.createContext(sandbox)
  const load = file => vm.runInContext(readSrc(file), ctx, { filename: file })
  const flushTimers = (filterFn = () => true) => {
    const runnable = timers.filter(t => t.active && t.fn && filterFn(t))
    for (const t of runnable) {
      if (!t.active) continue
      t.active = false
      t.fn()
    }
    return runnable
  }
  const cleanup = () => {
    for (const t of timers) {
      t.active = false
      if (t.handle) clearTimeout(t.handle)
    }
  }
  return {
    sandbox,
    window: win,
    document: doc,
    timers,
    load,
    flushTimers,
    advanceNow: ms => { fakeNow += ms },
    cleanup,
  }
}

// Mini stateful React hook runner for exercising src/client.js components & hooks.
function createMiniReact() {
  let currentInst = null
  const instances = new Map()

  function createReactElement(type, props, ...children) {
    return { type, props: props || {}, children: children.flat(Infinity).filter(c => c != null && c !== false && c !== true) }
  }

  function renderInstance(inst) {
    inst.hookIdx = 0
    inst.pendingEffects = []
    inst.renderCount++
    currentInst = inst
    try {
      inst.tree = inst.Component(inst.props)
    } finally {
      currentInst = null
    }
    const effects = inst.pendingEffects.splice(0)
    for (const eff of effects) {
      try { eff.cleanup?.() } catch {}
      eff.cleanup = eff.fn() || null
    }
    return inst.tree
  }

  const react = {
    createElement: createReactElement,
    useState(initial) {
      const inst = currentInst
      const idx = inst.hookIdx++
      if (!(idx in inst.hooks)) {
        inst.hooks[idx] = { value: typeof initial === 'function' ? initial() : initial }
      }
      const slot = inst.hooks[idx]
      const setState = next => {
        const value = typeof next === 'function' ? next(slot.value) : next
        if (Object.is(value, slot.value)) return
        slot.value = value
        if (!inst.unmounted) renderInstance(inst)
      }
      return [slot.value, setState]
    },
    useRef(initial) {
      const inst = currentInst
      const idx = inst.hookIdx++
      if (!(idx in inst.hooks)) inst.hooks[idx] = { current: initial }
      return inst.hooks[idx]
    },
    useEffect(fn, deps) {
      const inst = currentInst
      const idx = inst.hookIdx++
      const prev = inst.hooks[idx]
      const changed = !prev || !deps || !prev.deps || deps.length !== prev.deps.length
        || deps.some((d, i) => !Object.is(d, prev.deps[i]))
      if (changed) {
        const slot = prev || { cleanup: null, deps: null }
        slot.fn = fn
        slot.deps = deps
        inst.hooks[idx] = slot
        inst.pendingEffects.push(slot)
      }
    },
    useLayoutEffect(fn, deps) {
      return react.useEffect(fn, deps)
    },
  }

  function mount(Component, props = {}) {
    const inst = { Component, props, hooks: [], hookIdx: 0, pendingEffects: [], renderCount: 0, tree: null, unmounted: false }
    renderInstance(inst)
    return {
      get tree() { return inst.tree },
      get renderCount() { return inst.renderCount },
      resetRenderCount() { inst.renderCount = 0 },
      rerender(nextProps) {
        inst.props = nextProps
        return renderInstance(inst)
      },
      unmount() {
        inst.unmounted = true
        for (const slot of inst.hooks) {
          if (typeof slot?.cleanup === 'function') {
            try { slot.cleanup() } catch {}
          }
        }
      },
    }
  }

  // Deeply render nested functional components in a vdom tree for inspection.
  function expandTree(node, mountedChildren = new Map(), keyPrefix = 'root') {
    if (!node || typeof node !== 'object') return node
    if (Array.isArray(node)) return node.map((n, i) => expandTree(n, mountedChildren, `${keyPrefix}[${i}]`))
    if (typeof node.type === 'function') {
      const key = `${keyPrefix}:${node.type.name || 'fn'}`
      let child = mountedChildren.get(key)
      if (!child || child._fn !== node.type) {
        child?.unmount?.()
        child = mount(node.type, node.props || {})
        child._fn = node.type
        mountedChildren.set(key, child)
      } else {
        child.rerender(node.props || {})
      }
      return expandTree(child.tree, mountedChildren, key)
    }
    return {
      ...node,
      children: (node.children || []).map((c, i) => expandTree(c, mountedChildren, `${keyPrefix}.${i}`)),
    }
  }

  return { react, mount, expandTree, instances }
}

const flushMicrotasks = async (rounds = 6) => {
  for (let i = 0; i < rounds; i++) await Promise.resolve()
}

// ============================================================================
// Audit #2 (src/management-ui.js): Sandbox toggle fetches revision, sends
// { updates, revision, confirm: true } to config/saveSettings, and notifies
// AFTER await go('sandbox').
// ============================================================================
test('Audit #2: management-ui sandbox toggle fetches config/settings revision, saves { updates, revision, confirm: true }, and notifies after go("sandbox")', async t => {
  const env = createFakeDomEnv({ confirm: () => true })
  t.after(env.cleanup)

  env.load('i18n.js')
  env.load('icode-bridge-client.js')
  env.load('panel.js')
  env.load('views.js')
  env.load('config-ui.js')

  const timeline = []
  const origNotify = env.window.dshIcode.panel.notify
  env.window.dshIcode.panel.notify = msg => {
    timeline.push({ step: 'notify', msg })
    return origNotify(msg)
  }
  env.load('management-ui.js')

  const i18n = env.sandbox.__DSH_ICODE_I18N__
  const runScenario = async ({ enabledNext }) => {
    timeline.length = 0
    const rpcCalls = []
    const root = env.document.createElement('div')
    env.document.body.append(root)

    const ctx = {
      name: 'sandbox',
      sessionId: 'sess-sb-2',
      live: () => true,
      tick: () => {},
      show: (...nodes) => root.replaceChildren(...nodes.flat(Infinity).filter(n => n != null && n !== false)),
      go: async page => {
        timeline.push({ step: 'go:start', page })
        await Promise.resolve()
        await Promise.resolve()
        timeline.push({ step: 'go:end', page })
      },
      call: async (method, args = {}) => {
        rpcCalls.push({ method, args })
        timeline.push({ step: 'rpc:' + method, args })
        if (method === 'manage/run' && args.op === 'status') {
          return {
            selected_backend: 'process',
            selected_enabled: enabledNext,
            enabled_at_next_start: enabledNext,
            active_in_this_process: false,
            backends: { process: { supported: true, mechanism: 'landlock' }, jiuwenbox: { supported: false } },
            events: [],
          }
        }
        if (method === 'manage/run' && args.op === 'grants') return []
        if (method === 'manage/jobs') return []
        if (method === 'backend/info') return { sandbox: { state: 'inactive', requested: false, mechanism: '', reasons: [] } }
        if (method === 'config/settings') return { revision: 'rev-sandbox-42' }
        if (method === 'config/saveSettings') return { written: Object.keys(args.updates || {}), removed: [] }
        if (method === 'bridge/restartWorker') return { sandbox: { state: 'active' } }
        return {}
      },
    }

    await env.window.dshIcode.panel.pages.sandbox(ctx)
    const targetLabel = enabledNext ? i18n.t('k1789') : i18n.t('k1790')
    const btn = root.querySelectorAll('button').find(b => b.textContent.trim() === targetLabel)
    assert.ok(btn, `expected sandbox toggle button "${targetLabel}"`)

    btn.click()
    await flushMicrotasks(12)

    const idxSettings = timeline.findIndex(e => e.step === 'rpc:config/settings')
    const idxSave = timeline.findIndex(e => e.step === 'rpc:config/saveSettings')
    const idxGoEnd = timeline.findIndex(e => e.step === 'go:end' && e.page === 'sandbox')
    const idxNotify = timeline.findIndex(e => e.step === 'notify')

    assert.ok(idxSettings >= 0, 'sandbox toggle must fetch config/settings for revision')
    assert.ok(idxSave > idxSettings, 'config/saveSettings must run after config/settings')
    assert.ok(idxGoEnd > idxSave, 'go("sandbox") must run after config/saveSettings')
    assert.ok(idxNotify > idxGoEnd, `notify() must run AFTER await go("sandbox") (timeline: ${JSON.stringify(timeline.map(x => x.step))})`)

    const saveCall = rpcCalls.find(c => c.method === 'config/saveSettings')
    assert.equal(saveCall.args.revision, 'rev-sandbox-42')
    assert.equal(saveCall.args.confirm, true)
    assert.equal(saveCall.args.values, undefined, 'must not send legacy { values } payload')
    assert.equal(saveCall.args.scope, undefined, 'must not send legacy { scope } payload')
    assert.equal(saveCall.args.updates['sandbox.enabled'], !enabledNext)
    if (!enabledNext) {
      assert.equal(saveCall.args.updates['sandbox.backend'], 'process')
      assert.equal(saveCall.args.updates['sandbox.files.enabled'], true)
    } else {
      assert.equal(saveCall.args.updates['sandbox.files.enabled'], false)
    }

    // Also verify restartBackend notifies AFTER await go('sandbox').
    timeline.length = 0
    const restartBtn = root.querySelectorAll('button').find(b =>
      b.textContent.trim() === i18n.t('k1791') || b.textContent.trim() === i18n.t('k1792'))
    assert.ok(restartBtn, 'expected restart backend button')
    restartBtn.click()
    await flushMicrotasks(12)
    const restartGoEnd = timeline.findIndex(e => e.step === 'go:end' && e.page === 'sandbox')
    const restartNotify = timeline.findIndex(e => e.step === 'notify')
    assert.ok(restartGoEnd >= 0 && restartNotify > restartGoEnd, 'restartBackend must notify() after await go("sandbox")')
  }

  await runScenario({ enabledNext: false })
  await runScenario({ enabledNext: true })
})

// ============================================================================
// Audit #6 (CustomSelectController in src/panel.js + src/panel.css)
// ============================================================================
test('Audit #6: CustomSelectController sets data-highlighted + ARIA links, guards hidden/detached open(), cleans up on show/dispose/detach, ignores IME composing, and avoids label close-reopen', async t => {
  const env = createFakeDomEnv({ manualTimers: true })
  t.after(env.cleanup)

  env.load('i18n.js')
  env.load('icode-bridge-client.js')
  env.load('panel.js')

  const { select, field, pages, open, close, bind } = env.window.dshIcode.panel
  bind({
    layout: { selectPanel() {}, panelInfo: { getSnapshot: () => ({ activePanelId: null }) } },
    active: () => 'sess-6',
    service: () => undefined,
  })

  // Confirm panel.css styles [data-highlighted="true"]
  const panelCss = readSrc('panel.css')
  assert.match(panelCss, /\.di-select-option\[data-highlighted="true"\]/)

  // 1. Highlight attribute + aria-controls / aria-activedescendant
  const sel = select([['a', 'Alpha'], ['b', 'Beta'], ['c', 'Gamma']], 'a')
  env.document.body.append(sel)
  const trigger = sel.querySelector('.di-select-trigger')
  assert.ok(trigger.getAttribute('aria-controls'), 'trigger must declare aria-controls')

  const baseWinListeners = env.window.listenerCount()
  const baseDocListeners = env.document.listenerCount()

  trigger.click()
  const menu = env.document.querySelector('.di-select-menu')
  assert.ok(menu, 'menu must open on trigger click')
  assert.equal(trigger.getAttribute('aria-controls'), menu.id, 'aria-controls must match listbox id')

  const opts = menu.querySelectorAll('.di-select-option')
  assert.equal(opts.length, 3)
  assert.equal(opts[0].getAttribute('data-highlighted'), 'true')
  assert.equal(opts[1].getAttribute('data-highlighted'), null)
  assert.equal(trigger.getAttribute('aria-activedescendant'), opts[0].id)

  // ArrowDown moves highlight & aria-activedescendant
  env.document.dispatchEvent(new FakeEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
  assert.equal(opts[0].getAttribute('data-highlighted'), null)
  assert.equal(opts[1].getAttribute('data-highlighted'), 'true')
  assert.equal(trigger.getAttribute('aria-activedescendant'), opts[1].id)

  // 2. ev.isComposing and keyCode=229 are ignored while open
  env.document.dispatchEvent(new FakeEvent('keydown', { key: 'ArrowDown', isComposing: true, bubbles: true, cancelable: true }))
  env.document.dispatchEvent(new FakeEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true }))
  env.document.dispatchEvent(new FakeEvent('keydown', { key: 'Escape', keyCode: 229, bubbles: true, cancelable: true }))
  assert.equal(env.document.querySelectorAll('.di-select-menu').length, 1, 'IME composing keys must not close open menu')
  assert.equal(opts[1].getAttribute('data-highlighted'), 'true', 'IME composing ArrowDown must not move highlight')

  // Escape closes and clears aria-activedescendant + restores listeners
  env.document.dispatchEvent(new FakeEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  assert.equal(env.document.querySelectorAll('.di-select-menu').length, 0)
  assert.equal(trigger.getAttribute('aria-expanded'), 'false')
  assert.equal(trigger.getAttribute('aria-activedescendant'), null)
  assert.equal(env.window.listenerCount(), baseWinListeners)
  assert.equal(env.document.listenerCount(), baseDocListeners)

  // IME composing ignored while closed on trigger
  trigger.dispatchEvent(new FakeEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true }))
  trigger.dispatchEvent(new FakeEvent('keydown', { key: 'ArrowDown', keyCode: 229, bubbles: true, cancelable: true }))
  assert.equal(env.document.querySelectorAll('.di-select-menu').length, 0, 'IME composing keydown must not open closed select')
  sel.remove()

  // 3. open() aborts without attaching global listeners if trigger is hidden or detached
  const hiddenSel = select([['x', 'X'], ['y', 'Y']], 'x')
  env.document.body.append(hiddenSel)
  const hiddenTrigger = hiddenSel.querySelector('.di-select-trigger')
  hiddenTrigger._visible = false // getClientRects() => [] -> place() closes it immediately
  hiddenTrigger.click()
  assert.equal(env.document.querySelectorAll('.di-select-menu').length, 0)
  assert.equal(hiddenTrigger.getAttribute('aria-expanded'), 'false')
  assert.equal(env.window.listenerCount(), baseWinListeners, 'hidden trigger open() must not leak window listeners')
  assert.equal(env.document.listenerCount(), baseDocListeners, 'hidden trigger open() must not leak document listeners')
  hiddenSel.remove()

  const detachedSel = select([['x', 'X']], 'x')
  detachedSel.querySelector('.di-select-trigger').click()
  assert.equal(env.document.querySelectorAll('.di-select-menu').length, 0)
  assert.equal(env.window.listenerCount(), baseWinListeners, 'detached trigger open() must not leak window listeners')
  assert.equal(env.document.listenerCount(), baseDocListeners, 'detached trigger open() must not leak document listeners')

  // 4. <label class="di-field"> click closes open select instead of close-and-reopen
  const fieldSel = select([['m1', 'Manual'], ['m2', 'Auto']], 'm1')
  const fieldNode = field('Mode', fieldSel)
  env.document.body.append(fieldNode)
  const fieldTrigger = fieldSel.querySelector('.di-select-trigger')
  const labelCaption = fieldNode.querySelector('span')

  fieldTrigger.click()
  assert.equal(env.document.querySelectorAll('.di-select-menu').length, 1)

  // Real browser sequence on clicking <label> text: pointerdown -> pointerup -> click (which forwards to control)
  labelCaption.dispatchEvent(new FakeEvent('pointerdown', { bubbles: true, cancelable: true }))
  labelCaption.dispatchEvent(new FakeEvent('pointerup', { bubbles: true, cancelable: true }))
  labelCaption.click()
  assert.equal(env.document.querySelectorAll('.di-select-menu').length, 0, 'clicking <label class="di-field"> must close without reopening')
  assert.equal(fieldTrigger.getAttribute('aria-expanded'), 'false')
  env.flushTimers()
  fieldNode.remove()

  // 5. show() re-render, dispose()/close(), and detached trigger clean up portal menus & global listeners
  const panelBaseWin = env.window.listenerCount()
  const panelBaseDoc = env.document.listenerCount()
  let pageShow = null
  pages.__auditSelect = async ({ show }) => {
    pageShow = show
    const s1 = select([['1', 'One'], ['2', 'Two']], '1')
    show(s1)
  }
  await open('__auditSelect', { sessionId: 'sess-6' })
  const panelSel1 = env.document.querySelector('[data-icode-view="__auditSelect"] .di-select-trigger')
  panelSel1.click()
  assert.equal(env.document.querySelectorAll('.di-select-menu').length, 1)
  assert.ok(env.window.listenerCount() > panelBaseWin)
  assert.ok(env.document.listenerCount() > panelBaseDoc)

  // Calling show() replaces the DOM and must clean up open portal menu + listeners
  const s2 = select([['3', 'Three'], ['4', 'Four']], '3')
  pageShow(s2)
  assert.equal(env.document.querySelectorAll('.di-select-menu').length, 0, 'show() must close open portal menus')
  assert.equal(env.window.listenerCount(), panelBaseWin, 'show() must remove global window listeners')
  assert.equal(env.document.listenerCount(), panelBaseDoc, 'show() must remove global document listeners')

  // Opening s2 then calling close() (dispose) must also clean up portal menus & listeners
  s2.querySelector('.di-select-trigger').click()
  assert.equal(env.document.querySelectorAll('.di-select-menu').length, 1)
  close()
  assert.equal(env.document.querySelectorAll('.di-select-menu').length, 0, 'dispose/close() must close open portal menus')
  assert.equal(env.window.listenerCount(), panelBaseWin, 'dispose/close() must remove global window listeners')
  assert.equal(env.document.listenerCount(), panelBaseDoc, 'dispose/close() must remove global document listeners')

  // Detaching an open standalone select cleans up on subsequent keydown/resize
  const orphan = select([['o1', 'Orphan 1'], ['o2', 'Orphan 2']], 'o1')
  env.document.body.append(orphan)
  orphan.querySelector('.di-select-trigger').click()
  assert.equal(env.document.querySelectorAll('.di-select-menu').length, 1)
  orphan.remove()
  env.document.dispatchEvent(new FakeEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
  assert.equal(env.document.querySelectorAll('.di-select-menu').length, 0, 'detached trigger must close portal menu on keydown')
  assert.equal(env.window.listenerCount(), panelBaseWin)
  assert.equal(env.document.listenerCount(), panelBaseDoc)
})

// ============================================================================
// Audit #7 (src/config-ui.js & src/reports-ui.js): Lazy i18n on locale switch
// & Basic group action buttons remain visible in model editor.
// ============================================================================
test('Audit #7: config-ui and reports-ui resolve labels lazily on locale switch and keep Discover models / Check connection visible', async t => {
  const env = createFakeDomEnv({ language: 'zh-CN' })
  t.after(env.cleanup)

  env.load('i18n.js')
  env.load('icode-bridge-client.js')
  env.load('panel.js')
  env.load('views.js')
  env.load('config-ui.js')
  env.load('reports-ui.js')

  const i18n = env.sandbox.__DSH_ICODE_I18N__
  assert.equal(i18n.active, 'zh', 'modules load initially in zh locale')

  const { pages } = env.window.dshIcode.panel
  const renderModelEditor = async () => {
    const root = env.document.createElement('div')
    env.document.body.append(root)
    await pages.models({
      sessionId: 'sess-7',
      edit: 'm1',
      live: () => true,
      go: async () => {},
      run: async () => {},
      show: (...nodes) => root.replaceChildren(...nodes.flat(Infinity).filter(n => n != null && n !== false)),
      call: async method => {
        if (method === 'config/profiles') {
          return {
            model: 'm1',
            defaultModel: 'm1',
            models: [{ key: 'm1', name: 'M1', model: 'deepseek-chat', provider: 'openai' }],
            agents: [],
            providers: ['openai'],
            styles: ['openai'],
            thinking: ['auto'],
          }
        }
        if (method === 'config/editor') {
          return {
            key: 'm1',
            revision: 'r1',
            marker: '***',
            data: {
              id: 'm1', name: 'M1', provider: 'openai', api_style: 'openai',
              base_url: 'https://example.test', api_key: '***', model_id: 'deepseek-chat',
              max_context_tokens: 64000, max_output_tokens: 8192,
              stream: true, vision: false, stream_requires_finish_reason: false,
              auto_interleaved_thinking: false, thinking_block_binding: 'auto',
              http_connect_timeout: 10, http_read_timeout: 60, http_max_retries: 2,
              verify_ssl: true, bypass_proxy: false, http_headers: '', chat_options: '{}',
            },
          }
        }
        return {}
      },
    })
    return root
  }

  // Switch locale to EN *after* modules have already loaded in ZH
  i18n.setActive('en')
  const enRoot = await renderModelEditor()
  const enHeadings = enRoot.querySelectorAll('h3').map(h => h.textContent.trim())
  const enButtons = enRoot.querySelectorAll('button').map(b => b.textContent.trim())
  assert.ok(enHeadings.includes(i18n.EN.k0293), `Basic heading must update lazily to English "${i18n.EN.k0293}", got ${JSON.stringify(enHeadings)}`)
  assert.ok(!enHeadings.includes(i18n.ZH.k0293), 'must not retain frozen Chinese Basic heading')
  assert.ok(enButtons.includes(i18n.EN.k0324), `Discover models button "${i18n.EN.k0324}" must remain visible after switching to EN`)
  assert.ok(enButtons.includes(i18n.EN.k0323), `Check connection button "${i18n.EN.k0323}" must remain visible after switching to EN`)

  // Switch back to ZH and confirm both buttons + heading update back cleanly
  i18n.setActive('zh')
  const zhRoot = await renderModelEditor()
  const zhHeadings = zhRoot.querySelectorAll('h3').map(h => h.textContent.trim())
  const zhButtons = zhRoot.querySelectorAll('button').map(b => b.textContent.trim())
  assert.ok(zhHeadings.includes(i18n.ZH.k0293))
  assert.ok(zhButtons.includes(i18n.ZH.k0324))
  assert.ok(zhButtons.includes(i18n.ZH.k0323))

  // Check agent editor approval.default select uses lazy ruleChoices in EN
  i18n.setActive('en')
  const agentRoot = env.document.createElement('div')
  env.document.body.append(agentRoot)
  await pages.agents({
    sessionId: 'sess-7',
    edit: 'Code',
    section: 'tools',
    live: () => true,
    go: async () => {},
    run: async () => {},
    show: (...nodes) => agentRoot.replaceChildren(...nodes.flat(Infinity).filter(n => n != null && n !== false)),
    call: async method => {
      if (method === 'config/profiles') {
        return { agent: 'Code', defaultAgent: 'Code', agents: [{ key: 'Code', name: 'Code', tools: [], mcp: [] }], models: [], toolPacks: ['shell'], childLimit: 4 }
      }
      if (method === 'config/editor') {
        return {
          key: 'Code',
          builtin: false,
          revision: 'r1',
          marker: '***',
          data: {
            id: 'Code', name: 'Code', display_name: 'Code', description: '', sub_agent_only: false,
            model: { profile_id: '' }, metadata: {}, instructions: '',
            tools: { builtins: ['shell'], mcp: [], shell_filter: null, web_search: null, web_fetch: null },
            approval: { default: 'require', user_can_override: true, overrides: {} },
            extensions: [], sub_agents: { max_total_concurrency: 2, agents: [] },
            skills: { auto_load_user_agents_skills: true, auto_load_cwd_agents_skills: true, script_timeout: 30, script_extensions: [], paths: [], inline: [] },
            memory: { files: [], folders: [] },
            compaction: { last_words_max_output_tokens: 1000, phase4_side_call_token_budget: 1000, last_words_template: '' },
          },
        }
      }
      return {}
    },
  })
  const ruleSelect = agentRoot.querySelectorAll('.di-select').find(s => s.options?.some(o => o.value === 'require'))
  assert.ok(ruleSelect, 'expected approval.default rule select in agent tools tab')
  const ruleLabels = Array.from(ruleSelect.options, o => o.label)
  assert.deepEqual(ruleLabels, [i18n.EN.k0355, i18n.EN.k0356, i18n.EN.k0357])

  // Check reports-ui.js lazy pretty event labels in pages.debug
  const renderDebug = async () => {
    const root = env.document.createElement('div')
    env.document.body.append(root)
    await pages.debug({
      live: () => true,
      onActivity: () => {},
      session: async () => ({
        events: [{ sequence: 1, kind: 'SessionReady', time: Date.now() }],
      }),
      show: (...nodes) => root.replaceChildren(...nodes.flat(Infinity).filter(n => n != null && n !== false)),
    })
    return root.textContent
  }

  i18n.setActive('en')
  const debugEn = await renderDebug()
  assert.ok(debugEn.includes(i18n.EN.k0683), `debug panel must display English pretty label "${i18n.EN.k0683}", got: ${debugEn}`)
  assert.ok(!debugEn.includes(i18n.ZH.k0683), 'debug panel must not stay frozen in Chinese after switching to EN')

  i18n.setActive('zh')
  const debugZh = await renderDebug()
  assert.ok(debugZh.includes(i18n.ZH.k0683), `debug panel must display Chinese pretty label "${i18n.ZH.k0683}"`)
})

// ============================================================================
// Audit #11 (src/views.js & src/config-ui.js): bridge/setMode & bridge/setAgent
// instead of legacy session/approval & session/agent; pages.models is pure model
// config management without a session-switch button.
// ============================================================================
test('Audit #11: approval and agent selectors call bridge/setMode and bridge/setAgent; pages.models is pure config management', async t => {
  const env = createFakeDomEnv({ confirm: () => true })
  t.after(env.cleanup)

  env.load('i18n.js')
  env.load('icode-bridge-client.js')
  env.load('panel.js')
  env.load('views.js')
  env.load('config-ui.js')

  const i18n = env.sandbox.__DSH_ICODE_I18N__
  const { pages } = env.window.dshIcode.panel
  const calls = []

  const makeCtx = (overrides = {}) => {
    const root = env.document.createElement('div')
    env.document.body.append(root)
    return {
      root,
      ctx: {
        sessionId: overrides.sessionId !== undefined ? overrides.sessionId : 'sess-11',
        args: '',
        live: () => true,
        refresh: async () => {},
        go: async () => {},
        run: async () => {},
        show: (...nodes) => root.replaceChildren(...nodes.flat(Infinity).filter(n => n != null && n !== false)),
        call: async (method, args = {}) => {
          calls.push({ method, args })
          if (overrides.onCall) return overrides.onCall(method, args)
          return {}
        },
        session: async (key, args = {}) => {
          calls.push({ method: 'session/' + key, args })
          if (overrides.onSession) return overrides.onSession(key, args)
          return {}
        },
      },
    }
  }

  // 1. Approval mode selector -> bridge/setMode
  {
    const { root, ctx } = makeCtx({
      onSession: key => (key === 'monitor' ? { mode: 'manual', gitWrites: false } : {}),
      onCall: method => (method === 'icode/defaultApproval' ? { newChat: 'manual', configured: 'manual' } : {}),
    })
    await pages.approval(ctx)
    const autoBtn = root.querySelectorAll('button.di-choice').find(b => b.textContent.includes(i18n.t('k0799')))
    assert.ok(autoBtn, 'expected auto approval choice button')
    autoBtn.click()
    await flushMicrotasks(8)
    assert.ok(calls.some(c => c.method === 'bridge/setMode' && c.args.mode === 'auto' && c.args.sessionId === 'sess-11'))
    assert.equal(calls.some(c => c.method === 'session/approval'), false, 'must not call legacy session/approval')
  }

  // 2. Agent selector -> bridge/setAgent
  calls.length = 0
  {
    const { root, ctx } = makeCtx({
      onCall: method => (method === 'config/profiles' ? {
        agent: 'Code',
        defaultAgent: 'Code',
        agents: [
          { key: 'Code', name: 'Code', tools: [], mcp: [] },
          { key: 'Plan', name: 'Plan', tools: [], mcp: [] },
        ],
        models: [],
      } : {}),
    })
    await pages.agents(ctx)
    const useBtn = root.querySelectorAll('button').find(b => b.textContent.trim() === i18n.t('k0446'))
    assert.ok(useBtn, 'expected select agent button')
    useBtn.click()
    await flushMicrotasks(8)
    assert.ok(calls.some(c => c.method === 'bridge/setAgent' && c.args.agent === 'Plan' && c.args.sessionId === 'sess-11'))
    assert.equal(calls.some(c => c.method === 'session/agent'), false, 'must not call legacy session/agent')
  }

  // 3. Model config page -> pure profile management (no session-switch "Use" / "Save and use" buttons, shows DSH model picker hint)
  calls.length = 0
  {
    const profilePayload = {
      model: 'm1',
      defaultModel: 'm1',
      models: [
        { key: 'm1', name: 'Model 1', model: 'm1' },
        { key: 'm2', name: 'Model 2', model: 'm2' },
      ],
      agents: [],
      providers: ['openai'],
      styles: ['openai'],
      thinking: ['none'],
    }
    const { root, ctx } = makeCtx({
      sessionId: '',
      onCall: method => {
        if (method === 'config/profiles') return profilePayload
        if (method === 'config/editor') {
          return {
            key: 'm2',
            revision: 1,
            marker: '__KEEP__',
            builtin: false,
            data: {
              id: 'm2', name: 'Model 2', provider: 'openai', api_style: 'openai',
              base_url: 'https://example.com', api_key: '__KEEP__', model_id: 'm2',
              max_context_tokens: 128000, max_output_tokens: 8192,
              stream: true, vision: false, stream_requires_finish_reason: false,
              auto_interleaved_thinking: false, thinking_block_binding: 'none',
              http_connect_timeout: 10, http_read_timeout: 60, http_max_retries: 2,
              verify_ssl: true, bypass_proxy: false, http_headers: '__KEEP__', chat_options: '{}',
            },
          }
        }
        return {}
      },
    })
    await pages.models(ctx)
    assert.ok(root.textContent.includes(i18n.t('k1801')), 'models list must show DSH model picker guidance hint')
    const useBtn = root.querySelectorAll('button').find(b => b.textContent.trim() === i18n.t('k0446'))
    assert.equal(useBtn, undefined, 'models list must not render a per-card session-switch "Use" button')
    const editBtn = root.querySelectorAll('button').find(b => b.textContent.trim() === i18n.t('k0447') || b.getAttribute('aria-label') === i18n.t('k0447'))
    assert.ok(editBtn, 'models list must keep Edit action')

    // Model editor must also omit "Save and use" (k0438) while keeping "Save" (k0437)
    await pages.models({ ...ctx, edit: 'm2' })
    const saveAndUseBtn = root.querySelectorAll('button').find(b => b.textContent.trim() === i18n.t('k0438'))
    assert.equal(saveAndUseBtn, undefined, 'model editor must not render "Save and use" button')
    const saveBtn = root.querySelectorAll('button').find(b => b.textContent.trim() === i18n.t('k0437'))
    assert.ok(saveBtn, 'model editor must keep Save button')
    assert.equal(calls.some(c => c.method === 'bridge/setModel'), false, 'models page must not call bridge/setModel')
    assert.equal(calls.some(c => c.method === 'session/selectModel'), false, 'must not call legacy session/selectModel')
  }
})

// ============================================================================
// Audit #13 (src/support-ui.js & src/panel.css): sandbox_denied SSE payload
// without `popup` renders notice, and diff .di-plus/.di-minus specificity wins
// over .di-code-row transparent background.
// ============================================================================
test('Audit #13: sandbox_denied SSE payload renders notification without popup field and panel.css diff row tint specificity beats transparent', async t => {
  const env = createFakeDomEnv({ manualTimers: true })
  t.after(env.cleanup)

  env.load('i18n.js')
  env.load('icode-bridge-client.js')
  env.load('panel.js')
  env.load('views.js')
  env.load('support-ui.js')

  const opened = []
  env.window.dshIcode.panel.open = async (page, opts) => { opened.push({ page, opts }) }

  const payload = {
    type: 'sandbox_denied',
    level: 'warning',
    title: 'iCode 沙箱拦截',
    message: 'bash · write: /etc/passwd',
    page: 'sandbox',
    sessionId: 'sess-13',
  }
  assert.equal('popup' in payload, false)

  env.window.dshIcode.panel.alert(payload)

  const notices = env.document.querySelectorAll('.di-notice')
  assert.equal(notices.length, 1, 'sandbox_denied without popup must render a .di-notice instead of being silently dropped')
  assert.equal(notices[0].getAttribute('data-level'), 'warning')
  assert.ok(notices[0].textContent.includes('iCode 沙箱拦截'), 'notice must render payload title')
  assert.ok(notices[0].textContent.includes('bash · write: /etc/passwd'), 'notice must render payload message')

  const i18n = env.sandbox.__DSH_ICODE_I18N__
  const viewBtn = notices[0].querySelectorAll('button').find(b => b.textContent.trim() === i18n.t('k1131'))
  assert.ok(viewBtn, 'sandbox_denied notice with page="sandbox" should include view action button')
  viewBtn.click()
  await flushMicrotasks(4)
  assert.equal(opened.length, 1)
  assert.equal(opened[0].page, 'sandbox')
  assert.equal(opened[0].opts.sessionId, 'sess-13')

  // CSS specificity verification on src/panel.css
  const css = readSrc('panel.css').replace(/\/\*[\s\S]*?\*\//g, '')
  const rules = []
  const ruleRe = /([^{}@]+)\{([^{}]+)\}/g
  let m
  let order = 0
  while ((m = ruleRe.exec(css)) !== null) {
    const body = m[2]
    for (const sel of splitTopLevel(m[1], ',')) {
      if (sel) rules.push({ selector: sel.trim(), body, order: order++ })
    }
  }
  const specificity = sel => {
    const cleaned = sel.replace(/:where\([^)]*\)/g, '')
    const ids = (cleaned.match(/#[a-zA-Z0-9_-]+/g) || []).length
    const classes = (cleaned.match(/\.[a-zA-Z0-9_-]+|\[[^\]]+\]|:(?!not\(|is\(|where\(|:)[a-zA-Z0-9_-]+/g) || []).length
    const tags = (cleaned.replace(/#[a-zA-Z0-9_-]+|\.[a-zA-Z0-9_-]+|\[[^\]]+\]|::?[a-zA-Z0-9_-]+(\([^)]*\))?/g, ' ').match(/\b[a-zA-Z][a-zA-Z0-9-]*\b/g) || []).length
    return [ids, classes, tags]
  }
  const cmpSpec = (a, b) => (a[0] - b[0]) || (a[1] - b[1]) || (a[2] - b[2])

  const rowRule = rules.find(r => r.selector === '.di-panel .di-patch .di-code-row')
  const plusRule = rules.find(r => r.selector === '.di-panel .di-patch .di-code-row.di-plus')
  const minusRule = rules.find(r => r.selector === '.di-panel .di-patch .di-code-row.di-minus')

  assert.ok(rowRule, 'expected .di-panel .di-patch .di-code-row rule')
  assert.ok(plusRule, 'expected .di-panel .di-patch .di-code-row.di-plus rule')
  assert.ok(minusRule, 'expected .di-panel .di-patch .di-code-row.di-minus rule')
  assert.ok(cmpSpec(specificity(plusRule.selector), specificity(rowRule.selector)) >= 0, '.di-plus selector specificity must be >= .di-code-row')
  assert.ok(cmpSpec(specificity(minusRule.selector), specificity(rowRule.selector)) >= 0, '.di-minus selector specificity must be >= .di-code-row')
  assert.match(plusRule.body, /background\s*:[^;]*--dsw-alias-file-diff-added-bg/)
  assert.match(minusRule.body, /background\s*:[^;]*--dsw-alias-file-diff-deleted-bg/)
  assert.doesNotMatch(plusRule.body, /background\s*:\s*transparent/)
  assert.doesNotMatch(minusRule.body, /background\s*:\s*transparent/)
})

// ============================================================================
// Audit #14a (src/icode-bridge-client.js): SSE backoff on bare 200 & stale
// running/flows/pending cleanup on restart & reconnect.
// ============================================================================
test('Audit #14a: IcodeBridgeClient SSE does not reset backoff on bare 200 and clears stale running/flows/pending on restart & reconnect', async t => {
  const encoder = new TextEncoder()
  let streamIndex = 0
  const openStreams = []

  const transport = Object.freeze({
    async fetch(input) {
      const url = String(input)
      if (!url.includes('/icode/events')) return new Response('not found', { status: 404 })
      const idx = streamIndex++
      // First 3 connections: bare 200 immediately closing with zero real frames
      if (idx < 3) {
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode(': keepalive\n\n'))
            controller.close()
          },
        })
        return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
      }
      // Subsequent connections: controllable open stream so we can push real frames
      let ctrl
      const stream = new ReadableStream({ start(c) { ctrl = c } })
      openStreams.push(ctrl)
      return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
    },
  })

  const env = createFakeDomEnv({ manualTimers: true, transport })
  t.after(env.cleanup)

  env.load('i18n.js')
  env.load('icode-bridge-client.js')

  const api = env.window.dshIcode
  const bridgeEvents = []
  env.window.addEventListener('icode:bridge-state', ev => bridgeEvents.push(ev.detail))

  const disconnect = api.connectEvents()
  t.after(disconnect)

  // Attempt 1 -> bare 200 closes immediately -> reconnect scheduled at 1000ms
  await flushMicrotasks(12)
  const r1 = env.timers.filter(tm => tm.active && tm.delay >= 1000).at(-1)
  assert.ok(r1, 'expected first reconnect timer')

  // Fire reconnect 1 -> attempt 2 bare 200 closes -> backoff must grow (2000ms > 1000ms)
  env.flushTimers(tm => tm.id === r1.id)
  await flushMicrotasks(12)
  const r2 = env.timers.filter(tm => tm.active && tm.delay >= 1000).at(-1)
  assert.ok(r2 && r2.delay > r1.delay, `backoff must grow after bare 200 close (got ${r1.delay} -> ${r2?.delay})`)

  // Fire reconnect 2 -> attempt 3 bare 200 closes -> backoff grows again (4000ms > 2000ms)
  env.flushTimers(tm => tm.id === r2.id)
  await flushMicrotasks(12)
  const r3 = env.timers.filter(tm => tm.active && tm.delay >= 1000).at(-1)
  assert.ok(r3 && r3.delay > r2.delay, `backoff must keep growing across bare 200 closes (got ${r2.delay} -> ${r3?.delay})`)

  // Seed stale running/flows/pending before reconnect 3 succeeds with a real frame
  api.running.add('s-stale')
  api.flows.set('wf-stale', { key: 'wf-stale', active: true, pending: true })
  api.pending.set('s-stale', 2)

  env.flushTimers(tm => tm.id === r3.id)
  await flushMicrotasks(12)
  assert.equal(openStreams.length, 1)

  // Real data frame confirms healthy reconnect and clears stale state + broadcasts { restarted: true }
  openStreams[0].enqueue(encoder.encode('data: {"type":"emit","event":"icode/buddy","args":[{"name":"Mochi"}]}\n\n'))
  await flushMicrotasks(12)
  assert.equal(api.running.size, 0, 'stale running must clear on SSE reconnect')
  assert.equal(api.flows.size, 0, 'stale flows must clear on SSE reconnect')
  assert.equal(api.pending.size, 0, 'stale pending must clear on SSE reconnect')
  assert.ok(bridgeEvents.some(d => d?.restarted === true), 'reconnect must emit icode:bridge-state { restarted: true }')

  // Seed state again via real SSE events, then emit worker restart { restarted: true }
  openStreams[0].enqueue(encoder.encode(
    'data: {"type":"emit","event":"api-session/status","args":["s-live",true]}\n\n' +
    'data: {"type":"emit","event":"icode/workflow","args":[{"key":"wf-live","active":true,"pending":true}]}\n\n' +
    'data: {"type":"emit","event":"icode/pending","args":["s-live",3]}\n\n',
  ))
  await flushMicrotasks(12)
  assert.equal(api.running.has('s-live'), true)
  assert.equal(api.flows.has('wf-live'), true)
  assert.equal(api.pending.get('s-live'), 3)

  openStreams[0].enqueue(encoder.encode('data: {"type":"emit","event":"icode/bridge-state","args":[{"restarted":true}]}\n\n'))
  await flushMicrotasks(12)
  assert.equal(api.running.size, 0, 'worker restart event must clear stale running')
  assert.equal(api.flows.size, 0, 'worker restart event must clear stale flows')
  assert.equal(api.pending.size, 0, 'worker restart event must clear stale pending')
  openStreams[0].close()
})

// ============================================================================
// Audit #14b & #14c (src/client.js): SessionEngineStore + useBridgeHeaderPolling
// ============================================================================
test('Audit #14b & #14c: SessionEngineStore retries transient errors & avoids no-op snapshot rerenders; useBridgeHeaderPolling handles restart, ignores unrelated sessions, clears running=false, and resets on session switch', async t => {
  const env = createFakeDomEnv({ manualTimers: true })
  t.after(env.cleanup)

  env.load('i18n.js')

  let sessionInfoAttempts = 0
  let failFlakyOnce = true
  const rpcLog = []
  let stateResponses = new Map()
  const deferredResponses = new Map()

  const listeners = []
  const api = {
    isIcode: true,
    running: new Set(),
    flows: new Map(),
    pending: new Map(),
    current: 'sess-stable',
    panel: { notify() {}, error() {}, status() {} },
    reportCapability() {},
    clearCapability() {},
    connectEvents: () => () => {},
    setSessionPresetResolver(fn) { api.isIcodeSession = fn },
    async request(method, args = {}) {
      rpcLog.push({ method, args })
      if (method === 'bridge/sessionInfo') {
        if (args.sessionId === 'sess-flaky') {
          sessionInfoAttempts++
          if (failFlakyOnce) {
            failFlakyOnce = false
            throw new Error('transient network failure')
          }
          return { sessionId: 'sess-flaky', engine: 'icode', isIcode: true, preset: 'icode' }
        }
        return { defaultEngine: 'dsh', sessions: [] }
      }
      if (method === 'bridge/state') {
        if (deferredResponses.has(args.sessionId)) return deferredResponses.get(args.sessionId)
        return stateResponses.get(args.sessionId) || { sessionId: args.sessionId, agent: 'Code', mode: 'manual' }
      }
      if (method === 'icode/picker') return { current: 'Code', items: [{ id: 'Code', name: 'Code' }] }
      if (method === 'session/header') return {}
      return {}
    },
  }

  let loadedMod = null
  env.window.dshIcode = api
  env.window.__ModuleLoader__ = { load: def => { loadedMod = def } }
  env.load('client.js')

  const mini = createMiniReact()
  const primitives = new Proxy({}, {
    get: (_, name) => name === 'then' ? undefined : (props => ({ type: 'primitive:' + String(name), props: props || {} })),
  })
  const mod = loadedMod.factory(name => {
    if (name === 'react') return mini.react
    if (name === '@deepseek-ai/dsh-client-ui-primitives/client') return primitives
    throw new Error('unexpected require ' + name)
  })

  let snapshot = {
    byId: {
      'sess-stable': { agentPreset: 'icode', title: 'v1' },
      'sess-A': { agentPreset: 'icode' },
      'sess-B': { agentPreset: 'icode' },
    },
  }
  let snapshotSubscriber = null
  let activeSelection = 'sess-stable'
  const sessionsSvc = {
    list: {
      getSnapshot: () => snapshot,
      subscribe: fn => { snapshotSubscriber = fn; return () => { snapshotSubscriber = null } },
    },
  }
  const uiWorkspaceSvc = {
    selection: {
      getSnapshot: () => ({ sessionId: activeSelection }),
      subscribe: () => () => {},
    },
  }
  const layoutSvc = {
    panelInfo: { getSnapshot: () => ({ activePanelId: null }), subscribe: () => () => {} },
  }

  const registeredSlots = new Map()
  const ctx = {
    slots: {
      inject(_name, cb) { cb(); return () => {} },
      register(opts, comp) { registeredSlots.set(opts.name + ':' + (opts.id || opts.key || ''), comp); return () => {} },
      entriesOfSlot: () => [],
    },
    remote: { $on: () => () => {} },
    locale: { register: () => () => {}, bind: () => k => k, getSnapshot: () => ({ active: 'zh' }), subscribe: () => () => {} },
    get: name => ({ sessions: sessionsSvc, uiWorkspace: uiWorkspaceSvc, layout: layoutSvc })[name],
    inject(deps, cb) {
      if (deps.includes('sessions')) {
        cb({ sessions: sessionsSvc, uiWorkspace: uiWorkspaceSvc, layout: layoutSvc, effect: fn => { fn() }, get: k => ctx.get(k) })
      }
    },
    effect(fn) { fn() },
    on: () => () => {},
  }
  mod.apply(ctx)
  await flushMicrotasks(10)

  // --- Audit #14b-1: Transient RPC error is NOT permanently cached ---
  assert.equal(api.isIcodeSession('sess-flaky'), false)
  await flushMicrotasks(10)
  assert.equal(sessionInfoAttempts, 1, 'first attempt rejected transiently')
  assert.equal(api.isIcodeSession('sess-flaky'), false, 'second call triggers retry instead of returning permanent error cache')
  await flushMicrotasks(10)
  assert.equal(sessionInfoAttempts, 2, 'transient RPC failure must be retried on subsequent resolution')
  assert.equal(api.isIcodeSession('sess-flaky'), true, 'resolved engine updates to icode once retry succeeds')

  // --- Audit #14b-2: syncFromSessionsSnapshot does NOT trigger no-op rerenders ---
  const HeroEngine = registeredSlots.get('conversation.hero.options:dsh-icode-hero-engine')
  const hero = mini.mount(HeroEngine, { sessionId: 'sess-stable' })
  await flushMicrotasks(10)
  hero.resetRenderCount()

  // Mutate unrelated metadata (title) with identical agentPreset -> zero rerenders!
  snapshot = { byId: { ...snapshot.byId, 'sess-stable': { agentPreset: 'icode', title: 'v2' } } }
  snapshotSubscriber?.()
  snapshotSubscriber?.()
  snapshotSubscriber?.()
  assert.equal(hero.renderCount, 0, 'no-op syncFromSessionsSnapshot must not trigger rerenders')

  // Real preset change DOES trigger rerender
  snapshot = { byId: { ...snapshot.byId, 'sess-stable': { agentPreset: 'standard', title: 'v3' } } }
  snapshotSubscriber?.()
  assert.ok(hero.renderCount >= 1, 'actual preset change in snapshot must trigger rerender')
  hero.unmount()

  // --- Audit #14c: useBridgeHeaderPolling ---
  const HeaderActions = registeredSlots.get('conversation.session.header.actions:dsh-icode-header')
  stateResponses.set('sess-A', {
    sessionId: 'sess-A',
    agent: 'Architect',
    agents: [{ id: 'Code', name: 'Code' }, { id: 'Architect', name: 'Architect' }],
    mode: 'auto',
    pendingCount: 3,
    running: true,
    branch: 'feat-a',
  })

  const mountedChildren = new Map()
  const headerMount = mini.mount(HeaderActions, { sessionId: 'sess-A' })
  let expanded = mini.expandTree(headerMount.tree, mountedChildren)
  await flushMicrotasks(12)
  expanded = mini.expandTree(headerMount.tree, mountedChildren)

  const headerText = () => JSON.stringify(mini.expandTree(headerMount.tree, mountedChildren))
  const i18n = env.sandbox.__DSH_ICODE_I18N__
  assert.match(headerText(), /Architect/)
  assert.match(headerText(), /"data-mode":"auto"/)
  assert.match(headerText(), /feat-a/)
  assert.match(headerText(), new RegExp(i18n.t('k0105') + '3'))

  // 1) Unrelated sessionId event is ignored (no RPC, no state mutation)
  rpcLog.length = 0
  env.window.dispatchEvent(new FakeEvent('icode:bridge-state', {
    detail: { sessionId: 'sess-OTHER', agent: 'WrongAgent', mode: 'bypass', pendingCount: 9, branch: 'wrong' },
  }))
  await flushMicrotasks(8)
  assert.equal(rpcLog.filter(c => c.method === 'bridge/state').length, 0, 'unrelated sessionId must not trigger readState RPC')
  assert.match(headerText(), /Architect/)
  assert.doesNotMatch(headerText(), /WrongAgent/)

  // 2) state.running === false clears running status
  env.window.dispatchEvent(new FakeEvent('icode:bridge-state', {
    detail: { sessionId: 'sess-A', running: false, pendingCount: 0 },
  }))
  await flushMicrotasks(8)
  assert.doesNotMatch(headerText(), new RegExp(i18n.t('k0094')), 'state.running === false must clear running status')

  // 3) { restarted: true } triggers readState() refresh
  stateResponses.set('sess-A', {
    sessionId: 'sess-A',
    agent: 'Code',
    agents: [{ id: 'Code', name: 'Code' }],
    mode: 'manual',
    pendingCount: 0,
    running: false,
    branch: 'after-restart',
  })
  rpcLog.length = 0
  env.window.dispatchEvent(new FakeEvent('icode:bridge-state', { detail: { restarted: true } }))
  await flushMicrotasks(12)
  assert.ok(rpcLog.some(c => c.method === 'bridge/state' && c.args.sessionId === 'sess-A'), '{ restarted: true } must call bridge/state')
  assert.match(headerText(), /after-restart/)
  assert.match(headerText(), /"data-mode":"manual"/)

  // 4) Switching sessionId immediately resets stale agents/mode/meta/status before new RPC completes
  env.window.dispatchEvent(new FakeEvent('icode:bridge-state', {
    detail: { sessionId: 'sess-A', agent: 'Architect', mode: 'bypass', branch: 'stale-a', running: true },
  }))
  await flushMicrotasks(8)
  assert.match(headerText(), /"data-mode":"bypass"/)
  assert.match(headerText(), /stale-a/)

  let resolveB
  deferredResponses.set('sess-B', new Promise(r => { resolveB = r }))
  headerMount.rerender({ sessionId: 'sess-B' })
  const textAfterSwitch = headerText()
  assert.doesNotMatch(textAfterSwitch, /Architect/, 'session switch must reset stale currentAgent')
  assert.doesNotMatch(textAfterSwitch, /"data-mode":"bypass"/, 'session switch must reset stale mode to manual')
  assert.match(textAfterSwitch, /"data-mode":"manual"/)
  assert.doesNotMatch(textAfterSwitch, /stale-a/, 'session switch must reset stale branch/meta')

  resolveB({ sessionId: 'sess-B', agent: 'Code', mode: 'manual', branch: 'feat-b' })
  await flushMicrotasks(10)
  for (const child of mountedChildren.values()) child.unmount()
  headerMount.unmount()
})

// ============================================================================
// Audit #14d (src/panel.js): notify() renders in top-layer .di-notice-stack
// and survives go() / close() / applyLanguage().
// ============================================================================
test('Audit #14d: panel.js notify() renders in top-layer .di-notice-stack and survives go(), close(), and applyLanguage()', async t => {
  const transport = Object.freeze({
    async fetch(_input, init) {
      const req = JSON.parse(init?.body || '{}')
      const value = req.method === 'config/settings' ? { revision: 'rev-lang' } : { ok: true }
      return new Response(JSON.stringify({ type: 'server-response', rpcId: req.rpcId, result: { ok: true, value } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    },
  })
  const env = createFakeDomEnv({ manualTimers: true, transport })
  t.after(env.cleanup)

  env.load('i18n.js')
  env.load('icode-bridge-client.js')
  env.load('panel.js')

  const { pages, open, close, notify, applyLanguage, bind } = env.window.dshIcode.panel
  let activeLocale = 'zh'
  const localeSvc = {
    getSnapshot: () => ({ active: activeLocale }),
    setLocale: id => {
      activeLocale = id
      env.sandbox.__DSH_ICODE_I18N__.setActive(id)
    },
  }
  bind({
    layout: { selectPanel() {}, panelInfo: { getSnapshot: () => ({ activePanelId: null }) } },
    active: () => 'sess-14d',
    service: key => (key === 'locale' ? localeSvc : undefined),
  })

  let pageGo = null
  pages.pageA = async ({ show, go }) => {
    pageGo = go
    show(env.window.dshIcode.panel.p('Page A'))
  }
  pages.pageB = async ({ show }) => {
    show(env.window.dshIcode.panel.p('Page B'))
  }

  await open('pageA', { sessionId: 'sess-14d' })
  const frameA = env.document.querySelector('[data-icode-view="pageA"]')
  assert.ok(frameA, 'modal dialog pageA should be mounted')

  notify('Survives everything')
  const stack = env.document.querySelector('.di-notice-stack')
  assert.ok(stack && stack.isConnected, '.di-notice-stack must be mounted in document.body')
  assert.equal(stack.getAttribute('popover'), 'manual', '.di-notice-stack must use top-layer popover="manual"')
  assert.equal(stack._popoverOpen, true, '.di-notice-stack must be promoted via showPopover()')

  const toast = stack.querySelector('.di-notice')
  assert.ok(toast && toast.textContent === 'Survives everything')
  assert.equal(frameA.contains(toast), false, 'toast must live in .di-notice-stack, NOT inside panel frame')

  // 1. Survives go()
  await pageGo('pageB')
  assert.equal(toast.isConnected, true, 'toast must survive go() navigation')
  assert.equal(stack.contains(toast), true)

  // 2. Survives close()
  close()
  assert.equal(toast.isConnected, true, 'toast must survive panel close()')
  assert.equal(stack.contains(toast), true)

  // 3. Survives applyLanguage()
  await open('pageA', { sessionId: 'sess-14d' })
  await applyLanguage('en')
  assert.equal(toast.isConnected, true, 'toast must survive applyLanguage()')
  assert.equal(stack.contains(toast), true)
})

// ============================================================================
// Audit #14e (src/sidebar.js): listens to icode:hide, icode:engine-changed,
// and icode:locale so stale todos clear on switch back to DSH.
// ============================================================================
test('Audit #14e: sidebar.js listens to icode:hide, icode:engine-changed, and icode:locale and clears stale todos on switch to DSH', async t => {
  const env = createFakeDomEnv({ manualTimers: true })
  t.after(env.cleanup)

  env.load('i18n.js')
  env.load('icode-bridge-client.js')
  env.load('panel.js')

  let isIcode = true
  env.window.dshIcode.isIcodeSession = sid => sid === 'sess-sb' && isIcode
  env.window.dshIcode.panel.request = async () => ({
    todos: [{ content: 'Audit frontend', status: 'in_progress', active_form: 'Auditing' }],
    paused: [{ id: 'child-1' }],
  })
  env.load('sidebar.js')

  const i18n = env.sandbox.__DSH_ICODE_I18N__
  const baseWinListeners = env.window.listenerCount()
  const store = env.window.dshIcode.sidebar.observe('sess-sb')
  let subCalls = 0
  const unsub = store.subscribe(() => { subCalls++ })

  // Initial debounced sync (80ms)
  env.flushTimers()
  await flushMicrotasks(8)
  assert.equal(store.getSnapshot().length, 2, 'should publish paused + todo rows on iCode session')
  assert.ok(store.getSnapshot()[0].text.includes(i18n.ZH.k1125))

  // 1. icode:locale refreshes localized paused label
  i18n.setActive('en') // dispatches icode:locale on window
  env.flushTimers()
  await flushMicrotasks(8)
  assert.ok(store.getSnapshot()[0].text.includes(i18n.EN.k1125), 'icode:locale must update sidebar labels')

  // 2. icode:engine-changed to dsh clears stale todos immediately
  const prevCalls = subCalls
  isIcode = false
  env.window.dispatchEvent(new FakeEvent('icode:engine-changed', { detail: { sessionId: 'sess-sb', engine: 'dsh' } }))
  assert.deepEqual([...store.getSnapshot()], [], 'switching engine to dsh via icode:engine-changed must clear stale todos')
  assert.ok(subCalls > prevCalls, 'subscribers must be notified when stale todos clear')

  // 3. Switching back to iCode repopulates, then icode:hide clears again
  isIcode = true
  env.window.dispatchEvent(new FakeEvent('icode:show'))
  env.flushTimers()
  await flushMicrotasks(8)
  assert.equal(store.getSnapshot().length, 2, 'todos must repopulate when returning to iCode')

  const beforeHide = subCalls
  isIcode = false
  env.window.dispatchEvent(new FakeEvent('icode:hide'))
  assert.deepEqual([...store.getSnapshot()], [], 'icode:hide must clear stale todos when no longer on iCode')
  assert.ok(subCalls > beforeHide)

  // 4. Unsubscribe removes all window listeners (including icode:hide, icode:engine-changed, icode:locale)
  unsub()
  assert.equal(env.window.listenerCount(), baseWinListeners, 'unsubscribe must clean up all sidebar window listeners')
})

// ============================================================================
// Audit #19 (src/buddy.js, src/client.js, src/style.css + all 4 CSS files)
// ============================================================================
test('Audit #19: buddy.js safely handles null event.detail; style.css defines tokenized .di-config-* styles; all 4 CSS files pass auditCssSkinHygiene with 0 issues', t => {
  const env = createFakeDomEnv({ manualTimers: true })
  t.after(env.cleanup)

  env.load('i18n.js')
  env.load('icode-bridge-client.js')
  env.load('panel.js')
  env.load('buddy.js')

  // Dispatching icode:buddy with null/undefined detail must not throw
  assert.doesNotThrow(() => {
    env.window.dispatchEvent(new FakeEvent('icode:buddy', { detail: null }))
    env.window.dispatchEvent(new FakeEvent('icode:buddy', { detail: undefined }))
    env.window.dispatchEvent(new FakeEvent('icode:buddy'))
    env.window.dispatchEvent(new FakeEvent('icode:buddy', { detail: { petted: true, petId: 'p-1' } }))
  })

  // Verify style.css includes tokenized .di-config-* layout rules matching ToolsConfigPage in client.js
  const clientSrc = readSrc('client.js')
  const styleCss = readSrc('style.css')
  const expectedConfigClasses = [
    'di-config-desc',
    'di-config-toggle',
    'di-config-field',
    'di-config-textarea',
    'di-config-actions',
    'di-config-message',
    'di-config-current',
  ]
  for (const cls of expectedConfigClasses) {
    assert.ok(clientSrc.includes(cls), `client.js should reference .${cls}`)
    assert.match(styleCss, new RegExp('\\.' + cls + '\\b'), `style.css must style .${cls}`)
  }
  assert.match(styleCss, /\.di-config-current\s*\{[^}]*--dsw-alias-/)
  assert.match(styleCss, /\.di-config-field\s*\{[^}]*--dsw-alias-/)

  // Run auditCssSkinHygiene across all 4 plugin CSS files
  const cssFiles = ['style.css', 'panel.css', 'settings.css', 'sidebar.css'].map(name => ({
    name,
    content: readSrc(name),
  }))
  const report = auditCssSkinHygiene(cssFiles)
  assert.equal(report.summary.filesChecked, 4)
  assert.deepEqual(report.issues, [], `CSS skin hygiene violations found:\n${report.issues.join('\n')}`)
  assert.equal(report.summary.bareCanvasCount, 0)
  assert.equal(report.summary.hardcodedAccentCount, 0)
  assert.equal(report.summary.nativeSelectAutoCount, 0)
  assert.ok(report.summary.dswTokenRefs >= 300, `expected tokenized CSS (>=300 --dsw-* refs), got ${report.summary.dswTokenRefs}`)
})

// ============================================================================
// P0-4 (BUG-5): pages.rollback passes fallbackLatest: true with messageId,
// and UndoTurn opens rollback with { sessionId, messageId, fallbackLatest: true }.
// ============================================================================
test('P0-4: pages.rollback passes fallbackLatest: true when messageId is provided', async t => {
  const env = createFakeDomEnv({ confirm: () => true })
  t.after(env.cleanup)

  env.load('i18n.js')
  env.load('icode-bridge-client.js')
  env.load('panel.js')
  env.load('views.js')

  const sessionCalls = []
  const root = env.document.createElement('div')
  env.document.body.append(root)

  const pages = env.window.dshIcode.panel.pages
  await pages.rollback({
    args: '',
    sessionId: 'sess-rb',
    messageId: 'dsh-msg-42',
    show: (...nodes) => root.replaceChildren(...nodes.flat(Infinity).filter(n => n != null && n !== false)),
    go: async () => {},
    session: async (action, payload = {}) => {
      sessionCalls.push({ action, payload })
      return {
        targets: [{ value: 1, prompt: 'Second turn' }, { value: 0, prompt: 'First turn' }],
        current: 2,
        target: 1,
        paths: [],
        files: [],
        copies: [],
        recovery: [],
        blocked: false,
        excluded: [],
        warnings: [],
        token: 'tok-rb-1',
      }
    },
  })

  assert.equal(sessionCalls.length, 1)
  assert.equal(sessionCalls[0].action, 'rollbackPlan')
  assert.deepEqual({ ...sessionCalls[0].payload }, { messageId: 'dsh-msg-42', fallbackLatest: true })
})

// ============================================================================
// P2-1: Header approval menu confirms before switching to bypass, cancels
// cleanly on false, and UndoTurn forwards fallbackLatest: true.
// ============================================================================
test('P2-1 & P0-4 client: header approval menu confirms before bypass (cancels cleanly on false) and UndoTurn passes fallbackLatest', async t => {
  const confirmCalls = []
  let confirmResult = false
  const env = createFakeDomEnv({
    manualTimers: true,
    confirm: msg => {
      confirmCalls.push(msg)
      return confirmResult
    },
  })
  t.after(env.cleanup)

  env.load('i18n.js')
  const i18n = env.sandbox.__DSH_ICODE_I18N__

  const rpcLog = []
  const openedPanels = []
  const api = {
    isIcode: true,
    running: new Set(),
    flows: new Map(),
    pending: new Map(),
    current: 'sess-bypass',
    panel: {
      notify() {},
      error() {},
      status() {},
      open: (page, opts) => openedPanels.push({ page, opts }),
    },
    reportCapability() {},
    clearCapability() {},
    connectEvents: () => () => {},
    setSessionPresetResolver(fn) { api.isIcodeSession = fn },
    async request(method, args = {}) {
      rpcLog.push({ method, args })
      if (method === 'bridge/state') {
        return { sessionId: args.sessionId, agent: 'Code', mode: 'manual', agents: [{ id: 'Code', name: 'Code' }] }
      }
      if (method === 'bridge/setMode') return { sessionId: args.sessionId, mode: args.mode }
      if (method === 'icode/picker') return { current: 'Code', items: [{ id: 'Code', name: 'Code' }] }
      return {}
    },
  }

  let loadedMod = null
  env.window.dshIcode = api
  env.window.__ModuleLoader__ = { load: def => { loadedMod = def } }
  env.load('client.js')

  const mini = createMiniReact()
  const primitives = new Proxy({}, {
    get: (_, name) => name === 'then' ? undefined : (props => ({ type: 'primitive:' + String(name), props: props || {} })),
  })
  const mod = loadedMod.factory(name => {
    if (name === 'react') return mini.react
    if (name === '@deepseek-ai/dsh-client-ui-primitives/client') return primitives
    throw new Error('unexpected require ' + name)
  })

  const snapshot = { byId: { 'sess-bypass': { agentPreset: 'icode' } } }
  const sessionsSvc = { list: { getSnapshot: () => snapshot, subscribe: () => () => {} } }
  const uiWorkspaceSvc = { selection: { getSnapshot: () => ({ sessionId: 'sess-bypass' }), subscribe: () => () => {} } }
  const layoutSvc = { panelInfo: { getSnapshot: () => ({ activePanelId: null }), subscribe: () => () => {} } }
  const registeredSlots = new Map()
  const ctx = {
    slots: {
      inject(_name, cb) { cb(); return () => {} },
      register(opts, comp) { registeredSlots.set(opts.name + ':' + (opts.id || opts.key || ''), comp); return () => {} },
      entriesOfSlot: () => [],
    },
    remote: { $on: () => () => {} },
    locale: { register: () => () => {}, bind: () => k => i18n.t(k), getSnapshot: () => ({ active: 'zh' }), subscribe: () => () => {} },
    get: name => ({ sessions: sessionsSvc, uiWorkspace: uiWorkspaceSvc, layout: layoutSvc })[name],
    inject(deps, cb) {
      if (deps.includes('sessions')) cb({ sessions: sessionsSvc, uiWorkspace: uiWorkspaceSvc, layout: layoutSvc, effect: fn => { fn() }, get: k => ctx.get(k) })
    },
    effect(fn) { fn() },
    on: () => () => {},
  }
  mod.apply(ctx)
  await flushMicrotasks(10)

  const findNode = (node, pred) => {
    if (!node || typeof node !== 'object') return null
    if (Array.isArray(node)) {
      for (const item of node) {
        const hit = findNode(item, pred)
        if (hit) return hit
      }
      return null
    }
    if (pred(node)) return node
    return findNode(node.children, pred)
  }

  // Verify UndoTurn passes fallbackLatest: true
  const UndoTurn = registeredSlots.get('conversation.chat.user-actions:dsh-icode-rollback')
  const undoMount = mini.mount(UndoTurn, { sessionId: 'sess-bypass', messageId: 'msg-99' })
  const undoBtn = findNode(undoMount.tree, n => n.type === 'button' && n.props?.className === 'di-revert')
  assert.ok(undoBtn, 'UndoTurn should render .di-revert button on iCode session')
  undoBtn.props.onClick()
  assert.equal(openedPanels.length, 1)
  assert.equal(openedPanels[0].page, 'rollback')
  assert.deepEqual({ ...openedPanels[0].opts }, { sessionId: 'sess-bypass', messageId: 'msg-99', fallbackLatest: true })
  undoMount.unmount()

  // Verify header approval menu confirms before bypass
  const HeaderActions = registeredSlots.get('conversation.session.header.actions:dsh-icode-header')
  const mountedChildren = new Map()
  const headerMount = mini.mount(HeaderActions, { sessionId: 'sess-bypass' })
  mini.expandTree(headerMount.tree, mountedChildren)
  await flushMicrotasks(10)

  const getModeMenu = () => findNode(
    mini.expandTree(headerMount.tree, mountedChildren),
    n => n.type === 'primitive:Menu' && n.props?.anchor?.props && 'data-icode-mode-trigger' in n.props.anchor.props,
  )

  const setModeCalls = () => rpcLog.filter(c => c.method === 'bridge/setMode').map(c => ({ method: c.method, args: { ...c.args } }))

  // 1. Selecting 'bypass' when confirm returns false cancels cleanly (no bridge/setMode RPC)
  confirmResult = false
  rpcLog.length = 0
  confirmCalls.length = 0
  const menu1 = getModeMenu()
  assert.ok(menu1, 'header approval mode menu should be rendered')
  assert.equal(menu1.props.anchor.props['data-mode'], 'manual')
  menu1.props.onSelect('bypass')
  await flushMicrotasks(10)
  assert.deepEqual(confirmCalls, [i18n.ZH.k1802], 'must prompt with k1802 before switching to bypass')
  assert.equal(setModeCalls().length, 0, 'cancelled bypass must not call bridge/setMode')
  assert.equal(getModeMenu().props.anchor.props['data-mode'], 'manual', 'mode must stay manual when cancelled')

  // 2. Selecting 'auto' does NOT prompt confirm
  confirmCalls.length = 0
  getModeMenu().props.onSelect('auto')
  await flushMicrotasks(10)
  assert.equal(confirmCalls.length, 0, 'switching to auto must not prompt confirm')
  assert.deepEqual(setModeCalls(), [{ method: 'bridge/setMode', args: { sessionId: 'sess-bypass', mode: 'auto' } }])
  assert.equal(getModeMenu().props.anchor.props['data-mode'], 'auto')

  // 3. Selecting 'bypass' when confirm returns true proceeds and calls bridge/setMode
  confirmResult = true
  rpcLog.length = 0
  confirmCalls.length = 0
  getModeMenu().props.onSelect('bypass')
  await flushMicrotasks(10)
  assert.deepEqual(confirmCalls, [i18n.ZH.k1802])
  assert.deepEqual(setModeCalls(), [{ method: 'bridge/setMode', args: { sessionId: 'sess-bypass', mode: 'bypass' } }])
  assert.equal(getModeMenu().props.anchor.props['data-mode'], 'bypass')

  // 4. Selecting 'bypass' again while already in bypass does NOT re-prompt or call RPC
  rpcLog.length = 0
  confirmCalls.length = 0
  getModeMenu().props.onSelect('bypass')
  await flushMicrotasks(10)
  assert.equal(confirmCalls.length, 0, 'selecting bypass while already in bypass must not re-prompt')
  assert.equal(setModeCalls().length, 0)

  for (const child of mountedChildren.values()) child.unmount()
  headerMount.unmount()
})

// ============================================================================
// P2-2: Usage wording consistency (Token terminology in k0816/k0823/k0832/k0854)
// and symmetrical k1802 confirmation copy.
// ============================================================================
test('P2-2: i18n usage keys k0816/k0823/k0832/k0854 use consistent Token wording and k1802 is symmetrical', t => {
  const env = createFakeDomEnv()
  t.after(env.cleanup)
  env.load('i18n.js')
  const i18n = env.sandbox.__DSH_ICODE_I18N__

  for (const key of ['k0816', 'k0823', 'k0832', 'k0854']) {
    assert.ok(i18n.ZH[key].includes('Token'), `${key} ZH copy must use Token terminology, got: ${i18n.ZH[key]}`)
    assert.equal(i18n.ZH[key].includes('新增令牌'), false, `${key} ZH copy must not use legacy 新增令牌 wording`)
  }
  assert.equal(i18n.ZH.k0816, '新增 Token 趋势')
  assert.equal(i18n.ZH.k0823, ' 新增 Token')
  assert.equal(i18n.ZH.k0832, '按所选日期区间的本地时间统计，单位为新增 Token。')
  assert.equal(i18n.ZH.k0854, '新增 Token')

  assert.ok(i18n.ZH.k1802 && i18n.ZH.k1802.includes('跳过审批'))
  assert.ok(i18n.EN.k1802 && i18n.EN.k1802.includes('Skip Approvals'))
})
