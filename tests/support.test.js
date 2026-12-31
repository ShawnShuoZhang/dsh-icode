import {test} from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,readFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {runtime,until} from './runtime.js'

test('task files use native encoding detection without writing a file or starting a chat',async t=>{
  const {fx,call}=await runtime(t)
  const read=bytes=>call('icode/taskText',{data:bytes.toString('base64')})
  const before=await call('icode/chats')
  const text='检查任务内容 🎯\r\n第二行'
  for(const [codec,bom] of [['utf8',''],['utf16le','\ufeff'],['utf8','\ufeff']]){
    const task=await read(Buffer.from(bom+text,codec))
    assert.equal(task.text,text)
  }
  await assert.rejects(read(Buffer.from(' ')),/任务内容/)
  await assert.rejects(read(Buffer.from('%PDF-1.4')),/附件/)
  await assert.rejects(read(Buffer.alloc(1024*1024+1)),/1 MiB/)
  await assert.rejects(call('icode/taskText',{path:'example.txt'}))
  assert.deepEqual(await call('icode/chats'),before)
  assert.equal(fx.model.calls.length,0)
})

test('native theme catalog, CSS validation, protected builtins and safe custom edits',async t=>{
  const {fx,call}=await runtime(t)
  const {sessionId}=await call('session/create',{cwd:fx.cwd})
  const rpc=(action,data={})=>call('config/themes',{action,sessionId,...data})
  const settings=()=>call('config/settings',{sessionId})
  const select=async theme=>call('config/saveSettings',{sessionId,updates:{'ui.theme':theme},
    confirm:true,revision:(await settings()).revision})
  const list=await rpc('list')
  assert.ok(list.builtin.length>=20)
  assert.ok(list.folder.startsWith(fx.dir))
  for(const name of list.builtin){
    const item=await rpc('open',{name})
    assert.ok(item.builtin&&item.palette.primary)
  }
  const {data}=await rpc('open',{name:'chrys'})
  await assert.rejects(rpc('save',{name:'chrys',data,confirm:true}))
  const name='web-test'
  const custom={name,data:{...data,primary:'#4a809a'}}
  await assert.rejects(rpc('save',custom),/确认/)
  await assert.rejects(rpc('save',{...custom,name:'../invalid',confirm:true}))
  await assert.rejects(rpc('validate',{name,data:{...data,surface:'#11223344'}}))
  await assert.rejects(rpc('validate',{name,data:{...data,error:'not-color'}}))
  const result=await rpc('save',{...custom,confirm:true})
  assert.equal(result.palette.primary.toLowerCase(),'#4a809a')
  assert.ok((await settings()).fields.find(s=>s.key==='ui.theme').choices.includes(name))
  const current={...custom,revision:result.revision,confirm:true}
  const edit=await rpc('save',{...current,data:{...custom.data,primary:'#aaffcc'}})
  await assert.rejects(rpc('delete',current),/变化/)
  await select(name)
  await assert.rejects(rpc('delete',{...current,revision:edit.revision}),/其他/)
  await select('chrys')
  await rpc('delete',{...current,revision:edit.revision})
  assert.deepEqual((await rpc('list')).user,[])
})

test('effective settings in an open engine, private notifications, guides, log filtering and prompt history',async t=>{
  const rt=await runtime(t)
  const {call,chat,fx,session}=rt
  const {sessionId:id}=await call('session/create',{cwd:fx.cwd})
  const save=async updates=>call('config/saveSettings',{sessionId:id,updates,confirm:true,
    revision:(await call('config/settings',{sessionId:id})).revision})
  const notices=()=>rt.frames.filter(f=>f.event==='icode/notification').map(f=>f.args[0])
  await chat(id,'prompt-72834')
  assert.equal((await session(id,'monitor')).gitWrites,true)
  assert.equal(notices().length,1)
  assert.equal(notices()[0].type,'turn_complete')
  assert.doesNotMatch(JSON.stringify(notices()),/prompt-72834/)
  await save({'approval.allow_git_writes':false,'notifications.enabled':false})
  assert.equal((await session(id,'monitor')).gitWrites,false)
  await chat(id,'prompt-24769')
  assert.equal(notices().length,1)
  await save({'notifications.enabled':true,'notifications.suppress_when_focused':false})
  await chat(id,'prompt-348')
  assert.equal(notices().length,2)
  assert.equal(notices()[1].suppress,false)
  const guide=await call('icode/guide',{locale:'en',query:'workflow'})
  assert.ok(guide.items.length>0)
  assert.ok((await call('icode/guide',{locale:'en',id:guide.items[0].id})).body.length>0)
  await assert.rejects(call('icode/guide',{id:'../other'}),/主题/)
  assert.deepEqual((await call('icode/history',{query:'prompt-'})).items,['prompt-348','prompt-24769','prompt-72834'])
  const logs=await call('icode/logs',{level:'debug'})
  assert.ok(logs.lines.length>0)
  assert.doesNotMatch(logs.lines.join('\n'),/local-fixture|Authorization:|Bearer |prompt-72834/)
})

test('disabled native prompt history stays off for both read and write',async t=>{
  const {fx,chat,call}=await runtime(t,{setup:fx=>{fx.env.CHRYS_HISTORY_DISABLE='1'}})
  const {sessionId}=await call('session/create',{cwd:fx.cwd})
  await chat(sessionId,'do not keep')
  const page=await call('icode/history')
  assert.equal(page.enabled,false)
  assert.equal(page.items.length,0)
  assert.equal(existsSync(join(fx.config,'prompt_history.jsonl')),false)
})

test('native transfer previews, skips open sessions, copies released sessions, never overwrites and rejects stale plans',async t=>{
  const {call,chat,fx,session}=await runtime(t)
  const {sessionId:id}=await call('session/create',{cwd:fx.cwd})
  const rpc=(action,data={})=>call('icode/migration',{action,...data})
  const {root:source}=await rpc('status')
  const destination=join(fx.dir,'备份 sessions')
  const plan=()=>rpc('preview',{source,destination})
  const run=async({key})=>{
    await rpc('copy',{key,confirm:true})
    return until(async()=>{
      const {last}=await rpc('status')
      return last.key===key&&!last.running&&last
    },'migration complete')
  }
  await chat(id,'sample-27364')
  await assert.rejects(rpc('preview',{source,destination:source}))
  await assert.rejects(rpc('preview',{source,destination:join(source,'nested')}))
  const first=await plan()
  assert.equal(first.items.length,1)
  assert.ok(!existsSync(destination))
  await assert.rejects(rpc('copy',{key:first.key}),/确认/)
  const active=await run(first)
  assert.equal(active.active.length,1)
  assert.equal(active.copied.length,0)
  await assert.rejects(rpc('copy',{key:first.key,confirm:true}),/过期/)
  await session(id,'release')
  const stale=await plan()
  const copied=await run(await plan())
  assert.equal(copied.copied.length,1)
  assert.equal(copied.failed.length,0)
  const folder=join(destination,first.items[0].name)
  const envelope=readdirSync(folder).find(name=>name.endsWith('.json')&&readFileSync(join(folder,name),'utf8').includes('sample-27364'))
  assert.ok(envelope,readdirSync(folder).join(','))
  const bytes=readFileSync(join(folder,envelope))
  assert.match((await run(stale)).error,/变化/)
  await chat(id,'new entry')
  await session(id,'release')
  const present=await run(await plan())
  assert.equal(present.present.length,1)
  assert.equal(present.copied.length,0)
  assert.deepEqual(readFileSync(join(folder,envelope)),bytes)
  assert.notDeepEqual(readFileSync(join(source,first.items[0].name,envelope)),bytes)
})
