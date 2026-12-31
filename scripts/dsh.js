import {existsSync, readFileSync, readdirSync, realpathSync} from 'node:fs'
import {createRequire} from 'node:module'
import {homedir} from 'node:os'
import {join, resolve} from 'node:path'

export const testedVersion = '0.4.0-rc.1'
export const root = resolve(import.meta.dirname, '..')
const entry = '@deepseek-ai/dsh/lib/bin.js'

export function findCli() {
  if (process.env.DSH_CLI) return realpathSync.native(process.env.DSH_CLI)
  try {
    return createRequire(import.meta.url).resolve(entry)
  } catch (e) {
    if (e.code !== 'MODULE_NOT_FOUND') throw e
  }
  const {APPDATA, LOCALAPPDATA, npm_config_cache, npm_config_prefix} = process.env
  for (const prefix of [npm_config_prefix, APPDATA && join(APPDATA, 'npm'), resolve(process.execPath, '../../lib')]) {
    if (!prefix) continue
    const cli = join(prefix, 'node_modules', entry)
    if (existsSync(cli)) return realpathSync.native(cli)
  }
  // A previous "npx @deepseek-ai/dsh" installation also works offline.
  const cache = npm_config_cache || (LOCALAPPDATA ? join(LOCALAPPDATA, 'npm-cache') : join(homedir(), '.npm'))
  const npx = join(cache, '_npx')
  for (const dir of existsSync(npx) ? readdirSync(npx) : []) {
    const modules = join(npx, dir, 'node_modules')
    const manifest = join(modules, '@deepseek-ai/dsh/package.json')
    const cli = join(modules, entry)
    if (!existsSync(cli) || !existsSync(manifest)) continue
    const pkg = JSON.parse(readFileSync(manifest, 'utf8'))
    if (pkg.name === '@deepseek-ai/dsh' && pkg.version === testedVersion) return realpathSync.native(cli)
  }
  throw new Error('未找到 DSH。请设置 DSH_CLI 为 dsh/lib/bin.js 的路径，或安装 @deepseek-ai/dsh@' + testedVersion)
}

export function profileFile(name) {
  const dir = process.env.DSH_HOME?.trim() || '~/.dsh'
  const home = dir === '~' ? homedir() : /^~[\\/]/.test(dir) ? join(homedir(),dir.slice(2)) : resolve(dir)
  return join(home,'profiles',name,'package.json')
}

export function isInstalled(name='web') {
  const path = profileFile(name)
  return existsSync(path) && !!JSON.parse(readFileSync(path, 'utf8')).dsh?.profile?.bundles?.includes('dsh-icode')
}
