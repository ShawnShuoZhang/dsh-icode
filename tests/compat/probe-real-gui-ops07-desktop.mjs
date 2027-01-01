// t47 DSH-OPS-07 real Desktop evidence: isolated real Electron Desktop restarts
// restoring raw localStorage backend preference (iCode then explicit DSH),
// real before-send main/btw drafts across a Desktop page refresh, exact-once
// send handling, namespaced draft storage, and real worker kill recovery.
import assert from 'node:assert/strict'
import {mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {until} from '../runtime.js'
import {
  descendantWorkers,editor,icodeFrame,launchDesktop,openRealGuiFixture,
  selectIcode,submit,tab,visible,
} from './real-gui-harness.mjs'

const evidenceDir=process.env.DSH_T47_EVIDENCE_DIR||join(process.cwd(),'.local','t47-gui-evidence')
mkdirSync(evidenceDir,{recursive:true})
const {rt,fx,desktopEnv,userData,setup}=await openRealGuiFixture()
let desk,failed=null
const report={probe:'DSH-OPS-07/Desktop',node:rt.node,dshCli:rt.info,dshExe:rt.exe,evidenceDir,
  isolated:{fixture:fx.dir,home:fx.env.DSH_HOME,userData,nativeRoot:fx.env.CHRYS_SESSION_ROOT_DIR},phases:{}}
const save=()=>writeFileSync(join(evidenceDir,'ops07-desktop-report.json'),JSON.stringify(report,null,2))
const frameOf=page=>until(()=>icodeFrame(page),'Desktop iCode frame',8000)
const current=page=>frameOf(page).then(f=>f.evaluate(()=>window.dshIcode.panel.current()))
const monitor=page=>frameOf(page).then(f=>f.evaluate(()=>window.dshIcode.request('session/monitor',{sessionId:window.dshIcode.panel.current()})))
const snap=async(name)=>desk.page.screenshot({path:join(evidenceDir,name+'.png'),timeout:8000})
const MAIN='T47-MAIN-DRAFT-DESKTOP-47',BTW='T47-BTW-DRAFT-DESKTOP-47'
const start=()=>launchDesktop({exe:rt.exe,env:{...desktopEnv},userData,cwd:fx.cwd,transientProtocol:!setup.previous.trim()})
const stop=async()=>{if(desk){const pid=desk.pid;await desk.stop();report.stoppedPids=(report.stoppedPids||[]).concat(pid);desk=undefined}}
async function btwDock(ic){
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
async function crashUi(page,ic,probeMonitor=true){
  const alerts=await ic.locator('[role=alert]:visible, .di-error:visible, .di-notice:visible').allInnerTexts().catch(()=>[])
  const body=(await ic.locator('body').innerText().catch(()=>''))
  const controls=await ic.locator('button:visible,[role=button]:visible').evaluateAll(nodes=>nodes.map(node=>({
    text:(node.innerText||'').replace(/\s+/g,' ').trim().slice(0,60),aria:node.getAttribute('aria-label'),
    title:node.getAttribute('title'),disabled:!!node.disabled,
  })).filter(c=>/重试|重新|返回|发送|刷新|停止|继续|retry|restart|reconnect/i.test((c.text||'')+' '+(c.aria||'')+' '+(c.title||'')))).catch(()=>[])
  let monitorResult=null,monitorError=''
  if(probeMonitor)try{monitorResult=await monitor(page)}catch(error){monitorError=String(error?.message||error)}
  return {alerts:alerts.map(t=>t.slice(0,500)).filter(Boolean),bodyTail:body.slice(-1400),
    hasReadableCrash:/后端已退出|通信中断|iCode 后端|崩溃|异常退出/.test(body+alerts.join(' ')),
    hasRetry:/重试|重新发送|返回 DSH/.test(body+alerts.join(' ')),retryControls:controls,
    monitor:monitorResult?{running:monitorResult.running,retry:monitorResult.retry??null}:probeMonitor?null:{skipped:'would lazily respawn worker'},monitorError}
}
try{
  // Launch 1: explicitly choose iCode, persist raw localStorage preference.
  desk=await start()
  let page=desk.page,ic=desk.ic
  await visible(page,'DSH test')
  const prefInitial=await page.evaluate(()=>localStorage.getItem('dsh-icode.active'))
  assert.equal(prefInitial,null,'fresh isolated Desktop profile has no backend preference')
  await selectIcode(page,ic)
  assert.equal(await page.evaluate(()=>localStorage.getItem('dsh-icode.active')),'icode','Desktop stores iCode in raw localStorage')
  const pid1=desk.pid
  report.phases.desktopRestartPrefs=[{launch:1,pid:pid1,set:'icode',rawBeforeStop:'icode'}]
  await snap('ops07-desktop-pref-icode')
  await stop()
  await delay(900)

  // Launch 2: real Desktop restart auto-restores iCode. Then explicitly choose
  // DSH inside the shell and verify raw preference changes to dsh.
  desk=await start()
  page=desk.page;ic=desk.ic
  await visible(page,'DSH test')
  await page.locator('#dsh-icode-view').waitFor({timeout:18000})
  await ic.getByText('ic-test',{exact:true}).first().waitFor({timeout:18000})
  assert.equal(await page.evaluate(()=>localStorage.getItem('dsh-icode.active')),'icode')
  assert.equal(await frameOf(page).then(f=>f.evaluate(()=>window.dshIcode.selected())),true)
  await snap('ops07-desktop-restart-restored-icode')
  await tab(ic,'dsh').click()
  await page.locator('#dsh-icode-view').waitFor({state:'hidden'})
  assert.equal(await page.evaluate(()=>localStorage.getItem('dsh-icode.active')),'dsh','explicit DSH choice writes raw localStorage')
  report.phases.desktopRestartPrefs.push({launch:2,pid:desk.pid,restored:'icode',thenSet:'dsh',rawBeforeStop:'dsh'})
  console.log('OPS07_DESKTOP_PREF_RESTORE_OK '+JSON.stringify(report.phases.desktopRestartPrefs))
  await stop()
  await delay(900)

  // Launch 3: restart with DSH preference stays in DSH, then enter iCode for
  // real drafts before refresh.
  desk=await start()
  page=desk.page;ic=desk.ic
  await visible(page,'DSH test')
  assert.equal(await page.evaluate(()=>localStorage.getItem('dsh-icode.active')),'dsh')
  assert.equal(await tab(page,'dsh').getAttribute('aria-pressed'),'true','third launch stays in DSH')
  assert.equal(await page.locator('#dsh-icode-view').isVisible().catch(()=>false),false,'iCode iframe is not active on DSH restore')
  report.phases.desktopRestartPrefs.push({launch:3,pid:desk.pid,restored:'dsh',stayedDSH:true})
  await selectIcode(page,ic)
  await submit(ic,'T47-WARM-DESKTOP-DRAFTS')
  await visible(ic,'iCode OK')
  await until(async()=>!(await monitor(page)).running,'Desktop warm turn idle',12000)
  const sid=await current(page)
  const nativeId=(await frameOf(page).then(f=>f.evaluate(()=>window.dshIcode.request('icode/chats')))).find(c=>c.id===sid)?.nativeId
  assert.ok(sid&&nativeId,'Desktop warm session must persist native id')
  await editor(ic).click()
  await editor(ic).fill(MAIN)
  const {area}=await btwDock(ic)
  await area.fill(BTW)
  assert.equal(await editor(ic).innerText(),MAIN)
  assert.equal(await area.inputValue(),BTW)
  const beforeReloadCalls=fx.model.calls.length
  const innerStored=await frameOf(page).then(f=>f.evaluate(id=>localStorage.getItem('btw-draft:'+id),sid))
  assert.ok(innerStored&&JSON.parse(innerStored).text===BTW,'Desktop btw draft is persisted through the iframe wrapper')
  const outerStored=await page.evaluate(()=>({
    rawBtwKeys:Object.keys(localStorage).filter(k=>k.includes('btw-draft')).sort(),
    unprefixedLeak:Object.keys(localStorage).some(k=>k.startsWith('btw-draft:')),
    rawActive:localStorage.getItem('dsh-icode.active'),
  }))
  assert.deepEqual(outerStored.rawBtwKeys,['dsh-icode:btw-draft:'+sid])
  assert.equal(outerStored.unprefixedLeak,false)
  assert.equal(outerStored.rawActive,'icode')
  report.phases.draftsBeforeReload={sid,nativeId,main:MAIN,btw:BTW,modelCalls:beforeReloadCalls,innerStored,
    outerRawBtwKeys:outerStored.rawBtwKeys,rawActive:outerStored.rawActive}
  await snap('ops07-desktop-before-refresh-drafts')
  console.log('OPS07_DESKTOP_DRAFTS_BEFORE_RELOAD_OK '+JSON.stringify(report.phases.draftsBeforeReload))

  // Real Desktop renderer refresh: auto-restores iCode and both unsent drafts,
  // with no automatic send.
  await page.reload({waitUntil:'domcontentloaded'})
  await page.locator('#dsh-icode-view').waitFor({timeout:18000})
  await ic.getByText('ic-test',{exact:true}).first().waitFor({timeout:18000})
  await until(async()=>((await editor(ic).innerText().catch(()=>''))===MAIN),'main draft restored after Desktop refresh',15000)
  const {area:areaAfter}=await btwDock(ic)
  await until(async()=>await areaAfter.inputValue()===BTW,'btw draft restored after Desktop refresh',12000)
  assert.equal(fx.model.calls.length,beforeReloadCalls,'Desktop refresh before send must not auto-send either draft')
  assert.equal(await editor(ic).innerText(),MAIN)
  assert.equal(await areaAfter.inputValue(),BTW)
  const afterReloadStored=await frameOf(page).then(f=>f.evaluate(id=>localStorage.getItem('btw-draft:'+id),sid))
  assert.ok(afterReloadStored&&JSON.parse(afterReloadStored).text===BTW)
  report.phases.draftsAfterReload={preferenceRestored:await page.evaluate(()=>localStorage.getItem('dsh-icode.active')),main:MAIN,btw:BTW,
    mainRestored:true,btwRestored:true,modelCallsUnchanged:fx.model.calls.length===beforeReloadCalls}
  await snap('ops07-desktop-after-refresh-drafts')
  console.log('OPS07_DESKTOP_DRAFTS_AFTER_RELOAD_OK '+JSON.stringify(report.phases.draftsAfterReload))

  const lastUser=call=>JSON.stringify(call.messages.filter(m=>m.role==='user'&&!String(m.content).startsWith('<system-reminder>')).at(-1)?.content??'')
  await editor(ic).click()
  await editor(ic).press('Enter')
  await until(()=>fx.model.calls.some(c=>lastUser(c).includes(MAIN)),'Desktop restored main draft reaches model',12000)
  await until(async()=>!(await monitor(page)).running,'Desktop restored main turn completes',12000)
  const mainCalls=fx.model.calls.filter(c=>lastUser(c).includes(MAIN))
  assert.equal(mainCalls.length,1,'Desktop main draft sent exactly once')
  assert.equal(await areaAfter.inputValue(),BTW,'Desktop btw draft survives main send')
  assert.equal(fx.model.calls.filter(c=>lastUser(c).includes(BTW)).length,0,'main send must not send desktop btw draft')
  report.phases.mainSent={mainModelCalls:mainCalls.length,btwStillDraft:true,btwNotSent:true}
  console.log('OPS07_DESKTOP_MAIN_SENT_OK '+JSON.stringify(report.phases.mainSent))

  await areaAfter.click()
  await areaAfter.press('Enter')
  await until(()=>fx.model.calls.some(c=>lastUser(c).includes(BTW)),'Desktop restored btw draft reaches model',12000)
  await until(async()=>await areaAfter.inputValue()==='','Desktop btw cleared after accepted send',10000)
  const btwCalls=fx.model.calls.filter(c=>lastUser(c).includes(BTW))
  assert.equal(btwCalls.length,1,'Desktop btw draft sent exactly once')
  assert.equal(fx.model.calls.filter(c=>lastUser(c).includes(MAIN)).length,mainCalls.length,'btw send must not replay main as a new user turn')
  await until(async()=>await frameOf(page).then(f=>f.evaluate(id=>localStorage.getItem('btw-draft:'+id),sid))===null,'Desktop btw persisted draft cleared after send',8000)
  report.phases.btwSent={btwModelCalls:btwCalls.length,mainNotReplayed:true,btwCleared:true,storageRemoved:true}
  console.log('OPS07_DESKTOP_BTW_SENT_OK '+JSON.stringify(report.phases.btwSent))

  // Real in-flight worker kill in Desktop, isolated by process-tree ancestry.
  const callsBeforeCrash=fx.model.calls.length
  await submit(ic,'queued-first')
  await visible(ic,'RUNNING')
  await until(()=>typeof fx.model.release==='function','Desktop held fixture stream',7000)
  const workers=await until(()=>{const found=descendantWorkers(desk.pid);return found.length?found:null},'identify our real Desktop python worker by process tree',12000)
  const killed=workers[0]
  try{process.kill(killed.pid,'SIGKILL')}catch{try{process.kill(killed.pid)}catch{}}
  const killedAt=Date.now()
  await until(()=>descendantWorkers(desk.pid).every(p=>p.pid!==killed.pid),'Desktop killed worker gone',5000)
  await delay(1800)
  const observed=await crashUi(page,ic,false)
  report.phases.workerCrash={desktopPid:desk.pid,killedWorker:killed,workerGoneMs:Date.now()-killedAt,observed}
  console.log('OPS07_DESKTOP_WORKER_CRASH_OBSERVED '+JSON.stringify(report.phases.workerCrash))
  assert.equal(observed.hasReadableCrash,true,'real Desktop must render a readable worker-exit diagnostic')
  assert.equal(observed.hasRetry,true,'readable worker-exit diagnostic must instruct resend-retry or DSH return')
  try{fx.model.release?.()}catch{}
  // Outer DSH stays operable while iCode worker is dead. Return to iCode and
  // resend via the real composer; lazy respawn must recover a new real turn.
  await tab(ic,'dsh').click()
  await page.locator('#dsh-icode-view').waitFor({state:'hidden',timeout:6000})
  const dshDuringCrash='DSH-WHILE-WORKER-DEAD-DESKTOP-47'
  await submit(page,dshDuringCrash)
  await page.getByText('DSH OK',{exact:true}).last().waitFor({timeout:12000})
  const dshDuringCall=fx.model.calls.find(c=>c.model==='dsh-test'&&JSON.stringify(c.messages).includes(dshDuringCrash))
  assert.ok(dshDuringCall,'outer Desktop DSH turn must run while iCode worker is dead')
  const workersStillDead=descendantWorkers(desk.pid).filter(p=>p.pid!==killed.pid&&/backend[\\/]main\.py/i.test(p.command))
  await tab(page,'icode').click()
  await page.locator('#dsh-icode-view').waitFor({state:'visible',timeout:6000})
  const recoveryText='T47-AFTER-CRASH-DESKTOP-47'
  await submit(ic,recoveryText)
  await until(()=>fx.model.calls.some(c=>c.model==='ic-test'&&lastUser(c).includes(recoveryText)),'post-crash Desktop iCode prompt reaches model',15000)
  await until(async()=>!(await monitor(page)).running,'post-crash Desktop iCode turn completes',15000)
  const fresh=descendantWorkers(desk.pid)
  assert.ok(fresh.some(p=>p.pid!==killed.pid),'Desktop must respawn a fresh worker for recovery')
  const recoveryCall=fx.model.calls.filter(c=>c.model==='ic-test'&&lastUser(c).includes(recoveryText))
  assert.equal(recoveryCall.length,1,'Desktop post-crash retry sent exactly once')
  const uiAfter=await crashUi(page,ic,false)
  assert.match(uiAfter.bodyTail,new RegExp(recoveryText),'recovered Desktop UI must show new user prompt')
  assert.match(uiAfter.bodyTail,/iCode OK/,'recovered Desktop UI must render new answer')
  assert.equal(uiAfter.hasReadableCrash,false,'recovered Desktop UI must no longer show stale worker-exit failure')
  report.phases.workerRecovery={freshWorkers:fresh,workersStillDeadBeforeRetry:workersStillDead,
    dshWhileIcodeDead:{prompt:dshDuringCrash,model:dshDuringCall.model},recoveryPrompt:recoveryText,recoveryModelCalls:recoveryCall.length,uiAfter}
  console.log('OPS07_DESKTOP_WORKER_RECOVERY_OBSERVED '+JSON.stringify(report.phases.workerRecovery))
  await snap('ops07-desktop-worker-crash-state')
  report.result='REAL_GUI_OPS07_DESKTOP_OK'
  save()
  console.log('REAL_GUI_OPS07_DESKTOP_OK '+JSON.stringify(report))
}catch(error){
  failed=error;report.result='FAILED';report.error=String(error?.stack||error)
  try{save()}catch{}
  console.error('REAL_GUI_OPS07_DESKTOP_FAIL',error?.stack||error)
  try{console.error('PARTIAL '+JSON.stringify(report))}catch{}
  try{if(desk)console.error('DESKTOP_PAGEERRORS '+JSON.stringify(desk.errors))}catch{}
  try{if(desk)await desk.page.screenshot({path:join(evidenceDir,'ops07-desktop-failure.png'),timeout:8000})}catch{}
}finally{
  try{await stop()}catch{}
  try{fx.close()}catch{}
}
if(failed)process.exitCode=1
process.exit(failed?1:0)
