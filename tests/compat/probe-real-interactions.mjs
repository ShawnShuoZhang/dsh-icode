// Reproducible real-UI audit for DSH-INT-34 (Round 5, t32).
// Pinned evidence environment: supported Node ^24.22.3 || >=26.13.1, installed
// real DSH Web 0.4.0-rc.2 + real iCode 0.43.0, Playwright-core + Chrome. It only
// uses tests/fixture.js temp profile; the experimental connectors UI bundle is
// enabled by writing that temp profile's package.json before DSH starts. The
// real user's profile, DSH installation and iCode installation are untouched.
//
// Usage (future DSH upgrades rerun the same command):
//   node tests/compat/probe-real-interactions.mjs
// Optional: append the audit JSON to a non-secret evidence file with
//   DSH_ICODE_INTERACTION_OUT=<path> (never needed for the assertions).
//
// Default exit is strict: any real shell operation that reaches the iCode
// worker and errors (or is silently faked as success) makes the audit exit 1.
// CONNECTORS evidence: the connectors UI is an opt-in experimental DSH bundle;
// official connector and custom MCP actions are exercised in that isolated
// profile. OS file-explorer reveal and raw model API-key submission are not
// automated (documented in docs/compat/DSH-INTERACTION-RPC-EVIDENCE.md).
import assert from 'node:assert/strict'
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {spawn, spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {createRequire} from 'node:module'
import {setTimeout as delay} from 'node:timers/promises'
import {fixture} from '../fixture.js'
import {findCli, root} from '../../scripts/dsh.js'
import '../../src/transport-contract.js'

const require = createRequire(import.meta.url)
const playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const fx = await fixture()
let child, browser
let failed = null
const DSH_VERSION = '0.4.0-rc.2'
const DSH_PACKAGE = '@deepseek-ai/dsh-client-ui-connectors'
const transportContract = globalThis.__DSH_ICODE_TRANSPORT_CONTRACT__
const NATIVE_SHARED = new Set(transportContract.nativeShared)
const WORKER_ALLOWED = new Set(transportContract.workerRpc)
const NATIVE_CONDITIONAL = new Map(transportContract.nativeConditional.map(rule => [rule.path, new Set(rule.namespaces)]))
const expectedRoute = attempt => NATIVE_SHARED.has(attempt.path) || NATIVE_CONDITIONAL.get(attempt.path)?.has(attempt.ns) ? 'native'
  : WORKER_ALLOWED.has(attempt.path) ? 'worker' : 'denied'
const audit = {contract: transportContract.schema, contractRevision: transportContract.revision, dshVersion: transportContract.dshVersion, iCodeVersion: '0.43.0', node: process.versions.node,
  baseline: null, cases: [], violations: [], stats: {attempts: 0, nativeSuccess: 0, deniedExplicit: 0, workerSuccess: 0, workerError: 0, nativeError: 0, unknown: 0, wsItems: 0, wsDisabledExplicit: 0, wsWorkerError: 0, wsOtherError: 0}}

// The temp profile is isolated under %TEMP%/dsh-icode-test-*; adding this
// experimental bundle mirrors the documented DSH profile opt-in for evidence.
const profileDir = join(fx.env.DSH_HOME, 'profiles', 'web')
mkdirSync(profileDir, {recursive: true})
writeFileSync(join(profileDir, 'package.json'), JSON.stringify({name: 'dsh-profile-web', private: true, dependencies: {},
  dsh: {profile: {bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', DSH_PACKAGE]}}}, null, 2) + '\n')

function openFixturePage(page) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('DSH startup timeout')), 40000)
    let log = ''
    page.stdout.on('data', d => { log += d; const m = log.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+(?=\s)/); if (m) { clearTimeout(timer); resolve(m[0]) } })
    page.stderr.on('data', d => { log += d; const m = log.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+(?=\s)/); if (m) { clearTimeout(timer); resolve(m[0]) } })
    page.on('exit', code => { clearTimeout(timer); reject(new Error('DSH exited ' + code)) })
  })
}

const pickerDir = join(fx.dir, 'extra-folder')
mkdirSync(pickerDir, {recursive: true})

async function openAuditPage(url) {
  const page = await context.newPage()
  page.setDefaultTimeout(10000)
  const pageErrors = [], consoleErrors = []
  page.on('pageerror', e => pageErrors.push(e.message.slice(0, 200)))
  page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)) })
  const cdp = await context.newCDPSession(page)
  await cdp.send('Network.enable')
  const wsEvents = [], wsMap = new Map(), net = []
  cdp.on('Network.webSocketCreated', e => wsMap.set(e.requestId, e.url))
  cdp.on('Network.webSocketFrameSent', e => { if (!wsMap.get(e.requestId)?.includes('/icode/')) return; let d = null; try { d = JSON.parse(e.response.payloadData) } catch {}; wsEvents.push({kind: 'sent', type: d?.type, streamId: d?.streamId, endpoint: d?.endpoint}) })
  cdp.on('Network.webSocketFrameReceived', e => { if (!wsMap.get(e.requestId)?.includes('/icode/')) return; let d = null; try { d = JSON.parse(e.response.payloadData) } catch {}; if (['item', 'error', 'end'].includes(d?.type)) wsEvents.push({kind: 'recv', type: d.type, streamId: d.streamId, error: d.error?.message?.slice(0, 180), code: d.error?.code, details: d.error?.details ?? null}) })
  page.on('request', r => {
    let frame = ''
    try { frame = r.frame()?.url() || '' } catch {}
    if (!frame.includes('dsh-icode-view=1')) return
    let rpc = null
    try { rpc = JSON.parse(r.postData() || 'null')?.method || null } catch {}
    net.push({path: new URL(r.url()).pathname, rpc})
  })
  await page.goto(url, {waitUntil: 'domcontentloaded'})
  await page.getByText('DSH test', {exact: true}).first().waitFor()
  await page.locator('[data-backend=icode]').first().click()
  const ic = page.frameLocator('#dsh-icode-view')
  await ic.getByText('ic-test', {exact: true}).first().waitFor()
  const frame = () => page.frames().find(f => f.url().includes('dsh-icode-view=1'))
  // Wait until the startup transport attempts stop arriving, rather than a
  // fixed sleep: first (default profile) page must reproduce all 41 attempts.
  let lastCount = -1, stable = 0
  for (let i = 0; i < 60 && stable < 5; i++) {
    await delay(120)
    const n = await frame().evaluate(() => window.__T25_TRANSPORT_LOG__?.length || 0).catch(() => -1)
    if (n === lastCount) stable++; else { stable = 0; lastCount = n }
  }
  return {page, ic, frame, pageErrors, consoleErrors, net, wsEvents, wsMap, cutLog: 0, cutNet: 0, cutWs: 0, observations: [], snapshots: {}}
}

function readState(ctx) {
  return ctx.frame().evaluate(() => {
    const vis = el => { const s = getComputedStyle(el), b = el.getBoundingClientRect(); return s.display !== 'none' && s.visibility !== 'hidden' && b.width > 0 && b.height > 0 }
    const text = el => (el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ')
    return {text: text(document.body).slice(0, 2200),
      headings: [...document.querySelectorAll('h1,h2,h3,h4,[role=heading]')].filter(vis).map(text).slice(0, 20),
      dialogs: [...document.querySelectorAll('[role=dialog],[role=alertdialog],[role=alert],[role=menu]')].filter(vis).map(el => [el.getAttribute('role'), text(el).slice(0, 520)]),
      selected: [...document.querySelectorAll('.Iwzhua_selected,[aria-selected=true]')].filter(vis).map(text).slice(0, 12),
      buttons: [...document.querySelectorAll('button,[role=button],[role=switch],[role=tab],[role=menuitem]')].filter(vis).map(el => el.getAttribute('aria-label') || text(el)).filter(Boolean).slice(0, 80)}
  })
}

function classify(ctx) {
  const rawLog = ctx.lastLog || []
  // TLOG is read synchronously from the iframe each time.
  const log = rawLog
  return log
}
async function readNew(ctx) {
  const r = await ctx.frame().evaluate(c => ({log: (window.__T25_TRANSPORT_LOG__ || []).slice(c)}), ctx.cutLog).catch(() => ({log: []}))
  ctx.cutLog += r.log.length
  const netNew = ctx.net.slice(ctx.cutNet); ctx.cutNet = ctx.net.length
  const wsNew = ctx.wsEvents.slice(ctx.cutWs); ctx.cutWs = ctx.wsEvents.length
  return {log: r.log, net: netNew, ws: wsNew}
}
function summarizeObservation(label, raw, ctx) {
  const obs = {label, attempts: [], wsItems: 0, wsErrors: [], wsOpens: [], silentFakeSuccess: []}
  const net = raw.net.filter(r => r.path === '/icode/rpc' || r.path.startsWith('/api/'))
  for (const a of raw.log) {
    const path = a.input.replace(/^api\//, '')
    let destination = 'none'
    if (net.some(r => r.path === '/api/' + path) || net.some(r => r.path === '/api/' + a.input)) destination = 'native'
    else if (net.some(r => r.path === '/icode/rpc' && r.rpc === path)) destination = 'worker'
    a.path = path
    const expected = expectedRoute(a)
    let kind
    if (expected === 'native' && destination === 'native' && a.rpcOk === true) kind = 'native-success'
    else if (expected === 'worker' && destination === 'worker' && a.rpcOk === true) kind = 'worker-success'
    else if (expected === 'denied' && destination === 'none' && a.rpcOk === false && a.code === 'gateway/invocation-unavailable' && a.details?.endpoint === path && /^请在 DSH 标签使用/.test(a.error || '')) kind = 'denied-explicit'
    else if (expected === 'denied' && destination === 'worker' && a.rpcOk === true) kind = 'silent-fake-success'
    else if (destination === 'worker') kind = 'worker-error'
    else if (destination === 'native') kind = 'native-error'
    else kind = 'unknown-error'
    const entry = {input: a.input, path, expected, destination, kind, status: a.status, rpcOk: a.rpcOk, code: a.code, error: a.error, details: a.details ?? null, valueBrief: a.valueBrief}
    obs.attempts.push(entry)
    audit.stats.attempts++
    if (kind === 'native-success') audit.stats.nativeSuccess++
    else if (kind === 'denied-explicit') audit.stats.deniedExplicit++
    else if (kind === 'worker-success') audit.stats.workerSuccess++
    else if (kind === 'worker-error') { audit.stats.workerError++; audit.violations.push({type: 'worker-error', case: ctx.caseId, step: label, ...entry}) }
    else if (kind === 'native-error') { audit.stats.nativeError++; audit.violations.push({type: 'native-error', case: ctx.caseId, step: label, ...entry}) }
    else if (kind === 'silent-fake-success') { audit.stats.unknown++; obs.silentFakeSuccess.push(entry); audit.violations.push({type: 'silent-fake-success', case: ctx.caseId, step: label, ...entry}) }
    else { audit.stats.unknown++; audit.violations.push({type: kind, case: ctx.caseId, step: label, ...entry}) }
  }
  for (const e of raw.ws) {
    if (e.kind === 'sent' && e.type === 'open') { ctx.wsStreams.set(e.streamId, e.endpoint); obs.wsOpens.push(e.endpoint); continue }
    if (e.kind !== 'recv') continue
    if (e.type === 'item') { obs.wsItems++; audit.stats.wsItems++; continue }
    if (e.type === 'error') {
      const endpoint = ctx.wsStreams.get(e.streamId) || '<unknown>'
      const err = {endpoint, code: e.code, error: e.error, details: e.details ?? null}
      obs.wsErrors.push(err)
      if (e.code === 'gateway/invocation-unavailable' && /请在 DSH 标签使用/.test(e.error || '')) audit.stats.wsDisabledExplicit++
      else if (/iCode 未提供此事件源/.test(e.error || '')) { audit.stats.wsWorkerError++; audit.violations.push({type: 'ws-worker-error', case: ctx.caseId, step: label, ...err}) }
      else { audit.stats.wsOtherError++; audit.violations.push({type: 'ws-other-error', case: ctx.caseId, step: label, ...err}) }
    }
  }
  return obs
}

async function runStep(ctx, step, urlState) {
  const frame = ctx.frame()
  let description = ''
  if (step.click) {
    const spec = step.click
    const res = await frame.evaluate(s => {
      const vis = el => { const st = getComputedStyle(el), b = el.getBoundingClientRect(); return st.display !== 'none' && st.visibility !== 'hidden' && b.width > 0 && b.height > 0 }
      let pool = [...document.querySelectorAll(s.selector || 'button,[role=button],[role=switch],[role=tab],[role=menuitem],[role=checkbox],[role=option]')].filter(s.hidden ? () => true : vis)
      if (s.scope) { const rt = document.querySelector(s.scope); if (!rt) return 'NO_SCOPE'; pool = pool.filter(el => rt.contains(el)) }
      const match = el => { if (s.aria && el.getAttribute('aria-label') !== s.aria) return false; const t = (el.innerText || el.textContent || '').trim().replace(/\s+/g, ' '); if (s.text && t !== s.text) return false; if (s.contains && !t.includes(s.contains)) return false; return true }
      const els = pool.filter(match); if (!els.length) return 'NOT_FOUND'
      const el = els[s.first ? 0 : els.length - 1]; el.click(); return 'clicked ' + (el.getAttribute('aria-label') || (el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 50))
    }, spec)
    description = 'click ' + JSON.stringify(spec) + ' => ' + res
    assert.ok(res.startsWith('clicked '), ctx.caseId + ': ' + description)
  }
  if (step.fill) {
    const loc = ctx.ic.locator(step.fill.selector).first()
    await loc.fill(step.fill.text)
    if (step.fill.press) await loc.press(step.fill.press)
    description = 'fill ' + step.fill.selector
  }
  if (step.type) {
    const spec = step.type
    const res = await frame.evaluate(s => {
      const vis = el => { const st = getComputedStyle(el), b = el.getBoundingClientRect(); return st.display !== 'none' && st.visibility !== 'hidden' && b.width > 0 && b.height > 0 }
      let pool = [...document.querySelectorAll(s.selector || 'input,textarea,[contenteditable=true]')].filter(vis)
      const el = pool.find(e => s.aria ? e.getAttribute('aria-label') === s.aria : true); if (!el) return 'NOT_FOUND'
      el.focus(); const proto = el.tagName === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, s.text)
      el.dispatchEvent(new Event('input', {bubbles: true})); el.dispatchEvent(new Event('change', {bubbles: true})); el.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', code: 'Enter', bubbles: true}))
      return 'typed'
    }, spec)
    description = 'type ' + JSON.stringify(spec) + ' => ' + res
    assert.equal(res, 'typed', ctx.caseId + ': ' + description)
  }
  if (step.capture) {
    ctx.snapshots[step.capture] = await readState(ctx)
    description = 'capture ' + step.capture
  }
  const wait = step.wait ?? (step.click || step.fill || step.type ? 850 : 0)
  if (wait) await delay(wait)
  if (step.click || step.fill || step.type) {
    const obs = summarizeObservation(description, await readNew(ctx), ctx)
    ctx.observations.push(obs)
    if (obs.attempts.length || obs.wsErrors.length || obs.wsOpens.length) {
      console.log('INTERACTION_STEP ' + JSON.stringify({case: ctx.caseId, step: description.replace(/ \{.*?\}/, '').slice(0, 90), attempts: obs.attempts.map(a => [a.path, a.destination, a.kind, a.rpcOk, a.code, a.error?.slice(0, 90)]), wsOpens: [...new Set(obs.wsOpens)], wsErrors: obs.wsErrors}))
    }
  }
}

const openSettings = () => [
  {click: {aria: '账号菜单', hidden: true}, wait: 500},
  {click: {selector: '[role=menuitem]', contains: '设置'}, wait: 1000},
]
const scenarios = [
  {id: 'settings-general-theme-font-and-unsupported-toggles', steps: openSettings().concat([
    {click: {text: '深色'}, wait: 900},
    {click: {aria: '增大字号'}, wait: 900},
    {click: {aria: '个性化推荐'}, wait: 900},
    {click: {aria: '显示代码工作视图'}, wait: 900},
  ]), check(r) {
    assert.ok(r.final.selected.includes('深色'), 'theme dark should be selected in native settings UI')
    assert.match(r.final.text, /15 px/, 'font-size native mutate should show 15 px')
    assert.ok(r.attempts.some(a => a.input === 'api/settings/mutate' && a.destination === 'native' && a.kind === 'native-success'))
    const toggles = r.attempts.filter(a => a.input === 'api/settings/mutate' && a.kind === 'denied-explicit')
    assert.equal(toggles.length, 2, 'both unsupported UI settings/mutate toggles must be explicit denied, never worker errors')
    for (const a of toggles) {
      assert.equal(a.destination, 'none')
      assert.equal(a.rpcOk, false)
      assert.equal(a.code, 'gateway/invocation-unavailable')
      assert.deepEqual(a.details, {endpoint:'settings/mutate'})
      assert.ok(a.error.startsWith('请在 DSH 标签使用DSH 设置'), a.error)
      assert.ok(a.error.includes('settings/mutate'), a.error)
    }
    assert.equal(r.attempts.filter(a => a.kind === 'worker-error').length, 0)
    assert.match(r.final.text, /保存失败，请重试/, 'unsupported settings UI masks backend error generically')
    assert.ok(r.final.dialogs.some(([role, t]) => role === 'alert' && t.includes('请在 DSH 标签使用DSH 设置') && t.includes('settings/mutate')),
      'iCode visible notice must surface DSH-tab guidance when DSH settings UI masks the error: ' + JSON.stringify(r.final.dialogs))
    return {nativeThemeAndFont: true, selected: r.final.selected, fontVisible: /15 px/, unsupportedToggleUI: '保存失败，请重试', explicitDenied: toggles.map(a => [a.path, a.kind, a.code, a.details]), visibleNotice: '请在 DSH 标签使用DSH 设置（iCode 标签未提供 settings/mutate…）'}
  }},
  {id: 'settings-agent-default-update', steps: openSettings().concat([
    {click: {text: 'Agent 预设'}, wait: 900},
    {click: {aria: '设为新任务默认: Q&A Agent'}, wait: 1100},
  ]), check(r) {
    const e = r.attempts.find(a => a.input === 'api/settings/update' && a.kind === 'denied-explicit')
    assert.ok(e, 'settings/update should be explicit denied without worker call')
    assert.equal(e.destination, 'none')
    assert.equal(e.rpcOk, false)
    assert.equal(e.code, 'gateway/invocation-unavailable')
    assert.deepEqual(e.details, {endpoint:'settings/update'})
    assert.ok(e.error.startsWith('请在 DSH 标签使用DSH 设置'), e.error)
    assert.ok(e.error.includes('settings/update'), e.error)
    assert.equal(r.attempts.filter(a => a.kind === 'worker-error').length, 0)
    assert.match(r.final.text, /请在 DSH 标签使用DSH 设置/)
    assert.ok(r.final.dialogs.some(([role, t]) => role === 'alert' && t.includes('请在 DSH 标签使用DSH 设置') && t.includes('settings/update')), 'DSH alert must display the explicit gateway message: ' + JSON.stringify(r.final.dialogs))
    return {deniedError: e.error, code:e.code, details:e.details, uiAlertShown: true, visibleNotice: true, presetStillDefaultCode: r.final.text.includes('新任务默认 Code')}
  }},
  {id: 'settings-model-add-provider-dialog', steps: openSettings().concat([
    {click: {text: '模型'}, wait: 700},
    {click: {text: '添加模型提供商'}, wait: 1100},
  ]), check(r) {
    assert.match(r.final.text, /Provider ID/)
    assert.match(r.final.text, /API 密钥/)
    assert.ok(r.attempts.length === 0, 'opening dialog should not send credentials or mutate provider')
    return {dialogOpened: true, inputsVisible: ['Provider ID', 'API 密钥', 'API 地址'], submitted: false, reason: 'avoid secret entry; no silent fake success'}
  }},
  {id: 'settings-remote-connection-group', steps: openSettings().concat([
    {click: {text: '远程连接'}, wait: 1300},
  ]), check(r) {
    assert.ok(r.attempts.some(a => a.input === 'api/deviceHub/list' && a.kind === 'denied-explicit'))
    for (const path of ['remoteConnection/pairingRequests', 'remoteConnection/loginUrl']) {
      const e = r.attempts.find(a => a.path === path && a.kind === 'denied-explicit')
      assert.ok(e, path + ' must be explicit denied without worker call')
      assert.equal(e.destination, 'none')
      assert.equal(e.code, 'gateway/invocation-unavailable')
      assert.deepEqual(e.details, {endpoint:path})
      assert.ok(e.error.startsWith('请在 DSH 标签使用远程连接'), e.error)
      assert.ok(e.error.includes(path), e.error)
    }
    assert.equal(r.attempts.filter(a => a.kind === 'worker-error').length, 0)
    assert.ok(r.final.dialogs.some(([role, t]) => role === 'alert' && t.includes('请在 DSH 标签使用远程连接') && t.includes('remoteConnection/')),
      'iCode visible notice must explain remote-connection exclusion even when remote UI uses generic retry copy: ' + JSON.stringify(r.final.dialogs))
    return {explicitDenied: r.attempts.filter(a => a.kind === 'denied-explicit').map(a => a.path), deniedErrors: r.attempts.filter(a => a.kind === 'denied-explicit').map(a => [a.path, a.code, a.details]), visibleRemoteNotice: true, uiDialogs: r.final.dialogs.map(d => d[1].slice(0, 220))}
  }},
  {id: 'plugins-open-refresh-retry', steps: [
    {click: {aria: '插件', hidden: true}, wait: 1700},
    {click: {aria: '重试'}, wait: 1000},
  ], check(r) {
    assert.ok(r.attempts.some(a => a.input === 'api/pluginManager/listPlugins' && a.kind === 'denied-explicit'))
    const denied = r.attempts.filter(a => a.input === 'api/pluginManager/listPlugins' && a.kind === 'denied-explicit')
    for (const a of denied) {
      assert.equal(a.destination, 'none')
      assert.equal(a.code, 'gateway/invocation-unavailable')
      assert.deepEqual(a.details, {endpoint:'pluginManager/listPlugins'})
      assert.ok(a.error.startsWith('请在 DSH 标签使用插件管理'), a.error)
      assert.ok(a.error.includes('pluginManager/listPlugins'), a.error)
    }
    assert.ok(r.attempts.some(a => a.input === 'api/pluginManager/listBundles' && a.destination === 'worker' && a.kind === 'worker-success'))
    assert.ok(r.attempts.some(a => a.input === 'api/pluginInventory/list' && a.destination === 'native' && a.kind === 'native-success'))
    assert.match(r.final.text, /插件/)
    assert.match(r.final.text, /连接器/, 'experimental connectors section should be available in isolated profile')
    assert.match(r.final.text, /未能加载全部插件/)
    assert.ok(r.final.dialogs.some(([, t]) => /刷新失败，请重试/.test(t)), 'retry failure UI alerts should be captured')
    assert.ok(r.final.dialogs.some(([role, t]) => role === 'alert' && t.includes('请在 DSH 标签使用插件管理') && t.includes('pluginManager/listPlugins')),
      'iCode visible plugin notice must surface concrete DSH-tab plugin-management guidance: ' + JSON.stringify(r.final.dialogs))
    assert.equal(r.attempts.filter(a => a.kind === 'worker-error').length, 0)
    return {listPlugins: 'denied-explicit gateway/invocation-unavailable + endpoint details', listBundles: 'worker success (iCode backend)', pluginInventory: 'native success', dshUiGenericTextStillVisible: true, pluginNoticeVisible: '请在 DSH 标签使用插件管理', visibleGenericAlerts: r.final.dialogs.map(d => d[1].slice(0, 120))}
  }},
  {id: 'plugins-add-install-intent', steps: [
    {click: {aria: '插件', hidden: true}, wait: 1700},
    {click: {aria: '添加插件'}, wait: 800},
    {type: {selector: 'input', aria: '包名或地址', text: 'dsh-plugin-whale-pet'}, wait: 700},
    {click: {text: '安装'}, wait: 1400},
  ], check(r) {
    assert.ok(r.attempts.some(a => a.input === 'api/pluginManager/registries' && a.kind === 'denied-explicit'))
    assert.ok(r.attempts.some(a => a.input === 'api/pluginManager/inspect' && a.kind === 'denied-explicit'))
    for (const a of r.attempts.filter(a => a.input === 'api/pluginManager/inspect' && a.kind === 'denied-explicit')) {
      assert.equal(a.destination, 'none')
      assert.equal(a.code, 'gateway/invocation-unavailable')
      assert.deepEqual(a.details, {endpoint:'pluginManager/inspect'})
      assert.ok(a.error.startsWith('请在 DSH 标签使用插件管理'), a.error)
    }
    assert.ok(!r.attempts.some(a => a.input === 'api/pluginManager/install'), 'install must be stopped at denied inspect before any mutation/network')
    assert.match(r.final.text, /无法获取插件信息：请在 DSH 标签使用插件管理（iCode 标签未提供 pluginManager\/inspect/)
    assert.ok(r.final.dialogs.some(([role, t]) => role === 'alert' && /无法获取插件信息：请在 DSH 标签使用插件管理/.test(t) && t.includes('pluginManager/inspect')))
    assert.equal(r.attempts.filter(a => a.kind === 'worker-error').length, 0)
    return {registries: 'denied-explicit', inspect: 'denied-explicit gateway/invocation-unavailable + endpoint details', installReached: false, uiExplicitRefusal: true, uiMessageIncludesSpecificPluginManagement: true}
  }},
  {id: 'connectors-official-detail-install', steps: [
    {click: {aria: '插件', hidden: true}, wait: 1700},
    {click: {text: '飞书'}, wait: 1200},
    {click: {aria: '安装 飞书'}, wait: 1400},
  ], check(r) {
    assert.match(r.final.text, /飞书/)
    assert.match(r.final.text, /无法安装此插件/)
    assert.ok(r.attempts.some(a => a.input === 'api/pluginManager/registries' && a.kind === 'denied-explicit'))
    assert.ok(r.attempts.some(a => a.input === 'api/pluginManager/inspect' && a.kind === 'denied-explicit'))
    assert.ok(r.final.dialogs.some(([role, t]) => role === 'alert' && /无法获取插件信息：请在 DSH 标签使用插件管理/.test(t) && t.includes('pluginManager/inspect')))
    assert.ok(!r.attempts.some(a => a.input === 'api/pluginManager/install'))
    assert.equal(r.attempts.filter(a => a.kind === 'worker-error').length, 0)
    return {connectorDetailVisible: true, registries: 'denied-explicit', inspect: 'denied-explicit', installReached: false, uiExplicitAlert: true}
  }},
  {id: 'connectors-mcp-add-dialog', steps: [
    {click: {aria: '插件', hidden: true}, wait: 1700},
    {click: {aria: '添加 MCP 服务器'}, wait: 700},
    {click: {text: '添加 MCP 服务器'}, wait: 1100},
  ], check(r) {
    assert.match(r.final.text, /添加 MCP 服务器/)
    assert.match(r.final.text, /无法读取自定义服务器/)
    const wsDisabled = r.wsErrors.find(e => e.endpoint === 'connectors/watchServers' && e.code === 'gateway/invocation-unavailable')
    assert.ok(wsDisabled, 'connectors/watchServers must be explicitly disabled in the streams shell: ' + JSON.stringify(r.wsErrors))
    assert.ok(wsDisabled.error.startsWith('请在 DSH 标签使用连接器/自定义服务器'), wsDisabled.error)
    assert.ok(wsDisabled.error.includes('connectors/watchServers'), wsDisabled.error)
    assert.deepEqual(wsDisabled.details, {endpoint:'connectors/watchServers'})
    assert.ok(!r.wsErrors.some(e => /iCode 未提供此事件源/.test(e.error || '')), 'must not fall into iCode worker.open internal event-source error')
    assert.equal(r.attempts.filter(a => a.path.startsWith('connectors/') || a.path.startsWith('mcpManager/')).length, 0, 'opening the add-MCP dialog must not issue a fetch attempt; only plugin page baseline fetch exists')
    return {mcpAddDialog: 'visible generic 无法读取自定义服务器', connectorFetchAttempts: 0, wsExplicitDisabled: {endpoint:wsDisabled.endpoint, code:wsDisabled.code, error:wsDisabled.error, details:wsDisabled.details}, wsWorkerError: false}
  }},
  {id: 'connectors-mcp-import-dialog', steps: [
    {click: {aria: '插件', hidden: true}, wait: 1700},
    {click: {aria: '添加 MCP 服务器'}, wait: 700},
    {click: {text: '导入 MCP 服务器'}, wait: 1200},
  ], check(r) {
    const wsDisabled = r.wsErrors.find(e => e.endpoint === 'connectors/watchServers' && e.code === 'gateway/invocation-unavailable')
    assert.ok(wsDisabled, 'connectors/watchServers must be explicit disabled gateway/invocation-unavailable: ' + JSON.stringify(r.wsErrors))
    assert.ok(wsDisabled.error.startsWith('请在 DSH 标签使用连接器/自定义服务器'), wsDisabled.error)
    assert.deepEqual(wsDisabled.details, {endpoint:'connectors/watchServers'})
    assert.ok(r.attempts.some(a => a.input === 'api/connectors/scanImports' && a.kind === 'denied-explicit'))
    const scan = r.attempts.find(a => a.input === 'api/connectors/scanImports' && a.kind === 'denied-explicit')
    assert.equal(scan.destination, 'none')
    assert.equal(scan.code, 'gateway/invocation-unavailable')
    assert.deepEqual(scan.details, {endpoint:'connectors/scanImports'})
    assert.ok(scan.error.startsWith('请在 DSH 标签使用连接器/自定义服务器'), scan.error)
    assert.ok(scan.error.includes('connectors/scanImports'), scan.error)
    assert.match(r.final.text, /未能列出可导入的服务器：请在 DSH 标签使用连接器\/自定义服务器（iCode 标签未提供 connectors\/scanImports/)
    assert.ok(!r.wsErrors.some(e => /iCode 未提供此事件源/.test(e.error || '')))
    assert.equal(r.attempts.filter(a => a.kind === 'worker-error').length, 0)
    return {mcpImport: 'connectors/scanImports denied-explicit gateway/invocation-unavailable + endpoint details with explicit UI alert', wsExplicitDisabled: {endpoint:wsDisabled.endpoint, code:wsDisabled.code, error:wsDisabled.error, details:wsDisabled.details}, wsWorkerErrors: []}
  }},
  {id: 'terminal-new-right-sidebar', steps: [
    {click: {aria: '打开右侧边栏'}, wait: 1000},
    {click: {aria: '新建终端 在会话工作区运行命令'}, wait: 2600},
  ], check(r) {
    for (const method of ['terminal/environment', 'terminal/shells', 'terminal/create']) assert.ok(r.attempts.some(a => a.path === method && a.destination === 'worker' && a.kind === 'worker-success'), method + ' worker success')
    assert.ok(r.wsOpens.includes('terminal/retain') && r.wsOpens.includes('terminal/attach'), 'real terminal streams opened')
    assert.ok(r.wsItems >= 1, 'real terminal stream delivered items')
    assert.match(r.final.text, /pwsh\.exe/)
    assert.match(r.final.text, /PS .*sample>/)
    return {methods: ['terminal/environment', 'terminal/shells', 'terminal/create'], wsOpens: r.wsOpens, wsItems: r.wsItems, promptVisible: true}
  }},
  {id: 'directory-picker-add-workspace', steps: [
    {click: {aria: '添加工作区'}, wait: 2000},
  ], check(r) {
    assert.ok(r.attempts.some(a => a.input === 'api/workspace/create' && a.destination === 'worker' && a.kind === 'worker-success'))
    assert.ok(r.attempts.some(a => a.input === 'api/session/create' && a.destination === 'worker' && a.kind === 'worker-success'))
    assert.match(r.final.text, /extra-folder/)
    return {pickerStub: 'window.__DSH_DIRECTORY_PICKER__.pick -> isolated temp extra-folder (Web test double like tests/web.js)', workspaceCreate: 'worker success', sessionCreate: 'worker success', uiVisible: true}
  }},
  {id: 'workspace-edit-add-folder-save', steps: [
    {click: {aria: '工作区“sample”的操作', hidden: true}, wait: 650},
    {click: {text: '编辑工作区…'}, wait: 1000},
    {click: {text: '添加文件夹'}, wait: 950},
    {capture: 'folderDialog'},
    {click: {text: '保存'}, wait: 1600},
  ], check(r) {
    assert.ok(r.attempts.some(a => a.input === 'api/workspace/checkResources' && a.kind === 'worker-success'))
    assert.ok(r.attempts.some(a => a.input === 'api/workspace/updateEnvironment' && a.kind === 'worker-success'))
    assert.match(r.snapshots.folderDialog.text, /extra-folder/)
    assert.match(r.snapshots.folderDialog.text, /主目录/)
    assert.ok(!r.final.text.includes('保存失败'), 'non-overlapping added folder should save successfully')
    return {checkResources: 'worker success', updateEnvironment: 'worker success', addFolderDialogShown: true, savedDialogClosed: true, errorUI: false}
  }},
  {id: 'workspace-archive-all-sessions', steps: [
    {click: {aria: '工作区“sample”的操作', hidden: true}, wait: 650},
    {click: {text: '归档所有会话'}, wait: 1600},
  ], check(r) {
    assert.ok(r.attempts.some(a => a.input === 'api/workspace/archiveAllSessions' && a.kind === 'worker-success'))
    assert.match(r.final.text, /已归档 \d+ 个会话/)
    return {archiveAllSessions: 'worker success', alert: r.final.dialogs.find(d => /已归档/.test(d[1]))?.[1] || r.final.text.match(/已归档 \d+ 个会话/)?.[0]}
  }},
  {id: 'session-running-and-stop-generation', steps: [
    {fill: {selector: '[data-composer-input]', text: 'long-response', press: 'Enter'}, wait: 1900},
    {capture: 'running'},
    {click: {aria: '停止生成'}, wait: 1900},
  ], check(r) {
    assert.match(r.snapshots.running.text, /运行中|深度求索中/)
    assert.ok(r.attempts.some(a => a.input === 'api/session/prompt' && a.kind === 'worker-success'))
    assert.ok(r.attempts.some(a => a.input === 'api/session/cancel' && a.kind === 'worker-success'))
    assert.ok(r.attempts.some(a => a.input === 'api/sessionStatus/mark' && a.kind === 'worker-success'))
    assert.ok(r.attempts.some(a => a.input === 'api/schedule/catalog' && a.kind === 'denied-explicit'))
    assert.match(r.final.text, /已停止/)
    return {runningEvidence: true, stopButton: '停止生成', stopRpc: ['session/cancel', 'sessionStatus/mark'], finalStopped: true, wsDisabledExplicit: r.wsErrors.filter(e => e.code === 'gateway/invocation-unavailable').map(e => e.endpoint), wsOpens: [...new Set(r.wsOpens)]}
  }},
  {id: 'workspace-rename-edit-save', steps: [
    {click: {aria: '工作区“sample”的操作', hidden: true}, wait: 650},
    {click: {text: '编辑工作区…'}, wait: 1000},
    {type: {aria: '工作区名称', text: 'sample-t32'}, wait: 1700},
  ], check(r) {
    assert.ok(r.attempts.some(a => a.input === 'api/workspace/rename' && a.kind === 'worker-success'))
    assert.match(r.final.text, /sample-t32/)
    assert.ok(!r.final.text.includes('保存失败'))
    return {renameRpc: 'worker success', uiSelectedWorkspace: r.final.text.includes('sample-t32')}
  }},
]

let context
try {
  child = spawn(process.execPath, [root + '/scripts/start.js', '--patch', fx.patch, '--no-open', '--port', '0'], {
    env: {...fx.env, DSH_CLI: findCli(), DSH_ICODE_WORKDIR: fx.cwd}, cwd: fx.cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  })
  const url = await openFixturePage(child)
  browser = await playwright.chromium.launch({executablePath: process.env.CHROME_PATH, headless: true})
  context = await browser.newContext({locale: 'zh-CN', viewport: {width: 1520, height: 960}})
  await context.addInitScript(({dir}) => {
    window.__DSH_DIRECTORY_PICKER__ = {pick: async () => dir}
    let transport
    Object.defineProperty(window, '__DSH_TRANSPORT__', {configurable: true, get() { return transport }, set(value) {
      if (!value || typeof value.fetch !== 'function') { transport = value; return }
      const native = value.fetch.bind(value)
      value.fetch = async function(input, init) {
        const rec = {input: String(input), method: init?.method || 'GET'}
        try { rec.ns = JSON.parse(init?.body || 'null')?.payload?.args?.ns } catch {}
        try {
          const res = await native(input, init)
          rec.status = res.status
          try {
            const j = await res.clone().json()
            const result = j?.result
            rec.rpcOk = result?.ok
            rec.code = result?.error?.code
            rec.error = result?.error?.message?.slice(0, 220)
            rec.details = result?.error?.details ?? null
            const v = result?.value
            if (v?.entries && Array.isArray(v.entries)) rec.valueBrief = 'pluginInventory entries=' + v.entries.length
            else if (Array.isArray(v)) rec.valueBrief = 'array length=' + v.length
            else if (v && typeof v === 'object') rec.valueBrief = JSON.stringify(v).slice(0, 240)
            else if (v !== undefined) rec.valueBrief = String(v).slice(0, 120)
            else rec.valueBrief = result?.ok ? 'ok(no value)' : ''
          } catch {}
          return res
        } catch (error) { rec.error = error.name + ': ' + error.message; throw error }
        finally { (window.__T25_TRANSPORT_LOG__ || (window.__T25_TRANSPORT_LOG__ = [])).push(rec) }
      }
      transport = value
    }})
  }, {dir: pickerDir})
  // First page establishes the per-page startup baseline (39 attempts after
  // W1-R-12 removed the follow-up deviceHub/list HTTP probe) and is reused for
  // the first scenario; every later scenario is a fresh real iframe.
  for (let index = 0; index < scenarios.length; index++) {
    const scenario = scenarios[index]
    const ctx = await openAuditPage(url)
    ctx.caseId = scenario.id; ctx.wsStreams = new Map()
    if (index === 0) {
      // The first default-profile iframe must reproduce all expected early shell
      // probes and the slower cuaAccess/schedule probes (39 total after W1-R-12).
      // Wait for them; some startup notices can lag beyond 15s on a cold profile.
      for (let i = 0; i < 220; i++) {
        const n = await ctx.frame().evaluate(() => window.__T25_TRANSPORT_LOG__?.length || 0).catch(() => 0)
        if (n >= 39) break
        await delay(150)
      }
    }
    const startup = summarizeObservation('startup', await readNew(ctx), ctx)
    if (index === 0) {
      audit.baseline = {attempts: startup.attempts.length, kinds: Object.fromEntries([...new Set(startup.attempts.map(a => a.kind))].map(k => [k, startup.attempts.filter(a => a.kind === k).length])),
        inputs: [...new Set(startup.attempts.map(a => a.path))].sort(), wsOpens: [...new Set(startup.wsOpens)], wsItems: startup.wsItems, wsErrors: startup.wsErrors}
      // The dedicated probe-real-transport.mjs is the canonical default-profile baseline. W1-R-12 now makes the startup deviceHub/presence watch explicitly unavailable, so the old follow-up deviceHub/list HTTP attempt is no longer issued (39 attempts observed; 33-41 range still tolerates the opt-in connectors race). Every attempt must be native-success, denied-explicit or worker-success.
      assert.ok(startup.attempts.length >= 33 && startup.attempts.length <= 41, 'interaction startup baseline out of observed 33-41 range; got ' + startup.attempts.length)
      assert.equal(startup.attempts.filter(a => !['native-success', 'denied-explicit', 'worker-success'].includes(a.kind)).length, 0)
      // W1-R-12: dynamic account/connector/device watches are explicitly
      // unavailable instead of fabricated baseline items. No other startup
      // stream error is tolerated.
      assert.equal(startup.wsErrors.filter(e => e.code !== 'gateway/invocation-unavailable' || !/请在 DSH 标签使用/.test(e.error || '')).length, 0,
        'healthy startup may only contain explicit unavailable dynamic shell streams: ' + JSON.stringify(startup.wsErrors))
      for (const endpoint of ['deviceHub/presence', 'account/watch', 'connectorAccounts/watch'])
        assert.ok(startup.wsErrors.some(e => e.endpoint === endpoint && e.details?.endpoint === endpoint),
          'startup must explicitly refuse dynamic stream ' + endpoint + ': ' + JSON.stringify(startup.wsErrors))
      console.log('INTERACTION_STARTUP_BASELINE_OK ' + JSON.stringify(audit.baseline))
    } else {
      assert.equal(startup.attempts.filter(a => !['native-success', 'denied-explicit', 'worker-success'].includes(a.kind)).length, 0, scenario.id + ': fresh iframe startup may replay fewer attempts after temp-profile state changes, but every attempt must still have an allowed outcome')
      assert.equal(startup.silentFakeSuccess.length, 0, scenario.id + ': startup silent fake success')
      assert.equal(startup.wsErrors.filter(e => e.code !== 'gateway/invocation-unavailable' || !/请在 DSH 标签使用/.test(e.error || '')).length, 0, scenario.id + ': startup stream errors other than the explicit disabled stub')
    }
    for (const step of scenario.steps) await runStep(ctx, step, {})
    const final = await readState(ctx)
    const allObs = ctx.observations
    const summary = {id: scenario.id, startupAttempts: startup.attempts.length, attempts: allObs.flatMap(o => o.attempts), wsOpens: allObs.flatMap(o => o.wsOpens), wsErrors: allObs.flatMap(o => o.wsErrors),
      wsItems: allObs.reduce((n, o) => n + o.wsItems, 0), snapshots: ctx.snapshots, final, silentFakeSuccess: allObs.flatMap(o => o.silentFakeSuccess), pageErrors: ctx.pageErrors}
    const evidence = scenario.check(summary)
    summary.evidence = evidence
    summary.attemptKinds = Object.fromEntries([...new Set(summary.attempts.map(a => a.kind))].map(k => [k, summary.attempts.filter(a => a.kind === k).length]))
    delete summary.final.text
    audit.cases.push({id: scenario.id, startupAttempts: summary.startupAttempts, attemptKinds: summary.attemptKinds, attempts: summary.attempts.map(a => [a.path, a.destination, a.kind, a.rpcOk, a.code, a.error?.slice(0, 100), a.details]), wsOpens: [...new Set(summary.wsOpens)], wsErrors: summary.wsErrors, wsItems: summary.wsItems, silentFakeSuccess: summary.silentFakeSuccess, pageErrors: summary.pageErrors, evidence})
    console.log('INTERACTION_CASE_OK ' + JSON.stringify({id: scenario.id, attempts: summary.attempts.length, kinds: summary.attemptKinds, wsItems: summary.wsItems, wsOpens: [...new Set(summary.wsOpens)], wsErrors: summary.wsErrors, evidence}).slice(0, 2400))
    assert.equal(ctx.pageErrors.length, 0, scenario.id + ': uncaught page errors ' + ctx.pageErrors.join(' | '))
    assert.equal(summary.silentFakeSuccess.length, 0, scenario.id + ': unsupported shell method must not fake a worker success')
    await ctx.page.close()
  }
  audit.stats.violations = audit.violations.length
  if (process.env.DSH_ICODE_INTERACTION_OUT) writeFileSync(process.env.DSH_ICODE_INTERACTION_OUT, JSON.stringify(audit, null, 2) + '\n')
  console.log('INTERACTION_SUMMARY ' + JSON.stringify({node: audit.node, contract: audit.contract, contractRevision: audit.contractRevision, dshVersion: audit.dshVersion, workerAllowlistCount: WORKER_ALLOWED.size, interactionStartupObserved: audit.baseline.attempts, dedicatedDefaultBaselineAttempts: audit.baseline.attempts, dynamicShellStreamsDisabled: 3, baselineWsDisabledExplicit: audit.baseline.wsErrors.length, cases: audit.cases.length, stats: audit.stats,
    violationKinds: audit.violations.map(v => [v.type, v.case, v.path || v.endpoint, v.error || v.code])}))
  if (audit.violations.length) {
    failed = new Error('DSH-INT-34 interaction audit found ' + audit.violations.length + ' unexpected iCode-worker errors; DSH-INT-34 remains blocked')
    console.error('INTERACTION_AUDIT_FAIL ' + failed.message + ' ' + JSON.stringify(audit.violations.map(v => ({type: v.type, case: v.case, path: v.path, endpoint: v.endpoint, error: v.error, code: v.code, details: v.details}))).slice(0, 3000))
  } else console.log('INTERACTION_AUDIT_OK all operations had native/denied/worker-implemented expected outcomes')
} catch (error) {
  failed = error
  console.error('INTERACTION_PROBE_FAIL', error?.stack || error)
} finally {
  await browser?.close()
  if (child && child.exitCode === null) {
    const exited = once(child, 'exit')
    try { spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {windowsHide: true, stdio: 'ignore'}) } catch {}
    await exited; await delay(1200)
  }
  fx.close()
}
if (failed) process.exitCode = 1
