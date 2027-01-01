// t47 DSH-OPS-08 real dual-GUI concurrency probe. One real Desktop Electron
// app and one independent real DSH Web server/Chrome client run simultaneously
// against the same isolated native iCode data directory. Both real renderers
// warm/open the same native session, hold a real turn, submit/refuse, switch
// backends, own separate real PTYs, release through the real sessions dialog,
// reconnect and concurrently persist view.json.
//
// Run with supported Node 24.22.3+:
//   PLAYWRIGHT_MODULE=... CHROME_PATH=... DSH_DESKTOP_EXE=... \
//     node tests/compat/probe-real-gui-multiclient.mjs
// Evidence screenshots and JSON are written under .local/t47-gui-evidence/.
import assert from 'node:assert/strict'
import {existsSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {until} from '../runtime.js'
import {
  editor,icodeFrame,launchDesktop,openRealGuiFixture,openWebBrowser,recordRpc,
  screenshotPath,selectIcode,startWeb,stopWeb,submit,tab,visible,waitWebUrl,
} from './real-gui-harness.mjs'

const evidenceDir=process.env.DSH_T47_EVIDENCE_DIR||join(process.cwd(),'.local','t47-gui-evidence')
mkdirSync(evidenceDir,{recursive:true})
const {rt,fx,desktopEnv,webEnv,userData,setup}=await openRealGuiFixture()
let desk,web,child,url,failed=null
const report={probe:'DSH-OPS-08',node:rt.node,dshCli:rt.info,dshExe:rt.exe,evidenceDir,
  isolated:{fixture:fx.dir,home:fx.env.DSH_HOME,userData,nativeRoot:fx.env.CHRYS_SESSION_ROOT_DIR},phases:{}}
const saveReport=()=>writeFileSync(join(evidenceDir,'multiclient-report.json'),JSON.stringify(report,null,2))
const by=(view,name)=>view.getByRole('button',{name,exact:true}).first()
const panelView=ic=>ic.locator('dialog.di-panel[open][data-icode-view], body:not(:has(dialog.di-panel[open])) [data-icode-view]:visible')
const view=(ic,name)=>panelView(ic).locator('[data-view="'+name+'"]')
const monitor=f=>f.evaluate(()=>window.dshIcode.request('session/monitor',{sessionId:window.dshIcode.panel.current()}))
const chats=f=>f.evaluate(()=>window.dshIcode.request('icode/chats'))
const current=f=>f.evaluate(()=>window.dshIcode.panel.current())
const visibleText=async(locator,label,timeout=8000)=>until(async()=>{
  const text=(await locator.innerText().catch(()=>''))
  return text.includes(label)?text:null
},label,timeout)
try{
  desk=await launchDesktop({exe:rt.exe,env:{...desktopEnv},userData,cwd:fx.cwd,
    transientProtocol:!setup.previous.trim()})
  const dpage=desk.page,dic=desk.ic
  await visible(dpage,'DSH test')
  await selectIcode(dpage,dic)
  // Start the independent Web Host after Desktop has its real window and iCode
  // loaded. Both then remain alive together for all concurrency stages below.
  child=startWeb({env:{...webEnv},cwd:fx.cwd,info:rt.info,patch:fx.patch,port:0})
  const webUrlPromise=waitWebUrl(child)
  url=await webUrlPromise
  web=await openWebBrowser({url})
  const wpage=web.page,wic=web.ic
  const webErrors=[];const webConsole=[]
  wpage.on('pageerror',e=>webErrors.push(e.message.slice(0,180)))
  wpage.on('console',m=>{if(m.type()==='error')webConsole.push(m.text().slice(0,200))})
  await selectIcode(wpage,wic)
  const dRpc=recordRpc(dpage),wRpc=recordRpc(wpage)
  const dFrame=await until(()=>icodeFrame(dpage),'Desktop iCode frame',8000)
  const wFrame=await until(()=>icodeFrame(wpage),'Web iCode frame',8000)
  report.pids={desktopElectron:desk.pid,webLauncher:child.pid}
  report.hosts={desktop:{exe:rt.exe,userData},web:{url:url.replace(/token=.*/,'token=<redacted>'),profile:join(fx.env.DSH_HOME,'profiles','web')}}
  report.phases.launched={desktopPid:desk.pid,webPid:child.pid,bothAlive:desk.app.process().exitCode===null&&child.exitCode===null}
  console.log('GUI_DUAL_LAUNCHED '+JSON.stringify(report.phases.launched))

  // Warm one native session in Desktop through the real iCode composer.
  await submit(dic,'WARM-DUAL-GUI-47')
  await visible(dic,'iCode OK')
  await until(async()=>!(await monitor(dFrame)).running,'Desktop warm turn idle',10000)
  const desktopId=await current(dFrame)
  const nativeId=(await chats(dFrame)).find(c=>c.id===desktopId)?.nativeId
  assert.ok(desktopId&&nativeId,'Desktop warm turn must persist a native session id')
  report.phases.warm={desktopId,nativeId,desktopPid:desk.pid,webPid:child.pid,
    modelCalls:fx.model.calls.filter(c=>JSON.stringify(c.messages).includes('WARM-DUAL-GUI-47')).length}
  console.log('GUI_DUAL_WARMED '+JSON.stringify(report.phases.warm))

  // Independent Web Host refreshes native data and opens its own alias of that
  // same native session through the real Sessions dialog.
  await wFrame.evaluate(()=>window.dshIcode.request('backend/refresh'))
  const peer=(await chats(wFrame)).find(c=>c.nativeId===nativeId)
  assert.ok(peer,'Web Host must discover the Desktop-warmed native session')
  assert.notEqual(peer.id,desktopId,'independent Hosts use separate local chat aliases')
  await submit(wic,'/sessions')
  const sessions=view(wic,'sessions')
  await sessions.locator('[data-icode-session="'+peer.id+'"]').waitFor()
  await sessions.locator('[data-icode-session="'+peer.id+'"] button.di-choice').click()
  await until(async()=>await current(wFrame)===peer.id,'Web opens shared native alias',7000)
  report.phases.shared={nativeId,desktopAlias:desktopId,webAlias:peer.id,webTitle:peer.title,
    sameNativeId:true,distinctAliases:true}
  console.log('GUI_DUAL_SHARED_SESSION '+JSON.stringify(report.phases.shared))

  // Both real GUI hosts create independent PTYs and type unique markers while
  // both applications are alive and sharing the same native data folder.
  async function terminalInGui(gui,label,marker){
    const {page:outer,ic}=gui
    const opener=ic.getByRole('button',{name:/^(?:打开右侧边栏|Open right sidebar)$/}).first()
    await opener.click()
    const guide=ic.locator('[data-sidebar-right-guide]:visible')
    const card=guide.locator('[data-sidebar-right-guide-entry="terminal"]')
    await card.waitFor({timeout:8000})
    await card.click()
    const xterm=ic.locator('.xterm-helper-textarea').first()
    await xterm.waitFor({state:'attached',timeout:8000})
    await xterm.focus()
    await delay(900)
    await outer.keyboard.type('echo '+marker)
    await outer.keyboard.press('Enter')
    const text=await visibleText(ic.locator('body'),marker,9000)
    assert.ok((text.replace(/\r?\n/g,'').match(new RegExp(marker,'g'))||[]).length>=2,label+' real PTY echoed and executed')
    return marker
  }
  const desktopMarker='T47-DESKTOP-PTY-6A1'
  const webMarker='T47-WEB-PTY-9B2'
  await Promise.all([terminalInGui({page:dpage,ic:dic},'Desktop',desktopMarker),
    terminalInGui({page:wpage,ic:wic},'Web',webMarker)])
  const dTerms=await dFrame.evaluate(()=>window.dshIcode.request('terminal/list',{sessionId:window.dshIcode.panel.current()}))
  const wTerms=await wFrame.evaluate(()=>window.dshIcode.request('terminal/list',{sessionId:window.dshIcode.panel.current()}))
  const dTermText=(await dic.locator('body').innerText()).replace(/\r?\n/g,'')
  const wTermText=(await wic.locator('body').innerText()).replace(/\r?\n/g,'')
  assert.ok(dTerms.length>=1&&wTerms.length>=1,'both Hosts must own a real terminal')
  const dIds=dTerms.map(t=>t.id),wIds=wTerms.map(t=>t.id)
  assert.deepEqual(dIds.filter(id=>wIds.includes(id)),[],'terminal ids must not be shared between Hosts')
  assert.ok(dTermText.includes(desktopMarker)&&!dTermText.includes(webMarker),'Desktop terminal/UI must not show Web PTY output')
  assert.ok(wTermText.includes(webMarker)&&!wTermText.includes(desktopMarker),'Web terminal/UI must not show Desktop PTY output')
  report.phases.terminals={desktop:{ids:dIds,marker:desktopMarker},web:{ids:wIds,marker:webMarker},
    idsDisjoint:true,desktopHasOnlyOwnMarker:true,webHasOnlyOwnMarker:true}
  await dpage.screenshot({path:screenshotPath(evidenceDir,'multiclient-terminals-desktop'),timeout:8000})
  await wpage.screenshot({path:screenshotPath(evidenceDir,'multiclient-terminals-web'),timeout:8000})
  console.log('GUI_DUAL_TERMINALS_OK '+JSON.stringify(report.phases.terminals))

  // Desktop holds a real running model stream on the shared native session.
  const callsBeforeHold=fx.model.calls.length
  await submit(dic,'queued-first')
  await visible(dic,'RUNNING')
  await until(()=>typeof fx.model.release==='function','held fixture stream registered',7000)
  const held=await monitor(dFrame)
  assert.equal(held.running,true,'Desktop must hold the native session running')
  report.phases.hold={holderPid:desk.pid,holder:'Desktop',running:held.running,queue:held.queue??null,nativeId}
  console.log('GUI_DUAL_HELD '+JSON.stringify(report.phases.hold))

  // Web tries to send through the real composer to its alias. Observe raw wire
  // result and the rendered refusal/unsent warning; no model request may run.
  const conflictText='WEB-CONFLICT-47'
  const promptReply=wpage.waitForResponse(res=>{
    if(!/\/icode\/rpc$/.test(new URL(res.url()).pathname))return false
    try{
      const call=res.request().postDataJSON()
      return call.method==='session/prompt'&&JSON.stringify(call.payload.args).includes(conflictText)
    }catch{return false}
  },{timeout:12000})
  await submit(wic,conflictText)
  const promptHttp=await promptReply
  const promptWire=await promptHttp.json()
  assert.equal(promptWire.result?.ok,true,'gateway returned the real native inUse verdict')
  assert.equal(promptWire.result.value?.accepted,false,'second GUI prompt must not be accepted')
  assert.equal(promptWire.result.value?.inUse,true,'second GUI prompt must carry explicit inUse')
  const access=wic.locator('[data-icode-view="access"]:visible').first()
  await access.waitFor({timeout:6000})
  const accessText=await access.innerText()
  assert.match(accessText,/正在使用|正在其他|交接|未发送|另一个 iCode 客户端/, 'access dialog must explain occupied handoff')
  assert.match(accessText,/本次消息未发送|请完成交接|正在使用|正在写入/, 'refusal must explain the unsent draft')
  const errorSurfaces=await wic.locator('[role=alert]:visible, .di-error:visible, .di-notice:visible').allInnerTexts().catch(()=>[])
  const innerAfterRefusal=await wic.locator('body').innerText()
  assert.match(innerAfterRefusal,/会话正在其他 iCode 窗口使用|完成交接后再发送|正在使用|交接/, 'conflict-side rendered UI must contain a readable refusal')
  await wpage.screenshot({path:screenshotPath(evidenceDir,'multiclient-refused-web'),timeout:8000})
  const conflictCalls=fx.model.calls.filter(c=>JSON.stringify(c.messages).includes(conflictText)).length
  assert.equal(conflictCalls,0,'refused prompt must never reach the model')
  const deskStill=await monitor(dFrame)
  assert.equal(deskStill.running,true,'holder must remain running after contender refusal')
  report.phases.refused={challengerPid:child.pid,challenger:'Web',wire:promptWire.result,ui:{accessText:accessText.slice(0,700),
    alerts:errorSurfaces.map(t=>t.slice(0,300)).filter(Boolean),readableRefusal:true},modelCallsForRefusedPrompt:conflictCalls,
    holderStillRunning:deskStill.running,queue:held.queue??null}
  console.log('GUI_DUAL_REFUSED_OK '+JSON.stringify(report.phases.refused))
  // Dismiss the explicit handoff dialog before using the Web backend switcher.
  await access.getByRole('button',{name:'关闭',exact:true}).click()
  await access.waitFor({state:'hidden',timeout:5000})

  // While the desktop turn stays held, Web switches to its native DSH backend,
  // runs an independent DSH turn, returns to iCode and keeps its unsent draft.
  const dshBefore=fx.model.calls.length
  await tab(wic,'dsh').click()
  await wpage.locator('#dsh-icode-view').waitFor({state:'hidden'})
  await submit(wpage,'DSH-PARALLEL-WEB-47')
  await wpage.getByText('DSH OK',{exact:true}).last().waitFor({timeout:10000})
  const dshCall=fx.model.calls.find(c=>c.model==='dsh-test'&&JSON.stringify(c.messages).includes('DSH-PARALLEL-WEB-47'))
  assert.ok(dshCall,'Web native DSH backend must run while Desktop holds iCode')
  await tab(wpage,'icode').click()
  await until(()=>wpage.locator('#dsh-icode-view').isVisible(),'Web returns to iCode',6000)
  const draftAfterSwitch=await editor(wic).innerText().catch(()=>'')
  const switchState=await wFrame.evaluate(()=>({selected:window.dshIcode.selected(),current:window.dshIcode.panel.current()}))
  assert.equal(switchState.selected,true)
  assert.match(draftAfterSwitch,/WEB-CONFLICT-47/,'unsent Web draft must survive a full DSH/iCode backend switch')
  assert.equal(await monitor(dFrame).then(m=>m.running),true,'holder remains running across Web backend switch')
  const deskTextAfterSwitch=await dic.locator('body').innerText()
  assert.ok(!deskTextAfterSwitch.includes('DSH-PARALLEL-WEB-47'),'Desktop iCode UI must not receive Web DSH message')
  report.phases.switch={challengerDshModel:dshCall.model,webSelected:switchState.selected,webCurrent:switchState.current,
    desktopStillRunning:true,desktopSawWebDshPrompt:false,webDraftAfterSwitch:draftAfterSwitch,modelCallsDelta:fx.model.calls.length-dshBefore}
  console.log('GUI_DUAL_SWITCH_OK '+JSON.stringify(report.phases.switch))

  // Finish Desktop's held turn, then release the native session using the real
  // Desktop Sessions dialog button. The Web access dialog must observe the
  // release and allow a real reconnect/resend of the preserved draft.
  fx.model.release()
  await until(async()=>!(await monitor(dFrame)).running,'Desktop held turn finishes',10000)
  await submit(dic,'/sessions')
  const deskSessions=view(dic,'sessions')
  const card=deskSessions.locator('[data-icode-session="'+desktopId+'"]')
  await card.getByRole('button',{name:'交还终端',exact:true}).waitFor({timeout:8000})
  await card.getByRole('button',{name:'交还终端',exact:true}).click()
  const releaseEvent=await until(()=>dRpc.find(e=>e.method==='session/release'&&(e.wire?.ok===true||e.wire?.ok===false)),'Desktop session/release wire',8000)
  assert.equal(releaseEvent.wire.ok,true,'real Desktop release RPC must succeed: '+JSON.stringify(releaseEvent.wire))
  assert.ok(releaseEvent.wire.value?.released,'release must return native id')
  const closeDesk=deskSessions.locator('.di-close').first()
  if(await closeDesk.isVisible().catch(()=>false))await closeDesk.click()
  report.phases.release={initiator:'Desktop',via:'Sessions dialog 交还终端',wire:releaseEvent.wire,releasedId:releaseEvent.wire.value?.released}
  console.log('GUI_DUAL_RELEASED_OK '+JSON.stringify(report.phases.release))

  // Web opens the real handoff dialog again via Sessions (F1) after the holder
  // released. Its periodic native access check must now offer Connect.
  await wic.locator('body').press('F1')
  const webSessions=view(wic,'sessions')
  const webCard=webSessions.locator('[data-icode-session="'+peer.id+'"]')
  await webCard.getByRole('button',{name:'会话交接',exact:true}).waitFor({timeout:8000})
  await webCard.getByRole('button',{name:'会话交接',exact:true}).click()
  const access2=wic.locator('[data-icode-view="access"]:visible').first()
  await access2.waitFor({timeout:6000})
  const connect=access2.getByRole('button',{name:'连接到 Web',exact:true})
  const accessStates=[]
  try{
    await until(async()=>{
      const text=await access2.innerText().catch(()=>'')
      if(text)accessStates.push(text.replace(/\s+/g,' ').slice(0,240))
      return (await connect.isVisible().catch(()=>false))?text:null
    },'Web observes free session',18000)
  }catch(error){
    report.phases.accessWait={text:accessStates.slice(-3)}
    throw error
  }
  const accessBeforeConnect=await access2.innerText()
  await connect.click()
  await access2.waitFor({state:'hidden',timeout:9000})
  const connectedAccess=await wFrame.evaluate(()=>window.dshIcode.request('session/access',{sessionId:window.dshIcode.panel.current()}))
  assert.equal(connectedAccess.state,'here','Web must reconnect to the same native session')
  const draftBeforeResend=await editor(wic).innerText().catch(()=>'')
  assert.ok(/WEB-CONFLICT-47/.test(draftBeforeResend),'refused pre-send draft must be restored in the Web composer after handoff, got: '+draftBeforeResend)
  const beforeRecoveryCalls=fx.model.calls.filter(c=>JSON.stringify(c.messages).includes(conflictText)).length
  const recoveryReply=wpage.waitForResponse(res=>{
    if(!/\/icode\/rpc$/.test(new URL(res.url()).pathname))return false
    try{
      const call=res.request().postDataJSON()
      return call.method==='session/prompt'&&JSON.stringify(call.payload.args).includes(conflictText)
    }catch{return false}
  },{timeout:12000})
  await submit(wic,conflictText)
  const recoveryWire=await (await recoveryReply).json()
  assert.equal(recoveryWire.result?.ok,true)
  assert.equal(recoveryWire.result.value?.accepted,true,'recovered Web prompt must be accepted')
  await until(()=>fx.model.calls.filter(c=>JSON.stringify(c.messages).includes(conflictText)).length>beforeRecoveryCalls,'recovered Web prompt reaches model',12000)
  await until(async()=>!(await monitor(wFrame)).running,'recovered Web turn completes',12000)
  const recoveryCalls=fx.model.calls.filter(c=>c.model==='ic-test'&&JSON.stringify(c.messages).includes(conflictText))
  assert.equal(recoveryCalls.length,1,'recovered draft must be sent exactly once')
  const recoveredText=await wic.locator('body').innerText()
  assert.match(recoveredText,/iCode OK/,'recovered Web turn renders its answer')
  await wpage.screenshot({path:screenshotPath(evidenceDir,'multiclient-recovered-web'),timeout:8000})
  const recoveredCurrent=await current(wFrame)
  report.phases.recovery={accessBeforeConnect:accessBeforeConnect.replace(/\s+/g,' ').slice(0,450),accessStates:accessStates.slice(-3),
    connectedState:connectedAccess.state,draftBeforeResend,wire:recoveryWire.result,modelCalls:recoveryCalls.length,
    recoveredCurrent,sameNativeId:(await chats(wFrame)).find(c=>c.id===recoveredCurrent)?.nativeId,renderedAnswer:true}
  console.log('GUI_DUAL_RECOVERED_OK '+JSON.stringify(report.phases.recovery))
  const beforeView=await monitor(wFrame)
  assert.equal(beforeView.running,false,'native session idle before concurrent view writes')
  const deskAfterRecovery=await monitor(dFrame)
  assert.equal(deskAfterRecovery.running,false,'Desktop session idle after Web recovery')

  // Concurrent view writes from both real renderers. The lock serializes
  // owner-only atomic replacements; final disk state is valid typed JSON from
  // one complete writer, deterministically last-writer-wins (not a merge).
  const viewFile=join(fx.env.CHRYS_SESSION_ROOT_DIR,'dsh-icode','view.json')
  const pinPromise=dFrame.evaluate(()=>window.dshIcode.request('workspace/pinSession',{sessionId:window.dshIcode.panel.current()}))
  const archivePromise=wFrame.evaluate((id)=>window.dshIcode.request('workspace/archiveSession',{sessionId:id}),peer.id)
  const [pinResult,archiveResult]=await Promise.allSettled([pinPromise,archivePromise])
  assert.ok(existsSync(viewFile),'view.json must exist after concurrent renderer writes')
  const parsed=JSON.parse(readFileSync(viewFile,'utf8'))
  for(const key of ['pinned','archived','aliases','directories','names','sessionOrder','feedback','toolFilters'])assert.ok(Object.hasOwn(parsed,key),'view.json typed field '+key)
  assert.ok(Array.isArray(parsed.pinned)&&Array.isArray(parsed.archived),'view.json typed arrays remain valid')
  const pinId=pinResult.status==='fulfilled'?pinResult.value?.pinnedSessionIds?.[0]:null
  const archiveId=archiveResult.status==='fulfilled'?archiveResult.value?.archivedSessionIds?.[0]:null
  assert.ok(pinId||archiveId,'at least one real renderer write must succeed')
  assert.ok((pinId&&parsed.pinned.includes(pinId))||(archiveId&&parsed.archived.includes(archiveId)),
    'final view.json must contain a complete last-writer snapshot')
  const corrupt=readdirSync(join(fx.env.CHRYS_SESSION_ROOT_DIR,'dsh-icode')).filter(n=>n.startsWith('view.json.corrupt-'))
  assert.deepEqual(corrupt,[],'concurrent view writes must not produce corruption backups')
  report.phases.view={pin:pinResult.status==='fulfilled'?pinResult.value:{error:pinResult.reason?.message},archive:archiveResult.status==='fulfilled'?archiveResult.value:{error:archiveResult.reason?.message},
    final:{pinned:parsed.pinned,archived:parsed.archived,pinId,archiveId,validTypedJson:true,
      bothPersisted:!!(pinId&&archiveId&&parsed.pinned.includes(pinId)&&parsed.archived.includes(archiveId)),corruptBackups:corrupt,
      policy:'owner-only atomic replace serialized by cross-process lock; stale in-memory snapshots are deterministic last-writer-wins, not a merge'}}
  const dataDir=join(fx.env.CHRYS_SESSION_ROOT_DIR,'dsh-icode')
  assert.equal((await current(dFrame)),desktopId,'Desktop still points at its own alias')
  const webCurrentAfterArchive=await current(wFrame)
  const deskChatsAfter=await chats(dFrame),webChatsAfter=await chats(wFrame)
  const deskPersisted=deskChatsAfter.find(c=>c.nativeId===nativeId),webPersisted=webChatsAfter.find(c=>c.nativeId===nativeId)
  assert.ok(deskPersisted&&webPersisted,'both Hosts must still resolve the persisted native session after concurrent view writes')
  assert.equal(deskPersisted.id,desktopId,'Desktop alias stable in Desktop persisted list')
  assert.equal(webPersisted.id,peer.id,'Web alias stable in Web persisted list')
  assert.equal((await monitor(dFrame)).running,false,'Desktop session remains idle after Web recovery and view writes')
  report.phases.integrity={bothPidsAlive:desk.app.process().exitCode===null&&child.exitCode===null,
    bothHostsKnowPersistedNative:true,webPersistedArchived:webPersisted.archived??null,desktopCurrent:desktopId,
    webCurrentBeforeArchive:peer.id,webCurrentAfterArchive:webCurrentAfterArchive??null,
    webArchiveClearedCurrent:webCurrentAfterArchive!==peer.id,
    dataDirEntries:readdirSync(dataDir).sort(),pageErrors:{desktop:desk.errors.slice(),web:webErrors.slice()},
    consoleErrors:webConsole.slice(0,12),nativeWarmThenRecoveryTurns:2,recoveryModelCalls:recoveryCalls.length}
  report.result='REAL_GUI_MULTICLIENT_OK'
  saveReport()
  console.log('REAL_GUI_MULTICLIENT_OK '+JSON.stringify(report))
}catch(error){
  failed=error
  report.result='FAILED';report.error=String(error?.stack||error)
  try{saveReport()}catch{}
  console.error('REAL_GUI_MULTICLIENT_FAIL',error?.stack||error)
  try{console.error('PARTIAL '+JSON.stringify(report))}catch{}
  try{if(desk)console.error('DESKTOP_CONSOLE_TAIL '+JSON.stringify(desk.consoleMessages.slice(-18)))}catch{}
  try{if(desk)console.error('DESKTOP_PAGEERRORS '+JSON.stringify(desk.errors))}catch{}
  try{if(desk)await desk.page.screenshot({path:screenshotPath(evidenceDir,'multiclient-failure-desktop'),timeout:6000})}catch{}
  try{if(web)await web.page.screenshot({path:screenshotPath(evidenceDir,'multiclient-failure-web'),timeout:6000})}catch{}
}finally{
  try{await web?.browser?.close()}catch{}
  try{await stopWeb(child)}catch{}
  try{await desk?.stop()}catch{}
  try{fx.close()}catch{}
}
if(failed)process.exitCode=1
// Playwright's Electron transport can retain helper handles after a forced
// close; all spawned test processes have been stopped/waited above.
process.exit(failed?1:0)
