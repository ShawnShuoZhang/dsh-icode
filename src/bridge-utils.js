// Shared primitives for the native DSH 0.4 <-> iCode bridge (turn bridge,
// LLM adapter, native tool mirrors, and slash commands).

const bridgesByAgent = new WeakMap()
const bridgesBySessionId = new Map()

/**
 * Scoped registry mapping active DSH Agents / sessionIds to their owning
 * IcodeTurnBridge instance without clobbering a process-global singleton.
 */
export const BridgeRegistry = {
  register(agent, bridge) {
    if (!agent || !bridge) return
    if (typeof agent === 'object') bridgesByAgent.set(agent, bridge)
    const id = typeof agent === 'string' ? agent : agent.id
    if (typeof id === 'string' && id) bridgesBySessionId.set(id, bridge)
  },

  unregister(agent, bridge) {
    if (!agent) return
    if (typeof agent === 'object' && bridgesByAgent.get(agent) === bridge) {
      bridgesByAgent.delete(agent)
    }
    const id = typeof agent === 'string' ? agent : agent.id
    if (typeof id === 'string' && id && bridgesBySessionId.get(id) === bridge) {
      bridgesBySessionId.delete(id)
    }
  },

  resolve(ctx, agent, sessionId) {
    const fromCtx = safeCall(() => ctx?.get?.('icodeTurnBridge'))
    if (fromCtx && typeof fromCtx.awaitNativeTool === 'function') return fromCtx
    if (agent && typeof agent === 'object') {
      const fromAgent = bridgesByAgent.get(agent)
      if (fromAgent) return fromAgent
    }
    const id = sessionId || (typeof agent === 'object' ? agent?.id : undefined)
    if (typeof id === 'string' && id) {
      const fromId = bridgesBySessionId.get(id)
      if (fromId) return fromId
    }
    return null
  },
}

/** Single-consumer async FIFO queue supporting push, unshift, timeout and AbortSignal. */
export class AsyncEventQueue {
  constructor() {
    this.items = []
    this.waiters = []
    this.closed = false
  }

  push(value) {
    if (this.closed) return
    if (this.waiters.length > 0) {
      this.waiters.shift().settle({ kind: 'item', value })
      return
    }
    this.items.push(value)
  }

  unshift(value) {
    if (this.closed) return
    if (this.waiters.length > 0) {
      this.waiters.shift().settle({ kind: 'item', value })
      return
    }
    this.items.unshift(value)
  }

  close() {
    if (this.closed) return
    this.closed = true
    while (this.waiters.length > 0) {
      this.waiters.shift().settle({ kind: 'closed' })
    }
  }

  next(signal) {
    return this._wait(null, signal)
  }

  nextWithTimeout(timeoutMs, signal) {
    if (signal?.aborted) return Promise.resolve({ kind: 'aborted' })
    if (this.items.length > 0) return Promise.resolve({ kind: 'item', value: this.items.shift() })
    if (this.closed) return Promise.resolve({ kind: 'closed' })
    if (timeoutMs <= 0) return Promise.resolve({ kind: 'timeout' })
    return this._wait(timeoutMs, signal)
  }

  _wait(timeoutMs, signal) {
    if (signal?.aborted) return Promise.resolve({ kind: 'aborted' })
    if (this.items.length > 0) return Promise.resolve({ kind: 'item', value: this.items.shift() })
    if (this.closed) return Promise.resolve({ kind: 'closed' })
    return new Promise(resolve => {
      let timer = null
      const waiter = {
        settled: false,
        settle(result) {
          if (this.settled) return
          this.settled = true
          if (timer !== null) {
            clearTimeout(timer)
            timer = null
          }
          signal?.removeEventListener('abort', onAbort)
          resolve(result)
        },
      }
      const remove = () => {
        const index = this.waiters.indexOf(waiter)
        if (index >= 0) this.waiters.splice(index, 1)
      }
      const onAbort = () => {
        remove()
        waiter.settle({ kind: 'aborted' })
      }
      if (timeoutMs !== null) {
        timer = setTimeout(() => {
          remove()
          waiter.settle({ kind: 'timeout' })
        }, timeoutMs)
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      this.waiters.push(waiter)
    })
  }
}

export function safeCall(fn) {
  try { return fn() } catch { return undefined }
}

export function nonNegativeInt(value) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return undefined
  return Object.is(value, -0) ? 0 : value
}

export function positiveInt(value) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) return undefined
  return value
}

export function normalizeUsage(raw) {
  if (!raw || typeof raw !== 'object') return null
  const source = raw.usage && typeof raw.usage === 'object' ? raw.usage : raw
  const inputTokens = nonNegativeInt(source.inputTokens ?? source.input_tokens) ?? 0
  const outputTokens = nonNegativeInt(source.outputTokens ?? source.output_tokens) ?? 0
  const totalTokens = nonNegativeInt(source.totalTokens ?? source.total_tokens)
  const cacheReadTokens = nonNegativeInt(source.cacheReadTokens ?? source.cache_read_tokens)
  const cacheWriteTokens = nonNegativeInt(source.cacheWriteTokens ?? source.cache_write_tokens)
  const reasoningTokens = nonNegativeInt(source.reasoningTokens ?? source.reasoning_tokens)
  return {
    inputTokens,
    outputTokens,
    ...(cacheReadTokens !== undefined ? { cacheReadTokens } : {}),
    ...(cacheWriteTokens !== undefined ? { cacheWriteTokens } : {}),
    ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
  }
}

export function parseMaybeJsonArgs(raw) {
  if (raw === undefined || raw === null) return {}
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw)
      return parsed && typeof parsed === 'object' ? parsed : { value: parsed }
    } catch {
      return {}
    }
  }
  return raw
}

/**
 * Format a failed DSH ToolResult into a concise, model-visible error string
 * while avoiding duplicate exact code suffixes (e.g. "E_FAIL (E_FAIL)").
 */
export function formatToolError(result) {
  const text = Array.isArray(result?.content)
    ? result.content.filter(part => part?.type === 'text' && typeof part.text === 'string').map(part => part.text).join('\n')
    : ''
  const errorInfo = result?.error?.info
  const detail = errorInfo?.reason || result?.error?.message || errorInfo?.message || errorInfo?.code || ''
  const base = text || detail || 'DSH tool failed'
  const supplementary = text && detail && detail !== text && !text.includes(detail) ? detail : ''
  const combined = supplementary ? `${base} · ${supplementary}` : base
  const code = typeof errorInfo?.code === 'string' && errorInfo.code
    && !combined.includes(errorInfo.code)
    ? errorInfo.code
    : ''
  return code ? `${combined} (${code})` : combined
}

/**
 * Sanitize an arbitrary value into lossless JSON accepted by DSH's
 * `snapshotJsonValue` (no undefined, NaN, Infinity, -0, functions, symbols,
 * class prototypes, or cycles).
 */
export function sanitizeJson(value, seen = new WeakSet()) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null
    return Object.is(value, -0) ? 0 : value
  }
  if (typeof value === 'bigint') return value.toString()
  if (typeof value !== 'object') return null
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : null
  if (seen.has(value)) return null
  seen.add(value)
  try {
    if (Array.isArray(value)) {
      const out = []
      for (let i = 0; i < value.length; i++) {
        out.push(sanitizeJson(value[i], seen))
      }
      return out
    }
    const out = {}
    for (const key of Object.keys(value)) {
      const member = value[key]
      if (member === undefined || typeof member === 'function' || typeof member === 'symbol') continue
      out[key] = sanitizeJson(member, seen)
    }
    return out
  } finally {
    seen.delete(value)
  }
}

export function abortedFinish(message = 'Cancelled') {
  return {
    type: 'finish',
    reason: { kind: 'aborted', failure: { code: 'ABORTED', message } },
  }
}

export function errorFinish(message, code = 'ICODE') {
  return {
    type: 'finish',
    reason: { kind: 'error', failure: { code: code || 'ICODE', message: message || 'iCode failed' } },
  }
}

export function sessionPresetOf(ctx, agent) {
  if (!agent) return null
  const presets = safeCall(() => ctx?.get?.('agentPresets'))
  return (
    safeCall(() => presets?.composedPreset?.(agent.ctx)) ??
    safeCall(() => presets?.presetForSession?.(agent.session)) ??
    agent.session?.header?.agentPreset ??
    null
  )
}

export function isIcodePresetAgent(ctx, agent) {
  return sessionPresetOf(ctx, agent) === 'icode'
}

export function isIcodeSessionAgent(ctx, agent) {
  if (!agent) return false
  if (isIcodePresetAgent(ctx, agent)) return true
  if (safeCall(() => agent.model?.current?.()?.provider) === 'icode') return true
  if (safeCall(() => agent.session?.requestHeader?.()?.config?.provider) === 'icode') return true
  return false
}

export function sessionCwdOf(ctx, turnBridge, agent, sessionId) {
  const wd = safeCall(() => ctx?.get?.('workingDirectory'))
  const wdCwd = agent?.session
    ? (safeCall(() => wd?.get?.(agent.session)) || safeCall(() => wd?.cwdOf?.(agent.session)) || '')
    : ''
  return (
    wdCwd ||
    agent?.session?.header?.cwd ||
    (sessionId ? turnBridge?.getSessionMeta?.(sessionId)?.cwd : '') ||
    ''
  )
}

export function extractMessageText(message) {
  if (typeof message === 'string') return message.trim()
  if (!message || typeof message !== 'object') return ''
  if (typeof message.content === 'string') return message.content.trim()
  if (Array.isArray(message.content)) {
    const parts = []
    for (const block of message.content) {
      if (typeof block === 'string' && block.length > 0) parts.push(block)
      else if (block?.type === 'text' && typeof block.text === 'string' && block.text.length > 0) parts.push(block.text)
    }
    return parts.join('\n\n').trim()
  }
  if (message.type === 'text' && typeof message.text === 'string') return message.text.trim()
  return ''
}

function pushUniqueTexts(out, seen, raw) {
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed)
      out.push(trimmed)
    }
    return
  }
  if (Array.isArray(raw)) {
    for (const item of raw) pushUniqueTexts(out, seen, item)
    return
  }
  if (raw && typeof raw === 'object') {
    const text = extractMessageText(raw)
    if (text && !seen.has(text)) {
      seen.add(text)
      out.push(text)
    }
  }
}

/**
 * Collect static and initial dynamic DSH instructions (systemPrompt, system,
 * role === 'system' messages, and non-tool-registry role === 'developer'
 * messages) deduplicated in encounter order for iCode's DshProvider.
 */
export function extractDshInstructions(options) {
  const out = []
  const seen = new Set()
  pushUniqueTexts(out, seen, options?.systemPrompt)
  pushUniqueTexts(out, seen, options?.system)
  for (const msg of Array.isArray(options?.messages) ? options.messages : []) {
    if (!msg || typeof msg !== 'object') continue
    if (msg.role === 'system' || (msg.role === 'developer' && msg.source?.kind !== 'tool-registry')) {
      pushUniqueTexts(out, seen, msg)
    }
  }
  return out
}

/**
 * Classify a DSH `role === 'user'` message into:
 * - `'human'`: genuine user input (or slash command prompt)
 * - `'context'`: synthetic DSH plugin/runtime/skill reminder context
 * - `'ignore'`: internal control notices (model-change, approval, retry) or non-user roles
 */
export function classifyUserMessage(msg) {
  if (!msg || typeof msg !== 'object' || msg.role !== 'user') return 'ignore'
  const text = extractMessageText(msg)
  const kind = typeof msg.source?.kind === 'string' ? msg.source.kind : ''
  if (
    kind === 'user-approval'
    || kind === 'model-selection'
    || kind === 'model-change'
    || kind === 'retry'
    || text.startsWith('[model changed:')
  ) {
    return 'ignore'
  }
  if (
    kind === 'runtime-context'
    || text.startsWith('<system-reminder>')
    || (kind !== '' && kind !== 'user' && kind !== 'command')
  ) {
    return 'context'
  }
  return 'human'
}

/**
 * Collect trailing synthetic context user injections (e.g. runtime-context,
 * skill-catalog, agent-instructions, and `<system-reminder>` blocks) after the
 * latest assistant turn in DSH's message list, falling back to the most recent
 * context block.
 */
export function extractLatestRuntimeContext(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return ''
  let lastAssistantIdx = -1
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === 'assistant') {
      lastAssistantIdx = i
      break
    }
  }
  const out = []
  const seen = new Set()
  for (let i = lastAssistantIdx + 1; i < messages.length; i++) {
    const msg = messages[i]
    if (classifyUserMessage(msg) === 'context') {
      pushUniqueTexts(out, seen, msg)
    }
  }
  if (out.length > 0) return out.join('\n\n')
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]
    if (classifyUserMessage(msg) === 'context') {
      const text = extractMessageText(msg)
      if (text) return text
    }
  }
  return ''
}

/**
 * Extract newly appended step-level context updates (developer, system, or
 * synthetic user-role context messages, excluding internal tool-registry
 * notices) starting from `startIndex` so mid-turn DSH plugin updates can be
 * steered into iCode.
 */
export function extractStepContextUpdates(messages, startIndex = 0) {
  if (!Array.isArray(messages) || startIndex >= messages.length) return ''
  const out = []
  const seen = new Set()
  for (let i = Math.max(0, startIndex); i < messages.length; i++) {
    const msg = messages[i]
    if (!msg || typeof msg !== 'object') continue
    const isDeveloper = msg.role === 'developer' && msg.source?.kind !== 'tool-registry'
    const isSystem = msg.role === 'system'
    const isRuntime = classifyUserMessage(msg) === 'context'
    if (isDeveloper || isSystem || isRuntime) {
      pushUniqueTexts(out, seen, msg)
    }
  }
  return out.join('\n\n')
}
