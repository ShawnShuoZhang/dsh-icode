// t31 manual real-host each-ask / approval semantics evidence.
// Requires supported Node + real DSH Web 0.4.0-rc.2 + real iCode 0.43.0 +
// Playwright-core/Chrome. Uses only a throwaway fixture profile. Records real
// DSH Host policy audit/trace/receipts and verifies the visible bridge guidance.
//   node tests/compat/probe-real-host-eachask.mjs
import assert from 'node:assert/strict'
import {spawn, spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {existsSync, readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {fixture} from '../fixture.js'
import {chooseMore} from '../web-more.js'
import {isSupportedNode} from '../../scripts/runtime.js'
import {findCliInfo, root} from '../../scripts/dsh.js'

assert.ok(isSupportedNode(), 'requires a supported Node (24.22.3+ or 26.13.1+)')
const require = createRequire(import.meta.url)
const playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const fx = await fixture()
const auditFile = join(fx.dir, 'policy-audit-eachask.jsonl')
const traceFile = join(fx.dir, 'bridge-trace-eachask.jsonl')
fx.env.DSH_ICODE_POLICY_AUDIT = auditFile
fx.env.DSH_ICODE_BRIDGE_TRACE = traceFile
// Opt-in raw evidence only for this isolated temp probe; product/CI never set it.
fx.env.DSH_ICODE_BRIDGE_TRACE_RAW = '1'
delete fx.env.CHRYS_APPROVAL_TIMEOUT_SECONDS
const jsonl = file => existsSync(file) ? readFileSync(file, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)) : []
const receipts = () => existsSync(fx.env.DSH_ICODE_RECEIPTS) ? readFileSync(fx.env.DSH_ICODE_RECEIPTS, 'utf8').trim().split(/\r?\n/).filter(Boolean) : []
const pick = (audit, event) => audit.filter(e => e.event === event)
const compactAudit = audit => audit.map(e => ({event:e.event, name:e.name, text:e.text, agent:e.agent, isError:e.isError, message:e.message, code:e.code, reason:e.reason}))
let child, browser, page, failed = null
let serverLog = ''
const report = {node:process.versions.node, scenarios:[]}
try {
  const info = findCliInfo()
  child = spawn(process.execPath, [root + '/scripts/start.js', '--patch', fx.patch, '--no-open', '--port', '0'], {
    env: {...fx.env, DSH_CLI: info.path}, cwd: fx.cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  })
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('DSH Web did not report its URL in 45s')), 45000)
    const recv = data => {
      serverLog += data
      const match = serverLog.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+(?=\s)/)
      if (match) { clearTimeout(timer); resolve(match[0]) }
    }
    child.stdout.on('data', recv); child.stderr.on('data', recv)
    child.on('exit', code => { clearTimeout(timer); reject(new Error('DSH Web exited early: ' + code + '\n' + serverLog)) })
  })
  browser = await playwright.chromium.launch({executablePath: process.env.CHROME_PATH, headless:true})
  page = await browser.newPage({locale:'zh-CN', viewport:{width:1380, height:865}})
  page.setDefaultTimeout(18000)
  const pageErrors = [], consoleWarn = []
  page.on('pageerror', e => pageErrors.push(e.message))
  page.on('console', m => { if (['warning','error'].includes(m.type()) && /\[dsh-icode\]/.test(m.text())) consoleWarn.push(m.text().slice(0, 240)) })
  await page.goto(url, {waitUntil:'domcontentloaded'})
  await page.getByText('DSH test', {exact:true}).first().waitFor()
  const submit = async (view, text) => {
    const input = view.locator('[data-composer-input]').first()
    await input.fill(text)
    await input.press('Enter')
  }
  async function hostTurn({label, trigger, tool, args, decision, source, expectAudit}) {
    fx.model.actions = [{trigger, name:tool, args}]
    const beforeAudit = jsonl(auditFile).length, beforeTrace = jsonl(traceFile).length, beforeReceipts = receipts().length
    const view = source === 'outer-dsh' ? page : page.frameLocator('#dsh-icode-view')
    await submit(view, trigger)
    const allow = view.getByRole('button', {name:'允许一次', exact:true}).first()
    await allow.waitFor({timeout:15000})
    if (decision === 'allow') await allow.click()
    else if (decision === 'reject') await view.getByRole('button', {name:'拒绝', exact:true}).first().click()
    if (decision === 'cancel') {
      const frame = page.frame({url:/dsh-icode-view=1/})
      assert.ok(frame, 'iCode frame exists for cancel')
      const rpc = await frame.evaluate(() => {
        const sessionId = window.dshIcode.panel.current()
        return window.dshIcode.request('session/cancel', {sessionId}).then(value => ({sessionId, value}))
      })
      await allow.waitFor({state:'hidden', timeout:10000})
      await delay(900)
      const cancelState = await frame.evaluate(async () => {
        const sessionId = window.dshIcode.panel.current()
        const monitor = await window.dshIcode.request('session/monitor', {sessionId})
        return {sessionId, apiRunningType:typeof window.dshIcode.running,
          apiRunningKeys:window.dshIcode.running && typeof window.dshIcode.running === 'object' ? [...window.dshIcode.running].slice(0, 3) : null,
          monitorRunning:monitor?.running, monitorKeys:Object.keys(monitor || {}).slice(0, 16)}
      })
      const audit = jsonl(auditFile).slice(beforeAudit), trace = jsonl(traceFile).slice(beforeTrace), gotReceipts = receipts().slice(beforeReceipts)
      const row = {label, source, trigger, decision, rpc, cancelState, audit:compactAudit(audit), trace, gotReceipts}
      report.scenarios.push(row)
      return row
    }
    if (decision === 'allow' || decision === 'reject') {
      const finished = view.getByText('TOOL-FINISHED', {exact:true})
      await finished.last().waitFor({timeout:20000})
    }
    await delay(450)
    const audit = jsonl(auditFile).slice(beforeAudit), trace = jsonl(traceFile).slice(beforeTrace), gotReceipts = receipts().slice(beforeReceipts)
    const row = {label, source, trigger, decision, audit:compactAudit(audit), trace, gotReceipts}
    report.scenarios.push(row)
    return row
  }

  // ---- DSH's own real agent path: each-ask allowed-once and rejected ----
  const agentAllow = await hostTurn({label:'DSH original Agent each-ask approved once', trigger:'T31-DSH-ASK-ALLOW', tool:'test_echo', args:{text:'POLICY_ASK'}, decision:'allow', source:'outer-dsh'})
  assert.equal(agentAllow.gotReceipts.length, 1, 'real DSH each-ask allow-once must execute body exactly once')
  assert.match(agentAllow.gotReceipts[0], /^DSH-POLICY_ASK-[0-9a-f]{8}$/)
  assert.equal(pick(agentAllow.audit, 'body').length, 1)
  assert.equal(pick(agentAllow.audit, 'execute-wrapper-before').length, 1)
  assert.equal(pick(agentAllow.audit, 'execute-wrapper-after').length, 1)
  assert.equal(agentAllow.audit.find(e => e.event === 'pre-execute').agent !== null, true, 'DSH original agent must provide agent context')
  assert.equal(agentAllow.trace.length, 0, 'DSH original agent does not traverse iCode bridge')
  console.log('DSH_AGENT_EACH_ASK_ALLOW_OK ' + JSON.stringify({receipt:agentAllow.gotReceipts[0], auditEvents:agentAllow.audit.map(e => e.event), bodyCount:1, agentNonnull:true}))

  const agentReject = await hostTurn({label:'DSH original Agent each-ask rejected by real UI', trigger:'T31-DSH-ASK-REJECT', tool:'test_echo', args:{text:'POLICY_ASK'}, decision:'reject', source:'outer-dsh'})
  assert.equal(pick(agentReject.audit, 'body').length, 0, 'real DSH UI rejection must not execute tool body')
  assert.equal(agentReject.gotReceipts.length, 0)
  const ar = pick(agentReject.audit, 'result')
  assert.equal(ar.length, 1)
  assert.equal(ar[0].isError, true)
  assert.ok(['APPROVAL_REJECTED', 'APPROVAL_UNAVAILABLE', 'APPROVAL_CANCELLED'].includes(ar[0].code), 'real DSH UI rejection must close with approval error, got ' + JSON.stringify(ar[0]))
  assert.equal(agentReject.trace.length, 0)
  console.log('DSH_AGENT_EACH_ASK_REJECT_OK ' + JSON.stringify({auditEvents:agentReject.audit.map(e => e.event), result:ar[0], receipts:0}))

  // ---- iCode agentless bridge path ----
  await page.locator('[data-backend=icode]').first().click()
  const ic = page.frameLocator('#dsh-icode-view')
  await ic.getByText('ic-test', {exact:true}).first().waitFor()
  await submit(ic, 'T31-ICODE-WARM')
  await ic.getByText('iCode OK', {exact:true}).first().waitFor()
  const modelTools = fx.model.calls.at(-1)?.tools?.map(t => t.function.name) || []
  for (const name of ['dsh_test_echo','dsh_test_media','dsh_test_media_offload','dsh_test_fail']) assert.ok(modelTools.includes(name), name + ' explicit allow must reach iCode model')

  await chooseMore(ic, 'tools')
  const toolsBody = (await ic.locator('body').innerText()).replace(/\s+/g, ' ')
  assert.ok(toolsBody.includes('无 Agent 时不支持 DSH each-ask'), 'visible /tools panel must explain agentless each-ask boundary: ' + toolsBody.slice(-700))
  assert.ok(toolsBody.includes('APPROVAL_UNAVAILABLE'))
  assert.ok(toolsBody.includes('请在 DSH 原标签'))
  assert.ok(toolsBody.includes('DSH 原标签') || toolsBody.includes('DSH 原标签'))
  console.log('DSH_EACH_ASK_UI_NOTE_OK ' + JSON.stringify({visible:/无 Agent 时不支持 DSH each-ask/.test(toolsBody), bridgeSummaryVisible:/APPROVAL_UNAVAILABLE/.test(toolsBody), containsDshOriginalTabGuidance:/请在 DSH 原标签/.test(toolsBody)}))
  await ic.getByRole('button', {name:'返回对话', exact:true}).click()

  const bridgeAllow = await hostTurn({label:'iCode approves; agentless bridge executes DSH tool once', trigger:'T31-BRIDGE-ALLOW', tool:'dsh_test_echo', args:{text:'ALLOW-731'}, decision:'allow', source:'icode'})
  assert.equal(bridgeAllow.gotReceipts.length, 1)
  assert.match(bridgeAllow.gotReceipts[0], /^DSH-ALLOW-731-[0-9a-f]{8}$/)
  assert.deepEqual(pick(bridgeAllow.audit, 'body').map(e => e.name), ['test_echo'])
  assert.deepEqual(pick(bridgeAllow.audit, 'guard').map(e => e.name), ['test_echo'])
  assert.deepEqual(pick(bridgeAllow.audit, 'execute-wrapper-before').map(e => e.name), ['test_echo'])
  assert.deepEqual(pick(bridgeAllow.audit, 'execute-wrapper-after').map(e => e.name), ['test_echo'])
  assert.equal(pick(bridgeAllow.audit, 'body').length, 1)
  assert.equal(bridgeAllow.audit.find(e => e.event === 'pre-execute').agent, null, 'iCode bridge remains agentless')
  assert.equal(bridgeAllow.trace.find(e => e.phase === 'execute-result').isError, false)
  console.log('ICODE_BRIDGE_ALLOW_EXACTLY_ONCE_OK ' + JSON.stringify({receipt:bridgeAllow.gotReceipts[0], auditEvents:bridgeAllow.audit.map(e => e.event), agentless:true}))

  const bridgeReject = await hostTurn({label:'iCode rejects before Host: no DSH pipeline call', trigger:'T31-BRIDGE-REJECT', tool:'dsh_test_echo', args:{text:'REJECT-731'}, decision:'reject', source:'icode'})
  assert.equal(bridgeReject.audit.length, 0, 'iCode pre-Host rejection must yield zero DSH audit')
  assert.equal(bridgeReject.trace.length, 0)
  assert.equal(bridgeReject.gotReceipts.length, 0)
  console.log('ICODE_REJECT_NO_HOST_CALL_OK ' + JSON.stringify({audit:0, trace:0, receipts:0}))

  const bridgeAsk = await hostTurn({label:'DSH each-ask on standalone bridge: agentless APPROVAL_UNAVAILABLE, no body', trigger:'T31-BRIDGE-ASK', tool:'dsh_test_echo', args:{text:'POLICY_ASK'}, decision:'allow', source:'icode'})
  assert.equal(bridgeAsk.gotReceipts.length, 0)
  assert.deepEqual(pick(bridgeAsk.audit, 'body').map(e => e.name), [])
  assert.equal(pick(bridgeAsk.audit, 'execute-wrapper-before').length, 0)
  assert.equal(pick(bridgeAsk.audit, 'guard').length, 0)
  assert.equal(pick(bridgeAsk.audit, 'pre-execute').length, 1)
  const askResult = pick(bridgeAsk.audit, 'result')[0]
  assert.equal(askResult.isError, true)
  assert.equal(askResult.code, 'APPROVAL_UNAVAILABLE')
  assert.match(askResult.message, /has no agent to route it through/)
  const askTrace = bridgeAsk.trace.find(e => e.phase === 'execute-result')
  assert.equal(askTrace.isError, true)
  assert.equal(askTrace.error.code, 'APPROVAL_UNAVAILABLE')
  const askGuidance = bridgeAsk.trace.find(e => e.phase === 'agentless-ask')
  assert.ok(askGuidance, 'real bridge trace must log the agentless-ask diagnostic event: ' + JSON.stringify(bridgeAsk.trace))
  assert.equal(askGuidance.code, 'APPROVAL_UNAVAILABLE')
  assert.match(askGuidance.guidance, /无 Agent 时不支持 DSH each-ask/)
  assert.match(askGuidance.guidance, /APPROVAL_UNAVAILABLE/)
  assert.match(askGuidance.guidance, /工具未执行/)
  assert.match(askGuidance.guidance, /请在 DSH 原标签/)
  assert.match(askGuidance.original, /has no agent to route it through/, 'original DSH denial must be preserved in the trace diagnostic: ' + JSON.stringify(askGuidance))
  const toolMessage = JSON.stringify(fx.model.calls.at(-1)?.messages?.filter(m => m.role === 'tool').at(-1)?.content)
  assert.ok(toolMessage.includes('Error'), 'agentless denied call must reach iCode as an error, not a success: ' + toolMessage.slice(0, 300))
  assert.ok(!toolMessage.includes('DSH-POLICY_ASK'), 'denied body must not produce a receipt in model result')
  // iCode 0.43 converts a failed FunctionTool invocation into its generic
  // "Error: Function failed." model-facing wrapper, so the detailed guidance is
  // surfaced in the visible /tools panel and the Host diagnostic log instead.
  console.log('ICODE_AGENTLESS_EACH_ASK_UNAVAILABLE_OK ' + JSON.stringify({auditEvents:bridgeAsk.audit.map(e => e.event), code:askResult.code, rawMessage:askResult.message, bodyCount:0, receipts:0, modelToolMessage:toolMessage.slice(0, 180), detailedGuidanceSurfaces:['visible /tools panel','DSH_ICODE_BRIDGE_TRACE agentless-ask log']}))

  const cancel = await hostTurn({label:'iCode native approval cancelled before decision: no DSH call, worker continues', trigger:'T31-BRIDGE-CANCEL', tool:'dsh_test_echo', args:{text:'CANCEL-731'}, decision:'cancel', source:'icode'})
  assert.equal(cancel.audit.length, 0, 'iCode cancellation before Host approval must yield zero DSH audit')
  assert.equal(cancel.trace.length, 0)
  assert.equal(cancel.gotReceipts.length, 0)
  assert.match(JSON.stringify(cancel.rpc), /cancel|abor|stop|true|false|outcome|ok/i, 'cancel RPC returns an actual result: ' + JSON.stringify(cancel.rpc))
  fx.model.actions = []
  await delay(1800)
  await submit(ic, 'T31-POST-CANCEL')
  let postSent = false
  for (let i = 0; i < 16; i++) {
    await delay(500)
    if (fx.model.calls.some(c => c.model === 'ic-test' && JSON.stringify(c.messages).includes('T31-POST-CANCEL'))) { postSent = true; break }
  }
  const postCancelState = await page.frame({url:/dsh-icode-view=1/}).evaluate(() => ({composer:(document.querySelector('[data-composer-card]')?.innerText || '').replace(/\s+/g, ' ').slice(0, 260),
    bodyTail:document.body.innerText.replace(/\s+/g, ' ').slice(-360)}))
  cancel.postCancelState = postCancelState
  assert.ok(postSent, 'worker must continue and accept a prompt after cancel; state=' + JSON.stringify({cancelState:cancel.cancelState, postCancelState, lastCallRoles:fx.model.calls.at(-1)?.messages?.map(m => m.role)}))
  await ic.getByText('iCode OK', {exact:true}).last().waitFor({timeout:15000})
  cancel.workerContinued = true
  cancel.postCancelModelCall = true
  console.log('ICODE_APPROVAL_CANCEL_NO_HOST_OK ' + JSON.stringify({audit:0, trace:0, receipts:0, cancelRpc:cancel.rpc, workerContinued:true}))

  await delay(500)
  assert.deepEqual(pageErrors, [], 'real Web probe must have no page errors')
  console.log('REAL_HOST_EACHASK_OK ' + JSON.stringify({node:report.node, dshCli:info, scenarios:report.scenarios.map(s => ({label:s.label, source:s.source, auditEvents:s.audit.map(e => e.event), receipts:s.gotReceipts.length, workerContinued:s.workerContinued})),
    agentBound:{allowedOnce:true, rejected:true}, icodeAgentless:{code:'APPROVAL_UNAVAILABLE', bodyCount:0, uiGuidanceVisible:true, bridgeTraceGuidance:true, modelOnlyGenericFunctionError:true}, pageErrors:pageErrors.length}))
} catch (error) {
  failed = error
  console.error('REAL_HOST_EACHASK_FAIL', error?.stack || error)
  console.error('PARTIAL', JSON.stringify({scenarios:report.scenarios.map(s => ({label:s.label, audit:s.audit.map(e => e.event), result:s.audit.find(e => e.event === 'result'), receipts:s.gotReceipts.length}))}))
  if (page) {
    try { console.error('DOM_DEBUG', JSON.stringify({body:(await page.locator('body').innerText()).replace(/\s+/g,' ').slice(-1200), buttons:await page.locator('button').allTextContents(), calls:fx.model.calls.slice(-3).map(c => ({model:c.model, roles:c.messages.map(m => m.role), tools:(c.tools||[]).length}))})) } catch {}
  }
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
