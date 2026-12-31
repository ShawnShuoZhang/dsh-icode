import { randomUUID } from 'node:crypto'

// These tools manage the DSH agent graph itself or require a live DSH
// session. No artificial DSH agent is created to stand in for iCode.
const scoped = /^(?:agent_team|team_task|subagent|session_control|session_query|goal|schedule|job|plugin_manager|ask_user_question|update_plan|todo_write|plan_mode|run_code)(?:_|$)/

export class DshTools {
  constructor(registry, options = {}, attachments) {
    this.registry = registry
    this.attachments = attachments
    this.allow = options.allow && new Set(options.allow)
    this.deny = new Set(options.deny || [])
    this.enabled = options.enabled !== false
  }

  allowed(name) {
    return this.enabled && !this.deny.has(name) &&
      (this.allow ? this.allow.has(name) : !scoped.test(name))
  }

  catalog() {
    if (!this.enabled) return []
    return this.registry.getAll()
      .filter(({name}) => this.allowed(name))
      .map(({name, description, parameters}) => ({ name, description, parameters }))
  }

  async execute(name, args, signal) {
    signal.throwIfAborted()
    if (!this.allowed(name) || !this.registry.get(name)) throw new Error('DSH 工具不可用')
    const calls = [{ type:'tool-call', id:randomUUID(), name, arguments: JSON.stringify(args) }]
    const { results } = await this.registry.execute({calls, signal})
    const {result} = results[0]
    // Only the post-policy model-visible projection crosses this boundary.
    const text = result.content.filter(x => x.type === 'text').map(x => x.text).join('\n')
    if (result.isError) throw new Error(text || result.error?.message || 'DSH tool failed')
    const content=[]
    let remaining=16*1024*1024
    for(const part of result.content){
      if(part.type==='text'){content.push({type:'text',text:part.text});continue}
      if(!['image','file'].includes(part.type)||!part.attachment||!this.attachments)continue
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
