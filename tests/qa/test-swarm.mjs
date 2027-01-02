#!/usr/bin/env node
// Real Agent Teams (蜂群模式 @nanmicoder/dsh-agent-teams@0.1.34) E2E functional
// acceptance for the classic iframe/shadow-agent architecture (e.g.
// t3/refactor-review-implementation).
//
// Installs both the target dsh-icode worktree and @nanmicoder/dsh-agent-teams
// via official `dsh plugin --profile web add` inside the isolated fixture
// DSH_HOME so the target worktree's `.local/dsh-icode.yml` is never touched.
import assert from 'node:assert/strict'
import {spawn, spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync} from 'node:fs'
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
const teamsPkg = JSON.parse(readFileSync(join(ecoTeamsDir, 'package.json'), 'utf8'))

const targetPkg = JSON.parse(readFileSync(join(targetRoot, 'package.json'), 'utf8'))
const targetHead = (spawnSync('git', ['rev-parse', '--short', 'HEAD'], {cwd: targetRoot, encoding: 'utf8'}).stdout || 'unknown').trim()
const targetBranch = (spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {cwd: targetRoot, encoding: 'utf8'}).stdout || '').trim()

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
const outDir = join(ENV_ROOT, 'reports', `swarm-${stamp}-v${targetPkg.version}-${targetHead}`)
mkdirSync(outDir, {recursive: true})

const fx = await fixture()
const defaultWs = join(fx.dir, 'Documents', 'deepseek-harness', 'default-workspace')
mkdirSync(defaultWs, {recursive: true})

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

function lastToolReply(calls, modelPrefix = null) {
  for (let i = calls.length - 1; i >= 0; i--) {
    const c = calls[i]
    if (modelPrefix && !String(c?.model || '').startsWith(modelPrefix)) continue
    const tmsg = c?.messages?.findLast(m => m.role === 'tool')
    if (tmsg) return typeof tmsg.content === 'string' ? tmsg.content : JSON.stringify(tmsg.content || '')
  }
  return ''
}

let child
let browser
let page
let serverLog = ''
const results = []
const diagnostics = {}

async function snap(name) {
  const shot = join(outDir, `${name}.png`)
  if (page) await page.screenshot({path: shot}).catch(() => {})
  return existsSync(shot) ? relative(outDir, shot) : null
}

async function runStep(id, title, fn) {
  const started = Date.now()
  try {
    const res = await fn()
    const detail = typeof res === 'string' ? res : (res?.detail || 'OK')
    const extraShots = Array.isArray(res?.screenshots) ? res.screenshots.filter(Boolean) : []
    const shot = await snap(id)
    results.push({
      id, title, status: 'PASS', ms: Date.now() - started, detail,
      screenshot: shot, extraScreenshots: extraShots,
    })
    console.log(`[PASS] ${id} (${Date.now() - started}ms): ${title} — ${detail}`)
  } catch (err) {
    const shot = await snap(`${id}-FAIL`)
    const msg = String(err?.message || err).split(/\r?\n/).slice(0, 8).join(' | ')
    results.push({
      id, title, status: 'FAIL', ms: Date.now() - started, detail: msg,
      screenshot: shot, extraScreenshots: [],
    })
    console.error(`[FAIL] ${id} (${Date.now() - started}ms): ${title} — ${msg}`)
  }
}

try {
  console.log(`[swarm] Target: ${targetRoot} (${targetBranch} @ ${targetHead}, v${targetPkg.version})`)
  console.log(`[swarm] Plugin: ${teamsPkg.name}@${teamsPkg.version}`)
  dshPluginAdd(targetRoot, 'dsh-icode')
  dshPluginAdd(ecoTeamsDir, '@nanmicoder/dsh-agent-teams')

  // True default-open for dsh-icode (remove explicit allow row from fixture patch)
  const rawPatch = readFileSync(fx.patch, 'utf8')
  const sIdx = rawPatch.indexOf('- id: dsh-icode')
  const eIdx = rawPatch.indexOf('- insert:', sIdx)
  assert.ok(sIdx >= 0 && eIdx > sIdx, 'fixture patch shape mismatch')
  writeFileSync(fx.patch, rawPatch.slice(0, sIdx) + rawPatch.slice(eIdx), 'utf8')

  child = spawn(process.execPath, [launcher, '--patch', fx.patch, '--no-open', '--port', '0'], {
    env, cwd: fx.cwd, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let bootLog = ''
  const appendServerLog = d => {
    const s = String(d)
    serverLog += s
    if (serverLog.length > 200_000) serverLog = serverLog.slice(-150_000)
  }
  const url = await new Promise((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => rejectPromise(new Error('DSH Web startup timeout:\n' + bootLog.slice(-1200))), 60000)
    const on = d => {
      appendServerLog(d)
      bootLog += d
      const m = bootLog.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+(?=\s)/)
      if (m) { clearTimeout(timer); resolvePromise(m[0]) }
    }
    child.stdout.on('data', on)
    child.stderr.on('data', on)
    child.on('exit', c => { clearTimeout(timer); rejectPromise(new Error(`DSH Web exited (${c}):\n${bootLog.slice(-1200)}`)) })
  })
  const authToken = new URL(url).searchParams.get('token') || ''

  browser = await playwright.chromium.launch({executablePath: process.env.CHROME_PATH || state.paths.chromePath, headless: true})
  page = await browser.newPage({locale: 'zh-CN', viewport: {width: 1440, height: 900}})
  page.setDefaultTimeout(22000)
  const pageErrors = []
  page.on('pageerror', e => pageErrors.push(e.message))

  await page.goto(url, {waitUntil: 'domcontentloaded', timeout: 60000})
  await page.getByText('DSH test', {exact: true}).first().waitFor()

  const ic = page.frameLocator('#dsh-icode-view')
  const submit = async (view, text) => {
    const inp = view.locator('[data-composer-input]').first()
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

  const fetchTeamsState = async (archived = false) => page.evaluate(async ([tok, isArchived]) => {
    const u = `/plugins/dsh-agent-teams/state${isArchived ? '?archived=1' : ''}`
    const headers = tok ? {Authorization: `Bearer ${tok}`} : {}
    const r = await fetch(u, {headers, credentials: 'include'})
    const text = await r.text()
    try { return {status: r.status, json: JSON.parse(text)} }
    catch { return {status: r.status, text: text.slice(0, 400)} }
  }, [authToken, archived])

  const approveInIcodeIfPrompted = async (timeout = 12000) => {
    const btn = ic.getByRole('button', {name: '允许一次', exact: true}).first()
    try {
      await btn.waitFor({state: 'visible', timeout})
      await btn.click()
      return true
    } catch {
      return false
    }
  }

  let modelTools = []
  let teamTools = []

  // SW-01: DSH native tab Agent Teams create + Card + Workspace + Console UI
  await runStep('SW-01', 'DSH 原生标签与蜂群插件共存：创建团队 + 对话卡片 + 团队协作工作台 + 团队控制台 UI 渲染', async () => {
    const dshTeamArgs = {
      name: 'dsh-native-swarm',
      description: 'Verify AgentTeams on DSH native tab',
      approval: 'required',
      plan: {
        members: [{name: 'member-1', role: 'Dev'}],
        tasks: [{id: 't1', subject: 'Native check', assignee: 'member-1'}],
      },
    }
    fx.model.actions = [{trigger: 'dsh-swarm-go', name: 'agent_teams_create', args: dshTeamArgs}]
    await submit(page, 'dsh-swarm-go')
    const btn = page.getByRole('button', {name: /允许一次|Allow once/i}).first()
    if (await btn.isVisible({timeout: 2500}).catch(() => false)) await btn.click()
    await until(() => {
      const last = fx.model.calls.at(-1)
      const tmsg = last?.messages?.findLast(m => m.role === 'tool')
      return JSON.stringify(tmsg?.content || '').includes('dsh-native-swarm')
    }, 'DSH native agent_teams_create', 20000)
    fx.model.actions = null

    const nativeTeamFile = join(defaultWs, '.agent-teams', 'dsh-native-swarm', 'team.json')
    assert.ok(existsSync(nativeTeamFile), `expected native team.json at ${nativeTeamFile}`)

    // Verify conversation card renders in DSH native tab
    const card = page.locator('[data-agent-teams-card][data-team-id="dsh-native-swarm"]').first()
    await card.waitFor({state: 'visible', timeout: 10000})
    const cardText = await card.innerText()
    assert.ok(cardText.includes('dsh-native-swarm') && cardText.includes('member-1'), `unexpected card text: ${cardText}`)

    // Open right-hand AgentTeams workspace panel via 查看团队 button
    const viewBtn = card.getByRole('button', {name: /查看团队|View team/i}).first()
    await viewBtn.click()
    const wsPanel = page.locator('[data-agent-teams-workspace]').first()
    await wsPanel.waitFor({state: 'visible', timeout: 10000})
    await delay(1200)
    const wsText = await wsPanel.innerText().catch(() => '')
    const nativeStateApi = await fetchTeamsState(false)
    diagnostics.nativeSwarmUi = {
      cardText: cardText.replace(/\s+/g, ' ').trim(),
      workspaceRendered: wsText.includes('dsh-native-swarm'),
      workspaceHasConnectError: wsText.includes('暂时无法连接团队服务') || wsText.includes('Unable to connect'),
      workspaceHasTaskNativeCheck: wsText.includes('Native check'),
      stateApiStatus: nativeStateApi.status,
      stateApiTeams: nativeStateApi?.json?.teams?.map(t => t.teamId) || null,
      stateApiRaw: nativeStateApi.text || null,
    }
    const wsShot = await snap('SW-01-workspace')

    // Open cross-workspace TeamConsole
    const consoleBtn = wsPanel.getByRole('button', {name: /团队控制台|Team Console/i}).first()
    await consoleBtn.click()
    const consoleEl = page.locator('[data-agent-teams-console]').first()
    await consoleEl.waitFor({state: 'visible', timeout: 10000})
    await delay(1200)
    const consoleText = await consoleEl.innerText().catch(() => '')
    diagnostics.nativeSwarmUi.consoleRendered = consoleText.length > 0
    diagnostics.nativeSwarmUi.consoleListsNativeTeam = consoleText.includes('dsh-native-swarm')
    diagnostics.nativeSwarmUi.consoleHasError = consoleText.includes('暂时无法连接') || consoleText.includes('离线')
    const consoleShot = await snap('SW-01-console')

    assert.deepEqual(pageErrors, [], 'pageerrors on DSH native swarm: ' + pageErrors.join('; '))
    const apiNote = nativeStateApi.status === 200
      ? `/plugins/dsh-agent-teams/state 正常(200)`
      : `注意：/plugins/dsh-agent-teams/state 在 DSH 0.4.0-rc.2 返回 HTTP ${nativeStateApi.status}（右侧面板显示「暂时无法连接团队服务」，降级展示历史卡片壳）`
    return {
      detail: `DSH 原生标签创建 dsh-native-swarm 落盘成功，对话卡片/团队协作工作台/团队控制台均挂载且零 pageerror；${apiNote}`,
      screenshots: [wsShot, consoleShot],
    }
  })

  // SW-02: iCode default-open shadow Agent exposes all 14 dsh_agent_teams_* tools
  await runStep('SW-02', 'iCode 影子 Agent 默认开放目录暴露全部 14 个 dsh_agent_teams_* 蜂群工具', async () => {
    await page.locator('[data-backend=icode]').first().click()
    await ic.getByText('ic-test', {exact: true}).first().waitFor()

    // Check whether /agent-teams slash command appears in iCode composer slash menu
    const inp = ic.locator('[data-composer-input]').first()
    await inp.fill('/agent-teams')
    await delay(400)
    const slashText = await ic.locator('body').innerText()
    const hasSlashAgentTeams = /agent-teams/i.test(slashText.replace('/agent-teams', ''))
    await inp.fill('')
    diagnostics.icodeSlashAgentTeams = hasSlashAgentTeams

    await submit(ic, 'SWARM-CATALOG-CHECK')
    await ic.getByText('iCode OK', {exact: true}).first().waitFor()
    await waitIdle('SW-02 idle')
    modelTools = fx.model.calls.findLast(c => c.model === 'ic-test')?.tools?.map(t => t.function.name) || []
    teamTools = modelTools.filter(n => n.startsWith('dsh_agent_teams_'))
    const expected14 = [
      'dsh_agent_teams_create', 'dsh_agent_teams_approve', 'dsh_agent_teams_edit_plan',
      'dsh_agent_teams_add_member', 'dsh_agent_teams_remove_member', 'dsh_agent_teams_create_task',
      'dsh_agent_teams_reassign_task', 'dsh_agent_teams_claim_task', 'dsh_agent_teams_update_task',
      'dsh_agent_teams_amend_task', 'dsh_agent_teams_send_message', 'dsh_agent_teams_status',
      'dsh_agent_teams_resume', 'dsh_agent_teams_delete',
    ]
    const missing = expected14.filter(t => !teamTools.includes(t))
    assert.deepEqual(missing, [], `missing dsh_agent_teams_* tools: [${missing.join(', ')}]`)
    diagnostics.exposedTeamTools = teamTools
    return `影子 Agent 默认暴露全部 ${teamTools.length}/14 个蜂群工具；iCode 斜杠菜单是否包含 /agent-teams：${hasSlashAgentTeams ? '是' : '否（斜杠命令归 iCode 自身命令表）'}`
  })

  // SW-03: Invoke dsh_agent_teams_create + dsh_agent_teams_status from iCode shadow Agent
  const icTeamFile = join(fx.cwd, '.agent-teams', 'icode-shadow-swarm', 'team.json')
  await runStep('SW-03', '从 iCode 影子 Agent 调用 dsh_agent_teams_create 落盘并用 dsh_agent_teams_status 查回成员', async () => {
    const icTeamArgs = {
      name: 'icode-shadow-swarm',
      description: 'Verify AgentTeams from iCode shadow Agent',
      approval: 'required',
      plan: {
        members: [{name: 'worker-beta', role: 'Tester'}],
        tasks: [{id: 't1', subject: 'Run checks', assignee: 'worker-beta'}],
      },
    }
    fx.model.actions = [{trigger: 'icode-swarm-go', name: 'dsh_agent_teams_create', args: icTeamArgs}]
    await submit(ic, 'icode-swarm-go')
    await approveInIcodeIfPrompted()
    await waitIdle('SW-03 create idle')

    const createReply = lastToolReply(fx.model.calls, 'ic-')
    assert.ok(createReply.includes('icode-shadow-swarm'), `dsh_agent_teams_create failed: ${createReply.slice(0, 500)}`)
    assert.ok(existsSync(icTeamFile), `expected team.json at ${icTeamFile}`)
    const teamDisk = JSON.parse(readFileSync(icTeamFile, 'utf8'))
    diagnostics.createdTeam = {
      id: teamDisk.id,
      phase: teamDisk.phase,
      captainSessionId: teamDisk.captainSessionId,
      members: teamDisk.members.map(m => ({name: m.name, role: m.role, id: m.id, status: m.status})),
      tasks: teamDisk.tasks.map(t => ({id: t.id, subject: t.subject, status: t.status, assignee: t.assignee})),
    }

    fx.model.actions = [{trigger: 'icode-swarm-status', name: 'dsh_agent_teams_status', args: {team_id: 'icode-shadow-swarm'}}]
    await submit(ic, 'icode-swarm-status')
    await approveInIcodeIfPrompted()
    await waitIdle('SW-03 status idle')
    fx.model.actions = null

    const statusReply = lastToolReply(fx.model.calls, 'ic-')
    assert.ok(statusReply.includes('worker-beta'), `dsh_agent_teams_status missing worker-beta: ${statusReply.slice(0, 500)}`)

    // Expand the create turn fold inside iCode to inspect rendered tool call block
    const folds = ic.getByText(/已完成，用时/i)
    const foldCount = await folds.count()
    let expandedShot = null
    if (foldCount >= 2) {
      await folds.nth(1).click().catch(() => {})
      await delay(300)
      expandedShot = await snap('SW-03-expanded')
    }
    assert.deepEqual(pageErrors, [], 'pageerrors during SW-03: ' + pageErrors.join('; '))
    return {
      detail: `成功落盘 .agent-teams/icode-shadow-swarm/team.json（phase=${teamDisk.phase}，captainSessionId=${teamDisk.captainSessionId}），status 查回 worker-beta`,
      screenshots: [expandedShot],
    }
  })

  // SW-04: Invoke dsh_agent_teams_create_task from iCode shadow Agent
  await runStep('SW-04', '从 iCode 影子 Agent 调用 dsh_agent_teams_create_task 追加依赖任务并查回更新', async () => {
    fx.model.actions = [{
      trigger: 'icode-swarm-add-task',
      name: 'dsh_agent_teams_create_task',
      args: {
        subject: 'Verify follow-up report',
        description: 'Summarize check outputs from t1',
        dependencies: ['t1'],
        assignee: 'worker-beta',
      },
    }]
    await submit(ic, 'icode-swarm-add-task')
    await approveInIcodeIfPrompted()
    await waitIdle('SW-04 create_task idle')

    const addTaskReply = lastToolReply(fx.model.calls, 'ic-')
    assert.ok(addTaskReply.includes('Verify follow-up report') && addTaskReply.includes('t2'),
      `dsh_agent_teams_create_task unexpected reply: ${addTaskReply.slice(0, 500)}`)

    const teamDisk = JSON.parse(readFileSync(icTeamFile, 'utf8'))
    const t2 = teamDisk.tasks.find(t => t.id === 't2')
    assert.ok(t2 && t2.subject === 'Verify follow-up report' && t2.dependencies?.includes('t1'),
      `team.json missing t2 or dependency t1: ${JSON.stringify(teamDisk.tasks)}`)

    fx.model.actions = [{trigger: 'icode-swarm-status-2', name: 'dsh_agent_teams_status', args: {team_id: 'icode-shadow-swarm'}}]
    await submit(ic, 'icode-swarm-status-2')
    await approveInIcodeIfPrompted()
    await waitIdle('SW-04 status2 idle')
    fx.model.actions = null

    const statusReply = lastToolReply(fx.model.calls, 'ic-')
    assert.ok(statusReply.includes('Verify follow-up report') && statusReply.includes('t2'),
      `status after create_task missing t2: ${statusReply.slice(0, 500)}`)
    return `dsh_agent_teams_create_task 成功创建 t2（depends on t1 -> worker-beta），落盘 team.json 含 ${teamDisk.tasks.length} 个任务并由 status 查回`
  })

  // SW-05: Real Browser UI Experience Audit for iCode-created Swarm (card / header entry / sidebar / monitor)
  await runStep('SW-05', '真实浏览器 UI 体验核查：iCode 标签内 AgentTeams 卡片 / 标题栏入口 / 右侧团队协作面板渲染检查', async () => {
    const icodeSessionId = await ic.locator('body').evaluate(() => window.dshIcode.panel.current())
    const evResp = await req('session/events')
    const createCallEv = (evResp?.records || []).find(r => r.event?.type === 'tool/call' && /agent_teams_create/.test(r.event?.data?.name || ''))
    const createResultEv = createCallEv
      ? (evResp?.records || []).find(r => r.event?.type === 'tool/result' && r.event?.data?.message?.source?.callId === createCallEv.event.data.callId)
      : null

    const icCardCount = await ic.locator('[data-agent-teams-card]').count()
    const icHeaderEntryCount = await ic.locator('[data-team-chat-entry]').count()
    const icWorkspaceCount = await ic.locator('[data-agent-teams-workspace]').count()
    const icTeamTabText = await ic.locator('body').innerText()
    const hasTeamCollabText = icTeamTabText.includes('团队协作') || icTeamTabText.includes('查看团队')

    const stateApi = await fetchTeamsState(false)
    const stateTeamIds = (stateApi?.json?.teams || []).map(t => `${t.teamId}@${t.workspace}(captain=${t.captainSessionId})`)
    const teamDisk = existsSync(icTeamFile) ? JSON.parse(readFileSync(icTeamFile, 'utf8')) : null

    diagnostics.uiAudit = {
      icodeSessionId,
      shadowCaptainSessionId: teamDisk?.captainSessionId || null,
      journalCreateToolName: createCallEv?.event?.data?.name || null,
      journalCreateResultHasMeta: !!createResultEv?.event?.data?.meta,
      journalCreateResultMeta: createResultEv?.event?.data?.meta || null,
      icCardCount,
      icHeaderEntryCount,
      icWorkspaceCount,
      hasTeamCollabText,
      hostStateApiStatus: stateApi.status,
      hostStateTeams: stateTeamIds,
    }

    // Real acceptance assertion: if the user created a team in iCode, does the AgentTeams UI render in iCode?
    assert.ok(
      icCardCount > 0 && icHeaderEntryCount > 0,
      `iCode iframe 未渲染 AgentTeams UI（card=${icCardCount}, headerEntry=${icHeaderEntryCount}, workspace=${icWorkspaceCount}）。`
      + `根因：(1) backend/journal.py 仅对 render_ui/sidebar_open 去 dsh_ 前缀，iCode journal 写入 tool/call.name="${createCallEv?.event?.data?.name}"，不匹配 agentTeamsCardDefinition 的 "agent_teams_create"；`
      + `(2) 影子 Agent captainSessionId="${teamDisk?.captainSessionId}" 与 iCode 前端 sessionId="${icodeSessionId}" 不一致，导致 TeamChatEntry/WorkspaceMonitor/WorkspaceActivity 全部过滤落空；`
      + `(3) /plugins/dsh-agent-teams/state 仅扫描 DSH workspaceRegistry（返回 [${stateTeamIds.join(', ')}]），未包含独立目录 ${fx.cwd}。`,
    )
    return `iCode iframe 渲染了 AgentTeams 卡片(${icCardCount})与入口(${icHeaderEntryCount})`
  })

  // SW-06: Invoke dsh_agent_teams_approve from iCode shadow Agent — test REAL member spawn & runtime execution!
  await runStep('SW-06', '从 iCode 影子 Agent 调用 dsh_agent_teams_approve 批准启动团队并验证子 Agent 真实调度与汇报行为', async () => {
    const callsBefore = fx.model.calls.length
    fx.model.actions = [{
      trigger: 'icode-swarm-approve',
      name: 'dsh_agent_teams_approve',
      args: {confirmation: '用户明确确认并启动 icode-shadow-swarm 团队'},
    }]
    await submit(ic, 'icode-swarm-approve')
    await approveInIcodeIfPrompted()
    await waitIdle('SW-06 approve idle')
    fx.model.actions = null

    const approveReply = lastToolReply(fx.model.calls, 'ic-')
    // Wait up to 8s to observe member spawn / subagent execution / captain steer
    await until(() => {
      if (!existsSync(icTeamFile)) return false
      const disk = JSON.parse(readFileSync(icTeamFile, 'utf8'))
      const m = disk.members?.[0]
      return disk.phase === 'running' && (Boolean(m?.id) || Boolean(m?.spawnError))
    }, 'member spawn attempt after approve', 8000).catch(() => {})
    await delay(2500)

    const teamDisk = JSON.parse(readFileSync(icTeamFile, 'utf8'))
    const newCalls = fx.model.calls.slice(callsBefore)
    const dshCalls = newCalls.filter(c => c.model === 'dsh-test')
    const icCalls = newCalls.filter(c => c.model === 'ic-test')
    const dshCallSummaries = dshCalls.map((c, idx) => {
      const sys = String(c.messages?.[0]?.content || '').slice(0, 260)
      const userMsgs = (c.messages || []).filter(m => m.role === 'user').map(m => String(m.content || '').slice(0, 240))
      const toolNames = (c.tools || []).map(t => t.function?.name).filter(n => n?.startsWith('agent_teams_'))
      return {idx, model: c.model, toolsCount: c.tools?.length || 0, teamTools: toolNames, sysPreview: sys, userMsgs}
    })

    // Also query status after approve
    fx.model.actions = [{trigger: 'icode-swarm-status-run', name: 'dsh_agent_teams_status', args: {team_id: 'icode-shadow-swarm'}}]
    await submit(ic, 'icode-swarm-status-run')
    await approveInIcodeIfPrompted()
    await waitIdle('SW-06 status-run idle')
    fx.model.actions = null
    const postApproveStatus = lastToolReply(fx.model.calls, 'ic-')

    const member = teamDisk.members?.[0]
    diagnostics.approveResult = {
      approveReply,
      phase: teamDisk.phase,
      member: member ? {
        name: member.name, id: member.id, status: member.status,
        provider: member.provider, model: member.model,
        spawnError: member.spawnError ? String(member.spawnError).slice(0, 500) : null,
        lastError: member.lastError ? String(member.lastError).slice(0, 500) : null,
      } : null,
      tasks: teamDisk.tasks.map(t => ({id: t.id, status: t.status, attempt: t.attempt, assignee: t.assignee})),
      dshModelCallsAfterApprove: dshCalls.length,
      icModelCallsAfterApprove: icCalls.length,
      dshCallSummaries,
      postApproveStatus: postApproveStatus.slice(0, 1000),
    }

    assert.ok(approveReply.includes('approved and running') || approveReply.includes('icode-shadow-swarm'),
      `dsh_agent_teams_approve failed: ${approveReply.slice(0, 500)}`)
    assert.equal(teamDisk.phase, 'running', `expected phase=running, got ${teamDisk.phase}`)
    assert.ok(member?.id && !member?.spawnError,
      `member worker-beta failed to spawn under shadow Agent: id=${member?.id || 'empty'}, spawnError=${member?.spawnError || 'none'}`)
    return `dsh_agent_teams_approve 成功（phase=running）；成员 worker-beta 真实 spawn（session=${member.id}，route=${member.provider}/${member.model}，无 spawnError），触发 ${dshCalls.length} 次 DSH 模型调用（注意：成员沿用影子 Agent 的 DSH 路由 ${member.model} 而非 iCode 的 ic-test）`
  })

  // SW-07: Invoke dsh_agent_teams_delete + verify archive + verify real error passthrough to model
  await runStep('SW-07', '从 iCode 影子 Agent 调用 dsh_agent_teams_delete 归档清理 + 真实业务错误清晰透传验证', async () => {
    fx.model.actions = [{trigger: 'icode-swarm-delete', name: 'dsh_agent_teams_delete', args: {}}]
    await submit(ic, 'icode-swarm-delete')
    await approveInIcodeIfPrompted()
    await waitIdle('SW-07 delete idle')

    const deleteReply = lastToolReply(fx.model.calls, 'ic-')
    assert.ok(deleteReply.includes('ended and archived') || deleteReply.includes('icode-shadow-swarm'),
      `dsh_agent_teams_delete unexpected reply: ${deleteReply.slice(0, 500)}`)
    assert.ok(!existsSync(icTeamFile), `active team.json should be archived away from ${icTeamFile}`)

    const archiveDir = join(fx.cwd, '.agent-teams', 'archive')
    const archivedEntries = existsSync(archiveDir) ? readdirSync(archiveDir) : []
    assert.ok(archivedEntries.some(e => e.includes('icode-shadow-swarm')),
      `expected archived icode-shadow-swarm under ${archiveDir}, found [${archivedEntries.join(', ')}]`)

    // Verify clear error passthrough when calling dsh_agent_teams_create_task with no active team
    fx.model.actions = [{
      trigger: 'icode-swarm-err-check',
      name: 'dsh_agent_teams_create_task',
      args: {subject: 'Should fail cleanly after delete'},
    }]
    await submit(ic, 'icode-swarm-err-check')
    await approveInIcodeIfPrompted()
    await waitIdle('SW-07 error-check idle')
    fx.model.actions = null

    const errReply = lastToolReply(fx.model.calls, 'ic-')
    diagnostics.deleteAndErrorPassthrough = {
      deleteReply,
      archivedEntries,
      postDeleteCreateTaskError: errReply,
    }
    assert.ok(
      errReply.includes('you are not leading any team yet') && errReply.includes('agent_teams_create'),
      `expected clear dsh-agent-teams error passthrough, got: ${errReply.slice(0, 500)}`,
    )
    assert.deepEqual(pageErrors, [], 'pageerrors during SW-07: ' + pageErrors.join('; '))
    return `dsh_agent_teams_delete 成功归档至 .agent-teams/archive/（${archivedEntries.join(', ')}）；归档后再调 create_task 真实业务错误原样透传给模型：「${errReply.slice(0, 120)}」`
  })

  // SW-08: Shared-workspace cross-check — when iCode works in DSH's default-workspace,
  // verify whether DSH TeamConsole sees the iCode-created team while iCode iframe UI still misses it
  await runStep('SW-08', '同工作区（/chdir 到 DSH 默认工作区）跨标签核查：DSH 团队控制台可见性 vs iCode iframe 渲染对比', async () => {
    await submit(ic, `/chdir ${defaultWs}`)
    const confirmChdir = ic.getByRole('button', {name: '确认切换目录', exact: true}).first()
    await confirmChdir.waitFor({state: 'visible', timeout: 10000})
    await confirmChdir.click()
    await confirmChdir.waitFor({state: 'hidden', timeout: 10000})
    await waitIdle('SW-08 chdir idle')

    fx.model.actions = [{
      trigger: 'icode-shared-ws-go',
      name: 'dsh_agent_teams_create',
      args: {
        name: 'icode-shared-ws-swarm',
        description: 'Team created from iCode inside DSH default-workspace',
        approval: 'required',
        plan: {
          members: [{name: 'worker-gamma', role: 'Analyst'}],
          tasks: [{id: 't1', subject: 'Shared workspace audit', assignee: 'worker-gamma'}],
        },
      },
    }]
    await submit(ic, 'icode-shared-ws-go')
    await approveInIcodeIfPrompted()
    await waitIdle('SW-08 create shared-ws idle')
    fx.model.actions = null

    const sharedTeamFile = join(defaultWs, '.agent-teams', 'icode-shared-ws-swarm', 'team.json')
    assert.ok(existsSync(sharedTeamFile), `expected shared-ws team.json at ${sharedTeamFile}`)
    const sharedTeamDisk = JSON.parse(readFileSync(sharedTeamFile, 'utf8'))

    const icCardInSharedWs = await ic.locator('[data-agent-teams-card]').count()
    const stateAfterShared = await fetchTeamsState(false)
    const foundInHostState = (stateAfterShared?.json?.teams || []).find(t => t.teamId === 'icode-shared-ws-swarm')
    const icShot = await snap('SW-08-icode')

    // Switch back to DSH tab (the active top-left tab toggle is rendered inside the iCode iframe while parent is inert)
    await ic.locator('[data-backend=dsh]').first().click()
    await delay(600)
    const consoleEl = page.locator('[data-agent-teams-console]').first()
    let consoleVisible = await consoleEl.isVisible({timeout: 3000}).catch(() => false)
    if (!consoleVisible) {
      const viewBtn = page.locator('[data-agent-teams-card] button').first()
      if (await viewBtn.isVisible({timeout: 3000}).catch(() => false)) {
        await viewBtn.click()
        await page.locator('[data-agent-teams-workspace]').getByRole('button', {name: /团队控制台|Team Console/i}).first().click()
        await consoleEl.waitFor({state: 'visible', timeout: 10000})
        consoleVisible = true
      }
    }
    let consoleShowsSharedTeam = false
    if (consoleVisible) {
      await until(async () => (await consoleEl.innerText().catch(() => '')).includes('icode-shared-ws-swarm'),
        'TeamConsole lists icode-shared-ws-swarm', 10000).catch(() => {})
      consoleShowsSharedTeam = (await consoleEl.innerText().catch(() => '')).includes('icode-shared-ws-swarm')
      // Click on icode-shared-ws-swarm row in TeamConsole to inspect its rendered detail
      const rowBtn = consoleEl.getByText('icode-shared-ws-swarm').first()
      if (await rowBtn.isVisible({timeout: 2000}).catch(() => false)) {
        await rowBtn.click()
        await delay(500)
      }
    }
    const consoleShot = await snap('SW-08-dsh-console')

    diagnostics.sharedWorkspaceCheck = {
      sharedTeamCaptainSessionId: sharedTeamDisk.captainSessionId,
      icCardInSharedWs,
      stateApiStatus: stateAfterShared.status,
      foundInHostState: foundInHostState ? {
        teamId: foundInHostState.teamId,
        workspace: foundInHostState.workspace,
        captainSessionId: foundInHostState.captainSessionId,
        phase: foundInHostState.phase,
      } : null,
      consoleShowsSharedTeam,
    }

    // Clean up shared-ws team before finishing
    await page.locator('[data-backend=icode]').first().click()
    await ic.locator('[data-composer-input]').first().waitFor({state: 'visible', timeout: 10000})
    fx.model.actions = [{trigger: 'icode-shared-ws-del', name: 'dsh_agent_teams_delete', args: {}}]
    await submit(ic, 'icode-shared-ws-del')
    await approveInIcodeIfPrompted()
    await waitIdle('SW-08 delete shared-ws idle')
    fx.model.actions = null

    if (stateAfterShared.status !== 200) {
      return {
        detail: `切至 DSH 默认工作区后 iCode 成功创建 icode-shared-ws-swarm（落盘 default-workspace/.agent-teams/，captain=${sharedTeamDisk.captainSessionId}）并删除归档；iCode iframe 卡片数=${icCardInSharedWs}；宿主 /plugins/dsh-agent-teams/state 返回 HTTP ${stateAfterShared.status}（导致 DSH 控制台也无法实时拉取）`,
        screenshots: [icShot, consoleShot],
      }
    }
    assert.ok(foundInHostState, `expected icode-shared-ws-swarm in /plugins/dsh-agent-teams/state`)
    assert.ok(consoleShowsSharedTeam, `expected DSH TeamConsole to display icode-shared-ws-swarm`)
    return {
      detail: `切至同工作区后，/plugins/dsh-agent-teams/state 与 DSH 标签「团队控制台」均可完整展示 iCode 创建的 icode-shared-ws-swarm（captain=${sharedTeamDisk.captainSessionId}）；但 iCode iframe 内卡片仍为 ${icCardInSharedWs}`,
      screenshots: [icShot, consoleShot],
    }
  })
} finally {
  writeFileSync(join(outDir, 'server.log'), serverLog, 'utf8')
  const warnLines = serverLog.split(/\r?\n/).filter(l => /agent-teams|webserver|\[W\]|\[E\]|Error:|TypeError:/i.test(l)).slice(-40)
  diagnostics.serverWarnings = warnLines
  await browser?.close()
  if (child && child.exitCode === null) {
    const exited = once(child, 'exit')
    child.kill()
    await exited
    await delay(1000)
  }
  fx.close()
}

const passed = results.filter(r => r.status === 'PASS').length
const failed = results.filter(r => r.status === 'FAIL').length
const overall = failed === 0 && results.length > 0 ? 'PASS' : 'FAIL'

const jsonPath = join(outDir, 'swarm-report.json')
writeFileSync(jsonPath, JSON.stringify({
  timestamp: new Date().toISOString(),
  plugin: `${targetPkg.name}@${targetPkg.version}`,
  teamsPlugin: `${teamsPkg.name}@${teamsPkg.version}`,
  branch: targetBranch,
  gitHead: targetHead,
  targetRoot,
  overall,
  passed,
  failed,
  total: results.length,
  results,
  diagnostics,
}, null, 2) + '\n', 'utf8')

const mdPath = join(outDir, 'swarm-report.md')
writeFileSync(mdPath, [
  `# 蜂群模式（${teamsPkg.name}@${teamsPkg.version}）功能验收 — ${targetPkg.name}@${targetPkg.version} (${targetBranch} @ ${targetHead})`,
  '',
  `- **结论**：**${overall}**（${passed}/${results.length} 通过，${failed} 失败）`,
  `- **安装方式**：\`dsh plugin --profile web add\`（未写入被测工作树 \`.local/dsh-icode.yml\`）`,
  '',
  '| 编号 | 验收项 | 状态 | 耗时 | 结果说明 | 截图 |',
  '| --- | --- | --- | ---: | --- | --- |',
  ...results.map(r => {
    const shots = [r.screenshot, ...(r.extraScreenshots || [])].filter(Boolean)
      .map(s => `[${s.replace(/\.png$/, '')}](./${s})`).join(' · ')
    return `| ${r.id} | ${r.title} | **${r.status}** | ${(r.ms / 1000).toFixed(1)}s | ${r.detail.replaceAll('|', '\\|')} | ${shots || '—'} |`
  }),
  '',
  '## 诊断数据摘要',
  '',
  '```json',
  JSON.stringify(diagnostics, null, 2),
  '```',
  '',
].join('\n'), 'utf8')

console.log(`\n==================== SWARM SUMMARY ====================`)
console.log(`Result: ${overall} (${passed}/${results.length} passed, ${failed} failed)`)
console.log(`Report: ${mdPath}`)
console.log(`JSON  : ${jsonPath}`)
if (overall !== 'PASS') process.exitCode = 1
