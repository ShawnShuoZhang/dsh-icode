// Regression tests for Round-2 frontend UI fixes, dead v1 cleanup,
// unified SemVer evaluator, CI hygiene checks, packaging exclusions, and start-desktop.cmd.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import {gzipSync} from 'node:zlib'
import {
  compareSemver as runtimeCompareSemver,
  isSupportedNode,
  parseSemver,
  satisfiesSemver,
} from '../scripts/runtime.js'
import {
  ROOT,
  checkJsRelativeImports,
  checkRepoHygiene,
  extractWorkflowJobs,
  extractWorkflowMatrixNodeVersions,
  findPython,
  satisfies,
  verifyPackageArtifacts,
} from '../scripts/ci/verify.mjs'
import {compareSemver as releaseCompareSemver} from '../scripts/ci/release.mjs'

const I18N_SRC = readFileSync(join(ROOT, 'src', 'i18n.js'), 'utf8')
const CJK_RE = /[\u2018-\u201f\u3000-\u303f\u3400-\u9fff\uff01-\uff60\uffe0-\uffef]/

const makeTempDir = (t, prefix = 'dsh-icode-r2-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  t.after(() => rmSync(dir, {recursive: true, force: true, maxRetries: 4, retryDelay: 100}))
  return dir
}

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

function tarHeader(name, data) {
  const header = Buffer.alloc(512)
  header.write(name, 0, 100, 'latin1')
  header.write('0000644\0', 100, 8, 'latin1')
  header.write('0000000\0', 108, 8, 'latin1')
  header.write('0000000\0', 116, 8, 'latin1')
  header.write(data.length.toString(8).padStart(11, '0') + '\0', 124, 12, 'latin1')
  header.write('00000000000\0', 136, 12, 'latin1')
  header.fill(32, 148, 156)
  header[156] = 48
  header.write('ustar\0', 257, 6, 'latin1')
  header.write('00', 263, 2, 'latin1')
  let sum = 0
  for (const byte of header) sum += byte
  header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'latin1')
  const padded = Buffer.alloc(Math.ceil(data.length / 512) * 512)
  data.copy(padded)
  return Buffer.concat([header, padded])
}

function makeTarGz(entries) {
  return gzipSync(Buffer.concat([...entries.map(([name, data]) => tarHeader(name, Buffer.from(data))), Buffer.alloc(1024)]))
}

// Minimal DOM node helper for VM UI unit tests.
function makeNode(tag, attrs = {}, ...children) {
  const listeners = new Map()
  const classes = new Set((attrs.class || '').split(/\s+/).filter(Boolean))
  const attributes = new Map()
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class' || k === 'onclick') continue
    attributes.set(k, String(v))
  }
  const node = {
    tagName: String(tag).toUpperCase(),
    attrs,
    children: [],
    dataset: {},
    style: {},
    disabled: false,
    hidden: false,
    value: attrs.value ?? '',
    checked: !!attrs.checked,
    textContent: '',
    scrollTop: 0,
    selectedOptions: [{textContent: ''}],
    classList: {
      add: (...c) => c.forEach(x => classes.add(x)),
      toggle: (c, force) => (force === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (force ? classes.add(c) : classes.delete(c))),
      has: c => classes.has(c),
    },
    onclick: attrs.onclick || null,
    oninput: null,
    onchange: null,
    setAttribute(k, v) { attributes.set(k, String(v)) },
    getAttribute(k) { return attributes.get(k) ?? null },
    removeAttribute(k) { attributes.delete(k) },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, [])
      listeners.get(type).push(fn)
    },
    dispatch(type, ev = {}) {
      for (const fn of listeners.get(type) || []) fn(ev)
      if (type === 'click' && typeof node.onclick === 'function') return node.onclick(ev)
      if (type === 'input' && typeof node.oninput === 'function') return node.oninput(ev)
      if (type === 'change' && typeof node.onchange === 'function') return node.onchange(ev)
    },
    append(...items) {
      for (const item of items.flat(Infinity)) {
        if (item == null || item === false) continue
        node.children.push(item)
      }
    },
    replaceChildren(...items) {
      node.children = []
      node.append(...items)
    },
    querySelector(sel) {
      const m = /^\[([^=\]]+)\]$/.exec(sel)
      const visit = cur => {
        if (!cur || typeof cur !== 'object') return null
        if (m && cur.getAttribute?.(m[1]) != null) return cur
        for (const ch of cur.children || []) {
          const hit = visit(ch)
          if (hit) return hit
        }
        return null
      }
      return visit(node)
    },
    focus() {},
    select() {},
    scrollIntoView() {},
    setRangeText(str) { node.value = (node.value || '') + str },
  }
  node.append(...children)
  if (children.length === 1 && typeof children[0] === 'string') node.textContent = children[0]
  return node
}

function collectNodes(root, pred, acc = []) {
  if (!root || typeof root !== 'object') return acc
  if (pred(root)) acc.push(root)
  for (const ch of root.children || []) collectNodes(ch, pred, acc)
  return acc
}

function createPanelSandbox(scriptRel, {confirmReplies = [], extraGlobals = {}, omitCrypto = false} = {}) {
  const storageMap = new Map()
  const localStorage = {
    getItem: k => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => { storageMap.set(k, String(v)) },
    removeItem: k => { storageMap.delete(k) },
  }
  const pages = {}
  const notifications = []
  const confirmCalls = []
  const dispatchedEvents = []
  const confirmFn = msg => {
    confirmCalls.push(String(msg))
    return confirmReplies.length ? confirmReplies.shift() : true
  }
  const e = (tag, attrs = {}, ...children) => makeNode(tag, attrs, ...children)
  const makeBtn = (label, fn) => {
    const text = Array.isArray(label) ? label.filter(x => typeof x === 'string').join('') : String(label ?? '')
    const btn = makeNode('button', {onclick: fn}, text)
    btn.label = text
    return btn
  }
  const panel = {
    pages,
    titles: {hooks: 'Hooks', skills: 'Skills', shortcuts: 'Shortcuts'},
    e,
    p: text => e('p', {}, text),
    small: text => e('small', {}, text ?? ''),
    row: (...items) => e('div', {class: 'di-row'}, ...items),
    stack: (...items) => e('div', {class: 'di-stack'}, ...items),
    card: (...items) => e('div', {class: 'di-card'}, ...items),
    title: text => e('h4', {}, text),
    pre: val => e('pre', {}, typeof val === 'string' ? val : JSON.stringify(val)),
    more: (label, ...items) => e('details', {}, e('summary', {}, label), ...items),
    field: (label, el) => e('label', {}, label, el),
    input: (placeholder, value = '') => { const n = e('input', {placeholder, value}); n.value = value; return n },
    area: (placeholder, value = '') => { const n = e('textarea', {placeholder, value}); n.value = value; return n },
    select: (entries, value = '', onChange) => {
      const n = e('div', {role: 'combobox', value})
      n.value = value
      n.options = entries
      n.onchange = onChange || null
      return n
    },
    button: (label, fn) => makeBtn(label, fn),
    primary: (label, fn) => makeBtn(label, fn),
    danger: (label, fn) => makeBtn(label, fn),
    action: (_icon, label, fn) => makeBtn(label, fn),
    backTo: (label, fn) => makeBtn(label, fn),
    jump: (_target, label) => makeBtn(label, () => {}),
    notify: msg => notifications.push(String(msg)),
    error: () => {},
    code: text => e('code', {}, text),
    name: text => e('strong', {}, text),
    filler: () => e('span', {class: 'di-fill'}),
    empty: text => e('div', {class: 'di-empty'}, text),
    warn: text => e('div', {class: 'di-warn'}, text),
    download: () => {},
    close: () => {},
    handle: async () => {},
    copy: async () => true,
    jsonValue: (raw, _label, fallback) => (raw.trim() ? JSON.parse(raw) : fallback),
    print: val => JSON.stringify(val, null, 2),
    lazyMap: spec => new Proxy({}, {
      get: (_, key) => (Object.hasOwn(spec, key) ? spec[key]() : undefined),
      ownKeys: () => Object.keys(spec),
      getOwnPropertyDescriptor: (_, key) => (Object.hasOwn(spec, key) ? {enumerable: true, configurable: true, value: spec[key]()} : undefined),
    }),
    columns: (...items) => e('div', {class: 'di-cols'}, ...items),
    check: (label, initial = false) => {
      const box = e('input', {type: 'checkbox', checked: initial})
      box.checked = !!initial
      return {box, node: e('label', {}, box, label)}
    },
    control: (label, initial, opts = {}) => {
      const el = opts.list ? panel.select(opts.list, initial ?? '') : panel.input(label, initial == null ? '' : String(initial))
      el.selectedOptions = [{textContent: String(initial ?? '')}]
      return {
        element: el,
        node: e('div', {}, label, el),
        read: () => (opts.json ? JSON.parse(el.value || '{}') : opts.number ? Number(el.value) : el.value),
      }
    },
    pick: () => e('button', {}, 'pick'),
    service: () => null,
    icon: name => e('span', {'data-icon': name}),
    modelOptions: models => (models || []).map(m => [m.id, m.name || m.id]),
    notificationButton: () => e('button', {}, 'notify'),
  }
  const win = {
    dshIcode: {isIcode: true, panel},
    localStorage,
    confirm: confirmFn,
    CSS: {supports: () => true},
    CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail } },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent(ev) { dispatchedEvents.push(ev) },
    setTimeout,
    clearTimeout,
    queueMicrotask,
    console,
    ...extraGlobals,
  }
  if (!omitCrypto && !('crypto' in extraGlobals)) win.crypto = globalThis.crypto
  win.window = win
  win.globalThis = win
  vm.runInNewContext(I18N_SRC, win, {filename: join(ROOT, 'src', 'i18n.js')})
  const scriptSrc = readFileSync(join(ROOT, scriptRel), 'utf8')
  vm.runInNewContext(scriptSrc, win, {filename: join(ROOT, scriptRel)})
  return {win, pages, storageMap, notifications, confirmCalls, dispatchedEvents}
}

test('aside-ui.js: onInput ignores React SyntheticEvent, normalizes draft.thread, and persists clean JSON', async () => {
  const {win, pages, storageMap} = createPanelSandbox('src/aside-ui.js')
  // Minimal synchronous React harness supporting hooks and re-render inspection.
  let states = []
  let refs = []
  let stateIdx = 0
  let refIdx = 0
  let latestVdom = null
  let currentComponent = null
  let currentProps = null
  const render = (Comp, props) => {
    currentComponent = Comp
    currentProps = props
    stateIdx = 0
    refIdx = 0
    latestVdom = Comp(props)
    return latestVdom
  }
  const react = {
    createElement: (type, props, ...children) => ({type, props: props || {}, children: children.flat(Infinity).filter(c => c != null && c !== false)}),
    useState: init => {
      const idx = stateIdx++
      if (!(idx in states)) states[idx] = typeof init === 'function' ? init() : init
      const setState = val => {
        states[idx] = typeof val === 'function' ? val(states[idx]) : val
      }
      return [states[idx], setState]
    },
    useRef: init => {
      const idx = refIdx++
      if (!(idx in refs)) refs[idx] = {current: init}
      return refs[idx]
    },
    useLayoutEffect: fn => { fn() },
    useEffect: () => {},
  }
  const ui = {
    Tooltip: 'Tooltip',
    Button: 'Button',
    Menu: 'Menu',
    UserMessageBubble: 'UserMessageBubble',
    IconCheckOutlineRegular: 'IconCheck',
    IconCopyOutlineRegular: 'IconCopy',
    IconQuoteOutlineRegular: 'IconQuote',
    IconQueueOutlineRegular: 'IconQueue',
    IconChevronDownOutlineRegular: 'IconChevron',
    IconStopFillRegular: 'IconStop',
    IconSendOutlineMedium: 'IconSend',
  }
  const expandVdom = vnode => {
    if (!vnode || typeof vnode !== 'object') return vnode
    if (typeof vnode.type === 'function') return expandVdom(vnode.type(vnode.props))
    return {...vnode, children: (vnode.children || []).map(expandVdom)}
  }
  const findVnode = (vnode, pred) => {
    if (!vnode || typeof vnode !== 'object') return null
    if (pred(vnode)) return vnode
    for (const ch of vnode.children || []) {
      const hit = findVnode(ch, pred)
      if (hit) return hit
    }
    return null
  }
  let rootComp = null
  const createRoot = () => ({
    render(el) {
      rootComp = el
      render(el.type, el.props)
    },
    unmount() {},
  })
  win.dshIcode.panel.installAside(react, {createRoot}, ui)

  const sideCalls = []
  const abort = new AbortController()
  await pages.btw({
    sessionId: 'sess-aside-1',
    session: async (_method, params) => {
      sideCalls.push(params)
      return {history: [{thread: 't-123', question: 'Prior question', answer: 'Prior answer', time: Date.now()}], pending: []}
    },
    show: () => {},
    args: '',
    tick: () => {},
    live: () => true,
    signal: abort.signal,
    frame: makeNode('div'),
    errorBar: makeNode('div'),
  })

  const tree1 = expandVdom(latestVdom)
  const textarea = findVnode(tree1, n => n.type === 'textarea')
  assert.ok(textarea, 'Aside must render a textarea')
  // Attach mock textarea element to ref and type draft text.
  const boxEl = {value: 'hello aside draft', focus() {}, setRangeText() {}}
  textarea.props.ref.current = boxEl

  // Simulate React passing a circular SyntheticEvent to onInput!
  const syntheticEvent = {type: 'input', target: boxEl, nativeEvent: {}}
  syntheticEvent.self = syntheticEvent
  assert.doesNotThrow(() => textarea.props.onInput(syntheticEvent))

  const stored1 = storageMap.get('dsh-icode:btw-draft:sess-aside-1')
  assert.ok(stored1, 'draft must be serialized cleanly to localStorage')
  assert.deepEqual(JSON.parse(stored1), {text: 'hello aside draft', thread: ''})

  // Select a thread via ThreadPicker, then fire onInput with circular SyntheticEvent again.
  const pickerMenu = findVnode(tree1, n => n.type === 'Menu')
  assert.ok(pickerMenu, 'ThreadPicker Menu must exist')
  pickerMenu.props.onSelect('t-123')
  render(rootComp.type, rootComp.props)
  const tree2 = expandVdom(latestVdom)
  const textarea2 = findVnode(tree2, n => n.type === 'textarea')
  textarea2.props.ref.current = boxEl
  boxEl.value = 'follow-up question'
  textarea2.props.onInput(syntheticEvent)

  const stored2 = JSON.parse(storageMap.get('dsh-icode:btw-draft:sess-aside-1'))
  assert.deepEqual(stored2, {text: 'follow-up question', thread: 't-123'})

  // Send button must transmit string thread 't-123' (never SyntheticEvent).
  const sendBtn = findVnode(tree2, n => n.type === 'button' && n.props.className === 'di-icon di-send')
  assert.ok(sendBtn, 'Send button must exist')
  sendBtn.props.onClick()
  await new Promise(r => setTimeout(r, 10))
  const sentPayload = sideCalls.at(-1)
  assert.deepEqual({...sentPayload}, {question: 'follow-up question', thread: 't-123'})
  assert.equal(storageMap.has('dsh-icode:btw-draft:sess-aside-1'), false, 'acknowledged draft is cleared')
})

test('resources-ui.js: safe randomId fallback without crypto.randomUUID and global Reload uses backend/refresh', async () => {
  const {win, pages} = createPanelSandbox('src/resources-ui.js', {omitCrypto: true, extraGlobals: {crypto: undefined}})
  const tr = win.__DSH_ICODE_I18N__.t
  const calls = []
  const sessionCalls = []
  const navCalls = []
  let shown = []

  const makeCtx = () => ({
    call: async (method, params) => {
      calls.push([method, params])
      if (method === 'resource/list' && params.kind === 'hooks') {
        return {files: [], roots: {global: '/g', workdir: '/w'}, events: [], eligible: true, diagnostics: [], executions: []}
      }
      if (method === 'resource/list') {
        return {
          entries: [{name: 'demo-skill', scope: 'global', description: 'Demo', path: '/g/demo'}],
          roots: {global: '/g'},
          issues: [],
          enabled: true,
          agent: 'Code',
        }
      }
      return {ok: true}
    },
    session: async (method, params) => {
      sessionCalls.push([method, params])
      return {records: [], dropped: 0}
    },
    show: (...nodes) => { shown = nodes },
    go: async (target, opts) => { navCalls.push([target, opts]) },
    run: async () => { throw new Error('global Reload must not invoke session-bound run(/reload)') },
    args: '',
  })

  // 1. Skills submit uses fallback randomId when globalThis.crypto is undefined.
  await pages.skills(makeCtx())
  const skillButtons = collectNodes(makeNode('div', {}, ...shown), n => n.tagName === 'BUTTON')
  const runSkillBtn = skillButtons.find(b => b.label === tr('k1046'))
  assert.ok(runSkillBtn, 'Skill run button must exist')
  await runSkillBtn.dispatch('click')
  const promptCall = sessionCalls.find(([m]) => m === 'prompt')
  assert.ok(promptCall, 'Skill submit must send session prompt')
  assert.match(promptCall[1].requestId, /^id-[a-z0-9]+-[a-z0-9]+$/)

  // 2. Global Reload buttons on hooks, skills, and shortcuts call backend/refresh instead of run('/reload').
  for (const kind of ['hooks', 'skills', 'shortcuts']) {
    calls.length = 0
    navCalls.length = 0
    shown = []
    await pages[kind](makeCtx())
    const buttons = collectNodes(makeNode('div', {}, ...shown), n => n.tagName === 'BUTTON')
    const reloadBtn = buttons.find(b => b.label === tr('k0453'))
    assert.ok(reloadBtn, `${kind} page must render a Reload button`)
    await reloadBtn.dispatch('click')
    assert.deepEqual(
      calls.filter(([m]) => m === 'backend/refresh').map(([m, p]) => [m, {...p}]),
      [['backend/refresh', {}]],
      `${kind} Reload must invoke backend/refresh`,
    )
    assert.deepEqual(navCalls, [[kind, undefined]], `${kind} Reload must re-open ${kind}`)
  }
})

test('settings-ui.js and theme-ui.js: saveSettingsWithCleanup handles two-step cleanup confirm, cancel, and changed-scope error', async () => {
  // Test settings-ui.js cleanup confirm path.
  const settingsBox = createPanelSandbox('src/settings-ui.js', {confirmReplies: [true, true]})
  const saveCalls = []
  const navs = []
  const actions = makeNode('div')
  let dirtyFn = null
  await settingsBox.pages.settings({
    args: 'general',
    filter: '',
    actions,
    frame: makeNode('div'),
    signal: new AbortController().signal,
    live: () => true,
    onDirty: fn => { dirtyFn = fn },
    show: () => {},
    go: async (page, opts) => { navs.push([page, opts]) },
    call: async (method, payload) => {
      if (method === 'config/settings') {
        return {
          revision: 'rev-1',
          path: '/tmp/settings.toml',
          models: [{id: 'm1', name: 'Model 1'}],
          defaultModel: 'm1',
          sessionModel: 'm1',
          agents: ['Code'],
          marker: 'x',
          fields: [{key: 'ui.theme', label: 'Theme', value: 'dark', default: 'dark', group: 'ui', kind: 'STRING', source: 'USER', apply: 'LIVE', workdir: false}],
        }
      }
      if (method === 'config/saveSettings') {
        saveCalls.push(payload)
        return payload.cleanup ? {} : {cleanup: {retention_days: 7}}
      }
      return {}
    },
  })
  // Simulate editing the setting value and clicking Save.
  assert.equal(dirtyFn(), false)
  // Find input via a fresh render with show capture so we can mutate it cleanly.
  const shownSettings = []
  const saveCalls2 = []
  const navs2 = []
  const actions2 = makeNode('div')
  const settingsBox2 = createPanelSandbox('src/settings-ui.js', {confirmReplies: [true, true]})
  await settingsBox2.pages.settings({
    args: 'general',
    filter: '',
    actions: actions2,
    frame: makeNode('div'),
    signal: new AbortController().signal,
    live: () => true,
    onDirty: () => {},
    show: (...nodes) => shownSettings.push(...nodes),
    go: async (page, opts) => navs2.push([page, opts]),
    call: async (method, payload) => {
      if (method === 'config/settings') {
        return {
          revision: 'rev-2',
          path: '/tmp/settings.toml',
          models: [{id: 'm1', name: 'Model 1'}],
          defaultModel: 'm1',
          sessionModel: 'm1',
          agents: ['Code'],
          marker: 'x',
          fields: [{key: 'ui.theme', label: 'Theme', value: 'dark', default: 'dark', group: 'ui', kind: 'STRING', source: 'USER', apply: 'LIVE', workdir: false}],
        }
      }
      if (method === 'config/saveSettings') {
        saveCalls2.push(payload)
        return payload.cleanup ? {} : {cleanup: {retention_days: 7}}
      }
      return {}
    },
  })
  const inputEl = collectNodes(makeNode('div', {}, ...shownSettings), n => n.tagName === 'INPUT' && n.attrs.type !== 'checkbox')[0]
  assert.ok(inputEl)
  inputEl.value = 'light'
  const saveBtn = collectNodes(actions2, n => n.tagName === 'BUTTON')[0]
  await saveBtn.dispatch('click')
  assert.equal(saveCalls2.length, 2)
  assert.equal(saveCalls2[0].cleanup, undefined)
  assert.deepEqual(saveCalls2[1].cleanup, {retention_days: 7})
  assert.equal(navs2.length, 1)
  assert.equal(settingsBox2.notifications.length, 1)

  // Test theme-ui.js cleanup cancel + changed-scope rejection.
  for (const scenario of ['cancel', 'changed']) {
    const replies = scenario === 'cancel' ? [true, false] : [true, true]
    const themeBox = createPanelSandbox('src/theme-ui.js', {confirmReplies: replies})
    const themeSaves = []
    const themeNavs = []
    let themeShown = []
    await themeBox.pages.palette({
      selected: 'nord',
      edit: false,
      clone: false,
      show: (...nodes) => { themeShown = nodes },
      go: async (...args) => themeNavs.push(args),
      call: async (method, payload) => {
        if (method === 'config/themes' && payload.action === 'list') {
          return {user: [], builtin: ['dark', 'nord'], folder: '/themes', warnings: []}
        }
        if (method === 'config/themes' && payload.action === 'open') {
          return {builtin: true, revision: 'r1', data: {dark: true}, palette: {primary: '#fff', background: '#000', foreground: '#eee'}}
        }
        if (method === 'config/settings') {
          return {revision: 's-rev', fields: [{key: 'ui.theme', value: 'dark'}]}
        }
        if (method === 'config/saveSettings') {
          themeSaves.push(payload)
          return {cleanup: {retention_days: 14}}
        }
        return {}
      },
    })
    const applyBtn = collectNodes(makeNode('div', {}, ...themeShown), n => n.tagName === 'BUTTON' && /应用|Apply|设为当前/i.test(n.label))[0]
    assert.ok(applyBtn, 'theme viewer must show Apply button for non-active palette')
    if (scenario === 'cancel') {
      await applyBtn.dispatch('click')
      assert.equal(themeSaves.length, 1, 'cancelled cleanup must stop after first call')
      assert.equal(themeNavs.length, 0)
    } else {
      await assert.rejects(() => applyBtn.dispatch('click'), /清理范围已变化|Cleanup scope changed/)
      assert.equal(themeSaves.length, 2)
      assert.equal(themeNavs.length, 0)
    }
  }
})

test('modified UI files have zero raw CJK, zero native <select>, and all functions <= 80 lines; dead v1 files removed', () => {
  assert.equal(existsSync(join(ROOT, 'src', 'editor-keys.js')), false, 'src/editor-keys.js must be deleted')
  assert.equal(existsSync(join(ROOT, 'src', 'sidebar.css')), false, 'src/sidebar.css must be deleted')

  for (const rel of ['src/aside-ui.js', 'src/resources-ui.js', 'src/theme-ui.js', 'src/settings-ui.js']) {
    const src = readFileSync(join(ROOT, rel), 'utf8')
    const lines = src.split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      if (!/^\s*(?:\/\/|\*|\/\*)/.test(lines[i])) {
        assert.equal(CJK_RE.test(lines[i]), false, `${rel}:${i + 1} must not contain raw CJK`)
      }
    }
    assert.doesNotMatch(src, /<select\b|createElement\s*\(\s*['"]select['"]|e\s*\(\s*['"]select['"]/i, `${rel} must not use native <select>`)
    for (let i = 0; i < lines.length; i++) {
      if (/\b(?:function\s+\w+|pages\.\w+\s*=|const\s+\w+\s*=\s*(?:async\s*)?\([^)]*\)\s*=>)/.test(lines[i])) {
        let depth = 0
        let started = false
        let end = i
        for (let j = i; j < lines.length; j++) {
          for (const ch of lines[j]) {
            if (ch === '{') { depth++; started = true }
            else if (ch === '}') depth--
          }
          if (started && depth === 0) { end = j; break }
        }
        const length = end - i + 1
        assert.ok(length <= 80, `${rel}:${i + 1} exceeds 80 lines (${length} lines): ${lines[i].trim()}`)
      }
    }
  }
})

test('unified SemVer evaluator in runtime.js handles all operators, compound ranges, unions, and prereleases', () => {
  assert.equal(releaseCompareSemver, runtimeCompareSemver, 'release.mjs must reuse runtime.js compareSemver')
  assert.deepEqual(parseSemver('v24.22.3-rc.1+build.4'), {core: [24, 22, 3], prerelease: ['rc', '1']})
  assert.equal(parseSemver('not-a-version'), null)

  // Compound AND comparators and || unions.
  assert.equal(satisfiesSemver('24.22.3', '>=24.22.3 <25.0.0'), true)
  assert.equal(satisfiesSemver('25.0.0', '>=24.22.3 <25.0.0'), false)
  assert.equal(satisfiesSemver('24.22.2', '>=24.22.3 <25.0.0'), false)
  assert.equal(satisfiesSemver('2.0.5', '>=1.0.0 <1.2.0 || >=2.0.0 <=2.0.5'), true)
  assert.equal(satisfiesSemver('2.0.6', '>=1.0.0 <1.2.0 || >=2.0.0 <=2.0.5'), false)
  assert.equal(satisfiesSemver('1.2.4', '>1.2.3 <1.2.5'), true)
  assert.equal(satisfiesSemver('1.2.3', '>1.2.3 <1.2.5'), false)
  assert.equal(satisfiesSemver('1.2.3', '=1.2.3'), true)
  assert.equal(satisfiesSemver('1.2.3', '1.2.3'), true)

  // Prerelease isolation: prereleases NEVER satisfy non-prerelease ranges.
  assert.equal(satisfiesSemver('24.22.3-rc.1', '^24.22.3 || >=26.13.1'), false)
  assert.equal(satisfiesSemver('24.22.4-alpha.1', '^24.22.3'), false)
  assert.equal(satisfiesSemver('26.13.1-beta.0', '>=26.13.1'), false)
  assert.equal(satisfiesSemver('2.0.0-alpha.1', '^1.2.3-alpha.1'), false)
  assert.equal(satisfiesSemver('1.3.0-alpha.1', '^1.2.3-alpha.1'), false)
  assert.equal(isSupportedNode('24.22.4-rc.1'), false)
  assert.equal(isSupportedNode('garbage'), false)

  // Prerelease bounds on matching [major, minor, patch] tuple compare via SemVer 2.0.0 precedence.
  assert.equal(satisfiesSemver('1.2.3-alpha.2', '^1.2.3-alpha.1'), true)
  assert.equal(satisfiesSemver('1.2.3-alpha.0', '^1.2.3-alpha.1'), false)
  assert.equal(satisfiesSemver('1.2.3-rc.10', '>=1.2.3-rc.2'), true)
  assert.equal(satisfiesSemver('1.2.3-rc.1', '>=1.2.3-rc.2'), false)
  assert.equal(satisfiesSemver('1.2.3-beta.1', '>=1.2.3-alpha.1 <1.2.3-rc.1'), true)
  assert.equal(satisfiesSemver('1.2.3', '^1.2.3-alpha.1'), true)
  assert.equal(satisfiesSemver('0.4.0-rc.2', '0.4.0-rc.2'), true)
  assert.equal(satisfiesSemver('0.4.0-rc.1', '0.4.0-rc.2'), false)

  // verify.mjs satisfies delegates to runtime.js and rejects malformed branches even if an earlier branch matches.
  assert.equal(satisfies('24.22.3-rc.1', '^24.22.3'), false)
  assert.throws(() => satisfies('24.22.3', '24.22.3 || >=bogus'), /Unsupported engines\.node/)
  assert.throws(() => satisfies('bad-ver', '^24.22.3'), /Not a numeric Node version/)
})

test('verify.mjs: checkJsRelativeImports matches combined default+named imports and checkRepoHygiene enforces per-job timeout & node-only matrix', t => {
  const dir = makeTempDir(t, 'dsh-icode-verify-r2-')
  mkdirSync(join(dir, 'src'), {recursive: true})
  writeFileSync(join(dir, 'src', 'real.js'), 'export default 1\nexport const bar = 2\n')
  writeFileSync(join(dir, 'src', 'good.js'), [
    "import Foo, { bar } from './real.js'",
    "import Baz, {",
    "  bar as b2,",
    "} from './real.js'",
    "export const msg = \"loaded from './does-not-exist.js'\"",
    '',
  ].join('\n'))
  assert.equal(checkJsRelativeImports(dir), 2)

  writeFileSync(join(dir, 'src', 'bad.js'), "import Foo, { missing } from './missing.js'\n")
  assert.throws(() => checkJsRelativeImports(dir), /unresolved relative import "\.\/missing\.js" in src\/bad\.js/)

  const makeHygieneRepo = workflowYml => {
    const repo = makeTempDir(t, 'dsh-icode-wf-')
    mkdirSync(join(repo, '.github', 'workflows'), {recursive: true})
    mkdirSync(join(repo, 'src'), {recursive: true})
    writeFileSync(join(repo, 'package.json'), readFileSync(join(ROOT, 'package.json')))
    writeFileSync(join(repo, 'package-lock.json'), readFileSync(join(ROOT, 'package-lock.json')))
    writeFileSync(join(repo, 'start.cmd'), '@echo off\r\necho ok\r\n')
    writeFileSync(join(repo, 'start-desktop.cmd'), '@echo off\r\necho ok\r\n')
    writeFileSync(join(repo, 'README.md'), '# ok\n')
    writeFileSync(join(repo, 'src', 'index.js'), 'export {}\n')
    writeFileSync(join(repo, '.github', 'workflows', 'ci.yml'), workflowYml)
    return repo
  }

  // Python matrix array ('3.14.9') must NOT trigger false positive against engines.node.
  const pythonMatrixYml = [
    'name: CI',
    'on: push',
    'permissions:',
    '  contents: read',
    'jobs:',
    '  test:',
    '    runs-on: ubuntu-latest',
    '    timeout-minutes: 15',
    '    strategy:',
    '      matrix:',
    '        python:',
    "          - '3.14.9'",
    '        node:',
    "          - '24.22.3'",
    "          - '26.13.1'",
    '    steps:',
    '      - uses: actions/checkout@v7',
    '        with:',
    '          persist-credentials: false',
    '      - run: echo ok',
    '',
  ].join('\n')
  assert.deepEqual(extractWorkflowMatrixNodeVersions(pythonMatrixYml), ['24.22.3', '26.13.1'])
  assert.equal(extractWorkflowJobs(pythonMatrixYml).length, 1)
  assert.match(checkRepoHygiene(makeHygieneRepo(pythonMatrixYml), findPython()).detail, /secret-free/)

  // Missing timeout-minutes on a SECOND job must fail (even when job 1 declares it and job 2 has step-level timeout).
  const missingSecondTimeoutYml = [
    'name: CI',
    'on: push',
    'permissions:',
    '  contents: read',
    'jobs:',
    '  first:',
    '    runs-on: ubuntu-latest',
    '    timeout-minutes: 10',
    '    steps:',
    '      - run: echo 1',
    '  second:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - name: Step only timeout',
    '        timeout-minutes: 5',
    '        run: echo 2',
    '',
  ].join('\n')
  assert.throws(
    () => checkRepoHygiene(makeHygieneRepo(missingSecondTimeoutYml), findPython()),
    /job "second" must declare timeout-minutes/,
  )

  // Unsupported Node version in flow-array matrix must still be rejected.
  const badNodeMatrixYml = pythonMatrixYml.replace(
    "        node:\n          - '24.22.3'\n          - '26.13.1'",
    "        node: ['24.22.3', '20.10.0']",
  )
  assert.throws(
    () => checkRepoHygiene(makeHygieneRepo(badNodeMatrixYml), findPython()),
    /matrix Node 20\.10\.0 is outside package\.json engines\.node/,
  )
})

test('gitignore, package.py and verifyPackageArtifacts block live-llm.json, .DS_Store, .pytest_cache and *.swp', t => {
  const gitignore = readFileSync(join(ROOT, '.gitignore'), 'utf8')
  for (const entry of ['tests/qa/live-llm.json', '.DS_Store', '.pytest_cache/', '*.swp']) {
    assert.ok(gitignore.split(/\r?\n/).includes(entry), `.gitignore missing ${entry}`)
  }

  const py = findPython()
  const fixtureDir = makeTempDir(t, 'dsh-icode-pkg-excl-')
  mkdirSync(join(fixtureDir, 'tests', 'qa'), {recursive: true})
  mkdirSync(join(fixtureDir, 'src'), {recursive: true})
  mkdirSync(join(fixtureDir, '.pytest_cache'), {recursive: true})
  writeFileSync(join(fixtureDir, 'tests', 'qa', 'live-llm.json'), '{"apiKey":"secret"}')
  writeFileSync(join(fixtureDir, 'tests', 'qa', 'live-llm.example.json'), '{"apiKey":""}')
  writeFileSync(join(fixtureDir, 'src', '.DS_Store'), 'junk')
  writeFileSync(join(fixtureDir, 'src', 'index.js.swp'), 'swap')
  writeFileSync(join(fixtureDir, '.pytest_cache', 'README.md'), 'cache')

  const pyCheck = [
    'import importlib.util, json, sys',
    'from pathlib import Path, PurePosixPath',
    'spec = importlib.util.spec_from_file_location("pkg", sys.argv[1])',
    'mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)',
    'blocked = ["tests/qa/live-llm.json", ".DS_Store", "src/.DS_Store", ".pytest_cache/x", "tests/.pytest_cache/y", "src/a.js.swp"]',
    'for p in blocked:',
    '    assert mod._is_generated(PurePosixPath(p)), f"expected excluded: {p}"',
    'assert not mod._is_generated(PurePosixPath("tests/qa/live-llm.example.json"))',
    'req = mod.required_resources(Path(sys.argv[2]))',
    'for p in ["tests/qa/live-llm.json", "src/.DS_Store", "src/index.js.swp", ".pytest_cache/README.md"]:',
    '    assert p not in req, f"leaked into required_resources: {p}"',
    'assert "tests/qa/live-llm.example.json" in req',
    'print("PKG_EXCL_OK")',
  ].join('\n')
  const res = spawnSync(py.command, ['-I', '-B', '-X', 'utf8', '-c', pyCheck, join(ROOT, 'scripts', 'package.py'), fixtureDir], {encoding: 'utf8'})
  assert.equal(res.status, 0, res.stdout + res.stderr)
  assert.match(res.stdout, /PKG_EXCL_OK/)

  // verifyPackageArtifacts must also reject leaked files in a tampered .tgz.
  const required = [
    'package.json', 'src/index.js', 'src/client.js', 'backend/main.py',
    'tests/fixtures/echo/package.json', 'tests/run-web.js', 'docs/DETAIL.md', 'docs/COVERAGE.md',
    'start.cmd', 'start-desktop.cmd', 'scripts/ci/verify.mjs', 'tests/ci/verify.test.js',
  ]
  for (const leaked of ['tests/qa/live-llm.json', 'src/.DS_Store', '.pytest_cache/v', 'src/foo.swp']) {
    const dir = makeTempDir(t, 'dsh-icode-tgz-leak-')
    const dist = join(dir, 'dist')
    mkdirSync(dist)
    const base = 'dsh-icode-1.2.3'
    const tgz = makeTarGz([...required, leaked].map(n => ['package/' + n, 'x']))
    const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('zip')])
    writeFileSync(join(dist, base + '.tgz'), tgz)
    writeFileSync(join(dist, base + '.zip'), zip)
    writeFileSync(join(dist, base + '.sha256'), `${sha256(zip)}  ${base}.zip\n${sha256(tgz)}  ${base}.tgz\n`)
    assert.throws(
      () => verifyPackageArtifacts(dir, {name: 'dsh-icode', version: '1.2.3'}),
      /unexpected generated\/local archive member/,
      `expected verifyPackageArtifacts to reject ${leaked}`,
    )
  }
})

test('start-desktop.cmd preserves CRLF, forwards unknown args, strips DSH_DESKTOP_EXE quotes, and picks first match', () => {
  const raw = readFileSync(join(ROOT, 'start-desktop.cmd'))
  assert.notEqual(raw[0], 0xef, 'start-desktop.cmd must not have a UTF-8 BOM')
  let crlfCount = 0
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === 0x0a) {
      assert.equal(raw[i - 1], 0x0d, `bare LF at byte ${i}`)
      crlfCount++
    }
  }
  assert.ok(crlfCount >= 20)
  const text = raw.toString('utf8')

  // Only default action=start when %~1 is empty; forward unrecognized args (e.g. --help) to desktop.js.
  assert.match(text, /set "action=%~1"\r\nif "%~1"=="" set "action=start"/)
  assert.match(text, /"%DSH_DESKTOP_EXE%" scripts\\desktop\.js "%action%"/)
  assert.match(text, /node\.exe scripts\\desktop\.js "%action%"/)

  // Strip surrounding quotes from DSH_DESKTOP_EXE before existence check.
  const stripIdx = text.indexOf('if defined DSH_DESKTOP_EXE set "DSH_DESKTOP_EXE=%DSH_DESKTOP_EXE:"=%"')
  const existIdx = text.indexOf('if defined DSH_DESKTOP_EXE if not exist "%DSH_DESKTOP_EXE%"')
  assert.ok(stripIdx > 0 && existIdx > stripIdx, 'DSH_DESKTOP_EXE quote stripping must precede if not exist check')

  // Jump goto bundled on FIRST match inside for %%D so %LOCALAPPDATA%\Programs wins over %ProgramFiles%.
  assert.match(
    text,
    /for %%D in \("%LOCALAPPDATA%\\Programs\\DeepSeek Harness" "%LOCALAPPDATA%\\DeepSeek Harness" "%ProgramFiles%\\DeepSeek Harness"\) do \(\r\n\s+if exist "%%~D\\DeepSeek Harness\.exe" \(\r\n\s+set "DSH_DESKTOP_EXE=%%~D\\DeepSeek Harness\.exe"\r\n\s+goto bundled\r\n\s+\)\r\n\)/,
  )
})
