// Bidirectional DSH <-> iCode engine switching, paired model memory,
// scoped tool overlays, and incremental context sync state.

import './i18n.js'
import { nonNegativeInt, safeCall, sessionCwdOf, sessionPresetOf } from './bridge-utils.js'
import {
  buildDshContextHandoff,
  countTurns,
  isConversationalMessage,
  messageKey,
  readSessionMessages,
} from './icode-context-handoff.js'
import {
  FALLBACK_NATIVE_TOOL,
  NATIVE_TOOL_NAMES,
  STANDARD_CODER_TOOLS,
  registerNativeToolsOn,
} from './icode-native-tools.js'

const tr = (key, params) => globalThis.__DSH_ICODE_I18N__.t(key, params)

export function normalizeEngine(value) {
  if (typeof value !== 'string') return null
  const lower = value.trim().toLowerCase()
  if (lower === 'icode') return 'icode'
  if (lower === 'dsh' || lower === 'standard') return 'dsh'
  return null
}

export function normalizeModelRef(sel) {
  if (!sel || typeof sel !== 'object') return null
  const provider = typeof sel.provider === 'string' ? sel.provider.trim() : ''
  const model = typeof sel.model === 'string' ? sel.model.trim() : ''
  if (!provider || !model) return null
  const reasoningEffort = typeof sel.reasoningEffort === 'string' && sel.reasoningEffort.trim()
    ? sel.reasoningEffort.trim()
    : (typeof sel.reasoning_effort === 'string' && sel.reasoning_effort.trim() ? sel.reasoning_effort.trim() : undefined)
  return { provider, model, ...(reasoningEffort ? { reasoningEffort } : {}) }
}

export class IcodeEngineSwitcher {
  constructor(ctx, worker, options = {}) {
    this.ctx = ctx
    this.worker = worker
    this.logger = options.logger ?? ctx?.logger ?? null
    this.isTurnActive = typeof options.isTurnActive === 'function' ? options.isTurnActive : () => false
    this.getDefaultIcodeModel = typeof options.getDefaultIcodeModel === 'function' ? options.getDefaultIcodeModel : null
    this.getBroadcastSse = typeof options.getBroadcastSse === 'function'
      ? options.getBroadcastSse
      : () => (typeof options.broadcastSse === 'function' ? options.broadcastSse : null)
    this.resolveCwd = typeof options.resolveCwd === 'function'
      ? options.resolveCwd
      : agent => sessionCwdOf(this.ctx, null, agent, agent?.id)
    this.syncHooks = options.syncHooks || null

    this.engineOverrides = new Map()
    this.modelMemory = new Map()
    this.syncedMessageIds = new Map()
    this.contextHandoffs = new Map()
    this.toolOverlays = new Map()
    this.defaultEngine = null
    this._hydrated = false
    this._hydratePromise = null

    this.lastTurnEngine = new Map()
    this.hadDshTurnsSinceLastIcode = new Map()
    this.pendingDshTurnCount = new Map()
    this._lastDshUserKey = new Map()
    this._localOverrideSessions = new Set()
    this._localDefaultEngineSet = false
    this._switchingModel = new Set()
  }

  _broadcast(event, payload) {
    const fn = this.getBroadcastSse?.()
    if (typeof fn === 'function') fn(event, payload)
  }

  _ensureModelMemory(sessionId) {
    let mem = this.modelMemory.get(sessionId)
    if (!mem) {
      mem = { lastDshModel: null, lastIcodeModel: null }
      this.modelMemory.set(sessionId, mem)
    }
    return mem
  }

  _ensureSyncedSet(sessionId) {
    let set = this.syncedMessageIds.get(sessionId)
    if (!set) {
      set = new Set()
      this.syncedMessageIds.set(sessionId, set)
    }
    return set
  }

  rememberModel(sessionId, sel) {
    if (!sessionId) return null
    const normalized = normalizeModelRef(sel)
    if (!normalized) return null
    const mem = this._ensureModelMemory(sessionId)
    if (normalized.provider === 'icode') {
      mem.lastIcodeModel = normalized
    } else {
      mem.lastDshModel = normalized
      const effectiveEngine = this.engineOverrides.has(sessionId)
        ? this.engineOverrides.get(sessionId)
        : this.getEffectiveEngine(safeCall(() => this.ctx?.get?.('agents')?.get?.(sessionId)), sessionId)
      if (effectiveEngine === 'icode' && !this._switchingModel.has(sessionId)) {
        mem.lastIcodeModel = normalized
      }
    }
    return normalized
  }

  collectTurnSyncIds(handoff, messages, newUserMessages) {
    const allMessages = Array.isArray(messages) ? messages : []
    const newUserKeys = (Array.isArray(newUserMessages) ? newUserMessages : []).map(msg => {
      const idx = allMessages.indexOf(msg)
      return messageKey(msg, idx >= 0 ? idx : allMessages.length)
    })
    const combined = [
      ...(Array.isArray(handoff?.syncedIds) ? handoff.syncedIds : []),
      ...newUserKeys,
    ]
    return [...new Set(combined.filter(id => typeof id === 'string' && id.length > 0))]
  }

  _persistSyncState(sessionId, msgIds, contextHandoffs = undefined) {
    if (!sessionId || typeof this.worker?.call !== 'function') return
    const cleaned = Array.isArray(msgIds)
      ? [...new Set(msgIds.filter(id => typeof id === 'string' && id.length > 0))]
      : []
    const handoffs = nonNegativeInt(contextHandoffs)
    if (cleaned.length === 0 && handoffs === undefined) return
    Promise.resolve()
      .then(() => this.worker.call('bridge/recordSync', {
        sessionId,
        syncedDshMsgIds: cleaned,
        ...(handoffs !== undefined ? { contextHandoffs: handoffs } : {}),
      }))
      .catch(error => {
        this.logger?.debug?.('[dsh-icode] bridge/recordSync skipped: ' + (error?.message || String(error)))
      })
  }

  resetHydration() {
    this._hydrated = false
    this._hydratePromise = null
  }

  _hydrateSessionEntry(sid, entry) {
    if (!sid) return
    if (typeof entry === 'string') {
      const eng = normalizeEngine(entry)
      if (eng && !this._localOverrideSessions.has(sid) && !this.engineOverrides.has(sid)) {
        this.engineOverrides.set(sid, eng)
      }
      return
    }
    if (!entry || typeof entry !== 'object') return
    const eng = normalizeEngine(entry.engine)
    if (eng && !this._localOverrideSessions.has(sid) && !this.engineOverrides.has(sid)) {
      this.engineOverrides.set(sid, eng)
    }
    const mem = this._ensureModelMemory(sid)
    const lastDsh = normalizeModelRef(entry.lastDshModel ?? entry.last_dsh_model)
    const lastIcode = normalizeModelRef(entry.lastIcodeModel ?? entry.last_icode_model)
    if (lastDsh && !mem.lastDshModel) mem.lastDshModel = lastDsh
    if (lastIcode && !mem.lastIcodeModel) mem.lastIcodeModel = lastIcode

    const rawSynced = entry.syncedDshMsgIds ?? entry.synced_dsh_msg_ids ?? entry.syncedMessageIds
    if (Array.isArray(rawSynced) && rawSynced.length > 0) {
      const set = this._ensureSyncedSet(sid)
      for (const id of rawSynced) {
        if (typeof id === 'string' && id) set.add(id)
      }
    }
    const handoffs = nonNegativeInt(entry.contextHandoffs ?? entry.context_handoffs)
    if (handoffs !== undefined && !this.contextHandoffs.has(sid)) {
      this.contextHandoffs.set(sid, handoffs)
    }
    const persistedMode = entry.mode ?? entry.approvalMode ?? entry.approval
    if (typeof persistedMode === 'string' && persistedMode.trim()) {
      this.syncHooks?.hydrateMode?.(sid, persistedMode)
    }
  }

  async ensureHydrated() {
    if (this._hydrated) return
    if (this._hydratePromise) return await this._hydratePromise
    if (typeof this.worker?.call !== 'function') {
      this._hydrated = true
      return
    }
    this._hydratePromise = (async () => {
      try {
        const data = await this.worker.call('bridge/engines', {})
        if (!data || typeof data !== 'object') {
          this._hydrated = true
          return
        }
        const defEngine = normalizeEngine(data.defaultEngine ?? data.default_engine)
        if (defEngine && !this._localDefaultEngineSet && this.defaultEngine === null) {
          this.defaultEngine = defEngine
        }
        const rawSessions =
          (data.sessions && typeof data.sessions === 'object' && !Array.isArray(data.sessions) ? data.sessions : null)
          || (data.bindings && typeof data.bindings === 'object' && !Array.isArray(data.bindings) ? data.bindings : null)
          || (data.engines && typeof data.engines === 'object' && !Array.isArray(data.engines) ? data.engines : null)
        if (rawSessions) {
          for (const [sid, entry] of Object.entries(rawSessions)) {
            this._hydrateSessionEntry(sid, entry)
          }
        }
        this._hydrated = true
        const liveAgents = safeCall(() => this.ctx?.get?.('agents')?.list?.())
        if (Array.isArray(liveAgents)) {
          for (const agent of liveAgents) {
            if (agent?.id && this.engineOverrides.has(agent.id)) {
              void this.reconcileAgentEngine(agent).catch(() => {})
            }
          }
        }
      } catch (error) {
        this.logger?.debug?.('[dsh-icode] bridge/engines hydration skipped: ' + (error?.message || String(error)))
      } finally {
        this._hydratePromise = null
      }
    })()
    return await this._hydratePromise
  }

  getEffectiveEngine(agent, sessionId) {
    const sid = sessionId || agent?.id || agent?.session?.id
    if (sid && this.engineOverrides.has(sid)) {
      return this.engineOverrides.get(sid)
    }
    if (!agent) return 'dsh'
    return sessionPresetOf(this.ctx, agent) === 'icode' ? 'icode' : 'dsh'
  }

  getEngine(sessionId, agentArg) {
    const agent = agentArg ?? (sessionId ? safeCall(() => this.ctx?.get?.('agents')?.get?.(sessionId)) : undefined)
    return this.getEffectiveEngine(agent, sessionId)
  }

  isIcodeAgent(agent) {
    if (!agent) return false
    return this.getEffectiveEngine(agent) === 'icode'
  }

  async _applyScopedToolOverlay(agent, targetEngine, presets) {
    const agentTools = agent?.ctx?.get?.('tools') ?? agent?.ctx?.tools
    const disposers = []
    if (targetEngine === 'icode') {
      if (typeof agentTools?.restrict === 'function') {
        try {
          const unrestrict = agentTools.restrict({ deny: [...STANDARD_CODER_TOOLS] })
          if (typeof unrestrict === 'function') disposers.push(unrestrict)
        } catch {}
      }
      if (agent?.ctx && typeof agentTools?.register === 'function') {
        const unregister = registerNativeToolsOn(agent.ctx)
        if (typeof unregister === 'function') disposers.push(unregister)
      }
    } else {
      if (typeof agentTools?.restrict === 'function') {
        try {
          const unrestrict = agentTools.restrict({ deny: [...NATIVE_TOOL_NAMES, FALLBACK_NATIVE_TOOL] })
          if (typeof unrestrict === 'function') disposers.push(unrestrict)
        } catch {}
      }
      const rootTools = this.ctx?.get?.('tools') ?? this.ctx?.tools
      if (
        typeof presets?.acquireScope === 'function'
        && typeof rootTools?.getRegistration === 'function'
        && typeof agentTools?.register === 'function'
      ) {
        let stdScope = null
        try {
          stdScope = await presets.acquireScope('standard')
          for (const toolName of STANDARD_CODER_TOOLS) {
            const existing = safeCall(() => rootTools.getRegistration(toolName, agent.ctx))
            if (existing) continue
            const def = safeCall(() => rootTools.getRegistration(toolName, stdScope.key))
            if (!def) continue
            try {
              const unreg = agentTools.register(def)
              if (typeof unreg === 'function') disposers.push(unreg)
            } catch {}
          }
          if (stdScope && typeof stdScope[Symbol.asyncDispose] === 'function') {
            const scopeRef = stdScope
            disposers.push(() => { void scopeRef[Symbol.asyncDispose]?.().catch?.(() => {}) })
          }
        } catch {
          if (stdScope && typeof stdScope[Symbol.asyncDispose] === 'function') {
            try { await stdScope[Symbol.asyncDispose]() } catch {}
          }
        }
      }
    }

    const dispose = () => {
      while (disposers.length > 0) {
        try { disposers.pop()?.() } catch {}
      }
    }
    this.toolOverlays.set(agent.id, { engine: targetEngine, dispose })
    return { usedSelect: false, mode: 'overlay' }
  }

  async _applyScopeForEngine(agent, targetEngine) {
    const targetPreset = targetEngine === 'icode' ? 'icode' : 'standard'
    const prevOverlay = this.toolOverlays.get(agent.id)
    if (prevOverlay) {
      this.toolOverlays.delete(agent.id)
      try { prevOverlay.dispose?.() } catch {}
    }

    const presets = this.ctx?.get?.('agentPresets')
    if (typeof presets?.select === 'function') {
      try {
        await presets.select(agent, targetPreset)
        return { usedSelect: true, mode: 'select' }
      } catch {
        // Expected when the session has already started (`agent-preset/locked`).
      }
    }

    if (typeof presets?.recompose === 'function' && agent?.ctx) {
      try {
        await presets.recompose(agent.ctx, targetPreset)
        return { usedSelect: false, mode: 'recompose' }
      } catch (error) {
        this.logger?.debug?.('[dsh-icode] agentPresets.recompose fallback to scoped overlay: ' + (error?.message || String(error)))
      }
    }

    return await this._applyScopedToolOverlay(agent, targetEngine, presets)
  }

  async _resolvePairedIcodeModel(mem, llm) {
    if (mem.lastIcodeModel && mem.lastIcodeModel.provider !== 'icode') {
      const providers = Array.isArray(safeCall(() => llm?.listProviders?.())) ? llm.listProviders() : []
      const providerIds = new Set(providers.map(p => p?.id || p?.provider).filter(Boolean))
      if (providerIds.size === 0 || providerIds.has(mem.lastIcodeModel.provider)) {
        return { ...mem.lastIcodeModel }
      }
    }
    let catalog = null
    if (typeof llm?.listModels === 'function') {
      try {
        const list = await llm.listModels('icode')
        if (Array.isArray(list) && list.length > 0) catalog = list
      } catch {}
    }
    if (mem.lastIcodeModel && mem.lastIcodeModel.provider === 'icode') {
      if (!catalog || catalog.some(m => m?.id === mem.lastIcodeModel.model)) {
        return { ...mem.lastIcodeModel }
      }
    }
    const defaultId = safeCall(() => this.getDefaultIcodeModel?.()) || catalog?.[0]?.id || ''
    return defaultId ? { provider: 'icode', model: defaultId } : null
  }

  async _resolvePairedDshModel(mem, llm) {
    const providers = Array.isArray(safeCall(() => llm?.listProviders?.())) ? llm.listProviders() : []
    const providerIds = new Set(providers.map(p => p?.id || p?.provider).filter(Boolean))
    if (mem.lastDshModel && mem.lastDshModel.provider !== 'icode') {
      if (providerIds.size === 0 || providerIds.has(mem.lastDshModel.provider)) {
        return { ...mem.lastDshModel }
      }
    }
    const defaultSel = normalizeModelRef(safeCall(() => this.ctx?.get?.('agentDefaultModel')?.currentSelection?.()))
    if (defaultSel && defaultSel.provider !== 'icode') return defaultSel
    if (typeof llm?.listModels === 'function') {
      for (const p of providers) {
        const pid = p?.id || p?.provider
        if (!pid || pid === 'icode') continue
        try {
          const models = await llm.listModels(pid)
          const first = Array.isArray(models) ? models.find(m => typeof m?.id === 'string' && m.id) : null
          if (first) return { provider: pid, model: first.id }
        } catch {}
      }
    }
    return null
  }

  async _switchPairedModel(agent, sessionId, targetEngine) {
    this._switchingModel.add(sessionId)
    try {
      const current = safeCall(() => agent?.model?.current?.())
        ?? safeCall(() => agent?.model?.recordedSelection?.())
      if (current) this.rememberModel(sessionId, current)

      const mem = this._ensureModelMemory(sessionId)
      const llm = this.ctx?.get?.('llm')
      const nextModel = targetEngine === 'icode'
        ? await this._resolvePairedIcodeModel(mem, llm)
        : await this._resolvePairedDshModel(mem, llm)

      if (nextModel) {
        const selection = {
          provider: nextModel.provider,
          model: nextModel.model,
          ...(nextModel.reasoningEffort ? { reasoningEffort: nextModel.reasoningEffort } : {}),
        }
        if (typeof agent?.model?.select === 'function') {
          try {
            await Promise.resolve(agent.model.select(selection))
          } catch (error) {
            this.logger?.warn?.('[dsh-icode] agent.model.select failed during engine switch: ' + (error?.message || String(error)))
          }
        }
        this.rememberModel(sessionId, selection)
      }
      return nextModel
    } finally {
      this._switchingModel.delete(sessionId)
    }
  }

  async setDefaultEngine(engine) {
    const normalized = normalizeEngine(engine)
    if (!normalized) throw new Error('Invalid engine: expected "icode" or "dsh".')
    this.defaultEngine = normalized
    this._localDefaultEngineSet = true
    const presets = this.ctx?.get?.('agentPresets')
    safeCall(() => presets?.config?.selectedDefault?.set?.(normalized === 'icode' ? 'icode' : 'standard'))
    if (typeof this.worker?.call === 'function') {
      try {
        await this.worker.call('bridge/setDefaultEngine', { engine: normalized })
      } catch (error) {
        this.logger?.warn?.('[dsh-icode] bridge/setDefaultEngine persistence failed: ' + (error?.message || String(error)))
      }
    }
    this._broadcast('icode/default-engine', { engine: normalized })
    return { defaultEngine: normalized }
  }

  async switchEngine(sessionId, targetEngine, options = {}) {
    const normalized = normalizeEngine(targetEngine)
    if (!normalized) throw new Error('Invalid engine: expected "icode" or "dsh".')
    await this.ensureHydrated()
    if (!sessionId) return await this.setDefaultEngine(normalized)

    const agents = this.ctx?.get?.('agents')
    const agent = safeCall(() => agents?.get?.(sessionId))
    const openTurn = agent?.session
      ? safeCall(() => agents?.turnBoundaryOf?.(agent.session)?.openTurnStartSeq != null) === true
      : false
    if (this.isTurnActive(sessionId) || agent?.state === 'running' || agent?.status === 'running' || openTurn) {
      throw new Error(tr('k1747'))
    }

    const previousEngine = this.getEffectiveEngine(agent, sessionId)
    const cwd = options.cwd || (agent ? this.resolveCwd(agent) : '')

    // Leaving iCode after an iCode turn: mark committed session messages synced before DSH takes over.
    if (
      previousEngine === 'icode'
      && normalized === 'dsh'
      && this.lastTurnEngine.get(sessionId) === 'icode'
      && !this.hadDshTurnsSinceLastIcode.get(sessionId)
      && agent
    ) {
      this.recordStepMessages(sessionId, readSessionMessages(agent))
    }

    let scopeResult = null
    let selectedModel = null
    if (agent) {
      const runScope = () => this._applyScopeForEngine(agent, normalized)
      scopeResult = typeof this.syncHooks?.runWithPresetSyncGuard === 'function'
        ? await this.syncHooks.runWithPresetSyncGuard(sessionId, runScope)
        : await runScope()
      selectedModel = await this._switchPairedModel(agent, sessionId, normalized)
    }

    this.engineOverrides.set(sessionId, normalized)
    this._localOverrideSessions.add(sessionId)

    const syncedMode = normalized === 'icode' && agent
      ? this.syncHooks?.recordPermissionSnapshot?.(sessionId, agent)
      : undefined

    if (options.setDefault === true) {
      this.defaultEngine = normalized
      this._localDefaultEngineSet = true
      const presets = this.ctx?.get?.('agentPresets')
      safeCall(() => presets?.config?.selectedDefault?.set?.(normalized === 'icode' ? 'icode' : 'standard'))
    }

    const mem = this._ensureModelMemory(sessionId)
    if (typeof this.worker?.call === 'function') {
      try {
        await this.worker.call('bridge/setEngine', {
          sessionId,
          engine: normalized,
          ...(cwd ? { cwd } : {}),
          ...(syncedMode ? { mode: syncedMode } : {}),
          ...(mem.lastDshModel ? { lastDshModel: mem.lastDshModel } : {}),
          ...(mem.lastIcodeModel ? { lastIcodeModel: mem.lastIcodeModel } : {}),
          ...(options.setDefault === true ? { setDefault: true } : {}),
        })
      } catch (error) {
        this.logger?.warn?.('[dsh-icode] bridge/setEngine persistence failed: ' + (error?.message || String(error)))
      }
      if (normalized === 'icode' && agent) {
        this.syncHooks?.pushTitle?.(sessionId, agent)
      }
    }

    const status = this.getContextStatus(sessionId, agent)
    const payload = {
      ...status,
      sessionId,
      engine: normalized,
      previousEngine,
      isBlank: scopeResult?.usedSelect === true,
      selectedModel,
      ...(syncedMode ? { mode: syncedMode } : {}),
      lastDshModel: mem.lastDshModel ?? null,
      lastIcodeModel: mem.lastIcodeModel ?? null,
    }
    this._broadcast('icode/engine-changed', payload)
    if (normalized === 'icode' && syncedMode) {
      this._broadcast('icode/bridge-state', { sessionId, mode: syncedMode })
    }
    if (options.setDefault === true) {
      this._broadcast('icode/default-engine', { engine: normalized })
    }
    return payload
  }

  async reconcileAgentEngine(agent) {
    if (!agent) return
    await this.ensureHydrated()
    const current = safeCall(() => agent?.model?.current?.())
      ?? safeCall(() => agent?.model?.recordedSelection?.())
    if (current) this.rememberModel(agent.id, current)
    if (!this.engineOverrides.has(agent.id)) return
    const desired = this.engineOverrides.get(agent.id)
    if (this.toolOverlays.get(agent.id)?.engine === desired) return
    const presets = this.ctx?.get?.('agentPresets')
    const actual = safeCall(() => presets?.composedPreset?.(agent.ctx))
    const desiredPreset = desired === 'icode' ? 'icode' : 'standard'
    if (
      actual
      && actual !== desiredPreset
      && !this.isTurnActive(agent.id)
      && agent?.state !== 'running'
      && agent?.status !== 'running'
    ) {
      const runScope = () => this._applyScopeForEngine(agent, desired)
      if (typeof this.syncHooks?.runWithPresetSyncGuard === 'function') {
        await this.syncHooks.runWithPresetSyncGuard(agent.id, runScope)
      } else {
        await runScope()
      }
    }
  }

  getContextStatus(sessionId, agentArg) {
    const agents = this.ctx?.get?.('agents')
    const agent = agentArg ?? (sessionId ? safeCall(() => agents?.get?.(sessionId)) : undefined)
    const sid = sessionId || agent?.id || agent?.session?.id || ''
    const presets = this.ctx?.get?.('agentPresets')
    const preset = agent ? sessionPresetOf(this.ctx, agent) : null
    const engine = this.getEffectiveEngine(agent, sid)
    const defaultEngine = this.defaultEngine
      ?? (safeCall(() => presets?.defaultId) === 'icode' ? 'icode' : 'dsh')
    const synced = sid ? this.syncedMessageIds.get(sid) : null
    const syncedCount = synced ? synced.size : 0
    const contextHandoffs = sid ? (this.contextHandoffs.get(sid) || 0) : 0
    const mem = sid ? this.modelMemory.get(sid) : null

    const sessionMessages = agent ? readSessionMessages(agent) : null
    let pendingDshTurns = 0
    let pendingDshMessages = 0
    if (Array.isArray(sessionMessages)) {
      if (sid && this.lastTurnEngine.get(sid) === 'icode' && !this.hadDshTurnsSinceLastIcode.get(sid)) {
        pendingDshTurns = 0
        pendingDshMessages = 0
      } else {
        const unsynced = []
        for (let i = 0; i < sessionMessages.length; i++) {
          const msg = sessionMessages[i]
          const key = messageKey(msg, i)
          if (!synced || !synced.has(key)) unsynced.push(msg)
        }
        pendingDshMessages = unsynced.length
        pendingDshTurns = countTurns(unsynced)
      }
      if (pendingDshTurns === 0 && sessionMessages.length === 0 && sid && (this.pendingDshTurnCount.get(sid) || 0) > 0) {
        pendingDshTurns = this.pendingDshTurnCount.get(sid) || 0
        pendingDshMessages = pendingDshTurns
      }
    } else if (sid) {
      pendingDshTurns = this.pendingDshTurnCount.get(sid) || 0
      pendingDshMessages = pendingDshTurns
    }

    const selectableState = agent?.session
      ? safeCall(() => presets?.selectableProjectionHandle?.stateOf?.(agent.session))
      : undefined
    const openTurn = agent?.session
      ? safeCall(() => agents?.turnBoundaryOf?.(agent.session)?.openTurnStartSeq != null) === true
      : false
    const hasStarted = Boolean(
      selectableState === 'started'
      || (Array.isArray(sessionMessages) && sessionMessages.length > 0)
      || syncedCount > 0
      || pendingDshTurns > 0
      || (sid && this.isTurnActive(sid))
      || openTurn,
    )

    return {
      sessionId: sid,
      engine,
      preset,
      defaultEngine,
      hasStarted,
      pendingDshTurns,
      pendingDshMessages,
      syncedCount,
      contextHandoffs,
      lastDshModel: mem?.lastDshModel ?? null,
      lastIcodeModel: mem?.lastIcodeModel ?? null,
    }
  }

  onDshStreamPassThrough(sessionId, options) {
    const messages = Array.isArray(options?.messages) ? options.messages : []
    let lastAssistantIdx = -1
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i]?.role === 'assistant') {
        lastAssistantIdx = i
        break
      }
    }
    let firstTrailingUserIdx = messages.length
    let lastUserKey = ''
    for (let i = lastAssistantIdx + 1; i < messages.length; i++) {
      const msg = messages[i]
      if (msg?.role === 'user' && msg.source?.kind !== 'runtime-context' && msg.source?.kind !== 'user-approval') {
        if (firstTrailingUserIdx === messages.length) firstTrailingUserIdx = i
        lastUserKey = messageKey(msg, i)
      }
    }

    if (this.lastTurnEngine.get(sessionId) === 'icode') {
      const synced = this._ensureSyncedSet(sessionId)
      const newlySynced = []
      for (let i = 0; i < firstTrailingUserIdx; i++) {
        const msg = messages[i]
        if (!isConversationalMessage(msg)) continue
        const key = messageKey(msg, i)
        if (!synced.has(key)) {
          synced.add(key)
          newlySynced.push(key)
        }
      }
      if (newlySynced.length > 0) this._persistSyncState(sessionId, newlySynced)
    }

    this.lastTurnEngine.set(sessionId, 'dsh')
    this.hadDshTurnsSinceLastIcode.set(sessionId, true)
    if (lastUserKey && this._lastDshUserKey.get(sessionId) !== lastUserKey) {
      this._lastDshUserKey.set(sessionId, lastUserKey)
      this.pendingDshTurnCount.set(sessionId, (this.pendingDshTurnCount.get(sessionId) || 0) + 1)
    } else if (!lastUserKey && (this.pendingDshTurnCount.get(sessionId) || 0) === 0) {
      this.pendingDshTurnCount.set(sessionId, 1)
    }
  }

  prepareIcodeTurnHandoff(sessionId, messages, newUserMessages) {
    const syncedSet = this._ensureSyncedSet(sessionId)
    const pureIcodeContinuation = this.lastTurnEngine.get(sessionId) === 'icode'
      && !this.hadDshTurnsSinceLastIcode.get(sessionId)
    return buildDshContextHandoff({
      messages,
      newUserMessages,
      syncedSet,
      pureIcodeContinuation,
    })
  }

  commitIcodeTurnStart(sessionId, handoff, messages, newUserMessages) {
    const turnIds = this.collectTurnSyncIds(handoff, messages, newUserMessages)
    const synced = this._ensureSyncedSet(sessionId)
    const newlySynced = []
    for (const key of turnIds) {
      if (key && !synced.has(key)) {
        synced.add(key)
        newlySynced.push(key)
      } else if (key && handoff?.pureIcodeSync) {
        newlySynced.push(key)
      }
    }
    this.lastTurnEngine.set(sessionId, 'icode')
    this.hadDshTurnsSinceLastIcode.set(sessionId, false)
    this.pendingDshTurnCount.set(sessionId, 0)
    let nextHandoffs
    if (handoff?.text) {
      nextHandoffs = (this.contextHandoffs.get(sessionId) || 0) + 1
      this.contextHandoffs.set(sessionId, nextHandoffs)
    }
    if (newlySynced.length > 0 || nextHandoffs !== undefined) {
      this._persistSyncState(sessionId, newlySynced, nextHandoffs)
    }
  }

  recordStepMessages(sessionId, messages) {
    if (!sessionId || !Array.isArray(messages) || messages.length === 0) return
    const synced = this._ensureSyncedSet(sessionId)
    const newlySynced = []
    for (let i = 0; i < messages.length; i++) {
      const msg = messages[i]
      if (!isConversationalMessage(msg)) continue
      const key = messageKey(msg, i)
      if (!synced.has(key)) {
        synced.add(key)
        newlySynced.push(key)
      }
    }
    if (newlySynced.length > 0) this._persistSyncState(sessionId, newlySynced)
  }

  recordSessionMessageEvent(sessionId, event) {
    if (!sessionId || !event) return
    if (event.type === 'model/selection' && event.data) {
      this.rememberModel(sessionId, event.data)
      return
    }
    if (event.type === 'assistant/message' || event.type === 'tool/result') {
      const msgId = event.data?.message?.id
      if (typeof msgId === 'string' && msgId && this.lastTurnEngine.get(sessionId) === 'icode') {
        const agent = safeCall(() => this.ctx?.get?.('agents')?.get?.(sessionId))
        if (this.getEffectiveEngine(agent, sessionId) === 'icode') {
          const synced = this._ensureSyncedSet(sessionId)
          if (!synced.has(msgId)) {
            synced.add(msgId)
            this._persistSyncState(sessionId, [msgId])
          }
        }
      }
    }
  }

  forgetSession(sessionId) {
    if (typeof sessionId !== 'string' || !sessionId) return
    const overlay = this.toolOverlays.get(sessionId)
    if (overlay) {
      this.toolOverlays.delete(sessionId)
      try { overlay.dispose?.() } catch {}
    }
    this.lastTurnEngine.delete(sessionId)
    this.hadDshTurnsSinceLastIcode.delete(sessionId)
    this.pendingDshTurnCount.delete(sessionId)
    this._lastDshUserKey.delete(sessionId)
    this._switchingModel.delete(sessionId)
  }

  removeSession(sessionId) {
    if (typeof sessionId !== 'string' || !sessionId) return
    this.forgetSession(sessionId)
    this.engineOverrides.delete(sessionId)
    this.modelMemory.delete(sessionId)
    this.syncedMessageIds.delete(sessionId)
    this.contextHandoffs.delete(sessionId)
    this._localOverrideSessions.delete(sessionId)
  }

  dispose() {
    for (const entry of this.toolOverlays.values()) {
      try { entry?.dispose?.() } catch {}
    }
    this.toolOverlays.clear()
    this._switchingModel.clear()
  }
}
