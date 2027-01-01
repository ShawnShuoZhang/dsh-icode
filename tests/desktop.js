// Windows acceptance in the actual signed Desktop app. Use a dedicated
// profile, Electron userData, native iCode home and loopback model.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {copyFileSync,existsSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {findDesktop} from '../scripts/desktop.js'
import {root} from '../scripts/dsh.js'
import {fixture} from './fixture.js'
import {until} from './runtime.js'
import {chooseMore} from './web-more.js'

assert.equal(process.platform,'win32','This Desktop acceptance run targets the Windows release.')
const {_electron}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const {exe}=findDesktop()
const protocol=()=>spawnSync('reg.exe',['query','HKCU\\Software\\Classes\\dsh','/s'],{windowsHide:true,encoding:'utf8'}).stdout||''
const previous=protocol()
assert.ok(!previous.trim() || previous.toLowerCase().includes('"'+exe.toLowerCase()+'"'),
  'Another Desktop installation owns dsh://. Point DSH_DESKTOP_EXE at that installation.')
const fx=await fixture()
const output=join(root,'.local','desktop-tests')
const userData=join(fx.dir,'userdata')
const profile=join(fx.env.DSH_HOME,'profiles','desktop')
const manifest=join(profile,'package.json')
const project=join(fx.dir,'Desktop-project')
const defaults=join(fx.dir,'Documents','iCode')
const env={...fx.env,LOCALAPPDATA:join(fx.dir,'local'),DSH_DESKTOP_EXE:exe,
  DSH_DESKTOP_OPEN_DEVTOOLS:'0',DSH_DESKTOP_DIAGNOSTIC_FILE:join(fx.dir,'startup.log')}
for(const name of Object.keys(env)){
  if(/^(DEEPSEEK|OPENAI|ANTHROPIC|AZURE_|GEMINI|DSH_CLI$|DSH_ICODE_WORKDIR|DSH_TOKEN|DSH_API|ELECTRON_RUN_AS_NODE)/i.test(name))delete env[name]
}
// A test launched from inside a DSH host shell must not let ambient profile/session anchors override its isolated DSH_HOME.
for(const name of ['DSH_PROFILE','DSH_PROFILE_DIR','DSH_SHELL','DSH_SESSION_ID','DSH_WEB_URL','DSH_NODE_EXECUTABLE','DSH_INSTALL_DIR'])delete env[name]
const read=file=>JSON.parse(readFileSync(file,'utf8'))
const installed=()=>existsSync(manifest)&&read(manifest).dsh.profile.bundles.includes('dsh-icode')
const receipts=()=>existsSync(env.DSH_ICODE_RECEIPTS)?readFileSync(env.DSH_ICODE_RECEIPTS,'utf8').trim().split('\n'):[]
const tab=(view,key)=>view.locator('[data-backend="'+key+'"]').first()
// DSH chrome labels follow the accepted app locale (a fresh isolated profile
// defaults to English); the iCode plugin keeps its own zh-Hans UI. Accept the
// real localized accessible names for DSH-owned buttons instead of assuming
// one language in a throwaway profile.
const localizedButtons={
  '打开右侧边栏':/^(?:打开右侧边栏|Open right sidebar)$/,
  '收起右侧边栏':/^(?:收起右侧边栏|Collapse right sidebar)$/,
  '新标签页':/^(?:新标签页|New tab)$/,
}
const button=(view,name)=>localizedButtons[name]
  ? view.getByRole('button',{name:localizedButtons[name]}).first()
  : view.getByRole('button',{name,exact:true}).first()
const visible=(view,text)=>view.getByText(text,{exact:true}).first().waitFor()
const editor=view=>view.locator('[data-composer-input][contenteditable=true]').first()
const submit=async(view,line)=>{
  await editor(view).fill(line)
  await editor(view).press('Enter')
}
let app,page,ic,closing=false
const errors=[]
const streams=new Set()
const snap=async(name)=>{
  await page.screenshot({path:join(output,name+'.png'),timeout:5500,animations:'disabled',scale:'css'})
}

function configure(operation,viaCmd=false,success=true) {
  // Desktop stores its own UI preferences on first use. Compare the exact
  // live patch immediately before and after each CLI operation.
  const patch=join(profile,'cordis.patch.yml')
  const original=readFileSync(patch,'utf8')
  const args=viaCmd ? ['/d','/c','.\\start-desktop.cmd',operation] : ['scripts/desktop.js',operation]
  const result=spawnSync(viaCmd?process.env.ComSpec:process.execPath,args,
    {env,windowsHide:true,cwd:root,stdio:['ignore','pipe','pipe'],timeout:85000,encoding:'utf8'})
  assert.ifError(result.error)
  assert.equal(result.status,success?0:1,(result.stdout+result.stderr).slice(-580))
  assert.equal(existsSync(join(env.DSH_HOME,'profiles','web','package.json')),false)
  assert.equal(readFileSync(patch,'utf8'),original)
}

async function start(extra={}) {
  closing=false
  app=await _electron.launch({executablePath:exe,env:{...env,...extra},cwd:fx.cwd,
    args:['--user-data-dir='+userData,'--lang=zh-CN','--disable-gpu'],timeout:35000})
  const data=await app.evaluate(({app,dialog},p)=>{
    // The packaged app registers itself with Windows at startup. Only undo
    // the test executable's own registration when there was none on entry.
    if(p.transient && app.isDefaultProtocolClient('dsh'))app.removeAsDefaultProtocolClient('dsh')
    const open=dialog.showOpenDialog
    dialog.showOpenDialog=(win,options)=>options?.properties.includes('openDirectory')
      ? Promise.resolve({canceled:false,filePaths:[p.project]}) : open(win,options)
    return [app.getVersion(),app.getPath('userData'),app.isPackaged]
  },{transient:!previous.trim(),project})
  assert.equal(data[1],userData)
  assert.equal(data[2],true)
  console.log('DSH Desktop',data[0])
  page=await until(()=>app.windows().find(w=>w.url().startsWith('dsh-app://app/')),'Desktop window')
  page.setDefaultTimeout(15000)
  page.on('pageerror',e=>{if(!closing)errors.push(e.message.slice(0,130))})
  page.on('websocket',socket=>{
    const path=new URL(socket.url()).pathname
    streams.add(path)
    socket.on('socketerror',()=>{if(!closing)errors.push('WebSocket '+path)})
  })
  page.on('response',async res=>{
    if(closing || !res.url().startsWith('dsh-app://app/'))return
    const path=new URL(res.url()).pathname
    if(res.status()>=400)errors.push(path+' '+res.status())
    if(path==='/icode/rpc'){
      const call=res.request().postDataJSON()?.method
      const rpc=await res.json().catch(()=>null)
      if(rpc?.result?.ok===false && !(extra.DSH_ICODE_PYTHON && call==='backend/info'))
        errors.push(call+' '+rpc.result.error.message.slice(0,120))
    }
  })
  ic=page.frameLocator('#dsh-icode-view')
  await visible(page,'DSH test')
}

async function stop(){
  if(!app)return
  closing=true
  if(!previous.trim())await app.evaluate(({app})=>{
    if(app.isDefaultProtocolClient('dsh'))app.removeAsDefaultProtocolClient('dsh')
  }).catch(()=>{})
  const proc=app.process()
  const exited=proc.exitCode===null ? once(proc,'exit') : Promise.resolve()
  let timer
  try{
    await Promise.race([app.close(),new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(new Error('Desktop did not exit')),18000)
    })])
    await exited
  }catch(e){
    await app.evaluate(({app})=>app.exit(1)).catch(()=>{})
    throw e
  }finally{
    clearTimeout(timer)
    app=page=ic=undefined
  }
  await delay(500)
  assert.equal(protocol(),previous,'Unexpected dsh:// registration after test')
  const logs=join(userData,'logs')
  assert.deepEqual(existsSync(logs)?readdirSync(logs).filter(x=>x.startsWith('crash-')):[],[])
}

// Playwright's DOM key injection skips Electron's before-input-event.
async function chord(keyCode,modifiers=['control']) {
  await app.evaluate(({BrowserWindow},{keyCode,modifiers})=>{
    const window=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith('dsh-app://app/'))
    for(const type of ['keyDown','keyUp'])window.webContents.sendInputEvent({type,keyCode,modifiers})
  },{keyCode,modifiers})
}

async function selectIcode() {
  await tab(page,'icode').click()
  await tab(ic,'dsh').waitFor()
  const state=await ic.locator('body').evaluate(()=>({
    url:location.pathname,base:document.baseURI,owner:!!window.__DSH_TRANSPORT__.ownsHost,
    scheme:new URL(window.__DSH_TRANSPORT__.streamBaseUrl).protocol,
    platform:document.documentElement.dataset.platform,boot:typeof window.dshDesktopBoot,
    native:typeof window.__DSH_DIRECTORY_PICKER__?.pick,
  }))
  assert.deepEqual(state,{url:'/dsh-icode-view',base:'dsh-app://app/',owner:false,scheme:'http:',
    platform:'win32',boot:'undefined',native:'function'})
  assert.equal(await page.locator('#root').evaluate(n=>n.inert),true)
}

async function selectDsh() {
  await tab(ic,'dsh').click()
  await page.locator('#dsh-icode-view').waitFor({state:'hidden'})
  assert.equal(await page.locator('#root').evaluate(n=>n.inert),false)
}

async function desktopTools(){
  const input=editor(ic)
  const composer=ic.locator('[data-composer-card]').first()
  const before=await composer.boundingBox()
  await ic.locator('button.di-pet').click()
  await button(ic,'孵化伙伴').click()
  const buddy=ic.locator('[data-view=buddy]:visible')
  await buddy.getByRole('progressbar',{name:'专注'}).waitFor()
  assert.equal(await buddy.locator('progress').count(),5)
  await button(buddy,'摸摸').click()
  await buddy.locator('img[data-motion=pet]').first().waitFor({timeout:1800})
  await visible(buddy,'本次 +2 XP')
  await visible(buddy,'💛 伙伴测试回应')
  await ic.locator('dialog.di-panel[open] .di-close').first().click()
  await ic.locator('button.di-buddy img').waitFor()
  assert.ok(Math.abs((await composer.boundingBox()).y-before.y)<2)
  fx.model.sample={prompt:'如何在桌面端切换后端？',answer:[
    '点击左上角的 **DSH** 或 **iCode** 就可以切换。当前会话和草稿会保留，正在执行的任务也会继续。',
    '想临时问个问题，可以打开右侧的「顺便问」。要查看这轮修改了哪些文件，点「文件变更」。',
  ].join('\n\n')}
  await submit(ic,fx.model.sample.prompt)
  await ic.getByText(/点击左上角的/).first().waitFor()
  await button(ic,'打开右侧边栏').click()
  await ic.locator('[data-sidebar-right-guide-entry=icode-diff]').waitFor()
  await ic.locator('.di-buddy-notice').waitFor({state:'hidden'})
  await app.evaluate(({BrowserWindow})=>{
    const window=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith('dsh-app://app/'))
    window.setContentSize(1580,920)
  })
  await delay(650)
  await snap('desktop')
  await button(ic,'收起右侧边栏').click()
  delete fx.model.sample
  await input.waitFor()
  console.log('PASS native buddy animation, XP, response and fixed composer')
  for(const fullscreen of [true,false]){
    await app.evaluate(({BrowserWindow},next)=>{
      const win=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith('dsh-app://app/'))
      win.setFullScreen(next)
    },fullscreen)
    const state=fullscreen?'attached':'detached'
    await page.locator('html[data-fullscreen]').waitFor({state})
    await ic.locator('html[data-fullscreen]').waitFor({state})
  }
  await input.fill('桌面草稿')
  await input.click()
  await chord('O')
  const area=ic.getByLabel('编辑聊天草稿')
  await area.waitFor({timeout:4500})
  assert.equal(await area.inputValue(),'桌面草稿')
  await area.fill('编辑后')
  await chord('O')
  await area.waitFor({state:'hidden',timeout:4500})
  assert.equal(await input.innerText(),'编辑后')
  assert.doesNotMatch(await ic.locator('body').innerText(),/Desktop-project/)
  console.log('PASS fullscreen and native Ctrl+O draft editor')
}

async function chat(){
  assert.equal(await tab(page,'dsh').getAttribute('aria-pressed'),'true')
  await submit(page,'DSH-side-only')
  await visible(page,'DSH OK')
  if(process.env.DSH_ICODE_DEBUG_DESKTOP){
    const dom=await page.locator('body').evaluate(()=>({
      title:document.title,
      buttons:[...document.querySelectorAll('button,[role=button]')].map(node=>({tag:node.tagName,role:node.getAttribute('role'),
        aria:node.getAttribute('aria-label'),title:node.getAttribute('title'),text:(node.innerText||'').replace(/\s+/g,' ').slice(0,70),
        hidden:!!node.hidden,display:getComputedStyle(node).display,rect:(()=>{const r=node.getBoundingClientRect();return [Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)]})()})),
      opener:!!document.querySelector('[data-sidebar-opener]'),
      htmlClass:document.documentElement.className,dataset:{...document.documentElement.dataset},
      bodyText:document.body.innerText.replace(/\s+/g,' ').slice(0,700),
    }))
    console.log('DESKTOP_DEBUG_BUTTONS',JSON.stringify(dom.buttons))
    console.log('DESKTOP_DEBUG_DOM',JSON.stringify({title:dom.title,opener:dom.opener,htmlClass:dom.htmlClass,dataset:dom.dataset,bodyText:dom.bodyText}))
    console.log('DESKTOP_DEBUG_ERRORS',JSON.stringify(errors))
    await page.screenshot({path:join(output,'debug-dsh.png')})
  }
  await button(page,'打开右侧边栏').click()
  await page.locator('[data-sidebar-right-guide-entry=files]').first().waitFor()
  assert.equal(await page.locator('[data-sidebar-right-guide-entry^=icode-]').count(),0)
  await selectIcode()
  await visible(ic,'ic-test')
  await editor(ic).waitFor()
  assert.doesNotMatch(await ic.locator('body').innerText(),/DSH-side-only/)
  assert.ok(existsSync(defaults))
  await chooseMore(ic,'tools')
  await visible(ic,'dsh_test_echo')
  await button(ic,'返回对话').click()
  await desktopTools()
  await submit(ic,'TEST-917')
  await visible(ic,'iCode OK')
  assert.equal(fx.model.calls[0].model,'dsh-test')
  const call=fx.model.calls.find(c=>c.model==='ic-test' && JSON.stringify(c.messages).includes('TEST-917'))
  assert.ok(call.tools.some(tool=>tool.function.name==='dsh_test_echo'))
  assert.ok(streams.has('/icode/api/remote.mux'))
  const roots=await ic.locator('body').evaluate(()=>window.dshIcode.request('session/roots',{sessionId:window.dshIcode.panel.current()}))
  assert.equal(roots[0],defaults)
  console.log('PASS separate DSH / native iCode models, tools, streams and workspace')
  const toggle=ic.locator('[data-sidebar-toggle]')
  await toggle.click()
  await ic.locator('[data-sidebar-collapsed=true]').first().waitFor()
  await until(async()=>await page.locator('[data-windows-menu]').evaluate(node=>node.getBoundingClientRect().left>=80),'Native menu clearance',2500)
  await toggle.click()
  await tab(ic,'dsh').waitFor()
  await until(async()=>await page.locator('[data-windows-menu]').evaluate(node=>node.getBoundingClientRect().left<80),'Restore caption')
  const title=await toggle.boundingBox()
  assert.ok(title.y<25 && title.x<28)
  await submit(ic,'tool-test')
  const allow=button(ic,'允许一次')
  await allow.waitFor()
  assert.deepEqual(receipts(),[])
  await selectDsh()
  await visible(page,'DSH OK')
  await page.locator('html[data-di-other-running]').waitFor({state:'attached'})
  await submit(page,'DSH-in-parallel')
  await page.getByText('DSH OK',{exact:true}).nth(1).waitFor()
  await selectIcode()
  await allow.waitFor()
  await allow.click()
  await ic.getByText(/^DSH-demo-[0-9a-f]{8}$/).first().waitFor()
  assert.equal(receipts().length,1)
  await submit(ic,'tool-test reject')
  await allow.waitFor()
  console.log('PASS Desktop native caption, concurrent chat and approved plugin tool')
  await page.reload({waitUntil:'domcontentloaded'})
  await allow.waitFor()
  await button(ic,'拒绝').click()
  await visible(ic,'DECLINED')
  assert.equal(receipts().length,1)
  await submit(ic,'remember-me')
  await visible(ic,'RECALLED-917')
  console.log('PASS reload while pending, rejection and native chat continuation')
}

async function surfaces(){
  const input=editor(ic)
  await input.fill('未发送的 iCode 草稿')
  await button(ic,'打开右侧边栏').click()
  const guide=ic.locator('[data-sidebar-right-guide]:visible')
  const card=key=>guide.locator('[data-sidebar-right-guide-entry="'+key+'"]')
  await card('icode-btw').waitFor()
  assert.deepEqual(await guide.locator('[data-sidebar-right-guide-entry]').evaluateAll(nodes=>
    nodes.map(n=>n.dataset.sidebarRightGuideEntry)),['files','terminal','browser','icode-btw','icode-diff'])
  await snap('side-start')
  await card('icode-btw').click()
  const aside=ic.locator('.di-dock[data-icode-view=btw] textarea')
  await aside.fill('关于这段代码的追问')
  const next=button(ic,'新标签页')
  await next.click()
  await card('icode-diff').click()
  await ic.locator('.di-dock[data-icode-view=diff]').waitFor()
  await next.click()
  await card('icode-btw').click()
  assert.equal(await aside.inputValue(),'关于这段代码的追问')
  assert.equal(await input.innerText(),'未发送的 iCode 草稿')
  await selectDsh()
  assert.doesNotMatch(await page.locator('body').innerText(),/TEST-917|未发送的 iCode 草稿/)
  await selectIcode()
  assert.equal(await input.innerText(),'未发送的 iCode 草稿')
  await input.fill('')
  console.log('PASS iCode-only Start tools, side tabs and drafts')
  writeFileSync(join(defaults,'desktop-note.txt'),'DESKTOP-PREVIEW-637\n')
  await next.click()
  await card('files').click()
  await visible(ic,'desktop-note.txt')
  await ic.getByText('desktop-note.txt',{exact:true}).first().click()
  await ic.getByText(/DESKTOP-PREVIEW-637/).first().waitFor()
  console.log('PASS Desktop workspace file preview')
  await next.click()
  await card('browser').click()
  const address=ic.getByPlaceholder('输入 HTTP(S) 地址').first()
  const url='http://127.0.0.1:'+fx.model.address().port+'/v1/models'
  await address.fill(url)
  await address.press('Enter')
  const browser=await until(()=>page.frames().find(frame=>frame.url()===url),'Desktop browser tab',5000)
  assert.match(await browser.locator('body').innerText(),/ic-alt/)
  console.log('PASS sidebar browser on a loopback page')
  await next.click()
  await card('terminal').click()
  await ic.locator('.xterm-helper-textarea').first().focus()
  await delay(850)
  await page.keyboard.type('echo TERM-DESKTOP-731')
  await page.keyboard.press('Enter')
  await until(async()=>((await ic.locator('body').innerText()).replace(/\r?\n/g,'').match(/TERM-DESKTOP-731/g)||[]).length>=2,'Desktop native PTY output',7000)
  await snap('terminal')
  await page.keyboard.type('exit')
  await page.keyboard.press('Enter')
  console.log('PASS Desktop-bundled PTY')
  const archive=await ic.locator('body').evaluate(async()=>{
    const sessionId=window.dshIcode.panel.current()
    const response=await fetch('api/session.export?sessionId='+encodeURIComponent(sessionId))
    return [response.status,response.headers.get('content-type'),...new Uint8Array(await response.arrayBuffer()).slice(0,2)]
  })
  assert.deepEqual(archive,[200,'application/zip',80,75])
  const file=join(defaults,'desktop-note.txt')
  const picker=ic.locator('input[type=file]').first()
  await picker.setInputFiles(file)
  await until(async()=>/desktop-note\.txt/.test(await ic.locator('[data-composer-card]').first().innerText()),'Desktop file reference',4000)
  console.log('PASS native local file selection and iCode ZIP export')
}

async function afterRestart(){
  await visible(ic,'RECALLED-917')
  await visible(ic,'ic-test')
  await editor(ic).click()
  await chord('N')
  await ic.getByText('RECALLED-917',{exact:true}).first().waitFor({state:'hidden'})
  await editor(ic).waitFor()
  await selectDsh()
  await page.getByText('DSH OK',{exact:true}).nth(1).waitFor()
  await selectIcode()
  await button(ic,'添加工作区').click()
  await visible(ic,'Desktop-project')
  assert.ok(read(join(fx.config,'workspaces.json')).workspaces.some(w=>w.primary_cwd===project))
  await selectDsh()
  assert.doesNotMatch(await page.locator('body').innerText(),/Desktop-project/)
  await editor(page).click()
  await chord('O')
  await visible(page,'Desktop-project')
  console.log('PASS restart, history, Ctrl+N isolation, native picker and DSH Ctrl+O')
}

try{
  for(const dir of [project,profile,userData,env.LOCALAPPDATA,output])mkdirSync(dir,{recursive:true})
  copyFileSync(fx.patch,join(profile,'cordis.patch.yml'))
  configure('install',false,false)
  assert.equal(existsSync(manifest),false)
  await start()
  assert.equal(installed(),false)
  assert.equal(await tab(page,'icode').count(),0)
  await stop()
  const original=read(manifest)
  configure('install',true)
  assert.equal(installed(),true)
  configure('install')
  assert.equal(read(manifest).dsh.profile.bundles.filter(x=>x==='dsh-icode').length,1)
  console.log('PASS first-run profile and repeatable installation')
  await start()
  await chat()
  await surfaces()
  await stop()
  await start()
  await afterRestart()
  await stop()
  await start({DSH_ICODE_PYTHON:join(fx.dir,'missing-python.exe')})
  await tab(page,'icode').click()
  await page.locator('.di-notice[role=alert]').waitFor()
  assert.equal(await page.locator('#dsh-icode-view').count(),0)
  assert.equal(await tab(page,'dsh').getAttribute('aria-pressed'),'true')
  await stop()
  configure('remove')
  configure('remove',true)
  assert.equal(installed(),false)
  assert.deepEqual(read(manifest).dsh.profile.bundles,original.dsh.profile.bundles)
  const patch=readFileSync(join(profile,'cordis.patch.yml'),'utf8')
  for(const id of ['local-test','DSH_TEST_MODEL_KEY','dsh-test-echo']) assert.ok(patch.includes(id))
  await start()
  assert.equal(await tab(page,'icode').count(),0)
  await stop()
  assert.deepEqual(errors,[])
  console.log('PASS unavailable Python fallback, removal, original Desktop restart and untouched Web profile')
}catch(error){
  console.error('Desktop test errors',errors.slice(0,6))
  if(page)console.error('Window',await page.evaluate(()=>[document.documentElement.getAttribute('data-di-desktop-active'),
    document.documentElement.style.getPropertyValue('--di-caption-start'),
    Array.from(document.querySelectorAll('[data-windows-menu]'),n=>[n.tagName,n.getBoundingClientRect().left])]).catch(()=>[]))
  await snap('failure').catch(()=>{})
  throw error
}finally{
  try{await stop()}finally{fx.close()}
}
