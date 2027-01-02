// Coroutine turn bridge between DSH 0.4's ReactLoopAgent and iCode's Python NativeBridge.
//
// Intercepts `llm/stream` exclusively for sessions whose effective engine is `icode`
// (skipping auxiliary calls with `options.purpose !== undefined`), drives iCode's
// multi-step tool loop across DSH steps, mirrors native iCode tool calls through
// `icode-native-tools.js`, executes DSH plugin tools via DSH's own pipeline, relays
// approval / user-question prompts through DSH's native services, and coordinates
// mid-conversation DSH <-> iCode switching via `IcodeEngineSwitcher`.

import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import {
  AsyncEventQueue,
  BridgeRegistry,
  abortedFinish,
  classifyUserMessage,
  errorFinish,
  extractDshInstructions,
  extractLatestRuntimeContext,
  extractStepContextUpdates,
  formatToolError,
  normalizeUsage,
  parseMaybeJsonArgs,
  safeCall,
  sanitizeJson,
  sessionCwdOf,
} from './bridge-utils.js'
import { messageKey } from './icode-context-handoff.js'
import { IcodeEngineSwitcher } from './icode-engine-switcher.js'
import { FALLBACK_NATIVE_TOOL, NATIVE_TOOL_NAMES, mapNativeToolCall } from './icode-native-tools.js'
import { DshSessionSync } from './icode-session-sync.js'
import { isProxySignal } from './dsh-llm-proxy.js'
import { workingDirectory } from './worker.js'

export { classifyUserMessage, extractDshInstructions, extractLatestRuntimeContext, extractStepContextUpdates }

const COALESCE_WINDOW_MS = 15
const MAX_TOOL_ATTACHMENT_BYTES = 16 * 1024 * 1024
const MAX_SESSION_META_ENTRIES = 512

function isToolEvent(event) {
  return event?.type === 'dsh-tool-call' || event?.type === 'native-tool-start'
}

function isTerminalEvent(event) {
  return event?.type === 'turn-end' || event?.type === '__stream-end' || event?.type === '__stream-fail'
}

export class IcodeTurnBridge {
  constructor(ctx, worker, options = {}) {
    this.ctx = ctx
    this.worker = worker
    this.logger = options.logger ?? ctx?.logger ?? null
    this.getToolsConfig = typeof options.getToolsConfig === 'function'
      ? options.getToolsConfig
      : () => options.toolsConfig || {}
    this.safeMode = options.safeMode === true
    this.dshLlmProxy = options.dshLlmProxy ?? null
    this._onDispose = typeof options.onDispose === 'function' ? options.onDispose : null
    this.activeTurns = new Map()
    this.sessionMeta = new Map()
    this.dispatchedUserMsgKeys = new Map()
    this._getBroadcastSse = typeof options.getBroadcastSse === 'function'
      ? options.getBroadcastSse
      : () => (typeof options.broadcastSse === 'function' ? options.broadcastSse : null)
    const syncHooks = {
      runWithPresetSyncGuard: (sid, fn) => this.sessionSync.runWithPresetSyncGuard(sid, fn),
      recordPermissionSnapshot: (sid, agent) => this.sessionSync.recordDshPermissionSnapshot(sid, agent),
      pushTitle: (sid, agent) => this.sessionSync.pushDshTitleIfPresent(sid, agent),
      hydrateMode: (sid, mode) => this.sessionSync.hydratePersistedMode(sid, mode),
    }
    this.switcher = new IcodeEngineSwitcher(ctx, worker, {
      logger: this.logger,
      isTurnActive: sessionId => this.activeTurns.has(sessionId),
      getDefaultIcodeModel: options.getDefaultIcodeModel,
      broadcastSse: options.broadcastSse,
      getBroadcastSse: this._getBroadcastSse,
      resolveCwd: agent => this._resolveCwd(agent),
      syncHooks,
    })
    this.sessionSync = new DshSessionSync(ctx, worker, {
      logger: this.logger,
      switcher: this.switcher,
      dshLlmProxy: this.dshLlmProxy,
      isInstalled: () => this._installed,
      isTurnActive: sessionId => this.activeTurns.has(sessionId),
      resolveCwd: agent => this._resolveCwd(agent),
      getSessionMeta: sessionId => this.sessionMeta.get(sessionId) ?? null,
      setSessionMeta: (sessionId, meta) => this._rememberSessionMeta(sessionId, meta),
      hasSessionMeta: sessionId => this.sessionMeta.has(sessionId),
      broadcastSse: (event, payload) => {
        const fn = this._getBroadcastSse?.()
        if (typeof fn === 'function') fn(event, payload)
      },
    })
    this._installed = false
    this._dispose = null
  }

  // Compatibility accessors delegating to `this.switcher` and `this.sessionSync`.
  get engineOverrides() { return this.switcher.engineOverrides }
  get modelMemory() { return this.switcher.modelMemory }
  get syncedMessageIds() { return this.switcher.syncedMessageIds }
  get contextHandoffs() { return this.switcher.contextHandoffs }
  get defaultEngine() { return this.switcher.defaultEngine }
  set defaultEngine(value) { this.switcher.defaultEngine = value }
  get _hydrated() { return this.switcher._hydrated }
  set _hydrated(value) { this.switcher._hydrated = value }
  get _hydratePromise() { return this.switcher._hydratePromise }
  set _hydratePromise(value) { this.switcher._hydratePromise = value }
  get lastSyncedDshPermission() { return this.sessionSync.lastSyncedDshPermission }
  get explicitIcodeMode() { return this.sessionSync.explicitIcodeMode }

  install() {
    if (this._installed) return this._dispose
    this._installed = true
    const disposers = []

    const previousGlobal = globalThis.__DSH_ICODE_TURN_BRIDGE__
    globalThis.__DSH_ICODE_TURN_BRIDGE__ = this
    disposers.push(() => {
      if (globalThis.__DSH_ICODE_TURN_BRIDGE__ === this) {
        if (previousGlobal !== undefined) globalThis.__DSH_ICODE_TURN_BRIDGE__ = previousGlobal
        else delete globalThis.__DSH_ICODE_TURN_BRIDGE__
      }
    })

    if (typeof this.ctx?.set === 'function') {
      if (typeof this.ctx?.provide === 'function') {
        try { this.ctx.provide('icodeTurnBridge') } catch {}
      }
      try {
        this.ctx.set('icodeTurnBridge', this)
        disposers.push(() => {
          if (safeCall(() => this.ctx.get?.('icodeTurnBridge')) === this) {
            safeCall(() => this.ctx.set('icodeTurnBridge', null))
          }
        })
      } catch {
        // Non-Cordis test stubs fall back cleanly to BridgeRegistry / global reference.
      }
    }

    if (typeof this.ctx?.on === 'function') {
      disposers.push(this.ctx.on('llm/stream', (options, next) => this.interceptStream(options, next), { global: true }))
      disposers.push(this.ctx.on('tools/result', (exec, result) => this.onToolResult(exec, result), { global: true }))
      disposers.push(this.ctx.on('session/event', (session, event) => this.onSessionEvent(session, event), { global: true }))
      disposers.push(this.ctx.on('api-session/removed', sessionId => this.onSessionRemoved(sessionId), { global: true }))
      disposers.push(this.ctx.on('agent/disposed', payload => {
        const id = payload?.agent?.id ?? payload?.id ?? payload
        this.forgetSession(id)
      }, { global: true }))
    }

    const cleanup = () => {
      if (!this._installed) return
      this._installed = false
      for (const sessionId of [...this.activeTurns.keys()]) {
        this.cleanupTurn(sessionId, 'iCode turn bridge disposed', { sendCancel: true })
      }
      this.switcher.dispose()
      this.sessionSync.dispose()
      this.sessionMeta.clear()
      this.dispatchedUserMsgKeys.clear()
      while (disposers.length > 0) {
        try { disposers.pop()?.() } catch {}
      }
      try { this._onDispose?.() } catch {}
    }

    if (typeof this.ctx?.effect === 'function') {
      const effectDispose = this.ctx.effect(() => cleanup, 'dsh-icode: turn bridge')
      this._dispose = () => {
        cleanup()
        try { effectDispose?.() } catch {}
      }
    } else {
      this._dispose = cleanup
    }
    void this.ensureHydrated()
    return this._dispose
  }

  dispose() {
    this._dispose?.()
    this.dispatchedUserMsgKeys.clear()
  }

  resetHydration() {
    this.switcher.resetHydration()
  }

  ensureHydrated() {
    return this.switcher.ensureHydrated()
  }

  getEffectiveEngine(agent, sessionId) {
    return this.switcher.getEffectiveEngine(agent, sessionId)
  }

  isIcodeAgent(agent) {
    return this.switcher.isIcodeAgent(agent)
  }

  switchEngine(sessionId, targetEngine, options) {
    return this.switcher.switchEngine(sessionId, targetEngine, options)
  }

  setDefaultEngine(engine) {
    return this.switcher.setDefaultEngine(engine)
  }

  reconcileAgentEngine(agent) {
    return this.switcher.reconcileAgentEngine(agent)
  }

  getContextStatus(sessionId, agentArg) {
    return this.switcher.getContextStatus(sessionId, agentArg)
  }

  readDshPermissionState(agent) {
    return this.sessionSync.readDshPermissionState(agent)
  }

  resolveEffectiveIcodeMode(agent) {
    return this.sessionSync.resolveEffectiveIcodeMode(agent)
  }

  readDshTitle(agent) {
    return this.sessionSync.readDshTitle(agent)
  }

  syncIcodeModeToDsh(sessionId, rawMode) {
    return this.sessionSync.syncIcodeModeToDsh(sessionId, rawMode)
  }

  syncIcodeTitleToDsh(sessionId, rawTitle) {
    return this.sessionSync.syncIcodeTitleToDsh(sessionId, rawTitle)
  }

  onSessionRemoved(sessionId) {
    const sid = typeof sessionId === 'string' ? sessionId : (sessionId?.sessionId || sessionId?.id || '')
    if (!sid) return
    this.cleanupTurn(sid, 'DSH session removed', { sendCancel: true })
    this.switcher.removeSession(sid)
    this.sessionMeta.delete(sid)
    this.dispatchedUserMsgKeys.delete(sid)
    this.sessionSync.forgetSession(sid, { unbind: true })
  }

  forgetSession(sessionId) {
    if (typeof sessionId !== 'string' || !sessionId) return
    if (this.activeTurns.has(sessionId)) {
      this.cleanupTurn(sessionId, 'Session closed', { sendCancel: true })
    }
    this.switcher.forgetSession(sessionId)
    this.sessionSync.forgetSession(sessionId, { unbind: false, preserveExplicitMode: true })
    this.sessionMeta.delete(sessionId)
    this.dispatchedUserMsgKeys.delete(sessionId)
  }

  _rememberSessionMeta(sessionId, meta) {
    this.sessionMeta.delete(sessionId)
    this.sessionMeta.set(sessionId, meta)
    while (this.sessionMeta.size > MAX_SESSION_META_ENTRIES) {
      const oldest = this.sessionMeta.keys().next().value
      if (oldest === undefined || this.activeTurns.has(oldest)) break
      this.sessionMeta.delete(oldest)
    }
  }

  hasActiveNativeCall(agentId, callId) {
    const turn = this.activeTurns.get(agentId)
    return Boolean(turn && !turn.done && turn.nativeWaiters.has(callId))
  }

  _requestCancel(sessionId) {
    Promise.resolve()
      .then(() => this.worker.call('bridge/cancel', { sessionId }))
      .catch(() => {})
  }

  _settleNativeWaiters(turn, reason) {
    for (const [callId, waiter] of [...turn.nativeWaiters.entries()]) {
      if (!waiter.settled) {
        waiter.settled = true
        waiter.outcome = { isError: true, result: reason }
        waiter.resolve(waiter.outcome)
        turn.nativeWaiters.delete(callId)
      }
    }
  }

  async awaitNativeTool(agentId, callId, signal) {
    const turn = this.activeTurns.get(agentId)
    const waiter = turn?.nativeWaiters.get(callId)
    if (!turn || !waiter) {
      throw new Error(`No active iCode native tool call for session "${agentId}" call "${callId}"`)
    }
    if (waiter.settled) {
      turn.nativeWaiters.delete(callId)
      return waiter.outcome
    }
    if (signal?.aborted) {
      turn.nativeWaiters.delete(callId)
      if (!turn.done) this._requestCancel(agentId)
      const err = new Error('iCode native tool call aborted')
      err.name = 'AbortError'
      throw err
    }
    return await new Promise((resolve, reject) => {
      const onAbort = () => {
        turn.nativeWaiters.delete(callId)
        if (!turn.done) this._requestCancel(agentId)
        const err = new Error('iCode native tool call aborted')
        err.name = 'AbortError'
        reject(err)
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      waiter.promise.then(
        outcome => {
          signal?.removeEventListener('abort', onAbort)
          turn.nativeWaiters.delete(callId)
          resolve(outcome)
        },
        error => {
          signal?.removeEventListener('abort', onAbort)
          turn.nativeWaiters.delete(callId)
          reject(error)
        },
      )
    })
  }

  getSessionMeta(sessionId) {
    if (!sessionId) return null
    const meta = this.sessionMeta.get(sessionId)
    if (!meta) return null
    return { ...meta, active: this.activeTurns.has(sessionId) }
  }

  interceptStream(options, next) {
    if (isProxySignal(options?.signal)) return next()
    if (options?.purpose !== undefined) return next()
    const agents = safeCall(() => this.ctx?.get?.('agents'))
    const agent = safeCall(() => agents?.currentInitiator?.())
      ?? (options?.sessionId ? safeCall(() => agents?.get?.(options.sessionId)) : undefined)
    if (!agent) return next()
    const sessionId = agent.id || options?.sessionId || agent.session?.id
    if (!this.isIcodeAgent(agent)) {
      if (sessionId) this.switcher.onDshStreamPassThrough(sessionId, options)
      return next()
    }
    return this.runStepStream(agent, options)
  }

  onToolResult(exec, result) {
    const agentId = exec?.agent?.id
    if (!agentId || !exec?.callId) return
    const turn = this.activeTurns.get(agentId)
    if (!turn || turn.done) return
    if (turn.pendingDshCalls.has(exec.callId)) {
      turn.completedDshResults.set(exec.callId, result)
    }
  }

  onSessionEvent(session, event) {
    const sessionId = session?.id
    if (!sessionId || !event) return
    if (this.sessionSync.handleSessionEvent(sessionId, event)) return
    const turn = this.activeTurns.get(sessionId)
    if (turn) {
      const producedId =
        (event.type === 'user/message' ? event.data?.id : undefined)
        ?? ((event.type === 'assistant/message' || event.type === 'tool/result') ? event.data?.message?.id : undefined)
        ?? event.data?.id
        ?? event.message?.id
        ?? (typeof event.id === 'string' ? event.id : undefined)
      if (typeof producedId === 'string' && producedId) turn.producedMsgIds.add(producedId)
    }
    this.switcher.recordSessionMessageEvent(sessionId, event)
    if (event.type !== 'turn/end') return
    if (!this.activeTurns.has(sessionId)) return
    this.cleanupTurn(sessionId, 'DSH turn ended', { sendCancel: true })
  }

  _ensureNativeWaiter(turn, callId) {
    let waiter = turn.nativeWaiters.get(callId)
    if (waiter) return waiter
    if (turn.terminalReason !== null) {
      const outcome = { isError: true, result: turn.terminalReason }
      waiter = {
        promise: Promise.resolve(outcome),
        resolve() {},
        settled: true,
        outcome,
      }
      turn.nativeWaiters.set(callId, waiter)
      return waiter
    }
    const deferred = Promise.withResolvers()
    waiter = {
      promise: deferred.promise,
      resolve: deferred.resolve,
      settled: false,
      outcome: null,
    }
    turn.nativeWaiters.set(callId, waiter)
    return waiter
  }

  _resolveNativeTool(turn, event) {
    const callId = event?.callId ?? event?.call_id ?? event?.id
    if (!callId) return
    const exitCode = Number.isSafeInteger(event.exitCode)
      ? event.exitCode
      : Number.isSafeInteger(event.exit_code)
        ? event.exit_code
        : undefined
    const imageCount = Array.isArray(event.images) ? event.images.length : 0
    const outcome = {
      result: event.result !== undefined ? event.result : (event.text ?? event.output ?? ''),
      isError: Boolean(event.isError ?? event.is_error ?? event.failed),
      ...(exitCode !== undefined ? { exitCode } : {}),
      ...(event.meta !== undefined ? { meta: event.meta } : {}),
      ...(imageCount > 0 ? { imageCount } : {}),
    }
    const existing = turn.nativeWaiters.get(callId)
    if (existing) {
      if (existing.settled) return
      existing.settled = true
      existing.outcome = outcome
      existing.resolve(outcome)
      return
    }
    turn.nativeWaiters.set(callId, {
      promise: Promise.resolve(outcome),
      resolve() {},
      settled: true,
      outcome,
    })
  }

  _handleDshToolCancel(turn, event) {
    const callId = event?.callId ?? event?.call_id
    const bridgeId = event?.bridgeId ?? event?.bridge_id
    if (callId) turn.cancelledDshCalls.add(String(callId))
    if (bridgeId) turn.cancelledDshCalls.add(String(bridgeId))
    if (callId && turn.pendingDshCalls.has(callId)) {
      turn.pendingDshCalls.delete(callId)
      turn.completedDshResults.delete(callId)
      return
    }
    if (bridgeId) {
      for (const [cid, pending] of turn.pendingDshCalls) {
        if (pending.bridgeId === bridgeId) {
          turn.pendingDshCalls.delete(cid)
          turn.completedDshResults.delete(cid)
          break
        }
      }
    }
  }

  async _handleApprovalRequest(turn, event) {
    const requestId = event?.requestId ?? event?.request_id
    if (!requestId) return
    const replyKind = event.kind === 'hook' ? 'hook' : 'approval'
    const approval = safeCall(() => this.ctx?.get?.('approval'))
    if (!approval || typeof approval.request !== 'function') {
      if (!turn.done) {
        this.worker.sendBridgeReply({ sessionId: turn.sessionId, requestId, replyKind, approved: false })
      }
      return
    }
    const ac = new AbortController()
    turn.approvalControllers.set(requestId, ac)
    try {
      this.sessionSync.ensureManualApprovalPolicy(turn.agent, turn.sessionId)
      const outcome = await approval.request({
        agent: turn.agent,
        toolName: String(event.toolName ?? event.tool_name ?? 'icode_tool'),
        ...(event.callId ?? event.call_id ? { callId: event.callId ?? event.call_id } : {}),
        ...(event.reason ? { reason: String(event.reason) } : {}),
        signal: ac.signal,
      })
      if (!turn.done && !ac.signal.aborted) {
        this.worker.sendBridgeReply({
          sessionId: turn.sessionId,
          requestId,
          replyKind,
          approved: outcome === 'allowed-once',
        })
      }
    } catch (error) {
      this.logger?.warn?.('[dsh-icode] approval request failed: ' + (error?.message || String(error)))
      if (!turn.done && !ac.signal.aborted) {
        this.worker.sendBridgeReply({ sessionId: turn.sessionId, requestId, replyKind, approved: false })
      }
    } finally {
      turn.approvalControllers.delete(requestId)
    }
  }

  _handleApprovalDismiss(turn, event) {
    const requestId = event?.requestId ?? event?.request_id
    if (!requestId) return
    const ac = turn.approvalControllers.get(requestId)
    if (ac) {
      turn.approvalControllers.delete(requestId)
      ac.abort(new Error('Approval dismissed'))
    }
  }

  async _handleUserQuestion(turn, event) {
    const requestId = event?.requestId ?? event?.request_id
    if (!requestId) return
    const userQuestions = safeCall(() => this.ctx?.get?.('userQuestions'))
    const questions = Array.isArray(event.questions) ? event.questions : []
    if (!userQuestions || typeof userQuestions.ask !== 'function' || questions.length === 0) {
      if (!turn.done) {
        this.worker.sendBridgeReply({ sessionId: turn.sessionId, requestId, replyKind: 'question', cancelled: true })
      }
      return
    }
    const ac = new AbortController()
    turn.questionControllers.set(requestId, ac)
    try {
      const answer = await userQuestions.ask({ agent: turn.agent, questions, signal: ac.signal })
      if (!turn.done && !ac.signal.aborted) {
        this.worker.sendBridgeReply({
          sessionId: turn.sessionId,
          requestId,
          replyKind: 'question',
          answers: Array.isArray(answer?.answers) ? answer.answers : [],
          cancelled: false,
        })
      }
    } catch (error) {
      this.logger?.warn?.('[dsh-icode] user question failed: ' + (error?.message || String(error)))
      if (!turn.done && !ac.signal.aborted) {
        this.worker.sendBridgeReply({ sessionId: turn.sessionId, requestId, replyKind: 'question', cancelled: true })
      }
    } finally {
      turn.questionControllers.delete(requestId)
    }
  }

  _handleQuestionDismiss(turn, event) {
    const requestId = event?.requestId ?? event?.request_id
    if (!requestId) return
    const ac = turn.questionControllers.get(requestId)
    if (ac) {
      turn.questionControllers.delete(requestId)
      ac.abort(new Error('User question dismissed'))
    }
  }

  _computeDshTools(optionsTools) {
    if (this.safeMode) return []
    const config = this.getToolsConfig?.() || {}
    if (config.enabled === false) return []
    const allow = Array.isArray(config.allow) ? new Set(config.allow) : null
    const deny = new Set(Array.isArray(config.deny) ? config.deny : [])
    const visible = []
    for (const tool of Array.isArray(optionsTools) ? optionsTools : []) {
      if (!tool || typeof tool.name !== 'string') continue
      if (NATIVE_TOOL_NAMES.has(tool.name) || tool.name === FALLBACK_NATIVE_TOOL) continue
      if (deny.has(tool.name)) continue
      if (allow && !allow.has(tool.name)) continue
      visible.push({
        name: tool.name,
        description: tool.description ?? '',
        parameters: tool.parameters ?? { type: 'object', properties: {} },
      })
    }
    return visible
  }

  _ensureDispatchedUserMsgKeys(sessionId) {
    let set = this.dispatchedUserMsgKeys.get(sessionId)
    if (!set) {
      set = new Set()
      this.dispatchedUserMsgKeys.set(sessionId, set)
    }
    return set
  }

  _extractNewUserMessages(sessionId, messages, seenMessageIds, { allowRetryFallback = false } = {}) {
    if (!Array.isArray(messages) || messages.length === 0) return []
    let lastAssistantIndex = -1
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i]?.role === 'assistant') {
        lastAssistantIndex = i
        break
      }
    }
    const dispatched = sessionId ? this._ensureDispatchedUserMsgKeys(sessionId) : null
    const fresh = []
    let lastHuman = null
    for (let i = lastAssistantIndex + 1; i < messages.length; i++) {
      const msg = messages[i]
      if (classifyUserMessage(msg) !== 'human') continue
      const key = (typeof msg.id === 'string' && msg.id) ? msg.id : messageKey(msg, i)
      lastHuman = { msg, key }
      if (seenMessageIds?.has(key) || dispatched?.has(key)) continue
      seenMessageIds?.add(key)
      dispatched?.add(key)
      fresh.push(msg)
    }
    if (fresh.length === 0 && allowRetryFallback && lastHuman) {
      seenMessageIds?.add(lastHuman.key)
      dispatched?.add(lastHuman.key)
      return [lastHuman.msg]
    }
    return fresh
  }

  async _extractPromptPayload(userMessages, signal) {
    const attachments = safeCall(() => this.ctx?.get?.('attachments'))
    const textParts = []
    const images = []
    const files = []
    for (const msg of userMessages) {
      if (typeof msg.content === 'string') {
        if (msg.content.length > 0) textParts.push(msg.content)
        continue
      }
      for (const block of Array.isArray(msg.content) ? msg.content : []) {
        if (!block || typeof block !== 'object') continue
        if (block.type === 'text') {
          if (typeof block.text === 'string' && block.text.length > 0) textParts.push(block.text)
        } else if (block.type === 'image') {
          const ref = block.attachment
          if (ref && !block.offloaded && typeof attachments?.readImage === 'function') {
            try {
              const stored = await attachments.readImage(ref, signal)
              images.push({
                data: Buffer.from(stored.data).toString('base64'),
                mediaType: stored.ref?.mediaType || ref.mediaType || 'image/png',
                name: stored.ref?.name || ref.name || 'image',
              })
              continue
            } catch {}
          }
          const imgPath = ref ? safeCall(() => attachments?.imageHostPath?.(ref)) : undefined
          const label = [ref?.name || 'image', imgPath].filter(Boolean).join(' · ')
          textParts.push(`[Image: ${label}]`)
        } else if (block.type === 'file') {
          const ref = block.attachment
          if (!ref) continue
          const hostPath = safeCall(() => attachments?.fileHostPath?.(ref))
          if (hostPath) {
            files.push({
              path: hostPath,
              name: ref.name || basename(hostPath),
              bytes: typeof ref.bytes === 'number' ? ref.bytes : 0,
            })
          } else {
            textParts.push(`[File: ${ref.name || 'file'} (${ref.bytes ?? 0} bytes)]`)
          }
        }
      }
    }
    return { prompt: textParts.join('\n\n'), images, files }
  }

  async _serializeToolAttachment(part, attachments, remaining, signal) {
    const ref = part.attachment
    if (!ref) return null
    const isImage = part.type === 'image'
    if (isImage && !part.offloaded && typeof attachments?.readImage === 'function' && (ref.bytes ?? 0) <= remaining) {
      try {
        const image = await attachments.readImage(ref, signal)
        return {
          bytesUsed: image.data.byteLength,
          part: {
            type: 'image',
            name: image.ref?.name || ref.name || 'image',
            mediaType: image.ref?.mediaType || ref.mediaType || 'image/png',
            data: Buffer.from(image.data).toString('base64'),
          },
        }
      } catch {}
    }
    const hostPath = isImage
      ? safeCall(() => attachments?.imageHostPath?.(ref))
      : safeCall(() => attachments?.fileHostPath?.(ref))
    if (!hostPath && !isImage && typeof attachments?.readFileStream === 'function' && (ref.bytes ?? 0) <= remaining) {
      try {
        const chunks = []
        let size = 0
        for await (const chunk of attachments.readFileStream(ref, signal)) {
          size += chunk.byteLength
          if (size > remaining) { chunks.length = 0; break }
          chunks.push(chunk)
        }
        if (chunks.length > 0) {
          return {
            bytesUsed: size,
            part: { type: 'file', name: ref.name || 'file', data: Buffer.concat(chunks).toString('base64') },
          }
        }
      } catch {}
    }
    const summary = [ref.name || part.type, `${ref.bytes ?? 0} bytes`, hostPath].filter(Boolean).join(' · ')
    return { bytesUsed: 0, part: { type: 'text', text: summary } }
  }

  async _serializeDshToolResult(result, signal) {
    if (!result) return { error: 'DSH tool result unavailable', modelVisible: true }
    if (result.isError) return { error: formatToolError(result), modelVisible: true }
    const attachments = safeCall(() => this.ctx?.get?.('attachments'))
    const content = []
    let remaining = MAX_TOOL_ATTACHMENT_BYTES
    for (const part of Array.isArray(result.content) ? result.content : []) {
      if (!part || typeof part !== 'object') continue
      if (part.type === 'text') {
        content.push({ type: 'text', text: String(part.text ?? '') })
        continue
      }
      if (part.type !== 'image' && part.type !== 'file') continue
      const serialized = await this._serializeToolAttachment(part, attachments, remaining, signal)
      if (!serialized) continue
      remaining -= serialized.bytesUsed
      content.push(serialized.part)
    }
    let meta
    if (result.meta !== undefined && result.meta !== null) {
      try {
        const sanitized = sanitizeJson(result.meta)
        const encoded = JSON.stringify(sanitized)
        if (encoded !== undefined) meta = JSON.parse(encoded)
      } catch {
        meta = undefined
      }
    }
    if (content.some(p => p.type !== 'text') || meta !== undefined) {
      return { result: { content, ...(meta !== undefined ? { meta } : {}) } }
    }
    return { result: content.map(p => p.text).join('\n') || 'Tool completed without text output.' }
  }

  _fallbackToolResultFromMessages(messages, callId) {
    if (!Array.isArray(messages)) return null
    for (let i = messages.length - 1; i >= 0; i--) {
      const msg = messages[i]
      if (msg?.role === 'tool' && msg.toolCallId === callId) {
        return { isError: Boolean(msg.isError), content: Array.isArray(msg.content) ? msg.content : [] }
      }
    }
    return null
  }

  _resolveCwd(agent) {
    return sessionCwdOf(this.ctx, this, agent, agent?.id) || workingDirectory()
  }

  _dispatchOutOfBandEvent(turn, cwd, event) {
    const type = event.type
    if (type === 'native-tool-result') { this._resolveNativeTool(turn, event); return true }
    if (type === 'dsh-tool-cancel') { this._handleDshToolCancel(turn, event); return true }
    if (type === 'approval-request') { void this._handleApprovalRequest(turn, event); return true }
    if (type === 'approval-dismiss') { this._handleApprovalDismiss(turn, event); return true }
    if (type === 'user-question') { void this._handleUserQuestion(turn, event); return true }
    if (type === 'question-dismiss') { this._handleQuestionDismiss(turn, event); return true }
    if (type === 'sandbox-denied') {
      this.logger?.warn?.('[dsh-icode] sandbox denied: ' + (event.reason || event.message || event.path || 'blocked'))
      return true
    }
    if (type === 'title' && typeof event.title === 'string' && event.title) {
      const prev = this.sessionMeta.get(turn.sessionId) || { sessionId: turn.sessionId, cwd }
      this._rememberSessionMeta(turn.sessionId, { ...prev, title: event.title })
      return true
    }
    return false
  }

  cleanupTurn(sessionId, reason = 'Cancelled', { sendCancel = false } = {}) {
    const turn = this.activeTurns.get(sessionId)
    if (!turn) return
    this.activeTurns.delete(sessionId)
    BridgeRegistry.unregister(turn.agent, this)
    if (turn.done) return
    turn.done = true

    for (const ac of turn.approvalControllers.values()) {
      try { ac.abort(new Error(reason)) } catch {}
    }
    turn.approvalControllers.clear()

    for (const ac of turn.questionControllers.values()) {
      try { ac.abort(new Error(reason)) } catch {}
    }
    turn.questionControllers.clear()

    this._settleNativeWaiters(turn, reason)
    turn.nativeWaiters.clear()

    for (const pending of turn.pendingDshCalls.values()) {
      try {
        this.worker.sendToolResult(pending.bridgeId, { error: reason, modelVisible: true })
      } catch {}
    }
    turn.pendingDshCalls.clear()
    turn.completedDshResults.clear()
    turn.cancelledDshCalls.clear()

    if (sendCancel) this._requestCancel(sessionId)

    try { turn.closeStream?.() } catch {}
    turn.closeStream = null
    turn.queue.close()
  }

  _commitPendingSync(turn) {
    const pending = turn?.pendingSyncCommit
    if (!pending) return
    turn.pendingSyncCommit = null
    this.switcher.commitIcodeTurnStart(
      turn.sessionId,
      pending.handoff,
      pending.messages,
      pending.newUserMessages,
    )
  }

  async _openTurn(agent, options, signal) {
    const sessionId = agent.id
    const messages = Array.isArray(options?.messages) ? options.messages : []
    const turn = {
      sessionId,
      agent,
      closeStream: null,
      queue: new AsyncEventQueue(),
      pendingDshCalls: new Map(),
      completedDshResults: new Map(),
      cancelledDshCalls: new Set(),
      nativeWaiters: new Map(),
      approvalControllers: new Map(),
      questionControllers: new Map(),
      seenMessageIds: new Set(),
      producedMsgIds: new Set(),
      seenMessageCount: messages.length,
      lastUsage: null,
      terminalReason: null,
      terminalStatus: null,
      pendingSyncCommit: null,
      done: false,
    }
    const newUserMessages = this._extractNewUserMessages(sessionId, messages, turn.seenMessageIds, { allowRetryFallback: true })
    const dshMessageIds = newUserMessages
      .map(m => m?.id)
      .filter(id => typeof id === 'string' && id.length > 0)
    const payload = await this._extractPromptPayload(newUserMessages, signal)
    signal?.throwIfAborted()

    const handoff = this.switcher.prepareIcodeTurnHandoff(sessionId, messages, newUserMessages)
    const syncedDshMsgIds = this.switcher.collectTurnSyncIds(handoff, messages, newUserMessages)
    const dshTools = this._computeDshTools(options?.tools)
    const dshInstructions = extractDshInstructions(options)
    const dshRuntimeContext = extractLatestRuntimeContext(messages)
    const cwd = this._resolveCwd(agent)
    const provider = typeof options?.provider === 'string' ? options.provider.trim() : ''
    const rawModel = typeof options?.model === 'string' ? options.model.trim() : ''
    const reasoningEffort = typeof options?.reasoningEffort === 'string' && options.reasoningEffort.trim()
      ? options.reasoningEffort.trim()
      : undefined
    let model
    let dshProxy
    if (provider === 'icode' && rawModel) {
      model = rawModel
    } else if (provider && provider !== 'icode' && rawModel && this.dshLlmProxy) {
      dshProxy = await this.dshLlmProxy.prepareRoute(sessionId, {
        provider,
        model: rawModel,
        ...(reasoningEffort ? { reasoningEffort } : {}),
      })
      signal?.throwIfAborted()
    }
    const effectiveMode = this.sessionSync.recordDshPermissionSnapshot(sessionId, agent)
    const dshTitle = this.sessionSync.readDshTitle(agent)
    const metaModel = model || (dshProxy ? `${provider}/${rawModel}` : undefined)
    this._rememberSessionMeta(sessionId, {
      sessionId,
      cwd,
      ...(metaModel ? { model: metaModel } : {}),
      ...(dshTitle?.title
        ? { title: dshTitle.title, titleCustom: dshTitle.custom }
        : (this.sessionMeta.get(sessionId)?.title ? { title: this.sessionMeta.get(sessionId).title } : {})),
    })

    turn.pendingSyncCommit = { handoff, messages, newUserMessages }
    this.activeTurns.set(sessionId, turn)
    BridgeRegistry.register(agent, this)
    turn.closeStream = this.worker.open(
      'bridge/turn',
      {
        sessionId,
        cwd,
        ...(model ? { model } : {}),
        ...(model && reasoningEffort ? { reasoningEffort } : {}),
        ...(dshProxy ? { dshProxy } : {}),
        ...(effectiveMode ? { mode: effectiveMode } : {}),
        ...(dshTitle?.title ? { title: dshTitle.title, titleCustom: dshTitle.custom } : {}),
        prompt: payload.prompt,
        ...(dshMessageIds.length > 0 ? { dshMessageIds } : {}),
        ...(handoff.text ? { contextHandoff: handoff.text } : {}),
        ...(syncedDshMsgIds.length > 0 ? { syncedDshMsgIds } : {}),
        images: payload.images,
        files: payload.files,
        dshTools,
        ...(dshInstructions.length > 0 ? { dshInstructions } : {}),
        ...(dshRuntimeContext ? { dshRuntimeContext } : {}),
      },
      {
        send: event => {
          if (!event || typeof event !== 'object') return
          if (this._dispatchOutOfBandEvent(turn, cwd, event)) return
          if (event.type === 'turn-end') {
            const reason = event.error || event.message || (event.status === 'cancelled' ? 'Cancelled' : 'iCode turn ended')
            if (turn.terminalReason === null) {
              turn.terminalReason = reason
              turn.terminalStatus = event.status || 'completed'
            }
            this._settleNativeWaiters(turn, reason)
          }
          turn.queue.push(event)
        },
        end: () => {
          const reason = 'iCode turn stream ended'
          if (turn.terminalReason === null) {
            turn.terminalReason = reason
            turn.terminalStatus = 'ended'
          }
          this._settleNativeWaiters(turn, reason)
          turn.queue.push({ type: '__stream-end' })
        },
        fail: error => {
          const reason = error?.message || String(error || 'iCode turn failed')
          if (turn.terminalReason === null) {
            turn.terminalReason = reason
            turn.terminalStatus = 'failed'
          }
          this._settleNativeWaiters(turn, reason)
          turn.queue.push({ type: '__stream-fail', error })
        },
      },
    )

    return turn
  }

  async _continueTurn(turn, options, signal) {
    this._commitPendingSync(turn)
    const messages = Array.isArray(options?.messages) ? options.messages : []
    this.switcher.recordStepMessages(turn.sessionId, messages)

    const steered = this._extractNewUserMessages(turn.sessionId, messages, turn.seenMessageIds)
    const userSteerText = steered
      .flatMap(msg => {
        if (typeof msg.content === 'string') return msg.content ? [{ type: 'text', text: msg.content }] : []
        return Array.isArray(msg.content) ? msg.content : []
      })
      .filter(block => block?.type === 'text' && typeof block.text === 'string' && block.text.length > 0)
      .map(block => block.text)
      .join('\n\n')
    const dynamicContext = extractStepContextUpdates(messages, turn.seenMessageCount)
    turn.seenMessageCount = messages.length
    const steerText = [userSteerText, dynamicContext].filter(Boolean).join('\n\n')
    if (steerText) {
      try {
        await this.worker.call('bridge/steer', { sessionId: turn.sessionId, text: steerText }, signal)
      } catch (error) {
        if (!signal?.aborted) {
          this.logger?.warn?.('[dsh-icode] bridge/steer failed: ' + (error?.message || String(error)))
        }
      }
    }

    const pendingEntries = [...turn.pendingDshCalls.entries()]
    const recordedResults = new Map(turn.completedDshResults)
    turn.pendingDshCalls.clear()
    turn.completedDshResults.clear()

    for (const [callId, pending] of pendingEntries) {
      const result = recordedResults.get(callId)
        ?? this._fallbackToolResultFromMessages(messages, callId)
      let wirePayload
      try {
        wirePayload = await this._serializeDshToolResult(result, signal)
      } catch (error) {
        wirePayload = { error: error?.message || String(error), modelVisible: true }
      }
      try {
        this.worker.sendToolResult(pending.bridgeId, wirePayload)
      } catch (error) {
        this.worker.sendToolResult(pending.bridgeId, {
          error: error?.message || String(error),
          modelVisible: true,
        })
      }
    }
  }

  _flushBlock(state) {
    if (!state.openBlock) return null
    const { index, type, text } = state.openBlock
    state.openBlock = null
    return { type: 'block-end', index, block: { type, text } }
  }

  *_emitDelta(state, event) {
    const text = typeof event.text === 'string' ? event.text : ''
    if (!text) return
    const blockType = event.channel === 'reasoning' || event.channel === 'thinking' ? 'reasoning' : 'text'
    if (state.openBlock && state.openBlock.type !== blockType) {
      const ended = this._flushBlock(state)
      if (ended) yield ended
    }
    if (!state.openBlock) {
      const index = state.nextIndex++
      state.openBlock = { index, type: blockType, text: '' }
      yield { type: 'block-start', index, blockType }
    }
    state.openBlock.text += text
    if (blockType === 'text') state.emittedAnswerText = true
    yield {
      type: blockType === 'reasoning' ? 'reasoning-delta' : 'text-delta',
      index: state.openBlock.index,
      text,
    }
  }

  async _collectToolBatch(turn, firstEvent, signal) {
    const batch = [firstEvent]
    if (turn.terminalReason !== null) {
      return { aborted: false, batch }
    }
    const deadline = Date.now() + COALESCE_WINDOW_MS
    while (true) {
      const peek = await turn.queue.nextWithTimeout(deadline - Date.now(), signal)
      if (peek.kind === 'aborted') return { aborted: true, batch }
      if (peek.kind !== 'item') break
      if (isToolEvent(peek.value)) {
        batch.push(peek.value)
        if (turn.terminalReason !== null) break
      } else {
        turn.queue.unshift(peek.value)
        if (isTerminalEvent(peek.value)) break
        break
      }
    }
    return { aborted: false, batch }
  }

  _filterCancelledToolBatch(turn, batch) {
    const live = []
    for (const call of batch) {
      const callId = String(call.callId ?? call.call_id ?? call.id ?? randomUUID())
      if (call.type === 'dsh-tool-call') {
        const bridgeId = String(call.bridgeId ?? call.bridge_id ?? call.id ?? callId)
        if (turn.cancelledDshCalls.has(callId) || turn.cancelledDshCalls.has(bridgeId)) {
          turn.cancelledDshCalls.delete(callId)
          turn.cancelledDshCalls.delete(bridgeId)
          continue
        }
        live.push({ call, callId, bridgeId })
      } else {
        live.push({ call, callId, bridgeId: '' })
      }
    }
    return live
  }

  *_emitToolBatch(turn, state, batch) {
    const live = this._filterCancelledToolBatch(turn, batch)
    if (live.length === 0) return false

    if (turn.terminalReason !== null) {
      // Never create new unsettled native waiters or execute DSH tools after
      // the Python stream already terminated; only emit already-settled native
      // calls when the turn itself completed cleanly.
      const allSettledNative = turn.terminalStatus === 'completed'
        && live.every(({ call, callId }) =>
          call.type === 'native-tool-start' && turn.nativeWaiters.get(callId)?.settled === true,
        )
      if (!allSettledNative) return false
    }

    this._commitPendingSync(turn)
    const ended = this._flushBlock(state)
    if (ended) yield ended

    for (const { call, callId, bridgeId } of live) {
      const rawArgs = call.args !== undefined ? call.args : call.arguments
      let toolName
      let argsValue
      if (call.type === 'dsh-tool-call') {
        toolName = String(call.name || '')
        argsValue = rawArgs
        turn.pendingDshCalls.set(callId, { bridgeId, callId, name: toolName })
      } else {
        const mapped = mapNativeToolCall(String(call.name || ''), parseMaybeJsonArgs(rawArgs))
        toolName = mapped.toolName
        argsValue = mapped.args
        this._ensureNativeWaiter(turn, callId)
      }
      const argsJson = typeof argsValue === 'string' ? argsValue : JSON.stringify(argsValue ?? {})
      const index = state.nextIndex++
      yield { type: 'block-start', index, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index, id: callId, name: toolName, argumentsDelta: argsJson }
      yield { type: 'block-end', index, block: { type: 'tool-call', id: callId, name: toolName, arguments: argsJson } }
    }

    if (turn.lastUsage) {
      yield { type: 'usage', usage: turn.lastUsage }
      turn.lastUsage = null
    }
    state.finishedStep = true
    yield { type: 'finish', reason: { kind: 'tool-calls' } }
    return true
  }

  *_handleTerminalEvent(turn, state, event, signal) {
    const { sessionId } = turn
    if (event.type === '__stream-fail') {
      const message = event.error?.message || String(event.error || 'iCode turn failed')
      this.cleanupTurn(sessionId, message, { sendCancel: false })
      yield signal?.aborted ? abortedFinish('Cancelled') : errorFinish(message)
      return
    }

    const status = event.type === '__stream-end' ? 'completed' : (event.status || 'completed')
    const usage = event.usage ? normalizeUsage(event.usage) : turn.lastUsage
    turn.lastUsage = null

    if (status === 'cancelled' || signal?.aborted) {
      this.cleanupTurn(sessionId, event.error || 'Cancelled', { sendCancel: false })
      yield abortedFinish(event.error || 'Cancelled')
      return
    }

    if (status === 'error') {
      const message = event.error || event.message || 'iCode turn failed'
      this.cleanupTurn(sessionId, message, { sendCancel: false })
      yield errorFinish(message)
      return
    }

    if (event.type === 'turn-end') {
      this._commitPendingSync(turn)
    }

    const ended = this._flushBlock(state)
    if (ended) yield ended

    const finalText = event.finalText ?? event.final_text
    if (!state.emittedAnswerText && typeof finalText === 'string' && finalText.length > 0) {
      const index = state.nextIndex++
      yield { type: 'block-start', index, blockType: 'text' }
      yield { type: 'text-delta', index, text: finalText }
      yield { type: 'block-end', index, block: { type: 'text', text: finalText } }
      state.emittedAnswerText = true
    }

    this.cleanupTurn(sessionId, 'Completed', { sendCancel: false })
    if (usage) yield { type: 'usage', usage }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }

  async _prepareStepTurn(agent, options, signal) {
    const sessionId = agent.id
    let turn = this.activeTurns.get(sessionId)
    if (!turn || turn.done) {
      if (turn) this.cleanupTurn(sessionId, 'Superseded', { sendCancel: false })
      try {
        turn = await this._openTurn(agent, options, signal)
      } catch (error) {
        const message = error?.message || String(error)
        this.cleanupTurn(sessionId, message, { sendCancel: false })
        return {
          turn: null,
          finish: signal?.aborted ? abortedFinish('Cancelled') : errorFinish(message),
        }
      }
    } else {
      await this._continueTurn(turn, options, signal)
    }
    return { turn, finish: null }
  }

  *_handleQueueClosed(turn, state) {
    const ended = this._flushBlock(state)
    if (ended) yield ended
    const usage = turn.lastUsage
    turn.lastUsage = null
    this.cleanupTurn(turn.sessionId, 'Stream closed', { sendCancel: false })
    if (usage) yield { type: 'usage', usage }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }

  async *runStepStream(agent, options) {
    const sessionId = agent.id
    const signal = options?.signal

    if (signal?.aborted) {
      if (this.activeTurns.has(sessionId)) {
        this.cleanupTurn(sessionId, 'Cancelled', { sendCancel: true })
      }
      yield abortedFinish('Cancelled')
      return
    }

    const { turn, finish } = await this._prepareStepTurn(agent, options, signal)
    if (!turn) {
      yield finish
      return
    }

    let cancelRequested = false
    const onAbort = () => {
      if (cancelRequested) return
      cancelRequested = true
      this._requestCancel(sessionId)
    }
    signal?.addEventListener('abort', onAbort, { once: true })

    const state = { nextIndex: 0, openBlock: null, emittedAnswerText: false, finishedStep: false }
    let normalExit = false

    try {
      while (true) {
        const next = await turn.queue.next(signal)
        if (next.kind === 'aborted') {
          this.cleanupTurn(sessionId, 'Cancelled', { sendCancel: !cancelRequested })
          yield abortedFinish('Cancelled')
          normalExit = true
          return
        }
        if (next.kind === 'closed') {
          yield* this._handleQueueClosed(turn, state)
          normalExit = true
          return
        }

        const event = next.value
        if (!event || typeof event !== 'object') continue

        if (event.type === 'delta') {
          this._commitPendingSync(turn)
          yield* this._emitDelta(state, event)
        } else if (event.type === 'discard') {
          const ended = this._flushBlock(state)
          if (ended) yield ended
          state.emittedAnswerText = false
        } else if (event.type === 'usage') {
          const usage = normalizeUsage(event)
          if (usage) turn.lastUsage = usage
        } else if (isToolEvent(event)) {
          const { aborted, batch } = await this._collectToolBatch(turn, event, signal)
          if (aborted) {
            this.cleanupTurn(sessionId, 'Cancelled', { sendCancel: !cancelRequested })
            yield abortedFinish('Cancelled')
            normalExit = true
            return
          }
          const emitted = yield* this._emitToolBatch(turn, state, batch)
          if (emitted) {
            normalExit = true
            return
          }
        } else if (event.type === '__stream-fail' || event.type === '__stream-end' || event.type === 'turn-end') {
          yield* this._handleTerminalEvent(turn, state, event, signal)
          normalExit = true
          return
        }
      }
    } finally {
      signal?.removeEventListener('abort', onAbort)
      if (!normalExit && !state.finishedStep && !turn.done && this.activeTurns.get(sessionId) === turn) {
        this.cleanupTurn(sessionId, 'Stream abandoned', { sendCancel: !cancelRequested })
      }
    }
  }
}
