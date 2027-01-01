// t42 DSH-INT-39 real browser storage isolation probe (supported Node + real
// DSH Web 0.4.0-rc.2 + iCode 0.43 + Chrome/Playwright). Cross-writes from the
// outer DSH document and the real iCode iframe verify localStorage prefix
// (canonical), sessionStorage namespace, IndexedDB database namespace, cookie
// namespace and Service Worker registration refusal without breaking DSH Web.
//   node tests/compat/probe-real-storage-isolation.mjs
import assert from 'node:assert/strict'
import {spawn,spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {createRequire} from 'node:module'
import {setTimeout as delay} from 'node:timers/promises'
import {fixture} from '../fixture.js'
import {findCli,root} from '../../scripts/dsh.js'
import {isSupportedNode} from '../../scripts/runtime.js'

assert.ok(isSupportedNode(), 'requires a supported Node (24.22.3+ or 26.13.1+)')
const require=createRequire(import.meta.url)
const playwright=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const fx=await fixture()
let child,browser,failed=null
const report={node:process.versions.node}
try{
  child=spawn(process.execPath,[root+'/scripts/start.js','--patch',fx.patch,'--no-open','--port','0'],{
    env:{...fx.env,DSH_CLI:findCli(),DSH_ICODE_WORKDIR:fx.cwd},cwd:fx.cwd,windowsHide:true,stdio:['ignore','pipe','pipe'],
  })
  const url=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('DSH Web startup timeout')),45000)
    let log=''
    const receive=d=>{log+=d;const m=log.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+(?=\s)/);if(m){clearTimeout(timer);resolve(m[0])}}
    child.stdout.on('data',receive);child.stderr.on('data',receive)
    child.on('exit',code=>{clearTimeout(timer);reject(new Error('DSH exited '+code+'\n'+log))})
  })
  browser=await playwright.chromium.launch({executablePath:process.env.CHROME_PATH,headless:true})
  const context=await browser.newContext({locale:'zh-CN',viewport:{width:1380,height:865}})
  const page=await context.newPage();page.setDefaultTimeout(18000)
  const pageErrors=[];page.on('pageerror',e=>pageErrors.push(e.message))
  await page.goto(url,{waitUntil:'domcontentloaded'})
  await page.getByText('DSH test',{exact:true}).first().waitFor()
  await page.locator('[data-backend=icode]').first().click()
  const ic=page.frameLocator('#dsh-icode-view')
  await ic.getByText('ic-test',{exact:true}).first().waitFor()
  const frame=()=>page.frames().find(f=>f.url().includes('dsh-icode-view=1'))
  await delay(500)
  const isolation=await frame().evaluate(()=>window.dshIcode.storageIsolation)
  for(const key of ['localStorage','sessionStorage','indexedDB','cookies'])assert.equal(isolation[key],'prefixed',key+' must be namespace-isolated: '+JSON.stringify(isolation))
  assert.ok(['registration-disabled','not-available'].includes(isolation.serviceWorker),'Service Worker must be disabled/not available: '+JSON.stringify(isolation))
  report.isolation=isolation

  // sessionStorage cross-write: public iCode key is namespaced in the shared
  // backing storage; outer DSH raw keys are unchanged.
  await page.evaluate(()=>sessionStorage.setItem('t42_outer_key','outer-value'))
  const outerBefore=await page.evaluate(()=>Object.fromEntries(Object.keys(sessionStorage).sort().map(k=>[k,sessionStorage.getItem(k)])))
  const innerSession=await frame().evaluate(()=>{sessionStorage.setItem('t42_inner_key','inner-session-value');return {get:sessionStorage.getItem('t42_inner_key'),length:sessionStorage.length,keys:Object.keys(sessionStorage).sort()}})
  const outerAfter=await page.evaluate(()=>Object.fromEntries(Object.keys(sessionStorage).sort().map(k=>[k,sessionStorage.getItem(k)])))
  assert.equal(innerSession.get,'inner-session-value')
  assert.ok(!outerBefore['t42_inner_key'],'inner raw key must not pre-exist outer')
  assert.ok(!Object.hasOwn(outerAfter,'t42_inner_key'),'outer DSH must not see plain iCode session key')
  assert.equal(outerAfter['dsh-icode:t42_inner_key'],'inner-session-value','inner public key is namespaced in raw backing')
  assert.equal(outerAfter['t42_outer_key'],'outer-value','outer DSH sessionStorage key unchanged')
  assert.equal(outerAfter['dsh-icode.active'],outerBefore['dsh-icode.active'] ?? outerAfter['dsh-icode.active'],'only intentional active preference key is shared unprefixed')
  report.sessionStorage={inner:innerSession,outerRawNamespaced:true,outerDshKeyUnchanged:true,intentionalActiveKey:'dsh-icode.active'}
  console.log('STORAGE_SESSION_OK '+JSON.stringify(report.sessionStorage))

  // Cookie cross-write: iCode hides outer cookies and prefixes names it sets;
  // raw browser jar keeps DSH outer cookie untouched with namespaced inner one.
  await page.evaluate(()=>{document.cookie='t42_outer_cookie=outer-secret; path=/'})
  const innerCookie=await frame().evaluate(()=>{const before=document.cookie;document.cookie='t42_inner_cookie=inner-secret; path=/';return {before,after:document.cookie}})
  const outerCookie=await page.evaluate(()=>document.cookie)
  const jar=await context.cookies()
  assert.ok(!innerCookie.before.includes('t42_outer_cookie'),'iCode document.cookie must hide outer DSH cookies: '+innerCookie.before)
  assert.ok(innerCookie.after.includes('t42_inner_cookie=inner-secret') && !innerCookie.after.includes('dsh-icode:t42_inner_cookie'),'iCode reads its cookie name unprefixed within its namespace')
  assert.ok(!innerCookie.after.includes('t42_outer_cookie'),'outer cookie remains hidden after inner write')
  assert.ok(outerCookie.includes('t42_outer_cookie=outer-secret'))
  assert.ok(!/(?:^|;\s*)t42_inner_cookie=/.test(outerCookie),'outer DSH never sees plain iCode cookie name')
  assert.ok(jar.some(c=>c.name==='t42_outer_cookie'&&c.value==='outer-secret'))
  assert.ok(jar.some(c=>c.name==='dsh-icode:t42_inner_cookie'&&c.value==='inner-secret'))
  report.cookies={innerBefore:innerCookie.before,innerAfter:innerCookie.after,outer:outerCookie,jar:jar.filter(c=>c.name.includes('t42_')).map(c=>c.name)}
  console.log('STORAGE_COOKIE_OK '+JSON.stringify(report.cookies))

  // IndexedDB cross-write: outer DB and inner same-name DB are distinct because
  // the iframe IDBFactory proxy prefixes database names.
  await page.evaluate(()=>new Promise((resolve,reject)=>{
    const req=indexedDB.open('t42_outer_db',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('outer_only')
    req.onsuccess=()=>{req.result.close();resolve(true)}
    req.onerror=()=>reject(req.error)
  }))
  const innerDb=await frame().evaluate(()=>new Promise((resolve,reject)=>{
    const req=indexedDB.open('t42_outer_db',1)
    let upgraded=false
    req.onupgradeneeded=()=>{upgraded=true;req.result.createObjectStore('inner_scope')}
    req.onsuccess=()=>{const db=req.result;resolve({upgraded,names:[...db.objectStoreNames],version:db.version});db.close()}
    req.onerror=()=>reject(req.error)
  }))
  assert.equal(innerDb.upgraded,true,'inner same-name DB must be a separate prefixed database')
  assert.deepEqual(innerDb.names,['inner_scope'],'inner DB must not contain outer DSH object stores')
  const dbs=await page.evaluate(async()=>(await indexedDB.databases()).map(d=>d.name).filter(n=>n.includes('t42_outer_db')).sort())
  assert.ok(dbs.includes('t42_outer_db') && dbs.includes('dsh-icode:t42_outer_db'),'raw origin DB names must be separate outer and prefixed inner: '+JSON.stringify(dbs))
  const innerList=await frame().evaluate(async()=>(await indexedDB.databases()).map(d=>d.name).filter(n=>n.includes('t42_outer_db')).sort())
  assert.deepEqual(innerList,['t42_outer_db'],'iCode proxy lists only its own namespaced DB names')
  report.indexedDB={inner:innerDb,rawNames:dbs,innerVisibleNames:innerList}
  console.log('STORAGE_INDEXEDDB_OK '+JSON.stringify(report.indexedDB))

  // Service Worker registration is refused readably inside iCode; outer DSH
  // ServiceWorkerContainer remains native/unmodified.
  const sw=await frame().evaluate(async()=>{
    const container=navigator.serviceWorker
    if(!container||typeof container.register!=='function')return {available:false}
    let error=null
    try{await container.register('t42-probe-service-worker.js',{scope:'./'})}catch(e){error={name:e.name,message:e.message}}
    const regs=await container.getRegistrations().catch(()=>null)
    return {available:true,error,registrations:regs?.length??null,getRegistration:(await container.getRegistration('./').catch(()=>null))??null}
  })
  report.serviceWorker=sw
  if(sw.available){
    assert.equal(isolation.serviceWorker,'registration-disabled')
    assert.equal(sw.error?.name,'NotSupportedError')
    assert.match(sw.error.message,/iCode 标签已禁用 Service Worker 注册.*DSH 原标签.*DSH 原注册不受影响/)
    assert.equal(sw.registrations,0)
    assert.equal(sw.getRegistration,null)
    const outerSw=await page.evaluate(()=>({has:!!navigator.serviceWorker,registerType:typeof navigator.serviceWorker?.register,patched:String(navigator.serviceWorker?.register).includes('iCode 标签已禁用')}))
    assert.deepEqual(outerSw,{has:true,registerType:'function',patched:false},'outer DSH ServiceWorkerContainer must stay untouched')
    report.outerServiceWorkerUnmodified=true
  }else{
    assert.equal(isolation.serviceWorker,'not-available')
    report.outerServiceWorkerNote='127.0.0.1 fixture page reported no navigator.serviceWorker in this browser mode; no fake success or registration performed'
  }
  console.log('STORAGE_SERVICEWORKER_OK '+JSON.stringify(report.serviceWorker))
  assert.deepEqual(pageErrors,[],'real storage isolation probe must have no page errors')
  console.log('REAL_STORAGE_ISOLATION_OK '+JSON.stringify(report))
}catch(error){
  failed=error
  console.error('REAL_STORAGE_ISOLATION_FAIL',error?.stack||error)
}finally{
  await browser?.close()
  if(child&&child.exitCode===null){
    const exited=once(child,'exit')
    try{spawnSync('taskkill',['/pid',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'})}catch{}
    await exited;await delay(1200)
  }
  fx.close()
}
if(failed)process.exitCode=1
