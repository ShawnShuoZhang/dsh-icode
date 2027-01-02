import {mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {cleanupStaleProfileLink} from './desktop.js'
import {findCliInfo, isInstalled, profileFile, requireLaunchProfile, root} from './dsh.js'
import {isSupportedNode, requireSupportedNode, requireSupportedPlatform} from './runtime.js'

function rejectProfileOverrideArgs(args) {
  for (const arg of args) {
    if (arg === '--profile' || arg.startsWith('--profile=')) {
      throw new Error('start 仅管理 web profile，不允许通过 --profile 切换其它 profile；自定义 profile 请使用 DSH CLI。')
    }
  }
}

function runBundled(info, args) {
  const env = {...process.env}
  delete env.ELECTRON_RUN_AS_NODE
  let command = info.path, commandArgs = args, verbatim = false
  if (process.platform === 'win32') {
    // Pass executable and every argument through dedicated environment variables
    // so cmd.exe never interprets metacharacters (&, |, %, !, <, >, ^) in values.
    command = env.ComSpec || 'cmd.exe'
    env.DSH_ICODE_CLI_EXEC = info.path
    const refs = ['"%DSH_ICODE_CLI_EXEC%"']
    for (let i = 0; i < args.length; i++) {
      const value = String(args[i])
      if (/[\r\n"]/.test(value)) {
        throw new Error(`参数包含 cmd.exe 不安全字符（换行或双引号）：${JSON.stringify(value)}`)
      }
      const key = `DSH_ICODE_CLI_ARG_${i}`
      env[key] = value
      refs.push(`"%${key}%"`)
    }
    commandArgs = ['/d', '/v:off', '/s', '/c', '"' + refs.join(' ') + '"']
    verbatim = true
  }
  const result = spawnSync(command, commandArgs, {
    stdio: 'inherit', env, windowsHide: true, windowsVerbatimArguments: verbatim, timeout: 0,
  })
  if (result.error) throw result.error
  if (result.signal) throw new Error(`DSH CLI 被信号中断：${result.signal}`)
  process.exitCode = result.status ?? 1
}

export async function run(args = process.argv.slice(2)) {
  requireSupportedNode('start')
  requireSupportedPlatform('start')
  const profile = requireLaunchProfile('web')
  const info = findCliInfo()
  const cli = info.path
  console.error(`[dsh-icode] DSH CLI：形态=${info.kind}，版本=${info.version}，路径=${cli}`)
  let cliArgs
  let removing = false
  if (args[0] === '--remove-web') {
    if (!isInstalled(profile)) return console.log('当前 web 配置没有安装 dsh-icode。')
    if (!isSupportedNode()) throw new Error('诊断模式（DSH_ICODE_ALLOW_UNSUPPORTED_NODE=1）下不会修改 profile。')
    cliArgs = ['plugin', '--profile', profile, 'remove', 'dsh-icode']
    removing = true
  } else if (args[0] === '--install-web') {
    if (isInstalled(profile)) return console.log('dsh-icode 已安装到 DSH web。')
    if (!isSupportedNode()) throw new Error('诊断模式（DSH_ICODE_ALLOW_UNSUPPORTED_NODE=1）下不会修改 profile。')
    cliArgs = ['plugin', '--profile', profile, 'add', root]
  } else {
    rejectProfileOverrideArgs(args)
    const overlay = []
    if (!isInstalled(profile)) {
      const dir = join(root, '.local')
      const path = join(dir, 'dsh-icode.yml')
      const entryUrl = pathToFileURL(join(root, 'src', 'index.js')).href
      const nativeToolsUrl = pathToFileURL(join(root, 'src', 'icode-native-tools.js')).href
      mkdirSync(dir, {recursive:true})
      const patchText = readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
        .replace(/^(\s*name:\s*)dsh-icode(\r?)$/m, (_match, prefix, eol) => prefix + JSON.stringify(entryUrl) + eol)
        .replace(/^(\s*name:\s*)dsh-icode\/native-tools(\r?)$/m, (_match, prefix, eol) => prefix + JSON.stringify(nativeToolsUrl) + eol)
      writeFileSync(path, patchText)
      overlay.push('--patch', path)
    }
    cliArgs = ['web', ...overlay, ...args]
  }
  if (info.kind !== 'npm') {
    runBundled(info, cliArgs)
  } else {
    process.argv = [process.execPath, cli, ...cliArgs]
    const {runCli} = await import(pathToFileURL(cli).href)
    await runCli()
  }
  if (removing && (!process.exitCode || process.exitCode === 0) && !isInstalled(profile)) {
    cleanupStaleProfileLink(profileFile(profile))
  }
}

if (import.meta.main) {
  await run().catch(error => { console.error(error.message); process.exitCode = 1 })
}
