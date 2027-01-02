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
    try {
      return Boolean(sessionPresetResolver(sessionId))
    } catch {
      return false
    }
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
    let response
    try {
      response = await transportFetch(url.href, {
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
    } catch (err) {
      if (err?.name === 'TimeoutError') throw new Error(tr('k0074'))
      throw err
    }
    if (!response.ok) {
      let detail = ''
      try {
        const body = await response.json()
        detail = body?.result?.error?.message || body?.error?.message || ''
      } catch {}
      throw new Error(detail || tr('k0075'))
    }
    const body = await response.json()
    const result = body?.result
    if (!result?.ok) throw new Error(result?.error?.message || tr('k0076'))
    return result.value
  }

  function notice(message, positive = false) {
    if (positive && typeof document?.querySelectorAll === 'function') {
      for (const prev of document.querySelectorAll('.di-notice-positive:not(.di-buddy-notice)')) {
        try { prev.remove() } catch {}
      }
    }
    const box = document.createElement('div')
    box.className = 'di-notice' + (positive ? ' di-notice-positive' : '')
    box.setAttribute('role', positive ? 'status' : 'alert')
    if (message) box.textContent = String(message)
    if (!positive) {
      const close = document.createElement('button')
      close.type = 'button'
      close.textContent = tr('k0077')
      close.onclick = () => box.remove()
      box.append(close)
    }
    let stack = typeof document?.querySelector === 'function'
      ? document.querySelector('.di-notice-stack')
      : null
    if (!stack && document?.body && typeof document.createElement === 'function') {
      stack = document.createElement('div')
      stack.className = 'di-notice-stack'
      stack.setAttribute('data-dsh-plugin', 'dsh-icode')
      document.body.append(stack)
    }
    ;(stack || document.body)?.append(box)
    return box
  }

  // Clean SSE event channel (/icode/events) over fetch streaming (works uniformly on
  // Desktop dsh-app://, __DSH_TRANSPORT__.fetch, and Web http://) with EventSource fallback.
  let eventAbort = null
  let eventSource = null
  let reconnectTimer = null
  let reconnectAttempt = 0
  let eventConsumers = 0

  function dispatchServerEvent(rawName, rawData) {
    let payload = rawData
    if (typeof rawData === 'string') {
      if (!rawData.trim()) return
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
    if (!eventName) return
    const normalized = eventName.replace('/', ':')
    const api = window.dshIcode

    if (normalized === 'icode:buddy') {
      window.dispatchEvent(new CustomEvent('icode:buddy', { detail: args[0] }))
      return
    }
    if (normalized === 'icode:workflow') {
      const item = args[0]
      if (item && typeof item === 'object' && item.key) {
        if (item.active) flows.set(item.key, item)
        else flows.delete(item.key)
      }
      window.dispatchEvent(new CustomEvent('icode:workflow', { detail: item }))
      return
    }
    if (normalized === 'icode:activity') {
      const sid = typeof args[0] === 'string' ? args[0] : (args[0]?.sessionId || args[0]?.id || '')
      const row = typeof args[0] === 'string' ? args[1] : (args[0]?.event ?? args[0]?.row ?? args[0])
      if (sid && row) api?.panel?.activity?.(sid, row)
      window.dispatchEvent(new CustomEvent('icode:activity', { detail: { sessionId: sid, event: row } }))
      return
    }
    if (normalized === 'icode:notification') {
      const info = args[0]
      if (info) api?.panel?.alert?.(info)
      window.dispatchEvent(new CustomEvent('icode:notification', { detail: info }))
      return
    }
    if (normalized === 'icode:pending') {
      const sid = typeof args[0] === 'string' ? args[0] : (args[0]?.sessionId || args[0]?.id || '')
      const count = typeof args[0] === 'string' ? Number(args[1] || 0) : Number(args[0]?.count || 0)
      if (sid) {
        if (count > 0) pending.set(sid, count)
        else pending.delete(sid)
      }
      window.dispatchEvent(new CustomEvent('icode:pending', { detail: { sessionId: sid, count } }))
      return
    }
    if (normalized === 'icode:history-reset') {
      const sid = typeof args[0] === 'string' ? args[0] : (args[0]?.sessionId || args[0]?.id || '')
      if (sid) window.dispatchEvent(new CustomEvent('icode:history-reset', { detail: { id: sid, sessionId: sid } }))
      return
    }
    if (normalized === 'icode:models-updated' || normalized === 'llm:models-updated') {
      window.dispatchEvent(new CustomEvent('icode:models-updated', { detail: args[0] ?? null }))
      return
    }
    if (normalized === 'icode:bridge-state' || normalized === 'bridge:state') {
      window.dispatchEvent(new CustomEvent('icode:bridge-state', { detail: args[0] ?? null }))
      return
    }
    if (normalized === 'icode:engine-changed') {
      window.dispatchEvent(new CustomEvent('icode:engine-changed', { detail: args[0] ?? null }))
      return
    }
    if (normalized === 'icode:default-engine') {
      window.dispatchEvent(new CustomEvent('icode:default-engine', { detail: args[0] ?? null }))
      return
    }
    if (normalized === 'api-session:status' || normalized === 'icode:session-status') {
      const sid = typeof args[0] === 'string' ? args[0] : (args[0]?.sessionId || args[0]?.id || '')
      const isRunning = typeof args[0] === 'string' ? Boolean(args[1]) : Boolean(args[0]?.running)
      if (sid) {
        if (isRunning) running.add(sid)
        else running.delete(sid)
        api?.panel?.status?.(sid, isRunning ? tr('k0094') : '')
      }
    }
  }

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
    'api-session/status',
  ]

  function closeEventSource() {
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
      reportCapability('events.sse', 'EventSource API unavailable; live iCode event updates disabled.')
      return
    }
    let es
    try {
      es = new EventSource(url)
    } catch (error) {
      reportCapability('events.sse', 'Failed to open /icode/events: ' + (error?.message || error))
      return
    }
    eventSource = es
    es.onopen = () => {
      reconnectAttempt = 0
      clearCapability('events.sse')
    }
    es.onmessage = ev => dispatchServerEvent('', ev.data)
    for (const name of NAMED_SSE_EVENTS) {
      es.addEventListener(name, ev => dispatchServerEvent(name, ev.data))
    }
    es.onerror = () => {
      if (eventSource !== es) return
      try { es.close() } catch {}
      eventSource = null
      scheduleReconnect()
    }
  }

  function parseSseChunks(buffer, state, flush = false) {
    let text = buffer
    let idx
    while ((idx = text.indexOf('\n')) >= 0) {
      let line = text.slice(0, idx)
      text = text.slice(idx + 1)
      if (line.endsWith('\r')) line = line.slice(0, -1)
      if (line === '') {
        if (state.data.length > 0) {
          dispatchServerEvent(state.event, state.data.join('\n'))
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
      dispatchServerEvent(state.event, state.data.join('\n'))
      state.event = ''
      state.data.length = 0
    }
    return text
  }

  async function pumpFetchEventStream(url, ac) {
    try {
      const response = await transportFetch(url.href, {
        method: 'GET',
        credentials: 'same-origin',
        headers: { Accept: 'text/event-stream' },
        cache: 'no-store',
        signal: ac.signal,
      })
      if (eventAbort !== ac || ac.signal.aborted) return
      if (!response.ok) {
        throw new Error('HTTP ' + response.status)
      }
      if (!response.body || typeof response.body.getReader !== 'function') {
        eventAbort = null
        openFallbackEventSource(url)
        return
      }
      reconnectAttempt = 0
      clearCapability('events.sse')
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      const sseState = { event: '', data: [] }
      let remainder = ''
      while (eventAbort === ac && !ac.signal.aborted) {
        const { done, value } = await reader.read()
        if (done) break
        if (value) {
          remainder = parseSseChunks(remainder + decoder.decode(value, { stream: true }), sseState, false)
        }
      }
      if (eventAbort === ac && !ac.signal.aborted) {
        parseSseChunks(remainder + decoder.decode(), sseState, true)
      }
      try { await reader.cancel() } catch {}
    } catch (error) {
      if (ac.signal.aborted || eventAbort !== ac) return
      if (reconnectAttempt >= 2) {
        reportCapability('events.sse', 'Failed to stream /icode/events: ' + (error?.message || error))
      }
    } finally {
      if (eventAbort === ac) {
        eventAbort = null
        if (!ac.signal.aborted && eventConsumers > 0) scheduleReconnect()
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
      reportCapability('events.sse', 'Failed to open /icode/events: ' + (error?.message || error))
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

  async function downloadUrl(rawUrl, filename) {
    const href = typeof rawUrl === 'string' ? rawUrl : rawUrl?.href
    if (!href) return
    if (typeof globalThis.__DSH_TRANSPORT__?.fetch === 'function') {
      const res = await transportFetch(href, { method: 'GET', credentials: 'same-origin' })
      if (!res.ok) throw new Error(tr('k0075'))
      const blob = await res.blob()
      const objectUrl = URL.createObjectURL(blob)
      try {
        const a = document.createElement('a')
        a.href = objectUrl
        a.download = filename || 'download'
        a.click()
      } finally {
        setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
      }
      return
    }
    const a = document.createElement('a')
    a.href = href
    a.download = filename || 'download'
    a.click()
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
    activity: () => {},
    activate: () => {},
    reportCapability,
    clearCapability,
    integration: () => integration.slice(),
  }
})()
