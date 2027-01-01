// Reusable isolated real Desktop + Web harness for t47 GUI probes. It never
// points Electron or the bundled DSH CLI at the user's profiles: all writable
// locations come from tests/fixture.js under %TEMP%.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {copyFileSync,existsSync,mkdirSync,readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {findCliInfo,root} from '../../scripts/dsh.js'
import {findDesktop} from '../../scripts/desktop.js'
import {isSupportedNode} from '../../scripts/runtime.js'
import {fixture} from '../fixture.js'
import {until} from '../runtime.js'

const require=createRequire(import.meta.url)
export const runtime=()=>{
  assert.ok(isSupportedNode(),'requires a supported Node (24.22.3+ or 26.13.1+)')
  assert.equal(process.platform,'win32','t47 real GUI probes target Windows x64')
  const info=findCliInfo()
  assert.equal(info.version,'0.4.0-rc.2','real supported DSH CLI')
  const {exe}=findDesktop()
  return {info,exe,node:process.versions.node}
}

export function guiEnv(fx,{exe,info}={}){
  const env={...fx.env,
    LOCALAPPDATA:join(fx.dir,'local'),
    DSH_DESKTOP_OPEN_DEVTOOLS:'0',
    DSH_DESKTOP_DIAGNOSTIC_FILE:join(fx.dir,'startup.log'),
    DSH_ICODE_WORKDIR:fx.cwd,
  }
  if(exe)env.DSH_DESKTOP_EXE=exe
  if(info)env.DSH_CLI=info.path
  delete env.DSH_PROFILE
  for(const name of Object.keys(env)){
    if(/^(DEEPSEEK|OPENAI|ANTHROPIC|AZURE_|GEMINI|DSH_TOKEN|DSH_API|DSH_PROFILE_DIR|DSH_SHELL|DSH_SESSION_ID|DSH_WEB_URL|DSH_INSTALL_DIR|ELECTRON_RUN_AS_NODE)/i.test(name))delete env[name]
  }
  return env
}

function protocolState(){
  return spawnSync('reg.exe',['query','HKCU\\Software\\Classes\\dsh','/s'],{windowsHide:true,encoding:'utf8'}).stdout||''
}

export async function prepareGuiProfiles(fx,{exe,info,env,userData}){
  const _electron=require(process.env.PLAYWRIGHT_MODULE||'playwright')._electron
  const project=join(fx.dir,'Desktop-project')
  const output=join(root,'.local','t47-evidence')
  const profile=join(fx.env.DSH_HOME,'profiles','desktop')
  const manifest=join(profile,'package.json')
  const previous=protocolState()
  assert.ok(!previous.trim()||previous.toLowerCase().includes('"'+exe.toLowerCase()+'"'),
    'Another Desktop installation owns dsh://; refusing to alter its registration')
  for(const dir of [project,userData,env.LOCALAPPDATA,output,profile])mkdirSync(dir,{recursive:true})
  copyFileSync(fx.patch,join(profile,'cordis.patch.yml'))

  // First launch initializes the throwaway Desktop profile and userData.
  const app=await _electron.launch({executablePath:exe,env,cwd:fx.cwd,
    args:['--user-data-dir='+userData,'--lang=zh-CN','--disable-gpu'],timeout:35000})
  const init=await app.evaluate(({app})=>{
    if(app.isDefaultProtocolClient('dsh'))app.removeAsDefaultProtocolClient('dsh')
    return app.getPath('userData')
  })
  assert.equal(init,userData,'Desktop first-run must use isolated userData')
  const page=await until(()=>app.windows().find(w=>w.url().startsWith('dsh-app://app/')),'Desktop first-run window',10000)
  assert.ok(page,'Desktop first-run must open its real window')
  await delay(1500)
  const proc=app.process()
  const exited=proc.exitCode===null?once(proc,'exit'):Promise.resolve()
  await app.close()
  await exited
  await delay(500)

  const runSetup=(args,timeout)=>spawnSync(process.execPath,args,
    {env:{...env,DSH_CLI:info.path,DSH_DESKTOP_EXE:exe},cwd:root,encoding:'utf8',windowsHide:true,timeout})
  let desktop=runSetup(['scripts/desktop.js','install'],120000)
  // A transient process-handle timeout (status null after pnpm already printed
  // success) is retried once; real command failures are never hidden.
  if(desktop.status===null){
    await delay(1200)
    desktop=runSetup(['scripts/desktop.js','install'],120000)
  }
  assert.equal(desktop.status,0,'real Desktop plugin install failed: '+String(desktop.error?.message||'')+' '+((desktop.stdout||'')+(desktop.stderr||'')).slice(-900))
  assert.equal(existsSync(manifest),true,'Desktop profile manifest must exist')
  assert.ok(JSON.parse(readFileSync(manifest,'utf8')).dsh.profile.bundles.includes('dsh-icode'),'Desktop must bundle dsh-icode')

  let web=runSetup(['scripts/start.js','--install-web'],90000)
  if(web.status===null){
    await delay(1200)
    web=runSetup(['scripts/start.js','--install-web'],90000)
  }
  assert.equal(web.status,0,'real Web profile plugin install failed: '+String(web.error?.message||'')+' '+((web.stdout||'')+(web.stderr||'')).slice(-900))
  const webProfile=join(fx.env.DSH_HOME,'profiles','web','package.json')
  assert.ok(JSON.parse(readFileSync(webProfile,'utf8')).dsh.profile.bundles.includes('dsh-icode'),'Web must bundle dsh-icode')
  return {project,output,profile,manifest,previous,desktopInstall:desktop.stdout?.trim(),webInstall:web.stdout?.trim()}
}

export async function launchDesktop({exe,env,userData,cwd,transientProtocol=false}){
  const _electron=require(process.env.PLAYWRIGHT_MODULE||'playwright')._electron
  const app=await _electron.launch({executablePath:exe,env,cwd,
    args:['--user-data-dir='+userData,'--lang=zh-CN','--disable-gpu'],timeout:35000})
  const pid=app.process().pid
  const page=await until(()=>app.windows().find(w=>w.url().startsWith('dsh-app://app/')),'Desktop window',15000)
  assert.ok(page,'Desktop must open its real window')
  page.setDefaultTimeout(18000)
  const errors=[]
  const consoleMessages=[]
  let closing=false
  page.on('pageerror',e=>{if(!closing)errors.push(e.message.slice(0,180))})
  page.on('console',m=>{if(!closing&&consoleMessages.length<80)consoleMessages.push({type:m.type(),text:m.text().slice(0,500)})})
  const ic=page.frameLocator('#dsh-icode-view')
  const StopTimeout=Symbol('timeout')
  const stop=async()=>{
    if(closing)return
    closing=true
    try{
      if(transientProtocol)await app.evaluate(({app})=>{
        if(app.isDefaultProtocolClient('dsh'))app.removeAsDefaultProtocolClient('dsh')
      })
    }catch{}
    const proc=app.process()
    const exited=proc.exitCode===null?once(proc,'exit'):Promise.resolve()
    let timedOut=false
    try{
      const result=await Promise.race([app.close().then(()=>false),delay(12000).then(()=>StopTimeout)])
      if(result===StopTimeout)timedOut=true
    }catch{
      timedOut=true
    }
    if(timedOut||proc.exitCode===null){
      try{await app.evaluate(({app})=>app.exit(1))}catch{}
      await Promise.race([exited,delay(4000)])
      if(proc.exitCode===null)spawnSync('taskkill',['/pid',String(proc.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'})
    }
    if(!timedOut)await exited.catch(()=>{})
    await delay(500)
  }
  return {app,page,ic,pid,errors,consoleMessages,stop,isClosing:()=>closing}
}

export function startWeb({env,cwd,port=0,info,patch}){
  const {spawn}=require('node:child_process')
  const child=spawn(process.execPath,[root+'/scripts/start.js','--patch',patch,'--no-open','--port',String(port)],{
    env:{...env,DSH_CLI:info.path},cwd,windowsHide:true,stdio:['ignore','pipe','pipe'],
  })
  return child
}

export async function waitWebUrl(child,timeout=50000){
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('DSH Web startup timeout')),timeout)
    let log=''
    const receive=d=>{
      log+=d
      const m=log.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+(?=\s)/)
      if(m){clearTimeout(timer);resolve(m[0])}
    }
    child.stdout.on('data',receive)
    child.stderr.on('data',receive)
    child.on('exit',code=>{clearTimeout(timer);reject(new Error('DSH Web exited '+code+'\n'+log.slice(-1400)))})
  })
}

export async function openWebBrowser({url,headless=true}){
  const playwright=require(process.env.PLAYWRIGHT_MODULE||'playwright')
  const browser=await playwright.chromium.launch({executablePath:process.env.CHROME_PATH,headless})
  const context=await browser.newContext({locale:'zh-CN',viewport:{width:1380,height:865}})
  const page=await context.newPage()
  page.setDefaultTimeout(18000)
  await page.goto(url,{waitUntil:'domcontentloaded'})
  await page.getByText('DSH test',{exact:true}).first().waitFor()
  return {browser,context,page,ic:page.frameLocator('#dsh-icode-view')}
}

export async function selectIcode(page,ic){
  await page.locator('[data-backend=icode]').first().click()
  await ic.getByText('ic-test',{exact:true}).first().waitFor()
}

export function icodeFrame(page){
  return page.frames().find(f=>f!==page.mainFrame()&&f.url().includes('dsh-icode-view'))
}

export const tab=(view,key)=>view.locator('[data-backend="'+key+'"]').first()
export const editor=view=>view.locator('[data-composer-input][contenteditable=true]').first()
export async function submit(view,line){
  const input=editor(view)
  await input.click()
  await input.fill(line)
  await input.press('Enter')
}
export const visible=(view,text)=>view.getByText(text,{exact:true}).first().waitFor()

export function recordRpc(page){
  const events=[]
  page.on('response',res=>{
    try{
      if(!/\/icode\/rpc$/.test(new URL(res.url()).pathname))return
      const req=res.request().postDataJSON()
      void res.json().then(body=>{
        events.push({method:req.method,args:req.payload?.args,rpcId:req.rpcId,wire:body?.result,status:res.status(),at:Date.now()})
      }).catch(()=>{})
    }catch{}
  })
  return events
}

export function screenshotPath(output,name){
  mkdirSync(output,{recursive:true})
  return join(output,name+'.png')
}

export async function killTree(pid){
  if(!pid)return
  try{spawnSync('taskkill',['/pid',String(pid),'/T','/F'],{windowsHide:true,stdio:'ignore'})}catch{}
}

export function processTable(){
  const script="$ErrorActionPreference='Stop'; $p=Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine; ConvertTo-Json -InputObject @($p) -Depth 3 -Compress"
  const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],
    {encoding:'utf8',windowsHide:true,timeout:20000,maxBuffer:24*1024*1024})
  assert.equal(result.status,0,'process snapshot failed: '+(result.stderr||'').slice(0,300))
  return JSON.parse((result.stdout||'').replace(/^\uFEFF/,'').trim())
}

// Return only Python worker processes descended from the isolated GUI root we
// launched. The command-line suffix check avoids touching another DSH app's
// workers that are not in this process tree.
export function descendantWorkers(rootPid){
  const table=processTable()
  const byParent=new Map()
  for(const row of table){
    const parent=Number(row.ParentProcessId)
    if(!byParent.has(parent))byParent.set(parent,[])
    byParent.get(parent).push(row)
  }
  const found=[],seen=new Set([Number(rootPid)]),queue=[Number(rootPid)]
  while(queue.length){
    const parent=queue.shift()
    for(const row of byParent.get(parent)||[]){
      const pid=Number(row.ProcessId)
      if(seen.has(pid))continue
      seen.add(pid)
      queue.push(pid)
      const command=String(row.CommandLine||'')
      if(/python(?:\.exe)?/i.test(String(row.Name||''))&&/backend[\\/]main\.py/i.test(command)){
        found.push({pid,parent:Number(row.ParentProcessId),name:row.Name,command})
      }
    }
  }
  return found
}

export async function freeLoopbackPort(){
  const net=require('node:net')
  return new Promise((resolve,reject)=>{
    const server=net.createServer()
    server.unref()
    server.once('error',reject)
    server.listen(0,'127.0.0.1',()=>{
      const port=server.address().port
      server.close(error=>error?reject(error):resolve(port))
    })
  })
}

export async function stopWeb(child){
  if(child&&child.exitCode===null){
    const exited=once(child,'exit')
    await killTree(child.pid)
    await exited.catch(()=>{})
    await delay(1200)
  }
}

export async function openRealGuiFixture(){
  const rt=runtime()
  const fx=await fixture()
  const env=guiEnv(fx,rt)
  const userData=join(fx.dir,'userdata')
  const setup=await prepareGuiProfiles(fx,{...rt,env,userData})
  const desktopEnv={...env,DSH_DESKTOP_EXE:rt.exe,LOCALAPPDATA:join(fx.dir,'local')}
  return {rt,fx,env,desktopEnv,webEnv:{...env,DSH_ICODE_WORKDIR:fx.cwd},userData,setup}
}
