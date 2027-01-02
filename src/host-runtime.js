// Real DSH Host execution context for iCode's DSH tools.
//
// The iCode bridge used to call ctx.tools.execute() without an Agent. Many
// DSH tools legitimately need exec.agent (session tree, team board, goals,
// timeline, sidebar, questions), so they failed even though their schemas
// were registered. Create one idle DSH Agent per iCode session and dispatch
// the same raw tool call through the real host tool pipeline with that Agent.
// iCode remains the model/conversation owner; this shadow Agent only supplies
// the DSH host's session/agent scope and native tool runtime.
import {randomUUID} from 'node:crypto'
import {appendFileSync, chmodSync, lstatSync, realpathSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, sep} from 'node:path'

function safeDebugLogPath() {
  try {
    const tempRoot = realpathSync.native(tmpdir())
    const target = join(tempRoot, 'dsh-icode-host-error.log')
    const prefix = tempRoot.endsWith(sep) ? tempRoot : tempRoot + sep
    if (!target.startsWith(prefix)) return ''
    try {
      const info = lstatSync(target)
      if (!info.isFile() || info.isSymbolicLink()) return ''
      if (process.platform !== 'win32') {
        if ((info.mode & 0o077) !== 0) chmodSync(target, 0o600)
        if ((lstatSync(target).mode & 0o077) !== 0) return ''
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') return ''
    }
    return target
  } catch { return '' }
}

class DeclaredToolStep {
  constructor(agent, declarations) {
    this.agent = agent
    this.entries = new Map(declarations.filter(Boolean).map(definition => [definition.name, definition]))
  }
  get declarations() { return [...this.entries.values()] }
  declares(definition) { return !!definition && this.entries.get(definition.name) === definition }
}

export class DshHostRuntime {
  constructor(tools, logger) {
    this.tools = tools
    this.logger = logger
    this.agents = null
    this.defaultModel = null
    this.agentPresets = null
    this.handles = new Map()
    this.creating = new Map()
    this.closed = false
    this.catalogCache = null
    this.catalogPending = null
    this.nonce = randomUUID().slice(0, 8)
  }

  recordError(stage, context, error) {
    // Only persist raw error diagnostics when explicit debug mode is enabled.
    if (process.env.DSH_ICODE_DEBUG !== '1') return
    const target = safeDebugLogPath()
    if (!target) return
    try {
      const payload = {
        time: new Date().toISOString(),
        stage,
        name: context?.name,
        workerSessionId: context?.sessionId,
        cwd: context?.cwd,
        message: String(error?.message || error),
        cause: String(error?.cause?.message || ''),
        stack: String(error?.stack || '').slice(0, 4000),
        causeStack: String(error?.cause?.stack || '').slice(0, 4000),
      }
      appendFileSync(target, JSON.stringify(payload) + '\n', {mode: 0o600})
    } catch {}
  }

  attach(scope) {
    const get = key => scope?.[key] ?? (typeof scope?.get === 'function' ? scope.get(key) : undefined)
    this.tools = this.tools ?? get('tools')
    this.agents = get('agents')
    this.defaultModel = get('agentDefaultModel')
    this.agentPresets = get('agentPresets')
  }

  available(context) {
    return !this.closed && !!this.agents && !!this.tools && typeof context?.sessionId === 'string' && context.sessionId.length > 0
  }

  async createAgent(sessionId, cwd) {
    const selection = this.defaultModel?.currentSelection?.()
    const agentOptions = selection && selection.provider && selection.model
      ? {provider:selection.provider, model:selection.model, ...(selection.reasoningEffort ? {reasoningEffort:selection.reasoningEffort} : {})}
      : undefined
    let agentPreset
    let setup
    if (this.agentPresets && typeof this.agentPresets.resolve === 'function' && typeof this.agentPresets.mount === 'function') {
      const resolved = await this.agentPresets.resolve()
      agentPreset = resolved.id
      setup = async agentCtx => { await this.agentPresets.mount(agentCtx, agentPreset) }
    }
    const handle = await this.agents.create({
      sessionId,
      ...(cwd || agentPreset ? {meta:{...(cwd ? {cwd} : {}), ...(agentPreset ? {agentPreset} : {})}} : {}),
      ...(agentOptions ? {agentOptions} : {}),
      ...(setup ? {setup} : {}),
    })
    if (this.closed) { await handle?.dispose?.().catch?.(() => {}); throw new Error('iCode DSH host runtime is closed') }
    return handle
  }

  async agentFor(sessionId, cwd = '') {
    if (this.closed) throw new Error('iCode DSH host runtime is closed')
    if (!this.agents) throw new Error('DSH host agents service unavailable')
    const normalizedCwd = typeof cwd === 'string' ? cwd : ''
    while (true) {
      const inflight = this.creating.get(sessionId)
      if (inflight) {
        if (!normalizedCwd || inflight.cwd === normalizedCwd) return inflight.promise
        await inflight.promise.catch(() => {})
        if (this.closed) throw new Error('iCode DSH host runtime is closed')
        continue
      }
      const existing = this.handles.get(sessionId)
      if (existing && (!normalizedCwd || existing.cwd === normalizedCwd)) return existing.agent
      if (existing) {
        this.handles.delete(sessionId)
        await existing.handle?.dispose?.().catch?.(() => {})
        if (this.closed) throw new Error('iCode DSH host runtime is closed')
      }
      const entry = {cwd: normalizedCwd, aborted: false, promise: null}
      entry.promise = (async () => {
        // Never reuse the iCode wire session id as the DSH Agent session id:
        // a shadow session left in DSH persistence from an earlier Host process
        // would make agents.create() fail with "session already exists" after a
        // Desktop restart. Keep an internal per-process/instance id instead.
        const shadowSessionId = `icode-shadow-${process.pid}-${this.nonce}-${randomUUID().slice(0, 12)}`
        const handle = await this.createAgent(shadowSessionId, normalizedCwd || undefined)
        if (this.closed || entry.aborted) {
          await handle?.dispose?.().catch?.(() => {})
          throw new Error('iCode DSH host runtime session released')
        }
        this.handles.set(sessionId, {handle, agent:handle.agent, cwd:normalizedCwd, shadowSessionId})
        return handle.agent
      })()
      this.creating.set(sessionId, entry)
      try { return await entry.promise } finally {
        if (this.creating.get(sessionId) === entry) this.creating.delete(sessionId)
      }
    }
  }

  async release(sessionId) {
    if (typeof sessionId !== 'string' || !sessionId) return
    const inflight = this.creating.get(sessionId)
    if (inflight) {
      inflight.aborted = true
      await inflight.promise.catch(() => {})
    }
    const existing = this.handles.get(sessionId)
    if (existing) {
      this.handles.delete(sessionId)
      await existing.handle?.dispose?.().catch?.(() => {})
    }
  }

  async catalog() {
    // Catalog queries may run before the Python tool-call message supplies a
    // cwd. Use one throwaway preset-mounted Agent to read the visible schema
    // set, never the real per-session id (which would block later execution).
    if (!this.tools || !this.agents) return []
    if (this.catalogCache) return this.catalogCache
    if (this.catalogPending) return this.catalogPending
    this.catalogPending = (async () => {
      const sid = `icode-catalog-${process.pid}-${Date.now()}-${randomUUID().slice(0, 6)}`
      let handle
      try {
        handle = await this.createAgent(sid, undefined)
        const all = Array.from(this.tools.getAll(handle.agent) || [])
        if (!this.closed) this.catalogCache = all
        return all
      } finally {
        this.catalogPending = null
        if (handle) await handle.dispose?.().catch?.(() => {})
      }
    })()
    return this.catalogPending
  }

  async definition(name, context) {
    if (!this.tools) return undefined
    const agent = await this.agentFor(context.sessionId, context.cwd)
    return this.tools.get(name, agent)
  }

  async execute(name, args, signal, context) {
    if (!this.tools) throw new Error('DSH host tools service unavailable')
    const agent = await this.agentFor(context.sessionId, context.cwd)
    // Real DSH agent-loop captures ToolStep from the same agent-scoped root
    // and passes it to tools.execute inside agents.withInitiator(agent, ...).
    // Profile guards (dsh-ops official-tool hiding / dynamic publication)
    // require toolStep, and DSH subsystems (web search/API, goal authority,
    // plugins) read agents.currentInitiator(). Capture the exact visible
    // definitions for this call's step and run under the shadow Agent's
    // initiator scope.
    const declarations = Array.from(this.tools.getAll(agent) || [])
    const toolStep = new DeclaredToolStep(agent, declarations)
    const calls = [{type:'tool-call', id:context.callId || `icode-${Date.now()}-${randomUUID().slice(0, 8)}`, name, arguments:JSON.stringify(args ?? {})}]
    try {
      const run = () => this.tools.execute({calls, signal, agent, toolStep})
      return await (typeof this.agents?.withInitiator === 'function' ? this.agents.withInitiator(agent, run) : run())
    } catch (error) {
      this.recordError('tools.execute', {...context, name}, error)
      const detail = [error?.message, error?.cause?.message].filter(Boolean).join(' | ')
      throw new Error('DSH host pipeline failed: ' + detail)
    }
  }

  async dispose() {
    this.closed = true
    const inflight = []
    for (const entry of this.creating.values()) {
      entry.aborted = true
      inflight.push(entry.promise)
    }
    if (this.catalogPending) inflight.push(this.catalogPending)
    if (inflight.length) await Promise.allSettled(inflight)
    const handles = [...this.handles.values()]
    this.handles.clear()
    this.creating.clear()
    this.catalogCache = null
    await Promise.allSettled(handles.map(({handle}) => handle?.dispose?.()))
  }
}
