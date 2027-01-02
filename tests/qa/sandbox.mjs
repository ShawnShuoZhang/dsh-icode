#!/usr/bin/env node
// Interactive isolated DSH Web + dsh-icode sandbox for hands-on manual testing.
// NEVER touches ~/.dsh or ~/.chrys; keeps workspace outside any .git checkout.
//
// Modes:
//   --mode fixture (default): local loopback mock model + echo DSH plugin (zero API keys)
//   --mode live:              isolated persistent DSH_HOME & iCode config for real models/keys
// Options:
//   --port <N>       HTTP port (default 0 = auto)
//   --reset          Wipe sandbox state before starting
//   --from-zip       Load plugin from built dist/dsh-icode-<version>.zip instead of live src/
//   --workspace <d>  Custom workspace directory (default under ~/.cache/dsh-icode-sandbox/<mode>/workspace)
//   --with-echo      Also inject tests/fixtures/echo plugin in live mode
import {spawn, spawnSync} from 'node:child_process'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {homedir, tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {fixtureModel} from '../fixture-model.js'
import {ensureEnv, REPO_ROOT, SHIM_ROOT} from './setup.mjs'

function parseArgs(argv) {
  const opts = {mode: 'fixture', port: '0', reset: false, fromZip: false, workspace: '', withEcho: false}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--mode') opts.mode = argv[++i]
    else if (a.startsWith('--mode=')) opts.mode = a.slice('--mode='.length)
    else if (a === '--port') opts.port = argv[++i]
    else if (a.startsWith('--port=')) opts.port = a.slice('--port='.length)
    else if (a === '--workspace') opts.workspace = argv[++i]
    else if (a.startsWith('--workspace=')) opts.workspace = a.slice('--workspace='.length)
    else if (a === '--reset') opts.reset = true
    else if (a === '--from-zip') opts.fromZip = true
    else if (a === '--with-echo') opts.withEcho = true
    else if (a === '-h' || a === '--help') {
      console.log(`Usage: node tests/qa/run.mjs sandbox [options]

Options:
  --mode fixture|live   fixture uses local loopback model (default); live lets you configure/use real models
  --port <port>         listen port (default: 0 = random free port)
  --reset               wipe sandbox state before starting
  --from-zip            test the packaged dist/dsh-icode-<version>.zip instead of dev checkout
  --workspace <dir>     existing directory to use as iCode/DSH workspace
  --with-echo           also load tests/fixtures/echo plugin in live mode
`)
      process.exit(0)
    } else {
      throw new Error('Unknown sandbox option: ' + a)
    }
  }
  if (!['fixture', 'live'].includes(opts.mode)) throw new Error('mode must be fixture or live')
  return opts
}

const opts = parseArgs(process.argv.slice(2))
const state = ensureEnv()
const cacheBase = process.env.XDG_CACHE_HOME || join(homedir(), '.cache')
const sandboxRoot = join(cacheBase, 'dsh-icode-sandbox', opts.mode)

if (opts.reset && existsSync(sandboxRoot)) {
  console.log(`[sandbox] Resetting ${sandboxRoot}...`)
  rmSync(sandboxRoot, {recursive: true, force: true})
}

const homeDir = join(sandboxRoot, 'home')
const dshHome = join(sandboxRoot, 'dsh')
const dataDir = join(sandboxRoot, 'icode-data')
const configDir = join(homeDir, '.chrys')
const workDir = opts.workspace ? resolve(opts.workspace) : join(sandboxRoot, 'workspace')

for (const dir of [homeDir, dshHome, dataDir, configDir, workDir, join(homeDir, 'Documents'), join(homeDir, '.config')]) {
  mkdirSync(dir, {recursive: true})
}
const sampleFile = join(workDir, 'sandbox-readme.txt')
if (!existsSync(sampleFile)) {
  writeFileSync(sampleFile, `dsh-icode isolated sandbox (${opts.mode})\nPlugin: ${state.targets.pluginName}@${state.targets.pluginVersion} (${state.targets.gitHead})\n`, 'utf8')
}

let pluginRoot = REPO_ROOT
let zipStage = null
if (opts.fromZip) {
  const zipPath = join(REPO_ROOT, 'dist', `dsh-icode-${state.targets.pluginVersion}.zip`)
  if (!existsSync(zipPath)) {
    console.log('[sandbox] Building ZIP package first...')
    const build = spawnSync('npm', ['run', '--silent', 'package'], {cwd: REPO_ROOT, stdio: 'inherit'})
    if (build.status !== 0) process.exit(build.status || 1)
  }
  zipStage = mkdtempSync(join(tmpdir(), 'dsh-icode-sandbox-zip-'))
  const unzip = spawnSync('python3', [
    '-c', 'import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])',
    zipPath, zipStage,
  ], {stdio: 'inherit'})
  if (unzip.status !== 0) process.exit(unzip.status || 1)
  pluginRoot = join(zipStage, `dsh-icode-${state.targets.pluginVersion}`)
}

let modelServer = null
const patchPath = join(sandboxRoot, 'sandbox.patch.yml')
const echoPluginUrl = pathToFileURL(join(REPO_ROOT, 'tests', 'fixtures', 'echo', 'index.js')).href

const patchBlocks = [
  `- id: ui-settings-general\n  config:\n    welcomeNoticeVersion: 2026-09-28.1`,
  `- id: desktop-product-telemetry\n  disabled: true`,
  `- id: product-analytics\n  disabled: true`,
]

const env = {
  ...process.env,
  HOME: homeDir,
  USERPROFILE: homeDir,
  XDG_CONFIG_HOME: join(homeDir, '.config'),
  DSH_HOME: dshHome,
  DSH_CLI: state.paths.dshCliEntry,
  DSH_ICODE_PYTHON: state.paths.icodePython,
  ICODE_CLI: state.paths.icodeCli,
  DSH_ICODE_WORKDIR: workDir,
  DSH_ICODE_PACKAGE_ROOT: pluginRoot,
  CHRYS_SESSION_ROOT_DIR: dataDir,
  CHRYS_UPDATE_CHECK: '0',
  PATH: `${state.paths.icodeBinDir}:${state.paths.dshBinDir}:${process.env.PATH || ''}`,
  SHELL: '/bin/bash',
}
// Keep real DSH profile/token anchors out of sandbox
for (const key of Object.keys(env)) {
  if (/^(DSH_(?:PROFILE|PROFILE_DIR|SHELL|SESSION_ID|WEB_URL|NODE_EXECUTABLE|INSTALL_DIR|TOKEN|API)|ELECTRON_RUN_AS_NODE)/i.test(key)) {
    delete env[key]
  }
}

if (opts.mode === 'fixture') {
  modelServer = await fixtureModel()
  const baseURL = `http://127.0.0.1:${modelServer.address().port}/v1`
  mkdirSync(join(configDir, 'models'), {recursive: true})
  for (const id of ['ic-test', 'ic-alt']) {
    writeFileSync(join(configDir, 'models', `${id}.yaml`), JSON.stringify({
      name: id, model_id: id, provider: 'openai', api_key: 'local-fixture', base_url: baseURL,
      stream: true, vision: id === 'ic-alt', bypass_proxy: true, http_max_retries: 0,
    }, null, 2))
  }
  env.CHRYS_MODEL_PROFILE = 'ic-test'
  env.CHRYS_SESSION_TITLE_AUTO = '0'
  env.CHRYS_FILE_SANDBOX = '0'
  env.DSH_TEST_MODEL_KEY = 'local-fixture'
  env.DSH_ICODE_RECEIPTS = join(sandboxRoot, 'receipts.txt')
  patchBlocks.push(`- id: llm-pi-ai
  config:
    providers:
      local-test:
        displayName: Fixture
        apiKeyEnv: DSH_TEST_MODEL_KEY
        api: openai-completions
        baseURL: ${baseURL}
        models:
          - id: dsh-test
            name: DSH test
            contextWindow: 128000`)
  patchBlocks.push(`- id: agent-default-model\n  config:\n    provider: local-test\n    model: dsh-test`)
  patchBlocks.push(`- id: session-title-llm\n  disabled: true`)
  patchBlocks.push(`- insert:\n    - id: dsh-test-echo\n      name: ${JSON.stringify(echoPluginUrl)}`)
} else {
  // Live mode: keep user's real API keys if present, isolate all state/profiles
  if (opts.withEcho) {
    env.DSH_ICODE_RECEIPTS = join(sandboxRoot, 'receipts.txt')
    patchBlocks.push(`- insert:\n    - id: dsh-test-echo\n      name: ${JSON.stringify(echoPluginUrl)}`)
  }
}

writeFileSync(patchPath, patchBlocks.join('\n') + '\n', 'utf8')

console.log('=================================================================')
console.log(` dsh-icode Interactive Test Sandbox (${opts.mode.toUpperCase()})`)
console.log(` Plugin    : ${state.targets.pluginName}@${state.targets.pluginVersion} (git ${state.targets.gitHead})`)
console.log(` Source    : ${pluginRoot}${opts.fromZip ? ' (from ZIP)' : ' (live checkout)'}`)
console.log(` DSH CLI   : ${state.targets.dshVersion} | iCode-TUI: ${state.targets.icodeVersion}`)
console.log(` Sandbox   : ${sandboxRoot} (real ~/.dsh untouched)`)
console.log(` Workspace : ${workDir}`)
if (opts.mode === 'fixture') {
  console.log(' Prompts   : "tool-test" triggers dsh_test_echo; "question-test" triggers ask_user')
}
console.log(' Press Ctrl+C to stop.')
console.log('=================================================================')

const launcher = join(SHIM_ROOT, 'scripts', 'start.js')
const child = spawn(process.execPath, [launcher, '--patch', patchPath, '--no-open', '--port', String(opts.port)], {
  env, cwd: workDir, stdio: 'inherit',
})

const cleanup = () => {
  if (child.exitCode === null) child.kill('SIGTERM')
  modelServer?.closeAllConnections?.()
  modelServer?.close?.()
  if (zipStage && existsSync(zipStage)) rmSync(zipStage, {recursive: true, force: true})
}
process.on('SIGINT', () => { cleanup(); process.exit(0) })
process.on('SIGTERM', () => { cleanup(); process.exit(0) })
child.on('exit', code => {
  modelServer?.closeAllConnections?.()
  modelServer?.close?.()
  if (zipStage && existsSync(zipStage)) rmSync(zipStage, {recursive: true, force: true})
  process.exit(code ?? 0)
})
