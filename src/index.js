import './i18n.js'
import { readFileSync } from 'node:fs'
import { Worker } from './worker.js'
import { DshTools, agentlessAskGuidance, safeModeGuidance } from './tools.js'
import { Config, normalizedConfig } from './config-schema.js'
import { IcodeLlmAdapter } from './icode-llm-adapter.js'
import { IcodeTurnBridge } from './icode-turn-bridge.js'
import { DshLlmProxy } from './dsh-llm-proxy.js'
import { FALLBACK_NATIVE_TOOL, NATIVE_TOOL_NAMES } from './icode-native-tools.js'
import { registerIcodeCommands } from './icode-commands.js'
import { isIcodeSessionAgent, safeCall, sessionCwdOf, sessionPresetOf } from './bridge-utils.js'

const i18n = globalThis.__DSH_ICODE_I18N__
const tr = (key, params) => i18n.t(key, params)

export const name = 'dsh-icode'
export { Config }
// All host capabilities (llm, agents, commands, webServer, tools, attachments)
// are acquired optionally via ctx.inject / ctx.get so dsh-icode activates
// cleanly in Web, Desktop, headless, and unit-test Cordis environments alike.
export const inject = []

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')
const styles = ['style.css', 'panel.css', 'settings.css']
const scripts = ['i18n.js',
  'icode-bridge-client.js',
  'markdown.js',
  'panel.js',
  'views.js',
  'aside-ui.js',
  'reports-ui.js',
  'trajectory-ui.js',
  'config-ui.js',
  'settings-ui.js',
  'resources-ui.js',
  'management-ui.js',
  'workflow-ui.js',
  'support-ui.js',
  'theme-ui.js',
  'sidebar.js',
  'buddy.js',
]

const MODEL_MUTATING_METHODS = new Set([
  'config/saveProfile',
  'config/removeProfile',
  'config/saveSettings',
  'backend/refresh',
  'session/reload',
])

const PAYLOAD_LIMIT = 24 * 1024 * 1024
const SSE_PING_INTERVAL_MS = 25000
const MAX_SSE_CLIENTS = 32
const MODEL_REFRESH_DEBOUNCE_MS = 50

const failure = message => ({ code: 'gateway/internal', message, details: {} })
const isOwner = peer => peer?.principal?.kind === 'owner' && !peer.signal.aborted

// Retained lightweight pure helpers for compatibility with stream contract tests.
export const disabledStream = (endpoint, feature) => Object.assign(
  new Error(tr('t0001', { p0: feature, p1: endpoint })),
  { stubUnavailable: true, code: 'gateway/invocation-unavailable', details: { endpoint } },
)

export const dshOnlyStreamFeature = endpoint =>
  endpoint.startsWith('connectors/') ? tr('k0064')
    : endpoint.startsWith('mcpManager/') ? tr('k0485') : null

function responseSignal(res, peer) {
  const owner = new AbortController()
  res.once('close', () => owner.abort())
  if (res.destroyed) owner.abort()
  return AbortSignal.any([owner.signal, peer.signal])
}

async function readRpcFrame(req) {
  const parts = []
  let size = 0
  for await (const chunk of req) {
    if ((size += chunk.length) > PAYLOAD_LIMIT) throw new Error('Message is too large')
    parts.push(chunk)
  }
  const parsed = JSON.parse(Buffer.concat(parts).toString('utf8'))
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Invalid call')
  }
  if ('type' in parsed && parsed.type !== 'client-request') {
    throw new Error('Invalid call')
  }
  if (parsed.type === 'client-request') {
    const { rpcId, method, payload } = parsed
    if (typeof rpcId !== 'string' || typeof method !== 'string' || !payload || typeof payload !== 'object') {
      throw new Error('Invalid call')
    }
    const args = payload.args && typeof payload.args === 'object' ? payload.args : {}
    return { rpcId, method, args }
  }
  if (typeof parsed.method === 'string' && parsed.method.length > 0) {
    const rpcId = typeof parsed.rpcId === 'string' ? parsed.rpcId : ''
    const args = parsed.args && typeof parsed.args === 'object' ? parsed.args : {}
    return { rpcId, method: parsed.method, args }
  }
  throw new Error('Invalid call')
}

function classifyRpcError(error) {
  const message = error?.message || String(error)
  const unavailable = /^(?:\u8bf7\u5728 DSH \u6807\u7b7e\u4f7f\u7528|Use this in the DSH tab:\s*)/.exec(message)
  const endpoint = unavailable && (
    /iCode \u6807\u7b7e\u672a\u63d0\u4f9b ([^\uff1b\uff09]+)/.exec(message)?.[1]
    || /not provided by the iCode tab:\s*([^;]+?)\s*[;)]/.exec(message)?.[1]
  )
  return unavailable && endpoint
    ? { code: 'gateway/invocation-unavailable', message, details: { endpoint } }
    : failure(message)
}

function mountOptional(ctx, services, setup) {
  if (typeof ctx.inject === 'function') {
    ctx.inject(services, setup)
    return
  }
  if (services.every(svc => (ctx[svc] ?? ctx.get?.(svc)) !== undefined)) {
    setup(ctx)
  }
}

function enrichSessionArgs(ctx, getTurnBridge, args) {
  if (!args || typeof args !== 'object') return {}
  const sessionId =
    (typeof args.sessionId === 'string' && args.sessionId) ||
    (typeof args.request?.sessionId === 'string' && args.request.sessionId) ||
    ''
  if (!sessionId || (typeof args.cwd === 'string' && args.cwd.length > 0)) return args
  const agent = ctx.get?.('agents')?.get?.(sessionId)
  const cwd = sessionCwdOf(ctx, getTurnBridge(), agent, sessionId)
  return cwd ? { ...args, cwd } : args
}

function isForwardableSseFrame(frame) {
  if (!frame || typeof frame !== 'object') return false
  if (frame.type === 'ready') return true
  if (frame.type === 'emit' && typeof frame.event === 'string') {
    return (
      frame.event.startsWith('icode/') ||
      frame.event === 'llm/models-updated' ||
      frame.event === 'bridge/state' ||
      frame.event === 'api-session/status'
    )
  }
  return false
}

function createSafeRouteRegistrar(webServer, logger) {
  const warned = new Set()
  const warnRoute = (feature, error) => {
    if (warned.has(feature)) return
    warned.add(feature)
    logger.warn?.('[dsh-icode] ' + feature + tr('k0492') + (error?.message || String(error)) + tr('k0493'))
  }
  return route => {
    try {
      if (typeof webServer?.register !== 'function') {
        throw new Error('webServer.register' + tr('k0494'))
      }
      return webServer.register(route)
    } catch (error) {
      warnRoute('webServer.register', error)
      return () => {}
    }
  }
}

function createSessionInfoHandler({ ctx, worker, safeMode, isIcodeSession, getTurnBridge, getLlmAdapter }) {
  return async (args, signal) => {
    const turnBridge = getTurnBridge()
    await turnBridge?.ensureHydrated?.()
    const sessionId = typeof args.sessionId === 'string' ? args.sessionId : ''
    const agents = ctx.get?.('agents')
    const fallbackDefaultEngine =
      turnBridge?.defaultEngine
      ?? (ctx.get?.('agentPresets')?.defaultId === 'icode' ? 'icode' : 'dsh')

    if (sessionId) {
      const agent = agents?.get?.(sessionId)
      if (agent) await turnBridge?.reconcileAgentEngine?.(agent)
      const contextStatus = turnBridge?.getContextStatus?.(sessionId, agent) ?? null
      const isIcode = contextStatus ? contextStatus.engine === 'icode' : isIcodeSession(agent)
      const preset = sessionPresetOf(ctx, agent)
      const cwd = sessionCwdOf(ctx, turnBridge, agent, sessionId)
      const model = agent?.model?.current?.() ?? null
      const meta = turnBridge?.getSessionMeta?.(sessionId) ?? null
      let state = null
      if (isIcode && args.includeState === true) {
        try {
          const effectiveMode = agent ? turnBridge?.resolveEffectiveIcodeMode?.(agent) : undefined
          state = await worker.call(
            'bridge/state',
            {
              sessionId,
              ...(cwd ? { cwd } : {}),
              ...(effectiveMode ? { mode: effectiveMode } : {}),
            },
            signal,
          )
        } catch {
          state = null
        }
      }
      return {
        sessionId,
        isIcode,
        engine: contextStatus?.engine ?? (isIcode ? 'icode' : 'dsh'),
        defaultEngine: contextStatus?.defaultEngine ?? fallbackDefaultEngine,
        hasStarted: contextStatus?.hasStarted ?? false,
        pendingDshTurns: contextStatus?.pendingDshTurns ?? 0,
        pendingDshMessages: contextStatus?.pendingDshMessages ?? 0,
        syncedCount: contextStatus?.syncedCount ?? 0,
        contextHandoffs: contextStatus?.contextHandoffs ?? 0,
        lastDshModel: contextStatus?.lastDshModel ?? null,
        lastIcodeModel: contextStatus?.lastIcodeModel ?? null,
        preset,
        cwd,
        model,
        meta,
        safeMode,
        ...(state !== null ? { state } : {}),
      }
    }

    const sessions = (agents?.list?.() ?? []).map(agent => {
      const status = turnBridge?.getContextStatus?.(agent.id, agent) ?? null
      const icode = status ? status.engine === 'icode' : isIcodeSession(agent)
      return {
        sessionId: agent.id,
        isIcode: icode,
        engine: status?.engine ?? (icode ? 'icode' : 'dsh'),
        preset: sessionPresetOf(ctx, agent),
        cwd: sessionCwdOf(ctx, turnBridge, agent, agent.id),
        model: agent.model?.current?.() ?? null,
        hasStarted: status?.hasStarted ?? false,
        pendingDshTurns: status?.pendingDshTurns ?? 0,
        pendingDshMessages: status?.pendingDshMessages ?? 0,
        syncedCount: status?.syncedCount ?? 0,
        contextHandoffs: status?.contextHandoffs ?? 0,
        lastDshModel: status?.lastDshModel ?? null,
        lastIcodeModel: status?.lastIcodeModel ?? null,
      }
    })
    return {
      sessionId: '',
      isIcode: false,
      engine: fallbackDefaultEngine,
      defaultEngine: fallbackDefaultEngine,
      safeMode,
      defaultModel: getLlmAdapter()?.defaultModelId?.() ?? '',
      sessions,
    }
  }
}

function createBridgeRpcDispatcher({ ctx, isIcodeSession, getTurnBridge, handleSessionInfo, restartWorker }) {
  const requireBridge = () => {
    const turnBridge = getTurnBridge()
    if (!turnBridge) throw new Error('iCode turn bridge is not active.')
    return turnBridge
  }
  const handlers = new Map([
    ['bridge/setEngine', async args => {
      const sessionId = typeof args.sessionId === 'string' ? args.sessionId : ''
      return await requireBridge().switchEngine(sessionId, args.engine, {
        ...(typeof args.cwd === 'string' && args.cwd ? { cwd: args.cwd } : {}),
        ...(args.setDefault === true ? { setDefault: true } : {}),
      })
    }],
    ['bridge/setDefaultEngine', async args => await requireBridge().setDefaultEngine(args.engine)],
    ['bridge/contextStatus', async args => {
      const turnBridge = getTurnBridge()
      const sessionId = typeof args.sessionId === 'string' ? args.sessionId : ''
      const agent = sessionId ? ctx.get?.('agents')?.get?.(sessionId) : undefined
      await turnBridge?.ensureHydrated?.()
      if (agent) await turnBridge?.reconcileAgentEngine?.(agent)
      return turnBridge?.getContextStatus?.(sessionId, agent) ?? {
        sessionId,
        engine: isIcodeSession(agent) ? 'icode' : 'dsh',
        preset: sessionPresetOf(ctx, agent),
        defaultEngine: ctx.get?.('agentPresets')?.defaultId === 'icode' ? 'icode' : 'dsh',
        hasStarted: false,
        pendingDshTurns: 0,
        pendingDshMessages: 0,
        syncedCount: 0,
        contextHandoffs: 0,
        lastDshModel: null,
        lastIcodeModel: null,
      }
    }],
    ['bridge/restartWorker', async (_args, signal) => await restartWorker(signal)],
    ['bridge/sessionInfo', async (args, signal) => await handleSessionInfo(args, signal)],
  ])
  return async (method, args, signal) => {
    const handler = handlers.get(method)
    return handler ? await handler(args, signal) : undefined
  }
}

function prepareWorkerForwardArgs(ctx, turnBridge, method, args) {
  if (method !== 'bridge/state' && method !== 'bridge/bind') return args
  const targetSid = typeof args.sessionId === 'string' ? args.sessionId : ''
  const targetAgent = targetSid ? ctx.get?.('agents')?.get?.(targetSid) : undefined
  if (!targetAgent) return args
  const extras = {}
  if (args.mode === undefined) {
    const effectiveMode = turnBridge?.resolveEffectiveIcodeMode?.(targetAgent)
    if (effectiveMode) extras.mode = effectiveMode
  }
  if (method === 'bridge/bind') {
    if (args.title === undefined) {
      const dshTitle = turnBridge?.readDshTitle?.(targetAgent)
      if (dshTitle?.title) {
        extras.title = dshTitle.title
        extras.titleCustom = dshTitle.custom
      }
    }
    if (args.model === undefined) {
      const curModel = targetAgent.model?.current?.()
      if (curModel?.provider === 'icode' && curModel.model) {
        extras.model = curModel.model
        if (args.reasoningEffort === undefined && typeof curModel.reasoningEffort === 'string' && curModel.reasoningEffort) {
          extras.reasoningEffort = curModel.reasoningEffort
        }
      }
    }
  }
  return Object.keys(extras).length > 0 ? { ...args, ...extras } : args
}

function syncModelFromWorkerResult(turnBridge, method, args, result) {
  if (method !== 'bridge/setModel' && method !== 'session/selectModel') return
  if (args?.dshProxy || args?.dsh_proxy) return
  const provider = typeof args?.provider === 'string' && args.provider.trim() ? args.provider.trim() : 'icode'
  if (provider !== 'icode') return
  const sessionId =
    (typeof args?.sessionId === 'string' && args.sessionId.trim())
    || (typeof result?.sessionId === 'string' && result.sessionId.trim())
    || ''
  const model =
    (typeof args?.model === 'string' && args.model.trim())
    || (typeof result?.model === 'string' && result.model.trim())
    || (typeof result?.selected?.model === 'string' && result.selected.model.trim())
    || ''
  if (!sessionId || !model) return
  turnBridge?.sessionSync?.syncModelToDsh?.(sessionId, model, 'icode')
}

function postWorkerForwardSync(turnBridge, method, forwardArgs, value) {
  syncModelFromWorkerResult(turnBridge, method, forwardArgs, value)
  const targetSid = typeof forwardArgs.sessionId === 'string' ? forwardArgs.sessionId : ''
  if (!targetSid) return
  if (method === 'bridge/setMode') {
    const appliedMode = value?.mode || forwardArgs.mode
    if (appliedMode) turnBridge?.syncIcodeModeToDsh?.(targetSid, appliedMode)
  } else if (method === 'session/rename' && typeof forwardArgs.title === 'string') {
    turnBridge?.syncIcodeTitleToDsh?.(targetSid, forwardArgs.title)
  }
}

const BLOCKED_EXTERNAL_RPC_KEYS = new Set(['dshProxy', 'dsh_proxy'])

function stripBlockedExternalRpcKeys(value) {
  if (!value || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    let changed = false
    const out = value.map(item => {
      const cleaned = stripBlockedExternalRpcKeys(item)
      if (cleaned !== item) changed = true
      return cleaned
    })
    return changed ? out : value
  }
  let changed = false
  const out = {}
  for (const [key, item] of Object.entries(value)) {
    if (BLOCKED_EXTERNAL_RPC_KEYS.has(key)) {
      changed = true
      continue
    }
    const cleaned = stripBlockedExternalRpcKeys(item)
    if (cleaned !== item) changed = true
    out[key] = cleaned
  }
  return changed ? out : value
}

function createRpcHttpHandler({ ctx, worker, getTurnBridge, dispatchBridgeRpc, refreshAdapter }) {
  return async (req, res, peer) => {
    if (!isOwner(peer)) return res.writeHead(403).end()
    if (req.method !== 'POST' || !/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) {
      return res.writeHead(415).end()
    }
    let call
    try { call = await readRpcFrame(req) } catch { return res.writeHead(400).end() }
    if (!isOwner(peer)) return res.writeHead(403).end()
    const { rpcId, method, args: rawArgs } = call
    const sanitizedArgs = stripBlockedExternalRpcKeys(rawArgs)
    if (typeof sanitizedArgs?.locale === 'string') i18n.setActive(sanitizedArgs.locale)

    let result
    try {
      const signal = responseSignal(res, peer)
      const args = enrichSessionArgs(ctx, getTurnBridge, sanitizedArgs)
      const localValue = await dispatchBridgeRpc(method, args, signal)
      let value
      if (localValue !== undefined) {
        value = localValue
      } else {
        const turnBridge = getTurnBridge()
        const forwardArgs = prepareWorkerForwardArgs(ctx, turnBridge, method, args)
        value = await worker.call(method, forwardArgs, signal)
        postWorkerForwardSync(turnBridge, method, forwardArgs, value)
        if (MODEL_MUTATING_METHODS.has(method)) {
          await refreshAdapter(ctx)
        }
      }
      result = { ok: true, value }
    } catch (error) {
      result = { ok: false, error: classifyRpcError(error) }
    }
    if (res.destroyed || !isOwner(peer)) return res.end()
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(JSON.stringify({ type: 'server-response', rpcId, result }))
  }
}

function createSseHub({ ctx, worker, scheduleModelRefresh }) {
  const clients = new Set()
  let upstreamClose = null
  let restarting = false
  let lastLocale

  const broadcast = chunk => {
    for (const client of [...clients]) client.writeRaw(chunk)
  }

  const broadcastEvent = (event, payload) => {
    if (!event || clients.size === 0) return
    const frame = { type: 'emit', event, args: payload === undefined ? [] : [payload] }
    broadcast(`data: ${JSON.stringify(frame)}\n\n`)
  }

  const dropAll = errorPayload => {
    upstreamClose = null
    if (errorPayload) broadcast(`data: ${JSON.stringify(errorPayload)}\n\n`)
    for (const client of [...clients]) client.cleanup()
  }

  const ensureUpstream = locale => {
    if (locale) lastLocale = locale
    if (upstreamClose) return true
    if (restarting) return true
    try {
      upstreamClose = worker.open('$events', lastLocale ? { locale: lastLocale } : {}, {
        send(frame) {
          if (!isForwardableSseFrame(frame)) return
          if (frame.type === 'emit' && (frame.event === 'llm/models-updated' || frame.event === 'icode/models-updated')) {
            scheduleModelRefresh(ctx)
            const forwarded = frame.event === 'llm/models-updated'
              ? { ...frame, event: 'icode/models-updated' }
              : frame
            broadcast(`data: ${JSON.stringify(forwarded)}\n\n`)
            return
          }
          broadcast(`data: ${JSON.stringify(frame)}\n\n`)
        },
        end() {
          if (restarting) {
            upstreamClose = null
            return
          }
          dropAll(null)
        },
        fail(error) {
          if (restarting) {
            upstreamClose = null
            return
          }
          dropAll({ type: 'error', message: error?.message || String(error) })
        },
      })
      return true
    } catch (error) {
      if (clients.size > 0) {
        dropAll({ type: 'error', message: error?.message || String(error) })
      }
      return false
    }
  }

  const closeUpstreamIfIdle = () => {
    if (clients.size > 0 || !upstreamClose) return
    const close = upstreamClose
    upstreamClose = null
    try { close() } catch {}
  }

  const prepareRestart = () => {
    restarting = true
    const close = upstreamClose
    upstreamClose = null
    try { close?.() } catch {}
  }

  const finishRestart = error => {
    restarting = false
    if (error) {
      if (clients.size > 0) {
        dropAll({ type: 'error', message: error?.message || String(error) })
      }
      return
    }
    if (clients.size > 0) {
      ensureUpstream(lastLocale)
    }
  }

  return {
    get size() { return clients.size },
    broadcastEvent,
    ensureUpstream,
    closeUpstreamIfIdle,
    prepareRestart,
    finishRestart,
    add(client, locale) {
      clients.add(client)
      ensureUpstream(locale)
    },
    remove(client) {
      clients.delete(client)
      closeUpstreamIfIdle()
    },
    dispose() {
      restarting = false
      const close = upstreamClose
      upstreamClose = null
      try { close?.() } catch {}
      for (const client of [...clients]) client.cleanup()
      clients.clear()
    },
  }
}

function createSseEventsHandler({ sseHub }) {
  return (req, res, peer) => {
    if (!isOwner(peer)) return res.writeHead(403).end()
    if (req.method !== 'GET') return res.writeHead(405, { Allow: 'GET' }).end()
    if (sseHub.size >= MAX_SSE_CLIENTS) {
      return res.writeHead(503, { 'Retry-After': '5' }).end()
    }

    const url = new URL(req.url ?? '/icode/events', 'http://localhost')
    const locale = url.searchParams.get('locale') || undefined
    if (locale) i18n.setActive(locale)

    if (!sseHub.ensureUpstream(locale)) {
      return res.writeHead(503, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'Retry-After': '5',
      }).end('iCode event stream unavailable')
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, no-transform, must-revalidate',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    })
    res.flushHeaders?.()

    let closed = false
    let resolveDone = () => {}
    const done = new Promise(resolve => { resolveDone = resolve })

    const writeRaw = chunk => {
      if (closed || res.destroyed || !isOwner(peer)) {
        cleanup()
        return false
      }
      try {
        res.write(chunk)
        res.flush?.()
        return true
      } catch {
        cleanup()
        return false
      }
    }

    const ping = setInterval(() => { writeRaw(': ping\n\n') }, SSE_PING_INTERVAL_MS)
    ping.unref?.()

    const client = { writeRaw, cleanup }
    function cleanup() {
      if (closed) return
      closed = true
      clearInterval(ping)
      sseHub.remove(client)
      peer.signal.removeEventListener('abort', cleanup)
      res.off?.('close', cleanup)
      res.off?.('error', cleanup)
      if (!res.writableEnded && !res.destroyed) {
        try { res.end() } catch {}
      }
      resolveDone()
    }

    res.once('close', cleanup)
    res.once('error', cleanup)
    peer.signal.addEventListener('abort', cleanup, { once: true })
    if (writeRaw(': connected\n\n') && !closed) {
      sseHub.add(client, locale)
    } else {
      sseHub.closeUpstreamIfIdle()
    }

    return done
  }
}

function createExportHandler({ ctx, worker, getTurnBridge }) {
  return async (req, res, peer) => {
    if (!isOwner(peer)) return res.writeHead(403).end()
    if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405, { Allow: 'GET, HEAD' }).end()
    const sessionId = new URL(req.url ?? '/icode/session.export', 'http://localhost').searchParams.get('sessionId')
    if (!sessionId || !/^[a-zA-Z0-9_-]+$/.test(sessionId)) return res.writeHead(400).end()
    try {
      const args = enrichSessionArgs(ctx, getTurnBridge, { sessionId, zip: true })
      const zip = req.method === 'HEAD'
        ? null
        : await worker.call('session/export', args, responseSignal(res, peer))
      if (!isOwner(peer) || res.destroyed) return res.end()
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Cache-Control': 'no-store',
        'Content-Disposition': 'attachment; filename="' + sessionId + '.zip"',
      })
      res.end(zip ? Buffer.from(zip, 'base64') : undefined)
    } catch {
      if (!res.headersSent && !res.destroyed) res.writeHead(404).end()
    }
  }
}

function mountWebRoutes(ctx, state) {
  const {
    worker, safeMode, logger, isIcodeSession, getTurnBridge, getLlmAdapter,
    refreshAdapter, scheduleModelRefresh, restartWorker, setBroadcastSse, setSseHub,
  } = state
  mountOptional(ctx, ['webServer'], scope => {
    const webServer = scope.webServer ?? scope.get?.('webServer')
    const safeRegister = createSafeRouteRegistrar(webServer, logger)
    const registerEffect = (fn, label) => {
      if (typeof scope.effect === 'function') scope.effect(fn, label)
      else fn()
    }

    const sseHub = createSseHub({ ctx, worker, scheduleModelRefresh })
    setSseHub?.(sseHub)
    setBroadcastSse(sseHub.broadcastEvent)
    registerEffect(() => () => {
      setSseHub?.(null, sseHub)
      setBroadcastSse(null, sseHub.broadcastEvent)
      sseHub.dispose()
    }, 'dsh-icode: sse cleanup')

    scope.on?.('webserver/index-inject', (rows, peer) => {
      if (!isOwner(peer)) return
      const css = styles.map(read).join('\n')
      const clientCode = scripts.map(read).join('\n;\n')
      rows.push(
        { kind: 'style', text: css },
        {
          kind: 'script',
          placement: 'body',
          text: (safeMode ? 'window.__DSH_ICODE_SAFE_MODE__=true;\n' : '') + clientCode,
        },
      )
    })

    const handleSessionInfo = createSessionInfoHandler({
      ctx, worker, safeMode, isIcodeSession, getTurnBridge, getLlmAdapter,
    })
    const dispatchBridgeRpc = createBridgeRpcDispatcher({
      ctx, isIcodeSession, getTurnBridge, handleSessionInfo, restartWorker,
    })

    registerEffect(() => safeRegister({
      path: '/icode/rpc',
      kind: 'exact',
      auth: 'required',
      handler: createRpcHttpHandler({ ctx, worker, getTurnBridge, dispatchBridgeRpc, refreshAdapter }),
    }), 'dsh-icode: rpc')

    registerEffect(() => safeRegister({
      path: '/icode/events',
      kind: 'exact',
      auth: 'required',
      handler: createSseEventsHandler({ sseHub }),
    }), 'dsh-icode: events')

    registerEffect(() => safeRegister({
      path: '/icode/session.export',
      kind: 'exact',
      auth: 'required',
      handler: createExportHandler({ ctx, worker, getTurnBridge }),
    }), 'dsh-icode: download')
  })
}

function mountLlmAdapter(ctx, { worker, logger, setLlmAdapter }) {
  mountOptional(ctx, ['llm'], scope => {
    const llm = scope.llm ?? scope.get?.('llm')
    if (typeof llm?.registerAdapter !== 'function') return
    const adapter = new IcodeLlmAdapter(worker, {
      logger: scope.logger ?? logger,
      attachments: scope.get?.('attachments') ?? ctx.get?.('attachments') ?? null,
    })
    setLlmAdapter(adapter)
    const unregister = llm.registerAdapter(['icode'], adapter)
    if (typeof scope.effect === 'function') {
      scope.effect(() => () => {
        setLlmAdapter(null, adapter)
        try { unregister?.() } catch {}
      }, 'dsh-icode: llm adapter')
    }
    void adapter.refresh(scope).catch(error => {
      (scope.logger ?? logger)?.warn?.(
        '[dsh-icode] Initial iCode model catalog refresh failed: ' + (error?.message || String(error)),
      )
    })
  })
}

function mountTurnBridge(ctx, { worker, config, safeMode, logger, dshLlmProxy, getLlmAdapter, getBroadcastSse, setTurnBridge }) {
  mountOptional(ctx, ['llm', 'agents'], scope => {
    const bridge = new IcodeTurnBridge(scope, worker, {
      getToolsConfig: () => config.tools,
      getDefaultIcodeModel: () => getLlmAdapter()?.defaultModelId?.() ?? '',
      getBroadcastSse,
      dshLlmProxy,
      safeMode,
      logger: scope.logger ?? logger,
      onDispose: () => setTurnBridge(null, bridge),
    })
    setTurnBridge(bridge)
    bridge.install()
  })
}

function createRefreshScheduler(ctx, getLlmAdapter, logger) {
  let timer = null
  const cancel = () => {
    if (timer === null) return
    clearTimeout(timer)
    timer = null
  }
  const refreshAdapter = async (targetCtx = ctx) => {
    cancel()
    const adapter = getLlmAdapter()
    if (!adapter) return
    try {
      await adapter.refresh(targetCtx)
    } catch (error) {
      logger.warn?.('[dsh-icode] Failed to refresh iCode model catalog: ' + (error?.message || String(error)))
    }
  }
  const scheduleModelRefresh = (targetCtx = ctx) => {
    if (timer !== null) return
    timer = setTimeout(() => {
      timer = null
      void refreshAdapter(targetCtx)
    }, MODEL_REFRESH_DEBOUNCE_MS)
    timer.unref?.()
  }
  return { refreshAdapter, scheduleModelRefresh, cancel }
}

function bindToolsBridgeServices(ctx, toolsBridge) {
  mountOptional(ctx, ['tools'], scope => {
    const svc = scope.tools ?? scope.get?.('tools')
    if (!svc) return
    toolsBridge.registry = svc
    scope.effect?.(() => () => {
      if (toolsBridge.registry === svc) toolsBridge.registry = null
    }, 'dsh-icode: tools registry')
  })
  mountOptional(ctx, ['attachments'], scope => {
    const svc = scope.attachments ?? scope.get?.('attachments')
    if (!svc) return
    toolsBridge.attachments = svc
    scope.effect?.(() => () => {
      if (toolsBridge.attachments === svc) toolsBridge.attachments = null
    }, 'dsh-icode: attachments')
  })
}

export function createNativeToolsView(ctx, getToolsConfig, safeMode = false) {
  const readToolsConfig = () => {
    const cfg = typeof getToolsConfig === 'function' ? getToolsConfig() : getToolsConfig
    return cfg && typeof cfg === 'object' ? cfg : {}
  }
  const readAgentTools = target => {
    if (!target?.ctx) return []
    try {
      if (typeof target.ctx.tools?.getAll === 'function') {
        const list = target.ctx.tools.getAll()
        if (Array.isArray(list) && list.length > 0) return list
      }
    } catch {}
    try {
      const svc = target.ctx.get?.('tools')
      if (typeof svc?.getAll === 'function') {
        const list = svc.getAll()
        if (Array.isArray(list) && list.length > 0) return list
      }
    } catch {}
    return []
  }
  return {
    catalog(context = {}) {
      const toolsCfg = readToolsConfig()
      if (safeMode || toolsCfg.enabled === false) return []
      const agents = ctx?.get?.('agents')
      const sid = typeof context?.sessionId === 'string' ? context.sessionId : ''
      const agent = sid ? agents?.get?.(sid) : (agents?.list?.()?.[0] ?? null)
      let raw = readAgentTools(agent)
      if (raw.length === 0) {
        const list = agents?.list?.()
        if (Array.isArray(list)) {
          for (const candidate of list) {
            if (!candidate || candidate === agent) continue
            raw = readAgentTools(candidate)
            if (raw.length > 0) break
          }
        }
      }
      if (raw.length === 0) {
        try {
          const globalTools = ctx?.get?.('tools')
          if (typeof globalTools?.getAll === 'function') {
            const list = globalTools.getAll()
            if (Array.isArray(list)) raw = list
          }
        } catch {}
      }
      const allow = Array.isArray(toolsCfg.allow) ? new Set(toolsCfg.allow) : null
      const deny = new Set(Array.isArray(toolsCfg.deny) ? toolsCfg.deny : [])
      const out = []
      const seen = new Set()
      for (const tool of raw) {
        if (!tool || typeof tool.name !== 'string' || !tool.name || seen.has(tool.name)) continue
        if (NATIVE_TOOL_NAMES.has(tool.name) || tool.name === FALLBACK_NATIVE_TOOL) continue
        if (deny.has(tool.name)) continue
        if (allow && !allow.has(tool.name)) continue
        seen.add(tool.name)
        out.push({
          name: tool.name,
          description: tool.description ?? '',
          parameters: tool.parameters ?? { type: 'object', properties: {} },
        })
      }
      return out
    },
    status() {
      const toolsCfg = readToolsConfig()
      const allow = Array.isArray(toolsCfg.allow) ? toolsCfg.allow : null
      const deny = Array.isArray(toolsCfg.deny) ? toolsCfg.deny : []
      const enabled = !safeMode && toolsCfg.enabled !== false
      const mode = safeMode
        ? 'safe-mode'
        : (!enabled ? 'disabled' : (allow ? 'explicit-allow' : 'native-open'))
      const problem = safeMode ? safeModeGuidance() : ''
      const summary = safeMode
        ? tr('k1273')
        : !enabled
          ? tr('k1274')
          : allow
            ? tr('k1277') + agentlessAskGuidance()
            : tr('k1278') + agentlessAskGuidance()
      return {
        source: safeMode ? 'DSH_ICODE_SAFE_MODE=1' : 'dsh-icode config.tools',
        mode,
        enabled,
        allow,
        deny,
        problem,
        summary,
      }
    },
  }
}

function createWorkerToolsAdapter(ctx, config, safeMode, logger) {
  const getToolsConfig = () => (config?.tools && typeof config.tools === 'object' ? config.tools : {})
  const nativeToolsView = createNativeToolsView(ctx, getToolsConfig, safeMode)
  const toolOptions = safeMode ? { ...config.tools, enabled: false, safeMode: true } : config.tools
  const toolsBridge = new DshTools(ctx.get?.('tools'), toolOptions, ctx.get?.('attachments'), logger)
  if (safeMode) toolsBridge.note(safeModeGuidance())
  bindToolsBridgeServices(ctx, toolsBridge)
  return {
    catalog: context => {
      if (toolsBridge.hostRuntime?.available?.(context)) {
        return nativeToolsView.catalog(context)
      }
      return nativeToolsView.catalog(context).filter(tool => {
        const def = safeCall(() => toolsBridge.registry?.get?.(tool.name))
        if (!def || def.host === 'bound') return false
        return toolsBridge.allowed(def, context)
      })
    },
    status: () => {
      const viewStatus = nativeToolsView.status()
      if (toolsBridge.hostRuntime) return viewStatus
      const bridgeStatus = toolsBridge.status()
      const problem = viewStatus.problem || bridgeStatus.problem || ''
      return {
        ...bridgeStatus,
        ...viewStatus,
        problem,
        summary: viewStatus.problem
          ? viewStatus.summary
          : (bridgeStatus.problem ? bridgeStatus.summary : viewStatus.summary),
      }
    },
    execute: (toolName, args, signal, context) => toolsBridge.execute(toolName, args, signal, context),
  }
}

function mountCommands(ctx, { worker, isIcodeSession, getTurnBridge, refreshAdapter, restartWorker }) {
  mountOptional(ctx, ['commands'], scope => {
    const requireBridge = () => {
      const bridge = getTurnBridge()
      if (!bridge) throw new Error('iCode turn bridge is not active.')
      return bridge
    }
    const dispose = registerIcodeCommands(scope, worker, {
      isIcodeSession,
      getSessionMeta: sessionId => getTurnBridge()?.getSessionMeta?.(sessionId),
      refreshModels: () => refreshAdapter(scope),
      switchEngine: (sessionId, engine, options) => requireBridge().switchEngine(sessionId, engine, options),
      setDefaultEngine: engine => requireBridge().setDefaultEngine(engine),
      getContextStatus: (sessionId, agent) => getTurnBridge()?.getContextStatus?.(sessionId, agent) ?? null,
      resolveEffectiveMode: agent => getTurnBridge()?.resolveEffectiveIcodeMode?.(agent),
      syncIcodeModeToDsh: (sessionId, mode) => getTurnBridge()?.syncIcodeModeToDsh?.(sessionId, mode),
      restartWorker: signal => restartWorker(signal),
    })
    scope.effect?.(() => () => dispose?.(), 'dsh-icode: commands')
  })
}

export function apply(ctx, rawConfig = {}) {
  const config = normalizedConfig(rawConfig)
  const safeMode = process.env.DSH_ICODE_SAFE_MODE === '1'
  const logger = ctx.logger ?? console
  if (safeMode) logger.warn?.('[dsh-icode] ' + tr('k1749'))

  const worker = new Worker(createWorkerToolsAdapter(ctx, config, safeMode, logger), logger)
  const dshLlmProxy = new DshLlmProxy(ctx, { logger })
  let llmAdapter = null
  let turnBridge = null
  let broadcastSseFn = null
  let activeSseHub = null

  const getTurnBridge = () => turnBridge
  const getLlmAdapter = () => llmAdapter
  const getBroadcastSse = () => broadcastSseFn
  const broadcastSse = (event, payload) => {
    if (typeof broadcastSseFn === 'function') broadcastSseFn(event, payload)
  }
  const isIcodeSession = agent => Boolean(
    agent && (typeof turnBridge?.isIcodeAgent === 'function' ? turnBridge.isIcodeAgent(agent) : isIcodeSessionAgent(ctx, agent)),
  )

  const { refreshAdapter, scheduleModelRefresh, cancel: cancelRefresh } = createRefreshScheduler(ctx, getLlmAdapter, logger)

  const restartWorker = async signal => {
    if (turnBridge?.activeTurns?.size > 0) throw new Error(tr('k1748'))
    const sseHub = activeSseHub
    sseHub?.prepareRestart?.()
    try {
      await worker.restart()
      sseHub?.finishRestart?.()
      if (turnBridge) {
        turnBridge.resetHydration()
        await turnBridge.ensureHydrated()
      }
      await refreshAdapter(ctx)
      const info = await worker.call('backend/info', { refresh: true }, signal)
      const sandbox = info?.sandbox || null
      broadcastSse('icode/bridge-state', { restarted: true, sandbox })
      return { restarted: true, sandbox, version: info?.version || '' }
    } catch (error) {
      sseHub?.finishRestart?.(error)
      throw error
    }
  }

  const offWorkerCallSuccess = worker.onCallSuccess((method, args, result) => {
    syncModelFromWorkerResult(turnBridge, method, args, result)
  })
  ctx.effect?.(() => () => offWorkerCallSuccess(), 'dsh-icode: worker call sync')
  ctx.effect?.(() => () => dshLlmProxy.dispose(), 'dsh-icode: llm proxy')
  ctx.effect?.(() => async () => { cancelRefresh(); await worker.close() }, 'dsh-icode: worker')

  mountLlmAdapter(ctx, {
    worker, logger,
    setLlmAdapter: (next, expected) => { if (expected === undefined || llmAdapter === expected) llmAdapter = next },
  })
  mountTurnBridge(ctx, {
    worker, config, safeMode, logger, dshLlmProxy, getLlmAdapter, getBroadcastSse,
    setTurnBridge: (next, expected) => { if (expected === undefined || turnBridge === expected) turnBridge = next },
  })
  mountCommands(ctx, { worker, isIcodeSession, getTurnBridge, refreshAdapter, restartWorker })
  mountWebRoutes(ctx, {
    worker, safeMode, logger, isIcodeSession, getTurnBridge, getLlmAdapter,
    refreshAdapter, scheduleModelRefresh, restartWorker,
    setBroadcastSse: (next, expected) => { if (expected === undefined || broadcastSseFn === expected) broadcastSseFn = next },
    setSseHub: (next, expected) => { if (expected === undefined || activeSseHub === expected) activeSseHub = next },
  })
}
