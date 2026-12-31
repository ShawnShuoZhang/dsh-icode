import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {existsSync,readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {findCli,root,isInstalled,profileFile} from '../scripts/dsh.js'
import {findDesktop,desktop} from '../scripts/desktop.js'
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

test('Desktop uses only the bundled CLI, respects DSH_HOME and leaves the Web profile alone',async t=>{
  const fx=await fixture()
  const previous=process.env
  t.after(()=>{process.env=previous;fx.close()})
  const win=process.platform==='win32',mac=process.platform==='darwin'
  const dir=join(fx.dir,'桌面 & App !')
  const resources=join(dir,mac?'Resources':'resources')
  const exe=join(dir,mac?'MacOS':'',win?'DeepSeek Harness.exe':'DeepSeek Harness')
  const cli=join(resources,'runtime','cli','bin',win?'dsh.cmd':'dsh')
  process.env={...fx.env,DSH_DESKTOP_EXE:exe,DSH_CLI:findCli()}
  assert.throws(findDesktop,/DSH_DESKTOP_EXE/)
  mkdirSync(join(resources,'runtime','cli','bin'),{recursive:true})
  if(mac)mkdirSync(join(dir,'MacOS'))
  writeFileSync(exe,'')
  writeFileSync(join(resources,'app.asar'),'')
  assert.throws(findDesktop,/DSH_DESKTOP_EXE/)
  writeFileSync(cli,'')
  assert.deepEqual(findDesktop(),{exe,cli})
  const web=profileFile('web')
  mkdirSync(join(fx.env.DSH_HOME,'profiles','web'),{recursive:true})
  const contents=JSON.stringify({dsh:{profile:{bundles:['dsh-icode']}}})
  writeFileSync(web,contents)
  assert.equal(isInstalled(),true)
  assert.equal(isInstalled('desktop'),false)
  await assert.rejects(desktop('install'),/打开一次 Desktop/)
  await desktop('remove')
  assert.equal(existsSync(profileFile('desktop')),false)
  assert.equal(readFileSync(web,'utf8'),contents)
})
