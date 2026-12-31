// Independent real-host probe for DSH_ICODE_SAFE_MODE=1 (Wave 2B
// DSH-OPS-09): real bundled DSH Web + real Chrome + installed iCode 0.43,
// with a fixture tools.allow configured. In safe mode that explicit allow must
// not leak tools; native iCode chat and DSH's original tab must still work.
// Manual probe, requires supported Node + real DSH CLI/Chrome/Playwright:
//   PATH=<supported node>:$PATH PLAYWRIGHT_MODULE=... CHROME_PATH=... node tests/compat/probe-real-safe-mode.mjs
import assert from 'node:assert/strict'
import {spawn, spawnSync} from 'node:child_process'
import {once} from 'node:events'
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
  child = spawn(process.execPath, [root + '/scripts/start.js', '--patch', fx.patch, '--no-open', '--port', '0'], {
    env: {...fx.env, DSH_CLI: findCli(), DSH_ICODE_SAFE_MODE: '1'}, cwd: fx.cwd,
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  })
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('DSH Web did not report URL in 40s')), 40000)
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
  const pageErrors = []
  page.on('pageerror', error => pageErrors.push(String(error)))
  await page.goto(url, {waitUntil: 'domcontentloaded'})
  await page.getByText('DSH test', {exact: true}).first().waitFor()
  const submit = async (view, text) => {
    const input = view.locator('[data-composer-input]').first()
    await input.fill(text)
    await input.press('Enter')
  }
  // Outer DSH's own agent works with safe mode enabled.
  await submit(page, 'DSH-safe-mode-original')
  await page.getByText('DSH OK', {exact: true}).first().waitFor()
  await page.locator('[data-backend=icode]').first().click()
  const ic = page.frameLocator('#dsh-icode-view')
  await ic.getByText('ic-test', {exact: true}).first().waitFor()
  const body = ic.locator('body')
  const diag = await body.evaluate(() => window.dshIcode.integration())
  const safe = diag.filter(item => item.feature === 'safeMode')
  assert.equal(safe.length, 1, JSON.stringify(diag))
  assert.match(safe[0].message, /安全模式已启用/)
  assert.match(safe[0].message, /DSH 工具共享、面板终端与 Desktop 快捷键转发已关闭/)
  assert.match(safe[0].message, /iCode 原生对话、双后端切换与 DSH 原标签仍可用/)
  const policy = await body.evaluate(() => window.dshIcode.request('session/tools', {sessionId: window.dshIcode.panel.current()}))
  assert.deepEqual(policy.items, [])
  assert.equal(policy.bridge.enabled, false)
  const bridgeProblem = policy.bridge.problem
  assert.match(policy.bridge.summary, /DSH 工具桥已关闭/)
  const runtime = await body.evaluate(() => window.dshIcode.request('icode/runtime', {sessionId: window.dshIcode.panel.current()}))
  assert.deepEqual(runtime.dsh_tools, [])
  const terminal = await body.evaluate(async () => {
    try {
      await window.dshIcode.request('terminal/environment', {sessionId: window.dshIcode.panel.current()})
      return {ok: true}
    } catch (error) { return {ok: false, message: error.message, code: error.code} }
  })
  assert.equal(terminal.ok, false, JSON.stringify(terminal))
  assert.match(terminal.message, /安全模式已启用.*DSH 终端依赖已关闭.*DSH 原标签.*iCode 原生对话与双后端切换仍可用/)
  // iCode native conversation is still fully functional despite the allow list.
  await submit(ic, 'safe-mode-native-chat')
  await ic.getByText('iCode OK', {exact: true}).first().waitFor()
  const modelTools = fx.model.calls.at(-1)?.tools?.map(t => t.function.name) || []
  assert.equal(modelTools.filter(name => name.startsWith('dsh_')).length, 0, JSON.stringify(modelTools))
  assert.equal(pageErrors.length, 0, JSON.stringify(pageErrors))
  console.log('REAL_SAFE_MODE_OBSERVED ' + JSON.stringify({
    safeDiagnostic: safe[0].message, bridgeEnabled: policy.bridge.enabled, bridgeMode: policy.bridge.mode,
    bridgeProblem, bridgeSummary: policy.bridge.summary, items: policy.items.length,
    runtimeTools: runtime.dsh_tools.length, terminalRefusal: terminal.message,
    nativeChatReached: true, outerDshReached: true, pageErrors,
  }))
  // Preserve the real safe-mode reason in the bridge diagnostic too. The
  // boot integration notice is present, but catalog() currently clears it.
  assert.match(bridgeProblem, /安全模式已启用/, 'safe-mode reason was lost from session/tools bridge.problem after catalog reset')
  console.log('REAL_SAFE_MODE_OK ' + JSON.stringify({
    node: process.versions.node, dshVersion: '0.4.0-rc.2', safeDiagnostic: safe[0].message,
    bridgeEnabled: policy.bridge.enabled, bridgeMode: policy.bridge.mode, bridgeSummary: policy.bridge.summary,
    bridgeProblem, items: policy.items.length, runtimeTools: runtime.dsh_tools.length,
    terminalRefusal: terminal.message, nativeChatReached: true, modelDshTools: modelTools.filter(n => n.startsWith('dsh_')),
    outerDshReached: true, pageErrors,
  }))
} catch (error) {
  failed = error
  console.error('REAL_SAFE_MODE_FAIL', error?.stack || error)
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
