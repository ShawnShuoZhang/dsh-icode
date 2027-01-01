// t47 DSH-OPS-07 real Web evidence: two independent tabs with different
// backend preferences across a real DSH server restart, sessionStorage
// migration probe, real before-send main/btw drafts across page refresh,
// sending main vs btw exactly once, and real worker kill UI/recovery.
// Uses only the isolated fixture profile and a fixed loopback port so the
// browser origin/sessionStorage survives the DSH process restart.
import assert from 'node:assert/strict'
import {existsSync,mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {until} from '../runtime.js'
import {
  descendantWorkers,editor,freeLoopbackPort,icodeFrame,openRealGuiFixture,openWebBrowser,
  recordRpc,selectIcode,startWeb,submit,stopWeb,tab,visible,waitWebUrl,
} from './real-gui-harness.mjs'

const evidenceDir=process.env.DSH_T47_EVIDENCE_DIR||join(process.cwd(),'.local','t47-gui-evidence')
mkdirSync(evidenceDir,{recursive:true})
const {rt,fx,webEnv}=await openRealGuiFixture()
let child,web,url,port,failed=null
const report={probe:'DSH-OPS-07/Web',node:rt.node,dshCli:rt.info,dshExe:rt.exe,evidenceDir,
  isolated:{fixture:fx.dir,home:fx.env.DSH_HOME,nativeRoot:fx.env.CHRYS_SESSION_ROOT_DIR},phases:{}}
const save=()=>writeFileSync(join(evidenceDir,'ops07-web-report.json'),JSON.stringify(report,null,2))
const frameOf=page=>until(()=>icodeFrame(page),'Web iCode frame',8000)
const current=page=>frameOf(page).then(f=>f.evaluate(()=>window.dshIcode.panel.current()))
const monitor=page=>frameOf(page).then(f=>f.evaluate(()=>window.dshIcode.request('session/monitor',{sessionId:window.dshIcode.panel.current()})))
const snap=async(page,name)=>page.screenshot({path:join(evidenceDir,name+'.png'),timeout:8000})
const MAIN='T47-MAIN-DRAFT-WEB-47',BTW='T47-BTW-DRAFT-WEB-47'
async function btwDock(page,ic){
  const dock=ic.locator('.di-dock[data-icode-view=btw]')
  if(!(await dock.isVisible().catch(()=>false))){
    const guide=ic.locator('[data-sidebar-right-guide]:visible')
    if(!(await guide.isVisible().catch(()=>false))){
      const opener=ic.getByRole('button',{name:/^(?:打开右侧边栏|Open right sidebar)$/}).first()
      await opener.click()
      await guide.waitFor({timeout:8000})
    }
    await guide.locator('[data-sidebar-right-guide-entry="icode-btw"]').click()
    await dock.waitFor({timeout:8000})
  }
  const area=dock.locator('textarea')
  await area.waitFor({timeout:8000})
  return {dock,area}
}
try{
  port=await freeLoopbackPort()
  child=startWeb({env:{...webEnv},cwd:fx.cwd,info:rt.info,patch:fx.patch,port})
  url=await waitWebUrl(child)
  web=await openWebBrowser({url})
  const context=web.context,page1=web.page,ic1=web.ic
  const errors=[]
  const listen=page=>page.on('pageerror',e=>errors.push(e.message.slice(0,200)))
  listen(page1)
  report.phases.launch={webPid:child.pid,port,origin:new URL(url).origin,tabs:1}

  // Tab 1: explicitly choose iCode and install simulated future DSH UI state
  // in outer sessionStorage; the inner DSH shell writes the same public key
  // through its namespaced wrapper, so the two documents stay independent.
  assert.equal(await page1.evaluate(()=>sessionStorage.getItem('dsh-icode.active')),null,'fresh first tab has no backend preference')
  await selectIcode(page1,ic1)
  await page1.locator('[data-backend=icode]').first().waitFor()
  assert.equal(await page1.evaluate(()=>sessionStorage.getItem('dsh-icode.active')),'icode','tab1 iCode preference')
  const UI_KEY='dsh.test.migrated-ui-state'
  const OUTER_STATE=JSON.stringify({schema:'dsh.future-session-ui/1',owner:'outer-dsh',value:'OUTER-SURVIVES-47'})
  const INNER_STATE=JSON.stringify({schema:'dsh.future-session-ui/1',owner:'inner-icode',value:'INNER-SURVIVES-47'})
  await page1.evaluate(([key,value])=>sessionStorage.setItem(key,value),[UI_KEY,OUTER_STATE])
  const innerBefore=await frameOf(page1).then(f=>f.evaluate(([key,value])=>{
    sessionStorage.setItem(key,value)
    return {got:sessionStorage.getItem(key),namespacedRaw:sessionStorage.getItem('dsh-icode:'+key)}
  },[UI_KEY,INNER_STATE]))
  assert.equal(innerBefore.got,INNER_STATE,'inner sessionStorage wrapper returns its own unprefixed key')
  const outerAfterInner=await page1.evaluate(([key,namespaced])=>({
    outer:sessionStorage.getItem(key),prefix:sessionStorage.getItem(namespaced),
    rawKeys:Object.keys(sessionStorage).filter(k=>k.includes('migrated-ui-state')).sort(),
  }),[UI_KEY,'dsh-icode:'+UI_KEY])
  assert.equal(outerAfterInner.outer,OUTER_STATE,'inner iCode state must not overwrite outer sessionStorage UI state')
  assert.equal(outerAfterInner.prefix,INNER_STATE,'inner iCode state is raw-prefixed in shared sessionStorage')
  assert.deepEqual(outerAfterInner.rawKeys,[UI_KEY,'dsh-icode:'+UI_KEY].sort())
  report.phases.sessionStorageMigration={key:UI_KEY,beforeRestart:{outer:OUTER_STATE,inner:innerBefore.got,rawKeys:outerAfterInner.rawKeys},
    dshRealStorageNote:'DSH 0.4.0-rc.2 real workspace still uses localStorage; this uses a dedicated future-migration state key to avoid altering real session selection'}
  console.log('OPS07_WEB_MIGRATION_BEFORE_RESTART_OK '+JSON.stringify(report.phases.sessionStorageMigration))

  // Tab 2: independent top-level browsing context. Set its backend explicitly
  // to DSH, then assert tab1 remains iCode with its own raw preference.
  const page2=await context.newPage()
  listen(page2)
  page2.setDefaultTimeout(18000)
  await page2.goto(url,{waitUntil:'domcontentloaded'})
  await page2.getByText('DSH test',{exact:true}).first().waitFor()
  assert.equal(await page2.evaluate(()=>sessionStorage.getItem('dsh-icode.active')),null,'fresh second tab starts without tab1 preference')
  assert.equal(await tab(page2,'dsh').getAttribute('aria-pressed'),'true','tab2 initial outer backend is DSH')
  const ic2=page2.frameLocator('#dsh-icode-view')
  await page2.locator('[data-backend=icode]').first().click()
  await ic2.getByText('ic-test',{exact:true}).first().waitFor()
  await tab(ic2,'dsh').click()
  await page2.locator('#dsh-icode-view').waitFor({state:'hidden'})
  assert.equal(await page2.evaluate(()=>sessionStorage.getItem('dsh-icode.active')),'dsh','tab2 explicit DSH preference')
  assert.equal(await page1.evaluate(()=>sessionStorage.getItem('dsh-icode.active')),'icode','tab1 preference remains independent')
  assert.equal(await frameOf(page1).then(f=>f.evaluate(()=>window.dshIcode.selected())),true,'tab1 remains on iCode while tab2 switches')
  const prefsBefore={tab1:await page1.evaluate(()=>sessionStorage.getItem('dsh-icode.active')),tab2:await page2.evaluate(()=>sessionStorage.getItem('dsh-icode.active'))}
  assert.deepEqual(prefsBefore,{tab1:'icode',tab2:'dsh'})
  report.phases.twoTabsBefore={oldPid:child.pid,prefs:prefsBefore,tab1Selected:'icode',tab2Selected:'dsh',independent:true}
  await snap(page1,'ops07-web-tab1-icode-before-restart')
  await snap(page2,'ops07-web-tab2-dsh-before-restart')
  console.log('OPS07_WEB_TWO_TABS_BEFORE_RESTART_OK '+JSON.stringify(report.phases.twoTabsBefore))

  // Exit the real DSH Web process and restart it on the same loopback origin.
  // Both tabs navigate in place; each must restore its own documented rule.
  const oldPid=child.pid
  await stopWeb(child)
  child=undefined
  child=startWeb({env:{...webEnv},cwd:fx.cwd,info:rt.info,patch:fx.patch,port})
  const url2=await waitWebUrl(child)
  assert.notEqual(child.pid,oldPid,'restart must launch a new real DSH Web process')
  await page1.goto(url2,{waitUntil:'domcontentloaded'})
  await page1.locator('#dsh-icode-view').waitFor({timeout:18000})
  await ic1.getByText('ic-test',{exact:true}).first().waitFor({timeout:18000})
  await until(()=>frameOf(page1).then(f=>f.evaluate(()=>window.dshIcode.selected())),'tab1 restored iCode',8000)
  const restored1=await page1.evaluate(([key,namespaced])=>({
    active:sessionStorage.getItem('dsh-icode.active'),outer:sessionStorage.getItem(key),prefix:sessionStorage.getItem(namespaced),
    rawPrefs:Object.keys(sessionStorage).filter(k=>k==='dsh-icode.active'||k.includes('migrated-ui-state')).sort(),
  }),[UI_KEY,'dsh-icode:'+UI_KEY])
  assert.equal(restored1.active,'icode')
  assert.equal(restored1.outer,OUTER_STATE,'outer simulated migrated UI state survives DSH restart/reload')
  assert.equal(restored1.prefix,INNER_STATE,'inner simulated migrated UI state survives DSH restart/reload')
  const innerAfter=await frameOf(page1).then(f=>f.evaluate(key=>sessionStorage.getItem(key),UI_KEY))
  assert.equal(innerAfter,INNER_STATE)
  await page2.goto(url2,{waitUntil:'domcontentloaded'})
  await page2.getByText('DSH test',{exact:true}).first().waitFor({timeout:18000})
  const restored2=await page2.evaluate(()=>({active:sessionStorage.getItem('dsh-icode.active'),outerDshPressed:document.querySelector('[data-backend=dsh]')?.getAttribute('aria-pressed'),frameVisible:!!document.querySelector('#dsh-icode-view')&&!document.querySelector('#dsh-icode-view').hidden}))
  assert.equal(restored2.active,'dsh')
  assert.equal(restored2.outerDshPressed,'true','tab2 restores DSH after restart')
  assert.equal(restored2.frameVisible,false,'tab2 does not auto-open iCode after DSH preference restore')
  await snap(page1,'ops07-web-tab1-icode-after-restart')
  await snap(page2,'ops07-web-tab2-dsh-after-restart')
  report.phases.twoTabsAfterRestart={newPid:child.pid,oldPid,prefs:{tab1:restored1.active,tab2:restored2.active},tab1Restored:'icode',tab2Restored:'dsh',
    independentPerTopLevelContext:true,restoredOuterFutureState:restored1.outer,restoredInnerFutureState:innerAfter,rawKeys:restored1.rawPrefs}
  console.log('OPS07_WEB_TWO_TABS_AFTER_RESTART_OK '+JSON.stringify(report.phases.twoTabsAfterRestart))

  // On the restored iCode tab warm a persisted native session, then create
  // both unsent drafts before any refresh.
  await submit(ic1,'T47-WARM-WEB-DRAFTS')
  await visible(ic1,'iCode OK')
  await until(async()=>!(await monitor(page1)).running,'Web warm turn idle',10000)
  const sid=await current(page1)
  const nativeId=(await frameOf(page1).then(f=>f.evaluate(()=>window.dshIcode.request('icode/chats')))).find(c=>c.id===sid)?.nativeId
  assert.ok(sid&&nativeId,'warm Web session must persist native id')
  await editor(ic1).click()
  await editor(ic1).fill(MAIN)
  const {area}=await btwDock(page1,ic1)
  await area.fill(BTW)
  assert.equal(await editor(ic1).innerText(),MAIN)
  assert.equal(await area.inputValue(),BTW)
  const beforeReloadCalls=fx.model.calls.length
  const storedBefore=await frameOf(page1).then(f=>f.evaluate(id=>({
    key:'btw-draft:'+id,value:localStorage.getItem('btw-draft:'+id),prefixedCount:localStorage.length,
  }),sid))
  assert.ok(storedBefore.value&&JSON.parse(storedBefore.value).text===BTW,'btw draft must persist in the iframe namespaced localStorage before refresh')
  const outerStorage=await page1.evaluate(()=>({
    rawBtwKeys:Object.keys(localStorage).filter(k=>k.includes('btw-draft')).sort(),
    unprefixedLeak:Object.keys(localStorage).some(k=>k.startsWith('btw-draft:')),
  }))
  assert.deepEqual(outerStorage.rawBtwKeys,['dsh-icode:btw-draft:'+sid],'btw draft is stored only under iCode-prefixed raw localStorage')
  assert.equal(outerStorage.unprefixedLeak,false)
  report.phases.draftsBeforeReload={sid,nativeId,main:MAIN,btw:BTW,modelCalls:beforeReloadCalls,innerStored:storedBefore,outerRawBtwKeys:outerStorage.rawBtwKeys}
  await snap(page1,'ops07-web-before-refresh-drafts')
  console.log('OPS07_WEB_DRAFTS_BEFORE_REFRESH_OK '+JSON.stringify(report.phases.draftsBeforeReload))

  // Refresh the real page. Backend preference auto-restores; both unsent
  // drafts must return byte-for-byte and no model request may have started.
  await page1.reload({waitUntil:'domcontentloaded'})
  await page1.locator('#dsh-icode-view').waitFor({timeout:18000})
  await ic1.getByText('ic-test',{exact:true}).first().waitFor({timeout:18000})
  await until(async()=>((await editor(ic1).innerText().catch(()=>''))===MAIN),'main draft restored after Web refresh',12000)
  const {area:areaAfter}=await btwDock(page1,ic1)
  await until(async()=>await areaAfter.inputValue()===BTW,'btw draft restored after Web refresh',12000)
  assert.equal(fx.model.calls.length,beforeReloadCalls,'refresh before send must not auto-send either draft')
  assert.equal(await editor(ic1).innerText(),MAIN)
  assert.equal(await areaAfter.inputValue(),BTW)
  const afterReloadStored=await frameOf(page1).then(f=>f.evaluate(id=>localStorage.getItem('btw-draft:'+id),sid))
  assert.ok(afterReloadStored&&JSON.parse(afterReloadStored).text===BTW)
  report.phases.draftsAfterReload={preferenceRestored:await page1.evaluate(()=>sessionStorage.getItem('dsh-icode.active')),main:MAIN,btw:BTW,
    mainRestored:true,btwRestored:true,modelCallsUnchanged:fx.model.calls.length===beforeReloadCalls,storedStillNamespaced:true}
  await snap(page1,'ops07-web-after-refresh-drafts')
  console.log('OPS07_WEB_DRAFTS_AFTER_REFRESH_OK '+JSON.stringify(report.phases.draftsAfterReload))

  // Send the restored main draft once. Its real model request must carry main
  // only, the side draft must stay untouched, and its stored bytes must remain.
  await editor(ic1).click()
  await editor(ic1).press('Enter')
  await until(()=>fx.model.calls.some(c=>c.model==='ic-test'&&JSON.stringify(c.messages).includes(MAIN)),'restored main draft reaches model',12000)
  await until(async()=>!(await monitor(page1)).running,'restored main turn completes',12000)
  const lastUser=call=>JSON.stringify(call.messages.filter(m=>m.role==='user'&&!String(m.content).startsWith('<system-reminder>')).at(-1)?.content??'')
  const mainCalls=fx.model.calls.filter(c=>lastUser(c).includes(MAIN))
  assert.equal(mainCalls.length,1,'main draft sent exactly once')
  assert.equal(fx.model.calls.filter(c=>JSON.stringify(c.messages).includes(BTW)).length,0,'sending main must not send side draft')
  assert.equal(await areaAfter.inputValue(),BTW,'btw draft survives sending main')
  assert.ok((await frameOf(page1).then(f=>f.evaluate(id=>localStorage.getItem('btw-draft:'+id),sid)))?.includes(BTW))
  report.phases.mainSent={mainModelCalls:mainCalls.length,btwStillDraft:true,btwNotSent:true}
  console.log('OPS07_WEB_MAIN_SENT_OK '+JSON.stringify(report.phases.mainSent))

  // Send the restored side draft once: native /btw receives its own question,
  // main conversation is not sent again, and the cleared draft leaves storage.
  await areaAfter.click()
  await areaAfter.press('Enter')
  await until(()=>fx.model.calls.some(c=>JSON.stringify(c.messages).includes(BTW)),'restored btw draft reaches model',12000)
  await until(async()=>await areaAfter.inputValue()==='','btw cleared after accepted send',10000)
  const btwCalls=fx.model.calls.filter(c=>lastUser(c).includes(BTW))
  assert.equal(btwCalls.length,1,'restored btw draft sent exactly once')
  assert.equal(fx.model.calls.filter(c=>lastUser(c).includes(MAIN)).length,mainCalls.length,'btw send must not replay main as a new user turn')
  await until(async()=>await frameOf(page1).then(f=>f.evaluate(id=>localStorage.getItem('btw-draft:'+id),sid))===null,'btw persisted draft removed after send',8000)
  report.phases.btwSent={btwModelCalls:btwCalls.length,mainNotReplayed:true,btwCleared:true,storageRemoved:true}
  console.log('OPS07_WEB_BTW_SENT_OK '+JSON.stringify(report.phases.btwSent))

  // Real worker crash while a native turn is in flight. Identify only a Python
  // worker descended from our Web launcher, terminate that one process, and
  // record what the real browser UI shows and whether retry/new turn recovers.
  const callsBeforeCrash=fx.model.calls.length
  await submit(ic1,'queued-first')
  await visible(ic1,'RUNNING')
  await until(()=>typeof fx.model.release==='function','Web held fixture stream',7000)
  const workers=await until(()=>{const found=descendantWorkers(child.pid);return found.length?found:null},'identify our real Web python worker by process tree',12000)
  const killed=workers[0]
  const killedAt=Date.now()
  spawnSyncKill(killed.pid)
  await until(()=>descendantWorkers(child.pid).every(p=>p.pid!==killed.pid),'killed worker gone',5000)
  const crashMs=Date.now()-killedAt
  await delay(1800)
  const snapshot=await crashUi(page1,ic1,false)
  report.phases.workerCrash={webPid:child.pid,killedWorker:killed,workerGoneMs:crashMs,observed:snapshot}
  console.log('OPS07_WEB_WORKER_CRASH_OBSERVED '+JSON.stringify(report.phases.workerCrash))
  assert.equal(snapshot.hasReadableCrash,true,'real browser must render a readable worker-exit diagnostic')
  assert.equal(snapshot.hasRetry,true,'readable worker-exit diagnostic must instruct resend-retry or DSH return')
  try{fx.model.release?.()}catch{}
  // While the iCode Python worker is still dead, the real outer DSH backend
  // must remain operable. Switching to DSH and sending a real DSH turn must
  // not depend on the iCode worker process.
  await tab(ic1,'dsh').click()
  await page1.locator('#dsh-icode-view').waitFor({state:'hidden',timeout:6000})
  const dshDuringCrash='DSH-WHILE-WORKER-DEAD-WEB-47'
  await submit(page1,dshDuringCrash)
  await page1.getByText('DSH OK',{exact:true}).last().waitFor({timeout:12000})
  const dshDuringCall=fx.model.calls.find(c=>c.model==='dsh-test'&&JSON.stringify(c.messages).includes(dshDuringCrash))
  assert.ok(dshDuringCall,'outer DSH turn must run while iCode worker is dead')
  const workersStillDead=descendantWorkers(child.pid).filter(p=>p.pid!==killed.pid&&/backend[\\/]main\.py/i.test(p.command))
  await tab(page1,'icode').click()
  await page1.locator('#dsh-icode-view').waitFor({state:'visible',timeout:6000})
  // Resending through the real composer is the retry/recovery path. Worker
  // ensure lazily respawns it: a fresh PID must complete a new real iCode turn.
  const recoveryText='T47-AFTER-CRASH-WEB-47'
  await submit(ic1,recoveryText)
  await until(()=>fx.model.calls.some(c=>c.model==='ic-test'&&lastUser(c).includes(recoveryText)),'post-crash iCode prompt reaches model',15000)
  await until(async()=>!(await monitor(page1)).running,'post-crash iCode turn completes',15000)
  const recoveredWorkers=descendantWorkers(child.pid)
  assert.ok(recoveredWorkers.some(p=>p.pid!==killed.pid),'fresh worker pid must be spawned for recovery')
  const recoveryCall=fx.model.calls.filter(c=>c.model==='ic-test'&&lastUser(c).includes(recoveryText))
  assert.equal(recoveryCall.length,1,'post-crash retry sent exactly once')
  const uiAfter=await crashUi(page1,ic1,false)
  assert.match(uiAfter.bodyTail,new RegExp(recoveryText)  ,'recovered real UI must show the new user prompt')
  assert.match(uiAfter.bodyTail,/iCode OK/,'recovered real UI must render the new answer')
  assert.equal(uiAfter.hasReadableCrash,false,'recovered UI must no longer show stale worker-exit failure')
  report.phases.workerRecovery={freshWorkers:recoveredWorkers,workersStillDeadBeforeRetry:workersStillDead,
    dshWhileIcodeDead:{prompt:dshDuringCrash,model:dshDuringCall.model},recoveryPrompt:recoveryText,recoveryModelCalls:recoveryCall.length,uiAfter}
  console.log('OPS07_WEB_WORKER_RECOVERY_OBSERVED '+JSON.stringify(report.phases.workerRecovery))
  await snap(page1,'ops07-web-worker-crash-state')
  report.result='REAL_GUI_OPS07_WEB_OK'
  save()
  console.log('REAL_GUI_OPS07_WEB_OK '+JSON.stringify(report))
}catch(error){
  failed=error;report.result='FAILED';report.error=String(error?.stack||error)
  try{save()}catch{}
  console.error('REAL_GUI_OPS07_WEB_FAIL',error?.stack||error)
  try{console.error('PARTIAL '+JSON.stringify(report))}catch{}
  try{if(web)await web.page.screenshot({path:join(evidenceDir,'ops07-web-failure.png'),timeout:8000})}catch{}
}finally{
  try{await web?.browser?.close()}catch{}
  try{await stopWeb(child)}catch{}
  try{fx.close()}catch{}
}
if(failed)process.exitCode=1
process.exit(failed?1:0)

function spawnSyncKill(pid){
  try{process.kill(pid,'SIGKILL')}catch{try{process.kill(pid)}catch{}}
}
async function crashUi(page,ic,probeMonitor=true){
  const alerts=await ic.locator('[role=alert]:visible, .di-error:visible, .di-notice:visible').allInnerTexts().catch(()=>[])
  const body=(await ic.locator('body').innerText().catch(()=>''))
  const outerAlerts=await page.locator('[role=alert]:visible, .di-notice:visible').allInnerTexts().catch(()=>[])
  const controls=await ic.locator('button:visible,[role=button]:visible').evaluateAll(nodes=>nodes.map(node=>({
    text:(node.innerText||'').replace(/\s+/g,' ').trim().slice(0,60),aria:node.getAttribute('aria-label'),
    title:node.getAttribute('title'),disabled:!!node.disabled,
  })).filter(c=>/重试|重新|返回|发送|刷新|停止|继续|retry|restart|reconnect/i.test((c.text||'')+' '+(c.aria||'')+' '+(c.title||'')))).catch(()=>[])
  let monitorResult=null,monitorError=''
  if(probeMonitor)try{monitorResult=await monitor(page)}catch(error){monitorError=String(error?.message||error)}
  return {alerts:alerts.map(t=>t.slice(0,500)).filter(Boolean),outerAlerts:outerAlerts.map(t=>t.slice(0,500)).filter(Boolean),
    bodyTail:body.slice(-1400),hasReadableCrash:/后端已退出|通信中断|iCode 后端|崩溃|异常退出/.test(body+alerts.join(' ')),
    hasRetry:/重试|重新发送|返回 DSH/.test(body+alerts.join(' ')),retryControls:controls,
    monitor:monitorResult?{running:monitorResult.running,retry:monitorResult.retry??null}:probeMonitor?null:{skipped:'would lazily respawn worker'},monitorError}
}
