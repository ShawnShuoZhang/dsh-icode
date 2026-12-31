// t31 manual real-host approval timeout evidence (supported Node + real DSH Web).
// 1) Real DSH original Agent each-ask with a test-only controlled answerer that
//    declines after 250ms (a short controlled wait replacing DSH's unbounded
//    client prompt) -> Host records APPROVAL_CANCELLED, body never runs.
// 2) Real iCode native approval timeout configured to 1s for a bridged DSH tool
//    -> bridge never invokes Host, zero audit/trace/receipts, worker continues.
// All files/processes stay in a throwaway fixture profile.
//   node tests/compat/probe-real-host-approval-timeout.mjs
import assert from 'node:assert/strict'
import {spawn, spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {existsSync, readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {fixture} from '../fixture.js'
import {isSupportedNode} from '../../scripts/runtime.js'
import {findCliInfo, root} from '../../scripts/dsh.js'

assert.ok(isSupportedNode(), 'requires a supported Node (24.22.3+ or 26.13.1+)')
const require = createRequire(import.meta.url)
const playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const fx = await fixture()
const auditFile = join(fx.dir, 'policy-audit-timeout.jsonl')
const traceFile = join(fx.dir, 'bridge-trace-timeout.jsonl')
fx.env.DSH_ICODE_POLICY_AUDIT = auditFile
fx.env.DSH_ICODE_BRIDGE_TRACE = traceFile
// Opt-in raw evidence only for this isolated temp probe; product/CI never set it.
fx.env.DSH_ICODE_BRIDGE_TRACE_RAW = '1'
fx.env.CHRYS_APPROVAL_TIMEOUT_SECONDS = '1'
fx.env.DSH_ICODE_APPROVAL_ANSWERER = 'timeout:250'
const jsonl = file => existsSync(file) ? readFileSync(file, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)) : []
const receipts = () => existsSync(fx.env.DSH_ICODE_RECEIPTS) ? readFileSync(fx.env.DSH_ICODE_RECEIPTS, 'utf8').trim().split(/\r?\n/).filter(Boolean) : []
const compact = audit => audit.map(e => ({event:e.event, name:e.name, tool:e.tool, text:e.text, agent:e.agent, isError:e.isError, message:e.message, code:e.code, outcome:e.outcome, elapsedMs:e.elapsedMs, why:e.why, mode:e.mode}))
let child, browser, page, failed = null
const report = {node:process.versions.node}
try {
  const info = findCliInfo()
  child = spawn(process.execPath, [root + '/scripts/start.js', '--patch', fx.patch, '--no-open', '--port', '0'], {
    env: {...fx.env, DSH_CLI: info.path}, cwd: fx.cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  })
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('DSH Web did not report its URL in 45s')), 45000)
    let log = ''
    const recv = data => {
      log += data
      const match = log.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+(?=\s)/)
      if (match) { clearTimeout(timer); resolve(match[0]) }
    }
    child.stdout.on('data', recv); child.stderr.on('data', recv)
    child.on('exit', code => { clearTimeout(timer); reject(new Error('DSH Web exited early: ' + code + '\n' + log)) })
  })
  browser = await playwright.chromium.launch({executablePath: process.env.CHROME_PATH, headless:true})
  page = await browser.newPage({locale:'zh-CN', viewport:{width:1380, height:865}})
  page.setDefaultTimeout(18000)
  const pageErrors = []
  page.on('pageerror', e => pageErrors.push(e.message))
  await page.goto(url, {waitUntil:'domcontentloaded'})
  await page.getByText('DSH test', {exact:true}).first().waitFor()
  const submit = async (view, text) => {
    const input = view.locator('[data-composer-input]').first()
    await input.fill(text)
    await input.press('Enter')
  }

  // ---- DSH Host agent-bound each-ask with controlled fixture timeout ----
  fx.model.actions = [{trigger:'T31-DSH-ASK-TIMEOUT', name:'test_echo', args:{text:'POLICY_ASK'}}]
  const beforeA0 = jsonl(auditFile).length, beforeT0 = jsonl(traceFile).length, beforeR0 = receipts().length
  const hostStart = Date.now()
  await submit(page, 'T31-DSH-ASK-TIMEOUT')
  await page.getByText('TOOL-FINISHED', {exact:true}).last().waitFor({timeout:15000})
  await delay(350)
  const hostAudit = jsonl(auditFile).slice(beforeA0), hostTrace = jsonl(traceFile).slice(beforeT0), hostReceipts = receipts().slice(beforeR0)
  const hostRequest = hostAudit.find(e => e.event === 'approval-request')
  const hostAnswer = hostAudit.find(e => e.event === 'approval-answer')
  const hostResult = hostAudit.find(e => e.event === 'result')
  assert.ok(hostRequest && hostAnswer, 'controlled answerer must receive the real Host approval/request: ' + JSON.stringify(hostAudit))
  assert.equal(hostRequest.name, 'approval/request')
  assert.equal(hostRequest.tool, 'test_echo')
  assert.equal(hostRequest.agent !== null, true, 'agent-bound Host each-ask has a real Agent id')
  assert.equal(hostRequest.mode, 'timeout:250')
  assert.equal(hostAnswer.outcome, 'cancelled')
  assert.equal(hostAnswer.why, 'controlled-fixture-timeout')
  assert.ok(hostAnswer.elapsedMs >= 200 && hostAnswer.elapsedMs < 3000, 'controlled timeout should fire near 250ms, got ' + JSON.stringify(hostAnswer))
  assert.equal(hostAudit.filter(e => e.event === 'body').length, 0, 'timed-out DSH each-ask must never execute body')
  assert.equal(hostAudit.filter(e => e.event === 'guard').length, 0)
  assert.equal(hostAudit.filter(e => e.event === 'execute-wrapper-before').length, 0)
  assert.ok(hostResult && hostResult.isError === true, 'timed-out tool must return an error result')
  assert.equal(hostResult.code, 'APPROVAL_CANCELLED')
  assert.match(hostResult.message, /was cancelled/)
  assert.equal(hostReceipts.length, 0)
  assert.equal(hostTrace.length, 0, 'DSH original Agent does not traverse iCode bridge')
  const hostElapsed = Date.now() - hostStart
  report.hostAgentEachAskTimeout = {elapsedMs:hostElapsed, audit:compact(hostAudit), traces:hostTrace, receipts:0}
  console.log('DSH_HOST_EACH_ASK_TIMEOUT_OK ' + JSON.stringify({elapsedMs:hostElapsed, hostRequest:{name:hostRequest.name, tool:hostRequest.tool, agentPresent:true, mode:hostRequest.mode}, hostAnswer:{outcome:hostAnswer.outcome, why:hostAnswer.why, elapsedMs:hostAnswer.elapsedMs}, auditEvents:hostAudit.map(e => e.event), result:{isError:hostResult.isError, code:hostResult.code, message:hostResult.message}, body:0, receipts:0}))

  // ---- iCode native approval timeout on the agentless DSH tool bridge ----
  fx.model.actions = []
  await page.locator('[data-backend=icode]').first().click()
  const ic = page.frameLocator('#dsh-icode-view')
  await ic.getByText('ic-test', {exact:true}).first().waitFor()
  await submit(ic, 'T31-TIMEOUT-WARM')
  await ic.getByText('iCode OK', {exact:true}).first().waitFor()
  fx.model.actions = [{trigger:'T31-ICODE-TIMEOUT-731', name:'dsh_test_echo', args:{text:'TIMEOUT-731'}}]
  const beforeA1 = jsonl(auditFile).length, beforeT1 = jsonl(traceFile).length, beforeR1 = receipts().length, beforeCalls = fx.model.calls.length
  const start = Date.now()
  await submit(ic, 'T31-ICODE-TIMEOUT-731')
  const allow = ic.getByRole('button', {name:'允许一次', exact:true}).first()
  const approvalAppeared = await allow.waitFor({timeout:1800}).then(() => true).catch(() => false)
  const final = ic.getByText('TOOL-FINISHED', {exact:true}).last()
  await final.waitFor({timeout:15000})
  await delay(450)
  const elapsed = Date.now() - start
  const allowStillVisible = await allow.isVisible().catch(() => false)
  const audit = jsonl(auditFile).slice(beforeA1), trace = jsonl(traceFile).slice(beforeT1), gotReceipts = receipts().slice(beforeR1)
  assert.equal(approvalAppeared, true, 'iCode native approval must have been shown before its timeout')
  assert.equal(allowStillVisible, false, 'timed-out approval button must be dismissed')
  assert.ok(elapsed >= 500 && elapsed < 8000, 'short configured timeout should settle promptly, got ' + elapsed + 'ms')
  assert.equal(audit.length, 0, 'iCode timeout before Host approval must never invoke DSH pipeline: ' + JSON.stringify(audit))
  assert.equal(trace.length, 0, 'iCode timeout must never invoke bridge')
  assert.equal(gotReceipts.length, 0, 'timed-out tool must never execute body')
  const toolMsg = JSON.stringify(fx.model.calls.slice(beforeCalls).filter(c => c.messages.some(m => m.role === 'tool')).at(-1)?.messages.filter(m => m.role === 'tool').at(-1)?.content)
  assert.match(toolMsg, /timed out|timeout|超时/i, 'timeout must reach iCode model as an error: ' + toolMsg.slice(0, 300))
  assert.ok(!toolMsg.includes('DSH-TIMEOUT-731'), 'timed-out body must not leave a receipt in model result')
  await delay(1200)
  fx.model.actions = []
  const beforePost = fx.model.calls.length
  await submit(ic, 'T31-POST-TIMEOUT')
  let continued = false
  for (let i = 0; i < 20; i++) {
    await delay(500)
    if (fx.model.calls.slice(beforePost).some(c => c.model === 'ic-test' && JSON.stringify(c.messages).includes('T31-POST-TIMEOUT'))) { continued = true; break }
  }
  assert.ok(continued, 'iCode worker must not hang after approval timeout')
  await ic.getByText('iCode OK', {exact:true}).last().waitFor({timeout:10000})
  report.icodeApprovalTimeout = {elapsedMs:elapsed, approvalAppeared, allowDismissed:!allowStillVisible, audit:compact(audit), traces:trace, receipts:0,
    modelToolMessage:toolMsg.slice(0, 260), workerContinued:true}
  console.log('ICODE_APPROVAL_TIMEOUT_NO_HOST_OK ' + JSON.stringify({elapsedMs:elapsed, approvalAppeared, allowDismissed:!allowStillVisible, audit:0, trace:0, receipts:0, modelSawTimeout:/timed out|timeout|超时/i.test(toolMsg), modelToolMessage:toolMsg.slice(0, 260), workerContinued:true}))
  assert.deepEqual(pageErrors, [], 'real Web timeout probe must have no page errors')
  console.log('REAL_HOST_TIMEOUT_OK ' + JSON.stringify({node:report.node, dshCli:info, hostConfig:{DSH_ICODE_APPROVAL_ANSWERER:'timeout:250'}, icodeConfig:{CHRYS_APPROVAL_TIMEOUT_SECONDS:1}, hostAgentEachAskTimeout:{answerOutcome:hostAnswer.outcome, answerElapsedMs:hostAnswer.elapsedMs, resultCode:hostResult.code, body:0, receipts:0}, icodeApprovalTimeout:{elapsedMs:elapsed, approvalAppeared, allowDismissed:!allowStillVisible, hostAudit:0, bridgeTrace:0, receipts:0, workerContinued:true}, pageErrors:pageErrors.length}))
} catch (error) {
  failed = error
  console.error('REAL_HOST_TIMEOUT_FAIL', error?.stack || error)
  console.error('PARTIAL', JSON.stringify(report))
  if (page) { try { console.error('DOM_DEBUG', JSON.stringify({title:await page.title(), body:(await page.locator('body').innerText()).replace(/\s+/g,' ').slice(-900), buttons:await page.locator('button').allTextContents()})) } catch {} }
  try { console.error('AUDIT_SNAPSHOT', JSON.stringify(compact(jsonl(auditFile)))) } catch {}
  try { console.error('TRACE_SNAPSHOT', JSON.stringify(jsonl(traceFile))) } catch {}
} finally {
  await browser?.close()
  if (child && child.exitCode === null) {
    const exited = once(child, 'exit')
    try { spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {windowsHide:true, stdio:'ignore'}) } catch {}
    await exited
    await delay(1200)
  }
  fx.close()
}
if (failed) process.exitCode = 1
