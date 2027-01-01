// t48 DSH-INT-09 real evidence probe (supported Node + real DSH Web 0.4.0-rc.2 + real iCode 0.43 + Chrome/Playwright):
// - cordis_inspect Config.listConfigs sees native Schemastery schema for dsh-icode
// - real DSH plugin-manager row config page renders tools.enabled/allow/deny and saves into isolated profile patch
// - valid allow+deny live-updates iCode /tools policy; duplicate/empty items reject and restore
// - iCode /tools UI shows effective source/allow/deny
//   node tests/compat/probe-real-config-ui.mjs
import assert from 'node:assert/strict'
import {spawn,spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {fixture} from '../fixture.js'
import {findCli,root} from '../../scripts/dsh.js'
import {isSupportedNode} from '../../scripts/runtime.js'

assert.ok(isSupportedNode(), 'requires a supported Node (24.22.3+ or 26.13.1+)')
const require=createRequire(import.meta.url)
const playwright=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const screens=join(root,'docs','compat','screens'); mkdirSync(screens,{recursive:true})
const fx=await fixture(); let child,browser,failed=null
const report={node:process.versions.node,screens:[]}
const png=async(page,name)=>{const file=join(screens,name);await page.screenshot({path:file,timeout:5500,animations:'disabled',scale:'css'});report.screens.push(file);return file}
try{
  const webEnv={...fx.env,DSH_CLI:findCli(),DSH_ICODE_WORKDIR:fx.cwd}
  for(const name of Object.keys(webEnv)){if(/^DSH_(?:PROFILE|PROFILE_DIR|SHELL|SESSION_ID|WEB_URL|NODE_EXECUTABLE|INSTALL_DIR)$/.test(name))delete webEnv[name]}
  // Real isolated Web profile installed with DSH CLI (safe temp DSH_HOME).
  const install=spawnSync(process.execPath,[root+'/scripts/start.js','--install-web'],{env:webEnv,cwd:fx.cwd,windowsHide:true,encoding:'utf8',timeout:60000})
  assert.equal(install.status,0,(install.stdout+install.stderr).slice(-800))
  const profilePatch=join(webEnv.DSH_HOME,'profiles','web','cordis.patch.yml')
  const profile=join(webEnv.DSH_HOME,'profiles','web','package.json')
  assert.ok(existsSync(profile)&&JSON.parse(readFileSync(profile,'utf8')).dsh.profile.bundles.includes('dsh-icode'))
  // Put fixture model/settings/echo rows into the writable profile patch instead of a --patch overlay.
  writeFileSync(profilePatch,readFileSync(fx.patch,'utf8'))
  child=spawn(process.execPath,[root+'/scripts/start.js','--no-open','--port','0'],{env:webEnv,cwd:fx.cwd,windowsHide:true,stdio:['ignore','pipe','pipe']})
  const url=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('DSH Web startup timeout')),45000); let log=''
    const recv=d=>{log+=d;const m=log.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+(?=\s)/);if(m){clearTimeout(timer);resolve(m[0])}}
    child.stdout.on('data',recv);child.stderr.on('data',recv)
    child.on('exit',code=>{clearTimeout(timer);reject(new Error('DSH exited '+code+'\n'+log.slice(-1200)))})
  })
  browser=await playwright.chromium.launch({executablePath:process.env.CHROME_PATH,headless:true})
  const context=await browser.newContext({locale:'zh-CN',viewport:{width:1380,height:865}})
  const page=await context.newPage();page.setDefaultTimeout(18000)
  const pageErrors=[];page.on('pageerror',e=>pageErrors.push(e.message))
  await page.goto(url,{waitUntil:'domcontentloaded'})
  await page.getByText('DSH test',{exact:true}).first().waitFor()

  // 1. Real DSH cordis_inspect Config.listConfigs through DSH original Agent.
  const beforeCalls=fx.model.calls.length
  fx.model.actions=[{trigger:'t48-inspect-config',name:'cordis_inspect',args:{query:{platform:'host',provider:'Config',method:'listConfigs',input:{entry:'include:dsh-icode'}}}}]
  const outerInput=page.locator('[data-composer-input]').first()
  await outerInput.fill('t48-inspect-config');await outerInput.press('Enter')
  let inspected=null
  for(let i=0;i<80;i++){
    const calls=fx.model.calls.slice(beforeCalls).filter(c=>c.model==='dsh-test')
    if(calls.length>=2){
      const tool=calls.at(-1).messages.filter(m=>m.role==='tool').at(-1)
      if(tool){const text=typeof tool.content==='string'?tool.content:JSON.stringify(tool.content);try{inspected=JSON.parse(text)}catch{};if(inspected?.data?.status)break}
    }
    await delay(150)
  }
  assert.ok(inspected,'real cordis_inspect tool result must arrive: calls='+JSON.stringify(fx.model.calls.slice(beforeCalls).map(c=>c.messages.map(m=>m.role))))
  assert.equal(inspected.platform,'host');assert.equal(inspected.provider,'Config');assert.equal(inspected.method,'listConfigs')
  const cfg=inspected.data
  report.configList={id:cfg.id,patchId:cfg.patchId,name:cfg.name,status:cfg.status,packageDir:cfg.packageDir||null,acceptsMissing:cfg.acceptsMissing,limitations:cfg.limitations,schemaKeys:Object.keys(cfg.schema||{})}
  assert.equal(cfg.id,'include:dsh-icode');assert.equal(cfg.status,'schema','native Schemastery Config must be recognized as schema')
  assert.equal(cfg.acceptsMissing,true);assert.deepEqual(cfg.limitations,[])
  assert.ok(cfg.packageDir&&cfg.packageDir.replace(/\\/g,'/').endsWith('/node_modules/dsh-icode'),'profile packageDir expected: '+cfg.packageDir)
  const schemaText=JSON.stringify(cfg.schema)
  for(const key of ['"tools"','"enabled"','"allow"','"deny"','https://json-schema.org/draft/2020-12/schema'])assert.ok(schemaText.includes(key),'schema missing '+key)
  console.log('CONFIG_INSPECT_OK '+JSON.stringify(report.configList))

  // 2. Open real Plugin Manager -> installed iCode bundle -> row config page.
  await page.getByRole('button',{name:'插件',exact:true}).click()
  await page.getByPlaceholder('搜索插件名称').fill('dsh-icode')
  await delay(600)
  await page.getByText('iCode 后端切换',{exact:true}).first().click()
  await delay(500)
  await page.getByRole('button',{name:'配置 iCode 后端切换'}).first().click()
  const cfgRoot=page.locator('[data-dsh-tools-config]')
  await cfgRoot.waitFor()
  const enabledBox=page.locator('[data-config-enabled]'),allowBox=page.locator('[data-config-allow]'),denyBox=page.locator('[data-config-deny]')
  const message=page.locator('[data-config-message]'),current=page.locator('[data-config-current]')
  const initial={enabled:await enabledBox.isChecked(),allow:await allowBox.inputValue(),deny:await denyBox.inputValue(),current:await current.innerText()}
  report.initial=initial
  assert.equal(initial.enabled,true);assert.match(initial.allow,/test_echo/);assert.match(initial.current,/dsh-icode config\.tools/)
  await png(page,'dsh-int09-plugin-config-before.png')
  const block=()=>{const text=readFileSync(profilePatch,'utf8');const start=text.indexOf('- id: dsh-icode');const end=text.indexOf('\n- ',start+1);return text.slice(start,end<0?undefined:end)}
  const initialPatch=block();assert.match(initialPatch,/allow:/);assert.match(initialPatch,/test_media_offload/)

  // 3. Valid tools.allow + tools.deny save through the real DSH config page.
  const nl=String.fromCharCode(10)
  await allowBox.fill(['test_echo','test_media'].join(nl))
  await denyBox.fill('test_media_offload')
  await page.locator('[data-config-save]').click()
  let saved=false
  for(let i=0;i<50;i++){if((await message.innerText()).startsWith('已保存')){saved=true;break}await delay(120)}
  assert.ok(saved,'valid config save must succeed: '+await message.innerText())
  assert.match(await current.innerText(),/allow test_echo, test_media · deny test_media_offload/)
  const savedPatch=block()
  assert.match(savedPatch,/allow:\s+- test_echo\s+- test_media\s+deny:\s+- test_media_offload/)
  assert.notEqual(savedPatch,initialPatch)
  report.validSave={message:await message.innerText(),current:await current.innerText(),patch:savedPatch.trim()}
  await png(page,'dsh-int09-plugin-config-saved.png')
  console.log('CONFIG_VALID_SAVE_OK '+JSON.stringify(report.validSave))

  // 4. Illegal duplicate / empty tool name: DSH rejects, patch is byte-stable and accepted state restored.
  for(const [label,badAllow] of [['duplicate',['test_echo','test_echo'].join(nl)],['empty-item',['test_echo','','test_media'].join(nl)]]){
    await allowBox.fill(badAllow)
    await page.locator('[data-config-save]').click()
    let failedMsg=false
    for(let i=0;i<50;i++){if((await message.innerText()).startsWith('保存失败')){failedMsg=true;break}await delay(120)}
    assert.ok(failedMsg,label+' invalid config must fail readably: '+await message.innerText())
    assert.equal(block(),savedPatch,label+' rejection must not modify the profile patch')
    assert.match(await current.innerText(),/allow test_echo, test_media · deny test_media_offload/,label+' must restore last accepted values')
    await delay(250)
    assert.equal(await allowBox.inputValue(),['test_echo','test_media'].join(nl),label+' draft must restore accepted value')
    report[label]={message:await message.innerText(),current:await current.innerText(),patchUnchanged:true}
  }
  await png(page,'dsh-int09-plugin-config-invalid-restored.png')
  console.log('CONFIG_INVALID_REJECT_OK '+JSON.stringify({duplicate:report.duplicate,emptyItem:report['empty-item']}))

  // 5. Legal enabled=false then re-enable true (patch and config form behaviour).
  await enabledBox.uncheck();await page.locator('[data-config-save]').click()
  for(let i=0;i<50;i++){if((await current.innerText()).includes('enabled false'))break;await delay(120)}
  assert.match(await current.innerText(),/enabled false/)
  assert.match(block(),/enabled:\s*false/)
  report.disabledSave={current:await current.innerText(),patch:block().trim()}
  await enabledBox.check();await page.locator('[data-config-save]').click()
  for(let i=0;i<50;i++){if((await current.innerText()).includes('enabled true'))break;await delay(120)}
  assert.match(await current.innerText(),/enabled true/)
  assert.match(block(),/enabled:\s*true/)
  report.reenabledSave={current:await current.innerText()}
  console.log('CONFIG_ENABLED_TOGGLE_OK '+JSON.stringify({disabled:report.disabledSave.current,reenabled:report.reenabledSave.current}))

  // 6. Switch to real iCode: effective policy and /tools UI show same source/allow/deny.
  await page.locator('[data-backend=icode]').first().click()
  const ic=page.frameLocator('#dsh-icode-view')
  await ic.getByText('ic-test',{exact:true}).first().waitFor();await delay(700)
  const policy=await ic.locator('body').evaluate(()=>window.dshIcode.request('session/tools',{sessionId:window.dshIcode.panel.current()}))
  report.policy={items:policy.items?.map(i=>i.key),bridge:{enabled:policy.bridge.enabled,mode:policy.bridge.mode,allow:policy.bridge.allow,deny:policy.bridge.deny,source:policy.bridge.source}}
  assert.deepEqual(report.policy.items,['test_media','test_echo'])
  assert.equal(policy.bridge.enabled,true);assert.equal(policy.bridge.mode,'explicit-allow')
  assert.deepEqual(policy.bridge.allow,['test_echo','test_media']);assert.deepEqual(policy.bridge.deny,['test_media_offload'])
  assert.equal(policy.bridge.source,'dsh-icode config.tools')
  const innerInput=ic.locator('[data-composer-input]').first();await innerInput.fill('/tools');await innerInput.press('Enter')
  const toolsView=ic.locator('[data-view="tools"]').first();await toolsView.waitFor()
  const uiText=(await toolsView.innerText()).replace(/\s+/g,' ')
  report.toolsUi=uiText.slice(0,900)
  for(const expected of ['生效来源 · dsh-icode config.tools','生效 allow · test_echo, test_media','deny · test_media_offload'])assert.ok(uiText.includes(expected),'iCode /tools missing '+expected+': '+uiText.slice(0,600))
  await png(page,'dsh-int09-icode-tools-effective.png')
  assert.deepEqual(pageErrors,[],'real config page flow must have no page errors: '+pageErrors.join(' | '))
  report.screens=report.screens.map(p=>'docs/compat/screens/'+p.split(/[\\/]/).pop())
  writeFileSync(join(screens,'dsh-int09-config-ui.json'),JSON.stringify(report,null,2)+'\n')
  console.log('REAL_CONFIG_UI_OK '+JSON.stringify({node:report.node,configStatus:cfg.status,packageDir:cfg.packageDir,initialAllow:initial.allow,validAllow:report.policy.bridge.allow,validDeny:report.policy.bridge.deny,source:report.policy.bridge.source,screens:report.screens.map(p=>p.replace(root,'').replace(/\\/g,'/'))}))
}catch(error){failed=error;console.error('REAL_CONFIG_UI_FAIL',error?.stack||error)}
finally{
  await browser?.close()
  if(child&&child.exitCode===null){const exited=once(child,'exit');try{spawnSync('taskkill',['/pid',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'})}catch{};await exited;await delay(1200)}
  fx.close()
}
if(failed)process.exitCode=1
