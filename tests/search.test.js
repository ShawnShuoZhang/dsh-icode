import {test} from 'node:test'
import assert from 'node:assert/strict'
import {runtime,until} from './runtime.js'

async function search(rt,query,options={}){
  const frames=[]
  await new Promise((resolve,reject)=>rt.worker.open('session/searchStream',{request:{query,...options}},
    {send:f=>frames.push(f),fail:reject,end:resolve}))
  const end=frames.pop()
  assert.equal(end.type,'done')
  assert.equal(end.available,true)
  assert.equal(end.complete,true)
  return {end,items:frames.flatMap(f=>f.items),batches:frames.length}
}

test('full-text hits on saved prompts, answers and tools leave unopened chats cached',async t=>{
  const rt=await runtime(t)
  const {sessionId:id}=await rt.call('session/create',{cwd:rt.fx.cwd})
  await rt.chat(id,'TEST-917')
  await rt.chat(id,'🧩 提示[路径] '+'xy'.repeat(120)+'节点 UTF8+test.')
  await rt.chat(id,'remember-me')
  await rt.session(id,'rename',{title:'alpha 语音'})
  const {sessionId:other}=await rt.call('session/create',{cwd:rt.fx.cwd})
  await rt.prompt(other,'question-test')
  const event=await rt.take(f=>f.event==='user-questions/request','question')
  await rt.answer(event.eventId,{answers:[{id:'0',selected:['Amber']}]})
  await rt.done(other)
  const check=async(q,field,value,sid=id)=>{
    const {items}=await search(rt,q)
    assert.equal(items.length,1,q)
    assert.equal(items[0].sessionId,sid)
    const {snippet,highlights}=items[0]
    assert.equal(items[0].field,field)
    assert.equal(snippet.slice(highlights[0].start,highlights[0].end),value)
  }
  for(const step of ['live','replay']){
    if(step==='replay')await rt.open()
    await check(' alpha ','title','alpha')
    await check('[路径]','prompt','[路径]')
    await check('utf8+test.','prompt','UTF8+test.')
    await check('recalled-917','response','RECALLED-917')
    await check('ask_user','tool-call','ask_user',other)
    await check('User response: Amber','tool-result','User response: Amber',other)
    assert.deepEqual((await search(rt,'recalled',{seen:[id]})).items,[])
    assert.deepEqual((await search(rt,'iCode tools for system prompts')).items,[])
  }
  assert.ok((await rt.call('session/list')).items.every(v=>v.projections.kind==='cached'))
  await rt.call('workspace/archiveSession',{sessionId:id})
  assert.deepEqual((await search(rt,'recalled')).items,[])
  assert.equal((await search(rt,'recalled',{archived:'only'})).items[0].sessionId,id)
  assert.equal((await search(rt,'recalled',{archived:'include'})).items[0].sessionId,id)
  await assert.rejects(search(rt,' '))
})

test('native compression shows original messages on demand and leaves the active context compressed',async t=>{
  const rt=await runtime(t)
  const {sessionId:id}=await rt.call('session/create',{cwd:rt.fx.cwd})
  const req=(method,args)=>rt.session(id,method,args)
  rt.fx.model.actions=[{trigger:'fold-activate-73',name:'compress_context',
    args:{marker_id:'turn_1',summary:'retained summary tag 071'}}]
  await rt.chat(id,'earlier prompt 918')
  await rt.chat(id,'fold-activate-73')
  assert.ok((await req('monitor')).events.some(e=>e.kind==='ContextCompressed'))
  await rt.chat(id,'after compression')
  assert.doesNotMatch(JSON.stringify(rt.fx.model.calls.at(-1).messages),/earlier prompt 918/)
  const [block]=await req('folds')
  assert.match(block.summary,/retained summary tag 071/)
  assert.deepEqual(block.range,[1,1])
  await rt.open()
  assert.equal((await search(rt,'earlier prompt 918')).items[0].sessionId,id)
  assert.equal((await req('monitor')).stats.turns,3)
  assert.doesNotMatch((await req('copy',{args:'all'})).text,/earlier prompt 918/)
  assert.equal((await search(rt,'earlier prompt 918')).items[0].field,'prompt')
  await assert.rejects(req('folds',{id:'stale',index:block.index}))
  const page=await req('folds',{id:block.id,index:block.index})
  assert.deepEqual(page.rows.map(r=>r.text),['earlier prompt 918','iCode OK'])
  assert.equal(page.next,null)
  await rt.chat(id,'after reload')
  assert.equal((await req('monitor')).stats.turns,4)
  const sent=JSON.stringify(rt.fx.model.calls.at(-1).messages)
  assert.doesNotMatch(sent,/earlier prompt 918/)
  assert.match(sent,/retained summary tag 071/)
})

test('stopping a turn retains the editable pending queue, resuming drains once',async t=>{
  const rt=await runtime(t)
  const {sessionId:id}=await rt.call('session/create',{cwd:rt.fx.cwd})
  const req=(method,args)=>rt.session(id,method,args)
  await rt.prompt(id,'long-response')
  await until(()=>rt.fx.model.calls.length,'started')
  await rt.prompt(id,'queue-draft')
  await rt.prompt(id,'queue-remove')
  await req('cancel')
  await rt.done(id)
  assert.equal(rt.fx.model.calls.length,1)
  const queued=async()=>(await req('projections')).values.inbox['next-turn']
  const [first,other]=await queued()
  assert.equal(first.content[0].text,'queue-draft')
  await req('updateQueue',{itemId:first.id,action:{kind:'edit',content:[{type:'text',text:'edited-idle'}]}})
  await req('updateQueue',{itemId:other.id,action:{kind:'remove'}})
  await Promise.all([req('resumeQueue'),req('resumeQueue')])
  await rt.done(id)
  assert.deepEqual(await queued(),[])
  const record=JSON.stringify(rt.fx.model.calls.at(-1).messages)
  assert.match(record,/edited-idle/)
  assert.doesNotMatch(record,/queue-draft|queue-remove/)
  assert.equal(rt.fx.model.calls.length,2)
})

test('search paginates, skips seen sessions and supports cancellation',async t=>{
  const rt=await runtime(t)
  const {sessionId:id}=await rt.call('session/create',{cwd:rt.fx.cwd})
  await rt.chat(id,'many-search-key')
  for(let n=0;n<21;n++)await rt.session(id,'fork')
  const first=await search(rt,'many-search-key')
  assert.equal(first.items.length,20)
  assert.ok(first.end.hasMore)
  assert.ok(first.batches>=3)
  const seen=first.items.map(item=>item.sessionId)
  const next=await search(rt,'many-search-key',{expanded:true,continuation:true,seen})
  assert.equal(next.items.length,2)
  assert.ok(!next.end.hasMore)
  assert.ok(next.items.every(hit=>!seen.includes(hit.sessionId)))
  let count=0
  const cancel=rt.worker.open('session/searchStream',{request:{query:'many-search-key'}},
    {send:()=>{count++;cancel()},fail:assert.fail,end:()=>assert.fail('cancelled')})
  await until(()=>count,'initial hit')
  await rt.call('session/list')
  assert.equal(count,1)
  assert.equal(rt.worker.streams.size,1)
})
