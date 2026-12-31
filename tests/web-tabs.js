import assert from 'node:assert/strict'
import {until} from './runtime.js'
import {glyph} from './web-icons.js'
import {readFileSync} from 'node:fs'

export async function selectTab(ic,label){
  const button=ic.locator('[data-conversation-tabs]').getByRole('tab',{name:label,exact:true})
  if(await button.isVisible())await button.click()
  else{
    await ic.getByRole('button',{name:'更多会话视图',exact:true}).click()
    await ic.locator('[role=menu]').getByText(label,{exact:true}).first().click()
  }
}

export async function sessionTabs({page,ic,fx,visible,submit,tab,by,snap}){
  page.setDefaultTimeout(7000)
  const strip=ic.locator('[data-conversation-tabs]')
  const input=ic.locator('[data-composer-input]').first()
  const main=ic.locator('.di-conversation')
  const tabs={trajectory:'执行轨迹',tasks:'运行状态'}
  const labels={fold:'上下文与压缩历史',runtime:'运行环境',usage:'用量统计'}
  const menu=ic.locator('[role=menu]:visible')
  const dock=ic.locator('[data-composer-dock]')
  const pills={fold:dock.locator('[style*="--dsh-context"] button'),usage:dock.locator('[data-composer-stat=usage] button')}
  const report=async(key,{fromCommand=false,keyboard=false,capture=false}={})=>{
    const dialog=ic.locator('dialog[open][aria-modal=true][data-icode-view='+key+']')
    if(!fromCommand){
      if(key==='runtime')await ic.locator('.di-status[data-runtime]').click()
      else{
        const trigger=pills[key]
        if(keyboard)await trigger.press('Enter')
        else await trigger.click()
        const summary=ic.locator('[role=dialog]:has(.di-report-link)')
        const link=by(summary,labels[key])
        await glyph(link,'chevron-right-outline-regular')
        assert.equal(await summary.locator('.di-report-link').count(),1)
        if(key==='usage')await summary.locator('[data-session-stats-usage]').waitFor()
        if(capture)await snap('pill-'+key)
        if(keyboard){
          assert.equal(await link.evaluate(el=>el===document.activeElement),true)
          await link.press('Enter')
        }else await link.click()
        await summary.waitFor({state:'hidden'})
      }
    }
    await dialog.waitFor()
    assert.equal(await dialog.getAttribute('aria-label'),labels[key])
    await dialog.getByText(({fold:'上下文占用',runtime:'运行中的内置工具',usage:'当前会话'})[key],{exact:true}).first().waitFor()
    assert.equal(await dialog.evaluate(n=>n.offsetWidth<=innerWidth&&n.querySelector('.di-scroll').scrollWidth<=n.querySelector('.di-scroll').clientWidth+1),true,key+' dialog overflows')
    if(capture){
      if(key==='fold'){
        const bar=dialog.getByRole('progressbar',{name:'上下文占用'})
        assert.equal(await bar.getAttribute('value'),'54')
        assert.equal(await bar.getAttribute('max'),'200000')
      }
      await snap('report-'+key)
    }
    if(keyboard)await page.keyboard.press('Escape')
    else await by(dialog,'关闭'+labels[key]).click()
    await dialog.waitFor({state:'hidden'})
  }
  const selected=label=>strip.getByRole('tab',{selected:true,name:label,exact:true}).waitFor()
  const check=async(key,wide=true)=>{
    const panel=ic.locator('.di-conversation[data-icode-view="'+key+'"]')
    await panel.waitFor()
    if(wide)await selected(tabs[key])
    await until(async()=>{
      const text=await panel.locator('.di-body').innerText()
      if(await panel.locator('.di-error').isVisible())throw new Error(await panel.locator('.di-error').innerText())
      return text&&text!=='读取中…'
    },'load '+key,6000)
    assert.equal(await ic.locator('dialog[open],.di-page').count(),0)
    assert.equal(await ic.locator('[data-width-handle]:visible').count(),0)
    await glyph(by(panel,'刷新'),'refresh-outline-regular')
    assert.equal(await panel.evaluate(n=>n.closest('[data-conversation-scroll]').scrollWidth<=n.closest('[data-conversation-scroll]').clientWidth+1),true,key)
    return panel
  }
  const get=fn=>ic.locator('body').evaluate(fn)
  const id=()=>get(()=>window.dshIcode.panel.current())
  const monitor=()=>get(()=>window.dshIcode.request('session/monitor',{sessionId:window.dshIcode.panel.current()}))
  const settled=()=>until(async()=>!(await monitor()).running,'finish native turn')
  const firstPrompt='项目启动流程'
  await submit(ic,firstPrompt)
  await visible(ic,'iCode OK')
  await settled()
  const first=await id()
  const baseline=fx.model.calls.length
  await selected('对话')
  await until(async()=>await strip.getByRole('tab').count()===3,'native view list',5000)
  const checkStrip=async()=>assert.deepEqual(await strip.getByRole('tab').allInnerTexts(),['对话',...Object.values(tabs)])
  await checkStrip()
  await ic.locator('[data-width-handle=right]').waitFor()
  await input.fill('保留这条草稿，稍后继续')
  const same=await input.elementHandle()
  await snap('tabs-home')
  for(const [key,label] of Object.entries(tabs)){
    await selectTab(ic,label)
    const panel=await check(key)
    assert.ok(await same.evaluate(node=>node.isConnected),'DSH composer remounted')
    assert.equal(await input.innerText(),'保留这条草稿，稍后继续')
    if(key==='trajectory'){
      await glyph(by(panel,'轨迹明细'),'inspect-outline-regular')
      await glyph(by(panel,'导出执行轨迹'),'download-outline-regular')
      await panel.getByText('响应关键路径',{exact:true}).first().waitFor()
      const formats={turns:'轮次 JSON',perfetto:'Perfetto',csv:'指标 CSV','findings-csv':'问题 CSV',json:'分析 JSON'}
      for(const [format,label] of Object.entries(formats)){
        await by(panel,'导出执行轨迹').click()
        const pending=page.waitForEvent('download')
        await menu.getByText(label,{exact:true}).click()
        const download=await pending
        assert.ok(download.suggestedFilename().endsWith('-'+format+(format.endsWith('csv')?'.csv':'.json')))
        const text=readFileSync(await download.path(),'utf8')
        if(format.endsWith('csv'))assert.ok(text.length>0)
        else assert.ok(JSON.parse(text))
      }
    }
    if(key==='tasks'){
      const filter=panel.getByLabel('筛选运行事件')
      assert.equal(await filter.inputValue(),'key')
      assert.equal(await panel.getByText(/已保存会话/).count(),0)
      await filter.selectOption('all')
      await panel.getByText(/已保存会话/).first().waitFor()
      await filter.selectOption('key')
      await panel.getByText(/已保存会话/).first().waitFor({state:'hidden'})
    }
    await snap('tab-'+key)
  }
  for(const key of Object.keys(labels)){
    await report(key,{keyboard:key==='fold',capture:true})
    await selected('运行状态')
    await checkStrip()
    assert.equal(await input.innerText(),'保留这条草稿，稍后继续')
  }
  await selectTab(ic,'执行轨迹')
  await by(main,'轨迹明细').click()
  await glyph(menu,'code-outline-regular')
  await glyph(menu,'flat-list-outline-regular')
  await glyph(menu,'inspect-outline-regular')
  await menu.getByText('DSH 轨迹',{exact:true}).click()
  await ic.getByText('第 1 轮',{exact:true}).first().waitFor()
  assert.equal(await main.count(),0)
  await input.press('F12')
  await check('trajectory')
  assert.equal(await input.innerText(),'保留这条草稿，稍后继续')
  assert.equal(fx.model.calls.length,baseline)
  console.log('Browser: three primary tabs, DSH native summaries and three detail dialogs, native DSH trajectory, five exports, preserved composer and F12')

  // Use DSH's actual General settings in the isolated profile. Returning
  // to iCode should reflect both accepted preferences without a reload.
  async function displaySettings(enabled){
    await tab(ic,'dsh').click()
    await page.locator('#dsh-icode-view').waitFor({state:'hidden'})
    const settings=page.locator('[data-shortcut-modal="settings"][role=dialog]')
    await page.locator('[data-composer-input]').first().press('Control+Alt+Comma')
    await settings.waitFor()
    const toggle=settings.getByRole('switch',{name:'显示代码工作视图'})
    await toggle.click()
    await until(async()=>await toggle.getAttribute('aria-checked')===String(enabled),'DSH code view preference')
    await settings.getByText(enabled?'简洁':'详细',{exact:true}).last().click()
    await page.getByText(enabled?'详细':'简洁',{exact:true}).last().click()
    await settings.getByText(enabled?'详细':'简洁',{exact:true}).last().waitFor()
    await page.keyboard.press('Escape')
    await settings.waitFor({state:'hidden'})
    await tab(page,'icode').click()
    await check('trajectory')
    await until(async()=>await get(()=>window.dshIcode.panel.service('configForms').developerTools.enabled.getSnapshot())===enabled,'follow display preferences')
    await pills.usage.waitFor({state:enabled?'visible':'hidden'})
    await by(main,'轨迹明细').click()
    await menu.getByText('会话日志',{exact:true}).waitFor()
    assert.equal(await menu.getByText('DSH 轨迹',{exact:true}).count(),enabled?1:0)
    await page.keyboard.press('Escape')
    await menu.waitFor({state:'hidden'})
    await by(ic,'更多会话视图').click()
    await menu.waitFor()
    assert.equal(await menu.getByText('DSH 轨迹',{exact:true}).count(),enabled?1:0)
    if(enabled)await snap('tabs-native-menu')
    await page.keyboard.press('Escape')
    await menu.waitFor({state:'hidden'})
    await checkStrip()
    assert.equal(await input.innerText(),'保留这条草稿，稍后继续')
  }
  await displaySettings(false)
  // Model context capacity is optional. Simulate a provider with no reading.
  await pills.fold.evaluate(el=>el.style.display='none')
  await by(ic,'更多操作').click()
  await menu.getByText(labels.fold,{exact:true}).waitFor()
  assert.equal(await menu.getByText(labels.runtime,{exact:true}).count(),0)
  await menu.getByText(labels.usage,{exact:true}).click()
  await report('usage',{fromCommand:true})
  await pills.fold.evaluate(el=>el.style.removeProperty('display'))
  await displaySettings(true)
  await by(ic,'更多操作').click()
  await menu.getByText('iCode 会话记录',{exact:true}).waitFor()
  for(const label of Object.values(labels))assert.equal(await menu.getByText(label,{exact:true}).count(),0)
  await page.keyboard.press('Escape')
  await menu.waitFor({state:'hidden'})
  await checkStrip()
  console.log('Browser: developer preference live on/off, missing report controls fall back to More without duplicate entries')

  for(const [cmd,key] of [['tasks','tasks'],['fold history','fold'],['runtime','runtime'],['usage','usage'],['trajectory','trajectory']]){
    await submit(ic,'/'+cmd)
    if(key in tabs)await check(key)
    else{
      await report(key,{fromCommand:true})
      await selected('运行状态')
    }
  }
  assert.equal(fx.model.calls.length,baseline)
  await selectTab(ic,'对话')
  await submit(ic,'queued-first')
  await visible(ic,'RUNNING')
  await selectTab(ic,'运行状态')
  const live=await check('tasks')
  await by(live,'停止当前任务').waitFor()
  await selectTab(ic,'执行轨迹')
  await check('trajectory')
  fx.model.release()
  await settled()
  await main.locator('.di-trace-turn[data-turn="2"]').waitFor()
  // Leave the previous turn open while another one finishes. The refresh
  // indicator must appear without jumping away or losing the selection.
  await main.getByRole('button',{name:/耗时最长 · 第/}).click()
  const reading=main.locator('.di-trace-turn[open]')
  const turn=await reading.getAttribute('data-turn')
  await submit(ic,'再检查一轮')
  await settled()
  const refresh=by(main,'刷新')
  await main.locator('.di-refresh[data-stale]').waitFor()
  assert.equal(await refresh.getAttribute('aria-description'),'有新数据，点击刷新')
  assert.equal(await reading.getAttribute('data-turn'),turn)
  assert.equal(await main.locator('.di-trace-turn').count(),2)
  await refresh.click()
  await main.locator('.di-trace-turn[data-turn="3"]').waitFor()
  assert.equal(await main.locator('.di-refresh[data-stale]').count(),0)
  console.log('Browser: viewing an expanded turn defers refresh and preserves the reading position')
  await submit(ic,'/btw')
  const side=ic.locator('.di-dock[data-icode-view=btw]')
  await side.locator('textarea').fill('独立问题')
  await selectTab(ic,'运行状态')
  await check('tasks',false)
  assert.equal(await side.locator('textarea').inputValue(),'独立问题')
  await ic.locator('[data-dockkit-tab]').filter({hasText:'顺便问'}).locator('[data-dockkit-tab-close]').click()
  await side.waitFor({state:'hidden'})
  await selected('运行状态')
  await checkStrip()
  console.log('Browser: commands select existing views, live completion updates the trace and a parallel dock retains its draft')

  await selectTab(ic,'执行轨迹')
  await check('trajectory')
  await submit(ic,'/new')
  await until(async()=>await id()!==first,'new tab session')
  await submit(ic,'第二个独立会话')
  await visible(ic,'iCode OK')
  await selected('对话')
  await settled()
  await selectTab(ic,'运行状态')
  await check('tasks')
  await ic.locator('[data-slot="sidebar.workspaces"]').getByText(firstPrompt,{exact:true}).first().click()
  await until(async()=>await id()===first,'restore first tab session')
  await check('trajectory')
  await input.fill('切换后端后还在')
  await tab(ic,'dsh').click()
  await page.locator('#dsh-icode-view').waitFor({state:'hidden'})
  assert.deepEqual(await page.locator('[data-conversation-tabs] [role=tab]').allInnerTexts(),['对话','轨迹'])
  await visible(page,'DSH OK')
  await tab(page,'icode').click()
  await check('trajectory')
  assert.equal(await input.innerText(),'切换后端后还在')
  await page.reload({waitUntil:'domcontentloaded'})
  await check('trajectory')
  await checkStrip()
  assert.equal(await input.innerText(),'切换后端后还在')
  assert.equal(fx.model.calls.length,baseline+3)
  console.log('Browser: view selection scoped to its iCode session across backend switch and reload, stock DSH tabs intact')

  for(const width of [390,320]){
    await page.setViewportSize({width,height:844})
    await until(async()=>await strip.locator('[role=tab]').count()===(width===390?2:1),'folded DSH views '+width)
    for(const [key,label] of Object.entries(tabs)){
      await selectTab(ic,label)
      const panel=await check(key,false)
      if(key==='trajectory'){
        const save=await by(panel,'导出执行轨迹').boundingBox(),details=await by(panel,'轨迹明细').boundingBox()
        assert.ok(Math.abs((save.y+save.height/2)-(details.y+details.height/2))<2)
        await snap('tab-mobile-'+width)
        await by(panel,'导出执行轨迹').click()
        await menu.getByText('Perfetto',{exact:true}).waitFor()
        await page.keyboard.press('Escape')
        await menu.waitFor({state:'hidden'})
        await panel.waitFor()
      }
    }
    await selectTab(ic,'对话')
    await selected('对话')
    await main.waitFor({state:'hidden'})
    for(const key of Object.keys(labels))await report(key)
    assert.equal(await input.innerText(),'切换后端后还在')
  }
  assert.equal(fx.model.calls.length,baseline+3)
  console.log('Browser: all views via DSH overflow at 390px and 320px, no horizontal scrolling or extra model calls')
}
