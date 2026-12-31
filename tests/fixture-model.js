// Loopback-only chat-completions fixture. Distinct model IDs make routing
// mistakes visible without credentials or an external model call.
import { createServer } from 'node:http'
import {randomUUID} from 'node:crypto'
export async function fixtureModel() {
  const calls = []
  const server = createServer(async (req, res) => {
    if(req.method==='GET'){
      res.writeHead(200,{'Content-Type':'application/json'})
      res.end(JSON.stringify({data:[{id:'ic-test',object:'model'},{id:'ic-alt',object:'model'}]}))
      return
    }
    const parts = []
    for await (const chunk of req) parts.push(chunk)
    const request = JSON.parse(Buffer.concat(parts))
    calls.push(request)
    const input = request.messages.findLast(m => !String(m.content).startsWith('<system-reminder>'))
    const last = JSON.stringify(input.content)
    const failure = server.failures?.find(f=>f.remaining>0 && input.role==='user' && last.includes(f.trigger))
    if (failure) {
      failure.remaining--
      res.writeHead(failure.status,{'Content-Type':'application/json'})
      res.end(JSON.stringify({error:{type:'fixture_error',message:'Fixture interrupted '+failure.status}}))
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const id = 'chatcmpl-' + randomUUID()
    const send = (delta, finish_reason = null) => res.write('data: ' + JSON.stringify({
      id, object: 'chat.completion.chunk', model: request.model,
      created: Math.floor(Date.now()/1000), choices: [{index:0, delta, finish_reason}],
    }) + '\n\n')
    send({ role:'assistant' })
    const icode = request.model.startsWith('ic-')
    // Native iCode inserts user-role system reminders around the prompt.
    // iCode puts the prompt in the last non-reminder user message. DSH's outer
    // agent can append environment reminders after the prompt, so match a
    // trigger in a user message of the CURRENT turn: only messages after the
    // last assistant output count. Older prompts in conversation history and
    // user-role async sub-agent/tool reminders must not retrigger an action
    // (that would loop delegation or hit iCode's sub-agent concurrency limit).
    const lastAssistant = request.messages.findLastIndex(m => m.role === 'assistant')
    const currentTurnMessages = lastAssistant < 0 ? request.messages : request.messages.slice(lastAssistant + 1)
    const action = server.actions?.find(a =>
      (input.role==='user' && last.includes(a.trigger)) ||
      (request.messages.at(-1)?.role==='user' && currentTurnMessages.some(m =>
        m.role==='user' && JSON.stringify(m.content).includes(a.trigger))))
    if(last.includes('You have just been petted.')&&String(request.messages[0]?.content).includes('petted')){
      if(server.buddyDelay)await new Promise(resolve=>setTimeout(resolve,server.buddyDelay))
      send({content:'伙伴测试回应'})
      send({},'stop')
    }else if(server.judge&&String(request.messages[0]?.content).includes('The review input is JSON.')){
      if(server.judge.wait)await new Promise(resolve=>setTimeout(resolve,server.judge.wait))
      send({content:JSON.stringify({approved:server.judge.approved,reason:server.judge.reason})})
      send({},'stop')
    } else if (server.sample && input.role==='user' && last.includes(server.sample.prompt)) {
      send({content:server.sample.answer})
      send({},'stop')
    } else if (action) {
      send({tool_calls:[{id:'ic-'+randomUUID(),index:0,type:'function',
        function:{name:action.name,arguments:JSON.stringify(action.args)}}]})
      send({},'tool_calls')
    } else if (input.role==='user' && last.includes('question-test')) {
      const questions = [{question:'Select a sample', header:'Sample', options:[{label:'Amber'},{label:'Cyan'}]}]
      send({tool_calls:[{id:'question-'+randomUUID(),index:0,type:'function',
        function:{name:'ask_user',arguments:JSON.stringify({questions})}}]})
      send({},'tool_calls')
    } else if (input.role==='user' && last.includes('tool-test') && !last.includes('Subagent reports.')) {
      // iCode 0.43 async sub-agents report their task back to the parent as a
      // user-role reminder. That report is evidence, not a new parent tool
      // instruction, so only the actual task text may trigger a tool call.
      const name = icode ? 'dsh_test_echo' : 'test_echo'
      send({tool_calls:[{id:'demo-'+randomUUID(),index:0,type:'function',function:{name,arguments:'{"text":"demo"}'}}]})
      send({},'tool_calls')
    } else if (input.role === 'tool') {
      send({content: last.includes('User response: Amber') ? 'ANSWER-OK' : last.match(/DSH-demo-[0-9a-f]{8}/)?.[0] || (server.actions ? 'TOOL-FINISHED' : 'DECLINED')})
      send({},'stop')
    } else if (icode && last.includes('remember-me')) {
      const found = request.messages.slice(0,-1).some(m => m.role === 'user' && JSON.stringify(m.content).includes('TEST-917'))
      send({content: found ? 'RECALLED-917' : 'MISSING'})
      send({},'stop')
    } else if (icode && last.includes('queued-first')) {
      send({content:'RUNNING'})
      await new Promise(resolve=>{
        server.release=resolve
        res.on('close',resolve)
      })
      if(res.destroyed)return
      send({content:' DONE'})
      send({},'stop')
    } else if (icode && last.includes('long-response')) {
      send({content:'RUNNING'})
      return // Kept open until iCode cancels the request.
    } else {
      send({content:icode ? (request.model === 'ic-alt' ? 'ALT ' : 'iCode ') : 'DSH '})
      send({content:'OK'})
      send({},'stop')
    }
    if(icode)res.write('data: '+JSON.stringify({id,object:'chat.completion.chunk',model:request.model,
      created:Math.floor(Date.now()/1000),choices:[],usage:{prompt_tokens:45,completion_tokens:9,total_tokens:54,
        prompt_tokens_details:{cached_tokens:10}}})+'\n\n')
    res.end('data: [DONE]\n\n')
  })
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  server.calls = calls
  return server
}
