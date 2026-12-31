// t24 BASE-02 / BASE-06 / DSH-INT-07 real loader probe (manual, supported Node):
//   PATH=<node 24.22.3 dir>:$PATH node tests/compat/probe-real-engine-gate.mjs
// Creates throwaway plugin copies with different engines.dsh declarations and
// installs them through the real BUNDLED DSH 0.4.0-rc.2 plugin command into a
// throwaway DSH_HOME. The user's DSH_HOME profiles are hashed before/after and
// must stay byte-identical. No installation or user profile is modified.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {findCliInfo, root} from '../../scripts/dsh.js'
import {isSupportedNode} from '../../scripts/runtime.js'

assert.ok(isSupportedNode(), 'requires a supported Node (24.22.3+ or 26.13.1+)')
const info = findCliInfo()
assert.equal(info.version, '0.4.0-rc.2', 'real bundled DSH CLI version')
const sha = file => createHash('sha256').update(readFileSync(file)).digest('hex')
const userHome = process.env.DSH_HOME?.trim() || join(process.env.USERPROFILE || '', '.dsh')
const userFiles = ['profiles/web/package.json', 'profiles/desktop/package.json'].map(rel => join(userHome, rel))
const userBefore = userFiles.map(file => existsSync(file) ? sha(file) : null)
const base = mkdtempSync(join(realpathSync.native(tmpdir()), 't24-engine-gate-'))
const results = []
let failed = null
try {
  const quote = value => '"' + String(value).replaceAll('"', '""') + '"'
  function installVariant(label, enginesDsh) {
    const plugin = join(base, label + '-plugin')
    mkdirSync(plugin, {recursive: true})
    for (const name of ['package.json', 'package-lock.json', 'cordis.patch.yml', 'icon.svg', 'README.md', 'start.cmd', 'start-desktop.cmd']) {
      cpSync(join(root, name), join(plugin, name))
    }
    for (const name of ['src', 'backend', 'scripts', 'locale', 'node_modules/ws']) {
      cpSync(join(root, name), join(plugin, name), {recursive: true})
    }
    const manifest = JSON.parse(readFileSync(join(plugin, 'package.json'), 'utf8'))
    manifest.engines = {...manifest.engines, dsh: enginesDsh}
    writeFileSync(join(plugin, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')
    const home = join(base, label + '-home')
    mkdirSync(home, {recursive: true})
    const env = {...process.env, DSH_HOME: home, DSH_T24_CLI: info.path, DSH_T24_PLUGIN: plugin}
    const args = process.platform === 'win32'
      ? ['/d', '/v:off', '/s', '/c', '""%DSH_T24_CLI%" plugin --profile web add "%DSH_T24_PLUGIN%""']
      : ['plugin', '--profile', 'web', 'add', plugin]
    const command = process.platform === 'win32' ? (env.ComSpec || 'cmd.exe') : info.path
    const run = spawnSync(command, args, {env, encoding: 'utf8', windowsHide: true, timeout: 90000, windowsVerbatimArguments: process.platform === 'win32'})
    const output = (run.stdout || '') + '\n' + (run.stderr || '')
    const profile = join(home, 'profiles', 'web', 'package.json')
    const manifestProfile = existsSync(profile) ? JSON.parse(readFileSync(profile, 'utf8')) : null
    const result = {label, enginesDsh, status: run.status, output: output.trim().split(/\r?\n/).filter(Boolean).slice(-12),
      profileExists: !!manifestProfile,
      bundles: manifestProfile?.dsh?.profile?.bundles || [],
      dependencies: manifestProfile?.dependencies || {},
      installedPluginInProfile: existsSync(join(home, 'profiles', 'web', 'node_modules', 'dsh-icode'))}
    results.push(result)
    return result
  }
  const future = installVariant('future', '99.0.0')
  assert.notEqual(future.status, 0, 'future out-of-range engines.dsh must be rejected')
  const fout = future.output.join('\n')
  assert.match(fout, /installation rejected: Plugin dsh-icode@0\.3\.0 is incompatible with dsh 0\.4\.0-rc\.2/)
  assert.match(fout, /requirements \{"engines\.dsh":"99\.0\.0"\}/)
  assert.match(fout, /nothing was installed/)
  assert.ok(!future.bundles.includes('dsh-icode'), 'rejected future plugin must not enter bundles')
  assert.deepEqual(future.dependencies, {}, 'rejected future plugin must not enter dependencies')
  assert.equal(future.installedPluginInProfile, false)

  const old = installVariant('old', '0.3.0-rc.1')
  assert.notEqual(old.status, 0, 'old undeclared engines.dsh must be rejected by current exact manifest')
  const oout = old.output.join('\n')
  assert.match(oout, /installation rejected: Plugin dsh-icode@0\.3\.0 is incompatible with dsh 0\.4\.0-rc\.2/)
  assert.match(oout, /requirements \{"engines\.dsh":"0\.3\.0-rc\.1"\}/)
  assert.ok(!old.bundles.includes('dsh-icode'))
  assert.deepEqual(old.dependencies, {})

  const compatible = installVariant('compatible', '0.4.0-rc.2')
  assert.equal(compatible.status, 0, 'current compatible engines.dsh must install: ' + compatible.output.join('\n'))
  assert.ok(compatible.bundles.includes('dsh-icode'), 'compatible plugin must enter web bundles')
  assert.match(String(compatible.dependencies['dsh-icode'] || ''), /^link:/, 'compatible local install must be a profile link')
  assert.equal(compatible.installedPluginInProfile, true)

  const userAfter = userFiles.map(file => existsSync(file) ? sha(file) : null)
  assert.deepEqual(userAfter, userBefore, 'real user DSH_HOME profiles must stay byte-identical')
  const summary = {node: process.versions.node, dshCli: info, isolatedRoot: base,
    userProfileHashesBefore: userBefore, userProfileHashesAfter: userAfter,
    results: results.map(r => ({label: r.label, enginesDsh: r.enginesDsh, status: r.status, bundles: r.bundles,
      dependencies: r.dependencies, installedPluginInProfile: r.installedPluginInProfile, outputTail: r.output.slice(-3)}))}
  console.log('REAL_ENGINE_GATE_OK ' + JSON.stringify(summary))
  writeFileSync(join(base, 'engine-gate-evidence.json'), JSON.stringify(summary, null, 2))
  if (!process.env.KEEP_T24_PROBE) rmSync(base, {recursive: true, force: true, maxRetries: 5, retryDelay: 200})
} catch (error) {
  failed = error
  console.error('REAL_ENGINE_GATE_FAIL', error?.stack || error)
  console.error('PARTIAL', JSON.stringify(results))
} finally {
  if (!process.env.KEEP_T24_PROBE && existsSync(base) && failed) rmSync(base, {recursive: true, force: true, maxRetries: 5, retryDelay: 200})
}
if (failed) process.exitCode = 1
