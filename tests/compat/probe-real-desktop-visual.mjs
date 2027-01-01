// t48 real Windows Desktop visual matrix + DSH-INT-35 caption/menu/fullscreen geometry.
// Uses the genuine signed Desktop build, isolated temp DSH_HOME/userData, real plugin install.
// Captures light/dark x 14/16px x 320/390/1380 fresh screenshots and DOM geometry.
//   PLAYWRIGHT_MODULE=<playwright-core> node tests/compat/probe-real-desktop-visual.mjs
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {copyFileSync,existsSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {findDesktop} from '../../scripts/desktop.js'
import {root} from '../../scripts/dsh.js'
import {fixture} from '../fixture.js'
import {until} from '../runtime.js'
import {isSupportedNode} from '../../scripts/runtime.js'

assert.ok(isSupportedNode(),'requires a supported Node (24.22.3+ or 26.13.1+)')
assert.equal(process.platform,'win32','Desktop visual matrix targets Windows x64')
const {_electron}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright')
const {exe}=findDesktop()
const protocol=()=>spawnSync('reg.exe',['query','HKCU\\Software\\Classes\\dsh','/s'],{windowsHide:true,encoding:'utf8'}).stdout||''
const previous=protocol()
assert.ok(!previous.trim()||previous.toLowerCase().includes('"'+exe.toLowerCase()+'"'),'Another Desktop installation owns dsh://. Point DSH_DESKTOP_EXE at that installation.')
const screens=join(root,'docs','compat','screens');mkdirSync(screens,{recursive:true})
const fx=await fixture()
const userData=join(fx.dir,'userdata'),profile=join(fx.env.DSH_HOME,'profiles','desktop'),manifest=join(profile,'package.json'),project=join(fx.dir,'Desktop-project'),defaults=join(fx.dir,'Documents','iCode')
const env={...fx.env,LOCALAPPDATA:join(fx.dir,'local'),DSH_DESKTOP_EXE:exe,DSH_DESKTOP_OPEN_DEVTOOLS:'0',DSH_DESKTOP_DIAGNOSTIC_FILE:join(fx.dir,'startup.log')}
for(const name of Object.keys(env)){if(/^(DEEPSEEK|OPENAI|ANTHROPIC|AZURE_|GEMINI|DSH_CLI$|DSH_ICODE_WORKDIR|DSH_TOKEN|DSH_API|ELECTRON_RUN_AS_NODE)/i.test(name))delete env[name]}
// Never inherit the host DSH profile/session/install anchors: this probe owns an isolated DSH_HOME only.
for(const name of ['DSH_PROFILE','DSH_PROFILE_DIR','DSH_SHELL','DSH_SESSION_ID','DSH_WEB_URL','DSH_NODE_EXECUTABLE','DSH_INSTALL_DIR'])delete env[name]
let app,page,ic,closing=false,failed=null
const report={node:process.versions.node,states:[],screens:[],static:{},geometry:{}}
const png=async(name)=>{const file=join(screens,name);await page.screenshot({path:file,timeout:6000,animations:'disabled',scale:'css'});report.screens.push(file);return file}
const configure=operation=>{
  const result=spawnSync(process.execPath,['scripts/desktop.js',operation],{env,windowsHide:true,cwd:root,stdio:['ignore','pipe','pipe'],timeout:85000,encoding:'utf8'})
  assert.ifError(result.error);assert.equal(result.status,0,(result.stdout+result.stderr).slice(-700))
}
async function start(extra={}){
  closing=false
  app=await _electron.launch({executablePath:exe,env:{...env,...extra},cwd:fx.cwd,args:['--user-data-dir='+userData,'--lang=zh-CN','--disable-gpu'],timeout:35000})
  const data=await app.evaluate(({app,dialog},p)=>{
    if(p.transient&&app.isDefaultProtocolClient('dsh'))app.removeAsDefaultProtocolClient('dsh')
    return [app.getVersion(),app.getPath('userData'),app.isPackaged]
  },{transient:!previous.trim()})
  assert.equal(data[1],userData);assert.equal(data[2],true);report.desktopVersion=data[0]
  page=await until(()=>app.windows().find(w=>w.url().startsWith('dsh-app://app/')),'Desktop window');page.setDefaultTimeout(16000)
  page.on('pageerror',e=>{if(!closing)failed=failed||new Error('Desktop pageerror: '+e.message)})
  await page.getByText('DSH test',{exact:true}).first().waitFor()
}
async function stop(){
  if(!app)return
  closing=true
  const proc=app.process(),pid=proc.pid
  try{
    if(!previous.trim())await app.evaluate(({app})=>{if(app.isDefaultProtocolClient('dsh'))app.removeAsDefaultProtocolClient('dsh')}).catch(()=>{})
    const exited=proc.exitCode===null?once(proc,'exit'):Promise.resolve();let timer
    try{
      await Promise.race([app.close(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Desktop did not exit')),12000)})])
      await Promise.race([exited,delay(6000)])
    }catch{await app.evaluate(({app})=>app.exit(1)).catch(()=>{});await Promise.race([exited,delay(3000)])}
    finally{clearTimeout(timer)}
    if(proc.exitCode===null && pid){try{spawnSync('taskkill',['/pid',String(pid),'/T','/F'],{windowsHide:true,stdio:'ignore'})}catch{};await delay(700)}
  }finally{app=page=ic=undefined}
  await delay(500)
}
const resize=async(width,height)=>{
  await app.evaluate(({BrowserWindow},{width,height})=>{
    const win=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith('dsh-app://app/'))
    win.setMinimumSize(1,1);win.setContentSize(width,height)
  },{width,height})
  await until(async()=>{const s=await page.evaluate(()=>[innerWidth,innerHeight]);return s[0]===width&&s[1]===height},'Desktop content '+width+'x'+height,6000)
  await delay(300)
}
const cssText=readdirSync(join(root,'src')).filter(n=>n.endsWith('.css')).map(n=>readFileSync(join(root,'src',n),'utf8')).join('\n')
let refs=0,missing=[];for(const m of cssText.matchAll(/var\((--(?:dsw|dsh)-[A-Za-z0-9-]+)([^)]*)\)/g)){refs++;if(!/^\s*,/.test(m[2]))missing.push(m[1])}
report.static={privateVarReads:refs,withoutFallback:missing,deadDataWindowsMenu:cssText.includes('data-windows-menu'),titlebarFallback:cssText.includes('var(--dsh-windows-titlebar-height,0px)')}
assert.ok(refs>=60);assert.deepEqual(missing,[]);assert.equal(report.static.deadDataWindowsMenu,false)
try{
  for(const dir of [project,profile,userData,env.LOCALAPPDATA,join(fx.dir,'Documents')])mkdirSync(dir,{recursive:true})
  copyFileSync(fx.patch,join(profile,'cordis.patch.yml'))
  // First-run creates isolated Desktop profile/manifest; then install this checkout.
  await start();assert.equal(existsSync(manifest),true);assert.equal(JSON.parse(readFileSync(manifest,'utf8')).dsh.profile.bundles.includes('dsh-icode'),false);await stop()
  configure('install')
  assert.equal(JSON.parse(readFileSync(manifest,'utf8')).dsh.profile.bundles.includes('dsh-icode'),true)
  await start()
  await page.locator('[data-backend=icode]').first().click()
  ic=page.frameLocator('#dsh-icode-view');await ic.getByText('ic-test',{exact:true}).first().waitFor();await delay(700)
  const frame=()=>page.frames().find(f=>f.url().includes('dsh-icode-view=1'))
  assert.ok(frame())
  const setLook=async(theme,size)=>{
    const r=await frame().evaluate(async({theme,size})=>{
      const svc=window.dshIcode.panel.service('theme')
      await svc.setTheme(theme);await svc.setFontSize('text',size)
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(resolve,120))))
      return {theme:svc.getTheme().preference,text:svc.getTheme().fontSizes.text}
    },{theme,size})
    assert.equal(r.theme,theme);assert.equal(r.text,size);await delay(250)
  }
  const measure=async()=>{
    const inner=await frame().evaluate(async()=>{
      const html=document.documentElement,body=document.body
      const rect=sel=>{const el=document.querySelector(sel);if(!el)return null;const b=el.getBoundingClientRect();return {x:+b.x.toFixed(1),y:+b.y.toFixed(1),width:+b.width.toFixed(1),height:+b.height.toFixed(1),right:+b.right.toFixed(1),bottom:+b.bottom.toFixed(1)}}
      const tabs=document.querySelector('.di-tabs button[aria-pressed=true]');const ts=tabs?getComputedStyle(tabs):null
      const nb=window.dshIcode.notice('t48 desktop notice geometry');await new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,40)))
      const notice=rect('.di-notice');nb?.remove()
      return {theme:window.dshIcode.panel.service('theme').getTheme().preference,fontSize:window.dshIcode.panel.service('theme').getTheme().fontSizes.text,
        contentFontVar:getComputedStyle(body).getPropertyValue('--dsh-content-font-size').trim(),
        activeTabColor:ts?.color,activeTabBg:ts?.backgroundColor,
        bodyColor:getComputedStyle(body).color,bodyBg:getComputedStyle(body).backgroundColor,
        viewport:{width:innerWidth,height:innerHeight},html:{clientWidth:html.clientWidth,scrollWidth:html.scrollWidth},body:{clientWidth:body.clientWidth,scrollWidth:body.scrollWidth},
        rects:{tabs:rect('.di-tabs'),nav:rect('.di-side-nav'),stack:rect('.di-stack'),composer:rect('[data-composer-card]'),footer:rect('.di-footer')},
        notice,titlebarAttr:html.hasAttribute('data-windows-titlebar'),fullscreenAttr:html.hasAttribute('data-fullscreen'),
        titlebarHeight:getComputedStyle(html).getPropertyValue('--dsh-windows-titlebar-height').trim(),
        inlineTitlebar:html.style.getPropertyValue('--dsh-windows-titlebar-height'),
        parentComputed:getComputedStyle(parent.document.documentElement).getPropertyValue('--dsh-windows-titlebar-height').trim(),
        parentInline:parent.document.documentElement.style.getPropertyValue('--dsh-windows-titlebar-height')}
    })
    const outer=await page.evaluate(()=>{
      const html=document.documentElement,cs=getComputedStyle(html)
      const menu=[...document.querySelectorAll('[data-windows-menu]')].map(el=>{const b=el.getBoundingClientRect();return {tag:el.tagName,x:+b.x.toFixed(1),y:+b.y.toFixed(1),width:+b.width.toFixed(1),height:+b.height.toFixed(1),right:+b.right.toFixed(1),bottom:+b.bottom.toFixed(1)}})
      const tabs=document.querySelector('[data-backend=icode]');let tab=null;if(tabs){const b=tabs.getBoundingClientRect();tab={x:+b.x.toFixed(1),y:+b.y.toFixed(1),width:+b.width.toFixed(1),height:+b.height.toFixed(1),right:+b.right.toFixed(1),bottom:+b.bottom.toFixed(1),visible:!!tabs.offsetParent}}
      return {viewport:{width:innerWidth,height:innerHeight},platform:html.dataset.platform||'',fullscreen:html.hasAttribute('data-fullscreen'),
        titlebar:html.hasAttribute('data-windows-titlebar'),diDesktopActive:html.hasAttribute('data-di-desktop-active'),sidebarCollapsed:html.getAttribute('data-sidebar-collapsed'),
        windowsSidebarCollapsed:html.hasAttribute('data-windows-sidebar-collapsed'),
        titlebarHeight:cs.getPropertyValue('--dsh-windows-titlebar-height').trim(),captionStart:cs.getPropertyValue('--di-caption-start').trim(),windowsMenuStart:cs.getPropertyValue('--dsh-windows-menu-start').trim(),
        menu,tabs:tab}
    })
    return {inner,outer}
  }
  const parseColor=s=>{const m=/rgba?\(([^)]+)\)/.exec(s||'');if(!m)return null;const p=m[1].split(/[,\s/]+/).map(Number);return {r:p[0],g:p[1],b:p[2],a:p.length>3?p[3]:1}}
  const lum=c=>{const f=v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4};return .2126*f(c.r)+.7152*f(c.g)+.0722*f(c.b)}
  const ratio=(a,b)=>{const l1=lum(a),l2=lum(b);return +((Math.max(l1,l2)+.05)/(Math.min(l1,l2)+.05)).toFixed(2)}
  for(const [theme,size] of [['light',14],['light',16],['dark',14],['dark',16]]){
    await setLook(theme,size)
    for(const [width,height] of [[320,568],[390,844],[1380,865]]){
      await resize(width,height)
      const m=await measure(),f=m.inner,o=m.outer
      const fg=parseColor(f.activeTabColor),bg=parseColor(f.activeTabBg),bfg=parseColor(f.bodyColor),bbg=parseColor(f.bodyBg)
      assert.ok(fg&&bg);const cActive=ratio(fg,bg),cBody=ratio(bfg,bbg)
      const name='desktop-'+theme+'-'+size+'-'+width+'.png';await png(name)
      const titlebarPx=parseFloat(o.titlebarHeight)||0
      const state={theme,fontSize:size,width,height,screenshot:'docs/compat/screens/'+name,themeReported:f.theme,fontReported:f.fontSize,contentFontVar:f.contentFontVar,
        activeTabColor:f.activeTabColor,activeTabBg:f.activeTabBg,contrastActiveTab:cActive,contrastBody:cBody,bodyBg:f.bodyBg,viewport:f.viewport,html:f.html,body:f.body,rects:f.rects,notice:f.notice,
        titlebarAttr:f.titlebarAttr,fullscreenAttr:f.fullscreenAttr,iframeTitlebarHeight:f.titlebarHeight,outer:o}
      report.states.push(state)
      assert.equal(f.theme,theme);assert.equal(f.fontSize,size);assert.equal(f.viewport.width,width);assert.equal(f.viewport.height,height)
      assert.ok(f.html.scrollWidth<=f.html.clientWidth+1,'iframe html overflow '+name+': '+JSON.stringify(f.html))
      assert.ok(f.body.scrollWidth<=f.body.clientWidth+1,'iframe body overflow '+name+': '+JSON.stringify(f.body))
      assert.ok(cActive>=4.5,'active tab contrast '+name+': '+cActive);assert.ok(cBody>=4.5,'body contrast '+name+': '+cBody)
      for(const [label,r] of Object.entries(f.rects))if(r&&r.width>0&&r.height>0&&r.right>0&&r.x<width&&r.bottom>0&&r.y<height)assert.ok(r.x>=-1&&r.right<=width+1,label+' clipped '+name+': '+JSON.stringify(r))
      if(o.menu.length){for(const menu of o.menu)assert.ok(menu.x>=-1&&menu.right<=width+1,'native menu clipped '+name+': '+JSON.stringify(menu))}
      assert.equal(o.platform,'win32');assert.equal(o.titlebar,true,'real Desktop outer html titlebar expected');assert.equal(f.titlebarAttr,true,'injected iframe mirrors titlebar');assert.equal(o.fullscreen,false)
      assert.equal(f.titlebarHeight,o.titlebarHeight,'iframe copies outer titlebar height: '+JSON.stringify({inner:{attr:f.titlebarAttr,computed:f.titlebarHeight,inline:f.inlineTitlebar},outer:{titlebarHeight:o.titlebarHeight}}))
      const expectedTop=o.fullscreen?14:titlebarPx+14
      assert.ok(f.notice&&Math.abs(f.notice.y-expectedTop)<=1.2,'Desktop notice top expected '+expectedTop+' got '+JSON.stringify(f.notice)+' titlebar='+o.titlebarHeight)
      console.log('DESKTOP_VISUAL_STATE_OK '+JSON.stringify({name,theme,fontSize:size,width,contrastActiveTab:cActive,contrastBody:cBody,contentFontVar:f.contentFontVar,overflow:f.html.scrollWidth-f.html.clientWidth,titlebarHeight:o.titlebarHeight,noticeTop:f.notice?.y,captionStart:o.captionStart,menuX:o.menu[0]?.x}))
    }
  }
  const light=report.states.find(s=>s.theme==='light'),dark=report.states.find(s=>s.theme==='dark');assert.notEqual(light.bodyBg,dark.bodyBg)
  assert.ok(report.states.filter(s=>s.fontSize===16).every(s=>s.contentFontVar==='16px')&&report.states.filter(s=>s.fontSize===14).every(s=>s.contentFontVar==='14px'))
  // Actual Aside font follow on Desktop.
  await resize(1380,865);await setLook('dark',14)
  const composer=ic.locator('[data-composer-input]').first();await composer.fill('/btw side-native-font-probe');await composer.press('Enter')
  const asideP=ic.locator('.di-asides p').first();await asideP.waitFor({timeout:15000});await delay(500)
  const aside14=parseFloat(await asideP.evaluate(el=>getComputedStyle(el).fontSize))
  await setLook('dark',16);await delay(350)
  const aside16=parseFloat(await ic.locator('.di-asides p').first().evaluate(el=>getComputedStyle(el).fontSize))
  await png('desktop-dark-16-1380-btw-aside.png')
  report.asideFont={size14:aside14,size16:aside16,rule:'var(--dsh-content-font-size,14px)'}
  assert.ok(aside16>aside14,'Desktop iCode Aside font must follow DSH text size: '+JSON.stringify(report.asideFont))
  await frame().evaluate(()=>window.dshIcode.panel.close());await delay(400)

  // DSH-INT-35: native caption menu geometry against --di-caption-start, collapse/expand, fullscreen, notice offset.
  await setLook('light',14);await resize(1380,865)
  const geom=async label=>{const {inner,outer}=await measure();return {label,outer,inner}}
  const expanded=await geom('expanded')
  assert.equal(expanded.outer.captionStart,'48px');assert.ok(expanded.outer.menu.length>=1,'native [data-windows-menu] expected in real Desktop DOM')
  const menuLeft=expanded.outer.menu[0].x
  assert.ok(Math.abs(menuLeft-48)<=2,'expanded native menu left should align --di-caption-start 48px: '+JSON.stringify(expanded.outer))
  if(expanded.outer.tabs?.visible){const m=expanded.outer.menu[0],t=expanded.outer.tabs;const overlap=!(m.right<=t.x+1||m.x>=t.right-1||m.bottom<=t.y+1||m.y>=t.bottom-1);assert.equal(overlap,false,'native menu must not overlap iCode tabs: '+JSON.stringify({menu:m,tabs:t}))}
  await png('desktop-int35-expanded.png')
  // Must be on iCode with sidebar expanded; click inner sidebar toggle to collapse.
  await ic.locator('[data-sidebar-toggle]').click()
  await ic.locator('[data-sidebar-collapsed=true]').first().waitFor()
  await until(async()=>{const g=await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--di-caption-start').trim());return g==='84px'},'caption start 84 after collapse',3000)
  const collapsed=await geom('collapsed')
  assert.equal(collapsed.outer.captionStart,'84px');assert.ok(collapsed.outer.menu[0].x>=80,'collapsed native menu must clear New Session area: '+JSON.stringify(collapsed.outer.menu[0]))
  assert.ok(Math.abs(collapsed.outer.menu[0].x-84)<=2,'collapsed menu left aligns 84px: '+collapsed.outer.menu[0].x)
  assert.equal(collapsed.outer.windowsSidebarCollapsed,true)
  assert.ok(Math.abs(collapsed.inner.notice.y-(parseFloat(collapsed.outer.titlebarHeight)+14))<=1.2,'notice offset stays titlebar+14 collapsed')
  await png('desktop-int35-collapsed.png')
  await ic.locator('[data-sidebar-toggle]').click()
  await ic.locator('[data-sidebar-collapsed=true]').waitFor({state:'detached'})
  await until(async()=>{const g=await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--di-caption-start').trim());return g==='48px'},'caption start restored 48',3000)
  const restored=await geom('restored')
  assert.equal(restored.outer.captionStart,'48px');assert.ok(restored.outer.menu[0].x<80);assert.ok(Math.abs(restored.outer.menu[0].x-48)<=2)
  // Fullscreen: both outer and injected document mirror data-fullscreen; notice falls back to 14px.
  await app.evaluate(({BrowserWindow})=>{const win=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith('dsh-app://app/'));win.setFullScreen(true)})
  await page.locator('html[data-fullscreen]').waitFor({timeout:5000});await ic.locator('html[data-fullscreen]').waitFor({timeout:5000});await delay(700)
  const full=await geom('fullscreen')
  assert.equal(full.outer.fullscreen,true);assert.equal(full.inner.fullscreenAttr,true)
  const titlePx=parseFloat(full.outer.titlebarHeight)||0
  assert.ok(full.inner.notice&&Math.abs(full.inner.notice.y-14)<=1.2,'fullscreen notice top must be 14px: '+JSON.stringify(full.inner.notice))
  await png('desktop-int35-fullscreen.png')
  await app.evaluate(({BrowserWindow})=>{const win=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith('dsh-app://app/'));win.setFullScreen(false)})
  await page.locator('html[data-fullscreen]').waitFor({state:'detached',timeout:5000});await ic.locator('html[data-fullscreen]').waitFor({state:'detached',timeout:5000});await delay(700)
  const afterFull=await geom('after-fullscreen')
  assert.equal(afterFull.outer.fullscreen,false);assert.equal(afterFull.inner.fullscreenAttr,false)
  assert.ok(afterFull.inner.notice&&Math.abs(afterFull.inner.notice.y-(titlePx+14))<=1.2,'notice returns titlebar+14 after fullscreen')
  const compact=g=>({captionStart:g.outer.captionStart,windowsSidebarCollapsed:g.outer.windowsSidebarCollapsed,diDesktopActive:g.outer.diDesktopActive,titlebarHeight:g.outer.titlebarHeight,menu:g.outer.menu,tabs:g.outer.tabs,iframeTitlebarHeight:g.inner.titlebarHeight,fullscreen:g.outer.fullscreen,iframeFullscreen:g.inner.fullscreenAttr,noticeTop:g.inner.notice?.y})
  report.geometry={expanded:compact(expanded),collapsed:compact(collapsed),restored:compact(restored),fullscreen:compact(full),afterFullscreen:compact(afterFull)}
  assert.equal(failed,null,'Desktop errors: '+failed?.message)
  writeFileSync(join(screens,'desktop-visual-matrix.json'),JSON.stringify(report,null,2)+'\n')
  console.log('DESKTOP_INT35_GEOMETRY_OK '+JSON.stringify(report.geometry))
  console.log('REAL_DESKTOP_VISUAL_OK '+JSON.stringify({desktopVersion:report.desktopVersion,node:report.node,states:report.states.length,static:report.static,asideFont:report.asideFont,geometry:report.geometry,screens:report.screens.map(p=>p.replace(root,'').replace(/\\/g,'/'))}))
}catch(error){failed=failed||error;console.error('REAL_DESKTOP_VISUAL_FAIL',failed?.stack||failed)}
finally{try{await stop()}catch(error){if(!failed)failed=error}fx.close();if(!previous.trim()){/* transient registration removed in stop/start */}}
if(failed)process.exitCode=1
