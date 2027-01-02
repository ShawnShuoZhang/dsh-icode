// Bidirectional DSH <-> iCode session state synchronization:
// - Permission presets & approval policy <-> iCode approval mode (manual / auto / bypass)
// - Session titles (DSH SessionTitleService <-> iCode custom_title)
// - Working directory changes, external agent-preset switches, model selections, and session removal.

import { safeCall } from './bridge-utils.js'

const TITLE_MAX_LEN = 140

export function normalizeApprovalMode(value) {
  if (typeof value !== 'string') return null
  const cleaned = value.trim().toLowerCase().replace(/^icode-/, '')
  if (cleaned === 'bypass' || cleaned === 'danger-full-access') return 'bypass'
  if (cleaned === 'auto') return 'auto'
  if (cleaned === 'manual' || cleaned === 'workspace-write' || cleaned === 'read-only') return 'manual'
  return null
}

function pickAskPreset(permissionPresets) {
  if (safeCall(() => permissionPresets.specOf?.('workspace-write'))) return 'workspace-write'
  const names = safeCall(() => permissionPresets.names)
  if (!Array.isArray(names)) return null
  return names.find(name => safeCall(() => permissionPresets.specOf?.(name)?.approval) === 'ask') || null
}

export class DshSessionSync {
  constructor(ctx, worker, deps = {}) {
    this.ctx = ctx
    this.worker = worker
    this.logger = deps.logger ?? ctx?.logger ?? null
    this.switcher = deps.switcher ?? null
    this.isInstalled = typeof deps.isInstalled === 'function' ? deps.isInstalled : () => true
    this.isTurnActive = typeof deps.isTurnActive === 'function' ? deps.isTurnActive : () => false
    this.resolveCwd = typeof deps.resolveCwd === 'function' ? deps.resolveCwd : () => ''
    this.getSessionMeta = typeof deps.getSessionMeta === 'function' ? deps.getSessionMeta : () => null
    this.setSessionMeta = typeof deps.setSessionMeta === 'function' ? deps.setSessionMeta : () => {}
    this.hasSessionMeta = typeof deps.hasSessionMeta === 'function' ? deps.hasSessionMeta : () => false
    this.broadcastSse = typeof deps.broadcastSse === 'function' ? deps.broadcastSse : () => {}

    this._syncingPermission = new Set()
    this._pendingPermissionSync = new Set()
    this.lastSyncedDshPermission = new Map()
    this.explicitIcodeMode = new Map()
    this._syncingPreset = new Set()
    this._syncingTitle = new Set()

    this._eventHandlers = new Map([
      ['permission/preset', sid => this._onPermissionEvent(sid)],
      ['sandbox/mode', sid => this._onPermissionEvent(sid)],
      ['approval/policy', sid => this._onPermissionEvent(sid)],
      ['session/title', (sid, ev) => this._onTitleEvent(sid, ev)],
      ['workspace-root/change', (sid, ev) => this._onCwdEvent(sid, ev)],
      ['working-directory/change', (sid, ev) => this._onCwdEvent(sid, ev)],
      ['agent-preset/selected', (sid, ev) => this._onPresetSelectedEvent(sid, ev)],
      ['model/selection', (sid, ev) => this._onModelSelectionEvent(sid, ev)],
    ])
  }

  _agentOf(sessionId) {
    return safeCall(() => this.ctx?.get?.('agents')?.get?.(sessionId))
  }

  _isTrackedSession(sessionId, agent) {
    return Boolean(this.switcher?.isIcodeAgent?.(agent) || this.hasSessionMeta(sessionId))
  }

  _callWorkerAsync(method, payload, label) {
    if (typeof this.worker?.call !== 'function') return
    Promise.resolve()
      .then(() => this.worker.call(method, payload))
      .catch(error => {
        this.logger?.debug?.(`[dsh-icode] ${label} skipped: ` + (error?.message || String(error)))
      })
  }

  async runWithPresetSyncGuard(sessionId, fn) {
    this._syncingPreset.add(sessionId)
    try {
      return await fn()
    } finally {
      this._syncingPreset.delete(sessionId)
    }
  }

  readDshPermissionState(agent) {
    const session = agent?.session
    if (!session) return null
    const permissionPresets = this.ctx?.get?.('permissionPresets')
    const preset = safeCall(() => permissionPresets?.current?.(session)) ?? null
    const pState = safeCall(() => permissionPresets?.permissionState?.(session)) ?? null
    const approvalSvc = this.ctx?.get?.('approval')
    const approvalPolicy =
      pState?.approval
      ?? safeCall(() => approvalSvc?.overrideOf?.(session))
      ?? approvalSvc?.config?.policy
      ?? 'ask'

    let mode
    if (preset === 'danger-full-access') mode = 'bypass'
    else if (preset === 'auto') mode = 'auto'
    else if (preset === 'workspace-write' || preset === 'read-only') mode = 'manual'
    else mode = approvalPolicy === 'never' ? 'bypass' : 'manual'

    return {
      preset,
      approval: approvalPolicy,
      key: `${preset || 'none'}:${approvalPolicy}`,
      mode,
    }
  }

  resolveEffectiveIcodeMode(agent) {
    if (!agent) return undefined
    const dsh = this.readDshPermissionState(agent)
    if (!dsh) return this.explicitIcodeMode.get(agent.id)
    if (
      this.explicitIcodeMode.has(agent.id)
      && this.lastSyncedDshPermission.get(agent.id) === dsh.key
    ) {
      return this.explicitIcodeMode.get(agent.id)
    }
    return dsh.mode
  }

  recordDshPermissionSnapshot(sessionId, agent) {
    if (!sessionId || !agent) return undefined
    const dshPerm = this.readDshPermissionState(agent)
    const effectiveMode = this.resolveEffectiveIcodeMode(agent)
    if (
      dshPerm
      && (!this.explicitIcodeMode.has(sessionId) || this.lastSyncedDshPermission.get(sessionId) !== dshPerm.key)
    ) {
      this.lastSyncedDshPermission.set(sessionId, dshPerm.key)
    }
    return effectiveMode
  }

  readDshTitle(agent) {
    const session = agent?.session
    if (session) {
      const titleSvc = this.ctx?.get?.('sessionTitle')
      const snap = safeCall(() => titleSvc?.get?.(session))
      if (snap && typeof snap.title === 'string' && snap.title.trim()) {
        return {
          title: snap.title.trim().slice(0, TITLE_MAX_LEN),
          custom: snap.source?.kind === 'user',
        }
      }
    }
    const meta = agent?.id ? this.getSessionMeta(agent.id) : null
    if (meta && typeof meta.title === 'string' && meta.title.trim()) {
      return {
        title: meta.title.trim().slice(0, TITLE_MAX_LEN),
        custom: Boolean(meta.titleCustom),
      }
    }
    return null
  }

  _applyPermissionPreset(agent, mode, permissionPresets) {
    const current = safeCall(() => permissionPresets.current?.(agent.session))
    if (mode === 'bypass') {
      if (current !== 'danger-full-access' && safeCall(() => permissionPresets.specOf?.('danger-full-access'))) {
        safeCall(() => permissionPresets.set(agent.session, 'danger-full-access'))
      }
      return true
    }
    if (mode === 'manual') {
      if (current !== 'workspace-write' && current !== 'read-only') {
        const target = pickAskPreset(permissionPresets)
        if (target) safeCall(() => permissionPresets.set(agent.session, target))
      }
      return true
    }
    if (mode === 'auto') {
      let appliedAuto = false
      if (safeCall(() => permissionPresets.specOf?.('auto'))) {
        try {
          permissionPresets.set(agent.session, 'auto')
          appliedAuto = true
        } catch {}
      }
      if (!appliedAuto && this.readDshPermissionState(agent)?.approval === 'never') {
        const target = pickAskPreset(permissionPresets)
        if (target) safeCall(() => permissionPresets.set(agent.session, target))
      }
      return true
    }
    return false
  }

  _applyApprovalPolicy(agent, mode) {
    const approvalSvc = this.ctx?.get?.('approval')
    const curPolicy = safeCall(() => approvalSvc?.overrideOf?.(agent.session))
      ?? approvalSvc?.config?.policy
      ?? 'ask'
    if (mode === 'bypass' && curPolicy !== 'never') {
      safeCall(() => agent.session.append('approval/policy', { policy: 'never' }))
    } else if (mode !== 'bypass' && curPolicy === 'never') {
      safeCall(() => agent.session.append('approval/policy', { policy: 'ask' }))
    }
    return true
  }

  syncIcodeModeToDsh(sessionId, rawMode) {
    const mode = normalizeApprovalMode(rawMode)
    if (!sessionId || !mode) return { synced: false, mode }
    this.explicitIcodeMode.set(sessionId, mode)
    const agent = this._agentOf(sessionId)
    let synced = false
    if (agent?.session) {
      this._syncingPermission.add(sessionId)
      try {
        const permissionPresets = this.ctx?.get?.('permissionPresets')
        if (permissionPresets && typeof permissionPresets.set === 'function') {
          synced = this._applyPermissionPreset(agent, mode, permissionPresets)
        } else if (typeof agent.session.append === 'function') {
          synced = this._applyApprovalPolicy(agent, mode)
        }
      } finally {
        this._syncingPermission.delete(sessionId)
      }
      const after = this.readDshPermissionState(agent)
      if (after) this.lastSyncedDshPermission.set(sessionId, after.key)
    }
    this.broadcastSse('icode/bridge-state', { sessionId, mode })
    return { synced, mode }
  }

  ensureManualApprovalPolicy(agent, sessionId) {
    const approval = safeCall(() => this.ctx?.get?.('approval'))
    const curPolicy = safeCall(() => approval?.overrideOf?.(agent?.session)) ?? approval?.config?.policy
    if (curPolicy === 'never' && this.resolveEffectiveIcodeMode(agent) !== 'bypass') {
      this.syncIcodeModeToDsh(sessionId, 'manual')
    }
  }

  syncIcodeTitleToDsh(sessionId, rawTitle) {
    const title = typeof rawTitle === 'string' ? rawTitle.trim() : ''
    if (!sessionId || !title) return false
    const agent = this._agentOf(sessionId)
    const titleSvc = this.ctx?.get?.('sessionTitle')
    if (!agent?.session || typeof titleSvc?.rename !== 'function') return false
    const current = safeCall(() => titleSvc.get?.(agent.session))
    if (current?.title === title && current?.source?.kind === 'user') return true
    this._syncingTitle.add(sessionId)
    try {
      titleSvc.rename(agent.session, title)
      return true
    } catch (error) {
      this.logger?.debug?.('[dsh-icode] syncIcodeTitleToDsh skipped: ' + (error?.message || String(error)))
      return false
    } finally {
      this._syncingTitle.delete(sessionId)
    }
  }

  pushDshTitleIfPresent(sessionId, agent) {
    const dshTitle = this.readDshTitle(agent)
    if (!dshTitle?.title) return null
    this._callWorkerAsync(
      'bridge/setTitle',
      { sessionId, title: dshTitle.title, custom: dshTitle.custom },
      'bridge/setTitle',
    )
    return dshTitle
  }

  _onPermissionEvent(sessionId) {
    if (this._syncingPermission.has(sessionId) || this._pendingPermissionSync.has(sessionId)) return
    this._pendingPermissionSync.add(sessionId)
    queueMicrotask(() => {
      this._pendingPermissionSync.delete(sessionId)
      if (!this.isInstalled() || this._syncingPermission.has(sessionId)) return
      const agent = this._agentOf(sessionId)
      if (!agent) return
      const dsh = this.readDshPermissionState(agent)
      if (!dsh) return
      this.lastSyncedDshPermission.set(sessionId, dsh.key)
      this.explicitIcodeMode.delete(sessionId)
      if (!this._isTrackedSession(sessionId, agent)) return
      const cwd = this.resolveCwd(agent)
      this._callWorkerAsync(
        'bridge/setMode',
        { sessionId, ...(cwd ? { cwd } : {}), mode: dsh.mode },
        'DSH permission -> iCode setMode',
      )
      this.broadcastSse('icode/bridge-state', { sessionId, mode: dsh.mode })
    })
  }

  _onTitleEvent(sessionId, event) {
    if (this._syncingTitle.has(sessionId)) return
    const agent = this._agentOf(sessionId)
    if (!this._isTrackedSession(sessionId, agent)) return
    const title = typeof event.data?.title === 'string' ? event.data.title.trim() : ''
    const isCustom = event.data?.source?.kind === 'user'
    if (title) {
      const prev = this.getSessionMeta(sessionId) || { sessionId }
      this.setSessionMeta(sessionId, { ...prev, title, titleCustom: isCustom })
    }
    this._callWorkerAsync('bridge/setTitle', { sessionId, title, custom: isCustom }, 'bridge/setTitle')
  }

  _onCwdEvent(sessionId, event) {
    const cwd = typeof event.data?.cwd === 'string' ? event.data.cwd.trim() : ''
    if (!cwd) return
    const prev = this.getSessionMeta(sessionId)
    if (prev) this.setSessionMeta(sessionId, { ...prev, cwd })
    const agent = this._agentOf(sessionId)
    if (!this.isTurnActive(sessionId) && this._isTrackedSession(sessionId, agent)) {
      this._callWorkerAsync('bridge/setCwd', { sessionId, cwd }, 'bridge/setCwd')
    }
  }

  _onPresetSelectedEvent(sessionId, event) {
    if (this._syncingPreset.has(sessionId)) return
    const preset = typeof event.data?.agentPreset === 'string' ? event.data.agentPreset : ''
    if (!preset || !this.switcher) return
    const nextEngine = preset === 'icode' ? 'icode' : 'dsh'
    if (nextEngine !== 'icode' && !this.switcher.engineOverrides.has(sessionId) && !this.hasSessionMeta(sessionId)) {
      return
    }
    this.switcher.engineOverrides.set(sessionId, nextEngine)
    this.switcher._localOverrideSessions.add(sessionId)
    queueMicrotask(async () => {
      if (!this.isInstalled() || this.isTurnActive(sessionId)) return
      const agent = this._agentOf(sessionId)
      if (!agent) return
      const curModel = safeCall(() => agent?.model?.current?.())
      const modelMismatch =
        (nextEngine === 'icode' && curModel?.provider !== 'icode')
        || (nextEngine === 'dsh' && curModel?.provider === 'icode')
      if (modelMismatch) {
        await this.switcher._switchPairedModel(agent, sessionId, nextEngine)
      }
      const cwd = this.resolveCwd(agent)
      const mode = nextEngine === 'icode' ? this.recordDshPermissionSnapshot(sessionId, agent) : undefined
      const mem = this.switcher._ensureModelMemory(sessionId)
      if (typeof this.worker?.call === 'function') {
        try {
          await this.worker.call('bridge/setEngine', {
            sessionId,
            engine: nextEngine,
            ...(cwd ? { cwd } : {}),
            ...(mode ? { mode } : {}),
            ...(mem.lastDshModel ? { lastDshModel: mem.lastDshModel } : {}),
            ...(mem.lastIcodeModel ? { lastIcodeModel: mem.lastIcodeModel } : {}),
          })
        } catch {}
        if (nextEngine === 'icode') this.pushDshTitleIfPresent(sessionId, agent)
      }
      const status = this.switcher.getContextStatus(sessionId, agent)
      this.broadcastSse('icode/engine-changed', { ...status, sessionId, engine: nextEngine })
      if (nextEngine === 'icode' && mode) {
        this.broadcastSse('icode/bridge-state', { sessionId, mode })
      }
    })
  }

  _onModelSelectionEvent(sessionId, event) {
    if (!event.data) return
    this.switcher?.rememberModel?.(sessionId, event.data)
    if (
      event.data.provider === 'icode'
      && typeof event.data.model === 'string'
      && event.data.model
      && !this.isTurnActive(sessionId)
    ) {
      const agent = this._agentOf(sessionId)
      if (this._isTrackedSession(sessionId, agent)) {
        const cwd = this.resolveCwd(agent)
        this._callWorkerAsync(
          'bridge/setModel',
          { sessionId, model: event.data.model, ...(cwd ? { cwd } : {}) },
          'bridge/setModel sync',
        )
      }
    }
  }

  handleSessionEvent(sessionId, event) {
    const handler = this._eventHandlers.get(event?.type)
    if (!handler) return false
    handler(sessionId, event)
    return true
  }

  forgetSession(sessionId, { unbind = false } = {}) {
    if (!sessionId) return
    this.lastSyncedDshPermission.delete(sessionId)
    this.explicitIcodeMode.delete(sessionId)
    this._pendingPermissionSync.delete(sessionId)
    this._syncingPermission.delete(sessionId)
    this._syncingPreset.delete(sessionId)
    this._syncingTitle.delete(sessionId)
    if (unbind) {
      this._callWorkerAsync('bridge/unbind', { sessionId }, 'bridge/unbind')
    }
  }

  dispose() {
    this._syncingPermission.clear()
    this._pendingPermissionSync.clear()
    this.lastSyncedDshPermission.clear()
    this.explicitIcodeMode.clear()
    this._syncingPreset.clear()
    this._syncingTitle.clear()
  }
}
