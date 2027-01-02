// Native DSH 0.4 bridge client for iCode UI panels.
// Zero monkey-patching: uses explicit /icode/rpc (POST) and /icode/events (SSE).
(() => {
  'use strict'
  const i18n = globalThis.__DSH_ICODE_I18N__
  const tr = (key, params) => (i18n ? i18n.t(key, params) : key)
  const backendLocale = () => i18n?.native || 'en'
  const withLocale = args => {
    if (!args || typeof args !== 'object' || Array.isArray(args)) return args
    return args.locale === undefined ? { ...args, locale: backendLocale() } : args
  }

  const integration = []
  function reportCapability(feature, message) {
    if (!integration.some(item => item.feature === feature && item.message === message)) {
      integration.push({ feature, message })
      console.warn('[dsh-icode] ' + feature + ': ' + message)
    }
  }
  function clearCapability(feature) {
    for (let i = integration.length - 1; i >= 0; i--) {
      if (integration[i].feature === feature) integration.splice(i, 1)
    }
  }

  const running = new Set()
  const flows = new Map()
  const pending = new Map()

  let sessionPresetResolver = null
  function setSessionPresetResolver(fn) {
    sessionPresetResolver = typeof fn === 'function' ? fn : null
  }
  function isIcodeSession(sessionId) {
    if (!sessionPresetResolver) return false
    try { return Boolean(sessionPresetResolver(sessionId)) } catch { return false }
  }

  const LONG_RPC = /^(?:workflow\/(?:preview|validate|start|rollback)|manage\/(?:run|plugin)|config\/(?:discoverModels|checkConnection)|icode\/migration)$/
  function combineSignals(timeoutMs, externalSignal) {
    const signals = []
    if (timeoutMs > 0 && typeof AbortSignal?.timeout === 'function') {
      signals.push(AbortSignal.timeout(timeoutMs))
    }
    if (externalSignal) signals.push(externalSignal)
    if (!signals.length) return undefined
    if (signals.length === 1) return signals[0]
    if (typeof AbortSignal?.any === 'function') return AbortSignal.any(signals)
    return externalSignal || signals[0]
  }

  // Read-only lookup of DSH's shell fetch carrier (Desktop / embedded shells may
  // supply __DSH_TRANSPORT__.fetch; standard Web and dsh-app:// use window.fetch).
  function transportFetch(input, init) {
    const carrier = globalThis.__DSH_TRANSPORT__?.fetch
    if (typeof carrier === 'function') return carrier(input, init)
    return fetch(input, init)
  }

  async function request(method, args = {}, opts = {}) {
    const isBuddyPet = method === 'icode/buddy' && args?.args === 'pet'
    const defaultTimeout = isBuddyPet ? 0 : (LONG_RPC.test(method) ? 120000 : 45000)
    const timeoutMs = typeof opts.timeoutMs === 'number' ? opts.timeoutMs : defaultTimeout
    const signal = combineSignals(timeoutMs, opts.signal)
    const rpcId = typeof crypto?.randomUUID === 'function'
      ? crypto.randomUUID()
      : String(Date.now()) + '-' + Math.random().toString(36).slice(2)
    const url = new URL('icode/rpc', document.baseURI)
    let body
    try {
      const response = await transportFetch(url.href, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'client-request',
          rpcId,
          method,
          payload: { args: withLocale(args ?? {}) },
        }),
        signal,
      })
      if (!response.ok) {
        let detail = ''
        try {
          const errBody = await response.json()
          detail = errBody?.result?.error?.message || errBody?.error?.message || ''
        } catch {}
        throw new Error(detail || tr('k0075'))
      }
      body = await response.json()
    } catch (err) {
      if (err?.name === 'TimeoutError') throw new Error(tr('k0074'))
      throw err
    }
    const result = body?.result
    if (!result?.ok) throw new Error(result?.error?.message || tr('k0076'))
    return result.value
  }

  let noticeStack = null
  function promoteNoticeStack(stack) {
    if (!stack?.isConnected) return
    if (typeof stack.showPopover !== 'function') return
    try {
      if (stack.getAttribute('popover') !== 'manual') stack.setAttribute('popover', 'manual')
      if (stack.matches?.(':popover-open')) {
        try { stack.hidePopover() } catch {}
      }
      stack.showPopover()
    } catch {}
  }

  function ensureNoticeStack() {
    if (noticeStack?.isConnected) return noticeStack
    const existing = typeof document?.querySelector === 'function'
      ? document.querySelector('.di-notice-stack[data-dsh-plugin="dsh-icode"]')
      : null
    if (existing) {
      noticeStack = existing
      return noticeStack
    }
    const stack = document.createElement('div')
    stack.className = 'di-notice-stack'
    stack.setAttribute('data-dsh-plugin', 'dsh-icode')
    stack.setAttribute('data-dsh-part', 'toast-stack')
    document.body?.append(stack)
    noticeStack = stack
    return stack
  }

  let activeNoticeMeta = null

  function inferAlertMeta(info) {
    if (!info || typeof info !== 'object') return null
    const isActionPrompt = info.type === 'approval_required' || info.type === 'ask_user'
    const page = info.flow
      ? 'workflow'
      : (info.page && !isActionPrompt)
        ? String(info.page)
        : (isActionPrompt ? 'requests' : (info.page ? String(info.page) : ''))
    return {
      page,
      key: info.flow || info.key || '',
      flow: info.flow || '',
      sessionId: info.sessionId || '',
      type: info.type || '',
    }
  }

  function runWithNoticeMeta(info, fn) {
    const prev = activeNoticeMeta
    activeNoticeMeta = inferAlertMeta(info)
    try {
      return fn()
    } finally {
      activeNoticeMeta = prev
    }
  }

  function tagNoticeElement(box, meta) {
    if (!box?.dataset || !meta || typeof meta !== 'object') return
    const page = meta.page || meta.actionPage || ''
    if (page) box.dataset.diNoticePage = String(page)
    const key = meta.key ?? meta.flow ?? ''
    if (key !== '') box.dataset.diNoticeKey = String(key)
    if (meta.flow != null && meta.flow !== '') box.dataset.diNoticeFlow = String(meta.flow)
    if (meta.sessionId != null && meta.sessionId !== '') box.dataset.diNoticeSession = String(meta.sessionId)
    if (meta.type != null && meta.type !== '') box.dataset.diNoticeType = String(meta.type)
  }

  function notice(message, positive = false, opts = null) {
    const stack = ensureNoticeStack()
    if (positive && typeof stack?.querySelectorAll === 'function') {
      for (const prev of stack.querySelectorAll('.di-notice-positive:not(.di-buddy-notice)')) {
        try { prev.remove() } catch {}
      }
    }
    const box = document.createElement('div')
    box.className = 'di-notice' + (positive ? ' di-notice-positive' : '')
    box.setAttribute('role', positive ? 'status' : 'alert')
    const meta = opts && typeof opts === 'object'
      ? { ...(activeNoticeMeta || {}), ...opts }
      : activeNoticeMeta
    if (meta) tagNoticeElement(box, meta)
    if (message) box.textContent = String(message)
    if (!positive) {
      const close = document.createElement('button')
      close.type = 'button'
      close.textContent = tr('k0077')
      close.onclick = () => box.remove()
      box.append(close)
    }
    stack.append(box)
    promoteNoticeStack(stack)
    return box
  }

  function matchesNoticeFilter(el, filter) {
    if (!el || el.classList?.contains('di-buddy-notice')) return false
    if (filter == null) return true
    if (typeof filter === 'function') return Boolean(filter(el))
    if (typeof filter === 'string') return el.dataset?.diNoticePage === filter
    if (typeof filter !== 'object') return false
    const page = filter.page ?? filter.actionPage
    if (page !== undefined && page !== null && page !== '') {
      if (el.dataset?.diNoticePage !== String(page)) return false
    }
    if (filter.key !== undefined && filter.key !== null && filter.key !== '') {
      const want = String(filter.key)
      if (el.dataset?.diNoticeKey !== want && el.dataset?.diNoticeFlow !== want) return false
    }
    if (filter.flow !== undefined && filter.flow !== null && filter.flow !== '') {
      if (el.dataset?.diNoticeFlow !== String(filter.flow)) return false
    }
    if (filter.sessionId !== undefined && filter.sessionId !== null && filter.sessionId !== '') {
      if (el.dataset?.diNoticeSession !== String(filter.sessionId)) return false
    }
    if (filter.type !== undefined && filter.type !== null && filter.type !== '') {
      if (el.dataset?.diNoticeType !== String(filter.type)) return false
    }
    return true
  }

  function dismissNotices(filter) {
    const stack = noticeStack?.isConnected
      ? noticeStack
      : (typeof document?.querySelector === 'function'
        ? document.querySelector('.di-notice-stack[data-dsh-plugin="dsh-icode"]') || document.querySelector('.di-notice-stack')
        : null)
    if (!stack || typeof stack.querySelectorAll !== 'function') return 0
    let removed = 0
    for (const el of [...stack.querySelectorAll('.di-notice')]) {
      if (!matchesNoticeFilter(el, filter)) continue
      try { el.remove(); removed++ } catch {}
    }
    return removed
  }

  // Declarative server-event dispatcher.
  const readSid = args => (typeof args[0] === 'string' ? args[0] : (args[0]?.sessionId || args[0]?.id || ''))
  const emitCustom = (type, detail) => window.dispatchEvent(new CustomEvent(type, { detail }))

  function resetTransientState() {
    const staleRunning = [...running]
    const staleFlows = [...flows.values()]
    const stalePending = [...pending.keys()]
    running.clear()
    flows.clear()
    pending.clear()
    const api = window.dshIcode
    for (const sid of staleRunning) {
      api?.panel?.status?.(sid, '')
    }
    for (const item of staleFlows) {
      emitCustom('icode:workflow', { ...item, active: false, pending: false })
    }
    for (const sid of stalePending) {
      emitCustom('icode:pending', { sessionId: sid, count: 0 })
    }
  }

  const handleBridgeStateEvent = args => {
    const detail = args[0] ?? null
    if (detail && typeof detail === 'object' && detail.restarted === true) {
      resetTransientState()
    }
    emitCustom('icode:bridge-state', detail)
  }

  const SERVER_EVENT_HANDLERS = {
    'icode:buddy': args => emitCustom('icode:buddy', args[0]),
    'icode:workflow': args => {
      const item = args[0]
      if (item && typeof item === 'object' && item.key) {
        if (item.active) flows.set(item.key, item)
        else flows.delete(item.key)
      }
      emitCustom('icode:workflow', item)
    },
    'icode:activity': (args, api) => {
      const sid = readSid(args)
      const row = typeof args[0] === 'string' ? args[1] : (args[0]?.event ?? args[0]?.row ?? args[0])
      if (sid && row) api?.panel?.activity?.(sid, row)
      emitCustom('icode:activity', { sessionId: sid, event: row })
    },
    'icode:notification': (args, api) => {
      const info = args[0]
      if (info) runWithNoticeMeta(info, () => api?.panel?.alert?.(info))
      emitCustom('icode:notification', info)
    },
    'icode:pending': args => {
      const sid = readSid(args)
      const count = typeof args[0] === 'string' ? Number(args[1] || 0) : Number(args[0]?.count || 0)
      if (sid) {
        if (count > 0) pending.set(sid, count)
        else pending.delete(sid)
      }
      emitCustom('icode:pending', { sessionId: sid, count })
    },
    'icode:history-reset': args => {
      const sid = readSid(args)
      if (sid) emitCustom('icode:history-reset', { id: sid, sessionId: sid })
    },
    'icode:models-updated': args => emitCustom('icode:models-updated', args[0] ?? null),
    'llm:models-updated': args => emitCustom('icode:models-updated', args[0] ?? null),
    'icode:bridge-state': handleBridgeStateEvent,
    'bridge:state': handleBridgeStateEvent,
    'icode:engine-changed': args => emitCustom('icode:engine-changed', args[0] ?? null),
    'icode:default-engine': args => emitCustom('icode:default-engine', args[0] ?? null),
    'api-session:status': (args, api) => {
      const sid = readSid(args)
      const isRunning = typeof args[0] === 'string' ? Boolean(args[1]) : Boolean(args[0]?.running)
      if (sid) {
        if (isRunning) running.add(sid)
        else running.delete(sid)
        api?.panel?.status?.(sid, isRunning ? tr('k0094') : '')
      }
    },
  }
  SERVER_EVENT_HANDLERS['icode:session-status'] = SERVER_EVENT_HANDLERS['api-session:status']

  function decodeServerEvent(rawName, rawData) {
    let payload = rawData
    if (typeof rawData === 'string') {
      if (!rawData.trim()) return null
      try { payload = JSON.parse(rawData) } catch { payload = rawData }
    }
    let eventName = rawName || ''
    let args
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      if (payload.type === 'emit' && typeof payload.event === 'string') {
        eventName = payload.event
        args = Array.isArray(payload.args) ? payload.args : (payload.data !== undefined ? [payload.data] : [])
      } else if (!eventName && typeof payload.event === 'string') {
        eventName = payload.event
        args = Array.isArray(payload.args)
          ? payload.args
          : (payload.payload !== undefined ? [payload.payload] : payload.data !== undefined ? [payload.data] : [payload])
      } else {
        args = [payload]
      }
    } else if (Array.isArray(payload)) {
      args = payload
    } else {
      args = payload !== undefined ? [payload] : []
    }
    return eventName ? { normalized: eventName.replace('/', ':'), args } : null
  }

  function dispatchServerEvent(rawName, rawData) {
    const decoded = decodeServerEvent(rawName, rawData)
    if (!decoded) return
    const handler = Object.hasOwn(SERVER_EVENT_HANDLERS, decoded.normalized)
      ? SERVER_EVENT_HANDLERS[decoded.normalized]
      : null
    if (handler) handler(decoded.args, window.dshIcode)
  }

  // Clean SSE event channel (/icode/events) over fetch streaming (works uniformly on
  // Desktop dsh-app://, __DSH_TRANSPORT__.fetch, and Web http://) with EventSource fallback.
  let eventAbort = null
  let eventSource = null
  let reconnectTimer = null
  let healthyTimer = null
  let reconnectAttempt = 0
  let eventConsumers = 0
  let needsReconnectResync = false
  const SSE_HEALTHY_DURATION_MS = 2000

  const NAMED_SSE_EVENTS = [
    'icode:buddy', 'icode/buddy',
    'icode:workflow', 'icode/workflow',
    'icode:activity', 'icode/activity',
    'icode:notification', 'icode/notification',
    'icode:pending', 'icode/pending',
    'icode:history-reset', 'icode/history-reset',
    'icode:models-updated', 'icode/models-updated', 'llm/models-updated',
    'icode:bridge-state', 'icode/bridge-state', 'bridge/state',
    'icode:engine-changed', 'icode/engine-changed',
    'icode:default-engine', 'icode/default-engine',
    'icode:session-status', 'icode/session-status', 'api-session/status',
  ]

  function clearHealthyTimer() {
    if (healthyTimer) {
      clearTimeout(healthyTimer)
      healthyTimer = null
    }
  }

  function isHealthySsePayload(rawData) {
    if (typeof rawData !== 'string') return Boolean(rawData)
    const trimmed = rawData.trim()
    if (!trimmed) return false
    try {
      const parsed = JSON.parse(trimmed)
      if (parsed && typeof parsed === 'object' && parsed.type === 'error') return false
    } catch {}
    return true
  }

  function markSseHealthy() {
    clearHealthyTimer()
    reconnectAttempt = 0
    clearCapability('events.sse')
    if (needsReconnectResync) {
      needsReconnectResync = false
      resetTransientState()
      emitCustom('icode:bridge-state', { restarted: true })
    }
  }

  function closeEventSource() {
    clearHealthyTimer()
    needsReconnectResync = false
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
    if (eventAbort) {
      const ac = eventAbort
      eventAbort = null
      try { ac.abort() } catch {}
    }
    if (eventSource) {
      try { eventSource.close() } catch {}
      eventSource = null
    }
  }

  function scheduleReconnect() {
    if (eventConsumers <= 0 || reconnectTimer) return
    const delay = Math.min(30000, 1000 * Math.pow(2, reconnectAttempt))
    reconnectAttempt = Math.min(reconnectAttempt + 1, 6)
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      if (eventConsumers > 0 && !document.hidden) openEventSource()
    }, delay)
  }

  function openFallbackEventSource(url) {
    if (typeof EventSource !== 'function') {
      reportCapability('events.sse', tr('k1794'))
      return
    }
    let es
    try {
      es = new EventSource(url)
    } catch (error) {
      reportCapability('events.sse', tr('k1795') + (error?.message || error))
      return
    }
    eventSource = es
    let confirmed = false
    const confirmHealthy = () => {
      if (confirmed || eventSource !== es) return
      confirmed = true
      markSseHealthy()
    }
    const handleMessage = (name, data) => {
      if (eventSource !== es) return
      if (isHealthySsePayload(data)) confirmHealthy()
      dispatchServerEvent(name, data)
    }
    es.onopen = () => {
      if (eventSource !== es) return
      clearHealthyTimer()
      healthyTimer = setTimeout(confirmHealthy, SSE_HEALTHY_DURATION_MS)
    }
    es.onmessage = ev => handleMessage('', ev.data)
    for (const name of NAMED_SSE_EVENTS) {
      es.addEventListener(name, ev => handleMessage(name, ev.data))
    }
    es.onerror = () => {
      if (eventSource !== es) return
      clearHealthyTimer()
      try { es.close() } catch {}
      eventSource = null
      needsReconnectResync = true
      scheduleReconnect()
    }
  }

  function parseSseChunks(buffer, state, flush = false, onDataFrame = null) {
    let text = buffer
    let idx
    while ((idx = text.indexOf('\n')) >= 0) {
      let line = text.slice(0, idx)
      text = text.slice(idx + 1)
      if (line.endsWith('\r')) line = line.slice(0, -1)
      if (line === '') {
        if (state.data.length > 0) {
          const payload = state.data.join('\n')
          onDataFrame?.(payload)
          dispatchServerEvent(state.event, payload)
        }
        state.event = ''
        state.data.length = 0
        continue
      }
      if (line.startsWith(':')) continue
      const colon = line.indexOf(':')
      const field = colon === -1 ? line : line.slice(0, colon)
      let value = colon === -1 ? '' : line.slice(colon + 1)
      if (value.startsWith(' ')) value = value.slice(1)
      if (field === 'event') state.event = value
      else if (field === 'data') state.data.push(value)
    }
    if (flush && state.data.length > 0) {
      const payload = state.data.join('\n')
      onDataFrame?.(payload)
      dispatchServerEvent(state.event, payload)
      state.event = ''
      state.data.length = 0
    }
    return text
  }

  async function pumpFetchEventStream(url, ac) {
    let confirmed = false
    const confirmHealthy = () => {
      if (confirmed || eventAbort !== ac || ac.signal.aborted) return
      confirmed = true
      markSseHealthy()
    }
    const onDataFrame = payload => {
      if (isHealthySsePayload(payload)) confirmHealthy()
    }
    try {
      const response = await transportFetch(url.href, {
        method: 'GET',
        credentials: 'same-origin',
        headers: { Accept: 'text/event-stream' },
        cache: 'no-store',
        signal: ac.signal,
      })
      if (eventAbort !== ac || ac.signal.aborted) return
      if (!response.ok) throw new Error('HTTP ' + response.status)
      if (!response.body || typeof response.body.getReader !== 'function') {
        eventAbort = null
        openFallbackEventSource(url)
        return
      }
      clearHealthyTimer()
      healthyTimer = setTimeout(confirmHealthy, SSE_HEALTHY_DURATION_MS)
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      const sseState = { event: '', data: [] }
      let remainder = ''
      while (eventAbort === ac && !ac.signal.aborted) {
        const { done, value } = await reader.read()
        if (done) break
        if (value) {
          remainder = parseSseChunks(remainder + decoder.decode(value, { stream: true }), sseState, false, onDataFrame)
        }
      }
      if (eventAbort === ac && !ac.signal.aborted) {
        parseSseChunks(remainder + decoder.decode(), sseState, true, onDataFrame)
      }
      try { await reader.cancel() } catch {}
    } catch (error) {
      if (ac.signal.aborted || eventAbort !== ac) return
      if (reconnectAttempt >= 2) {
        reportCapability('events.sse', tr('k1796') + (error?.message || error))
      }
    } finally {
      if (eventAbort === ac) {
        clearHealthyTimer()
        eventAbort = null
        if (!ac.signal.aborted && eventConsumers > 0) {
          needsReconnectResync = true
          scheduleReconnect()
        }
      }
    }
  }

  function openEventSource() {
    if (eventAbort || eventSource || eventConsumers <= 0) return
    let url
    try {
      url = new URL('icode/events', document.baseURI)
      url.searchParams.set('locale', backendLocale())
    } catch (error) {
      reportCapability('events.sse', tr('k1795') + (error?.message || error))
      return
    }
    const useFetchStream = typeof globalThis.__DSH_TRANSPORT__?.fetch === 'function'
      || typeof fetch === 'function'
    if (useFetchStream && typeof AbortController === 'function' && typeof TextDecoder === 'function') {
      const ac = new AbortController()
      eventAbort = ac
      void pumpFetchEventStream(url, ac)
      return
    }
    openFallbackEventSource(url)
  }

  const resumeIfVisible = () => {
    if (eventConsumers > 0 && !document.hidden && !eventAbort && !eventSource) {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer)
        reconnectTimer = null
      }
      reconnectAttempt = 0
      openEventSource()
    }
  }

  function triggerAnchorDownload(href, filename) {
    const a = document.createElement('a')
    a.href = href
    a.download = filename || 'download'
    a.click()
  }

  async function downloadUrl(rawUrl, filename) {
    const href = typeof rawUrl === 'string' ? rawUrl : rawUrl?.href
    if (!href) return
    if (typeof globalThis.__DSH_TRANSPORT__?.fetch === 'function') {
      const res = await transportFetch(href, { method: 'GET', credentials: 'same-origin' })
      if (!res.ok) throw new Error(tr('k0075'))
      const blob = await res.blob()
      const objectUrl = URL.createObjectURL(blob)
      try {
        triggerAnchorDownload(objectUrl, filename)
      } finally {
        setTimeout(() => URL.revokeObjectURL(objectUrl), 5000)
      }
      return
    }
    triggerAnchorDownload(href, filename)
  }

  function connectEvents() {
    eventConsumers++
    if (eventConsumers === 1) {
      document.addEventListener('visibilitychange', resumeIfVisible)
      window.addEventListener('online', resumeIfVisible)
      window.addEventListener('pagehide', closeEventSource)
      openEventSource()
    }
    let released = false
    return () => {
      if (released) return
      released = true
      eventConsumers = Math.max(0, eventConsumers - 1)
      if (eventConsumers === 0) {
        document.removeEventListener('visibilitychange', resumeIfVisible)
        window.removeEventListener('online', resumeIfVisible)
        window.removeEventListener('pagehide', closeEventSource)
        closeEventSource()
      }
    }
  }

  window.dshIcode = {
    native: true,
    isIcode: true,
    running,
    flows,
    pending,
    isIcodeSession,
    isSessionIcode: isIcodeSession,
    setSessionPresetResolver,
    selected: () => isIcodeSession(),
    request,
    switchEngine: (engine, sessionId, opts = {}) =>
      request('bridge/setEngine', {
        engine,
        ...(sessionId ? { sessionId } : {}),
        ...(opts && typeof opts === 'object' ? opts : {}),
      }),
    setDefaultEngine: engine => request('bridge/setDefaultEngine', { engine }),
    getContextStatus: sessionId => request('bridge/contextStatus', { sessionId }),
    connectEvents,
    downloadUrl,
    notice,
    dismissNotices,
    _runWithNoticeMeta: runWithNoticeMeta,
    activity: () => {},
    activate: () => {},
    reportCapability,
    clearCapability,
    integration: () => integration.slice(),
  }
})()
