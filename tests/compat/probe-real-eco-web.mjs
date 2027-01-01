// t48 DSH-ECO-04 real Web evidence: isolated DSH Web + iCode + Chrome.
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
import {runEcoIsolation} from './eco-isolation-core.js'
assert.ok(isSupportedNode(),'requires a supported Node (24.22.3+ or 26.13.1+)')
const require=createRequire(import.meta.url),playwright=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const screens=join(root,'docs','compat','screens');mkdirSync(screens,{recursive:true})
const fx=await fixture();let child,browser,failed=null
try{
  child=spawn(process.execPath,[join(root,'scripts/start.js'),'--patch',fx.patch,'--no-open','--port','0'],{env:{...fx.env,DSH_CLI:findCli(),DSH_ICODE_WORKDIR:fx.cwd,DSH_ICODE_POLICY_AUDIT:join(fx.dir,'dsh-eco-audit.jsonl')},cwd:fx.cwd,windowsHide:true,stdio:['ignore','pipe','pipe']})
  const url=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('DSH Web startup timeout')),45000);let log='';const recv=b=>{log+=b;const m=log.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+(?=\s)/);if(m){clearTimeout(timer);resolve(m[0])}};child.stdout.on('data',recv);child.stderr.on('data',recv);child.on('exit',c=>{clearTimeout(timer);reject(new Error('DSH exit '+c+' '+log.slice(-700)))})})
  browser=await playwright.chromium.launch({executablePath:process.env.CHROME_PATH,headless:true})
  const context=await browser.newContext({locale:'zh-CN',viewport:{width:1380,height:865}})
  const page=await context.newPage();page.setDefaultTimeout(18000)
  const errors=[];page.on('pageerror',e=>errors.push(e.message))
  await page.goto(url,{waitUntil:'domcontentloaded'});await page.getByText('DSH test',{exact:true}).first().waitFor()
  await page.locator('[data-backend=icode]').first().click()
  const ic=page.frameLocator('#dsh-icode-view');await ic.getByText('ic-test',{exact:true}).first().waitFor();await delay(500)
  const frame=()=>page.frames().find(f=>f.url().includes('dsh-icode-view=1'))
  await ic.locator('[data-backend=dsh]').first().click()
  await page.locator('#dsh-icode-view').waitFor({state:'hidden'})
  await delay(400)
  const submit=async(view,text)=>{const input=view.locator('[data-composer-input]').first();await input.fill(text);await input.press('Enter')}
  const png=async name=>{const file=join(screens,name);await page.screenshot({path:file,timeout:8500,animations:'disabled',scale:'css'});return file}
  const report=await runEcoIsolation({platform:'web',fx,page,ic,frame:frame(),submit,png})
  assert.deepEqual(errors,[],'eco web page errors '+errors.join(' | '))
  writeFileSync(join(screens,'eco-web-isolation.json'),JSON.stringify(report,null,2)+'\n')
  console.log('REAL_ECO_WEB_OK '+JSON.stringify({node:process.versions.node,report}))
}catch(e){failed=e;console.error('REAL_ECO_WEB_FAIL',e?.stack||e)}
finally{await browser?.close();if(child&&child.exitCode===null){const exited=once(child,'exit');try{spawnSync('taskkill',['/pid',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'})}catch{};await exited;await delay(1200)}fx.close()}
if(failed)process.exitCode=1
