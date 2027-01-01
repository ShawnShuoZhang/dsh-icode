import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'
import {until} from './runtime.js'
import {chooseMore,entries} from './web-more.js'
import {glyph} from './web-icons.js'

// Check the visible entry points and the real slash picker on both documents.
export async function layout({page,ic,fx,submit,tab,by,panel,close,view,nav,snap}){
  page.setDefaultTimeout(7500)
  const input=ic.locator('[data-composer-input]').first()
  const base=page.locator('#dsh-icode-view')
  const get=fn=>ic.locator('body').evaluate(fn)
  const footer=ic.locator('.di-footer')
  const more=footer.locator('.di-more')
  const popup=ic.locator('.di-more-list')
  const dialog=ic.locator('dialog.di-settings[open]')
  const pages=parent=>parent.locator('[data-page]').evaluateAll(els=>els.map(el=>el.dataset.page))
  const selected=key=>ic.locator('[data-page="'+key+'"][aria-current=page]').waitFor()
  const fit=async locator=>assert.ok(await locator.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'content fits')
  const calls=fx.model.calls.length
  const names=['通用设置','模型与智能体','安全','会话','工具','通知']
  assert.deepEqual(await get(()=>window.dshIcode.panel.modelOptions([
    {id:'alpha',name:'画图',model:'v1'},{id:'beta',name:'画图',model:'v1'},
    {id:'next',name:'bot',model:'bot'},{id:'bare',model:'other'},{id:'only-key'},
  ])),[['alpha','画图 · v1（alpha）'],['beta','画图 · v1（beta）'],['next','bot'],['bare','other'],['only-key','only-key']])
  await more.waitFor()
  assert.deepEqual(await ic.locator('.di-tabs button').allTextContents(),['DSH','iCode'])
  // W2/P2-16: visible names are Chinese and the iframe has a descriptive title.
  assert.equal(await ic.locator('.di-tabs').getAttribute('aria-label'),'Agent 后端切换')
  assert.equal(await page.locator('#dsh-icode-view').getAttribute('title'),'iCode 后端视图')
  assert.deepEqual(await pages(ic.locator('.di-stack')),['workflow','plugins'])
  assert.equal(await ic.locator('[data-slot="sidebar"]').getByRole('button',{name:'任务',exact:true}).count(),0)
  assert.deepEqual(await footer.locator('button').allTextContents(),['更多'])
  assert.equal(await ic.locator('[data-inspect],.di-utilities').count(),0)
  assert.equal(await ic.locator('[data-composer-card] [data-di-anchor=buddy]').count(),1)
  const bounds=await more.boundingBox()
  assert.ok(bounds.x<100&&bounds.y>page.viewportSize().height-110)
  assert.ok((await ic.locator('.di-side-nav').boundingBox()).y<220)
  await glyph(by(ic,'工作流'),'hub-outline-regular')
  await glyph(by(ic,'iCode 插件'),'plugin-pinwheel-outline-regular')
  assert.equal(await panel.count(),0)
  await snap('sidebar')
  await more.click()
  await popup.waitFor()
  assert.equal(await more.getAttribute('aria-expanded'),'true')
  assert.equal(await popup.getByRole('menuitem').count(),Object.keys(entries).length)
  for(const name of Object.values(entries))await popup.getByText(name,{exact:true}).waitFor()
  for(const [key,id] of Object.entries({settings:'settings',tools:'cordis-plugin',hooks:'link',debug:'inspect',diagnostics:'terminal',guide:'browse'})){
    await glyph(popup.getByRole('menuitem').filter({hasText:entries[key]}),id+'-outline-regular')
  }
  await snap('more')
  await page.keyboard.press('Escape')
  await popup.waitFor({state:'hidden'})
  await more.click()
  await input.click()
  await popup.waitFor({state:'hidden'})
  await input.fill('保留这份未发送的草稿')
  // A queued postMessage leaves DSH inert for one more turn. Try to focus
  // its editor right inside the click task, then exercise actual text entry.
  const native=page.locator('[data-composer-input]').first()
  assert.equal(await tab(ic,'dsh').evaluate(button=>{
    button.click()
    const editor=parent.document.querySelector('[data-composer-input]')
    editor.focus()
    return !window.dshIcode.selected()&&parent.document.activeElement===editor
  }),true,'DSH can receive input as soon as its backend tab is clicked')
  await page.keyboard.insertText('DSH 的独立草稿')
  assert.equal(await native.innerText(),'DSH 的独立草稿')
  await tab(page,'icode').click()
  assert.equal(await input.innerText(),'保留这份未发送的草稿')
  await tab(ic,'dsh').click()
  await native.fill('切换后立即输入')
  assert.equal(await native.innerText(),'切换后立即输入')
  await tab(page,'icode').click()
  assert.equal(await input.innerText(),'保留这份未发送的草稿')
  assert.equal(fx.model.calls.length,calls)
  console.log('Browser: immediate backend switch keeps independent drafts and transfers focus synchronously')
  await nav('settings')
  await dialog.waitFor()
  assert.equal(await more.getAttribute('aria-expanded'),'false')
  assert.equal(await dialog.getAttribute('aria-label'),'iCode 设置')
  const desktopBox=await dialog.boundingBox()
  assert.equal(desktopBox.width,824)
  assert.equal(desktopBox.height,800)
  assert.equal(await dialog.locator('.di-side-button,.di-tile-grid,[data-page],.di-refresh').count(),0)
  assert.deepEqual(await dialog.locator('nav button').allTextContents(),names)
  const categories=['settings','agent-preset','shield','queue','cordis-plugin','mail-unread']
  for(const [i,id] of categories.entries())await glyph(by(dialog,names[i]),id+'-outline-regular')
  for(const [label,id] of [['浅色','light'],['深色','dark'],['跟随系统','followsystem']])
    await glyph(by(dialog,label),id+'-outline-regular')
  assert.equal(await ic.locator('[data-global-panel] [data-view=settings]').count(),0)
  await snap('preferences')
  const webState=()=>get(()=>{
    const panel=window.dshIcode.panel,theme=panel.service('theme').getTheme()
    return [theme.preference,theme.fontSizes.text,panel.service('locale').getSnapshot().active]
  })
  const [appearance,px,language]=await webState()
  assert.equal(await by(dialog,'保存修改').isDisabled(),true)
  await by(dialog,'模型与智能体').click()
  const selectors=dialog.locator('label.di-pref-model select')
  assert.equal(await selectors.count(),4)
  for(const field of await selectors.all()){
    assert.equal(await field.locator('option[value="ic-alt"]').textContent(),'图像助手 · vision-v7')
    assert.equal(await field.locator('option[value="ic-test"]').textContent(),'编程助手 · ic-test')
  }
  assert.deepEqual(await selectors.evaluateAll(nodes=>nodes.map(n=>n.selectedOptions[0].textContent)),
    ['编程助手 · ic-test',...Array(3).fill('跟随会话 · 编程助手 · ic-test')])
  const role=dialog.locator('[data-setting="model.role.session_title"] select')
  await role.selectOption('ic-alt')
  assert.match(await role.getAttribute('title'),/图像助手 · vision-v7.*\n配置 ID · ic-alt/)
  await snap('model-preferences')
  const saved=page.waitForResponse(res=>res.url().endsWith('/icode/rpc')&&res.request().postDataJSON()?.method==='config/saveSettings')
  await by(dialog,'保存修改').click()
  const request=(await saved).request().postDataJSON()
  assert.deepEqual(request.payload.args.updates,{'model.role.session_title':'ic-alt'})
  await dialog.locator('.di-setting-actions button:disabled').waitFor()
  await role.waitFor()
  await until(async()=>await get(async()=>{
    const api=window.dshIcode
    const data=await api.request('config/settings',{sessionId:api.panel.current()})
    return data.fields.find(f=>f.key==='model.role.session_title')?.value==='ic-alt'
  }),'model role saved by profile id',5000)
  assert.equal(await role.inputValue(),'ic-alt')
  await by(dialog,'通用设置').click()
  await by(dialog,'深色').click()
  await dialog.getByLabel('对话字号').selectOption('16')
  assert.deepEqual(await webState(),['dark',16,language])
  await dialog.evaluate(el=>Promise.allSettled(el.getAnimations({subtree:true})
    .filter(anim=>anim instanceof CSSTransition).map(anim=>anim.finished)))
  await snap('preferences-dark')
  await dialog.getByLabel('界面语言').selectOption('en')
  // applyLanguage persists backend settings before asking DSH to switch; the
  // select event is not a completion signal. DSH can briefly publish an
  // intermediate snapshot while the official locale propagates, and the
  // iframe rebuilds once the official target is stable. Wait for both the
  // official snapshot and the rebuilt document, then reopen the settings
  // dialog (the isolated iframe reload replaces its DOM) and assert the same
  // persisted/active expectations in the newly built language.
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
    },'interface locale '+target+' rebuilt in iframe',15000)
  }
  const ensureSettings=async id=>{
    if(!await dialog.isVisible().catch(()=>false)){
      if(normalizedLocale(id)==='en'){
        // The real rebuilt English document localizes the More menu; open its
        // Settings item through the same rendered portal instead of the
        // Chinese-only test helper labels.
        await ic.locator('.di-more').click()
        const list=ic.locator('.di-more-list')
        await list.getByText('iCode Settings',{exact:true}).click()
        await list.waitFor({state:'hidden'})
      }else await nav('settings')
      await dialog.waitFor()
    }
  }
  await waitLocaleRebuilt('en')
  assert.deepEqual(await webState(),['dark',16,'en'])
  await ensureSettings('en')
  await dialog.locator('[data-tab="notifications"]').click()
  await dialog.locator('[data-tab="general"]').click()
  assert.equal(await dialog.getByLabel('Conversation font size').inputValue(),'16')
  assert.equal(await dialog.getByLabel('Interface language').inputValue(),'en')
  assert.equal(await by(dialog,'Dark').getAttribute('aria-pressed'),'true')
  await dialog.getByLabel('Interface language').selectOption(language)
  await waitLocaleRebuilt(language)
  await ensureSettings(language)
  await dialog.getByLabel('对话字号').selectOption(String(px))
  await by(dialog,({light:'浅色',dark:'深色',system:'跟随系统'})[appearance]).click()
  await until(async()=>{const s=await webState();return s&&s[2]===language},'interface locale restored '+language,5000)
  assert.deepEqual(await webState(),[appearance,px,language])
  assert.equal(await by(dialog,'保存修改').isDisabled(),true)
  const fields=[]
  for(const name of names){
    await by(dialog,name).click()
    await dialog.locator('h3').filter({hasText:name}).waitFor()
    await fit(dialog.locator('.di-pref-scroll'))
    fields.push(...await dialog.locator('[data-setting]').evaluateAll(els=>els.map(el=>el.dataset.setting)))
  }
  const raw=await get(async()=>{
    const api=window.dshIcode
    return (await api.request('config/settings',{sessionId:api.panel.current()})).fields.map(f=>f.key)
  })
  assert.equal(fields.length,85)
  assert.equal(raw.length,85)
  assert.deepEqual(fields.sort(),raw.sort())
  const search=dialog.getByLabel('查找设置项')
  for(const query of ['Enable notifications','notifications.enabled','启用通知']){
    await search.fill(query)
    assert.equal(await dialog.locator('[data-setting]').count(),1)
    await dialog.getByRole('checkbox',{name:'启用通知'}).waitFor()
  }
  const notifications=dialog.getByRole('checkbox',{name:'启用通知'})
  const enabled=await notifications.isChecked()
  await notifications.click()
  await by(dialog,'会话').click()
  await by(dialog,'通知').click()
  assert.equal(await notifications.isChecked(),!enabled)
  assert.equal(await by(dialog,'保存修改').isEnabled(),true)
  const discard=page.waitForEvent('dialog')
  await page.keyboard.press('Escape')
  assert.match((await discard).message(),/放弃修改/)
  await dialog.waitFor({state:'hidden'})
  await nav('settings')
  await by(dialog,'通知').click()
  assert.equal(await notifications.isChecked(),enabled)
  await by(dialog,'关闭设置').click()
  await dialog.waitFor({state:'hidden'})
  assert.match(await input.innerText(),/未发送的草稿/)
  const model=ic.getByRole('button',{name:/^选择模型/}).first()
  await model.click()
  await ic.getByText('模型',{exact:true}).first().click()
  await ic.getByText('图像助手',{exact:true}).first().click()
  await until(async()=>/图像助手/.test(await model.getAttribute('aria-label')),'model selected by display name')
  await nav('settings')
  await by(dialog,'模型与智能体').click()
  assert.deepEqual(await selectors.evaluateAll(nodes=>nodes.map(n=>n.selectedOptions[0].textContent)),
    ['编程助手 · ic-test','跟随会话 · 图像助手 · vision-v7','图像助手 · vision-v7','跟随会话 · 图像助手 · vision-v7'])
  await by(dialog,'关闭设置').click()
  assert.match(await input.innerText(),/未发送的草稿/)
  await nav('workflow')
  await selected('workflow')
  const workflow=ic.locator('[data-global-panel] [data-view=workflow]')
  await workflow.waitFor()
  await workflow.evaluate(el=>{window.underSettings=el})
  for(const [entry,name] of [['debug','debug'],['hooks','hookLog']]){
    await chooseMore(ic,entry)
    const inspection=ic.locator('dialog[open][data-icode-view="'+name+'"]')
    await inspection.locator('input[type=search]').waitFor()
    assert.equal(await ic.locator('[data-slot="sidebar.workspaces"]').isVisible(),true)
    await page.keyboard.press('Escape')
    await inspection.waitFor({state:'hidden'})
    assert.ok(await workflow.evaluate(el=>el===window.underSettings),'kept workflow under '+name)
  }
  await more.click()
  await page.keyboard.press('Escape')
  await popup.waitFor({state:'hidden'})
  await workflow.waitFor()
  await nav('settings')
  await page.keyboard.press('Escape')
  await dialog.waitFor({state:'hidden'})
  assert.ok(await workflow.evaluate(el=>el===window.underSettings),'kept the workflow panel')
  await selected('workflow')
  await page.keyboard.press('F1')
  await view('sessions').waitFor()
  await nav('plugins')
  await selected('plugins')
  await nav('tools')
  await view('tools').waitFor()
  await tab(ic,'dsh').click()
  await base.waitFor({state:'hidden'})
  assert.equal(await page.locator('.di-side-button,[data-icode-view],.di-pet,.di-more').count(),0)
  assert.equal(await page.evaluate(()=>!!(window.dshIcode.panel||window.dshIcode.request)),false)
  await page.locator('[data-slot="sidebar.settings"] button').last().waitFor()
  assert.deepEqual(await get(async()=>{
    const api=window.dshIcode
    await api.panel.open('workflow')
    await api.panel.run('/rename hidden')
    let blocked=false
    try{await api.request('commands/execute',{line:'/settings',sessionId:api.panel.current()})}
    catch(err){blocked=err.message.includes('请先切换')}
    window.dispatchEvent(new KeyboardEvent('keydown',{ctrlKey:true,altKey:true,code:'Comma'}))
    return [api.selected(),api.panel.active(),blocked]
  }),[false,'tools',true])
  // DSH's own settings shortcut remains native in DSH.
  const dsh=page.locator('[data-shortcut-modal="settings"][role=dialog]')
  await page.locator('[data-composer-input]').first().press('Control+Alt+Comma')
  await dsh.waitFor()
  assert.equal(await dsh.locator('[data-setting]').count(),0)
  const original=await dsh.boundingBox()
  assert.deepEqual(desktopBox,original)
  await page.keyboard.press('Escape')
  await dsh.waitFor({state:'hidden'})
  await tab(page,'icode').click()
  await view('tools').waitFor()
  assert.equal(await ic.locator('[data-shortcut-modal=settings]').count(),0)
  await chooseMore(ic,'tools')
  await input.waitFor()
  assert.match(await input.innerText(),/未发送的草稿/)
  for(const key of ['Control+Alt+Comma','Control+Comma','Control+Alt+i','F10']){
    await input.press(key)
    await dialog.getByLabel('查找设置项').waitFor()
    assert.equal(await ic.locator('[data-shortcut-modal=settings]').count(),1)
    await page.mouse.click(100,380)
    await dialog.waitFor({state:'hidden'})
  }
  // Clear the real DSH editor through its keyboard path, including its draft
  // snapshot. A DOM-only clear can be overwritten by a pending editor render.
  await input.press('Control+a')
  await input.press('Backspace')
  await until(async()=>await input.evaluate(el=>{
    const panel=window.dshIcode.panel
    const binding=panel.service('sessions').binding(panel.current())
    return !el.textContent.trim()&&!panel.service('conversation').input.for(binding.ctx).draftSnapshot.text
  }),'clear the saved draft',3500)
  await input.pressSequentially('/workfl',{delay:35})
  const option=ic.getByRole('option').filter({hasText:'workflow'})
  await option.waitFor()
  await snap('slash')
  await option.click()
  await workflow.waitFor()
  await close()
  await submit(ic,'/settings notifications')
  await dialog.locator('[data-setting="notifications.enabled"]').waitFor()
  assert.equal(await by(dialog,'通知').getAttribute('aria-current'),'page')
  await close()
  assert.equal(fx.model.calls.length,calls)
  console.log('Browser: DSH settings geometry, theme, font size, language, all preference fields, discard, drafts, slash picker, sidebar and backend isolation')

  await ic.locator('[data-sidebar-toggle]').first().click()
  await ic.locator('.di-narrow.di-footer').waitFor()
  await delay(250)
  assert.equal((await footer.innerText()).trim(),'')
  await snap('compact')
  await chooseMore(ic,'settings')
  await dialog.locator('nav').waitFor()
  await by(dialog,'关闭设置').click()
  await chooseMore(ic,'debug')
  await by(ic,'关闭调试事件').click()
  await ic.locator('.di-narrow.di-footer').waitFor()
  await ic.locator('[data-sidebar-toggle]').first().click()
  await ic.locator('.di-footer:not(.di-narrow)').waitFor()
  await page.setViewportSize({width:390,height:844})
  const opener=ic.locator('[data-sidebar-opener]:visible').first()
  await opener.waitFor()
  await opener.click()
  await chooseMore(ic,'hooks')
  const mobileLog=ic.locator('dialog[open][data-icode-view=hookLog]')
  await mobileLog.getByLabel('筛选钩子或事件').waitFor()
  await fit(mobileLog)
  await by(mobileLog,'关闭钩子记录').click()
  await chooseMore(ic,'settings')
  await dialog.locator('nav').waitFor()
  await fit(dialog)
  await fit(dialog.locator('.di-pref-scroll'))
  const mobile=await dialog.boundingBox()
  assert.equal(mobile.width,390)
  assert.equal(mobile.height,844)
  await snap('preferences-mobile')
  await page.setViewportSize({width:320,height:568})
  await page.waitForTimeout(180)
  assert.ok(await ic.locator('body').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'320x568 body must not overflow horizontally')
  await fit(dialog)
  await page.setViewportSize({width:390,height:844})
  await page.waitForTimeout(120)
  for(const name of names){
    await by(dialog,name).click()
    await fit(dialog.locator('.di-pref-scroll'))
  }
  await by(dialog,'关闭设置').click()
  await dialog.waitFor({state:'hidden'})
  const flowButton=ic.locator('[data-page=workflow]')
  if(!await flowButton.isVisible())await opener.click()
  await flowButton.click()
  await workflow.waitFor()
  await opener.click()
  await chooseMore(ic,'tools')
  await view('tools').waitFor()
  await close()
  await until(async()=>await input.isVisible(),'mobile chat',3500)
  console.log('Browser: collapsed rail and mobile drawer settings, workflow and tools')
}
