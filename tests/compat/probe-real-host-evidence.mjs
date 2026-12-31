// t24 real-host evidence probe (manual, supported Node + real DSH Web + Chrome):
//   PATH=<node 24.22.3 dir>:$PATH PLAYWRIGHT_MODULE=<playwright-core> CHROME_PATH=<chrome>
//   node tests/compat/probe-real-host-evidence.mjs
// Uses only temporary fixture directories. It records DSH's own tools/pre-execute,
// guard, tools/execute and tools/result events from the installed Host, plus the
// bridge's attachment/result trace. No DSH installation or user profile is modified.
import assert from 'node:assert/strict'
import {spawn, spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {existsSync, readFileSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {fixture} from '../fixture.js'
import {findCliInfo, root} from '../../scripts/dsh.js'
import {isSupportedNode} from '../../scripts/runtime.js'

assert.ok(isSupportedNode(), 'requires a supported Node (24.22.3+ or 26.13.1+)')
const require = createRequire(import.meta.url)
const playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const fx = await fixture()
const auditFile = join(fx.dir, 'policy-audit.jsonl')
const traceFile = join(fx.dir, 'bridge-trace.jsonl')
fx.env.DSH_ICODE_POLICY_AUDIT = auditFile
fx.env.DSH_ICODE_BRIDGE_TRACE = traceFile
// Opt-in raw evidence only for this isolated temp probe; product/CI never set it.
fx.env.DSH_ICODE_BRIDGE_TRACE_RAW = '1'
const jsonl = file => existsSync(file) ? readFileSync(file, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)) : []
const receipts = () => existsSync(fx.env.DSH_ICODE_RECEIPTS) ? readFileSync(fx.env.DSH_ICODE_RECEIPTS, 'utf8').trim().split(/\r?\n/).filter(Boolean) : []
let child, browser, failed = null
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
  browser = await playwright.chromium.launch({executablePath: process.env.CHROME_PATH, headless: true})
  const page = await browser.newPage({locale: 'zh-CN', viewport: {width: 1380, height: 865}})
  page.setDefaultTimeout(18000)
  const errors = []
  page.on('pageerror', e => errors.push('pageerror:' + e.message))
  await page.goto(url, {waitUntil: 'domcontentloaded'})
  await page.getByText('DSH test', {exact: true}).first().waitFor()
  const submit = async (view, text) => {
    const input = view.locator('[data-composer-input]').first()
    await input.fill(text); await input.press('Enter')
  }
  // Load the DSH registry in the DSH original tab first.
  await submit(page, 'DSH-audit-load')
  await page.getByText('DSH OK', {exact: true}).first().waitFor()
  await page.locator('[data-backend=icode]').first().click()
  const ic = page.frameLocator('#dsh-icode-view')
  await ic.getByText('ic-test', {exact: true}).first().waitFor()
  await submit(ic, 'AUDIT-WARM-392')
  await ic.getByText('iCode OK', {exact: true}).first().waitFor()
  const modelTools = fx.model.calls.at(-1)?.tools?.map(t => t.function.name) || []
  assert.ok(modelTools.includes('dsh_test_echo') && modelTools.includes('dsh_test_media') &&
    modelTools.includes('dsh_test_media_offload') && modelTools.includes('dsh_test_fail'),
    'explicit fixture allow must reach iCode model: ' + JSON.stringify(modelTools.filter(n => n.startsWith('dsh_'))))

  const scenarios = []
  async function scenario(label, trigger, tool, args, decision, expectReceipt) {
    fx.model.actions = [{trigger, name: 'dsh_' + tool, args}]
    const beforeAudit = jsonl(auditFile).length
    const beforeTrace = jsonl(traceFile).length
    const beforeReceipts = receipts().length
    const finished = ic.getByText('TOOL-FINISHED', {exact: true})
    const beforeFinished = await finished.count()
    await submit(ic, trigger)
    const allow = ic.getByRole('button', {name: '允许一次', exact: true})
    await allow.waitFor({timeout: 15000})
    if (decision === 'allow') await allow.click()
    else await ic.getByRole('button', {name: '拒绝', exact: true}).first().click()
    // With fixture actions present, both a returned receipt/error and an
    // iCode refusal are followed by the fixture's final TOOL-FINISHED reply.
    await finished.nth(beforeFinished).waitFor({timeout: 20000})
    await delay(450)
    const audit = jsonl(auditFile).slice(beforeAudit)
    const trace = jsonl(traceFile).slice(beforeTrace)
    const gotReceipts = receipts().slice(beforeReceipts)
    scenarios.push({label, trigger, tool, args, decision, audit: audit.map(e => ({event: e.event, name: e.name, text: e.text, agent: e.agent, isError: e.isError, message: e.message, code: e.code, reason: e.reason})), trace, gotReceipts})
    return {audit, trace, gotReceipts}
  }
  const pick = (audit, event) => audit.filter(e => e.event === event).map(e => e.name)

  const allow = await scenario('iCode approves; DSH pre-execute/guard/execute wrapper/body/result all run once', 'AUDIT-ALLOW-392', 'test_echo', {text: 'ALLOW-392'}, 'allow', true)
  assert.deepEqual(allow.gotReceipts.length, 1)
  assert.match(allow.gotReceipts[0], /^DSH-ALLOW-392-[0-9a-f]{8}$/)
  assert.deepEqual(pick(allow.audit, 'pre-execute'), ['test_echo'])
  assert.deepEqual(pick(allow.audit, 'guard'), ['test_echo'])
  assert.deepEqual(pick(allow.audit, 'execute-wrapper-before'), ['test_echo'])
  assert.deepEqual(pick(allow.audit, 'body'), ['test_echo'])
  assert.deepEqual(pick(allow.audit, 'execute-wrapper-after'), ['test_echo'])
  assert.deepEqual(pick(allow.audit, 'result'), ['test_echo'])
  assert.equal(allow.audit.find(e => e.event === 'pre-execute').agent, null, 'standalone bridge call has no DSH Agent')
  assert.equal(allow.audit.find(e => e.event === 'result').isError, false)
  assert.equal(allow.trace.find(e => e.phase === 'execute-start').name, 'test_echo')
  assert.equal(allow.trace.find(e => e.phase === 'execute-result').isError, false)

  const iCodeDeny = await scenario('iCode rejects before Host: DSH pipeline receives no call', 'AUDIT-IREJECT-392', 'test_echo', {text: 'IREJECT-392'}, 'reject', false)
  assert.equal(iCodeDeny.audit.length, 0, 'iCode rejection must never invoke DSH pipeline: ' + JSON.stringify(iCodeDeny.audit))
  assert.equal(iCodeDeny.trace.length, 0)
  assert.equal(iCodeDeny.gotReceipts.length, 0)

  const hookDeny = await scenario('DSH tools/pre-execute hook returns deny', 'AUDIT-HOOKDENY-392', 'test_echo', {text: 'POLICY_DENY'}, 'allow', false)
  assert.deepEqual(pick(hookDeny.audit, 'pre-execute'), ['test_echo'])
  assert.equal(pick(hookDeny.audit, 'execute-wrapper-before').length, 0)
  assert.equal(pick(hookDeny.audit, 'body').length, 0)
  const hookResult = hookDeny.audit.find(e => e.event === 'result')
  assert.equal(hookResult.isError, true)
  assert.equal(hookResult.code, 'AUDIT_DENY')
  assert.match(hookResult.reason, /hook denied POLICY_DENY/)
  assert.equal(hookDeny.trace.find(e => e.phase === 'execute-result').isError, true)
  assert.equal(hookDeny.trace.find(e => e.phase === 'execute-result').error.code, 'AUDIT_DENY')
  assert.equal(hookDeny.gotReceipts.length, 0)

  const guardDeny = await scenario('DSH monotonic guard denies after pre-execute allows', 'AUDIT-GUARDDENY-392', 'test_echo', {text: 'POLICY_GUARD'}, 'allow', false)
  assert.deepEqual(pick(guardDeny.audit, 'pre-execute'), ['test_echo'])
  assert.deepEqual(pick(guardDeny.audit, 'guard'), ['test_echo'])
  assert.equal(pick(guardDeny.audit, 'execute-wrapper-before').length, 0)
  assert.equal(pick(guardDeny.audit, 'body').length, 0)
  const guardResult = guardDeny.audit.find(e => e.event === 'result')
  assert.equal(guardResult.isError, true)
  assert.equal(guardResult.code, 'AUDIT_GUARD')
  assert.match(guardResult.reason, /guard denied POLICY_GUARD/)
  assert.equal(guardDeny.trace.find(e => e.phase === 'execute-result').error.code, 'AUDIT_GUARD')
  assert.equal(guardDeny.gotReceipts.length, 0)

  const hostAsk = await scenario('DSH each-ask on standalone call: no Agent -> APPROVAL_UNAVAILABLE denial, no body', 'AUDIT-ASK-392', 'test_echo', {text: 'POLICY_ASK'}, 'allow', false)
  assert.deepEqual(pick(hostAsk.audit, 'pre-execute'), ['test_echo'])
  assert.equal(pick(hostAsk.audit, 'guard').length, 0, 'ask denial resolves before guards')
  assert.equal(pick(hostAsk.audit, 'execute-wrapper-before').length, 0)
  assert.equal(pick(hostAsk.audit, 'body').length, 0)
  const askResult = hostAsk.audit.find(e => e.event === 'result')
  assert.equal(askResult.isError, true)
  assert.equal(askResult.code, 'APPROVAL_UNAVAILABLE')
  assert.match(askResult.message, /has no agent to route it through/)
  assert.equal(hostAsk.trace.find(e => e.phase === 'execute-result').error.code, 'APPROVAL_UNAVAILABLE')
  assert.equal(hostAsk.gotReceipts.length, 0)

  const bodyFail = await scenario('real tool body throw -> ToolFailure error message reaches bridge', 'AUDIT-FAIL-392', 'test_fail', {}, 'allow', false)
  assert.deepEqual(pick(bodyFail.audit, 'execute-wrapper-before'), ['test_fail'])
  assert.deepEqual(pick(bodyFail.audit, 'body'), ['test_fail'])
  assert.equal(bodyFail.audit.find(e => e.event === 'result').isError, true)
  assert.equal(bodyFail.trace.find(e => e.phase === 'execute-result').isError, true)
  assert.ok((bodyFail.trace.find(e => e.phase === 'execute-result').content || []).some(p => p.type === 'text'))

  const media = await scenario('real attachments: non-offloaded image readImage + file host path/summary', 'AUDIT-MEDIA-392', 'test_media', {}, 'allow', false)
  assert.equal(media.audit.filter(e => e.event === 'body').length, 1)
  const mediaStart = media.trace.find(e => e.phase === 'execute-start')
  assert.equal(mediaStart.name, 'test_media')
  const mediaResult = media.trace.find(e => e.phase === 'execute-result')
  assert.equal(mediaResult.isError, false)
  const readImage = media.trace.find(e => e.phase === 'attachment' && e.method === 'readImage')
  assert.ok(readImage, 'real attachments readImage must be observed: ' + JSON.stringify(media.trace))
  // DSH validates and may normalize the uploaded one-pixel PNG (observed: image/webp).
  assert.ok(readImage.bytes > 0 && /^image\/(?:png|jpeg|webp|gif)$/.test(readImage.mediaType))
  const fileRoute = media.trace.find(e => e.phase === 'attachment' && (e.method === 'fileHostPath' || e.method === 'readFileStream'))
  assert.ok(fileRoute, 'real file attachment must route through fileHostPath or readFileStream')
  assert.equal(media.trace.filter(e => e.phase === 'attachment' && e.method === 'readImage').length, 1)
  const mediaToolPayload = JSON.stringify(fx.model.calls.at(-1)?.messages?.filter(m => m.role === 'tool').at(-1)?.content)
  assert.match(mediaToolPayload, /sample-card-391/, 'real DSH tool text must reach the iCode model')
  assert.match(mediaToolPayload, /image/, 'readImage bytes must reach the iCode model as an image part')

  const offload = await scenario('real attachments: offloaded image -> imageHostPath summary, not base64', 'AUDIT-OFFLOAD-392', 'test_media_offload', {}, 'allow', false)
  assert.deepEqual(pick(offload.audit, 'body'), ['test_media_offload'])
  const hostAttachments = offload.audit.find(e => e.event === 'host-attachments')
  assert.ok(hostAttachments, 'real DSH attachments readFileStream evidence expected')
  assert.equal(hostAttachments.readFileStreamBytes, 17)
  assert.equal(hostAttachments.fileHostPath, true)
  assert.equal(hostAttachments.imageHostPath, true)
  const offResult = offload.trace.find(e => e.phase === 'execute-result')
  assert.equal(offResult.isError, false)
  assert.ok(!offload.trace.some(e => e.phase === 'attachment' && e.method === 'readImage'), 'offloaded image must not call readImage')
  const imagePath = offload.trace.find(e => e.phase === 'attachment' && e.method === 'imageHostPath')
  assert.ok(imagePath, 'offloaded image must consult imageHostPath')
  assert.ok(offload.trace.some(e => e.phase === 'attachment' && e.method === 'offloaded-summary' && e.type === 'image'), 'offloaded image must produce summary')
  const offloadToolPayload = JSON.stringify(fx.model.calls.at(-1)?.messages?.filter(m => m.role === 'tool').at(-1)?.content)
  assert.match(offloadToolPayload, /offload\.png/, 'offloaded image summary name must reach the iCode model')
  assert.match(offloadToolPayload, /44 bytes/, 'offloaded image summary size must reach the iCode model')
  assert.match(offloadToolPayload, /offload\.txt/, 'file host-path summary must reach the iCode model')

  assert.deepEqual(errors, [], 'no page errors')
  const byEvent = {}
  for (const item of jsonl(auditFile)) byEvent[item.event] = (byEvent[item.event] || 0) + 1
  console.log('REAL_HOST_EVIDENCE_OK ' + JSON.stringify({
    node: process.versions.node, dshCli: info, scenarios: scenarios.length,
    receipts: receipts().length, auditCounts: byEvent,
    attachmentMethods: jsonl(traceFile).filter(e => e.phase === 'attachment').map(e => e.method),
    scenarios: scenarios.map(s => ({label: s.label, auditEvents: s.audit.map(e => e.event), tracePhases: s.trace.map(t => t.phase + (t.method ? ':' + t.method : '')), receipts: s.gotReceipts.length})),
  }))
  writeFileSync(join(fx.dir, 'evidence.json'), JSON.stringify({node: process.versions.node, dshCli: info, scenarios}, null, 2))
} catch (error) {
  failed = error
  console.error('REAL_HOST_EVIDENCE_FAIL', error?.stack || error)
  try { console.error('AUDIT_SNAPSHOT', JSON.stringify(jsonl(auditFile))) } catch {}
  try { console.error('TRACE_SNAPSHOT', JSON.stringify(jsonl(traceFile))) } catch {}
} finally {
  await browser?.close()
  if (child && child.exitCode === null) {
    const exited = once(child, 'exit')
    try { spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {windowsHide: true, stdio: 'ignore'}) } catch {}
    await exited
    await delay(1200)
  }
  fx.close()
}
if (failed) process.exitCode = 1
