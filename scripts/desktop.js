// Only the CLI shipped with DeepSeek Harness Desktop owns its plugin profile.
import {existsSync, lstatSync, readdirSync, realpathSync, rmSync, unlinkSync} from 'node:fs'
import {spawn, spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {dirname, isAbsolute, join, relative, resolve, sep} from 'node:path'
import {homedir} from 'node:os'
import {profileFile, isInstalled, requireLaunchProfile, root} from './dsh.js'
import {isSupportedNode, requireSupportedNode, requireSupportedPlatform} from './runtime.js'

const windows = process.platform === 'win32'
const mac = process.platform === 'darwin'
const app = 'DeepSeek Harness'

function pathContains(parent, child) {
  const rel = relative(parent, child)
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
}

function* candidates() {
  const env = process.env
  if (env.DSH_DESKTOP_EXE) {
    yield resolve(env.DSH_DESKTOP_EXE)
    return
  }
  if (windows) {
    // Use the installed application's own registered path for custom installs.
    const systemRoot = env.SystemRoot || 'C:\\Windows'
    const result = spawnSync(join(systemRoot, 'System32', 'reg.exe'), ['query', 'HKCU\\Software\\Classes\\dsh\\shell\\open\\command', '/ve'],
      {encoding: 'utf8', windowsHide: true, timeout: 5000})
    const registered = result.stdout?.match(/"([^"\r\n]+\\DeepSeek Harness\.exe)"/i)?.[1]
    if (registered) yield registered
    const local = env.LOCALAPPDATA
    for (const dir of [local && join(local, 'Programs'), local, env.ProgramFiles, env['ProgramFiles(x86)']]) {
      if (dir) for (const name of [app, 'dsh-desktop', 'deepseek-harness']) yield join(dir, name, app + '.exe')
    }
  } else if (mac) {
    for (const dir of ['/Applications', join(homedir(), 'Applications')])
      yield join(dir, app + '.app', 'Contents', 'MacOS', app)
  } else {
    for (const dir of ['/opt/DeepSeek Harness', '/opt/deepseek-harness', join(homedir(), '.local', 'opt', 'deepseek-harness')])
      yield join(dir, 'deepseek-harness')
  }
}

export function findDesktop() {
  for (const path of candidates()) {
    if (!existsSync(path)) continue
    const exe = realpathSync.native(path)
    const resources = mac ? join(dirname(exe), '..', 'Resources') : join(dirname(exe), 'resources')
    const cli = join(resources, 'runtime', 'cli', 'bin', windows ? 'dsh.cmd' : 'dsh')
    if (existsSync(join(resources, 'app.asar')) && existsSync(cli)) return {exe, cli}
  }
  throw new Error('找不到带内置 dsh 命令的 DeepSeek Harness Desktop。请设置 DSH_DESKTOP_EXE 为桌面应用可执行文件的完整路径。')
}

function manage({cli}, add) {
  if (!isSupportedNode()) {
    throw new Error('诊断模式（DSH_ICODE_ALLOW_UNSUPPORTED_NODE=1）下不会修改 profile。')
  }
  const env = {...process.env}
  delete env.ELECTRON_RUN_AS_NODE
  // cmd expands these quoted variables once. Never concatenate a supplied
  // filesystem path into the shell program (spaces, &, % and ! are legal).
  const command = windows ? env.ComSpec || 'cmd.exe' : cli
  const args = windows
    ? ['/d', '/v:off', '/s', '/c', '""%DSH_ICODE_CLI%" plugin --profile desktop ' +
        (add ? 'add "%DSH_ICODE_ROOT%"' : 'remove dsh-icode') + '"']
    : ['plugin', '--profile', 'desktop', add ? 'add' : 'remove', add ? root : 'dsh-icode']
  if (windows) Object.assign(env, {DSH_ICODE_CLI: cli, DSH_ICODE_ROOT: root})
  const result = spawnSync(command, args, {env, stdio: 'inherit', windowsHide: true, windowsVerbatimArguments: windows})
  if (result.error) throw result.error
  if (result.status !== 0 || isInstalled('desktop') !== add)
    throw new Error('Desktop 插件操作未完成。请从「应用」菜单或托盘完全退出 Desktop，检查上方提示后重试。')
}

function linkedHere(profile) {
  try {
    const actual = realpathSync.native(join(dirname(profile), 'node_modules', 'dsh-icode'))
    const target = realpathSync.native(root)
    return windows ? actual.toLowerCase() === target.toLowerCase() : actual === target
  } catch { return false }
}

// DSH 0.4's `plugin remove` clears the profile manifest/dependency but can
// leave the profile-local `node_modules/dsh-icode` junction behind. Remove it
// only after the manifest no longer includes the plugin, and only when it is a
// link/junction (never delete a real directory or plugin source).
export function cleanupStaleProfileLink(profile) {
  const link = join(dirname(profile), 'node_modules', 'dsh-icode')
  try {
    const stats = lstatSync(link)
    if (!stats.isSymbolicLink()) return {removed: false, reason: 'not-a-link'}
    unlinkSync(link)
    try { lstatSync(link); return {removed: false, reason: 'still-present'} }
    catch (checkError) { if (checkError?.code !== 'ENOENT') throw checkError }
    return {removed: true, path: link}
  } catch (error) {
    if (error?.code === 'ENOENT') return {removed: false, reason: 'absent'}
    throw new Error('Desktop 移除后残留 profile node_modules/dsh-icode 链接无法清理：' + (error?.message || error) + '。请从完全退出的 Desktop 或手动检查该隔离 profile。')
  }
}

// pnpm stages a Windows junction/directory replacement under
// `node_modules/dsh-icode_tmp_*`; an interrupted add leaves those directories
// behind and a later add can spend time or fail while cleaning them. They are
// inside the managed Desktop profile only, never the plugin source checkout.
export function cleanupStaleProfileTempDirs(profile) {
  const modules = join(dirname(profile), 'node_modules')
  let names
  try { names = readdirSync(modules) } catch (error) {
    if (error?.code === 'ENOENT') return []
    throw error
  }
  const removed = []
  for (const name of names) {
    if (!name.startsWith('dsh-icode_tmp_')) continue
    const path = join(modules, name)
    try { rmSync(path, {recursive: true, force: true, maxRetries: 4, retryDelay: 120}) }
    catch (error) {
      throw new Error('Desktop profile 中残留的临时安装目录无法清理：' + (error?.message || error) + '。请从完全退出的 Desktop 后重试，或手动检查该 profile 的 node_modules。')
    }
    removed.push(name)
  }
  return removed
}

async function launch({exe}, wait) {
  const env = {...process.env}
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(exe, [], {env, detached: !wait, stdio: 'ignore', windowsHide: true})
  if (wait) {
    const [code] = await once(child, 'exit')
    if (code !== 0) throw new Error('Desktop 首次启动未完成，请先打开桌面应用完成初始化。')
  } else {
    await once(child, 'spawn')
    child.unref()
  }
}

export async function desktop(action) {
  requireSupportedNode('desktop')
  requireSupportedPlatform('desktop')
  requireLaunchProfile('desktop')
  if (!['start', 'install', 'remove'].includes(action))
    throw new Error('用法  node scripts/desktop.js start | install | remove')
  const profile = profileFile('desktop')
  const installed = isInstalled('desktop')
  if (action === 'remove') {
    if (!installed) return console.log('Desktop 未安装 dsh-icode。')
    manage(findDesktop(), false)
    if (isInstalled('desktop')) throw new Error('Desktop 移除后 profile 仍声明 dsh-icode，已停止清理残留链接。')
    cleanupStaleProfileLink(profile)
    cleanupStaleProfileTempDirs(profile)
    return console.log('已从 Desktop 移除 dsh-icode。')
  }
  const runtime = findDesktop()
  cleanupStaleProfileTempDirs(profile)
  if (!installed || !linkedHere(profile)) {
    const desktopDir = dirname(runtime.exe)
    if (pathContains(root, runtime.exe) || pathContains(desktopDir, root))
      throw new Error('请把插件目录与 Desktop 安装目录分开存放。')
    if (action === 'start' && !existsSync(profile)) {
      console.log('首次启动 Desktop。进入主界面后请从「应用」菜单完全退出，本窗口将自动安装插件并重新打开 Desktop。')
      await launch(runtime, true)
    }
    if (!existsSync(profile)) throw new Error('请先打开一次 Desktop 再完全退出，或运行 npm run start:desktop。')
    // DSH remove can leave a stale junction while clearing the manifest. pnpm
    // cannot reliably rename over it on Windows (ERR_PNPM_EPERM), so remove a
    // manifest-less junction before adding, and clear any interrupted temp
    // staging dirs. Never remove a real directory or the plugin source.
    if (!installed) cleanupStaleProfileLink(profile)
    else if (!linkedHere(profile)) {
      manage(runtime, false)
      if (isInstalled('desktop')) throw new Error('Desktop 移除后 profile 仍声明 dsh-icode，已停止清理残留链接。')
      cleanupStaleProfileLink(profile)
    }
    manage(runtime, true)
    if (!linkedHere(profile)) throw new Error('Desktop 未加载当前目录，请在插件列表核对安装路径。')
    console.log('已安装 dsh-icode。请保留插件目录，Desktop 会从这里加载插件。')
  } else console.log('Desktop 已启用 dsh-icode。')
  if (action === 'start') await launch(runtime, false)
}

if (import.meta.main) {
  await desktop(process.argv[2]).catch(error => { console.error(error.message); process.exitCode = 1 })
}
