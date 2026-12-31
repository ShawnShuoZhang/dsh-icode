import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {existsSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {findCli,root} from '../scripts/dsh.js'
import {fixture} from './fixture.js'

test('launcher resolves DSH Web and creates only a temporary overlay in a fresh profile',async t=>{
  const fx=await fixture()
  t.after(()=>fx.close())
  const [program,...args]=process.platform==='win32'
    ? [process.env.ComSpec||'cmd.exe','/d','/c','.\\start.cmd','--help']
    : [process.execPath,'scripts/start.js','--help']
  const result=spawnSync(program,args,{cwd:root,env:{...fx.env,DSH_CLI:findCli()},
    encoding:'utf8',timeout:30000,windowsHide:true,stdio:['ignore','pipe','pipe']})
  assert.ifError(result.error)
  assert.equal(result.status,0,result.stderr)
  assert.match(result.stdout+result.stderr,/--port/)
  const overlay=readFileSync(join(root,'.local','dsh-icode.yml'),'utf8')
  assert.ok(overlay.includes(pathToFileURL(join(root,'src','index.js')).href))
  const manifest=join(fx.env.DSH_HOME,'profiles','web','package.json')
  assert.ok(!existsSync(manifest)||!JSON.parse(readFileSync(manifest,'utf8')).dsh?.profile?.bundles?.includes('dsh-icode'))
})
