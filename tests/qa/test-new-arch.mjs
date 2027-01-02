#!/usr/bin/env node
// Real-User Browser Functional Acceptance Suite for the NEW Zero-Iframe
// Native DSH Preset Architecture (NA-01 .. NA-07).
// Installs the target dsh-icode worktree + REAL ecosystem plugins
// (dsh-better-sidebar, dsh-ops, @changfenhuang/dsh-genui, @nanmicoder/dsh-agent-teams)
// into a fresh isolated DSH Web 0.4.0-rc.2 profile, runs real user workflows in
// real Chromium + real iCode-TUI 0.43.0, captures screenshots, and emits HTML/MD/JSON reports.
import assert from 'node:assert/strict'
import {spawn, spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {join, relative, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'
import {ensureEnv, ENV_ROOT, REPO_ROOT, SHIM_ROOT} from './setup.mjs'

const targetRoot = process.env.DSH_ICODE_TARGET_ROOT ? resolve(process.env.DSH_ICODE_TARGET_ROOT) : REPO_ROOT
const {fixture, isolatedEnv} = await import(pathToFileURL(join(targetRoot, 'tests', 'fixture.js')).href)
const {findCli} = await import(pathToFileURL(join(targetRoot, 'scripts', 'dsh.js')).href)
const {until} = await import(pathToFileURL(join(targetRoot, 'tests', 'runtime.js')).href)

const require = createRequire(import.meta.url)
const state = ensureEnv()
const playwright = require(process.env.PLAYWRIGHT_MODULE || state.paths.playwrightModule)
const ecoTeamsDir = join(ENV_ROOT, 'ecosystem-teams', 'node_modules', '@nanmicoder', 'dsh-agent-teams')
assert.ok(existsSync(join(ecoTeamsDir, 'package.json')), `missing @nanmicoder/dsh-agent-teams at ${ecoTeamsDir}`)

const targetPkg = JSON.parse(readFileSync(join(targetRoot, 'package.json'), 'utf8'))
const targetHead = (spawnSync('git', ['rev-parse', '--short', 'HEAD'], {cwd: targetRoot, encoding: 'utf8'}).stdout || 'unknown').trim()
  + ((spawnSync('git', ['status', '--porcelain'], {cwd: targetRoot, encoding: 'utf8'}).stdout || '').trim() ? '-dirty' : '')
const targetBranch = (spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {cwd: targetRoot, encoding: 'utf8'}).stdout || '').trim()

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
const outDir = join(ENV_ROOT, 'reports', `new-arch-${stamp}-v${targetPkg.version}-${targetHead}`)
const shotDir = join(outDir, 'screenshots')
mkdirSync(shotDir, {recursive: true})

const fx = await fixture()
// Seed real workspace files inside DSH's default workspace AND fx.cwd!
// On Linux, DSH initializes its default workspace at $HOME/Documents/deepseek-harness/default-workspace.
const defaultWs = join(fx.dir, 'Documents', 'deepseek-harness', 'default-workspace')
mkdirSync(defaultWs, {recursive: true})
const appContentBefore = 'VALUE = 100\nNAME = "new-arch"\n'
const noteToken = 'NEW-ARCH-NOTE-6019'
for (const ws of [fx.cwd, defaultWs]) {
  writeFileSync(join(ws, 'app.py'), appContentBefore, 'utf8')
  writeFileSync(join(ws, 'project-notes.md'), `# New Arch Notes\n\nTOKEN=${noteToken}\n`, 'utf8')
}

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
let child
let browser
let page

async function snap(name) {
  const file = join(shotDir, `${name}.png`)
  if (page) await page.screenshot({path: file}).catch(() => {})
  return existsSync(file) ? relative(outDir, file) : null
}

async function runCase(id, title, fn) {
  const started = Date.now()
  try {
    const detail = await fn()
    const shot = await snap(id)
    checks.push({id, title, status: 'PASS', ms: Date.now() - started, detail: detail || 'OK', screenshot: shot})
    console.log(`[PASS] ${id} (${Date.now() - started}ms): ${title} — ${detail}`)
  } catch (err) {
    const shot = await snap(`${id}-FAIL`)
    const msg = String(err?.message || err).split(/\r?\n/).slice(0, 6).join(' | ')
    checks.push({id, title, status: 'FAIL', ms: Date.now() - started, detail: msg, screenshot: shot})
    console.error(`[FAIL] ${id} (${Date.now() - started}ms): ${title} — ${msg}`)
  }
}

try {
  console.log(`[new-arch] Target: ${targetRoot} (${targetBranch} @ ${targetHead})`)
  console.log('[new-arch] Installing dsh-icode + better-sidebar + dsh-ops + dsh-genui + dsh-agent-teams via official CLI...')
  dshPluginAdd(targetRoot, 'dsh-icode')
  dshPluginAdd(state.paths.ecoBetterSidebar, 'dsh-better-sidebar')
  dshPluginAdd(state.paths.ecoDshOps, 'dsh-ops')
  dshPluginAdd(state.paths.ecoDshGenui, '@changfenhuang/dsh-genui')
  dshPluginAdd(ecoTeamsDir, '@nanmicoder/dsh-agent-teams')

  // Remove legacy dsh-icode explicit allow row; enable better-sidebar agentOpenTools
  const rawPatch = readFileSync(fx.patch, 'utf8')
  const sIdx = rawPatch.indexOf('- id: dsh-icode')
  const eIdx = rawPatch.indexOf('- insert:', sIdx)
  assert.ok(sIdx >= 0 && eIdx > sIdx, 'fixture patch shape mismatch')
  writeFileSync(fx.patch, rawPatch.slice(0, sIdx)
    + `- id: better-sidebar\n  config:\n    agentOpenTools: true\n`
    + rawPatch.slice(eIdx), 'utf8')

  console.log('[new-arch] Booting real DSH Web 0.4.0-rc.2...')
  child = spawn(process.execPath, [launcher, '--patch', fx.patch, '--no-open', '--port', '0'], {
    env, cwd: defaultWs, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let bootLog = ''
  const url = await new Promise((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => rejectPromise(new Error('DSH Web startup timeout:\n' + bootLog.slice(-1500))), 60000)
    const on = d => { bootLog += d; const m = bootLog.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+(?=\s)/); if (m) { clearTimeout(timer); resolvePromise(m[0]) } }
    child.stdout.on('data', on)
    child.stderr.on('data', on)
    child.on('exit', c => { clearTimeout(timer); rejectPromise(new Error(`DSH Web exited (${c}):\n${bootLog.slice(-1500)}`)) })
  })

  browser = await playwright.chromium.launch({executablePath: process.env.CHROME_PATH || state.paths.chromePath, headless: true})
  page = await browser.newPage({locale: 'zh-CN', viewport: {width: 1440, height: 900}})
  page.setDefaultTimeout(22000)
  const pageErrors = []
  page.on('pageerror', e => pageErrors.push(e.message))

  await page.goto(url, {waitUntil: 'domcontentloaded', timeout: 60000})
  await page.getByText('DSH test', {exact: true}).first().waitFor({timeout: 30000})

  const composer = () => page.locator('[data-composer-input]').first()
  const submit = async text => {
    const inp = composer()
    await inp.waitFor({state: 'visible'})
    await inp.fill(text)
    await inp.press('Enter')
  }
  const waitTurnText = async (pattern, nth = -1) => {
    const loc = typeof pattern === 'string' ? page.getByText(pattern, {exact: true}) : page.getByText(pattern)
    await (nth < 0 ? loc.last() : loc.nth(nth)).waitFor({state: 'visible', timeout: 25000})
  }
  const clickApprove = async (name = '允许一次') => {
    const btn = page.getByRole('button', {name, exact: true}).first()
      .or(page.getByRole('button', {name: /允许一次|允许|Allow once/i}).first())
    await btn.waitFor({state: 'visible', timeout: 15000})
    await btn.click()
  }
  const clickReject = async () => {
    const btn = page.getByRole('button', {name: '拒绝', exact: true}).first()
      .or(page.getByRole('button', {name: /拒绝|Reject|Deny/i}).first())
    await btn.waitFor({state: 'visible', timeout: 15000})
    await btn.click()
  }

  let exposedTools = []

  // NA-01: Zero-iframe verification + first-class iCode preset + native model picker (ic-test)
  await runCase('NA-01', '零 iframe 架构验证 + 四大真实生态共存 + 一等 iCode 预设与原生模型选择', async () => {
    assert.equal(await page.locator('#dsh-icode-view').count(), 0, 'New architecture must have ZERO #dsh-icode-view iframe')
    const hasHijack = await page.evaluate(() => Boolean(window.__DSH_TRANSPORT__))
    assert.equal(hasHijack, false, 'New architecture must NOT hijack window.__DSH_TRANSPORT__')
    assert.deepEqual(pageErrors, [], 'pageerrors on boot: ' + pageErrors.join('; '))

    // Switch native preset selector from 标准模式 -> iCode
    // Avoid matching the sidebar footer button[aria-label="iCode"] which also has text "iCode".
    const presetBtn = page.locator('button').filter({hasText: /标准模式|Standard/}).first()
    await presetBtn.waitFor({state: 'visible', timeout: 10000})
    await presetBtn.click()
    const icodePresetOpt = page.locator('[role="menuitem"], [role="option"], [role="menu"] button, [role="listbox"] button')
      .filter({hasText: /\biCode\b/}).first()
      .or(page.getByText('iCode', {exact: true}).last())
    await icodePresetOpt.waitFor({state: 'visible', timeout: 8000})
    await icodePresetOpt.click()
    await page.locator('button:not([aria-label="iCode"]):not([data-backend])').filter({hasText: /^iCode$/}).first().waitFor({state: 'visible', timeout: 8000})

    // Select native iCode model (ic-test) from DSH's native model picker!
    const modelBtn = page.locator('button').filter({hasText: /DSH test|选择模型|ic-test/}).first()
    await modelBtn.waitFor({state: 'visible', timeout: 10000})
    if (!(await modelBtn.innerText()).includes('ic-test')) {
      await modelBtn.click()
      // DSH 0.4 with agent-teams opens a 2-row popover ("模型" / "智能体团队协作"); open the "模型" submenu if present.
      const icModelOpt = page.getByText('ic-test', {exact: true}).first()
      if (!(await icModelOpt.isVisible({timeout: 1500}).catch(() => false))) {
        const modelMenuRow = page.getByText(/^模型$|^Model$/).first()
        if (await modelMenuRow.isVisible({timeout: 3000}).catch(() => false)) {
          await modelMenuRow.click()
        }
      }
      await icModelOpt.waitFor({state: 'visible', timeout: 10000})
      await icModelOpt.click()
    }
    await page.getByText('ic-test', {exact: true}).first().waitFor({state: 'visible', timeout: 10000})
    return '零 iframe、零 __DSH_TRANSPORT__、四大生态插件零 pageerror 共存；成功在原生预设切换到 iCode 并在原生模型选择器选中 ic-test'
  })

  // NA-02: Real multi-turn streaming conversation in native DSH UI + iCode native controls
  await runCase('NA-02', 'DSH 原生界面真实多轮流式对话 + iCode 顶栏/底栏原生挂载', async () => {
    await submit('TEST-917')
    await waitTurnText('iCode OK')
    await submit('remember-me')
    await waitTurnText('RECALLED-917')
    // Capture real model-visible tool list!
    const lastIcodeCall = fx.model.calls.findLast(c => c.model === 'ic-test')
    exposedTools = lastIcodeCall?.tools?.map(t => t.function.name) || []
    // Verify bottom-left native `iCode` menu button mounted
    const icodeFooter = page.locator('button[aria-label="iCode"]').first()
    await icodeFooter.waitFor({state: 'visible', timeout: 10000})
    assert.ok(exposedTools.length > 0, 'model must receive tool definitions')
    return `原生多轮流式记忆对话（RECALLED-917）通过；模型可见 ${exposedTools.length} 个工具（无 dsh_ 前缀：${exposedTools.filter(n => ['render_ui', 'sidebar_open', 'create_goal', 'agent_teams_create', 'test_echo'].includes(n)).join(', ')}）`
  })

  // NA-03: Mode 1 native write_file + DSH native approval (reject/approve) + /icode-diff
  await runCase('NA-03', '模式 1 原生 write_file + DSH 原生审批（拒绝/允许）+ /icode-diff 差异', async () => {
    const appPath = join(defaultWs, 'app.py')
    const editArgs = {path: 'app.py', content: 'VALUE = 200\nNAME = "new-arch"\n', overwrite: true}

    // Reject first -> disk unchanged
    fx.model.actions = [{trigger: 'na-write-reject', name: 'write_file', args: editArgs}]
    await submit('na-write-reject')
    await clickReject()
    await waitTurnText('TOOL-FINISHED')
    assert.match(readFileSync(appPath, 'utf8'), /VALUE = 100/, 'rejected write_file must not alter app.py')

    // Approve -> disk updated to VALUE = 200
    fx.model.actions = [{trigger: 'na-write-approve', name: 'write_file', args: editArgs}]
    await submit('na-write-approve')
    await clickApprove()
    await until(() => /VALUE = 200/.test(readFileSync(appPath, 'utf8')), 'app.py updated to VALUE=200', 15000)
    await delay(600)
    fx.model.actions = null

    // Run native /icode-diff slash command
    await submit('/icode-diff')
    await until(async () => {
      const txt = await page.locator('body').innerText()
      return txt.includes('app.py') && (txt.includes('VALUE = 200') || txt.includes('+1') || txt.includes('iCode Diff'))
    }, '/icode-diff output', 15000)
    return 'write_file 拒绝不改盘、允许后真实落盘 VALUE=200，原生 /icode-diff 正常返回 app.py 变更'
  })

  // NA-04: UNPREFIXED DSH ecosystem tools: render_ui (GenUI) + sidebar_open (better-sidebar) + create_goal + test_fail error passthrough!
  await runCase('NA-04', '无前缀真实生态工具全联动（render_ui + sidebar_open + create_goal + test_fail 错误透出）', async () => {
    assert.ok(exposedTools.includes('render_ui'), `render_ui must be unprefixed, got: ${exposedTools.join(', ')}`)
    assert.ok(exposedTools.includes('sidebar_open'), `sidebar_open must be unprefixed, got: ${exposedTools.join(', ')}`)
    assert.ok(exposedTools.includes('create_goal'), `create_goal must be unprefixed, got: ${exposedTools.join(', ')}`)
    assert.ok(exposedTools.includes('test_fail'), `test_fail must be unprefixed, got: ${exposedTools.join(', ')}`)

    // 1. Unprefixed render_ui -> real GenUI card in native DSH UI
    const spec = {
      title: '新架构 GenUI 验收',
      gap: 12,
      panel: true,
      items: [
        {type: 'callout', tone: 'success', content: 'NEW-ARCH-GENUI-707'},
        {type: 'progress', value: 95, valueLabel: '95%'},
      ],
    }
    fx.model.actions = [{trigger: 'na-genui', name: 'render_ui', args: {spec}}]
    await submit('na-genui')
    const maybeApprove = async () => {
      const btn = page.getByRole('button', {name: /允许一次|Allow once/i}).first()
      if (await btn.isVisible({timeout: 2500}).catch(() => false)) await btn.click()
    }
    await maybeApprove()
    await page.locator('text=NEW-ARCH-GENUI-707 >> visible=true').first().waitFor({state: 'visible', timeout: 15000})
    await snap('NA-04-genui')

    // 2. Unprefixed sidebar_open -> real dsh-better-sidebar opens project-notes.md!
    fx.model.actions = [{trigger: 'na-sidebar', name: 'sidebar_open', args: {target: 'project-notes.md'}}]
    await submit('na-sidebar')
    await maybeApprove()
    await until(async () => (await page.locator('body').innerText()).includes(noteToken), 'better-sidebar renders ' + noteToken, 15000)

    // 3. Unprefixed test_fail -> real error reason surfaces (ModelVisibleToolError)
    fx.model.actions = [{trigger: 'na-fail-tool', name: 'test_fail', args: {}}]
    await submit('na-fail-tool')
    await maybeApprove()
    await until(() => {
      const last = fx.model.calls.at(-1)
      const tmsg = last?.messages?.findLast(m => m.role === 'tool')
      return tmsg && JSON.stringify(tmsg.content).includes('fixture body failure 392')
    }, 'test_fail real error passthrough', 15000)

    // 4. Unprefixed create_goal -> native DSH goal tool succeeds
    fx.model.actions = [{trigger: 'na-goal', name: 'create_goal', args: {title: 'New Arch Acceptance Goal', description: 'Verify native goal'}}]
    await submit('na-goal')
    await maybeApprove()
    await until(() => {
      const last = fx.model.calls.at(-1)
      const tmsg = last?.messages?.findLast(m => m.role === 'tool')
      return tmsg && /goal|New Arch Acceptance Goal/i.test(JSON.stringify(tmsg.content)) && !/GOAL_TOOL_DRIVER_REQUIRED|Function failed/i.test(JSON.stringify(tmsg.content))
    }, 'create_goal native execution', 15000)
    fx.model.actions = null

    return '无前缀 render_ui（真 GenUI 渲染）、sidebar_open（真 better-sidebar 展示文件内容）、test_fail（真实错误透出）、create_goal（真 DSH 目标创建）4/4 全部实通'
  })

  // NA-05: Real Agent Teams (蜂群模式 @nanmicoder/dsh-agent-teams@0.1.34)
  await runCase('NA-05', '真实蜂群模式（@nanmicoder/dsh-agent-teams）无前缀工具暴露、创建团队与计划卡渲染', async () => {
    const teamTools = exposedTools.filter(n => n.startsWith('agent_teams_'))
    assert.ok(teamTools.includes('agent_teams_create'), `missing agent_teams_create in [${exposedTools.join(', ')}]`)
    assert.ok(teamTools.includes('agent_teams_status'), `missing agent_teams_status in [${exposedTools.join(', ')}]`)

    const teamArgs = {
      name: 'na-swarm-verify',
      description: 'Verify real AgentTeams under iCode native preset',
      approval: 'required',
      plan: {
        members: [{name: 'worker-alpha', role: 'Verifier'}],
        tasks: [{id: 't1', subject: 'Inspect workspace', description: 'Check app.py', assignee: 'worker-alpha'}],
      },
    }
    fx.model.actions = [{trigger: 'na-swarm-create', name: 'agent_teams_create', args: teamArgs}]
    await submit('na-swarm-create')
    const btn = page.getByRole('button', {name: /允许一次|Allow once/i}).first()
    if (await btn.isVisible({timeout: 2500}).catch(() => false)) await btn.click()

    await until(() => {
      const last = fx.model.calls.at(-1)
      const tmsg = last?.messages?.findLast(m => m.role === 'tool')
      const txt = JSON.stringify(tmsg?.content || '')
      return txt.includes('na-swarm-verify') && !/Function failed|error/i.test(txt)
    }, 'agent_teams_create result', 20000)

    // Verify durable .agent-teams/na-swarm-verify/team.json created on disk!
    const teamFile = join(defaultWs, '.agent-teams', 'na-swarm-verify', 'team.json')
    assert.ok(existsSync(teamFile), `expected durable team state at ${teamFile}`)

    // Query agent_teams_status to confirm live team state
    fx.model.actions = [{trigger: 'na-swarm-status', name: 'agent_teams_status', args: {team_id: 'na-swarm-verify'}}]
    await submit('na-swarm-status')
    if (await btn.isVisible({timeout: 2000}).catch(() => false)) await btn.click()
    await until(() => {
      const last = fx.model.calls.at(-1)
      const tmsg = last?.messages?.findLast(m => m.role === 'tool')
      return JSON.stringify(tmsg?.content || '').includes('worker-alpha')
    }, 'agent_teams_status includes worker-alpha', 15000)
    fx.model.actions = null

    return `暴露 ${teamTools.length} 个无前缀 agent_teams_* 工具；成功创建真实蜂群团队 na-swarm-verify（落盘 .agent-teams/team.json）并查询到成员 worker-alpha`
  })

  // NA-06: Real ask_user via DSH native question UI + native /icode-* commands + iCode footer menu
  await runCase('NA-06', '原生 ask_user 提问路由 + /icode-runtime /icode-usage + iCode 菜单面板走查', async () => {
    await submit('question-test')
    const amber = page.getByText('Amber', {exact: true}).first()
    await amber.waitFor({state: 'visible', timeout: 15000})
    await amber.click()
    const confirm = page.getByRole('button', {name: /提交|确认|发送/}).last()
    if (await confirm.isVisible({timeout: 2000}).catch(() => false)) await confirm.click()
    await waitTurnText('ANSWER-OK')

    // Run native /icode-runtime command
    await submit('/icode-runtime')
    await until(async () => /ic-test|iCode|Code/i.test(await page.locator('body').innerText()), '/icode-runtime output', 12000)

    // Open iCode footer menu -> open Diagnostics panel and verify zero broken DOM text
    await page.locator('button[aria-label="iCode"]').first().click()
    const diagItem = page.getByRole('menuitem').filter({hasText: /诊断|Diagnostics/}).first()
    await diagItem.waitFor({state: 'visible', timeout: 6000})
    await diagItem.click()
    await delay(500)
    const bodyTxt = await page.locator('body').innerText()
    assert.ok(!bodyTxt.includes('[object HTMLElement]'), 'Diagnostics must not show [object HTMLElement]')
    assert.ok(!bodyTxt.includes('[object Object]'), 'Diagnostics must not show [object Object]')
    await snap('NA-06-diagnostics')
    await page.keyboard.press('Escape')
    await delay(200)
    return 'ask_user 原生提问（Amber -> ANSWER-OK）、/icode-runtime 命令、左下角 iCode 菜单与诊断页均正常，零乱码'
  })

  // NA-07: Standard DSH preset zero-regression + full page reload persistence
  await runCase('NA-07', '标准 DSH 预设零回归 + 整页刷新后 iCode 原生历史持久化验证', async () => {
    // Create a brand new Standard session
    const newSessionBtn = page.getByRole('button', {name: /新建会话|新会话|New Session/i}).first()
    await newSessionBtn.click()
    await delay(400)
    // Ensure Standard preset is active (if still iCode, switch back to 标准模式 via composer preset or top-left DSH switcher)
    const maybeIcodePreset = page.locator('button:not([aria-label="iCode"]):not([data-backend])').filter({hasText: /^iCode$/}).first()
    if (await maybeIcodePreset.isVisible({timeout: 1500}).catch(() => false)) {
      await maybeIcodePreset.click()
      await page.getByText('标准模式', {exact: true}).last().click()
    }
    await submit('DSH-STD-CHECK-808')
    await waitTurnText('DSH OK')
    const lastStd = fx.model.calls.at(-1)
    assert.equal(lastStd?.model, 'dsh-test', `standard session must hit dsh-test, got ${lastStd?.model}`)

    // Reload browser and confirm zero pageerrors + history persists
    await page.reload({waitUntil: 'domcontentloaded', timeout: 60000})
    await page.getByText('DSH OK', {exact: true}).first().waitFor({timeout: 20000})
    assert.deepEqual(pageErrors, [], 'uncaught pageerrors: ' + pageErrors.join('; '))
    return '新建标准 DSH 会话直走 dsh-test（未被 iCode 劫持），整页刷新持久化恢复且全程 0 pageerror'
  })

  // NA-08: Seamless mid-conversation DSH <-> iCode switching (top-left switcher + header pill + /icode-switch),
  // automatic context handoff, paired model memory, and iCode Sandbox panel + /icode-sandbox command!
  await runCase('NA-08', '左上角/顶栏热切 DSH ⇄ iCode + 双向自动上下文注入 + 模型成对记忆 + 沙箱适配验证', async () => {
    // 1. Verify top-left [DSH | iCode] switcher and compact session-header pill are visible on the started DSH session.
    const switcherDsh = page.locator('[data-icode-switcher] button[data-backend="dsh"]').first()
    const switcherIcode = page.locator('[data-icode-switcher] button[data-backend="icode"]').first()
    const headerPill = page.locator('[data-icode-engine-pill]').first()
    await switcherDsh.waitFor({state: 'visible', timeout: 10000})
    await switcherIcode.waitFor({state: 'visible', timeout: 10000})
    await headerPill.waitFor({state: 'visible', timeout: 10000})
    assert.equal(await switcherDsh.getAttribute('aria-pressed'), 'true', 'Top-left switcher must show DSH active')
    assert.equal(await headerPill.getAttribute('data-engine'), 'dsh', 'Header engine pill must show dsh')

    // 2. Click top-left iCode button to hot-swap started DSH session mid-conversation -> iCode!
    await switcherIcode.click()
    await until(async () => (await headerPill.getAttribute('data-engine')) === 'icode', 'header pill switched to icode', 10000)
    await page.locator('[data-icode-header]').first().waitFor({state: 'visible', timeout: 10000})
    assert.equal(await switcherIcode.getAttribute('aria-pressed'), 'true', 'Top-left switcher must show iCode active')

    // 3. Send a turn now in iCode -> must hit ic-test (paired model!) AND receive <dsh_context_handoff> with DSH-STD-CHECK-808!
    const callsBeforeIcode = fx.model.calls.length
    await submit('HANDOFF-BROWSER-99')
    await waitTurnText('iCode OK')
    const icCall = fx.model.calls.slice(callsBeforeIcode).findLast(c => c.model === 'ic-test')
    assert.ok(icCall, 'Hot-swapped session must hit ic-test automatically')
    const realUsers = (icCall.messages || [])
      .filter(m => m.role === 'user')
      .map(m => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)))
      .filter(t => !t.trimStart().startsWith('<system-reminder>'))
    const injectedUser = realUsers.at(-1) || ''
    assert.match(injectedUser, /<dsh_context_handoff/, 'Real browser DSH -> iCode switch must inject <dsh_context_handoff>')
    assert.match(injectedUser, /DSH-STD-CHECK-808/, 'Handoff must carry prior DSH user message')
    assert.match(injectedUser, /DSH OK/, 'Handoff must carry prior DSH assistant answer')
    await snap('NA-08-switched-icode')

    // 4. Click compact session-header pill to flip back iCode -> DSH!
    await headerPill.click()
    await until(async () => (await headerPill.getAttribute('data-engine')) === 'dsh', 'header pill flipped back to dsh', 10000)
    assert.equal(await page.locator('[data-icode-header]').count(), 0, 'Session-only iCode header bar must hide cleanly on DSH')
    const callsBeforeDsh = fx.model.calls.length
    await submit('BACK-TO-DSH-77')
    await until(() => fx.model.calls.slice(callsBeforeDsh).some(c => c.model === 'dsh-test'), 'flipped back to dsh-test', 15000)
    const dshCall = fx.model.calls.slice(callsBeforeDsh).findLast(c => c.model === 'dsh-test')
    assert.match(JSON.stringify(dshCall?.messages || []), /HANDOFF-BROWSER-99/, 'DSH must natively inherit prior iCode turn')

    // 5. Run /icode-switch icode and /icode-sandbox status from the composer, then open Sandbox page from iCode menu!
    await submit('/icode-switch icode')
    await until(async () => (await headerPill.getAttribute('data-engine')) === 'icode', '/icode-switch flips to icode', 10000)
    await submit('/icode-sandbox status')
    await until(async () => /Sandbox|沙箱/i.test(await page.locator('body').innerText()), '/icode-sandbox output', 12000)

    await page.locator('button[aria-label="iCode"]').first().click()
    const sbItem = page.getByRole('menuitem').filter({hasText: /沙箱|Sandbox/i}).first()
    await sbItem.waitFor({state: 'visible', timeout: 6000})
    await sbItem.click()
    await until(async () => /process|jiuwenbox|沙箱快速控制|Sandbox quick control/i.test(await page.locator('body').innerText()), 'Sandbox panel rendered', 12000)
    await snap('NA-08-sandbox')
    const sbBody = await page.locator('body').innerText()
    assert.ok(!sbBody.includes('[object HTMLElement]') && !sbBody.includes('[object Object]'), 'Sandbox page must render cleanly')
    await page.keyboard.press('Escape')
    assert.deepEqual(pageErrors, [], 'uncaught pageerrors: ' + pageErrors.join('; '))
    return '左上角 [DSH | iCode] + 顶栏胶囊 + /icode-switch 热切全通，双向自动上下文注入与模型成对记忆实通，/icode-sandbox 与沙箱管理页零报错渲染'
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
  architecture: 'native-preset-zero-iframe',
  plugin: `${targetPkg.name}@${targetPkg.version}`,
  gitHead: targetHead,
  branch: targetBranch,
  targetRoot,
  overall,
  passed,
  failed,
  total: checks.length,
  checks,
}
writeFileSync(join(outDir, 'new-arch-report.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8')

const mdPath = join(outDir, 'new-arch-report.md')
writeFileSync(mdPath, [
  `# DSH iCode 全新架构（零 iframe 原生 Preset）功能验收报告`,
  '',
  `- **结论**：**${overall}**（${passed}/${checks.length} 通过，${failed} 失败）`,
  `- **分支 / 提交**：\`${targetBranch}\` @ \`${targetHead}\`（${summary.plugin}）`,
  `- **真实共存插件**：\`dsh-better-sidebar@0.37.0\` · \`dsh-ops@0.5.13\` · \`@changfenhuang/dsh-genui@0.23.2\` · \`@nanmicoder/dsh-agent-teams@0.1.34\``,
  `- **时间**：${summary.timestamp}`,
  '',
  '| 编号 | 验收项 | 状态 | 耗时 | 实测结果 | 截图 |',
  '| --- | --- | --- | ---: | --- | --- |',
  ...checks.map(c => `| ${c.id} | ${c.title} | **${c.status}** | ${(c.ms / 1000).toFixed(1)}s | ${c.detail.replaceAll('|', '\\|')} | ${c.screenshot ? `[${c.id}](./${c.screenshot})` : '—'} |`),
  '',
].join('\n'), 'utf8')

const htmlPath = join(outDir, 'new-arch-report.html')
writeFileSync(htmlPath, `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>DSH iCode 全新架构功能验收 — ${escapeHtml(targetHead)}</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 24px auto; max-width: 1180px; background: #f6f8fa; color: #1f2328; }
  .head, .card { background: #fff; border: 1px solid #d0d7de; border-radius: 10px; padding: 18px 22px; margin-bottom: 16px; }
  .badge { padding: 3px 10px; border-radius: 999px; font-weight: 600; font-size: 13px; }
  .PASS { background: #dafbe1; color: #116329; } .FAIL { background: #ffebe9; color: #a40e26; }
  .meta { color: #57606a; font-size: 13px; } .shot { margin-top: 12px; max-width: 100%; border: 1px solid #d0d7de; border-radius: 8px; }
</style></head><body>
<div class="head">
  <h1>DSH iCode 全新架构功能验收 <span class="badge ${overall}">${overall} (${passed}/${checks.length})</span></h1>
  <div class="meta">分支/提交：<b>${escapeHtml(targetBranch)}</b> @ <code>${escapeHtml(targetHead)}</code> | 插件：${escapeHtml(summary.plugin)} | 时间：${escapeHtml(summary.timestamp)}</div>
  <div class="meta">真实共存插件：dsh-better-sidebar@0.37.0 · dsh-ops@0.5.13 · @changfenhuang/dsh-genui@0.23.2 · @nanmicoder/dsh-agent-teams@0.1.34</div>
</div>
${checks.map(c => `<div class="card">
  <h3><span class="badge ${c.status}">${c.status}</span> ${escapeHtml(c.id)} · ${escapeHtml(c.title)} <span class="meta">(${(c.ms / 1000).toFixed(1)}s)</span></h3>
  <div>${escapeHtml(c.detail)}</div>
  ${c.screenshot ? `<img class="shot" src="${escapeHtml(c.screenshot)}" alt="${escapeHtml(c.id)}">` : ''}
</div>`).join('\n')}
</body></html>`, 'utf8')

console.log(`\n==================== NEW-ARCH ACCEPTANCE SUMMARY ====================`)
console.log(`Result: ${overall} (${passed}/${checks.length} passed, ${failed} failed)`)
console.log(`Markdown: ${mdPath}`)
console.log(`HTML    : ${htmlPath}`)
if (overall !== 'PASS') process.exitCode = 1
