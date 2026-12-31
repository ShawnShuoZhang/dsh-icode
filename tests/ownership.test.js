import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {Worker} from '../src/worker.js'
import {runtime,until} from './runtime.js'
import {fixture} from './fixture.js'
import {peer} from './session-peer.js'

test('cooperative terminal handoff requires idle, confirmation, unchanged owner, and a fresh offer',async t=>{
  const rt=await runtime(t)
  const {sessionId:id}=await rt.call('session/create',{cwd:rt.fx.cwd})
  const req=(method,args)=>rt.session(id,method,args)
  assert.equal((await req('access')).state,'draft')
  await rt.chat(id,'TEST-917')
  const info=await req('access')
  assert.equal(info.state,'here')
  await req('release')
  assert.equal((await req('access')).state,'free')
  const receipt=await req('upload',{name:'handoff.txt',data:Buffer.from('preview').toString('base64')})
  const content=[{type:'text',text:'remember-me'},{type:'file',receiptId:receipt.receiptId}]
  const blocked=()=>rt.prompt(id,'',{interactive:true,content})
  let close=await peer(rt.fx,info.id,'busy')
  try{
    const busy=await req('access')
    assert.equal(busy.state,'busy')
    assert.equal(busy.offer,undefined)
    assert.deepEqual(await blocked(),{accepted:false,inUse:true})
    await assert.rejects(req('requestRelease',{confirm:true}),/过期/)
    assert.equal(rt.fx.model.calls.length,1)
  }finally{await close()}
  close=await peer(rt.fx,info.id,'idle')
  let first
  try{
    first=await req('access')
    assert.equal(first.state,'offered')
    assert.ok(first.offer)
    assert.deepEqual(Object.keys(first).sort(),['cwd','id','offer','state','title'])
    await assert.rejects(req('requestRelease',{offer:first.offer}),/确认/)
    assert.deepEqual(await blocked(),{accepted:false,inUse:true})
  }finally{await close()}
  close=await peer(rt.fx,info.id,'idle')
  try{
    const release=offer=>req('requestRelease',{offer,confirm:true})
    await assert.rejects(release(first.offer),/另一端/)
    const next=await req('access')
    assert.notEqual(first.offer,next.offer)
    assert.equal((await release(next.offer)).released,true)
    await assert.rejects(release(next.offer),/过期/)
    assert.equal((await req('access')).state,'free')
    await assert.rejects(req('connect',{id:info.id}),/确认/)
    await req('connect',{id:info.id,confirm:true})
    assert.equal((await req('access')).state,'here')
    assert.equal((await blocked()).accepted,true)
    await rt.done(id)
    assert.equal(rt.fx.model.calls.length,2)
    assert.match(JSON.stringify(rt.fx.model.calls.at(-1).messages),/handoff\.txt/)
    assert.match((await req('copy',{args:'all'})).text,/RECALLED-917/)
  }finally{await close()}
})

test('two independent hosts release and resume the same native session without losing turns',async t=>{
  const {fx,chat,call,prompt,done,session}=await runtime(t)
  const {sessionId}=await call('session/create',{cwd:fx.cwd})
  const req=(method,args={})=>session(sessionId,method,args)
  await chat(sessionId,'TEST-917')
  const id=(await req('monitor')).nativeId
  assert.ok((await call('icode/chats')).find(i=>i.nativeId===id).attached)
  await req('approval',{mode:'auto'})
  assert.equal((await req('release')).released,id)
  // W2/P2-21 product decision: explicit release preserves confirmed mode.
  assert.equal((await req('monitor')).mode,'auto')
  assert.equal((await call('icode/chats')).find(i=>i.nativeId===id).attached,false)
  const second=new Worker({catalog:()=>[]},console)
  try {
    const other=(await second.call('icode/chats',{})).find(i=>i.nativeId===id).id
    const ask=(key,args={})=>second.call('session/'+key,{sessionId:other,...args})
    await ask('prompt',{requestId:randomUUID(),mode:'queue',content:[{type:'text',text:'remember-me from client2'}]})
    await until(async()=>!(await ask('monitor')).running,'second client')
    assert.match((await ask('copy',{args:'all'})).text,/RECALLED-917/)
    await ask('release')
    assert.equal(await chat(sessionId,'client1 back'),'iCode OK')
    const text=(await req('copy',{args:'all'})).text
    assert.match(text,/client2/)
    assert.match(text,/client1 back/)
    assert.equal(text.match(/TEST-917/g).length,1)
    await prompt(sessionId,'long-response')
    await assert.rejects(req('release'),/完成/)
    await req('cancel')
    await done(sessionId)
    await req('release')
  }finally{await second.close()}
})

test('detaching an HTTP waiter leaves accepted writes intact and reclaims its pending slot',async t=>{
  const {worker,fx,call}=await runtime(t)
  const controller=new AbortController()
  const pending=worker.call('session/create',{cwd:fx.cwd},controller.signal)
  controller.abort()
  await assert.rejects(pending,{name:'AbortError'})
  assert.equal(worker.pending.size,0)
  await until(async()=>(await call('session/list')).items.length===1,'pending accepted creation')
  assert.equal(worker.pending.size,0)
})

test('DSH tool selection is per chat and nested sharing expires on release',async t=>{
  let hits=0
  const {fx,chat,call,prompt,done,session,open,take,answer}=await runtime(t,{tools:{
    catalog:()=>['test_echo','other'].map(name=>({name,description:name,parameters:{type:'object',properties:{text:{type:'string'}}}})),
    async execute(name){assert.equal(name,'test_echo');hits++;return 'DSH-demo-7fccb98b'},
  }})
  const {sessionId:id}=await call('session/create',{cwd:fx.cwd})
  const policy=(opts={})=>session(id,'tools',opts)
  const main=['test_echo']
  await assert.rejects(policy({save:true,main,children:main}),/确认/)
  await assert.rejects(policy({save:true,main,children:['other'],confirm:true}))
  await policy({save:true,main,children:main,confirm:true})
  fx.model.actions=[
    {trigger:'delegate-now',name:'sub_agent',args:{action:'start',profile:'general_agent',prompt:'tool-test child'}},
    {trigger:'delegate-only',name:'sub_agent',args:{action:'start',profile:'general_agent',prompt:'query child'}},
  ]
  await prompt(id,'delegate-now')
  const approval=await take(e=>e.event==='approval/request','sub-agent approval')
  assert.equal(hits,0)
  assert.equal(approval.request.toolName,'dsh_test_echo')
  await answer(approval.eventId,'allowed-once')
  await done(id)
  const has=(call,name)=>call.tools.some(t=>t.function.name==='dsh_'+name)
  // Async sub-agent calls are identified by their task prompt. Parent model
  // passes mention the child only inside "Subagent reports." reminders.
  const childCalls=(calls,text)=>calls.filter(c=>c.messages.some(m=>m.role==='user'&&
    JSON.stringify(m.content).includes(text)&&!JSON.stringify(m.content).includes('Subagent reports.')))
  assert.equal(hits,1)
  // Async sub-agents add reminder/report model passes; every pass must carry
  // only the opted-in tool, and approval must have executed exactly once.
  assert.ok(fx.model.calls.length>=4, fx.model.calls.length)
  assert.ok(fx.model.calls.every(c=>has(c,'test_echo')&&!has(c,'other')))
  await session(id,'release')
  assert.deepEqual((await policy()).items.map(i=>[i.main,i.children]),[[true,false],[false,false]])
  await chat(id,'delegate-only')
  const releasedChildren=childCalls(fx.model.calls,'query child')
  assert.ok(releasedChildren.length>=1,'child model calls for released chat')
  assert.ok(releasedChildren.every(c=>!has(c,'test_echo')),'released chat child must lose shared tools')
  const other=(await call('session/create',{cwd:fx.cwd})).sessionId
  const beforeOther=fx.model.calls.length
  await chat(other,'delegate-only')
  const otherChildren=childCalls(fx.model.calls.slice(beforeOther),'query child')
  assert.ok(otherChildren.length>=1,'child model calls for new chat')
  assert.ok(otherChildren.every(c=>!has(c,'test_echo')&&!has(c,'other')),'new chat child starts without shared DSH tools')
  assert.ok(has(fx.model.calls.at(-1),'other'),'new chat parent sees only its own catalog')
  await open()
  assert.deepEqual((await policy()).items.map(i=>i.main),[true,false])
  await policy({save:true,main:[],confirm:true})
  await chat(id,'no-tools')
  assert.ok(!has(fx.model.calls.at(-1),'test_echo'))
})

test('iCode Windows sandbox refusal and explicit warned fallback', {skip:process.platform!=='win32'},async()=>{
  const fx=await fixture(),prev=process.env,cwd=process.cwd()
  try{
    process.chdir(fx.cwd)
    for(const policy of ['refuse','warn']){
      process.env={...fx.env,CHRYS_FILE_SANDBOX:'1',CHRYS_FILE_SANDBOX_ON_UNAVAILABLE:policy}
      const worker=new Worker({catalog:()=>[]},{warn(){},info(){}})
      try{
        const result=worker.call('backend/info',{})
        if(policy==='refuse')await assert.rejects(result,/沙箱.*拒绝启动/)
        else{
          const {sandbox}=await result
          assert.equal(sandbox.state,'inactive')
          assert.ok(sandbox.requested)
          assert.match(sandbox.reasons.join(' '),/win32/)
        }
      }finally{await worker.close()}
    }
  }finally{process.env=prev;process.chdir(cwd);fx.close()}
})
