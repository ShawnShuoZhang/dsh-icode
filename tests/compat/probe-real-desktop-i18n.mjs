// t49 real Desktop English/Chinese evidence: switch the isolated real DSH
// Desktop plugin UI from zh to en through /language, scan key plugin panels for
// Chinese leakage, refresh the real Electron renderer, and fully restart
// Desktop with stored en preference winning over --lang=zh-CN.
import assert from 'node:assert/strict'
import {mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {until} from '../runtime.js'
import {
  icodeFrame,launchDesktop,openRealGuiFixture,visible,
} from './real-gui-harness.mjs'

const evidenceDir=process.env.DSH_T49_EVIDENCE_DIR||join(process.cwd(),'.local','t49-i18n-evidence')
mkdirSync(evidenceDir,{recursive:true})
const {rt,fx,desktopEnv,userData,setup}=await openRealGuiFixture()
let desk,failed=null
const report={probe:'DSH-OPS-11 real Desktop',node:rt.node,dshCli:rt.info,dshExe:rt.exe,phases:{},scans:[],leaks:[]}
const HAN=/[\u3400-\u9fff]+/g
let reloadToken=null
async function start(){
  desk=await launchDesktop({exe:rt.exe,env:{...desktopEnv},userData,cwd:fx.cwd,
    transientProtocol:!setup.previous.trim()})
  await visible(desk.page,'DSH test')
  await desk.page.locator('[data-backend=icode]').first().click()
  await desk.ic.locator('[data-composer-input][contenteditable=true]').first().waitFor({timeout:18000})
  await until(()=>icodeFrame(desk.page),'Desktop iFrame',8000)
}
async function stop(){if(desk){await desk.stop();desk=undefined};await delay(600)}
async function state(){
  try{
    const f=icodeFrame(desk.page);if(!f)return null
    return await f.evaluate(()=>({
      active:window.dshIcode.panel.service('locale').getSnapshot().active,
      locales:window.dshIcode.panel.service('locale').getSnapshot().locales.map(l=>({id:l.id,label:l.label})),
      innerLang:document.documentElement.lang,i18nActive:window.__DSH_ICODE_I18N__.active,
      rendered:window.__DSH_ICODE_I18N__.rendered,native:window.__DSH_ICODE_I18N__.native,
      bound:window.__DSH_ICODE_I18N__.bound,
      title:window.dshIcode.t('k0116'),reloadToken:window.__T49_DESKTOP_RELOAD_TOKEN__??null,
    }))
  }catch{return null}
}
function scan(label,text,allowed=[],assertClean=true){
  const allow=new Set(['中文',...allowed])
  const found=[...new Set(text.match(HAN)||[])]
  const leaks=found.filter(t=>!allow.has(t))
  report.scans.push({label,tokens:found,leaks})
  for(const token of leaks)report.leaks.push({label,token})
  if(assertClean)assert.deepEqual(leaks,[],label+' English Desktop UI leaked Chinese: '+JSON.stringify(found)+' excerpt '+JSON.stringify(text.replace(/\s+/g,' ').slice(-700)))
}
async function scanPage(label){
  const s=await state();assert.equal(s?.active,'en')
  const allowed=s.locales.map(l=>l.label).flatMap(x=>x.match(HAN)||[])
  scan(label+':inner',await desk.ic.locator('body').innerText(),allowed)
  scan(label+':outer',await desk.page.locator('body').innerText(),allowed.filter(x=>['中文','日本語'].includes(x)))
}
async function backendLocale(){
  return icodeFrame(desk.page).evaluate(async()=>{
    const api=window.dshIcode
    const info=await api.request('config/settings',{sessionId:api.panel.current()})
    return {uiLocale:info.fields.find(f=>f.key==='ui.locale')?.value,infoLocale:(await api.request('backend/info',{refresh:false})).locale}
  })
}
async function waitReloaded(){
  await until(async()=>{
    const s=await state();if(!s||s.active!=='en'||s.rendered!=='en'||s.reloadToken!==null)return false
    return await desk.ic.locator('[data-composer-input][contenteditable=true]').first().isVisible().catch(()=>false)
  },'Desktop iFrame en rebuilt',18000)
  await delay(500)
}
try{
  await start()
  await delay(1600)
  const firstState=await state()
  report.phases.initialProbe={state:firstState,console:desk.consoleMessages.filter(m=>/dsh-icode|locale:/.test(m.text)).slice(-8)}
  console.log('I18N_DESKTOP_INITIAL_PROBE '+JSON.stringify(report.phases.initialProbe))
  await until(async()=>{const s=await state();return s&&s.active==='zh'},'real Desktop initial zh',12000)
  report.phases.initialZh={state:await state(),pid:desk.pid}
  await scan('zh-initial:inner',await desk.ic.locator('body').innerText(),['中文'],false)
  // Explicitly switch Desktop UI to English through the real /language panel.
  const f=icodeFrame(desk.page)
  await f.evaluate(()=>window.dshIcode.panel.run('/language'))
  const before=await state();const en=before.locales.find(l=>l.id==='en');assert.ok(en)
  const willReload=before.rendered!=='en'
  if(willReload)await f.evaluate(token=>{window.__T49_DESKTOP_RELOAD_TOKEN__=token},Date.now())
  await desk.ic.getByRole('button',{name:en.label,exact:true}).first().click()
  await delay(800)
  if(willReload)await waitReloaded()
  else await until(async()=>{
    const s=await state()
    return s&&s.active==='en'&&s.rendered==='en'&&s.bound&&await desk.ic.locator('[data-composer-input][contenteditable=true]').first().isVisible().catch(()=>false)
  },'Desktop iFrame en official',18000)
  const enBackend=await backendLocale();assert.equal(enBackend.uiLocale,'en');assert.equal(enBackend.infoLocale,'en')
  await until(async()=>{const t=await desk.page.evaluate(()=>document.documentElement.lang);return t==='en'},'outer Desktop DSH lang en',12000)
  await scanPage('desktop-en-shell')
  report.phases.switchEn={state:await state(),backend:enBackend,pid:desk.pid,outerLang:await desk.page.evaluate(()=>document.documentElement.lang)}
  await desk.page.screenshot({path:join(evidenceDir,'desktop-i18n-en.png'),timeout:8000})
  console.log('I18N_DESKTOP_SWITCH_EN_OK '+JSON.stringify(report.phases.switchEn))

  // Key plugin panels through the public command entry while Desktop is en.
  const names=[]
  for(const name of ['settings','models','tools','workflow','sessions','guide','diagnostics','usage','trajectory','plugins']){
    try{
      await icodeFrame(desk.page).evaluate(n=>window.dshIcode.panel.run('/'+n),name)
      await delay(280)
      const s=await state();const allowed=(s?.locales||[]).map(l=>l.label).flatMap(x=>x.match(HAN)||[])
      scan('desktop-en-/'+name,await desk.ic.locator('body').innerText(),allowed)
      names.push(name)
    }finally{await icodeFrame(desk.page).evaluate(()=>{try{window.dshIcode.panel.close()}catch{}}).catch(()=>{});await delay(180)}
  }
  report.phases.panels={count:names.length,names}
  console.log('I18N_DESKTOP_PANELS_OK '+JSON.stringify(report.phases.panels))

  // Real Electron renderer refresh keeps stored en and English rebuild.
  await desk.page.reload({waitUntil:'domcontentloaded'})
  await desk.page.getByText('DSH test',{exact:true}).first().waitFor()
  await desk.ic.locator('[data-composer-input][contenteditable=true]').first().waitFor({timeout:18000})
  await until(async()=>{const s=await state();return s&&s.active==='en'&&s.rendered==='en'},'Desktop refresh en',15000)
  await scanPage('desktop-en-refresh');assert.equal((await backendLocale()).uiLocale,'en')
  report.phases.refreshEn={state:await state(),backend:await backendLocale(),pid:desk.pid}
  console.log('I18N_DESKTOP_REFRESH_EN_OK '+JSON.stringify(report.phases.refreshEn))

  // Full Desktop quit/relaunch with same isolated userData and --lang=zh-CN:
  // stored en preference must win and plugin plain DOM must rebuild English.
  const oldPid=desk.pid;await stop();await delay(900)
  await start()
  await until(async()=>{const s=await state();return s&&s.active==='en'&&s.rendered==='en'&&s.reloadToken===null},'Desktop restart stored en restored',20000)
  await until(async()=>{const t=await desk.page.evaluate(()=>document.documentElement.lang);return t==='en'},'Desktop outer lang en after restart',12000)
  assert.equal((await backendLocale()).uiLocale,'en')
  await scanPage('desktop-en-restart')
  report.phases.restartEn={state:await state(),backend:await backendLocale(),oldPid,newPid:desk.pid,outerLang:await desk.page.evaluate(()=>document.documentElement.lang)}
  await desk.page.screenshot({path:join(evidenceDir,'desktop-i18n-en-restart.png'),timeout:8000})
  console.log('I18N_DESKTOP_RESTART_EN_OK '+JSON.stringify(report.phases.restartEn))
  assert.deepEqual(desk.errors,[],'Desktop real i18n probe must have no page errors')
  report.result='REAL_DESKTOP_I18N_OK'
  writeFileSync(join(evidenceDir,'desktop-i18n-report.json'),JSON.stringify(report,null,2))
  console.log('REAL_DESKTOP_I18N_OK '+JSON.stringify({result:report.result,node:report.node,phases:report.phases,scans:report.scans.length,leaks:report.leaks}))
}catch(error){
  failed=error;report.result='FAILED';report.error=String(error?.stack||error);report.pageErrors=desk?.errors||[]
  try{writeFileSync(join(evidenceDir,'desktop-i18n-report.json'),JSON.stringify(report,null,2))}catch{}
  console.error('REAL_DESKTOP_I18N_FAIL',error?.stack||error)
  try{console.error('PARTIAL '+JSON.stringify(report))}catch{}
  try{if(desk)await desk.page.screenshot({path:join(evidenceDir,'desktop-i18n-failure.png'),timeout:8000})}catch{}
}finally{
  try{await stop()}catch{}
  try{fx.close()}catch{}
}
if(failed)process.exitCode=1
process.exit(failed?1:0)
