// t42 DSH-OPS-02 real upgrade/remove residue probe (supported Node, Windows
// bundled DSH 0.4.0-rc.2, real installed Desktop CLI). Uses only a throwaway
// DSH_HOME: install a copied plugin from old-directory into desktop profile,
// then run scripts/desktop.js install from this checkout, inspect link/lock/
// patch/native residue, remove, and ensure the second remove is idempotent.
//   node tests/compat/probe-real-profile-upgrade.mjs
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {once} from 'node:events'
import {cpSync,existsSync,mkdirSync,readFileSync,readdirSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join,resolve} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {findCliInfo,root} from '../../scripts/dsh.js'
import {findDesktop} from '../../scripts/desktop.js'
import {isSupportedNode} from '../../scripts/runtime.js'
import {fixture} from '../fixture.js'

assert.ok(isSupportedNode(), 'requires a supported Node (24.22.3+ or 26.13.1+)')
assert.equal(process.platform, 'win32', 'real Desktop profile probe targets Windows x64')
const info = findCliInfo()
assert.equal(info.version, '0.4.0-rc.2', 'real bundled DSH CLI version')
const {exe} = findDesktop()
const {_electron}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE||'playwright')
const sha = file => createHash('sha256').update(readFileSync(file)).digest('hex')
const fx = await fixture()
const base = fx.dir
const home = fx.env.DSH_HOME
const oldPlugin = join(base, 'old-plugin-dir')
const userData = join(base,'userdata')
const env = {...fx.env, DSH_HOME:home, DSH_DESKTOP_EXE:exe, LOCALAPPDATA:join(base,'local')}
delete env.DSH_PROFILE
delete env.DSH_ICODE_PYTHON
for (const name of Object.keys(env)) {
  if (/^(DEEPSEEK|OPENAI|ANTHROPIC|AZURE_|GEMINI|DSH_CLI$|DSH_ICODE_WORKDIR|DSH_TOKEN|DSH_API|ELECTRON_RUN_AS_NODE)/i.test(name)) delete env[name]
}
const profileDir = join(home, 'profiles', 'desktop')
const profileManifest = join(profileDir, 'package.json')
const linkedPath = join(profileDir, 'node_modules', 'dsh-icode')
const nativeFile = join(home, 'native-user-data', 'history.jsonl')
let failed = null
const report = {node:process.versions.node, dshCli:info, desktopExe:exe, phases:{}}
try {
  // Desktop's plugin command requires the real app to initialize its profile
  // once. Launch only this isolated userData/DSH_HOME, then fully quit.
  for (const d of [userData,env.LOCALAPPDATA]) mkdirSync(d,{recursive:true})
  const app = await _electron.launch({executablePath:exe,env,cwd:fx.cwd,args:['--user-data-dir='+userData,'--lang=zh-CN','--disable-gpu'],timeout:35000})
  const init = await app.evaluate(({app})=>{
    if(app.isDefaultProtocolClient('dsh'))app.removeAsDefaultProtocolClient('dsh')
    return app.getPath('userData')
  })
  assert.equal(init,userData,'Desktop first-run must use isolated userData')
  const page = await app.windows().find?.(w=>w.url().startsWith('dsh-app://app/')) ?? await (async()=>{
    for(let i=0;i<60;i++){const w=app.windows().find(w=>w.url().startsWith('dsh-app://app/'));if(w)return w;await delay(150)}return undefined
  })()
  assert.ok(page,'Desktop first-run window must exist')
  await delay(1200)
  const proc=app.process()
  const exited=proc.exitCode===null?once(proc,'exit'):Promise.resolve()
  await app.close()
  await exited
  await delay(500)
  mkdirSync(oldPlugin, {recursive:true})
  mkdirSync(join(home, 'native-user-data'), {recursive:true})
  writeFileSync(nativeFile, '{"native":"do-not-touch"}\n')
  const nativeBefore = sha(nativeFile)
  for (const name of ['package.json','package-lock.json','cordis.patch.yml','icon.svg','README.md','start.cmd','start-desktop.cmd'])
    cpSync(join(root, name), join(oldPlugin, name))
  for (const name of ['src','backend','scripts','locale','node_modules/ws'])
    cpSync(join(root, name), join(oldPlugin, name), {recursive:true})
  // Real bundled CLI initializes an isolated desktop profile from the OLD source directory.
  const quote = value => '"' + String(value).replaceAll('"','""') + '"'
  env.DSH_T42_CLI = info.path
  env.DSH_T42_OLD = oldPlugin
  const command = env.ComSpec || 'cmd.exe'
  const oldRun = spawnSync(command, ['/d','/v:off','/s','/c','""%DSH_T42_CLI%" plugin --profile desktop add "%DSH_T42_OLD%""'], {
    env, encoding:'utf8', windowsHide:true, timeout:90000, windowsVerbatimArguments:true,
  })
  const oldOutput = (oldRun.stdout || '') + '\n' + (oldRun.stderr || '')
  assert.equal(oldRun.status, 0, 'old-directory initial desktop install must succeed: ' + oldOutput.slice(-700))
  assert.ok(existsSync(profileManifest), 'CLI must initialize isolated desktop profile manifest')
  const oldPackage = JSON.parse(readFileSync(profileManifest, 'utf8'))
  assert.ok(oldPackage.dsh.profile.bundles.includes('dsh-icode'), 'old install must enter desktop bundles')
  assert.equal(realpathSync.native(linkedPath), realpathSync.native(oldPlugin), 'initial profile link must point to old directory')
  // Preserve a user patch marker across upgrade/remove/removal idempotence.
  const patchFile = join(profileDir, 'cordis.patch.yml')
  const originalPatch = (existsSync(patchFile) ? readFileSync(patchFile, 'utf8') : '') + '# t42-upgrade-marker\n'
  writeFileSync(patchFile, originalPatch)
  report.phases.old = {status:oldRun.status, bundles:oldPackage.dsh.profile.bundles, dependency:oldPackage.dependencies['dsh-icode'],
    linkedToOld:true, lockFiles:readdirSync(profileDir).filter(n=>/lock/i.test(n))}
  console.log('PROFILE_OLD_LINK_INSTALLED ' + JSON.stringify(report.phases.old))

  // The product install path detects the old link, removes it, then links THIS checkout.
  const upgrade = spawnSync(process.execPath, ['scripts/desktop.js','install'], {env, cwd:root, encoding:'utf8', windowsHide:true, timeout:90000})
  const upgradeOutput = (upgrade.stdout || '') + '\n' + (upgrade.stderr || '')
  assert.equal(upgrade.status, 0, 'desktop install upgrade from old directory failed: ' + upgradeOutput.slice(-900))
  const upgraded = JSON.parse(readFileSync(profileManifest,'utf8'))
  assert.equal(realpathSync.native(linkedPath), realpathSync.native(root), 'new profile link must point to this checkout')
  const dep = String(upgraded.dependencies['dsh-icode'] || '')
  assert.match(dep, /^link:/, 'profile dependency must be a local link')
  const depTarget = resolve(profileDir, dep.replace(/^link:/,''))
  assert.equal(realpathSync.native(depTarget), realpathSync.native(root), 'dependency target must resolve to new directory')
  assert.ok(!realpathSync.native(depTarget).includes('old-plugin-dir'))
  assert.ok(upgraded.dsh.profile.bundles.includes('dsh-icode'), 'bundle remains installed exactly once')
  assert.equal(upgraded.dsh.profile.bundles.filter(x=>x==='dsh-icode').length, 1)
  const lockFiles = readdirSync(profileDir).filter(n=>/lock/i.test(n)).concat(
    existsSync(join(profileDir,'node_modules','.pnpm')) ? readdirSync(join(profileDir,'node_modules','.pnpm')).filter(n=>/lock/i.test(n)).map(n=>'node_modules/.pnpm/'+n) : [])
  for (const rel of lockFiles) {
    const text = readFileSync(join(profileDir, rel), 'utf8')
    assert.ok(!text.includes('old-plugin-dir'), rel + ' must not retain old-directory plugin link')
  }
  assert.equal(readFileSync(patchFile,'utf8'), originalPatch, 'upgrade must preserve user desktop patch marker')
  assert.equal(sha(nativeFile), nativeBefore, 'upgrade must not alter native user data')
  report.phases.upgraded = {status:upgrade.status, output:upgradeOutput.trim().split(/\r?\n/).slice(-4), dependency:dep,
    resolvedTarget:realpathSync.native(depTarget), oldLinkRemoved:true, lockFiles, patchPreserved:true, nativeBytesUnchanged:true}
  console.log('PROFILE_UPGRADE_OK ' + JSON.stringify(report.phases.upgraded))

  const removed = spawnSync(process.execPath, ['scripts/desktop.js','remove'], {env, cwd:root, encoding:'utf8', windowsHide:true, timeout:90000})
  const removeOutput = (removed.stdout || '') + '\n' + (removed.stderr || '')
  assert.equal(removed.status, 0, 'desktop remove failed: ' + removeOutput.slice(-800))
  const after = JSON.parse(readFileSync(profileManifest,'utf8'))
  assert.ok(!after.dsh.profile.bundles.includes('dsh-icode'), 'remove must drop bundle')
  assert.equal(after.dependencies?.['dsh-icode'], undefined, 'remove must drop dependency/link')
  assert.equal(existsSync(linkedPath), false, 'remove must leave no profile node_modules/dsh-icode link')
  for (const rel of lockFiles.filter(f=>existsSync(join(profileDir,f)))) {
    const text = readFileSync(join(profileDir,rel),'utf8')
    assert.ok(!text.includes(oldPlugin) && !text.includes('old-plugin-dir') && !/dsh-icode@/.test(text), rel + ' must not retain removed plugin entry')
  }
  assert.equal(readFileSync(patchFile,'utf8'), originalPatch, 'remove must preserve user desktop patch marker')
  assert.equal(sha(nativeFile), nativeBefore, 'remove must not alter native user data')
  assert.ok(existsSync(oldPlugin) && existsSync(root), 'profile unlink must not delete either plugin source directory')
  const again = spawnSync(process.execPath, ['scripts/desktop.js','remove'], {env, cwd:root, encoding:'utf8', windowsHide:true, timeout:30000})
  assert.equal(again.status, 0, 'second remove must be idempotent: '+((again.stdout||'')+(again.stderr||'')).slice(-500))
  assert.match((again.stdout||'')+(again.stderr||''), /未安装/)
  report.phases.removed = {status:removed.status, bundles:after.dsh.profile.bundles, dependency:after.dependencies?.['dsh-icode'] ?? null,
    profileLinkExists:existsSync(linkedPath), lockFiles, patchPreserved:true, nativeBytesUnchanged:true, oldAndNewSourcesKept:true,
    repeatRemoveStatus:again.status, repeatRemoveMessage:((again.stdout||'')+(again.stderr||'')).trim()}
  console.log('PROFILE_REMOVED_OK ' + JSON.stringify(report.phases.removed))
  console.log('REAL_PROFILE_UPGRADE_OK ' + JSON.stringify(report))
} catch (error) {
  failed = error
  console.error('REAL_PROFILE_UPGRADE_FAIL', error?.stack || error)
  console.error('PARTIAL ' + JSON.stringify(report.phases))
} finally {
  fx.close()
}
if (failed) process.exitCode = 1
