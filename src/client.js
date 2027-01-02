// Native DSH 0.4 Web/Desktop Client plugin for iCode.
// Zero iframe, zero monkey-patching: mounts iCode features directly onto
// official DSH slots and services, scoped reactively to active iCode engine.
;(function bootstrapClient() {
  const i18n = globalThis.__DSH_ICODE_I18N__
  let tr = (key, params) => (i18n ? i18n.t(key, params) : key)

  const loader = window.__ModuleLoader__
  if (!loader || typeof loader.load !== 'function') {
    const message = tr('k0085')
    console.warn('[dsh-icode] moduleLoader: ' + message)
    window.dshIcode?.reportCapability?.('moduleLoader', message)
    return
  }

  // Pure stateless helpers shared across the native client adapter.
  function normalizeAgents(raw, activeAgent) {
    const list = []
    const seen = new Set()
    for (const item of Array.isArray(raw) ? raw : []) {
      if (typeof item === 'string' && item) {
        if (!seen.has(item)) { seen.add(item); list.push({ id: item, label: item }) }
      } else if (item && typeof item === 'object') {
        const id = String(item.id || item.name || '')
        if (id && !seen.has(id)) {
          seen.add(id)
          list.push({ id, label: String(item.displayName || item.name || id) })
        }
      }
    }
    if (activeAgent && !seen.has(activeAgent)) list.unshift({ id: activeAgent, label: activeAgent })
    return list
  }

  function normalizeMode(raw) {
    const value = String(raw || '').toLowerCase()
    return (value === 'auto' || value === 'bypass' || value === 'manual') ? value : 'manual'
  }

  function normalizeEngineValue(raw) {
    return raw === 'icode' ? 'icode' : raw === 'dsh' ? 'dsh' : ''
  }

  function parseSandboxMeta(data) {
    if (!data || typeof data !== 'object') return null
    const raw = data.sandbox
    if (raw && typeof raw === 'object') {
      const state = typeof raw.state === 'string' ? raw.state : ''
      const requested = Boolean(raw.requested ?? data.sandboxRequested)
      const mechanism = typeof raw.mechanism === 'string'
        ? raw.mechanism
        : (typeof data.sandboxMechanism === 'string' ? data.sandboxMechanism : '')
      const reasonsRaw = raw.reasons ?? data.sandboxReasons
      const reasons = Array.isArray(reasonsRaw)
        ? reasonsRaw.filter(Boolean).map(String)
        : (typeof reasonsRaw === 'string' && reasonsRaw ? [reasonsRaw] : [])
      return { active: state === 'active', warning: requested && state !== 'active', requested, state, mechanism, reasons }
    }
    if ('sandbox' in data || 'sandboxRequested' in data || 'sandboxMechanism' in data || 'sandboxReasons' in data) {
      const state = typeof raw === 'string' ? raw : ''
      const requested = Boolean(data.sandboxRequested)
      const mechanism = typeof data.sandboxMechanism === 'string' ? data.sandboxMechanism : ''
      const reasonsRaw = data.sandboxReasons ?? data.reasons
      const reasons = Array.isArray(reasonsRaw)
        ? reasonsRaw.filter(Boolean).map(String)
        : (typeof reasonsRaw === 'string' && reasonsRaw ? [reasonsRaw] : [])
      return { active: state === 'active', warning: requested && state !== 'active', requested, state, mechanism, reasons }
    }
    return null
  }

  function extractPresetId(res) {
    if (!res) return ''
    if (typeof res === 'string') return res
    if (typeof res !== 'object') return ''
    if (res.ok === true && 'value' in res) return extractPresetId(res.value)
    for (const key of ['agentPreset', 'id', 'presetId', 'selected', 'current', 'value']) {
      if (typeof res[key] === 'string' && res[key]) return res[key]
    }
    if (res.preset && typeof res.preset === 'object') {
      if (typeof res.preset.id === 'string' && res.preset.id) return res.preset.id
      if (typeof res.preset.agentPreset === 'string' && res.preset.agentPreset) return res.preset.agentPreset
    }
    return ''
  }

  function parsePresetSelectionEvent(args) {
    if (typeof args[0] === 'string') {
      const sid = args[0]
      if (typeof args[1] === 'string') return { sid, preset: args[1] }
      if (args[1] && typeof args[1] === 'object') {
        return { sid, preset: args[1].agentPreset ?? args[1].preset ?? args[1].id ?? '' }
      }
      return { sid, preset: '' }
    }
    if (args[0] && typeof args[0] === 'object') {
      return { sid: args[0].sessionId ?? args[0].id ?? '', preset: args[0].agentPreset ?? args[0].preset ?? '' }
    }
    return { sid: '', preset: '' }
  }

  function readSessionsSnapshotEntry(sessionsRef, sessionId) {
    if (!sessionId) return undefined
    const list = sessionsRef?.list
    if (typeof list?.getSnapshot !== 'function') return undefined
    try {
      const snap = list.getSnapshot()
      if (snap?.byId && Object.hasOwn(snap.byId, sessionId)) return snap.byId[sessionId]
      if (Array.isArray(snap?.items)) return snap.items.find(item => item?.sessionId === sessionId || item?.id === sessionId)
    } catch {}
    return undefined
  }

  function readSnapshotPreset(sessionsRef, sessionId) {
    const entry = readSessionsSnapshotEntry(sessionsRef, sessionId)
    if (!entry || typeof entry !== 'object') return undefined
    const preset = entry.projectionValues?.agentPreset ?? entry.agentPreset
    return typeof preset === 'string' && preset ? preset : undefined
  }

  function lookupAgentPresetsRemote(ctx, cachedRef) {
    if (cachedRef) return cachedRef
    if (typeof ctx.get === 'function') {
      try {
        const svc = ctx.get('remote:agentPresets') ?? ctx.get('remote.agentPresets')
        if (svc) return svc
      } catch {}
    }
    try { return ctx.remote?.agentPresets ?? null } catch { return null }
  }

  function injectAgentPresetsRemote(ctx, onChange) {
    if (typeof ctx.inject !== 'function') return
    for (const key of ['remote:agentPresets', 'remote.agentPresets']) {
      ctx.inject([key], scope => {
        const svc = scope.get?.(key) ?? scope.remote?.agentPresets ?? null
        if (svc) onChange(svc)
        scope.effect?.(() => () => onChange(null, svc), 'dsh-icode: agentPresets remote')
      })
    }
  }

  function buildToolsConfigOps({ enabled, currentEnabled, allowDraft, allow, denyDraft, deny }) {
    const parseList = text => text.split(/[\n,]/).map(item => item.trim()).filter(Boolean)
    const ops = []
    if (enabled !== currentEnabled) ops.push({ op: 'set', path: ['tools', 'enabled'], value: enabled })
    if (allowDraft !== allow.join('\n')) {
      if (allowDraft.trim() === '') ops.push({ op: 'unset', path: ['tools', 'allow'] })
      else ops.push({ op: 'set', path: ['tools', 'allow'], value: parseList(allowDraft) })
    }
    if (denyDraft !== deny.join('\n')) {
      if (denyDraft.trim() === '') ops.push({ op: 'unset', path: ['tools', 'deny'] })
      else ops.push({ op: 'set', path: ['tools', 'deny'], value: parseList(denyDraft) })
    }
    return ops
  }

  function mergeHeaderMeta(prev, data) {
    if (!data || data.missing) return prev
    let next = prev
    const set = (key, value) => {
      if (next[key] === value) return
      if (next === prev) next = { ...prev }
      next[key] = value
    }
    if ('branch' in data) set('branch', data.branch || '')
    if ('toolCount' in data) set('tools', data.toolCount ?? null)
    if ('hookCount' in data) set('hooks', Number(data.hookCount || 0))
    const sb = parseSandboxMeta(data)
    if (sb) {
      const prevSb = prev.sandbox
      if (!prevSb || prevSb.active !== sb.active || prevSb.warning !== sb.warning
          || prevSb.mechanism !== sb.mechanism || prevSb.reasons.join(';') !== sb.reasons.join(';')) {
        if (next === prev) next = { ...prev }
        next.sandbox = sb
      }
    }
    return next
  }

  function measureHeaderAvailability(bar, cluster, header) {
    const headerRect = header.getBoundingClientRect()
    const clusterRect = cluster.getBoundingClientRect()
    if (!headerRect.width) return null

    let rightUtilitiesLeft = null
    let cur = cluster
    while (cur && cur !== header) {
      let sib = cur.nextElementSibling
      while (sib) {
        if (!sib.closest?.('[data-dsh-plugin="dsh-icode"]') && !sib.querySelector?.('[data-dsh-plugin="dsh-icode"]')) {
          const cs = typeof getComputedStyle === 'function' ? getComputedStyle(sib) : null
          if (!cs || (cs.display !== 'none' && cs.visibility !== 'hidden')) {
            const r = sib.getBoundingClientRect()
            const hasInteractive = sib.matches?.('button, a, [role="button"]')
              || !!sib.querySelector?.('button, a, [role="button"]')
              || Boolean((sib.textContent || '').trim())
            if (r.width > 0 && r.height > 0 && hasInteractive && r.left >= clusterRect.left) {
              if (rightUtilitiesLeft === null || r.left < rightUtilitiesLeft) rightUtilitiesLeft = r.left
            }
          }
        }
        sib = sib.nextElementSibling
      }
      cur = cur.parentElement
    }

    const clusterOffsetLeft = Math.max(0, clusterRect.left - headerRect.left)
    let avail = rightUtilitiesLeft !== null
      ? (rightUtilitiesLeft - clusterRect.left - 14)
      : (header.clientWidth - clusterOffsetLeft - 148)

    let branch = cluster
    while (branch.parentElement && branch.parentElement !== header) branch = branch.parentElement
    const prev = branch.previousElementSibling
    if (prev && typeof getComputedStyle === 'function') {
      const grow = parseFloat(getComputedStyle(prev).flexGrow || '0')
      if (grow > 0) {
        const pr = prev.getBoundingClientRect()
        let needed = 0
        for (const child of prev.children) {
          const cr = child.getBoundingClientRect()
          if (cr.width > 0) needed += Math.min(cr.width, 180) + 6
        }
        avail += Math.max(0, pr.width - Math.min(needed || 160, 220))
      }
    }

    const pillEl = cluster.querySelector('[data-icode-engine-pill]')
    const pillW = pillEl ? pillEl.getBoundingClientRect().width + 6 : 0
    const barAvail = avail - pillW
    const rightLimit = rightUtilitiesLeft !== null ? rightUtilitiesLeft - 6 : headerRect.right - 6
    const colliding = clusterRect.right > rightLimit
      || (barAvail > 0 && bar.scrollWidth > barAvail + 4)
    return { barAvail, headerW: header.clientWidth, colliding }
  }

  // Reactive Observer Store managing per-session DSH <-> iCode engine resolution,
  // epoch-safe hydration, hot-switching, and partial-sandbox notifications.
  class SessionEngineStore {
    constructor(ctx, api, reactHooks) {
      this.ctx = ctx
      this.api = api
      this._useState = reactHooks.useState
      this._useEffect = reactHooks.useEffect
      this.sessionsRef = typeof ctx.get === 'function' ? (ctx.get('sessions') ?? null) : null
      this.uiWorkspaceRef = typeof ctx.get === 'function' ? (ctx.get('uiWorkspace') ?? null) : null
      this.agentPresetsRemoteRef = null
      this.composedCache = new Map()
      this.inFlight = new Map()
      this.lastSnapshotPresence = new Map()
      this.engineCache = new Map()
      this.defaultEngine = 'dsh'
      this.switchingSessions = new Set()
      this.sessionInfoFetched = new Set()
      this.sessionInfoInFlight = new Map()
      this.engineEpoch = new Map()
      this.defaultEngineEpoch = 0
      this.listeners = new Set()
      this.sandboxWarningShown = false

      injectAgentPresetsRemote(ctx, (svc, expected) => {
        if (expected === undefined || this.agentPresetsRemoteRef === expected) this.agentPresetsRemoteRef = svc
      })

      // Bind methods passed directly as detached callbacks / resolvers.
      this.isIcodeSession = this.isIcodeSession.bind(this)
      this.maybeWarnPartialSandbox = this.maybeWarnPartialSandbox.bind(this)
      this.handlePresetSelected = this.handlePresetSelected.bind(this)
      this.syncFromSessionsSnapshot = this.syncFromSessionsSnapshot.bind(this)
      this.useSessionEngine = this.useSessionEngine.bind(this)
      this.useIsIcode = this.useIsIcode.bind(this)
    }

    bindRefs(sessions, uiWorkspace) {
      this.sessionsRef = sessions
      this.uiWorkspaceRef = uiWorkspace
    }

    bumpSessionEpoch(sid) {
      if (!sid) return
      this.engineEpoch.set(sid, (this.engineEpoch.get(sid) || 0) + 1)
      this.sessionInfoInFlight.delete(sid)
    }

    notify() {
      for (const fn of this.listeners) { try { fn() } catch {} }
    }

    activeSessionId() {
      return this.uiWorkspaceRef?.selection?.getSnapshot?.()?.sessionId || this.api.current || ''
    }

    isBusy(sid) {
      return Boolean(sid && this.switchingSessions.has(sid))
    }

    notifyToast(msg) {
      if (!msg) return
      if (typeof this.api.panel?.notify === 'function') this.api.panel.notify(msg)
      else this.api.notice?.(msg, true)
    }

    reportError(err) {
      if (typeof this.api.panel?.error === 'function') this.api.panel.error(err)
      else this.api.notice?.(err?.message || String(err), false)
    }

    maybeWarnPartialSandbox(data) {
      if (this.sandboxWarningShown) return
      if (parseSandboxMeta(data)?.warning) {
        this.sandboxWarningShown = true
        this.api.notice?.(tr('k0082'))
      }
    }

    applySessionInfo(sid, info, opts = {}) {
      if (!info || typeof info !== 'object') return false
      let changed = false
      const defEng = normalizeEngineValue(info.defaultEngine)
      if ((opts.defaultEpoch === undefined || opts.defaultEpoch === this.defaultEngineEpoch)
          && defEng && this.defaultEngine !== defEng) {
        this.defaultEngine = defEng
        changed = true
      }
      if (sid) {
        const allowSid = opts.sessionEpoch === undefined || opts.sessionEpoch === (this.engineEpoch.get(sid) || 0)
        const eng = normalizeEngineValue(info.engine)
          || (typeof info.isIcode === 'boolean' ? (info.isIcode ? 'icode' : 'dsh') : '')
        if (allowSid && eng && this.engineCache.get(sid) !== eng) {
          this.engineCache.set(sid, eng)
          changed = true
        }
        if (typeof info.preset === 'string' && info.preset && this.composedCache.get(sid) !== info.preset) {
          this.composedCache.set(sid, info.preset)
          changed = true
        }
      }
      if (Array.isArray(info.sessions)) {
        for (const item of info.sessions) {
          const id = item?.sessionId || item?.id || ''
          if (!id) continue
          const eng = normalizeEngineValue(item.engine)
            || (typeof item.isIcode === 'boolean' ? (item.isIcode ? 'icode' : 'dsh') : '')
          if (eng) {
            this.sessionInfoFetched.add(id)
            if (!this.engineEpoch.has(id) && this.engineCache.get(id) !== eng) {
              this.engineCache.set(id, eng)
              changed = true
            }
          }
          if (typeof item.preset === 'string' && item.preset && this.composedCache.get(id) !== item.preset) {
            this.composedCache.set(id, item.preset)
            changed = true
          }
        }
      }
      return changed
    }

    fetchSessionInfo(sessionId) {
      if (!sessionId || typeof this.api.request !== 'function') return Promise.resolve(null)
      if (this.sessionInfoInFlight.has(sessionId)) return this.sessionInfoInFlight.get(sessionId)
      const sessionEpoch = this.engineEpoch.get(sessionId) || 0
      const defaultEpoch = this.defaultEngineEpoch
      const task = Promise.resolve()
        .then(() => this.api.request('bridge/sessionInfo', { sessionId }))
        .then(info => {
          if (this.sessionInfoInFlight.get(sessionId) === task) this.sessionInfoInFlight.delete(sessionId)
          this.sessionInfoFetched.add(sessionId)
          this.maybeWarnPartialSandbox(info)
          if (this.applySessionInfo(sessionId, info, { sessionEpoch, defaultEpoch })) this.notify()
          return info
        }, () => {
          if (this.sessionInfoInFlight.get(sessionId) === task) this.sessionInfoInFlight.delete(sessionId)
          return null
        })
      this.sessionInfoInFlight.set(sessionId, task)
      return task
    }

    ensureSessionInfo(sessionId) {
      if (sessionId && !this.sessionInfoFetched.has(sessionId) && !this.sessionInfoInFlight.has(sessionId)) {
        void this.fetchSessionInfo(sessionId)
      }
    }

    ensureComposed(sessionId) {
      if (!sessionId || this.composedCache.has(sessionId) || this.inFlight.has(sessionId)) return
      const svc = lookupAgentPresetsRemote(this.ctx, this.agentPresetsRemoteRef)
      const queryComposed = typeof svc?.composed === 'function'
        ? Promise.resolve()
          .then(() => svc.composed(sessionId))
          .catch(err => { try { return svc.composed({ sessionId }) } catch { throw err } })
          .then(res => ({ ok: true, id: extractPresetId(res) }), () => ({ ok: false, id: '' }))
        : Promise.resolve({ ok: false, id: '' })
      const queryInfo = !this.sessionInfoFetched.has(sessionId) ? this.fetchSessionInfo(sessionId) : Promise.resolve(null)
      const task = Promise.all([queryComposed, queryInfo]).then(([composedRes, info]) => {
        this.inFlight.delete(sessionId)
        const resolved = composedRes.id || (info?.isIcode || info?.preset === 'icode'
          ? 'icode'
          : (typeof info?.preset === 'string' && info.preset ? info.preset : ''))
        if (resolved || composedRes.ok || info !== null) {
          const prev = this.composedCache.get(sessionId)
          this.composedCache.set(sessionId, resolved)
          if (prev !== resolved) this.notify()
        }
      }, () => {
        this.inFlight.delete(sessionId)
      })
      this.inFlight.set(sessionId, task)
    }

    resolveEngine(sessionId) {
      const sid = sessionId || this.activeSessionId()
      if (!sid) return this.defaultEngine || 'dsh'
      if (this.engineCache.has(sid)) return this.engineCache.get(sid)
      if (readSnapshotPreset(this.sessionsRef, sid) === 'icode' || this.composedCache.get(sid) === 'icode') {
        this.ensureSessionInfo(sid)
        return 'icode'
      }
      this.ensureComposed(sid)
      this.ensureSessionInfo(sid)
      return 'dsh'
    }

    isIcodeSession(sessionId) {
      return this.resolveEngine(sessionId) === 'icode'
    }

    forget(sid) {
      this.composedCache.delete(sid)
      this.inFlight.delete(sid)
      this.lastSnapshotPresence.delete(sid)
      this.engineCache.delete(sid)
      this.switchingSessions.delete(sid)
      this.sessionInfoFetched.delete(sid)
      this.sessionInfoInFlight.delete(sid)
      this.engineEpoch.delete(sid)
    }

    async _switchDefaultEngine(target) {
      if (this.defaultEngine === target) return
      const prevDefault = this.defaultEngine
      this.defaultEngineEpoch++
      this.defaultEngine = target
      this.notify()
      try {
        if (typeof this.api.setDefaultEngine === 'function') await this.api.setDefaultEngine(target)
        else if (typeof this.api.request === 'function') await this.api.request('bridge/setDefaultEngine', { engine: target })
        this.notifyToast(target === 'icode' ? tr('k1751') : tr('k1752'))
      } catch (err) {
        this.defaultEngine = prevDefault
        this.notify()
        this.reportError(err)
      }
    }

    async performSwitch(targetEngine, explicitSessionId) {
      const sid = explicitSessionId !== undefined ? explicitSessionId : this.activeSessionId()
      const target = targetEngine === 'icode' ? 'icode' : 'dsh'
      if (sid && this.switchingSessions.has(sid)) return
      if (sid && this.api.running.has(sid)) { this.notifyToast(tr('k1747')); return }
      if (!sid) { await this._switchDefaultEngine(target); return }
      if (this.resolveEngine(sid) === target) return

      this.bumpSessionEpoch(sid)
      this.switchingSessions.add(sid)
      this.notify()
      try {
        const res = typeof this.api.switchEngine === 'function'
          ? await this.api.switchEngine(target, sid, { setDefault: true })
          : await this.api.request('bridge/setEngine', { engine: target, sessionId: sid, setDefault: true })
        const nextEngine = normalizeEngineValue(res?.engine) || target
        this.bumpSessionEpoch(sid)
        this.defaultEngineEpoch++
        this.engineCache.set(sid, nextEngine)
        this.sessionInfoFetched.add(sid)
        this.defaultEngine = nextEngine
        window.dispatchEvent(new Event(nextEngine === 'icode' ? 'icode:show' : 'icode:hide'))
        Promise.resolve(this.sessionsRef?.refresh?.()).catch(() => {})
        const modelSuffix = res?.selectedModel?.model ? ' (' + res.selectedModel.model + ')' : ''
        if (nextEngine === 'icode') {
          const pendingTurns = Number(res?.pendingDshTurns || 0)
          this.notifyToast(pendingTurns > 0 ? tr('k1753') + pendingTurns + tr('k1754') : tr('k1755') + modelSuffix)
        } else {
          this.notifyToast(!res?.isBlank ? tr('k1756') : tr('k1757') + modelSuffix)
        }
      } catch (err) {
        this.reportError(err)
      } finally {
        this.switchingSessions.delete(sid)
        this.notify()
      }
    }

    hydrateStartup() {
      if (typeof this.api.request !== 'function') return
      let alive = true
      const startDefaultEpoch = this.defaultEngineEpoch
      this.ctx.effect(() => () => { alive = false }, 'dsh-icode: startup sessionInfo guard')
      Promise.resolve()
        .then(() => this.api.request('bridge/sessionInfo', {}))
        .then(info => {
          if (!alive || !info) return
          if (this.applySessionInfo('', info, { defaultEpoch: startDefaultEpoch })) this.notify()
          this.maybeWarnPartialSandbox(info)
          if (!this.sandboxWarningShown && !parseSandboxMeta(info)) {
            return this.api.request('backend/info', {}).then(backendInfo => {
              if (alive && backendInfo) this.maybeWarnPartialSandbox(backendInfo)
            }, () => {})
          }
        })
        .catch(() => {})
    }

    attachEngineEvents() {
      this.ctx.effect(() => {
        const onEngineChanged = ev => {
          const detail = ev?.detail
          if (!detail || typeof detail !== 'object') return
          const sid = detail.sessionId || detail.id || ''
          const eng = normalizeEngineValue(detail.engine)
          if (sid && eng) {
            this.bumpSessionEpoch(sid)
            this.engineCache.set(sid, eng)
            this.sessionInfoFetched.add(sid)
          }
          const defEng = normalizeEngineValue(detail.defaultEngine)
          if (defEng) { this.defaultEngineEpoch++; this.defaultEngine = defEng }
          this.notify()
          if (eng === 'icode' && (!sid || sid === this.activeSessionId())) window.dispatchEvent(new Event('icode:show'))
          else if (eng === 'dsh' && sid && sid === this.activeSessionId()) window.dispatchEvent(new Event('icode:hide'))
        }
        const onDefaultEngine = ev => {
          const detail = ev?.detail
          const eng = normalizeEngineValue(typeof detail === 'string' ? detail : (detail?.engine ?? detail?.defaultEngine))
          if (!eng) return
          this.defaultEngineEpoch++
          this.defaultEngine = eng
          this.notify()
        }
        window.addEventListener('icode:engine-changed', onEngineChanged)
        window.addEventListener('icode:default-engine', onDefaultEngine)
        return () => {
          window.removeEventListener('icode:engine-changed', onEngineChanged)
          window.removeEventListener('icode:default-engine', onDefaultEngine)
        }
      }, 'dsh-icode: follow engine events')
    }

    handlePresetSelected(...args) {
      const { sid, preset } = parsePresetSelectionEvent(args)
      if (sid) {
        if (preset) {
          const presetStr = String(preset)
          this.composedCache.set(sid, presetStr)
          if (!this.switchingSessions.has(sid)) {
            const nextEngine = presetStr === 'icode' ? 'icode' : 'dsh'
            this.bumpSessionEpoch(sid)
            this.engineCache.set(sid, nextEngine)
            this.sessionInfoFetched.add(sid)
            if (nextEngine === 'icode' && sid === this.activeSessionId()) window.dispatchEvent(new Event('icode:show'))
          }
        } else {
          this.composedCache.delete(sid)
        }
        this.inFlight.delete(sid)
      } else {
        this.composedCache.clear()
        this.inFlight.clear()
      }
      this.notify()
    }

    syncFromSessionsSnapshot() {
      let changed = false
      for (const [sid, cached] of [...this.composedCache]) {
        const existed = this.lastSnapshotPresence.get(sid) === true
        const existsNow = !!readSessionsSnapshotEntry(this.sessionsRef, sid)
        this.lastSnapshotPresence.set(sid, existsNow)
        const snapPreset = readSnapshotPreset(this.sessionsRef, sid)
        if (snapPreset && snapPreset !== cached) { this.composedCache.set(sid, snapPreset); changed = true }
        else if (!existed && existsNow && !cached) { this.composedCache.delete(sid); changed = true }
        else if (existed && !existsNow) { this.forget(sid); changed = true }
      }
      const cur = this.activeSessionId()
      if (cur) {
        const curSnapPreset = readSnapshotPreset(this.sessionsRef, cur)
        if (curSnapPreset && this.composedCache.get(cur) !== curSnapPreset) {
          this.composedCache.set(cur, curSnapPreset)
          changed = true
        }
        this.resolveEngine(cur)
      }
      if (changed) this.notify()
    }

    useSessionEngine(sessionId) {
      const [, bump] = this._useState(0)
      this._useEffect(() => {
        const listener = () => bump(n => n + 1)
        this.listeners.add(listener)
        this.resolveEngine(sessionId)
        return () => { this.listeners.delete(listener) }
      }, [sessionId])
      return this.resolveEngine(sessionId)
    }

    useIsIcode(sessionId) {
      return this.useSessionEngine(sessionId) === 'icode'
    }
  }

  loader.load({
    id: 'dsh-icode',
    factory(require) {
      if (!window.dshIcode) return { apply() {} }
      const { createElement: h, useState, useRef, useEffect, useLayoutEffect } = require('react')
      const api = window.dshIcode
      const report = (feature, message) => {
        console.warn('[dsh-icode] ' + feature + ': ' + message)
        api.reportCapability?.(feature, message)
      }

      const UI_COMPONENT_EXPORTS = new Set(['Button', 'Pill', 'Switch', 'Input', 'Tooltip', 'Menu', 'UserMessageBubble', 'MarkdownText'])

      function createUiFallbacks() {
        const fallbackIcon = props => h('svg', {
          viewBox: '0 0 24 24',
          width: props?.size || 16,
          height: props?.size || 16,
          fill: 'none',
          'aria-hidden': 'true',
        },
        h('circle', { cx: 12, cy: 12, r: 7, stroke: 'currentColor', strokeWidth: 1.6 }),
        h('path', { d: 'M9 12h6', stroke: 'currentColor', strokeWidth: 1.6 }))
        return {
          fallbackIcon,
          Button: ({ children, onClick, disabled, title, variant: _variant, size: _size, icon: _icon, ...rest }) =>
            h('button', { type: 'button', onClick, disabled, title, ...rest }, children),
          Pill: ({ children, active, onClick, disabled, className, ...rest }) =>
            h('button', {
              type: 'button',
              className: className || 'di-ui-fallback-pill',
              'data-active': active ? 'true' : undefined,
              'aria-pressed': active !== undefined ? !!active : undefined,
              disabled,
              onClick,
              ...rest,
            }, children),
          Switch: ({ checked, onChange, label, disabled, className, ...rest }) =>
            h('label', { className: className || 'di-ui-fallback-switch' },
              h('input', {
                type: 'checkbox',
                checked: !!checked,
                disabled,
                onChange: e => onChange?.(!!e.target.checked),
                ...rest,
              }),
              label && h('span', null, label)),
          Input: ({ value, onChange, ...rest }) =>
            h('input', { value, onChange, ...rest }),
          Tooltip: ({ children }) => children,
          Menu: ({ open, anchor, items = [], onSelect, onClose }) =>
            h('span', { className: 'di-ui-fallback-menu' }, anchor, open && h('div', { role: 'menu' },
              items.filter(item => item.type !== 'separator').map((item, index) => h('button', {
                type: 'button',
                role: 'menuitem',
                key: item.id || index,
                disabled: item.disabled,
                onClick: () => { onSelect?.(item.id, item); onClose?.() },
              }, item.icon, item.label)))),
          UserMessageBubble: ({ children, className }) => h('div', { className }, children),
          writeClipboard: async text => {
            try { await navigator.clipboard.writeText(text); return true } catch { return false }
          },
        }
      }

      const ui = loadUi(require)

      function loadUi(req) {
        const names=[
          'Button','Pill','Switch','Input','Tooltip','Menu','UserMessageBubble','writeClipboard',
          'IconInfoOutlineRegular','IconTerminalOutlineRegular','IconClockOutlineRegular','IconQuestionOutlineRegular',
          'IconFilesDiffOutlineRegular','IconDatabaseOutlineRegular','IconGaugeOutlineRegular','IconSettingsOutlineRegular',
          'IconQuestionOutlineMedium','IconFilesDiffOutlineMedium','IconCheckOutlineRegular','IconCopyOutlineRegular',
          'IconQuoteOutlineRegular','IconQueueOutlineRegular','IconGitBranchOutlineRegular','IconShieldOutlineRegular',
          'IconHubOutlineRegular','IconPluginPinwheelOutlineRegular','IconCordisPluginOutlineRegular','IconLinkOutlineRegular',
          'IconInspectOutlineRegular','IconBrowseOutlineRegular','IconEllipsisOutlineMedium','IconSlidersTwoOutlineRegular',
          'IconAgentPresetOutlineRegular','IconChecklistOutlineRegular','IconChevronDownOutlineRegular','IconStopFillRegular',
          'IconSendOutlineMedium','IconCodeOutlineRegular','IconFlatListOutlineRegular','IconDownloadOutlineRegular',
        ]
        let real={}
        let loadError = ''
        try {
          real = req('@deepseek-ai/dsh-client-ui-primitives/client') || {}
        } catch (error) {
          loadError = error?.message || String(error)
        }
        const fallbacks = createUiFallbacks()
        const out = {}
        const missing = []
        const isComponentObject = value => {
          if (typeof value !== 'object' || value === null || typeof value.$$typeof !== 'symbol') return false
          const tag = value.$$typeof
          if (tag === Symbol.for('react.forward_ref')) return typeof value.render === 'function'
          if (tag === Symbol.for('react.memo')) return typeof value.type === 'function' || isComponentObject(value.type)
          if (tag === Symbol.for('react.lazy')) return typeof value._init === 'function' || Object.hasOwn(value, '_payload')
          return typeof value.render === 'function'
        }
        const isExport = (name, value) => typeof value === 'function' ||
          (UI_COMPONENT_EXPORTS.has(name) && isComponentObject(value))
        for (const name of names) {
          if (isExport(name, real[name])) { out[name] = real[name]; continue }
          missing.push(name)
          out[name] = fallbacks[name] || fallbacks.fallbackIcon
        }
        out.MarkdownText = isExport('MarkdownText', real.MarkdownText) ? real.MarkdownText : null
        if (loadError || missing.length) {
          report('ui.primitives', (loadError ? tr('k0086') + loadError + tr('k0087') : '') +
            tr('k0088') + missing.length + '/' + names.length + tr('k0089') +
            (missing.slice(0, 8).join(', ') || tr('k0090')) + tr('k0091'))
        }
        return out
      }

      const pageIcons = {
        rename: ui.IconInfoOutlineRegular,
        access: ui.IconTerminalOutlineRegular,
        sessions: ui.IconClockOutlineRegular,
        btw: ui.IconQuestionOutlineRegular,
        diff: ui.IconFilesDiffOutlineRegular,
        usage: ui.IconDatabaseOutlineRegular,
        fold: ui.IconGaugeOutlineRegular,
        runtime: ui.IconSettingsOutlineRegular,
        export: ui.IconDownloadOutlineRegular,
      }

      const sideGuide = {
        btw: { order: 40, title: () => tr('k0625'), description: () => tr('k0092'), icon: ui.IconQuestionOutlineMedium },
        diff: { order: 50, title: () => tr('k1750'), description: () => tr('k0093'), icon: ui.IconFilesDiffOutlineMedium },
      }

      const SLOT_LABELS = {
        'conversation.chat.user-actions': () => tr('k0158'),
        'conversation.input.overlay': () => tr('k0159'),
        'conversation.session.panel.activity.icon': () => tr('k0160'),
        'conversation.input.model.options': () => tr('k0162'),
        'contextMenu.icon': () => tr('k0163'),
        'sidebar.right.pane.tab': () => tr('k0164'),
        'sidebar.right.pane.tab.title': () => tr('k0165'),
        'main': () => tr('k0166'),
        'sidebar.footer.action': () => tr('k0167'),
        'conversation.session.header.actions': () => tr('k0168'),
        'conversation.view': () => tr('k0170'),
        'plugins.row.config': () => tr('k0128'),
      }

      const EMPTY_HEADER_META = { branch: '', tools: null, hooks: 0, sandbox: null }

      function Icon({ path, size = 17 }) {
        return h('svg', {
          viewBox: '0 0 24 24',
          width: size,
          height: size,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.65,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
        }, h('path', { d: path }))
      }

      function useLocaleTick() {
        const [tick, bump] = useState(0)
        useEffect(() => {
          const onLocale = () => bump(n => n + 1)
          window.addEventListener('icode:locale', onLocale)
          return () => window.removeEventListener('icode:locale', onLocale)
        }, [])
        return tick
      }

      function ToolsListField({ label, attr, rows, value, disabled, onChange }) {
        return h('label', { className: 'di-config-field' }, h('span', null, label),
          h('textarea', {
            [attr]: '',
            className: 'di-config-textarea',
            rows,
            value,
            disabled,
            spellCheck: false,
            onChange: e => onChange(e.target.value),
          }))
      }

      // DSH plugin-manager configuration page for this row (tools.enabled / allow / deny).
      function ToolsConfigPage(props) {
        useLocaleTick()
        const form = props?.form
        const state = form?.state
        const tools = state?.value && typeof state.value === 'object' && state.value.tools && typeof state.value.tools === 'object'
          ? state.value.tools : {}
        const currentEnabled = tools.enabled !== false
        const allow = Array.isArray(tools.allow) ? tools.allow : []
        const deny = Array.isArray(tools.deny) ? tools.deny : []
        const allowText = allow.join('\n')
        const denyText = deny.join('\n')
        const [enabled, setEnabled] = useState(currentEnabled)
        const [allowDraft, setAllowDraft] = useState(allowText)
        const [denyDraft, setDenyDraft] = useState(denyText)
        const [saving, setSaving] = useState(false)
        const [message, setMessage] = useState('')
        const switchRowRef = useRef(null)
        const revision = state?.revision
        const resetDrafts = () => {
          setEnabled(currentEnabled)
          setAllowDraft(allowText)
          setDenyDraft(denyText)
        }
        useEffect(() => {
          setEnabled(currentEnabled)
          setAllowDraft(allowText)
          setDenyDraft(denyText)
        }, [revision, currentEnabled, allowText, denyText])
        useLayoutEffect(() => {
          if (props?.view === 'summary') return
          const btn = switchRowRef.current?.querySelector('button[role="switch"]')
          if (btn) btn.setAttribute('data-config-enabled', '')
        }, [props?.view])
        if (props?.view === 'summary') return h('span', null, tr('k0128'))
        const writable = state?.writable !== false && !!form
        const save = async () => {
          if (!form || saving) return
          const ops = buildToolsConfigOps({ enabled, currentEnabled, allowDraft, allow, denyDraft, deny })
          if (!ops.length) { setMessage(tr('k0129')); return }
          setSaving(true)
          setMessage('')
          try {
            const ok = await form.mutate(ops, state?.revision)
            if (ok) setMessage(tr('k0130'))
            else { resetDrafts(); setMessage(tr('k0131')) }
          } catch (error) {
            resetDrafts()
            setMessage(tr('k0132') + (error?.message || error))
          } finally {
            setSaving(false)
          }
        }
        const currentAllow = allow.length ? allow.join(', ') : tr('k0133')
        const currentDeny = deny.length ? deny.join(', ') : tr('k0134')
        const fieldDisabled = !writable || saving
        return h('div', {
          'data-dsh-tools-config': '',
          'data-dsh-plugin': 'dsh-icode',
          'data-dsh-part': 'panel',
          className: 'di-dsh-tools-config',
        },
        h('p', { className: 'di-config-desc' }, tr('k0135')),
        h('div', { ref: switchRowRef, className: 'di-config-toggle' },
          h(ui.Switch, {
            'data-config-enabled': '',
            checked: enabled,
            onChange: next => setEnabled(typeof next === 'boolean' ? next : !!(next?.target ? next.target.checked : next)),
            label: tr('k0136'),
            disabled: fieldDisabled,
          })),
        h(ToolsListField, { label: tr('k0137'), attr: 'data-config-allow', rows: 3, value: allowDraft, disabled: fieldDisabled, onChange: setAllowDraft }),
        h(ToolsListField, { label: tr('k0138'), attr: 'data-config-deny', rows: 2, value: denyDraft, disabled: fieldDisabled, onChange: setDenyDraft }),
        h('div', { className: 'di-config-actions' },
          h(ui.Button, { variant: 'primary', size: 'sm', 'data-config-save': '', disabled: fieldDisabled, onClick: save },
            saving ? tr('k0139') : tr('k0140')),
          h('span', { 'data-config-message': '', className: 'di-config-message', 'aria-live': 'polite' }, message)),
        h('p', { 'data-config-current': '', className: 'di-config-current' },
          tr('k0141') + String(currentEnabled) + ' · allow ' + currentAllow + ' · deny ' + currentDeny))
      }

      const createSessionEngineTracker = ctx => new SessionEngineStore(ctx, api, { useState, useEffect })

      function useBridgeHeaderPolling(sessionId, setters) {
        const { setAgents, setCurrentAgent, setMode, setPendingCount, setStatus, setMeta, applyHeaderMeta } = setters
        useEffect(() => {
          let dead = false
          setAgents([])
          setCurrentAgent('')
          setMode('manual')
          setMeta(EMPTY_HEADER_META)
          setStatus(api.running.has(sessionId) ? tr('k0094') : '')
          if (!sessionId) return

          const applyBridgeState = state => {
            if (!state || typeof state !== 'object' || state.missing) return false
            const activeAgent = String(state.agent ?? state.defaultAgent ?? state.currentAgent ?? state.preset ?? '')
            const normalized = normalizeAgents(state.agents ?? state.presets, activeAgent)
            if (normalized.length) setAgents(normalized)
            if (activeAgent) setCurrentAgent(activeAgent)
            const rawMode = state.mode ?? state.defaultMode ?? state.approvalMode ?? state.approval
            if (rawMode) setMode(normalizeMode(rawMode))
            if ('pendingCount' in state && state.pendingCount != null) {
              setPendingCount(Number(state.pendingCount || 0))
            }
            if (state.running === true) setStatus(prev => prev || tr('k0094'))
            else if (state.running === false) setStatus('')
            if ('branch' in state || 'sandbox' in state || 'toolCount' in state || 'hookCount' in state) {
              applyHeaderMeta(state)
              return true
            }
            return state.bound === false
          }

          const readState = async () => {
            if (document.hidden || dead) return
            let gotHeaderMeta = false
            let gotAgents = false
            try {
              const state = await api.request('bridge/state', { sessionId })
              if (dead) return
              if (state && typeof state === 'object' && !state.missing) {
                if (Array.isArray(state.agents) && state.agents.length) gotAgents = true
                gotHeaderMeta = applyBridgeState(state)
              }
            } catch {}
            if (dead) return
            if (!gotAgents) {
              try {
                const picker = await api.request('icode/picker', { sessionId, agents: true })
                if (!dead && picker) {
                  const cur = String(picker.current || '')
                  const normalized = normalizeAgents(picker.items, cur)
                  if (normalized.length) setAgents(normalized)
                  if (cur) setCurrentAgent(cur)
                }
              } catch {}
            }
            if (dead || gotHeaderMeta) return
            try {
              const data = await api.request('session/header', { sessionId })
              if (!dead) applyHeaderMeta(data)
            } catch {}
          }

          void readState()
          const timer = setInterval(readState, 8000)
          const onBridgeState = ev => {
            const detail = ev?.detail
            if (detail && typeof detail === 'object') {
              if (detail.restarted === true) {
                void readState()
                return
              }
              if (detail.sessionId && detail.sessionId !== sessionId) return
              applyBridgeState(detail)
            } else {
              void readState()
            }
          }
          const onRefresh = () => { void readState() }
          window.addEventListener('icode:bridge-state', onBridgeState)
          window.addEventListener('icode:models-updated', onRefresh)
          return () => {
            dead = true
            clearInterval(timer)
            window.removeEventListener('icode:bridge-state', onBridgeState)
            window.removeEventListener('icode:models-updated', onRefresh)
          }
        }, [sessionId])
      }

      function useHeaderLiveEvents(sessionId, { applyHeaderMeta, setStatus, setWaiting, setPendingCount }) {
        useEffect(() => {
          if (!sessionId) return
          api.current = sessionId
          const onStatus = e => {
            if (e.detail?.id !== sessionId) return
            if (e.detail.toolCount != null) applyHeaderMeta({ toolCount: e.detail.toolCount })
            else if (e.detail.hookCount != null) applyHeaderMeta({ hookCount: e.detail.hookCount })
            else setStatus(e.detail.text || '')
          }
          const onWorkflow = () => setWaiting([...api.flows.values()].find(f => f.pending) || null)
          const onPending = () => setPendingCount(api.pending.get(sessionId) || 0)
          window.addEventListener('icode:status', onStatus)
          window.addEventListener('icode:workflow', onWorkflow)
          window.addEventListener('icode:pending', onPending)
          onWorkflow()
          onPending()
          return () => {
            window.removeEventListener('icode:status', onStatus)
            window.removeEventListener('icode:workflow', onWorkflow)
            window.removeEventListener('icode:pending', onPending)
            if (api.current === sessionId) api.current = undefined
          }
        }, [sessionId])
      }

      function useIcodeHeaderState(sessionId, maybeWarnPartialSandbox) {
        const [agents, setAgents] = useState([])
        const [currentAgent, setCurrentAgent] = useState('')
        const [mode, setMode] = useState('manual')
        const [switching, setSwitching] = useState(false)
        const [status, setStatus] = useState(() => (api.running.has(sessionId) ? tr('k0094') : ''))
        const [waiting, setWaiting] = useState(() => [...api.flows.values()].find(f => f.pending) || null)
        const [pendingCount, setPendingCount] = useState(() => api.pending.get(sessionId) || 0)
        const [meta, setMeta] = useState(EMPTY_HEADER_META)
        const sessionRef = useRef(sessionId)
        sessionRef.current = sessionId

        useEffect(() => { setSwitching(false) }, [sessionId])

        const applyHeaderMeta = data => {
          maybeWarnPartialSandbox?.(data)
          setMeta(prev => mergeHeaderMeta(prev, data))
        }
        useBridgeHeaderPolling(sessionId, {
          setAgents, setCurrentAgent, setMode, setPendingCount, setStatus, setMeta, applyHeaderMeta,
        })
        useHeaderLiveEvents(sessionId, { applyHeaderMeta, setStatus, setWaiting, setPendingCount })

        const onAgentChange = async value => {
          const next = typeof value === 'string' ? value : value?.target?.value
          if (!next || next === currentAgent) return
          const sid = sessionId
          const prev = currentAgent
          setCurrentAgent(next)
          setSwitching(true)
          try {
            const updated = await api.request('bridge/setAgent', { sessionId: sid, agent: next })
            if (sessionRef.current !== sid) return
            applyHeaderMeta(updated)
            api.panel?.notify?.('Agent · ' + next)
          } catch (err) {
            if (sessionRef.current === sid) setCurrentAgent(prev)
            api.panel?.error?.(err)
          } finally {
            if (sessionRef.current === sid) setSwitching(false)
          }
        }

        const onModeChange = async value => {
          const raw = typeof value === 'string' ? value : value?.target?.value
          const next = normalizeMode(raw)
          if (next === mode) return
          if (next === 'bypass' && typeof window.confirm === 'function' && !window.confirm(tr('k1802'))) return
          const sid = sessionId
          const prev = mode
          setMode(next)
          setSwitching(true)
          try {
            const updated = await api.request('bridge/setMode', { sessionId: sid, mode: next })
            if (sessionRef.current !== sid) return
            applyHeaderMeta(updated)
            const modeNames = { manual: tr('k0798'), auto: tr('k0799'), bypass: tr('k0357') }
            api.panel?.notify?.(tr('k0631') + ' · ' + modeNames[next])
          } catch (err) {
            if (sessionRef.current === sid) setMode(prev)
            api.panel?.error?.(err)
          } finally {
            if (sessionRef.current === sid) setSwitching(false)
          }
        }

        return {
          agents, currentAgent, mode, switching, status, waiting, pendingCount, ...meta,
          onAgentChange, onModeChange,
        }
      }

      // [0 & 1] Official DSH Pill Engine Toggle (Hero options & Session header)
      function EnginePill({ engine, busy, onToggle }) {
        useLocaleTick()
        const isIcode = engine === 'icode'
        const label = isIcode ? tr('k1758') : tr('k1759')
        return h(ui.Pill, {
          active: isIcode,
          className: 'di-engine-pill',
          'data-engine': engine,
          'data-icode-engine-pill': '',
          'data-dsh-plugin': 'dsh-icode',
          'data-dsh-part': 'toolbar',
          disabled: busy,
          'aria-label': label,
          title: label,
          onClick: onToggle,
        },
        h('span', { className: 'di-engine-dot', 'aria-hidden': 'true' }),
        h('span', { className: 'di-engine-label' }, isIcode ? 'iCode' : 'DSH'),
        h('span', { className: 'di-engine-swap', 'aria-hidden': 'true' }, '\u21c4'))
      }

      // Synchronizes host DOM elements around the session header when hot-swapping engines:
      // 1) hides superseded static preset badges ("Standard" / "iCode") in the header,
      // 2) hides iCode-only conversation view tabs ("iCode Trajectory" / "iCode Tasks") while on DSH.
      function useSupersededHeaderAndTabsGuard(clusterRef, engine, sessionId) {
        useLayoutEffect(() => {
          const cluster = clusterRef.current
          if (!cluster || typeof cluster.closest !== 'function') return
          const header = cluster.closest('header') || cluster.closest('[data-slot="conversation.session.header"]')
          const scope = cluster.closest('[data-conversation-content]') || header?.parentElement || cluster.closest('main') || header
          if (!header || typeof header.querySelectorAll !== 'function') return

          const markedPresets = new Set()
          const markedTabs = new Set()
          const supersededTexts = new Set(['\u6807\u51c6\u6a21\u5f0f', 'standard', 'standard mode', 'icode'])
          const icodeTabLabels = new Set([
            tr('k1766'),
            tr('k1767'),
            '\x69Code \u8f68\u8ff9',
            '\x69Code \u4efb\u52a1',
            'iCode Trajectory',
            'iCode Tasks',
          ])
          const isStalePresetText = raw => {
            const text = String(raw || '').trim()
            return Boolean(text && supersededTexts.has(text.toLowerCase()))
          }

          const syncSet = (marked, next, attr) => {
            for (const el of [...marked]) {
              if (!next.has(el)) {
                try { el.removeAttribute(attr) } catch {}
                marked.delete(el)
              }
            }
            for (const el of next) {
              if (el.getAttribute(attr) !== 'true') el.setAttribute(attr, 'true')
              marked.add(el)
            }
          }

          const sync = () => {
            const nextPresets = new Set()
            for (const el of header.querySelectorAll('span, div, button, a, p')) {
              if (cluster.contains(el) || el.contains(cluster)) continue
              if (el.closest?.('[data-dsh-plugin="dsh-icode"]')) continue
              if (el.closest?.('h1, h2, h3, h4, input, textarea, [data-session-title]')) continue
              const text = (el.textContent || '').trim()
              if (!isStalePresetText(text)) continue
              let target = el
              while (target.parentElement && target.parentElement !== header) {
                const parent = target.parentElement
                if (parent.contains(cluster)) break
                if (parent.hasAttribute?.('data-slot') || parent.hasAttribute?.('data-session-title')) break
                if ((parent.textContent || '').trim() !== text) break
                if (parent.children.length > 2) break
                const pr = typeof parent.getBoundingClientRect === 'function' ? parent.getBoundingClientRect() : null
                if (pr && pr.width > 220) break
                target = parent
              }
              if (!target.matches?.('h1, h2, h3, h4, [data-session-title]')) nextPresets.add(target)
            }
            syncSet(markedPresets, nextPresets, 'data-di-superseded-preset')

            const nextTabs = new Set()
            if (engine !== 'icode' && scope && typeof scope.querySelectorAll === 'function') {
              for (const el of scope.querySelectorAll('[role="tab"], [data-slot="conversation.view"] button, nav button, [role="tablist"] button')) {
                if (cluster.contains(el) || el.closest?.('[data-dsh-plugin="dsh-icode"]')) continue
                if (el.getAttribute('aria-selected') === 'true' || el.getAttribute('data-state') === 'active') continue
                const text = (el.textContent || '').trim()
                if (icodeTabLabels.has(text)) nextTabs.add(el)
              }
            }
            syncSet(markedTabs, nextTabs, 'data-di-icode-only-tab')
          }

          let raf = 0
          const scheduleSync = () => {
            if (!raf) {
              raf = typeof requestAnimationFrame === 'function'
                ? requestAnimationFrame(() => { raf = 0; sync() })
                : (sync(), 0)
            }
          }
          sync()
          const mo = typeof MutationObserver === 'function' ? new MutationObserver(scheduleSync) : null
          mo?.observe(scope || header, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['aria-selected', 'data-state'] })
          return () => {
            mo?.disconnect()
            if (raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf)
            syncSet(markedPresets, new Set(), 'data-di-superseded-preset')
            syncSet(markedTabs, new Set(), 'data-di-icode-only-tab')
          }
        }, [clusterRef, engine, sessionId])
      }

      // 4-tier adaptive header folding with hysteresis and async-metadata re-checks.
      function useAdaptiveHeaderTier(barRef, clusterRef, sessionId, contentKey) {
        const [tier, setTier] = useState(0)
        const tierRef = useRef(0)
        const pendingTierRef = useRef(0)
        const overflowGuardRef = useRef({ minHeaderW: 0, minTier: 0 })
        const scheduleRef = useRef(null)

        useLayoutEffect(() => {
          tierRef.current = tier
          pendingTierRef.current = tier
          const bar = barRef.current
          if (!bar) return
          bar.dataset.tier = String(tier)
          if (tier >= 1) bar.dataset.compact = 'true'
          else delete bar.dataset.compact
          if (tier >= 2) bar.dataset.tight = 'true'
          else delete bar.dataset.tight
        }, [barRef, tier])

        useLayoutEffect(() => {
          overflowGuardRef.current = { minHeaderW: 0, minTier: 0 }
          tierRef.current = 0
          pendingTierRef.current = 0
          setTier(0)
          const bar = barRef.current
          const cluster = clusterRef?.current || bar?.closest?.('.di-header-cluster')
          if (!bar || !cluster || typeof ResizeObserver !== 'function') return
          const header = cluster.closest('header')
            || cluster.closest('[data-slot="conversation.session.header"]')
            || cluster.closest('[data-conversation-content]')
            || cluster.closest('main')
          if (!header) return

          let raf = 0
          const sync = () => {
            raf = 0
            const m = measureHeaderAvailability(bar, cluster, header)
            if (!m) return
            let nextTier = m.barAvail >= 460 ? 0 : m.barAvail >= 320 ? 1 : m.barAvail >= 185 ? 2 : 3
            const guard = overflowGuardRef.current
            if (m.colliding) {
              // Avoid cascading multiple bumps from stale DOM before React commits the current tier.
              if (pendingTierRef.current !== tierRef.current) return
              if (bar.dataset.tier && bar.dataset.tier !== String(tierRef.current)) return
              const bumped = Math.min(3, Math.max(nextTier, tierRef.current + 1))
              overflowGuardRef.current = { minHeaderW: m.headerW + 24, minTier: bumped }
              if (bumped !== tierRef.current) {
                pendingTierRef.current = bumped
                setTier(bumped)
              }
              return
            }
            if (guard.minTier > 0 && m.headerW < guard.minHeaderW) {
              nextTier = Math.max(nextTier, guard.minTier)
            } else if (m.headerW >= guard.minHeaderW) {
              overflowGuardRef.current = { minHeaderW: 0, minTier: 0 }
            }
            if (nextTier !== pendingTierRef.current) {
              pendingTierRef.current = nextTier
              setTier(nextTier)
            }
          }
          const schedule = () => {
            if (!raf) raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(sync) : (sync(), 0)
          }
          scheduleRef.current = schedule
          const ro = new ResizeObserver(schedule)
          ro.observe(header)
          ro.observe(cluster)
          schedule()
          return () => {
            if (scheduleRef.current === schedule) scheduleRef.current = null
            ro.disconnect()
            if (raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf)
          }
        }, [barRef, clusterRef, sessionId])

        useLayoutEffect(() => {
          scheduleRef.current?.()
        }, [contentKey])

        return tier
      }

      const menuCheckSpacer = () => h('span', {
        className: 'di-menu-check-spacer',
        style: { display: 'inline-block', width: '14px', height: '14px' },
        'aria-hidden': 'true',
      })

      function buildOverflowMenuItems({
        overflowView, tier, agentList, activeAgentId, activeAgentLabel,
        mode, modeLabel, waiting, sandbox, statusTextFull, hooks, branch,
      }) {
        const iconFor = selected => (selected ? h(ui.IconCheckOutlineRegular, { size: 14 }) : menuCheckSpacer())
        if (overflowView === 'agent') {
          return [
            { id: 'submenu:back', label: '\u2190 ' + tr('k0547') },
            { type: 'separator', id: 'sep-agent-back' },
            ...agentList.map(item => ({ id: 'agent:' + item.id, label: item.label, icon: iconFor(item.id === activeAgentId) })),
          ]
        }
        if (overflowView === 'mode') {
          return [
            { id: 'submenu:back', label: '\u2190 ' + tr('k0547') },
            { type: 'separator', id: 'sep-mode-back' },
            ...[['manual', tr('k0798')], ['auto', tr('k0799')], ['bypass', tr('k0357')]].map(([id, label]) => ({
              id: 'mode:' + id, label, icon: iconFor(id === mode),
            })),
          ]
        }
        const items = []
        if (tier >= 3) {
          items.push(
            { id: 'submenu:agent', label: 'Agent: ' + activeAgentLabel + ' \u203a', icon: h(ui.IconAgentPresetOutlineRegular, { size: 14 }) },
            { id: 'submenu:mode', label: tr('k0631') + ': ' + modeLabel + ' \u203a', icon: h(ui.IconSlidersTwoOutlineRegular, { size: 14 }) },
            { type: 'separator', id: 'sep-tier3' },
          )
        }
        if (waiting) {
          items.push({ id: 'action:workflow', label: tr('k0102'), icon: h(ui.IconHubOutlineRegular, { size: 14 }) })
        }
        items.push(
          { id: 'action:diff', label: tr('k1750'), icon: h(ui.IconFilesDiffOutlineRegular, { size: 14 }) },
          { id: 'action:btw', label: tr('k0625'), icon: h(ui.IconQuestionOutlineRegular, { size: 14 }) },
          { id: 'action:sandbox', label: tr('k0632') + (sandbox?.warning ? ' · ' + tr('k0098') : ''), icon: h(ui.IconShieldOutlineRegular, { size: 14 }) },
          { id: 'action:status', label: statusTextFull, icon: h(ui.IconSettingsOutlineRegular, { size: 14 }) },
        )
        if (hooks > 0) {
          items.push({ id: 'action:hookLog', label: tr('k0100') + hooks, icon: h(ui.IconLinkOutlineRegular, { size: 14 }) })
        }
        if (branch) {
          items.push(
            { type: 'separator', id: 'sep-branch' },
            { id: 'info:branch', label: 'Git · ' + branch, icon: h(ui.IconGitBranchOutlineRegular, { size: 14 }), disabled: true },
          )
        }
        return items
      }

      function HeaderTriggerMenu({
        open, onToggle, onClose, onSelect, items, label, ariaLabel, title, disabled, dataAttrs,
      }) {
        return h(ui.Menu, {
          open,
          portal: true,
          side: 'bottom',
          autoFocus: true,
          items,
          onClose,
          onSelect: id => { onClose(); onSelect(id) },
          anchor: h(ui.Button, {
            variant: 'ghost',
            size: 'sm',
            className: 'di-header-trigger',
            'aria-label': ariaLabel,
            'aria-haspopup': 'menu',
            'aria-expanded': open,
            title,
            disabled,
            onClick: onToggle,
            ...dataAttrs,
          },
          h('span', { className: 'di-trigger-label' }, label),
          h(ui.IconChevronDownOutlineRegular, { size: 12 })),
        })
      }

      function IcodeHeaderInlineControls({
        tier, sessionId, branch, sandbox, hooks, waiting, pendingCount, status, statusTextFull, statusTextShort,
      }) {
        const baseShieldTitle = sandbox?.active ? tr('k0095') : sandbox?.warning ? tr('k0096') : tr('k0097')
        const shieldTitle = baseShieldTitle
          + (sandbox?.mechanism ? ' (' + sandbox.mechanism + ')' : '')
          + (sandbox?.warning && sandbox?.reasons?.length ? ' · ' + sandbox.reasons.join('; ') : '')
        return [
          tier === 0 && branch && h('span', { key: 'branch', className: 'di-branch', title: 'Git · ' + branch },
            h(ui.IconGitBranchOutlineRegular, { size: 14 }), branch),
          tier <= 1 && sandbox && h('button', {
            key: 'sandbox',
            type: 'button',
            className: 'di-shield',
            title: shieldTitle,
            'aria-label': shieldTitle,
            'data-state': sandbox.active ? 'active' : sandbox.warning ? 'warning' : 'off',
            onClick: () => api.panel?.open('sandbox', { sessionId }),
          }, h(ui.IconShieldOutlineRegular, { size: 16 }), sandbox.warning && h('span', null, tr('k0098'))),
          tier <= 1 && hooks > 0 && h('button', {
            key: 'hooks',
            type: 'button',
            className: 'di-hook-live',
            title: tr('k0099'),
            onClick: () => api.panel?.open('hookLog', { sessionId }),
          }, tr('k0100') + hooks),
          tier <= 1 && waiting && h('button', {
            key: 'workflow',
            type: 'button',
            className: 'di-header-action di-workflow-alert',
            title: tr('k0102'),
            onClick: () => api.panel?.open('workflow', { sessionId, key: waiting.key }),
          }, h(ui.IconHubOutlineRegular, { size: 15 }), tier === 0 && h('span', null, tr('k0102'))),
          tier <= 1 && h('button', {
            key: 'diff',
            type: 'button',
            className: 'di-header-action',
            title: tr('k1760'),
            'aria-label': tr('k1750'),
            onClick: () => api.panel?.open('diff', { sessionId }),
          }, h(ui.IconFilesDiffOutlineRegular, { size: 15 }), tier === 0 && h('span', null, tr('k1761'))),
          tier <= 1 && h('button', {
            key: 'btw',
            type: 'button',
            className: 'di-header-action',
            title: tr('k0625') + ' (/btw)',
            'aria-label': tr('k0625'),
            onClick: () => api.panel?.open('btw', { sessionId }),
          }, h(ui.IconQuestionOutlineRegular, { size: 15 }), tier === 0 && h('span', null, tr('k0625'))),
          tier <= 1 && h('button', {
            key: 'status',
            type: 'button',
            className: 'di-status',
            'data-pending': pendingCount > 0 ? 'true' : undefined,
            'data-runtime': !pendingCount && !status ? '' : undefined,
            title: pendingCount ? tr('k0101') : status ? tr('k0103') : tr('k0104'),
            onClick: () => api.panel?.open(pendingCount ? 'requests' : (status ? 'tasks' : 'runtime'), { sessionId }),
          }, tier === 0 ? statusTextFull : statusTextShort),
        ]
      }

      const OVERFLOW_PANEL_ACTIONS = {
        'action:diff': ({ sessionId }) => api.panel?.open('diff', { sessionId }),
        'action:btw': ({ sessionId }) => api.panel?.open('btw', { sessionId }),
        'action:sandbox': ({ sessionId }) => api.panel?.open('sandbox', { sessionId }),
        'action:hookLog': ({ sessionId }) => api.panel?.open('hookLog', { sessionId }),
        'action:workflow': ({ sessionId, waiting }) => waiting && api.panel?.open('workflow', { sessionId, key: waiting.key }),
        'action:status': ({ sessionId, pendingCount, status }) =>
          api.panel?.open(pendingCount ? 'requests' : (status ? 'tasks' : 'runtime'), { sessionId }),
      }

      // [1b] Session Header iCode Control Bar (ONLY rendered on active iCode engine)
      function IcodeHeaderBar({ sessionId, navigation, maybeWarnPartialSandbox, clusterRef }) {
        useLocaleTick()
        useLayoutEffect(() => api.panel?.connectSession?.(sessionId, navigation), [sessionId, navigation])
        const barRef = useRef(null)
        const [openMenu, setOpenMenu] = useState(null)
        const [overflowView, setOverflowView] = useState('root')
        const keepOverflowOpenRef = useRef(false)

        const headerState = useIcodeHeaderState(sessionId, maybeWarnPartialSandbox)
        const {
          agents, currentAgent, mode, switching, status, waiting, pendingCount,
          branch, tools, hooks, sandbox, onAgentChange, onModeChange,
        } = headerState

        const agentList = agents.length ? agents : [{ id: currentAgent || 'Code', label: currentAgent || 'Code' }]
        const activeAgentId = currentAgent || agentList[0].id
        const activeAgentLabel = agentList.find(item => item.id === activeAgentId)?.label || activeAgentId
        const modeLabels = { manual: tr('k0798'), auto: tr('k0799'), bypass: tr('k0357') }
        const modeLabel = modeLabels[mode] || tr('k0798')
        const contentKey = [sessionId, activeAgentLabel, mode, branch, tools, hooks, pendingCount, Boolean(waiting), sandbox?.state, sandbox?.warning].join('|')
        const tier = useAdaptiveHeaderTier(barRef, clusterRef, sessionId, contentKey)

        useEffect(() => { setOpenMenu(null); setOverflowView('root') }, [sessionId, tier])

        const iconFor = selected => (selected ? h(ui.IconCheckOutlineRegular, { size: 14 }) : menuCheckSpacer())
        const agentMenuItems = agentList.map(item => ({ id: item.id, label: item.label, icon: iconFor(item.id === activeAgentId) }))
        const modeMenuItems = [['manual', tr('k0798')], ['auto', tr('k0799')], ['bypass', tr('k0357')]].map(([id, label]) => ({
          id, label, icon: iconFor(id === mode),
        }))
        const statusTextFull = pendingCount ? tr('k0105') + pendingCount : status || (tools == null ? tr('k0106') : tools + tr('k0107'))
        const statusTextShort = pendingCount ? tr('k0105') + pendingCount : status || (tools == null ? tr('k0106') : tools + tr('k1762'))

        const handleOverflowSelect = id => {
          if (id === 'submenu:agent' || id === 'submenu:mode' || id === 'submenu:back') {
            keepOverflowOpenRef.current = true
            setOverflowView(id === 'submenu:back' ? 'root' : id.slice('submenu:'.length))
            setOpenMenu('overflow')
            return
          }
          setOpenMenu(null)
          setOverflowView('root')
          if (id.startsWith('agent:')) void onAgentChange(id.slice('agent:'.length))
          else if (id.startsWith('mode:')) void onModeChange(id.slice('mode:'.length))
          else OVERFLOW_PANEL_ACTIONS[id]?.({ sessionId, waiting, pendingCount, status })
        }

        return h('div', {
          ref: barRef,
          className: 'di-header-bar di-state',
          'data-icode-header': '',
          'data-tier': String(tier),
          'data-dsh-plugin': 'dsh-icode',
          'data-dsh-part': 'toolbar',
        },
        tier <= 2 && h(HeaderTriggerMenu, {
          open: openMenu === 'agent',
          onToggle: () => setOpenMenu(cur => (cur === 'agent' ? null : 'agent')),
          onClose: () => setOpenMenu(cur => (cur === 'agent' ? null : cur)),
          onSelect: id => void onAgentChange(id),
          items: agentMenuItems,
          label: activeAgentLabel,
          ariaLabel: tr('k0267'),
          title: 'iCode Agent · ' + activeAgentLabel,
          disabled: switching,
          dataAttrs: { 'data-icode-agent-trigger': '' },
        }),
        tier <= 2 && h(HeaderTriggerMenu, {
          open: openMenu === 'mode',
          onToggle: () => setOpenMenu(cur => (cur === 'mode' ? null : 'mode')),
          onClose: () => setOpenMenu(cur => (cur === 'mode' ? null : cur)),
          onSelect: id => void onModeChange(id),
          items: modeMenuItems,
          label: modeLabel,
          ariaLabel: tr('k1777'),
          title: tr('k0631') + ' · ' + modeLabel,
          disabled: switching,
          dataAttrs: { 'data-mode': mode, 'data-icode-mode-trigger': '' },
        }),
        h(IcodeHeaderInlineControls, {
          tier, sessionId, branch, sandbox, hooks, waiting, pendingCount, status, statusTextFull, statusTextShort,
        }),
        tier >= 2 && h(ui.Menu, {
          open: openMenu === 'overflow',
          portal: true,
          side: 'bottom',
          autoFocus: true,
          items: buildOverflowMenuItems({
            overflowView, tier, agentList, activeAgentId, activeAgentLabel,
            mode, modeLabel, waiting, sandbox, statusTextFull, hooks, branch,
          }),
          onClose: () => {
            if (keepOverflowOpenRef.current) { keepOverflowOpenRef.current = false; return }
            setOpenMenu(cur => (cur === 'overflow' ? null : cur))
            setOverflowView('root')
          },
          onSelect: handleOverflowSelect,
          anchor: h(ui.Button, {
            variant: 'ghost',
            size: 'sm',
            className: 'di-header-trigger di-header-overflow',
            'data-icode-overflow-trigger': '',
            'aria-label': tr('k1776'),
            'aria-haspopup': 'menu',
            'aria-expanded': openMenu === 'overflow',
            title: tr('k1776'),
            onClick: () => { setOverflowView('root'); setOpenMenu(cur => (cur === 'overflow' ? null : 'overflow')) },
          }, h(ui.IconEllipsisOutlineMedium, { size: 15 })),
        }))
      }

      // [2] Right Sidebar Docked Tabs (icode-btw & icode-diff)
      function DockedSideView({ sessionId, page, tabId, controller }) {
        const host = useRef(null)
        useLayoutEffect(() => api.panel?.dock(host.current, page, sessionId, () => controller.close(tabId)),
          [sessionId, page, tabId, controller])
        return h('div', {
          className: 'di-main-host',
          'data-dsh-plugin': 'dsh-icode',
          'data-dsh-part': 'panel',
          ref: host,
        })
      }

      function SideTitle({ useTabInfo, page }) {
        const { tab } = useTabInfo()
        const titleRef = useRef(null)
        useLayoutEffect(() => {
          const chip = titleRef.current?.closest('[data-dockkit-tab]')
          const strip = chip?.closest('[data-dockkit-strip-tabs]')
          if (!strip) return
          const resize = new ResizeObserver(() => {
            if (chip.ariaSelected === 'true' && strip.scrollWidth > strip.clientWidth) {
              chip.scrollIntoView({ behavior: 'instant', inline: 'nearest', block: 'nearest', container: 'nearest' })
            }
          })
          resize.observe(strip)
          resize.observe(chip)
          return () => resize.disconnect()
        }, [])
        return h('span', { ref: titleRef, className: 'di-tab-title' },
          h(pageIcons[page], { size: 15 }),
          h('span', null, tab.title))
      }

      // [3] Conversation Views (icode-trajectory & icode-tasks)
      function DockedConversationView({ sessionId, page }) {
        const host = useRef(null)
        useLayoutEffect(() => api.panel?.conversation(host.current, page, sessionId), [sessionId, page])
        return h('div', {
          className: 'di-conversation-host',
          'data-dsh-plugin': 'dsh-icode',
          'data-dsh-part': 'panel',
          ref: host,
        })
      }

      // [5] Floating Companion: iCode Buddy (/buddy, ONLY on active iCode engine)
      function Buddy({ sessionId, isIcodeSession }) {
        useLocaleTick()
        const { createPortal } = require('react-dom')
        const anchor = useRef(null)
        const pet = useRef(null)
        const [buddy, setBuddy] = useState(null)
        useLayoutEffect(() => api.buddyFloat.mount(pet.current, anchor.current), [])
        useLayoutEffect(() => api.buddyFloat.animate(pet.current?.querySelector('img'), buddy), [buddy])
        useEffect(() => {
          const events = new AbortController()
          const opts = { signal: events.signal }
          let version = 0
          let timer
          const sync = () => {
            clearTimeout(timer)
            if (document.hidden || !isIcodeSession(sessionId)) return
            const token = ++version
            timer = setTimeout(async () => {
              try {
                const detail = await api.request('icode/buddy', sessionId ? { sessionId } : {})
                if (token === version) window.dispatchEvent(new CustomEvent('icode:buddy', { detail }))
              } catch { /* optional companion */ }
            }, 40)
          }
          window.addEventListener('icode:buddy', e => {
            version++
            clearTimeout(timer)
            setBuddy(e.detail)
          }, opts)
          window.addEventListener('focus', sync, opts)
          document.addEventListener('visibilitychange', sync, opts)
          sync()
          return () => { version++; clearTimeout(timer); events.abort() }
        }, [sessionId, isIcodeSession])
        const active = !!buddy?.name
        const title = active
          ? buddy.name + ' · Lv. ' + buddy.level + (buddy.muted ? tr('k0112') : '') + tr('k0113')
          : tr('k0114')
        const button = h('button', {
          type: 'button',
          ref: pet,
          className: 'di-pet' + (active ? ' di-buddy' : ''),
          title: title + tr('k0115'),
          'aria-label': active ? title : tr('k0084'),
          'aria-haspopup': 'dialog',
          onClick: () => api.panel?.open('buddy', sessionId ? { sessionId } : {}),
        },
        active && buddy.icon
          ? h('img', { src: buddy.icon, alt: '', draggable: false, className: 'di-portrait' })
          : h(Icon, { path: 'M5 9 4 3l5 3a10 10 0 0 1 6 0l5-3-1 6a9 9 0 1 1-14 0Zm4 2v1m6-1v1m-4 3h2' }))
        return h('span', { hidden: true, ref: anchor, 'data-di-anchor': 'buddy' }, createPortal(button, document.body))
      }

      // [6] Model Picker Actions (/agents inside DSH's native model menu)
      function ModelActions({ dismiss, sessionId }) {
        useLocaleTick()
        const manage = (page, label, key, icon) => h('button', {
          type: 'button',
          className: 'di-model-action',
          role: 'menuitem',
          onClick: () => {
            dismiss?.()
            void api.panel?.open(page, sessionId ? { sessionId } : {})
          },
        }, h(icon, { size: 16 }), label, h('kbd', null, key))
        return h('div', { className: 'di-model-actions' },
          manage('agents', tr('k1770'), 'F2', ui.IconAgentPresetOutlineRegular))
      }

      // [8a] Main Panel Host for all full iCode management pages
      function MainView() {
        const localeTick = useLocaleTick()
        const host = useRef(null)
        const [mdPortals, setMdPortals] = useState([])
        const labelsCache = useRef(null)
        if (!labelsCache.current || labelsCache.current.tick !== localeTick) {
          labelsCache.current = {
            tick: localeTick,
            value: {
              code: { copyLabel: tr('k0006'), copiedLabel: tr('k0005') },
              footnotes: tr('k1800'),
            },
          }
        }
        const markdownLabels = labelsCache.current.value
        useLayoutEffect(() => api.panel?.attach(host.current), [])
        useLayoutEffect(() => {
          if (!ui.MarkdownText || typeof api.panel?.setMarkdownPortalSink !== 'function') return
          api.panel.setMarkdownPortalSink(setMdPortals)
          return () => api.panel?.setMarkdownPortalSink?.(null)
        }, [])
        let createPortal = null
        if (ui.MarkdownText && mdPortals.length) {
          try { createPortal = require('react-dom')?.createPortal || null } catch { createPortal = null }
        }
        const portals = createPortal
          ? mdPortals
            .filter(p => p?.container?.isConnected)
            .map(p => createPortal(
              h(ui.MarkdownText, { text: p.text, variant: p.variant || 'body', labels: markdownLabels }),
              p.container,
              p.id,
            ))
          : null
        return h('div', {
          className: 'di-main-host',
          'data-dsh-plugin': 'dsh-icode',
          'data-dsh-part': 'panel',
          ref: host,
        }, portals)
      }

      function buildFooterMenuItems(workflowLabel) {
        return [
          { id: 'workflow', label: workflowLabel, icon: h(ui.IconHubOutlineRegular, { size: 14 }) },
          { id: 'sessions', label: tr('k1771'), icon: h(ui.IconClockOutlineRegular, { size: 14 }) },
          { type: 'separator', id: 'sep-profiles' },
          { id: 'models', label: tr('k1772'), icon: h(ui.IconSlidersTwoOutlineRegular, { size: 14 }) },
          { id: 'agents', label: tr('k1773'), icon: h(ui.IconAgentPresetOutlineRegular, { size: 14 }), shortcut: { keys: ['F2'] } },
          { type: 'separator', id: 'sep-extensions' },
          { id: 'plugins', label: tr('k0111'), icon: h(ui.IconPluginPinwheelOutlineRegular, { size: 14 }) },
          { id: 'mcp', label: 'MCP', icon: h(ui.IconCordisPluginOutlineRegular, { size: 14 }) },
          { id: 'skills', label: tr('k0406'), icon: h(ui.IconChecklistOutlineRegular, { size: 14 }) },
          { id: 'hooks', label: 'Hooks', icon: h(ui.IconLinkOutlineRegular, { size: 14 }) },
          { id: 'sandbox', label: tr('k0632'), icon: h(ui.IconShieldOutlineRegular, { size: 14 }) },
          { id: 'tools', label: tr('k0117'), icon: h(ui.IconCodeOutlineRegular, { size: 14 }) },
          { type: 'separator', id: 'sep-settings' },
          {
            id: 'settings',
            label: tr('k0116'),
            icon: h(ui.IconSettingsOutlineRegular, { size: 14 }),
            shortcut: { keys: ['Ctrl', 'Alt', ','], aria: 'Control+Alt+,' },
          },
          { type: 'separator', id: 'sep-inspect' },
          { id: 'hookLog', label: tr('k0118'), icon: h(ui.IconLinkOutlineRegular, { size: 14 }) },
          { id: 'debug', label: tr('k0119'), icon: h(ui.IconInspectOutlineRegular, { size: 14 }) },
          { id: 'diagnostics', label: tr('k1774'), icon: h(ui.IconTerminalOutlineRegular, { size: 14 }), shortcut: { keys: ['F6'] } },
          { id: 'guide', label: tr('k0121'), icon: h(ui.IconBrowseOutlineRegular, { size: 14 }), shortcut: { keys: ['F8'] } },
        ]
      }

      // [8b] Sidebar Footer Action: compact iCode Hub menu button with live workflow badge
      function Footer({ wide }) {
        useLocaleTick()
        const [open, setOpen] = useState(false)
        const [flowCount, setFlowCount] = useState(() => api.flows?.size || 0)
        const [flowWaiting, setFlowWaiting] = useState(() => [...(api.flows?.values() || [])].some(f => f.pending))
        const trigger = useRef(null)

        useEffect(() => {
          const hide = () => setOpen(false)
          const syncFlows = () => {
            const list = [...(api.flows?.values() || [])]
            setFlowCount(list.length)
            setFlowWaiting(list.some(f => f.pending))
          }
          window.addEventListener('icode:view', hide)
          window.addEventListener('icode:workflow', syncFlows)
          syncFlows()
          return () => {
            window.removeEventListener('icode:view', hide)
            window.removeEventListener('icode:workflow', syncFlows)
          }
        }, [])

        const select = id => {
          setOpen(false)
          trigger.current?.focus()
          if (api.panel?.active() === id) api.panel.close()
          else void api.panel?.open(id)
        }

        const workflowLabel = flowCount > 0
          ? tr('k0109') + ' (' + flowCount + (flowWaiting ? ' · !' : '') + ')'
          : tr('k0109')
        const hubLabel = tr('k1775')

        return h('div', {
          className: 'di-footer-menu' + (wide ? '' : ' di-narrow'),
          'data-dsh-plugin': 'dsh-icode',
          'data-dsh-part': 'entry',
        },
        h(ui.Menu, {
          open,
          side: 'top',
          portal: true,
          autoFocus: true,
          className: 'di-more-anchor',
          listClassName: 'di-more-list',
          anchor: h('button', {
            ref: trigger,
            type: 'button',
            className: 'di-side-button di-footer-trigger',
            title: flowCount > 0 ? 'iCode · ' + workflowLabel : 'iCode',
            'aria-label': 'iCode',
            'aria-haspopup': 'menu',
            'aria-expanded': open,
            onClick: () => setOpen(v => !v),
          },
          h(ui.IconCodeOutlineRegular, { size: 16 }),
          wide && hubLabel,
          wide && flowCount > 0 && h('span', {
            className: 'di-footer-badge',
            'data-waiting': flowWaiting ? 'true' : undefined,
          }, String(flowCount)),
          !wide && flowCount > 0 && h('span', {
            className: 'di-footer-dot',
            'data-waiting': flowWaiting ? 'true' : undefined,
          })),
          items: buildFooterMenuItems(workflowLabel),
          onClose: () => setOpen(false),
          onSelect: select,
        }))
      }

      // =========================================================================
      // Modular Plugin Setup Helpers (invoked cleanly from apply(ctx))
      // =========================================================================

      function bindOfficialLocale(ctx) {
        const locale = ctx.locale ?? (typeof ctx.get === 'function' ? ctx.get('locale') : undefined)
        if (!i18n || !locale || typeof locale.register !== 'function' ||
            typeof locale.bind !== 'function' || typeof locale.getSnapshot !== 'function') {
          api.reportCapability?.('locale', tr('k1741'))
          return
        }
        try {
          ctx.effect(() => locale.register('dsh-icode',{zh:i18n.ZH,en:i18n.EN}), 'dsh-icode: locale dictionaries')
          const officialT=locale.bind('dsh-icode')
          const syncLocale = snapshot => {
            const active = snapshot?.active || locale.getSnapshot()?.active || 'en'
            i18n.bindOfficial(officialT, active)
            tr = i18n.t
            api.t = i18n.t
            api.i18n = i18n
          }
          ctx.effect(() => {
            const off = typeof locale.subscribe === 'function'
              ? locale.subscribe(()=>syncLocale(locale.getSnapshot()))
              : null
            const eventOff = typeof ctx.on === 'function' ? ctx.on('locale/change', syncLocale) : null
            const onLocale = () => { api.panel?.refresh?.() }
            window.addEventListener('icode:locale', onLocale)
            return () => {
              window.removeEventListener('icode:locale', onLocale)
              try { off?.() } catch {}
              try { eventOff?.() } catch {}
            }
          }, 'dsh-icode: follow DSH locale')
          syncLocale(locale.getSnapshot())
        } catch (error) {
          report('locale', error?.message || String(error))
        }
      }

      function createRemoteSubscriber(ctx) {
        const remote = ctx.remote
        const remoteReady = typeof remote?.$on === 'function'
        if (!remoteReady) report('remote', tr('k0144'))
        return (event, handler) => {
          if (!remoteReady) return () => {}
          try {
            return remote.$on(event, handler)
          } catch (error) {
            report('remote.event', tr('k0142') + (error?.message || error) + tr('k0143'))
            return () => {}
          }
        }
      }

      function bindPanelAndSessionEvents(ctx, onRemote, tracker) {
        if (api.panel) {
          api.panel.writeClipboard = ui.writeClipboard
          try {
            api.panel.installAside?.(require('react'), require('react-dom/client'), ui)
            api.panel.installTraceMenus?.(require('react'), require('react-dom/client'), ui)
          } catch (error) {
            report('panel.install', tr('k0179') + (error?.message || error))
          }
        }

        const updateSessionStatus = (id, isRunning) => {
          if (!id) return
          const wasRunning = api.running.has(id)
          if (isRunning) api.running.add(id)
          else api.running.delete(id)
          if (tracker.isIcodeSession(id)) api.panel?.status?.(id, isRunning ? tr('k0094') : '')
          if (wasRunning !== Boolean(isRunning)) tracker.notify()
        }
        ctx.effect(() => onRemote('api-session/status', updateSessionStatus), 'dsh-icode: session status')
        ctx.effect(() => onRemote('api-session/added', s => {
          if (s?.sessionId) updateSessionStatus(s.sessionId, s.running)
        }), 'dsh-icode: session added')
        ctx.effect(() => onRemote('api-session/removed', id => {
          updateSessionStatus(id, false)
          tracker.forget(id)
          api.panel?.clearBound?.(id)
          api.panel?.clearReviews?.(id)
          api.panel?.clearAsideDraft?.(id)
        }), 'dsh-icode: session removed')
      }

      function createSlotInjector(defaultCtx) {
        const slotWarned = new Set()
        const slotSettleMs = 1000
        return (name, callback, targetOrOpts = defaultCtx) => {
          const isOpts = targetOrOpts && typeof targetOrOpts === 'object' && !('slots' in targetOrOpts) && !('effect' in targetOrOpts)
          const optional = isOpts && targetOrOpts.optional === true
          const target = isOpts ? (targetOrOpts.target ?? defaultCtx) : (targetOrOpts ?? defaultCtx)
          const feature = 'slot.' + name
          const label = SLOT_LABELS[name] ? SLOT_LABELS[name]() : name
          const slots = target?.slots ?? defaultCtx?.slots
          const slotsInject = typeof slots?.inject === 'function' ? slots.inject.bind(slots) : null
          if (!slotsInject) {
            if (!optional && !slotWarned.has(feature)) {
              slotWarned.add(feature)
              report(feature, 'DSH slot "' + name + tr('k0172') + label + tr('k0173'))
            }
            return () => {}
          }
          let active = false
          let disposed = false
          let pendingTimer = null
          let dispose
          const cancelPending = () => {
            if (pendingTimer === null) return
            if (typeof clearTimeout === 'function') clearTimeout(pendingTimer)
            pendingTimer = null
          }
          try {
            dispose = slotsInject(name, () => {
              active = true
              cancelPending()
              slotWarned.delete(feature)
              api.clearCapability?.(feature)
              return callback()
            })
          } catch (error) {
            if (!optional) {
              report(feature, 'DSH slot "' + name + tr('k0172') + label + tr('k0174') + (error?.message || error) + tr('k0175'))
            }
            return () => {}
          }
          if (!active && !optional) {
            const settle = () => {
              pendingTimer = null
              if (active || disposed || slotWarned.has(feature)) return
              slotWarned.add(feature)
              report(feature, 'DSH slot "' + name + tr('k0172') + label + tr('k0176'))
            }
            pendingTimer = typeof setTimeout === 'function'
              ? setTimeout(settle, slotSettleMs)
              : Promise.resolve().then(settle)
          }
          const cleanup = () => {
            disposed = true
            cancelPending()
            try { dispose?.() } catch {}
          }
          target?.effect?.(() => cleanup, 'dsh-icode: slot ' + name)
          return cleanup
        }
      }

      function registerHeaderAndSwitcherSlots(ctx, injectSlot, tracker) {
        function HeroEngineOption({ sessionId }) {
          const sid = sessionId || tracker.activeSessionId()
          const engine = tracker.useSessionEngine(sid)
          const isBusy = tracker.isBusy(sid)
          return h(EnginePill, {
            sessionId: sid,
            engine,
            busy: isBusy,
            onToggle: () => void tracker.performSwitch(engine === 'icode' ? 'dsh' : 'icode', sid),
          })
        }

        function HeaderActions({ sessionId, navigation }) {
          const engine = tracker.useSessionEngine(sessionId)
          const isBusy = tracker.isBusy(sessionId)
          const clusterRef = useRef(null)
          useSupersededHeaderAndTabsGuard(clusterRef, engine, sessionId)
          return h('div', {
            ref: clusterRef,
            className: 'di-header-cluster',
            'data-engine': engine,
            'data-dsh-plugin': 'dsh-icode',
            'data-dsh-part': 'header',
          },
          h(EnginePill, {
            sessionId,
            engine,
            busy: isBusy,
            onToggle: () => void tracker.performSwitch(engine === 'icode' ? 'dsh' : 'icode', sessionId),
          }),
          engine === 'icode' && h(IcodeHeaderBar, {
            sessionId,
            navigation,
            maybeWarnPartialSandbox: tracker.maybeWarnPartialSandbox,
            clusterRef,
          }))
        }

        injectSlot('conversation.hero.options', () => ctx.slots.register({
          name: 'conversation.hero.options',
          id: 'dsh-icode-hero-engine',
          order: 10,
        }, HeroEngineOption), { optional: true })

        injectSlot('conversation.session.header.actions', () => {
          let headerSlot
          try {
            headerSlot = typeof ctx.slots.entriesOfSlot === 'function'
              ? ctx.slots.entriesOfSlot('conversation.session.header')?.[0]
              : undefined
          } catch (error) {
            report('slots.entriesOfSlot', tr('k0212') + (error?.message || error))
          }
          return ctx.slots.register({
            name: 'conversation.session.header.actions',
            id: 'dsh-icode-header',
            order: -9,
            store: headerSlot?.store,
            inject: (sessionId, actions) => ({
              navigation: typeof headerSlot?.inject === 'function'
                ? headerSlot.inject(sessionId, actions)
                : undefined,
            }),
          }, HeaderActions)
        })
      }

      function registerSidebarSlots(ctx, injectSlot, tracker) {
        function SideView({ sessionId, useTabInfo, page, controller }) {
          useLocaleTick()
          const { tab } = useTabInfo()
          const isIcode = tracker.useIsIcode(sessionId)
          const isBusy = tracker.isBusy(sessionId)
          if (!isIcode) {
            return h('div', {
              className: 'di-main-host di-empty-hint',
              'data-dsh-plugin': 'dsh-icode',
              'data-dsh-part': 'panel',
            },
            h('div', { className: 'di-empty-card' },
              h('strong', null, sideGuide[page]?.title?.() || page),
              h('p', null, tr('k1763')),
              h(ui.Button, {
                variant: 'primary',
                size: 'sm',
                className: 'di-switch-cta',
                disabled: isBusy,
                onClick: () => void tracker.performSwitch('icode', sessionId),
              }, isBusy ? tr('k1764') : tr('k1765'))))
          }
          return h(DockedSideView, { sessionId, page, tabId: tab.id, controller })
        }

        ctx.inject(['sidebarRightTabs', 'sidebarRight'], scope => {
          const rightTabs = scope.sidebarRightTabs
          if (typeof rightTabs?.register !== 'function') {
            report('sidebarRightTabs', tr('k0192'))
            return
          }
          for (const [page, entry] of Object.entries(sideGuide)) {
            const kind = 'icode-' + page
            const controller = scope.sidebarRight
            const title = entry.title
            try {
              scope.effect(() => rightTabs.register({
                id: kind,
                kind,
                title,
                guide: [{ id: page, title, order: entry.order, description: entry.description, icon: entry.icon }],
              }), 'dsh-icode: ' + kind)
            } catch (error) {
              report('sidebarRightTabs.' + kind, tr('k0193') + (error?.message || error) + tr('k0194'))
            }
            const scopedSlots = scope.slots ?? ctx.slots
            injectSlot('sidebar.right.pane.tab', () => scopedSlots.register({
              name: 'sidebar.right.pane.tab',
              key: kind,
              inject: () => ({ page, controller }),
            }, SideView), scope)
            injectSlot('sidebar.right.pane.tab.title', () => scopedSlots.register({
              name: 'sidebar.right.pane.tab.title',
              key: kind,
              inject: () => ({ page }),
            }, SideTitle), scope)
          }
        })

        injectSlot('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action',
          id: 'dsh-icode-footer',
          order: 100,
        }, Footer))

        if (api.sidebar?.observe) {
          ctx.inject(['sessionPanelActivities'], scope => {
            const activities = scope.sessionPanelActivities
            if (typeof activities?.register !== 'function') {
              report('sessionPanelActivities', tr('k0180'))
              return
            }
            try {
              scope.effect(() => activities.register({
                id: 'icode-todos',
                order: 250,
                title: () => tr('k0181'),
                observe: api.sidebar.observe,
              }), 'dsh-icode: session todos')
            } catch (error) {
              report('sessionPanelActivities', tr('k0182') + (error?.message || error) + tr('k0183'))
            }
          })
          injectSlot('conversation.session.panel.activity.icon', () => ctx.slots.register({
            name: 'conversation.session.panel.activity.icon',
            key: 'icode-todos',
          }, ui.IconChecklistOutlineRegular))
        }
      }

      function registerConversationSlots(ctx, injectSlot, tracker) {
        function ConversationView({ sessionId, page }) {
          useLocaleTick()
          const isIcode = tracker.useIsIcode(sessionId)
          const isBusy = tracker.isBusy(sessionId)
          if (!isIcode) {
            return h('div', {
              className: 'di-conversation-host di-empty-hint',
              'data-dsh-plugin': 'dsh-icode',
              'data-dsh-part': 'panel',
            },
            h('div', { className: 'di-empty-card' },
              h('strong', null, page === 'trajectory' ? tr('k1766') : tr('k1767')),
              h('p', null, tr('k1768')),
              h(ui.Button, {
                variant: 'primary',
                size: 'sm',
                className: 'di-switch-cta',
                disabled: isBusy,
                onClick: () => void tracker.performSwitch('icode', sessionId),
              }, isBusy ? tr('k1764') : tr('k1765'))))
          }
          return h(DockedConversationView, { sessionId, page })
        }

        function UndoTurn({ sessionId, messageId }) {
          useLocaleTick()
          const isIcode = tracker.useIsIcode(sessionId)
          if (!isIcode || !messageId) return null
          return h(ui.Tooltip, { label: tr('k0126'), side: 'bottom' },
            h('button', {
              type: 'button',
              className: 'di-revert',
              'aria-label': tr('k0127'),
              onClick: () => api.panel?.open('rollback', { sessionId, messageId, fallbackLatest: true }),
            }, h(Icon, { path: 'M4 10h10a6 6 0 0 1 0 12h-4M9 5l-5 5 5 5' })))
        }

        function BuddyOverlay(props) {
          const sessionId = props?.sessionId || ''
          const isIcode = tracker.useIsIcode(sessionId)
          if (!isIcode || !api.buddyFloat) return null
          return h(Buddy, { sessionId, isIcodeSession: tracker.isIcodeSession })
        }

        const conversationViews = [
          ['trajectory', () => tr('k1766')],
          ['tasks', () => tr('k1767')],
        ]
        for (const [i, [page, label]] of conversationViews.entries()) {
          injectSlot('conversation.view', () => ctx.slots.register({
            name: 'conversation.view',
            id: 'icode-' + page,
            order: i + 1,
            label,
            inject: () => ({ page }),
          }, ConversationView))
        }

        injectSlot('conversation.chat.user-actions', () => ctx.slots.register({
          name: 'conversation.chat.user-actions',
          id: 'dsh-icode-rollback',
          order: 30,
        }, UndoTurn))

        injectSlot('conversation.input.overlay', () => ctx.slots.register({
          name: 'conversation.input.overlay',
          id: 'dsh-icode-buddy',
          order: -100,
        }, BuddyOverlay))

        injectSlot('conversation.input.model.options', () => ctx.slots.register({
          name: 'conversation.input.model.options',
          id: 'dsh-icode-profiles',
          order: 60,
        }, ModelActions))

        if (api.panel?.key) {
          injectSlot('main', () => ctx.slots.register({
            name: 'main',
            key: api.panel.key,
          }, MainView))
        }
      }

      function registerContextMenus(ctx, injectSlot, tracker) {
        const { isIcodeSession } = tracker
        for (const [id, Component] of Object.entries(pageIcons)) {
          injectSlot('contextMenu.icon', () => ctx.slots.register({
            name: 'contextMenu.icon',
            key: 'dsh-icode.' + id,
          }, Component))
        }
        ctx.inject(['contextMenus'], scope => {
          const menus = scope.contextMenus
          if (typeof menus?.register !== 'function') {
            report('contextMenus', tr('k0186'))
            return
          }
          const registerMenu = (target, entries) => {
            try {
              return scope.effect(() => menus.register({
                id: 'dsh-icode.' + target,
                target,
                order: 250,
                resolve: ({ sessionId }) => isIcodeSession(sessionId)
                  ? entries(sessionId).map(([id, label], index) => ({
                    id,
                    label,
                    icon: { key: 'dsh-icode.' + id },
                    separatorBefore: index === 0,
                    run: () => void api.panel?.open(id, { sessionId }),
                  }))
                  : [],
              }), 'dsh-icode: ' + target + ' actions')
            } catch (error) {
              report('contextMenus.' + target, tr('k0187') + (error?.message || error) + tr('k0188'))
            }
          }
          registerMenu('session', () => [
            ['access', tr('k0190')],
            ['diff', tr('k1750')],
            ['btw', tr('k0625')],
          ])
          registerMenu('sessionHeader', () => [
            ['usage', tr('k0629')],
            ['fold', tr('k0644')],
            ['runtime', tr('k0106')],
            ['export', tr('k0647')],
          ])
        })
      }

      function createSessionSelector(scope) {
        return async function select(id) {
          let refreshed = true
          if (typeof scope.sessions?.refresh === 'function') {
            try { await scope.sessions.refresh() } catch (error) {
              refreshed = false
              report('sessions.refresh', tr('k0203') + (error?.message || error) + tr('k0204'))
            }
          } else {
            refreshed = false
            report('sessions.refresh', tr('k0205'))
          }
          if (typeof scope.uiWorkspace?.openSession === 'function') {
            try {
              scope.uiWorkspace.openSession(id)
            } catch (error) {
              report('uiWorkspace.openSession', tr('k0206') + (error?.message || error) + tr('k0207'))
              return { opened: false, refreshed, id }
            }
            return { opened: true, refreshed, id }
          }
          report('uiWorkspace.openSession', tr('k0208'))
          return { opened: false, refreshed, id }
        }
      }

      function createHistoryResetListener(scope, isIcodeSession) {
        return ev => {
          const id = ev?.detail?.id || ev?.detail?.sessionId
          if (!id || !isIcodeSession(id)) return
          if (typeof scope.sessions?.retainAgentScope !== 'function' ||
              typeof scope.sessions?.binding !== 'function') {
            report('sessions.projection', tr('k0202') + 'sessions.binding unavailable')
            return
          }
          let ref
          try {
            ref = scope.sessions.retainAgentScope(id)
            const { session } = scope.sessions.binding(id) || {}
            if (typeof session?.projections?.clear === 'function' && typeof session?.resync === 'function') {
              session.projections.clear()
              session.resync().catch(err => api.panel?.error?.(err))
            } else {
              report('sessions.projection', tr('k0202') + 'session.projections.clear/resync unavailable')
            }
          } catch (error) {
            report('sessions.projection', tr('k0202') + (error?.message || error))
          } finally {
            ref?.release?.()
          }
        }
      }

      function bindWorkspaceServices(ctx, tracker) {
        const { isIcodeSession } = tracker

        ctx.inject(['remote', 'remote:workspaceFiles'], scope => {
          api.workspaceFiles = scope.remote.workspaceFiles
          scope.on('dispose', () => { delete api.workspaceFiles })
        })

        if (typeof api.panel?.linkStats === 'function') {
          ctx.effect(api.panel.linkStats, 'dsh-icode: composer stat report links')
        }

        if (typeof ctx.on === 'function') {
          ctx.effect(() => ctx.on('command/executed', (sessionId, name, result) => {
            if (!isIcodeSession(sessionId)) return
            if (name === 'permission' || (name === 'export' && result?.kind === 'success')) return
            return api.panel?.handle?.(result)
          }), 'dsh-icode: command UI handler')
        }

        ctx.inject(['sessions', 'uiWorkspace', 'layout'], scope => {
          tracker.bindRefs(scope.sessions, scope.uiWorkspace)

          scope.effect(() => {
            const list = scope.sessions?.list
            if (typeof list?.subscribe !== 'function') return () => {}
            tracker.syncFromSessionsSnapshot()
            return list.subscribe(tracker.syncFromSessionsSnapshot)
          }, 'dsh-icode: follow sessions.list preset changes')

          scope.effect(() => {
            const info = scope.layout?.panelInfo
            if (typeof info?.subscribe !== 'function' || typeof info?.getSnapshot !== 'function') {
              report('layout.panelInfo', tr('k0198'))
              return () => {}
            }
            return info.subscribe(() => {
              if (info.getSnapshot()?.activePanelId !== api.panel?.key) api.panel?.leftMain?.()
            })
          }, 'dsh-icode: follow panel navigation')

          scope.effect(() => {
            const selection = scope.uiWorkspace?.selection
            if (typeof selection?.subscribe !== 'function') {
              report('uiWorkspace.selection', tr('k0199'))
              return () => {}
            }
            return selection.subscribe(() => {
              api.panel?.selectionChanged?.()
              tracker.notify()
            })
          }, 'dsh-icode: follow session selection')

          scope.effect(() => {
            const onReset = createHistoryResetListener(scope, isIcodeSession)
            window.addEventListener('icode:history-reset', onReset)
            return () => window.removeEventListener('icode:history-reset', onReset)
          }, 'dsh-icode: resync session on history reset')

          api.panel?.bind?.({
            layout: scope.layout,
            active: () => scope.uiWorkspace?.selection?.getSnapshot?.()?.sessionId || api.current || '',
            select: createSessionSelector(scope),
            service: key => scope.get(key),
          })
        })
      }

      return {
        inject: ['slots', 'remote', 'locale'],
        apply(ctx) {
          api.running = api.running || new Set()
          api.flows = api.flows || new Map()
          api.pending = api.pending || new Map()

          bindOfficialLocale(ctx)

          const onRemote = createRemoteSubscriber(ctx)
          if (typeof api.connectEvents === 'function') {
            ctx.effect(() => api.connectEvents(), 'dsh-icode: SSE events')
          }

          const tracker = createSessionEngineTracker(ctx)
          api.setSessionPresetResolver?.(tracker.isIcodeSession)
          ctx.effect(() => () => api.setSessionPresetResolver?.(null), 'dsh-icode: session preset resolver')
          tracker.hydrateStartup()
          tracker.attachEngineEvents()
          ctx.effect(
            () => onRemote('agent-preset/selected', tracker.handlePresetSelected),
            'dsh-icode: follow agent-preset/selected',
          )

          bindPanelAndSessionEvents(ctx, onRemote, tracker)

          const injectSlot = createSlotInjector(ctx)
          if (window.__DSH_ICODE_SAFE_MODE__ === true) report('safeMode', tr('k0177'))

          injectSlot('plugins.row.config', () => ctx.slots.register({
            name: 'plugins.row.config',
            key: 'dsh-icode#dsh-icode',
          }, ToolsConfigPage))

          registerHeaderAndSwitcherSlots(ctx, injectSlot, tracker)
          registerSidebarSlots(ctx, injectSlot, tracker)
          registerConversationSlots(ctx, injectSlot, tracker)
          registerContextMenus(ctx, injectSlot, tracker)
          bindWorkspaceServices(ctx, tracker)
        },
      }
    },
  })
})()
