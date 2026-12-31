import {test} from 'node:test'
import assert from 'node:assert/strict'
import {runtime,until} from './runtime.js'
import {execFile} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'
import {fixture} from './fixture.js'

async function pythonChecks(t,name,timeout=30000){
  const fx=await fixture()
  t.after(()=>fx.close())
  const script=fileURLToPath(new URL('./fixtures/'+name+'.py',import.meta.url))
  const result=await promisify(execFile)(fx.env.DSH_ICODE_PYTHON,['-I','-B','-X','utf8',script,fx.dir],{
    windowsHide:true,cwd:fx.cwd,timeout,env:fx.env,
  })
  assert.match(result.stdout,/checks passed/)
  return fx.model.calls
}

test('desktop launch arguments, UTF-8 archive page boundaries and literal search',t=>pythonChecks(t,'desktop'))
test('retry only transient Windows migration renames, preserving all other results',t=>pythonChecks(t,'migration'))
test('early sleep skip reaches the late iCode subscriber exactly once for the selected call',t=>pythonChecks(t,'sleep'))
test('private iCode API compatibility probes are green on 0.43.0 and fail closed on simulated drift',t=>pythonChecks(t,'compat',90000))
test('W1-R-05: /diff period accepts only JSON integers and rejects bool/float/string/non-integer values readably',t=>pythonChecks(t,'diff_period'))
test('W2/P1-05 real iCode editor keeps Vim/Emacs state across idle pauses, parks 17th editor recoverably and accepts composed emoji',t=>pythonChecks(t,'wave2_editor',30000))
test('W2/P1-09 real admin total timeout and background cancel kill child writers; discoverModels has a total ceiling',t=>pythonChecks(t,'wave2_management',30000))
test('W2/P2-12/13/14/19 workspace canonical identity, view.json backup recovery, UTF-8 tails and bounded attachment metadata',t=>pythonChecks(t,'wave2_edges',40000))

test('critical path matches native analytics and archive reads are explicit and bound to one chat',async t=>{
  const {invoke,prompt,session,create,rt}=await setup(t)
  await prompt('trace-original-314')
  const first=await session('identity')
  const second=await create()
  await rt.chat(second,'trace-another-629')
  const trace=(format,other={})=>invoke('icode/trace',{format,...other})
  const data=await trace('dashboard')
  const exported=JSON.parse((await trace('json')).content)
  assert.deepEqual(data.overview,exported.overview)
  assert.deepEqual(data.turns[0].metrics,exported.turns[0].metrics)
  assert.ok(data.overview.response_cp_ns.value>0)
  assert.ok(data.overview.compute_cp_ns.value>0)
  await assert.rejects(trace('session',{id:first.id}),/确认/)
  await assert.rejects(trace('session',{id:(await rt.session(second,'identity')).id,confirm:true}),/确认/)
  const raw=await trace('session',{id:first.id,confirm:true})
  assert.match(raw.content,/trace-original-314/)
  assert.doesNotMatch(raw.content,/trace-another-629/)
  assert.ok(JSON.parse(raw.content).state)
})

async function setup(t){
  const rt=await runtime(t)
  const create=async()=>(await rt.call('session/create',{cwd:rt.fx.cwd})).sessionId
  const id=await create()
  const invoke=(method,args={})=>rt.call(method,{sessionId:id,...args})
  const session=(method,args={})=>rt.session(id,method,args)
  const prompt=text=>rt.chat(id,text)
  return {rt,id,invoke,session,create,prompt}
}

test('native editor buffers isolate undo state, Vim operators, references, selection and Emacs commands',async t=>{
  const {rt,invoke,id}=await setup(t)
  const edit=args=>invoke('icode/editor',args)
  const text='🐾〔引用 1〕abc\nsecond'
  assert.equal((await edit({text})).mode,'standard')
  const vim=await edit({mode:'vim',text,markers:['〔引用 1〕'],cursor:0,anchor:0})
  const stroke=k=>[k,Array.from(k).length===1?k:null]
  const send=(...keys)=>edit({token:vim.token,keys:keys.map(stroke)})
  assert.equal(vim.state,'normal')
  assert.equal((await send('l')).cursor,2)
  assert.equal((await send('l')).cursor,8)
  assert.equal((await send('g','g','d','d')).text,'second')
  assert.equal((await send('u')).text,text)
  assert.equal((await send('g','g','V','y','G','p')).text,text+'\n🐾〔引用 1〕abc')
  assert.equal((await send(':','w','q','enter')).intent,'accept')
  const emacs=await edit({mode:'standard',text:'one\ntwo\nthree',anchor:1,cursor:1,keys:[stroke('f3')]})
  assert.equal(emacs.mode,'emacs')
  const em=(...keys)=>edit({token:emacs.token,height:2,keys:keys.map(stroke)})
  assert.equal((await em('ctrl+v')).cursor,9)
  assert.equal((await em('ctrl+a','ctrl+k')).text,'one\ntwo\n')
  assert.equal((await em('ctrl+y')).text,'one\ntwo\nthree')
  assert.equal((await em('ctrl+a','ctrl+space','ctrl+f')).anchor,8)
  const {sessionId}=await rt.call('session/create',{cwd:rt.fx.dir})
  assert.notEqual(sessionId,id)
  await assert.rejects(rt.call('icode/editor',{sessionId,token:emacs.token,keys:[]}),/过期/)
  await edit({token:vim.token,close:true})
  await assert.rejects(send('u'),/过期/)
  await edit({token:emacs.token,close:true})
  assert.equal(rt.fx.model.calls.length,0)
})

test('all 28 buddy species match native iCode prompts, model selection and reply text',async t=>{
  const calls=await pythonChecks(t,'buddy',120000)
  assert.equal(calls.length,56)
  for(let i=0;i<calls.length;i+=2){
    const native=calls[i],web=calls[i+1]
    assert.equal(web.model,native.model)
    assert.deepEqual(web.messages,native.messages)
    assert.equal(web.tools,undefined)
  }
})

test('buddy keeps every pat, applies the native XP allowance and credits pending pats on the next turn',async t=>{
  const {invoke,prompt,rt}=await setup(t)
  const buddy=(args='',quiet=false)=>invoke('icode/buddy',{args,quiet})
  const born=await buddy('hatch')
  assert.deepEqual(born.petXp,{limit:5,perTurn:5,perPet:2,counted:0,total:0,lastPet:0})
  await buddy('mute')
  for(let n=1;n<=11;n++){
    const b=await buddy('pet',true)
    assert.equal(b.petted,true)
    assert.equal(b.pets,n)
    assert.equal(b.petXp.lastPet,n<=5?2:0)
    assert.equal(b.petXp.counted,Math.min(n,5))
    assert.equal(b.xp_into_level,b.petXp.total)
    assert.equal(b.xp_into_level,Math.min(n,5)*2)
  }
  assert.equal(rt.fx.model.calls.length,0)
  await prompt('an actual completed turn')
  const after=await buddy()
  assert.equal(after.pets,11)
  assert.equal(after.turns,1)
  assert.equal(after.xp_into_level,30)
  assert.equal(after.petXp.counted,10)
  assert.equal(after.petXp.limit,10)
})

test('buddy uses its selected role and the requested chat only, locks duplicate pets and falls back locally',async t=>{
  const {rt,id,invoke,create,prompt}=await setup(t)
  const pet=()=>invoke('icode/buddy',{args:'pet'})
  await invoke('icode/buddy',{args:'hatch'})
  assert.equal((await pet()).source,'model')
  assert.equal(rt.fx.model.calls.at(-1).model,'ic-test')
  const {revision}=await invoke('config/settings')
  await invoke('config/saveSettings',{confirm:true,revision,updates:{'model.role.buddy':'ic-alt'}})
  await prompt('only-chat-one-709')
  await rt.chat(await create(),'unrelated-two-514')
  rt.fx.model.buddyDelay=520
  const n=rt.fx.model.calls.length
  const request=pet()
  await until(()=>rt.fx.model.calls.length>n,'buddy request',4500)
  const call=rt.fx.model.calls.at(-1)
  assert.equal(call.model,'ic-alt')
  assert.match(JSON.stringify(call.messages),/only-chat-one-709/)
  assert.doesNotMatch(JSON.stringify(call.messages),/unrelated-two-514/)
  assert.equal(call.tools,undefined)
  await assert.rejects(pet(),/正在想/)
  const result=await request
  assert.equal(result.pets,2)
  assert.equal(result.source,'model')
  assert.match(result.message,/伙伴测试回应/)
  rt.fx.model.failures=[{trigger:'You have just been petted.',status:400,remaining:1}]
  const fallback=await pet()
  assert.equal(fallback.source,'local')
  assert.equal(fallback.pets,3)
  assert.doesNotMatch(JSON.stringify(await rt.session(id,'events')),/伙伴测试回应/)
  assert.ok(!rt.frames.some(f=>f.event==='icode\/buddy'&&JSON.stringify(f.args).includes('伙伴测试回应')))
  await rt.session(id,'release')
  const cold=await pet()
  assert.equal(cold.source,'model')
  assert.match(JSON.stringify(rt.fx.model.calls.at(-1).messages),/only-chat-one-709/)
  assert.doesNotMatch(JSON.stringify(rt.fx.model.calls.at(-1).messages),/unrelated-two-514/)
  assert.equal((await rt.session(id,'access')).state,'free')
  await invoke('icode/buddy',{args:'mute'})
  const calls=rt.fx.model.calls.length
  const muted=await pet()
  assert.equal(muted.petted,false)
  const quiet=await invoke('icode/buddy',{args:'pet',quiet:true})
  assert.equal(quiet.source,'muted')
  assert.ok(quiet.petted&&quiet.muted)
  assert.equal(quiet.pets,muted.pets+1)
  assert.equal(rt.fx.model.calls.length,calls)
})

test('session details, custom title removal, fork commands and safe local desktop actions',async t=>{
  const {rt,id,invoke,prompt,session}=await setup(t)
  const info=()=>session('identity')
  assert.equal((await info()).id,null)
  await session('rename',{title:'Before sending'})
  await prompt('The original chat title')
  const first=await info()
  assert.ok(first.id&&first.path&&first.bytes>0)
  assert.equal(first.turns,1)
  assert.equal(first.custom,'Before sending')
  assert.equal(first.resume,'icode -s '+first.id)
  const row=(await invoke('icode/chats')).find(c=>c.id===id)
  assert.equal(row.turns,first.turns)
  assert.equal(row.bytes,first.bytes)
  assert.equal(row.model,'ic-test')
  await session('rename',{title:'Edited manually'})
  assert.equal((await info()).custom,'Edited manually')
  const renamed=await session('rename',{title:'   '})
  assert.equal(renamed.title,first.automatic)
  assert.equal((await info()).custom,'')
  const branch=await session('fork')
  const forkInfo=await rt.session(branch.sessionId,'identity')
  assert.notEqual(forkInfo.id,first.id)
  assert.equal(forkInfo.resume,'icode -s '+forkInfo.id)
  for(const method of ['openTerminal','openFolder']){
    await assert.rejects(session(method,{id:first.id,confirm:false}),/核对/)
    await assert.rejects(session(method,{id:forkInfo.id,confirm:true}),/核对/)
  }
  await session('release')
  await rt.open()
  assert.equal((await info()).title,first.automatic)
})
