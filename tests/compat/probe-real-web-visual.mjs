// t48 real Web visual matrix (DSH-INT-36 / DSH-OPS-10):
// real DSH Web 0.4.0-rc.2 + iCode 0.43 + Chrome/Playwright, isolated fixture.
// 12 states: light/dark x 14/16px text x 320/390/1380 widths. Captures fresh
// screenshots into docs/compat/screens and real DOM geometry/contrast/font data.
//   node tests/compat/probe-real-web-visual.mjs
import assert from 'node:assert/strict'
import {spawn,spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {fixture} from '../fixture.js'
import {findCli,root} from '../../scripts/dsh.js'
import {isSupportedNode} from '../../scripts/runtime.js'

assert.ok(isSupportedNode(),'requires a supported Node (24.22.3+ or 26.13.1+)')
const require=createRequire(import.meta.url)
const playwright=require(process.env.PLAYWRIGHT_MODULE||'playwright')
const screens=join(root,'docs','compat','screens');mkdirSync(screens,{recursive:true})
const fx=await fixture();let child,browser,failed=null
const report={node:process.versions.node,states:[],staticTokens:{},screens:[]}
const png=async(page,name)=>{const file=join(screens,name);await page.screenshot({path:file,timeout:8500,animations:'disabled',scale:'css'});report.screens.push(file);return file}
const css=readdirSync(join(root,'src')).filter(n=>n.endsWith('.css')).map(n=>readFileSync(join(root,'src',n),'utf8')).join('\n')
let refs=0,missing=[];for(const m of css.matchAll(/var\((--(?:dsw|dsh)-[A-Za-z0-9-]+)([^)]*)\)/g)){refs++;if(!/^\s*,/.test(m[2]))missing.push(m[1])}
report.staticTokens={privateVarReads:refs,withoutFallback:missing,deadDataWindowsMenu:css.includes('data-windows-menu'),titlebarFallback:css.includes('var(--dsh-windows-titlebar-height,0px)'),lightDark:css.includes('light-dark(')}
assert.ok(refs>=60);assert.deepEqual(missing,[]);assert.equal(report.staticTokens.deadDataWindowsMenu,false);assert.equal(report.staticTokens.titlebarFallback,true)
try{
  child=spawn(process.execPath,[root+'/scripts/start.js','--patch',fx.patch,'--no-open','--port','0'],{
    env:{...fx.env,DSH_CLI:findCli(),DSH_ICODE_WORKDIR:fx.cwd},cwd:fx.cwd,windowsHide:true,stdio:['ignore','pipe','pipe'],
  })
  const url=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('DSH Web startup timeout')),45000);let log=''
    const recv=d=>{log+=d;const m=log.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+(?=\s)/);if(m){clearTimeout(timer);resolve(m[0])}}
    child.stdout.on('data',recv);child.stderr.on('data',recv);child.on('exit',code=>{clearTimeout(timer);reject(new Error('DSH exited '+code+' '+log.slice(-800)))})
  })
  browser=await playwright.chromium.launch({executablePath:process.env.CHROME_PATH,headless:true})
  const context=await browser.newContext({locale:'zh-CN',viewport:{width:1380,height:865}})
  const page=await context.newPage();page.setDefaultTimeout(18000)
  const pageErrors=[];page.on('pageerror',e=>pageErrors.push(e.message))
  await page.goto(url,{waitUntil:'domcontentloaded'});await page.getByText('DSH test',{exact:true}).first().waitFor()
  await page.locator('[data-backend=icode]').first().click()
  const ic=page.frameLocator('#dsh-icode-view');await ic.getByText('ic-test',{exact:true}).first().waitFor();await delay(600)
  const frame=()=>page.frames().find(f=>f.url().includes('dsh-icode-view=1'))
  assert.ok(frame())
  const setLook=async(theme,size)=>{
    const r=await frame().evaluate(async({theme,size})=>{
      const svc=window.dshIcode.panel.service('theme')
      await svc.setTheme(theme)
      await svc.setFontSize('text',size)
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(resolve,120))))
      return {theme:svc.getTheme().preference,text:svc.getTheme().fontSizes.text}
    },{theme,size})
    assert.equal(r.theme,theme);assert.equal(r.text,size)
    await delay(250)
  }
  const measure=async()=>frame().evaluate(async()=>{
    const html=document.documentElement,body=document.body
    const rect=sel=>{const el=document.querySelector(sel);if(!el)return null;const b=el.getBoundingClientRect();return {x:+b.x.toFixed(1),y:+b.y.toFixed(1),width:+b.width.toFixed(1),height:+b.height.toFixed(1),right:+b.right.toFixed(1),bottom:+b.bottom.toFixed(1)}}
    const tabs=document.querySelector('.di-tabs button[aria-pressed=true]')
    const tabStyle=tabs?getComputedStyle(tabs):null
    const noticeBox=window.dshIcode.notice('t48 notice geometry probe')
    await new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,40)))
    const notice=rect('.di-notice');noticeBox?.remove()
    const root=document.getElementById('root')
    return {
      theme:window.dshIcode.panel.service('theme').getTheme().preference,
      fontSize:window.dshIcode.panel.service('theme').getTheme().fontSizes.text,
      contentFontVar:getComputedStyle(body).getPropertyValue('--dsh-content-font-size').trim(),
      contentFontDelta:getComputedStyle(body).getPropertyValue('--dsh-content-font-delta').trim(),
      activeTabFont:tabStyle?.fontSize,activeTabColor:tabStyle?.color,activeTabBg:tabStyle?.backgroundColor,
      activeTabFontFamily:tabStyle?.fontFamily,
      bodyColor:getComputedStyle(body).color,bodyBg:getComputedStyle(body).backgroundColor,
      viewport:{width:innerWidth,height:innerHeight},html:{clientWidth:html.clientWidth,scrollWidth:html.scrollWidth},
      body:{clientWidth:body.clientWidth,scrollWidth:body.scrollWidth},rootRect:rect('#root'),
      rects:{tabs:rect('.di-tabs'),nav:rect('.di-side-nav'),stack:rect('.di-stack'),composer:rect('[data-composer-card]'),footer:rect('.di-footer')},
      notice,titlebarAttr:html.hasAttribute('data-windows-titlebar'),titlebarHeight:getComputedStyle(html).getPropertyValue('--dsh-windows-titlebar-height').trim(),captionStart:getComputedStyle(html).getPropertyValue('--di-caption-start').trim(),
    }
  })
  const parseColor=s=>{const m=/rgba?\(([^)]+)\)/.exec(s||'');if(!m)return null;const p=m[1].split(/[,\s/]+/).map(Number);return {r:p[0],g:p[1],b:p[2],a:p.length>3?p[3]:1}}
  const lum=c=>{const f=v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4};return .2126*f(c.r)+.7152*f(c.g)+.0722*f(c.b)}
  const ratio=(a,b)=>{const l1=lum(a),l2=lum(b);return +((Math.max(l1,l2)+.05)/(Math.min(l1,l2)+.05)).toFixed(2)}
  const themes=[['light',14],['light',16],['dark',14],['dark',16]]
  const widths=[[320,568],[390,844],[1380,865]]
  for(const [theme,size] of themes){
    await setLook(theme,size)
    for(const [width,height] of widths){
      await page.setViewportSize({width,height});await delay(320)
      const m=await measure()
      const fg=parseColor(m.activeTabColor),bg=parseColor(m.activeTabBg),bodyFg=parseColor(m.bodyColor),bodyBg=parseColor(m.bodyBg)
      assert.ok(fg&&bg,'computed colors readable for '+theme+' '+size+' '+width)
      const cActive=ratio(fg,bg),cBody=ratio(bodyFg,bodyBg)
      const name='web-'+theme+'-'+size+'-'+width+'.png';const file=join(screens,name)
      await page.screenshot({path:file,timeout:8500,animations:'disabled',scale:'css'})
      report.screens.push(file)
      const state={theme,fontSize:size,width,height,screenshot:'docs/compat/screens/'+name,themeReported:m.theme,fontReported:m.fontSize,
        contentFontVar:m.contentFontVar,contentFontDelta:m.contentFontDelta,activeTabFont:m.activeTabFont,activeTabFontFamily:m.activeTabFontFamily,activeTabColor:m.activeTabColor,activeTabBg:m.activeTabBg,
        contrastActiveTab:cActive,contrastBody:cBody,bodyBg:m.bodyBg,viewport:m.viewport,html:m.html,body:m.body,rects:m.rects,notice:m.notice,
        titlebarAttr:m.titlebarAttr,titlebarHeight:m.titlebarHeight,captionStart:m.captionStart}
      report.states.push(state)
      assert.equal(m.theme,theme);assert.equal(m.fontSize,size)
      assert.equal(m.viewport.width,width);assert.equal(m.viewport.height,height)
      assert.ok(m.html.scrollWidth<=m.html.clientWidth+1,'html horizontal overflow at '+name+': '+JSON.stringify(m.html))
      assert.ok(m.body.scrollWidth<=m.body.clientWidth+1,'body horizontal overflow at '+name+': '+JSON.stringify(m.body))
      assert.ok(cActive>=4.5,'active tab contrast below 4.5 at '+name+': '+cActive)
      assert.ok(cBody>=4.5,'body text contrast below 4.5 at '+name+': '+cBody)
      assert.ok(m.notice&&Math.abs(m.notice.y-14)<=1,'Web notice default top should be 14px at '+name+': '+JSON.stringify(m.notice))
      assert.equal(m.titlebarAttr,false,'Web baseline has no Windows titlebar attribute')
      // Off-canvas responsive drawers (e.g. sidebar/tabs at 320px) are deliberately
      // translated outside the viewport; only visible critical boxes must fit.
      for(const [label,r] of Object.entries(m.rects))if(r&&r.width>0&&r.height>0&&r.right>0&&r.x<width&&r.bottom>0&&r.y<height)
        assert.ok(r.x>=-1&&r.right<=width+1,label+' clipped outside '+width+' viewport: '+JSON.stringify(r))
      console.log('WEB_VISUAL_STATE_OK '+JSON.stringify({name,theme,fontSize:size,width,contrastActiveTab:cActive,contrastBody:cBody,fontVar:m.contentFontVar,tabFont:m.activeTabFont,overflow:m.html.scrollWidth-m.html.clientWidth,noticeTop:m.notice?.y}))
    }
  }
  const light=report.states.find(s=>s.theme==='light'),dark=report.states.find(s=>s.theme==='dark')
  assert.notEqual(light.bodyBg,dark.bodyBg,'light/dark computed backgrounds must differ')
  // Font size following: either measured computed font or declared content font variable must grow 14→16.
  const f14=report.states.filter(s=>s.fontSize===14),f16=report.states.filter(s=>s.fontSize===16)
  assert.ok(f16.some(s=>s.activeTabFont!==f14[0].activeTabFont)||f16.some(s=>s.contentFontVar&&s.contentFontVar!==f14[0].contentFontVar),'theme font size must be observable in computed styles/vars')
  // Actual iCode Aside content uses var(--dsh-content-font-size,14px): read real computed font at both sizes.
  await setLook('dark',16)
  const composer=ic.locator('[data-composer-input]').first()
  await composer.fill('/btw side-native-font-probe');await composer.press('Enter')
  const asideP=ic.locator('.di-asides p').first();await asideP.waitFor({timeout:15000});await delay(500)
  const aside16=parseFloat(await asideP.evaluate(el=>getComputedStyle(el).fontSize))
  await png(page,'web-dark-16-1380-btw-aside.png')
  await setLook('dark',14);await delay(350)
  const aside14=parseFloat(await ic.locator('.di-asides p').first().evaluate(el=>getComputedStyle(el).fontSize))
  await png(page,'web-dark-14-1380-btw-aside.png')
  report.asideFont={size14:aside14,size16:aside16,rule:'var(--dsh-content-font-size,14px)'}
  assert.ok(aside16>aside14,'iCode Aside content font must follow DSH content size: '+JSON.stringify(report.asideFont))
  assert.deepEqual(pageErrors,[],'web visual matrix page errors: '+pageErrors.join(' | '))
  writeFileSync(join(screens,'web-visual-matrix.json'),JSON.stringify(report,null,2)+'\n')
  console.log('WEB_ASIDE_FONT_FOLLOW_OK '+JSON.stringify(report.asideFont))
  console.log('REAL_WEB_VISUAL_OK '+JSON.stringify({node:report.node,states:report.states.length,staticTokens:report.staticTokens,asideFont:report.asideFont,screens:report.screens.map(p=>p.replace(root,'').replace(/\\/g,'/'))}))
}catch(error){failed=error;console.error('REAL_WEB_VISUAL_FAIL',error?.stack||error)}
finally{
  await browser?.close()
  if(child&&child.exitCode===null){const exited=once(child,'exit');try{spawnSync('taskkill',['/pid',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'})}catch{};await exited;await delay(1200)}
  fx.close()
}
if(failed)process.exitCode=1
