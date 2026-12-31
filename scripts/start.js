import {existsSync, mkdirSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {findCli, isInstalled, root} from './dsh.js'

async function run() {
  const cli = findCli()
  const args = process.argv.slice(2)
  if (args[0] === '--remove-web') {
    if (!isInstalled()) return console.log('当前 web 配置没有安装 dsh-icode。')
    process.argv = [process.execPath, cli, 'plugin', '--profile', 'web', 'remove', 'dsh-icode']
  } else if (args[0] === '--install-web') {
    if (isInstalled()) return console.log('dsh-icode 已安装到 DSH web。')
    process.argv = [process.execPath, cli, 'plugin', '--profile', 'web', 'add', root]
  } else {
    const overlay = []
    if (!isInstalled()) {
      const dir = join(root, '.local')
      const path = join(dir, 'dsh-icode.yml')
      const url = pathToFileURL(join(root, 'src', 'index.js')).href
      mkdirSync(dir, {recursive:true})
      writeFileSync(path, '- insert:\n    - id: dsh-icode\n      name: ' + JSON.stringify(url) + '\n')
      overlay.push('--patch', path)
    }
    if (!existsSync(join(root, 'node_modules', 'ws', 'package.json'))) {
      // A bundled installation can also resolve ws from its parent.
      try { import.meta.resolve('ws') } catch { throw new Error('请在插件目录执行 npm ci。') }
    }
    process.argv = [process.execPath, cli, 'web', ...overlay, ...args]
  }
  const {runCli} = await import(pathToFileURL(cli).href)
  await runCli()
}

await run().catch(error => { console.error(error.message); process.exitCode = 1 })
