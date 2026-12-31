import {mkdirSync} from 'node:fs'
import {writeOwnedWorkflow} from './workflow-fixture.js'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {until} from './runtime.js'
import {peer} from './session-peer.js'
import {demo} from './workflow-fixture.js'

export async function handoff({page,ic,fx,visible,submit,by,panel,close,view,snap}){
  page.setDefaultTimeout(8500)
  const input=ic.locator('[data-composer-input]').first()
  const rpc=name=>ic.locator('body').evaluate((_,name)=>window.dshIcode.request(name,{
    sessionId:window.dshIcode.panel.current(),
  }),name)
  const monitor=()=>rpc('session/monitor')
  await submit(ic,'TEST-917')
  await visible(ic,'iCode OK')
  await until(async()=>!(await monitor()).running,'first turn')
  const {nativeId}=await monitor()
  const release=async()=>{
    await submit(ic,'/sessions')
    await by(view('sessions'),'交还终端').click()
    await by(view('sessions'),'会话交接').waitFor()
    await close()
  }
  await release()
  const count=fx.model.calls.length
  const stop=await peer(fx,nativeId,'idle')
  try{
    await ic.locator('input[type=file]').first().setInputFiles({
      name:'handoff.txt',mimeType:'text/plain',buffer:Buffer.from('sample message'),
    })
    await visible(ic,'handoff.txt')
    await submit(ic,'remember-me')
    const access=view('access')
    await by(access,'请求终端交接').waitFor()
    assert.equal(fx.model.calls.length,count)
    await snap('handoff')
    await by(access,'关闭').click()
    await until(async()=>(await input.innerText()).includes('remember-me'),'draft restored',3500)
    await visible(ic,'handoff.txt')
    await ic.getByRole('button',{name:/发送|提交/}).last().click()
    await by(access,'请求终端交接').click()
    await panel.waitFor({state:'hidden'})
    assert.equal((await rpc('session/access')).state,'here')
    assert.equal(fx.model.calls.length,count)
    await until(async()=>(await input.innerText()).includes('remember-me'),'after takeover',3500)
    await visible(ic,'handoff.txt')
    await ic.getByRole('button',{name:/发送|提交/}).last().click()
    await visible(ic,'RECALLED-917')
    assert.equal(fx.model.calls.length,count+1)
    assert.match(JSON.stringify(fx.model.calls.at(-1).messages),/handoff\.txt/)
  }finally{await stop()}
  console.log('Browser: terminal lock, unsent draft with attachment, cooperative release, manual resend once')

  await release()
  const stopBusy=await peer(fx,nativeId,'busy')
  try{
    await submit(ic,'/sessions')
    await by(view('sessions'),'会话交接').click()
    await view('access').getByText(/另一个 iCode 客户端正在写入/).waitFor()
    assert.equal(await by(view('access'),'请求终端交接').count(),0)
  }finally{await stopBusy()}
  await by(view('access'),'连接到 Web').click()
  await panel.waitFor({state:'hidden'})
  assert.equal((await rpc('session/access')).state,'here')
  console.log('Browser: a busy terminal cannot be closed and can release the log voluntarily')

  const globalDir=join(fx.config,'workflows'),dest=join(fx.dir,'My flow folder')
  mkdirSync(globalDir,{recursive:true})
  mkdirSync(dest)
  writeOwnedWorkflow(join(globalDir,'elsewhere.py'),demo,fx.env.DSH_ICODE_PYTHON)
  await submit(ic,'/workflow elsewhere')
  const flow=view('workflow')
  await flow.getByLabel('工作流运行目录').fill(dest)
  await flow.getByRole('checkbox').check()
  await by(flow,'生成预览').click()
  await visible(flow,dest)
  await flow.getByLabel('工作流输入',{exact:true}).fill('Who')
  await by(flow,'确认运行').click()
  await flow.getByLabel('请输入回答',{exact:true}).fill('independent')
  await by(flow,'提交回答').click()
  await by(flow,'查看运行记录').click()
  await flow.getByText('Hello independent',{exact:true}).first().waitFor()
  const history=(await rpc('workflow/list')).sessions.find(s=>s.workflow==='elsewhere')
  assert.equal(history.cwd,dest)
  assert.equal((await monitor()).cwd,fx.cwd)
  await close()
  console.log('Browser: global workflow uses its own directory and retains the original chat workspace')
}
