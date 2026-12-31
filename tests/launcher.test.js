import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {existsSync,readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {findCli,findCliInfo,root,isInstalled,profileFile,testedVersion,supportedDshVersions} from '../scripts/dsh.js'
import {findDesktop,desktop} from '../scripts/desktop.js'
import {isSupportedNode,requireSupportedNode} from '../scripts/runtime.js'
import {fixture} from './fixture.js'

test('launcher resolves DSH Web and creates only a temporary overlay in a fresh profile',async t=>{
  const fx=await fixture()
  t.after(()=>fx.close())
  const [program,...args]=process.platform==='win32'
    ? [process.env.ComSpec||'cmd.exe','/d','/c','.\\start.cmd','--help']
    : [process.execPath,'scripts/start.js','--help']
  const result=spawnSync(program,args,{cwd:root,env:{...fx.env,DSH_CLI:findCli(),DSH_ICODE_ALLOW_UNSUPPORTED_NODE:'1'},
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
  process.env={...fx.env,DSH_DESKTOP_EXE:exe,DSH_CLI:findCli(),DSH_ICODE_ALLOW_UNSUPPORTED_NODE:'1'}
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

test('DSH engine gate and CLI diagnostics derive from the manifest, not a stale constant', async t=>{
  const fx=await fixture()
  const previous=process.env
  t.after(()=>{process.env=previous;fx.close()})
  const info=findCliInfo()
  assert.ok(['npm','bundled'].includes(info.kind),info.kind)
  assert.equal(info.version,testedVersion)
  assert.ok(supportedDshVersions.includes(info.version))
  assert.match(testedVersion,/^0\.4\.0-rc\.2$/)
  process.env={...fx.env,DSH_CLI:join(fx.dir,'missing-dsh-cli.js')}
  assert.throws(()=>findCliInfo(),/DSH_CLI 路径无效或不存在/)
  const fake=join(fx.dir,'fake','node_modules','@deepseek-ai','dsh')
  mkdirSync(join(fake,'lib'),{recursive:true})
  writeFileSync(join(fake,'lib','bin.js'),'export async function runCli() {}\n')
  writeFileSync(join(fake,'package.json'),JSON.stringify({name:'@deepseek-ai/dsh',version:'0.2.3-alpha.1'}))
  process.env={...fx.env,DSH_CLI:join(fake,'lib','bin.js')}
  assert.throws(()=>findCliInfo(),/0\.2\.3-alpha\.1.*不在 dsh-icode 支持范围/)
  writeFileSync(join(fake,'package.json'),JSON.stringify({name:'@deepseek-ai/dsh',version:'0.4.0-rc.2'}))
  assert.equal(findCliInfo().version,'0.4.0-rc.2')
  assert.equal(isSupportedNode('24.12.0'),false)
  assert.equal(isSupportedNode('24.22.3'),true)
  assert.equal(isSupportedNode('26.13.1'),true)
  assert.equal(isSupportedNode('24.22.2'),false)
  // Product entry refusal is observable on the current unsupported Node.
  if(!isSupportedNode()){
    const refused=spawnSync(process.execPath,['scripts/start.js','--help'],{cwd:root,env:{...fx.env,DSH_CLI:info.path},encoding:'utf8',timeout:30000,windowsHide:true})
    assert.equal(refused.status,1)
    assert.match(refused.stderr,/已拒绝.*不在 dsh-icode 声明的支持范围/)
  }
})
