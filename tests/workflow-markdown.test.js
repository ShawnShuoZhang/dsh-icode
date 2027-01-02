import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const readSrc = name => readFileSync(join(ROOT, 'src', name), 'utf8')

function toKebab(camel) {
  return camel.replace(/[A-Z]/g, m => '-' + m.toLowerCase())
}

class FakeEvent {
  constructor(type, init = {}) {
    this.type = type
    this.bubbles = Boolean(init.bubbles)
    this.cancelable = Boolean(init.cancelable)
    this.detail = init.detail !== undefined ? init.detail : null
    this.key = init.key ?? ''
    this.code = init.code ?? ''
    this.isComposing = Boolean(init.isComposing)
    this.ctrlKey = Boolean(init.ctrlKey)
    this.metaKey = Boolean(init.metaKey)
    this.altKey = Boolean(init.altKey)
    this.shiftKey = Boolean(init.shiftKey)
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
  constructor() { this._listeners = new Map() }
  addEventListener(type, fn, opts) {
    if (typeof fn !== 'function') return
    const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture)
    const once = typeof opts === 'object' ? Boolean(opts?.once) : false
    const signal = typeof opts === 'object' ? opts?.signal : null
    if (signal?.aborted) return
    if (!this._listeners.has(type)) this._listeners.set(type, [])
    const list = this._listeners.get(type)
    if (list.some(item => item.fn === fn && item.capture === capture)) return
    list.push({ fn, capture, once })
    if (signal) signal.addEventListener('abort', () => this.removeEventListener(type, fn, { capture }), { once: true })
  }
  removeEventListener(type, fn, opts) {
    const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture)
    const list = this._listeners.get(type)
    if (!list) return
    const idx = list.findIndex(item => item.fn === fn && item.capture === capture)
    if (idx >= 0) list.splice(idx, 1)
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
    for (let i = 0; i < chain.length; i++) {
      chain[i]._invokePhase(ev, true)
      if (ev._stopped) return !ev.defaultPrevented
    }
    this._invokePhase(ev, false)
    if (ev._stopped || !ev.bubbles) return !ev.defaultPrevented
    for (let i = chain.length - 2; i >= 0; i--) {
      chain[i]._invokePhase(ev, false)
      if (ev._stopped) break
    }
    return !ev.defaultPrevented
  }
}

function matchSimple(el, sel) {
  if (!el || el.nodeType !== 1) return false
  let rest = sel.trim()
  if (!rest || rest === '*') return true
  const attrRe = /\[\s*([a-zA-Z0-9_-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\]]+)))?\s*\]/g
  let m
  while ((m = attrRe.exec(rest)) !== null) {
    const name = m[1]
    const expected = m[2] ?? m[3] ?? m[4]
    const has = el.hasAttribute(name) || (name === 'open' && Boolean(el.open))
    if (!has) return false
    if (expected !== undefined && String(el.getAttribute(name) ?? '') !== expected.trim()) return false
  }
  rest = rest.replace(attrRe, '')
  const clsRe = /\.([a-zA-Z0-9_-]+)/g
  while ((m = clsRe.exec(rest)) !== null) {
    if (!el.classList.contains(m[1])) return false
  }
  rest = rest.replace(clsRe, '')
  const tag = rest.trim()
  if (tag && tag !== '*' && el.tagName.toLowerCase() !== tag.toLowerCase()) return false
  return true
}

function matchSelector(el, selector) {
  return selector.split(',').some(group => {
    const tokens = group.replace(/\s*>\s*/g, ' > ').trim().split(/\s+/)
    let idx = tokens.length - 1
    if (!matchSimple(el, tokens[idx])) return false
    idx--
    let cur = el.parentElement
    while (idx >= 0) {
      if (tokens[idx] === '>') {
        idx--
        if (!cur || !matchSimple(cur, tokens[idx])) return false
        cur = cur.parentElement
        idx--
      } else {
        while (cur && !matchSimple(cur, tokens[idx])) cur = cur.parentElement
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
    this.open = false
    this.hidden = false
    this.disabled = false
    this.value = ''
    this.checked = false
    this.type = ''
    this.title = ''
    this.style = {}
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
        const next = force === undefined ? !this.classList.contains(name) : Boolean(force)
        if (next) this.classList.add(name)
        else this.classList.remove(name)
        return next
      },
      contains: name => (this.className || '').split(/\s+/).filter(Boolean).includes(name),
    }
    const self = this
    this.dataset = new Proxy({}, {
      get: (_, prop) => (typeof prop === 'string' ? self._attrs.get('data-' + toKebab(prop)) : undefined),
      set: (_, prop, val) => { if (typeof prop === 'string') self._attrs.set('data-' + toKebab(prop), String(val)); return true },
      deleteProperty: (_, prop) => { if (typeof prop === 'string') self._attrs.delete('data-' + toKebab(prop)); return true },
    })
  }
  _eventParent() {
    if (this.parentNode) return this.parentNode
    return this === this.ownerDocument?.documentElement ? this.ownerDocument : null
  }
  get parentElement() { return this.parentNode?.nodeType === 1 ? this.parentNode : null }
  get children() { return this.childNodes.filter(n => n && typeof n === 'object' && n.nodeType === 1) }
  get isConnected() {
    let cur = this
    while (cur) {
      if (cur === this.ownerDocument?.documentElement || cur === this.ownerDocument?.body) return true
      cur = cur.parentNode
    }
    return false
  }
  get className() { return this._attrs.get('class') || '' }
  set className(v) {
    if (v == null || v === '') this._attrs.delete('class')
    else this._attrs.set('class', String(v))
  }
  get href() { return this._attrs.get('href') || '' }
  set href(v) { this._attrs.set('href', String(v)) }
  get target() { return this._attrs.get('target') || '' }
  set target(v) { this._attrs.set('target', String(v)) }
  get rel() { return this._attrs.get('rel') || '' }
  set rel(v) { this._attrs.set('rel', String(v)) }
  get textContent() { return this.childNodes.map(n => (typeof n === 'string' ? n : n.textContent || '')).join('') }
  set textContent(v) {
    for (const c of this.childNodes) if (c && typeof c === 'object') c.parentNode = null
    this.childNodes = v === '' || v == null ? [] : [String(v)]
  }
  setAttribute(name, val) {
    this._attrs.set(String(name), String(val))
    if (name === 'open') this.open = true
  }
  getAttribute(name) { return this._attrs.has(String(name)) ? this._attrs.get(String(name)) : null }
  hasAttribute(name) { return this._attrs.has(String(name)) }
  removeAttribute(name) {
    this._attrs.delete(String(name))
    if (name === 'open') this.open = false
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
  prepend(...nodes) {
    for (let i = nodes.length - 1; i >= 0; i--) {
      const adopted = this._adopt(nodes[i])
      if (adopted !== null) this.childNodes.unshift(adopted)
    }
  }
  replaceChildren(...nodes) {
    for (const c of this.childNodes) if (c && typeof c === 'object') c.parentNode = null
    this.childNodes = []
    this.append(...nodes)
  }
  remove() {
    if (!this.parentNode) return
    const idx = this.parentNode.childNodes.indexOf(this)
    if (idx >= 0) this.parentNode.childNodes.splice(idx, 1)
    this.parentNode = null
  }
  contains(other) {
    let cur = other
    while (cur) {
      if (cur === this) return true
      cur = cur.parentNode
    }
    return false
  }
  matches(sel) { return matchSelector(this, sel) }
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
      for (const c of node.children) {
        if (c.matches(sel)) out.push(c)
        walk(c)
      }
    }
    walk(this)
    return out
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null }
  getClientRects() { return [{ width: 100, height: 24 }] }
  getBoundingClientRect() { return { left: 0, top: 0, right: 100, bottom: 24, width: 100, height: 24 } }
  focus() {}
  click() { this.dispatchEvent(new FakeEvent('click', { bubbles: true })) }
  scrollIntoView() {}
  showModal() { this.open = true; this.setAttribute('open', '') }
  close() { this.open = false; this.removeAttribute('open') }
}

class FakeDocument extends FakeEventTarget {
  constructor(win) {
    super()
    this.defaultView = win
    this.hidden = false
    this.documentElement = new FakeElement('html', this)
    this.body = new FakeElement('body', this)
    this.documentElement.append(this.body)
  }
  _eventParent() { return this.defaultView }
  createElement(tag) { return new FakeElement(tag, this) }
  createElementNS(_ns, tag) { return new FakeElement(tag, this) }
  getElementById(id) { return this.documentElement.querySelectorAll('*').find(el => el.getAttribute('id') === id) || null }
  querySelector(sel) { return this.documentElement.querySelector(sel) }
  querySelectorAll(sel) { return this.documentElement.querySelectorAll(sel) }
}

class FakeWindow extends FakeEventTarget {
  constructor() {
    super()
    this.innerWidth = 1280
    this.innerHeight = 800
  }
  _eventParent() { return null }
}

function createEnv(rpcHandler = async () => ({})) {
  const win = new FakeWindow()
  const doc = new FakeDocument(win)
  const notices = []
  const timers = new Set()
  const setTimer = (fn, ms) => {
    const h = setTimeout(() => { timers.delete(h); fn() }, ms)
    timers.add(h)
    return h
  }
  const clearTimer = h => { timers.delete(h); clearTimeout(h) }
  const setInt = (fn, ms) => {
    const h = setInterval(fn, ms)
    timers.add(h)
    return h
  }
  const clearInt = h => { timers.delete(h); clearInterval(h) }

  win.dshIcode = {
    isIcode: true,
    isIcodeSession: () => true,
    selected: () => true,
    request: rpcHandler,
    notice: (msg, ok) => { notices.push({ msg, ok }); return doc.createElement('div') },
    reportCapability() {},
    clearCapability() {},
    connectEvents: () => () => {},
    setSessionPresetResolver() {},
  }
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
    navigator: { language: 'zh-CN', languages: ['zh-CN'], clipboard: { writeText: async () => {} } },
    location: { protocol: 'http:', hostname: '127.0.0.1', href: 'http://127.0.0.1/' },
    console: { warn() {}, log() {}, error() {} },
    confirm: () => true,
    URL,
    Blob,
    AbortController,
    AbortSignal,
    setTimeout: setTimer,
    clearTimeout: clearTimer,
    setInterval: setInt,
    clearInterval: clearInt,
    requestAnimationFrame: fn => setTimer(() => fn(0), 0),
    cancelAnimationFrame: clearTimer,
  }
  win.document = doc
  win.Event = FakeEvent
  win.CustomEvent = FakeEvent
  win.confirm = sandbox.confirm
  win.localStorage = localStorage
  win.sessionStorage = localStorage
  sandbox.dispatchEvent = ev => win.dispatchEvent(ev)
  sandbox.addEventListener = (...a) => win.addEventListener(...a)
  sandbox.removeEventListener = (...a) => win.removeEventListener(...a)
  sandbox.globalThis = sandbox

  const ctx = vm.createContext(sandbox)
  const load = file => vm.runInContext(readSrc(file), ctx, { filename: file })
  const cleanup = () => {
    for (const h of timers) { clearTimeout(h); clearInterval(h) }
    timers.clear()
  }
  return { sandbox, window: win, document: doc, notices, load, cleanup }
}

function createMiniReact() {
  let currentInst = null
  const createElement = (type, props, ...children) => ({
    type,
    props: props || {},
    children: children.flat(Infinity).filter(c => c != null && c !== false && c !== true),
  })
  function renderInst(inst) {
    inst.hookIdx = 0
    inst.pendingEffects = []
    currentInst = inst
    try { inst.tree = inst.Component(inst.props) } finally { currentInst = null }
    for (const eff of inst.pendingEffects.splice(0)) {
      try { eff.cleanup?.() } catch {}
      eff.cleanup = eff.fn() || null
    }
    return inst.tree
  }
  const react = {
    createElement,
    useState(initial) {
      const inst = currentInst
      const idx = inst.hookIdx++
      if (!(idx in inst.hooks)) inst.hooks[idx] = { value: typeof initial === 'function' ? initial() : initial }
      const slot = inst.hooks[idx]
      return [slot.value, next => {
        const val = typeof next === 'function' ? next(slot.value) : next
        if (Object.is(val, slot.value)) return
        slot.value = val
        if (!inst.unmounted) renderInst(inst)
      }]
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
    useLayoutEffect(fn, deps) { return react.useEffect(fn, deps) },
  }
  function mount(Component, props = {}) {
    const inst = { Component, props, hooks: [], hookIdx: 0, pendingEffects: [], tree: null, unmounted: false }
    renderInst(inst)
    return {
      get tree() { return inst.tree },
      rerender(nextProps = props) { inst.props = nextProps; return renderInst(inst) },
      unmount() {
        inst.unmounted = true
        for (const s of inst.hooks) if (typeof s?.cleanup === 'function') s.cleanup()
      },
    }
  }
  return { react, mount }
}

const flush = async (n = 4) => { for (let i = 0; i < n; i++) await Promise.resolve() }
const plain = v => JSON.parse(JSON.stringify(v))

// ============================================================================
// 1. Pure-DOM GFM Markdown fallback + XSS neutralization
// ============================================================================
test('panel.markdown() fallback renders full GFM (headings, bold/italic/code, fenced code, pipe tables, lists, blockquotes, hr, safe links) and neutralizes XSS', t => {
  const env = createEnv()
  t.after(env.cleanup)
  env.load('i18n.js')
  env.load('markdown.js')
  env.load('panel.js')

  const md = [
    '# Guided tour',
    '## Section **中文加粗** & *italic* & `inline_code`',
    '### Subheading with snake_case_name and ~~old~~',
    '',
    'Paragraph with [Safe HTTPS](https://example.com/docs?a=1), [Safe Mail](mailto:hi@example.com), [Evil JS](javascript:alert(1)), [Upper JS](JaVaScRiPt:alert(2)), [Data XSS](data:text/html,<script>alert(1)</script>).',
    'Raw HTML <script>alert(1)</script> and <img src=x onerror=alert(1)> stays text.',
    '',
    '| Layer | Where | Role |',
    '|:---|:---:|---:|',
    '| Host | `src/index.js` | **Bridge** |',
    '| Client | `src/client.js` | Native UI |',
    '',
    '```js',
    'const x = "<script>1</script>"',
    '```',
    '',
    '- bullet **one**',
    '* bullet `two`',
    '',
    '1. step one',
    '2. step two',
    '',
    '> Quoted **note**',
    '',
    '---',
  ].join('\n')

  const node = env.window.dshIcode.panel.markdown(md)
  assert.ok(node.classList.contains('di-md-body'))
  assert.equal(node.getAttribute('data-variant'), null)

  // Headings
  const h1 = node.querySelector('h1.di-md-h')
  const h2 = node.querySelector('h2.di-md-h')
  const h3 = node.querySelector('h3.di-md-h')
  assert.equal(h1?.textContent, 'Guided tour')
  assert.ok(h2?.querySelector('strong')?.textContent === '中文加粗')
  assert.ok(h2?.querySelector('em')?.textContent === 'italic')
  assert.ok(h2?.querySelector('code')?.textContent === 'inline_code')
  assert.equal(h3?.querySelector('em'), null, 'snake_case_name must not be italicized')
  assert.equal(h3?.querySelector('del')?.textContent, 'old')

  // Safe links only; unsafe schemes neutralized to plain text with zero <a>
  const links = node.querySelectorAll('a')
  assert.equal(links.length, 2, 'only https and mailto links allowed')
  assert.equal(links[0].getAttribute('href'), 'https://example.com/docs?a=1')
  assert.equal(links[0].getAttribute('rel'), 'noopener noreferrer')
  assert.equal(links[1].getAttribute('href'), 'mailto:hi@example.com')
  assert.ok(node.textContent.includes('Evil JS'))
  assert.ok(node.textContent.includes('Upper JS'))
  assert.ok(node.textContent.includes('Data XSS'))
  assert.equal(node.querySelector('script'), null, 'must never create <script> elements')
  assert.equal(node.querySelector('img'), null, 'must never create <img> elements')
  assert.ok(node.textContent.includes('<script>alert(1)</script>'))

  // GFM pipe table
  const tableWrap = node.querySelector('.di-md-table-wrap')
  const table = tableWrap?.querySelector('table.di-md-table')
  assert.ok(table, 'pipe table renders in .di-md-table-wrap > table.di-md-table')
  const ths = table.querySelectorAll('thead th')
  assert.deepEqual(ths.map(el => el.textContent), ['Layer', 'Where', 'Role'])
  assert.equal(ths[0].getAttribute('data-align'), 'left')
  assert.equal(ths[1].getAttribute('data-align'), 'center')
  assert.equal(ths[2].getAttribute('data-align'), 'right')
  const bodyRows = table.querySelectorAll('tbody tr')
  assert.equal(bodyRows.length, 2)
  assert.equal(bodyRows[0].querySelector('code')?.textContent, 'src/index.js')
  assert.equal(bodyRows[0].querySelector('strong')?.textContent, 'Bridge')

  // Fenced code block
  const pre = node.querySelector('pre.di-md-pre')
  const fencedCode = pre?.querySelector('code')
  assert.equal(fencedCode?.getAttribute('data-lang'), 'js')
  assert.equal(fencedCode?.textContent, 'const x = "<script>1</script>"')

  // Lists, blockquote, hr
  const ulItems = node.querySelectorAll('ul.di-md-list li')
  assert.equal(ulItems.length, 2)
  assert.equal(ulItems[0].querySelector('strong')?.textContent, 'one')
  assert.equal(ulItems[1].querySelector('code')?.textContent, 'two')
  const olItems = node.querySelectorAll('ol.di-md-list li')
  assert.equal(olItems.length, 2)
  assert.equal(olItems[0].textContent, 'step one')
  const quote = node.querySelector('blockquote.di-md-quote')
  assert.equal(quote?.querySelector('strong')?.textContent, 'note')
  assert.ok(node.querySelector('hr.di-md-hr'))

  // Compact variant
  const compact = env.window.dshIcode.panel.markdown('Note', { variant: 'compact' })
  assert.equal(compact.getAttribute('data-variant'), 'compact')
})

// ============================================================================
// 2. Native ui.MarkdownText portal hook & cleanup on show / close / dispose / applyLanguage
// ============================================================================
test('panel.markdown() native portal sink upgrades connected nodes, passes memoized labels in MainView, and prunes on show/close/dispose/applyLanguage', async t => {
  const env = createEnv(async method => {
    if (method === 'config/settings') return { revision: 1 }
    if (method === 'config/saveSettings') return { ok: true }
    return {}
  })
  t.after(env.cleanup)

  env.load('i18n.js')
  env.load('markdown.js')
  env.load('panel.js')

  const { panel } = env.window.dshIcode
  const host = env.document.createElement('div')
  env.document.body.append(host)
  panel.attach(host)

  const layoutCalls = []
  let activeLocale = 'zh'
  panel.bind({
    layout: {
      panelInfo: { getSnapshot: () => ({ activePanelId: panel.key }) },
      selectPanel: id => layoutCalls.push(id),
    },
    active: () => 'sess-1',
    service: key => (key === 'locale' ? { setLocale: id => { activeLocale = id } } : null),
  })

  // Test fallback-to-native upgrade when sink registers after markdown()
  const early = panel.markdown('# Early')
  host.append(early)
  assert.ok(early.querySelector('h1.di-md-h'), 'renders fallback before sink is registered')

  const emissions = []
  panel.setMarkdownPortalSink(list => emissions.push(list))
  assert.equal(emissions.at(-1).length, 1, 'upgrades connected fallback node when sink attaches')
  assert.equal(emissions.at(-1)[0].text, '# Early')
  assert.equal(early.children.length, 0, 'clears fallback children before native portal mounts')
  early.remove()

  // Register a page that calls show() twice to verify old portals prune on show()
  let showFn = null
  panel.pages.workflow = async ({ show }) => {
    showFn = show
    show(panel.markdown('# Page 1', { variant: 'body' }), panel.markdown('Summary', { variant: 'compact' }))
  }
  await panel.open('workflow', { sessionId: 'sess-1' })
  await flush()
  assert.equal(emissions.at(-1).length, 2)
  assert.deepEqual(plain(emissions.at(-1).map(p => [p.text, p.variant])), [['# Page 1', 'body'], ['Summary', 'compact']])

  // Replacing page content via show() prunes old portals and emits only the new one
  showFn(panel.markdown('# Page 2'))
  await flush()
  assert.equal(emissions.at(-1).length, 1)
  assert.equal(emissions.at(-1)[0].text, '# Page 2')

  // applyLanguage() prunes disconnected nodes and re-emits
  const countBeforeLang = emissions.length
  await panel.applyLanguage('en')
  assert.equal(activeLocale, 'en')
  assert.ok(emissions.length > countBeforeLang, 'applyLanguage re-syncs portals')

  // close() disposes active view and clears all portals
  panel.close()
  await flush()
  assert.deepEqual(plain(emissions.at(-1)), [], 'close() must prune all disposed view portals')
  panel.setMarkdownPortalSink(null)
})

// ============================================================================
// 3. MainView mounts ui.MarkdownText via createPortal with locale-memoized labels
// ============================================================================
test('client.js MainView probes ui.MarkdownText and portals active markdown containers with memoized labels', async t => {
  const env = createEnv()
  t.after(env.cleanup)

  env.load('i18n.js')
  env.load('markdown.js')
  env.load('panel.js')

  let loadedMod = null
  env.window.__ModuleLoader__ = { load: def => { loadedMod = def } }
  env.load('client.js')

  const mini = createMiniReact()
  const portalCalls = []
  const FakeMarkdownText = props => ({ type: 'MarkdownText', props })
  const primitives = new Proxy({}, {
    get: (_, name) => {
      if (name === 'then') return undefined
      if (name === 'MarkdownText') return FakeMarkdownText
      return props => ({ type: 'primitive:' + String(name), props: props || {} })
    },
  })

  const mod = loadedMod.factory(name => {
    if (name === 'react') return mini.react
    if (name === 'react-dom') return { createPortal: (node, container, key) => { const p = { $$portal: true, node, container, key }; portalCalls.push(p); return p } }
    if (name === '@deepseek-ai/dsh-client-ui-primitives/client') return primitives
    throw new Error('unexpected require ' + name)
  })

  const registeredSlots = new Map()
  const ctx = {
    slots: {
      inject(_name, cb) { cb(); return () => {} },
      register(opts, comp) { registeredSlots.set(opts.name + ':' + (opts.id || opts.key || ''), comp); return () => {} },
      entriesOfSlot: () => [],
    },
    remote: { $on: () => () => {} },
    locale: { register: () => () => {}, bind: () => k => env.sandbox.__DSH_ICODE_I18N__.translate(env.sandbox.__DSH_ICODE_I18N__.active, k), getSnapshot: () => ({ active: 'zh' }), subscribe: () => () => {} },
    get: () => undefined,
    inject() {},
    effect() {},
    on: () => () => {},
  }
  mod.apply(ctx)

  const MainView = registeredSlots.get('main:dsh-icode.page')
  assert.equal(typeof MainView, 'function', 'MainView must be registered on main slot')

  const mounted = mini.mount(MainView, {})
  const hostEl = env.document.createElement('div')
  env.document.body.append(hostEl)
  const mdEl = env.window.dshIcode.panel.markdown('# Hello DSH', { variant: 'compact' })
  hostEl.append(mdEl)
  await flush()

  const firstPortal = portalCalls.at(-1)
  assert.ok(firstPortal, 'MainView must createPortal for connected markdown container')
  assert.equal(firstPortal.container, mdEl)
  assert.equal(firstPortal.node.type, FakeMarkdownText)
  assert.equal(firstPortal.node.props.text, '# Hello DSH')
  assert.equal(firstPortal.node.props.variant, 'compact')
  const labelsZh = firstPortal.node.props.labels
  assert.deepEqual(plain(labelsZh), { code: { copyLabel: '复制', copiedLabel: '已复制' }, footnotes: '脚注' })

  // Re-render without locale change keeps the exact memoized labels object reference
  mounted.rerender({})
  assert.strictEqual(portalCalls.at(-1).node.props.labels, labelsZh, 'labels object must stay memoized across renders')

  // Locale change refreshes labels to English
  env.sandbox.__DSH_ICODE_I18N__.setActive('en')
  const labelsEn = portalCalls.at(-1).node.props.labels
  assert.notStrictEqual(labelsEn, labelsZh)
  assert.deepEqual(plain(labelsEn), { code: { copyLabel: 'Copy', copiedLabel: 'Copied' }, footnotes: 'Footnotes' })

  mounted.unmount()
})

// ============================================================================
// 4. workflow-ui.js renders questions, approval reasons, outputs, history attempts & plan description as Markdown
// ============================================================================
test('workflow-ui.js renders workflow questions, end outputs, approval reasons, history attempts, and preview description into .di-md-body', async t => {
  const questionMd = [
    '# Guided tour',
    '',
    'Inspect the architecture below:',
    '',
    '| Layer | Where | Role |',
    '|---|---|---|',
    '| Host | `src/index.js` | **Bridge** |',
  ].join('\n')
  const summaryMd = '## Summary\n\n- Fixed **markdown** rendering\n- Checked `workflow-ui.js`'
  const reasonMd = 'Requires **write** access to `src/panel.js`.'
  const descMd = 'Runs a **guided** walkthrough with `code`.'

  const env = createEnv(async (method, args = {}) => {
    if (method === 'workflow/status') {
      return {
        revision: 1,
        active: false,
        workflow: 'guided-tour',
        outcome: 'completed',
        id: 'wf-1',
        run: 'run-1',
        manifest: { start: 'n1', outputs: ['n1'], nodes: [{ id: 'n1', kind: 'agent' }], edges: [] },
        nodes: [{ node_id: 'n1', attempt: 1, state: 'completed' }],
        requests: [
          {
            key: 'q-1',
            node: 'n1',
            questions: [{ question: questionMd, multi_select: false, options: [{ label: 'Continue', description: 'Next step' }] }],
          },
          {
            key: 'a-1',
            tool: 'write_file',
            caller: 'agent',
            cwd: '/repo',
            reason: reasonMd,
            reuse: [],
          },
        ],
        end: {
          duration: 1.25,
          outputs: [{ node_id: 'n1', summary_text: summaryMd }],
        },
        events: [],
      }
    }
    if (method === 'workflow/history') {
      if (args.activation === 'act-str') return { input: 'in', output: '### Attempt String\n- item 1' }
      if (args.activation === 'act-obj-md') return { input: 'in', output: { summary_text: '### Attempt Obj\n**bold**', tokens: 12 } }
      if (args.activation === 'act-obj-raw') return { input: 'in', output: { count: 42 } }
      return {
        start: { title: 'Run 1', workflow_id: 'guided-tour', manifest: { start: 'n1', outputs: ['n1'], nodes: [{ id: 'n1', kind: 'agent' }], edges: [] } },
        end: { outcome: 'completed', duration: 2.5, outputs: [{ node_id: 'n1', summary_text: summaryMd }] },
        attempts: [
          { node_id: 'str_node', activation_id: 'act-str', attempt: 1, state: 'completed' },
          { node_id: 'obj_md_node', activation_id: 'act-obj-md', attempt: 1, state: 'completed' },
          { node_id: 'obj_raw_node', activation_id: 'act-obj-raw', attempt: 1, state: 'completed' },
        ],
        usage: {},
        events: [],
        outputs: [],
      }
    }
    if (method === 'workflow/list') return { items: [], sessions: [], live: [], models: [{ id: 'm1', name: 'M1' }], skipped: [], shadowed: [], cwd: '/repo' }
    if (method === 'workflow/inspect') return { title: 'Tour', digest: 'd1', path: '/wf.py', model: 'm1', cwd: '/repo', builtin: true, readable: [], files: [], environment: {}, source: '', origin: 'builtin' }
    if (method === 'workflow/preview') return { token: 'tok', approval: 'manual', model: 'm1', workspace: { primary_cwd: '/repo' }, warnings: [], environment: {}, manifest: { title: 'Tour', description: descMd, start: 'n1', outputs: ['n1'], nodes: [{ id: 'n1', kind: 'agent' }], edges: [] }, nodes: [], digest: 'd1' }
    return {}
  })
  t.after(env.cleanup)

  env.load('i18n.js')
  env.load('markdown.js')
  env.load('panel.js')
  env.load('views.js')
  env.load('workflow-ui.js')

  const { panel } = env.window.dshIcode
  const host = env.document.createElement('div')
  env.document.body.append(host)
  panel.attach(host)
  panel.bind({
    layout: { selectPanel() {}, panelInfo: { getSnapshot: () => ({ activePanelId: panel.key }) } },
    active: () => 'sess-1',
    service: () => null,
  })

  // Live workflow view: question, approval reason, and end output
  await panel.open('workflow', { sessionId: 'sess-1', key: 'live-1' })
  await flush(8)

  const mdBodies = host.querySelectorAll('.di-md-body')
  assert.ok(mdBodies.length >= 3, 'expected .di-md-body for question, approval reason, and output summary')

  // Question rendered inside .di-md-body (heading + pipe table), NOT inside <b> or <strong class="di-name">
  const questionBody = mdBodies.find(el => el.querySelector('h1.di-md-h')?.textContent === 'Guided tour')
  assert.ok(questionBody, 'workflow question must render heading in .di-md-body')
  assert.ok(questionBody.querySelector('table.di-md-table'), 'workflow question must render GFM table')
  assert.equal(questionBody.closest('b'), null, 'question must not be wrapped in <b>')
  assert.equal(questionBody.closest('strong'), null, 'question must not be wrapped in <strong>')
  assert.equal(host.querySelector('strong.di-name'), null)

  // Approval reason rendered as compact markdown
  const reasonBody = mdBodies.find(el => el.getAttribute('data-variant') === 'compact' && el.textContent.includes('Requires write access'))
  assert.ok(reasonBody, 'approval reason must render in compact .di-md-body')
  assert.equal(reasonBody.querySelector('strong')?.textContent, 'write')
  assert.equal(reasonBody.querySelector('code')?.textContent, 'src/panel.js')

  // End output summary rendered in .di-md-body (not <pre>), with copyButton preserved in card header
  const outputBody = mdBodies.find(el => el.querySelector('h2.di-md-h')?.textContent === 'Summary')
  assert.ok(outputBody, 'end.outputs[0].summary_text must render in .di-md-body')
  const outputCard = outputBody.closest('.di-card')
  assert.equal(outputCard.querySelector('pre'), null, 'output summary must not be dumped in raw <pre>')
  assert.ok(outputCard.querySelector('button[aria-label]'), 'copyButton must remain in output card header')

  // History run attempts: string markdown, object with summary_text, and raw object fallback
  await panel.open('workflow', { sessionId: 'sess-1', id: 'wf-1', runId: 'run-1' })
  await flush(8)
  const inspectButtons = host.querySelectorAll('table button')
  assert.equal(inspectButtons.length, 3)

  inspectButtons[0].click()
  await flush(8)
  assert.ok(host.querySelector('.di-md-body h3.di-md-h')?.textContent === 'Attempt String', 'string data.output renders as markdown')

  inspectButtons[1].click()
  await flush(8)
  assert.ok(host.querySelector('.di-md-body h3.di-md-h')?.textContent === 'Attempt Obj', 'object.summary_text renders as markdown')
  assert.ok([...host.querySelectorAll('details pre')].some(el => el.textContent.includes('"tokens": 12')), 'object output keeps raw JSON in <details>')

  inspectButtons[2].click()
  await flush(8)
  assert.ok([...host.querySelectorAll('.di-card pre')].some(el => el.textContent.includes('"count": 42')), 'plain object output falls back to <pre>')

  // Preview plan.manifest.description renders as compact markdown
  await panel.open('workflow', { sessionId: 'sess-1', workflow: 'guided-tour' })
  await flush(8)
  const previewBtn = host.querySelector('button.di-primary')
  assert.ok(previewBtn)
  previewBtn.click()
  await flush(8)
  const descBody = host.querySelector('.di-md-body[data-variant="compact"]')
  assert.ok(descBody, 'plan.manifest.description must render in compact .di-md-body')
  assert.equal(descBody.querySelector('strong')?.textContent, 'guided')
  assert.equal(descBody.querySelector('code')?.textContent, 'code')
})

// ============================================================================
// 5. Goal 1: F4 shortcut removed from panel.js, ModelActions, buildFooterMenuItems, and i18n.js
// ============================================================================
test('F4 iCode model switcher shortcut is removed from panel.js, ModelActions, buildFooterMenuItems, and i18n k0904', async t => {
  const env = createEnv()
  t.after(env.cleanup)

  env.load('i18n.js')
  env.load('markdown.js')
  env.load('panel.js')

  const { panel } = env.window.dshIcode
  const opened = []
  panel.pages.models = async () => { opened.push('models') }
  panel.pages.agents = async () => { opened.push('agents') }
  panel.pages.diagnostics = async () => { opened.push('diagnostics') }
  const host = env.document.createElement('div')
  env.document.body.append(host)
  panel.attach(host)
  panel.bind({
    layout: { selectPanel() {}, panelInfo: { getSnapshot: () => ({ activePanelId: null }) } },
    active: () => 'sess-1',
    service: () => null,
  })

  // F4 keydown must NOT open models
  const f4 = new FakeEvent('keydown', { key: 'F4', code: 'F4', cancelable: true })
  env.window.dispatchEvent(f4)
  await flush(4)
  assert.equal(f4.defaultPrevented, false, 'F4 must not be intercepted by panel.js')
  assert.deepEqual(opened, [], 'F4 must not open models panel')

  // F2 still opens agents
  const f2 = new FakeEvent('keydown', { key: 'F2', code: 'F2', cancelable: true })
  env.window.dispatchEvent(f2)
  await flush(4)
  assert.equal(f2.defaultPrevented, true, 'F2 shortcut remains active')
  assert.deepEqual(opened, ['agents'])

  // Check client.js ModelActions and Footer menu items
  let loadedMod = null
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
  const registeredSlots = new Map()
  mod.apply({
    slots: {
      inject(_name, cb) { cb(); return () => {} },
      register(opts, comp) { registeredSlots.set(opts.name + ':' + (opts.id || opts.key || ''), comp); return () => {} },
      entriesOfSlot: () => [],
    },
    remote: { $on: () => () => {} },
    locale: { register: () => () => {}, bind: () => k => k, getSnapshot: () => ({ active: 'zh' }), subscribe: () => () => {} },
    get: () => undefined,
    inject() {},
    effect() {},
    on: () => () => {},
  })

  // ModelActions: only F2 (agents), no F4 (models)
  const ModelActions = registeredSlots.get('conversation.input.model.options:dsh-icode-profiles')
  assert.equal(typeof ModelActions, 'function')
  const modelActionsTree = mini.mount(ModelActions, { dismiss() {}, sessionId: 'sess-1' }).tree
  const actionsJson = JSON.stringify(modelActionsTree)
  assert.doesNotMatch(actionsJson, /"F4"/, 'ModelActions must not show F4')
  assert.match(actionsJson, /"F2"/, 'ModelActions must keep F2 agents button')
  assert.equal(modelActionsTree.children.length, 1, 'ModelActions must have only 1 action button (agents)')

  // Footer menu: keeps models entry for global panel access, but WITHOUT F4 shortcut
  const Footer = registeredSlots.get('sidebar.footer.action:dsh-icode-footer')
  assert.equal(typeof Footer, 'function')
  const footerTree = mini.mount(Footer, { wide: true }).tree
  const menuNode = footerTree.children.find(c => c?.props?.items)
  assert.ok(menuNode, 'Footer renders ui.Menu with items')
  const modelsItem = menuNode.props.items.find(it => it.id === 'models')
  const agentsItem = menuNode.props.items.find(it => it.id === 'agents')
  assert.ok(modelsItem, 'Footer menu must keep models entry reachable')
  assert.equal(modelsItem.shortcut, undefined, 'Footer models item must not declare F4 shortcut')
  assert.deepEqual(plain(agentsItem?.shortcut), { keys: ['F2'] }, 'Footer agents item keeps F2 shortcut')

  // i18n k0904 removes F4 in both ZH and EN
  const i18n = env.sandbox.__DSH_ICODE_I18N__
  assert.doesNotMatch(i18n.ZH.k0904, /F4/, 'ZH k0904 must not mention F4')
  assert.doesNotMatch(i18n.EN.k0904, /F4/, 'EN k0904 must not mention F4')
})

// ============================================================================
// 6. Regression: async markdown portal microtask race & disconnect pruning
// ============================================================================
test('panel.markdown() survives microtask flush before show(), prunes orphans on show(), and prunes once disconnected', async t => {
  const env = createEnv()
  t.after(env.cleanup)

  env.load('i18n.js')
  env.load('markdown.js')
  env.load('panel.js')

  const { panel } = env.window.dshIcode
  const host = env.document.createElement('div')
  env.document.body.append(host)
  panel.attach(host)
  panel.bind({
    layout: {
      panelInfo: { getSnapshot: () => ({ activePanelId: panel.key }) },
      selectPanel() {},
    },
    active: () => 'sess-1',
    service: () => null,
  })

  const emissions = []
  panel.setMarkdownPortalSink(list => emissions.push(list))

  let showFn = null
  let mountedNode = null
  panel.pages.workflow = async ({ show }) => {
    showFn = show
    // Unattached orphan from an abandoned branch should be cleaned up on show()
    panel.markdown('# Orphaned')
    const node = panel.markdown('# Async Title')
    mountedNode = node
    // Yield across microtasks BEFORE attaching node via show()
    await Promise.resolve()
    await Promise.resolve()
    show(node)
  }

  await panel.open('workflow', { sessionId: 'sess-1' })
  await flush()

  assert.equal(mountedNode.isConnected, true)
  assert.equal(emissions.at(-1).length, 1, 'async markdown portal must not be pruned before show()')
  assert.equal(emissions.at(-1)[0].text, '# Async Title')
  assert.strictEqual(emissions.at(-1)[0].container, mountedNode)

  // Disconnecting the previously connected node must prune it on the next sync,
  // while a newly created not-yet-connected portal still survives microtask flush.
  mountedNode.remove()
  const nextPending = panel.markdown('# Next Async')
  await Promise.resolve()
  await flush()
  assert.deepEqual(plain(emissions.at(-1)), [], 'disconnected portal must be pruned cleanly')

  showFn(nextPending)
  await flush()
  assert.equal(emissions.at(-1).length, 1, 'next async portal mounts cleanly after microtask wait')
  assert.equal(emissions.at(-1)[0].text, '# Next Async')

  panel.close()
  await flush()
  assert.deepEqual(plain(emissions.at(-1)), [], 'close() clears all view portals')
  panel.setMarkdownPortalSink(null)
})

// ============================================================================
// 7. Regression: pathological nested markdown depth cap + plain fallback without markdown.js
// ============================================================================
test('markdown fallback handles pathological deeply nested inline & block markers without stack overflow', t => {
  const env = createEnv()
  t.after(env.cleanup)

  env.load('i18n.js')
  env.load('markdown.js')
  env.load('panel.js')

  assert.equal(typeof env.window.dshIcodeMarkdown?.renderFallbackMarkdown, 'function')

  // Repeated bold markers
  const repeatedBold = '**'.repeat(60) + 'x' + '**'.repeat(60)
  const boldNode = env.window.dshIcode.panel.markdown(repeatedBold)
  assert.ok(boldNode.textContent.includes('x'))

  // Deeply nested alternating emphasis markers that would otherwise recurse 80+ levels
  const deepNested = ' *(_a'.repeat(40) + 'x' + 'a_)*'.repeat(40)
  const deepNode = env.window.dshIcode.panel.markdown(deepNested)
  assert.ok(deepNode.textContent.includes('x'))
  const maxTagDepth = (el, tag) => {
    let best = 0
    for (const child of el.children) {
      const sub = maxTagDepth(child, tag)
      best = Math.max(best, sub)
    }
    return best + (el.tagName === tag ? 1 : 0)
  }
  assert.ok(maxTagDepth(deepNode, 'EM') <= 16, 'inline recursion depth must be capped at 16')

  // Deeply nested blockquotes
  const deepQuotes = '> '.repeat(40) + 'deep-quote'
  const quoteNode = env.window.dshIcode.panel.markdown(deepQuotes)
  assert.ok(quoteNode.textContent.includes('deep-quote'))
  assert.ok(maxTagDepth(quoteNode, 'BLOCKQUOTE') <= 16, 'blockquote nesting depth must be capped at 16')

  // Safe plain-paragraph fallback when markdown.js is not loaded
  const bareEnv = createEnv()
  t.after(bareEnv.cleanup)
  bareEnv.load('i18n.js')
  bareEnv.load('panel.js')
  const plainNode = bareEnv.window.dshIcode.panel.markdown('# Plain <script>alert(1)</script>')
  assert.equal(plainNode.querySelector('script'), null)
  assert.equal(plainNode.querySelector('p.di-md-p')?.textContent, '# Plain <script>alert(1)</script>')
})

// ============================================================================
// 8. Regression: workflow-ui live diagram preserves <details>.open, previewFile ignores stale RPC, background refresh catches errors
// ============================================================================
test('workflow-ui live diagram polling preserves user-opened <details>, previewFile ignores stale replies, and background refresh catches errors', async t => {
  const intervalCallbacks = []
  const unhandled = []
  const onUnhandled = err => unhandled.push(err)
  process.on('unhandledRejection', onUnhandled)
  t.after(() => process.off('unhandledRejection', onUnhandled))

  const defer = () => {
    let resolve, reject
    const promise = new Promise((res, rej) => { resolve = res; reject = rej })
    return { promise, resolve, reject }
  }

  let statusCall = 0
  let retryFirstStatusDeferred = null
  const inspectFileDeferred = new Map()

  const env = createEnv(async (method, args = {}) => {
    if (method === 'workflow/status') {
      statusCall++
      const manifest = {
        start: 'n1',
        outputs: ['n2'],
        nodes: [{ id: 'n1', kind: 'agent' }, { id: 'n2', kind: 'python' }],
        edges: [{ src: 'n1', dst: 'n2' }],
      }
      if (statusCall === 1) {
        return {
          revision: 1,
          active: true,
          workflow: 'live-flow',
          outcome: 'running',
          manifest,
          nodes: [
            { node_id: 'n1', attempt: 1, state: 'running', activation_id: 'a1' },
            { node_id: 'n2', attempt: 0, state: 'pending', activation_id: 'a2' },
          ],
          requests: [],
          events: [{ seq: 1, node_id: 'n1', state: 'running' }],
        }
      }
      if (statusCall === 2) {
        return {
          revision: 2,
          active: true,
          workflow: 'live-flow',
          outcome: 'running',
          manifest,
          nodes: [
            { node_id: 'n1', attempt: 1, state: 'running', activation_id: 'a1' },
            { node_id: 'n2', attempt: 1, state: 'running', activation_id: 'a2' },
          ],
          requests: [],
          events: [{ seq: 1, node_id: 'n1', state: 'running' }, { seq: 2, node_id: 'n2', state: 'running' }],
        }
      }
      if (statusCall === 3) {
        return {
          revision: 3,
          active: true,
          workflow: 'live-flow',
          outcome: 'running',
          manifest,
          nodes: [
            { node_id: 'n1', attempt: 1, state: 'awaiting_retry', activation_id: 'a1' },
            { node_id: 'n2', attempt: 1, state: 'running', activation_id: 'a2' },
          ],
          requests: [],
          events: [{ seq: 3, node_id: 'n1', state: 'awaiting_retry' }],
        }
      }
      if (statusCall === 4) {
        retryFirstStatusDeferred = defer()
        return retryFirstStatusDeferred.promise
      }
      if (statusCall === 5) {
        throw new Error('transient polling error')
      }
      return {
        revision: 4,
        active: false,
        workflow: 'live-flow',
        outcome: 'completed',
        manifest,
        nodes: [
          { node_id: 'n1', attempt: 2, state: 'completed', activation_id: 'a1' },
          { node_id: 'n2', attempt: 1, state: 'completed', activation_id: 'a2' },
        ],
        requests: [],
        events: [],
      }
    }
    if (method === 'workflow/retry') return { ok: true }
    if (method === 'workflow/list') return { items: [], sessions: [], live: [], models: [{ id: 'm1', name: 'M1' }], skipped: [], shadowed: [], cwd: '/repo' }
    if (method === 'workflow/inspect') {
      return {
        title: 'Race WF',
        digest: 'd1',
        path: '/wf.py',
        model: 'm1',
        cwd: '/repo',
        builtin: true,
        readable: ['alpha.py', 'beta.py'],
        files: ['alpha.py', 'beta.py'],
        environment: {},
        source: '# root',
        origin: 'builtin',
      }
    }
    if (method === 'workflow/inspectFile') {
      const d = defer()
      inspectFileDeferred.set(args.file, d)
      return d.promise
    }
    return {}
  })
  t.after(env.cleanup)

  env.sandbox.setInterval = fn => { intervalCallbacks.push(fn); return intervalCallbacks.length }
  env.sandbox.clearInterval = () => {}

  env.load('i18n.js')
  env.load('markdown.js')
  env.load('panel.js')
  env.load('views.js')
  env.load('workflow-ui.js')

  const { panel } = env.window.dshIcode
  const host = env.document.createElement('div')
  env.document.body.append(host)
  panel.attach(host)
  panel.bind({
    layout: { selectPanel() {}, panelInfo: { getSnapshot: () => ({ activePanelId: panel.key }) } },
    active: () => 'sess-1',
    service: () => null,
  })

  // 1) Live diagram polling preserves user-opened <details>
  await panel.open('workflow', { sessionId: 'sess-1', key: 'live-poll' })
  await flush(8)
  assert.equal(intervalCallbacks.length, 1, 'live workflow registers polling tick')

  const n1Btn = host.querySelector('[data-node="n1"]')
  assert.ok(n1Btn)
  n1Btn.click()
  const diagramRoot = host.querySelector('.di-flow-viewport').parentElement
  const initialDetails = diagramRoot.querySelector('details')
  assert.ok(initialDetails, 'clicking diagram node opens node details')
  initialDetails.open = true

  // Poll 2: n2 changes while focused n1 stays unchanged -> skip rebuild, keep exact <details> open
  await intervalCallbacks[0]()
  await flush(8)
  assert.strictEqual(diagramRoot.querySelector('details'), initialDetails, 'unchanged focused node must skip rebuilding detail DOM')
  assert.equal(initialDetails.open, true, 'user-opened <details> must remain open across unchanged poll')

  // Poll 3: focused n1 transitions to awaiting_retry -> rebuild updates content AND preserves <details>.open
  await intervalCallbacks[0]()
  await flush(8)
  const updatedDetails = diagramRoot.querySelector('details')
  assert.ok(updatedDetails)
  assert.equal(updatedDetails.open, true, 'user-opened <details> must remain open when focused node updates')
  assert.ok(updatedDetails.textContent.includes('"awaiting_retry"'), 'focused node detail reflects updated node state')

  // Trigger trailing background refresh(false) rejection: poll 4 in-flight + forced refresh from retry button -> poll 5 throws
  const poll4Promise = intervalCallbacks[0]()
  await flush(4)
  const retryBtn = host.querySelector('table button')
  assert.ok(retryBtn, 'awaiting_retry row exposes retry button')
  retryBtn.click()
  await flush(4)
  retryFirstStatusDeferred.resolve({
    revision: 3,
    active: true,
    workflow: 'live-flow',
    outcome: 'running',
    nodes: [],
    requests: [],
    events: [],
  })
  await poll4Promise
  await flush(10)
  assert.deepEqual(unhandled, [], 'trailing background refresh(false) failure must not cause unhandledRejection')

  // 2) previewFile ignores stale out-of-order RPC replies
  await panel.open('workflow', { sessionId: 'sess-1', workflow: 'race-wf' })
  await flush(8)
  const previewSelect = host.querySelectorAll('.di-select').find(sel => sel.options.some(o => o.value === 'alpha.py'))
  assert.ok(previewSelect, 'previewFile renders readable file selector')
  const previewCard = previewSelect.closest('.di-card')
  const previewBtn = previewCard.querySelectorAll('button').find(b => !b.classList.contains('di-select-trigger'))
  assert.ok(previewBtn, 'previewFile renders preview button')

  previewSelect.value = 'alpha.py'
  previewBtn.click()
  await flush(4)
  previewSelect.value = 'beta.py'
  previewBtn.disabled = false
  previewBtn.click()
  await flush(4)

  assert.ok(inspectFileDeferred.has('alpha.py') && inspectFileDeferred.has('beta.py'))
  // Resolve newer beta.py first, then stale alpha.py second
  inspectFileDeferred.get('beta.py').resolve({ source: 'BETA_SOURCE', masked: false })
  await flush(8)
  assert.ok(previewCard.textContent.includes('BETA_SOURCE'))

  inspectFileDeferred.get('alpha.py').resolve({ source: 'STALE_ALPHA_SOURCE', masked: true })
  await flush(8)
  assert.ok(previewCard.textContent.includes('BETA_SOURCE'), 'latest previewFile result must remain rendered')
  assert.ok(!previewCard.textContent.includes('STALE_ALPHA_SOURCE'), 'stale out-of-order previewFile response must be ignored')
})

// ============================================================================
// 9. P0-1 & P1-2: workflow answer immediately dismisses pending-question toast
//    via dismissNotices({ page: 'workflow' }); pages.models hides "Use" button
// ============================================================================
test('workflow answer immediately dismisses pending workflow toast via dismissNotices({ page: "workflow" }) and pages.models hides session-switch button', async t => {
  const rpcCalls = []
  let answered = false

  const env = createEnv()
  t.after(env.cleanup)

  // Provide minimal document properties used by icode-bridge-client.js & support-ui.js
  env.document.baseURI = 'http://127.0.0.1/'
  env.document.hasFocus = () => true

  env.load('i18n.js')
  env.load('icode-bridge-client.js')
  env.window.dshIcode.isIcodeSession = () => true
  env.window.dshIcode.selected = () => true
  env.window.dshIcode.request = async (method, args = {}) => {
    rpcCalls.push({ method, args })
    if (method === 'workflow/status') {
      return {
        revision: answered ? 2 : 1,
        active: !answered,
        workflow: 'guided-tour',
        outcome: answered ? 'completed' : 'awaiting_user',
        manifest: { start: 'n1', outputs: ['n1'], nodes: [{ id: 'n1', kind: 'agent' }], edges: [] },
        nodes: [{ node_id: 'n1', attempt: 1, state: answered ? 'completed' : 'awaiting_user' }],
        requests: answered ? [] : [{
          key: 'q-1',
          node: 'n1',
          questions: [{ question: 'Pick an option', multi_select: false, options: [{ label: 'Proceed', description: 'Continue' }] }],
        }],
        events: [],
      }
    }
    if (method === 'workflow/answer') {
      answered = true
      return { ok: true }
    }
    if (method === 'config/profiles') {
      return {
        model: 'm1',
        defaultModel: 'm1',
        models: [
          { key: 'm1', name: 'Model 1', model: 'm1', provider: 'openai', style: 'openai', context: 128000 },
          { key: 'm2', name: 'Model 2', model: 'm2', provider: 'openai', style: 'openai', context: 128000 },
        ],
        agents: [],
      }
    }
    return {}
  }

  env.load('markdown.js')
  env.load('panel.js')
  env.load('views.js')
  env.load('config-ui.js')
  env.load('workflow-ui.js')
  env.load('support-ui.js')

  const { panel, notice, dismissNotices } = env.window.dshIcode
  const i18n = env.sandbox.__DSH_ICODE_I18N__
  assert.equal(typeof dismissNotices, 'function', 'api.dismissNotices must be exposed')
  assert.equal(typeof panel.dismissNotices, 'function', 'api.panel.dismissNotices must be exposed')

  const host = env.document.createElement('div')
  env.document.body.append(host)
  panel.attach(host)
  panel.bind({
    layout: { selectPanel() {}, panelInfo: { getSnapshot: () => ({ activePanelId: panel.key }) } },
    active: () => 'sess-1',
    service: () => null,
  })

  // Unrelated non-positive notice tagged with a different page must survive workflow dismissal
  const otherNotice = notice('Other notice', false, { page: 'sandbox' })
  assert.equal(otherNotice.dataset.diNoticePage, 'sandbox')

  // Simulate workflow pending-question notification from support-ui.js alert()
  panel.alert({ flow: 'live-q', popup: true, type: 'ask_user' })
  const stack = env.document.querySelector('.di-notice-stack')
  assert.ok(stack, 'expected .di-notice-stack')
  const wfToast = stack.querySelectorAll('.di-notice').find(el => el.dataset.diNoticePage === 'workflow')
  assert.ok(wfToast, 'workflow ask_user alert must tag .di-notice with data-di-notice-page="workflow"')
  assert.equal(wfToast.isConnected, true)

  // Open workflow page and submit the pending answer -> workflow toast must disappear immediately
  await panel.open('workflow', { sessionId: 'sess-1', key: 'live-q' })
  await flush(8)
  const submitBtn = host.querySelectorAll('button').find(b => b.textContent.trim() === i18n.t('k1659'))
  assert.ok(submitBtn, 'expected workflow answer submit button')
  submitBtn.click()
  await flush(10)

  assert.ok(rpcCalls.some(c => c.method === 'workflow/answer' && c.args.requestId === 'q-1'))
  assert.equal(wfToast.isConnected, false, 'pending workflow notice must be dismissed immediately after answer submit')
  assert.equal(otherNotice.isConnected, true, 'unrelated sandbox notice must remain untouched')

  // Verify pages.models hides the "Use" session-switch button and displays the DSH model picker hint
  await panel.open('models', { sessionId: '' })
  await flush(8)
  assert.ok(host.textContent.includes(i18n.t('k1801')), 'models page must show DSH model picker hint (k1801)')
  const modelUseBtn = host.querySelectorAll('button').find(b => b.textContent.trim() === i18n.t('k0446'))
  assert.equal(modelUseBtn, undefined, 'pages.models must not render a "Use" session-switch button')
})
