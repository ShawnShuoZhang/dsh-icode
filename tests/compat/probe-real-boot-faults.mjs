// Manual Round-4 real-host probe for DSH-INT-32/33 private globals.
// Requires supported Node (^24.22.3 || >=26.13.1), real installed bundled DSH
// 0.4.0-rc.2 + iCode 0.43.0, Playwright-core and Chrome. It launches the temp
// fixture Web server, opens iCode, then in fresh child documents only injects
// fetch/localStorage/HTMLAnchorElement faults before boot.js runs. The outer
// DSH document and user profile are never modified; each scenario checks the
// iframe result, visible diagnostic/notice, outer DSH storage and tab survival.
//   node tests/compat/probe-real-boot-faults.mjs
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
let child, browser
let failed = null
const report = {node: process.versions.node, scenarios: []}

try {
  child = spawn(process.execPath, [root + '/scripts/start.js', '--patch', fx.patch, '--no-open', '--port', '0'], {
    env: {...fx.env, DSH_CLI: findCli(), DSH_ICODE_WORKDIR: fx.cwd}, cwd: fx.cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  })
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('DSH Web startup timeout')), 40000)
    let log = ''
    const receive = data => { log += data; const match = log.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+(?=\s)/); if (match) { clearTimeout(timer); resolve(match[0]) } }
    child.stdout.on('data', receive); child.stderr.on('data', receive)
    child.on('exit', code => { clearTimeout(timer); reject(new Error('DSH exited ' + code)) })
  })
  browser = await playwright.chromium.launch({executablePath: process.env.CHROME_PATH, headless: true})
  const context = await browser.newContext({locale: 'zh-CN', viewport: {width: 1380, height: 865}})
  await context.addInitScript(() => {
    if (window === window.top) return // never touch the outer DSH document
    let fault
    try { fault = window.parent.__T25_BOOT_FAULT__ } catch { fault = undefined }
    if (!fault) return
    try {
      if (fault === 'fetch-undefined') Object.defineProperty(window, 'fetch', {configurable: true, writable: true, value: undefined})
      if (fault === 'fetch-string') Object.defineProperty(window, 'fetch', {configurable: true, writable: true, value: 'not-a-function'})
      if (fault === 'localStorage-undefined') Object.defineProperty(window, 'localStorage', {configurable: true, get() { return undefined }})
      if (fault === 'localStorage-throws') Object.defineProperty(window, 'localStorage', {configurable: true, get() { throw new DOMException('storage disabled', 'SecurityError') }})
      if (fault === 'storage-malformed') Object.defineProperty(window, 'localStorage', {configurable: true, get() { return {getItem() { throw new Error('broken getItem') }, setItem() { throw new Error('broken setItem') }, removeItem() { throw new Error('broken removeItem') }} }})
      if (fault === 'anchor-undefined') {
        try { delete HTMLAnchorElement.prototype.click } catch {}
        if (typeof HTMLAnchorElement.prototype.click === 'function') Object.defineProperty(HTMLAnchorElement.prototype, 'click', {configurable: true, writable: true, value: undefined})
      }
      if (fault === 'anchor-throws') Object.defineProperty(HTMLAnchorElement.prototype, 'click', {configurable: true, writable: true, value() { throw new Error('anchor click disabled') }})
    } catch (error) { window.__T25_INSTALL_ERROR = String(error) }
  })

  async function run(fault) {
    const page = await context.newPage()
    page.setDefaultTimeout(6000)
    const pageErrors = [], consoleErrors = [], consoleWarnings = []
    page.on('pageerror', error => pageErrors.push(error.message))
    page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 240)); if (m.type() === 'warning') consoleWarnings.push(m.text().slice(0, 240)) })
    await page.goto(url, {waitUntil: 'domcontentloaded'})
    await page.evaluate(value => { window.__T25_BOOT_FAULT__ = value }, fault)
    await page.getByText('DSH test', {exact: true}).first().waitFor()
    const storageBefore = await page.evaluate(() => Object.fromEntries(Object.keys(localStorage).sort().map(k => [k, localStorage.getItem(k)])))
    await page.locator('[data-backend=icode]').first().click()
    await delay(3200)
    let info = null
    let probe = null
    try {
      const frame = page.frame({url: /dsh-icode-view=1/})
      if (frame) {
        info = await frame.evaluate(() => ({
          installError: window.__T25_INSTALL_ERROR || null, di: typeof window.dshIcode, isIcode: window.dshIcode?.isIcode, hasRequest: typeof window.dshIcode?.request,
          hasBootProblem: window.__DSH_ICODE_BOOT_PROBLEM__ || null,
          integration: window.dshIcode?.integration?.() || [],
          transport: window.__DSH_TRANSPORT__ ? {keys: Object.keys(window.__DSH_TRANSPORT__).sort(), streamBaseUrl: window.__DSH_TRANSPORT__.streamBaseUrl, fetch: typeof window.__DSH_TRANSPORT__.fetch} : null,
          upload: window.__DSH_FILE_UPLOAD__ ? {keys: Object.keys(window.__DSH_FILE_UPLOAD__).sort(), fetch: typeof window.__DSH_FILE_UPLOAD__.fetch} : null,
        }))
        if (info.di === 'object' && info.isIcode) {
          probe = await frame.evaluate(async (kind) => {
            const result = {}
            if (kind === 'anchor-undefined' || kind === 'anchor-throws') {
              const a = document.createElement('a')
              a.download = 'icode-probe.zip'
              a.href = './api/session.export?sessionId=icode-probe'
              document.body.append(a)
              try { a.click(); result.click = 'ok' } catch (e) { result.click = 'error:' + e.message } finally { a.remove() }
              result.redirected = a.getAttribute('href')
              result.notices = [...document.querySelectorAll('.di-notice')].map(x => x.textContent.slice(0, 240))
              result.anchorDiagAfter = window.dshIcode.integration().filter(i => i.feature === 'download.anchor')
            }
            if (kind === 'localStorage-undefined' || kind === 'localStorage-throws' || kind === 'storage-malformed') {
              localStorage.setItem('t25-roundtrip', 'memory-value')
              result.roundtrip = localStorage.getItem('t25-roundtrip')
              result.length = localStorage.length
              result.keys = Array.from({length: localStorage.length}, (_, i) => localStorage.key(i)).sort()
              result.firstKeyPrefixed = Object.keys(localStorage).some(k => k.startsWith('dsh-icode:'))
            }
            if (kind === 'fetch-undefined' || kind === 'fetch-string') {
              try { const r = await window.dshIcode.request('backend/info', {refresh: false}); result.request = 'ok sandbox=' + String(r?.sandbox?.state) } catch (e) { result.request = 'error:' + e.message }
            }
            return result
          }, fault)
        }
      }
    } catch (e) { info = {evalError: e.message.slice(0, 200)} }
    const outer = await page.evaluate(() => ({
      title: document.title, rootInert: document.getElementById('root')?.inert, rootChildren: document.getElementById('root')?.children.length || 0,
      outerDi: typeof window.dshIcode, outerIsIcode: window.dshIcode?.isIcode, dshTab: !!document.querySelector('[data-backend=dsh]'), icodeTab: !!document.querySelector('[data-backend=icode]'),
      panel: !!document.getElementById('dsh-icode-view'), panelHidden: document.getElementById('dsh-icode-view')?.hidden ?? null,
      notice: [...document.querySelectorAll('.di-notice')].map(x => x.textContent.slice(0, 220)),
      storageAfter: Object.fromEntries(Object.keys(localStorage).sort().map(k => [k, localStorage.getItem(k)])),
    }))
    await page.close()
    return {fault, info, probe, outer, storageBefore, pageErrors, consoleErrors, consoleWarnings: consoleWarnings.filter(x => x.includes('[dsh-icode]'))}
  }

  const baseline = await run(null)
  assert.equal(baseline.info.installError, null)
  assert.equal(baseline.info.di, 'object')
  assert.equal(baseline.info.isIcode, true)
  assert.equal(baseline.info.hasRequest, 'function')
  assert.equal(baseline.info.transport.streamBaseUrl, url.replace(/\/\?token=.*$/, '/icode/'))
  assert.deepEqual(baseline.info.transport.keys, ['fetch', 'streamBaseUrl'])
  assert.equal(baseline.info.upload.fetch, 'function')
  assert.deepEqual(baseline.info.upload.keys, ['fetch'])
  assert.equal(baseline.pageErrors.length, 0)
  assert.ok(!baseline.info.integration.some(i => ['storage', 'download.anchor', 'transport.fetch', 'desktop.directoryPicker', 'desktop.hostPaths', 'desktop.shortcuts'].includes(i.feature)))
  report.baseline = {transport: baseline.info.transport, upload: baseline.info.upload, di: baseline.info.di, isIcode: baseline.info.isIcode,
    outerStorageKeys: Object.keys(baseline.outer.storageAfter).sort(), outerICodePrefixedKeys: Object.keys(baseline.outer.storageAfter).filter(k => k.startsWith('dsh-icode:')).sort(),
    integrationFeatures: baseline.info.integration.map(i => i.feature)}
  console.log('REAL_BOOT_BASELINE_OK ' + JSON.stringify(report.baseline))

  for (const fault of ['fetch-undefined', 'fetch-string']) {
    const r = await run(fault)
    const row = {fault, pageErrors: r.pageErrors, notice: r.outer.notice, outer: {rootInert: r.outer.rootInert, panel: r.outer.panel, dshTab: r.outer.dshTab, rootChildren: r.outer.rootChildren}}
    report.scenarios.push(row)
    assert.equal(r.info?.installError ?? null, null)
    assert.equal(r.info?.di ?? 'absent-from-doc', 'absent-from-doc', fault + ' must not leave an inert iCode boot object') // frame removed; optional info may be null
    assert.equal(r.pageErrors.length, 0, fault + ' must not throw uncaught from iCode boot: ' + JSON.stringify(r.pageErrors))
    assert.equal(r.outer.rootInert, false, fault + ': DSH original root must be interactive again')
    assert.equal(r.outer.panel, false, fault + ': broken iCode document must be removed')
    assert.equal(r.outer.dshTab, true)
    assert.ok(r.outer.rootChildren > 0)
    assert.ok(r.outer.notice.some(text => /fetch 接口缺失或形状不兼容；iCode 传输未启动，DSH 原标签保持可用/.test(text)), fault + ' must show readable notice: ' + JSON.stringify(r.outer.notice))
    for (const [k, v] of Object.entries(r.storageBefore)) if (k !== 'dsh-icode.active' && !k.startsWith('dsh-icode:')) assert.equal(r.outer.storageAfter[k], v, 'outer DSH storage key changed: ' + k)
    row.noticeShown = true
    console.log('REAL_BOOT_FAULT_OK ' + JSON.stringify(row))
  }

  for (const fault of ['localStorage-undefined', 'localStorage-throws', 'storage-malformed']) {
    const r = await run(fault)
    const storageDiag = r.info?.integration?.filter(i => i.feature === 'storage') || []
    const row = {fault, isIcode: r.info?.isIcode, storageDiag: storageDiag.map(i => i.message), probe: r.probe, pageErrors: r.pageErrors, consoleErrors: r.consoleErrors,
      outerStorageKeys: Object.keys(r.outer.storageAfter).sort()}
    report.scenarios.push(row)
    assert.equal(r.info?.isIcode, true, fault + ': iCode iframe must still load')
    assert.equal(r.info?.hasRequest, 'function')
    assert.equal(r.pageErrors.length, 0, fault + ': no uncaught error')
    assert.equal(r.consoleErrors.length, 0, fault + ': inner DSH must not log storage failures: ' + JSON.stringify(r.consoleErrors.slice(0, 3)))
    assert.equal(storageDiag.length, 1)
    assert.match(storageDiag[0].message, /内存存储.*不持久化.*DSH 原标签不受影响/)
    assert.equal(r.probe.roundtrip, 'memory-value')
    assert.ok(r.probe.length >= 1 && r.probe.keys.includes('t25-roundtrip'), 'Storage key/length must still work; got ' + JSON.stringify(r.probe))
    assert.equal(r.probe.firstKeyPrefixed, false, 'memory Storage must not expose unscoped iCode keys')
    assert.equal(r.outer.rootInert, true, 'normal iCode remains active with inert outer root')
    assert.equal(r.outer.panel, true)
    for (const [k, v] of Object.entries(r.storageBefore)) if (k !== 'dsh-icode.active' && !k.startsWith('dsh-icode:')) assert.equal(r.outer.storageAfter[k], v, 'outer DSH storage key changed: ' + k)
    console.log('REAL_BOOT_FAULT_OK ' + JSON.stringify(row))
  }

  for (const fault of ['anchor-undefined', 'anchor-throws']) {
    const r = await run(fault)
    const anchorDiag = r.probe?.anchorDiagAfter || r.info?.integration?.filter(i => i.feature === 'download.anchor') || []
    const row = {fault, isIcode: r.info?.isIcode, anchorDiag: anchorDiag.map(i => i.message), probe: r.probe, pageErrors: r.pageErrors, outerStorageKeys: Object.keys(r.outer.storageAfter).sort()}
    report.scenarios.push(row)
    assert.equal(r.info?.isIcode, true)
    assert.equal(r.pageErrors.length, 0)
    assert.equal(r.probe.click, 'ok', fault + ': export click must not throw')
    assert.match(r.probe.redirected, /\/icode\/session\.export\?sessionId=icode-probe$/)
    assert.equal(anchorDiag.length, 1)
    assert.match(anchorDiag[0].message, /download|导出/i)
    assert.ok(r.probe.notices.some(text => /导出下载(无法启动|失败)/.test(text)), fault + ': visible notice missing: ' + JSON.stringify(r.probe.notices))
    if (fault === 'anchor-throws') assert.match(anchorDiag[0].message, /anchor click disabled/)
    else assert.match(anchorDiag[0].message, /缺失或形状不兼容/)
    for (const [k, v] of Object.entries(r.storageBefore)) if (k !== 'dsh-icode.active' && !k.startsWith('dsh-icode:')) assert.equal(r.outer.storageAfter[k], v, 'outer DSH storage key changed: ' + k)
    console.log('REAL_BOOT_FAULT_OK ' + JSON.stringify(row))
  }
  console.log('REAL_BOOT_FAULTS_OK ' + JSON.stringify({node: report.node, baseline: report.baseline.di, scenarios: report.scenarios.length,
    facts: report.scenarios.map(s => ({fault: s.fault, ok: true}))}))
} catch (error) {
  failed = error
  console.error('REAL_BOOT_FAULTS_FAIL', error?.stack || error)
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
