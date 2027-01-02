// Runs before DSH installs its connection service. Only the iCode document
// gets a different transport. Its model, navigation and drafts are independent.
(() => {
  const tr = globalThis.__DSH_ICODE_I18N__.t
  const ACTIVE_KEY = 'dsh-icode.active'
  const VIEW_ID = 'dsh-icode-view'
  const STORAGE_PREFIX = 'dsh-icode:'
  const LONG_RPC_PATTERN = /^(?:workflow\/(?:preview|validate|start|rollback)|manage\/(?:run|plugin)|config\/(?:discoverModels|checkConnection)|icode\/migration)$/
  const KEY_CODE_MAP = { Comma: ',', Slash: '/', Minus: '-' }
  const DSH_ONLY_PREFIXES = [
    ['pluginManager/', 'k0061'],
    ['settings/', 'k0062'],
    ['remoteConnection/', 'k0063'],
    ['connectors/', 'k0064'],
    ['mcpManager/', 'k0064'],
    ['account/', 'k0065'],
    ['connectorAccounts/', 'k0066'],
    ['cuaAccess/', 'k0067'],
    ['deviceHub/', 'k0068'],
    ['schedule/', 'k0069'],
    ['automation/', 'k0070'],
  ]

  const desktop = location.protocol === 'dsh-app:' && location.hostname === 'app'
  // Only the view created by the backend tabs owns iCode shortcuts and UI.
  const isIcode = window.frameElement?.id === VIEW_ID && new URL(location.href).searchParams.get(VIEW_ID) === '1'
  const selected = () => isIcode && !!window.frameElement && !window.frameElement.hidden && !window.frameElement.inert

  // -------------------------------------------------------------------------
  // Capability Diagnostics & Output Bridge Publisher
  // -------------------------------------------------------------------------
  function createCapabilityLedger() {
    const entries = []
    return {
      note(feature, message) {
        if (!entries.some(item => item.feature === feature && item.message === message)) {
          entries.push({ feature, message })
          console.warn('[dsh-icode] ' + feature + ': ' + message)
        }
      },
      resolve(feature) {
        for (let i = entries.length - 1; i >= 0; i--) {
          if (entries[i].feature === feature) entries.splice(i, 1)
        }
      },
      snapshot() { return entries.slice() },
    }
  }

  const ledger = createCapabilityLedger()
  const note = ledger.note

  function publishOutput(name, value, feature) {
    try { window[name] = value } catch {}
    try {
      if (window[name] !== value || typeof window[name]?.fetch !== 'function') {
        Object.defineProperty(window, name, { configurable: true, writable: true, enumerable: true, value })
      }
    } catch {}
    const usable = () => window[name] === value && typeof window[name]?.fetch === 'function'
    if (!usable()) {
      const message = tr('k0022') + name + tr('k0023')
      note(feature, message)
      window.__DSH_ICODE_BOOT_PROBLEM__ = message
      return false
    }
    try {
      Object.freeze(value)
      Object.defineProperty(window, name, { value, writable: false, configurable: false, enumerable: true })
    } catch {}
    if (!usable()) {
      const message = tr('k0022') + name + tr('k0024')
      note(feature, message)
      window.__DSH_ICODE_BOOT_PROBLEM__ = message
      return false
    }
    return true
  }

  // -------------------------------------------------------------------------
  // Locale Transport Helpers
  // -------------------------------------------------------------------------
  const backendLocale = () => globalThis.__DSH_ICODE_I18N__?.native || 'en'
  const localeArgs = args => {
    if (!args || typeof args !== 'object' || Array.isArray(args)) return args
    return args.locale === undefined ? { ...args, locale: backendLocale() } : args
  }
  const localeInit = init => {
    try {
      const body = JSON.parse(init.body)
      if (body?.payload && body.payload.args && typeof body.payload.args === 'object') {
        body.payload.args = localeArgs(body.payload.args)
      }
      return { ...init, body: JSON.stringify(body) }
    } catch { return init }
  }
  const parseBody = init => {
    try { return JSON.parse(init?.body) } catch { return null }
  }

  // -------------------------------------------------------------------------
  // Storage Isolation & Shared Backend Preference
  // -------------------------------------------------------------------------
  const storageIsolation = {
    localStorage: 'unknown', sessionStorage: 'unknown',
    indexedDB: 'unknown', cookies: 'unknown', serviceWorker: 'unknown',
  }

  function storageAvailable(source) {
    return !!source && typeof source.getItem === 'function' &&
      typeof source.setItem === 'function' && typeof source.removeItem === 'function'
  }

  function storageNote() { note('storage', tr('k0025')) }

  function readRawStorage(prop) {
    try {
      const candidate = window[prop]
      if (storageAvailable(candidate)) return candidate
      storageNote()
    } catch { storageNote() }
    return null
  }

  function createPrefixedStorage(initialBacking, onError) {
    let backing = initialBacking
    const memory = new Map()
    const prefixedKey = name => STORAGE_PREFIX + String(name)
    const fail = kind => { backing = null; onError(kind) }
    function keys() {
      if (backing) {
        try { return Object.keys(backing).filter(k => k.startsWith(STORAGE_PREFIX)) }
        catch { fail('keys') }
      }
      return [...memory.keys()]
    }
    return {
      getItem(name) {
        const k = prefixedKey(name)
        if (backing) {
          try { return backing.getItem(k) }
          catch { fail('get') }
        }
        return memory.has(k) ? memory.get(k) : null
      },
      setItem(name, value) {
        const k = prefixedKey(name), v = String(value)
        memory.set(k, v)
        if (backing) {
          try { backing.setItem(k, v) }
          catch { fail('set') }
        }
      },
      removeItem(name) {
        const k = prefixedKey(name)
        memory.delete(k)
        if (backing) {
          try { backing.removeItem(k) }
          catch { fail('remove') }
        }
      },
      key(i) { const list = keys(); return list[i]?.slice(STORAGE_PREFIX.length) ?? null },
      get length() { return keys().length },
      clear() {
        const list = keys()
        memory.clear()
        if (backing) {
          try { for (const k of list) backing.removeItem(k) }
          catch { fail('clear') }
        }
      },
    }
  }

  function createPreferenceStore(initialSource) {
    let source = storageAvailable(initialSource) ? initialSource : null
    if (initialSource !== null && !source) storageNote()
    const memory = new Map()
    return {
      getItem(name) {
        if (source) {
          try { return source.getItem(name) }
          catch { source = null; storageNote() }
        }
        return memory.has(name) ? memory.get(name) : null
      },
      setItem(name, value) {
        const text = String(value)
        memory.set(name, text)
        if (source) {
          try { source.setItem(name, text) }
          catch { source = null; storageNote() }
        }
      },
    }
  }

  function installStorageIsolation(rawLocal, rawSession) {
    const localStore = createPrefixedStorage(rawLocal, () => storageNote())
    try { Object.defineProperty(window, 'localStorage', { configurable: true, value: localStore }) }
    catch (error) { note('storage', tr('k0043') + (error?.message || error) + tr('k0044')) }
    if (Object.getOwnPropertyDescriptor(window, 'localStorage')?.value === localStore) {
      storageIsolation.localStorage = 'prefixed'
    }

    const sessionErrKey = { keys: 'k0045', get: 'k0046', set: 'k0047', remove: 'k0048', clear: 'k0049' }
    const sessionStore = createPrefixedStorage(rawSession, kind => {
      note('storage.sessionStorage', tr(sessionErrKey[kind] || 'k0045'))
    })
    try {
      Object.defineProperty(window, 'sessionStorage', { configurable: true, value: sessionStore })
      if (Object.getOwnPropertyDescriptor(window, 'sessionStorage')?.value === sessionStore) {
        storageIsolation.sessionStorage = 'prefixed'
      }
    } catch (error) {
      note('storage.sessionStorage', tr('k0050') + (error?.message || error) + tr('k0051'))
    }

    try {
      const idb = window.indexedDB
      if (idb && typeof idb.open === 'function') {
        const scopedIdb = new Proxy(idb, {
          get(target, prop) {
            if (prop === 'open') return (name, ...rest) => target.open(STORAGE_PREFIX + String(name), ...rest)
            if (prop === 'deleteDatabase') return name => target.deleteDatabase(STORAGE_PREFIX + String(name))
            if (prop === 'databases') {
              return typeof target.databases === 'function'
                ? async () => (await target.databases())
                  .filter(d => String(d.name).startsWith(STORAGE_PREFIX))
                  .map(d => ({ ...d, name: String(d.name).slice(STORAGE_PREFIX.length) }))
                : undefined
            }
            const value = Reflect.get(target, prop, target)
            return typeof value === 'function' ? value.bind(target) : value
          },
        })
        Object.defineProperty(window, 'indexedDB', { configurable: true, value: scopedIdb })
        if (Object.getOwnPropertyDescriptor(window, 'indexedDB')?.value === scopedIdb) {
          storageIsolation.indexedDB = 'prefixed'
        }
      } else storageIsolation.indexedDB = 'not-available'
    } catch (error) {
      storageIsolation.indexedDB = 'unavailable'
      note('storage.indexedDB', tr('k0052') + (error?.message || error) + tr('k0053'))
    }

    try {
      const descriptor = window.Document?.prototype
        ? Object.getOwnPropertyDescriptor(window.Document.prototype, 'cookie')
        : null
      if (descriptor?.get && descriptor?.set) {
        Object.defineProperty(document, 'cookie', {
          configurable: true, enumerable: true,
          get() {
            const rawCookie = descriptor.get.call(document) || ''
            return rawCookie.split(/;\s*/).filter(Boolean).map(part => {
              const eq = part.indexOf('=')
              if (eq < 0) return null
              const name = part.slice(0, eq)
              if (!name.startsWith(STORAGE_PREFIX)) return null
              return name.slice(STORAGE_PREFIX.length) + part.slice(eq)
            }).filter(Boolean).join('; ')
          },
          set(value) {
            const text = String(value), semi = text.indexOf(';')
            const pair = semi < 0 ? text : text.slice(0, semi), tail = semi < 0 ? '' : text.slice(semi)
            const eq = pair.indexOf('=')
            if (eq <= 0) return
            const name = pair.slice(0, eq).trim()
            if (!name) return
            descriptor.set.call(document, STORAGE_PREFIX + name + pair.slice(eq) + tail)
          },
        })
        storageIsolation.cookies = 'prefixed'
      } else storageIsolation.cookies = 'not-available'
    } catch (error) {
      storageIsolation.cookies = 'unavailable'
      note('storage.cookies', tr('k0054') + (error?.message || error) + tr('k0055'))
    }

    try {
      const sw = window.navigator?.serviceWorker
      if (sw && typeof sw.register === 'function') {
        const refuse = async () => { throw new DOMException(tr('k0056'), 'NotSupportedError') }
        Object.defineProperty(sw, 'register', { configurable: true, writable: false, value: refuse })
        try { Object.defineProperty(sw, 'getRegistrations', { configurable: true, value: async () => [] }) } catch {}
        try { Object.defineProperty(sw, 'getRegistration', { configurable: true, value: async () => undefined }) } catch {}
        storageIsolation.serviceWorker = 'registration-disabled'
      } else storageIsolation.serviceWorker = 'not-available'
    } catch (error) {
      storageIsolation.serviceWorker = 'unavailable'
      note('storage.serviceWorker', tr('k0057') + (error?.message || error) + tr('k0058'))
    }
  }

  // -------------------------------------------------------------------------
  // Desktop Iframe Bridge (Transport Origin, Picker, Shortcuts, Titlebar)
  // -------------------------------------------------------------------------
  function installDesktopBridge() {
    const transport = parent.__DSH_TRANSPORT__
    let host
    try { host = new URL(transport?.streamBaseUrl) } catch { host = null }
    if (!transport?.ownsHost || !host || !/^https?:$/.test(host.protocol) ||
        host.hostname !== '127.0.0.1' || !host.port || host.username || host.password) {
      note('desktop.transport', tr('k0027'))
      window.__DSH_ICODE_BOOT_PROBLEM__ = tr('k0028')
      return null
    }
    const picker = parent.__DSH_DIRECTORY_PICKER__
    if (typeof picker?.pick === 'function') {
      window.__DSH_DIRECTORY_PICKER__ = { pick: () => selected() ? picker.pick() : Promise.resolve(null) }
    } else note('desktop.directoryPicker', tr('k0029'))

    const hostPaths = parent.__DSH_HOST_PATHS__
    if (typeof hostPaths?.pathFor === 'function') {
      window.__DSH_HOST_PATHS__ = { pathFor: file => selected() ? hostPaths.pathFor(file) : '' }
    } else note('desktop.hostPaths', tr('k0030'))

    const shell = parent.document.documentElement
    const doc = document.documentElement
    const shortcutBridge = parent.dshDesktop
    const hasShortcutBridge = typeof parent.dshIcode?.shortcutConfig === 'function' &&
      typeof shortcutBridge?.keyboard?.subscribe === 'function' &&
      typeof shortcutBridge?.shortcuts?.subscribe === 'function'
    if (shell.dataset.platform && !hasShortcutBridge) note('desktop.shortcuts', tr('k0031'))

    if (shell.dataset.platform && hasShortcutBridge) {
      doc.dataset.platform = shell.dataset.platform
      const { keyboard, shortcuts } = shortcutBridge
      const subscribe = (source, listener) => {
        const off = source.subscribe(listener)
        const cleanup = () => { window.removeEventListener('pagehide', cleanup); off() }
        window.addEventListener('pagehide', cleanup, { once: true })
        return cleanup
      }
      const mapKey = code => KEY_CODE_MAP[code] ||
        (code.startsWith('Key') ? code.slice(3).toLowerCase() : code.startsWith('Digit') ? code.slice(5) : code)
      const localKey = input => {
        const { code, control, alt, shift, meta } = input
        if (input.secondCode || !code || shift || !document.activeElement) return false
        const local = control && !alt && /^Key[BGJORT]$/.test(code) ||
          (control || meta) && code === 'Comma' || control && alt && code === 'KeyI' ||
          !control && !alt && !meta && /^F\d+$/.test(code) ||
          (control || meta) && document.activeElement.closest('.di-panel,.di-main-host')
        if (!local || document.activeElement.closest('.xterm')) return false
        return !document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {
          key: mapKey(code), code, ctrlKey: control, altKey: alt, shiftKey: shift, metaKey: meta,
          bubbles: true, cancelable: true,
        }))
      }
      window.dshDesktop = {
        protocolVersion: 1,
        shortcuts: {
          get: async () => parent.dshIcode.shortcutConfig(),
          subscribe: listener => subscribe(shortcuts, listener),
        },
        keyboard: {
          subscribe: listener => subscribe(keyboard, input => {
            if (!selected() || input.repeat) return
            if (input.kind === 'menu') {
              if (input.commandId === 'settings.open' && localKey({ control: true, code: 'Comma' })) return
              listener(input)
            } else if (input.kind === 'iframe' && input.frameName === window.name && !localKey(input)) {
              listener({ ...input, kind: 'keyboard' })
            }
          }),
          closeWindow: revision => selected() && keyboard.closeWindow(revision),
        },
      }
    }

    // Mirror Desktop's native titlebar height and sidebar collapsed state.
    const syncTitlebar = () => {
      const present = shell.hasAttribute('data-windows-titlebar')
      doc.toggleAttribute('data-windows-titlebar', present)
      const height = present ? getComputedStyle(shell).getPropertyValue('--dsh-windows-titlebar-height').trim() : ''
      if (height) doc.style.setProperty('--dsh-windows-titlebar-height', height)
      else doc.style.removeProperty('--dsh-windows-titlebar-height')
    }
    syncTitlebar()
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => { if (selected()) syncTitlebar() })
    const originalCaptionStart = shell.style.getPropertyValue('--di-caption-start')
    const outerCollapsed = () => !!parent.document.querySelector('#root [data-sidebar-collapsed="true"]') ||
      !!parent.document.querySelector('[data-sidebar-collapsed="true"]')
    const syncCaption = () => {
      doc.toggleAttribute('data-fullscreen', shell.hasAttribute('data-fullscreen'))
      if (selected()) {
        const collapsed = !!doc.querySelector('[data-sidebar-collapsed="true"]')
        shell.style.setProperty('--di-caption-start', collapsed ? '84px' : '48px')
        shell.toggleAttribute('data-windows-sidebar-collapsed', collapsed)
      } else {
        if (originalCaptionStart) shell.style.setProperty('--di-caption-start', originalCaptionStart)
        else shell.style.removeProperty('--di-caption-start')
        shell.toggleAttribute('data-windows-sidebar-collapsed', outerCollapsed())
      }
    }
    const caption = new MutationObserver(syncCaption)
    caption.observe(shell, { attributeFilter: ['data-fullscreen'] })
    caption.observe(doc, { subtree: true, attributeFilter: ['data-sidebar-collapsed'] })
    window.addEventListener('icode:show', () => { syncTitlebar(); syncCaption() })
    window.addEventListener('icode:hide', syncCaption)
    window.addEventListener('resize', syncTitlebar)
    window.addEventListener('pagehide', () => caption.disconnect(), { once: true })
    syncCaption()
    return host.origin + '/'
  }

  // -------------------------------------------------------------------------
  // Read-only Sidebar File API Adapter (for dsh-better-sidebar)
  // -------------------------------------------------------------------------
  function createSidebarApi(rpcRequest) {
    const isSidebarPath = url =>
      url.pathname.startsWith('/sidebar/api/') || url.pathname === '/sidebar/write' || url.pathname === '/sidebar/upload'
    const currentSession = () => {
      try {
        return window.dshIcode?.panel?.current?.() || JSON.parse(localStorage.getItem('dsh.sessions.current') || '{}').sessionId || ''
      } catch { return '' }
    }
    const joinPath = (root, raw) => {
      const rootText = String(root ?? '')
      const win = /^[A-Za-z]:[\\/]|^\\\\/.test(rootText) || (rootText.includes('\\') && !rootText.includes('/'))
      const sep = win ? '\\' : '/'
      const value = String(raw ?? '').replaceAll('\\', '/')
      if (!value) return rootText
      if (/^[A-Za-z]:\//.test(value) || value.startsWith('//') || value.startsWith('/')) {
        return win ? value.replaceAll('/', '\\') : value
      }
      const base = rootText.replace(/[\\/]+$/, '')
      const rel = value.replace(/^\/+/, '')
      return base + sep + (win ? rel.replaceAll('/', '\\') : rel)
    }
    const parentOf = cwd => {
      const text = String(cwd ?? '')
      if (/^[A-Za-z]:[\\/]*$/.test(text) || /^\/+$/.test(text)) return null
      const trimmed = text.replace(/[\\/]+$/, '')
      const idx = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
      if (idx < 0) return null
      if (idx === 0) return trimmed[0]
      const head = trimmed.slice(0, idx)
      return /^[A-Za-z]:$/.test(head) ? head + trimmed[idx] : head
    }
    const fail = message => Response.json({ ok: false, error: { code: 'icode-sidebar', message } }, { status: 400 })
    const listLevel = async (root, raw, sessionId) => {
      const path = joinPath(root, raw)
      try {
        const listed = await rpcRequest('workspaceFiles/list', { workspaceFileScopeId: sessionId, location: { path } })
        const entries = (listed.entries || []).map(entry => {
          const name = String(entry.name)
          const isDir = entry.type === 'directory' || entry.isDirectory === true
          return { name, path: joinPath(path, name), isDir, hidden: name.startsWith('.'), isSymlink: false, broken: false }
        })
        return { path, entries, truncated: !!listed.truncated }
      } catch (error) { return { path, entries: [], truncated: false, error: String(error?.message || error) } }
    }

    const handlers = {
      'session.cwd': ({ root, payload, sessionId }) => {
        const parts = String(root).split(/[\\/]+/).filter(Boolean)
        return {
          sessionId: payload.sessionId || sessionId,
          cwd: root,
          root: parts[parts.length - 1] || root,
          parent: parentOf(root),
        }
      },
      'fs.tree': ({ root, payload, sessionId }) => listLevel(root, payload.path, sessionId),
      'fs.trees': async ({ root, payload, sessionId }) => {
        const paths = Array.isArray(payload.paths) ? payload.paths.slice(0, 64) : []
        return { levels: await Promise.all(paths.map(raw => listLevel(root, raw, sessionId))) }
      },
      'fs.search': async ({ root, payload, sessionId }) => {
        const query = String(payload.query || '')
        const searched = await rpcRequest('workspaceFiles/search', {
          workspaceFileScopeId: sessionId,
          location: { path: joinPath(root, '') },
          request: { query, includeHidden: query.startsWith('.'), respectGitignore: false, excludedPaths: [] },
        })
        const dirs = [], matches = []
        for (const item of searched.matches || []) {
          const path = typeof item === 'string' ? item : (item.path || '')
          if (!path) continue
          if (item && (item.type === 'directory' || item.kind === 'directory')) dirs.push(path)
          else matches.push(path)
        }
        return { matches, dirs, truncated: !!searched.truncated }
      },
      'fs.read': async ({ root, payload, sessionId }) => {
        const read = await rpcRequest('workspaceFiles/read', {
          workspaceFileScopeId: sessionId,
          location: { path: joinPath(root, payload.path) },
          range: {},
        })
        if (read.kind === 'text' || read.kind === 'binary' || read.kind === 'too-large') return read
        const content = String(read.text ?? read.content ?? '')
        return { kind: 'text', content, size: Number.isFinite(read.size) ? read.size : content.length, mtimeMs: read.mtimeMs }
      },
    }

    async function handle(url, init) {
      if (url.pathname === '/sidebar/write' || url.pathname === '/sidebar/upload') {
        return Response.json({ ok: false, error: { code: 'icode-sidebar-readonly', message: tr('k1743') } }, { status: 403 })
      }
      const method = url.pathname.slice('/sidebar/api/'.length)
      const handler = Object.hasOwn(handlers, method) ? handlers[method] : null
      let payload = {}
      try { payload = JSON.parse(String(init?.body || '{}')) || {} } catch {}
      const sessionId = currentSession()
      if (!sessionId || !handler) return fail(tr('k1743'))
      try {
        const roots = await rpcRequest('session/roots', { sessionId })
        const root = roots?.[0]
        if (!root) return fail(tr('k1743'))
        return Response.json({ ok: true, value: await handler({ root, payload, sessionId }) })
      } catch (error) { return fail(String(error?.message || error)) }
    }

    return { isSidebarPath, handle }
  }

  // -------------------------------------------------------------------------
  // Fetch / Download Intercepts, Upload Bridge & Allowlisted Transport Bridge
  // -------------------------------------------------------------------------
  function installFetchAndAnchorIntercepts(rpcRequest, showNotice) {
    const exportPath = new URL('api/session.export', document.baseURI)
    const markdownPath = new URL('api/session.markdown', document.baseURI)
    const sidebar = createSidebarApi(rpcRequest)
    const exportUrl = url => {
      const target = new URL('icode/session.export', document.baseURI)
      target.search = url.search
      return target.href
    }
    const inputHref = input =>
      typeof input === 'string' ? input
        : input instanceof URL ? input.href
        : (input && typeof input.url === 'string' ? input.url : null)

    const nativeFetch = window.fetch
    window.fetch = async (input, init) => {
      const href = inputHref(input)
      if (isIcode && href) {
        let sidebarUrl
        try { sidebarUrl = new URL(href, document.baseURI) } catch {}
        if (sidebarUrl && sidebarUrl.origin === location.origin && sidebar.isSidebarPath(sidebarUrl)) {
          return sidebar.handle(sidebarUrl, init)
        }
      }
      if (href && href.includes('session.')) {
        let url
        try { url = new URL(href, document.baseURI) } catch { return Reflect.apply(nativeFetch, window, [input, init]) }
        if (url.origin === location.origin) {
          if (url.pathname === exportPath.pathname) {
            const target = typeof input === 'string' || input instanceof URL
              ? exportUrl(url) : new Request(exportUrl(url), input)
            const response = await Reflect.apply(nativeFetch, window, [target, init])
            if (!response.ok) {
              const message = tr('k0032') + response.status + tr('k0033')
              note('download.export', message)
              try { showNotice(message) } catch {}
            }
            return response
          }
          if (url.pathname === markdownPath.pathname) {
            let text
            try { text = await rpcRequest('session/export', { sessionId: url.searchParams.get('sessionId') }) }
            catch (error) {
              const message = tr('k0034') + (error?.message || error) + tr('k0035')
              note('download.markdown', message)
              try { showNotice(message) } catch {}
              throw error
            }
            return new Response(text, { headers: { 'Content-Type': 'text/markdown; charset=utf-8' } })
          }
        }
      }
      return Reflect.apply(nativeFetch, window, [input, init])
    }

    const anchorProto = window.HTMLAnchorElement?.prototype
    const clickNative = typeof anchorProto?.click === 'function' ? anchorProto.click : null
    if (!anchorProto || !clickNative) note('download.anchor', tr('k0036'))
    if (anchorProto) {
      const override = function () {
        const exportLink = !!this.download && this.origin === location.origin && this.pathname === exportPath.pathname
        if (!exportLink) return clickNative ? clickNative.call(this) : undefined
        this.href = exportUrl(this)
        if (!clickNative) { try { showNotice(tr('k0037')) } catch {}; return }
        try { return clickNative.call(this) }
        catch (error) {
          const message = tr('k0038') + (error?.message || error) + tr('k0039')
          note('download.anchor', message)
          try { showNotice(message) } catch {}
        }
      }
      try {
        anchorProto.click = override
        if (anchorProto.click !== override) {
          Object.defineProperty(anchorProto, 'click', { configurable: true, writable: true, value: override })
          if (anchorProto.click !== override) note('download.anchor', tr('k0040'))
        }
      } catch (error) { note('download.anchor', tr('k0041') + (error?.message || error) + tr('k0042')) }
    }
  }

  function createUploadBridge() {
    return {
      async fetch(input, init = {}) {
        init.signal?.throwIfAborted()
        const query = new URL(input, document.baseURI).searchParams
        const blob = init.body instanceof Blob ? init.body : await new Response(init.body).blob()
        if (blob.size > 16 * 1024 * 1024) throw new Error(tr('k0059'))
        init.signal?.throwIfAborted()
        const data = await new Promise((resolve, reject) => {
          const reader = new FileReader()
          const onAbort = () => {
            try { reader.abort() } catch {}
            reject(init.signal?.reason || new DOMException('Aborted', 'AbortError'))
          }
          const cleanup = () => init.signal?.removeEventListener('abort', onAbort)
          init.signal?.addEventListener('abort', onAbort, { once: true })
          reader.onload = () => {
            cleanup()
            const rawResult = String(reader.result || '')
            const comma = rawResult.indexOf(',')
            resolve(comma >= 0 ? rawResult.slice(comma + 1) : rawResult)
          }
          reader.onerror = () => { cleanup(); reject(reader.error || new Error('FileReader failed')) }
          reader.readAsDataURL(blob)
        })
        init.signal?.throwIfAborted()
        const args = {
          sessionId: query.get('sessionId'), name: query.get('name'),
          mediaType: query.get('mediaType'), data, locale: backendLocale(),
        }
        const response = await fetch('icode/rpc', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: init.signal,
          body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method: 'session/upload', payload: { args } }),
        })
        if (!response.ok) return response
        return Response.json((await response.json()).result)
      },
    }
  }

  function createTransportBridge(streamBase) {
    const contract = globalThis.__DSH_ICODE_TRANSPORT_CONTRACT__
    const contractValid = contract?.schema === 'dsh-icode.transport-contract/1' &&
      Array.isArray(contract.nativeShared) && Array.isArray(contract.workerRpc) && Array.isArray(contract.nativeConditional)
    const shared = new Set(contractValid ? contract.nativeShared : [])
    const workerAllowed = new Set(contractValid ? contract.workerRpc : [])
    const nativeConditional = new Map(contractValid ? contract.nativeConditional
      .filter(rule => rule && typeof rule.path === 'string' && Array.isArray(rule.namespaces))
      .map(rule => [rule.path, new Set(rule.namespaces)]) : [])
    if (!contractValid) note('transport.contract', tr('k0060'))

    const dshOnlyFeature = path => {
      const found = DSH_ONLY_PREFIXES.find(([prefix]) => path.startsWith(prefix))
      return tr(found ? found[1] : 'k0071')
    }
    const deniedNotices = new Set()
    const denyUnlisted = (path, rpcId) => {
      const feature = dshOnlyFeature(path)
      const message = tr('t0001', { p0: feature, p1: path })
      window.dshIcode.reportCapability?.('transport.denied', path + tr('k0072') + message)
      if (/^(?:pluginManager\/|settings\/|remoteConnection\/)/.test(path) && !deniedNotices.has(feature)) {
        deniedNotices.add(feature)
        try { window.dshIcode.notice?.(message) } catch {}
      }
      return Response.json({
        type: 'server-response', rpcId,
        result: { ok: false, error: { code: 'gateway/invocation-unavailable', message, details: { endpoint: path } } },
      })
    }

    const unselectedResponse = rpcId => Response.json({
      type: 'server-response', rpcId,
      result: { ok: false, error: { code: 'gateway/internal', message: tr('k0073'), details: {} } },
    })

    // Declarative route interceptors for paths needing special handling; each
    // worker route still checks its own entry in workerAllowed (W2-R-02).
    const specialRoutes = {
      async 'session/prompt'(input, init) {
        if (!workerAllowed.has('session/prompt')) return null
        const body = parseBody(init)
        if (!body) return new Response(null, { status: 400 })
        if (!selected()) return unselectedResponse(body.rpcId || '')
        return window.dshIcode.sendPrompt(localeInit(init))
      },
      async 'commands/execute'(input, init) {
        if (!workerAllowed.has('commands/execute')) return null
        const body = parseBody(init)
        if (!body) return new Response(null, { status: 400 })
        if (!selected()) return unselectedResponse(body.rpcId || '')
        const args = body?.payload?.args
        const line = String((args?.request || args)?.line || '')
        if (!/^\/permission(?:\s|$)/.test(line)) return fetch('icode/rpc', localeInit(init))
        const response = await fetch('icode/rpc', localeInit(init))
        if (response.ok) {
          try {
            const { result } = await response.clone().json()
            if (result?.ok) void window.dshIcode.panel?.handle?.(result.value?.result)
          } catch {}
        }
        return response
      },
      async 'pluginManager/listBundles'(input, init) {
        if (!workerAllowed.has('pluginManager/listBundles')) return null
        const body = parseBody(init)
        if (!body) return new Response(null, { status: 400 })
        body.payload = body.payload && typeof body.payload === 'object' ? body.payload : {}
        body.payload.args = body.payload.args && typeof body.payload.args === 'object' ? body.payload.args : {}
        body.payload.args.sessionId = window.dshIcode.panel?.current?.()
        return fetch('icode/rpc', localeInit({ ...init, body: JSON.stringify(body) }))
      },
      async 'settings/mutate'(input, init) {
        const body = parseBody(init)
        if (!body) return new Response(null, { status: 400 })
        const args = body?.payload?.args
        if (nativeConditional.get('settings/mutate')?.has(args?.ns)) return fetch(input, init)
        return denyUnlisted('settings/mutate', body?.rpcId || '')
      },
    }

    return {
      streamBaseUrl: new URL('icode/', streamBase).href,
      async fetch(input, init) {
        const path = String(input).replace(/^api\//, '')
        if (Object.hasOwn(specialRoutes, path)) {
          const handled = await specialRoutes[path](input, init)
          if (handled) return handled
        }
        if (shared.has(path)) return fetch(input, init)
        if (workerAllowed.has(path)) return fetch('icode/rpc', localeInit(init))
        const body = parseBody(init)
        return denyUnlisted(path, body?.rpcId || '')
      },
    }
  }

  // -------------------------------------------------------------------------
  // Core RPC Client, Notifications & Backend Switcher
  // -------------------------------------------------------------------------
  let panel
  let switching
  let running = false

  window.addEventListener('keydown', event => {
    if (isIcode ? !selected() : panel && !panel.hidden) {
      event.preventDefault()
      event.stopImmediatePropagation()
    }
  }, true)

  function activity(busy) {
    running = busy
    const other = isIcode ? parent : panel?.contentWindow
    try { other?.document?.documentElement?.toggleAttribute('data-di-other-running', busy) } catch {}
  }

  async function request(method, args = {}) {
    if ((method === 'commands/execute' || method === 'session/prompt') && !selected()) throw new Error(tr('k0073'))
    const long = LONG_RPC_PATTERN.test(method)
    let data
    try {
      const response = await fetch('icode/rpc', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'client-request', rpcId: crypto.randomUUID(), method, payload: { args: localeArgs(args) } }),
        signal: method === 'icode/buddy' && args.args === 'pet' ? undefined : AbortSignal.timeout(long ? 120000 : 45000),
      })
      if (!response.ok) throw new Error(tr('k0075'))
      data = await response.json()
    } catch (err) {
      if (err?.name === 'TimeoutError') throw new Error(tr('k0074'))
      throw err
    }
    const { result } = data || {}
    if (!result?.ok) throw new Error(result?.error?.message || tr('k0076'))
    return result.value
  }

  function notice(message, loading = false) {
    const box = document.createElement('div')
    box.className = 'di-notice'
    box.setAttribute('role', loading ? 'status' : 'alert')
    box.textContent = message
    if (!loading) {
      const close = document.createElement('button')
      close.textContent = tr('k0077')
      close.onclick = () => box.remove()
      box.append(close)
    }
    document.body.append(box)
    return box
  }

  const rawLocal = readRawStorage('localStorage')
  const rawSession = readRawStorage('sessionStorage')
  // Web preference intentionally shares only `dsh-icode.active` through the
  // ORIGINAL sessionStorage object; public sessionStorage below is namespaced.
  const preference = createPreferenceStore(desktop ? rawLocal : rawSession)

  if (isIcode) {
    document.documentElement.setAttribute('data-di-icode', '')
    if (typeof window.fetch !== 'function') {
      const message = tr('k0026')
      note('transport.fetch', message)
      window.__DSH_ICODE_BOOT_PROBLEM__ = message
      return
    }
    let streamBase = document.baseURI
    if (desktop) {
      streamBase = installDesktopBridge()
      if (!streamBase) return
    }
    installFetchAndAnchorIntercepts(request, notice)
    installStorageIsolation(rawLocal, rawSession)
    if (!publishOutput('__DSH_FILE_UPLOAD__', createUploadBridge(), 'upload.bridge')) return
    if (!publishOutput('__DSH_TRANSPORT__', createTransportBridge(streamBase), 'transport.bridge')) return
  }

  async function activate(backend) {
    if (isIcode) {
      if (backend === 'dsh') return parent.dshIcode.activate('dsh')
      return
    }
    const show = backend === 'icode'
    if (!show && switching) { switching.remove(); switching = undefined }
    if (panel && show && panel.hidden) {
      request('backend/refresh').catch(err => panel?.contentWindow?.dshIcode?.notice?.(err?.message || String(err)))
    }
    if (!panel && show) {
      if (switching) return
      const status = switching = notice(tr('k0078'), true)
      let sandbox
      try {
        sandbox = (await request('backend/info', { refresh: true })).sandbox
        if (switching !== status) return
      } catch (err) {
        if (switching !== status) return
        preference.setItem(ACTIVE_KEY, 'dsh')
        notice(err?.message || String(err))
        return
      } finally {
        status.remove()
        if (switching === status) switching = undefined
      }
      let sandboxWarned = false
      panel = document.createElement('iframe')
      panel.title = tr('k0079')
      panel.id = VIEW_ID
      if (desktop && window.dshIcode.shortcutConfig) {
        panel.name = 'dsh-icode-' + crypto.randomUUID()
        panel.setAttribute('data-sidebar-browser-frame', '')
      }
      panel.src = (desktop ? './dsh-icode-view?' : './?') + VIEW_ID + '=1'
      panel.addEventListener('load', () => {
        let child = null
        try { child = panel?.contentDocument?.defaultView } catch {}
        if (!child?.dshIcode?.isIcode) {
          const problem = child?.__DSH_ICODE_BOOT_PROBLEM__
          panel?.remove()
          panel = undefined
          activate('dsh')
          notice(problem || (desktop ? tr('k0080') : tr('k0081')))
          return
        }
        if (desktop) panel?.contentWindow?.dispatchEvent(new Event(panel.hidden ? 'icode:hide' : 'icode:show'))
        activity(running)
        if (!sandboxWarned && sandbox?.requested && sandbox.state !== 'active') {
          sandboxWarned = true
          panel?.contentWindow?.dshIcode?.notice?.(tr('k0082'))
        }
      })
      document.body.append(panel)
    }
    preference.setItem(ACTIVE_KEY, backend)
    const root = document.getElementById('root')
    if (root) root.inert = show
    if (desktop) document.documentElement.toggleAttribute('data-di-desktop-active', show)
    if (panel) {
      panel.hidden = panel.inert = !show
      panel.contentWindow?.dispatchEvent(new Event(show ? 'icode:show' : 'icode:hide'))
    }
    if (show) panel?.focus()
    else document.querySelector('[data-backend="dsh"]')?.focus()
  }

  window.dshIcode = {
    isIcode, selected, activate, notice, activity,
    reportCapability: note, clearCapability: ledger.resolve,
    integration: ledger.snapshot, storageIsolation,
  }
  if (desktop && !isIcode) {
    window.dshIcode.bindShortcuts = shortcuts => {
      const registry = shortcuts.registry
      if (typeof registry?.dispatch !== 'function' || typeof registry.invoke !== 'function' ||
          !Object.isExtensible(registry) || !shortcuts.config?.getSnapshot) {
        window.dshIcode.reportCapability?.('shortcuts.registry', tr('k0083'))
        return
      }
      const { dispatch, invoke } = registry
      const active = () => panel && !panel.hidden
      const routeKeys = function (...args) {
        if (active()) return { status: 'pass' }
        return dispatch.apply(this, args)
      }
      const routeMenu = function (...args) {
        if (!active()) return invoke.apply(this, args)
      }
      registry.dispatch = routeKeys
      registry.invoke = routeMenu
      window.dshIcode.shortcutConfig = () => shortcuts.config.getSnapshot()
      return () => {
        if (registry.dispatch === routeKeys) registry.dispatch = dispatch
        if (registry.invoke === routeMenu) registry.invoke = invoke
        delete window.dshIcode.shortcutConfig
      }
    }
  }
  if (isIcode) window.dshIcode.request = request
  if (!isIcode && preference.getItem(ACTIVE_KEY) === 'icode') {
    if (desktop) {
      window.dshIcode.restore = () => {
        delete window.dshIcode.restore
        if (preference.getItem(ACTIVE_KEY) === 'icode') activate('icode')
      }
    } else if (document.readyState === 'loading') {
      window.addEventListener('DOMContentLoaded', () => activate('icode'), { once: true })
    } else activate('icode')
  }
})()
