#!/usr/bin/env node
// Optional Real-LLM Automated Functional Acceptance Runner.
// Uses a real OpenAI-compatible / DeepSeek model inside the SAME isolated DSH Web
// + dsh-icode + ecosystem plugins + real Chromium sandbox (NEVER touches ~/.dsh).
//
// Configuration priority:
//   1. .local/test-env/live-llm.json ({ apiKey, baseURL, model, provider })
//   2. Env vars: DSH_ACCEPT_API_KEY (or DEEPSEEK_API_KEY / OPENAI_API_KEY),
//                DSH_ACCEPT_BASE_URL (default https://api.deepseek.com/v1),
//                DSH_ACCEPT_MODEL (default deepseek-chat)
import assert from 'node:assert/strict'
import {spawn, spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {findCli} from '../../scripts/dsh.js'
import {until} from '../runtime.js'
import {ensureEnv, QA_ROOT, ENV_ROOT, SHIM_ROOT} from './setup.mjs'

const require = createRequire(import.meta.url)
const state = ensureEnv()
const playwright = require(process.env.PLAYWRIGHT_MODULE || state.paths.playwrightModule)

function loadLiveConfig() {
  const cfgPath = join(ENV_ROOT, 'live-llm.json')
  let fileCfg = {}
  if (existsSync(cfgPath)) {
    fileCfg = JSON.parse(readFileSync(cfgPath, 'utf8'))
  }
  const apiKey = process.env.DSH_ACCEPT_API_KEY || fileCfg.apiKey || process.env.DEEPSEEK_API_KEY || process.env.OPENAI_API_KEY || ''
  const baseURL = process.env.DSH_ACCEPT_BASE_URL || fileCfg.baseURL || 'https://api.deepseek.com/v1'
  const model = process.env.DSH_ACCEPT_MODEL || fileCfg.model || 'deepseek-chat'
  if (!apiKey || apiKey === 'sk-REPLACE_ME') {
    throw new Error(
      'Real-LLM acceptance requires an API key.\n'
      + `Copy ${join(QA_ROOT, 'live-llm.example.json')} -> ${cfgPath} and set apiKey/baseURL/model,\n`
      + 'or run with DSH_ACCEPT_API_KEY=sk-... DSH_ACCEPT_BASE_URL=... DSH_ACCEPT_MODEL=... .local/test-env/run accept-live'
    )
  }
  return {apiKey, baseURL, model}
}

const live = loadLiveConfig()
const dir = mkdtempSync(join(tmpdir(), 'dsh-icode-live-accept-'))
const cwd = join(dir, 'workspace')
const dshHome = join(dir, 'dsh')
const configDir = join(dir, '.chrys')
const dataDir = join(dir, 'icode-data')
for (const d of [cwd, dshHome, join(configDir, 'models'), dataDir, join(dir, '.config'), join(dir, 'Documents')]) {
  mkdirSync(d, {recursive: true})
}

const secretToken = 'LIVE-TOKEN-5519-ZETA'
writeFileSync(join(cwd, 'verify-me.txt'), `Secret acceptance token: ${secretToken}\n`, 'utf8')
writeFileSync(join(configDir, 'models', 'live-accept.yaml'), JSON.stringify({
  name: 'live-accept',
  model_id: live.model,
  provider: 'openai',
  api_key: live.apiKey,
  base_url: live.baseURL,
  stream: true,
}, null, 2))

const patch = join(dir, 'live.patch.yml')
writeFileSync(patch, `- id: ui-settings-general
  config:
    welcomeNoticeVersion: 2026-09-28.1
- id: llm-pi-ai
  config:
    providers:
      live-accept:
        displayName: LiveAccept
        apiKeyEnv: DSH_LIVE_ACCEPT_KEY
        api: openai-completions
        baseURL: ${live.baseURL}
        models:
          - id: ${live.model}
            name: ${live.model}
            contextWindow: 128000
- id: agent-default-model
  config:
    provider: live-accept
    model: ${live.model}
- id: better-sidebar
  config:
    agentOpenTools: true
- id: desktop-product-telemetry
  disabled: true
- id: product-analytics
  disabled: true
`, 'utf8')

const dshCli = findCli()
const launcher = join(SHIM_ROOT, 'scripts', 'start.js')
const env = {
  ...process.env,
  HOME: dir,
  USERPROFILE: dir,
  XDG_CONFIG_HOME: join(dir, '.config'),
  DSH_HOME: dshHome,
  DSH_CLI: dshCli,
  DSH_ICODE_PYTHON: state.paths.icodePython,
  ICODE_CLI: state.paths.icodeCli,
  DSH_ICODE_WORKDIR: cwd,
  CHRYS_SESSION_ROOT_DIR: dataDir,
  CHRYS_MODEL_PROFILE: 'live-accept',
  CHRYS_SESSION_TITLE_AUTO: '0',
  CHRYS_FILE_SANDBOX: '0',
  DSH_LIVE_ACCEPT_KEY: live.apiKey,
  PATH: `${state.paths.icodeBinDir}:${state.paths.dshBinDir}:${process.env.PATH || ''}`,
  SHELL: '/bin/bash',
}
for (const key of Object.keys(env)) {
  if (/^(DSH_(?:PROFILE|PROFILE_DIR|SHELL|SESSION_ID|WEB_URL|NODE_EXECUTABLE|INSTALL_DIR|TOKEN|API)|ELECTRON_RUN_AS_NODE)/i.test(key)) {
    delete env[key]
  }
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
const outDir = join(ENV_ROOT, 'reports', `live-llm-${stamp}-v${state.targets.pluginVersion}-${state.targets.gitHead}`)
mkdirSync(outDir, {recursive: true})

let child
let browser

try {
  for (const [spec, name] of [
    [state.paths.ecoBetterSidebar, 'dsh-better-sidebar'],
    [state.paths.ecoDshOps, 'dsh-ops'],
    [state.paths.ecoDshGenui, '@changfenhuang/dsh-genui'],
  ]) {
    const res = spawnSync(process.execPath, [dshCli, 'plugin', '--profile', 'web', 'add', spec], {env, cwd, encoding: 'utf8', timeout: 120000})
    if (res.status !== 0) throw new Error(`install ${name} failed: ${res.stderr}`)
  }

  child = spawn(process.execPath, [launcher, '--patch', patch, '--no-open', '--port', '0'], {
    env, cwd, stdio: ['ignore', 'pipe', 'pipe'],
  })
  const url = await new Promise((resolve, reject) => {
    let log = ''
    const timer = setTimeout(() => reject(new Error('DSH Web live startup timeout:\n' + log.slice(-1000))), 60000)
    const recv = d => { log += d; const m = log.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+(?=\s)/); if (m) { clearTimeout(timer); resolve(m[0]) } }
    child.stdout.on('data', recv)
    child.stderr.on('data', recv)
    child.on('exit', c => { clearTimeout(timer); reject(new Error(`DSH Web exited (${c})`)) })
  })

  browser = await playwright.chromium.launch({executablePath: state.paths.chromePath, headless: true})
  const page = await browser.newPage({locale: 'zh-CN', viewport: {width: 1440, height: 900}})
  page.setDefaultTimeout(60000)

  await page.goto(url, {waitUntil: 'domcontentloaded', timeout: 60000})
  await page.locator('[data-backend=icode]').first().waitFor()
  await page.locator('[data-backend=icode]').first().click()
  const ic = page.frameLocator('#dsh-icode-view')
  await ic.getByText('live-accept', {exact: true}).first().waitFor()

  // Background auto-approver for real-LLM tool calls
  let stopApprover = false
  const approver = (async () => {
    while (!stopApprover) {
      const btn = ic.getByRole('button', {name: '允许一次', exact: true}).first()
      if (await btn.isVisible().catch(() => false)) await btn.click().catch(() => {})
      await delay(500)
    }
  })()

  const submitAndWait = async (promptText, label) => {
    const input = ic.locator('[data-composer-input]').first()
    await input.fill(promptText)
    await input.press('Enter')
    await delay(1000)
    await until(async () => {
      const st = await ic.locator('body').evaluate(() => window.dshIcode.request('session/monitor', {sessionId: window.dshIcode.panel.current()})).catch(() => null)
      return st && st.running === false ? st : null
    }, label, 90000)
  }

  // Task 1: Read verify-me.txt and reply with exact token
  console.log('[live-llm] Task 1: real LLM reads verify-me.txt...')
  await submitAndWait('请读取当前工作区的 verify-me.txt 文件，并把其中的 token 原样回复给我。', 'live-read-turn')
  const body1 = await ic.locator('body').innerText()
  assert.ok(body1.includes(secretToken), `real LLM response did not include ${secretToken}`)
  await page.screenshot({path: join(outDir, 'live-01-read.png')})

  // Task 2: Write a new file on disk
  console.log('[live-llm] Task 2: real LLM creates live-created.txt...')
  await submitAndWait('请在当前工作区创建文件 live-created.txt，内容只写 LIVE_WRITE_OK_77。', 'live-write-turn')
  const created = join(cwd, 'live-created.txt')
  assert.ok(existsSync(created), 'expected real LLM to create live-created.txt')
  assert.match(readFileSync(created, 'utf8'), /LIVE_WRITE_OK_77/)
  await page.screenshot({path: join(outDir, 'live-02-write.png')})

  stopApprover = true
  await approver
  console.log(`LIVE_LLM_ACCEPTANCE_OK model=${live.model} screenshots=${outDir}`)
} finally {
  await browser?.close()
  if (child && child.exitCode === null) {
    const exited = once(child, 'exit')
    child.kill()
    await exited
    await delay(1000)
  }
  rmSync(dir, {recursive: true, force: true, maxRetries: 10, retryDelay: 200})
}
