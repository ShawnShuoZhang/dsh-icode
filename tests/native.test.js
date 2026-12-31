import {test} from 'node:test'
import assert from 'node:assert/strict'
import {writeFileSync, readFileSync, mkdirSync, readdirSync} from 'node:fs'
import {join} from 'node:path'
import {runtime,until} from './runtime.js'

test('replay restores usage, to-do items, interruption and the original logical turn after retry',async t=>{
  const rt=await runtime(t)
  const {sessionId:id}=await rt.call('session/create',{cwd:rt.fx.cwd})
  const req=(method,args)=>rt.session(id,method,args)
  const todos=[{content:'saved task',status:'in_progress',active_form:'retained'}]
  rt.fx.model.actions=[{trigger:'todo-replay',name:'todo_write',args:{todos}}]
  await rt.chat(id,'todo-replay')
  const before=await req('monitor')
  assert.deepEqual(before.todos,todos)
  assert.ok(before.usage.outputTokens>0)
  await rt.prompt(id,'long-response')
  await until(()=>JSON.stringify(rt.fx.model.calls.at(-1).messages).includes('long-response'),'turn start')
  await req('cancel')
  await rt.done(id)
  await rt.open()
  const restored=await req('monitor')
  assert.equal(restored.retry,true)
  assert.equal(restored.stats.turns,2)
  assert.deepEqual(restored.todos,before.todos)
  assert.deepEqual(restored.context,before.context)
  assert.deepEqual(restored.usage,before.usage)
  const reason=async()=> (await req('events')).records.findLast(r=>r.event.type==='turn/end').event.data.reason.kind
  assert.equal(await reason(),'aborted')
  await req('retry',{text:'resume-note-606'})
  await rt.done(id)
  assert.equal((await req('monitor')).stats.turns,2)
  assert.equal(await reason(),'completed')
  await rt.open()
  const saved=await req('monitor')
  assert.equal(saved.retry,false)
  assert.equal(saved.stats.turns,2)
  assert.ok(saved.usage.outputTokens>restored.usage.outputTokens)
  assert.match((await req('copy',{args:'all'})).text,/resume-note-606/)
  assert.equal(await reason(),'completed')
})

test('rollback can save the original file through native recovery without changing the workspace',async t=>{
  const {fx,call,session,chat,prompt,take,answer,done}=await runtime(t)
  const {sessionId:id}=await call('session/create',{cwd:fx.cwd})
  const req=(method,args)=>session(id,method,args)
  const path=join(fx.cwd,'sample.txt')
  writeFileSync(path,'remember-this-version\n')
  fx.model.actions=[{trigger:'copy-before-rollback',name:'write_file',
    args:{path:'sample.txt',content:'latest\n',overwrite:true}}]
  await chat(id,'round-one')
  await prompt(id,'copy-before-rollback')
  await answer((await take(f=>f.event==='approval/request','write_file')).eventId,'allowed-once')
  await done(id)
  const plan=await req('rollbackPlan')
  assert.deepEqual(plan.copies,[path])
  assert.match(plan.files[0].patch,/-latest\n\+remember-this-version/)
  const command={token:plan.token,saveCopies:true,confirm:true}
  await assert.rejects(req('rollback',{...command,paths:[join(fx.cwd,'wrong')]}),/预览/)
  await assert.rejects(req('rollback',{...command,paths:[]}),/未选择/)
  const result=await req('rollback',{...command,paths:[path]})
  assert.equal(result.kept,1)
  assert.equal(result.restored,0)
  assert.ok(result.recovery)
  assert.equal(readFileSync(path,'utf8'),'latest\n')
  const files=readdirSync(result.recovery,{recursive:true,withFileTypes:true}).filter(f=>f.isFile())
  assert.ok(files.some(f=>readFileSync(join(f.parentPath,f.name),'utf8')==='remember-this-version\n'))
})

test('native fork, confirmed rollback with a real tool edit, branch independence, retry guard, clear',async t=>{
  const {fx,call,session,chat,prompt,take,answer,done}=await runtime(t)
  const {sessionId:id}=await call('session/create',{cwd:fx.cwd})
  const req=(method,args)=>session(id,method,args)
  const path=join(fx.cwd,'example.md')
  writeFileSync(path,'before\n')
  fx.model.actions=[{trigger:'native-edit',name:'write_file',args:{path:'example.md',content:'after\n',overwrite:true}}]
  await chat(id,'TEST-917')
  await prompt(id,'native-edit')
  const event=await take(f=>f.event==='approval/request','write_file')
  assert.equal(event.request.toolName,'write_file')
  await answer(event.eventId,'allowed-once')
  await done(id)
  assert.equal(readFileSync(path,'utf8'),'after\n')
  const [change]=(await req('diff',{period:2})).files
  assert.match(change.patch,/-before\n\+after/)
  const quote=(line,file=change.id)=>req('diff',{period:2,quote:{line,file}})
  assert.deepEqual((await quote(3)).line,['before',1])
  const current=await quote(4)
  assert.deepEqual(current.line,['after',1])
  assert.match(current.text,/example\.md/)
  assert.match(current.text,/after/)
  await assert.rejects(quote(2))
  await assert.rejects(quote(4,'stale'))
  const {sessionId:branch}=await req('fork')
  assert.notEqual(branch,id)
  assert.match((await session(branch,'copy',{args:'all'})).text,/native-edit/)
  const turns=(await req('events')).records.filter(r=>r.event.type==='user/message')
  assert.equal(turns.length,2)
  assert.equal((await req('rollbackPlan',{messageId:turns[0].event.data.id})).target,0)
  assert.equal((await req('rollbackPlan',{messageId:turns[1].event.data.id})).target,1)
  await assert.rejects(req('rollbackPlan',{messageId:'stale'}),/过期/)
  const plan=await req('rollbackPlan')
  assert.equal(plan.target,1)
  assert.deepEqual(plan.paths,[path])
  assert.match(plan.files[0].patch,/-after\n\+before/)
  await assert.rejects(req('rollback',{token:plan.token}),/确认/)
  const result=await req('rollback',{confirm:true,token:plan.token,revert:true,paths:[path]})
  assert.equal(result.restored,1)
  assert.equal(result.draft,'native-edit')
  assert.equal(readFileSync(path,'utf8'),'before\n')
  await assert.rejects(req('rollback',{token:plan.token,confirm:true}),/失效/)
  assert.doesNotMatch((await req('copy',{args:'all'})).text,/native-edit/)
  assert.match((await session(branch,'copy',{args:'all'})).text,/native-edit/)
  const zero=await req('rollbackPlan',{target:0})
  await req('rollback',{token:zero.token,confirm:true})
  assert.equal(await chat(id,'remember-me'),'MISSING')
  assert.equal(await chat(branch,'remember-me'),'RECALLED-917')
  await assert.rejects(req('retry'),/没有可重试/)
  await assert.rejects(req('clear'),/确认/)
  const cleared=await req('clear',{confirm:true})
  assert.notEqual(cleared.sessionId,id)
  await call('backend/refresh')
  assert.ok(!(await call('session/list')).items.some(i=>i.sessionId===id))
  assert.ok((await call('session/list')).items.some(i=>i.sessionId===branch))
  // fork at an earlier recorded turn end trims only the new branch. The
  // source conversation and working tree stay untouched.
  const branchEvents=(await session(branch,'events')).records
  const firstEnd=branchEvents.find(r=>r.event.type==='turn/end')
  const earlier=await session(branch,'fork',{atSeq:firstEnd.event.seq})
  assert.notEqual(earlier.sessionId,branch)
  const earlierText=(await session(earlier.sessionId,'copy',{args:'all'})).text
  assert.match(earlierText,/TEST-917/)
  assert.doesNotMatch(earlierText,/native-edit/)
  assert.match((await session(branch,'copy',{args:'all'})).text,/native-edit/)
  assert.equal(readFileSync(path,'utf8'),'before\n')
  await assert.rejects(session(branch,'fork',{atSeq:99999}),/分叉位置无效/)
  await session(earlier.sessionId,'delete',{confirm:true})
})

test('native recent directories are seeded, ordered, shared, and honor the disabled setting',async t=>{
  const {fx,open,call,session,chat}=await runtime(t)
  const other=join(fx.dir,'second folder')
  mkdirSync(other)
  const folders=async()=>call('workspace/recentDirectories')
  const recent=async()=>(await folders()).recent.map(([,path])=>path)
  const {sessionId:id}=await call('session/create',{cwd:fx.cwd})
  await chat(id,'seed recent directories')
  assert.ok((await folders()).favorites.some(([,path])=>path===fx.dir))
  assert.deepEqual(await recent(),[fx.cwd])
  await session(id,'chdir',{cwd:other,confirm:true})
  await until(async()=>(await recent())[0]===other,'recent path update',3000)
  assert.deepEqual(await recent(),[other,fx.cwd])
  await open()
  assert.deepEqual(await recent(),[other,fx.cwd])
  process.env.CHRYS_WORKSPACE_MRU_MAX_ENTRIES='0'
  await open()
  assert.deepEqual(await recent(),[])
})

test('workspace roots, switching live agents, approval modes, reload and moving a chat retain its context',async t=>{
  const {fx,call,session,chat}=await runtime(t)
  const other=join(fx.dir,'extra space')
  mkdirSync(other)
  const w=(await call('workspace/create',{title:'ic-ws',path:fx.cwd})).workspace
  const workspaceId=w.workspaceId
  const {sessionId:id}=await call('session/create',{workspaceId})
  const req=(method,args)=>session(id,method,args)
  await chat(id,'TEST-917')
  await call('workspace/addFolder',{workspaceId,path:other})
  assert.deepEqual(await req('roots'),[fx.cwd,other])
  assert.equal(await chat(id,'remember-me'),'RECALLED-917')
  await call('workspace/updateEnvironment',{environmentId:w.defaultEnvironmentId,resources:[{kind:'dir',path:fx.cwd}]})
  assert.deepEqual(await req('roots'),[fx.cwd])
  assert.equal(await req('agent',{agent:'QA'}),'QA')
  assert.equal(await chat(id,'remember-me'),'RECALLED-917')
  assert.equal(await req('agent',{agent:'Code'}),'Code')
  const defaults=async()=>((await call('config/settings',{sessionId:id})).fields
    .find(f=>f.key==='approval.default_mode')||{}).value
  const defaultBefore=await defaults()
  for (const mode of ['auto','bypass','manual']){
    // The host is already alive here: these are real live-mode switches.
    assert.equal((await req('approval',{mode})).currentValue,'icode-'+mode)
    assert.equal((await req('monitor')).mode,mode)
  }
  for (const [value,mode] of [['icode-manual','manual'],['icode-auto','auto'],['auto','auto'],
                              ['icode-bypass','bypass'],['danger-full-access','bypass']]){
    assert.equal((await call('permissionPresets/set',{agentId:id,value})).currentValue,'icode-'+mode)
    assert.equal((await req('monitor')).mode,mode)
  }
  await call('permissionPresets/set',{agentId:id,preset:'icode-manual'})
  assert.equal((await req('monitor')).mode,'manual')
  assert.equal(await defaults(),defaultBefore,'session approval switches must not rewrite the iCode default')
  assert.equal((await req('reload')).agent,'Code')
  const dest=(await call('workspace/create',{title:'ic-dest',path:other})).workspace
  assert.equal((await req('chdir',{workspaceId:dest.workspaceId,confirm:true})).cwd,other)
  assert.equal(await chat(id,'remember-me'),'RECALLED-917')
  await call('workspace/delete',{workspaceId:dest.workspaceId})
  assert.equal(await chat(id,'remember-me'),'RECALLED-917')
  assert.equal((await call('workspace/catalog',{sessionId:id})).workspaces.filter(i=>i.native).length,1)
  // fork takes chat.lock and releases it before refresh/create; workspace
  // edits (`updateEnvironment`, the shared path for add/remove folder/delete)
  // take creation first and then chat.lock. Run them concurrently in both
  // launch orders and repeat to catch a lock-order inversion. Alternate with
  // rename and with fork-at-earlier-turn (which trims the new branch).
  const firstEnd=(await req('events')).records.find(r=>r.event.type==='turn/end')
  const base=other, extra=fx.cwd
  let wsKey=(await call('icode/chats')).find(c=>c.id===id).workspaceId
  for(let n=0;n<20;n++){
    const run=async(second,lockedEdit)=>{
      const forkArgs=n%3===0?{atSeq:firstEnd.event.seq}:{}
      const a=session(id,'fork',forkArgs)
      const b=lockedEdit
        ? call('workspace/updateEnvironment',{workspaceId:wsKey,
            resources:n%4===0?[{kind:'dir',path:base}]:[{kind:'dir',path:base},{kind:'dir',path:extra}]})
        : call('workspace/rename',{workspaceId:wsKey,title:'ic-ws-rename-'+n})
      const tasks=second?[b,a]:[a,b]
      const result=await Promise.race([
        Promise.all(tasks),
        new Promise((_,reject)=>setTimeout(()=>reject(new Error('fork/workspace deadlock after 5s')),5000)),
      ])
      const forkResult=result[second?1:0], workspaceResult=result[second?0:1]
      assert.ok(forkResult.sessionId)
      assert.ok(workspaceResult.workspace.workspaceId)
      wsKey=workspaceResult.workspace.workspaceId
      if(lockedEdit){
        const roots=await call('session/roots',{sessionId:id})
        assert.deepEqual([...roots].sort(), (n%4===0?[base]:[base,extra]).sort())
      }else assert.equal(workspaceResult.workspace.title,'ic-ws-rename-'+n)
    }
    await run(n%2===1,n%2===0)
    const listed=await call('icode/chats')
    assert.equal(listed.length,n+2)
  }
  assert.equal((await call('backend/info')).compatibility.ok,true)
  assert.equal(await chat(id,'remember-me'),'RECALLED-917')
})

test('image choice checks uploads and inline references without consuming or sending either',async t=>{
  const {fx,call,session,prompt,done}=await runtime(t)
  const {sessionId:id}=await call('session/create',{cwd:fx.cwd})
  const data='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  writeFileSync(join(fx.cwd,'photo.png'),Buffer.from(data,'base64'))
  const image=await session(id,'upload',{name:'a.png',mediaType:'image/png',data})
  const content=[{type:'text',text:'sample @photo.png'},{type:'file',receiptId:image.receiptId}]
  for(let i=0;i<2;i++){
    const decision=await prompt(id,'',{content,imageMode:'ask'})
    assert.equal(decision.accepted,false)
    assert.equal(decision.imageChoice.count,2)
    assert.deepEqual(decision.imageChoice.options.map(v=>v.id),['ic-alt'])
  }
  assert.equal(fx.model.calls.length,0)
  assert.equal((await session(id,'monitor')).nativeId,null)
  await prompt(id,'',{content,imageMode:'paths'})
  await done(id)
  const send=JSON.stringify(fx.model.calls.at(-1).messages)
  assert.match(send,/photo\.png/)
  assert.match(send,/a\.png/)
  assert.doesNotMatch(send,/@photo|data:image\//)
  await assert.rejects(prompt(id,'',{content,imageMode:'paths'}),/附件/)
})

test('iCode admits vision input, validates file receipts, and replays image bytes across restart',async t=>{
  const {fx,open,call,session,prompt,done}=await runtime(t)
  const {sessionId:id}=await call('session/create',{cwd:fx.cwd})
  const req=(method,args)=>session(id,method,args)
  const tiny='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  await assert.rejects(req('upload',{mediaType:'image/png',data:'YWJj'}))
  const file=await req('upload',{name:'../notes test.txt',data:Buffer.from('important 918').toString('base64')})
  assert.equal(file.file.name,'notes test.txt')
  const image=await req('upload',{name:'example-test.png',mediaType:'image/png',data:tiny})
  const content=[{type:'text',text:'see files'},{type:'file',receiptId:image.receiptId},{type:'file',receiptId:file.receiptId}]
  await assert.rejects(prompt(id,'',{content}),/视觉/)
  await req('selectModel',{provider:'icode',model:'ic-alt'})
  await prompt(id,'',{content})
  await done(id)
  assert.match(JSON.stringify(fx.model.calls.at(-1).messages),/data:image\/png;base64,/)
  assert.match(JSON.stringify(fx.model.calls.at(-1).messages),/notes test\.txt/)
  await assert.rejects(prompt(id,'',{content}),/附件/)
  await open()
  const records=(await req('events')).records
  assert.deepEqual(records.find(r=>r.event.type==='user/message').event.data.content.map(x=>x.type),['text','image','file'])
  assert.equal((await req('attachment',{attachment:image.image})).data,tiny)
  const {sessionId:another}=await call('session/create',{cwd:fx.cwd})
  await assert.rejects(session(another,'attachment',{attachment:image.image}))
})
