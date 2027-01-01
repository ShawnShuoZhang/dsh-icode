import { spawn, execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'

const entry = fileURLToPath(new URL('../backend/main.py', import.meta.url))

// Pure verdict used by Worker.call and unit tests.  backend/info is the only
// handshake that may report an incompatible private iCode API; the native
// backend already keeps all mutating commands closed in that state.
export function backendCompatibilityProblem(method, reply) {
  if (method !== 'backend/info' || !reply || typeof reply !== 'object') return ''
  const compatibility = reply.compatibility
  if (!compatibility || compatibility.ok === true) return ''
  return compatibility.message || '当前 iCode 的私有 API 契约不满足，已停用 iCode 后端。'
}

// The Desktop Host starts in profiles/desktop, which contains the app's
// plugin manifests, not a project. Keep new iCode work out of that directory.
export function workingDirectory() {
  if (process.env.DSH_ICODE_WORKDIR) {
    const dir = process.env.DSH_ICODE_WORKDIR
    if (!existsSync(dir)) throw new Error('DSH_ICODE_WORKDIR 指向的目录不存在：' + dir + '。请先创建它，或把 DSH_ICODE_WORKDIR 设为已有目录；启动器不会静默创建该路径。')
    try {
      if (!statSync(dir).isDirectory()) throw new Error('not a directory')
    } catch {
      throw new Error('DSH_ICODE_WORKDIR 不是可用的目录：' + dir + '。请修正该环境变量。')
    }
    return dir
  }
  if (!process.versions.electron) return process.cwd()
  const dir = join(homedir(),'Documents','iCode')
  mkdirSync(dir,{recursive:true})
  return dir
}

export function pythonPath() {
  if (process.env.DSH_ICODE_PYTHON) return process.env.DSH_ICODE_PYTHON
  const roots = [
    process.env.UV_TOOL_DIR,
    process.env.APPDATA && join(process.env.APPDATA, 'uv', 'tools'),
    join(homedir(), '.local', 'share', 'uv', 'tools'),
  ].filter(Boolean)
  const executable = root => join(root, 'icode-tui', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
  for (const root of roots) if (existsSync(executable(root))) return executable(root)
  try {
    const root = execFileSync('uv', ['tool', 'dir'], {encoding:'utf8', windowsHide:true, timeout:3000}).trim()
    if (existsSync(executable(root))) return executable(root)
  } catch { /* fall through to the diagnostic */ }
  throw new Error('找不到 iCode Python 环境。请安装 iCode 或指定 DSH_ICODE_PYTHON。')
}

// A single, lazy, private pipe. Browser input can only make UI requests.
// Tool execution messages are accepted exclusively from this child.
export class Worker {
  constructor(tools, logger) {
    this.tools = tools
    this.logger = logger
    this.pending = new Map()
    this.streams = new Map()
    this.calls = new Map()
  }

  ensure() {
    if (this.closed) throw new Error('iCode plugin unloaded')
    if (this.child) return
    const env = { ...process.env, PYTHONUTF8:'1', PYTHONUNBUFFERED:'1' }
    for (const key of Object.keys(env)) {
      if ((key.startsWith('DSH_') && key !== 'DSH_ICODE_DEBUG') ||
          key.startsWith('ELECTRON_') || ['PYTHONPATH','PYTHONHOME'].includes(key))
        delete env[key]
    }
    const proc = spawn(pythonPath(), ['-u', '-E', '-X', 'utf8', entry], {
      windowsHide:true, stdio:['pipe','pipe','pipe'], env, cwd:workingDirectory(),
    })
    this.child = proc
    const fail = error => {
      if (this.child !== proc) return
      this.child = undefined
      if (proc.exitCode === null) proc.kill()
      for (const item of this.pending.values()) item.reject(error)
      for (const item of this.streams.values()) item.fail(error)
      for (const call of this.calls.values()) call.abort()
      this.pending.clear()
      this.calls.clear()
      this.streams.clear()
      if (!this.closed) this.logger.warn(error.message)
    }
    proc.on('error', () => fail(new Error('无法启动 iCode，请检查 DSH_ICODE_PYTHON。')))
    proc.stdin.on('error', () => fail(new Error('iCode 通信中断，请重新发送消息重试，或切换回 DSH 标签继续使用')))
    proc.on('exit', code => fail(new Error(code===78?'iCode 无法按要求启用文件沙箱，已拒绝启动。请检查本机 iCode 沙箱设置。':
      'iCode 后端已退出 (' + code + ')，请重新发送消息重试，或切换回 DSH 标签继续使用')))
    createInterface({ input: proc.stderr }).on('line', line => {
      // Never forward model configuration or raw tool output to the browser.
      if (process.env.DSH_ICODE_DEBUG === '1') this.logger.warn('[iCode] ' + line.slice(0, 500))
    })
    createInterface({ input: proc.stdout }).on('line', line => {
      if (this.child !== proc) return
      let message
      try { message = JSON.parse(line) } catch { return }
      const { kind, id, result, error, value } = message
      if (kind === 'reply') {
        const item = this.pending.get(id)
        if (!item) return
        this.pending.delete(id)
        if (error) item.reject(new Error(error))
        else item.resolve(result)
      }
      if (kind === 'data') this.streams.get(id)?.send(value)
      if (kind === 'end') {
        const item = this.streams.get(id)
        this.streams.delete(id)
        if (error) item?.fail(new Error(error))
        else item?.end()
      }
      if (kind === 'tool') void this.execute(proc, message)
      if (kind === 'cancel-tool') this.calls.get(id)?.abort()
    })
  }

  async execute(proc, message) {
    const {id, name, args} = message
    const controller = new AbortController()
    this.calls.set(id, controller)
    try {
      const result = await this.tools.execute(name, args, controller.signal)
      if (this.child === proc) this.write({kind:'tool-result', id, result})
    } catch (e) {
      if (this.child === proc) this.write({kind:'tool-result', id, error:e.message})
    } finally {
      this.calls.delete(id)
    }
  }

  write(message) {
    if (this.child?.stdin.writable) this.child.stdin.write(JSON.stringify(message) + '\n')
  }

  call(method, args, signal) {
    signal?.throwIfAborted()
    this.ensure()
    const wantsTools = ['session/prompt', 'session/retry', 'session/tools', 'commands/execute', 'backend/info',
      'icode/runtime', 'workflow/start', 'workflow/retry'].includes(method)
    const tools = wantsTools ? this.tools.catalog() : undefined
    const toolStatus = wantsTools ? this.tools.status?.() : undefined
    if (toolStatus?.problem) this.logger?.warn?.('[dsh-icode] ' + toolStatus.summary)
    if (tools && process.env.DSH_ICODE_DEBUG === '1') this.logger.info('iCode tools: ' + tools.map(t => t.name).join(', '))
    const id = randomUUID()
    const pending = Promise.withResolvers()
    this.pending.set(id, pending)
    // A closed HTTP response no longer needs its reply. Let the native
    // operation settle, particularly writes that must not be interrupted.
    const abort = () => {
      if (this.pending.delete(id)) pending.reject(signal.reason)
    }
    signal?.addEventListener('abort', abort, {once:true})
    try { this.write({kind:'call', method, args, id, tools, toolStatus}) }
    catch (error) { this.pending.delete(id); pending.reject(error) }
    return pending.promise.finally(() => signal?.removeEventListener('abort', abort)).then(reply => {
      const problem = backendCompatibilityProblem(method, reply)
      if (problem) throw new Error(problem)
      return reply
    })
  }

  open(method, args, sinks) {
    this.ensure()
    const id = randomUUID()
    this.streams.set(id, sinks)
    this.write({kind:'open', method, args, id})
    return () => {
      if (this.streams.delete(id)) this.write({kind:'close', id})
    }
  }

  async close() {
    this.closed = true
    for (const call of this.calls.values()) call.abort()
    const proc = this.child
    if (!proc) return
    const done = new Promise(resolve => proc.once('close', resolve))
    proc.stdin.end()
    const timer = setTimeout(() => proc.kill(), 7000)
    try { await done } finally { clearTimeout(timer) }
  }
}
