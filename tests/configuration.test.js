import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {existsSync,readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {runtime,until} from './runtime.js'

async function setup(t){
  const rt=await runtime(t)
  const {call,fx}=rt
  const {sessionId}=await call('session/create',{cwd:fx.cwd})
  const api=(method,params={})=>call(method,{sessionId,...params})
  const cfg=(key,params)=>api('config/'+key,params)
  const resource=(kind,action='list',options={})=>api('resource/'+action,{kind,...options})
  const write=(kind,name,data,scope='global')=>resource(kind,'save',{name,data,scope,confirm:true,revision:'new'})
  const editor=(type,key,copy=false)=>cfg('editor',{type,key,copy})
  const save=e=>cfg('saveProfile',{...e,confirm:true})
  const remove=e=>cfg('removeProfile',{...e,confirm:true})
  const cmd=async(line,options={})=>(await api('commands/execute',{line,...options})).result
  return {...rt,sessionId,cfg,resource,editor,save,remove,write,cmd,api}
}

test('model discovery and profile editing through iCode, stale edit rejection, no credential roundtrip',async t=>{
  const {fx,cfg,editor,save,remove,api}=await setup(t)
  const profile=await editor('model','ic-test')
  assert.ok(!JSON.stringify(profile).includes('local-fixture'))
  const result=await cfg('discoverModels',{...profile,confirm:true})
  assert.ok(result.items.includes('ic-alt'),JSON.stringify(result))
  await assert.rejects(cfg('checkConnection',{...profile}),/确认/)
  assert.equal((await cfg('checkConnection',{...profile,confirm:true})).model,'ic-test')
  assert.equal((await cfg('promptCache',profile)).offer,false)
  assert.ok(JSON.stringify(fx.model.calls.at(-1).messages).includes('Reply with OK.'))
  const changed=structuredClone(profile)
  changed.data.base_url='https://example.invalid/v1'
  await assert.rejects(save(changed),/地址/)
  profile.data.max_context_tokens=100000
  await save(profile)
  await assert.rejects(save(profile),/修改/)
  assert.match(readFileSync(join(fx.config,'models','ic-test.yaml'),'utf8'),/local-fixture/)
  const copy=await editor('model','ic-alt',true)
  assert.equal(copy.data.api_key,'')
  copy.data.api_key='fake-model-credential'
  copy.data.id='image-model'
  copy.data.name='Vision'
  await save(copy)
  assert.ok((await cfg('profiles')).models.some(m=>m.key===copy.data.id))
  const choices=(await cfg('settings')).models
  assert.deepEqual(choices.find(m=>m.id===copy.data.id),{id:'image-model',name:'Vision',model:'ic-alt'})
  assert.doesNotMatch(JSON.stringify(choices),/fake-model-credential|local-fixture/)
  const model=await editor('model','image-model')
  assert.ok(!JSON.stringify(model).includes('fake-model-credential'))
  await api('session/selectModel',{provider:'icode',model:model.key})
  await api('session/selectModel',{provider:'icode',model:'ic-test'})
  await remove(model)
  assert.ok(!existsSync(join(fx.config,'models','image-model.yaml')))
  copy.data.id='../profile'
  await assert.rejects(save(copy))
})

test('native Agent clone, custom tools, private MCP environment, activation, reload and custom profile removal',async t=>{
  const {fx,editor,save,remove,api,cmd,chat,sessionId}=await setup(t)
  const a=await editor('agent','Code',true)
  a.data.name='New-Agent'
  a.data.display_name='Review'
  a.data.instructions='Review message 421.'
  a.data.tools.mcp=[{name:'fileview',transport:'stdio',command:'node',args:['-v'],enabled:false,env:{TOKEN:'private-fixture'}}]
  a.data.skills.inline=[{name:'inline-check',instructions:'Sample text',description:'Sample description'}]
  a.data.memory.files=['GUIDE.md']
  a.data.sub_agents.max_total_concurrency=2
  writeFileSync(join(fx.cwd,'GUIDE.md'),'GUIDE-9837')
  await save(a)
  const b=await editor('agent','New-Agent')
  assert.ok(!JSON.stringify(b).includes('private-fixture'))
  b.data.description='New'
  await save(b)
  assert.match(readFileSync(join(fx.config,'agents','New-Agent.yaml'),'utf8'),/private-fixture/)
  assert.equal((await cmd('/agents New-Agent')).kind,'success')
  assert.equal(await chat(sessionId,'hello'),'iCode OK')
  assert.ok(fx.model.calls.some(c=>JSON.stringify(c.messages).includes('Review message 421.')))
  assert.ok((await api('skills/list')).skills.some(s=>s.name==='inline-check'))
  assert.equal((await cmd('/reload')).kind,'success')
  assert.equal((await cmd('/agents Code')).kind,'success')
  await remove(await editor('agent','New-Agent'))
  await assert.rejects(remove(await editor('agent','Code')))
})

test('real stdio MCP discovery, tool invocation through iCode, reply and reload',async t=>{
  const {fx,sessionId:id,editor,save,api,cfg,chat,prompt,done,answer,frames,cmd}=await setup(t)
  const a=await editor('agent','Code',true)
  a.data.name='Mcp-Agent'
  a.data.tools.mcp=[{name:'echo',transport:'stdio',command:process.execPath,
    args:[join(import.meta.dirname,'fixtures/mcp.mjs')],enabled:true}]
  const report=await cfg('checkConnection',{...a,server:'echo',confirm:true})
  assert.equal(report.server.server_name,'DSHFixture')
  assert.equal(report.server.tools[0][0],'ping_test')
  await save(a)
  await api('session/agent',{agent:a.data.name})
  const details=await api('icode/runtime')
  assert.deepEqual(details.mcp_tools.echo,['ping_test'])
  await chat(id,'startup mcp test')
  const name=fx.model.calls.at(-1).tools.map(t=>t.function.name).find(k=>k.includes('ping_test'))
  assert.ok(name)
  fx.model.actions=[{trigger:'fixture-mcp',name,args:{word:'itworks'}}]
  await prompt(id,'fixture-mcp')
  const evt=await until(()=>frames.find(e=>e.event==='approval/request'||e.event==='api-session/status'&&!e.args[1]),'MCP result')
  if(evt.request)await answer(evt.eventId,'allowed-once')
  await done(id)
  assert.match(fx.model.calls.at(-1).messages.at(-1).content,/MCP-PONG-itworks/)
  assert.equal((await cmd('/reload')).kind,'success')
  assert.deepEqual((await api('icode/runtime')).mcp_tools.echo,['ping_test'])
})

test('iCode MCP importer selects disabled services, protects fields and rechecks source before saving',async t=>{
  const {fx,editor,save,cfg}=await setup(t)
  const agent=await editor('agent','Code',true)
  agent.data.name='import-demo'
  await save(agent)
  const folder=fx.env.CLAUDE_CONFIG_DIR
  mkdirSync(folder,{recursive:true})
  const source=value=>writeFileSync(join(folder,'.claude.json'),JSON.stringify({
    mcpServers:{alpha:{command:'node',args:['-v'],env:{TOKEN:value}},beta:{command:'node',args:[]}},
  }))
  source('private-fixture')
  const options={key:'import-demo',source:'claude_code',confirm:true}
  const preview=()=>cfg('mcpImportPreview',options)
  const write=r=>cfg('mcpImport',{...options,revision:r.revision,selected:[r.items.find(i=>i.name==='alpha').id]})
  assert.ok((await cfg('mcpImportPreview')).sources.some(([id])=>id===options.source))
  const before=await preview()
  assert.equal(before.items.length,2)
  assert.ok(!JSON.stringify(before).includes('private-fixture'))
  source('changed-fixture')
  await assert.rejects(write(before),/预览/)
  await write(await preview())
  const imported=await editor('agent',options.key)
  assert.equal(imported.data.tools.mcp.length,1)
  assert.equal(imported.data.tools.mcp[0].enabled,false)
  assert.ok(!JSON.stringify(imported).includes('changed-fixture'))
  assert.ok((await preview()).items.find(i=>i.name==='alpha').conflict)
})

const EXACT_043_SETTING_KEYS=[
  'model.profile.active',
  'agent.default_profile',
  'memory.enabled',
  'model.role.approval_judge',
  'model.role.session_title',
  'session.title.auto',
  'context.warn_threshold_pct',
  'trajectory.verify_commands',
  'llm.retry.max_transient',
  'llm.credential_command.ttl_seconds',
  'tools.result.ceiling_tokens',
  'tools.search.respect_gitignore',
  'tools.image.send_limit_kb',
  'ui.theme',
  'ui.locale',
  'ui.editor.keymap',
  'workspace.mru_max_entries',
  'approval.default_mode',
  'approval.allow_git_writes',
  'approval.auto_review',
  'approval.baseline_learning_interval_replies',
  'approval.timeout_seconds',
  'ui.approval.defer_while_judging',
  'ui.prompt_shortcuts.direct_send',
  'app.dev_mode',
  'app.update_check',
  'mutations.parallel_implicit_tools',
  'mutations.coordination.enabled',
  'mutations.snapshot.max_file_mb',
  'mutations.snapshot.skip_binary',
  'workspace.change_notice.enabled',
  'workspace.change_notice.max_entries',
  'rollback.snapshots_keep',
  'mutations.snapshot.max_idle_days',
  'otel.enabled',
  'otel.sensitive_data',
  'otel.endpoint',
  'tools.ask_user.timeout_seconds',
  'tools.ask_user.inline',
  'storage.session_root_dir',
  'history.prompt.enabled',
  'ui.chat.image_graphics',
  'ui.chat.file_snapshot_inline_chars',
  'model.role.buddy',
  'log.raw_http_capture',
  'mutations.trace.mode',
  'mutations.trace.fsatrace_path',
  'workdir.config_enabled',
  'workdir.hooks_enabled',
  'sandbox.files.enabled',
  'sandbox.files.on_unavailable',
  'sandbox.files.main.allow_paths',
  'sandbox.files.commands.allow_paths',
  'sandbox.files.commands.write_paths',
  'sandbox.files.floor.extra',
  'sandbox.files.audit.redact_paths',
  'workdir.skills_enabled',
  'notifications.enabled',
  'notifications.delivery.desktop',
  'notifications.delivery.sound',
  'notifications.suppress_when_focused',
  'notifications.events.approval_required',
  'notifications.events.ask_user',
  'notifications.events.turn_complete',
  'notifications.events.turn_error',
  'tools.web_search.mode',
  'tools.web_search.num_results',
  'tools.web_search.timeout_seconds',
  'tools.web_fetch.mode',
  'tools.web_fetch.max_tokens',
  'tools.web_fetch.timeout_seconds',
  'tools.web_egress.proxy_url',
  'tools.web_egress.proxy_dns',
  'tools.web_search.custom_endpoints',
  'tools.web_search.private_origins',
  'tools.web_search.http_origins',
  'tools.web_fetch.private_origins',
  'tools.web_fetch.http_origins',
  'tools.web_fetch.allowed_origins',
  'tools.web_fetch.denied_origins',
  'sandbox.backend',
  'sandbox.enabled',
  'sandbox.url',
  'sandbox.token',
  'sandbox.network',
]

test('settings persistence, native validation, origin and full panel coverage',async t=>{
  const {cfg}=await setup(t)
  const before=await cfg('settings')
  // iCode 0.43.0 persisted field set is locked exactly (85 keys); a lower
  // bound would silently accept missing or unknown settings.
  assert.equal(before.fields.length,EXACT_043_SETTING_KEYS.length)
  assert.deepEqual(before.fields.map(s=>s.key).sort(),[...EXACT_043_SETTING_KEYS].sort())
  const notifications=before.fields.find(f=>f.key==='notifications.enabled')
  assert.equal(notifications.label,'启用通知')
  assert.equal(notifications.searchLabel,'Enable notifications')
  assert.ok(before.fields.some(f=>f.key==='approval.default_mode'&&f.risk==='DANGEROUS'))
  const update={'notifications.enabled':true,'tools.web_fetch.mode':'off'}
  await cfg('saveSettings',{revision:before.revision,confirm:true,updates:update})
  const after=await cfg('settings')
  for(const [key,value] of Object.entries(update))assert.equal(after.fields.find(s=>s.key===key).value,value)
  await assert.rejects(cfg('saveSettings',{revision:before.revision,confirm:true,updates:update}),/刷新/)
  await assert.rejects(cfg('saveSettings',{revision:after.revision,confirm:true,
    updates:{'approval.default_mode':'made-up','notifications.enabled':false}}))
  assert.equal((await cfg('settings')).fields.find(s=>s.key==='notifications.enabled').value,true)
  await cfg('saveSettings',{revision:after.revision,confirm:true,remove:Object.keys(update)})
})

test('skill discovery, explicit invocation, shortcuts, exact shell review and hook validation',async t=>{
  const {fx,write,resource,chat,sessionId,cmd,done,api}=await setup(t)
  await assert.rejects(write('skills','../bad','oops'))
  await assert.rejects(write('shortcuts','/abs/path','test'))
  await assert.rejects(write('shortcuts','rename','Reserved.'))
  await write('skills','sample-skill','---\nname: sample-skill\ndescription: Describe sample.\n---\nTest skill.')
  await write('shortcuts','sample/call','---\ndescription: simple\n---\nTest $1 $2')
  await write('shortcuts','with-shell','Value !`echo 7XYZW`')
  await write('hooks','',{version:1,hooks:[{id:'t',enabled:false,event:'user_prompt_submit',
    run:{type:'command',argv:['node','-v']}}]})
  const hooks=await resource('hooks')
  assert.equal(hooks.files[0].items[0].enabled,false)
  const h=await resource('hooks','editor')
  await assert.rejects(resource('hooks','save',{revision:h.revision,data:{version:2},confirm:true}))
  assert.ok((await resource('skills')).entries.some(e=>e.name==='sample-skill'))
  for(const tab of ['tasks','debug','hooks'])await api('session/sidebar',{tab})
  await assert.rejects(api('session/sidebar',{tab:'missing'}),/未知/)
  assert.equal((await api('session/monitor')).nativeId,null,'reading menus should not start a chat')
  await chat(sessionId,'/sample-skill do it')
  assert.match(JSON.stringify(fx.model.calls.at(-1).messages),/\[Skill Reference\]/)
  assert.ok((await cmd('/sample/call A')).ui.fields)
  await cmd('/sample/call A B')
  await done(sessionId)
  assert.ok(fx.model.calls.at(-1).messages.some(m=>m.content==='Test A B'))
  const preview=await cmd('/with-shell')
  assert.deepEqual(preview.ui.commands,['echo 7XYZW'])
  assert.ok((await cmd('/with-shell another',{approved:preview.ui.digest})).ui.commands)
  await cmd('/with-shell',{approved:preview.ui.digest})
  await done(sessionId)
  assert.ok(fx.model.calls.at(-1).messages.some(m=>m.content==='Value 7XYZW'))
  const entry=await resource('shortcuts','editor',{name:'with-shell'})
  await resource('shortcuts','delete',{name:'with-shell',revision:entry.revision,confirm:true})
  assert.ok(!existsSync(entry.path))
})

test('real local iCode plugin installation, reviewed permission plan, activation, managed shortcut and uninstall',async t=>{
  const {fx,api,cmd,sessionId,done}=await setup(t)
  const plug=p=>api('manage/plugin',Array.isArray(p)?{argv:p}:p)
  const plugin=join(fx.cwd,'ic-plugin')
  mkdirSync(plugin)
  writeFileSync(join(plugin,'icode.plugin.yaml'),JSON.stringify({plugin_api:1,id:'sample/review',version:'1.0.0',
    components:{'shortcut/review':{path:'review.md'}}}))
  writeFileSync(join(plugin,'review.md'),'---\ndescription: Demo\n---\nReview $ARGUMENTS')
  const apply=plan=>plug({handle:plan.handle,digest:plan.digest,confirm:true})
  assert.equal((await plug(['inspect',plugin])).result.manifest.id,'sample/review')
  const plan=await plug(['install',plugin,'--scope','workdir'])
  await assert.rejects(plug({handle:plan.handle,digest:plan.digest}),/确认/)
  assert.equal((await plug(['list'])).result.plugins.length,0)
  assert.ok((await apply(plan)).applied)
  await assert.rejects(apply(plan))
  assert.equal((await plug(['list'])).result.plugins[0].status,'active')
  assert.equal((await cmd('/review abc')).kind,'success')
  await done(sessionId)
  assert.ok(fx.model.calls.at(-1).messages.some(m=>m.content==='Review abc'))
  for(const op of ['disable','enable','uninstall']){
    assert.ok((await apply(await plug([op,'sample/review','--scope','workdir']))).applied)
  }
  assert.equal((await plug(['list'])).result.plugins.length,0)
})

test('native administrative commands, sandbox capabilities, approval stores, RSI lifecycle',async t=>{
  const {api}=await setup(t)
  const m=(area,op,data={})=>api('manage/run',{area,op,...data})
  const status=await m('sandbox','status')
  assert.ok(status.backends)
  for(const [area,op] of [['sandbox','grants'],['approval','list'],['baseline','list'],['rsi','list']]){
    assert.ok(Array.isArray(await m(area,op)))
  }
  await assert.rejects(m('approval','clear',{all:true}),/确认/)
  const task=await m('rsi','create',{name:'demo',confirm:true})
  const target={id:task.task_id,confirm:true}
  const {job}=await m('rsi','start',{...target,background:true})
  const result=await until(async()=>(await api('manage/poll',{job})).result,'RSI')
  assert.equal(result.status,'COMPLETED')
  assert.ok((await m('rsi','tree',target)).nodes.length>1)
  assert.ok(await m('rsi','delete',target))
})
