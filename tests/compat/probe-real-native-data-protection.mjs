// t24 DSH-ECO-01 real data-protection probe (manual, supported Node):
//   PATH=<node 24.22.3 dir>:$PATH PLAYWRIGHT_MODULE=<playwright-core> CHROME_PATH=<chrome>
//   node tests/compat/probe-real-native-data-protection.mjs
// Part A: real DSH Web + Chrome + real iCode: byte hashes of the DSH_HOME native
// files must not change when iCode runs; iCode's native data/config bytes must
// not change when the DSH original agent runs. Part B: real Worker process is
// killed and respawned; persisted native history must reopen and continue.
import assert from 'node:assert/strict'
import {spawn, spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {once} from 'node:events'
import {existsSync, readFileSync, readdirSync, statSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join, relative} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {fixture} from '../fixture.js'
import {runtime, until} from '../runtime.js'
import {findCliInfo, root} from '../../scripts/dsh.js'
import {isSupportedNode} from '../../scripts/runtime.js'
import {Worker} from '../../src/worker.js'

assert.ok(isSupportedNode(), 'requires a supported Node (24.22.3+ or 26.13.1+)')
const require = createRequire(import.meta.url)
const playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
function hashTree(dir) {
  const files = {}
  if (!existsSync(dir)) return files
  const walk = current => {
    for (const entry of readdirSync(current, {withFileTypes: true})) {
      const full = join(current, entry.name)
      const top = relative(dir, full).replaceAll('\\', '/')
      // DSH's derived caches/logs are outside its durable native session store;
      // they may legitimately be refreshed by the DSH shell while another tab runs.
      if (current === dir && ['cache', 'logs'].includes(entry.name)) continue
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile()) {
        const rel = relative(dir, full).replaceAll('\\', '/')
        // Session title/cache metadata explicitly designed as derived caches is
        // still hashed; the probe expects no writes at all during the other side.
        try {
          files[rel] = createHash('sha256').update(readFileSync(full)).digest('hex')
        } catch (error) {
          // Windows may deny sharing-mode reads on a live sqlite/WAL handle.
          // Record its state explicitly so the comparison can report it.
          files[rel] = '<unreadable:' + (error?.code || 'error') + '>'
        }
      }
    }
  }
  walk(dir)
  return files
}
const changed = (a, b) => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  return [...keys].filter(key => a[key] !== b[key])
}
let child, browser, failed = null
const evidence = {node: process.versions.node, dshCli: findCliInfo(), parts: {}}
try {
  // ---------- Part A: real Web cross-protection ----------
  const fx = await fixture()
  let meshClosed = false
  try {
    child = spawn(process.execPath, [root + '/scripts/start.js', '--patch', fx.patch, '--no-open', '--port', '0'], {
      env: {...fx.env, DSH_CLI: findCliInfo().path}, cwd: fx.cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    })
    const url = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('DSH Web URL timeout')), 45000)
      let log = ''
      const recv = data => {
        log += data
        const match = log.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+(?=\s)/)
        if (match) { clearTimeout(timer); resolve(match[0]) }
      }
      child.stdout.on('data', recv); child.stderr.on('data', recv)
      child.on('exit', code => { clearTimeout(timer); reject(new Error('DSH Web exited early ' + code + '\n' + log)) })
    })
    browser = await playwright.chromium.launch({executablePath: process.env.CHROME_PATH, headless: true})
    const page = await browser.newPage({locale: 'zh-CN', viewport: {width: 1380, height: 865}})
    page.setDefaultTimeout(18000)
    await page.goto(url, {waitUntil: 'domcontentloaded'})
    await page.getByText('DSH test', {exact: true}).first().waitFor()
    const submit = async (view, text) => {
      const input = view.locator('[data-composer-input]').first()
      await input.fill(text); await input.press('Enter')
    }
    const dshHome = fx.env.DSH_HOME
    const icodeData = fx.env.CHRYS_SESSION_ROOT_DIR
    const icodeConfig = fx.config
    await submit(page, 'DSH-native-protect-392')
    await page.getByText('DSH OK', {exact: true}).first().waitFor()
    await delay(400)
    const dshBaseline = hashTree(dshHome)
    const icodeBefore = {data: hashTree(icodeData), config: hashTree(icodeConfig)}
    assert.ok(Object.keys(dshBaseline).length > 0, 'DSH original session must persist native files under isolated DSH_HOME')
    await page.locator('[data-backend=icode]').first().click()
    const ic = page.frameLocator('#dsh-icode-view')
    await ic.getByText('ic-test', {exact: true}).first().waitFor()
    await submit(ic, 'iCode-native-protect-392')
    await ic.getByText('iCode OK', {exact: true}).first().waitFor()
    await delay(450)
    const dshAfterIcode = hashTree(dshHome)
    const icodeAfterIcode = {data: hashTree(icodeData), config: hashTree(icodeConfig)}
    const dshChangedByIcode = changed(dshBaseline, dshAfterIcode)
    assert.deepEqual(dshChangedByIcode, [], 'iCode activity must not change any DSH native file byte: ' + dshChangedByIcode.join(','))
    assert.ok(Object.keys(icodeAfterIcode.data).length > 0, 'iCode native session must persist in its own store')
    const icodeFiles = Object.keys(icodeAfterIcode.data)
    assert.ok(icodeFiles.some(f => /session|chats|json/i.test(f)), 'iCode native store files expected: ' + icodeFiles.join(','))
    // DSH original tab runs another turn; iCode native data/config must stay byte-identical.
    // iCode tab first sends one more turn to make its own write observable, then return to DSH.
    await submit(ic, 'iCode-native-protect-392b')
    await ic.getByText('iCode OK', {exact: true}).nth(1).waitFor()
    await delay(450)
    const icodeStable = {data: hashTree(icodeData), config: hashTree(icodeConfig)}
    await ic.locator('[data-backend=dsh]').first().click()
    await submit(page, 'DSH-native-protect-392b')
    await page.getByText('DSH OK', {exact: true}).nth(1).waitFor()
    await delay(450)
    const dshAfterDsh = hashTree(dshHome)
    const icodeAfterDsh = {data: hashTree(icodeData), config: hashTree(icodeConfig)}
    const dshChangedByDsh = changed(dshAfterIcode, dshAfterDsh)
    assert.ok(dshChangedByDsh.length > 0, 'DSH original turn must change DSH native files (hash sensitivity)')
    assert.deepEqual(changed(icodeStable.data, icodeAfterDsh.data), [], 'DSH original turn must not change iCode native store')
    assert.deepEqual(changed(icodeStable.config, icodeAfterDsh.config), [], 'DSH original turn must not change iCode native config')
    evidence.parts.crossProtection = {
      dshHomeFiles: Object.keys(dshBaseline).length,
      icodeNativeFiles: Object.keys(icodeStable.data).length,
      dshChangedByICode: dshChangedByIcode,
      dshChangedByDsh: dshChangedByDsh,
      icodeChangedByDsh: changed(icodeStable.data, icodeAfterDsh.data),
      icodeConfigChangedByDsh: changed(icodeStable.config, icodeAfterDsh.config),
    }
    console.log('REAL_NATIVE_CROSS_PROTECTION_OK ' + JSON.stringify(evidence.parts.crossProtection))
  } finally {
    await browser?.close(); browser = null
    if (child && child.exitCode === null) {
      const exited = once(child, 'exit')
      try { spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {windowsHide: true, stdio: 'ignore'}) } catch {}
      await exited
      await delay(1200)
    }
    fx.close()
  }

  // ---------- Part B: real Worker killed and respawned ----------
  const rt = await runtime()
  try {
    const {sessionId} = await rt.call('session/create', {cwd: rt.fx.cwd})
    const reply = await rt.chat(sessionId, 'NATIVE-KILL-392')
    assert.match(reply || '', /iCode OK/)
    const dataDir = rt.fx.env.CHRYS_SESSION_ROOT_DIR
    const before = hashTree(dataDir)
    assert.ok(Object.keys(before).length > 0, 'iCode native data files exist before kill')
    const pid = rt.worker.child?.pid
    assert.ok(pid, 'real worker child pid observable')
    process.kill(pid)
    await until(() => rt.worker.child === undefined, 'worker child exit observed', 15000)
    console.log('NATIVE_WORKER_KILLED ' + JSON.stringify({pid}))
    assert.notEqual(rt.worker.closed, true, 'worker wrapper must remain reusable after child exit')
    // A fresh subscription and call must respawn a new worker against the same native store.
    rt.frames.length = 0
    const dispose = rt.worker.open('$events', {}, {send:f => rt.frames.push(f), fail:err => rt.frames.push({error:err}), end(){}})
    await until(() => rt.frames.some(f => f.type === 'ready'), 'respawned worker ready', 25000)
    const newPid = rt.worker.child?.pid
    assert.ok(newPid && newPid !== pid, 'worker respawn produced a new process pid')
    const chats = await rt.call('icode/chats')
    console.log('NATIVE_WORKER_CHATS ' + JSON.stringify({count: chats.length, ids: chats.map(c => c.id).slice(0, 4)}))
    const row = chats.find(c => c.id === sessionId)
    assert.ok(row && row.turns >= 1, 'native session persisted across worker crash: ' + JSON.stringify(row))
    const afterReply = await rt.chat(sessionId, 'NATIVE-KILL-392-after')
    assert.match(afterReply || '', /iCode OK/)
    dispose?.()
    const after = hashTree(dataDir)
    evidence.parts.workerRecovery = {
      killedPid: pid, respawnedPid: newPid, sessionId, persistedTurns: row.turns,
      nativeFilesBefore: Object.keys(before).length, nativeFilesAfter: Object.keys(after).length,
      continuedAfterRestart: true,
    }
    console.log('REAL_NATIVE_WORKER_RECOVERY_OK ' + JSON.stringify(evidence.parts.workerRecovery))
  } finally {
    try { await rt.worker.close() } catch {}
    await delay(900)
    try { rt.fx.close() } catch (error) { console.error('NATIVE_PROBE_CLEANUP_WARN', error?.message || error) }
  }
  console.log('REAL_NATIVE_DATA_PROTECTION_OK ' + JSON.stringify(evidence))
} catch (error) {
  failed = error
  console.error('REAL_NATIVE_DATA_PROTECTION_FAIL', error?.stack || error)
} finally {
  await browser?.close().catch(() => {})
  child = null
}
if (failed) process.exitCode = 1
