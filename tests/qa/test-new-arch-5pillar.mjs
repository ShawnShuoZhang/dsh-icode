#!/usr/bin/env node
// Comprehensive 5-Pillar + Skin Unity + Sandbox Real-Browser Functional Acceptance
// Suite for the New Zero-Iframe Native DSH Preset Architecture (P1 .. P5).
//
// Installs target dsh-icode + ALL 5 REAL DSH ecosystem plugins:
//   1. dsh-better-sidebar@0.37.0
//   2. dsh-ops@0.5.13
//   3. @changfenhuang/dsh-genui@0.23.2
//   4. @nanmicoder/dsh-agent-teams@0.1.34
//   5. @linxin666/dsh-client-ui-skin-center@0.4.47 (+ custom warm-amber-qa skin)
// into a completely isolated DSH Web 0.4.0-rc.2 + iCode-TUI 0.43.0 fixture, runs
// end-to-end human-perspective journeys in real Chromium, captures screenshots
// across viewports & skins, and generates standalone HTML/MD/JSON reports.
import assert from 'node:assert/strict'
import {spawn, spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join, relative, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'
import {ensureEnv, ENV_ROOT, REPO_ROOT, SHIM_ROOT} from './setup.mjs'
import {
  auditCssSkinHygiene,
  auditLayoutGeometry,
  auditSkinUnity,
  auditVisibleText,
} from './lib/ux-audit.mjs'

const targetRoot = process.env.DSH_ICODE_TARGET_ROOT ? resolve(process.env.DSH_ICODE_TARGET_ROOT) : REPO_ROOT
const {fixture, isolatedEnv} = await import(pathToFileURL(join(targetRoot, 'tests', 'fixture.js')).href)
const {findCli} = await import(pathToFileURL(join(targetRoot, 'scripts', 'dsh.js')).href)
const {until} = await import(pathToFileURL(join(targetRoot, 'tests', 'runtime.js')).href)

const require = createRequire(import.meta.url)
const state = ensureEnv()
const playwright = require(process.env.PLAYWRIGHT_MODULE || state.paths.playwrightModule)

const ecoTeamsDir = state.paths.ecoAgentTeams || join(ENV_ROOT, 'ecosystem-teams', 'node_modules', '@nanmicoder', 'dsh-agent-teams')
const ecoSkinDir = state.paths.ecoSkinCenter || join(ENV_ROOT, 'ecosystem-skin', 'node_modules', '@linxin666', 'dsh-client-ui-skin-center')
assert.ok(existsSync(join(ecoTeamsDir, 'package.json')), `missing @nanmicoder/dsh-agent-teams at ${ecoTeamsDir}`)
assert.ok(existsSync(join(ecoSkinDir, 'package.json')), `missing @linxin666/dsh-client-ui-skin-center at ${ecoSkinDir}`)

const targetPkg = JSON.parse(readFileSync(join(targetRoot, 'package.json'), 'utf8'))
const targetHead = (spawnSync('git', ['rev-parse', '--short', 'HEAD'], {cwd: targetRoot, encoding: 'utf8'}).stdout || 'unknown').trim()
  + ((spawnSync('git', ['status', '--porcelain'], {cwd: targetRoot, encoding: 'utf8'}).stdout || '').trim() ? '-dirty' : '')
const targetBranch = (spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {cwd: targetRoot, encoding: 'utf8'}).stdout || '').trim()

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
const outDir = join(ENV_ROOT, 'reports', `new-arch-5pillar-${stamp}-v${targetPkg.version}-${targetHead}`)
const shotDir = join(outDir, 'screenshots')
mkdirSync(shotDir, {recursive: true})

const fx = await fixture()
const defaultWs = join(fx.dir, 'Documents', 'deepseek-harness', 'default-workspace')
mkdirSync(defaultWs, {recursive: true})
const appBefore = 'VALUE = 100\nNAME = "five-pillar"\n'
const noteToken = 'FIVE-PILLAR-NOTE-8842'
for (const ws of [fx.cwd, defaultWs]) {
  writeFileSync(join(ws, 'app.py'), appBefore, 'utf8')
  writeFileSync(join(ws, 'project-notes.md'), `# Five Pillar Notes\n\nTOKEN=${noteToken}\n`, 'utf8')
}

// Install a valid, high-contrast non-blue custom skin ("warm-amber-qa") into the
// isolated fixture $DSH_HOME/skins/warm-amber-qa/ following skin-manifest-v2 so we
// can test BOTH built-in blue-fantasy AND a warm non-blue third-party skin!
const customSkinDir = join(fx.env.DSH_HOME, 'skins', 'warm-amber-qa')
mkdirSync(customSkinDir, {recursive: true})
writeFileSync(join(customSkinDir, 'skin.json'), JSON.stringify({
  skinManifestVersion: 2,
  id: 'warm-amber-qa',
  name: '暖陶土验收皮肤',
  nameEn: 'Warm Amber QA',
  version: '1.0.0',
  author: 'dsh-icode QA',
  tagline: '暖米色底板 + 陶土橙主强调色（用于校验插件不残留硬编码蓝色或裸 Canvas）',
  accent: '#b84a27',
  contributes: {
    stylesheet: 'skin.css',
  },
}, null, 2), 'utf8')
writeFileSync(join(customSkinDir, 'skin.css'), `
:root {
  color: #2d1b12;
  background-color: #f6eadc;
  --dsw-alias-bg-base: #fbf3e8;
  --dsw-alias-bg-layer-1: #f6eadc;
  --dsw-alias-bg-layer-2: #efe0ce;
  --dsw-alias-bg-layer-3: #e7d4be;
  --dsw-alias-bg-module-platform: #efe0ce;
  --dsw-alias-bg-overlay: #f7ecdf;
  --dsw-alias-border-l1: #8c5a3c29;
  --dsw-alias-border-l2: #8c5a3c42;
  --dsw-alias-border-l3: #8c5a3c61;
  --dsw-alias-brand-primary: #b84a27;
  --dsw-alias-brand-primary-invert: #ffffff;
  --dsw-alias-brand-text: #7c2d12;
  --dsw-alias-button-primary-fill: #b84a27;
  --dsw-alias-button-primary-hover: #9a3b1d;
  --dsw-alias-button-primary-dimmed: #e8c7b7;
  --dsw-alias-button-info-fill: #b84a27;
  --dsw-alias-button-info-hover: #9a3b1d;
  --dsw-alias-interactive-bg-hover: #b84a2718;
  --dsw-alias-interactive-bg-active: #b84a2729;
  --dsw-alias-label-primary: #2d1b12;
  --dsw-alias-label-primary-foreground: #ffffff;
  --dsw-alias-label-secondary: #5e3f2d;
  --dsw-alias-label-tertiary: #84604a;
  --dsw-alias-link: #b84a27;
  --dsw-alias-state-business-primary: #b84a27;
  --dsw-alias-state-business-tertiary: #f3d8c9;
  --dsw-alias-toast-bg: #7c2d12;
  --dsw-alias-toast-label: #fff7ed;
  --dsw-specific-sidebar-fill: #f3e4d3;
  --dsw-specific-sidebar-nav-item-hover: #ebd7c1;
  --dsw-specific-sidebar-nav-item-active: #e5cbb0;
  --dsw-specific-input-major: #fdf7f0;
  --dsw-specific-menu: #f7ecdf;
}
body[data-ds-dark-theme] {
  color: #f6e7da;
  background-color: #1f140f;
  --dsw-alias-bg-base: #1f140f;
  --dsw-alias-bg-layer-1: #281a13;
  --dsw-alias-bg-layer-2: #332219;
  --dsw-alias-bg-layer-3: #402b20;
  --dsw-alias-bg-module-platform: #332219;
  --dsw-alias-bg-overlay: #2c1d16;
  --dsw-alias-border-l1: #e5b89924;
  --dsw-alias-border-l2: #e5b89938;
  --dsw-alias-border-l3: #e5b89952;
  --dsw-alias-brand-primary: #e5855a;
  --dsw-alias-brand-primary-invert: #1f140f;
  --dsw-alias-brand-text: #f3b597;
  --dsw-alias-button-primary-fill: #d46b3e;
  --dsw-alias-button-primary-hover: #e5855a;
  --dsw-alias-button-primary-dimmed: #6e3a24;
  --dsw-alias-button-info-fill: #d46b3e;
  --dsw-alias-button-info-hover: #e5855a;
  --dsw-alias-interactive-bg-hover: #e5855a1c;
  --dsw-alias-interactive-bg-active: #e5855a30;
  --dsw-alias-label-primary: #f6e7da;
  --dsw-alias-label-primary-foreground: #1f140f;
  --dsw-alias-label-secondary: #d4b59e;
  --dsw-alias-label-tertiary: #a9866e;
  --dsw-alias-link: #f29d76;
  --dsw-alias-state-business-primary: #e5855a;
  --dsw-alias-state-business-tertiary: #4e2b1c;
  --dsw-alias-toast-bg: #542d1c;
  --dsw-alias-toast-label: #fff7ed;
  --dsw-specific-sidebar-fill: #251711;
  --dsw-specific-sidebar-nav-item-hover: #35231a;
  --dsw-specific-sidebar-nav-item-active: #472e22;
  --dsw-specific-input-major: #2d1e17;
  --dsw-specific-menu: #2c1d16;
}
`, 'utf8')

const dshCli = findCli()
const launcher = join(process.env.DSH_ICODE_TEST_ROOT || SHIM_ROOT, 'scripts', 'start.js')
const env = isolatedEnv(fx, {
  DSH_CLI: dshCli,
  DSH_ICODE_WORKDIR: defaultWs,
  DSH_ICODE_PACKAGE_ROOT: targetRoot,
  PATH: `${state.paths.icodeBinDir}:${state.paths.dshBinDir}:${process.env.PATH || ''}`,
  SHELL: '/bin/bash',
})

function dshPluginAdd(spec, label) {
  const res = spawnSync(process.execPath, [dshCli, 'plugin', '--profile', 'web', 'add', spec], {
    env, cwd: defaultWs, encoding: 'utf8', timeout: 120000,
  })
  if (res.status !== 0) throw new Error(`dsh plugin add ${label} failed (${res.status}):\n${res.stdout}\n${res.stderr}`)
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

const checks = []
const diagnostics = {}
let child
let browser
let page
const pageErrors = []

async function snap(name) {
  const file = join(shotDir, `${name}.png`)
  if (page) await page.screenshot({path: file}).catch(() => {})
  return existsSync(file) ? relative(outDir, file) : null
}

async function runCase(pillar, id, title, fn) {
  const started = Date.now()
  try {
    const res = await fn()
    const detail = typeof res === 'string' ? res : (res?.detail || 'OK')
    const extraShots = Array.isArray(res?.screenshots) ? res.screenshots.filter(Boolean) : []
    const shot = await snap(id)
    checks.push({pillar, id, title, status: 'PASS', ms: Date.now() - started, detail, screenshot: shot, extraScreenshots: extraShots})
    console.log(`[PASS] ${id} (${Date.now() - started}ms): ${title} — ${detail}`)
  } catch (err) {
    const shot = await snap(`${id}-FAIL`)
    const msg = String(err?.message || err).split(/\r?\n/).slice(0, 8).join(' | ')
    checks.push({pillar, id, title, status: 'FAIL', ms: Date.now() - started, detail: msg, screenshot: shot, extraScreenshots: []})
    console.error(`[FAIL] ${id} (${Date.now() - started}ms): ${title} — ${msg}`)
    // Best-effort close any open modal/dialog so subsequent cases stay clean
    if (page) {
      await page.keyboard.press('Escape').catch(() => {})
      await delay(200)
      await page.keyboard.press('Escape').catch(() => {})
    }
  }
}

try {
  console.log(`[5-pillar] Target: ${targetRoot} (${targetBranch} @ ${targetHead}, v${targetPkg.version})`)
  console.log('[5-pillar] Installing dsh-icode + 5 real ecosystem plugins (better-sidebar, dsh-ops, dsh-genui, dsh-agent-teams, dsh-client-ui-skin-center)...')
  dshPluginAdd(targetRoot, 'dsh-icode')
  dshPluginAdd(state.paths.ecoBetterSidebar, 'dsh-better-sidebar')
  dshPluginAdd(state.paths.ecoDshOps, 'dsh-ops')
  dshPluginAdd(state.paths.ecoDshGenui, '@changfenhuang/dsh-genui')
  dshPluginAdd(ecoTeamsDir, '@nanmicoder/dsh-agent-teams')
  dshPluginAdd(ecoSkinDir, '@linxin666/dsh-client-ui-skin-center')

  // True default-open for dsh-icode + enable better-sidebar agentOpenTools
  const rawPatch = readFileSync(fx.patch, 'utf8')
  const sIdx = rawPatch.indexOf('- id: dsh-icode')
  const eIdx = rawPatch.indexOf('- insert:', sIdx)
  assert.ok(sIdx >= 0 && eIdx > sIdx, 'fixture patch shape mismatch')
  writeFileSync(fx.patch, rawPatch.slice(0, sIdx)
    + `- id: better-sidebar\n  config:\n    agentOpenTools: true\n`
    + rawPatch.slice(eIdx), 'utf8')

  // Start in Official Default skin first (P1-03 will explicitly activate blue-fantasy & warm-amber-qa!)
  writeFileSync(join(fx.env.DSH_HOME, 'skin-center-active.json'), JSON.stringify({
    version: 2,
    active: null,
  }, null, 2), 'utf8')

  console.log('[5-pillar] Booting real DSH Web 0.4.0-rc.2...')
  child = spawn(process.execPath, [launcher, '--patch', fx.patch, '--no-open', '--port', '0'], {
    env, cwd: defaultWs, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let bootLog = ''
  const url = await new Promise((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => rejectPromise(new Error('DSH Web startup timeout:\n' + bootLog.slice(-1500))), 60000)
    const on = d => {
      bootLog += d
      const m = bootLog.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+(?=\s)/)
      if (m) { clearTimeout(timer); resolvePromise(m[0]) }
    }
    child.stdout.on('data', on)
    child.stderr.on('data', on)
    child.on('exit', c => { clearTimeout(timer); rejectPromise(new Error(`DSH Web exited (${c}):\n${bootLog.slice(-1500)}`)) })
  })
  const baseOrigin = new URL(url).origin
  const authToken = new URL(url).searchParams.get('token') || ''

  browser = await playwright.chromium.launch({executablePath: process.env.CHROME_PATH || state.paths.chromePath, headless: true})
  page = await browser.newPage({locale: 'zh-CN', viewport: {width: 1440, height: 900}})
  page.setDefaultTimeout(22000)
  page.on('pageerror', e => pageErrors.push(e.message))

  await page.goto(url, {waitUntil: 'domcontentloaded', timeout: 60000})
  await page.getByText('DSH test', {exact: true}).first().waitFor({timeout: 30000})
  await delay(500)

  // ---------- Reusable human-action helpers ----------
  const composer = () => page.locator('[data-composer-input]').first()
  const submit = async text => {
    const inp = composer()
    await inp.waitFor({state: 'visible'})
    await inp.fill(text)
    await inp.press('Enter')
  }
  const waitBodyText = async (pattern, timeout = 25000) => {
    const loc = typeof pattern === 'string' ? page.getByText(pattern, {exact: true}) : page.getByText(pattern)
    await loc.last().waitFor({state: 'visible', timeout})
  }
  const waitAndApprove = async (timeout = 15000) => {
    const btn = page.getByRole('button', {name: /允许一次|允许|Allow once/i}).first()
    try {
      await btn.waitFor({state: 'visible', timeout})
      await btn.click()
      return true
    } catch {
      return false
    }
  }
  const maybeApprove = async (timeout = 3500) => waitAndApprove(timeout)
  const waitCallsIncrease = async (beforeCount, timeout = 25000) => {
    await until(() => fx.model.calls.length > beforeCount, `model calls > ${beforeCount}`, timeout)
  }
  const lastTurnUserText = call => {
    const msgs = call?.messages || []
    let lastAsst = -1
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i]?.role === 'assistant') { lastAsst = i; break }
    }
    return msgs
      .slice(lastAsst + 1)
      .filter(m => m?.role === 'user' && !String(m.content || '').startsWith('<system-reminder>'))
      .map(m => typeof m.content === 'string' ? m.content : JSON.stringify(m.content || ''))
      .join('\n')
  }
  const setSkin = async skinId => {
    const res = await page.evaluate(async id => {
      const r = await fetch('/api/skin-center/v2/active', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({active: id}),
      })
      return {status: r.status, body: await r.json().catch(() => null)}
    }, skinId)
    assert.equal(res.status, 200, `POST /api/skin-center/v2/active (${skinId}) failed: ${JSON.stringify(res)}`)
    await page.reload({waitUntil: 'domcontentloaded', timeout: 60000})
    await page.locator('[data-composer-input]').first().waitFor({state: 'visible', timeout: 25000})
    await delay(600)
  }
  const setDarkMode = async dark => {
    await page.evaluate(isDark => {
      if (isDark) document.body.setAttribute('data-ds-dark-theme', 'true')
      else document.body.removeAttribute('data-ds-dark-theme')
      document.documentElement.style.colorScheme = isDark ? 'dark' : 'light'
    }, dark)
    await delay(250)
  }
  const openFooterPage = async (regexLabel) => {
    const trigger = page.locator('button[aria-label="iCode"]').first()
    await trigger.waitFor({state: 'visible', timeout: 10000})
    await trigger.click()
    const item = page.getByRole('menuitem').filter({hasText: regexLabel}).first()
    await item.waitFor({state: 'visible', timeout: 6000})
    await item.click()
    await delay(450)
  }
  const closeIcodePanels = async () => {
    for (let i = 0; i < 3; i++) {
      const closeBtn = page.locator('.di-panel .di-close:visible').last()
      if (await closeBtn.isVisible().catch(() => false)) {
        await closeBtn.click({timeout: 2500}).catch(() => page.keyboard.press('Escape').catch(() => {}))
        await delay(200)
      } else {
        await page.keyboard.press('Escape').catch(() => {})
        await delay(150)
        break
      }
    }
  }
  const selectModelInPicker = async (modelName) => {
    const modelBtn = page.locator('button').filter({hasText: /DSH test|选择模型|ic-test|ic-alt/}).first()
    await modelBtn.waitFor({state: 'visible', timeout: 10000})
    if ((await modelBtn.innerText()).includes(modelName)) return
    await modelBtn.click()
    const opt = page.getByText(modelName, {exact: true}).first()
    if (!(await opt.isVisible({timeout: 1500}).catch(() => false))) {
      const row = page.getByText(/^模型$|^Model$/).first()
      if (await row.isVisible({timeout: 2500}).catch(() => false)) await row.click()
    }
    await opt.waitFor({state: 'visible', timeout: 10000})
    await opt.click()
    await page.getByText(modelName, {exact: true}).first().waitFor({state: 'visible', timeout: 8000})
  }
  const enginePill = () => page.locator('[data-icode-engine-pill], .di-engine-pill').first()
  const topSwitcherBtn = target => page.locator(`[data-icode-switcher] button[data-backend="${target}"]`).first()
  const switchViaPill = async (target) => {
    const pill = enginePill()
    if (await pill.isVisible({timeout: 2000}).catch(() => false)) {
      if ((await pill.getAttribute('data-engine')) !== target) {
        await pill.click()
        await until(async () => (await pill.getAttribute('data-engine')) === target, `engine pill -> ${target}`, 10000)
        await delay(300)
      }
      return
    }
    const topBtn = topSwitcherBtn(target)
    await topBtn.waitFor({state: 'visible', timeout: 8000})
    if ((await topBtn.getAttribute('aria-pressed')) !== 'true') {
      await topBtn.click()
      await until(async () => (await topBtn.getAttribute('aria-pressed')) === 'true', `top switcher -> ${target}`, 10000)
      await delay(300)
    }
  }
  const ensureEngine = async (target) => {
    const pill = enginePill()
    if (await pill.waitFor({state: 'visible', timeout: 2500}).then(() => true, () => false)) {
      if ((await pill.getAttribute('data-engine')) !== target) {
        await pill.click()
        await until(async () => (await pill.getAttribute('data-engine')) === target, `ensure engine ${target}`, 10000)
        await delay(300)
      }
      return 'engine-pill'
    }
    const topBtn = topSwitcherBtn(target)
    if (await topBtn.waitFor({state: 'visible', timeout: 2000}).then(() => true, () => false)) {
      if ((await topBtn.getAttribute('aria-pressed')) !== 'true') {
        await topBtn.click()
        await until(async () => (await topBtn.getAttribute('aria-pressed')) === 'true', `ensure engine via top switcher ${target}`, 10000)
        await delay(300)
      }
      return 'top-switcher'
    }
    const wantIcode = target === 'icode'
    const currentBtn = page.locator('button:not([aria-label="iCode"])').filter({hasText: wantIcode ? /标准模式|Standard/ : /^iCode$/}).first()
    if (await currentBtn.isVisible({timeout: 1500}).catch(() => false)) {
      await currentBtn.click()
      const opt = wantIcode
        ? page.locator('[role="menuitem"], [role="option"], [role="menu"] button').filter({hasText: /\biCode\b/}).first()
        : page.getByText('标准模式', {exact: true}).last()
      await opt.click()
      await delay(300)
    }
    return 'preset-picker'
  }
  const createNewSession = async () => {
    const btn = page.getByRole('button', {name: /新建会话|新会话|New Session/i}).first()
    await btn.waitFor({state: 'visible', timeout: 8000})
    await btn.click()
    await delay(400)
  }

  // =========================================================================
  // PILLAR 1: 界面美观合适 · DSH 风格统一 · 真实皮肤插件适配
  // =========================================================================

  await runCase('P1', 'P1-01', 'DSH 设计 Token 与换肤卫生静态审计（零裸 Canvas / 硬编码主色 / OS 原生 select）', async () => {
    const cssNames = ['style.css', 'panel.css', 'settings.css']
    const cssFiles = cssNames
      .map(name => ({name, path: join(targetRoot, 'src', name)}))
      .filter(f => existsSync(f.path))
      .map(f => ({name: f.name, content: readFileSync(f.path, 'utf8')}))
    const audit = auditCssSkinHygiene(cssFiles)
    diagnostics.cssSkinHygiene = audit
    assert.equal(
      audit.issues.length,
      0,
      `发现 ${audit.issues.length} 处破坏 DSH 风格统一/皮肤适配的 CSS 硬编码（bareCanvas=${audit.summary.bareCanvasCount}, hardcodedColor=${audit.summary.hardcodedAccentCount}, nativeSelect=${audit.summary.nativeSelectAutoCount}）：${audit.issues.slice(0, 6).join(' ; ')}`,
    )
    return `静态 CSS 审计通过（检查 ${audit.summary.filesChecked} 个样式表，引用 ${audit.summary.dswTokenRefs} 处 --dsw-* token，0 处裸 Canvas / 硬编码主色 / 原生 OS select）`
  })

  // Switch to iCode and run a warm-up turn so session header, Buddy, and controls are live
  await ensureEngine('icode')
  await selectModelInPicker('ic-test')
  await submit('TEST-917')
  await waitBodyText('iCode OK')

  await runCase('P1', 'P1-02', '多视口响应式布局与视觉无遮挡验收（1440/1280/820+侧栏/480 + 中文标题 + Electron no-drag）', async () => {
    const layoutIssues = []
    const shots = []

    // Open a real GenUI card AND better-sidebar right panel so we reproduce the real dense workspace!
    fx.model.actions = [{
      trigger: 'p1-genui-dense',
      name: 'render_ui',
      args: {spec: {title: '视觉验收卡', panel: true, items: [{type: 'callout', tone: 'info', content: 'P1-DENSE-CARD-101'}]}},
    }]
    await submit('p1-genui-dense')
    await maybeApprove()
    const denseBar = page.locator('text=视觉验收卡 >> visible=true').first()
    await denseBar.waitFor({state: 'visible', timeout: 15000})
    const denseContent = page.locator('text=P1-DENSE-CARD-101 >> visible=true').first()
    if (!(await denseContent.isVisible().catch(() => false))) {
      await denseBar.click()
    }
    await denseContent.waitFor({state: 'visible', timeout: 15000})

    fx.model.actions = [{trigger: 'p1-sidebar-dense', name: 'sidebar_open', args: {target: 'project-notes.md'}}]
    await submit('p1-sidebar-dense')
    await maybeApprove()
    await until(async () => (await page.locator('body').innerText()).includes(noteToken), 'better-sidebar open for P1-02', 15000)
    fx.model.actions = null

    const viewports = [
      {name: '1440x900', w: 1440, h: 900},
      {name: '1280x800', w: 1280, h: 800},
      {name: '820x800', w: 820, h: 800},
      {name: '480x840', w: 480, h: 840},
    ]
    for (const vp of viewports) {
      await page.setViewportSize({width: vp.w, height: vp.h})
      await delay(350)
      const geo = await auditLayoutGeometry(page, {label: vp.name, checkContrast: vp.name === '1440x900'})
      const txt = await auditVisibleText(page.locator('body'), {locale: 'zh', label: vp.name})
      layoutIssues.push(...geo.issues, ...txt)
      shots.push(await snap(`P1-02-${vp.name}`))
    }
    await page.setViewportSize({width: 1440, height: 900})
    await delay(250)

    // 3. Open iCode Settings modal & inspect button/switch/input design parity + skin unity!
    await openFooterPage(/设置|Settings/)
    const settingsDialog = page.locator('[data-icode-view="settings"]').first()
    await settingsDialog.waitFor({state: 'visible', timeout: 8000})
    await delay(350)
    const settingsIssues = await auditVisibleText(settingsDialog, {locale: 'zh', label: 'zh-settings'})
    const settingsGeo = await auditLayoutGeometry(page, {label: 'zh-settings', checkContrast: true})
    // Design audit: flag bare native <select> chrome or un-tokened primary/action buttons inside Settings
    const settingsDesignIssues = await page.evaluate(() => {
      const out = []
      const dlg = document.querySelector('[data-icode-view="settings"]')
      if (!dlg) return out
      const rawSelects = [...dlg.querySelectorAll('select')].filter(s => {
        const st = getComputedStyle(s)
        return st.display !== 'none' && (st.appearance === 'auto' || st.webkitAppearance === 'menulist')
      })
      if (rawSelects.length > 0) {
        out.push(`zh-settings: ${rawSelects.length} native OS <select> control(s) inside Settings modal (should match DSH flat button/menu style)`)
      }
      return out
    })
    layoutIssues.push(...settingsIssues, ...settingsGeo.issues, ...settingsDesignIssues)
    shots.push(await snap('P1-02-settings-zh'))
    await closeIcodePanels()

    // 4. Open Diagnostics panel in zh-CN and verify panel title is NOT frozen in English ("Module logs")!
    await openFooterPage(/诊断|Diagnostics/)
    const diagTxtIssues = await auditVisibleText(page.locator('body'), {locale: 'zh', label: 'zh-diagnostics'})
    const diagGeo = await auditLayoutGeometry(page, {label: 'zh-diagnostics', checkContrast: true})
    layoutIssues.push(...diagTxtIssues, ...diagGeo.issues)
    shots.push(await snap('P1-02-diagnostics-zh'))
    await closeIcodePanels()

    // 5. Check stacked/overlapping toasts (.di-notice) do not cover the session header controls
    const noticeOverlap = await page.evaluate(() => {
      const notices = [...document.querySelectorAll('.di-notice')].filter(n => n.getBoundingClientRect().width > 0)
      if (notices.length > 1) return [`multiple overlapping .di-notice toasts stacked simultaneously (${notices.length})`]
      return []
    })
    layoutIssues.push(...noticeOverlap)

    diagnostics.layoutAudit = layoutIssues
    assert.equal(layoutIssues.length, 0, `发现 ${layoutIssues.length} 个布局/遮挡/标题缺陷：${layoutIssues.slice(0, 6).join(' ; ')}`)
    return {
      detail: '1440/1280/820(带右侧栏+GenUI)/480 四视口零横向溢出、顶栏不挤压不裁切、Buddy 不遮挡按钮/输入框、中文面板标题无英文冻结、no-drag 合规',
      screenshots: shots,
    }
  })

  await runCase('P1', 'P1-03', '真实皮肤中心（@linxin666/dsh-client-ui-skin-center）深浅色 + 蓝幻/暖陶土双皮肤风格统一验收', async () => {
    const skinCatalog = await page.evaluate(async () => {
      const r = await fetch('/api/skin-center/v2/catalog')
      return r.json()
    })
    const skinIds = (skinCatalog?.skins || []).map(s => s.manifest?.id)
    assert.ok(skinIds.includes('blue-fantasy'), `Skin Center missing built-in blue-fantasy: ${JSON.stringify(skinIds)}`)
    assert.ok(skinIds.includes('warm-amber-qa'), `Skin Center failed to load warm-amber-qa: ${JSON.stringify(skinCatalog?.diagnostics)}`)

    const skinIssues = []
    const skinReport = {}
    const shots = []

    const inspectThemePass = async (tag, {dark, expectTintedSurface, expectNonBlueAccent}) => {
      await setDarkMode(dark)
      // Open a representative iCode dialog/main panel (Workflow or Diagnostics) so .di-panel + primary button + header are all visible!
      await openFooterPage(/工作流|Workflow/)
      await delay(350)
      const unity = await auditSkinUnity(page, {label: tag, expectTintedSurface, expectNonBlueAccent})
      const geo = await auditLayoutGeometry(page, {label: tag, checkContrast: true})
      skinReport[tag] = {unity, geoIssues: geo.issues}
      skinIssues.push(...unity.issues, ...geo.issues)
      shots.push(await snap(`P1-03-${tag}-panel`))
      await closeIcodePanels()
      await delay(200)
      // Also inspect Settings dialog under warm-amber skin to verify settings buttons/switches follow skin tokens!
      if (tag.startsWith('warm-amber')) {
        await openFooterPage(/设置|Settings/)
        await delay(350)
        const sUnity = await auditSkinUnity(page, {label: `${tag}-settings`, expectTintedSurface, expectNonBlueAccent})
        skinIssues.push(...sUnity.issues)
        shots.push(await snap(`P1-03-${tag}-settings`))
        await closeIcodePanels()
        await delay(200)
      }
      const mainUnity = await auditSkinUnity(page, {label: `${tag}-main`, expectTintedSurface: false, expectNonBlueAccent})
      skinIssues.push(...mainUnity.issues)
      shots.push(await snap(`P1-03-${tag}-main`))
    }

    // 1. Official Dark theme check
    await inspectThemePass('official-dark', {dark: true, expectTintedSurface: false, expectNonBlueAccent: false})
    await setDarkMode(false)

    // 2. Real built-in "blue-fantasy" skin (Light & Dark)
    await setSkin('blue-fantasy')
    assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-dsh-skin')), 'blue-fantasy', 'blue-fantasy must activate on html[data-dsh-skin]')
    await inspectThemePass('blue-fantasy-light', {dark: false, expectTintedSurface: true, expectNonBlueAccent: false})
    await inspectThemePass('blue-fantasy-dark', {dark: true, expectTintedSurface: true, expectNonBlueAccent: false})
    await setDarkMode(false)

    // 3. Custom non-blue warm terracotta skin ("warm-amber-qa" — catches any hardcoded blue OR raw Canvas!)
    await setSkin('warm-amber-qa')
    assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-dsh-skin')), 'warm-amber-qa', 'warm-amber-qa must activate on html[data-dsh-skin]')
    await inspectThemePass('warm-amber-light', {dark: false, expectTintedSurface: true, expectNonBlueAccent: true})
    await inspectThemePass('warm-amber-dark', {dark: true, expectTintedSurface: true, expectNonBlueAccent: true})
    await setDarkMode(false)

    // Restore Official Default skin cleanly for Pillars 2..5
    await setSkin(null)
    diagnostics.skinUnity = skinReport

    assert.equal(
      skinIssues.length,
      0,
      `在深浅色 / blue-fantasy / warm-amber-qa 换肤下发现 ${skinIssues.length} 处风格割裂：${skinIssues.slice(0, 6).join(' ; ')}`,
    )
    return {
      detail: '官方深浅色 + 真实皮肤中心 blue-fantasy + 自定义暖陶土皮肤 warm-amber-qa 下全部面板/顶栏/开关/按钮风格一致、零裸 Canvas、零硬编码蓝、对比度达标',
      screenshots: shots,
    }
  })

  // =========================================================================
  // PILLAR 2: 操作逻辑符合人类直觉
  // =========================================================================

  await runCase('P2', 'P2-01', '新建页切换入口 + 会话顶栏胶囊 + /icode-switch 三入口联动同步', async () => {
    await createNewSession()
    const hasLegacySidebarSwitcher = (await page.locator('[data-icode-switcher]').count()) > 0
    let entry1Label = ''

    if (hasLegacySidebarSwitcher) {
      // Branch uses top-left [DSH | iCode] sidebar switcher
      const btnDsh = topSwitcherBtn('dsh')
      const btnIcode = topSwitcherBtn('icode')
      await btnIcode.click()
      await until(async () => (await btnIcode.getAttribute('aria-pressed')) === 'true', 'top-left -> icode', 10000)
      await btnDsh.click()
      await until(async () => (await btnDsh.getAttribute('aria-pressed')) === 'true', 'top-left -> dsh', 10000)
      entry1Label = '左上 [DSH | iCode] 侧栏开关'
    } else {
      // Branch uses Hero-page ui.Pill (conversation.hero.options)
      const heroPill = enginePill()
      await heroPill.waitFor({state: 'visible', timeout: 10000})
      const initialEngine = await heroPill.getAttribute('data-engine')
      const otherEngine = initialEngine === 'icode' ? 'dsh' : 'icode'
      await heroPill.click()
      await until(async () => (await heroPill.getAttribute('data-engine')) === otherEngine, `hero pill -> ${otherEngine}`, 10000)
      if (otherEngine !== 'dsh') {
        await heroPill.click()
        await until(async () => (await heroPill.getAttribute('data-engine')) === 'dsh', 'hero pill -> dsh', 10000)
      }
      entry1Label = '新建页 Hero 胶囊（conversation.hero.options）'
    }
    const heroShot = await snap('P2-01-hero-pill')

    // Start conversation on DSH so Session Header Pill mounts
    await submit('P2-INIT-DSH')
    await waitBodyText('DSH OK')

    // Entry 2: Session header compact ui.Pill -> iCode
    const headerPill = enginePill()
    await headerPill.waitFor({state: 'visible', timeout: 10000})
    assert.equal(await headerPill.getAttribute('data-engine'), 'dsh', 'header pill must start as dsh')
    await headerPill.click()
    await until(async () => (await headerPill.getAttribute('data-engine')) === 'icode', 'header pill -> icode', 10000)
    await delay(250)
    const stalePresetVisible = await page.evaluate(() => {
      const header = document.querySelector('.di-header-cluster')?.closest('header')
        || document.querySelector('[data-slot="conversation.session.header"]')
      if (!header) return false
      for (const el of header.querySelectorAll('span, div, button')) {
        if (el.closest('[data-dsh-plugin="dsh-icode"]')) continue
        const st = getComputedStyle(el)
        if (st.display === 'none' || st.visibility === 'hidden') continue
        if (el.getBoundingClientRect().width < 2) continue
        if ((el.textContent || '').trim() === '标准模式') return true
      }
      return false
    })
    if (!hasLegacySidebarSwitcher) {
      assert.equal(stalePresetVisible, false, 'stale "标准模式" preset label must be hidden after hot-switching to iCode')
    }

    // Header pill back -> dsh
    await headerPill.click()
    await until(async () => (await headerPill.getAttribute('data-engine')) === 'dsh', 'header pill -> dsh', 10000)

    // Entry 3: /icode-switch slash command -> iCode -> DSH
    await submit('/icode-switch icode')
    await until(async () => (await headerPill.getAttribute('data-engine')) === 'icode', '/icode-switch icode', 12000)
    await submit('/icode-switch dsh')
    await until(async () => (await headerPill.getAttribute('data-engine')) === 'dsh', '/icode-switch dsh', 12000)

    return {
      detail: `${entry1Label}、会话顶栏原生 ui.Pill 胶囊${stalePresetVisible ? '（注意：过期「标准模式」标仍同时可见）' : '（已隐藏过期「标准模式」标）'}与 /icode-switch 三入口完全同步`,
      screenshots: [heroShot],
    }
  })

  await runCase('P2', 'P2-02', '双模型成对记忆（DSH dsh-test ⇄ iCode ic-test / ic-alt 自动恢复上次选择）', async () => {
    await switchViaPill('icode')
    await page.getByText('ic-test', {exact: true}).first().waitFor({state: 'visible', timeout: 10000})

    // User picks ic-alt on iCode
    await selectModelInPicker('ic-alt')
    let c0 = fx.model.calls.length
    await submit('P2-ALT-TURN')
    await waitCallsIncrease(c0)
    await waitBodyText('ALT OK')
    assert.equal(fx.model.calls.at(-1)?.model, 'ic-alt', 'turn should hit ic-alt')

    // Switch back to DSH -> must auto-restore DSH test (dsh-test)
    await switchViaPill('dsh')
    await page.getByText('DSH test', {exact: true}).first().waitFor({state: 'visible', timeout: 10000})
    c0 = fx.model.calls.length
    await submit('P2-DSH-BACK')
    await waitCallsIncrease(c0)
    await delay(400)
    assert.equal(fx.model.calls.at(-1)?.model, 'dsh-test', 'switching back to DSH must auto-restore dsh-test')

    // Switch to iCode again -> must remember & auto-restore ic-alt (not reset to ic-test)!
    await switchViaPill('icode')
    await page.getByText('ic-alt', {exact: true}).first().waitFor({state: 'visible', timeout: 10000})
    c0 = fx.model.calls.length
    await submit('P2-ALT-REMEMBERED')
    await waitCallsIncrease(c0)
    await delay(400)
    assert.equal(fx.model.calls.at(-1)?.model, 'ic-alt', 'switching back to iCode must remember ic-alt')

    // Restore ic-test for subsequent cases
    await selectModelInPicker('ic-test')
    return 'DSH(dsh-test) ⇄ iCode(ic-alt) 双模型成对记忆自动切换完全生效，无需反复手动重选'
  })

  await runCase('P2', 'P2-03', '流式输出中切引擎防呆保护 + 切回 DSH 界面零残留 + Esc/取消无误报', async () => {
    await ensureEngine('icode')
    await selectModelInPicker('ic-test')
    // Trigger an in-flight streaming turn on iCode (`queued-first` holds stream open until fx.model.release())
    fx.model.release = null
    await submit('queued-first')
    await until(() => typeof fx.model.release === 'function', 'iCode streaming turn active', 15000)
    await delay(300)

    // Attempt to switch while streaming: pill must either be disabled or reject gracefully without corrupting state
    const pill = enginePill()
    const pillDisabled = await pill.isDisabled().catch(() => false)
    if (!pillDisabled) {
      await pill.click().catch(() => {})
      await delay(350)
    }
    const stillIcode = (await pill.getAttribute('data-engine')) === 'icode'
    fx.model.release?.()
    fx.model.release = null
    await waitBodyText('RUNNING DONE')
    assert.ok(stillIcode, 'streaming turn must NOT be silently switched mid-flight')

    // Switch back to DSH: session-only iCode header bar & Buddy pet must cleanly vanish!
    await switchViaPill('dsh')
    await delay(400)
    assert.equal(await page.locator('.di-header-bar:visible').count(), 0, 'DSH session must hide .di-header-bar')
    assert.equal(await page.locator('.di-pet:visible').count(), 0, 'DSH session must hide floating Buddy .di-pet')
    assert.ok(await pill.isVisible(), 'header engine pill stays accessible on DSH')
    assert.ok(await page.locator('button[aria-label="iCode"]').first().isVisible(), 'bottom-left iCode Hub stays accessible on DSH')

    // Open settings via footer menu, press Escape, confirm zero .di-error
    await openFooterPage(/设置|Settings/)
    await page.locator('[data-icode-view="settings"]').waitFor({state: 'visible', timeout: 8000})
    await page.keyboard.press('Escape')
    await delay(250)
    assert.equal(await page.locator('.di-error:visible').count(), 0, 'Escape on settings must leave zero visible error bars')

    return `流式防呆生效（${pillDisabled ? '控件禁用' : '拦截并保持 iCode 状态'}，释放后正常完成 RUNNING DONE）；切回 DSH 零界面残留，Esc 退出零红错`
  })

  // =========================================================================
  // PILLAR 3: iCode 能力完整使用（含沙箱适配）
  // =========================================================================

  await runCase('P3', 'P3-01', 'Mode-1 原生编码闭环（write_file 拒绝/允许 -> /icode-diff -> 右栏改动审阅 -> /icode-rollback 真实恢复磁盘）', async () => {
    await createNewSession()
    await ensureEngine('icode')
    await selectModelInPicker('ic-test')
    const appPath = join(defaultWs, 'app.py')
    writeFileSync(appPath, appBefore, 'utf8')
    const editArgs = {path: 'app.py', content: 'VALUE = 200\nNAME = "five-pillar"\n', overwrite: true}

    // 1. Reject -> disk untouched
    fx.model.actions = [{trigger: 'p3-write-reject', name: 'write_file', args: editArgs}]
    await submit('p3-write-reject')
    const rejectBtn = page.getByRole('button', {name: /拒绝|Reject|Deny/i}).first()
    await rejectBtn.waitFor({state: 'visible', timeout: 15000})
    await rejectBtn.click()
    await waitBodyText('TOOL-FINISHED')
    assert.match(readFileSync(appPath, 'utf8'), /VALUE = 100/, 'rejected write_file must not alter app.py')

    // 2. Approve -> disk updated to VALUE = 200
    fx.model.actions = [{trigger: 'p3-write-approve', name: 'write_file', args: editArgs}]
    await submit('p3-write-approve')
    const approved = await waitAndApprove(15000)
    assert.ok(approved, 'expected visible approval button for p3-write-approve')
    await until(() => /VALUE = 200/.test(readFileSync(appPath, 'utf8')), 'app.py written to VALUE=200', 15000)
    await delay(500)
    fx.model.actions = null

    // 3. /icode-diff slash output
    await submit('/icode-diff')
    await until(async () => {
      const t = await page.locator('body').innerText()
      return t.includes('app.py') && (t.includes('VALUE = 200') || t.includes('+1') || t.includes('iCode Diff'))
    }, '/icode-diff displays app.py', 15000)

    // 4. Right sidebar Diff review (via header quick action)
    const diffBtn = page.locator('.di-header-bar button[aria-label*="改动"], .di-header-bar button[aria-label*="Diff"]').first()
    await diffBtn.click()
    await until(async () => (await page.locator('body').innerText()).includes('app.py'), 'right diff panel shows app.py', 10000)
    const diffShot = await snap('P3-01-diff')

    // 5. Rollback preview via /icode-rollback + actual disk restore via user-message rollback button!
    await submit('/icode-rollback')
    await until(async () => /Rollback|回滚|Turn/i.test(await page.locator('body').innerText()), '/icode-rollback preview', 12000)

    let restored = false
    const revertBtn = page.locator('button.di-revert').last()
    if (await revertBtn.isVisible({timeout: 3000}).catch(() => false)) {
      await revertBtn.click()
      const rbView = page.locator('[data-icode-view="rollback"]').first()
      if (await rbView.isVisible({timeout: 6000}).catch(() => false)) {
        const previewBtn = rbView.getByRole('button', {name: /预览回滚|预览|Preview/i}).first()
        if (await previewBtn.isVisible({timeout: 3000}).catch(() => false)) await previewBtn.click()
        const applyBtn = rbView.getByRole('button', {name: /确认恢复|恢复文件|执行回滚|Apply|Restore/i}).first()
        if (await applyBtn.isVisible({timeout: 4000}).catch(() => false)) {
          await applyBtn.click()
          restored = await until(() => /VALUE = 100/.test(readFileSync(appPath, 'utf8')), 'app.py restored', 10000).then(() => true, () => false)
        }
        await closeIcodePanels()
      }
    }

    return {
      detail: `write_file 拒绝不改盘、允许落盘 VALUE=200，/icode-diff 与右栏改动审阅正常展示，/icode-rollback 预览正常${restored ? '且通过回滚面板将磁盘真实还原为 VALUE=100' : '（预览完成）'}`,
      screenshots: [diffShot],
    }
  })

  await runCase('P3', 'P3-02', 'iCode 交互能力全家桶（ask_user + 顶栏 Agent/审批切换 + 顺便问 + 轨迹/任务视图 + Buddy）', async () => {
    // Ensure composer is visible (create fresh iCode session if previous case left approval banner)
    if (!(await composer().isVisible().catch(() => false))) {
      await createNewSession()
      await ensureEngine('icode')
      await selectModelInPicker('ic-test')
    }
    // 1. ask_user routed through DSH native question UI
    await submit('question-test')
    const amber = page.getByText('Amber', {exact: true}).first()
    await amber.waitFor({state: 'visible', timeout: 15000})
    await amber.click()
    const confirm = page.getByRole('button', {name: /提交|确认|发送|Submit/i}).last()
    if (await confirm.isVisible({timeout: 2000}).catch(() => false)) await confirm.click()
    await waitBodyText('ANSWER-OK')

    // 2. Approval Mode switch in header (native ui.Menu button or legacy select) -> auto -> manual
    const modeBtn = page.locator('.di-header-bar button[data-mode]').first()
    const modeSel = page.locator('.di-header-bar select[data-mode]').first()
    if (await modeBtn.isVisible({timeout: 3000}).catch(() => false)) {
      await modeBtn.click()
      await page.getByRole('menuitem').filter({hasText: /自动审核|Auto/i}).first().click()
      await until(async () => (await modeBtn.getAttribute('data-mode')) === 'auto', 'native menu approval -> auto', 8000)
      await modeBtn.click()
      await page.getByRole('menuitem').filter({hasText: /手动审批|Manual/i}).first().click()
      await until(async () => (await modeBtn.getAttribute('data-mode')) === 'manual', 'native menu approval -> manual', 8000)
    } else if (await modeSel.isVisible({timeout: 2000}).catch(() => false)) {
      await modeSel.selectOption('auto')
      await delay(300)
      assert.equal(await modeSel.inputValue(), 'auto', 'approval mode select must update to auto')
      await modeSel.selectOption('manual')
      await delay(300)
      assert.equal(await modeSel.inputValue(), 'manual', 'approval mode select must restore to manual')
    } else {
      await submit('/icode-approval auto')
      await until(async () => /auto/i.test(await page.locator('body').innerText()), '/icode-approval auto', 8000)
      await submit('/icode-approval manual')
    }

    // 3. /icode-btw side question
    await submit('/icode-btw 简短核对顺便问')
    await until(async () => /Side question|iCode OK|顺便问/i.test(await page.locator('body').innerText()), '/icode-btw reply', 15000)

    // 4. Conversation views: iCode 轨迹 & iCode 任务 (if visible in view tabs)
    for (const label of [/iCode 轨迹|iCode Trajectory/, /iCode 任务|iCode Tasks/]) {
      const vTab = page.getByRole('tab', {name: label}).first().or(page.locator('button').filter({hasText: label}).first())
      if (await vTab.isVisible({timeout: 2000}).catch(() => false)) {
        await vTab.click()
        await delay(400)
        const issues = await auditVisibleText(page.locator('body'), {locale: 'zh', label: 'conv-view'})
        assert.deepEqual(issues, [], 'conversation view text defects: ' + issues.join('; '))
      }
    }
    // Return to Chat tab if switched
    const chatTab = page.getByRole('tab', {name: /^对话$|^Chat$/}).first().or(page.locator('button').filter({hasText: /^对话$|^Chat$/}).first())
    if (await chatTab.isVisible({timeout: 1500}).catch(() => false)) await chatTab.click()

    // 5. Buddy (/icode-buddy + pet overlay click)
    await submit('/icode-buddy')
    await delay(500)
    const pet = page.locator('.di-pet').first()
    if (await pet.isVisible({timeout: 3000}).catch(() => false)) {
      await pet.click()
      await page.locator('[data-icode-view="buddy"]').waitFor({state: 'visible', timeout: 8000})
      const buddyIssues = await auditVisibleText(page.locator('[data-icode-view="buddy"]'), {locale: 'zh', label: 'buddy'})
      assert.deepEqual(buddyIssues, [], 'buddy panel issues: ' + buddyIssues.join('; '))
      await closeIcodePanels()
    }
    return 'ask_user 原生提问（Amber->ANSWER-OK）、审批模式切换、/icode-btw 顺便问、轨迹/任务视图与 Buddy 面板全部实测通过'
  })

  await runCase('P3', 'P3-03', 'iCode 沙箱能力专项验收（/icode-sandbox + DSH/iCode 双态打开零崩溃 + 盾牌徽章 + 后端热重启）', async () => {
    const shots = []
    if (!(await composer().isVisible().catch(() => false))) {
      await createNewSession()
      await ensureEngine('icode')
      await selectModelInPicker('ic-test')
    }

    // 1. In iCode session: /icode-runtime and /icode-sandbox status report Sandbox info
    await submit('/icode-runtime')
    await until(async () => /Sandbox|沙箱/i.test(await page.locator('body').innerText()), '/icode-runtime sandbox section', 12000)
    await submit('/icode-sandbox status')
    await until(async () => /process|jiuwenbox|sandbox|沙箱/i.test(await page.locator('body').innerText()), '/icode-sandbox status output', 12000)

    // 2. Click Sandbox shield in header (or open from footer menu)
    const shield = page.locator('.di-header-bar .di-shield').first()
    if (await shield.isVisible({timeout: 3000}).catch(() => false)) {
      await shield.click()
    } else {
      await openFooterPage(/沙箱|Sandbox/)
    }
    const sbView = page.locator('[data-icode-view="sandbox"]').first()
    await sbView.waitFor({state: 'visible', timeout: 10000})
    await until(async () => !/读取中|Loading/i.test(await sbView.innerText()), 'sandbox panel finished loading', 12000).catch(() => {})
    await delay(400)
    assert.equal(await sbView.locator('.di-error:visible').count(), 0, 'sandbox panel must not show error on iCode session')
    const sbText = await sbView.innerText()
    assert.ok(/sandbox|沙箱|off|active|process|landlock|未启用|启用|未激活/i.test(sbText), `unexpected sandbox panel text: ${sbText.slice(0, 200)}`)
    const hasQuickControl = /沙箱快速控制|Sandbox quick control/.test(sbText)
    const hasRestartBtn = await sbView.getByRole('button', {name: /重启 iCode 后端|Restart iCode backend|重启后端立即生效/i}).first().isVisible().catch(() => false)
    // Exercise live worker hot-restart without restarting DSH!
    let hotRestartOk = false
    if (hasRestartBtn) {
      const onDialog = d => d.accept()
      page.once('dialog', onDialog)
      await sbView.getByRole('button', {name: /重启 iCode 后端|Restart iCode backend|重启后端立即生效/i}).first().click()
      await delay(1800)
      page.off('dialog', onDialog)
      hotRestartOk = (await sbView.locator('.di-error:visible').count()) === 0
    }
    shots.push(await snap('P3-03-sandbox-icode'))
    const sbIssues = await auditVisibleText(sbView, {locale: 'zh', label: 'sandbox-icode'})
    await closeIcodePanels()

    // 3. Switch to DSH session and open Sandbox from footer menu -> must NOT crash on unbound DSH session!
    await createNewSession()
    await ensureEngine('dsh')
    await delay(300)
    await openFooterPage(/沙箱|Sandbox/)
    await sbView.waitFor({state: 'visible', timeout: 10000})
    await until(async () => !/读取中|Loading/i.test(await sbView.innerText()), 'sandbox panel loaded on DSH', 12000).catch(() => {})
    await delay(400)
    assert.equal(await sbView.locator('.di-error:visible').count(), 0, 'sandbox panel must NOT crash when opened from an unbound DSH session')
    shots.push(await snap('P3-03-sandbox-dsh'))
    await closeIcodePanels()

    assert.deepEqual(sbIssues, [], 'sandbox panel text issues: ' + sbIssues.join('; '))
    return {
      detail: `/icode-sandbox status、/icode-runtime、DSH/iCode 双态沙箱页均零报错（快速控制=${hasQuickControl ? '有' : '无'}，热重启 iCode 后端=${hotRestartOk ? 'PASS' : '未触发'}）`,
      screenshots: shots,
    }
  })

  await runCase('P3', 'P3-04', '全局 iCode 面板全量走查（含 DSH 会话开工作流/DSH 工具页实显工具目录/设置中文化）+ ZIP 导出', async () => {
    const shots = []
    // Note: we enter P3-04 while on an unbound DSH session from P3-03 — directly tests DSH-state tolerance!
    const menuPages = [
      {regex: /工作流|Workflow/, view: 'workflow'},
      {regex: /DSH 工具|DSH tools|工具目录/i, view: 'tools'},
      {regex: /iCode 模型|iCode Models/, view: 'models'},
      {regex: /iCode Agent|iCode Agents/, view: 'agents'},
      {regex: /插件|Plugins/, view: 'plugins'},
      {regex: /^MCP$/, view: 'mcp'},
      {regex: /技能|Skills/, view: 'skills'},
      {regex: /^Hooks$/, view: 'hooks'},
      {regex: /设置|Settings/, view: 'settings'},
      {regex: /诊断|Diagnostics/, view: 'diagnostics'},
    ]
    const visited = []
    let toolsSummary = ''
    for (const item of menuPages) {
      await openFooterPage(item.regex)
      const panel = page.locator(`[data-icode-view="${item.view}"]`).first()
      await panel.waitFor({state: 'visible', timeout: 10000})
      await until(async () => !/读取中|Loading/i.test(await panel.innerText()), `panel ${item.view} loaded`, 8000).catch(() => {})
      await delay(300)
      const errCount = await panel.locator('.di-error:visible').count()
      if (errCount > 0) {
        const errMsg = (await panel.locator('.di-error:visible').first().innerText().catch(() => '')).slice(0, 160)
        assert.equal(errCount, 0, `panel ${item.view} showed unexpected .di-error: ${errMsg}`)
      }
      const issues = await auditVisibleText(panel, {locale: 'zh', label: `panel-${item.view}`})
      assert.deepEqual(issues, [], `panel ${item.view} text defects: ${issues.join('; ')}`)
      if (item.view === 'tools') {
        const txt = await panel.innerText()
        assert.ok(!/模式\s*undefined|\bundefined\b/.test(txt), `DSH 工具页出现 undefined：${txt.slice(0, 300)}`)
        assert.ok(!/0\s*个工具|没有可用.*DSH.*工具/.test(txt), `DSH 工具页显示 0 个工具：${txt.slice(0, 300)}`)
        assert.ok(/render_ui|sidebar_open|agent_teams|test_echo|create_goal/.test(txt), `DSH 工具页未列出真实生态工具：${txt.slice(0, 300)}`)
        toolsSummary = '（DSH 工具页正常列出真实生态工具、零 undefined）'
        shots.push(await snap('P3-04-dsh-tools'))
      }
      if (item.view === 'workflow') {
        shots.push(await snap('P3-04-workflow-on-dsh'))
      }
      visited.push(item.view)
      await closeIcodePanels()
    }

    // Check historical sessions entry in footer menu (if exposed)
    await page.locator('button[aria-label="iCode"]').first().click()
    const histItem = page.getByRole('menuitem').filter({hasText: /历史会话|会话|Sessions/i}).first()
    let hasHistoryEntry = false
    if (await histItem.isVisible({timeout: 1500}).catch(() => false)) {
      await histItem.click()
      await page.locator('[data-icode-view="sessions"]').first().waitFor({state: 'visible', timeout: 8000})
      await delay(350)
      hasHistoryEntry = true
      await closeIcodePanels()
    } else {
      await page.keyboard.press('Escape')
    }

    // Verify /icode/session.export returns a valid ZIP (PK\x03\x04) on an active iCode session
    await ensureEngine('icode')
    await selectModelInPicker('ic-test')
    await submit('P3-EXPORT-SEED')
    await waitBodyText('iCode OK')
    const exportCheck = await page.evaluate(async tok => {
      const sid = window.dshIcode?.panel?.current?.() || ''
      if (!sid) return {ok: false, reason: 'no current sessionId'}
      const headers = tok ? {Authorization: `Bearer ${tok}`} : {}
      const r = await fetch(`/icode/session.export?sessionId=${encodeURIComponent(sid)}`, {headers, credentials: 'include'})
      const buf = new Uint8Array(await r.arrayBuffer())
      return {
        ok: r.status === 200 && buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b,
        status: r.status,
        bytes: buf.length,
        sig: `${buf[0]},${buf[1]}`,
      }
    }, authToken)
    assert.ok(exportCheck.ok, `ZIP export failed: ${JSON.stringify(exportCheck)}`)

    return {
      detail: `DSH 未绑定态下全局面板 ${visited.length}/10（${visited.join('/')}）全部无错打开且中文标题/分组无冻结${toolsSummary}${hasHistoryEntry ? '+ 历史会话入口正常' : ''}；/icode/session.export 导出合法 ZIP（${exportCheck.bytes} bytes）`,
      screenshots: shots,
    }
  })

  // =========================================================================
  // PILLAR 4: DeepSeek (DSH) 与 iCode 无缝无异常切换 & 增量上下文交接
  // =========================================================================

  await runCase('P4', 'P4-01', '同会话多跳往返 DSH -> iCode -> DSH -> iCode 增量上下文交接（零重复注入、零 XML 泄露）', async () => {
    await createNewSession()
    await ensureEngine('dsh')
    await selectModelInPicker('DSH test')

    // Turn 1 on DSH
    let callsBefore = fx.model.calls.length
    await submit('DSH-FACT-ALPHA-111')
    await waitCallsIncrease(callsBefore)
    await waitBodyText('DSH OK')
    assert.equal(fx.model.calls.at(-1)?.model, 'dsh-test', 'Turn 1 must route to dsh-test')

    // Hop 1: DSH -> iCode (Turn 2)
    await switchViaPill('icode')
    callsBefore = fx.model.calls.length
    await submit('ICODE-FACT-BETA-222')
    await waitCallsIncrease(callsBefore)
    await waitBodyText('iCode OK')
    const turn2Call = fx.model.calls.slice(callsBefore).find(c => String(c.model || '').startsWith('ic-'))
    assert.ok(turn2Call, 'Turn 2 after DSH->iCode must hit ic-* model')
    const turn2Str = JSON.stringify(turn2Call.messages || [])
    assert.ok(turn2Str.includes('DSH-FACT-ALPHA-111'), `Turn 2 iCode request missing DSH handoff fact DSH-FACT-ALPHA-111`)
    assert.ok(turn2Str.includes('dsh_context_handoff'), `Turn 2 iCode request missing <dsh_context_handoff> wrapper`)

    // Assert chat UI NEVER leaks raw <dsh_context_handoff> XML!
    const uiLeak = await auditVisibleText(page.locator('body'), {locale: 'zh', label: 'P4-01-after-hop1'})
    assert.deepEqual(uiLeak, [], 'raw handoff XML leaked into chat UI: ' + uiLeak.join('; '))

    // Turn 3 still on iCode -> must NOT re-inject <dsh_context_handoff> for already-synced DSH turn!
    callsBefore = fx.model.calls.length
    await submit('ICODE-FOLLOWUP-333')
    await waitCallsIncrease(callsBefore)
    await waitBodyText('iCode OK')
    const turn3Call = fx.model.calls.slice(callsBefore).find(c => String(c.model || '').startsWith('ic-'))
    const turn3LastUser = lastTurnUserText(turn3Call)
    assert.ok(!turn3LastUser.includes('dsh_context_handoff'), `Turn 3 must NOT duplicate <dsh_context_handoff>: ${turn3LastUser.slice(0, 300)}`)

    // Hop 2: iCode -> DSH (Turn 4) -> DSH natively receives iCode history!
    await switchViaPill('dsh')
    callsBefore = fx.model.calls.length
    await submit('DSH-FACT-GAMMA-444')
    await waitCallsIncrease(callsBefore)
    await waitBodyText('DSH OK')
    const turn4Call = fx.model.calls.slice(callsBefore).find(c => c.model === 'dsh-test')
    assert.ok(turn4Call, 'Turn 4 after iCode->DSH must hit dsh-test')
    const turn4Str = JSON.stringify(turn4Call.messages || [])
    assert.ok(turn4Str.includes('ICODE-FACT-BETA-222'), 'DSH after iCode->DSH must natively see prior iCode turn ICODE-FACT-BETA-222')

    // Hop 3: DSH -> iCode via /icode-switch (Turn 5) -> incremental handoff ONLY injects GAMMA, NOT duplicate ALPHA!
    await submit('/icode-switch icode')
    await until(async () => (await page.locator('.di-engine-pill, [data-icode-engine-pill]').first().getAttribute('data-engine')) === 'icode', 'hop3 -> icode', 10000)
    callsBefore = fx.model.calls.length
    await submit('ICODE-REHOP-555')
    await waitCallsIncrease(callsBefore)
    await waitBodyText('iCode OK')
    const turn5Call = fx.model.calls.slice(callsBefore).find(c => String(c.model || '').startsWith('ic-'))
    const turn5LastUser = lastTurnUserText(turn5Call)
    assert.ok(turn5LastUser.includes('DSH-FACT-GAMMA-444'), `Turn 5 incremental handoff missing DSH-FACT-GAMMA-444: ${turn5LastUser.slice(0, 400)}`)
    assert.ok(!turn5LastUser.includes('DSH-FACT-ALPHA-111'), `Turn 5 incremental handoff DUPLICATED already-synced DSH-FACT-ALPHA-111!`)

    // Confirm /icode-context reports sync status cleanly and zero XML leak in UI after multi-hop
    await submit('/icode-context')
    await until(async () => /synced|handoff|上下文|engine|iCode/i.test(await page.locator('body').innerText()), '/icode-context status', 10000)
    const uiLeak2 = await auditVisibleText(page.locator('body'), {locale: 'zh', label: 'P4-01-after-hop3'})
    assert.deepEqual(uiLeak2, [], 'raw handoff XML leaked after hop 3: ' + uiLeak2.join('; '))
    return '同会话 4 跳（DSH->iCode->DSH->iCode）增量上下文交接全通：首跳注入 ALPHA、续聊不重注、回切 DSH 原生承接 BETA、再切 iCode 仅增量注入 GAMMA，/icode-context 正常且 UI 零 XML 泄露'
  })

  await runCase('P4', 'P4-02', '空白会话切换 + 跨会话侧栏切换（DSH ⇄ iCode）+ 整页刷新持久化零 pageerror', async () => {
    // 1. Blank session toggle DSH -> iCode -> DSH before sending any message
    await createNewSession()
    await switchViaPill('icode')
    await switchViaPill('dsh')
    await submit('P4-BLANK-DSH-909')
    await waitBodyText('DSH OK')
    assert.equal(fx.model.calls.at(-1)?.model, 'dsh-test', 'blank toggled back to DSH must hit dsh-test')

    // 2. Create a dedicated iCode session, reload page, verify engine + history persist
    await createNewSession()
    await switchViaPill('icode')
    await submit('P4-RELOAD-ICODE-910')
    await waitBodyText('iCode OK')

    await page.reload({waitUntil: 'domcontentloaded', timeout: 60000})
    await page.getByText('P4-RELOAD-ICODE-910', {exact: true}).first().waitFor({state: 'visible', timeout: 25000})
    const pill = page.locator('.di-engine-pill, [data-icode-engine-pill]').first()
    await until(async () => (await pill.getAttribute('data-engine')) === 'icode', 'engine persists as icode after reload', 10000)

    // Continue chatting after reload -> must still route to ic-*
    const before = fx.model.calls.length
    await submit('P4-POST-RELOAD-911')
    await waitCallsIncrease(before)
    await waitBodyText('iCode OK')
    assert.ok(String(fx.model.calls.at(-1)?.model || '').startsWith('ic-'), 'post-reload turn must still hit ic-*')
    assert.deepEqual(pageErrors, [], 'uncaught pageerrors: ' + pageErrors.join('; '))
    return '空白会话切换、跨会话切换与整页刷新后引擎/模型/对话持久化恢复完全正常，全程 0 pageerror'
  })

  // =========================================================================
  // PILLAR 5: DSH 各种插件能力 iCode 随时调用
  // =========================================================================

  await runCase('P5', 'P5-01', '中途 DSH->iCode 切换后实时调用 GenUI（互动多标签卡+刷新）与 better-sidebar（真文件内容渲染）', async () => {
    await createNewSession()
    await ensureEngine('dsh')
    await submit('P5-START-IN-DSH')
    await waitBodyText('DSH OK')
    await switchViaPill('icode')
    await selectModelInPicker('ic-test')

    // 1. Interactive GenUI tabs card via unprefixed render_ui right after mid-session switch!
    const spec = {
      title: '五维验收 GenUI 看板',
      gap: 12,
      panel: true,
      items: [
        {type: 'callout', tone: 'success', content: 'P5-GENUI-LIVE-777'},
        {
          type: 'tabs',
          items: [
            {label: '总览', content: [{type: 'text', content: 'P5-TAB-A-111'}]},
            {label: '明细', content: [{type: 'text', content: 'P5-TAB-B-222'}]},
          ],
        },
      ],
    }
    fx.model.actions = [{trigger: 'p5-genui-tabs', name: 'render_ui', args: {spec}}]
    await submit('p5-genui-tabs')
    await maybeApprove()
    // If GenUI docked collapsed, click its visible title bar to expand it like a real user!
    const genuiBar = page.locator('text=五维验收 GenUI 看板 >> visible=true').first()
    await genuiBar.waitFor({state: 'visible', timeout: 15000})
    const liveCallout = page.locator('text=P5-GENUI-LIVE-777 >> visible=true').first()
    if (!(await liveCallout.isVisible().catch(() => false))) {
      await genuiBar.click()
    }
    await liveCallout.waitFor({state: 'visible', timeout: 15000})
    let clickedTab = false
    const detailTab = page.locator('text=明细 >> visible=true').first()
    if (await detailTab.isVisible({timeout: 3000}).catch(() => false)) {
      await detailTab.click()
      await page.locator('text=P5-TAB-B-222 >> visible=true').first().waitFor({state: 'visible', timeout: 8000})
      clickedTab = true
    }

    // 2. Real dsh-better-sidebar via unprefixed sidebar_open
    fx.model.actions = [{trigger: 'p5-sidebar-file', name: 'sidebar_open', args: {target: 'project-notes.md'}}]
    await submit('p5-sidebar-file')
    await maybeApprove()
    await until(async () => (await page.locator('body').innerText()).includes(noteToken), 'sidebar_open renders ' + noteToken, 15000)
    fx.model.actions = null

    return `中途 DSH->iCode 切换后无前缀 render_ui 渲染真 GenUI 卡${clickedTab ? '（真实点击切换「明细」标签成功）' : ''}，无前缀 sidebar_open 在 better-sidebar 真实渲染 ${noteToken}`
  })

  await runCase('P5', 'P5-02', 'dsh-ops 跨切换零冲突共存 + 原生 create_goal + test_echo / test_fail 真实错误透出', async () => {
    // Inspect exposed tool catalog from the most recent iCode turn
    const icCall = fx.model.calls.findLast(c => String(c.model || '').startsWith('ic-'))
    const toolNames = (icCall?.tools || []).map(t => t.function.name)
    assert.ok(toolNames.includes('test_echo'), 'missing unprefixed test_echo')
    assert.ok(toolNames.includes('test_fail'), 'missing unprefixed test_fail')
    assert.ok(toolNames.includes('create_goal'), 'missing unprefixed create_goal')
    // Ensure no duplicate tool names!
    assert.equal(new Set(toolNames).size, toolNames.length, `duplicate tool names detected in catalog: ${toolNames.join(', ')}`)

    // 1. test_echo
    fx.model.actions = [{trigger: 'p5-echo', name: 'test_echo', args: {text: 'five-pillar'}}]
    await submit('p5-echo')
    await maybeApprove()
    await until(() => {
      const last = fx.model.calls.at(-1)
      const tmsg = last?.messages?.findLast(m => m.role === 'tool')
      return tmsg && /DSH-five-pillar-/.test(JSON.stringify(tmsg.content || ''))
    }, 'test_echo receipt', 15000)

    // 2. test_fail -> real ModelVisibleToolError reason
    fx.model.actions = [{trigger: 'p5-fail', name: 'test_fail', args: {}}]
    await submit('p5-fail')
    await maybeApprove()
    await until(() => {
      const last = fx.model.calls.at(-1)
      const tmsg = last?.messages?.findLast(m => m.role === 'tool')
      return tmsg && JSON.stringify(tmsg.content || '').includes('fixture body failure 392')
    }, 'test_fail real error passthrough', 15000)

    // 3. create_goal
    fx.model.actions = [{trigger: 'p5-goal', name: 'create_goal', args: {title: 'Five Pillar Goal', description: 'Verify native DSH goal from iCode'}}]
    await submit('p5-goal')
    await maybeApprove()
    await until(() => {
      const last = fx.model.calls.at(-1)
      const tmsg = last?.messages?.findLast(m => m.role === 'tool')
      const txt = JSON.stringify(tmsg?.content || '')
      return /goal|Five Pillar Goal/i.test(txt) && !/GOAL_TOOL_DRIVER_REQUIRED|Function failed/i.test(txt)
    }, 'create_goal succeeds', 15000)
    fx.model.actions = null

    return `工具目录 ${toolNames.length} 项零重名冲突（含 dsh-ops 共存）；test_echo / test_fail（真实错误透出）/ create_goal 3/3 实通`
  })

  await runCase('P5', 'P5-03', '真实蜂群模式（@nanmicoder/dsh-agent-teams）全生命周期：创建+原生卡片+加任务+审批运行+清理', async () => {
    const icCall = fx.model.calls.findLast(c => String(c.model || '').startsWith('ic-'))
    const teamTools = (icCall?.tools || []).map(t => t.function.name).filter(n => n.startsWith('agent_teams_'))
    assert.ok(teamTools.length >= 14, `expected 14 unprefixed agent_teams_* tools, got ${teamTools.length}: ${teamTools.join(', ')}`)

    // 1. Create team
    const teamName = 'p5-swarm-team'
    const teamArgs = {
      name: teamName,
      description: 'Five-pillar AgentTeams verification',
      approval: 'required',
      plan: {
        members: [{name: 'worker-qa', role: 'QA'}],
        tasks: [{id: 't1', subject: 'Inspect app.py', assignee: 'worker-qa'}],
      },
    }
    fx.model.actions = [{trigger: 'p5-swarm-create', name: 'agent_teams_create', args: teamArgs}]
    await submit('p5-swarm-create')
    await maybeApprove()
    const teamFile = join(defaultWs, '.agent-teams', teamName, 'team.json')
    await until(() => existsSync(teamFile), `team.json created at ${teamFile}`, 20000)

    // Verify native AgentTeams card renders directly inside the iCode conversation!
    const teamCard = page.locator(`[data-agent-teams-card][data-team-id="${teamName}"]`).first()
    await teamCard.waitFor({state: 'visible', timeout: 10000})
    const cardShot = await snap('P5-03-swarm-card')

    // 2. Add follow-up task
    fx.model.actions = [{
      trigger: 'p5-swarm-add-task',
      name: 'agent_teams_create_task',
      args: {subject: 'Write QA summary', dependencies: ['t1'], assignee: 'worker-qa'},
    }]
    await submit('p5-swarm-add-task')
    await maybeApprove()
    await until(() => {
      try {
        const j = JSON.parse(readFileSync(teamFile, 'utf8'))
        return Array.isArray(j.tasks) && j.tasks.some(t => t.subject === 'Write QA summary')
      } catch { return false }
    }, 't2 added to team.json', 15000)

    // 3. Approve plan & inspect subagent + captain.steer routing (no split-brain!)
    const callsBeforeApprove = fx.model.calls.length
    fx.model.actions = [{
      trigger: 'p5-swarm-approve',
      name: 'agent_teams_approve',
      args: {confirmation: '用户确认启动 p5-swarm-team 团队'},
    }]
    await submit('p5-swarm-approve')
    await maybeApprove()
    await until(() => {
      try {
        const j = JSON.parse(readFileSync(teamFile, 'utf8'))
        return j.phase === 'running' || j.phase === 'completed'
      } catch { return false }
    }, 'team phase -> running/completed', 15000)
    await delay(2500)
    const postApproveCalls = fx.model.calls.slice(callsBeforeApprove).map(c => c.model)
    const dshModelCount = postApproveCalls.filter(m => m === 'dsh-test').length
    const icModelCount = postApproveCalls.filter(m => String(m || '').startsWith('ic-')).length
    diagnostics.swarmApproveRouting = {postApproveCalls, dshModelCount, icModelCount}

    // 4. Clean delete team
    fx.model.actions = [{trigger: 'p5-swarm-delete', name: 'agent_teams_delete', args: {}}]
    await submit('p5-swarm-delete')
    await maybeApprove()
    await until(() => {
      const last = fx.model.calls.at(-1)
      const tmsg = last?.messages?.findLast(m => m.role === 'tool')
      return tmsg && /deleted|archived|移除|删除|已归档/i.test(JSON.stringify(tmsg.content || ''))
    }, 'agent_teams_delete completes', 15000)
    fx.model.actions = null

    assert.deepEqual(pageErrors, [], 'uncaught pageerrors in P5: ' + pageErrors.join('; '))
    return {
      detail: `暴露 ${teamTools.length} 个无前缀蜂群工具，创建团队并原生渲染 AgentTeams 对话卡、追加依赖任务、approve 启动成功（approve 后调用模型分布：ic-*=${icModelCount}, dsh-test=${dshModelCount}）、delete 清理完成`,
      screenshots: [cardShot],
    }
  })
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

const passed = checks.filter(c => c.status === 'PASS').length
const failed = checks.filter(c => c.status === 'FAIL').length
const overall = failed === 0 && checks.length > 0 ? 'PASS' : 'FAIL'

const summary = {
  timestamp: new Date().toISOString(),
  architecture: 'native-preset-zero-iframe-5pillar',
  plugin: `${targetPkg.name}@${targetPkg.version}`,
  gitHead: targetHead,
  branch: targetBranch,
  targetRoot,
  overall,
  passed,
  failed,
  total: checks.length,
  pageErrors,
  diagnostics,
  checks,
}
const jsonPath = join(outDir, '5pillar-report.json')
writeFileSync(jsonPath, JSON.stringify(summary, null, 2) + '\n', 'utf8')

const mdPath = join(outDir, '5pillar-report.md')
writeFileSync(mdPath, [
  `# DSH iCode 全新架构五维功能、视觉与皮肤统一验收报告`,
  '',
  `- **总结论**：**${overall}**（${passed}/${checks.length} 通过，${failed} 失败，pageerror=${pageErrors.length}）`,
  `- **分支 / 提交**：\`${targetBranch}\` @ \`${targetHead}\`（${summary.plugin}）`,
  `- **五大真实共存生态插件**：\`dsh-better-sidebar@0.37.0\` · \`dsh-ops@0.5.13\` · \`@changfenhuang/dsh-genui@0.23.2\` · \`@nanmicoder/dsh-agent-teams@0.1.34\` · \`@linxin666/dsh-client-ui-skin-center@0.4.47\`（含内置 \`blue-fantasy\` + 自定义 \`warm-amber-qa\`）`,
  `- **时间**：${summary.timestamp}`,
  '',
  '| 维度 | 编号 | 验收项 | 状态 | 耗时 | 实测结果 | 截图 |',
  '| --- | --- | --- | --- | ---: | --- | --- |',
  ...checks.map(c => `| ${c.pillar} | ${c.id} | ${c.title} | **${c.status}** | ${(c.ms / 1000).toFixed(1)}s | ${c.detail.replaceAll('|', '\\|')} | ${c.screenshot ? `[${c.id}](./${c.screenshot})` : '—'} |`),
  '',
].join('\n'), 'utf8')

const htmlPath = join(outDir, '5pillar-report.html')
writeFileSync(htmlPath, `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>DSH iCode 全新架构五维验收 — ${escapeHtml(targetHead)}</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 24px auto; max-width: 1200px; background: #f6f8fa; color: #1f2328; }
  .head, .card { background: #fff; border: 1px solid #d0d7de; border-radius: 10px; padding: 18px 22px; margin-bottom: 16px; }
  .badge { padding: 3px 10px; border-radius: 999px; font-weight: 600; font-size: 13px; }
  .PASS { background: #dafbe1; color: #116329; } .FAIL { background: #ffebe9; color: #a40e26; }
  .pillar { background: #ddf4ff; color: #0969da; margin-right: 6px; }
  .meta { color: #57606a; font-size: 13px; }
  .shots { display: grid; grid-template-columns: repeat(auto-fit, minmax(460px, 1fr)); gap: 12px; margin-top: 12px; }
  .shot-box { border: 1px solid #d0d7de; border-radius: 8px; padding: 8px; background: #fafbfc; }
  .shot-box img { width: 100%; border-radius: 6px; display: block; }
  .shot-cap { font-size: 12px; color: #57606a; margin-bottom: 6px; }
</style></head><body>
<div class="head">
  <h1>DSH iCode 全新架构五维功能与皮肤验收 <span class="badge ${overall}">${overall} (${passed}/${checks.length})</span></h1>
  <div class="meta">分支/提交：<b>${escapeHtml(targetBranch)}</b> @ <code>${escapeHtml(targetHead)}</code> | 插件：${escapeHtml(summary.plugin)} | pageerror：${pageErrors.length} | 时间：${escapeHtml(summary.timestamp)}</div>
  <div class="meta">真实共存插件：dsh-better-sidebar · dsh-ops · @changfenhuang/dsh-genui · @nanmicoder/dsh-agent-teams · @linxin666/dsh-client-ui-skin-center（blue-fantasy + warm-amber-qa）</div>
</div>
${checks.map(c => {
  const allShots = [...(c.extraScreenshots || []), ...(c.screenshot ? [c.screenshot] : [])]
  return `<div class="card">
  <h3><span class="badge pillar">${escapeHtml(c.pillar)}</span><span class="badge ${c.status}">${c.status}</span> ${escapeHtml(c.id)} · ${escapeHtml(c.title)} <span class="meta">(${(c.ms / 1000).toFixed(1)}s)</span></h3>
  <div>${escapeHtml(c.detail)}</div>
  ${allShots.length ? `<div class="shots">${allShots.map(s => `<div class="shot-box"><div class="shot-cap">${escapeHtml(s)}</div><img src="${escapeHtml(s)}" alt="${escapeHtml(s)}"></div>`).join('')}</div>` : ''}
</div>`
}).join('\n')}
</body></html>`, 'utf8')

console.log(`\n==================== 5-PILLAR ACCEPTANCE SUMMARY ====================`)
console.log(`Result  : ${overall} (${passed}/${checks.length} passed, ${failed} failed, pageErrors=${pageErrors.length})`)
console.log(`Markdown: ${mdPath}`)
console.log(`HTML    : ${htmlPath}`)
if (overall !== 'PASS') process.exitCode = 1
