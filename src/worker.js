import './i18n.js'
import { spawn, execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'

const tr = globalThis.__DSH_ICODE_I18N__.t

const entry = fileURLToPath(new URL('../backend/main.py', import.meta.url))

const WORKER_PASSTHROUGH_ENV = new Set([
  'DSH_ICODE_DEBUG',
  'DSH_ICODE_ADMIN_TIMEOUT_SECONDS',
  'DSH_ICODE_MANAGE_FOREGROUND_SECONDS',
  'DSH_ICODE_DISCOVER_TIMEOUT_SECONDS',
])

const TOOL_CATALOG_METHODS = new Set([
  'session/prompt',
  'session/retry',
  'session/tools',
  'commands/execute',
  'backend/info',
  'icode/runtime',
  'workflow/start',
  'workflow/retry',
])

// Pure verdict used by Worker.call and unit tests. backend/info is the only
// handshake that may report an incompatible private iCode API; the native
// backend already keeps all mutating commands closed in that state.
export function backendCompatibilityProblem(method, reply) {
  if (method !== 'backend/info' || !reply || typeof reply !== 'object') return ''
  const compatibility = reply.compatibility
  if (!compatibility || compatibility.ok === true) return ''
  return compatibility.message || tr('k1593')
}

// The Desktop Host starts in profiles/desktop, which contains the app's
// plugin manifests, not a project. Keep new iCode work out of that directory.
export function workingDirectory() {
  if (process.env.DSH_ICODE_WORKDIR) {
    const dir = process.env.DSH_ICODE_WORKDIR
    if (!existsSync(dir)) throw new Error(tr('k1594') + dir + tr('k1595'))
    try {
      if (!statSync(dir).isDirectory()) throw new Error('not a directory')
    } catch {
      throw new Error(tr('k1596') + dir + tr('k1597'))
    }
    return dir
  }
  if (!process.versions.electron) return process.cwd()
  const dir = join(homedir(), 'Documents', 'iCode')
  mkdirSync(dir, { recursive: true })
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
    const root = execFileSync('uv', ['tool', 'dir'], { encoding: 'utf8', windowsHide: true, timeout: 3000 }).trim()
    if (existsSync(executable(root))) return executable(root)
  } catch { /* fall through to the diagnostic */ }
  throw new Error(tr('k1598'))
}

// A single, lazy, private pipe. Browser input can only make UI requests.
// Tool execution messages are accepted exclusively from this child.
export class Worker {
  constructor(tools = null, logger = console) {
    this.tools = tools ?? null
    this.logger = logger ?? console
    this.pending = new Map()
    this.streams = new Map()
    this.calls = new Map()
    this._callListeners = new Set()
  }

  onCallSuccess(fn) {
    if (typeof fn !== 'function') return () => {}
    this._callListeners.add(fn)
    return () => {
      this._callListeners.delete(fn)
    }
  }

  ensure() {
    if (this.closed) throw new Error('iCode plugin unloaded')
    if (this.child) return
    const env = { ...process.env, PYTHONUTF8: '1', PYTHONUNBUFFERED: '1' }
    for (const key of Object.keys(env)) {
      if ((key.startsWith('DSH_') && !WORKER_PASSTHROUGH_ENV.has(key)) ||
          key.startsWith('ELECTRON_') || ['PYTHONPATH', 'PYTHONHOME'].includes(key)) {
        delete env[key]
      }
    }
    const proc = spawn(pythonPath(), ['-u', '-E', '-X', 'utf8', entry], {
      windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env, cwd: workingDirectory(),
    })
    this.child = proc
    const fail = error => {
      if (this.child !== proc) return
      this.child = undefined
      if (proc.exitCode === null) {
        try { proc.kill() } catch { /* ignore already exited child */ }
      }
      const pendingItems = [...this.pending.values()]
      const streamItems = [...this.streams.values()]
      const activeCalls = [...this.calls.values()]
      this.pending.clear()
      this.streams.clear()
      this.calls.clear()
      for (const item of pendingItems) item.reject(error)
      for (const item of streamItems) {
        try { item?.fail?.(error) } catch { /* ignore failing sink during teardown */ }
      }
      for (const call of activeCalls) {
        try { call.abort() } catch { /* ignore abort errors during teardown */ }
      }
      if (!this.closed) this.logger?.warn?.(error.message)
    }
    proc.on('error', () => fail(new Error(tr('k1599'))))
    proc.stdin.on('error', () => fail(new Error(tr('k1600'))))
    proc.on('exit', code => fail(new Error(code === 78 ? tr('k1601') : tr('k1602') + code + tr('k1603'))))
    createInterface({ input: proc.stderr, crlfDelay: Infinity }).on('line', line => {
      // Never forward model configuration or raw tool output to the browser.
      if (process.env.DSH_ICODE_DEBUG === '1') this.logger?.warn?.('[iCode] ' + line.slice(0, 500))
    })
    createInterface({ input: proc.stdout, crlfDelay: Infinity }).on('line', line => {
      this._handleStdoutLine(proc, line)
    })
  }

  _handleStdoutLine(proc, line) {
    if (this.child !== proc || !line) return
    let message
    try { message = JSON.parse(line) } catch { return }
    if (!message || typeof message !== 'object') return
    const { kind, id, result, error, value } = message
    if (kind === 'reply') {
      const item = this.pending.get(id)
      if (!item) return
      this.pending.delete(id)
      if (error) item.reject(new Error(error))
      else item.resolve(result)
    } else if (kind === 'data') {
      try { this.streams.get(id)?.send?.(value) } catch (err) {
        this.logger?.warn?.('[dsh-icode] stream sink error: ' + (err?.message || String(err)))
      }
    } else if (kind === 'end') {
      const item = this.streams.get(id)
      this.streams.delete(id)
      try {
        if (error) item?.fail?.(new Error(error))
        else item?.end?.()
      } catch (err) {
        this.logger?.warn?.('[dsh-icode] stream end sink error: ' + (err?.message || String(err)))
      }
    } else if (kind === 'tool') {
      void this.execute(proc, message)
    } else if (kind === 'cancel-tool') {
      this.calls.get(id)?.abort()
    }
  }

  async execute(proc, message) {
    const { id, name, args, sessionId, cwd } = message
    if (!this.tools || typeof this.tools.execute !== 'function') {
      if (this.child === proc) {
        this.sendToolResult(id, { error: 'DSH tool bridge is unavailable', modelVisible: true })
      }
      return
    }
    const controller = new AbortController()
    this.calls.set(id, controller)
    try {
      const result = await this.tools.execute(name, args, controller.signal, { sessionId, cwd, callId: id })
      if (this.child === proc) this.write({ kind: 'tool-result', id, result })
    } catch (e) {
      if (this.child === proc) {
        this.write({
          kind: 'tool-result',
          id,
          error: e?.message || String(e),
          ...(e?.modelVisible === true ? { modelVisible: true } : {}),
        })
      }
    } finally {
      this.calls.delete(id)
    }
  }

  write(message) {
    if (!this.child?.stdin?.writable) return false
    this.child.stdin.write(JSON.stringify(message) + '\n')
    return true
  }

  sendBridgeReply(payload) {
    const { kind: _kind, ...rest } = payload && typeof payload === 'object' ? payload : {}
    return this.write({ kind: 'bridge-reply', ...rest })
  }

  sendToolResult(id, payload = {}) {
    const body = payload && typeof payload === 'object' ? payload : { result: payload }
    const { kind: _kind, id: _id, ...rest } = body
    return this.write({ kind: 'tool-result', id, ...rest })
  }

  _syncLocale(args) {
    const i18n = globalThis.__DSH_ICODE_I18N__
    const requestedLocale = args && typeof args === 'object' && typeof args.locale === 'string' ? args.locale : null
    if (requestedLocale) i18n?.setActive(requestedLocale)
    return requestedLocale || i18n?.native
  }

  async call(method, args, signal) {
    signal?.throwIfAborted()
    const locale = this._syncLocale(args)
    this.ensure()
    const wantsTools = TOOL_CATALOG_METHODS.has(method)
    const request = args?.request ?? args ?? {}
    const context = { sessionId: args?.sessionId ?? request?.sessionId ?? '', cwd: args?.cwd ?? request?.cwd ?? '' }
    let tools = wantsTools && typeof this.tools?.catalog === 'function' ? this.tools.catalog(context) : undefined
    if (tools && typeof tools.then === 'function') tools = await tools
    signal?.throwIfAborted()
    // Re-check worker liveness after awaiting async catalog resolution so a
    // crash during tools.catalog() fails fast instead of hanging pending.promise.
    this.ensure()
    const toolStatus = wantsTools ? this.tools?.status?.() : undefined
    if (toolStatus?.problem) this.logger?.warn?.('[dsh-icode] ' + toolStatus.summary)
    if (tools && process.env.DSH_ICODE_DEBUG === '1') this.logger?.info?.('iCode tools: ' + tools.map(t => t.name).join(', '))
    const id = randomUUID()
    const pending = Promise.withResolvers()
    this.pending.set(id, pending)
    // A closed HTTP response no longer needs its reply. Let the native
    // operation settle, particularly writes that must not be interrupted.
    const abort = () => {
      if (this.pending.delete(id)) pending.reject(signal.reason)
    }
    signal?.addEventListener('abort', abort, { once: true })
    try {
      if (!this.write({ kind: 'call', method, args, id, tools, toolStatus, ...(locale ? { locale } : {}) })) {
        throw new Error(tr('k1600'))
      }
    } catch (error) {
      this.pending.delete(id)
      pending.reject(error)
    }
    return pending.promise.finally(() => signal?.removeEventListener('abort', abort)).then(reply => {
      const problem = backendCompatibilityProblem(method, reply)
      if (problem) throw new Error(problem)
      for (const fn of [...this._callListeners]) {
        try {
          fn(method, args, reply)
        } catch {
          /* ignore call listener errors */
        }
      }
      return reply
    })
  }

  open(method, args, sinks) {
    const locale = this._syncLocale(args)
    this.ensure()
    const id = randomUUID()
    this.streams.set(id, sinks)
    if (!this.write({ kind: 'open', method, args: args ?? {}, id, ...(locale ? { locale } : {}) })) {
      this.streams.delete(id)
      throw new Error(tr('k1600'))
    }
    return () => {
      if (this.streams.delete(id)) this.write({ kind: 'close', id })
    }
  }

  async _stopChild(timeoutMs) {
    for (const call of [...this.calls.values()]) {
      try { call.abort() } catch { /* ignore abort errors during shutdown */ }
    }
    const proc = this.child
    if (!proc) return
    if (proc.exitCode !== undefined && proc.exitCode !== null) {
      if (this.child === proc) this.child = undefined
      return
    }
    let onDone
    const done = new Promise(resolve => {
      let settled = false
      onDone = () => {
        if (settled) return
        settled = true
        proc.off?.('close', onDone)
        proc.off?.('error', onDone)
        resolve()
      }
      proc.once?.('close', onDone)
      proc.once?.('error', onDone)
    })
    try { proc.stdin?.end?.() } catch { /* ignore closed pipe */ }
    const timer = setTimeout(() => {
      try { proc.kill?.() } catch { onDone?.() }
    }, timeoutMs)
    timer.unref?.()
    try { await done } finally {
      clearTimeout(timer)
      proc.off?.('close', onDone)
      proc.off?.('error', onDone)
    }
  }

  async restart() {
    if (this.closed) throw new Error('iCode plugin unloaded')
    await this._stopChild(5000)
    this.ensure()
  }

  async close() {
    this.closed = true
    await this._stopChild(7000)
  }
}
