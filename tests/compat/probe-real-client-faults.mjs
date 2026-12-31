// Manual Round-4 real-host probe for DSH-INT-25/27/32 (client primitives).
// Requires supported Node (^24.22.3 || >=26.13.1), real installed bundled DSH
// 0.4.0-rc.2 + iCode 0.43.0, Playwright-core and Chrome; uses only temp fixture
// profiles. Run:
//   node tests/compat/probe-real-client-faults.mjs
// It (1) captures the real iframe module export snapshot and compares it with
// the archived 0.4.0-rc.2 snapshot, and (2) for each of the 37 iCode-used
// exports opens a fresh real iframe where DSH's own loader factory receives a
// module proxy missing exactly that export, then checks diagnostics, fallback
// DOM and that the outer DSH tab returns normally without slot crashes.
import assert from 'node:assert/strict'
import {spawn, spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {createHash} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import {fixture} from '../fixture.js'
import {findCli, root} from '../../scripts/dsh.js'
import {until} from '../runtime.js'

const require = createRequire(import.meta.url)
const playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const snapshot = JSON.parse(readFileSync(new URL('./snapshots/dsh-0.4.0-rc.2-primitives-exports.json', import.meta.url), 'utf8'))
const fx = await fixture()
let child, browser
let failed = null
const report = {node: process.versions.node, exported: null, baseline: null, removals: []}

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
    // Wrap the real DSH in-iframe module loader when its live `load` appears.
    let current
    Object.defineProperty(window, '__ModuleLoader__', {configurable: true, get() { return current }, set(value) {
      current = value
      if (!value || value.__t25Wrapped) return
      value.__t25Wrapped = true
      const create = value.create
      if (typeof create !== 'function') return
      value.create = function(options) {
        const result = create.call(this, options)
        if (this.mode === 'live' && typeof this.load === 'function' && !this.__t25Live) {
          this.__t25Live = true
          const load = this.load
          this.load = function(registration) {
            if (registration && registration.id === 'dsh-icode' && typeof registration.factory === 'function' && !registration.__t25Wrapped) {
              registration.__t25Wrapped = true
              const factory = registration.factory
              registration.factory = function(realRequire) {
                window.__t25Require = realRequire
                const hook = window.parent !== window ? window.parent.__T25_HOOK__ : null
                const wrappedRequire = function(id) {
                  const mod = realRequire(id)
                  if (hook && hook.removePrimitive && id === '@deepseek-ai/dsh-client-ui-primitives/client') {
                    return new Proxy(mod, {get(target, key, receiver) {
                      if (key === hook.removePrimitive) return undefined
                      return Reflect.get(target, key, receiver)
                    }})
                  }
                  return mod
                }
                return factory(wrappedRequire)
              }
            }
            return load.call(this, registration)
          }
        }
        return result
      }
    }})
  })

  async function open(hook = null) {
    const page = await context.newPage()
    page.setDefaultTimeout(18000)
    const pageErrors = [], consoleErrors = [], consoleWarnings = []
    page.on('pageerror', error => pageErrors.push(error.message))
    page.on('console', m => {
      const text = m.text()
      if (m.type() === 'error') consoleErrors.push(text)
      if (m.type() === 'warning' || m.type() === 'error') consoleWarnings.push(text)
    })
    await page.goto(url, {waitUntil: 'domcontentloaded'})
    await page.evaluate(({hook, required}) => { window.__T25_HOOK__ = hook; window.__T25_REQUIRED__ = required }, {hook, required: snapshot.iCodeRequired.names})
    await page.getByText('DSH test', {exact: true}).first().waitFor()
    await page.locator('[data-backend=icode]').first().click()
    const ic = page.frameLocator('#dsh-icode-view')
    await ic.locator('.di-more').waitFor()
    // Let DSH's inner client finish its startup diagnostics before sampling.
    await ic.locator('.di-footer').waitFor()
    await delay(250)
    const inside = await ic.locator('body').evaluate(() => {
      const required = window.parent.__T25_REQUIRED__
      let keys = null, error = null, kinds = {}
      try {
        const mod = window.__t25Require('@deepseek-ai/dsh-client-ui-primitives/client')
        keys = Object.keys(mod).sort()
        for (const name of required) {
          const value = mod[name]
          kinds[name] = {type: typeof value, isObject: typeof value === 'object' && value !== null,
            forwardRef: !!(value && typeof value === 'object' && value.$$typeof), hasRender: !!(value && typeof value.render === 'function')}
        }
      } catch (e) { error = e.message }
      const svg = document.querySelector('.di-more svg')
      return {keys, error, kinds, isIcode: window.dshIcode?.isIcode, diType: typeof window.dshIcode,
        integration: window.dshIcode?.integration?.() || [], anchorOverride: window.HTMLAnchorElement.prototype.click.toString().slice(0, 120),
        moreSvg: svg ? {tag: svg.tagName, children: [...svg.children].map(child => child.tagName), hasCircle: !!svg.querySelector('circle'), html: svg.outerHTML.slice(0, 220)} : null,
        fallbackMenus: [...document.querySelectorAll('.di-ui-fallback-menu [role=menu] button[role=menuitem]')].map(x => x.textContent)}
    })
    const outer = await page.evaluate(() => ({rootInert: document.getElementById('root')?.inert, rootChildren: document.getElementById('root')?.children.length || 0,
      dshTab: !!document.querySelector('[data-backend=dsh]'), icodeTab: !!document.querySelector('[data-backend=icode]'), panel: !!document.getElementById('dsh-icode-view'),
      panelHidden: document.getElementById('dsh-icode-view')?.hidden, rootLength: document.getElementById('root')?.innerHTML.length || 0}))
    // Interactive fallback check for Menu: the fallback role=menu must open.
    let fallbackMenuOpened = null
    if (hook && hook.removePrimitive === 'Menu') {
      await ic.locator('.di-more').first().click()
      fallbackMenuOpened = await ic.locator('body').evaluate(() => [...document.querySelectorAll('.di-ui-fallback-menu [role=menu] button[role=menuitem]')].map(x => x.textContent))
    }
    // Return to the original DSH tab and verify its shell still works.
    // The outer DSH root is inert while iCode is active; the visible iCode tab strip owns the switch back.
    await ic.locator('.di-tabs [data-backend=dsh]').first().click()
    let back = null
    try {
      back = await until(async () => {
        const v = await page.evaluate(() => ({rootInert: document.getElementById('root')?.inert, panelHidden: document.getElementById('dsh-icode-view')?.hidden,
          rootLength: document.getElementById('root')?.innerHTML.length || 0}))
        return v.rootInert === false && v.panelHidden === true ? v : false
      }, 'return to DSH tab', 8000)
    } catch (e) { back = {error: e.message} }
    await page.close()
    return {inside, outer, back, fallbackMenuOpened, pageErrors, consoleErrors, consoleWarnings}
  }

  const baseline = await open(null)
  assert.equal(baseline.inside.error, null)
  assert.equal(baseline.inside.isIcode, true)
  assert.equal(baseline.pageErrors.length, 0, 'baseline iframe page errors: ' + baseline.pageErrors.join(' | '))
  // Runtime export snapshot must equal the archived 0.4.0-rc.2 snapshot.
  assert.deepEqual(baseline.inside.keys, snapshot.exportKeys, 'real module export keys differ from archived snapshot')
  const canonical = JSON.stringify(baseline.inside.keys)
  const sha256 = createHash('sha256').update(canonical, 'utf8').digest('hex')
  assert.equal(sha256, snapshot.keysSha256)
  assert.equal(baseline.inside.keys.length, snapshot.exportCount)
  for (const name of snapshot.iCodeRequired.names) {
    assert.ok(baseline.inside.keys.includes(name), name + ' must be present')
    const kind = baseline.inside.kinds[name]
    if (name === 'Button') assert.deepEqual([kind.type, kind.isObject, kind.forwardRef, kind.hasRender], ['object', true, true, true], 'real Button is forwardRef object')
    else assert.equal(kind.type, 'function', name + ' real export type')
  }
  assert.ok(!baseline.inside.integration.some(i => i.feature === 'ui.primitives'), 'baseline after forwardRef fix must not report missing Button: ' + JSON.stringify(baseline.inside.integration.filter(i => i.feature === 'ui.primitives')))
  assert.ok(!baseline.consoleWarnings.some(text => /slot entry crashed|slot item crashed/i.test(text)))
  assert.equal(baseline.outer.dshTab, true)
  assert.equal(baseline.outer.rootChildren > 0, true)
  assert.equal(baseline.back?.rootInert, false, 'DSH original tab must return usable: ' + JSON.stringify(baseline.back))
  report.exported = baseline.inside.keys.length
  report.keysSha256 = sha256
  report.baseline = {isIcode: baseline.inside.isIcode, uiPrimitives: baseline.inside.integration.filter(i => i.feature === 'ui.primitives'),
    buttonReal: baseline.inside.kinds.Button, moreSvg: baseline.inside.moreSvg, back: baseline.back, pageErrors: baseline.pageErrors}
  console.log('REAL_CLIENT_BASELINE_OK ' + JSON.stringify(report.baseline))

  for (const name of snapshot.iCodeRequired.names) {
    const r = await open({removePrimitive: name})
    const diag = r.inside.integration.filter(i => i.feature === 'ui.primitives')
    const row = {name, isIcode: r.inside.isIcode, diag: diag.map(i => i.message), pageErrors: r.pageErrors,
      slotCrash: r.consoleWarnings.filter(t => /slot entry crashed|slot item crashed/i.test(t)), outer: r.outer, back: r.back}
    report.removals.push(row)
    assert.equal(r.inside.isIcode, true, name + ': iframe must stay alive')
    assert.equal(diag.length, 1, name + ': exactly one ui.primitives diagnostic')
    assert.equal(diag[0].message, '缺失导出 1/37（' + name + '），已使用内置控件/备用图标', name + ': diagnostic must name only removed export')
    assert.equal(r.pageErrors.length, 0, name + ': no uncaught iframe error: ' + r.pageErrors.join(' | '))
    assert.equal(row.slotCrash.length, 0, name + ': no slot crash')
    assert.equal(r.outer.dshTab, true, name + ': outer DSH tab still present')
    assert.equal(r.outer.rootChildren > 0, true, name + ': DSH root survives')
    assert.equal(r.back?.rootInert, false, name + ': original DSH tab returns usable: ' + JSON.stringify(r.back))
    if (name === 'IconEllipsisOutlineMedium') {
      assert.equal(r.inside.moreSvg?.hasCircle, true, 'removed ellipsis icon must render the fallback SVG circle/path geometry')
      assert.deepEqual(r.inside.moreSvg?.children, ['circle', 'path'])
    }
    if (name === 'Menu') {
      assert.ok(r.fallbackMenuOpened?.includes('iCode 设置'), 'fallback Menu must open real items; got ' + JSON.stringify(r.fallbackMenuOpened))
      row.fallbackMenuOpened = r.fallbackMenuOpened
    }
    console.log('REAL_PRIMITIVE_REMOVED_OK ' + JSON.stringify({name, diag: diag[0].message, fallbackSvg: name === 'IconEllipsisOutlineMedium' ? r.inside.moreSvg : undefined, fallbackMenu: row.fallbackMenuOpened}))
  }
  console.log('REAL_CLIENT_FAULTS_OK ' + JSON.stringify({node: report.node, exported: report.exported, keysSha256: report.keysSha256,
    required: snapshot.iCodeRequired.count, singleExportRemovalsPassed: report.removals.length, allReturnedToDsh: report.removals.every(r => r.back?.rootInert === false && r.pageErrors.length === 0)}))
} catch (error) {
  failed = error
  console.error('REAL_CLIENT_FAULTS_FAIL', error?.stack || error)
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
