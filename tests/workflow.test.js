import {test} from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {runtime,until} from './runtime.js'
import {addFlow,demo,addPackage,writeOwnedWorkflow} from './workflow-fixture.js'

const agent=`from chrys.workflows import WorkflowBuilder
wf = WorkflowBuilder("Tool test")
node = wf.agent("code", profile="Code")
wf.start(node)
wf.output(node)
workflow = wf.build()
`

async function setup(t,tools){
  const rt=await runtime(t,{tools})
  const {fx,call}=rt
  let sessionId
  const create=async()=>{sessionId=(await call('session/create',{cwd:fx.cwd})).sessionId}
  await create()
  const rpc=(action,params)=>call('workflow/'+action,{sessionId,...params})
  const preview=async(workflow,id)=>{
    const {path,digest}=await rpc('inspect',{workflow,id})
    return rpc('preview',{workflow,path,digest,id,confirm:true,model:'ic-test'})
  }
  const launch=async(plan,opts={})=>{
    const {key}=await rpc('start',{token:plan.token,confirm:true,input:'loopback',timeout:50,...opts})
    const wait=(fn=()=>false)=>until(async()=>{
      const data=await rpc('status',{key})
      if(data.error)throw new Error(data.error)
      if(!data.active||fn(data))return data
    },'workflow status',30000)
    const pending=()=>wait(s=>s.requests.length)
    const answer=(request,opts)=>rpc('answer',{key,requestId:request.key,...opts})
    return {key,wait,pending,answer}
  }
  const reopen=async()=>{await rt.open();await create()}
  return {fx,rpc,preview,launch,reopen,session:(method,params)=>rt.session(sessionId,method,params)}
}

test('native workflow validation reports stages and diagnostics before starting a session',async t=>{
  const {fx,rpc}=await setup(t)
  const {workflow,path}=addFlow(fx)
  const inspect=async()=>({workflow,path,...await rpc('inspect',{workflow})})
  const ref=await inspect()
  assert.equal(ref.canChangeDirectory,false)
  await assert.rejects(rpc('validate',ref),/确认/)
  const report=await rpc('validate',{...ref,confirm:true})
  assert.equal(report.status,'pass',JSON.stringify(report.diagnostics))
  assert.equal(report.workflow.node_count,1)
  assert.deepEqual(report.stages.map(s=>s.name),['resolve','read','metadata','environment','load','graph','bindings'])
  await assert.rejects(rpc('preview',{...ref,confirm:true,directory:fx.dir}),/绑定/)
  writeOwnedWorkflow(path,'def broken syntax:/\n',fx.env.DSH_ICODE_PYTHON)
  await assert.rejects(rpc('validate',{...ref,confirm:true}),/重新读取/)
  const failed=await rpc('validate',{...await inspect(),confirm:true})
  assert.equal(failed.status,'fail')
  assert.ok(failed.diagnostics.some(d=>d.severity==='error'))
  assert.equal((await rpc('list')).sessions.length,0)
})

test('global workflow directory selection is independent, pinned, and rejects a different local definition',async t=>{
  const {fx,rpc,launch,session}=await setup(t)
  const dir=join(fx.config,'workflows'),destination=join(fx.dir,'工作流 路径'),workflow='global-flow'
  mkdirSync(dir,{recursive:true})
  mkdirSync(destination)
  writeOwnedWorkflow(join(dir,workflow+'.py'),demo,fx.env.DSH_ICODE_PYTHON)
  const ref={...await rpc('inspect',{workflow}),confirm:true,directory:destination}
  assert.equal(ref.canChangeDirectory,true)
  assert.equal(ref.origin,'global')
  const plan=await rpc('preview',ref)
  assert.equal(plan.workspace.primary_cwd,destination)
  const flow=await launch(plan)
  await flow.answer((await flow.pending()).requests[0],{answers:[{values:['elsewhere']}]})
  const result=await flow.wait()
  assert.equal(result.end.outcome,'completed')
  const history=(await rpc('list')).sessions.find(s=>s.id===result.id)
  assert.equal(history.cwd,destination)
  assert.equal((await session('monitor')).cwd,fx.cwd)
  await assert.rejects(rpc('preview',{...ref,id:result.id}),/绑定/)
  addFlow({cwd:destination},demo+'\n# shadowed',workflow)
  await assert.rejects(rpc('preview',ref),/重新读取|检查/)
  await assert.rejects(rpc('validate',ref),/重新读取|检查/)
})

test('package inspection is scoped to the reviewed source and never imports an extra file',async t=>{
  const {fx,rpc}=await setup(t)
  const {dir,workflow}=addPackage(fx)
  writeOwnedWorkflow(join(dir,'config.dat'),'do not read',fx.env.DSH_ICODE_PYTHON)
  writeOwnedWorkflow(join(dir,'source','info.py'),'raise Exception("not executed")\n# api_key=sample-placeholder',fx.env.DSH_ICODE_PYTHON)
  const {path,digest,files,readable}=await rpc('inspect',{workflow})
  assert.ok(files.includes('config.dat'))
  assert.deepEqual(readable,['source/info.py'])
  const read=(file,extra={})=>rpc('inspectFile',{workflow,path,digest,file,...extra})
  const helper=await read(readable[0])
  assert.equal(helper.masked,true)
  assert.match(helper.source,/not executed/)
  assert.doesNotMatch(helper.source,/sample-placeholder/)
  await assert.rejects(read('config.dat'))
  await assert.rejects(read('..\/unrelated.py'))
  await assert.rejects(read('source/info.py',{digest:undefined}))
  writeOwnedWorkflow(join(dir,'source','info.py'),'# changed',fx.env.DSH_ICODE_PYTHON)
  await assert.rejects(read('source/info.py'))
  await assert.rejects(rpc('preview',{workflow,path,digest,confirm:true}))
})

test('preview follows model and profile changes, immediate cancellation leaves the host usable',async t=>{
  const {fx,rpc,preview,launch,session}=await setup(t)
  const {workflow}=addFlow(fx)
  const plan=await preview(workflow)
  await session('selectModel',{provider:'icode',model:'ic-alt'})
  await assert.rejects(launch(plan),/失效/)
  const second=await preview(workflow)
  await session('reload')
  await assert.rejects(launch(second),/失效/)
  const run=await launch(await preview(workflow))
  await rpc('cancel',{key:run.key})
  assert.equal((await run.wait()).outcome,'cancelled')
  assert.equal((await rpc('list')).live.length,0)
  const next=await launch(await preview(workflow))
  await next.answer((await next.pending()).requests[0],{answers:[{values:['again']}]})
  assert.equal((await next.wait()).end.outputs[0].summary_text,'Hello again')
})

test('workflow trust, stale preview rejection, questions, replay from disk, model change, cancel, history removal',async t=>{
  const {fx,rpc,preview,launch,reopen}=await setup(t)
  const {workflow,path}=addFlow(fx)
  const {digest}=await rpc('inspect',{workflow})
  await assert.rejects(rpc('preview',{workflow,path,digest}),/确认/)
  const stale=await preview(workflow)
  writeOwnedWorkflow(path,demo+'\n# changed',fx.env.DSH_ICODE_PYTHON)
  await assert.rejects(launch(stale),/变化|重新检查/)
  const plan=await preview(workflow)
  const flow=await launch(plan)
  await assert.rejects(launch(plan),/失效/)
  const current=await flow.pending()
  const {id,run}=current
  assert.equal(current.requests[0].kind,'WorkflowNodeAskUser')
  assert.ok((await rpc('list')).live[0].pending)
  await assert.rejects(flow.answer(current.requests[0],{answers:[]}),/请回答/)
  await flow.answer(current.requests[0],{answers:[{values:['DSH']}]})
  assert.equal((await flow.wait()).end.outputs[0].summary_text,'Hello DSH')
  await reopen()
  assert.equal((await rpc('history',{id}))[0].outcome,'completed')
  const h=await rpc('history',{id,run})
  assert.equal(h.end.outputs[0].summary_text,'Hello DSH')
  const node=await rpc('history',{id,run,activation:h.attempts[0].activation_id,attempt:1})
  assert.equal(node.output.value.text,'Hello DSH')
  assert.equal(node.emits[0][1],'Reading sample')
  assert.equal((await rpc('history',{id,run,source:true})).source,demo+'\n# changed')
  await rpc('rename',{id,title:'Saved'})
  assert.equal((await rpc('list')).sessions[0].title,'Saved')
  await rpc('model',{id,model:'ic-alt'})
  const next=await preview(workflow,id)
  assert.equal(next.model,'ic-alt')
  const again=await launch(next)
  assert.equal((await again.pending()).id,id)
  await rpc('cancel',{key:again.key})
  assert.equal((await again.wait()).end.outcome,'cancelled')
  assert.equal((await rpc('history',{id})).length,2)
  await rpc('removeSource',{workflow,...await rpc('inspect',{workflow}),confirm:true})
  assert.equal(existsSync(path),false)
  assert.equal((await rpc('history',{id})).length,2)
  await rpc('delete',{id,confirm:true})
  assert.equal((await rpc('list')).sessions.length,0)
})

test('native agent workflow asks for approval, writes a file, exports traces and restores files by run',async t=>{
  const {fx,rpc,preview,launch}=await setup(t)
  const {workflow}=addFlow(fx,agent)
  const path=join(fx.cwd,'example.md')
  writeFileSync(path,'before\n')
  fx.model.actions=[{trigger:'native-edit',name:'write_file',args:{path:'example.md',content:'after\n',overwrite:true}}]
  const flow=await launch(await preview(workflow),{input:'native-edit'})
  const s=await flow.pending()
  assert.equal(s.requests[0].tool,'write_file')
  assert.equal(readFileSync(path,'utf8'),'before\n')
  await flow.answer(s.requests[0],{approve:true})
  const {id,run,end}=await flow.wait()
  assert.equal(end.outcome,'completed')
  assert.equal(readFileSync(path,'utf8'),'after\n')
  assert.match((await rpc('diff',{id})).files[0].patch,/-before\n\+after/)
  for(const format of ['json','perfetto'])JSON.parse((await rpc('trace',{id,format})).content)
  const plan=await rpc('rollback',{id,run})
  assert.deepEqual(plan.paths,[path])
  assert.equal((await rpc('rollback',{id,run,token:plan.token,confirm:true})).changed,1)
  assert.equal(readFileSync(path,'utf8'),'before\n')
})

test('workflow DSH tools are opt-in, approved by iCode and scoped to one run',async t=>{
  let hits=0
  const {fx,preview,launch}=await setup(t,{
    catalog:()=>[{name:'test_echo',description:'Test',parameters:{type:'object',properties:{text:{type:'string'}}}}],
    async execute(name,args){assert.equal(name,'test_echo');assert.equal(args.text,'demo');hits++;return 'DSH-demo-0123abcd'},
  })
  const {workflow}=addFlow(fx,agent)
  const flow=await launch(await preview(workflow),{input:'tool-test',dshTools:true})
  const current=await flow.pending()
  assert.equal(current.requests[0]?.tool,'dsh_test_echo',JSON.stringify(current.end))
  assert.equal(hits,0)
  await flow.answer(current.requests[0],{approve:true})
  assert.equal((await flow.wait()).end.outputs[0].summary_text,'DSH-demo-0123abcd')
  assert.equal(hits,1)
  const second=await launch(await preview(workflow))
  assert.equal((await second.wait()).end.outcome,'completed')
  assert.ok(!fx.model.calls.at(-1).tools.some(t=>t.function.name==='dsh_test_echo'))
})

test('workflow agent review decisions and opt-in DSH tools in a nested native sub-agent',async t=>{
  let hits=0
  const {fx,session,preview,launch}=await setup(t,{
    catalog:()=>[{name:'test_echo',description:'Test',parameters:{type:'object',properties:{text:{type:'string'}}}}],
    async execute(){hits++;return 'DSH-demo-1234abcd'},
  })
  const {workflow}=addFlow(fx,agent)
  fx.model.actions=[{trigger:'delegate-sample',name:'sub_agent',args:{action:'start',profile:'general_agent',prompt:'tool-test child'}},
    {trigger:'native-edit',name:'write_file',args:{path:'edit.md',content:'text-102',overwrite:true}}]
  await session('approval',{mode:'auto'})
  fx.model.judge={approved:false,reason:'manual required'}
  const blocked=await launch(await preview(workflow),{input:'native-edit'})
  const check=(await blocked.pending()).requests[0]
  assert.equal(check.review.reason,'manual required')
  await blocked.answer(check,{approve:false})
  assert.equal((await blocked.wait()).end.outcome,'completed')
  assert.ok(!existsSync(join(fx.cwd,'edit.md')))
  fx.model.judge.approved=true
  const clean=await launch(await preview(workflow),{input:'native-edit'})
  const result=await clean.pending()
  assert.equal(result.requests.length,0)
  assert.equal(result.end.outcome,'completed')
  assert.equal(readFileSync(join(fx.cwd,'edit.md'),'utf8'),'text-102')
  await session('approval',{mode:'manual'})
  const nested=await launch(await preview(workflow),{input:'delegate-sample',dshTools:true,dshChildren:true})
  const pending=(await nested.pending()).requests[0]
  assert.equal(pending?.tool,'dsh_test_echo')
  assert.equal(hits,0)
  await nested.answer(pending,{approve:true})
  assert.equal((await nested.wait()).end.outcome,'completed')
  assert.equal(hits,1)
})

test('interactive workflow retry, builtin workflow graph, execution and outputs',async t=>{
  const {fx,rpc,preview,launch}=await setup(t)
  const {workflow}=addFlow(fx,demo.replace('    ctx.emit','    raise ValueError("test retry")\n    ctx.emit'))
  const flow=await launch(await preview(workflow))
  const paused=n=>flow.wait(s=>s.nodes.some(node=>node.state==='awaiting_retry'&&node.attempt===n))
  const n=(await paused(1)).nodes[0]
  await rpc('retry',{key:flow.key,activation:n.activation_id,attempt:n.attempt})
  assert.equal((await paused(2)).nodes[0].attempt,2)
  await rpc('cancel',{key:flow.key})
  assert.equal((await flow.wait()).outcome,'cancelled')
  const graph=await preview('demo-workflow')
  assert.ok(graph.manifest.nodes.length>10)
  const run=await launch(graph,{input:'interactive: false\ndepth: quick'})
  const result=await run.wait()
  assert.equal(result.outcome,'completed')
  assert.match(result.end.outputs[0].summary_text,/Project tour/)
})
