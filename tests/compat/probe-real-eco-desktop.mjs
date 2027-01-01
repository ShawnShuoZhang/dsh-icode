// t48 DSH-ECO-04 real Windows Desktop evidence using the same isolated scenario as Web.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {copyFileSync,existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {findDesktop} from '../../scripts/desktop.js'
import {root} from '../../scripts/dsh.js'
import {fixture} from '../fixture.js'
import {until} from '../runtime.js'
import {isSupportedNode} from '../../scripts/runtime.js'
import {runEcoIsolation} from './eco-isolation-core.js'
assert.ok(isSupportedNode());assert.equal(process.platform,'win32')
const {_electron}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright')
const {exe}=findDesktop()
const protocol=()=>spawnSync('reg.exe',['query','HKCU\\Software\\Classes\\dsh','/s'],{windowsHide:true,encoding:'utf8'}).stdout||''
const previous=protocol();assert.ok(!previous.trim()||previous.toLowerCase().includes('"'+exe.toLowerCase()+'"'),'Another Desktop installation owns dsh://')
const screens=join(root,'docs','compat','screens');mkdirSync(screens,{recursive:true})
const fx=await fixture(),userData=join(fx.dir,'userdata'),profile=join(fx.env.DSH_HOME,'profiles','desktop'),manifest=join(profile,'package.json'),project=join(fx.dir,'Desktop-project')
const auditFile=join(fx.dir,'dsh-eco-audit.jsonl')
const env={...fx.env,LOCALAPPDATA:join(fx.dir,'local'),DSH_DESKTOP_EXE:exe,DSH_DESKTOP_OPEN_DEVTOOLS:'0',DSH_DESKTOP_DIAGNOSTIC_FILE:join(fx.dir,'startup.log'),DSH_ICODE_POLICY_AUDIT:auditFile}
for(const name of Object.keys(env)){if(/^(DEEPSEEK|OPENAI|ANTHROPIC|AZURE_|GEMINI|DSH_CLI$|DSH_ICODE_WORKDIR|DSH_TOKEN|DSH_API|ELECTRON_RUN_AS_NODE)/i.test(name))delete env[name]}
for(const name of ['DSH_PROFILE','DSH_PROFILE_DIR','DSH_SHELL','DSH_SESSION_ID','DSH_WEB_URL','DSH_NODE_EXECUTABLE','DSH_INSTALL_DIR'])delete env[name]
let app,page,ic,closing=false,failed=null
const png=async name=>{const file=join(screens,name);await page.screenshot({path:file,timeout:6000,animations:'disabled',scale:'css'});return file}
const configure=operation=>{const r=spawnSync(process.execPath,['scripts/desktop.js',operation],{env,windowsHide:true,cwd:root,stdio:['ignore','pipe','pipe'],timeout:85000,encoding:'utf8'});assert.ifError(r.error);assert.equal(r.status,0,(r.stdout+r.stderr).slice(-700))}
async function start(){
  closing=false;app=await _electron.launch({executablePath:exe,env,cwd:fx.cwd,args:['--user-data-dir='+userData,'--lang=zh-CN','--disable-gpu'],timeout:35000})
  if(!previous.trim())await app.evaluate(({app})=>{if(app.isDefaultProtocolClient('dsh'))app.removeAsDefaultProtocolClient('dsh')}).catch(()=>{})
  page=await until(()=>app.windows().find(w=>w.url().startsWith('dsh-app://app/')),'Desktop window');page.setDefaultTimeout(16000)
  page.on('pageerror',e=>{if(!closing)failed=failed||new Error('Desktop pageerror: '+e.message)})
  await page.getByText('DSH test',{exact:true}).first().waitFor()
  reportDesktop=await app.evaluate(({app})=>[app.getVersion(),app.getPath('userData'),app.isPackaged]);assert.equal(reportDesktop[1],userData)
}
let reportDesktop=null
async function stop(){
  if(!app)return;closing=true;const proc=app.process(),pid=proc.pid
  try{
    if(!previous.trim())await app.evaluate(({app})=>{if(app.isDefaultProtocolClient('dsh'))app.removeAsDefaultProtocolClient('dsh')}).catch(()=>{})
    const exited=proc.exitCode===null?once(proc,'exit'):Promise.resolve();let timer
    try{await Promise.race([app.close(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Desktop did not exit')),12000)})]);await Promise.race([exited,delay(6000)])}
    catch{await app.evaluate(({app})=>app.exit(1)).catch(()=>{});await Promise.race([exited,delay(3000)])}
    finally{clearTimeout(timer)}
    if(proc.exitCode===null&&pid){try{spawnSync('taskkill',['/pid',String(pid),'/T','/F'],{windowsHide:true,stdio:'ignore'})}catch{};await delay(700)}
  }finally{app=page=ic=undefined}
  await delay(500)
}
try{
  for(const dir of [project,profile,userData,env.LOCALAPPDATA,join(fx.dir,'Documents')])mkdirSync(dir,{recursive:true})
  copyFileSync(fx.patch,join(profile,'cordis.patch.yml'))
  await start();assert.equal(existsSync(manifest),true);assert.equal(JSON.parse(readFileSync(manifest,'utf8')).dsh.profile.bundles.includes('dsh-icode'),false);await stop()
  configure('install');assert.equal(JSON.parse(readFileSync(manifest,'utf8')).dsh.profile.bundles.includes('dsh-icode'),true)
  await start();await page.locator('[data-backend=icode]').first().click()
  ic=page.frameLocator('#dsh-icode-view');await ic.getByText('ic-test',{exact:true}).first().waitFor();await delay(600)
  const frame=page.frames().find(f=>f.url().includes('dsh-icode-view=1'));assert.ok(frame)
  await ic.locator('[data-backend=dsh]').first().click();await page.locator('#dsh-icode-view').waitFor({state:'hidden'});await delay(400)
  const submit=async(view,text)=>{const input=view.locator('[data-composer-input]').first();await input.fill(text);await input.press('Enter')}
  const report=await runEcoIsolation({platform:'desktop',fx,page,ic,frame,submit,png})
  assert.equal(failed,null,'Desktop errors '+failed?.message)
  writeFileSync(join(screens,'eco-desktop-isolation.json'),JSON.stringify(report,null,2)+'\n')
  console.log('REAL_ECO_DESKTOP_OK '+JSON.stringify({desktopVersion:reportDesktop[0],node:process.versions.node,report}))
}catch(e){failed=failed||e;console.error('REAL_ECO_DESKTOP_FAIL',failed?.stack||failed)}
finally{try{await stop()}catch(e){if(!failed)failed=e}fx.close()}
if(failed)process.exitCode=1
