import {existsSync, readFileSync, readdirSync, realpathSync} from 'node:fs'
import {createRequire} from 'node:module'
import {spawnSync} from 'node:child_process'
import {homedir} from 'node:os'
import {delimiter, join, resolve} from 'node:path'

export const root = resolve(import.meta.dirname, '..')
const entry = '@deepseek-ai/dsh/lib/bin.js'
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const EXACT_SEMVER = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/
// W1-R-11: engines.dsh is an exact pin list only (one version, or several
// exact versions separated by ||). Semver operators/ranges are rejected in
// the manifest instead of being stripped or compared as raw strings.
export function parseSupportedDshVersions(raw) {
  if (typeof raw !== 'string' || !raw.trim()) throw new Error('package.json engines.dsh 缺失：只允许填写精确 DSH 版本（例如 0.4.0-rc.2）')
  const tokens = raw.split('||').map(token => token.trim())
  if (!tokens.length || tokens.some(token => !token || !EXACT_SEMVER.test(token))) {
    throw new Error(`package.json engines.dsh 必须是精确 DSH 版本 pin（可用 || 分隔多个精确版本，不允许 ^ ~ >= * x 或空格范围）：${raw}`)
  }
  return Object.freeze([...new Set(tokens)])
}
// The declared exact pins are the single source of truth for CLI checks.
export const supportedDshVersions = parseSupportedDshVersions(manifest.engines?.dsh)
export const testedVersion = supportedDshVersions[0] || ''

function versionFromPackageFile(cli) {
  let dir = resolve(cli, '..')
  for (let i = 0; i < 4; i++) {
    const file = join(dir, 'package.json')
    if (existsSync(file)) {
      try {
        const pkg = JSON.parse(readFileSync(file, 'utf8'))
        if (pkg.name === '@deepseek-ai/dsh' && typeof pkg.version === 'string') return pkg.version
      } catch { /* keep looking for the package manifest */ }
    }
    const parent = resolve(dir, '..')
    if (parent === dir) break
    dir = parent
  }
  return null
}

function probeWrapperVersion(cli) {
  const windows = process.platform === 'win32'
  const env = {...process.env}
  delete env.ELECTRON_RUN_AS_NODE
  let result
  if (windows) {
    env.DSH_ICODE_CLI_PROBE = cli
    result = spawnSync(env.ComSpec || 'cmd.exe',
      ['/d','/v:off','/s','/c','""%DSH_ICODE_CLI_PROBE%" --version"'],
      {env, encoding:'utf8', windowsHide:true, timeout:10000, windowsVerbatimArguments:true})
  } else {
    result = spawnSync(cli, ['--version'], {env, encoding:'utf8', windowsHide:true, timeout:10000})
  }
  if (result.error || result.status !== 0) return null
  const text = `${result.stdout || ''}\n${result.stderr || ''}`
  // Reject IPv4 addresses such as 127.0.0.1 by forbidding adjacent dot/digit characters.
  const match = /(?<![.\d])v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?)(?![.\d])/.exec(text)
  return match?.[1] || null
}

function inspectCli(path) {
  const real = realpathSync.native(path)
  const js = /\.(?:js|mjs|cjs)$/i.test(real)
  const kind = js ? 'npm' : (/resources[\\/]runtime[\\/]cli[\\/]bin/i.test(real) ? 'bundled' : 'wrapper')
  const version = js ? versionFromPackageFile(real) : probeWrapperVersion(real)
  if (!version) throw new Error(`无法确认 DSH CLI 版本（形态 ${kind}）：${real}。请设置 DSH_CLI 指向 @deepseek-ai/dsh/lib/bin.js 或完整的 Desktop 内置 dsh 命令。`)
  if (!supportedDshVersions.includes(version)) {
    throw new Error(`发现的 DSH CLI 版本 ${version}（形态 ${kind}）不在 dsh-icode 支持范围 ${supportedDshVersions.join(', ')} 内：${real}。请安装兼容版本或切换受支持的 DSH 安装。`)
  }
  return {path: real, kind, version}
}

function* bundledCandidates() {
  const env = process.env
  const names = new Set()
  const add = exe => {
    if (!exe) return
    const resources = process.platform === 'darwin'
      ? join(resolve(exe), '..', '..', 'Resources')
      : join(resolve(exe), '..', 'resources')
    names.add(join(resources, 'runtime', 'cli', 'bin', process.platform === 'win32' ? 'dsh.cmd' : 'dsh'))
  }
  add(env.DSH_DESKTOP_EXE)
  add(env.DSH_NODE_EXECUTABLE)
  if (process.platform === 'win32') {
    for (const dir of [env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs'), env.LOCALAPPDATA, env.ProgramFiles, env['ProgramFiles(x86)']]) {
      if (dir) add(join(dir, 'DeepSeek Harness', 'DeepSeek Harness.exe'))
    }
    for (const dir of (env.PATH || env.Path || '').split(delimiter).filter(Boolean)) {
      const cmd = join(dir, 'dsh.cmd')
      if (existsSync(cmd)) names.add(cmd)
    }
  } else if (process.platform === 'darwin') {
    for (const dir of ['/Applications', join(homedir(), 'Applications')]) add(join(dir, 'DeepSeek Harness.app', 'Contents', 'MacOS', 'DeepSeek Harness'))
  } else {
    for (const dir of ['/opt/DeepSeek Harness', '/opt/deepseek-harness', join(homedir(), '.local', 'opt', 'deepseek-harness')]) add(join(dir, 'deepseek-harness'))
  }
  for (const candidate of names) if (existsSync(candidate)) yield candidate
}

// Return the CLI location and its observed form/version. Throws actionable errors
// for missing, unverifiable, or unsupported CLIs instead of guessing.
export function findCliInfo() {
  if (process.env.DSH_CLI) {
    const path = resolve(process.env.DSH_CLI)
    if (!existsSync(path)) throw new Error(`DSH_CLI 路径无效或不存在：${path}。请指向 @deepseek-ai/dsh/lib/bin.js 或受支持的 DSH 命令。`)
    return inspectCli(path)
  }
  let declared
  try { declared = createRequire(import.meta.url).resolve(entry) } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e }
  if (declared) return inspectCli(declared)
  const {APPDATA, LOCALAPPDATA, npm_config_cache, npm_config_prefix} = process.env
  let incompatible = null
  const remember = error => { if (!incompatible) incompatible = error }
  for (const prefix of [npm_config_prefix, APPDATA && join(APPDATA, 'npm'), resolve(process.execPath, '../../lib')]) {
    if (!prefix) continue
    const cli = join(prefix, 'node_modules', entry)
    if (existsSync(cli)) { try { return inspectCli(cli) } catch (e) { remember(e) } }
  }
  const cache = npm_config_cache || (LOCALAPPDATA ? join(LOCALAPPDATA, 'npm-cache') : join(homedir(), '.npm'))
  const npx = join(cache, '_npx')
  let npxEntries = []
  if (existsSync(npx)) {
    try { npxEntries = readdirSync(npx) } catch { /* unreadable cache dir */ }
  }
  for (const dir of npxEntries) {
    const cli = join(npx, dir, 'node_modules', entry)
    if (existsSync(cli)) { try { return inspectCli(cli) } catch (e) { remember(e) } }
  }
  for (const cli of bundledCandidates()) {
    try { return inspectCli(cli) } catch (e) { remember(e) }
  }
  if (incompatible) throw incompatible
  throw new Error(`未找到受支持的 DSH CLI（支持范围 ${supportedDshVersions.join(', ')}）。请设置 DSH_CLI 指向 @deepseek-ai/dsh/lib/bin.js，或安装 @deepseek-ai/dsh@${testedVersion}；本机仅有未受支持/无法校验的 DSH 时不会启动 Web。`)
}

export function findCli() {
  return findCliInfo().path
}

export function resolveProfileName(name) {
  const raw = name === undefined || name === null ? (process.env.DSH_PROFILE?.trim() || 'web') : name
  if (typeof raw !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(raw) || raw === '.' || raw === '..') {
    throw new Error(`profile 名称无效：${JSON.stringify(raw)}。仅允许 1-64 位字母/数字开头，后续字母数字点横线下划线；不接受路径分隔符或 ..。请检查 DSH_PROFILE。`)
  }
  return raw
}

// The two product launchers own exactly web/desktop profiles. A conflicting
// DSH_PROFILE is rejected before any profile write; custom profiles remain
// available to the low-level profileFile(name)/DSH CLI plugin commands.
export function requireLaunchProfile(requested = 'web') {
  const profile = resolveProfileName(requested)
  const declared = process.env.DSH_PROFILE?.trim()
  if (declared && declared !== profile) {
    throw new Error(`DSH_PROFILE=${declared} 与当前启动入口 ${profile} 不匹配：start 仅管理 web profile，Desktop 仅管理 desktop profile；不会改写其它 profile。自定义 profile 请使用 DSH CLI plugin --profile <name>。`)
  }
  return profile
}

export function profileFile(name) {
  const profile = resolveProfileName(name)
  const dir = process.env.DSH_HOME?.trim() || '~/.dsh'
  const home = dir === '~' ? homedir() : /^~[\\/]/.test(dir) ? join(homedir(),dir.slice(2)) : resolve(dir)
  return join(home,'profiles',profile,'package.json')
}

export function isInstalled(name='web') {
  const path = profileFile(name)
  if (!existsSync(path)) return false
  const parsed = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
  const bundles = parsed?.dsh?.profile?.bundles
  return Array.isArray(bundles) && bundles.includes('dsh-icode')
}
