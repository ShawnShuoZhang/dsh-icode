import {test} from 'node:test'
import assert from 'node:assert/strict'
import {realpathSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {runtime,until} from './runtime.js'

async function setup(t) {
  const rt=await runtime(t)
  const {sessionId:id}=await rt.call('session/create',{cwd:rt.fx.cwd})
  return {rt,id,req:(key,params)=>rt.session(id,key,params),
    invoke:(method,args={})=>rt.call(method,{sessionId:id,...args})}
}

test('parallel side questions, follow-up, withdrawal, steering, interrupt, retry guidance and replay',async t=>{
  const {rt,id,req}=await setup(t)
  await rt.chat(id,'TEST-917')
  const side=question=>req('side',{question})
  await side('side-abc123')
  const answered=async n=>until(async()=>{
    const r=await side()
    if(r.history.length===n)return r.history
  },'side question')
  const [first]=await answered(1)
  assert.equal(first.answer,'iCode OK')
  await req('release')
  assert.equal((await side()).history[0].thread,first.thread)
  assert.equal((await req('access')).state,'free')
  await req('side',{question:'side-def456',thread:first.thread})
  assert.ok((await answered(2)).every(i=>i.thread===first.thread))
  const long=async()=>{
    const n=rt.fx.model.calls.length
    await rt.prompt(id,'long-response')
    await until(()=>rt.fx.model.calls.length>n,'long response')
  }
  await long()
  const pending=await req('inject',{text:'discard'})
  assert.deepEqual((await req('monitor')).injections.map(i=>i.id),[pending.id])
  await req('updateQueue',{itemId:pending.id,action:{kind:'remove'}})
  await until(async()=>!(await req('monitor')).injections.length,'withdrawn from inbox')
  const direction=await req('inject',{text:'new direction'})
  await req('controlAction',{action:'steerInject',id:direction.id})
  await rt.done(id)
  assert.ok((await req('monitor')).events.some(e=>e.kind==='InvocationSteered'))
  assert.deepEqual((await req('monitor')).injections,[])
  const before=(await req('copy',{args:'all'})).text
  assert.doesNotMatch(before,/side-abc|side-def|discard/)
  assert.match(before,/new direction/)
  await long()
  await req('cancel')
  // Don't wait for an idle event between the two RPCs. The previous
  // stream can still be winding down when the user submits this retry.
  const stopped=await req('monitor')
  assert.equal(stopped.retry,!stopped.running)
  assert.ok((await req('retry',{text:'alternate guidance'})).accepted)
  await rt.done(id)
  await rt.done(id)
  assert.match((await req('copy',{args:'all'})).text,/alternate guidance[\s\S]*iCode OK/)
  await rt.open()
  assert.equal((await side()).history.length,2)
  assert.equal(await rt.chat(id,'remember-me'),'RECALLED-917')
})

test('tool images are forwarded to the vision model and replayed after restart',async t=>{
  const {rt,id,req}=await setup(t)
  const tiny='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  await req('selectModel',{provider:'icode',model:'ic-alt'})
  rt.worker.tools={
    catalog:()=>[{name:'test_echo',description:'test',parameters:{type:'object',properties:{text:{type:'string'}}}}],
    execute:async()=>({content:[{type:'text',text:'image demo'},{type:'image',mediaType:'image/png',name:'demo.png',data:tiny}]})
  }
  await rt.prompt(id,'tool-test')
  await rt.answer((await rt.take(e=>e.event==='approval/request','approval')).eventId,'allowed-once')
  await rt.done(id)
  const view=async()=>{
    const record=(await req('events')).records.find(r=>r.event.type==='tool/result')
    const [text,image]=record.event.data.message.content
    assert.match(text.text,/image demo/)
    assert.equal((await req('attachment',{attachment:image.attachment})).data,tiny)
    return image
  }
  const image=await view()
  assert.ok(JSON.stringify(rt.fx.model.calls.at(-1).messages).includes(tiny))
  await rt.open()
  assert.deepEqual(await view(),image)
})

test('DSH render_ui presentationMeta is journaled for the GenUI toolview and replayed',async t=>{
  const {rt,id,req}=await setup(t)
  const spec={title:'Release',gap:12,items:[{type:'callout',tone:'success',content:'Ready'}]}
  rt.fx.model.actions=[{trigger:'genui-meta-test',name:'dsh_render_ui',args:{spec}}]
  rt.worker.tools={
    catalog:()=>[{name:'render_ui',description:'Render card',parameters:{type:'object',properties:{spec:{type:'object'}},required:['spec']}}],
    execute:async()=>({content:[{type:'text',text:'[genui-render]\nstatus=rendered\nrendered=1'}],meta:spec}),
  }
  await rt.prompt(id,'genui-meta-test')
  const approval=await rt.take(e=>e.event==='approval/request','approval')
  await rt.answer(approval.eventId,'allowed-once')
  await rt.done(id)
  const records=async()=>(await req('events')).records
  const first=await records()
  assert.equal(first.find(r=>r.event.type==='tool/call').event.data.name,'render_ui')
  const result=first.find(r=>r.event.type==='tool/result')
  assert.deepEqual(result.event.data.meta,spec)
  assert.match(result.event.data.message.content[0].text,/status=rendered/)
  await rt.open()
  const replayed=(await records()).find(r=>r.event.type==='tool/result')
  assert.deepEqual(replayed.event.data.meta,spec,'persisted tool-call spec rebuilds GenUI metadata on replay')
})

test('sidebar_open resolves against the active iCode cwd and emits a real sidebar request',async t=>{
  const {rt,id,req}=await setup(t)
  const file=join(rt.fx.cwd,'sidebar-note.txt')
  writeFileSync(file,'note')
  rt.fx.model.actions=[
    {trigger:'sidebar-open-test',name:'dsh_sidebar_open',args:{target:'sidebar-note.txt'}},
    {trigger:'sidebar-abs-test',name:'dsh_sidebar_open',args:{target:file,title:'Note card'}},
  ]
  rt.worker.tools={
    catalog:()=>[{name:'sidebar_open',description:'Open in sidebar',parameters:{type:'object',properties:{target:{type:'string'},title:{type:'string'}},required:['target']}}],
    execute:async()=>{throw new Error('sidebar_open must be adapted without a DSH Agent')},
  }
  await rt.prompt(id,'sidebar-open-test')
  const approval=await rt.take(e=>e.event==='approval/request','approval')
  await rt.answer(approval.eventId,'allowed-once')
  await rt.done(id)
  const call=(await req('events')).records.find(r=>r.event.type==='tool/call')
  assert.equal(call.event.data.name,'sidebar_open')
  const result=(await req('events')).records.find(r=>r.event.type==='tool/result')
  assert.deepEqual(result.event.data.meta,{
    kind:'file',target:realpathSync.native(file),title:'sidebar-note.txt',delivered:true,
  })
  assert.match(result.event.data.message.content[0].text,/Dispatched the sidebar request to open file "sidebar-note.txt"/)
  await rt.prompt(id,'sidebar-abs-test')
  const approval2=await rt.take(e=>e.event==='approval/request','approval')
  await rt.answer(approval2.eventId,'allowed-once')
  await rt.done(id)
  const absolute=(await req('events')).records.findLast(r=>r.event.type==='tool/result')
  assert.deepEqual(absolute.event.data.meta,{
    kind:'file',target:realpathSync.native(file),title:'Note card',delivered:true,
  },'Windows drive-letter absolute path must resolve as a local file, not URL scheme C:')
  await rt.open()
  const replayed=(await req('events')).records.filter(r=>r.event.type==='tool/result')
  assert.ok(replayed.length>=2)
  assert.ok(replayed.every(r=>r.event.data.meta===undefined),'replaying history must not reopen the sidebar as a side effect')
})

test('DSH post-policy tool errors surface to the iCode model while internal Host faults stay masked',async t=>{
  const {rt,id,req}=await setup(t)
  rt.fx.model.actions=[
    {trigger:'probe-team-err',name:'dsh_agent_teams_status',args:{}},
    {trigger:'probe-goal-err',name:'dsh_get_goal',args:{}},
    {trigger:'probe-internal-err',name:'dsh_host_crash',args:{}},
    {trigger:'probe-sidebar-err',name:'dsh_sidebar_open',args:{target:'missing-does-not-exist.txt'}},
  ]
  rt.worker.tools={
    catalog:()=>[
      {name:'agent_teams_status',description:'Team status',parameters:{type:'object',properties:{}}},
      {name:'get_goal',description:'Read current goal',parameters:{type:'object',properties:{}}},
      {name:'host_crash',description:'Internal failure',parameters:{type:'object',properties:{}}},
      {name:'sidebar_open',description:'Open in sidebar',parameters:{type:'object',properties:{target:{type:'string'}},required:['target']}},
    ],
    execute:async name=>{
      if(name==='agent_teams_status'){
        throw Object.assign(new Error('Error: you do not lead or belong to any active team yet'),{modelVisible:true})
      }
      if(name==='get_goal'){
        throw Object.assign(new Error('Error: goal tools require the exact live calling agent inside its active driver (GOAL_TOOL_DRIVER_REQUIRED)'),{modelVisible:true})
      }
      throw new Error('DSH host pipeline failed: internal /secret/host/path')
    },
  }
  const run=async trigger=>{
    await rt.prompt(id,trigger)
    const approval=await rt.take(e=>e.event==='approval/request','approval '+trigger)
    await rt.answer(approval.eventId,'allowed-once')
    await rt.done(id)
    const toolMessage=rt.fx.model.calls.at(-1)?.messages?.findLast(m=>m.role==='tool')
    const journalResult=(await req('events')).records.findLast(r=>r.event.type==='tool/result')
    return {
      modelText:typeof toolMessage?.content==='string'?toolMessage.content:JSON.stringify(toolMessage?.content),
      journalText:journalResult?.event?.data?.message?.content?.[0]?.text||'',
      isError:journalResult?.event?.data?.message?.isError,
    }
  }
  const team=await run('probe-team-err')
  assert.equal(team.isError,true)
  assert.match(team.modelText,/you do not lead or belong to any active team yet/)
  assert.doesNotMatch(team.modelText,/Function failed/)
  assert.match(team.journalText,/you do not lead or belong to any active team yet/)
  const goal=await run('probe-goal-err')
  assert.equal(goal.isError,true)
  assert.match(goal.modelText,/goal tools require the exact live calling agent inside its active driver.*GOAL_TOOL_DRIVER_REQUIRED/)
  assert.doesNotMatch(goal.modelText,/Function failed/)
  assert.match(goal.journalText,/GOAL_TOOL_DRIVER_REQUIRED/)
  const crash=await run('probe-internal-err')
  assert.equal(crash.isError,true)
  assert.equal(crash.modelText,'Error: Function failed.','non-model-visible Host faults must stay masked from the model')
  assert.doesNotMatch(crash.modelText,/\/secret\/host\/path/)
  const sidebar=await run('probe-sidebar-err')
  assert.equal(sidebar.isError,true)
  assert.match(sidebar.modelText,/sidebar_open target not found: missing-does-not-exist\.txt/)
  assert.doesNotMatch(sidebar.modelText,/Function failed/)
})

test('real blocking user_prompt_submit hook calls into the DSH approval channel',async t=>{
  const {rt,id,req,invoke}=await setup(t)
  const file=join(rt.fx.cwd,'ask.cjs')
  writeFileSync(file,`require('fs').writeFileSync(process.env.CHRYS_HOOK_RESULT,JSON.stringify({action:'ask',reason:'Confirm test input'}))`)
  const hook={id:'fixture',event:'user_prompt_submit',run:{type:'command',argv:[process.execPath,file]},execution:{mode:'blocking',timeout_seconds:10}}
  await invoke('resource/save',{kind:'hooks',name:'',scope:'global',data:{version:1,hooks:[hook]},revision:'new',confirm:true})
  const send=async value=>{
    await rt.prompt(id,'ask-hook')
    const event=await rt.take(e=>e.event==='approval/request','hook')
    assert.equal(event.request.toolName,'Hook · fixture')
    assert.match(event.request.reason,/Confirm test input/)
    await rt.answer(event.eventId,value)
    await rt.done(id)
  }
  await send('allowed-once')
  assert.equal(rt.fx.model.calls.length,1)
  await send('rejected')
  assert.equal(rt.fx.model.calls.length,1)
  assert.equal((await req('monitor')).hooks.length,0)
  const history=await req('hookLog')
  assert.deepEqual(history.records.map(r=>r.confirmation),['declined','approved'])
  const details=await req('hookLog',{runId:history.records[0].run_id})
  assert.match(details.io.decision,/Confirm test input/)
  assert.deepEqual(await req('filterFinished',{area:'hooks'}),{hidden:2})
  assert.deepEqual((await req('sidebar',{tab:'hooks'})).records,[])
  assert.deepEqual((await req('hookLog')).records,history.records)
  assert.deepEqual(await req('filterFinished',{area:'hooks',show:true}),{hidden:0})
  assert.equal((await req('sidebar',{tab:'hooks'})).records.length,2)
  await assert.rejects(req('hookLog',{runId:'invalid'}))
})

test('live to-do list, native subagent and user interrupt of sleep',async t=>{
  const {rt,id,req}=await setup(t)
  const todos=[{content:'unit',status:'in_progress',active_form:'demo'}]
  rt.fx.model.actions=[
    {trigger:'child-explore',name:'sub_agent',args:{action:'start',profile:'explore_agent',prompt:'child-task-only'}},
    {trigger:'todo-fixture',name:'todo_write',args:{todos}},
    {trigger:'skip-delay',name:'sleep',args:{seconds:10,reason:'short unit delay'}},
  ]
  await rt.chat(id,'todo-fixture')
  assert.deepEqual((await req('monitor')).todos,todos)
  await rt.chat(id,'child-explore')
  const state=await req('monitor')
  assert.ok(state.events.some(e=>e.kind==='InvocationStarted'&&e.origin==='sub_agent'&&e.tool_name==='explore_agent'))
  assert.ok(rt.fx.model.calls.some(c=>JSON.stringify(c.messages).includes('child-task-only')))
  await rt.prompt(id,'skip-delay')
  const sleeping=await until(async()=>(await req('monitor')).events.find(e=>e.kind==='InvocationToolCallStart'&&e.tool_name==='sleep'),'sleep')
  await req('controlAction',{action:'skipSleep',id:sleeping.call_id})
  assert.deepEqual((await req('monitor')).sleepIds,[])
  await rt.done(id)
  assert.ok((await req('monitor')).events.some(e=>e.kind==='InvocationToolCallResult'&&/Sleep skipped by user/.test(e.text)))
  await assert.rejects(req('controlAction',{action:'skipSleep',id:sleeping.call_id}),/休眠已结束/)
})

test('rate limit skip and child invocation failure decisions execute through iCode',async t=>{
  const {rt,id,req}=await setup(t)
  rt.fx.model.failures=[{trigger:'retry-wait',remaining:1,status:429}]
  await rt.prompt(id,'retry-wait')
  const wait=await until(async()=>(await req('monitor')).waitId,'retry delay')
  await req('controlAction',{action:'skipRetry',id:wait})
  await rt.done(id)
  assert.equal(rt.fx.model.calls.length,2)
  assert.equal((await req('monitor')).waitId,'')
  rt.fx.model.actions=[{trigger:'child-explore',name:'sub_agent',args:{action:'start',profile:'explore_agent',prompt:'child-task-only'}}]
  for(const action of ['retryAgent','abortAgent']){
    rt.fx.model.failures=[{trigger:'child-task-only',remaining:1,status:400}]
    await rt.prompt(id,'child-explore '+action)
    const [child,reason]=await until(async()=>Object.entries((await req('monitor')).paused)[0],'child pause')
    // iCode 0.43 collapses the child HTTP failure to a localized pause reason;
    // older versions surfaced the status code. Both are real pause evidence.
    assert.match(reason,/Subagent execution failed\.|400/)
    await req('controlAction',{id:child,action})
    await rt.done(id)
    const s=await req('monitor')
    assert.deepEqual(s.paused,{})
    if(action==='retryAgent'){
      assert.ok(s.events.some(e=>e.invocation===child&&e.kind==='InvocationResumed'))
    }else{
      // iCode 0.43 async sub-agent abort ends the invocation through
      // InvocationProgress + TurnFinished without emitting InvocationAborted;
      // the pause card must still disappear and the turn must settle.
      assert.ok(s.events.some(e=>e.invocation===child&&['InvocationAborted','InvocationProgress'].includes(e.kind)))
      assert.equal(s.running,false)
      assert.ok(!s.events.some(e=>e.invocation===child&&e.kind==='InvocationResumed'))
    }
  }
  assert.equal(await rt.chat(id,'new question'),'iCode OK')
})

test('real shell task switches to background, output streams, killing one job leaves chat usable',async t=>{
  const {rt,id,req,invoke}=await setup(t)
  const shell=process.platform==='win32'?['pwsh',"Write-Output 'JOB_ALPHA'; Start-Sleep -Seconds 20; Write-Output 'JOB_END'"]:
    ['bash','echo JOB_ALPHA; sleep 20; echo JOB_END']
  rt.fx.model.actions=[{trigger:'job-fixture',name:shell[0],args:{command:shell[1],reason:'fixture test'}}]
  assert.equal((await req('sidebar',{tab:'tasks'})).background,false)
  await rt.prompt(id,'job-fixture')
  const evt=await rt.take(e=>e.event==='approval/request','shell')
  await rt.answer(evt.eventId,'allowed-once')
  await delay(1000)
  assert.equal((await req('sidebar',{tab:'tasks'})).background,true)
  await req('controlAction',{action:'background'})
  const job=await until(async()=>(await req('monitor')).jobs[0],'background job')
  assert.equal(job.status,'running')
  const jobId=job.id
  const rows=[]
  const close=rt.worker.open('job/follow',{request:{sessionId:id,jobId}}, {
    send:item=>rows.push(item),fail:e=>rows.push({error:e}),end:()=>rows.push({type:'end'}),
  })
  await until(()=>rows.some(i=>i.type==='output'&&i.chunks[0].text.includes('JOB_ALPHA')),'job stdout',12000)
  const page=await req('jobLog',{jobId,from:0})
  assert.match(page.text,/JOB_ALPHA/)
  assert.ok(page.logPath)
  assert.deepEqual(await req('filterFinished',{area:'jobs'}),{hidden:0})
  assert.equal(page.next,page.job.output.total)
  await assert.rejects(req('jobLog',{jobId:'not-a-job'}))
  assert.equal(rows[0].type,'opened')
  assert.equal((await invoke('job/kill',{jobId})).outcome,'requested')
  await until(()=>rows.at(-1)?.type==='end','job stream closed')
  close()
  assert.equal(rows.at(-2).job.status,'killed')
  assert.equal((await invoke('job/kill',{jobId})).outcome,'already-finished')
  await rt.done(id)
  assert.deepEqual(await req('filterFinished',{area:'jobs'}),{hidden:1})
  assert.equal((await req('monitor')).jobs.length,0)
  assert.match((await req('jobLog',{jobId})).text,/JOB_ALPHA/)
  await req('filterFinished',{area:'jobs',show:true})
  assert.equal((await req('monitor')).jobs[0].id,jobId)
  const sidebar=await req('sidebar',{tab:'tasks'})
  assert.equal(sidebar.background,false)
  assert.equal('jobs' in sidebar,false)
  await assert.rejects(req('controlAction',{action:'background'}),/主会话命令/)
  assert.equal(await rt.chat(id,'ready'),'iCode OK')
})

test('session read marks, reconnect baseline and manual reminders',async t=>{
  const {rt,id,invoke}=await setup(t)
  const rows=[]
  const open=()=>rt.worker.open('sessionStatus/follow',{},{
    send:row=>rows.push(row),fail:e=>rows.push({error:e}),end(){},
  })
  const mark=(type,throughTurn)=>invoke('sessionStatus/mark',{action:{type,throughTurn}})
  let close=open()
  await until(()=>rows.length,'status baseline')
  assert.deepEqual(rows.shift(),{type:'baseline',items:[]})
  await rt.chat(id,'message')
  assert.deepEqual(rows.at(-1).state,{sessionId:id,completedTurn:1,failed:false,manualUnread:false,readTurn:0})
  await mark('unread')
  await mark('acknowledge',2000)
  assert.equal(rows.at(-1).state.manualUnread,true)
  assert.equal(rows.at(-1).state.readTurn,1)
  close()
  close=open()
  await until(()=>rows.at(-1)?.type==='baseline','reconnect')
  assert.ok(rows.at(-1).items[0].manualUnread)
  await mark('read',1)
  assert.equal(rows.at(-1).state.manualUnread,false)
  close()
})

test('cross-chat mentions and local rating versions survive host restart without duplicating quoted data',async t=>{
  const {rt,id,req,invoke}=await setup(t)
  await rt.chat(id,'REF_ONLY_78751')
  await req('rename',{title:'Ref_示例]'})
  const {sessionId:other}=await rt.call('session/create',{cwd:rt.fx.cwd})
  const [ref]=await rt.call('sessionReferenceResolver/candidates',{agentId:other,query:'ref_'})
  assert.equal(ref.sameWorkspace,true)
  assert.equal(ref.sessionId,id)
  assert.equal(await rt.chat(other,'review '+ref.mention),'iCode OK')
  const visibleTitle=async()=>(await rt.session(other,'projections')).values.title
  assert.equal(await visibleTitle(),'review @Ref_示例]')
  assert.ok(rt.fx.model.calls.at(-1).messages.some(m=>m.role==='user'&&String(m.content).includes('REF_ONLY_78751')))
  await rt.chat(other,'done')
  assert.ok(!JSON.stringify(rt.fx.model.calls.at(-1).messages).includes('REF_ONLY_78751'))
  const messageId=(await req('events')).records.find(r=>r.event.type==='assistant/message').event.data.message.id
  const rating={messageId,rating:'negative',note:'local annotation',ifVersion:null}
  const created=await invoke('messageFeedback/put',rating)
  assert.ok(created.ok)
  assert.equal((await invoke('messageFeedback/put',rating)).error.code,'version-conflict')
  await rt.open()
  assert.doesNotMatch(await visibleTitle(),/dsh-session:/)
  assert.doesNotMatch((await rt.session(other,'copy',{args:'all'})).text,/REF_ONLY_78751/)
  assert.deepEqual((await invoke('messageFeedback/list')).value.items,[created.value])
  assert.ok((await invoke('messageFeedback/delete',{messageId,ifVersion:created.value.version})).ok)
  assert.deepEqual((await invoke('messageFeedback/list')).value.items,[])
})

test('native file approval, preview, valid session scope and stale reply guard',async t=>{
  const {rt,id,req,invoke}=await setup(t)
  writeFileSync(join(rt.fx.cwd,'example.md'),'before\n')
  rt.fx.model.actions=[{trigger:'native-edit',name:'write_file',args:{path:'example.md',content:'after\n',overwrite:true}}]
  await rt.prompt(id,'native-edit')
  const key=(await rt.take(e=>e.event==='approval/request','approval')).eventId
  const [pending]=await req('requests')
  assert.equal(pending.tool,'write_file')
  assert.equal(key,pending.key)
  assert.deepEqual(pending.reuse,['EXACT_SESSION','EXACT_WORKSPACE'])
  assert.match((await req('preview',{key})).patch,/-before\n\+after/)
  await assert.rejects(req('respond',{key,approve:true,remember:'PREFIX_SESSION'}))
  await req('respond',{key,approve:true,remember:'EXACT_SESSION'})
  await rt.done(id)
  await assert.rejects(req('respond',{key,approve:true}))
  assert.deepEqual(await req('requests'),[])
  await rt.chat(id,'native-edit again')
  const result=await invoke('commands/execute',{line:'/permission danger-full-access'})
  assert.equal(result.result.ui.notice,'iCode 审批模式 · bypass')
  assert.equal((await req('monitor')).mode,'bypass')
})

test('iCode native command registry, aliases, runtime, buddy, usage and five trajectory formats',async t=>{
  const {rt,id,invoke}=await setup(t)
  const {commands,extra}=await invoke('icode/manual')
  assert.equal(commands.length,28)
  const lines=(await invoke('commands/list')).map(i=>i.name)
  for(const c of commands) {
    // Whitespace-only "\n" is truthy; require real readable content.
    assert.ok(c.body.trim().length>0, c.name+' manual body must not be empty/whitespace')
    for(const name of [c.name,...c.aliases])assert.ok(lines.includes(name),name)
  }
  for(const name of ['workflow','help']) {
    const row=commands.find(c=>c.name===name)
    assert.ok(row,'native command '+name+' must remain in the 28-row list')
    assert.match(row.body, new RegExp('^/'+name+' — '), name+' must explain its localized description')
    assert.match(row.body, /用法：\//, name+' must include a readable usage line')
    assert.match(row.body, /原生命令元数据/, name+' fallback must disclose its metadata source')
  }
  assert.ok(Object.keys(extra).every(k=>lines.includes(k)))
  const cmd=async line=>{
    const {result}=await invoke('commands/execute',{line})
    assert.equal(result.kind,'success',line+' '+result.text)
    return result.ui
  }
  for(const page of ['clear','exit','btw','sessions','theme','language','workspace','chdir','fold','diff','rollback',
    'approval','models','buddy','agents','runtime','usage','settings','plugins','workflow','help','man']) {
    assert.equal((await cmd('/'+page)).panel,page)
  }
  assert.ok(Object.keys((await invoke('icode/runtime')).builtin_tools).length)
  const buddy=args=>invoke('icode/buddy',{args})
  const born=await buddy('hatch')
  assert.ok(born.name)
  assert.deepEqual(Object.keys(born.traits).sort(),['charm','curiosity','focus','grit'])
  assert.ok(Object.values(born.traits).every(n=>n>0&&n<=100))
  assert.ok(born.persona&&born.rarity&&born.hatched)
  assert.match(born.icon,/^data:image\/png;base64,/)
  const {frames,idle,pet,idleMs,petMs,petDuration}=born.animation
  assert.deepEqual([idleMs,petMs,petDuration],[400,100,2000])
  assert.ok(frames.every(url=>url.startsWith('data:image/png;base64,')))
  assert.equal(frames[idle[0]],born.icon)
  assert.equal(new Set(idle).size,6)
  assert.equal(new Set(pet).size,3)
  assert.equal(born.petted,false)
  assert.equal((await buddy('name Latte')).name,'Latte')
  const petted=await buddy('pet')
  assert.ok(petted.card&&petted.petted)
  assert.ok((await buddy('mute')).muted)
  assert.equal((await buddy('pet')).petted,false)
  assert.equal((await buddy('mute')).muted,false)
  await rt.chat(id,'TEST-917')
  assert.equal((await buddy('')).turns,1)
  await cmd('/rename trial')
  assert.equal((await cmd('/resume')).open,id)
  assert.ok((await cmd('/copy all')).copy.includes('TEST-917'))
  assert.notEqual((await cmd('/new')).open,id)
  assert.notEqual((await cmd('/fork')).open,id)
  await cmd('/reload')
  const report=await invoke('icode/usage')
  assert.ok(report.total.calls>=1)
  assert.equal(report.total.new_tokens,report.total.calls*44)
  assert.equal(report.total.cache_read,report.total.calls*10)
  assert.equal(report.hours.reduce((a,b)=>a+b),report.total.new_tokens)
  assert.ok(report.days[report.today]>0)
  assert.equal((await invoke('icode/usage',{start:'2000-01-01',end:'2000-01-01'})).hours.reduce((a,b)=>a+b),0)
  await assert.rejects(invoke('icode/usage',{start:'2026-01-02',end:'2026-01-01'}))
  assert.equal((await invoke('icode/trace')).turns.length,1)
  for(const format of ['json','perfetto','csv','findings-csv','turns']) {
    const file=await invoke('icode/trace',{format})
    assert.equal(file.format,format)
    if(format.endsWith('csv'))assert.match(file.content,/turn_number/)
    else assert.ok(JSON.parse(file.content))
  }
})
