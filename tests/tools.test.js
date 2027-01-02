import assert from 'node:assert/strict'
import {join} from 'node:path'
import test from 'node:test'
import {DshTools,safeModeGuidance} from '../src/tools.js'
import {DshHostRuntime} from '../src/host-runtime.js'
import {fileScope} from '../src/files.js'
import {resolveTerminalModules} from '../src/terminal.js'

function definition(name, extra={}) {
  return {name,description:'Example',parameters:{type:'object'},output:{},execute(){},...extra}
}
function registry(entries=null) {
  const map = entries || new Map([
    ['demo',definition('demo',{host:'independent'})],
    ['spare',definition('spare',{host:'independent'})],
    ['team_task_create',definition('team_task_create',{host:'independent'})],
    ['team_task_list',definition('team_task_list',{host:'independent'})],
    ['team_task_get',definition('team_task_get',{host:'independent'})],
    ['team_task_update',definition('team_task_update',{host:'independent'})],
    ['agent_teams_claim_task',definition('agent_teams_claim_task',{host:'independent'})],
    ['agent_teams_update_task',definition('agent_teams_update_task',{host:'independent'})],
    ['session_search',definition('session_search')],
    ['terminal_open',definition('terminal_open')],
    ['bash',definition('bash',{host:'bound'})],
    ['write',definition('write',{host:'explicit'})],
    ['cua_run_code',definition('cua_run_code')],
    ['ops_grep',definition('ops_grep')],
    ['timeline_read',definition('timeline_read')],
    ['document_render',definition('document_render')],
    ['sidebar_open',definition('sidebar_open',{host:'independent'})],
    ['render_ui',definition('render_ui')],
    ['validate_dsh_ui',definition('validate_dsh_ui')],
    ['write_visual_file',definition('write_visual_file')],
    ['read',definition('read',{host:'bound'})],
    ['glob',definition('glob',{host:'bound'})],
    ['load_workspace_dependencies',definition('load_workspace_dependencies')],
    ['mover_list_sessions',definition('mover_list_sessions')],
    ['mover_doctor',definition('mover_doctor')],
    ['mover_create_workspace',definition('mover_create_workspace')],
    ['mover_move_session',definition('mover_move_session')],
    ['remote_ssh_profiles',definition('remote_ssh_profiles')],
    ['remote_ssh_exec',definition('remote_ssh_exec')],
    ['mcp__notion__search',definition('mcp__notion__search')],
    ['mcp__notion__load_tools',definition('mcp__notion__load_tools')],
    ['skill',definition('skill')],
    ['mystery_plugin_tool',definition('mystery_plugin_tool')],
  ])
  return {
    map,
    get:name=>map.get(name),
    getAll:()=>[...map.values()],
    remove:name=>map.delete(name),
    async execute({calls,signal,agent}) {
      signal.throwIfAborted()
      assert.equal(agent,undefined)
      assert.equal(calls.length,1)
      assert.equal(calls[0].type,'tool-call')
      const entry=map.get(calls[0].name)
      assert.ok(entry)
      if(entry.executeResult)return {results:[{result:entry.executeResult(JSON.parse(calls[0].arguments))}]}
      return {results:[{result:{isError:false,value:'internal',content:[
        {type:'text',text:'public'}, {type:'image',data:'unavailable'}, {type:'text',text:'value'},
      ]}}]}
    },
  }
}

test('default catalog is open for portable plugin/registered tools; host/session-state families stay hidden', () => {
  const tools=new DshTools(registry())
  const names=tools.catalog().map(t=>t.name).sort()
  assert.deepEqual(names,[
    'demo','load_workspace_dependencies','mcp__notion__search','mover_create_workspace',
    'mover_doctor','mover_list_sessions','mystery_plugin_tool','remote_ssh_exec',
    'remote_ssh_profiles','render_ui','sidebar_open','skill','spare','validate_dsh_ui',
    'write_visual_file',
  ])
  const summary=tools.status().summary
  assert.equal(tools.status().mode,'default-open')
  assert.equal(tools.status().source,'dsh-icode config.tools')
  assert.equal(tools.status().allow,null)
  assert.deepEqual(tools.status().deny,[])
  assert.match(summary,/默认开放可独立使用的 DSH 注册\/插件工具/)
  assert.match(summary,/deny/)
  const hidden=['team_task_create','team_task_list','team_task_get','team_task_update','agent_teams_claim_task','agent_teams_update_task','session_search','terminal_open','bash','write','read','glob','cua_run_code','ops_grep','timeline_read','document_render','mover_move_session','mcp__notion__load_tools']
  for(const name of hidden) assert.ok(!names.includes(name),name+' must stay hidden by default')
})

test('real DSH metadata shape: independent team_task_* host tools stay hidden by default, explicit allow opts in and deny wins', async () => {
  const reg=registry()
  // Real DSH 0.4.0-rc.2 registry survey: team_task_* carry host:'independent'.
  for(const name of ['team_task_create','team_task_list','team_task_get','team_task_update']) assert.equal(reg.get(name).host,'independent')
  const tools=new DshTools(reg)
  assert.ok(!tools.catalog().some(t=>t.name==='team_task_create'))
  await assert.rejects(tools.execute('team_task_create',{},new AbortController().signal),/不可用或未授权/)
  const opted=new DshTools(reg,{allow:['team_task_create','team_task_list','demo','spare'],deny:['team_task_list']})
  assert.deepEqual(opted.catalog().map(t=>t.name),['demo','spare','team_task_create'])
  await assert.rejects(new DshTools(reg,{allow:['team_task_create'],deny:['team_task_create']}).execute('team_task_create',{},new AbortController().signal),/不可用或未授权/)
  for(const name of ['session_search','agent_teams_claim_task','terminal_open','ops_grep','mcp__notion__load_tools','schedule_create','subagent_fork','create_goal','present','read_image','timeline_tree','timeline_tasks','timeline_read','document_render','mover_move_session','web_search','send_message']) {
    const hidden=new DshTools({get:()=>({name,host:'independent'}),getAll:()=>[{name,host:'independent'}]})
    assert.deepEqual(hidden.catalog(),[],name+' must stay hidden by default despite independent metadata')
  }
  for(const name of ['remote_ssh_profiles','remote_ssh_exec','mcp__notion__search','skill','mover_list_sessions','mover_doctor','mover_create_workspace','load_workspace_dependencies','render_ui','validate_dsh_ui','write_visual_file','sidebar_open']) {
    const portable=new DshTools({get:()=>({name,host:'independent'}),getAll:()=>[{name,host:'independent'}]})
    assert.deepEqual(portable.catalog().map(t=>t.name),[name],name+' must remain available without manual allow')
  }
})

test('DSH presentationMeta crosses the bridge for rendered GenUI tools', async () => {
  const reg=registry()
  const spec={title:'Release',gap:12,items:[{type:'callout',content:'Ready',tone:'success'}]}
  reg.map.get('render_ui').executeResult=()=>({isError:false,value:'rendered',
    content:[{type:'text',text:'[genui-render]\nstatus=rendered\nrendered=1'}],meta:spec})
  reg.map.get('demo').executeResult=()=>({isError:false,value:'plain',content:[{type:'text',text:'plain'}]})
  const tools=new DshTools(reg)
  const result=await tools.execute('render_ui',{spec},new AbortController().signal)
  assert.deepEqual(result.meta,spec)
  assert.match(result.content[0].text,/status=rendered/)
  // Tools without presentationMeta keep their existing plain-text return.
  assert.equal(await tools.execute('demo',{},new AbortController().signal),'plain')
})

test('a live DSH HostRuntime exposes the agent-scoped tool set by default', async () => {
  const reg=registry()
  const runtime={
    available:context=>!!context?.sessionId,
    catalog:async()=>[...reg.map.values()],
    definition:async name=>reg.get(name),
  }
  const tools=new DshTools(reg,{},null,null,runtime)
  const names=(await tools.catalog({sessionId:'icode-session'})).map(t=>t.name)
  assert.ok(names.includes('bash'))
  assert.ok(names.includes('read'))
  assert.ok(names.includes('timeline_read'))
  assert.ok(names.includes('team_task_create'))
  assert.ok(names.includes('render_ui'))
  assert.ok(tools.allowed(reg.get('bash'),{sessionId:'icode-session'}))
  // Without a session-backed runtime the legacy conservative fallback stays.
  assert.ok(!tools.allowed(reg.get('bash'),{}))
})

test('explicit allow/deny/disabled/unload/abort enforced; allow narrows default-open to a whitelist', async () => {
  const reg=registry()
  const sig=new AbortController().signal
  const tools=new DshTools(reg,{allow:['demo','spare','bash'],deny:['spare']}, {readImage:async()=>({ref:{name:'x',mediaType:'image/png'},data:Buffer.from('x')})})
  assert.deepEqual(tools.catalog().map(t=>t.name),['demo','bash'])
  assert.equal(tools.status().mode,'explicit-allow')
  await assert.rejects(tools.execute('spare',{},sig),/不可用或未授权/)
  await assert.rejects(tools.execute('agent_teams_claim_task',{},sig),/不可用或未授权/)
  await assert.rejects(tools.execute('demo',{},AbortSignal.abort()),{name:'AbortError'})
  await assert.rejects(new DshTools(reg,{enabled:false},{readImage:async()=>{}}).execute('demo',{},sig),/不可用或未授权/)
  assert.deepEqual(new DshTools(reg,{allow:[]}).catalog(),[])
  reg.remove('demo')
  await assert.rejects(tools.execute('demo',{},sig),/不可用或未授权/)
  assert.ok(!tools.catalog().some(t=>t.name==='demo'))
})

test('only model-facing text is returned; text+image/file requires attachments and never silently drops bytes', async () => {
  const attachments={readImage:async ref=>({ref:{name:ref.name||'x',mediaType:ref.mediaType||'image/png'},data:Buffer.from('img')}),
    imageHostPath:()=>undefined,fileHostPath:()=>undefined}
  const tools=new DshTools(registry(),{allow:['demo']},attachments)
  await assert.rejects(tools.execute('demo',{word:'你好'},new AbortController().signal),/缺少附件引用/)
  const plain=registry(); plain.map.get('demo').executeResult=()=>({isError:false,content:[{type:'text',text:'public'},{type:'text',text:'value'}]})
  assert.equal(await new DshTools(plain,{allow:['demo']},attachments).execute('demo',{word:'你好'},new AbortController().signal),'public\nvalue')
  await assert.rejects(new DshTools(registry(),{allow:['demo']}).execute('demo',{},new AbortController().signal),/附件服务不可用/)
})

test('tool failures propagate readable error info; registry faults and getAll conflicts degrade with visible status', async () => {
  const reg=registry()
  reg.map.get('demo').executeResult=()=>({isError:true,error:{message:'',info:{code:'DENIED',reason:'审批策略拒绝'}},content:[]})
  const tools=new DshTools(reg,{allow:['demo']},{readImage:async()=>{}})
  await assert.rejects(tools.execute('demo',{},new AbortController().signal),/审批策略拒绝/)
  const broken=registry(); broken.getAll=()=>{throw new Error('ToolCompositionError: duplicate tool name')}
  const degraded=new DshTools(broken,undefined,{}, {warn(){}})
  assert.deepEqual(degraded.catalog(),[])
  assert.match(degraded.status().problem,/duplicate tool name/)
  assert.match(degraded.status().summary,/iCode 原生功能仍可用/)
  broken.get=()=>{throw new Error('ToolRegistryUnavailableError: root unloaded')}
  await assert.rejects(degraded.execute('demo',{},new AbortController().signal),/DSH 工具服务不可用.*root unloaded/)
  const missing=new DshTools(undefined,undefined,{}, {warn(){}})
  assert.deepEqual(missing.catalog(),[])
  assert.ok(missing.status().problem)
})

test('agentless DSH each-ask is documented in status/UI data and fails closed with readable guidance without executing a body', async () => {
  const reg=registry()
  let bodyCalls=0
  reg.map.get('demo').execute=()=>{ bodyCalls++ }
  reg.map.get('demo').executeResult=()=>({isError:true,content:[{type:'text',text:'tool "demo" requires approval, but the call has no agent to route it through'}],
    error:{message:'tool "demo" requires approval, but the call has no agent to route it through',info:{code:'APPROVAL_UNAVAILABLE'}}})
  const warnings=[]
  const tools=new DshTools(reg,{allow:['demo']},{}, {warn:m=>warnings.push(String(m))})
  const status=tools.status()
  assert.deepEqual(status.approval,{agentless:true,eachAsk:'unsupported-without-agent',code:'APPROVAL_UNAVAILABLE',message:status.approval.message})
  assert.match(status.approval.message,/无 Agent 时不支持 DSH each-ask/)
  assert.match(status.approval.message,/APPROVAL_UNAVAILABLE/)
  assert.match(status.approval.message,/工具未执行/)
  assert.match(status.approval.message,/DSH 原标签/)
  assert.match(status.summary,/不支持 DSH each-ask/)
  const sig=new AbortController().signal
  await assert.rejects(tools.execute('demo',{},sig),error=>{
    assert.match(error.message,/^无 Agent 时不支持 DSH each-ask/)
    assert.match(error.message,/APPROVAL_UNAVAILABLE/)
    assert.match(error.message,/工具未执行/)
    assert.match(error.message,/DSH 原标签/)
    assert.match(error.message,/has no agent to route it through/)
    return true
  })
  await assert.rejects(tools.execute('demo',{},sig),/请.*DSH 原标签|请在 DSH 原标签/)
  assert.equal(bodyCalls,0,'policy-denied each-ask must never execute the tool body')
  assert.equal(warnings.length,1,'agentless each-ask boundary diagnostic is logged once, not per call')
  assert.equal(tools.status().problem,'','a policy denial is not a registry failure')
})

test('safe mode keeps its explanation/mode/summary after a real catalog read even when explicit allow is configured', () => {
  const reg=registry()
  const warnings=[]
  const tools=new DshTools(reg,{enabled:true,allow:['demo'],safeMode:true},undefined,{warn:m=>warnings.push(String(m))})
  tools.note(safeModeGuidance())
  assert.deepEqual(tools.catalog(),[],'safe mode must not expose catalog entries even with explicit allow')
  const status=tools.status()
  assert.equal(status.enabled,false)
  assert.equal(status.mode,'safe-mode')
  assert.equal(status.problem,safeModeGuidance())
  assert.match(status.problem,/安全模式已启用/)
  assert.match(status.problem,/DSH_ICODE_SAFE_MODE=1/)
  assert.match(status.problem,/非 config\.tools\.enabled 配置/)
  assert.match(status.summary,/DSH 工具桥已关闭/)
  assert.match(status.summary,/DSH_ICODE_SAFE_MODE=1/)
  assert.doesNotMatch(status.summary,/config\.tools\.enabled=false/)
  assert.deepEqual(status.allow,['demo'],'configured allow is reported but not applied under safe mode')
  assert.deepEqual(status.deny,[])
  assert.equal(tools.allowed(reg.get('demo')),false)
  assert.ok(warnings.some(line=>line.includes('安全模式已启用')),'Host diagnostic must be logged')
})

test('native workspace roots are authoritative for the file panel', async () => {
  const worker = {call: async (method,req) => {
    assert.equal(method,'session/roots')
    assert.equal(req.sessionId,'test')
    return [import.meta.dirname]
  }}
  const scope = (path,options) => fileScope(worker,{workspaceFileScopeId:'test',location:{path},options})
  const actual = await scope(import.meta.filename)
  assert.equal(actual.location.path,import.meta.filename)
  await assert.rejects(scope(join(import.meta.dirname,'../package.json')),/工作区之外/)
  await assert.rejects(scope('../package.json',{baseFile:import.meta.filename}),/工作区之外/)
  await assert.rejects(scope('file.txt'),/绝对路径/)
})

test('terminal dependency resolution reports a readable degradation when no Host anchor provides node-pty/xterm',()=>{
  const temp=join(import.meta.dirname,'fixtures','missing-terminal-modules')
  assert.throws(()=>resolveTerminalModules([join(temp,'anchor.js')]),
    error=>/DSH 终端依赖不可用（node-pty \/ @xterm）/.test(error.message)&&/请在 DSH 标签使用终端/.test(error.message)&&/MODULE_NOT_FOUND/.test(error.message))
})

test('DshTools marks post-policy DSH tool failures model-visible with structured codes, while keeping host pipeline faults internal', async () => {
  const reg=registry()
  reg.map.set('agent_teams_status',definition('agent_teams_status'))
  reg.map.set('get_goal',definition('get_goal'))
  reg.map.get('agent_teams_status').executeResult=()=>({
    isError:true,
    content:[{type:'text',text:'Error: you do not lead or belong to any active team yet'}],
    error:{message:'you do not lead or belong to any active team yet'},
  })
  reg.map.get('get_goal').executeResult=()=>({
    isError:true,
    content:[{type:'text',text:'Error: goal tools require the exact live calling agent inside its active driver'}],
    error:{message:'goal tools require the exact live calling agent inside its active driver',info:{name:'HarnessError',code:'GOAL_TOOL_DRIVER_REQUIRED'}},
  })
  const sig=new AbortController().signal
  const tools=new DshTools(reg,{allow:['agent_teams_status','get_goal','demo']})
  await assert.rejects(tools.execute('agent_teams_status',{},sig),error=>{
    assert.equal(error.modelVisible,true)
    assert.equal(error.message,'Error: you do not lead or belong to any active team yet')
    return true
  })
  await assert.rejects(tools.execute('get_goal',{},sig),error=>{
    assert.equal(error.modelVisible,true)
    assert.equal(error.message,'Error: goal tools require the exact live calling agent inside its active driver (GOAL_TOOL_DRIVER_REQUIRED)')
    return true
  })
  await assert.rejects(tools.execute('spare',{},sig),error=>{
    assert.equal(error.modelVisible,true)
    assert.match(error.message,/不可用或未授权/)
    return true
  })
  const failingRuntime={
    available:ctx=>!!ctx?.sessionId,
    definition:async name=>reg.get(name),
    execute:async()=>{throw new Error('DSH host pipeline failed: internal socket path /secret')},
  }
  const bridged=new DshTools(reg,{},null,{warn(){}},failingRuntime)
  await assert.rejects(bridged.execute('demo',{},sig,{sessionId:'icode-1'}),error=>{
    assert.notEqual(error.modelVisible,true,'unexpected Host runtime crashes must not leak to the model')
    assert.match(error.message,/DSH host pipeline failed/)
    return true
  })
})

test('DshHostRuntime executes tools inside agents.withInitiator and captures agent-scoped ToolStep', async () => {
  const def=definition('probe_tool')
  let activeInitiator=null
  let observedInitiator=null
  let observedStep=null
  const fakeAgent={id:'shadow-1'}
  const toolsService={
    getAll:agent=>{assert.equal(agent,fakeAgent);return [def]},
    execute:async({agent,toolStep})=>{
      observedInitiator=activeInitiator
      observedStep=toolStep
      assert.equal(agent,fakeAgent)
      return {results:[{result:{isError:false,content:[{type:'text',text:'ok'}]}}]}
    },
  }
  const agentsService={
    create:async({sessionId})=>({agent:fakeAgent,sessionId,async dispose(){}}),
    withInitiator:(agent,fn)=>{
      const prev=activeInitiator
      activeInitiator=agent
      return Promise.resolve().then(fn).finally(()=>{activeInitiator=prev})
    },
  }
  const runtime=new DshHostRuntime(toolsService,{warn(){}})
  runtime.attach({agents:agentsService})
  const outcome=await runtime.execute('probe_tool',{x:1},new AbortController().signal,{sessionId:'icode-1',cwd:'/tmp'})
  assert.equal(outcome.results[0].result.content[0].text,'ok')
  assert.equal(observedInitiator,fakeAgent,'tools.execute must run under agents.withInitiator(shadowAgent)')
  assert.equal(activeInitiator,null,'initiator scope must unwind after execution')
  assert.ok(observedStep?.declares(def),'ToolStep must declare the visible agent-scoped tool definition')
  await runtime.dispose()
})
