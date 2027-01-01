// Shared t48 DSH-ECO-04 scenario executed by the real Web and real Desktop
// probes. Resources live only under the isolated fixture's own DSH_HOME and
// iCode config dir; no user profile is touched.
import assert from 'node:assert/strict'
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {until} from '../runtime.js'

export async function runEcoIsolation({platform,fx,page,ic,frame,submit,png}) {
  const dshHome=fx.env.DSH_HOME, iConfig=fx.config
  const dshSkillDir=join(dshHome,'skills','dsh-only-skill')
  mkdirSync(dshSkillDir,{recursive:true})
  const DSH_DESC='DSH-only skill marker T48_DSH_SKILL_9f3a'
  const DSH_BODY='T48_DSH_ONLY_SKILL_BODY_ECO04 仅在 DSH 原标签加载'
  const dshSkillFile=join(dshSkillDir,'SKILL.md')
  writeFileSync(dshSkillFile,'---\nname: dsh-only-skill\ndescription: '+DSH_DESC+'\n---\n'+DSH_BODY+'\n')
  const hookMarker=join(fx.dir,'t48-icode-hook-marker.txt')
  const hookScript=join(fx.dir,'t48-icode-hook-script.cjs')
  writeFileSync(hookScript,"require('node:fs').writeFileSync("+JSON.stringify(hookMarker)+",'iCode-only hook fired\\n')")
  const auditFile=join(fx.dir,'dsh-eco-audit.jsonl')
  const IC_DESC='iCode-only skill marker T48_ICODE_SKILL_c41e'
  const IC_BODY='T48_ICODE_ONLY_SKILL_BODY_ECO04 仅在 iCode 标签加载'

  // 1. Add iCode-only resources through the real iCode resource RPC.
  const resources=await frame.evaluate(async ({name,desc,body,script,hook})=>{
    const api=window.dshIcode, sessionId=api.panel.current()
    const skill=await api.request('resource/save',{sessionId,kind:'skills',name,scope:'global',data:'---\nname: '+name+'\ndescription: '+desc+'\n---\n'+body+'\n',revision:'new',confirm:true})
    const saved=await api.request('resource/save',{sessionId,kind:'hooks',name:'',scope:'global',data:hook,revision:'new',confirm:true})
    const skills=await api.request('resource/list',{sessionId,kind:'skills'})
    const hooks=await api.request('resource/list',{sessionId,kind:'hooks'})
    return {skill:saved,skillPath:skill.path,hooks:hooks,skillEntries:skills.entries.map(e=>e.name),skillRoots:skills.roots,hookRoots:hooks.roots,hookFiles:hooks.files,hookExecutions:hooks.executions}
  },{name:'icode-only-skill',desc:IC_DESC,body:IC_BODY,script:hookScript,
    hook:{version:1,hooks:[{id:'t48-icode-hook',event:'user_prompt_submit',enabled:true,run:{type:'command',argv:[process.execPath,hookScript]},execution:{mode:'blocking',timeout_seconds:10}}]}})
  assert.ok(resources.skillEntries.includes('icode-only-skill'),JSON.stringify(resources.skillEntries))
  assert.deepEqual(resources.skillEntries.filter(n=>n==='dsh-only-skill'),[],'iCode skill list must not include DSH skill')
  assert.ok(resources.skillPath.replace(/\\/g,'/').startsWith(iConfig.replace(/\\/g,'/')),'iCode skill stayed under iCode config: '+resources.skillPath)
  assert.ok(!resources.skillEntries.includes('dsh-only-skill'))
  assert.ok(existsSync(hookMarker)===false,'no iCode hook may have fired before any iCode prompt')

  // 2. DSH original tab: skill catalog + explicit skill tool load, then a
  // fixture DSH hook/guard tool call. None of these may run iCode resources.
  const dshCallStart=fx.model.calls.length
  fx.model.actions=[{trigger:'T48-DSH-SKILL-LOAD',name:'skill',args:{name:'dsh-only-skill'}}]
  await submit(page,'T48-DSH-SKILL-LOAD')
  let dshSkillCall=null
  for(let i=0;i<100;i++){
    const calls=fx.model.calls.slice(dshCallStart).filter(c=>c.model==='dsh-test')
    if(calls.length>=2){
      const last=calls.at(-1)
      const tools=last.messages.filter(m=>m.role==='tool')
      if(tools.length){dshSkillCall=JSON.stringify(tools.map(m=>m.content));break}
    }
    await delay(150)
  }
  assert.ok(dshSkillCall,'DSH skill tool must return a result: '+JSON.stringify(fx.model.calls.slice(dshCallStart).map(c=>c.messages.map(m=>m.role))))
  const dshCatalog=JSON.stringify(fx.model.calls.slice(dshCallStart).filter(c=>c.model==='dsh-test').map(c=>c.messages))
  assert.ok(dshCatalog.includes('dsh-only-skill')&&dshCatalog.includes(DSH_DESC),'DSH model catalog must include DSH-only skill metadata')
  assert.ok(dshSkillCall.includes(DSH_BODY),'DSH skill tool must load DSH-only skill body: '+dshSkillCall.slice(0,800))
  assert.ok(!dshCatalog.includes('icode-only-skill')&&!dshCatalog.includes(IC_DESC)&&!dshCatalog.includes(IC_BODY),'DSH model catalog must not include iCode-only skill')
  assert.equal(existsSync(hookMarker),false,'DSH original turn must not trigger iCode-only user_prompt_submit hook')

  fx.model.actions=[{trigger:'T48-DSH-HOOK-TRIGGER',name:'test_echo',args:{text:'ECO04-DSH-HOOK'}}]
  const hookCallStart=fx.model.calls.length
  await submit(page,'T48-DSH-HOOK-TRIGGER')
  let receipt=null
  for(let i=0;i<100;i++){
    const calls=fx.model.calls.slice(hookCallStart).filter(c=>c.model==='dsh-test')
    if(calls.length>=2){
      const content=JSON.stringify(calls.at(-1).messages.filter(m=>m.role==='tool').map(m=>m.content))
      if(/DSH-ECO04-DSH-HOOK-[0-9a-f]+/.test(content)){receipt=content.match(/DSH-ECO04-DSH-HOOK-[0-9a-f]+/)[0];break}
    }
    await delay(150)
  }
  assert.ok(receipt,'DSH fixture hook/guard pipeline tool must execute once on DSH original turn')
  await delay(300)
  const dshAudit=existsSync(auditFile)?readFileSync(auditFile,'utf8').trim().split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line)):[]
  const auditNames=dshAudit.filter(e=>e.event==='body'&&e.text==='ECO04-DSH-HOOK').map(e=>e.name)
  assert.deepEqual(auditNames,['test_echo'],'DSH host hook/guard/audit must run only for DSH test_echo: '+JSON.stringify(dshAudit))
  const events=new Set(dshAudit.filter(e=>e.text==='ECO04-DSH-HOOK').map(e=>e.event))
  for(const event of ['pre-execute','guard','execute-wrapper-before','body','execute-wrapper-after','result'])assert.ok(events.has(event),'DSH hook/policy event missing '+event)
  assert.equal(existsSync(hookMarker),false,'DSH outer tool turn must still not trigger iCode-only hook')
  if(png)await png('eco-'+platform+'-dsh-original.png')

  // 3. iCode tab: /skills and /hooks UI list only iCode resources; skill load
  // and hook trigger happen in iCode only. DSH audit count stays unchanged.
  await page.locator('[data-backend="icode"]').first().click()
  await ic.getByText('ic-test',{exact:true}).first().waitFor({timeout:15000})
  await delay(500)
  const auditBeforeIcode=dshAudit.length
  await submit(ic,'/skills')
  const skillsView=ic.locator('[data-view="skills"]:visible').first();await skillsView.waitFor({timeout:10000});await delay(250)
  const skillsUi=(await skillsView.innerText()).replace(/\s+/g,' ')
  assert.ok(skillsUi.includes('icode-only-skill'),'/skills UI must list iCode-only skill: '+skillsUi.slice(0,700))
  assert.ok(!skillsUi.includes('dsh-only-skill'),'/skills UI must not list DSH-only skill: '+skillsUi.slice(0,700))
  if(png)await png('eco-'+platform+'-icode-skills.png')
  await frame.evaluate(()=>window.dshIcode.panel.close());await delay(350)

  await submit(ic,'/hooks')
  const hooksView=ic.locator('[data-view="hooks"]:visible').first();await hooksView.waitFor({timeout:10000});await delay(250)
  const hooksUi=(await hooksView.innerText()).replace(/\s+/g,' ')
  assert.ok(hooksUi.includes('t48-icode-hook'),'/hooks UI must list iCode-only hook: '+hooksUi.slice(0,900))
  assert.ok(!hooksUi.includes('dsh-only-skill'),'/hooks UI must not display DSH skill')
  if(png)await png('eco-'+platform+'-icode-hooks.png')
  await frame.evaluate(()=>window.dshIcode.panel.close());await delay(350)

  const iModelStart=fx.model.calls.length
  await submit(ic,'/icode-only-skill T48_ICODE_SKILL_TRIGGER')
  await ic.getByText('iCode OK',{exact:true}).last().waitFor({timeout:15000});await delay(350)
  const iCalls=fx.model.calls.slice(iModelStart).filter(c=>c.model==='ic-test')
  assert.ok(iCalls.length>=1)
  const iModel=JSON.stringify(iCalls.map(c=>c.messages))
  assert.ok(iModel.includes('[Skill Reference]')&&iModel.includes('icode-only-skill'),'iCode skill must expand into iCode model request: '+iModel.slice(-1000))
  assert.ok(!iModel.includes('dsh-only-skill')&&!iModel.includes(DSH_DESC)&&!iModel.includes(DSH_BODY),'iCode model request must not include DSH-only skill')
  assert.ok(!iModel.includes('ECO04-DSH-HOOK')&&!iModel.includes('t48-icode-hook-script'),'iCode model request must not include DSH hook/diagnostic content')
  const toolNames=iCalls.flatMap(c=>(c.tools||[]).map(t=>t.function.name))
  assert.ok(toolNames.includes('dsh_test_echo'),'explicit fixture allow still exposes DSH tool schema only: '+JSON.stringify(toolNames))
  const toolsOnly=JSON.stringify(iCalls.flatMap(c=>c.tools||[]))
  assert.ok(!toolsOnly.includes('dsh-only-skill')&&!toolsOnly.includes(DSH_DESC)&&!toolsOnly.includes(DSH_BODY)&&!toolsOnly.includes('t48-icode-hook'),'shared DSH tool schema must not carry DSH skills or hook content')

  for(let i=0;i<60;i++){if(existsSync(hookMarker))break;await delay(150)}
  assert.ok(existsSync(hookMarker),'iCode-only user_prompt_submit hook must fire on iCode prompt')
  await submit(ic,'T48-ICODE-NATIVE-NO-DSH-HOOK');await ic.getByText('iCode OK',{exact:true}).last().waitFor({timeout:15000});await delay(350)
  const auditAfterIcode=existsSync(auditFile)?readFileSync(auditFile,'utf8').trim().split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line)):[]
  assert.equal(auditAfterIcode.length,auditBeforeIcode,'iCode native prompts must not invoke DSH host hook/guard pipeline: '+JSON.stringify(auditAfterIcode.slice(auditBeforeIcode)))
  assert.ok(!JSON.stringify(auditAfterIcode).includes('T48-ICODE-NATIVE-NO-DSH-HOOK')&&!JSON.stringify(auditAfterIcode).includes('t48-icode-hook'))
  const hookLog=await frame.evaluate(()=>{const api=window.dshIcode;return api.request('session/hookLog',{sessionId:api.panel.current()})})
  const hookRecords=hookLog.records||hookLog.items||[]
  assert.ok(JSON.stringify(hookRecords).length>=2,'iCode hook log must record native executions: '+JSON.stringify(hookLog).slice(0,500))
  const dshFinal=fx.model.calls.filter(c=>c.model==='dsh-test')
  const dshAll=JSON.stringify(dshFinal.map(c=>c.messages))
  assert.ok(!dshAll.includes('icode-only-skill')&&!dshAll.includes(IC_DESC)&&!dshAll.includes(IC_BODY)&&!dshAll.includes('t48-icode-hook'),'DSH model requests must not include iCode-only skill/hook content')

  const report={platform,dsh:{skillFile:dshSkillFile,skillDir:join(dshHome,'skills'),hooksResource:'fixture tests/fixtures/echo/index.js DSH tools/pre-execute + guard + tools/execute/result observers',auditFile,auditEvents:[...events],receipt,skillLoad:'tool result contains DSH_ONLY_SKILL_BODY_ECO04'},
    icode:{skillPath:resources.skillPath,skillRoot:resources.skillRoots,skillList:resources.skillEntries,hookRoots:resources.hookRoots,hookFiles:resources.hookFiles,hookLogRecords:hookRecords.length,hookMarker:hookMarker,skillsUi:skillsUi.slice(0,350),hookUi:hooksUi.slice(0,350)},
    isolation:{dshSkillAbsentFromIcodeList:true,dshSkillAbsentFromIcodeUi:true,dshHooksNotRunByIcodeNative:auditAfterIcode.length===auditBeforeIcode,icodeSkillAbsentFromDshModel:true,icodeHookNotRunByDshOriginal:true,sharedToolsCarryNoSkillOrHook:true}}
  console.log('ECO_ISOLATION_OK '+JSON.stringify(report))
  return report
}
