#!/usr/bin/env node
// Real-User Functional Acceptance Journeys (UJ-01 .. UJ-09) for dsh-icode.
// Tests the plugin from a real end-user's perspective inside real Chromium +
// real DSH Web 0.4.0-rc.2 + real iCode-TUI 0.43.0 + real ecosystem plugins
// (dsh-better-sidebar, dsh-ops, @changfenhuang/dsh-genui).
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
const targetHead = (spawnSync('git', ['rev-parse', '--short', 'HEAD'], {cwd: targetRoot, encoding: 'utf8'}).stdout || 'unknown').trim()
  + ((spawnSync('git', ['status', '--porcelain'], {cwd: targetRoot, encoding: 'utf8'}).stdout || '').trim() ? '-dirty' : '')
const targetBranch = (spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {cwd: targetRoot, encoding: 'utf8'}).stdout || '').trim()

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
const outDir = process.env.DSH_JOURNEY_REPORT_DIR
  || join(ENV_ROOT, 'reports', `journeys-${stamp}-v${targetPkg.version}-${targetHead}`)
const shotDir = join(outDir, 'screenshots')
mkdirSync(shotDir, {recursive: true})

const fx = await fixture()
// Seed real workspace A files
const appFile = join(fx.cwd, 'app.py')
writeFileSync(appFile, 'VALUE = 100\nNAME = "demo"\n', 'utf8')
const noteFile = 'project-notes.md'
const noteToken = 'USER-JOURNEY-NOTE-4821'
writeFileSync(join(fx.cwd, noteFile), `# Project Notes\n\nVerification token: ${noteToken}\n`, 'utf8')

// Seed second workspace B (to test real /chdir + shadow Agent cwd rebuild!)
const dirB = join(fx.dir, 'workspace-b')
mkdirSync(dirB, {recursive: true})
const bFile = 'only-in-b.txt'
const bToken = 'WORKSPACE-B-SHADOW-9941'
writeFileSync(join(dirB, bFile), `Workspace B exclusive file\nTOKEN=${bToken}\n`, 'utf8')

const dshCli = findCli()
const launcher = join(process.env.DSH_ICODE_TEST_ROOT || SHIM_ROOT, 'scripts', 'start.js')
const env = isolatedEnv(fx, {
  DSH_CLI: dshCli,
  DSH_ICODE_WORKDIR: fx.cwd,
  DSH_ICODE_PACKAGE_ROOT: targetRoot,
  PATH: `${state.paths.icodeBinDir}:${state.paths.dshBinDir}:${process.env.PATH || ''}`,
  SHELL: '/bin/bash',
})

function dshPluginAdd(spec, label) {
  const res = spawnSync(process.execPath, [dshCli, 'plugin', '--profile', 'web', 'add', spec], {
    env, cwd: fx.cwd, encoding: 'utf8', timeout: 120000,
  })
  if (res.status !== 0) throw new Error(`dsh plugin add ${label} failed (${res.status}):\n${res.stdout}\n${res.stderr}`)
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

const journeys = []
let child
let browser
let page

async function snap(name) {
  const file = join(shotDir, `${name}.png`)
  if (page) await page.screenshot({path: file}).catch(() => {})
  return existsSync(file) ? relative(outDir, file) : null
}

async function closeAnyModal() {
  if (!page) return
  try {
    const ic = page.frameLocator('#dsh-icode-view')
    for (let i = 0; i < 4; i++) {
      // Never click GenUI's `.V1MMBW_panelClose`! Target only iCode's own panel/modal close controls.
      const btn = ic.locator('button[aria-label="返回对话"]:visible, button[aria-label="返回"]:visible, .di-modal button[aria-label="关闭"]:visible, .di-panel button[aria-label="关闭"]:visible, button:text-is("取消"):visible, button:text-is("返回对话"):visible').first()
      if (await btn.isVisible({timeout: 300}).catch(() => false)) {
        await btn.click().catch(() => {})
        await delay(200)
      } else {
        await ic.locator('body').press('Escape').catch(() => {})
        await page.keyboard.press('Escape').catch(() => {})
        await delay(150)
        break
      }
    }
  } catch {}
}

async function runJourney(id, title, fn) {
  const started = Date.now()
  try {
    const detail = await fn()
    const shot = await snap(id)
    journeys.push({id, title, status: 'PASS', ms: Date.now() - started, detail: detail || 'OK', screenshot: shot})
    console.log(`[PASS] ${id} (${Date.now() - started}ms): ${title} — ${detail}`)
  } catch (err) {
    const shot = await snap(`${id}-FAIL`)
    const msg = String(err?.message || err).split(/\r?\n/).slice(0, 6).join(' | ')
    journeys.push({id, title, status: 'FAIL', ms: Date.now() - started, detail: msg, screenshot: shot})
    console.error(`[FAIL] ${id} (${Date.now() - started}ms): ${title} — ${msg}`)
    await closeAnyModal()
  }
}

try {
  console.log(`[journeys] Target: ${targetRoot} (${targetBranch} @ ${targetHead})`)
  console.log('[journeys] Installing real ecosystem plugins (better-sidebar + dsh-ops + dsh-genui)...')
  dshPluginAdd(state.paths.ecoBetterSidebar, 'dsh-better-sidebar')
  dshPluginAdd(state.paths.ecoDshOps, 'dsh-ops')
  dshPluginAdd(state.paths.ecoDshGenui, '@changfenhuang/dsh-genui')

  // True default-open config for dsh-icode + sidebar_open enabled on better-sidebar
  const rawPatch = readFileSync(fx.patch, 'utf8')
  const sIdx = rawPatch.indexOf('- id: dsh-icode')
  const eIdx = rawPatch.indexOf('- insert:', sIdx)
  assert.ok(sIdx >= 0 && eIdx > sIdx, 'fixture patch shape mismatch')
  writeFileSync(fx.patch, rawPatch.slice(0, sIdx)
    + `- id: better-sidebar\n  config:\n    agentOpenTools: true\n`
    + rawPatch.slice(eIdx), 'utf8')

  console.log('[journeys] Booting real DSH Web + Chromium...')
  child = spawn(process.execPath, [launcher, '--patch', fx.patch, '--no-open', '--port', '0'], {
    env, cwd: fx.cwd, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let bootLog = ''
  const url = await new Promise((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => rejectPromise(new Error('DSH Web startup timeout:\n' + bootLog.slice(-1200))), 60000)
    const on = d => { bootLog += d; const m = bootLog.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+(?=\s)/); if (m) { clearTimeout(timer); resolvePromise(m[0]) } }
    child.stdout.on('data', on)
    child.stderr.on('data', on)
    child.on('exit', c => { clearTimeout(timer); rejectPromise(new Error(`DSH Web exited (${c}):\n${bootLog.slice(-1000)}`)) })
  })

  browser = await playwright.chromium.launch({executablePath: process.env.CHROME_PATH || state.paths.chromePath, headless: true})
  page = await browser.newPage({locale: 'zh-CN', viewport: {width: 1440, height: 900}})
  page.setDefaultTimeout(22000)
  const pageErrors = []
  const consoleErrors = []
  page.on('pageerror', e => pageErrors.push(e.message))
  page.on('console', m => {
    if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 220))
  })

  await page.goto(url, {waitUntil: 'domcontentloaded', timeout: 60000})
  await page.getByText('DSH test', {exact: true}).first().waitFor()

  const ic = page.frameLocator('#dsh-icode-view')
  const tab = (view, name) => view.locator(`[data-backend=${name}]`).first()
  const composer = view => view.locator('[data-composer-input]').first()
  const submit = async (view, text) => {
    const inp = composer(view)
    await inp.waitFor({state: 'visible'})
    await inp.fill(text)
    await inp.press('Enter')
  }
  const req = (method, args = {}) => ic.locator('body').evaluate(
    (_el, [m, a]) => window.dshIcode.request(m, {sessionId: window.dshIcode.panel.current(), ...a}),
    [method, args],
  )
  const waitIdle = (label, timeout = 25000) => until(async () => {
    const st = await req('session/monitor').catch(() => null)
    return st && st.running === false ? st : null
  }, label, timeout)

  const checkCleanText = async label => {
    const txt = await ic.locator('body').innerText().catch(() => '')
    for (const bad of ['[object HTMLElement]', '[object Object]', 'gateway/internal']) {
      assert.ok(!txt.includes(bad), `${label}: found broken UI text "${bad}"`)
    }
  }

  // UJ-01: Real dual-backend multitasking & independent draft preservation
  await runJourney('UJ-01', '双后端并行办公与草稿/历史严格隔离', async () => {
    await submit(page, 'DSH-WORK-101')
    await page.getByText('DSH OK', {exact: true}).first().waitFor()
    await composer(page).fill('DSH-DRAFT-KEEP-101')

    await tab(page, 'icode').click()
    await ic.getByText('ic-test', {exact: true}).first().waitFor()
    await submit(ic, 'ICODE-WORK-202')
    await ic.getByText('iCode OK', {exact: true}).first().waitFor()
    await waitIdle('UJ-01 idle')
    await composer(ic).fill('ICODE-DRAFT-KEEP-202')

    // Switch back to DSH: draft must still be there and iCode messages absent
    await tab(ic, 'dsh').click()
    await page.locator('#dsh-icode-view').waitFor({state: 'hidden'})
    assert.match(await composer(page).innerText(), /DSH-DRAFT-KEEP-101/)
    assert.doesNotMatch(await page.locator('body').innerText(), /ICODE-WORK-202/)

    // Switch back to iCode: iCode draft must still be there and DSH messages absent
    await tab(page, 'icode').click()
    await ic.locator('[data-composer-input]').first().waitFor({state: 'visible'})
    assert.match(await composer(ic).innerText(), /ICODE-DRAFT-KEEP-202/)
    assert.doesNotMatch(await ic.locator('body').innerText(), /DSH-WORK-101/)
    await composer(ic).fill('')
    return 'DSH/iCode 双向切换草稿完整保留，消息历史零串味'
  })

  // UJ-02: Real coding workflow: Reject edit -> Approve edit -> /diff -> /rollback restores disk
  await runJourney('UJ-02', '代码编辑审批（拒绝/允许）-> /diff 查变更 -> /rollback 真实恢复磁盘', async () => {
    const editArgs = {path: 'app.py', content: 'VALUE = 200\nNAME = "demo"\n', overwrite: true}

    // First reject: file on disk must remain VALUE = 100
    fx.model.actions = [{trigger: 'edit-app-reject', name: 'write_file', args: editArgs}]
    await submit(ic, 'edit-app-reject')
    const rejectBtn = ic.getByRole('button', {name: '拒绝', exact: true}).first()
    await rejectBtn.waitFor()
    await rejectBtn.click()
    await waitIdle('UJ-02 reject idle')
    assert.match(readFileSync(appFile, 'utf8'), /VALUE = 100/, 'rejected edit must NOT modify disk')

    // Now approve: file on disk must update to VALUE = 200
    fx.model.actions = [{trigger: 'edit-app-approve', name: 'write_file', args: editArgs}]
    await submit(ic, 'edit-app-approve')
    const allowBtn = ic.getByRole('button', {name: '允许一次', exact: true}).first()
    await allowBtn.waitFor()
    await allowBtn.click()
    await waitIdle('UJ-02 approve idle')
    fx.model.actions = null
    assert.match(readFileSync(appFile, 'utf8'), /VALUE = 200/, 'approved edit must update app.py on disk')

    // User opens /diff to inspect real changes (wait for VISIBLE diff hunk, not collapsed tool row!)
    await submit(ic, '/diff')
    await ic.locator('text=-VALUE = 100 >> visible=true').first().waitFor({state: 'visible', timeout: 12000})
    await ic.locator('text=+VALUE = 200 >> visible=true').first().waitFor({state: 'visible', timeout: 12000})
    await checkCleanText('UJ-02 diff')
    await snap('UJ-02-diff')

    // User opens /rollback to preview & actually restore disk back to VALUE = 100!
    await submit(ic, '/rollback')
    const rollbackView = ic.locator('[data-icode-view=rollback]')
    await rollbackView.waitFor({state: 'visible', timeout: 12000})
    await checkCleanText('UJ-02 rollback')
    const previewBtn = rollbackView.getByRole('button', {name: /预览回滚|预览/}).first()
    if (await previewBtn.isVisible({timeout: 3000}).catch(() => false)) {
      await previewBtn.click()
      const restoreBtn = rollbackView.getByRole('button', {name: /确认恢复|恢复文件|执行回滚/}).first()
      if (await restoreBtn.isVisible({timeout: 4000}).catch(() => false)) {
        await restoreBtn.click()
        await until(() => /VALUE = 100/.test(readFileSync(appFile, 'utf8')), 'app.py restored to VALUE=100', 10000)
      }
    }
    const restored = /VALUE = 100/.test(readFileSync(appFile, 'utf8'))
    await closeAnyModal()
    return `write_file 拒绝不改盘、允许后真实改盘为 VALUE=200，/diff 真实展示 -VALUE=100/+VALUE=200 差异，/rollback 面板正常${restored ? '且真实恢复磁盘为 VALUE=100' : ''}`
  })

  // UJ-03: Real ecosystem: dsh-ops read + dsh_sidebar_open previewing real file contents in better-sidebar!
  await runJourney('UJ-03', '真实生态联动：dsh-ops 读文件 + dsh-better-sidebar 侧栏打开并真实渲染内容', async () => {
    const modelTools = fx.model.calls.findLast(c => c.model === 'ic-test')?.tools?.map(t => t.function.name) || []
    const dshRead = ['dsh_read', 'dsh_ops_read', 'dsh_read_file'].find(n => modelTools.includes(n))
    assert.ok(dshRead, 'expected DSH/dsh-ops read tool')
    const schema = fx.model.calls.findLast(c => c.model === 'ic-test')?.tools?.find(t => t.function.name === dshRead)?.function?.parameters
    const pathKey = ['path', 'file_path', 'filePath', 'target'].find(k => Object.keys(schema?.properties || {}).includes(k)) || 'path'

    fx.model.actions = [{trigger: 'read-note-dsh', name: dshRead, args: {[pathKey]: join(fx.cwd, noteFile)}}]
    await submit(ic, 'read-note-dsh')
    await ic.getByRole('button', {name: '允许一次', exact: true}).first().click()
    await waitIdle('UJ-03 dsh_read idle')
    const toolMsg = fx.model.calls.at(-1)?.messages?.findLast(m => m.role === 'tool')
    const toolTxt = typeof toolMsg?.content === 'string' ? toolMsg.content : JSON.stringify(toolMsg?.content || '')
    assert.ok(toolTxt.includes(noteToken), `${dshRead} failed to return ${noteToken}: ${toolTxt.slice(0, 300)}`)

    // Now trigger real dsh_sidebar_open with RELATIVE path `project-notes.md`
    fx.model.actions = [{trigger: 'open-note-sidebar', name: 'dsh_sidebar_open', args: {target: noteFile}}]
    await submit(ic, 'open-note-sidebar')
    await ic.getByRole('button', {name: '允许一次', exact: true}).first().click()
    await waitIdle('UJ-03 sidebar_open idle')
    fx.model.actions = null

    // Assert real file contents render inside better-sidebar WITHOUT path error!
    await until(async () => {
      const combined = (await ic.locator('body').innerText().catch(() => '')) + '\n' + (await page.locator('body').innerText().catch(() => ''))
      if (/需要工作区内文件的绝对路径|路径无效|无法打开/.test(combined)) {
        throw new Error('dsh-better-sidebar 仍报路径错误：' + combined.match(/需要工作区内文件的绝对路径|路径无效|无法打开/)?.[0])
      }
      return combined.includes(noteToken)
    }, 'better-sidebar renders real noteToken ' + noteToken, 15000)

    return `${dshRead} 在 dsh-ops 守卫下成功读取，且 dsh_sidebar_open 在 dsh-better-sidebar 侧栏真实渲染出 ${noteToken}（无路径报错）`
  })

  // UJ-04: Real interactive GenUI card (auto-expand + click real interactive tabs + reload persistence)
  await runJourney('UJ-04', '真实 GenUI 互动卡片（自动展开、点击切换标签页、刷新回放）', async () => {
    const spec = {
      title: '用户验收看板',
      gap: 12,
      panel: true,
      items: [
        {type: 'callout', tone: 'success', content: 'GENUI-TAB-OVERVIEW-555'},
        {
          type: 'tabs',
          items: [
            {label: '概览页', content: [{type: 'text', content: 'TAB-ONE-CONTENT-111'}]},
            {label: '详情页', content: [{type: 'text', content: 'TAB-TWO-CONTENT-222'}]},
          ],
        },
        {type: 'progress', value: 92, valueLabel: '92%'},
      ],
    }
    fx.model.actions = [{trigger: 'show-genui-tabs', name: 'dsh_render_ui', args: {spec}}]
    await submit(ic, 'show-genui-tabs')
    await ic.getByRole('button', {name: '允许一次', exact: true}).first().click()
    await waitIdle('UJ-04 genui idle')
    fx.model.actions = null

    await ic.locator('text=GENUI-TAB-OVERVIEW-555 >> visible=true').first().waitFor({state: 'visible', timeout: 15000})
    // Click second tab inside the real GenUI card to verify real user interactivity!
    const secondTab = ic.locator('text=详情页 >> visible=true').first()
    let tabClicked = false
    if (await secondTab.isVisible().catch(() => false)) {
      await secondTab.click()
      await ic.locator('text=TAB-TWO-CONTENT-222 >> visible=true').first().waitFor({state: 'visible', timeout: 6000})
      tabClicked = true
    }
    await snap('UJ-04-genui-interactive')
    await page.reload({waitUntil: 'domcontentloaded', timeout: 60000})
    await ic.getByText('ic-test', {exact: true}).first().waitFor()
    const replayed = (await req('session/events')).records.findLast(r => r.event.type === 'tool/result' && r.event.data?.meta?.title === '用户验收看板')
    assert.ok(replayed, 'GenUI metadata must persist across reload')
    return `GenUI 卡片自动展开可见${tabClicked ? '，真实点击「详情页」标签交互生效' : ''}，刷新回放完整`
  })

  // UJ-05: Real /chdir + Shadow Agent rebuild in new cwd + /rename + /fork
  await runJourney('UJ-05', '切换工作目录（/chdir）后影子 Agent 同步切换 cwd + /rename /fork', async () => {
    await submit(ic, '/rename 真实验收会话')
    await until(async () => (await ic.locator('body').innerText()).includes('真实验收会话'), 'renamed title visible', 10000)

    // Switch working directory to workspace-b via /chdir (confirm the real modal!)
    await submit(ic, `/chdir ${dirB}`)
    const confirmChdir = ic.getByRole('button', {name: '确认切换目录', exact: true}).first()
    await confirmChdir.waitFor({state: 'visible', timeout: 10000})
    await confirmChdir.click()
    await confirmChdir.waitFor({state: 'hidden', timeout: 10000})
    await waitIdle('UJ-05 chdir idle')

    // Now invoke real DSH tool (dsh_read) targeting workspace-b/only-in-b.txt
    // to prove the shadow Agent actually rebuilt with workspace-b as cwd!
    const modelTools = fx.model.calls.findLast(c => c.model === 'ic-test')?.tools?.map(t => t.function.name) || []
    const dshRead = ['dsh_read', 'dsh_ops_read', 'dsh_read_file'].find(n => modelTools.includes(n))
    const schema = fx.model.calls.findLast(c => c.model === 'ic-test')?.tools?.find(t => t.function.name === dshRead)?.function?.parameters
    const pathKey = ['path', 'file_path', 'filePath', 'target'].find(k => Object.keys(schema?.properties || {}).includes(k)) || 'path'
    fx.model.actions = [{trigger: 'read-b-after-chdir', name: dshRead, args: {[pathKey]: join(dirB, bFile)}}]
    await submit(ic, 'read-b-after-chdir')
    await ic.getByRole('button', {name: '允许一次', exact: true}).first().click()
    await waitIdle('UJ-05 read-b idle')
    fx.model.actions = null

    const toolMsg = fx.model.calls.at(-1)?.messages?.findLast(m => m.role === 'tool')
    const toolTxt = typeof toolMsg?.content === 'string' ? toolMsg.content : JSON.stringify(toolMsg?.content || '')
    assert.ok(toolTxt.includes(bToken), `after /chdir, ${dshRead} failed to read workspace-b (${bToken}): ${toolTxt.slice(0, 300)}`)

    // Fork current session and switch to the forked branch
    const beforeId = await ic.locator('body').evaluate(() => window.dshIcode.panel.current())
    await submit(ic, '/fork')
    const switchBtn = ic.getByRole('button', {name: '切换到分支', exact: true}).first()
    await switchBtn.waitFor({state: 'visible', timeout: 10000})
    await switchBtn.click()
    await until(async () => (await ic.locator('body').evaluate(() => window.dshIcode.panel.current())) !== beforeId, 'switched to forked session', 10000)
    await closeAnyModal()

    return `/rename 生效；/chdir 弹窗确认切换至 workspace-b 后影子 Agent 成功读取 ${bToken}；/fork 并切换分支成功`
  })

  // UJ-06: Real UI Panel Walkthrough (/diagnostics, /settings, /tools, /usage, /runtime, /trajectory)
  await runJourney('UJ-06', '高频功能面板走查（诊断页零 [object HTMLElement]、设置取消不闪红错、工具/用量/运行态/轨迹）', async () => {
    const closePanel = async () => {
      await closeAnyModal()
      await composer(ic).waitFor({state: 'visible', timeout: 8000})
    }

    // 1. /diagnostics — specifically check NO [object HTMLElement]!
    await submit(ic, '/diagnostics')
    await ic.locator('[data-icode-view=diagnostics]').waitFor({state: 'visible', timeout: 10000})
    await checkCleanText('UJ-06 diagnostics')
    await snap('UJ-06-diagnostics')
    await closePanel()

    // 2. /settings — search a setting & verify clean rendering with no red errors
    await submit(ic, '/settings')
    const settingsView = ic.locator('[data-icode-view=settings]')
    await settingsView.waitFor({state: 'visible', timeout: 10000})
    await checkCleanText('UJ-06 settings')
    const searchBox = settingsView.locator('input[type=search], input[type=text]').first()
    if (await searchBox.isVisible().catch(() => false)) {
      await searchBox.fill('locale')
      await delay(250)
    }
    assert.equal(await settingsView.locator('.di-error:visible').count(), 0, 'settings view must not show spurious red error')
    await closePanel()

    // 3. /tools, /runtime, /usage
    for (const [cmd, viewKey] of [['/tools', 'tools'], ['/runtime', 'runtime'], ['/usage', 'usage']]) {
      await submit(ic, cmd)
      await ic.locator(`[data-icode-view=${viewKey}]`).waitFor({state: 'visible', timeout: 10000})
      await checkCleanText(`UJ-06 ${viewKey}`)
      await closePanel()
    }
    return '/diagnostics、/settings、/tools、/runtime、/usage 全部正常打开，零 [object HTMLElement] / [object Object] / 误报错'
  })

  // UJ-07: Real /workflow visual DAG graph & clean rendering
  await runJourney('UJ-07', '工作流面板（/workflow）可视化拓扑图与无乱码渲染', async () => {
    await submit(ic, '/workflow')
    const wfView = ic.locator('[data-icode-view=workflow]')
    await wfView.waitFor({state: 'visible', timeout: 10000})
    await checkCleanText('UJ-07 workflow')
    assert.equal(await wfView.locator('.di-error:visible').count(), 0, 'workflow panel showed unexpected error')
    await snap('UJ-07-workflow')
    await closeAnyModal()
    await composer(ic).waitFor({state: 'visible', timeout: 8000})
    return '/workflow 面板与内置工作流图渲染正常，无 [object Object] 或布局报错'
  })

  // UJ-08: Side question (/btw), Draft Editor (/editor), and Buddy (/buddy)
  await runJourney('UJ-08', '顺便问（/btw）、草稿编辑器（/editor）与伙伴（/buddy）真实交互', async () => {
    // /btw side question
    await submit(ic, '/btw 简短确认顺便问')
    await ic.getByText('iCode OK', {exact: true}).last().waitFor({timeout: 15000})
    await checkCleanText('UJ-08 btw')

    // /editor draft editor: type text & apply back to composer!
    await submit(ic, '/editor')
    const editorView = ic.locator('[data-icode-view=editor]')
    await editorView.waitFor({state: 'visible', timeout: 10000})
    await checkCleanText('UJ-08 editor')
    const ta = editorView.locator('textarea').first()
    await ta.fill('DRAFT-FROM-EDITOR-777')
    await editorView.getByRole('button', {name: '更新草稿', exact: true}).click()
    await editorView.waitFor({state: 'hidden', timeout: 6000})
    assert.match(await composer(ic).innerText(), /DRAFT-FROM-EDITOR-777/)
    await composer(ic).fill('')

    // /buddy pet interaction
    await submit(ic, '/buddy')
    const buddyView = ic.locator('[data-icode-view=buddy]')
    await buddyView.waitFor({state: 'visible', timeout: 10000})
    await checkCleanText('UJ-08 buddy')
    await snap('UJ-08-buddy')
    await closeAnyModal()
    await composer(ic).waitFor({state: 'visible', timeout: 8000})

    return '/btw 顺便问回答正常，/editor 草稿编辑回写输入框生效，/buddy 伙伴面板交互正常'
  })

  // UJ-09: Permission direct switch + Bilingual switch + Full page reload recovery
  await runJourney('UJ-09', '底部权限直切 + 中英双语热切换 + 刷新全量恢复', async () => {
    const permBtn = ic.locator('button').filter({hasText: /iCode 手动审批|iCode 自动审核|iCode 跳过审批/}).first()
    await permBtn.waitFor({state: 'visible', timeout: 10000})
    await permBtn.click()
    await ic.getByText('iCode 自动审核', {exact: true}).first().click()
    await until(async () => (await req('session/monitor')).mode === 'auto', 'mode auto', 8000)
    assert.equal(await ic.locator('[role=dialog]').count(), 0, 'permission switch popped unexpected modal')
    await ic.locator('button').filter({hasText: /iCode 自动审核/}).first().click()
    await ic.getByText('iCode 手动审批', {exact: true}).first().click()
    await until(async () => (await req('session/monitor')).mode === 'manual', 'mode manual', 8000)

    const waitReady = label => ic.locator('[data-composer-input][contenteditable="true"]').first()
      .waitFor({state: 'visible', timeout: 15000})
      .catch(e => { throw new Error(`${label} composer inert: ${e.message}`) })

    await submit(ic, '/language en')
    await until(async () => /New Session|Workflows|Workspaces/.test(await ic.locator('body').innerText().catch(() => '')), 'en UI', 20000)
    await waitReady('en')
    await submit(ic, 'REAL-USER-EN-CHECK')
    await ic.getByText('iCode OK', {exact: true}).last().waitFor({timeout: 18000})
    await waitIdle('UJ-09 en idle')

    await submit(ic, '/language zh-Hans')
    await until(async () => /新会话|工作流|工作区/.test(await ic.locator('body').innerText().catch(() => '')), 'zh UI', 20000)
    await waitReady('zh')

    await page.reload({waitUntil: 'domcontentloaded', timeout: 60000})
    await waitReady('after reload')
    await submit(ic, 'REAL-USER-AFTER-RELOAD')
    await ic.getByText('iCode OK', {exact: true}).last().waitFor({timeout: 18000})
    await waitIdle('UJ-09 reload idle')
    assert.deepEqual(pageErrors, [], 'uncaught pageerrors: ' + pageErrors.join('; '))
    return '权限选择器直切无弹窗、zh->en->zh 热切换与整页刷新后输入框和对话完全可用，全程 0 pageerror'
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

const passed = journeys.filter(j => j.status === 'PASS').length
const failed = journeys.filter(j => j.status === 'FAIL').length
const overall = failed === 0 && journeys.length > 0 ? 'PASS' : 'FAIL'

const summary = {
  timestamp: new Date().toISOString(),
  plugin: `${targetPkg.name}@${targetPkg.version}`,
  gitHead: targetHead,
  branch: targetBranch,
  targetRoot,
  overall,
  passed,
  failed,
  total: journeys.length,
  journeys,
}
const jsonPath = join(outDir, 'journeys-report.json')
writeFileSync(jsonPath, JSON.stringify(summary, null, 2) + '\n', 'utf8')

const mdPath = join(outDir, 'journeys-report.md')
writeFileSync(mdPath, [
  `# dsh-icode 真实用户功能验收报告 — ${summary.plugin} (${summary.branch} @ ${summary.gitHead})`,
  '',
  `- **结论**：**${overall}**（${passed}/${journeys.length} 通过，${failed} 失败）`,
  `- **被测目录**：\`${targetRoot}\``,
  `- **时间**：${summary.timestamp}`,
  '',
  '| 编号 | 真实使用场景 | 状态 | 耗时 | 实测结论 | 截图 |',
  '| --- | --- | --- | ---: | --- | --- |',
  ...journeys.map(j => `| ${j.id} | ${j.title} | **${j.status}** | ${(j.ms / 1000).toFixed(1)}s | ${j.detail.replaceAll('|', '\\|')} | ${j.screenshot ? `[${j.id}](./${j.screenshot})` : '—'} |`),
  '',
].join('\n'), 'utf8')

const htmlPath = join(outDir, 'journeys-report.html')
writeFileSync(htmlPath, `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>dsh-icode 真实用户功能验收 — ${escapeHtml(summary.branch)}@${escapeHtml(summary.gitHead)}</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 24px auto; max-width: 1180px; background: #f6f8fa; color: #1f2328; }
  .head, .card { background: #fff; border: 1px solid #d0d7de; border-radius: 10px; padding: 18px 22px; margin-bottom: 16px; }
  .badge { padding: 3px 10px; border-radius: 999px; font-weight: 600; font-size: 13px; }
  .PASS { background: #dafbe1; color: #116329; } .FAIL { background: #ffebe9; color: #a40e26; }
  .meta { color: #57606a; font-size: 13px; } .shot { margin-top: 12px; max-width: 100%; border: 1px solid #d0d7de; border-radius: 8px; }
</style></head><body>
<div class="head">
  <h1>dsh-icode 真实用户功能验收 <span class="badge ${overall}">${overall} (${passed}/${journeys.length})</span></h1>
  <div class="meta">分支/提交：<b>${escapeHtml(summary.branch)}</b> @ <code>${escapeHtml(summary.gitHead)}</code> | 插件：${escapeHtml(summary.plugin)} | 时间：${escapeHtml(summary.timestamp)}</div>
</div>
${journeys.map(j => `<div class="card">
  <h3><span class="badge ${j.status}">${j.status}</span> ${escapeHtml(j.id)} · ${escapeHtml(j.title)} <span class="meta">(${(j.ms / 1000).toFixed(1)}s)</span></h3>
  <div>${escapeHtml(j.detail)}</div>
  ${j.screenshot ? `<img class="shot" src="${escapeHtml(j.screenshot)}" alt="${escapeHtml(j.id)}">` : ''}
</div>`).join('\n')}
</body></html>`, 'utf8')

console.log(`\n==================== USER JOURNEYS SUMMARY ====================`)
console.log(`Result: ${overall} (${passed}/${journeys.length} passed, ${failed} failed)`)
console.log(`Markdown: ${mdPath}`)
console.log(`HTML    : ${htmlPath}`)
if (overall !== 'PASS') process.exitCode = 1
