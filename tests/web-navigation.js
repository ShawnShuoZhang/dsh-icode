import {join} from 'node:path'
import {mkdirSync,writeFileSync} from 'node:fs'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'
import {until} from './runtime.js'

export async function navigation({page,ic,fx,visible,submit,tab,by,panel,close,view,nav,snap}){
  // Hosted Windows runners can take several seconds to deliver backend state
  // and render DSH/iCode UI transitions. Keep all functional assertions, but
  // wait on concrete conditions instead of the old 2.5-6.3s fixed ceilings.
  page.setDefaultTimeout(18000)
  const timing=!!process.env.DSH_ICODE_NAV_TIMING
  const navStarted=Date.now()
  const marks=[]
  let markAt=navStarted
  const mark=step=>{
    const now=Date.now()
    marks.push({step,ms:now-markAt})
    markAt=now
    if(timing)console.log('NAV_STEP '+JSON.stringify({step,ms:marks.at(-1).ms}))
  }
  const text=async()=>(await ic.locator('body').innerText()).slice(-560)
  const button=name=>by(ic,name)
  const input=ic.locator('[data-composer-input]').first()
  const current=()=>ic.locator('body').evaluate(()=>window.dshIcode.panel.current())
  const rpc=(method,data={})=>ic.locator('body').evaluate((_,[method,data])=>window.dshIcode.request(
    method,{sessionId:window.dshIcode.panel.current(),...data}),[method,data])
  const monitor=()=>rpc('session/monitor')
  const idleSpans=[]
  // The UI renders the final assistant text while the native turn is still in
  // its drain/finally phase. clear/fork/rename/workspace RPCs call
  // require_idle() on the backend, so waiting only for response text races the
  // running=false transition on slower hosted runners. Wait for monitor.running
  // to become false before any operation that requires an idle session.
  const idle=async(label='turn idle',timeout=25000)=>{
    const started=Date.now()
    try{
      const state=await until(async()=>{const m=await monitor();return m&&m.running===false?m:null},label+' (turn idle)',timeout)
      const ms=Date.now()-started
      idleSpans.push({label,ms})
      if(timing)console.log('NAV_IDLE '+JSON.stringify({label,ms}))
      return state
    }catch(error){
      error.message+=' | current='+await current()+' | page='+await text()
      throw error
    }
  }
  const switched=async(last,label='change selection',timeout=25000)=>{
    const started=Date.now()
    try{
      const id=await until(async()=>{const id=await current();return id&&id!==last?id:null},label,timeout)
      if(timing)console.log('NAV_SWITCH '+JSON.stringify({label,from:last,to:id,ms:Date.now()-started}))
      return id
    }catch(error){
      error.message+=' | current='+await current()+' | page='+await text()
      throw error
    }
  }
  const waitButton=async(name,timeout=18000)=>{
    const target=button(name)
    try{await target.waitFor({state:'visible',timeout})}
    catch(error){error.message+=' | waiting for actionable "'+name+'" | current='+await current()+' | page='+await text();throw error}
    return target
  }
  const log=async()=>{if(process.env.DSH_ICODE_DEBUG)console.log(await text())}
  if(process.env.DSH_ICODE_DEBUG)page.on('request',r=>{
    if(!r.url().endsWith('/icode/rpc'))return
    const a=r.postDataJSON()
    if(/(Preset|fork|[Rr]eference|pluginManager)/.test(a.method))
      console.log(a.method,JSON.stringify(a.payload.args).slice(0,173))
  })
  const original=await current()
  await submit(ic,'TEST-917')
  await visible(ic,'iCode OK')
  await idle('initial TEST-917 response')
  mark('initial-chat')
  await ic.getByText('iCode 手动审批',{exact:true}).first().click()
  await log()
  await ic.getByText('iCode 自动审核',{exact:true}).last().click()
  await view('approval').getByText('自动审核',{exact:true}).click()
  await panel.waitFor({state:'hidden'})
  await until(async()=>(await monitor()).mode==='auto','DSH approval',12000)
  await visible(ic,'iCode 自动审核')
  await submit(ic,'/permission icode-manual')
  await until(async()=>(await monitor()).mode==='manual','approval reset',12000)
  await visible(ic,'iCode 手动审批')
  await submit(ic,'/approval auto')
  await view('approval').getByText('自动审核',{exact:true}).click()
  await panel.waitFor({state:'hidden'})
  assert.equal((await monitor()).mode,'auto')
  await submit(ic,'/approval manual')
  await view('approval').getByText('手动审批',{exact:true}).click()
  await panel.waitFor({state:'hidden'})
  await ic.getByText('Code Agent',{exact:true}).first().click()
  await log()
  await ic.getByText('Q&A Agent',{exact:true}).first().click()
  await until(async()=>(await monitor()).agent==='QA','DSH Agent',15000)
  await submit(ic,'/agents Code')
  await until(async()=>(await monitor()).agent==='Code','switch back',15000)
  mark('permissions-agents')
  await submit(ic,'remember-me')
  await visible(ic,'RECALLED-917')
  await idle('RECALLED-917 response')
  console.log('Browser: DSH agent, permission selectors and slash commands')
  await submit(ic,'/rename Parent-73')
  await visible(ic,'Parent-73')
  await idle('before per-turn fork')
  await button('在新对话中分支').click()
  const forkButton=await waitButton('切换到分支')
  await forkButton.click()
  const fork=await switched(original,'change selection to fork')
  await panel.waitFor({state:'hidden'})
  await visible(ic,'iCode OK')
  await idle('forked chat')
  mark('fork-selected')
  assert.doesNotMatch(await text(),/RECALLED-917/)
  await submit(ic,'remember-me fork')
  await visible(ic,'RECALLED-917')
  await idle('fork remember-me response')
  await submit(ic,'/new')
  const fresh=await switched(fork,'new chat selection')
  mark('new-chat')
  await input.pressSequentially('@Parent-73',{delay:40})
  await delay(500)
  await log()
  await snap('mention')
  await ic.getByText('Parent-73',{exact:true}).last().click()
  await input.press('Control+o')
  const ref=view('editor').locator('summary').filter({hasText:'Parent-73'})
  await ref.click()
  await view('editor').locator('pre').filter({hasText:'RECALLED-917'}).waitFor()
  await by(panel,'取消').click()
  await input.click()
  await input.press('Enter')
  await until(()=>JSON.stringify(fx.model.calls.at(-1).messages).includes('TEST-917')&&fx.model.calls.at(-1).messages.some(
    m=>String(m.content).includes('Parent-73')),'cross-chat reference',20000)
  await visible(ic,'iCode OK')
  await idle('cross-chat reference response')
  assert.equal(await current(),fresh)
  await nav('sessions')
  const row=view('sessions').locator('[data-icode-session="'+fresh+'"]')
  await by(row,'交还终端').click()
  await until(async()=>!(await rpc('icode/chats')).find(c=>c.id===fresh).attached,'handoff',20000)
  assert.ok((await rpc('icode/chats')).find(c=>c.id===fork).attached)
  await close()
  mark('mention-sessions-handoff')
  console.log('Browser: per-turn fork, chat mention, sessions and releasing the idle host')
  const native=(await monitor()).nativeId
  const draft=()=>ic.locator('body').evaluate(()=>{
    const p=window.dshIcode.panel,b=p.service('sessions').binding(p.current())
    return p.service('conversation').input.for(b.ctx).draftSnapshot.text
  })
  await input.click()
  await input.pressSequentially('draft across CLI handoff',{delay:35})
  if(process.env.DSH_ICODE_DEBUG)console.log('draft input',await input.innerText(),await draft())
  await until(async()=>await draft()==='draft across CLI handoff','draft entered',15000)
  await tab(ic,'dsh').click()
  await page.locator('#dsh-icode-view').waitFor({state:'hidden'})
  await promisify(execFile)(process.env.ICODE_CLI||'icode',
    ['run','-q','-a','Code','-m','ic-test','--session',native,'CLI-update-86'],
    {cwd:fx.cwd,env:fx.env,windowsHide:true,timeout:30000})
  assert.equal(await draft(),'draft across CLI handoff')
  await tab(page,'icode').click()
  await visible(ic,'CLI-update-86')
  await ic.getByText('iCode OK',{exact:true}).nth(1).waitFor()
  await idle('native CLI refresh')
  if(process.env.DSH_ICODE_DEBUG)console.log('resynced draft',await draft(),await input.innerText())
  await until(async()=>await input.innerText()==='draft across CLI handoff','draft after refresh',15000)
  assert.doesNotMatch(await ic.locator('body').innerText(),/历史加载失败|gateway\/internal/)
  assert.equal((await monitor()).stats.turns,2)
  assert.doesNotMatch(await ic.locator('body').innerText(),/dsh-session:/)
  mark('cli-refresh')
  console.log('Browser: native iCode CLI extends the same session while hidden, live refresh preserves draft')
  const dir=join(fx.dir,'更多资料')
  mkdirSync(dir)
  writeFileSync(join(dir,'extra-54.txt'),'hello-54')
  await submit(ic,'/workspace add-folder '+dir)
  await by(view('workspace'),'添加引用').click()
  await visible(panel,dir)
  assert.ok((await rpc('session/roots')).includes(dir))
  await close()
  await submit(ic,'/workspace rename Web side')
  await by(view('workspace'),'保存名称').click()
  await visible(panel,'Web side')
  await close()
  await submit(ic,'/workspace remove-folder')
  await by(view('workspace'),'移除').click()
  await until(async()=>!(await rpc('session/roots')).includes(dir),'remove root',20000)
  await close()
  await submit(ic,'/chdir')
  await view('chdir').getByText('常用和最近的目录',{exact:true}).click()
  await view('chdir').getByRole('button').filter({hasText:fx.cwd}).first().click()
  assert.equal(await view('chdir').getByLabel('新的工作目录').inputValue(),fx.cwd)
  await close()
  await submit(ic,'/chdir '+dir)
  await by(panel,'确认切换目录').click()
  await panel.waitFor({state:'hidden'})
  assert.equal((await monitor()).cwd,dir)
  await submit(ic,'after-move')
  await ic.getByText('iCode OK',{exact:true}).nth(2).waitFor()
  await idle('after-move response')
  assert.match(JSON.stringify(fx.model.calls.at(-1).messages),/CLI-update-86/)
  assert.doesNotMatch(JSON.stringify(fx.model.calls.at(-1).messages),/draft across CLI handoff/)
  mark('workspace-chdir')
  await submit(ic,'/clear')
  await by(panel,'清除并新建').click()
  const cleared=await switched(fresh,'clear creates new session')
  await panel.waitFor({state:'hidden'})
  assert.ok(!(await rpc('icode/chats')).some(c=>c.id===fresh))
  mark('clear-new-session')
  await submit(ic,'/sessions '+original)
  await until(async()=>await current()===original,'open by id')
  await visible(ic,'RECALLED-917')
  await idle('restored original response')
  await submit(ic,'/exit')
  await page.locator('#dsh-icode-view').waitFor({state:'hidden'})
  await visible(page,'DSH OK')
  await tab(page,'icode').click()
  await visible(ic,'RECALLED-917')
  await idle('reopened original response')
  mark('resume-after-exit')
  if(timing)console.log('NAV_TIMINGS_OK '+JSON.stringify({totalMs:Date.now()-navStarted,steps:marks,idleSpans}))
  console.log('Browser: root add/remove, workspace rename, change directory, clear and resume after exit')
}
