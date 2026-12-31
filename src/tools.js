import {randomUUID} from 'node:crypto'

// DSH tools may only run outside a DSH Agent when their definition declares an
// independent host. Names are never used to guess safety: DSH's built-in and
// third-party stateful tools (agent_teams_*, session_search, terminal_*, bash,
// write, cua_run_code, ops_*, remote_ssh_*, skill, ...) stay hidden unless the
// user explicitly opts them in through config.tools.allow.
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
  }

  note(message) {
    this.problem = message
    this.logger?.warn?.('[dsh-icode] DSH 工具桥：' + message)
  }

  allowed(definition) {
    if (!definition || !this.enabled || this.deny.has(definition.name)) return false
    if (this.allow) return this.allow.has(definition.name)
    return definition.host === 'independent'
  }

  status() {
    return {
      enabled: this.enabled, mode: this.mode, allow: this.allow ? [...this.allow] : null,
      deny: [...this.deny], problem: this.problem,
      summary: !this.enabled ? 'DSH 工具桥已关闭（config.tools.enabled=false）'
        : this.problem ? ('DSH 工具桥不可用：' + this.problem + '；iCode 原生功能仍可用')
        : this.allow ? '仅显式 allow 列表可用'
        : '默认仅暴露定义标记为 independent 的 DSH 工具；其他工具需在 config.tools.allow 显式授权',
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
    const calls = [{ type:'tool-call', id:randomUUID(), name, arguments: JSON.stringify(args) }]
    const { results } = await this.registry.execute({calls, signal})
    const {result} = results[0]
    // Only the post-policy model-visible projection crosses this boundary.
    const text = result.content.filter(x => x.type === 'text').map(x => x.text).join('\n')
    if (result.isError) {
      const detail = result.error?.info?.reason || result.error?.message || result.error?.info?.code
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
        remaining-=image.data.byteLength
        content.push({type:'image',name:image.ref.name,mediaType:image.ref.mediaType,
          data:Buffer.from(image.data).toString('base64')})
        continue
      }
      // DSH offloads large images and all files to read-only host references.
      const path=isImage?this.attachments.imageHostPath(ref):this.attachments.fileHostPath(ref)
      const summary=[ref.name||part.type,ref.bytes+' bytes',path].filter(Boolean).join(' · ')
      if(!path&&!isImage&&ref.bytes<=remaining){
        const chunks=[]
        for await(const chunk of this.attachments.readFileStream(ref,signal)){
          remaining-=chunk.byteLength
          if(remaining<0)throw new Error('DSH 文件超过传输上限')
          chunks.push(chunk)
        }
        content.push({type:'file',name:ref.name,data:Buffer.concat(chunks).toString('base64')})
      }else content.push({type:'text',text:summary})
    }
    if(content.some(p=>p.type!=='text'))return {content}
    return content.map(p=>p.text).join('\n') || 'Tool completed without text output.'
  }
}
