import {test} from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {runtime,until} from './runtime.js'

async function setup(t,timeout=0){
  const rt=await runtime(t,{setup:fx=>{fx.env.CHRYS_APPROVAL_TIMEOUT_SECONDS=String(timeout)}})
  const {call,fx}=rt
  const {sessionId:id}=await call('session/create',{cwd:fx.cwd})
  const req=(method,args)=>rt.session(id,method,args)
  const path=join(fx.cwd,'example.txt')
  fx.model.actions=[{trigger:'sample-action',name:'write_file',args:{path:'example.txt',content:'unit-128',overwrite:true}}]
  const enable=async value=>call('config/saveSettings',{sessionId:id,confirm:true,
    revision:(await call('config/settings',{sessionId:id})).revision,
    updates:{'ui.approval.defer_while_judging':value}})
  return {rt,id,req,path,enable}
}

test('a native default is only adopted for new Web chats with explicit confirmation',async t=>{
  const {rt,id,req}=await setup(t)
  const defaults=(data={})=>rt.call('icode/defaultApproval',data)
  const configure=async mode=>rt.call('config/saveSettings',{sessionId:id,confirm:true,
    updates:{'approval.default_mode':mode},revision:(await rt.call('config/settings',{sessionId:id})).revision})
  await rt.chat(id,'first chat')
  await configure('auto')
  assert.deepEqual(await defaults(),{configured:'auto',newChat:'manual'})
  await assert.rejects(defaults({mode:'auto'}))
  await assert.rejects(defaults({mode:'bypass',confirm:true}))
  await defaults({mode:'auto',confirm:true})
  const {sessionId:second}=await rt.call('session/create',{cwd:rt.fx.cwd})
  assert.equal((await rt.session(second,'monitor')).mode,'auto')
  assert.equal((await req('monitor')).mode,'manual')
  await configure('bypass')
  assert.equal((await defaults()).newChat,'manual')
  await rt.open()
  assert.equal((await defaults()).newChat,'manual')
})

test('native automatic review defers until flagged and silently completes approved actions',async t=>{
  const {rt,id,req,path}=await setup(t)
  rt.fx.model.judge={approved:false,reason:'needs human confirmation'}
  await req('approval',{mode:'auto'})
  await rt.prompt(id,'sample-action')
  const flagged=await rt.take(f=>f.event==='approval/request','judge required confirmation')
  assert.match(flagged.request.reason,/needs human confirmation/)
  const [detail]=await req('requests')
  assert.equal(detail.judging,false)
  assert.equal(detail.review.reason,'needs human confirmation')
  assert.ok(!existsSync(path))
  await req('respond',{key:detail.key,approve:false})
  await rt.done(id)
  assert.ok(!existsSync(path))
  rt.fx.model.judge.approved=true
  await rt.chat(id,'sample-action again')
  assert.equal(readFileSync(path,'utf8'),'unit-128')
  assert.deepEqual(await req('requests'),[])
  assert.equal(rt.frames.filter(f=>f.event==='approval/request').length,0)
  const events=(await req('monitor')).events
  assert.deepEqual(events.filter(e=>e.kind==='ApprovalReviewed').map(e=>e.approved),[false,true])
})

test('show while judging allows a human to decline before an automatic verdict',async t=>{
  const {rt,id,req,path,enable}=await setup(t)
  await rt.chat(id,'start')
  await enable(false)
  await req('approval',{mode:'auto'})
  rt.fx.model.judge={approved:true,reason:'test allow',wait:800}
  await rt.prompt(id,'sample-action')
  const decision=await rt.take(f=>f.event==='approval/request','pending review')
  assert.equal((await req('requests'))[0].judging,true)
  await rt.answer(decision.eventId,'rejected')
  await rt.done(id)
  assert.deepEqual(await req('requests'),[])
  assert.ok(!existsSync(path))
  await req('approval',{mode:'bypass'})
  await rt.chat(id,'sample-action granted')
  assert.equal(readFileSync(path,'utf8'),'unit-128')
})

test('native human approval timeout closes the DSH card, does not run the write or accept a late answer',async t=>{
  const {rt,id,req,path}=await setup(t,1)
  await rt.prompt(id,'sample-action')
  const pending=await rt.take(f=>f.event==='approval/request','manual approval')
  await until(()=>rt.frames.find(f=>f.type==='cancel'&&f.eventId===pending.eventId),'approval dismissed',5500)
  await rt.done(id)
  assert.ok(!existsSync(path))
  assert.deepEqual(await req('requests'),[])
  await assert.rejects(req('respond',{key:pending.eventId,approve:true}),/过期/)
  assert.match(JSON.stringify(rt.fx.model.calls.at(-1).messages),/timed out|timeout/i)
})
