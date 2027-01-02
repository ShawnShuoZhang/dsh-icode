import assert from 'node:assert/strict'
import {until} from './runtime.js'

// Exercise the DSH composition/claims, not just the RPC command registry.
export async function commands({page,ic,fx,visible,submit,tab,by,panel,close,view}){
  page.setDefaultTimeout(7000)
  const get=fn=>ic.locator('body').evaluate(fn)
  const current=()=>get(()=>window.dshIcode.panel.current())
  const rpc=(method,args={})=>ic.locator('body').evaluate((_,[method,args])=>window.dshIcode.request(
    method,{sessionId:window.dshIcode.panel.current(),...args}),[method,args])
  const {commands:native,extra}=await rpc('icode/manual')
  const registered=new Set([...native.flatMap(c=>[c.name,...c.aliases]),...Object.keys(extra)])
  assert.equal(registered.size,55)
  const checked=new Set()
  const run=async line=>{
    if(process.env.DSH_ICODE_DEBUG)console.log('Dispatching /'+line)
    const name=line.split(' ')[0]
    assert.ok(registered.has(name))
    checked.add(name)
    await submit(ic,'/'+line)
  }
  const target={cd:'chdir',config:'agents',agent:'agents',details:'runtime',logs:'export'}
  const separate=['new','exit','quit','resume','fork','copy','reload','retry','export','permission']
  await get(()=>Object.defineProperty(navigator,'clipboard',{value:{async writeText(t){window.copied=t}}}))
  const first=await current()
  await submit(ic,'command-sample-073')
  await visible(ic,'iCode OK')
  await until(async()=>!(await rpc('session/monitor')).running,'initial turn')
  const calls=fx.model.calls.length
  for(const name of registered){
    if(separate.includes(name))continue
    await run(name)
    const key=target[name]||name
    await panel.waitFor()
    await until(async()=>{
      const warning=panel.locator('.di-error')
      if(await warning.isVisible())throw new Error('/'+name+' '+await warning.innerText())
      if(!await view(key).isVisible())return
      const value=await view(key).innerText()
      return value&&value!=='读取中…'
    },'/'+name+' → '+key,10000)
    assert.equal(fx.model.calls.length,calls,'/'+name+' called the model')
    await close()
  }
  console.log('Browser: '+checked.size+' commands including optional arguments open local panels')
  await run('copy')
  await until(async()=>await get(()=>window.copied)==='iCode OK','bare /copy')
  await run('reload')
  await visible(ic,'已重新加载 iCode 配置')
  await run('permission icode-auto')
  await until(async()=>(await rpc('session/monitor')).mode==='auto','permission auto direct',12000)
  await visible(ic,'iCode 审批模式 · auto')
  await run('permission icode-manual')
  await until(async()=>(await rpc('session/monitor')).mode==='manual','permission manual direct',12000)
  const download=page.waitForEvent('download')
  await run('export')
  assert.match((await download).suggestedFilename(),/\.zip$/i)
  await visible(ic,'Session 导出已开始下载')
  await ic.getByText('关闭',{exact:true}).last().click()
  await run('new')
  await until(async()=>await current()!==first,'/new')
  await run('resume')
  await until(async()=>await current()===first,'/resume')
  await visible(ic,'iCode OK')
  await run('fork')
  await by(view('forked'),'复制恢复命令').click()
  assert.match(await get(()=>window.copied),/^icode -s [\w.-]+/)
  await by(view('forked'),'切换到分支').click()
  await until(async()=>await current()!==first,'/fork')
  await visible(ic,'iCode OK')
  for(const name of ['exit','quit']){
    await run(name)
    await page.locator('#dsh-icode-view').waitFor({state:'hidden'})
    await tab(page,'icode').click()
    await visible(ic,'iCode OK')
  }
  assert.equal(fx.model.calls.length,calls)
  await submit(ic,'long-response')
  await visible(ic,'RUNNING')
  await by(ic,'停止生成').click()
  await until(async()=>{
    const state=await rpc('session/monitor')
    if(state.retry)assert.equal(state.running,false)
    return state.retry
  },'can retry')
  await run('retry resume-741')
  await visible(ic,'resume-741')
  await until(async()=>!(await rpc('session/monitor')).running,'retry done')
  assert.match(JSON.stringify(fx.model.calls.at(-1).messages),/resume-741/)
  assert.equal(fx.model.calls.length,calls+2)
  assert.deepEqual(checked,registered)
  assert.doesNotMatch(await ic.locator('body').innerText(),/历史加载失败|gateway\/internal/)
  console.log('Browser: all '+checked.size+' fixed command names routed through the real DSH composer')
}
