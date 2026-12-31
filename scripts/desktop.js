// Only the CLI shipped with DeepSeek Harness Desktop owns its plugin profile.
import {existsSync, realpathSync} from 'node:fs'
import {spawn,spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {dirname,isAbsolute,join,relative,resolve,sep} from 'node:path'
import {homedir} from 'node:os'
import {profileFile,isInstalled,requireLaunchProfile,root} from './dsh.js'
import {requireSupportedNode,requireSupportedPlatform} from './runtime.js'

const windows = process.platform === 'win32'
const mac = process.platform === 'darwin'
const app = 'DeepSeek Harness'

function* candidates() {
  const env = process.env
  if (env.DSH_DESKTOP_EXE) {
    yield resolve(env.DSH_DESKTOP_EXE)
    return
  }
  if (windows) {
    // Use the installed application's own registered path for custom installs.
    const result = spawnSync(join(env.SystemRoot,'System32','reg.exe'),['query','HKCU\\Software\\Classes\\dsh\\shell\\open\\command','/ve'],
      {encoding:'utf8',windowsHide:true})
    const registered = result.stdout?.match(/"([^"\r\n]+\\DeepSeek Harness\.exe)"/i)?.[1]
    if (registered) yield registered
    const local = env.LOCALAPPDATA
    for (const dir of [local && join(local,'Programs'),local,env.ProgramFiles,env['ProgramFiles(x86)']]) {
      if (dir) for (const name of [app,'dsh-desktop','deepseek-harness']) yield join(dir,name,app+'.exe')
    }
  } else if (mac) {
    for (const dir of ['/Applications',join(homedir(),'Applications')])
      yield join(dir,app+'.app','Contents','MacOS',app)
  } else {
    for (const dir of ['/opt/DeepSeek Harness','/opt/deepseek-harness',join(homedir(),'.local','opt','deepseek-harness')])
      yield join(dir,'deepseek-harness')
  }
}

export function findDesktop() {
  for (const path of candidates()) {
    if (!existsSync(path)) continue
    const exe = realpathSync.native(path)
    const resources = mac ? join(dirname(exe),'..','Resources') : join(dirname(exe),'resources')
    const cli = join(resources,'runtime','cli','bin',windows ? 'dsh.cmd' : 'dsh')
    if (existsSync(join(resources,'app.asar')) && existsSync(cli)) return {exe,cli}
  }
  throw new Error('找不到带内置 dsh 命令的 DeepSeek Harness Desktop。请设置 DSH_DESKTOP_EXE 为桌面应用可执行文件的完整路径。')
}

function manage({cli},add) {
  const env = {...process.env}
  delete env.ELECTRON_RUN_AS_NODE
  // cmd expands these quoted variables once. Never concatenate a supplied
  // filesystem path into the shell program (spaces, &, % and ! are legal).
  const command = windows ? env.ComSpec || 'cmd.exe' : cli
  const args = windows
    ? ['/d','/v:off','/s','/c','""%DSH_ICODE_CLI%" plugin --profile desktop ' +
        (add ? 'add "%DSH_ICODE_ROOT%"' : 'remove dsh-icode') + '"']
    : ['plugin','--profile','desktop',add?'add':'remove',add?root:'dsh-icode']
  if (windows) Object.assign(env,{DSH_ICODE_CLI:cli,DSH_ICODE_ROOT:root})
  const result = spawnSync(command,args,{env,stdio:'inherit',windowsHide:true,windowsVerbatimArguments:windows})
  if (result.error) throw result.error
  if (result.status !== 0 || isInstalled('desktop') !== add)
    throw new Error('Desktop 插件操作未完成。请从「应用」菜单或托盘完全退出 Desktop，检查上方提示后重试。')
}

function linkedHere(profile) {
  try {
    return realpathSync.native(join(dirname(profile),'node_modules','dsh-icode')) === realpathSync.native(root)
  } catch { return false }
}

async function launch({exe},wait) {
  const env = {...process.env}
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(exe,[],{env,detached:!wait,stdio:'ignore',windowsHide:true})
  if (wait) {
    const [code] = await once(child,'exit')
    if (code !== 0) throw new Error('Desktop 首次启动未完成，请先打开桌面应用完成初始化。')
  } else {
    await once(child,'spawn')
    child.unref()
  }
}

export async function desktop(action) {
  requireSupportedNode('desktop')
  requireSupportedPlatform('desktop')
  requireLaunchProfile('desktop')
  if (!['start','install','remove'].includes(action))
    throw new Error('用法  node scripts/desktop.js start | install | remove')
  const profile = profileFile('desktop')
  const installed = isInstalled('desktop')
  if (action === 'remove') {
    if (!installed) return console.log('Desktop 未安装 dsh-icode。')
    manage(findDesktop(),false)
    return console.log('已从 Desktop 移除 dsh-icode。')
  }
  const runtime = findDesktop()
  if (!installed || !linkedHere(profile)) {
    try { import.meta.resolve('ws') }
    catch { throw new Error('插件缺少 ws。请使用完整 ZIP，或先在源码目录运行 npm ci。') }
    const path = relative(root,runtime.exe)
    if (!path.startsWith('..'+sep) && !isAbsolute(path))
      throw new Error('请把插件目录与 Desktop 安装目录分开存放。')
    if (action === 'start' && !existsSync(profile)) {
      console.log('首次启动 Desktop。进入主界面后请从「应用」菜单完全退出，本窗口将自动安装插件并重新打开 Desktop。')
      await launch(runtime,true)
    }
    if (!existsSync(profile)) throw new Error('请先打开一次 Desktop 再完全退出，或运行 npm run start:desktop。')
    // Remove an old link first; DSH may reject adding a name that is already installed.
    if (installed && !linkedHere(profile)) manage(runtime,false)
    manage(runtime,true)
    if (!linkedHere(profile)) throw new Error('Desktop 未加载当前目录，请在插件列表核对安装路径。')
    console.log('已安装 dsh-icode。请保留插件目录，Desktop 会从这里加载插件。')
  } else console.log('Desktop 已启用 dsh-icode。')
  if (action === 'start') await launch(runtime,false)
}

if (import.meta.main) {
  await desktop(process.argv[2]).catch(error=>{ console.error(error.message); process.exitCode=1 })
}
