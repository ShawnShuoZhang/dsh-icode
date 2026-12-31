// Round-3 real-host evidence probe (manual, not part of npm test):
// starts the real bundled DSH + Chrome + iCode with the fixture's dsh-icode
// explicit tool allow removed, then checks the REAL default /tools catalog,
// bridge status and model-visible tool list. Requires the supported Node
// (^24.22.3 || >=26.13.1), installed real DSH CLI and Playwright/Chrome.
//   PATH=<supported node dir>:$PATH \
//   PLAYWRIGHT_MODULE=<playwright-core> CHROME_PATH=<chrome> \
//   node tests/compat/probe-real-default-tools.mjs
import assert from 'node:assert/strict'
import {spawn, spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {readFileSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {setTimeout as delay} from 'node:timers/promises'
import {fixture} from '../fixture.js'
import {findCli, root} from '../../scripts/dsh.js'

const require = createRequire(import.meta.url)
const playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const fx = await fixture()
let child
let browser
let failed = null
try {
  // tests/fixture.js sets tools.allow:[test_echo,test_media] to exercise the
  // explicit-allow path. Remove that whole plugin config row so iCode runs
  // with its real product default (no allow list).
  const original = readFileSync(fx.patch, 'utf8')
  const start = original.indexOf('- id: dsh-icode')
  const end = original.indexOf('- insert:', start)
  assert.ok(start >= 0 && end > start, 'fixture patch shape changed: dsh-icode config row not found')
  const stripped = original.slice(0, start) + original.slice(end)
  writeFileSync(fx.patch, stripped)
  child = spawn(process.execPath, [root + '/scripts/start.js', '--patch', fx.patch, '--no-open', '--port', '0'], {
    env: {...fx.env, DSH_CLI: findCli()}, cwd: fx.cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  })
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('DSH Web did not report its URL in 40s')), 40000)
    let log = ''
    const recv = data => {
      log += data
      const match = log.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+(?=\s)/)
      if (match) { clearTimeout(timer); resolve(match[0]) }
    }
    child.stdout.on('data', recv)
    child.stderr.on('data', recv)
    child.on('exit', code => { clearTimeout(timer); reject(new Error('DSH Web exited early: ' + code)) })
  })
  browser = await playwright.chromium.launch({executablePath: process.env.CHROME_PATH, headless: true})
  const page = await browser.newPage({locale: 'zh-CN', viewport: {width: 1380, height: 865}})
  page.setDefaultTimeout(18000)
  await page.goto(url, {waitUntil: 'domcontentloaded'})
  await page.getByText('DSH test', {exact: true}).first().waitFor()
  const submit = async (view, text) => {
    const input = view.locator('[data-composer-input]').first()
    await input.fill(text)
    await input.press('Enter')
  }
  // DSH original agent first, so its registry is loaded before iCode asks.
  await submit(page, 'DSH-side-only')
  await page.getByText('DSH OK', {exact: true}).first().waitFor()
  await page.locator('[data-backend=icode]').first().click()
  const ic = page.frameLocator('#dsh-icode-view')
  await ic.getByText('ic-test', {exact: true}).first().waitFor()
  const policy = () => ic.locator('body').evaluate(() => window.dshIcode.request('session/tools', {sessionId: window.dshIcode.panel.current()}))
  const before = await policy()
  await submit(ic, 'TEST-917')
  await ic.getByText('iCode OK', {exact: true}).first().waitFor()
  const after = await policy()
  const runtime = await ic.locator('body').evaluate(() => window.dshIcode.request('icode/runtime', {sessionId: window.dshIcode.panel.current()}))
  const modelTools = fx.model.calls.at(-1)?.tools?.map(t => t.function.name) || []

  for (const snapshot of [before, after]) {
    assert.deepEqual(snapshot.items, [], 'default /tools must expose no DSH tool in this real registry')
    assert.equal(snapshot.bridge.enabled, true)
    assert.equal(snapshot.bridge.mode, 'independent-metadata')
    assert.equal(snapshot.bridge.allow, null)
    assert.equal(snapshot.bridge.problem, '')
    assert.match(snapshot.bridge.summary, /team_task_\*/)
  }
  assert.deepEqual(runtime.dsh_tools, [])
  assert.deepEqual(runtime.bridge, after.bridge)
  assert.ok(!modelTools.some(name => name.startsWith('dsh_')), 'no DSH bridge tool may reach the iCode model by default')
  for (const leaked of ['dsh_team_task_create', 'dsh_team_task_list', 'dsh_team_task_get', 'dsh_team_task_update']) {
    assert.ok(!modelTools.includes(leaked), leaked + ' must not leak by default')
  }
  console.log('REAL_DEFAULT_TOOLS_OK ' + JSON.stringify({
    node: process.versions.node, items: after.items, mode: after.bridge.mode, allow: after.bridge.allow,
    runtimeDshTools: runtime.dsh_tools, modelDshTools: modelTools.filter(name => name.startsWith('dsh_')),
  }))
} catch (error) {
  failed = error
  console.error('REAL_DEFAULT_TOOLS_FAIL', error?.stack || error)
} finally {
  await browser?.close()
  if (child && child.exitCode === null) {
    const exited = once(child, 'exit')
    try { spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {windowsHide: true, stdio: 'ignore'}) } catch {}
    await exited
    await delay(1500)
  }
  fx.close()
}
if (failed) process.exitCode = 1
