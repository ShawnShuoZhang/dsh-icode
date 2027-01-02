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
import {appendFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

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
    try {
      const payload = {time:new Date().toISOString(), stage, name:context.name, workerSessionId:context.sessionId,
        cwd:context.cwd, message:String(error?.message || error), cause:String(error?.cause?.message || ''),
        stack:String(error?.stack || '').slice(0, 4000), causeStack:String(error?.cause?.stack || '').slice(0, 4000)}
      appendFileSync(join(tmpdir(), 'dsh-icode-host-error.log'), JSON.stringify(payload) + '\n')
    } catch {}
  }

  attach(scope) {
    this.agents = scope.agents ?? (typeof scope.get === 'function' ? scope.get('agents') : undefined)
    this.defaultModel = scope.agentDefaultModel ?? (typeof scope.get === 'function' ? scope.get('agentDefaultModel') : undefined)
    this.agentPresets = scope.agentPresets ?? (typeof scope.get === 'function' ? scope.get('agentPresets') : undefined)
  }

  available(context) {
    return !this.closed && !!this.agents && typeof context?.sessionId === 'string' && context.sessionId.length > 0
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
    if (this.closed) { await handle.dispose(); throw new Error('iCode DSH host runtime is closed') }
    return handle
  }

  async agentFor(sessionId, cwd) {
    if (!this.agents) throw new Error('DSH host agents service unavailable')
    const existing = this.handles.get(sessionId)
    if (existing) return existing.agent
    if (this.creating.has(sessionId)) return this.creating.get(sessionId)
    const pending = (async () => {
      // Never reuse the iCode wire session id as the DSH Agent session id:
      // a shadow session left in DSH persistence from an earlier Host process
      // would make agents.create() fail with "session already exists" after a
      // Desktop restart. Keep an internal per-process/instance id instead.
      const shadowSessionId = `icode-shadow-${process.pid}-${this.nonce}-${randomUUID().slice(0, 12)}`
      const handle = await this.createAgent(shadowSessionId, cwd)
      this.handles.set(sessionId, {handle, agent:handle.agent, cwd:cwd || '', shadowSessionId})
      return handle.agent
    })()
    this.creating.set(sessionId, pending)
    try { return await pending } finally { this.creating.delete(sessionId) }
  }

  async catalog() {
    // Catalog queries may run before the Python tool-call message supplies a
    // cwd. Use one throwaway preset-mounted Agent to read the visible schema
    // set, never the real per-session id (which would block later execution).
    if (this.catalogCache) return this.catalogCache
    if (this.catalogPending) return this.catalogPending
    this.catalogPending = (async () => {
      const sid = `icode-catalog-${process.pid}-${Date.now()}`
      let handle
      try {
        handle = await this.createAgent(sid, undefined)
        const all = this.tools.getAll(handle.agent)
        this.catalogCache = Array.isArray(all) ? [...all] : [...all]
        return this.catalogCache
      } finally {
        this.catalogPending = null
        if (handle) await handle.dispose().catch(() => {})
      }
    })()
    return this.catalogPending
  }

  async definition(name, context) {
    const agent = await this.agentFor(context.sessionId, context.cwd)
    return this.tools.get(name, agent)
  }

  async execute(name, args, signal, context) {
    const agent = await this.agentFor(context.sessionId, context.cwd)
    // Real DSH agent-loop captures ToolStep from the same agent-scoped root
    // and passes it to tools.execute inside agents.withInitiator(agent, ...).
    // Profile guards (dsh-ops official-tool hiding / dynamic publication)
    // require toolStep, and DSH subsystems (web search/API, goal authority,
    // plugins) read agents.currentInitiator(). Capture the exact visible
    // definitions for this call's step and run under the shadow Agent's
    // initiator scope.
    const visible = this.tools.getAll(agent)
    const declarations = Array.isArray(visible) ? [...visible] : [...visible]
    const toolStep = new DeclaredToolStep(agent, declarations)
    const calls = [{type:'tool-call', id:context.callId || `icode-${Date.now()}-${Math.random().toString(16).slice(2)}`, name, arguments:JSON.stringify(args ?? {})}]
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
    const handles = [...this.handles.values()]
    this.handles.clear()
    await Promise.allSettled(handles.map(({handle}) => handle?.dispose?.()))
  }
}
