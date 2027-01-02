#!/usr/bin/env node
// Isolated, version-aware test environment bootstrapper for dsh-icode on Linux.
// Keeps every tool (iCode-TUI venv, @deepseek-ai/dsh CLI, node-pty/xterm,
// playwright-core, shims) under .local/test-env/ so git status, npm pack,
// verify.mjs, and the user's real ~/.dsh / ~/.chrys profiles are never touched.
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {
  chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync,
} from 'node:fs'
import {createRequire} from 'node:module'
import {homedir} from 'node:os'
import {join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

function resolveDefaultEnvRoot(repoRoot) {
  if (process.env.DSH_ICODE_QA_CACHE) return resolve(process.env.DSH_ICODE_QA_CACHE)
  const localEnv = join(repoRoot, '.local', 'test-env')
  if (existsSync(join(localEnv, 'state.json'))) return localEnv
  // Inside a linked git worktree, automatically reuse the main repo's
  // .local/test-env toolchain cache if already provisioned.
  try {
    const common = spawnSync('git', ['rev-parse', '--git-common-dir'], {cwd: repoRoot, encoding: 'utf8'})
    if (common.status === 0 && common.stdout.trim()) {
      const sharedEnv = join(resolve(repoRoot, common.stdout.trim(), '..'), '.local', 'test-env')
      if (existsSync(join(sharedEnv, 'state.json'))) return sharedEnv
    }
  } catch {}
  return localEnv
}

export const QA_ROOT = resolve(import.meta.dirname)
export const REPO_ROOT = resolve(QA_ROOT, '..', '..')
export const ENV_ROOT = resolveDefaultEnvRoot(REPO_ROOT)
export const STATE_FILE = join(ENV_ROOT, 'state.json')
export const ENV_SH_FILE = join(ENV_ROOT, 'env.sh')
export const ENV_FISH_FILE = join(ENV_ROOT, 'env.fish')
export const SHIM_ROOT = join(ENV_ROOT, 'shims')

const DEFAULTS = {
  pnpm: '11.28.5',
  nodePty: '1.2.0-beta.15',
  xtermHeadless: '6.0.0',
  xtermAddonSerialize: '0.14.0',
  playwrightCore: '1.66.1',
  ecoBetterSidebar: '0.37.0',
  ecoDshOps: '0.5.13',
  ecoDshGenui: '0.23.2',
  ecoAgentTeams: '0.1.34',
  ecoSkinCenter: '0.4.47',
}

function log(msg) {
  process.stdout.write(`[test-env] ${msg}\n`)
}

function fail(msg) {
  throw new Error(msg)
}

function runSync(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    encoding: 'utf8',
    stdio: opts.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    ...opts,
  })
  if (res.error) throw res.error
  if (res.status !== 0) {
    const detail = opts.capture ? `\n${(res.stdout || '') + (res.stderr || '')}`.trim() : ''
    fail(`Command failed (${res.status}): ${cmd} ${args.join(' ')}${detail ? '\n' + detail : ''}`)
  }
  return res
}

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function parseHostedPins() {
  const ps1 = join(REPO_ROOT, 'scripts', 'ci', 'prepare-native-hosted.ps1')
  const pins = {...DEFAULTS}
  if (!existsSync(ps1)) return pins
  const text = readFileSync(ps1, 'utf8')
  const readPin = key => new RegExp(`\\b${key}\\s*=\\s*'([^']+)'`).exec(text)?.[1]
  pins.pnpm = readPin('Pnpm') || pins.pnpm
  pins.nodePty = readPin('NodePty') || pins.nodePty
  pins.xtermHeadless = readPin('XtermHeadless') || pins.xtermHeadless
  pins.xtermAddonSerialize = readPin('XtermAddonSerialize') || pins.xtermAddonSerialize
  pins.playwrightCore = readPin('PlaywrightCore') || pins.playwrightCore
  return pins
}

export function readRepoTargets() {
  const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'))
  const lockPath = join(REPO_ROOT, 'package-lock.json')
  const compatPy = readFileSync(join(REPO_ROOT, 'backend', 'compat.py'), 'utf8')
  const icodeMatch = /EXPECTED_VERSION\s*=\s*["']([^"']+)["']/.exec(compatPy)
  if (!icodeMatch) fail('Could not parse EXPECTED_VERSION from backend/compat.py')
  const dshRaw = String(pkg.engines?.dsh || '').trim()
  const dshVersions = dshRaw.split('||').map(s => s.trim()).filter(Boolean)
  if (!dshVersions.length) fail('package.json engines.dsh is empty')
  const pins = parseHostedPins()
  let gitHead = 'unknown'
  const headRes = spawnSync('git', ['rev-parse', '--short', 'HEAD'], {cwd: REPO_ROOT, encoding: 'utf8'})
  if (!headRes.error && headRes.status === 0) gitHead = headRes.stdout.trim()
  return {
    pluginName: pkg.name,
    pluginVersion: pkg.version,
    gitHead,
    nodeEngine: pkg.engines?.node || '',
    dshVersion: dshVersions[0],
    dshSupported: dshVersions,
    icodeVersion: icodeMatch[1],
    lockSha256: existsSync(lockPath) ? sha256File(lockPath) : '',
    ...pins,
  }
}

function findExecutable(names) {
  for (const name of names) {
    const res = spawnSync('which', [name], {encoding: 'utf8'})
    if (!res.error && res.status === 0) {
      const p = res.stdout.trim().split('\n')[0]
      if (p && existsSync(p)) return p
    }
  }
  return null
}

export function findChrome() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) {
    return resolve(process.env.CHROME_PATH)
  }
  const pwCache = join(homedir(), '.cache', 'ms-playwright')
  if (existsSync(pwCache)) {
    const dirs = readdirSync(pwCache)
      .filter(d => /^chromium-\d+$/.test(d))
      .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
    for (const dir of dirs) {
      for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
        const candidate = join(pwCache, dir, sub)
        if (existsSync(candidate)) return candidate
      }
    }
  }
  return findExecutable(['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'])
}

function installedIcodeVersion(pyBin) {
  if (!existsSync(pyBin)) return null
  const res = spawnSync(pyBin, ['-I', '-c', "import importlib.metadata as m; print(m.version('iCode-TUI'))"], {
    encoding: 'utf8',
    timeout: 15000,
  })
  if (res.error || res.status !== 0) return null
  return res.stdout.trim()
}

function installedDshVersion(cliPrefix) {
  const pkgFile = join(cliPrefix, 'node_modules', '@deepseek-ai', 'dsh', 'package.json')
  if (!existsSync(pkgFile)) return null
  try {
    return JSON.parse(readFileSync(pkgFile, 'utf8')).version || null
  } catch {
    return null
  }
}

function installedPkgVersion(prefix, name) {
  const pkgFile = join(prefix, 'node_modules', ...name.split('/'), 'package.json')
  if (!existsSync(pkgFile)) return null
  try {
    return JSON.parse(readFileSync(pkgFile, 'utf8')).version || null
  } catch {
    return null
  }
}

function probeTerminalStack(cliEntry) {
  try {
    const req = createRequire(cliEntry)
    const ptyEntry = req.resolve('node-pty')
    const ptyRoot = resolve(ptyEntry, '..', '..')
    for (const helper of [
      join(ptyRoot, 'prebuilds', `${process.platform}-${process.arch}`, 'spawn-helper'),
      join(ptyRoot, 'build', 'Release', 'spawn-helper'),
    ]) {
      if (existsSync(helper)) chmodSync(helper, 0o755)
    }
    for (const mod of ['node-pty', '@xterm/headless', '@xterm/addon-serialize']) {
      req(mod)
    }
    return true
  } catch {
    return false
  }
}

function probePlaywright(pwModule) {
  try {
    const req = createRequire(import.meta.url)
    const pw = req(pwModule)
    return typeof pw?.chromium?.launch === 'function'
  } catch {
    return false
  }
}

function writeLinuxLauncherShim() {
  const scriptsDir = join(SHIM_ROOT, 'scripts')
  mkdirSync(scriptsDir, {recursive: true})
  const shimPath = join(scriptsDir, 'start.js')
  const content = `// Auto-generated Linux test-env launcher shim (used only via DSH_ICODE_TEST_ROOT).
// Delegates directly to the target repo's scripts/dsh.js, scripts/runtime.js, and
// src/index.js (defaulting to REPO_ROOT, or DSH_ICODE_PACKAGE_ROOT when testing
// another worktree or an extracted ZIP artifact).
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

const defaultRepoRoot = ${JSON.stringify(REPO_ROOT)}
const pluginRoot = process.env.DSH_ICODE_PACKAGE_ROOT ? resolve(process.env.DSH_ICODE_PACKAGE_ROOT) : defaultRepoRoot
const {findCliInfo, isInstalled, requireLaunchProfile} = await import(pathToFileURL(join(pluginRoot, 'scripts', 'dsh.js')).href)
const {requireSupportedNode} = await import(pathToFileURL(join(pluginRoot, 'scripts', 'runtime.js')).href)

function runBundled(info, args) {
  const result = spawnSync(info.path, args, {stdio: 'inherit', env: {...process.env}, timeout: 0})
  if (result.error) throw result.error
  if (result.signal) throw new Error('DSH CLI interrupted by signal: ' + result.signal)
  process.exitCode = result.status ?? 1
}

async function run() {
  requireSupportedNode('start')
  const profile = requireLaunchProfile('web')
  // On Linux, DSH's default-workspace initializer invokes \`xdg-user-dir DOCUMENTS\`.
  // Isolated fixtures point HOME at a temp dir without user-dirs.dirs, causing
  // xdg-user-dir to return HOME itself (which DSH treats as unavailable).
  // Provision an isolated XDG_DOCUMENTS_DIR inside the fixture HOME.
  if (process.platform === 'linux' && process.env.HOME && process.env.DSH_HOME) {
    const xdgConfig = join(process.env.HOME, '.config')
    const userDirs = join(xdgConfig, 'user-dirs.dirs')
    if (!existsSync(userDirs)) {
      mkdirSync(xdgConfig, {recursive: true})
      mkdirSync(join(process.env.HOME, 'Documents'), {recursive: true})
      writeFileSync(userDirs, 'XDG_DOCUMENTS_DIR="$HOME/Documents"\\n', 'utf8')
    }
    process.env.XDG_CONFIG_HOME = xdgConfig
  }
  const info = findCliInfo()
  const cli = info.path
  console.error(\`[dsh-icode test-env] DSH CLI: kind=\${info.kind}, version=\${info.version}, plugin=\${pluginRoot}\`)
  const args = process.argv.slice(2)
  let cliArgs
  if (args[0] === '--remove-web') {
    if (!isInstalled(profile)) return console.log('当前 web 配置没有安装 dsh-icode。')
    cliArgs = ['plugin', '--profile', profile, 'remove', 'dsh-icode']
  } else if (args[0] === '--install-web') {
    if (isInstalled(profile)) return console.log('dsh-icode 已安装到 DSH web。')
    cliArgs = ['plugin', '--profile', profile, 'add', pluginRoot]
  } else {
    const overlay = []
    if (!isInstalled(profile)) {
      const dir = join(pluginRoot, '.local')
      const path = join(dir, 'dsh-icode.yml')
      const url = pathToFileURL(join(pluginRoot, 'src', 'index.js')).href
      mkdirSync(dir, {recursive: true})
      writeFileSync(path, '- insert:\\n    - id: dsh-icode\\n      name: ' + JSON.stringify(url) + '\\n')
      overlay.push('--patch', path)
    }
    const pkgJson = JSON.parse(readFileSync(join(pluginRoot, 'package.json'), 'utf8'))
    if (pkgJson.dependencies?.ws && !existsSync(join(pluginRoot, 'node_modules', 'ws', 'package.json'))) {
      try { import.meta.resolve('ws') } catch { throw new Error('请在插件目录执行 npm ci。') }
    }
    cliArgs = ['web', ...overlay, ...args]
  }
  if (info.kind !== 'npm') return runBundled(info, cliArgs)
  process.argv = [process.execPath, cli, ...cliArgs]
  const {runCli} = await import(pathToFileURL(cli).href)
  await runCli()
}

await run().catch(error => { console.error(error?.stack || error?.message || error); process.exitCode = 1 })
`
  writeFileSync(shimPath, content, 'utf8')
  return shimPath
}

function writeEnvScripts(paths) {
  const shLines = [
    '# Auto-generated by tests/qa/setup.mjs — source this in bash/zsh.',
    `export DSH_ICODE_ENV_ROOT=${JSON.stringify(ENV_ROOT)}`,
    `export DSH_ICODE_PYTHON=${JSON.stringify(paths.icodePython)}`,
    `export ICODE_CLI=${JSON.stringify(paths.icodeCli)}`,
    `export DSH_CLI=${JSON.stringify(paths.dshCliEntry)}`,
    `export PLAYWRIGHT_MODULE=${JSON.stringify(paths.playwrightModule)}`,
    `export CHROME_PATH=${JSON.stringify(paths.chromePath)}`,
    `export DSH_ICODE_TEST_ROOT=${JSON.stringify(SHIM_ROOT)}`,
    `export PATH=${JSON.stringify(paths.icodeBinDir + ':' + paths.dshBinDir)}:"$PATH"`,
    '',
  ]
  writeFileSync(ENV_SH_FILE, shLines.join('\n'), 'utf8')
  chmodSync(ENV_SH_FILE, 0o755)

  const fishLines = [
    '# Auto-generated by .local/test-env/setup.mjs — source this in fish.',
    `set -gx DSH_ICODE_ENV_ROOT ${JSON.stringify(ENV_ROOT)}`,
    `set -gx DSH_ICODE_PYTHON ${JSON.stringify(paths.icodePython)}`,
    `set -gx ICODE_CLI ${JSON.stringify(paths.icodeCli)}`,
    `set -gx DSH_CLI ${JSON.stringify(paths.dshCliEntry)}`,
    `set -gx PLAYWRIGHT_MODULE ${JSON.stringify(paths.playwrightModule)}`,
    `set -gx CHROME_PATH ${JSON.stringify(paths.chromePath)}`,
    `set -gx DSH_ICODE_TEST_ROOT ${JSON.stringify(SHIM_ROOT)}`,
    `fish_add_path --prepend ${JSON.stringify(paths.icodeBinDir)} ${JSON.stringify(paths.dshBinDir)}`,
    '',
  ]
  writeFileSync(ENV_FISH_FILE, fishLines.join('\n'), 'utf8')
}

export function loadState() {
  if (!existsSync(STATE_FILE)) return null
  try {
    return JSON.parse(readFileSync(STATE_FILE, 'utf8'))
  } catch {
    return null
  }
}

export function ensureEnv({force = false, checkOnly = false} = {}) {
  mkdirSync(ENV_ROOT, {recursive: true})
  const targets = readRepoTargets()
  const prevState = loadState()

  const icodeVenv = join(ENV_ROOT, 'icode-venv')
  const icodeBinDir = join(icodeVenv, 'bin')
  const icodePython = join(icodeBinDir, 'python')
  const icodeCli = join(icodeBinDir, 'icode')

  const dshPrefix = join(ENV_ROOT, 'dsh-cli')
  const dshBinDir = join(dshPrefix, 'node_modules', '.bin')
  const dshCliEntry = join(dshPrefix, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')

  const pwPrefix = join(ENV_ROOT, 'playwright')
  const pwModule = join(pwPrefix, 'node_modules', 'playwright-core')

  const ecoPrefix = join(ENV_ROOT, 'ecosystem')
  const ecoPlugins = {
    betterSidebar: {name: 'dsh-better-sidebar', version: targets.ecoBetterSidebar, dir: join(ecoPrefix, 'node_modules', 'dsh-better-sidebar')},
    dshOps: {name: 'dsh-ops', version: targets.ecoDshOps, dir: join(ecoPrefix, 'node_modules', 'dsh-ops')},
    dshGenui: {name: '@changfenhuang/dsh-genui', version: targets.ecoDshGenui, dir: join(ecoPrefix, 'node_modules', '@changfenhuang', 'dsh-genui')},
  }
  const ecoTeamsPrefix = join(ENV_ROOT, 'ecosystem-teams')
  const ecoAgentTeamsDir = join(ecoTeamsPrefix, 'node_modules', '@nanmicoder', 'dsh-agent-teams')
  const ecoSkinPrefix = join(ENV_ROOT, 'ecosystem-skin')
  const ecoSkinCenterDir = join(ecoSkinPrefix, 'node_modules', '@linxin666', 'dsh-client-ui-skin-center')

  const chromePath = findChrome()

  log(`Target plugin: ${targets.pluginName}@${targets.pluginVersion} (git ${targets.gitHead})`)
  log(`Target pins: Node ${targets.nodeEngine} (current v${process.versions.node}), DSH ${targets.dshVersion}, iCode-TUI ${targets.icodeVersion}`)

  // 1. Check/sync repo node_modules (skip on zero-dependency packages like v2)
  const repoPkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'))
  const repoDepNames = Object.keys(repoPkg.dependencies || {})
  if (!repoDepNames.length) {
    log('Repo dependencies: zero-dependency package (OK)')
  } else {
    const missingDep = repoDepNames.some(dep => !existsSync(join(REPO_ROOT, 'node_modules', ...dep.split('/'), 'package.json')))
    const needNpmCi = force || missingDep || (prevState && prevState.targets?.lockSha256 !== targets.lockSha256)
    if (needNpmCi) {
      if (checkOnly) fail('Repo node_modules needs sync (run tests/qa/setup.mjs)')
      log('Syncing repo dependencies (npm ci --ignore-scripts --no-audit --no-fund)...')
      runSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], {cwd: REPO_ROOT})
    } else {
      log(`Repo node_modules (${repoDepNames.join(', ')}): OK`)
    }
  }

  // 2. Check/sync real iCode-TUI venv (iCode-TUI 0.43.0 requires Python >= 3.14)
  const curIcode = installedIcodeVersion(icodePython)
  if (force || curIcode !== targets.icodeVersion || !existsSync(icodeCli)) {
    if (checkOnly) fail(`iCode-TUI mismatch: installed=${curIcode || 'none'}, expected=${targets.icodeVersion}`)
    const uv = findExecutable(['uv'])
    const sysPy = findExecutable(['python3.14', 'python3'])
    const sysPySpec = (() => {
      if (sysPy) {
        const probe = spawnSync(sysPy, ['-c', 'import sys; print(sys.version_info >= (3, 14))'], {encoding: 'utf8'})
        if (!probe.error && probe.status === 0 && probe.stdout.trim() === 'True') return sysPy
      }
      return '3.14'
    })()
    if (!existsSync(icodePython) || force || !curIcode) {
      log(`Creating isolated Python >=3.14 venv at ${icodeVenv} (using ${sysPySpec})...`)
      if (uv) {
        runSync(uv, ['venv', '--clear', '--python', sysPySpec, icodeVenv])
      } else {
        runSync(sysPySpec, ['-m', 'venv', '--clear', icodeVenv])
      }
    }
    log(`Installing real iCode-TUI==${targets.icodeVersion} into ${icodeVenv}...`)
    if (uv) {
      runSync(uv, ['pip', 'install', '--python', icodePython, `iCode-TUI==${targets.icodeVersion}`])
    } else {
      runSync(icodePython, ['-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', `iCode-TUI==${targets.icodeVersion}`])
    }
    const verified = installedIcodeVersion(icodePython)
    if (verified !== targets.icodeVersion) fail(`iCode-TUI verification failed: expected ${targets.icodeVersion}, got ${verified}`)
    if (!existsSync(icodeCli)) fail(`icode CLI binary missing after install: ${icodeCli}`)
    const cliVer = runSync(icodeCli, ['--version'], {capture: true}).stdout.trim()
    log(`iCode-TUI verified: dist=${verified}, icode --version => ${cliVer}`)
  } else {
    log(`iCode-TUI: OK (${curIcode})`)
  }

  // 3. Check/sync real @deepseek-ai/dsh CLI + pnpm + node-pty + xterm stack
  const curDsh = installedDshVersion(dshPrefix)
  const curPnpm = installedPkgVersion(dshPrefix, 'pnpm')
  const terminalOk = existsSync(dshCliEntry) && probeTerminalStack(dshCliEntry)
  if (force || curDsh !== targets.dshVersion || curPnpm !== targets.pnpm || !terminalOk) {
    if (checkOnly) fail(`DSH CLI stack mismatch: dsh=${curDsh || 'none'} (expected ${targets.dshVersion}), terminalOk=${terminalOk}`)
    mkdirSync(dshPrefix, {recursive: true})
    const specs = [
      `@deepseek-ai/dsh@${targets.dshVersion}`,
      `pnpm@${targets.pnpm}`,
      `node-pty@${targets.nodePty}`,
      `@xterm/headless@${targets.xtermHeadless}`,
      `@xterm/addon-serialize@${targets.xtermAddonSerialize}`,
    ]
    log(`Installing isolated DSH CLI + terminal stack into ${dshPrefix}: ${specs.join(', ')}`)
    runSync('npm', [
      'install', '--prefix', dshPrefix, '--no-audit', '--no-fund', '--no-progress',
      '--no-package-lock', '--no-save', ...specs,
    ])
    const verifiedDsh = installedDshVersion(dshPrefix)
    if (verifiedDsh !== targets.dshVersion) fail(`@deepseek-ai/dsh mismatch: expected ${targets.dshVersion}, got ${verifiedDsh}`)
    if (!existsSync(dshCliEntry)) fail(`DSH CLI entry missing: ${dshCliEntry}`)
    if (!probeTerminalStack(dshCliEntry)) fail('Failed to load node-pty / @xterm/headless / @xterm/addon-serialize from DSH CLI')
    const pnpmVer = runSync(join(dshBinDir, 'pnpm'), ['--version'], {capture: true}).stdout.trim()
    log(`DSH CLI stack verified: @deepseek-ai/dsh@${verifiedDsh}, pnpm@${pnpmVer}, node-pty/xterm loaded`)
  } else {
    log(`DSH CLI stack: OK (@deepseek-ai/dsh@${curDsh}, pnpm@${curPnpm}, node-pty/xterm loaded)`)
  }

  // 4. Check/sync playwright-core + real Chromium
  const curPw = installedPkgVersion(pwPrefix, 'playwright-core')
  if (force || curPw !== targets.playwrightCore || !probePlaywright(pwModule)) {
    if (checkOnly) fail(`playwright-core mismatch: installed=${curPw || 'none'}, expected=${targets.playwrightCore}`)
    mkdirSync(pwPrefix, {recursive: true})
    log(`Installing playwright-core@${targets.playwrightCore} into ${pwPrefix}...`)
    runSync('npm', [
      'install', '--prefix', pwPrefix, '--no-audit', '--no-fund', '--no-progress',
      '--no-package-lock', '--no-save', `playwright-core@${targets.playwrightCore}`,
    ])
    if (!probePlaywright(pwModule)) fail(`playwright-core failed to load from ${pwModule}`)
    log(`playwright-core verified: ${targets.playwrightCore}`)
  } else {
    log(`playwright-core: OK (${curPw})`)
  }

  if (!chromePath) {
    fail('No Chromium/Chrome executable found. Install Chromium or set CHROME_PATH.')
  }
  const chromeVer = runSync(chromePath, ['--version'], {capture: true}).stdout.trim()
  log(`Browser: OK (${chromeVer} at ${chromePath})`)

  // 5. Check/sync real DSH ecosystem plugins (better-sidebar, dsh-ops, dsh-genui)
  const missingEco = Object.values(ecoPlugins).filter(p => installedPkgVersion(ecoPrefix, p.name) !== p.version || !existsSync(join(p.dir, 'package.json')))
  if (force || missingEco.length > 0) {
    if (checkOnly) fail(`Ecosystem plugins missing/mismatched: ${missingEco.map(p => p.name).join(', ')}`)
    mkdirSync(ecoPrefix, {recursive: true})
    const ecoSpecs = Object.values(ecoPlugins).map(p => `${p.name}@${p.version}`)
    log(`Installing real DSH ecosystem plugins into ${ecoPrefix}: ${ecoSpecs.join(', ')}`)
    runSync('npm', [
      'install', '--prefix', ecoPrefix, '--no-audit', '--no-fund', '--no-progress',
      '--no-package-lock', '--no-save', '--legacy-peer-deps', ...ecoSpecs,
    ])
    for (const p of Object.values(ecoPlugins)) {
      const got = installedPkgVersion(ecoPrefix, p.name)
      if (got !== p.version) fail(`Ecosystem plugin ${p.name} mismatch: expected ${p.version}, got ${got}`)
    }
    log(`Ecosystem plugins verified: ${ecoSpecs.join(', ')}`)
  } else {
    log(`Ecosystem plugins: OK (${Object.values(ecoPlugins).map(p => `${p.name}@${p.version}`).join(', ')})`)
  }

  // 5b. Check/sync real Swarm / Agent Teams plugin (@nanmicoder/dsh-agent-teams) in its own prefix
  const curTeams = installedPkgVersion(ecoTeamsPrefix, '@nanmicoder/dsh-agent-teams')
  if (force || curTeams !== targets.ecoAgentTeams || !existsSync(join(ecoAgentTeamsDir, 'package.json'))) {
    if (checkOnly) fail(`Agent Teams plugin mismatch: installed=${curTeams || 'none'}, expected=${targets.ecoAgentTeams}`)
    mkdirSync(ecoTeamsPrefix, {recursive: true})
    const spec = `@nanmicoder/dsh-agent-teams@${targets.ecoAgentTeams}`
    log(`Installing real Agent Teams plugin into ${ecoTeamsPrefix}: ${spec}`)
    runSync('npm', [
      'install', '--prefix', ecoTeamsPrefix, '--no-audit', '--no-fund', '--no-progress',
      '--no-package-lock', '--no-save', '--legacy-peer-deps', spec,
    ])
    const got = installedPkgVersion(ecoTeamsPrefix, '@nanmicoder/dsh-agent-teams')
    if (got !== targets.ecoAgentTeams) fail(`@nanmicoder/dsh-agent-teams mismatch: expected ${targets.ecoAgentTeams}, got ${got}`)
    log(`Agent Teams plugin verified: ${spec}`)
  } else {
    log(`Agent Teams plugin: OK (@nanmicoder/dsh-agent-teams@${curTeams})`)
  }

  // 5c. Check/sync real DSH Skin Center plugin (@linxin666/dsh-client-ui-skin-center) in its own prefix
  const curSkin = installedPkgVersion(ecoSkinPrefix, '@linxin666/dsh-client-ui-skin-center')
  if (force || curSkin !== targets.ecoSkinCenter || !existsSync(join(ecoSkinCenterDir, 'package.json'))) {
    if (checkOnly) fail(`Skin Center plugin mismatch: installed=${curSkin || 'none'}, expected=${targets.ecoSkinCenter}`)
    mkdirSync(ecoSkinPrefix, {recursive: true})
    const spec = `@linxin666/dsh-client-ui-skin-center@${targets.ecoSkinCenter}`
    log(`Installing real DSH Skin Center plugin into ${ecoSkinPrefix}: ${spec}`)
    runSync('npm', [
      'install', '--prefix', ecoSkinPrefix, '--no-audit', '--no-fund', '--no-progress',
      '--no-package-lock', '--no-save', '--legacy-peer-deps', spec,
    ])
    const got = installedPkgVersion(ecoSkinPrefix, '@linxin666/dsh-client-ui-skin-center')
    if (got !== targets.ecoSkinCenter) fail(`@linxin666/dsh-client-ui-skin-center mismatch: expected ${targets.ecoSkinCenter}, got ${got}`)
    log(`Skin Center plugin verified: ${spec}`)
  } else {
    log(`Skin Center plugin: OK (@linxin666/dsh-client-ui-skin-center@${curSkin})`)
  }

  // 6. Write Linux web launcher shim + env scripts + state.json
  const shimPath = writeLinuxLauncherShim()
  const paths = {
    envRoot: ENV_ROOT,
    repoRoot: REPO_ROOT,
    icodeVenv,
    icodeBinDir,
    icodePython,
    icodeCli,
    dshPrefix,
    dshBinDir,
    dshCliEntry,
    pwPrefix,
    playwrightModule: pwModule,
    ecoPrefix,
    ecoBetterSidebar: ecoPlugins.betterSidebar.dir,
    ecoDshOps: ecoPlugins.dshOps.dir,
    ecoDshGenui: ecoPlugins.dshGenui.dir,
    ecoTeamsPrefix,
    ecoAgentTeams: ecoAgentTeamsDir,
    ecoSkinPrefix,
    ecoSkinCenter: ecoSkinCenterDir,
    chromePath,
    chromeVersion: chromeVer,
    shimRoot: SHIM_ROOT,
    shimStart: shimPath,
  }
  writeEnvScripts(paths)
  const state = {
    updatedAt: new Date().toISOString(),
    platform: `${process.platform}-${process.arch}`,
    nodeVersion: process.versions.node,
    targets,
    paths,
  }
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n', 'utf8')
  log(`Environment ready. State saved to ${STATE_FILE}`)
  return state
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)
if (isMain) {
  const force = process.argv.includes('--force')
  const checkOnly = process.argv.includes('--check')
  try {
    ensureEnv({force, checkOnly})
  } catch (err) {
    console.error('[test-env] ERROR:', err.message)
    process.exitCode = 1
  }
}
