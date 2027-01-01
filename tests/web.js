// Optional end-to-end test. Uses a real DSH web profile, Python iCode,
// Chromium and local model. Only the isolated test directories are modified.
import {spawn, spawnSync, execFileSync, execFile} from 'node:child_process'
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {promisify} from 'node:util'
import {once} from 'node:events'
import {join} from 'node:path'
import {createRequire} from 'node:module'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {findCli, root} from '../scripts/dsh.js'
import {fixture} from './fixture.js'
import {chooseMore} from './web-more.js'
import {until} from './runtime.js'

const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const blank = process.argv.includes('--blank')
const fx = await fixture(blank?{models:[]}:undefined)
if(process.argv.includes('--layout')){
  for(const [id,name,model_id] of [['ic-alt','图像助手','vision-v7'],['ic-test','编程助手','ic-test']]){
    const path=join(fx.config,'models',id+'.yaml')
    writeFileSync(path,JSON.stringify({...JSON.parse(readFileSync(path,'utf8')),name,model_id}))
  }
}
if(process.argv.includes('--support'))execFileSync('git',['init','-b','demo/branch-53',fx.cwd],{
  windowsHide:true,env:fx.env,stdio:'pipe',
})
const launcher = join(process.env.DSH_ICODE_TEST_ROOT || root, 'scripts/start.js')
const webEnv={...fx.env, DSH_CLI:findCli(), DSH_ICODE_WORKDIR:fx.cwd}
// A browser run may itself be launched from inside a DSH host shell. Never leak
// the host's profile/session variables into the isolated test Web server.
for(const name of Object.keys(webEnv)){
  if(/^DSH_(?:PROFILE|PROFILE_DIR|SHELL|SESSION_ID|WEB_URL|NODE_EXECUTABLE|INSTALL_DIR)$/.test(name))delete webEnv[name]
}
const opts = {env:webEnv, windowsHide:true, cwd:fx.cwd}
const missing = process.argv.includes('--missing-icode')
if (missing) opts.env.DSH_ICODE_PYTHON = join(fx.dir,'uninstalled-python')
let child, page, browser
const installed = process.argv.includes('--installed')
const configure=operation=>execFileSync(process.execPath,[launcher,operation],
  {...opts, stdio:'pipe', timeout:60000})
const hasBundle=()=>{
  const profile=join(fx.env.DSH_HOME,'profiles','web','package.json')
  return existsSync(profile)&&!!JSON.parse(readFileSync(profile,'utf8')).dsh?.profile?.bundles?.includes('dsh-icode')
}

async function submit(view, text) {
  const input = view.locator('[data-composer-input]').first()
  await input.fill(text)
  await input.press('Enter')
}
const visible = (view,text) => view.getByText(text,{exact:true}).first().waitFor({state:'visible'})
// The rendered final assistant/tool text can arrive before the native turn
// clears its running flag. Operations such as rollbackPlan/fork/clear call the
// backend require_idle() guard, so support must wait for real turn completion
// rather than racing the UI label on loaded hosted runners.
async function waitTurnIdle(ic,label,timeout=25000){
  return until(async()=>{
    const state=await ic.locator('body').evaluate(()=>window.dshIcode.request(
      'session/monitor',{sessionId:window.dshIcode.panel.current()}))
    return state&&state.running===false?state:null
  },label,timeout)
}
const tab = (view,name) => view.locator('[data-backend=' + name + ']').first()
const receipts = () => existsSync(fx.env.DSH_ICODE_RECEIPTS)
  ? readFileSync(fx.env.DSH_ICODE_RECEIPTS,'utf8').trim().split('\n') : []
async function exercise() {
  if (installed) {
    assert.equal(hasBundle(),false)
    configure('--install-web')
    assert.equal(hasBundle(),true)
    configure('--install-web')
  }
  child = spawn(process.execPath,[launcher,'--patch',fx.patch,'--no-open','--port','0'],opts)
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('DSH startup timeout')),40000)
    child.on('exit', code => {clearTimeout(timer);reject(new Error('DSH exited: ' + code))})
    let log = ''
    function receive(data) {
      log += data
      const match = log.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+(?=\s)/)
      if (match) {clearTimeout(timer);resolve(match[0])}
    }
    child.stdout.on('data',receive)
    child.stderr.on('data',receive)
  })
  browser = await pw.chromium.launch({executablePath:process.env.CHROME_PATH, headless:true})
  page = await browser.newPage({locale:'zh-CN', viewport:{width:1380,height:865}})
  // Supply the documented desktop picker result without opening an OS dialog.
  const project = join(fx.dir,'Web-project')
  mkdirSync(project)
  writeFileSync(join(fx.cwd,'sample-readme.txt'),'sample-contents-375\n')
  await page.addInitScript(path => {
    window.__DSH_DIRECTORY_PICKER__ = {pick:async () => path}
  }, project)
  page.setDefaultTimeout(18000)
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  page.on('console', m => {
    if (m.type()==='error'||(m.type()==='warning'&&/did not activate|duplicate decoration/i.test(m.text())))
      errors.push(m.text().slice(0,230))
  })
  if (process.env.DSH_ICODE_DEBUG) {
    page.on('console', m=>{ if (['warning','error'].includes(m.type())) console.log(m.type(),m.text().slice(0,160)) })
    page.on('websocket',ws=>{
      if (!ws.url().includes('/icode/')) return
      ws.on('framesent',({payload})=>{
        const f=JSON.parse(payload)
        if (f.endpoint === 'session/follow') console.log('open',f.payload.args)
      })
      ws.on('framereceived',({payload})=>{
        const f=JSON.parse(payload)
        if (f.value?.type==='snapshot'||f.type==='error') console.log('snapshot', f.error, f.value?.cursor,f.value?.records?.length)
      })
    })
  }
  page.on('response', async res => {
    if (res.url().endsWith('/icode/rpc') && res.request().method() === 'POST') {
      if (process.env.DSH_ICODE_DEBUG && res.request().postDataJSON()?.method.startsWith('workspaceFiles/'))
        console.log('file request',res.request().postDataJSON()?.method,Object.keys(res.request().postDataJSON().payload.args))
      const payload = await res.json().catch(()=>null)
      if (payload?.result?.ok === false) {
        if (missing && res.request().postDataJSON().method==='backend/info') return
        console.log('error',res.request().postDataJSON()?.method,payload.result.error.message)
        errors.push(payload.result.error.message)
      }
    }
  })
  // Navigation itself may need to wait for a slow hosted plugin load before
  // DOMContentLoaded. Give only goto an explicit cold-load budget; keep the
  // 18s default for every subsequent interaction/visibility assertion.
  await page.goto(url, {waitUntil:'domcontentloaded', timeout:60000})
  await visible(page,'DSH test')
  assert.equal(await tab(page,'dsh').getAttribute('aria-pressed'),'true')
  await submit(page,'DSH-side-only')
  await visible(page,'DSH OK')
  if(process.argv.includes('--layout')){
    // Hold the first connection so a quick return to DSH always wins, even
    // when starting the native iCode process takes several seconds.
    let route
    await page.route('**/icode/rpc',r=>{route=r},{times:1})
    await tab(page,'icode').click()
    await visible(page,'正在连接 iCode…')
    const held=await until(()=>route,'first iCode connection',5000)
    assert.equal(held.request().postDataJSON().method,'backend/info')
    await tab(page,'dsh').click()
    await held.continue()
    await (await held.request().response()).finished()
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
    assert.equal(await page.locator('#dsh-icode-view,.di-notice').count(),0)
    assert.equal(await page.evaluate(()=>sessionStorage.getItem('dsh-icode.active')),'dsh')
    await visible(page,'DSH OK')
  }
  await tab(page,'icode').click()
  if (missing) {
    await page.getByRole('alert').filter({hasText:/iCode/}).waitFor()
    assert.equal(await page.locator('#dsh-icode-view').count(),0)
    await submit(page,'still-DSH')
    await page.getByText('DSH OK',{exact:true}).nth(1).waitFor()
    assert.deepEqual(errors,[])
    console.log('Missing iCode reported, DSH remains usable')
    return
  }
  const ic = page.frameLocator('#dsh-icode-view')
  if(blank)await tab(ic,'icode').waitFor()
  else await visible(ic,process.argv.includes('--layout')?'编程助手':'ic-test')
  assert.equal(await tab(ic,'icode').getAttribute('aria-pressed'),'true')
  if(process.argv.includes('--extended')){
    const {extended}=await import('./web-extended.js')
    // Support's diff/rollback sequence only waits for visible text before
    // opening rollback (backend rollbackPlan requires an idle chat). In that
    // group, also await real idle after final iCode responses. Other groups keep
    // their existing waiting semantics unchanged.
    const extendedVisible=process.argv.includes('--support')
      ? async(view,text)=>{
          const seen=await visible(view,text)
          if(view===ic&&(text==='TOOL-FINISHED'||text==='iCode OK'))
            await waitTurnIdle(ic,'support turn idle after '+text)
          return seen
        }
      : visible
    await extended({page,ic,fx,visible:extendedVisible,submit,tab,root,errors})
    assert.deepEqual(errors,[])
    return
  }
  await chooseMore(ic,'tools')
  await visible(ic,'dsh_test_echo')
  await page.screenshot({path:join(root,'.local','tools.png')})
  await ic.getByRole('button',{name:'返回对话',exact:true}).click()
  assert.doesNotMatch(await ic.locator('body').innerText(),/DSH-side-only/)
  await submit(ic,'TEST-917')
  await visible(ic,'iCode OK')
  assert.equal(fx.model.calls[0].model,'dsh-test')
  const tools = fx.model.calls.find(c=>c.model==='ic-test').tools.map(x=>x.function.name)
  console.log('iCode can see:',tools.filter(x=>x.startsWith('dsh_')).join(', '))
  if (process.env.DSH_ICODE_DEBUG) console.log('native',tools.filter(x=>/ask|question|read|file/.test(x)))
  assert.ok(tools.includes('dsh_test_echo'))
  await submit(ic,'tool-test')
  const allow = ic.getByRole('button',{name:'允许一次',exact:true})
  await allow.waitFor()
  await page.screenshot({path:join(root,'.local','approval.png')})
  assert.deepEqual(receipts(),[])
  await tab(ic,'dsh').click()
  await page.locator('#dsh-icode-view').waitFor({state:'hidden'})
  await visible(page,'DSH OK')
  await page.locator('html[data-di-other-running]').waitFor({state:'attached'})
  await submit(page,'DSH-in-parallel')
  await page.getByText('DSH OK',{exact:true}).nth(1).waitFor()
  assert.deepEqual(receipts(),[])
  assert.doesNotMatch(await page.locator('body').innerText(),/TEST-917/)
  await tab(page,'icode').click()
  await allow.click()
  await ic.getByText(/^DSH-demo-[0-9a-f]{8}$/).first().waitFor()
  assert.equal(receipts().length,1)
  await visible(ic,receipts()[0])
  await page.locator('html[data-di-other-running]').waitFor({state:'detached'})
  await submit(ic,'tool-test reject')
  await allow.waitFor()
  await page.reload({waitUntil:'domcontentloaded'})
  await allow.waitFor()
  assert.equal(receipts().length,1)
  await ic.getByRole('button',{name:'拒绝',exact:true}).first().click()
  await visible(ic,'DECLINED')
  assert.equal(receipts().length,1)
  await page.reload({waitUntil:'domcontentloaded'})
  await visible(ic,receipts()[0])
  await submit(ic,'remember-me')
  await visible(ic,'RECALLED-917')
  await submit(ic,'question-test')
  await ic.getByText('Amber',{exact:true}).first().click({timeout:5500})
  const confirm = ic.getByRole('button',{name:/提交|确认|发送/}).last()
  if (await confirm.isVisible()) await confirm.click()
  await ic.getByText('ANSWER-OK',{exact:true}).first().waitFor({timeout:6500})
  if (process.platform === 'win32') {
    await ic.locator('[data-composer-input]').first().press('Control+Alt+p')
    await ic.getByText('sample-readme.txt',{exact:true}).first().click({timeout:5000})
    await ic.getByText(/sample-contents-375/).first().waitFor({timeout:6500})
    console.log('Workspace file tree and preview OK')
  }
  await tab(ic,'dsh').click()
  await visible(page,'DSH OK')
  // Simulate a separate terminal using precisely the same iCode data folder.
  const external = join(fx.dir,'external')
  mkdirSync(external)
  const native = (...args) => promisify(execFile)(process.env.ICODE_CLI || 'icode',args,
    {...opts, cwd:external,timeout:30000})
  await native('workspace','new','CLI project')
  assert.ok(existsSync(join(fx.config,'workspaces.json')))
  await native('run','-q','-a','Code','-m','ic-test','--workspace','CLI project','Outside-711')
  assert.doesNotMatch(await page.locator('body').innerText(),/Outside-711|CLI project/)
  await tab(page,'icode').click()
  await visible(ic,'CLI project')
  if (!await ic.getByText('Outside-711',{exact:true}).first().isVisible())
    await ic.getByText('CLI project',{exact:true}).first().click()
  await ic.getByText('Outside-711',{exact:true}).first().click()
  await visible(ic,'iCode OK')
  await submit(ic,'continue from Web')
  await ic.getByText('iCode OK',{exact:true}).nth(1).waitFor()
  const last = fx.model.calls.at(-1)
  assert.ok(last.messages.some(m=>m.role==='user' && m.content.includes('Outside-711')))
  if (await ic.locator('body').evaluate(()=>window.__DSH_DIRECTORY_PICKER_BACKEND__?.kind==='native')) {
    await ic.getByRole('button',{name:'添加工作区'}).click()
    await visible(ic,'Web-project')
    const w = JSON.parse(readFileSync(join(fx.config,'workspaces.json'),'utf8')).workspaces
    assert.ok(w.some(x=>x.primary_cwd===project && x.name==='Web-project'))
    console.log('Workspace created through DSH UI and found in iCode')
  }
  await tab(ic,'dsh').click()
  await page.locator('#dsh-icode-view').waitFor({state:'hidden'})
  assert.doesNotMatch(await page.locator('body').innerText(),/Web-project|CLI project/)
  await submit(page,'tool-test')
  const receipt = page.getByText(/^DSH-demo-[0-9a-f]{8}$/).first()
  const standardApproval = page.getByRole('button',{name:'允许一次',exact:true}).first()
  await receipt.or(standardApproval).first().waitFor({timeout:7000})
  if (await standardApproval.isVisible()) await standardApproval.click()
  await receipt.waitFor()
  assert.equal(receipts().length,2)
  assert.notEqual(receipts()[0],receipts()[1])
  await visible(page,receipts()[1])
  assert.equal(fx.model.calls.at(-1).model,'dsh-test')
  console.log('Same plugin called via original DSH registry')
  await delay(250)
  assert.deepEqual(errors,[])
  console.log('Browser OK: tabs, DSH + iCode chat, tool approval / rejection, reload, native CLI import and continuation')
}

try {
  await exercise()
} catch (e) {
  if (page) {
    await page.screenshot({path:join(root,'.local','failure.png')}).catch(()=>{})
    const view = await page.locator('#dsh-icode-view').isVisible() ? page.frameLocator('#dsh-icode-view') : page
    console.log((await view.locator('body').innerText()).slice(-580))
  }
  throw e
} finally {
  await browser?.close()
  if (child && child.exitCode === null) {
    const exited = once(child,'exit')
    if (process.platform === 'win32') {
      // The launcher node process owns cmd -> Electron -> Python. Killing only
      // the launcher leaves the DSH Web child holding the fixture directory.
      try { spawnSync('taskkill',['/pid',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'}) }
      catch { child.kill() }
    } else child.kill()
    await exited
    // On Windows the Python child receives EOF after the CLI handle closes.
    await delay(1600)
  }
  try {
    if(installed&&hasBundle()){
      configure('--remove-web')
      assert.equal(hasBundle(),false)
      configure('--remove-web')
      assert.equal(hasBundle(),false)
      console.log('Web profile: repeated install and removal OK')
    }
  } finally { fx.close() }
}
