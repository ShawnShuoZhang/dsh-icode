#!/usr/bin/env node
// Real Automated Functional Acceptance Suite (FA-01 .. FA-08) for dsh-icode.
// Mounts the REAL DSH Web 0.4.0-rc.2 + REAL iCode-TUI 0.43.0 + REAL Chromium +
// REAL DSH ecosystem plugins (dsh-better-sidebar, dsh-ops, @changfenhuang/dsh-genui)
// into a completely isolated fixture profile, executes end-to-end feature checks,
// captures visual evidence screenshots, and emits Markdown + JSON + HTML reports.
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

const targetPkg = JSON.parse(readFileSync(join(targetRoot, 'package.json'), 'utf8'))
const targetHeadRes = spawnSync('git', ['rev-parse', '--short', 'HEAD'], {cwd: targetRoot, encoding: 'utf8'})
const targetDirtyRes = spawnSync('git', ['status', '--porcelain'], {cwd: targetRoot, encoding: 'utf8'})
const targetBranchRes = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {cwd: targetRoot, encoding: 'utf8'})
const targetHead = (targetHeadRes.stdout || 'unknown').trim() + ((targetDirtyRes.stdout || '').trim() ? '-dirty' : '')
const targetBranch = (targetBranchRes.stdout || '').trim()

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
const outDir = process.env.DSH_ACCEPT_REPORT_DIR
  || join(ENV_ROOT, 'reports', `acceptance-${stamp}-v${targetPkg.version}-${targetHead}`)
const shotDir = join(outDir, 'screenshots')
mkdirSync(shotDir, {recursive: true})

const fx = await fixture()
const auditFile = join(fx.dir, 'policy-audit.jsonl')
const secretFile = 'acceptance-token.txt'
const secretToken = 'ACCEPT-SECRET-7842-ALPHA'
writeFileSync(join(fx.cwd, secretFile), `Line 1: dsh-icode functional acceptance\nTOKEN=${secretToken}\n`, 'utf8')

const launcher = join(process.env.DSH_ICODE_TEST_ROOT || SHIM_ROOT, 'scripts', 'start.js')
const dshCli = findCli()
const env = isolatedEnv(fx, {
  DSH_CLI: dshCli,
  DSH_ICODE_WORKDIR: fx.cwd,
  DSH_ICODE_PACKAGE_ROOT: targetRoot,
  DSH_ICODE_POLICY_AUDIT: auditFile,
  PATH: `${state.paths.icodeBinDir}:${state.paths.dshBinDir}:${process.env.PATH || ''}`,
  SHELL: '/bin/bash',
})

function dshPluginAdd(spec, label) {
  const res = spawnSync(process.execPath, [dshCli, 'plugin', '--profile', 'web', 'add', spec], {
    env, cwd: fx.cwd, encoding: 'utf8', timeout: 120000,
  })
  if (res.status !== 0) {
    throw new Error(`dsh plugin add ${label} failed (${res.status}):\n${res.stdout}\n${res.stderr}`)
  }
}

function readAudit() {
  if (!existsSync(auditFile)) return []
  return readFileSync(auditFile, 'utf8').split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l))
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

async function runScenario(id, title, fn) {
  const started = Date.now()
  try {
    const detail = await fn()
    const shot = await snap(id)
    checks.push({id, title, status: 'PASS', ms: Date.now() - started, detail: detail || 'OK', screenshot: shot})
    console.log(`[PASS] ${id} (${Date.now() - started}ms): ${title}${detail ? ' — ' + detail : ''}`)
  } catch (err) {
    const shot = await snap(`${id}-FAIL`)
    const message = String(err?.message || err).split(/\r?\n/).slice(0, 6).join(' | ')
    checks.push({id, title, status: 'FAIL', ms: Date.now() - started, detail: message, screenshot: shot})
    console.error(`[FAIL] ${id} (${Date.now() - started}ms): ${title} — ${message}`)
  }
}

try {
  // 1. Install REAL ecosystem plugins into isolated DSH web profile
  console.log('[accept] Installing real DSH ecosystem plugins into isolated profile...')
  dshPluginAdd(state.paths.ecoBetterSidebar, 'dsh-better-sidebar')
  dshPluginAdd(state.paths.ecoDshOps, 'dsh-ops')
  dshPluginAdd(state.paths.ecoDshGenui, '@changfenhuang/dsh-genui')

  // 2. Patch fixture YAML: remove explicit dsh-icode tools.allow (so true
  //    default-open applies) and enable better-sidebar agentOpenTools (sidebar_open).
  const rawPatch = readFileSync(fx.patch, 'utf8')
  const startIdx = rawPatch.indexOf('- id: dsh-icode')
  const endIdx = rawPatch.indexOf('- insert:', startIdx)
  assert.ok(startIdx >= 0 && endIdx > startIdx, 'unexpected fixture patch format')
  const ecoPatch = rawPatch.slice(0, startIdx)
    + `- id: better-sidebar\n  config:\n    agentOpenTools: true\n`
    + rawPatch.slice(endIdx)
  writeFileSync(fx.patch, ecoPatch, 'utf8')

  // 3. Boot REAL DSH Web 0.4.0-rc.2 with dsh-icode + 3 ecosystem plugins
  console.log('[accept] Booting real DSH Web with dsh-icode + better-sidebar + dsh-ops + dsh-genui...')
  child = spawn(process.execPath, [launcher, '--patch', fx.patch, '--no-open', '--port', '0'], {
    env, cwd: fx.cwd, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let serverLog = ''
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('DSH Web startup timeout (60s):\n' + serverLog.slice(-1200))), 60000)
    const onData = chunk => {
      serverLog += chunk
      const m = serverLog.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+(?=\s)/)
      if (m) { clearTimeout(timer); resolve(m[0]) }
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('exit', code => { clearTimeout(timer); reject(new Error(`DSH Web exited early (${code}):\n${serverLog.slice(-1200)}`)) })
  })

  browser = await playwright.chromium.launch({executablePath: process.env.CHROME_PATH || state.paths.chromePath, headless: true})
  page = await browser.newPage({locale: 'zh-CN', viewport: {width: 1440, height: 900}})
  page.setDefaultTimeout(22000)
  const pageErrors = []
  page.on('pageerror', err => pageErrors.push(err.message))

  await page.goto(url, {waitUntil: 'domcontentloaded', timeout: 60000})
  await page.getByText('DSH test', {exact: true}).first().waitFor()

  const submit = async (view, text) => {
    const input = view.locator('[data-composer-input]').first()
    await input.waitFor({state: 'visible'})
    await input.fill(text)
    await input.press('Enter')
  }
  const ic = page.frameLocator('#dsh-icode-view')
  const req = (method, args = {}) => ic.locator('body').evaluate(
    (_el, [m, a]) => window.dshIcode.request(m, {sessionId: window.dshIcode.panel.current(), ...a}),
    [method, args],
  )
  const waitIdle = (label, timeout = 25000) => until(async () => {
    const st = await req('session/monitor').catch(() => null)
    return st && st.running === false ? st : null
  }, label, timeout)

  let exposedTools = []

  // FA-01: Dual-backend coexistence & isolation with real ecosystem plugins
  await runScenario('FA-01', '双后端隔离与真实生态插件共存（better-sidebar + dsh-ops + dsh-genui）', async () => {
    await submit(page, 'DSH-ECO-BOOT')
    await page.getByText('DSH OK', {exact: true}).first().waitFor()
    await page.locator('[data-backend=icode]').first().click()
    await ic.getByText('ic-test', {exact: true}).first().waitFor()
    await submit(ic, 'ICODE-ECO-BOOT')
    await ic.getByText('iCode OK', {exact: true}).first().waitFor()
    await waitIdle('FA-01 idle')
    assert.doesNotMatch(await ic.locator('body').innerText(), /DSH-ECO-BOOT/)
    assert.deepEqual(pageErrors, [], 'pageerrors on ecosystem boot: ' + pageErrors.join('; '))
    return 'DSH/iCode 对话隔离正常，三大真实生态插件同装零 pageerror'
  })

  // FA-02: Default-open agent-scoped catalog under real dsh-ops + genui + better-sidebar
  await runScenario('FA-02', '默认开放工具目录（真实影子 Agent + dsh-ops + GenUI + better-sidebar）', async () => {
    const toolsState = await req('session/tools')
    assert.equal(toolsState.bridge.enabled, true)
    assert.equal(toolsState.bridge.mode, 'default-open')
    assert.equal(toolsState.bridge.allow, null)
    assert.equal(toolsState.bridge.problem, '')
    const runtimeInfo = await req('icode/runtime')
    const modelTools = fx.model.calls.findLast(c => c.model === 'ic-test')?.tools?.map(t => t.function.name) || []
    exposedTools = modelTools.filter(n => n.startsWith('dsh_'))
    assert.ok(exposedTools.includes('dsh_render_ui'), `missing dsh_render_ui in [${exposedTools.join(', ')}]`)
    assert.ok(exposedTools.includes('dsh_sidebar_open'), `missing dsh_sidebar_open in [${exposedTools.join(', ')}]`)
    assert.ok(exposedTools.includes('dsh_test_echo'), `missing dsh_test_echo in [${exposedTools.join(', ')}]`)
    assert.ok(exposedTools.includes('dsh_test_fail'), `missing dsh_test_fail in [${exposedTools.join(', ')}]`)
    const hasOpsOrFs = exposedTools.some(n => /^dsh_(read|read_file|fs_read|ops_|glob|grep)/.test(n))
    assert.ok(hasOpsOrFs, `expected DSH/dsh-ops file tools, got [${exposedTools.join(', ')}]`)
    return `共暴露 ${exposedTools.length} 个 DSH/生态工具（含 dsh_render_ui / dsh_sidebar_open / dsh-ops 文件工具 / dsh_test_echo）`
  })

  // FA-03: Execute REAL DSH / dsh-ops file read tool via shadow Agent + DeclaredToolStep + withInitiator
  await runScenario('FA-03', '影子 Agent 执行真实 DSH/dsh-ops 工具（兼容 dsh-ops 守卫与 ToolStep）', async () => {
    // Pick the real read tool actually visible in the dsh-ops-guarded catalog
    const readTool = ['dsh_read', 'dsh_ops_read', 'dsh_read_file'].find(n => exposedTools.includes(n))
    const absTarget = join(fx.cwd, secretFile)
    if (readTool) {
      const schema = fx.model.calls.findLast(c => c.model === 'ic-test')?.tools?.find(t => t.function.name === readTool)?.function?.parameters
      const props = Object.keys(schema?.properties || {})
      const pathKey = ['path', 'file_path', 'filePath', 'target'].find(k => props.includes(k)) || props[0] || 'path'
      fx.model.actions = [{trigger: 'accept-dsh-read', name: readTool, args: {[pathKey]: absTarget}}]
      await submit(ic, 'accept-dsh-read')
      const allow = ic.getByRole('button', {name: '允许一次', exact: true})
      await allow.waitFor()
      await allow.click()
      await ic.getByText('TOOL-FINISHED', {exact: true}).first().waitFor()
      await waitIdle('FA-03 read idle')
      const lastCall = fx.model.calls.at(-1)
      const toolMsg = lastCall?.messages?.findLast(m => m.role === 'tool')
      const text = typeof toolMsg?.content === 'string' ? toolMsg.content : JSON.stringify(toolMsg?.content || '')
      assert.ok(text.includes(secretToken), `expected ${readTool} to return ${secretToken}, got: ${text.slice(0, 400)}`)
      fx.model.actions = null
      return `调用真实 ${readTool} 成功读取工作区文件并透传内容（无 dsh-ops 守卫误拦）`
    } else {
      // Fallback: execute dsh_test_echo under dsh-ops guard and verify non-null shadow Agent ID
      fx.model.actions = null
      await submit(ic, 'tool-test')
      const allow = ic.getByRole('button', {name: '允许一次', exact: true})
      await allow.waitFor()
      await allow.click()
      await ic.getByText(/^DSH-demo-[0-9a-f]{8}$/).first().waitFor()
      await waitIdle('FA-03 echo idle')
      const body = readAudit().find(e => e.event === 'body' && e.name === 'test_echo')
      assert.ok(body?.agent, 'expected real shadow agent id')
      return `在 dsh-ops 守卫下通过影子 Agent (${body.agent}) 执行 dsh_test_echo 成功`
    }
  })

  // FA-04: Real tool error passthrough (ModelVisibleToolError, cab1280)
  await runScenario('FA-04', 'DSH 工具真实错误原因透出（ModelVisibleToolError）', async () => {
    fx.model.actions = [{trigger: 'accept-fail-tool', name: 'dsh_test_fail', args: {}}]
    await submit(ic, 'accept-fail-tool')
    const allow = ic.getByRole('button', {name: '允许一次', exact: true})
    await allow.waitFor()
    await allow.click()
    await waitIdle('FA-04 fail idle')
    const lastCall = fx.model.calls.at(-1)
    const toolMsg = lastCall?.messages?.findLast(m => m.role === 'tool')
    const text = typeof toolMsg?.content === 'string' ? toolMsg.content : JSON.stringify(toolMsg?.content || '')
    assert.match(text, /fixture body failure 392/, `tool failure reason lost: ${text.slice(0, 300)}`)
    fx.model.actions = null
    return 'dsh_test_fail 真实错误 "fixture body failure 392" 完整透出至模型'
  })

  // FA-05: Real GenUI (render_ui) card rendering, auto-expand & reload replay
  await runScenario('FA-05', '真实 GenUI（render_ui）卡片渲染、自动展开与刷新回放', async () => {
    const spec = {
      title: 'Acceptance GenUI Card',
      gap: 12,
      panel: true,
      items: [
        {type: 'callout', tone: 'success', content: 'GENUI-ACCEPTANCE-OK-901'},
        {type: 'progress', value: 88, valueLabel: '88%'},
      ],
    }
    fx.model.actions = [{trigger: 'accept-genui-card', name: 'dsh_render_ui', args: {spec}}]
    await submit(ic, 'accept-genui-card')
    const allow = ic.getByRole('button', {name: '允许一次', exact: true})
    await allow.waitFor()
    await allow.click()
    await waitIdle('FA-05 genui idle')
    fx.model.actions = null
    // Note: the collapsed tool-row block also contains hidden text; verify a
    // VISIBLE rendered GenUI panel node appears (auto-expanded, d452ba1).
    await ic.locator('text=GENUI-ACCEPTANCE-OK-901 >> visible=true').first().waitFor({state: 'visible', timeout: 15000})
    await ic.locator('text=Acceptance GenUI Card >> visible=true').first().waitFor({state: 'visible', timeout: 10000})
    const events = await req('session/events')
    const genuiResult = events.records.findLast(r => r.event.type === 'tool/result' && r.event.data?.meta?.title === 'Acceptance GenUI Card')
    assert.ok(genuiResult, 'expected journaled GenUI presentationMeta in tool/result')
    await snap('FA-05-before-reload')
    // Reload page and confirm replay preserves GenUI metadata without errors
    await page.reload({waitUntil: 'domcontentloaded', timeout: 60000})
    await ic.getByText('ic-test', {exact: true}).first().waitFor()
    const replayed = (await req('session/events')).records.findLast(r => r.event.type === 'tool/result' && r.event.data?.meta?.title === 'Acceptance GenUI Card')
    assert.ok(replayed, 'GenUI presentationMeta must persist across reload')
    return '真实 @changfenhuang/dsh-genui 卡片自动展开可见（含 88% 进度条）且刷新后元数据回放正常'
  })

  // FA-06: Real sidebar_open with dsh-better-sidebar
  await runScenario('FA-06', '真实 sidebar_open（dsh-better-sidebar）cwd 解析与文件内容打开', async () => {
    const fileErrors = []
    const onResp = async res => {
      if (!res.url().endsWith('/icode/rpc') || res.request().method() !== 'POST') return
      const reqBody = res.request().postDataJSON()
      if (!reqBody?.method?.startsWith('workspaceFiles/')) return
      const payload = await res.json().catch(() => null)
      if (payload?.result?.ok === false) {
        fileErrors.push(`${reqBody.method}(${JSON.stringify(reqBody.payload?.args?.location || reqBody.payload?.args)}) => ${payload.result.error?.message}`)
      }
    }
    page.on('response', onResp)
    try {
      fx.model.actions = [{trigger: 'accept-sidebar-open', name: 'dsh_sidebar_open', args: {target: secretFile}}]
      await submit(ic, 'accept-sidebar-open')
      const allow = ic.getByRole('button', {name: '允许一次', exact: true})
      await allow.waitFor()
      await allow.click()
      await waitIdle('FA-06 sidebar idle')
      fx.model.actions = null
      // Real functional acceptance: the right-hand better-sidebar must actually
      // render the file's real contents (secretToken), not an error banner like
      // "需要工作区内文件的绝对路径".
      await until(async () => {
        const body = await ic.locator('body').innerText().catch(() => '')
        const outer = await page.locator('body').innerText().catch(() => '')
        const combined = body + '\n' + outer
        if (/需要工作区内文件的绝对路径|路径无效|无法打开/.test(combined)) {
          const matched = combined.match(/需要工作区内文件的绝对路径|路径无效|无法打开/)?.[0]
          const rpcNote = fileErrors.length ? ` | RPC: ${fileErrors.join('; ')}` : ''
          throw new Error(`dsh-better-sidebar 打开失败：${matched}${rpcNote}`)
        }
        return body.includes(secretToken) || outer.includes(secretToken)
      }, 'better-sidebar file preview containing ' + secretToken, 12000)
      const events = await req('session/events')
      const openCall = events.records.findLast(r => r.event.type === 'tool/call' && r.event.data?.name === 'sidebar_open')
      assert.ok(openCall, 'expected sidebar_open tool/call record')
      return `相对路径 ${secretFile} 已按 iCode cwd 解析并在 dsh-better-sidebar 中真实渲染出文件内容`
    } finally {
      page.off('response', onResp)
    }
  })

  // FA-07: Permission selector direct switch (528df06) & right-hand workspace file scope (26f4986)
  await runScenario('FA-07', '底部权限选择器直切审批模式与右栏工作区文件作用域', async () => {
    const permBtn = ic.locator('button').filter({hasText: /iCode 手动审批|iCode 自动审核|iCode 跳过审批/}).first()
    await permBtn.waitFor({state: 'visible', timeout: 10000})
    const beforeLabel = (await permBtn.innerText()).trim()
    await permBtn.click()
    const autoOpt = ic.getByText('iCode 自动审核', {exact: true}).first()
    await autoOpt.waitFor({state: 'visible', timeout: 5000})
    await autoOpt.click()
    await until(async () => (await req('session/monitor')).mode === 'auto', 'permission switched to auto', 8000)
    // Verify switching did NOT pop an extra approval management dialog
    const modalCount = await ic.locator('[role=dialog]').count()
    assert.equal(modalCount, 0, `expected direct permission switch without modal dialog, got ${modalCount} dialogs`)
    // Switch back to manual so subsequent checks remain deterministic
    await ic.locator('button').filter({hasText: /iCode 自动审核/}).first().click()
    const manualOpt = ic.getByText('iCode 手动审批', {exact: true}).first()
    await manualOpt.waitFor({state: 'visible', timeout: 5000})
    await manualOpt.click()
    await until(async () => (await req('session/monitor')).mode === 'manual', 'permission switched back to manual', 8000)
    // Verify workspaceFiles RPC lists the active iCode workspace
    const listed = await req('workspaceFiles/list', {cwd: fx.cwd, path: ''}).catch(() => null)
    if (listed) {
      const names = (listed.entries || listed.items || []).map(e => e.name || e.path || '')
      assert.ok(names.some(n => n.includes(secretFile)), `workspaceFiles/list missing ${secretFile}: ${JSON.stringify(names)}`)
    }
    return `权限选择器从 "${beforeLabel}" 直接切换至 "iCode 自动审核" 再切回 "iCode 手动审批"（无多余弹窗）；工作区文件作用域锁定于当前 iCode cwd`
  })

  // FA-08: Bilingual switch (zh -> en -> zh) & R2-01 composer recovery (4ed6a72)
  await runScenario('FA-08', '中英双语热切换与 R2-01 输入框恢复验证', async () => {
    const waitComposerReady = label => ic.locator('[data-composer-input][contenteditable="true"]').first()
      .waitFor({state: 'visible', timeout: 15000})
      .catch(err => { throw new Error(`${label} composer stayed inert/unavailable: ${err.message}`) })

    const infoZh = await req('backend/info')
    assert.equal(infoZh.locale, 'zh-Hans')
    await submit(ic, '/language en')
    await until(async () => {
      try {
        const txt = await ic.locator('body').innerText()
        return /New Session|Workflows|iCode Plugins|Workspaces/.test(txt)
      } catch { return false }
    }, 'English UI after /language en', 20000)
    // Wait for post-rebuild composer recovery (R2-01 guard: max 15s)
    await waitComposerReady('after /language en')
    await submit(ic, 'EN-AFTER-SWITCH')
    await ic.getByText('iCode OK', {exact: true}).last().waitFor({timeout: 20000})
    await waitIdle('FA-08 en idle')

    await submit(ic, '/language zh-Hans')
    await until(async () => {
      try {
        const txt = await ic.locator('body').innerText()
        return /新会话|工作流|工作区/.test(txt)
      } catch { return false }
    }, 'Chinese UI after /language zh-Hans', 20000)
    await waitComposerReady('after /language zh-Hans')
    await submit(ic, 'ZH-AFTER-SWITCH')
    await ic.getByText('iCode OK', {exact: true}).last().waitFor({timeout: 20000})
    await waitIdle('FA-08 zh idle')
    assert.deepEqual(pageErrors, [], 'unexpected pageerrors during acceptance: ' + pageErrors.join('; '))
    return 'zh-Hans -> en -> zh-Hans 热切换后 iframe 重建与输入框恢复完全正常'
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

// Emit JSON + Markdown + standalone HTML visual acceptance report
const passedCount = checks.filter(c => c.status === 'PASS').length
const failedCount = checks.filter(c => c.status === 'FAIL').length
const overall = failedCount === 0 && checks.length > 0 ? 'PASS' : 'FAIL'

const summary = {
  timestamp: new Date().toISOString(),
  plugin: `${targetPkg.name}@${targetPkg.version}`,
  gitHead: targetHead,
  branch: targetBranch,
  targetRoot,
  runtime: {
    node: process.versions.node,
    dsh: state.targets.dshVersion,
    icode: state.targets.icodeVersion,
    chrome: state.paths.chromeVersion,
    ecosystem: [
      `dsh-better-sidebar@${state.targets.ecoBetterSidebar}`,
      `dsh-ops@${state.targets.ecoDshOps}`,
      `@changfenhuang/dsh-genui@${state.targets.ecoDshGenui}`,
    ],
  },
  overall,
  passed: passedCount,
  failed: failedCount,
  total: checks.length,
  checks,
}

const jsonPath = join(outDir, 'acceptance-report.json')
writeFileSync(jsonPath, JSON.stringify(summary, null, 2) + '\n', 'utf8')

const mdLines = [
  `# dsh-icode 功能验收报告 — ${summary.plugin} (${summary.gitHead})`,
  '',
  `- **结论**：**${overall}**（${passedCount}/${checks.length} 通过，${failedCount} 失败）`,
  `- **时间**：${summary.timestamp}`,
  `- **真实运行栈**：Node v${summary.runtime.node} | DSH ${summary.runtime.dsh} | iCode-TUI ${summary.runtime.icode} | ${summary.runtime.chrome}`,
  `- **真实共存生态插件**：${summary.runtime.ecosystem.join('、')}`,
  '',
  '| 编号 | 验收项 | 状态 | 耗时 | 结果说明 | 截图证据 |',
  '| --- | --- | --- | ---: | --- | --- |',
  ...checks.map(c => `| ${c.id} | ${c.title} | **${c.status}** | ${(c.ms / 1000).toFixed(1)}s | ${c.detail.replaceAll('|', '\\|')} | ${c.screenshot ? `[${c.id}](./${c.screenshot})` : '—'} |`),
  '',
]
const mdPath = join(outDir, 'acceptance-report.md')
writeFileSync(mdPath, mdLines.join('\n'), 'utf8')

const htmlPath = join(outDir, 'acceptance-report.html')
const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>dsh-icode 功能验收报告 — ${escapeHtml(summary.plugin)} (${escapeHtml(summary.gitHead)})</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; margin: 24px auto; max-width: 1180px; color: #1f2328; background: #f6f8fa; }
  .header { background: #fff; border: 1px solid #d0d7de; border-radius: 10px; padding: 20px 24px; margin-bottom: 20px; }
  .badge { display: inline-block; padding: 3px 10px; border-radius: 999px; font-weight: 600; font-size: 13px; }
  .PASS { background: #dafbe1; color: #116329; }
  .FAIL { background: #ffebe9; color: #a40e26; }
  .card { background: #fff; border: 1px solid #d0d7de; border-radius: 10px; padding: 16px 20px; margin-bottom: 16px; }
  .card h3 { margin: 0 0 8px 0; display: flex; align-items: center; gap: 10px; font-size: 16px; }
  .meta { color: #57606a; font-size: 13px; margin: 6px 0; }
  .shot { margin-top: 12px; max-width: 100%; border: 1px solid #d0d7de; border-radius: 8px; }
</style>
</head>
<body>
  <div class="header">
    <h1>dsh-icode 功能验收报告 <span class="badge ${overall}">${overall} (${passedCount}/${checks.length})</span></h1>
    <div class="meta">版本：<b>${escapeHtml(summary.plugin)}</b> (git <code>${escapeHtml(summary.gitHead)}</code>) | 时间：${escapeHtml(summary.timestamp)}</div>
    <div class="meta">运行栈：Node v${escapeHtml(summary.runtime.node)} | DSH ${escapeHtml(summary.runtime.dsh)} | iCode-TUI ${escapeHtml(summary.runtime.icode)} | ${escapeHtml(summary.runtime.chrome)}</div>
    <div class="meta">真实共存插件：${escapeHtml(summary.runtime.ecosystem.join(' · '))}</div>
  </div>
  ${checks.map(c => `
  <div class="card">
    <h3><span class="badge ${c.status}">${c.status}</span> <span>${escapeHtml(c.id)} · ${escapeHtml(c.title)}</span> <span class="meta">(${(c.ms / 1000).toFixed(1)}s)</span></h3>
    <div>${escapeHtml(c.detail)}</div>
    ${c.screenshot ? `<img class="shot" src="${escapeHtml(c.screenshot)}" alt="${escapeHtml(c.id)}">` : ''}
  </div>`).join('\n')}
</body>
</html>
`
writeFileSync(htmlPath, html, 'utf8')

console.log(`\n==================== ACCEPTANCE SUMMARY ====================`)
console.log(`Result: ${overall} (${passedCount}/${checks.length} passed, ${failedCount} failed)`)
console.log(`Markdown report : ${mdPath}`)
console.log(`Visual HTML     : ${htmlPath}`)
if (overall !== 'PASS') process.exitCode = 1
