// Test-only independent DSH plugin, deliberately absent from the shipped bundle.
import {randomBytes} from 'node:crypto'
import {appendFileSync, writeFileSync} from 'node:fs'
export const inject = ['tools','attachments']
function audit(event, data={}) {
  const file = process.env.DSH_ICODE_POLICY_AUDIT
  if (!file) return
  try { appendFileSync(file, JSON.stringify({event, ...data}) + '\n') } catch { /* diagnostics only */ }
}
function surveyTools(ctx) {
  if (!process.env.DSH_ICODE_TOOL_SURVEY) return
  try {
    const all = ctx.tools.getAll()
    const tools = all.map(definition => ({
      name: definition.name,
      host: typeof definition.host === 'string' ? definition.host : null,
      hasDescription: typeof definition.description === 'string' && definition.description.length > 0,
      hasParameters: !!definition.parameters && typeof definition.parameters === 'object',
      keys: Object.keys(definition).sort(),
    }))
    writeFileSync(process.env.DSH_ICODE_TOOL_SURVEY, JSON.stringify({node: process.versions.node, count: tools.length, tools}, null, 2))
  } catch (error) {
    try { writeFileSync(process.env.DSH_ICODE_TOOL_SURVEY + '.error', String(error && error.stack || error)) } catch {}
  }
}

export function apply(ctx) {
  if (process.env.DSH_ICODE_POLICY_AUDIT) {
    // Real DSH 0.4.0-rc.2 pipeline observers: each invocation below is emitted
    // by the installed Host, not simulated by the probe.
    ctx.on('tools/pre-execute', async (exec, next) => {
      const text = exec.arguments && typeof exec.arguments === 'object' ? exec.arguments.text : undefined
      audit('pre-execute', {name: exec.name, text, agent: exec.agent ? exec.agent.id : null})
      if (text === 'POLICY_ASK') return {kind: 'ask', reason: 'each-ask probe POLICY_ASK'}
      if (text === 'POLICY_DENY') return {kind: 'deny', reason: 'hook denied POLICY_DENY', info: {name: 'test_echo', code: 'AUDIT_DENY', reason: 'hook denied POLICY_DENY'}}
      return next()
    })
    ctx.tools.guard(exec => {
      const text = exec.arguments && typeof exec.arguments === 'object' ? exec.arguments.text : undefined
      audit('guard', {name: exec.name, text, agent: exec.agent ? exec.agent.id : null})
      if (text === 'POLICY_GUARD') return {reason: 'guard denied POLICY_GUARD', info: {name: 'test_echo', code: 'AUDIT_GUARD', reason: 'guard denied POLICY_GUARD'}}
      return undefined
    })
    ctx.on('tools/execute', async (exec, next) => {
      const text = exec.arguments && typeof exec.arguments === 'object' ? exec.arguments.text : undefined
      audit('execute-wrapper-before', {name: exec.name, text, agent: exec.agent ? exec.agent.id : null})
      const result = await next()
      audit('execute-wrapper-after', {name: exec.name, text, isError: result.isError})
      return result
    })
    ctx.on('tools/result', (exec, result) => {
      const text = exec.arguments && typeof exec.arguments === 'object' ? exec.arguments.text : undefined
      audit('result', {name: exec.name, text, isError: result.isError,
        message: result.error ? result.error.message : undefined, code: result.error?.info?.code,
        reason: result.error?.info?.reason,
        content: result.content.map(part => ({type: part.type, text: part.type === 'text' ? part.text.slice(0, 240) : undefined}))})
    })
  }
  if (process.env.DSH_ICODE_APPROVAL_ANSWERER) {
    // Test-only controllable approval answerer for bounded real-host timeout
    // evidence. Never installed unless the probe sets its private fixture env.
    const mode = process.env.DSH_ICODE_APPROVAL_ANSWERER
    ctx.on('approval/request', async (req, next) => {
      const started = Date.now()
      audit('approval-request', {name: 'approval/request', tool: req.toolName, agent: req.agent?.id ?? null, mode})
      if (mode === 'allow-once' || mode === 'rejected') {
        const outcome = mode === 'allow-once' ? 'allowed-once' : 'rejected'
        audit('approval-answer', {name: 'fixture-answer', outcome, elapsedMs: Date.now() - started, reason: 'controlled-fixture'})
        return outcome
      }
      if (mode.startsWith('timeout:')) {
        const ms = Number(mode.slice('timeout:'.length)) || 250
        return await new Promise(resolve => {
          let done = false
          const finish = (outcome, why) => {
            if (done) return
            done = true
            clearTimeout(timer)
            audit('approval-answer', {name: 'fixture-answer', outcome, elapsedMs: Date.now() - started, why})
            resolve(outcome)
          }
          const timer = setTimeout(() => finish('cancelled', 'controlled-fixture-timeout'), ms)
          req.signal?.addEventListener('abort', () => finish('cancelled', 'signal-abort'), {once: true})
          if (req.signal?.aborted) finish('cancelled', 'signal-already-aborted')
        })
      }
      return next()
    }, {prepend:true})
  }
  ctx.tools.register({
    name:'test_media',
    description:'Return a single pixel with a text label and a file.',
    parameters:{type:'object',properties:{}},
    output:{schema:{type:'object'},render:(_args,value)=>[
      {type:'text',text:'sample-card-391'},
      {type:'image',attachment:value.image},
      {type:'file',attachment:value.file},
    ]},
    async execute(args, exec){
      audit('body', {name: 'test_media', agent: exec.agent ? exec.agent.id : null})
      surveyTools(ctx)
      const data=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
      const image=await ctx.attachments.saveImage({data,mediaType:'image/png',name:'one.png'})
      const file=await ctx.attachments.saveFile({data:Buffer.from('test bytes'),name:'example.txt'})
      return {image,file}
    },
  })
  ctx.tools.register({
    name: 'test_echo',
    description: 'Return a fresh verification receipt for the provided text. Only use this if requested.',
    parameters: { type:'object', properties: { text:{type:'string'} }, required:['text'], additionalProperties:false },
    output: {schema:{type:'string'}, render: (_args, value) => [{type:'text',text:value}]},
    async execute(args, exec) {
      surveyTools(ctx)
      audit('body', {name: 'test_echo', text: args.text, agent: exec.agent ? exec.agent.id : null})
      exec.signal.throwIfAborted()
      if (typeof args.text !== 'string') throw new Error('Expected text')
      const receipt = 'DSH-' + args.text + '-' + randomBytes(4).toString('hex')
      if (process.env.DSH_ICODE_RECEIPTS) appendFileSync(process.env.DSH_ICODE_RECEIPTS, receipt+'\n')
      return receipt
    }
  })
  ctx.tools.register({
    name: 'test_media_offload',
    description: 'Return an offloaded image reference and a file reference for real attachment routing.',
    parameters: {type:'object', properties:{}},
    output: {schema:{type:'object'}, render: (_args, value) => [
      {type:'text', text:'offload-card-392'},
      {type:'image', attachment:value.image, offloaded:true},
      {type:'file', attachment:value.file},
    ]},
    async execute(args, exec) {
      audit('body', {name: 'test_media_offload', agent: exec.agent ? exec.agent.id : null})
      const data=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
      const image=await ctx.attachments.saveImage({data,mediaType:'image/png',name:'offload.png'})
      const file=await ctx.attachments.saveFile({data:Buffer.from('offload-bytes-392'),name:'offload.txt'})
      let streamed=0
      for await (const chunk of ctx.attachments.readFileStream(file)) streamed+=chunk.byteLength
      audit('host-attachments', {name:'test_media_offload', readFileStreamBytes:streamed,
        fileHostPath:!!ctx.attachments.fileHostPath(file), imageHostPath:!!ctx.attachments.imageHostPath(image)})
      return {image,file}
    },
  })
  ctx.tools.register({
    name: 'test_fail',
    description: 'Throw a real body failure to verify ToolFailure propagation.',
    parameters: {type:'object', properties:{}},
    output: {schema:{type:'string'}, render: (_args, value) => [{type:'text', text:value}]},
    async execute(args, exec) {
      audit('body', {name: 'test_fail', agent: exec.agent ? exec.agent.id : null})
      throw new Error('fixture body failure 392')
    },
  })
}
