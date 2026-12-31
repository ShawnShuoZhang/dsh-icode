import assert from 'node:assert/strict'
import {until} from './runtime.js'

// A button name alone can pass with a completely blank icon. Require the
// live theme symbol and actual drawn geometry in the correct iframe.
export async function glyph(control,name){
  const id='dsw-icon-'+name
  const svg=control.locator('svg[data-icon="'+id+'"]').first()
  await svg.waitFor({state:'visible'})
  assert.ok(await svg.evaluate(svg=>{
    const id=svg.dataset.icon
    const symbol=svg.ownerDocument.getElementById(id)
    const use=svg.querySelector('use')
    if(!symbol||symbol.localName!=='symbol'||use?.getAttribute('href')!=='#'+id)return false
    const box=use.getBBox()
    return svg.getAttribute('aria-hidden')==='true'&&box.width>0&&box.height>0
  }),id+' is an empty or unresolved DSH icon')
}

export async function icons({page,ic,fx,visible,submit,tab,by,view,snap}){
  page.setDefaultTimeout(8500)
  const main=ic.locator('[data-composer-input]').first()
  const host=ic.locator('body')
  await host.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{
    async writeText(text){window.copied=text},
  }}))
  await page.emulateMedia({colorScheme:'light'})
  await submit(ic,'check-DSH-icons')
  await visible(ic,'iCode OK')
  await submit(ic,'/btw side-native')
  const side=view('btw'),input=side.locator('textarea'),topic=side.getByLabel('提问话题')
  const send=by(side,'提问'),answer=side.getByText('iCode OK',{exact:true}).first()
  await answer.waitFor()
  await glyph(ic.locator('[data-dockkit-tab]').filter({hasText:'顺便问'}),'question-outline-regular')
  const controls=[
    ['复制','copy-outline-regular'],['引用','quote-outline-regular'],
    ['追问','queue-outline-regular'],['提问','send-outline-medium'],
  ]
  for(const [label,id] of controls){
    const button=by(side,label)
    await glyph(button,id)
    assert.equal((await button.innerText()).trim(),'')
    const {width,height}=await button.boundingBox()
    assert.ok(width>=28&&height>=28,label)
  }
  const paint=button=>button.evaluate(el=>{
    const css=getComputedStyle(el)
    return [css.width,css.height,css.backgroundColor,css.color,css.borderRadius,css.opacity]
  })
  await main.fill('')
  const mainSend=by(ic,'发送消息')
  const bubble=el=>el.evaluate(n=>{
    const s=getComputedStyle(n)
    return [s.backgroundColor,s.color,s.fontSize,s.lineHeight,s.padding,s.borderRadius]
  })
  const sameBubble=async()=>assert.deepEqual(await bubble(side.locator('.di-side-prompt').first()),
    await bubble(ic.locator('[data-message-bubble]').first()))
  await sameBubble()
  assert.equal(await send.isDisabled(),true)
  assert.deepEqual(await paint(send),await paint(mainSend))
  const originalCalls=fx.model.calls.length
  await input.fill('  ')
  await input.press('Enter')
  assert.equal(await send.isDisabled(),true)
  await input.fill('拼音')
  await input.dispatchEvent('keydown',{key:'Enter',isComposing:true,bubbles:true})
  await input.press('Shift+Enter')
  assert.equal(await input.inputValue(),'拼音\n')
  await main.fill('main draft')
  assert.deepEqual(await paint(send),await paint(mainSend))
  assert.equal(fx.model.calls.length,originalCalls)
  await input.fill('')
  await by(side,'引用').hover()
  await ic.getByRole('tooltip').filter({hasText:'引用所选文字'}).waitFor()
  await by(side,'复制').click()
  await glyph(by(side,'已复制'),'check-outline-regular')
  assert.equal(await host.evaluate(()=>window.copied),'iCode OK')
  await glyph(by(side,'复制'),'copy-outline-regular')
  await by(side,'追问').press('Enter')
  assert.ok(await topic.inputValue())
  assert.equal(await input.evaluate(el=>el===el.ownerDocument.activeElement),true)
  assert.equal(await input.inputValue(),'')
  await topic.selectOption('')
  await answer.evaluate(node=>getSelection().setBaseAndExtent(node.firstChild,0,node.firstChild,5))
  await by(side,'引用').click()
  assert.equal(await input.inputValue(),'> iCode\n\n')
  assert.ok(await topic.inputValue())
  await input.pressSequentially('next question')
  await send.click()
  await side.getByText('iCode OK',{exact:true}).nth(1).waitFor()
  assert.equal(await input.inputValue(),'')
  assert.equal(await send.isDisabled(),true)
  assert.equal(await main.innerText(),'main draft')
  assert.equal(fx.model.calls.length,originalCalls+1)
  console.log('Browser: DSH theme symbols, message actions, clipboard/check, tooltip, keyboard follow-up, selection, IME and native send states')

  await topic.selectOption('')
  await input.fill('long-response')
  await send.click()
  const stop=by(side,'取消提问')
  await glyph(stop,'stop-fill-regular')
  await until(async()=>fx.model.calls.some(c=>JSON.stringify(c.messages).includes('long-response')),'side network request')
  await stop.click()
  await stop.waitFor({state:'hidden'})
  await side.getByText(/已取消/).first().waitFor()
  assert.equal(await main.innerText(),'main draft')
  await input.fill('draft on dark')
  await page.emulateMedia({colorScheme:'dark'})
  await until(async()=>await host.evaluate(()=>matchMedia('(prefers-color-scheme: dark)').matches),'dark media')
  await by(side,'追问').hover()
  await ic.getByRole('tooltip').filter({hasText:'追问这个话题'}).waitFor()
  await snap('icons-dark',{animations:'disabled'})
  await sameBubble()
  assert.deepEqual(await paint(send),await paint(mainSend))
  for(const [label,id] of controls)await glyph(by(side,label),id)
  await tab(ic,'dsh').click()
  await visible(page,'DSH OK')
  assert.equal(await page.locator('.di-tab-title,.di-btw,.di-answer-actions,.di-icon').count(),0)
  await tab(page,'icode').click()
  assert.equal(await input.inputValue(),'draft on dark')
  console.log('Browser: stop a real pending side question, dark mode, backend isolation and preserved drafts')

  // DockKit masks the end of the title for the close affordance. A font
  // change can move an already selected tab outside the strip's viewport.
  await submit(ic,'/diff')
  await view('diff').getByText(/没有记录/).waitFor()
  const active=ic.locator('[data-dockkit-tab][aria-selected=true]').filter({hasText:'文件变更'})
  for(const [width,size] of [[1380,14],[1024,14],[768,14],[768,21],[1240,22]]){
    await page.setViewportSize({width,height:820})
    await host.evaluate((_,size)=>window.dshIcode.panel.service('theme').setFontSize('text',size),size)
    await until(async()=>active.evaluate(tab=>{
      const label=tab.querySelector('.di-tab-title span'),text=label.getBoundingClientRect()
      const box=tab.closest('[data-dockkit-strip-tabs]').getBoundingClientRect()
      const close=tab.querySelector('[data-dockkit-tab-close]').getBoundingClientRect()
      const icon=tab.querySelector('.di-tab-title svg').getBoundingClientRect()
      return label.clientWidth>=label.scrollWidth&&icon.left>=box.left&&text.right+8<close.left&&text.right<box.right
    }),'exposed active label at '+width+' / '+size)
  }
  console.log('Browser: active side-tab icon and full label remain clear of the close button across resize and font changes')
  await page.setViewportSize({width:1380,height:865})
  await host.evaluate(()=>window.dshIcode.panel.service('theme').setFontSize('text',14))
  const dock=name=>ic.locator('[data-dockkit-tab]').filter({hasText:name})
  await dock('顺便问').click()
  await input.waitFor()
  for(const replacement of ['','keep this new draft']){
    // Hold the actual RPC reply until DSH has unmounted the sending tab.
    // The loopback model and iCode still process the original request.
    const question=replacement?'return before receipt':'return after receipt'
    const hold=Promise.withResolvers()
    let arrived=false,done=false
    const routeReply=async route=>{
      const rpc=route.request().postDataJSON()
      if(rpc.method!=='session/side'||rpc.payload.args.question!==question)return route.continue()
      const response=await route.fetch()
      arrived=true
      await hold.promise
      await route.fulfill({response})
      done=true
    }
    await page.route('**/icode/rpc',routeReply)
    try{
      await topic.selectOption('')
      await input.fill(question)
      await send.click()
      await until(()=>arrived,'iCode accepted '+question,8000)
      await dock('文件变更').click()
      await input.waitFor({state:'detached'})
      if(replacement){
        await dock('顺便问').click()
        await input.waitFor()
        assert.equal(await send.isDisabled(),true)
        await input.fill(replacement)
      }
      hold.resolve()
      await until(()=>done,'receipt for '+question,8000)
      if(!replacement)await dock('顺便问').click()
      await visible(side,question)
      await until(async()=>await input.inputValue()===replacement&&await send.isEnabled()===!!replacement,question,4000)
      const calls=()=>fx.model.calls.filter(c=>JSON.stringify(c.messages).includes(question)).length
      await until(calls,'model received '+question,5000)
      assert.equal(calls(),1)
    }finally{
      hold.resolve()
      await page.unroute('**/icode/rpc',routeReply)
    }
  }
  console.log('Browser: delayed receipts across tab changes clear only the submitted draft and never resend')
}
