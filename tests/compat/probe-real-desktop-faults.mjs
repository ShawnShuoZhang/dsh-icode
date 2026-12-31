// t31 manual real-Windows-Desktop fault matrix for DSH-INT-32 (private globals).
// Requires supported Node + real installed DSH Desktop 0.4.0-rc.2 + Playwright
// Electron. Every launch/install uses a throwaway fixture profile and userData.
// The user's real profile/install are never modified. Playwright only injects
// test faults in memory; no shipped test hooks are enabled by this probe.
//   node tests/compat/probe-real-desktop-faults.mjs
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {basename, join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {findDesktop} from '../../scripts/desktop.js'
import {isSupportedNode} from '../../scripts/runtime.js'
import {root} from '../../scripts/dsh.js'
import {fixture} from '../fixture.js'
import {until} from '../runtime.js'

assert.ok(isSupportedNode(), 'requires a supported Node (24.22.3+ or 26.13.1+)')
assert.equal(process.platform, 'win32', 'real Desktop fault probe targets the Windows release')
const {_electron} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
const {exe} = findDesktop()
const protocol = () => spawnSync('reg.exe', ['query', 'HKCU\\Software\\Classes\\dsh', '/s'], {windowsHide:true, encoding:'utf8'}).stdout || ''
const previous = protocol()
assert.ok(!previous.trim() || previous.toLowerCase().includes('"' + exe.toLowerCase() + '"'),
  'Another Desktop installation owns dsh://. Point DSH_DESKTOP_EXE at that installation.')
const fx = await fixture()
const userData = join(fx.dir, 'userdata')
const profile = join(fx.env.DSH_HOME, 'profiles', 'desktop')
const manifest = join(profile, 'package.json')
const project = join(fx.dir, 'Desktop-project')
const env = {...fx.env, LOCALAPPDATA: join(fx.dir, 'local'), DSH_DESKTOP_EXE: exe,
  DSH_DESKTOP_OPEN_DEVTOOLS: '0', DSH_DESKTOP_DIAGNOSTIC_FILE: join(fx.dir, 'startup.log')}
for (const name of Object.keys(env)) {
  if (/^(DEEPSEEK|OPENAI|ANTHROPIC|AZURE_|GEMINI|DSH_CLI$|DSH_ICODE_WORKDIR|DSH_TOKEN|DSH_API|ELECTRON_RUN_AS_NODE)/i.test(name)) delete env[name]
}
let app, page, failed = null
const report = {node: process.versions.node, desktop: null, baseline: null, outputRepairs: [], outputOccupied: [],
  parentTransportFaults: [], immutableParentGlobals: null, shortcutParentMissing: null, lateLoaderRemoval: null}
const pageErrors = [], consoleMessages = []
const relevant = m => /^\[dsh-icode\]/.test(m.text) && !/transport\.denied:/.test(m.text) || /send is not a function|initial Session restoration failed|reading the Cordis inventory failed|syncing inspect providers failed/.test(m.text)
const warningsSince = (mark, feature) => consoleMessages.slice(mark.con).filter(m => (!feature || m.text.includes('[dsh-icode] ' + feature + ':')) && relevant(m)).map(m => ({type:m.type, text:m.text.slice(0, 240)}))
const newErrors = mark => pageErrors.slice(mark.err)
const featureCounts = integration => integration.filter(i => i.feature?.startsWith('slot.')).length

async function stop() {
  if (!app) return
  const proc = app.process()
  const exited = proc.exitCode === null ? once(proc, 'exit') : Promise.resolve()
  let timer
  try {
    await Promise.race([app.close(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Desktop did not exit')), 18000) })])
    await exited
  } catch {
    await app.evaluate(({app}) => app.exit(1)).catch(() => {})
  } finally {
    clearTimeout(timer)
    app = page = undefined
  }
  await delay(600)
}
async function launch() {
  app = await _electron.launch({executablePath: exe, env, cwd: fx.cwd,
    args: ['--user-data-dir=' + userData, '--lang=zh-CN', '--disable-gpu'], timeout: 35000})
  const data = await app.evaluate(({app, dialog}, p) => {
    // The packaged app registers itself with Windows at startup. Only undo the
    // test executable's own registration when there was none on entry.
    if (p.transient && app.isDefaultProtocolClient('dsh')) app.removeAsDefaultProtocolClient('dsh')
    const open = dialog.showOpenDialog
    dialog.showOpenDialog = (win, options) => options?.properties.includes('openDirectory')
      ? Promise.resolve({canceled:false, filePaths:[p.project]}) : open(win, options)
    return [app.getVersion(), app.getPath('userData'), app.isPackaged]
  }, {transient:!previous.trim(), project})
  assert.equal(data[1], userData)
  assert.equal(data[2], true)
  report.desktop = data[0]
  page = await until(() => app.windows().find(w => w.url().startsWith('dsh-app://app/')), 'Desktop window')
  page.setDefaultTimeout(15000)
  page.on('pageerror', error => pageErrors.push(error.message.slice(0, 240)))
  page.on('console', m => { if (['warning', 'error'].includes(m.type())) consoleMessages.push({type:m.type(), text:m.text().slice(0, 500)}) })
  return page
}

async function resetDsh() {
  await page.evaluate(() => { try { window.dshIcode?.activate?.('dsh') } catch {} }).catch(() => {})
  await page.reload({waitUntil:'domcontentloaded'})
  await page.getByText('DSH test', {exact:true}).first().waitFor({timeout:18000})
  await delay(350)
  assert.equal(await page.evaluate(() => document.getElementById('root')?.inert), false, 'reload must start in DSH original mode')
}
const frameNow = () => page.frame({url: /dsh-icode-view=1/})
async function openIcode() {
  const mark = {err:pageErrors.length, con:consoleMessages.length}
  await page.locator('[data-backend=icode]').first().click()
  const ic = page.frameLocator('#dsh-icode-view')
  await ic.getByText('ic-test', {exact:true}).first().waitFor({timeout:15000})
  await delay(500)
  return {mark, ic, frame:frameNow()}
}
async function sendIcode(trigger) {
  const ic = page.frameLocator('#dsh-icode-view')
  const input = ic.locator('[data-composer-input][contenteditable=true]').first()
  await input.waitFor({timeout:8000})
  await input.fill(trigger)
  await input.press('Enter')
  await until(() => fx.model.calls.some(c => c.model === 'ic-test' && JSON.stringify(c.messages).includes(trigger)),
    'iCode model request for ' + trigger, 15000)
  await ic.getByText('iCode OK', {exact:true}).last().waitFor({timeout:15000})
}
async function sendOuterDsh(trigger) {
  const input = page.locator('[data-composer-input][contenteditable=true]').first()
  await input.waitFor({timeout:8000})
  await input.fill(trigger)
  await input.press('Enter')
  await until(() => fx.model.calls.some(c => c.model === 'dsh-test' && JSON.stringify(c.messages).includes(trigger)),
    'DSH original agent request for ' + trigger, 15000)
  await page.getByText('DSH OK', {exact:true}).last().waitFor({timeout:15000})
}
async function uploadIcode(file) {
  const ic = page.frameLocator('#dsh-icode-view')
  await ic.locator('input[type=file]').first().waitFor({state:'attached', timeout:8000})
  await ic.locator('input[type=file]').first().setInputFiles(file)
  await until(async() => (await ic.locator('[data-composer-card]').first().innerText()).includes(basename(file)),
    'uploaded file reference ' + basename(file), 6000)
  return (await ic.locator('[data-composer-card]').first().innerText()).replace(/\s+/g, ' ').slice(0, 200)
}
async function outerFallback(expectedPart, feature, mark) {
  const state = await until(async () => {
    const s = await page.evaluate(() => ({panel:!!document.getElementById('dsh-icode-view'),
      rootInert:document.getElementById('root')?.inert, rootChildren:document.getElementById('root')?.children.length || 0,
      dshPressed:document.querySelector('[data-backend=dsh]')?.getAttribute('aria-pressed'),
      icodeTab:!!document.querySelector('[data-backend=icode]'),
      notices:[...document.querySelectorAll('.di-notice')].map(n => n.textContent.slice(0, 300))}))
    return s.panel === false && s.rootInert === false && s.notices.some(t => t.includes(expectedPart)) ? s : false
  }, 'outer fallback for ' + expectedPart, 10000)
  const warnings = warningsSince(mark, feature)
  assert.equal(warnings.length, 1, feature + ' must have exactly one readable warning: ' + JSON.stringify(warnings))
  assert.ok(warnings[0].text.includes(expectedPart) || warnings[0].text.includes(feature), 'warning text readable: ' + JSON.stringify(warnings[0]))
  assert.deepEqual(newErrors(mark), [], 'fallback must not leave uncaught outer page errors')
  return {...state, warning:warnings[0].text}
}

try {
  for (const dir of [project, profile, userData, env.LOCALAPPDATA]) mkdirSync(dir, {recursive:true})
  copyFileSync(fx.patch, join(profile, 'cordis.patch.yml'))
  // Desktop creates its profile on first real launch; install afterwards into
  // that same isolated fixture profile.
  page = await launch()
  await page.getByText('DSH test', {exact:true}).first().waitFor()
  await stop()
  const install = spawnSync(process.execPath, ['scripts/desktop.js', 'install'], {env, windowsHide:true, cwd:root, stdio:['ignore','pipe','pipe'], timeout:85000, encoding:'utf8'})
  assert.equal(install.status, 0, 'real Desktop plugin install failed: ' + (install.stdout + install.stderr).slice(-700))
  assert.ok(existsSync(manifest) && JSON.parse(readFileSync(manifest, 'utf8')).dsh.profile.bundles.includes('dsh-icode'), 'real isolated Desktop profile does not include dsh-icode')
  page = await launch()

  // In-memory Playwright fault trap in child documents. It runs after the real
  // packaged preload and before boot.js; for a configurable interception boot.js
  // can repair and lock the actual output. For an occupied non-configurable
  // global, boot must fall back with a visible outer notice. No product code
  // reads this test-only parent marker.
  await page.addInitScript(() => {
    if (window === window.top) return
    let fault = null
    try { fault = window.parent.__T31_FAULT__ || null } catch {}
    window.__T31_TRAP__ = {fault, uploadAssigned:0, transportAssigned:0, parentAtInit:{}}
    try {
      for (const name of ['__DSH_DIRECTORY_PICKER__', '__DSH_HOST_PATHS__', 'dshDesktop']) {
        const target = window.parent[name]
        const d = window.parent.Object.getOwnPropertyDescriptor(window.parent, name)
        window.__T31_TRAP__.parentAtInit[name] = {exists:d !== undefined, configurable:d?.configurable, writable:d?.writable,
          frozen:target && typeof target === 'object' ? window.parent.Object.isFrozen(target) : null}
      }
    } catch (e) { window.__T31_TRAP__.parentAtInitError = String(e) }
    try {
      if (fault?.occupied === 'upload') {
        Object.defineProperty(window, '__DSH_FILE_UPLOAD__', {configurable:false, enumerable:true, get:() => ({fetch:'not-a-function'}), set() {}})
      } else {
        let uploadValue
        Object.defineProperty(window, '__DSH_FILE_UPLOAD__', {configurable:true, enumerable:true,
          get() { return uploadValue },
          set(value) {
            window.__T31_TRAP__.uploadAssigned++
            if (fault?.upload === 'missing') value = undefined
            else if (fault?.upload === 'string') value = {fetch:'not-a-function'}
            else if (fault?.upload === 'empty') value = {}
            uploadValue = value
          }})
      }
      if (fault?.occupied === 'transport') {
        Object.defineProperty(window, '__DSH_TRANSPORT__', {configurable:false, enumerable:true, get:() => ({streamBaseUrl:'malformed', fetch:'not-a-function'}), set() {}})
      } else {
        let transportValue
        Object.defineProperty(window, '__DSH_TRANSPORT__', {configurable:true, enumerable:true,
          get() { return transportValue },
          set(value) {
            window.__T31_TRAP__.transportAssigned++
            if (fault?.transportFetch === 'missing') value = {streamBaseUrl:value?.streamBaseUrl}
            else if (fault?.transportFetch === 'string') value = {streamBaseUrl:value?.streamBaseUrl, fetch:'not-a-function'}
            transportValue = value
          }})
      }
    } catch (e) { window.__T31_TRAP__.error = String(e) }
  })

  // ---- Real Desktop baseline shapes and baseline operations ----
  await page.getByText('DSH test', {exact:true}).first().waitFor()
  const outerBaseline = await page.evaluate(() => {
    const describe = name => {
      const d = Object.getOwnPropertyDescriptor(window, name), v = window[name]
      return {name, exists:name in window, configurable:d?.configurable, writable:d?.writable, getter:!!d?.get, setter:!!d?.set,
        type:typeof v, keys:v && typeof v === 'object' ? Object.keys(v).sort() : null,
        frozen:v && typeof v === 'object' ? Object.isFrozen(v) : null}
    }
    const transport = window.__DSH_TRANSPORT__
    return {
      globals:['__DSH_TRANSPORT__','__DSH_DIRECTORY_PICKER__','__DSH_HOST_PATHS__','dshDesktop','dshIcode','__DSH_FILE_UPLOAD__','__ModuleLoader__','__DSH_BOOT__'].map(describe),
      transport:{keys:Object.keys(transport).sort(), streamBaseUrl:transport.streamBaseUrl, ownsHost:transport.ownsHost},
      picker:{keys:Object.keys(window.__DSH_DIRECTORY_PICKER__).sort(), pick:typeof window.__DSH_DIRECTORY_PICKER__.pick},
      hostPaths:{keys:Object.keys(window.__DSH_HOST_PATHS__).sort(), pathFor:typeof window.__DSH_HOST_PATHS__.pathFor},
      desktop:{keys:Object.keys(window.dshDesktop).sort(), keyboard:Object.keys(window.dshDesktop.keyboard).sort(), shortcuts:Object.keys(window.dshDesktop.shortcuts).sort()},
      outerDshIcode:{isIcode:!!window.dshIcode?.isIcode, hasActivate:typeof window.dshIcode?.activate, hasShortcutConfig:typeof window.dshIcode?.shortcutConfig},
      panel:!!document.getElementById('dsh-icode-view'), rootInert:document.getElementById('root')?.inert,
    }
  })
  assert.equal(outerBaseline.rootInert, false)
  const byName = Object.fromEntries(outerBaseline.globals.map(g => [g.name, g]))
  assert.deepEqual(byName.__DSH_TRANSPORT__, {name:'__DSH_TRANSPORT__', exists:true, configurable:true, writable:true, getter:false, setter:false, type:'object', keys:['ownsHost','streamBaseUrl'], frozen:false})
  assert.deepEqual(outerBaseline.transport.keys, ['ownsHost', 'streamBaseUrl'])
  assert.equal(outerBaseline.transport.ownsHost, true)
  assert.match(outerBaseline.transport.streamBaseUrl, /^http:\/\/127\.0\.0\.1:\d+$/)
  for (const name of ['__DSH_DIRECTORY_PICKER__', '__DSH_HOST_PATHS__', 'dshDesktop']) {
    assert.equal(byName[name].exists, true, name + ' real Desktop preload shape expected')
    assert.equal(byName[name].configurable, false, name + ' is non-configurable contextBridge global')
    assert.equal(byName[name].writable, false, name + ' is non-writable contextBridge global')
    assert.equal(byName[name].frozen, true, name + ' exposed bridge object is frozen by Electron')
  }
  assert.equal(outerBaseline.outerDshIcode.isIcode, false)
  assert.equal(outerBaseline.outerDshIcode.hasActivate, 'function')
  assert.equal(outerBaseline.outerDshIcode.hasShortcutConfig, 'function')
  assert.equal(byName.dshIcode.getter, false)
  assert.equal(byName.__DSH_FILE_UPLOAD__.exists, false, 'outer Desktop does not consume iframe upload global')
  assert.equal(byName.__ModuleLoader__.exists, true)

  // Baseline original DSH agent works in the isolated real Desktop.
  await sendOuterDsh('T31-DSH-BASELINE')
  const baselineMark = {err:pageErrors.length, con:consoleMessages.length}
  const baselineOpen = await openIcode()
  const innerBaseline = await baselineOpen.frame.evaluate(() => {
    const inspect = name => {
      const d = Object.getOwnPropertyDescriptor(window, name), v = window[name]
      return {exists:name in window, configurable:d?.configurable, writable:d?.writable, getter:!!d?.get, setter:!!d?.set,
        type:typeof v, keys:v && typeof v === 'object' ? Object.keys(v).sort() : null, frozen:v && typeof v === 'object' ? Object.isFrozen(v) : null}
    }
    return {
      outputs:{__DSH_TRANSPORT__:inspect('__DSH_TRANSPORT__'), __DSH_FILE_UPLOAD__:inspect('__DSH_FILE_UPLOAD__')},
      transport:{streamBaseUrl:window.__DSH_TRANSPORT__.streamBaseUrl, ownsHost:window.__DSH_TRANSPORT__.ownsHost, fetch:typeof window.__DSH_TRANSPORT__.fetch},
      upload:{fetch:typeof window.__DSH_FILE_UPLOAD__.fetch, fetchConstructor:window.__DSH_FILE_UPLOAD__.fetch.constructor.name},
      picker:{exists:!!window.__DSH_DIRECTORY_PICKER__, pick:typeof window.__DSH_DIRECTORY_PICKER__?.pick},
      hostPaths:{exists:!!window.__DSH_HOST_PATHS__, pathFor:typeof window.__DSH_HOST_PATHS__?.pathFor},
      desktop:{exists:!!window.dshDesktop, keys:window.dshDesktop ? Object.keys(window.dshDesktop).sort() : null,
        keyboard:window.dshDesktop ? Object.keys(window.dshDesktop.keyboard).sort() : null, shortcuts:window.dshDesktop ? Object.keys(window.dshDesktop.shortcuts).sort() : null},
      dshIcode:{isIcode:window.dshIcode?.isIcode, request:typeof window.dshIcode?.request}, platform:document.documentElement.dataset.platform,
      titlebar:document.documentElement.hasAttribute('data-windows-titlebar'),
      loader:{exists:!!window.__ModuleLoader__, mode:window.__ModuleLoader__?.mode, load:typeof window.__ModuleLoader__?.load},
      integration:window.dshIcode?.integration?.() || [], trap:window.__T31_TRAP__,
    }
  })
  assert.deepEqual(innerBaseline.outputs.__DSH_TRANSPORT__, {exists:true, configurable:false, writable:false, getter:false, setter:false, type:'object', keys:['fetch','streamBaseUrl'], frozen:true})
  assert.deepEqual(innerBaseline.outputs.__DSH_FILE_UPLOAD__, {exists:true, configurable:false, writable:false, getter:false, setter:false, type:'object', keys:['fetch'], frozen:true})
  assert.equal(innerBaseline.transport.streamBaseUrl, outerBaseline.transport.streamBaseUrl + '/icode/')
  assert.equal(innerBaseline.transport.ownsHost, undefined)
  assert.equal(innerBaseline.transport.fetch, 'function')
  assert.deepEqual([innerBaseline.upload.fetch, innerBaseline.upload.fetchConstructor], ['function', 'AsyncFunction'])
  assert.deepEqual(innerBaseline.picker, {exists:true, pick:'function'})
  assert.deepEqual(innerBaseline.hostPaths, {exists:true, pathFor:'function'})
  assert.deepEqual(innerBaseline.desktop, {exists:true, keys:['keyboard','protocolVersion','shortcuts'], keyboard:['closeWindow','subscribe'], shortcuts:['get','subscribe']})
  assert.deepEqual(innerBaseline.dshIcode, {isIcode:true, request:'function'})
  assert.equal(innerBaseline.platform, 'win32')
  assert.equal(innerBaseline.titlebar, true)
  assert.equal(innerBaseline.loader.exists, true)
  assert.equal(innerBaseline.loader.mode, 'live')
  assert.equal(featureCounts(innerBaseline.integration), 0, 'real Desktop healthy baseline has no slot diagnostics: ' + JSON.stringify(innerBaseline.integration.filter(i => i.feature?.startsWith('slot.'))))
  for (const name of ['__DSH_DIRECTORY_PICKER__','__DSH_HOST_PATHS__','dshDesktop']) {
    assert.deepEqual(innerBaseline.trap.parentAtInit[name], {exists:true, configurable:false, writable:false, frozen:true},
      name + ' was already immutable in the real parent before child code ran')
  }
  assert.equal(innerBaseline.trap.uploadAssigned, 1)
  assert.equal(innerBaseline.trap.transportAssigned, 1)

  const file1 = join(fx.cwd, 't31-desktop-baseline.txt'), file2 = join(fx.cwd, 't31-desktop-after-tamper.txt')
  writeFileSync(file1, 'desktop-baseline-upload')
  writeFileSync(file2, 'desktop-after-tamper-upload')
  const baselineCard = await uploadIcode(file1)
  assert.match(baselineCard, /t31-desktop-baseline\.txt/)
  await sendIcode('T31-ICODE-BASELINE')
  assert.deepEqual(newErrors(baselineMark), [], 'baseline real Desktop must have no page errors: ' + JSON.stringify(newErrors(baselineMark)))
  assert.deepEqual(warningsSince(baselineMark).filter(m => /send is not a function|Session restoration failed/.test(m.text)), [],
    'real baseline must have no transport/send/restoration warnings')
  const baselineSlotConsole = warningsSince(baselineMark).filter(m => /slot\./.test(m.text))
  report.baseline = {outerGlobals:outerBaseline.globals, transport:outerBaseline.transport,
    parentBridges:{picker:outerBaseline.picker, hostPaths:outerBaseline.hostPaths, desktop:outerBaseline.desktop},
    inner:{outputs:innerBaseline.outputs, transport:innerBaseline.transport, upload:innerBaseline.upload, picker:innerBaseline.picker,
      hostPaths:innerBaseline.hostPaths, desktop:innerBaseline.desktop, platform:innerBaseline.platform, titlebar:innerBaseline.titlebar,
      loader:innerBaseline.loader, slotDiagnostics:featureCounts(innerBaseline.integration)},
    baselineCard, outerDshModelCall:true, pageErrors:newErrors(baselineMark),
    baselineSlotConsoleWarnings:baselineSlotConsole.length}
  console.log('DESKTOP_REAL_BASELINE_OK ' + JSON.stringify(report.baseline))

  // ---- Post-publication late tamper attempts on real iframe outputs ----
  const tamper = await baselineOpen.frame.evaluate(() => {
    const out = {}
    for (const name of ['__DSH_TRANSPORT__', '__DSH_FILE_UPLOAD__']) {
      const before = window[name], bd = Object.getOwnPropertyDescriptor(window, name)
      const row = {beforeKeys:Object.keys(before).sort(), beforeFrozen:Object.isFrozen(before), deleteAttempt:{}, assignAttempt:{}, defineAttempt:{}, nestedFetchAssign:{}, nestedFetchDelete:{}}
      try { row.deleteAttempt.result = delete window[name] } catch (e) { row.deleteAttempt.error = e.name + ': ' + e.message }
      row.deleteAttempt.stillPresent = name in window && window[name] === before
      try { window[name] = {fake:true}; row.assignAttempt.result = 'no-throw' } catch (e) { row.assignAttempt.error = e.name + ': ' + e.message }
      row.assignAttempt.stillSame = window[name] === before
      try { Object.defineProperty(window, name, {configurable:true, writable:true, value:{fetch:'not-a-function'}}); row.defineAttempt.result = 'no-throw' } catch (e) { row.defineAttempt.error = e.name + ': ' + e.message }
      row.defineAttempt.stillSame = window[name] === before
      try { window[name].fetch = 'not-a-function'; row.nestedFetchAssign.result = 'no-throw' } catch (e) { row.nestedFetchAssign.error = e.name + ': ' + e.message }
      row.nestedFetchAssign.stillFunction = typeof window[name].fetch === 'function'
      try { row.nestedFetchDelete.result = delete window[name].fetch } catch (e) { row.nestedFetchDelete.error = e.name + ': ' + e.message }
      row.nestedFetchDelete.stillFunction = typeof window[name].fetch === 'function'
      const ad = Object.getOwnPropertyDescriptor(window, name), after = window[name]
      row.after = {sameObject:after === before, sameDescriptorWritable:ad.writable, sameDescriptorConfigurable:ad.configurable, keys:Object.keys(after).sort(), frozen:Object.isFrozen(after), fetch:typeof after.fetch}
      out[name] = row
    }
    return {globals:out, transportStreamBaseUrl:window.__DSH_TRANSPORT__.streamBaseUrl,
      picker:typeof window.__DSH_DIRECTORY_PICKER__?.pick, hostPaths:typeof window.__DSH_HOST_PATHS__?.pathFor, dshDesktop:!!window.dshDesktop}
  })
  for (const [name, row] of Object.entries(tamper.globals)) {
    assert.equal(row.deleteAttempt.stillPresent, true, name + ' delete attempt must leave global intact')
    assert.equal(row.assignAttempt.stillSame, true, name + ' global assignment attempt must leave original object intact')
    assert.equal(row.defineAttempt.stillSame, true, name + ' defineProperty attempt must leave original object intact')
    assert.equal(row.nestedFetchAssign.stillFunction, true, name + ' nested fetch assignment must leave callable fetch')
    assert.equal(row.nestedFetchDelete.stillFunction, true, name + ' nested fetch delete must leave callable fetch')
    assert.deepEqual(row.after, {sameObject:true, sameDescriptorWritable:false, sameDescriptorConfigurable:false, keys:row.beforeKeys, frozen:true, fetch:'function'})
  }
  const tamperMark = {err:pageErrors.length, con:consoleMessages.length}
  await uploadIcode(file2)
  await sendIcode('T31-ICODE-AFTER-TAMPER')
  assert.deepEqual(newErrors(tamperMark), [], 'late tamper attempts must not cause page errors')
  report.lateTamper = {attempts:tamper.globals, afterUploadAndSend:true, transportStreamBaseUrl:tamper.transportStreamBaseUrl,
    picker:tamper.picker, hostPaths:tamper.hostPaths, dshDesktop:tamper.dshDesktop, pageErrors:newErrors(tamperMark)}
  console.log('DESKTOP_OUTPUT_TAMPER_BLOCKED_OK ' + JSON.stringify(report.lateTamper))

  // ---- Real parent __DSH_TRANSPORT__ removed / reshaped before iframe boot ----
  await resetDsh()
  await page.evaluate(() => { window.__T31_SAVED_TRANSPORT__ = window.__DSH_TRANSPORT__ })
  const transportFaults = [
    {label:'removed', apply: async () => page.evaluate(() => { const deleted = delete window.__DSH_TRANSPORT__; return {deleted, exists:'__DSH_TRANSPORT__' in window, type:typeof window.__DSH_TRANSPORT__} }),
      expect:'无法连接 DSH Desktop 本地服务'},
    {label:'reshaped-nonloopback', apply: async () => page.evaluate(() => { window.__DSH_TRANSPORT__ = {ownsHost:true, streamBaseUrl:'https://example.com:443'}; return {type:typeof window.__DSH_TRANSPORT__, ownsHost:window.__DSH_TRANSPORT__.ownsHost, streamBaseUrl:window.__DSH_TRANSPORT__.streamBaseUrl} }),
      expect:'无法连接 DSH Desktop 本地服务'},
    {label:'reshaped-without-ownsHost', apply: async () => page.evaluate(() => { window.__DSH_TRANSPORT__ = {streamBaseUrl:window.__T31_SAVED_TRANSPORT__.streamBaseUrl}; return {type:typeof window.__DSH_TRANSPORT__, ownsHost:window.__DSH_TRANSPORT__.ownsHost, streamBaseUrl:window.__DSH_TRANSPORT__.streamBaseUrl} }),
      expect:'无法连接 DSH Desktop 本地服务'},
  ]
  for (const fault of transportFaults) {
    const mark = {err:pageErrors.length, con:consoleMessages.length}
    const mutation = await fault.apply()
    await page.locator('[data-backend=icode]').first().click()
    const fallback = await outerFallback(fault.expect, 'desktop.transport', mark)
    assert.equal(fallback.dshPressed, 'true', fault.label + ': real Desktop must return to DSH original tab')
    assert.ok(fallback.rootChildren > 0)
    await sendOuterDsh('T31-DSH-AFTER-' + fault.label)
    assert.deepEqual(newErrors(mark), [], fault.label + ': no outer page errors after parent transport fault')
    // Restore the real preload transport object before the next reload.
    await page.evaluate(() => { window.__DSH_TRANSPORT__ = window.__T31_SAVED_TRANSPORT__ })
    const row = {fault:fault.label, mutation, outer:fallback, pageErrors:newErrors(mark), warning:warningsSince(mark,'desktop.transport').map(m=>m.text), dshOriginalAgentCall:true}
    report.parentTransportFaults.push(row)
    console.log('DESKTOP_PARENT_TRANSPORT_FAULT_OK ' + JSON.stringify(row))
    await resetDsh()
    await page.evaluate(() => { window.__T31_SAVED_TRANSPORT__ = window.__DSH_TRANSPORT__ })
  }

  // ---- parent contextBridge globals are immutable by Electron itself ----
  const immutable = await page.evaluate(() => {
    const out = {}
    for (const name of ['__DSH_DIRECTORY_PICKER__','__DSH_HOST_PATHS__','dshDesktop']) {
      const before = window[name], d = Object.getOwnPropertyDescriptor(window, name)
      const row = {descriptor:{configurable:d.configurable, writable:d.writable, getter:!!d.get, setter:!!d.set},
        frozen:Object.isFrozen(before), sealed:Object.isSealed(before), extensible:Object.isExtensible(before), nestedWritable:{}, attempts:{}}
      for (const key of Object.keys(before)) {
        const nd = Object.getOwnPropertyDescriptor(before, key)
        row.nestedWritable[key] = nd ? {writable:nd.writable, configurable:nd.configurable} : null
      }
      try { row.attempts.deleteResult = delete window[name] } catch (e) { row.attempts.deleteError = e.name + ': ' + e.message }
      row.attempts.deleteStillPresent = name in window && window[name] === before
      try { window[name] = {reshaped:true}; row.attempts.assignResult = 'no-throw' } catch (e) { row.attempts.assignError = e.name + ': ' + e.message }
      row.attempts.assignStillOriginal = window[name] === before
      try { Object.defineProperty(window, name, {configurable:true, writable:true, value:{reshaped:true}}); row.attempts.defineResult = 'no-throw' } catch (e) { row.attempts.defineError = e.name + ': ' + e.message }
      row.attempts.defineStillOriginal = window[name] === before
      const targetKey = name === '__DSH_DIRECTORY_PICKER__' ? 'pick' : name === '__DSH_HOST_PATHS__' ? 'pathFor' : 'keyboard'
      try { before[targetKey] = 'not-a-function'; row.attempts.nestedAssignResult = 'no-throw' } catch (e) { row.attempts.nestedAssignError = e.name + ': ' + e.message }
      row.attempts.nestedStillSame = before[targetKey] === window[name][targetKey] && before[targetKey] !== 'not-a-function'
      try { row.attempts.nestedDeleteResult = delete before[targetKey] } catch (e) { row.attempts.nestedDeleteError = e.name + ': ' + e.message }
      row.attempts.nestedDeleteStillPresent = targetKey in window[name]
      row.attempts.unchanged = window[name] === before
      out[name] = row
    }
    return out
  })
  for (const [name, row] of Object.entries(immutable)) {
    assert.equal(row.attempts.deleteStillPresent, true, name + ' must remain non-deletable')
    assert.equal(row.attempts.assignStillOriginal, true, name + ' must remain non-writable')
    assert.equal(row.attempts.defineStillOriginal, true, name + ' must remain non-configurable')
    assert.equal(row.attempts.nestedStillSame, true, name + ' nested function must remain unchanged')
    assert.equal(row.attempts.nestedDeleteStillPresent, true, name + ' nested property must remain present')
    assert.equal(row.attempts.unchanged, true)
  }
  report.immutableParentGlobals = immutable
  console.log('DESKTOP_IMMUTABLE_PARENT_GLOBALS ' + JSON.stringify(immutable))

  // ---- Configured in-memory output interception: boot repairs + locks ----
  const repairFaults = [{upload:'missing'}, {upload:'string'}, {upload:'empty'}, {transportFetch:'missing'}, {transportFetch:'string'}]
  let fileIndex = 0
  for (const fault of repairFaults) {
    await resetDsh()
    const label = fault.upload ? 'upload-' + fault.upload : 'transport-fetch-' + fault.transportFetch
    await page.evaluate(f => { window.__T31_FAULT__ = f }, fault)
    const opened = await openIcode()
    const inner = await opened.frame.evaluate(() => ({
      outputs:{transport:{keys:Object.keys(window.__DSH_TRANSPORT__ || {}).sort(), fetch:typeof window.__DSH_TRANSPORT__?.fetch,
        streamBaseUrl:window.__DSH_TRANSPORT__?.streamBaseUrl, descriptorWritable:Object.getOwnPropertyDescriptor(window, '__DSH_TRANSPORT__')?.writable,
        descriptorConfigurable:Object.getOwnPropertyDescriptor(window, '__DSH_TRANSPORT__')?.configurable, frozen:Object.isFrozen(window.__DSH_TRANSPORT__)},
        upload:{keys:Object.keys(window.__DSH_FILE_UPLOAD__ || {}).sort(), fetch:typeof window.__DSH_FILE_UPLOAD__?.fetch,
        descriptorWritable:Object.getOwnPropertyDescriptor(window, '__DSH_FILE_UPLOAD__')?.writable,
        descriptorConfigurable:Object.getOwnPropertyDescriptor(window, '__DSH_FILE_UPLOAD__')?.configurable, frozen:Object.isFrozen(window.__DSH_FILE_UPLOAD__)}},
      isIcode:window.dshIcode?.isIcode, integration:window.dshIcode?.integration?.() || [], trap:window.__T31_TRAP__,
    }))
    assert.equal(inner.trap.error, undefined)
    assert.equal(inner.trap.uploadAssigned, 1, label + ': boot assignment must reach interceptor')
    assert.equal(inner.trap.transportAssigned, 1, label + ': boot assignment must reach interceptor')
    assert.equal(inner.isIcode, true, label + ': boot repairs replaceable interceptor and keeps iCode alive')
    assert.deepEqual(inner.outputs.transport, {keys:['fetch','streamBaseUrl'], fetch:'function', streamBaseUrl:outerBaseline.transport.streamBaseUrl + '/icode/', descriptorWritable:false, descriptorConfigurable:false, frozen:true})
    assert.deepEqual(inner.outputs.upload, {keys:['fetch'], fetch:'function', descriptorWritable:false, descriptorConfigurable:false, frozen:true})
    assert.equal(inner.integration.filter(i => ['upload.bridge','transport.bridge'].includes(i.feature)).length, 0, label + ': repaired bridge must not report false degradation')
    assert.equal(featureCounts(inner.integration), 0, label + ': repaired bridge keeps DSH inner slots healthy')
    const warnings = warningsSince(opened.mark).filter(m => /upload\.bridge|transport\.bridge|send is not a function|Session restoration failed/.test(m.text))
    assert.deepEqual(warnings, [], label + ': no degradation warnings after repair')
    const file = join(fx.cwd, 't31-repaired-upload-' + (++fileIndex) + '.txt')
    writeFileSync(file, 'repaired-upload-' + fault.upload)
    const card = await uploadIcode(file)
    assert.match(card, new RegExp(basename(file).replaceAll('.', '\\.')))
    await sendIcode('T31-REPAIRED-' + label)
    assert.deepEqual(newErrors(opened.mark), [], label + ': no page errors after repair and real send/upload')
    const row = {fault:label, trap:{uploadAssigned:inner.trap.uploadAssigned, transportAssigned:inner.trap.transportAssigned}, repairedOutputs:inner.outputs,
      integrationFeatures:inner.integration.filter(i => !i.feature.startsWith('transport.denied')).map(i => i.feature), warningMatches:warnings.length,
      uploadCard:card, modelCallSent:true, pageErrors:newErrors(opened.mark)}
    report.outputRepairs.push(row)
    console.log('DESKTOP_OUTPUT_REPAIRED_OK ' + JSON.stringify(row))
  }

  // ---- Occupied non-configurable malformed output globals: visible boot fallback ----
  for (const occupied of ['upload','transport']) {
    await resetDsh()
    await page.evaluate(o => { window.__T31_FAULT__ = {occupied:o} }, occupied)
    const mark = {err:pageErrors.length, con:consoleMessages.length}
    await page.locator('[data-backend=icode]').first().click()
    const expectedName = occupied === 'upload' ? '__DSH_FILE_UPLOAD__' : '__DSH_TRANSPORT__'
    const feature = occupied === 'upload' ? 'upload.bridge' : 'transport.bridge'
    const fallback = await outerFallback(expectedName, feature, mark)
    assert.match(fallback.notices.find(t => t.includes(expectedName)) || '', /私有输出桥/)
    assert.match(fallback.notices.find(t => t.includes(expectedName)) || '', /DSH 原标签保持可用/)
    assert.equal(fallback.dshPressed, 'true')
    await sendOuterDsh('T31-DSH-AFTER-OCCUPIED-' + occupied)
    const frame = frameNow()
    let innerAfter = null
    try { if (frame) innerAfter = await frame.evaluate(() => ({dshIcode:typeof window.dshIcode, bootProblem:window.__DSH_ICODE_BOOT_PROBLEM__ || null, trap:window.__T31_TRAP__})) } catch {}
    const row = {occupied, expectedName, outer:fallback, warning:warningsSince(mark, feature).map(m => m.text), innerAfter,
      outerDshAgentCall:true, outerPageErrors:newErrors(mark)}
    report.outputOccupied.push(row)
    console.log('DESKTOP_OUTPUT_OCCUPIED_FALLBACK_OK ' + JSON.stringify(row))
    assert.deepEqual(newErrors(mark), [], occupied + ': outer DSH must have no page errors after targeted fallback')
  }

  // ---- Parent iCode shortcutConfig missing while outer dshIcode is usable ----
  await resetDsh()
  const removedConfig = await page.evaluate(() => {
    window.__T31_SAVED_SHORTCUT_CONFIG__ = window.dshIcode.shortcutConfig
    const before = typeof window.dshIcode.shortcutConfig
    window.dshIcode.shortcutConfig = undefined
    return {before, after:typeof window.dshIcode.shortcutConfig}
  })
  assert.deepEqual(removedConfig, {before:'function', after:'undefined'})
  const shortcutOpen = await openIcode()
  const shortcutInner = await shortcutOpen.frame.evaluate(() => ({
    isIcode:window.dshIcode?.isIcode, dshDesktop:typeof window.dshDesktop,
    integration:window.dshIcode?.integration?.() || [], transportFetch:typeof window.__DSH_TRANSPORT__?.fetch, uploadFetch:typeof window.__DSH_FILE_UPLOAD__?.fetch,
    picker:typeof window.__DSH_DIRECTORY_PICKER__?.pick, hostPaths:typeof window.__DSH_HOST_PATHS__?.pathFor,
  }))
  assert.equal(shortcutInner.isIcode, true)
  assert.equal(shortcutInner.dshDesktop, 'undefined', 'missing parent.dshIcode.shortcutConfig must not build an unusable inner dshDesktop bridge')
  const shortcutDiag = shortcutInner.integration.filter(i => i.feature === 'desktop.shortcuts')
  assert.equal(shortcutDiag.length, 1, 'exactly one visible desktop.shortcuts diagnostic')
  assert.match(shortcutDiag[0].message, /快捷键父桥缺失或形状不兼容/)
  assert.match(shortcutDiag[0].message, /原生快捷键与 iCode 菜单仍可用/)
  assert.equal(featureCounts(shortcutInner.integration), 0, 'shortcut bridge loss must not break other DSH inner slots')
  assert.equal(shortcutInner.transportFetch, 'function')
  assert.equal(shortcutInner.uploadFetch, 'function')
  assert.equal(shortcutInner.picker, 'function')
  assert.equal(shortcutInner.hostPaths, 'function')
  const shortcutWarnings = warningsSince(shortcutOpen.mark, 'desktop.shortcuts')
  assert.equal(shortcutWarnings.length, 1, JSON.stringify(shortcutWarnings))
  assert.match(shortcutWarnings[0].text, /快捷键父桥缺失/)
  await sendIcode('T31-ICODE-SHORTCUT-PARENT-MISSING')
  assert.deepEqual(newErrors(shortcutOpen.mark), [])
  // Return to outer DSH through the real Desktop tabs and use its original agent.
  await shortcutOpen.ic.locator('[data-backend=dsh]').first().click()
  await page.locator('#dsh-icode-view').waitFor({state:'hidden'})
  assert.equal(await page.locator('#root').evaluate(n => n.inert), false)
  await sendOuterDsh('T31-DSH-AFTER-SHORTCUT-PARENT-MISSING')
  await page.evaluate(() => { window.dshIcode.shortcutConfig = window.__T31_SAVED_SHORTCUT_CONFIG__ })
  report.shortcutParentMissing = {removedConfig, inner:shortcutInner, diagnostic:shortcutDiag, warning:shortcutWarnings[0].text,
    icodeSend:true, outerDshAgentCall:true, pageErrors:newErrors(shortcutOpen.mark)}
  console.log('DESKTOP_SHORTCUT_PARENT_MISSING_OK ' + JSON.stringify(report.shortcutParentMissing))

  // ---- Real late removal of outer __ModuleLoader__ (narrow real evidence) ----
  await resetDsh()
  const loaderRemoval = await page.evaluate(() => {
    const before = {type:typeof window.__ModuleLoader__, keys:window.__ModuleLoader__ ? Object.keys(window.__ModuleLoader__).sort() : null}
    const deleted = delete window.__ModuleLoader__
    return {before, deleted, after:{exists:'__ModuleLoader__' in window, type:typeof window.__ModuleLoader__}}
  })
  assert.deepEqual(loaderRemoval.before, {type:'object', keys:['create','load','mode','pendingQueue']})
  assert.deepEqual(loaderRemoval.after, {exists:false, type:'undefined'})
  const loaderMark = {err:pageErrors.length, con:consoleMessages.length}
  // After outer modules already loaded, late removal must not break opening a
  // fresh real iframe/plugin. Pre-load missing/deformed loader guard is covered
  // by VM tests; removal before DSH boot is the host shell's own boundary.
  await page.locator('[data-backend=icode]').first().click()
  const loaderIc = page.frameLocator('#dsh-icode-view')
  await loaderIc.getByText('ic-test', {exact:true}).first().waitFor({timeout:15000})
  const loaderInner = await frameNow().evaluate(() => ({isIcode:window.dshIcode?.isIcode,
    innerLoader:{exists:!!window.__ModuleLoader__, mode:window.__ModuleLoader__?.mode, load:typeof window.__ModuleLoader__?.load},
    trap:window.__T31_TRAP__, slotDiagnostics:window.dshIcode?.integration?.().filter(i => i.feature?.startsWith('slot.')).length || 0}))
  assert.equal(loaderInner.isIcode, true)
  assert.equal(loaderInner.innerLoader.exists, true)
  assert.deepEqual(newErrors(loaderMark), [], 'late outer loader removal must not page-error')
  assert.equal(loaderInner.slotDiagnostics, 0)
  await delay(500)
  report.lateLoaderRemoval = {removal:loaderRemoval, inner:loaderInner, pageErrors:newErrors(loaderMark)}
  console.log('DESKTOP_LATE_LOADER_REMOVAL_OK ' + JSON.stringify(report.lateLoaderRemoval))

  assert.deepEqual(pageErrors, [], 'real Desktop probe must finish with no engine/page errors: ' + JSON.stringify(pageErrors))
  console.log('REAL_DESKTOP_FAULTS_OK ' + JSON.stringify({node:report.node, desktop:report.desktop,
    baselineOuterKeys:report.baseline.outerGlobals.map(g => [g.name, g.exists]),
    baselineOutputs:report.baseline.inner.outputs,
    parentTransportFaults:report.parentTransportFaults.map(r => ({fault:r.fault, notice:r.outer.notices, warning:r.warning, dshOriginalAgentCall:r.dshOriginalAgentCall})),
    immutableParentGlobals:Object.fromEntries(Object.entries(report.immutableParentGlobals).map(([k, v]) => [k, {descriptor:v.descriptor, frozen:v.frozen, deleteBlocked:v.attempts.deleteStillPresent, assignBlocked:v.attempts.assignStillOriginal, defineBlocked:v.attempts.defineStillOriginal, nestedBlocked:v.attempts.nestedStillSame}])),
    outputRepairs:report.outputRepairs.map(r => ({fault:r.fault, isIcode:true, transportFetch:r.repairedOutputs.transport.fetch, uploadFetch:r.repairedOutputs.upload.fetch, modelCallSent:r.modelCallSent, pageErrors:r.pageErrors.length})),
    outputOccupied:report.outputOccupied.map(r => ({occupied:r.occupied, notice:r.outer.notices, warning:r.warning, outerDshAgentCall:r.outerDshAgentCall, innerAfter:r.innerAfter})),
    shortcutParentMissing:{dshDesktop:report.shortcutParentMissing.inner.dshDesktop, diagnostic:report.shortcutParentMissing.diagnostic,
      transportFetch:report.shortcutParentMissing.inner.transportFetch, uploadFetch:report.shortcutParentMissing.inner.uploadFetch,
      icodeSend:report.shortcutParentMissing.icodeSend, outerDshAgentCall:report.shortcutParentMissing.outerDshAgentCall},
    lateOuterModuleLoaderRemoval:{removed:!report.lateLoaderRemoval.removal.after.exists, innerLoaderMode:report.lateLoaderRemoval.inner.innerLoader.mode, isIcode:report.lateLoaderRemoval.inner.isIcode},
    totalPageErrors:pageErrors.length}))
} catch (error) {
  failed = error
  console.error('REAL_DESKTOP_FAULTS_FAIL', error?.stack || error)
  console.error('DESKTOP_PARTIAL', JSON.stringify({scenarios:report.parentTransportFaults.length, repairs:report.outputRepairs.length, occupied:report.outputOccupied.length, pageErrors, consoleTail:consoleMessages.slice(-12)}))
  if (page) { try { console.error('DOM_SNAPSHOT', await page.evaluate(() => ({title:document.title, rootInert:document.getElementById('root')?.inert, panel:!!document.getElementById('dsh-icode-view'), body:document.body.innerText.slice(0,700)}))) } catch {} }
} finally {
  try { await stop() } catch (e) { console.error('STOP_WARN', e?.message || e) }
  fx.close()
}
if (failed) process.exitCode = 1
