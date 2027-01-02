import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'
import {until} from './runtime.js'
import {chooseMore,entries} from './web-more.js'
import {selectTab} from './web-tabs.js'

export async function surfaces({page,ic,fx,visible,submit,tab,root,errors,by,panel,close,view,nav,snap}){
  const button=(label)=>by(ic,label)
  const get=async fn=>ic.locator('body').evaluate(fn)
  await nav('theme')
  await by(panel,'深色').click()
  await until(async()=>await get(()=>window.dshIcode.panel.service('theme').getTheme().preference)==='dark','surface theme dark',5000)
  assert.equal(await get(()=>window.dshIcode.panel.service('theme').getTheme().preference),'dark')
  await snap('dark')
  await by(panel,'浅色').click()
  await nav('language')
  await by(panel,'English').click()
  // Like the layout settings switch, the language command awaits backend
  // settings before calling DSH's official locale service, and the iframe
  // rebuilds after the official target stabilizes. Wait for that real state
  // rather than assuming 300ms; the dialog closes when the rebuilt document
  // loads, so reopen /language to exercise the switch back to Chinese.
  const normalizedLocale=id=>String(id??'').trim().toLowerCase().startsWith('zh')?'zh':'en'
  const waitLocaleRebuilt=async id=>{
    const target=normalizedLocale(id)
    await until(async()=>{
      try{
        const s=await get(()=>({
          active:window.dshIcode.panel.service('locale').getSnapshot().active,
          rendered:window.__DSH_ICODE_I18N__.rendered,
          bound:window.__DSH_ICODE_I18N__.bound,
          ready:!!document.querySelector('[data-composer-input]'),
        }))
        return s&&s.active===target&&s.rendered===target&&s.bound&&s.ready
      }catch{return false}
    },'surface locale '+target+' rebuilt in iframe',15000)
  }
  await waitLocaleRebuilt('en')
  assert.equal(await get(()=>window.dshIcode.panel.service('locale').getSnapshot().active),'en')
  await get(()=>window.dshIcode.panel.run('/language'))
  await view('language').waitFor()
  await by(panel,'中文').click()
  await waitLocaleRebuilt('zh')
  assert.equal(await get(()=>window.dshIcode.panel.service('locale').getSnapshot().active),'zh')
  if(await panel.isVisible().catch(()=>false))await close()
  const text=async()=>(await ic.locator('body').innerText()).slice(-560)
  for(const [entry,key] of [['iCode 插件','plugins'],['工作流','workflow'],['iCode 设置','settings'],['日志','diagnostics'],['指南','guide']]){
    if(key in entries)await chooseMore(ic,key)
    else await button(entry).click()
    await view(key).waitFor()
    await until(async()=>!!(await view(key).innerText()).replace('读取中…','').trim(),key,6000)
    assert.equal(await panel.locator('.di-error').isVisible(),false)
    await close()
  }
  const input=ic.locator('[data-composer-input]').first()
  const files=ic.locator('input[type=file]').first()
  // The rebuilt zh document reconnects its native workspace asynchronously.
  // Wait for the real editable composer instead of sending into an inert
  // workspace-picker placeholder; the same submit/result assertions follow.
  await until(async()=>input.evaluate(el=>el.isContentEditable&&el.getAttribute('data-phase')!=='inert').catch(()=>false),
    'surface composer editable after locale rebuild',12000)
  const restored=await get(()=>{
    const workspace=window.dshIcode.panel.service('uiWorkspace')
    return {main:!!workspace?.mainReference,session:workspace?.selection?.getSnapshot?.()?.sessionId||null,current:window.dshIcode.panel.current()}
  })
  assert.equal(restored.main,true,'surface locale rebuild kept DSH native main-session restoration alive while opening plugin panels')
  assert.equal(restored.session,restored.current)
  await submit(ic,'surface')
  await visible(ic,'iCode OK')
  await snap('surface')
  await files.setInputFiles({name:'报告.txt',mimeType:'text/plain',buffer:Buffer.from('file-demo')})
  await delay(500)
  await visible(ic,'报告.txt')
  await submit(ic,'surface-file-prompt')
  await delay(800)
  assert.match(JSON.stringify(fx.model.calls.at(-1).messages),/报告\.txt/)
  const matches=page.waitForResponse(r=>{
    if(!r.url().endsWith('/icode/rpc'))return false
    const a=r.request().postDataJSON()
    return a.method==='fileReferences/list'&&a.payload.args.query==='sample-read'
  })
  await input.pressSequentially('@sample-read',{delay:35})
  await matches
  await ic.getByText('sample-readme.txt',{exact:true}).first().click()
  await ic.getByText('文件与文件夹',{exact:true}).first().waitFor({state:'hidden'})
  await input.press('Enter')
  await until(()=>JSON.stringify(fx.model.calls.at(-1).messages).includes('sample-readme.txt'),'file reference')
  await ic.getByText('iCode OK',{exact:true}).nth(2).waitFor()
  await button('好的回答').click()
  await button('任务结果').click()
  await ic.locator('textarea:visible').last().fill('local fixture')
  await button('提交').click()
  await delay(400)
  await ic.getByText('提交反馈',{exact:true}).first().waitFor({state:'hidden',timeout:2700})
  await input.press('Control+Backquote')
  await delay(1100)
  await ic.locator('.xterm-helper-textarea').first().focus({timeout:4600})
  await page.keyboard.type('echo TERM-SURFACE-74')
  await page.keyboard.press('Enter')
  // A long temporary path can wrap the echoed command across xterm rows.
  await until(async()=>((await text()).replace(/\r?\n/g,'').match(/TERM-SURFACE-74/g)||[]).length>=2,'terminal output',3200)
  await snap('terminal')
  await selectTab(ic,'DSH 轨迹')
  await delay(300)
  assert.match(await text(),/第 3 轮/)
  await ic.getByText('对话',{exact:true}).first().click()
  await submit(ic,'/models ic-alt')
  await visible(ic,'ic-alt')
  const tiny='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  await files.setInputFiles({name:'eye.png',mimeType:'image/png',buffer:Buffer.from(tiny,'base64')})
  await delay(600)
  await submit(ic,'check image')
  await visible(ic,'ALT OK')
  assert.ok(JSON.stringify(fx.model.calls.at(-1).messages).includes('data:image/'))
  await snap('image')
  await button('更多操作').click()
  await delay(300)
  const archive=page.waitForEvent('download',{timeout:6500})
  await ic.getByText('下载 Session 日志',{exact:true}).click()
  const zip=await archive
  assert.equal(await zip.failure(),null)
  const data=readFileSync(await zip.path())
  assert.ok(data.toString('utf8',0,2)==='PK'&&data.includes('messages.jsonl'))
  await ic.getByText('关闭',{exact:true}).last().click()
  await get(()=>{
    // Avoid reading or replacing the developer's desktop clipboard.
    Object.defineProperty(navigator,'clipboard',{value:{
      async writeText(text){window.exportedText=text},
      async write(items){window.exportedText=await(await items[0].getType('text/plain')).text()},
    }})
  })
  await button('更多操作').click()
  await ic.getByText('复制会话为 Markdown',{exact:true}).click()
  const copied=await until(async()=>{
    const value=await get(()=>window.exportedText||'')
    return value.includes('check image')&&value
  },'markdown clipboard',3800)
  assert.ok(!copied.includes('DSH-side-only')&&copied.includes('报告.txt'))
  console.log('Browser: theme, language, sidebar, files, local feedback, PTY, trace, vision, Markdown and ZIP')
}
