import {randomUUID} from 'node:crypto'
import {appendFileSync} from 'node:fs'

// DSH tools may only run outside a DSH Agent when their definition declares an
// independent host. Names are never used to *grant* safety. Round-3 evidence
// against real DSH 0.4.0-rc.2 showed that the metadata is not sufficient on its
// own: the shared Team-board tools (team_task_*) are declared `independent`
// because they work without an Agent, yet they mutate shared state. Default
// exposure therefore requires BOTH independent metadata AND that the tool is
// not in the known DSH shared/session-state families below. Explicit
// config.tools.allow remains the only way to opt those tools in; deny always
// wins. Unknown third-party tools that declare `independent` stay eligible.
const SHARED_STATE_PREFIXES = [
  'agent_teams_', 'team_task_', 'session_', 'terminal_', 'user_terminal_',
  'remote_ssh_', 'mover_', 'subagent_', 'job_', 'ops_', 'schedule_', 'mcp__',
  'skill_',
]
// Exact DSH 0.4.0-rc.2 tool names whose state lives in the host, an Agent, a
// session, a workspace, the UI or an approval flow (observed from the real
// Tool.listTools surface; see docs/compat/WAVE1-ICODE.md round 3).
const SHARED_STATE_NAMES = new Set([
  'enter_worktree', 'exit_worktree', 'list_agents', 'wait_agent',
  'list_subagent_models', 'subagent_fork', 'read_image', 'ask_user_question',
  'get_goal', 'create_goal', 'update_goal', 'web_search', 'web_fetch', 'bash',
  'pwsh', 'write', 'edit', 'apply_patch', 'skill', 'present', 'plugin_manager',
  'cordis_inspect', 'sidebar_open', 'read_mcp_resource',
  'list_mcp_resources', 'list_mcp_resource_templates', 'cua_run_code',
  'render_ui', 'validate_dsh_ui', 'write_visual_file',
])

function sharedStateTool(name) {
  return typeof name === 'string' && (SHARED_STATE_NAMES.has(name) || SHARED_STATE_PREFIXES.some(prefix => name.startsWith(prefix)))
}

// Real DSH 0.4.0-rc.2 `serviceAsk` fails closed before approval.request when
// the tool call has no Agent. The bridge intentionally uses standalone
// registry.execute, so explain that boundary instead of making it look like an
// iCode approval or a DSH user rejection.
const AGENTLESS_ASK_GUIDANCE = '无 Agent 时不支持 DSH each-ask：当前 iCode 工具桥为独立调用，DSH 返回 APPROVAL_UNAVAILABLE 并拒绝，工具未执行；请在 DSH 原标签使用需要 each-ask 审批的工具（或改用 DSH 支持的无 each-ask 策略）。'

export class DshTools {
  constructor(registry, options = {}, attachments, logger) {
    this.registry = registry
    this.attachments = attachments
    this.logger = logger
    this.enabled = options.enabled !== false
    this.allow = Array.isArray(options.allow) ? new Set(options.allow) : null
    this.deny = new Set(options.deny || [])
    this.problem = ''
    this.mode = this.allow ? 'explicit-allow' : 'independent-metadata'
    this.askUnavailableNoted = false
  }

  note(message) {
    this.problem = message
    this.logger?.warn?.('[dsh-icode] DSH 工具桥：' + message)
  }

  // Optional evidence trace for real-host probes. Never affects authorization
  // or content: it only appends the observed policy result/attachment route.
  trace(event) {
    const file = process.env.DSH_ICODE_BRIDGE_TRACE
    if (!file) return
    try { appendFileSync(file, JSON.stringify(event) + '\n') } catch { /* evidence logging must not change behavior */ }
  }

  allowed(definition) {
    if (!definition || !this.enabled || this.deny.has(definition.name)) return false
    if (this.allow) return this.allow.has(definition.name)
    return definition.host === 'independent' && !sharedStateTool(definition.name)
  }

  status() {
    return {
      enabled: this.enabled, mode: this.mode, allow: this.allow ? [...this.allow] : null,
      deny: [...this.deny], problem: this.problem,
      approval: {agentless:true, eachAsk:'unsupported-without-agent', code:'APPROVAL_UNAVAILABLE', message:AGENTLESS_ASK_GUIDANCE},
      summary: !this.enabled ? 'DSH 工具桥已关闭（config.tools.enabled=false）'
        : this.problem ? ('DSH 工具桥不可用：' + this.problem + '；iCode 原生功能仍可用')
        : this.allow ? '仅显式 allow 列表可用'
        : '默认仅暴露定义标记为 independent 且不属于已知共享/会话状态族的 DSH 工具（如 team_task_* 默认隐藏）；其他工具需在 config.tools.allow 显式授权；'+AGENTLESS_ASK_GUIDANCE,
    }
  }

  catalog() {
    this.problem = ''
    if (!this.enabled) return []
    let all
    try { all = this.registry.getAll() } catch (e) {
      this.note((e?.message || String(e)).slice(0, 300))
      return []
    }
    return all.filter(definition => this.allowed(definition))
      .map(({name, description, parameters}) => ({name, description, parameters}))
  }

  async execute(name, args, signal) {
    signal.throwIfAborted()
    let definition
    try { definition = this.registry.get(name) } catch (e) {
      throw new Error('DSH 工具服务不可用：' + (e?.message || String(e)).slice(0, 300))
    }
    if (!this.allowed(definition)) throw new Error('DSH 工具不可用或未授权')
    this.trace({phase:'execute-start', name, args})
    const calls = [{ type:'tool-call', id:randomUUID(), name, arguments: JSON.stringify(args) }]
    const { results } = await this.registry.execute({calls, signal})
    const {result} = results[0]
    this.trace({phase:'execute-result', name, isError:result.isError,
      error:result.error ? {message:result.error.message, code:result.error.info?.code, reason:result.error.info?.reason} : null,
      content:result.content.map(part=>({type:part.type, text:part.type==='text'?part.text.slice(0,240):undefined,
        ref:part.attachment ? {name:part.attachment.name, bytes:part.attachment.bytes, offloaded:part.offloaded===true} : undefined}))})
    // Only the post-policy model-visible projection crosses this boundary.
    const text = result.content.filter(x => x.type === 'text').map(x => x.text).join('\n')
    if (result.isError) {
      const detail = result.error?.info?.reason || result.error?.message || result.error?.info?.code
      if (result.error?.info?.code === 'APPROVAL_UNAVAILABLE') {
        if (!this.askUnavailableNoted) {
          this.askUnavailableNoted = true
          this.logger?.warn?.('[dsh-icode] DSH 工具桥：' + AGENTLESS_ASK_GUIDANCE)
        }
        const original = text || result.error?.message || result.error?.info?.reason || ''
        this.trace({phase:'agentless-ask', name, code:'APPROVAL_UNAVAILABLE', guidance:AGENTLESS_ASK_GUIDANCE, original})
        throw new Error(AGENTLESS_ASK_GUIDANCE + (original ? '（DSH 原错误：' + original + '）' : ''))
      }
      throw new Error(text || detail || 'DSH tool failed')
    }
    const content=[]
    let remaining=16*1024*1024
    for(const part of result.content){
      if(part.type==='text'){content.push({type:'text',text:part.text});continue}
      if(!['image','file'].includes(part.type))continue
      if(!this.attachments) throw new Error('DSH 附件服务不可用，无法回传 '+part.type+' 内容；请启用 attachments 后重试')
      if(!part.attachment) throw new Error('DSH '+part.type+' 内容缺少附件引用，拒绝把丢失字节当成功')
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
          if(remaining<0)throw new Error('DSH 文件超过传输上限')
          chunks.push(chunk)
        }
        this.trace({phase:'attachment', method:'readFileStream', bytes:chunks.reduce((n,c)=>n+c.byteLength,0), name:ref.name})
        content.push({type:'file',name:ref.name,data:Buffer.concat(chunks).toString('base64')})
      }else{
        if(isImage&&part.offloaded||!isImage&&path) this.trace({phase:'attachment', method:'offloaded-summary', type:part.type, bytes:ref.bytes, name:ref.name, hasPath:!!path})
        content.push({type:'text',text:summary})
      }
    }
    if(content.some(p=>p.type!=='text'))return {content}
    return content.map(p=>p.text).join('\n') || 'Tool completed without text output.'
  }
}
