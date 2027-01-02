import './i18n.js'
const tr=globalThis.__DSH_ICODE_I18N__.t
import {createHash, randomUUID} from 'node:crypto'
import {appendFileSync, chmodSync, lstatSync, realpathSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {basename, dirname, join, resolve, sep} from 'node:path'

// DSH tools may only run outside a DSH Agent when their definition declares an
// independent host. Names are never used to *grant* safety. Round-3 evidence
// against real DSH 0.4.0-rc.2 showed that the metadata is not sufficient on its
// own: the shared Team-board tools (team_task_*) are declared `independent`
// because they work without an Agent, yet they mutate shared state. Metadata
// is self-reported by the tool and therefore cannot grant exposure: the
// default catalog is OPEN for independently runnable DSH/plugin tools.
// Host-UI, agent-orchestration and session/team-state families stay hidden
// because their standalone execution fails or has no renderer in the iCode
// view; explicit allow can still opt them in, deny always wins.
const SHARED_STATE_PREFIXES = [
  'agent_teams_', 'team_task_', 'session_', 'terminal_', 'user_terminal_',
  'subagent_', 'job_', 'ops_', 'schedule_', 'timeline_', 'document_',
]
// Exact DSH 0.4.0-rc.2 tool names whose state lives in the host, an Agent, a
// session, a workspace, the UI or an approval flow (observed from the real
// Tool.listTools surface; see docs/compat/WAVE1-ICODE.md round 3).
const SHARED_STATE_NAMES = new Set([
  'enter_worktree', 'exit_worktree', 'list_agents', 'wait_agent',
  'list_subagent_models', 'subagent_fork', 'send_message', 'interrupt_agent',
  'read_image', 'ask_user_question',
  'get_goal', 'create_goal', 'update_goal', 'web_search', 'web_fetch', 'bash',
  'pwsh', 'write', 'edit', 'apply_patch', 'str_replace_editor', 'read', 'glob',
  'grep', 'todo_write', 'present', 'plugin_manager', 'cordis_inspect',
  'read_mcp_resource',
  'list_mcp_resources', 'list_mcp_resource_templates', 'cua_run_code',
  // workspace-mover's read-only/create tools run without an Agent, but these
  // mutating tools request DSH approval with exec.agent and fail agentless.
  'mover_move_session', 'mover_repair_sessions', 'mover_rename_workspace',
])

function sharedStateTool(name) {
  if (typeof name !== 'string') return false
  // MCP on-demand loaders mutate an Agent's tool scope (exec.agent) and are
  // not callable from this bridge; regular mcp__<server>__<tool> calls are.
  if (/^mcp__.*__load_tools$/.test(name)) return true
  return SHARED_STATE_NAMES.has(name) || SHARED_STATE_PREFIXES.some(prefix => name.startsWith(prefix))
}

// Real DSH 0.4.0-rc.2 `serviceAsk` fails closed before approval.request when
// the tool call has no Agent. The bridge intentionally uses standalone
// registry.execute, so explain that boundary instead of making it look like an
// iCode approval or a DSH user rejection.
// Read at call time: Host requests switch i18n active locale per browser, so a
// module-load-time string would freeze Chinese into English diagnostics.
export const agentlessAskGuidance = () => tr('k1270')
export const safeModeGuidance = () => tr('k1271')
// Errors marked modelVisible carry post-policy DSH tool messages safe for the
// iCode model to read (mapped to chrys ModelVisibleToolError across the bridge).
const modelVisibleError = message => Object.assign(new Error(message), {modelVisible: true})

// Evidence trace privacy (W1-R-07). DSH_ICODE_BRIDGE_TRACE is test-only and
// must point at a regular file created by this process under the canonical OS
// temp directory (mode 0600). Default output is redacted: argument keys/types
// and a digest, result text length/digest, and attachment-name digest. Raw
// arguments/text/errors are only written when the probe explicitly sets
// DSH_ICODE_BRIDGE_TRACE_RAW=1. Production code and CI never set either env.
const digest = value => createHash('sha256').update(String(value ?? '')).digest('hex')
const valueType = value => value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
const traceText = value => ({length: String(value ?? '').length, bytes: Buffer.byteLength(String(value ?? '')), sha256: digest(value)})
const traceName = value => ({length: String(value ?? '').length, sha256: digest(value)})
function traceArgs(args) {
  let serialized
  try { serialized = JSON.stringify(args) ?? '' } catch { serialized = String(args) }
  const objectArgs = args !== null && typeof args === 'object' && !Array.isArray(args)
  const keys = objectArgs ? Object.keys(args) : []
  return {type: valueType(args), keys, types: Object.fromEntries(keys.map(key => [key, valueType(args[key])])),
    bytes: Buffer.byteLength(serialized), sha256: digest(serialized)}
}
// Export the redaction rule so unit tests can assert it without relying on
// environment variables or touching the developer's real trace files.
export function redactTraceEvent(event) {
  if (!event || typeof event !== 'object') return {type: valueType(event), sha256: digest(event)}
  if (event.phase === 'execute-start') return {...event, args: traceArgs(event.args)}
  if (event.phase === 'execute-result') {
    const error = event.error ? {code: event.error.code ?? null, message: traceText(event.error.message),
      reason: traceText(event.error.reason)} : null
    return {...event, error,
      content: Array.isArray(event.content) ? event.content.map(part => {
        const row = {type: part.type}
        if (part.type === 'text') { const text = traceText(part.text); row.textLength = text.length; row.textBytes = text.bytes; row.textSha256 = text.sha256 }
        if (part.ref) row.ref = {bytes: part.ref.bytes, offloaded: part.ref.offloaded, name: traceName(part.ref.name)}
        return row
      }) : []}
  }
  if (event.phase === 'agentless-ask') return {...event, original: traceText(event.original)}
  if (event.phase === 'attachment') {
    const {name, ...rest} = event
    return {...rest, nameLength: String(name ?? '').length, nameSha256: digest(name)}
  }
  return {...event}
}
function safeTraceFile(file) {
  try {
    const tempRoot = realpathSync.native(tmpdir())
    const target = resolve(file)
    const parent = realpathSync.native(dirname(target))
    const canonical = join(parent, basename(target))
    const prefix = tempRoot.endsWith(sep) ? tempRoot : tempRoot + sep
    if (!canonical.startsWith(prefix) || canonical === prefix) return ''
    try {
      const info = lstatSync(canonical)
      if (!info.isFile() || info.isSymbolicLink()) return ''
      if (process.platform !== 'win32') {
        if ((info.mode & 0o077) !== 0) chmodSync(canonical, 0o600)
        if ((lstatSync(canonical).mode & 0o077) !== 0) return ''
      }
    } catch (error) { if (error?.code !== 'ENOENT') return '' }
    return canonical
  } catch { return '' }
}

export class DshTools {
  constructor(registry, options = {}, attachments, logger, hostRuntime = null) {
    this.registry = registry
    this.hostRuntime = hostRuntime
    this.attachments = attachments
    this.logger = logger
    this.safeMode = options.safeMode === true
    this.enabled = !this.safeMode && options.enabled !== false
    this.allow = Array.isArray(options.allow) ? new Set(options.allow) : null
    this.deny = new Set(options.deny || [])
    this.problem = this.safeMode ? safeModeGuidance() : ''
    this.mode = this.safeMode ? 'safe-mode' : !this.enabled ? 'disabled' : this.allow ? 'explicit-allow' : 'default-open'
    this.askUnavailableNoted = false
  }

  note(message) {
    this.problem = message
    this.logger?.warn?.(tr('k1272') + message)
  }

  // Optional evidence trace for real-host probes. Never affects authorization
  // or content: it only appends the observed policy result/attachment route.
  trace(event) {
    const file = process.env.DSH_ICODE_BRIDGE_TRACE
    if (!file) return
    const safe = safeTraceFile(file)
    if (!safe) return
    const output = process.env.DSH_ICODE_BRIDGE_TRACE_RAW === '1' ? event : redactTraceEvent(event)
    try { appendFileSync(safe, JSON.stringify(output) + '\n', {mode: 0o600}) } catch { /* evidence logging must not change behavior */ }
  }

  allowed(definition, context = {}) {
    if (!definition || !this.enabled || this.deny.has(definition.name)) return false
    if (this.allow) return this.allow.has(definition.name)
    // With a real DSH Host Agent, the Agent's own preset/restriction-scoped
    // registry is the authority on which tools exist. Expose that visible set
    // instead of applying iCode name-family guesses; a tool the host exposes
    // still runs through the host's real guards/policy.
    if (this.hostRuntime?.available?.(context)) return true
    // Legacy fallback (no shadow Agent yet): only the standalone-safe subset,
    // because agent-bound/session/UI tools cannot execute without exec.agent.
    if (definition.host === 'bound') return false
    return !sharedStateTool(definition.name)
  }

  status() {
    return {
      enabled: this.enabled, mode: this.safeMode ? 'safe-mode' : this.mode, allow: this.allow ? [...this.allow] : null,
    deny: [...this.deny], problem: this.safeMode ? safeModeGuidance() : this.problem,
      source: this.safeMode ? 'DSH_ICODE_SAFE_MODE=1' : 'dsh-icode config.tools',
    approval: {agentless:true, eachAsk:'unsupported-without-agent', code:'APPROVAL_UNAVAILABLE', message:agentlessAskGuidance()},
      summary: this.safeMode ? tr('k1273')
        : !this.enabled ? tr('k1274')
        : this.problem ? (tr('k1275') + this.problem + tr('k1276'))
    : this.allow ? tr('k1277')+agentlessAskGuidance()
    : tr('k1278')+agentlessAskGuidance(),
    }
  }

  projectCatalog(all, context = {}) {
    return (all || []).filter(definition => this.allowed(definition, context))
      .map(({name, description, parameters}) => ({name, description, parameters}))
  }

  catalog(context = {}) {
    if (this.safeMode) {
      // Safety mode is a runtime decision, not a transient registry problem:
      // catalog() must never erase its explanation from status().
    this.problem = safeModeGuidance()
      return []
    }
    this.problem = ''
    if (!this.enabled) return []
    // The real agent-scoped tool registry is the source of truth: standard
    // DSH tools live in the agent preset, not in the root plugin scope.
    if (this.hostRuntime?.available?.(context)) {
      return this.hostRuntime.catalog(context).then(all => {
        this.problem = ''
        return this.projectCatalog(all, context)
      }).catch(e => {
        this.note((e?.message || String(e)).slice(0, 300))
        return []
      })
    }
    let all
    try { all = this.registry.getAll() } catch (e) {
      this.note((e?.message || String(e)).slice(0, 300))
      return []
    }
    return this.projectCatalog(all, context)
  }

  async execute(name, args, signal, context = {}) {
    signal.throwIfAborted()
    let definition
    try {
      definition = this.hostRuntime?.available?.(context)
        ? (await this.hostRuntime.definition(name, context)) ?? this.registry.get(name)
        : this.registry.get(name)
    } catch (e) {
      throw new Error(tr('k1279') + (e?.message || String(e)).slice(0, 300))
    }
    if (!this.allowed(definition, context)) throw modelVisibleError(tr('k1280'))
    this.trace({phase:'execute-start', name, args})
    const calls = [{ type:'tool-call', id:context.callId || randomUUID(), name, arguments: JSON.stringify(args) }]
    let outcome
    if (this.hostRuntime?.available?.(context)) {
      // Real DSH Host pipeline with the iCode session's shadow Agent. This
      // supplies exec.agent/session, scoped root tools, guards and native
      // presentation metadata without faking an Agentless execution.
      try {
        outcome = await this.hostRuntime.execute(name, args, signal, {...context, callId:calls[0].id})
      } catch (error) {
        this.logger?.warn?.('[dsh-icode] DSH host execute failed for ' + name + ': ' + (error?.message || error))
        throw error
      }
    } else {
      outcome = await this.registry.execute({calls, signal})
    }
    const { results } = outcome
    const {result} = results[0]
    this.trace({phase:'execute-result', name, isError:result.isError,
      error:result.error ? {message:result.error.message, code:result.error.info?.code, reason:result.error.info?.reason} : null,
      content:result.content.map(part=>({type:part.type, text:part.type==='text'?part.text.slice(0,240):undefined,
        ref:part.attachment ? {name:part.attachment.name, bytes:part.attachment.bytes, offloaded:part.offloaded===true} : undefined}))})
    // Only the post-policy model-visible projection and the tool's optional
    // presentation metadata cross this boundary. GenUI projects its repaired
    // spec into `result.meta`; the iCode journal forwards it as the DSH
    // tool/result `data.meta` so the existing DSH GenUI toolview can render
    // the card inside the iCode document.
    const presentationMeta = result.meta !== undefined && result.meta !== null && typeof result.meta === 'object'
      ? result.meta : null
    // Only the post-policy model-visible projection crosses this boundary.
    const text = result.content.filter(x => x.type === 'text').map(x => x.text).join('\n')
    if (result.isError) {
      const errorInfo = result.error?.info
      try { this.hostRuntime?.recordError?.('tool-result', {...context, name}, {message:[text, result.error?.message].filter(Boolean).join(' | '), cause:{message:[errorInfo?.code, errorInfo?.reason].filter(Boolean).join(' | ')}}) } catch {}
      const detail = errorInfo?.reason || result.error?.message || errorInfo?.message || errorInfo?.code
      if (errorInfo?.code === 'APPROVAL_UNAVAILABLE') {
        if (!this.askUnavailableNoted) {
          this.askUnavailableNoted = true
    this.logger?.warn?.(tr('k1272') + agentlessAskGuidance())
        }
        const original = text || result.error?.message || result.error?.info?.reason || ''
    this.trace({phase:'agentless-ask', name, code:'APPROVAL_UNAVAILABLE', guidance:agentlessAskGuidance(), original})
    throw modelVisibleError(agentlessAskGuidance() + (original ? tr('k1281') + original + tr('k0283') : ''))
      }
      const base = text || detail || 'DSH tool failed'
      // Preserve the post-policy model-visible text verbatim when it already
      // carries the error; append any omitted structured reason or error code
      // so the iCode model sees the real DSH failure instead of a generic error.
      const supplementary = text && detail && detail !== text && !text.includes(detail) ? detail : ''
      const combined = supplementary ? base + ' · ' + supplementary : base
      const code = typeof errorInfo?.code === 'string' && errorInfo.code && !combined.includes(errorInfo.code)
        ? errorInfo.code : ''
      throw modelVisibleError(code ? `${combined} (${code})` : combined)
    }
    const content=[]
    let remaining=16*1024*1024
    for(const part of result.content){
      if(part.type==='text'){content.push({type:'text',text:part.text});continue}
      if(!['image','file'].includes(part.type))continue
      if(!this.attachments) throw new Error(tr('k1282')+part.type+tr('k1283'))
      if(!part.attachment) throw new Error('DSH '+part.type+tr('k1284'))
      const ref=part.attachment
      const isImage=part.type==='image'
      if(isImage&&!part.offloaded&&ref.bytes<=remaining){
        const image=await this.attachments.readImage(ref,signal)
        this.trace({phase:'attachment', method:'readImage', bytes:image.data.byteLength, mediaType:image.ref.mediaType, name:image.ref.name})
        remaining-=image.data.byteLength
        content.push({type:'image',name:image.ref.name,mediaType:image.ref.mediaType,
          data:Buffer.from(image.data).toString('base64')})
        continue
      }
      // DSH offloads large images and all files to read-only host references.
      const path=isImage?this.attachments.imageHostPath(ref):this.attachments.fileHostPath(ref)
      this.trace({phase:'attachment', method:isImage?'imageHostPath':'fileHostPath', found:!!path, bytes:ref.bytes, name:ref.name})
      const summary=[ref.name||part.type,ref.bytes+' bytes',path].filter(Boolean).join(' · ')
      if(!path&&!isImage&&ref.bytes<=remaining){
        const chunks=[]
        for await(const chunk of this.attachments.readFileStream(ref,signal)){
          remaining-=chunk.byteLength
          if(remaining<0)throw new Error(tr('k1285'))
          chunks.push(chunk)
        }
        this.trace({phase:'attachment', method:'readFileStream', bytes:chunks.reduce((n,c)=>n+c.byteLength,0), name:ref.name})
        content.push({type:'file',name:ref.name,data:Buffer.concat(chunks).toString('base64')})
      }else{
        if(isImage&&part.offloaded||!isImage&&path) this.trace({phase:'attachment', method:'offloaded-summary', type:part.type, bytes:ref.bytes, name:ref.name, hasPath:!!path})
        content.push({type:'text',text:summary})
      }
    }
    if(content.some(p=>p.type!=='text'))return presentationMeta ? {content, meta:presentationMeta} : {content}
    if(presentationMeta)return {content, meta:presentationMeta}
    return content.map(p=>p.text).join('\n') || 'Tool completed without text output.'
  }
}
