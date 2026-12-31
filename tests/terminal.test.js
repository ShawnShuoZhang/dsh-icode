import test from 'node:test'
import assert from 'node:assert/strict'
import {Terminals} from '../src/terminal.js'
import {findCli} from '../scripts/dsh.js'
import {runtime,until} from './runtime.js'

test('real iCode workspace PTY input, output, retention and cleanup',async t=>{
  const cli=findCli()
  const {fx,call,worker}=await runtime(t)
  process.env.DSH_CLI=cli
  const terminals=new Terminals(worker)
  try{
    const {sessionId}=await call('session/create',{cwd:fx.cwd})
    const agentId=sessionId,id='demo'
    const rows=[],frames=[]
    const detach=terminals.stream('terminal/watch',{sessionId},{send:r=>rows.push(r)})
    const cmd=(name,more={})=>terminals.command('terminal/'+name,{agentId,id,...more})
    const info=await cmd('create',{request:{id,cols:80,rows:24}})
    assert.equal(info.cwd,fx.cwd)
    assert.equal(rows.at(-1).length,1)
    let end=false
    const attach=()=>terminals.stream('terminal/attach',{agentId,id},{send:f=>frames.push(f),end:()=>{end=true}})
    const dispose=attach()
    await until(()=>frames.some(f=>f.type==='output' && (process.platform!=='win32'||f.data.includes('>'))),'shell prompt')
    dispose.item({type:'resize',cols:100,rows:30,sequence:1})
    const command=info.shell.name==='cmd.exe'?'set /a 7182+3991':process.platform==='win32'?'Write-Output (7182+3991)':'echo $((7182+3991))'
    dispose.item({type:'write',data:command+'\r',sequence:2})
    await until(()=>frames.map(f=>f.data).join('').includes('11173'),'shell answer')
    assert.ok(frames.some(f=>f.type==='ack'&&f.sequence===2))
    dispose()
    attach()
    assert.match(frames.at(-1).screen,/11173/)
    await cmd('rename',{title:'Shell test'})
    assert.equal(rows.at(-1)[0].title,'Shell test')
    await cmd('close')
    assert.equal(end,true)
    assert.equal(rows.at(-1).length,0)
    detach()
  }finally{terminals.dispose()}
})
