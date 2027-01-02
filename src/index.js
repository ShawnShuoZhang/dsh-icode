import './i18n.js'
const tr = globalThis.__DSH_ICODE_I18N__.t
const i18n = globalThis.__DSH_ICODE_I18N__
import { readFileSync } from 'node:fs'
import { Worker } from './worker.js'
import { Config, normalizedConfig } from './config-schema.js'
import { IcodeLlmAdapter } from './icode-llm-adapter.js'
import { IcodeTurnBridge } from './icode-turn-bridge.js'
import { FALLBACK_NATIVE_TOOL, NATIVE_TOOL_NAMES } from './icode-native-tools.js'
import { registerIcodeCommands } from './icode-commands.js'

export const name = 'dsh-icode'
export { Config }
// All host capabilities (llm, agents, commands, webServer) are acquired
// optionally via ctx.inject so dsh-icode activates cleanly in Web, Desktop,
// headless, and unit-test Cordis environments alike.
export const inject = []

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')
const styles = ['style.css', 'panel.css', 'settings.css']
const scripts = ['i18n.js',
  'icode-bridge-client.js',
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

const failure = message => ({ code: 'gateway/internal', message, details: {} })

// Retained lightweight pure helpers for compatibility with stream contract tests.
export const disabledStream = (endpoint, feature) => Object.assign(
  new Error(tr('t0001', { p0: feature, p1: endpoint })),
  { stubUnavailable: true, code: 'gateway/invocation-unavailable', details: { endpoint } },
)

export const dshOnlyStreamFeature = endpoint =>
  endpoint.startsWith('connectors/') ? tr('k0064')
    : endpoint.startsWith('mcpManager/') ? tr('k0485') : null

const isOwner = peer => peer?.principal?.kind === 'owner' && !peer.signal.aborted
const limit = 24 * 1024 * 1024
const SSE_PING_INTERVAL_MS = 25000

function responseSignal(res, peer) {
  const owner = new AbortController()
  res.once('close', () => owner.abort())
  if (res.destroyed) owner.abort()
  return AbortSignal.any([owner.signal, peer.signal])
}

async function readRpc(req) {
  const parts = []
  let size = 0
  for await (const chunk of req) {
    if ((size += chunk.length) > limit) throw new Error('Message is too large')
    parts.push(chunk)
  }
  const parsed = JSON.parse(Buffer.concat(parts).toString('utf8'))
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Invalid call')
  }
  if (parsed.type !== undefined) {
    if (parsed.type !== 'client-request') throw new Error('Invalid call')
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

function mountOptional(ctx, services, setup) {
  if (typeof ctx.inject === 'function') {
    ctx.inject(services, setup)
    return
  }
  if (services.every(svc => ((typeof ctx.get === 'function' ? ctx.get(svc) : undefined) ?? ctx[svc]) !== undefined)) {
    setup(ctx)
  }
}

function sessionPresetOf(ctx, agent) {
  if (!agent) return null
  const presets = ctx.get?.('agentPresets')
  return (
    presets?.composedPreset?.(agent.ctx) ??
    presets?.presetForSession?.(agent.session) ??
    agent.session?.header?.agentPreset ??
    null
  )
}

function sessionCwdOf(ctx, turnBridge, agent, sessionId) {
  let wdCwd = ''
  if (agent?.session) {
    try { wdCwd = ctx.get?.('workingDirectory')?.get?.(agent.session) || '' } catch {}
  }
  return (
    wdCwd ||
    agent?.session?.header?.cwd ||
    (sessionId ? turnBridge?.getSessionMeta?.(sessionId)?.cwd : '') ||
    ''
  )
}

function enrichSessionArgs(ctx, turnBridge, args) {
  if (!args || typeof args !== 'object') return {}
  const sessionId =
    (typeof args.sessionId === 'string' && args.sessionId) ||
    (typeof args.request?.sessionId === 'string' && args.request.sessionId) ||
    ''
  if (!sessionId) return args
  if (typeof args.cwd === 'string' && args.cwd.length > 0) return args
  const agent = ctx.get?.('agents')?.get?.(sessionId)
  const cwd = sessionCwdOf(ctx, turnBridge, agent, sessionId)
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
      return {
        source: 'dsh-icode config.tools',
        mode: safeMode
          ? 'safe-mode'
          : (toolsCfg.enabled === false ? 'disabled' : (allow ? 'explicit-allow' : 'native-open')),
        enabled: !safeMode && toolsCfg.enabled !== false,
        allow,
        deny,
        problem: false,
      }
    },
  }
}

export function apply(ctx, rawConfig = {}) {
  const config = normalizedConfig(rawConfig)
  const safeMode = process.env.DSH_ICODE_SAFE_MODE === '1'
  const logger = ctx.logger ?? console
  if (safeMode) {
    logger.warn?.('[dsh-icode] ' + tr('k1749'))
  }
  const getToolsConfig = () => (config?.tools && typeof config.tools === 'object' ? config.tools : {})
  const nativeToolsView = createNativeToolsView(ctx, getToolsConfig, safeMode)
  const worker = new Worker(nativeToolsView, logger)

  let llmAdapter = null
  let turnBridge = null
  const activeSseWriters = new Set()

  const broadcastSse = (event, payload) => {
    if (!event || activeSseWriters.size === 0) return
    const frame = {
      type: 'emit',
      event,
      args: payload === undefined ? [] : [payload],
    }
    const chunk = `data: ${JSON.stringify(frame)}\n\n`
    for (const writeRaw of [...activeSseWriters]) {
      try { writeRaw(chunk) } catch {}
    }
  }

  const isIcodeSession = agent => {
    if (!agent) return false
    if (typeof turnBridge?.isIcodeAgent === 'function') {
      return Boolean(turnBridge.isIcodeAgent(agent))
    }
    if (sessionPresetOf(ctx, agent) === 'icode') return true
    if (agent.model?.current?.()?.provider === 'icode') return true
    if (agent.session?.requestHeader?.()?.config?.provider === 'icode') return true
    return false
  }

  const refreshAdapter = async (targetCtx = ctx) => {
    if (!llmAdapter) return
    try {
      await llmAdapter.refresh(targetCtx)
    } catch (error) {
      logger.warn?.('[dsh-icode] Failed to refresh iCode model catalog: ' + (error?.message || String(error)))
    }
  }

  const restartWorker = async signal => {
    if (turnBridge?.activeTurns?.size > 0) {
      throw new Error(tr('k1748'))
    }
    await worker.restart()
    if (turnBridge) {
      turnBridge._hydrated = false
      turnBridge._hydratePromise = null
      await turnBridge.ensureHydrated()
    }
    await refreshAdapter(ctx)
    const info = await worker.call('backend/info', { refresh: true }, signal)
    const sandbox = info?.sandbox || null
    const version = info?.version || ''
    broadcastSse('icode/bridge-state', { restarted: true, sandbox })
    return { restarted: true, sandbox, version }
  }

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => async () => {
      await worker.close()
    }, 'dsh-icode: worker')
  }

  // 1. Register iCode as a native DSH LLM provider adapter.
  mountOptional(ctx, ['llm'], scope => {
    const llm = scope.llm ?? scope.get?.('llm')
    if (typeof llm?.registerAdapter !== 'function') return
    const adapter = new IcodeLlmAdapter(worker, {
      logger: scope.logger ?? logger,
      attachments: scope.get?.('attachments') ?? ctx.get?.('attachments') ?? null,
    })
    llmAdapter = adapter
    const unregister = llm.registerAdapter(['icode'], adapter)
    if (typeof scope.effect === 'function') {
      scope.effect(() => () => {
        if (llmAdapter === adapter) llmAdapter = null
        try { unregister?.() } catch {}
      }, 'dsh-icode: llm adapter')
    }
    void adapter.refresh(scope).catch(error => {
      (scope.logger ?? logger)?.warn?.(
        '[dsh-icode] Initial iCode model catalog refresh failed: ' + (error?.message || String(error)),
      )
    })
  })

  // 2. Install Mode 1 native turn bridge (intercepts DSH llm/stream for iCode agents).
  mountOptional(ctx, ['llm', 'agents'], scope => {
    const bridge = new IcodeTurnBridge(scope, worker, {
      getToolsConfig,
      getDefaultIcodeModel: () => llmAdapter?.defaultModelId?.() ?? '',
      broadcastSse,
      safeMode,
      logger: scope.logger ?? logger,
    })
    turnBridge = bridge
    const dispose = bridge.install()
    if (typeof scope.effect === 'function') {
      scope.effect(() => () => {
        if (turnBridge === bridge) turnBridge = null
        try { dispose?.() } catch {}
      }, 'dsh-icode: turn bridge')
    }
  })

  // 3. Register native DSH slash commands for iCode features.
  mountOptional(ctx, ['commands'], scope => {
    registerIcodeCommands(scope, worker, {
      isIcodeSession,
      getSessionMeta: sessionId => turnBridge?.getSessionMeta?.(sessionId),
      refreshModels: () => refreshAdapter(scope),
      switchEngine: (sessionId, engine, options) => {
        if (!turnBridge) throw new Error('iCode turn bridge is not active.')
        return turnBridge.switchEngine(sessionId, engine, options)
      },
      setDefaultEngine: engine => {
        if (!turnBridge) throw new Error('iCode turn bridge is not active.')
        return turnBridge.setDefaultEngine(engine)
      },
      getContextStatus: (sessionId, agent) => turnBridge?.getContextStatus?.(sessionId, agent) ?? null,
      resolveEffectiveMode: agent => turnBridge?.resolveEffectiveIcodeMode?.(agent),
      syncIcodeModeToDsh: (sessionId, mode) => turnBridge?.syncIcodeModeToDsh?.(sessionId, mode),
      restartWorker: signal => restartWorker(signal),
    })
  })

  // 4. Mount non-hijacking Web assets, JSON RPC endpoint, SSE event stream, and export download.
  mountOptional(ctx, ['webServer'], scope => {
    const webServer = scope.webServer ?? scope.get?.('webServer')
    const warned = new Set()
    const warnRoute = (feature, error) => {
      if (warned.has(feature)) return
      warned.add(feature)
      logger.warn?.('[dsh-icode] ' + feature + tr('k0492') + (error?.message || String(error)) + tr('k0493'))
    }
    const safeRegister = route => {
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
    const registerEffect = (fn, label) => {
      if (typeof scope.effect === 'function') scope.effect(fn, label)
      else fn()
    }

    const activeSseCleanups = new Set()
    registerEffect(() => () => {
      for (const cleanup of [...activeSseCleanups]) cleanup()
      activeSseCleanups.clear()
      activeSseWriters.clear()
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

    // Native iCode JSON RPC bridge (owner-only).
    registerEffect(() => safeRegister({
      path: '/icode/rpc',
      kind: 'exact',
      auth: 'required',
      async handler(req, res, peer) {
        if (!isOwner(peer)) return res.writeHead(403).end()
        if (req.method !== 'POST' || !/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) {
          return res.writeHead(415).end()
        }
        let call
        try {
          call = await readRpc(req)
        } catch {
          return res.writeHead(400).end()
        }
        if (!isOwner(peer)) return res.writeHead(403).end()
        const { rpcId, method } = call
        const rawArgs = call.args
        if (typeof rawArgs?.locale === 'string') i18n.setActive(rawArgs.locale)

        let result
        try {
          const signal = responseSignal(res, peer)
          const args = enrichSessionArgs(ctx, turnBridge, rawArgs)
          let value
          if (method === 'bridge/setEngine') {
            if (!turnBridge) throw new Error('iCode turn bridge is not active.')
            const sessionId = typeof args.sessionId === 'string' ? args.sessionId : ''
            value = await turnBridge.switchEngine(sessionId, args.engine, {
              ...(typeof args.cwd === 'string' && args.cwd ? { cwd: args.cwd } : {}),
              ...(args.setDefault === true ? { setDefault: true } : {}),
            })
          } else if (method === 'bridge/setDefaultEngine') {
            if (!turnBridge) throw new Error('iCode turn bridge is not active.')
            value = await turnBridge.setDefaultEngine(args.engine)
          } else if (method === 'bridge/contextStatus') {
            const sessionId = typeof args.sessionId === 'string' ? args.sessionId : ''
            const agent = sessionId ? ctx.get?.('agents')?.get?.(sessionId) : undefined
            await turnBridge?.ensureHydrated?.()
            if (agent) await turnBridge?.reconcileAgentEngine?.(agent)
            value = turnBridge?.getContextStatus?.(sessionId, agent) ?? {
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
          } else if (method === 'bridge/restartWorker') {
            value = await restartWorker(signal)
          } else if (method === 'bridge/sessionInfo') {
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
              value = {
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
            } else {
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
              value = {
                sessionId: '',
                isIcode: false,
                engine: fallbackDefaultEngine,
                defaultEngine: fallbackDefaultEngine,
                safeMode,
                defaultModel: llmAdapter?.defaultModelId?.() ?? '',
                sessions,
              }
            }
          } else {
            let forwardArgs = args
            const targetSid = typeof args.sessionId === 'string' ? args.sessionId : ''
            const targetAgent = targetSid ? ctx.get?.('agents')?.get?.(targetSid) : undefined
            if (method === 'bridge/state' || method === 'bridge/bind') {
              const extras = {}
              if (forwardArgs.mode === undefined && targetAgent) {
                const effectiveMode = turnBridge?.resolveEffectiveIcodeMode?.(targetAgent)
                if (effectiveMode) extras.mode = effectiveMode
              }
              if (method === 'bridge/bind' && targetAgent) {
                if (forwardArgs.title === undefined) {
                  const dshTitle = turnBridge?.readDshTitle?.(targetAgent)
                  if (dshTitle?.title) {
                    extras.title = dshTitle.title
                    extras.titleCustom = dshTitle.custom
                  }
                }
                if (forwardArgs.model === undefined) {
                  const curModel = targetAgent.model?.current?.()
                  if (curModel?.provider === 'icode' && curModel.model) {
                    extras.model = curModel.model
                  }
                }
              }
              if (Object.keys(extras).length > 0) {
                forwardArgs = { ...forwardArgs, ...extras }
              }
            }
            value = await worker.call(method, forwardArgs, signal)
            if (method === 'bridge/setMode' && targetSid) {
              const appliedMode = value?.mode || forwardArgs.mode
              if (appliedMode) turnBridge?.syncIcodeModeToDsh?.(targetSid, appliedMode)
            } else if (method === 'session/rename' && targetSid && typeof forwardArgs.title === 'string') {
              turnBridge?.syncIcodeTitleToDsh?.(targetSid, forwardArgs.title)
            }
            if (MODEL_MUTATING_METHODS.has(method)) {
              await refreshAdapter(ctx)
            }
          }
          result = { ok: true, value }
        } catch (error) {
          const message = error?.message || String(error)
          const unavailable = /^(?:\u8bf7\u5728 DSH \u6807\u7b7e\u4f7f\u7528|Use this in the DSH tab:\s*)/.exec(message)
          const endpoint =
            unavailable &&
            (/iCode \u6807\u7b7e\u672a\u63d0\u4f9b ([^\uff1b\uff09]+)/.exec(message)?.[1] ||
              /not provided by the iCode tab:\s*([^;]+?)\s*[;)]/.exec(message)?.[1])
          result = {
            ok: false,
            error:
              unavailable && endpoint
                ? { code: 'gateway/invocation-unavailable', message, details: { endpoint } }
                : failure(message),
          }
        }
        if (res.destroyed || !isOwner(peer)) return res.end()
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        res.end(JSON.stringify({ type: 'server-response', rpcId, result }))
      },
    }), 'dsh-icode: rpc')

    // Clean Server-Sent Events stream for live iCode UI events (owner-only).
    registerEffect(() => safeRegister({
      path: '/icode/events',
      kind: 'exact',
      auth: 'required',
      handler(req, res, peer) {
        if (!isOwner(peer)) return res.writeHead(403).end()
        if (req.method !== 'GET') return res.writeHead(405, { Allow: 'GET' }).end()

        const url = new URL(req.url ?? '/icode/events', 'http://localhost')
        const locale = url.searchParams.get('locale') || undefined
        if (locale) i18n.setActive(locale)

        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-store, no-transform, must-revalidate',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        })
        res.flushHeaders?.()

        let closed = false
        let unsubscribe = null
        let resolveDone = () => {}
        const done = new Promise(resolve => {
          resolveDone = resolve
        })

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

        const ping = setInterval(() => {
          writeRaw(': ping\n\n')
        }, SSE_PING_INTERVAL_MS)
        ping.unref?.()

        const cleanup = () => {
          if (closed) return
          closed = true
          clearInterval(ping)
          activeSseCleanups.delete(cleanup)
          activeSseWriters.delete(writeRaw)
          peer.signal.removeEventListener('abort', cleanup)
          res.off('close', cleanup)
          res.off('error', cleanup)
          const closeStream = unsubscribe
          unsubscribe = null
          try { closeStream?.() } catch {}
          if (!res.writableEnded && !res.destroyed) {
            try { res.end() } catch {}
          }
          resolveDone()
        }

        activeSseCleanups.add(cleanup)
        activeSseWriters.add(writeRaw)
        res.once('close', cleanup)
        res.once('error', cleanup)
        peer.signal.addEventListener('abort', cleanup, { once: true })

        writeRaw(': connected\n\n')

        try {
          unsubscribe = worker.open('$events', locale ? { locale } : {}, {
            send(frame) {
              if (closed || !isForwardableSseFrame(frame)) return
              if (frame.type === 'emit' && (frame.event === 'llm/models-updated' || frame.event === 'icode/models-updated')) {
                void refreshAdapter(ctx)
                const forwarded =
                  frame.event === 'llm/models-updated'
                    ? { ...frame, event: 'icode/models-updated' }
                    : frame
                writeRaw(`data: ${JSON.stringify(forwarded)}\n\n`)
                return
              }
              writeRaw(`data: ${JSON.stringify(frame)}\n\n`)
            },
            end() {
              cleanup()
            },
            fail(error) {
              writeRaw(`data: ${JSON.stringify({ type: 'error', message: error?.message || String(error) })}\n\n`)
              cleanup()
            },
          })
        } catch (error) {
          writeRaw(`data: ${JSON.stringify({ type: 'error', message: error?.message || String(error) })}\n\n`)
          cleanup()
        }

        return done
      },
    }), 'dsh-icode: events')

    // Session archive download endpoint (supports both DSH UUIDs and legacy icode-* IDs).
    registerEffect(() => safeRegister({
      path: '/icode/session.export',
      kind: 'exact',
      auth: 'required',
      async handler(req, res, peer) {
        if (!isOwner(peer)) return res.writeHead(403).end()
        if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405, { Allow: 'GET, HEAD' }).end()
        const sessionId = new URL(req.url ?? '/icode/session.export', 'http://localhost').searchParams.get('sessionId')
        if (!sessionId || !/^[a-zA-Z0-9_-]+$/.test(sessionId)) return res.writeHead(400).end()
        try {
          const args = enrichSessionArgs(ctx, turnBridge, { sessionId, zip: true })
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
      },
    }), 'dsh-icode: download')
  })
}
