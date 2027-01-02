#!/usr/bin/env node
// Real end-to-end verification of dsh-icode's DSH Host shadow Agent, default-open
// tool catalog, DeclaredToolStep execution, and error-reason passthrough against
// live DSH Web + real Chromium + real iCode-TUI.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {existsSync, readFileSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'
import {REPO_ROOT, SHIM_ROOT} from './setup.mjs'

const targetRoot = process.env.DSH_ICODE_TARGET_ROOT ? resolve(process.env.DSH_ICODE_TARGET_ROOT) : REPO_ROOT
const {fixture, isolatedEnv} = await import(pathToFileURL(join(targetRoot, 'tests', 'fixture.js')).href)
const {findCli} = await import(pathToFileURL(join(targetRoot, 'scripts', 'dsh.js')).href)

const require = createRequire(import.meta.url)
const playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const fx = await fixture()

const auditFile = join(fx.dir, 'policy-audit.jsonl')
let child
let browser

function readAudit() {
  if (!existsSync(auditFile)) return []
  return readFileSync(auditFile, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map(line => JSON.parse(line))
}

try {
  // Remove the fixture's explicit tools.allow row so dsh-icode runs with its
  // real product default (default-open via real DSH Host shadow Agent).
  const original = readFileSync(fx.patch, 'utf8')
  const start = original.indexOf('- id: dsh-icode')
  const end = original.indexOf('- insert:', start)
  assert.ok(start >= 0 && end > start, 'fixture patch shape changed: dsh-icode config row not found')
  writeFileSync(fx.patch, original.slice(0, start) + original.slice(end), 'utf8')

  const launcher = join(process.env.DSH_ICODE_TEST_ROOT || SHIM_ROOT, 'scripts', 'start.js')
  const env = isolatedEnv(fx, {
    DSH_CLI: findCli(),
    DSH_ICODE_WORKDIR: fx.cwd,
    DSH_ICODE_PACKAGE_ROOT: targetRoot,
    DSH_ICODE_POLICY_AUDIT: auditFile,
  })
  child = spawn(process.execPath, [launcher, '--patch', fx.patch, '--no-open', '--port', '0'], {
    env, cwd: fx.cwd, stdio: ['ignore', 'pipe', 'pipe'],
  })

  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('DSH Web did not emit URL within 40s')), 40000)
    let log = ''
    const recv = chunk => {
      log += chunk
      const match = log.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+(?=\s)/)
      if (match) { clearTimeout(timer); resolve(match[0]) }
    }
    child.stdout.on('data', recv)
    child.stderr.on('data', recv)
    child.on('exit', code => { clearTimeout(timer); reject(new Error(`DSH Web exited early (${code}): ${log.slice(-600)}`)) })
  })

  browser = await playwright.chromium.launch({executablePath: process.env.CHROME_PATH, headless: true})
  const page = await browser.newPage({locale: 'zh-CN', viewport: {width: 1380, height: 865}})
  page.setDefaultTimeout(20000)
  const pageErrors = []
  page.on('pageerror', err => pageErrors.push(err.message))

  await page.goto(url, {waitUntil: 'domcontentloaded', timeout: 60000})
  await page.getByText('DSH test', {exact: true}).first().waitFor()

  const submit = async (view, text) => {
    const input = view.locator('[data-composer-input]').first()
    await input.fill(text)
    await input.press('Enter')
  }

  // 1. Exercise DSH native side first
  await submit(page, 'DSH-side-only')
  await page.getByText('DSH OK', {exact: true}).first().waitFor()

  // 2. Switch to iCode and inspect default-open tool policy + catalog
  await page.locator('[data-backend=icode]').first().click()
  const ic = page.frameLocator('#dsh-icode-view')
  await ic.getByText('ic-test', {exact: true}).first().waitFor()

  const req = (method, args = {}) => ic.locator('body').evaluate(
    (_el, [m, a]) => window.dshIcode.request(m, {sessionId: window.dshIcode.panel.current(), ...a}),
    [method, args],
  )

  const before = await req('session/tools')
  assert.equal(before.bridge.enabled, true)
  assert.equal(before.bridge.mode, 'default-open')
  assert.equal(before.bridge.allow, null)
  assert.equal(before.bridge.problem, '')
  assert.ok(before.items.length > 0, 'default-open catalog must expose DSH tools')

  // 3. Plain iCode chat: confirm model receives default-open DSH tools (plugin + host)
  await submit(ic, 'BRIDGE-CHECK-1')
  await ic.getByText('iCode OK', {exact: true}).first().waitFor()
  const runtimeInfo = await req('icode/runtime')
  const modelTools = fx.model.calls.at(-1)?.tools?.map(t => t.function.name) || []
  const dshModelTools = modelTools.filter(name => name.startsWith('dsh_'))
  assert.ok(dshModelTools.includes('dsh_test_echo'), 'fixture plugin tool dsh_test_echo must be visible by default')
  assert.ok(dshModelTools.includes('dsh_test_fail'), 'fixture plugin tool dsh_test_fail must be visible by default')
  assert.ok(runtimeInfo.dsh_tools.length >= 4, `expected host + plugin DSH tools, got ${runtimeInfo.dsh_tools.length}`)

  // 4. Execute dsh_test_echo through iCode -> real shadow Agent -> DeclaredToolStep -> DSH Host
  await submit(ic, 'tool-test')
  const allow = ic.getByRole('button', {name: '允许一次', exact: true})
  await allow.waitFor()
  await allow.click()
  await ic.getByText(/^DSH-demo-[0-9a-f]{8}$/).first().waitFor()

  const auditAfterEcho = readAudit()
  const echoBody = auditAfterEcho.find(e => e.event === 'body' && e.name === 'test_echo')
  assert.ok(echoBody, 'expected real DSH test_echo body execution in audit log')
  assert.ok(typeof echoBody.agent === 'string' && echoBody.agent.length > 0,
    `expected real non-null DSH shadow Agent id in exec.agent, got ${JSON.stringify(echoBody)}`)

  // 5. Execute dsh_test_fail and confirm real error reason is NOT swallowed (be1e900)
  fx.model.actions = [{trigger: 'fail-tool-probe', name: 'dsh_test_fail', args: {}}]
  await submit(ic, 'fail-tool-probe')
  await allow.waitFor()
  await allow.click()
  await ic.getByText('TOOL-FINISHED', {exact: true}).first().waitFor()

  const lastCall = fx.model.calls.at(-1)
  const toolReplyMsg = lastCall?.messages?.findLast(m => m.role === 'tool')
  const toolReplyText = typeof toolReplyMsg?.content === 'string'
    ? toolReplyMsg.content
    : JSON.stringify(toolReplyMsg?.content || '')
  assert.match(toolReplyText, /fixture body failure 392/,
    `expected underlying tool failure reason to surface to iCode, got: ${toolReplyText}`)

  assert.deepEqual(pageErrors, [], `unexpected page errors: ${pageErrors.join('; ')}`)

  console.log('BRIDGE_E2E_OK ' + JSON.stringify({
    mode: before.bridge.mode,
    catalogCount: before.items.length,
    dshModelToolCount: dshModelTools.length,
    sampleTools: dshModelTools.slice(0, 12),
    shadowAgentId: echoBody.agent,
    failurePassthroughVerified: true,
  }))
} finally {
  await browser?.close()
  if (child && child.exitCode === null) {
    const exited = once(child, 'exit')
    child.kill()
    await exited
    await delay(1000)
  }
  fx.close()
}
