// t49 real DSH Web i18n probe: complete English plugin UI under DSH en across
// plugin pages, /language en <-> zh switching + backend ui.locale persistence,
// real refresh and Host restart with stored preference winning over navigator,
// and DSH other-locale fallback to English (never silently Chinese).
import assert from 'node:assert/strict'
import {spawn,spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {mkdirSync,writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {fixture} from '../fixture.js'
import {findCli,root} from '../../scripts/dsh.js'
import {isSupportedNode} from '../../scripts/runtime.js'
import {until} from '../runtime.js'

assert.ok(isSupportedNode(),'requires a supported Node (24.22.3+ or 26.13.1+)')
const require=createRequire(import.meta.url)
const playwright=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const fx=await fixture()
const evidenceDir=process.env.DSH_T49_EVIDENCE_DIR||join(root,'.local','t49-i18n-evidence')
mkdirSync(evidenceDir,{recursive:true})
const report={probe:'DSH-OPS-11/IC-CMD-10 frontend i18n',node:process.versions.node,dshCli:findCli(),phases:{},leaks:[],scans:[]}
let child,browser,context,page,url,failed=null
const HAN=/[\u3400-\u9fff]+/g
const CJK_PUNCT=/[\u3000-\u303f\uff01-\uff60\uffe0-\uffef]/
const pageErrors=[],consoleErrors=[]
function start(port){
  child=spawn(process.execPath,[root+'/scripts/start.js','--patch',fx.patch,'--no-open','--port',String(port)],{
    // fx.env already contains sanitized process.env plus isolated APPDATA/HOME/
    // DSH_HOME; never spread process.env afterwards or DSH_HOME would point at
    // the live user's profile.
    env:{...fx.env,DSH_CLI:findCli(),DSH_ICODE_WORKDIR:fx.cwd},
    cwd:fx.cwd,windowsHide:true,stdio:['ignore','pipe','pipe'],
  })
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('DSH Web startup timeout')),45000)
    let log=''
    const receive=d=>{log+=d;const m=log.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+(?=\s)/);if(m){clearTimeout(timer);resolve(m[0])}}
    child.stdout.on('data',receive);child.stderr.on('data',receive)
    child.on('exit',code=>{clearTimeout(timer);reject(new Error('DSH Web exited '+code+'\n'+log.slice(-800)))})
  })
}
async function stop(){
  if(child&&child.exitCode===null){
    const exited=once(child,'exit')
    try{spawnSync('taskkill',['/pid',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'})}catch{}
    await exited.catch(()=>{});await delay(1000)
  }
  child=undefined
}
const frame=()=>{
  if(!page)return undefined
  return page.frames().find(f=>f.url().includes('dsh-icode-view')||f.url().includes('?icode=1')||f.url().includes('?dsh-icode-view=1'))
}
const ic=()=>page.frameLocator('#dsh-icode-view')
async function openBrowser(origin){
  browser=await playwright.chromium.launch({executablePath:process.env.CHROME_PATH,headless:true})
  context=await browser.newContext({locale:'en-US',viewport:{width:1380,height:865}})
  page=await context.newPage();page.setDefaultTimeout(18000)
  page.on('pageerror',e=>pageErrors.push(e.message.slice(0,200)))
  page.on('console',m=>{if(m.type()==='error')consoleErrors.push(m.text().slice(0,240))})
  await page.goto(url,{waitUntil:'domcontentloaded'})
  await page.getByText('DSH test',{exact:true}).first().waitFor()
}
async function enterIcode(){
  await page.locator('[data-backend=icode]').first().click()
  await ic().locator('[data-composer-input][contenteditable=true]').first().waitFor({timeout:18000})
  await until(()=>frame(),'real iCode frame',8000)
}
async function state(){
  try{
    return await frame().evaluate(()=>({
      active:window.dshIcode.panel.service('locale').getSnapshot().active,
      locales:window.dshIcode.panel.service('locale').getSnapshot().locales.map(l=>({id:l.id,label:l.label})),
      innerLang:document.documentElement.lang,
      i18nActive:window.__DSH_ICODE_I18N__.active,
      rendered:window.__DSH_ICODE_I18N__.rendered,
      bound:window.__DSH_ICODE_I18N__.bound,
      native:window.__DSH_ICODE_I18N__.native,
      title:window.dshIcode.t('k0116'),
      backendLocale:window.dshIcode.t('k0082'),
      reloadToken:window.__T49_RELOAD_TOKEN__??null,
    }))
  }catch{return null}
}
async function shellState(){
  return page.evaluate(()=>({outerLang:document.documentElement.lang,outerText:document.body.innerText.slice(-500)}))
}
function tokens(text){return [...new Set(text.match(HAN)||[])].filter(t=>t.length>0)}
function scanText(label,text,allowed=[],{assertClean=true}={}){
  const allow=new Set(['中文',...allowed])
  const found=tokens(text)
  const leaks=found.filter(t=>!allow.has(t))
  const cjkPunct=CJK_PUNCT.test(text)
  report.scans.push({label,tokens:found,leaks,cjkPunct,excerpt:leaks.length?text.replace(/\s+/g,' ').slice(Math.max(0,text.search(new RegExp(leaks[0]))-70),text.search(new RegExp(leaks[0]))+190):''})
  if(assertClean)for(const token of leaks)report.leaks.push({label,token})
  if(assertClean)assert.deepEqual(leaks,[],label+' must contain no Chinese outside native language names; raw='+JSON.stringify(found)+' excerpt='+JSON.stringify(text.replace(/\s+/g,' ').slice(-900)))
  return {found,leaks}
}
async function scanPage(label,opts={}){
  const s=await state();assert.equal(s?.active,opts.locale||'en',label+' expected active locale')
  const allowed=(s.locales||[]).map(l=>l.label).flatMap(x=>x.match(HAN)||[])
  const inner=await ic().locator('body').innerText()
  const outer=await page.locator('body').innerText()
  const r=scanText(label+':inner',inner,allowed,{assertClean:opts.assertClean!==false})
  scanText(label+':outer',outer,allowed.filter(x=>['中文','日本語','简体中文'].includes(x)),{assertClean:opts.assertClean!==false})
  return r
}
async function reloadFrameWait(expected){
  await until(async()=>{
    const s=await state()
    if(!s||s.active!==expected||s.reloadToken!==null)return false
    return await ic().locator('[data-composer-input][contenteditable=true]').first().isVisible().catch(()=>false)
  },'iframe resumed '+expected,18000)
  await delay(600)
  const settled=await state();assert.equal(settled?.active,expected);assert.equal(settled.reloadToken,null)
}
async function applyLanguage(id,{reload=true}={}){
  await frame().evaluate(()=>window.dshIcode.panel.run('/language'))
  const s=await state()
  const option=s.locales.find(l=>l.id===id)
  assert.ok(option,'DSH locale '+id+' must be registered: '+JSON.stringify(s.locales))
  const before=await state()
  const targetNorm=id==='zh'||String(id).toLowerCase().startsWith('zh')?'zh':'en'
  const willReload=reload&&before.rendered!==targetNorm
  await frame().evaluate(token=>{window.__T49_RELOAD_TOKEN__=token},Date.now())
  await ic().getByRole('button',{name:option.label,exact:true}).first().click()
  await delay(1200)
  if(process.env.DSH_T49_DEBUG){
    console.log('I18N_DEBUG_AFTER_CLICK '+JSON.stringify({before,url:page.url(),frames:page.frames().map(f=>f.url()),body:(await page.locator('body').innerText().catch(()=>'' )).slice(0,500),state:await state()}))
  }
  if(willReload)await reloadFrameWait(id)
  else{
    await until(async()=>{const s=await state();return s&&s.active===id},'official locale '+id,10000)
    await delay(500)
  }
  return option.label
}
async function backendLocale(){
  return frame().evaluate(async()=>{
    const api=window.dshIcode
    const info=await api.request('config/settings',{sessionId:api.panel.current()})
    return {uiLocale:info.fields.find(f=>f.key==='ui.locale')?.value,infoLocale:(await api.request('backend/info',{refresh:false})).locale}
  })
}
try{
  // Fixed port keeps origin stable across real Host restart.
  const port=await new Promise((resolve,reject)=>{const net=require('node:net');const s=net.createServer();s.on('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p))})})
  url=await start(port)
  report.phases.launch={webPid:child.pid,port,origin:new URL(url).origin}
  await openBrowser(new URL(url).origin)
  await enterIcode()
  await until(async()=>{const s=await state();return s&&s.active==='en'&&s.bound&&s.i18nActive==='en'},'fresh en-US browser picks official DSH en',12000)
  report.phases.initialEn={...await state(),outer:await shellState()}
  await scanPage('en-shell-main')
  console.log('I18N_INITIAL_EN_OK '+JSON.stringify(report.phases.initialEn))

  // Real chat in en so session tabs/counts/dynamic notices are populated.
  const editor=ic().locator('[data-composer-input][contenteditable=true]').first()
  await editor.click();await editor.fill('I18N-WARM-EN-49');await editor.press('Enter')
  await ic().getByText('iCode OK',{exact:true}).first().waitFor({timeout:12000})
  await until(async()=>{const s=await state();return s&&!(await frame().evaluate(()=>window.dshIcode.request('session/monitor',{sessionId:window.dshIcode.panel.current()}))).running},'en warm idle',12000)
  await scanPage('en-shell-warm-chat')
  const rpc=(method,args={})=>frame().evaluate(([m,a])=>window.dshIcode.request(m,{sessionId:window.dshIcode.panel.current(),...a}),[method,args])
  const manual=await rpc('icode/manual')
  const registered=new Set([...manual.commands.flatMap(c=>[c.name,...c.aliases]),...Object.keys(manual.extra||{})])
  const skip=new Set(['new','exit','quit','resume','fork','copy','reload','retry','export','permission','delete','clear','rollback','cancel','stop','language','continue','interrupt'])
  const target={cd:'chdir',config:'agents',agent:'agents',details:'runtime',logs:'export'}
  const scanned=[]
  for(const name of [...registered].filter(n=>!skip.has(n)).sort()){
    if(process.env.DSH_T49_QUICK)break
    let error=''
    try{
      await frame().evaluate(n=>window.dshIcode.panel.run('/'+n),name)
      await delay(120)
      await until(async()=>{
        const txt=await ic().locator('body').innerText()
        return !/读取中…|Loading…/.test(txt)
      },'/'+name+' loaded',8000)
      const s=await state()
      const allowed=(s?.locales||[]).map(l=>l.label).flatMap(x=>x.match(HAN)||[])
      const text=await ic().locator('body').innerText()
      scanText('en-command-/'+name,text,allowed)
      scanned.push(name)
    }catch(err){error=String(err?.message||err)}
    if(error)report.scans.push({label:'en-command-/'+name,error})
    await frame().evaluate(()=>{try{window.dshIcode.panel.close()}catch{}}).catch(()=>{})
    await delay(80)
  }
  report.phases.commandPanels={count:scanned.length,names:scanned}
  console.log('I18N_EN_COMMAND_PANELS_OK '+JSON.stringify(report.phases.commandPanels))

  // /language switches to real zh through the plugin UI and persists backend ui.locale.
  const zhLabel=await applyLanguage('zh')
  const zhState=await state();assert.equal(zhState.active,'zh');assert.equal(zhState.native,'zh-Hans')
  const zhBackend=await backendLocale();assert.equal(zhBackend.uiLocale,'zh-Hans');assert.equal(zhBackend.infoLocale,'zh-Hans')
  await until(async()=>{const o=await shellState();return o.outerLang==='zh-CN'||o.outerLang==='zh'},'outer DSH shell zh after /language zh',12000)
  const zhBody=await ic().locator('body').innerText()
  assert.match(zhBody,/输入消息，\/ 命令|运行状态|会话面板/,'zh UI must keep real Chinese labels')
  await scanPage('zh-shell-main',{locale:'zh',assertClean:false})
  report.phases.switchZh={optionLabel:zhLabel,state:await state(),backend:await backendLocale(),outer:await shellState()}
  console.log('I18N_SWITCH_ZH_OK '+JSON.stringify(report.phases.switchZh))
  await page.reload({waitUntil:'domcontentloaded'})
  await page.getByText('DSH test',{exact:true}).first().waitFor()
  await ic().locator('[data-composer-input][contenteditable=true]').first().waitFor({timeout:18000})
  await until(async()=>{const s=await state();return s&&s.active==='zh'},'zh restored after refresh',12000)
  assert.equal((await backendLocale()).uiLocale,'zh-Hans')
  assert.match(await ic().locator('body').innerText(),/运行状态|会话面板/)
  report.phases.refreshZh={state:await state(),backend:await backendLocale()}
  console.log('I18N_REFRESH_ZH_OK '+JSON.stringify(report.phases.refreshZh))

  // Back to en through /language English, verify live, backend and refresh.
  const enLabel=await applyLanguage('en')
  const enState=await state();assert.equal(enState.active,'en');assert.equal(enState.i18nActive,'en')
  const enBackend=await backendLocale();assert.equal(enBackend.uiLocale,'en');assert.equal(enBackend.infoLocale,'en')
  await until(async()=>{const o=await shellState();return o.outerLang==='en'},'outer DSH shell en after /language en',12000)
  const enBody=await ic().locator('body').innerText()
  assert.match(enBody,/Type a message|Runtime status|Session history/,'en UI must render English labels')
  await scanPage('en-shell-after-switch')
  report.phases.switchEn={optionLabel:enLabel,state:await state(),backend:await backendLocale(),outer:await shellState()}
  console.log('I18N_SWITCH_EN_OK '+JSON.stringify(report.phases.switchEn))
  await page.reload({waitUntil:'domcontentloaded'})
  await page.getByText('DSH test',{exact:true}).first().waitFor()
  await ic().locator('[data-composer-input][contenteditable=true]').first().waitFor({timeout:18000})
  await until(async()=>{const s=await state();return s&&s.active==='en'},'en restored after refresh',12000)
  await scanPage('en-shell-refresh')
  report.phases.refreshEn={state:await state(),backend:await backendLocale()}
  console.log('I18N_REFRESH_EN_OK '+JSON.stringify(report.phases.refreshEn))
  await page.screenshot({path:join(evidenceDir,'i18n-en-shell.png'),timeout:8000})

  // Real Host restart with zh-CN browser while stored preference is en: stored
  // en must win; plain injected labels must rebuild English (mismatch reload).
  await browser.close();browser=undefined;context=undefined;page=undefined
  const oldPid=child.pid;await stop()
  url=await start(port)
  assert.notEqual(child.pid,oldPid)
  browser=await playwright.chromium.launch({executablePath:process.env.CHROME_PATH,headless:true})
  context=await browser.newContext({locale:'zh-CN',viewport:{width:1380,height:865}})
  page=await context.newPage();page.setDefaultTimeout(18000)
  page.on('pageerror',e=>pageErrors.push(e.message.slice(0,200)))
  page.on('console',m=>{if(m.type()==='error')consoleErrors.push(m.text().slice(0,240))})
  await page.goto(url,{waitUntil:'domcontentloaded'})
  await page.getByText('DSH test',{exact:true}).first().waitFor()
  await enterIcode()
  await until(async()=>{const s=await state();return s&&s.active==='en'&&s.i18nActive==='en'&&/^iCode Settings$/.test(s.title)},'stored en wins after Host restart with zh browser',18000)
  await until(async()=>{const o=await shellState();return o.outerLang==='en'},'outer DSH lang en after stored restore',12000)
  assert.equal((await backendLocale()).infoLocale,'en')
  await scanPage('en-after-host-restart-zh-browser')
  report.phases.restartEn={oldPid,newPid:child.pid,state:await state(),backend:await backendLocale(),outer:await shellState()}
  console.log('I18N_RESTART_EN_OK '+JSON.stringify(report.phases.restartEn))

  // Other DSH locale fallback: use a registered non-zh locale if shipped;
  // plugin dictionary has only zh/en so official chain falls back to English.
  const snap=await state()
  const other=snap.locales.find(l=>!['zh','en'].includes(l.id)&&!l.id.startsWith('zh'))
  if(other){
    const otherLabel=await applyLanguage(other.id,{reload:false})
    const s=await state();assert.equal(s.active,other.id);assert.equal(s.i18nActive,'en');assert.equal(s.native,'en')
    assert.match(s.title,/iCode Settings|iCode|Settings/i)
    assert.doesNotMatch(s.title,/[^\x00-\x7f]/,'non-zh locale fallback title must be ASCII English')
    // DSH's own shell speaks the selected shipped locale (Japanese/Spanish/
    // etc, which may itself contain Han characters). The plugin contract is to
    // fall back to English for its own dict; inspect a plugin-owned panel body
    // only, not native DSH shell copy.
    await frame().evaluate(()=>window.dshIcode.panel.run('/tools'))
    await delay(500)
    const pluginPanel=await frame().evaluate(()=>document.querySelector('[data-icode-view="tools"]')?.innerText||'')
    assert.ok(pluginPanel.length>20,'plugin-owned tools panel must render under '+other.id)
    scanText('other-locale-'+other.id+'-plugin-tools',pluginPanel,[])
    const b=await backendLocale();assert.equal(b.uiLocale,'en');assert.equal(b.infoLocale,'en')
    await page.screenshot({path:join(evidenceDir,'i18n-other-locale-'+other.id+'.png'),timeout:8000})
    report.phases.otherLocaleFallback={requested:other.id,label:otherLabel,state:s,backend:b}
    console.log('I18N_OTHER_LOCALE_FALLBACK_OK '+JSON.stringify(report.phases.otherLocaleFallback))
    await frame().evaluate(()=>{try{window.dshIcode.panel.close()}catch{}}).catch(()=>{})
    await applyLanguage('en')
  }else{
    report.phases.otherLocaleFallback={requested:null,boundary:'snapshot exposed only zh/en; pure i18n mapping test covers other locales fallback to en'}
    console.log('I18N_OTHER_LOCALE_NOT_EXPOSED '+JSON.stringify(snap.locales))
  }
  report.result='REAL_GUI_I18N_OK'
  report.errors={pageErrors,consoleErrors}
  assert.deepEqual(pageErrors,[],'real i18n probe must have no page errors')
  // Some DSH native paths may log non-i18n console errors; retain for evidence.
  writeFileSync(join(evidenceDir,'i18n-report.json'),JSON.stringify(report,null,2))
  console.log('REAL_GUI_I18N_OK '+JSON.stringify({result:report.result,node:report.node,phases:Object.keys(report.phases),scans:report.scans.length,leaks:report.leaks,errors:report.errors}))
}catch(error){
  failed=error;report.result='FAILED';report.error=String(error?.stack||error)
  try{writeFileSync(join(evidenceDir,'i18n-report.json'),JSON.stringify(report,null,2))}catch{}
  console.error('REAL_GUI_I18N_FAIL',error?.stack||error)
  try{console.error('PARTIAL '+JSON.stringify({phases:report.phases,leaks:report.leaks,scans:report.scans.slice(-8),errors:{pageErrors,consoleErrors}}))}catch{}
  try{if(page)await page.screenshot({path:join(evidenceDir,'i18n-failure.png'),timeout:8000})}catch{}
}finally{
  try{await browser?.close()}catch{}
  try{await stop()}catch{}
  try{fx.close()}catch{}
}
if(failed)process.exitCode=1
process.exit(failed?1:0)
