import {mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {findCliInfo, isInstalled, requireLaunchProfile, root} from './dsh.js'
import {requireSupportedNode,requireSupportedPlatform} from './runtime.js'

function runBundled(info, args) {
  const env = {...process.env}
  let command = info.path, commandArgs = args, verbatim = false
  if (process.platform === 'win32') {
    // Keep the CLI path in the environment so spaces, &, % and ! stay inert;
    // cmd expands the quoted variable once. The wrapper is a .cmd file.
    const quote = value => '"' + String(value).replaceAll('"','""') + '"'
    command = env.ComSpec || 'cmd.exe'
    env.DSH_ICODE_CLI_EXEC = info.path
    commandArgs = ['/d','/v:off','/s','/c','""%DSH_ICODE_CLI_EXEC%" '+args.map(quote).join(' ')+'"']
    verbatim = true
  }
  const result = spawnSync(command, commandArgs, {
    stdio: 'inherit', env, windowsHide: true, windowsVerbatimArguments: verbatim, timeout: 0,
  })
  if (result.error) throw result.error
  if (result.signal) throw new Error(`DSH CLI 被信号中断：${result.signal}`)
  process.exitCode = result.status ?? 1
}

async function run() {
  requireSupportedNode('start')
  requireSupportedPlatform('start')
  const profile = requireLaunchProfile('web')
  const info = findCliInfo()
  const cli = info.path
  console.error(`[dsh-icode] DSH CLI：形态=${info.kind}，版本=${info.version}，路径=${cli}`)
  const args = process.argv.slice(2)
  let cliArgs
  if (args[0] === '--remove-web') {
    if (!isInstalled(profile)) return console.log('当前 web 配置没有安装 dsh-icode。')
    cliArgs = ['plugin', '--profile', profile, 'remove', 'dsh-icode']
  } else if (args[0] === '--install-web') {
    if (isInstalled(profile)) return console.log('dsh-icode 已安装到 DSH web。')
    cliArgs = ['plugin', '--profile', profile, 'add', root]
  } else {
    const overlay = []
    if (!isInstalled(profile)) {
      const dir = join(root, '.local')
      const path = join(dir, 'dsh-icode.yml')
      const entryUrl = pathToFileURL(join(root, 'src', 'index.js')).href
      const nativeToolsUrl = pathToFileURL(join(root, 'src', 'icode-native-tools.js')).href
      mkdirSync(dir, {recursive:true})
      const patchText = readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
        .replace(/^(\s*name:\s*)dsh-icode$/m, '$1' + JSON.stringify(entryUrl))
        .replace(/^(\s*name:\s*)dsh-icode\/native-tools$/m, '$1' + JSON.stringify(nativeToolsUrl))
      writeFileSync(path, patchText)
      overlay.push('--patch', path)
    }
    cliArgs = ['web', ...overlay, ...args]
  }
  if (info.kind !== 'npm') return runBundled(info, cliArgs)
  process.argv = [process.execPath, cli, ...cliArgs]
  const {runCli} = await import(pathToFileURL(cli).href)
  await runCli()
}

await run().catch(error => { console.error(error.message); process.exitCode = 1 })
