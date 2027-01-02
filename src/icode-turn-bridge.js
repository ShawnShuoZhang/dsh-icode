// Coroutine turn bridge between DSH 0.4's ReactLoopAgent and iCode's Python NativeBridge.
//
// Intercepts `llm/stream` exclusively for Agents composed under the `icode` preset
// (skipping auxiliary calls with `options.purpose !== undefined`), drives iCode's
// multi-step tool loop across DSH steps, mirrors native iCode tool calls through
// `icode-native-tools.js`, executes DSH plugin tools via DSH's own pipeline, and
// relays approval / user-question prompts through DSH's native services.

import './i18n.js'
import { createHash, randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import {
  FALLBACK_NATIVE_TOOL,
  NATIVE_TOOL_NAMES,
  STANDARD_CODER_TOOLS,
  mapNativeToolCall,
  registerNativeToolsOn,
} from './icode-native-tools.js'
import { workingDirectory } from './worker.js'

const tr = (key, params) => globalThis.__DSH_ICODE_I18N__?.t?.(key, params) ?? key

const COALESCE_WINDOW_MS = 15
const MAX_TOOL_ATTACHMENT_BYTES = 16 * 1024 * 1024
const MAX_HANDOFF_CHARS = 28000
const RECENT_HANDOFF_TURNS = 6
const MAX_RECENT_MSG_CHARS = 4000
const MAX_COMPACT_MSG_CHARS = 400
const MAX_TOOL_ARGS_CHARS = 240
const MAX_TOOL_RESULT_CHARS = 800
const FILE_PATH_ARG_KEYS = ['file_path', 'path', 'filePath', 'target', 'old_path', 'new_path', 'oldPath', 'newPath', 'filename']
const PRIORITY_ARG_KEYS = ['file_path', 'path', 'filePath', 'command', 'cmd', 'pattern', 'query', 'regex', 'url', 'target', 'description']

class AsyncEventQueue {
  constructor() {
    this.items = []
    this.waiters = []
    this.closed = false
  }

  push(value) {
    if (this.closed) return
    if (this.waiters.length > 0) {
      const waiter = this.waiters.shift()
      waiter.settle({ kind: 'item', value })
      return
    }
    this.items.push(value)
  }

  unshift(value) {
    if (this.closed) return
    if (this.waiters.length > 0) {
      const waiter = this.waiters.shift()
      waiter.settle({ kind: 'item', value })
      return
    }
    this.items.unshift(value)
  }

  close() {
    if (this.closed) return
    this.closed = true
    while (this.waiters.length > 0) {
      const waiter = this.waiters.shift()
      waiter.settle({ kind: 'closed' })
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

function safeCall(fn) {
  try { return fn() } catch { return undefined }
}

function nonNegativeInt(value) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return undefined
  return Object.is(value, -0) ? 0 : value
}

function normalizeUsage(raw) {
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

function parseMaybeJsonArgs(raw) {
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

function formatToolError(result) {
  const text = Array.isArray(result?.content)
    ? result.content.filter(part => part?.type === 'text' && typeof part.text === 'string').map(part => part.text).join('\n')
    : ''
  const errorInfo = result?.error?.info
  const detail = errorInfo?.reason || result?.error?.message || errorInfo?.message || errorInfo?.code || ''
  const base = text || detail || 'DSH tool failed'
  const supplementary = text && detail && detail !== text && !text.includes(detail) ? detail : ''
  const combined = supplementary ? `${base} · ${supplementary}` : base
  const code = typeof errorInfo?.code === 'string' && errorInfo.code && !combined.includes(errorInfo.code)
    ? errorInfo.code
    : ''
  return code ? `${combined} (${code})` : combined
}

function isToolEvent(event) {
  return event?.type === 'dsh-tool-call' || event?.type === 'native-tool-start'
}

function normalizeEngine(value) {
  if (typeof value !== 'string') return null
  const lower = value.trim().toLowerCase()
  if (lower === 'icode') return 'icode'
  if (lower === 'dsh' || lower === 'standard') return 'dsh'
  return null
}

function normalizeApprovalMode(value) {
  if (typeof value !== 'string') return null
  const cleaned = value.trim().toLowerCase().replace(/^icode-/, '')
  if (cleaned === 'bypass' || cleaned === 'danger-full-access') return 'bypass'
  if (cleaned === 'auto') return 'auto'
  if (cleaned === 'manual' || cleaned === 'workspace-write' || cleaned === 'read-only') return 'manual'
  return null
}

function truncateText(text, max) {
  const str = String(text ?? '')
  if (str.length <= max) return str
  if (max <= 1) return str.slice(0, max)
  return str.slice(0, max - 1) + '…'
}

function extractPlainMessageText(message) {
  if (!message) return ''
  if (typeof message === 'string') return message.trim()
  if (typeof message !== 'object') return ''
  const content = message.content
  if (typeof content === 'string') return content.trim()
  if (Array.isArray(content)) {
    const parts = []
    for (const block of content) {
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
    const text = extractPlainMessageText(raw)
    if (text && !seen.has(text)) {
      seen.add(text)
      out.push(text)
    }
  }
}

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
    if (msg?.role === 'user' && msg.source?.kind === 'runtime-context') {
      pushUniqueTexts(out, seen, msg)
    }
  }
  if (out.length > 0) return out.join('\n\n')
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]
    if (msg?.role === 'user' && msg.source?.kind === 'runtime-context') {
      const text = extractPlainMessageText(msg)
      if (text) return text
    }
  }
  return ''
}

export function extractStepContextUpdates(messages, startIndex = 0) {
  if (!Array.isArray(messages) || startIndex >= messages.length) return ''
  const out = []
  const seen = new Set()
  for (let i = Math.max(0, startIndex); i < messages.length; i++) {
    const msg = messages[i]
    if (!msg || typeof msg !== 'object') continue
    const isDeveloper = msg.role === 'developer' && msg.source?.kind !== 'tool-registry'
    const isSystem = msg.role === 'system'
    const isRuntime = msg.role === 'user' && msg.source?.kind === 'runtime-context'
    if (isDeveloper || isSystem || isRuntime) {
      pushUniqueTexts(out, seen, msg)
    }
  }
  return out.join('\n\n')
}

function isConversationalMessage(msg) {
  if (!msg || typeof msg !== 'object') return false
  if (msg.role !== 'user' && msg.role !== 'assistant' && msg.role !== 'tool') return false
  const sourceKind = msg.source?.kind
  if (sourceKind === 'runtime-context') return false
  if (msg.role === 'user' && sourceKind && sourceKind !== 'user' && sourceKind !== 'command') return false
  return true
}

function collectFilesFromArgs(args, fileSet) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return
  for (const key of FILE_PATH_ARG_KEYS) {
    const val = args[key]
    if (typeof val === 'string' && val.trim().length > 0 && val.trim().length < 512) {
      fileSet.add(val.trim())
    }
  }
}

function summarizeToolArgs(rawArgs, fileSet) {
  const parsed = parseMaybeJsonArgs(rawArgs)
  collectFilesFromArgs(parsed, fileSet)
  if (!parsed || typeof parsed !== 'object') return ''
  if (Array.isArray(parsed)) return truncateText(JSON.stringify(parsed), MAX_TOOL_ARGS_CHARS)
  const parts = []
  for (const key of PRIORITY_ARG_KEYS) {
    const val = parsed[key]
    if (val === undefined || val === null || val === '') continue
    const rendered = typeof val === 'string' ? val : JSON.stringify(val)
    parts.push(`${key}=${truncateText(rendered.replace(/\s+/g, ' ').trim(), 120)}`)
    if (parts.length >= 3) break
  }
  if (parts.length > 0) return truncateText(parts.join(', '), MAX_TOOL_ARGS_CHARS)
  const serialized = safeCall(() => JSON.stringify(parsed)) || ''
  return serialized === '{}' ? '' : truncateText(serialized, MAX_TOOL_ARGS_CHARS)
}

function extractMessageParts(msg, fileSet) {
  const textParts = []
  const toolCalls = []
  const inlineToolResults = []
  const content = msg?.content
  if (typeof content === 'string') {
    if (content.trim()) textParts.push(content.trim())
  } else if (Array.isArray(content)) {
    for (const block of content) {
      if (typeof block === 'string') {
        if (block.trim()) textParts.push(block.trim())
        continue
      }
      if (!block || typeof block !== 'object') continue
      if (block.type === 'text') {
        if (typeof block.text === 'string' && block.text.trim()) textParts.push(block.text.trim())
      } else if (block.type === 'tool-call' || block.type === 'tool_call') {
        const name = String(block.name || 'tool')
        const rawArgs = block.arguments !== undefined ? block.arguments : block.args
        toolCalls.push({ name, argsSummary: summarizeToolArgs(rawArgs, fileSet) })
      } else if (block.type === 'tool-result' || block.type === 'tool_result') {
        const name = String(block.toolName || block.name || msg.toolName || 'tool')
        const isError = Boolean(block.isError ?? msg.isError)
        const raw = block.content ?? block.text ?? block.result ?? ''
        const text = Array.isArray(raw)
          ? raw.filter(p => p?.type === 'text' && typeof p.text === 'string').map(p => p.text).join('\n')
          : String(raw ?? '')
        inlineToolResults.push({ name, isError, text: text.trim() })
      } else if (block.type === 'image') {
        textParts.push(`[Image: ${block.attachment?.name || block.name || 'image'}]`)
      } else if (block.type === 'file') {
        const refPath = block.attachment?.path || block.path
        if (typeof refPath === 'string' && refPath.trim()) fileSet.add(refPath.trim())
        textParts.push(`[File: ${block.attachment?.name || block.name || 'file'}]`)
      }
    }
  }
  return {
    text: textParts.join('\n').trim(),
    toolCalls,
    inlineToolResults,
  }
}

function groupMessagesIntoTurns(items) {
  const turns = []
  let current = null
  for (const item of items) {
    const msg = item.msg ?? item
    if (msg.role === 'user' || !current) {
      current = [msg]
      turns.push(current)
    } else {
      current.push(msg)
    }
  }
  return turns
}

function countTurns(items) {
  if (!Array.isArray(items) || items.length === 0) return 0
  return groupMessagesIntoTurns(items).length
}

function formatTurnEntry(turnMessages, compact, fileSet) {
  const textLimit = compact ? MAX_COMPACT_MSG_CHARS : MAX_RECENT_MSG_CHARS
  const toolResultLimit = compact ? MAX_COMPACT_MSG_CHARS : MAX_TOOL_RESULT_CHARS
  const lines = []
  for (const msg of turnMessages) {
    const { text, toolCalls, inlineToolResults } = extractMessageParts(msg, fileSet)
    if (msg.role === 'user') {
      if (text) lines.push(`User: ${truncateText(text, textLimit)}`)
    } else if (msg.role === 'assistant') {
      if (text) lines.push(`Assistant: ${truncateText(text, textLimit)}`)
      for (const call of toolCalls) {
        lines.push(`Assistant tool call: ${call.name}(${call.argsSummary})`)
      }
      for (const res of inlineToolResults) {
        const errTag = res.isError ? ' [error]' : ''
        lines.push(`Tool result (${res.name})${errTag}: ${truncateText(res.text || '(empty)', toolResultLimit)}`)
      }
    } else if (msg.role === 'tool') {
      const name = String(msg.toolName || msg.name || 'tool')
      const errTag = msg.isError ? ' [error]' : ''
      lines.push(`Tool result (${name})${errTag}: ${truncateText(text || '(empty)', toolResultLimit)}`)
    }
  }
  return lines.join('\n')
}

function formatDshContextHandoff(unsyncedItems) {
  const turns = groupMessagesIntoTurns(unsyncedItems)
  if (turns.length === 0) return ''

  const fileSet = new Set()
  const recentStart = Math.max(0, turns.length - RECENT_HANDOFF_TURNS)
  const olderTurns = turns.slice(0, recentStart)
  const recentTurns = turns.slice(recentStart)

  const recentRendered = recentTurns.map(turn => formatTurnEntry(turn, false, fileSet)).filter(Boolean)
  const olderRendered = olderTurns.map(turn => formatTurnEntry(turn, true, fileSet)).filter(Boolean)

  const headerLines = [
    `<dsh_context_handoff turns="${turns.length}">`,
    'The following prior conversation turns were executed by DSH before switching to iCode in this same session. Treat them as established context and do not repeat already-completed work unless asked.',
  ]
  if (fileSet.size > 0) {
    const filesList = [...fileSet].slice(0, 30).join(', ')
    const extra = fileSet.size > 30 ? ` (+${fileSet.size - 30} more)` : ''
    headerLines.push(`Files referenced: ${truncateText(filesList + extra, 1000)}`)
  }
  const header = headerLines.join('\n')
  const footer = '\n</dsh_context_handoff>'
  const overhead = header.length + footer.length + 2
  let remaining = Math.max(0, MAX_HANDOFF_CHARS - overhead)

  // Prioritize the newest recent turns first, then prepend as many older turns as fit.
  const chosenRecent = []
  let omittedRecent = 0
  for (let i = recentRendered.length - 1; i >= 0; i--) {
    const block = recentRendered[i]
    const sep = chosenRecent.length > 0 ? 2 : 0
    if (block.length + sep <= remaining) {
      chosenRecent.unshift(block)
      remaining -= block.length + sep
    } else if (chosenRecent.length === 0 && remaining > 64) {
      chosenRecent.unshift(truncateText(block, remaining))
      remaining = 0
    } else {
      omittedRecent++
    }
  }

  const chosenOlder = []
  let omittedOlder = 0
  if (olderRendered.length > 0) {
    const noteReserve = 96
    for (let i = olderRendered.length - 1; i >= 0; i--) {
      const block = olderRendered[i]
      const sep = (chosenOlder.length > 0 || chosenRecent.length > 0) ? 2 : 0
      const needReserve = i > 0 ? noteReserve : 0
      if (block.length + sep + needReserve <= remaining) {
        chosenOlder.unshift(block)
        remaining -= block.length + sep
      } else {
        omittedOlder = i + 1
        break
      }
    }
  }

  const totalOmitted = omittedOlder + omittedRecent
  const bodySections = []
  if (totalOmitted > 0) {
    bodySections.push(`[... ${totalOmitted} earlier DSH turn(s) omitted to fit context budget]`)
  }
  if (chosenOlder.length > 0) {
    bodySections.push(...chosenOlder)
  }
  if (chosenRecent.length > 0) {
    bodySections.push(...chosenRecent)
  }

  const assembled = `${header}\n\n${bodySections.join('\n\n')}${footer}`
  return assembled.length > MAX_HANDOFF_CHARS
    ? `${assembled.slice(0, MAX_HANDOFF_CHARS - footer.length - 1)}…${footer}`
    : assembled
}

export class IcodeTurnBridge {
  constructor(ctx, worker, options = {}) {
    this.ctx = ctx
    this.worker = worker
    this.logger = options.logger ?? ctx?.logger ?? null
    this.getToolsConfig = typeof options.getToolsConfig === 'function'
      ? options.getToolsConfig
      : () => options.toolsConfig || {}
    this.getDefaultIcodeModel = typeof options.getDefaultIcodeModel === 'function'
      ? options.getDefaultIcodeModel
      : null
    this.broadcastSse = typeof options.broadcastSse === 'function'
      ? options.broadcastSse
      : null
    this.safeMode = options.safeMode === true
    this.activeTurns = new Map()
    this.sessionMeta = new Map()
    this.engineOverrides = new Map()
    this.modelMemory = new Map()
    this.syncedMessageIds = new Map()
    this.contextHandoffs = new Map()
    this.toolOverlays = new Map()
    this.defaultEngine = null
    this._hydrated = false
    this._hydratePromise = null
    this.lastTurnEngine = new Map()
    this.hadDshTurnsSinceLastIcode = new Map()
    this.pendingDshTurnCount = new Map()
    this._lastDshUserKey = new Map()
    this._localOverrideSessions = new Set()
    this._localDefaultEngineSet = false
    this._syncingPermission = new Set()
    this._pendingPermissionSync = new Set()
    this.lastSyncedDshPermission = new Map()
    this.explicitIcodeMode = new Map()
    this._syncingPreset = new Set()
    this._syncingTitle = new Set()
    this._installed = false
    this._dispose = null
  }

  install() {
    if (this._installed) return this._dispose
    this._installed = true
    const disposers = []
    const previous = globalThis.__DSH_ICODE_TURN_BRIDGE__
    globalThis.__DSH_ICODE_TURN_BRIDGE__ = this
    disposers.push(() => {
      if (globalThis.__DSH_ICODE_TURN_BRIDGE__ === this) {
        if (previous !== undefined) globalThis.__DSH_ICODE_TURN_BRIDGE__ = previous
        else delete globalThis.__DSH_ICODE_TURN_BRIDGE__
      }
    })
    if (typeof this.ctx?.on === 'function') {
      disposers.push(this.ctx.on('llm/stream', (options, next) => this.interceptStream(options, next), { global: true }))
      disposers.push(this.ctx.on('tools/result', (exec, result) => this.onToolResult(exec, result), { global: true }))
      disposers.push(this.ctx.on('session/event', (session, event) => this.onSessionEvent(session, event), { global: true }))
      disposers.push(this.ctx.on('api-session/removed', sessionId => this.onSessionRemoved(sessionId), { global: true }))
    }
    const cleanup = () => {
      if (!this._installed) return
      this._installed = false
      for (const sessionId of [...this.activeTurns.keys()]) {
        this.cleanupTurn(sessionId, 'iCode turn bridge disposed', { sendCancel: true })
      }
      for (const entry of this.toolOverlays.values()) {
        try { entry?.dispose?.() } catch {}
      }
      this.toolOverlays.clear()
      while (disposers.length > 0) {
        const fn = disposers.pop()
        try { fn?.() } catch {}
      }
    }
    if (typeof this.ctx?.effect === 'function') {
      const effectDispose = this.ctx.effect(() => cleanup, 'dsh-icode: turn bridge')
      this._dispose = () => {
        cleanup()
        try { effectDispose?.() } catch {}
      }
    } else {
      this._dispose = cleanup
    }
    void this.ensureHydrated()
    return this._dispose
  }

  dispose() {
    this._dispose?.()
  }

  hasActiveNativeCall(agentId, callId) {
    const turn = this.activeTurns.get(agentId)
    return Boolean(turn && !turn.done && turn.nativeWaiters.has(callId))
  }

  async awaitNativeTool(agentId, callId, signal) {
    const turn = this.activeTurns.get(agentId)
    const waiter = turn?.nativeWaiters.get(callId)
    if (!turn || !waiter) {
      throw new Error(`No active iCode native tool call for session "${agentId}" call "${callId}"`)
    }
    if (waiter.settled) {
      turn.nativeWaiters.delete(callId)
      return waiter.outcome
    }
    if (signal?.aborted) {
      const err = new Error('iCode native tool call aborted')
      err.name = 'AbortError'
      throw err
    }
    return await new Promise((resolve, reject) => {
      const onAbort = () => {
        const err = new Error('iCode native tool call aborted')
        err.name = 'AbortError'
        reject(err)
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      waiter.promise.then(
        outcome => {
          signal?.removeEventListener('abort', onAbort)
          turn.nativeWaiters.delete(callId)
          resolve(outcome)
        },
        error => {
          signal?.removeEventListener('abort', onAbort)
          turn.nativeWaiters.delete(callId)
          reject(error)
        },
      )
    })
  }

  _ensureModelMemory(sessionId) {
    let mem = this.modelMemory.get(sessionId)
    if (!mem) {
      mem = { lastDshModel: null, lastIcodeModel: null }
      this.modelMemory.set(sessionId, mem)
    }
    return mem
  }

  _ensureSyncedSet(sessionId) {
    let set = this.syncedMessageIds.get(sessionId)
    if (!set) {
      set = new Set()
      this.syncedMessageIds.set(sessionId, set)
    }
    return set
  }

  _normalizeModelRef(sel) {
    if (!sel || typeof sel !== 'object') return null
    const provider = typeof sel.provider === 'string' ? sel.provider.trim() : ''
    const model = typeof sel.model === 'string' ? sel.model.trim() : ''
    if (!provider || !model) return null
    const reasoningEffort = typeof sel.reasoningEffort === 'string' && sel.reasoningEffort.trim()
      ? sel.reasoningEffort.trim()
      : (typeof sel.reasoning_effort === 'string' && sel.reasoning_effort.trim() ? sel.reasoning_effort.trim() : undefined)
    return {
      provider,
      model,
      ...(reasoningEffort ? { reasoningEffort } : {}),
    }
  }

  _rememberModel(sessionId, sel) {
    if (!sessionId) return null
    const normalized = this._normalizeModelRef(sel)
    if (!normalized) return null
    const mem = this._ensureModelMemory(sessionId)
    if (normalized.provider === 'icode') {
      mem.lastIcodeModel = normalized
    } else {
      mem.lastDshModel = normalized
    }
    return normalized
  }

  _messageKey(msg, index) {
    if (msg?.id !== undefined && msg.id !== null && String(msg.id).length > 0) {
      return String(msg.id)
    }
    const digest = createHash('sha1')
      .update(safeCall(() => JSON.stringify(msg?.content ?? '')) || '')
      .digest('hex')
      .slice(0, 12)
    return `${msg?.role || 'unknown'}:${index}:${digest}`
  }

  _readSessionMessages(agent) {
    const session = agent?.session
    if (!session) return null
    if (
      session.surface
      && Array.isArray(session.surface.nodes)
      && typeof session.eventAt === 'function'
      && typeof session.surface.deriveEventMessage === 'function'
    ) {
      const out = []
      for (const seq of session.surface.nodes) {
        const ev = safeCall(() => session.eventAt(seq))
        if (!ev) continue
        const msg = safeCall(() => session.surface.deriveEventMessage(ev))
        if (isConversationalMessage(msg)) out.push(msg)
      }
      return out
    }
    if (Array.isArray(session.messages)) {
      return session.messages.filter(isConversationalMessage)
    }
    return null
  }

  _persistSyncState(sessionId, msgIds, incrementHandoff = false) {
    if (!sessionId || typeof this.worker?.call !== 'function') return
    const cleaned = Array.isArray(msgIds) ? [...new Set(msgIds.filter(id => typeof id === 'string' && id.length > 0))] : []
    if (cleaned.length === 0 && !incrementHandoff) return
    Promise.resolve()
      .then(() => this.worker.call('bridge/recordSync', {
        sessionId,
        syncedMsgIds: cleaned,
        ...(incrementHandoff ? { incrementHandoff: true } : {}),
      }))
      .catch(error => {
        this.logger?.debug?.('[dsh-icode] bridge/recordSync skipped: ' + (error?.message || String(error)))
      })
  }

  async ensureHydrated() {
    if (this._hydrated) return
    if (this._hydratePromise) return await this._hydratePromise
    if (typeof this.worker?.call !== 'function') {
      this._hydrated = true
      return
    }
    this._hydratePromise = (async () => {
      try {
        const data = await this.worker.call('bridge/engines', {})
        if (!data || typeof data !== 'object') {
          this._hydrated = true
          return
        }
        const defEngine = normalizeEngine(data.defaultEngine ?? data.default_engine)
        if (defEngine && !this._localDefaultEngineSet && this.defaultEngine === null) {
          this.defaultEngine = defEngine
        }
        const rawSessions =
          (data.sessions && typeof data.sessions === 'object' && !Array.isArray(data.sessions) ? data.sessions : null)
          || (data.bindings && typeof data.bindings === 'object' && !Array.isArray(data.bindings) ? data.bindings : null)
          || (data.engines && typeof data.engines === 'object' && !Array.isArray(data.engines) ? data.engines : null)
        if (rawSessions) {
          for (const [sid, entry] of Object.entries(rawSessions)) {
            if (!sid) continue
            if (typeof entry === 'string') {
              const eng = normalizeEngine(entry)
              if (eng && !this._localOverrideSessions.has(sid) && !this.engineOverrides.has(sid)) {
                this.engineOverrides.set(sid, eng)
              }
              continue
            }
            if (!entry || typeof entry !== 'object') continue
            const eng = normalizeEngine(entry.engine)
            if (eng && !this._localOverrideSessions.has(sid) && !this.engineOverrides.has(sid)) {
              this.engineOverrides.set(sid, eng)
            }
            const mem = this._ensureModelMemory(sid)
            const lastDsh = this._normalizeModelRef(entry.lastDshModel ?? entry.last_dsh_model)
            const lastIcode = this._normalizeModelRef(entry.lastIcodeModel ?? entry.last_icode_model)
            if (lastDsh && !mem.lastDshModel) mem.lastDshModel = lastDsh
            if (lastIcode && !mem.lastIcodeModel) mem.lastIcodeModel = lastIcode

            const rawSynced = entry.syncedDshMsgIds ?? entry.synced_dsh_msg_ids ?? entry.syncedMessageIds
            if (Array.isArray(rawSynced) && rawSynced.length > 0) {
              const set = this._ensureSyncedSet(sid)
              for (const id of rawSynced) {
                if (typeof id === 'string' && id) set.add(id)
              }
            }
            const handoffs = nonNegativeInt(entry.contextHandoffs ?? entry.context_handoffs)
            if (handoffs !== undefined && !this.contextHandoffs.has(sid)) {
              this.contextHandoffs.set(sid, handoffs)
            }
          }
        }
        this._hydrated = true
        const agents = this.ctx?.get?.('agents')
        const liveAgents = safeCall(() => agents?.list?.())
        if (Array.isArray(liveAgents)) {
          for (const agent of liveAgents) {
            if (agent?.id && this.engineOverrides.has(agent.id)) {
              void this.reconcileAgentEngine(agent).catch(() => {})
            }
          }
        }
      } catch (error) {
        this.logger?.debug?.('[dsh-icode] bridge/engines hydration skipped: ' + (error?.message || String(error)))
      } finally {
        this._hydratePromise = null
      }
    })()
    return await this._hydratePromise
  }

  getEffectiveEngine(agent, sessionId) {
    const sid = sessionId || agent?.id || agent?.session?.id
    if (sid && this.engineOverrides.has(sid)) {
      return this.engineOverrides.get(sid)
    }
    if (!agent) return 'dsh'
    const presets = this.ctx?.get?.('agentPresets')
    const preset = safeCall(() => presets?.composedPreset?.(agent.ctx))
      ?? safeCall(() => presets?.presetForSession?.(agent.session))
      ?? agent.session?.header?.agentPreset
    return preset === 'icode' ? 'icode' : 'dsh'
  }

  isIcodeAgent(agent) {
    if (!agent) return false
    return this.getEffectiveEngine(agent) === 'icode'
  }

  readDshPermissionState(agent) {
    const session = agent?.session
    if (!session) return null
    const permissionPresets = this.ctx?.get?.('permissionPresets')
    const preset = safeCall(() => permissionPresets?.current?.(session)) ?? null
    const pState = safeCall(() => permissionPresets?.permissionState?.(session)) ?? null
    const approvalSvc = this.ctx?.get?.('approval')
    const approvalPolicy =
      pState?.approval
      ?? safeCall(() => approvalSvc?.overrideOf?.(session))
      ?? approvalSvc?.config?.policy
      ?? 'ask'
    let mode
    if (preset === 'danger-full-access') mode = 'bypass'
    else if (preset === 'auto') mode = 'auto'
    else if (preset === 'workspace-write' || preset === 'read-only') mode = 'manual'
    else mode = approvalPolicy === 'never' ? 'bypass' : 'manual'
    return {
      preset,
      approval: approvalPolicy,
      key: `${preset || 'none'}:${approvalPolicy}`,
      mode,
    }
  }

  resolveEffectiveIcodeMode(agent) {
    if (!agent) return undefined
    const dsh = this.readDshPermissionState(agent)
    if (!dsh) return this.explicitIcodeMode.get(agent.id)
    if (
      this.explicitIcodeMode.has(agent.id)
      && this.lastSyncedDshPermission.get(agent.id) === dsh.key
    ) {
      return this.explicitIcodeMode.get(agent.id)
    }
    return dsh.mode
  }

  readDshTitle(agent) {
    const session = agent?.session
    if (session) {
      const titleSvc = this.ctx?.get?.('sessionTitle')
      const snap = safeCall(() => titleSvc?.get?.(session))
      if (snap && typeof snap.title === 'string' && snap.title.trim()) {
        return {
          title: snap.title.trim(),
          custom: snap.source?.kind === 'user',
        }
      }
    }
    const meta = agent?.id ? this.sessionMeta.get(agent.id) : null
    if (meta && typeof meta.title === 'string' && meta.title.trim()) {
      return {
        title: meta.title.trim(),
        custom: Boolean(meta.titleCustom),
      }
    }
    return null
  }

  syncIcodeModeToDsh(sessionId, rawMode) {
    const mode = normalizeApprovalMode(rawMode)
    if (!sessionId || !mode) return { synced: false, mode }
    this.explicitIcodeMode.set(sessionId, mode)
    const agent = safeCall(() => this.ctx?.get?.('agents')?.get?.(sessionId))
    let synced = false
    if (agent?.session) {
      this._syncingPermission.add(sessionId)
      try {
        const permissionPresets = this.ctx?.get?.('permissionPresets')
        if (permissionPresets && typeof permissionPresets.set === 'function') {
          const current = safeCall(() => permissionPresets.current?.(agent.session))
          const pickAskPreset = () => {
            if (safeCall(() => permissionPresets.specOf?.('workspace-write'))) return 'workspace-write'
            const names = safeCall(() => permissionPresets.names)
            if (Array.isArray(names)) {
              return names.find(n => safeCall(() => permissionPresets.specOf?.(n)?.approval) === 'ask') || null
            }
            return null
          }
          if (mode === 'bypass') {
            if (current !== 'danger-full-access' && safeCall(() => permissionPresets.specOf?.('danger-full-access'))) {
              safeCall(() => permissionPresets.set(agent.session, 'danger-full-access'))
            }
            synced = true
          } else if (mode === 'manual') {
            if (current !== 'workspace-write' && current !== 'read-only') {
              const target = pickAskPreset()
              if (target) safeCall(() => permissionPresets.set(agent.session, target))
            }
            synced = true
          } else if (mode === 'auto') {
            let appliedAuto = false
            if (safeCall(() => permissionPresets.specOf?.('auto'))) {
              try {
                permissionPresets.set(agent.session, 'auto')
                appliedAuto = true
              } catch {}
            }
            if (!appliedAuto) {
              const cur = this.readDshPermissionState(agent)
              if (cur?.approval === 'never') {
                const target = pickAskPreset()
                if (target) safeCall(() => permissionPresets.set(agent.session, target))
              }
            }
            synced = true
          }
        } else if (typeof agent.session.append === 'function') {
          const approvalSvc = this.ctx?.get?.('approval')
          const curPolicy = safeCall(() => approvalSvc?.overrideOf?.(agent.session))
            ?? approvalSvc?.config?.policy
            ?? 'ask'
          if (mode === 'bypass' && curPolicy !== 'never') {
            safeCall(() => agent.session.append('approval/policy', { policy: 'never' }))
          } else if (mode !== 'bypass' && curPolicy === 'never') {
            safeCall(() => agent.session.append('approval/policy', { policy: 'ask' }))
          }
          synced = true
        }
      } finally {
        this._syncingPermission.delete(sessionId)
      }
      const after = this.readDshPermissionState(agent)
      if (after) this.lastSyncedDshPermission.set(sessionId, after.key)
    }
    this.broadcastSse?.('icode/bridge-state', { sessionId, mode })
    return { synced, mode }
  }

  syncIcodeTitleToDsh(sessionId, rawTitle) {
    const title = typeof rawTitle === 'string' ? rawTitle.trim() : ''
    if (!sessionId || !title) return false
    const agent = safeCall(() => this.ctx?.get?.('agents')?.get?.(sessionId))
    const titleSvc = this.ctx?.get?.('sessionTitle')
    if (!agent?.session || typeof titleSvc?.rename !== 'function') return false
    const current = safeCall(() => titleSvc.get?.(agent.session))
    if (current?.title === title && current?.source?.kind === 'user') return true
    this._syncingTitle.add(sessionId)
    try {
      titleSvc.rename(agent.session, title)
      return true
    } catch (error) {
      this.logger?.debug?.('[dsh-icode] syncIcodeTitleToDsh skipped: ' + (error?.message || String(error)))
      return false
    } finally {
      this._syncingTitle.delete(sessionId)
    }
  }

  _schedulePermissionSync(sessionId) {
    if (!sessionId || this._pendingPermissionSync.has(sessionId)) return
    this._pendingPermissionSync.add(sessionId)
    queueMicrotask(() => {
      this._pendingPermissionSync.delete(sessionId)
      if (!this._installed || this._syncingPermission.has(sessionId)) return
      const agent = safeCall(() => this.ctx?.get?.('agents')?.get?.(sessionId))
      if (!agent) return
      const dsh = this.readDshPermissionState(agent)
      if (!dsh) return
      this.lastSyncedDshPermission.set(sessionId, dsh.key)
      this.explicitIcodeMode.delete(sessionId)
      if (this.isIcodeAgent(agent) || this.sessionMeta.has(sessionId)) {
        const cwd = this._resolveCwd(agent)
        if (typeof this.worker?.call === 'function') {
          Promise.resolve()
            .then(() => this.worker.call('bridge/setMode', {
              sessionId,
              ...(cwd ? { cwd } : {}),
              mode: dsh.mode,
            }))
            .catch(error => {
              this.logger?.debug?.('[dsh-icode] DSH permission -> iCode setMode skipped: ' + (error?.message || String(error)))
            })
        }
        this.broadcastSse?.('icode/bridge-state', { sessionId, mode: dsh.mode })
      }
    })
  }

  onSessionRemoved(sessionId) {
    const sid = typeof sessionId === 'string' ? sessionId : (sessionId?.sessionId || sessionId?.id || '')
    if (!sid) return
    this.cleanupTurn(sid, 'DSH session removed', { sendCancel: true })
    const overlay = this.toolOverlays.get(sid)
    if (overlay) {
      this.toolOverlays.delete(sid)
      try { overlay.dispose?.() } catch {}
    }
    this.sessionMeta.delete(sid)
    this.engineOverrides.delete(sid)
    this.modelMemory.delete(sid)
    this.syncedMessageIds.delete(sid)
    this.contextHandoffs.delete(sid)
    this.lastTurnEngine.delete(sid)
    this.hadDshTurnsSinceLastIcode.delete(sid)
    this.pendingDshTurnCount.delete(sid)
    this._lastDshUserKey.delete(sid)
    this._localOverrideSessions.delete(sid)
    this.lastSyncedDshPermission.delete(sid)
    this.explicitIcodeMode.delete(sid)
    this._pendingPermissionSync.delete(sid)
    if (typeof this.worker?.call === 'function') {
      Promise.resolve()
        .then(() => this.worker.call('bridge/unbind', { sessionId: sid }))
        .catch(error => {
          this.logger?.debug?.('[dsh-icode] bridge/unbind skipped: ' + (error?.message || String(error)))
        })
    }
  }

  async _applyScopeForEngine(agent, targetEngine) {
    const targetPreset = targetEngine === 'icode' ? 'icode' : 'standard'
    const prevOverlay = this.toolOverlays.get(agent.id)
    if (prevOverlay) {
      this.toolOverlays.delete(agent.id)
      try { prevOverlay.dispose?.() } catch {}
    }

    const presets = this.ctx?.get?.('agentPresets')
    if (typeof presets?.select === 'function') {
      try {
        await presets.select(agent, targetPreset)
        return { usedSelect: true, mode: 'select' }
      } catch {
        // Expected when the session has already started (`agent-preset/locked`).
      }
    }

    if (typeof presets?.recompose === 'function' && agent?.ctx) {
      try {
        await presets.recompose(agent.ctx, targetPreset)
        return { usedSelect: false, mode: 'recompose' }
      } catch (error) {
        this.logger?.debug?.('[dsh-icode] agentPresets.recompose fallback to scoped overlay: ' + (error?.message || String(error)))
      }
    }

    const agentTools = agent?.ctx?.get?.('tools') ?? agent?.ctx?.tools
    const disposers = []
    if (targetEngine === 'icode') {
      if (typeof agentTools?.restrict === 'function') {
        try {
          const unrestrict = agentTools.restrict({ deny: [...STANDARD_CODER_TOOLS] })
          if (typeof unrestrict === 'function') disposers.push(unrestrict)
        } catch {}
      }
      if (agent?.ctx && typeof agentTools?.register === 'function') {
        const unregister = registerNativeToolsOn(agent.ctx)
        if (typeof unregister === 'function') disposers.push(unregister)
      }
    } else {
      if (typeof agentTools?.restrict === 'function') {
        try {
          const unrestrict = agentTools.restrict({ deny: [...NATIVE_TOOL_NAMES, FALLBACK_NATIVE_TOOL] })
          if (typeof unrestrict === 'function') disposers.push(unrestrict)
        } catch {}
      }
      const rootTools = this.ctx?.get?.('tools') ?? this.ctx?.tools
      if (
        typeof presets?.acquireScope === 'function'
        && typeof rootTools?.getRegistration === 'function'
        && typeof agentTools?.register === 'function'
      ) {
        let stdScope = null
        try {
          stdScope = await presets.acquireScope('standard')
          for (const toolName of STANDARD_CODER_TOOLS) {
            const existing = safeCall(() => rootTools.getRegistration(toolName, agent.ctx))
            if (existing) continue
            const def = safeCall(() => rootTools.getRegistration(toolName, stdScope.key))
            if (!def) continue
            try {
              const unreg = agentTools.register(def)
              if (typeof unreg === 'function') disposers.push(unreg)
            } catch {}
          }
          if (stdScope && typeof stdScope[Symbol.asyncDispose] === 'function') {
            const scopeRef = stdScope
            disposers.push(() => { void scopeRef[Symbol.asyncDispose]?.().catch?.(() => {}) })
          }
        } catch {
          if (stdScope && typeof stdScope[Symbol.asyncDispose] === 'function') {
            try { await stdScope[Symbol.asyncDispose]() } catch {}
          }
        }
      }
    }

    const dispose = () => {
      while (disposers.length > 0) {
        try { disposers.pop()?.() } catch {}
      }
    }
    this.toolOverlays.set(agent.id, { engine: targetEngine, dispose })
    return { usedSelect: false, mode: 'overlay' }
  }

  async _switchPairedModel(agent, sessionId, targetEngine) {
    const current = safeCall(() => agent?.model?.current?.())
      ?? safeCall(() => agent?.model?.recordedSelection?.())
    if (current) {
      this._rememberModel(sessionId, current)
    }

    const mem = this._ensureModelMemory(sessionId)
    const llm = this.ctx?.get?.('llm')
    let nextModel = null

    if (targetEngine === 'icode') {
      let catalog = null
      if (typeof llm?.listModels === 'function') {
        try {
          const list = await llm.listModels('icode')
          if (Array.isArray(list) && list.length > 0) catalog = list
        } catch {}
      }
      if (mem.lastIcodeModel && mem.lastIcodeModel.provider === 'icode') {
        if (!catalog || catalog.some(m => m?.id === mem.lastIcodeModel.model)) {
          nextModel = { ...mem.lastIcodeModel }
        }
      }
      if (!nextModel) {
        const defaultId = safeCall(() => this.getDefaultIcodeModel?.()) || catalog?.[0]?.id || ''
        if (defaultId) {
          nextModel = { provider: 'icode', model: defaultId }
        }
      }
    } else {
      const providers = Array.isArray(safeCall(() => llm?.listProviders?.()))
        ? llm.listProviders()
        : []
      const providerIds = new Set(providers.map(p => p?.id || p?.provider).filter(Boolean))
      if (mem.lastDshModel && mem.lastDshModel.provider !== 'icode') {
        if (providerIds.size === 0 || providerIds.has(mem.lastDshModel.provider)) {
          nextModel = { ...mem.lastDshModel }
        }
      }
      if (!nextModel) {
        const defaultSel = this._normalizeModelRef(
          safeCall(() => this.ctx?.get?.('agentDefaultModel')?.currentSelection?.()),
        )
        if (defaultSel && defaultSel.provider !== 'icode') {
          nextModel = defaultSel
        }
      }
      if (!nextModel && typeof llm?.listModels === 'function') {
        for (const p of providers) {
          const pid = p?.id || p?.provider
          if (!pid || pid === 'icode') continue
          try {
            const models = await llm.listModels(pid)
            const first = Array.isArray(models) ? models.find(m => typeof m?.id === 'string' && m.id) : null
            if (first) {
              nextModel = { provider: pid, model: first.id }
              break
            }
          } catch {}
        }
      }
    }

    if (nextModel) {
      if (typeof agent?.model?.select === 'function') {
        try {
          await Promise.resolve(agent.model.select(nextModel))
        } catch (error) {
          this.logger?.warn?.('[dsh-icode] agent.model.select failed during engine switch: ' + (error?.message || String(error)))
        }
      }
      this._rememberModel(sessionId, nextModel)
    }
    return nextModel
  }

  async setDefaultEngine(engine) {
    const normalized = normalizeEngine(engine)
    if (!normalized) {
      throw new Error('Invalid engine: expected "icode" or "dsh".')
    }
    this.defaultEngine = normalized
    this._localDefaultEngineSet = true
    const presets = this.ctx?.get?.('agentPresets')
    safeCall(() => presets?.config?.selectedDefault?.set?.(normalized === 'icode' ? 'icode' : 'standard'))
    if (typeof this.worker?.call === 'function') {
      try {
        await this.worker.call('bridge/setDefaultEngine', { engine: normalized })
      } catch (error) {
        this.logger?.warn?.('[dsh-icode] bridge/setDefaultEngine persistence failed: ' + (error?.message || String(error)))
      }
    }
    this.broadcastSse?.('icode/default-engine', { engine: normalized })
    return { defaultEngine: normalized }
  }

  async switchEngine(sessionId, targetEngine, options = {}) {
    const normalized = normalizeEngine(targetEngine)
    if (!normalized) {
      throw new Error('Invalid engine: expected "icode" or "dsh".')
    }
    await this.ensureHydrated()
    if (!sessionId) {
      return await this.setDefaultEngine(normalized)
    }

    const agents = this.ctx?.get?.('agents')
    const agent = safeCall(() => agents?.get?.(sessionId))
    const openTurn = agent?.session
      ? safeCall(() => agents?.turnBoundaryOf?.(agent.session)?.openTurnStartSeq != null) === true
      : false
    if (this.activeTurns.has(sessionId) || agent?.state === 'running' || agent?.status === 'running' || openTurn) {
      throw new Error(tr('k1747'))
    }

    const previousEngine = this.getEffectiveEngine(agent, sessionId)
    const cwd = options.cwd || (agent ? this._resolveCwd(agent) : '')

    // If leaving iCode after an iCode turn (with no unsynced DSH turns), record
    // iCode's committed session messages as synced before DSH takes over.
    if (
      previousEngine === 'icode'
      && normalized === 'dsh'
      && this.lastTurnEngine.get(sessionId) === 'icode'
      && !this.hadDshTurnsSinceLastIcode.get(sessionId)
      && agent
    ) {
      const existingMessages = this._readSessionMessages(agent)
      if (Array.isArray(existingMessages) && existingMessages.length > 0) {
        const synced = this._ensureSyncedSet(sessionId)
        const newlyMarked = []
        for (let i = 0; i < existingMessages.length; i++) {
          const key = this._messageKey(existingMessages[i], i)
          if (!synced.has(key)) {
            synced.add(key)
            newlyMarked.push(key)
          }
        }
        if (newlyMarked.length > 0) {
          this._persistSyncState(sessionId, newlyMarked, false)
        }
      }
    }

    let scopeResult = null
    let selectedModel = null
    if (agent) {
      this._syncingPreset.add(sessionId)
      try {
        scopeResult = await this._applyScopeForEngine(agent, normalized)
      } finally {
        this._syncingPreset.delete(sessionId)
      }
      selectedModel = await this._switchPairedModel(agent, sessionId, normalized)
    }

    this.engineOverrides.set(sessionId, normalized)
    this._localOverrideSessions.add(sessionId)

    let syncedMode
    let dshTitle = null
    if (normalized === 'icode' && agent) {
      const dshPerm = this.readDshPermissionState(agent)
      syncedMode = this.resolveEffectiveIcodeMode(agent)
      if (dshPerm && (!this.explicitIcodeMode.has(sessionId) || this.lastSyncedDshPermission.get(sessionId) !== dshPerm.key)) {
        this.lastSyncedDshPermission.set(sessionId, dshPerm.key)
      }
      dshTitle = this.readDshTitle(agent)
    }

    if (options.setDefault === true) {
      this.defaultEngine = normalized
      this._localDefaultEngineSet = true
      const presets = this.ctx?.get?.('agentPresets')
      safeCall(() => presets?.config?.selectedDefault?.set?.(normalized === 'icode' ? 'icode' : 'standard'))
    }

    const mem = this._ensureModelMemory(sessionId)
    if (typeof this.worker?.call === 'function') {
      try {
        await this.worker.call('bridge/setEngine', {
          sessionId,
          engine: normalized,
          ...(cwd ? { cwd } : {}),
          ...(syncedMode ? { mode: syncedMode } : {}),
          ...(mem.lastDshModel ? { lastDshModel: mem.lastDshModel } : {}),
          ...(mem.lastIcodeModel ? { lastIcodeModel: mem.lastIcodeModel } : {}),
          ...(options.setDefault === true ? { setDefault: true } : {}),
        })
      } catch (error) {
        this.logger?.warn?.('[dsh-icode] bridge/setEngine persistence failed: ' + (error?.message || String(error)))
      }
      if (normalized === 'icode' && dshTitle?.title) {
        Promise.resolve()
          .then(() => this.worker.call('bridge/setTitle', {
            sessionId,
            title: dshTitle.title,
            custom: dshTitle.custom,
          }))
          .catch(() => {})
      }
    }

    const status = this.getContextStatus(sessionId, agent)
    const payload = {
      ...status,
      sessionId,
      engine: normalized,
      previousEngine,
      isBlank: scopeResult?.usedSelect === true,
      selectedModel,
      ...(syncedMode ? { mode: syncedMode } : {}),
      lastDshModel: mem.lastDshModel ?? null,
      lastIcodeModel: mem.lastIcodeModel ?? null,
    }
    this.broadcastSse?.('icode/engine-changed', payload)
    if (normalized === 'icode' && syncedMode) {
      this.broadcastSse?.('icode/bridge-state', { sessionId, mode: syncedMode })
    }
    if (options.setDefault === true) {
      this.broadcastSse?.('icode/default-engine', { engine: normalized })
    }
    return payload
  }

  async reconcileAgentEngine(agent) {
    if (!agent) return
    await this.ensureHydrated()
    const current = safeCall(() => agent?.model?.current?.())
      ?? safeCall(() => agent?.model?.recordedSelection?.())
    if (current) {
      this._rememberModel(agent.id, current)
    }
    if (!this.engineOverrides.has(agent.id)) return
    const desired = this.engineOverrides.get(agent.id)
    const presets = this.ctx?.get?.('agentPresets')
    const actual = safeCall(() => presets?.composedPreset?.(agent.ctx))
    const desiredPreset = desired === 'icode' ? 'icode' : 'standard'
    if (
      actual
      && actual !== desiredPreset
      && !this.activeTurns.has(agent.id)
      && agent?.state !== 'running'
      && agent?.status !== 'running'
    ) {
      await this._applyScopeForEngine(agent, desired)
    }
  }

  getContextStatus(sessionId, agentArg) {
    const agents = this.ctx?.get?.('agents')
    const agent = agentArg ?? (sessionId ? safeCall(() => agents?.get?.(sessionId)) : undefined)
    const sid = sessionId || agent?.id || agent?.session?.id || ''
    const presets = this.ctx?.get?.('agentPresets')
    const preset = agent
      ? (safeCall(() => presets?.composedPreset?.(agent.ctx))
        ?? safeCall(() => presets?.presetForSession?.(agent.session))
        ?? agent.session?.header?.agentPreset
        ?? null)
      : null
    const engine = this.getEffectiveEngine(agent, sid)
    const defaultEngine = this.defaultEngine
      ?? (safeCall(() => presets?.defaultId) === 'icode' ? 'icode' : 'dsh')
    const synced = sid ? this.syncedMessageIds.get(sid) : null
    const syncedCount = synced ? synced.size : 0
    const contextHandoffs = sid ? (this.contextHandoffs.get(sid) || 0) : 0
    const mem = sid ? this.modelMemory.get(sid) : null

    const sessionMessages = agent ? this._readSessionMessages(agent) : null
    let pendingDshTurns = 0
    let pendingDshMessages = 0
    if (Array.isArray(sessionMessages)) {
      if (sid && this.lastTurnEngine.get(sid) === 'icode' && !this.hadDshTurnsSinceLastIcode.get(sid)) {
        pendingDshTurns = 0
        pendingDshMessages = 0
      } else {
        const unsynced = []
        for (let i = 0; i < sessionMessages.length; i++) {
          const msg = sessionMessages[i]
          const key = this._messageKey(msg, i)
          if (!synced || !synced.has(key)) unsynced.push(msg)
        }
        pendingDshMessages = unsynced.length
        pendingDshTurns = countTurns(unsynced)
      }
      if (pendingDshTurns === 0 && sessionMessages.length === 0 && sid && (this.pendingDshTurnCount.get(sid) || 0) > 0) {
        pendingDshTurns = this.pendingDshTurnCount.get(sid) || 0
        pendingDshMessages = pendingDshTurns
      }
    } else if (sid) {
      pendingDshTurns = this.pendingDshTurnCount.get(sid) || 0
      pendingDshMessages = pendingDshTurns
    }

    const selectableState = agent?.session
      ? safeCall(() => presets?.selectableProjectionHandle?.stateOf?.(agent.session))
      : undefined
    const openTurn = agent?.session
      ? safeCall(() => agents?.turnBoundaryOf?.(agent.session)?.openTurnStartSeq != null) === true
      : false
    const hasStarted = Boolean(
      selectableState === 'started'
      || (Array.isArray(sessionMessages) && sessionMessages.length > 0)
      || syncedCount > 0
      || pendingDshTurns > 0
      || (sid && this.activeTurns.has(sid))
      || openTurn,
    )

    return {
      sessionId: sid,
      engine,
      preset,
      defaultEngine,
      hasStarted,
      pendingDshTurns,
      pendingDshMessages,
      syncedCount,
      contextHandoffs,
      lastDshModel: mem?.lastDshModel ?? null,
      lastIcodeModel: mem?.lastIcodeModel ?? null,
    }
  }

  _onDshStreamPassThrough(sessionId, options) {
    const messages = Array.isArray(options?.messages) ? options.messages : []
    let lastAssistantIdx = -1
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i]?.role === 'assistant') {
        lastAssistantIdx = i
        break
      }
    }
    let firstTrailingUserIdx = messages.length
    let lastUserKey = ''
    for (let i = lastAssistantIdx + 1; i < messages.length; i++) {
      const msg = messages[i]
      if (msg?.role === 'user' && msg.source?.kind !== 'runtime-context') {
        if (firstTrailingUserIdx === messages.length) firstTrailingUserIdx = i
        lastUserKey = this._messageKey(msg, i)
      }
    }

    if (this.lastTurnEngine.get(sessionId) === 'icode') {
      const synced = this._ensureSyncedSet(sessionId)
      const newlySynced = []
      for (let i = 0; i < firstTrailingUserIdx; i++) {
        const msg = messages[i]
        if (!isConversationalMessage(msg)) continue
        const key = this._messageKey(msg, i)
        if (!synced.has(key)) {
          synced.add(key)
          newlySynced.push(key)
        }
      }
      if (newlySynced.length > 0) {
        this._persistSyncState(sessionId, newlySynced, false)
      }
    }

    this.lastTurnEngine.set(sessionId, 'dsh')
    this.hadDshTurnsSinceLastIcode.set(sessionId, true)
    if (lastUserKey && this._lastDshUserKey.get(sessionId) !== lastUserKey) {
      this._lastDshUserKey.set(sessionId, lastUserKey)
      this.pendingDshTurnCount.set(sessionId, (this.pendingDshTurnCount.get(sessionId) || 0) + 1)
    } else if (!lastUserKey && (this.pendingDshTurnCount.get(sessionId) || 0) === 0) {
      this.pendingDshTurnCount.set(sessionId, 1)
    }
  }

  _buildDshContextHandoff(sessionId, messages, newUserMessages) {
    if (!Array.isArray(messages) || messages.length === 0) {
      return { text: '', syncedIds: [], turnCount: 0, messageCount: 0, pureIcodeSync: false }
    }
    const firstNew = Array.isArray(newUserMessages) && newUserMessages.length > 0 ? newUserMessages[0] : null
    let cutoff = messages.length
    if (firstNew) {
      const idx = messages.indexOf(firstNew)
      if (idx >= 0) cutoff = idx
      else if (firstNew.id) {
        const byId = messages.findIndex(m => m?.id === firstNew.id)
        if (byId >= 0) cutoff = byId
      }
    }

    const synced = this._ensureSyncedSet(sessionId)
    const prior = []
    for (let i = 0; i < cutoff; i++) {
      const msg = messages[i]
      if (!isConversationalMessage(msg)) continue
      prior.push({ key: this._messageKey(msg, i), msg })
    }

    if (prior.length === 0) {
      return { text: '', syncedIds: [], turnCount: 0, messageCount: 0, pureIcodeSync: false }
    }

    // Pure iCode continuation without any intervening DSH turn: mark prior
    // iCode-produced messages as synced and inject zero handoff overhead.
    if (this.lastTurnEngine.get(sessionId) === 'icode' && !this.hadDshTurnsSinceLastIcode.get(sessionId)) {
      const newlyMarked = []
      for (const item of prior) {
        if (!synced.has(item.key)) {
          synced.add(item.key)
          newlyMarked.push(item.key)
        }
      }
      return { text: '', syncedIds: newlyMarked, turnCount: 0, messageCount: 0, pureIcodeSync: true }
    }

    const unsynced = prior.filter(item => !synced.has(item.key))
    if (unsynced.length === 0) {
      return { text: '', syncedIds: [], turnCount: 0, messageCount: 0, pureIcodeSync: false }
    }

    return {
      text: formatDshContextHandoff(unsynced),
      syncedIds: unsynced.map(item => item.key),
      turnCount: countTurns(unsynced),
      messageCount: unsynced.length,
      pureIcodeSync: false,
    }
  }

  getSessionMeta(sessionId) {
    if (!sessionId) return null
    const meta = this.sessionMeta.get(sessionId)
    if (!meta) return null
    return {
      ...meta,
      active: this.activeTurns.has(sessionId),
    }
  }

  interceptStream(options, next) {
    if (options?.purpose !== undefined) return next()
    const agents = this.ctx?.get?.('agents')
    const agent = safeCall(() => agents?.currentInitiator?.())
      ?? (options?.sessionId ? safeCall(() => agents?.get?.(options.sessionId)) : undefined)
    if (!agent) return next()
    const sessionId = agent.id || options?.sessionId || agent.session?.id
    if (!this.isIcodeAgent(agent)) {
      if (sessionId) {
        this._onDshStreamPassThrough(sessionId, options)
      }
      return next()
    }
    return this.runStepStream(agent, options)
  }

  onToolResult(exec, result) {
    const agentId = exec?.agent?.id
    if (!agentId || !exec?.callId) return
    const turn = this.activeTurns.get(agentId)
    if (!turn || turn.done) return
    if (turn.pendingDshCalls.has(exec.callId)) {
      turn.completedDshResults.set(exec.callId, result)
    }
  }

  onSessionEvent(session, event) {
    const sessionId = session?.id
    if (!sessionId || !event) return
    if (event.type === 'permission/preset' || event.type === 'sandbox/mode' || event.type === 'approval/policy') {
      if (!this._syncingPermission.has(sessionId)) {
        this._schedulePermissionSync(sessionId)
      }
      return
    }
    if (event.type === 'session/title') {
      if (this._syncingTitle.has(sessionId)) return
      const agent = safeCall(() => this.ctx?.get?.('agents')?.get?.(sessionId))
      if (!(this.isIcodeAgent(agent) || this.sessionMeta.has(sessionId))) {
        return
      }
      const title = typeof event.data?.title === 'string' ? event.data.title.trim() : ''
      const isCustom = event.data?.source?.kind === 'user'
      if (title) {
        const prev = this.sessionMeta.get(sessionId) || { sessionId }
        this.sessionMeta.set(sessionId, { ...prev, title, titleCustom: isCustom })
      }
      if (typeof this.worker?.call === 'function') {
        Promise.resolve()
          .then(() => this.worker.call('bridge/setTitle', { sessionId, title, custom: isCustom }))
          .catch(error => {
            this.logger?.debug?.('[dsh-icode] bridge/setTitle skipped: ' + (error?.message || String(error)))
          })
      }
      return
    }
    if (event.type === 'workspace-root/change' || event.type === 'working-directory/change') {
      const cwd = typeof event.data?.cwd === 'string' ? event.data.cwd.trim() : ''
      if (cwd) {
        const prev = this.sessionMeta.get(sessionId)
        if (prev) this.sessionMeta.set(sessionId, { ...prev, cwd })
        const agent = safeCall(() => this.ctx?.get?.('agents')?.get?.(sessionId))
        if (
          !this.activeTurns.has(sessionId)
          && typeof this.worker?.call === 'function'
          && (this.isIcodeAgent(agent) || this.sessionMeta.has(sessionId))
        ) {
          Promise.resolve()
            .then(() => this.worker.call('bridge/setCwd', { sessionId, cwd }))
            .catch(error => {
              this.logger?.debug?.('[dsh-icode] bridge/setCwd skipped: ' + (error?.message || String(error)))
            })
        }
      }
      return
    }
    if (event.type === 'agent-preset/selected') {
      if (this._syncingPreset.has(sessionId)) return
      const preset = typeof event.data?.agentPreset === 'string' ? event.data.agentPreset : ''
      if (!preset) return
      const nextEngine = preset === 'icode' ? 'icode' : 'dsh'
      if (nextEngine !== 'icode' && !this.engineOverrides.has(sessionId) && !this.sessionMeta.has(sessionId)) {
        return
      }
      this.engineOverrides.set(sessionId, nextEngine)
      this._localOverrideSessions.add(sessionId)
      queueMicrotask(async () => {
        if (!this._installed || this.activeTurns.has(sessionId)) return
        const agent = safeCall(() => this.ctx?.get?.('agents')?.get?.(sessionId))
        if (!agent) return
        const curModel = safeCall(() => agent?.model?.current?.())
        const modelMismatch =
          (nextEngine === 'icode' && curModel?.provider !== 'icode')
          || (nextEngine === 'dsh' && curModel?.provider === 'icode')
        if (modelMismatch) {
          await this._switchPairedModel(agent, sessionId, nextEngine)
        }
        const cwd = this._resolveCwd(agent)
        const mode = nextEngine === 'icode' ? this.resolveEffectiveIcodeMode(agent) : undefined
        const dshPerm = nextEngine === 'icode' ? this.readDshPermissionState(agent) : null
        if (dshPerm && (!this.explicitIcodeMode.has(sessionId) || this.lastSyncedDshPermission.get(sessionId) !== dshPerm.key)) {
          this.lastSyncedDshPermission.set(sessionId, dshPerm.key)
        }
        const mem = this._ensureModelMemory(sessionId)
        if (typeof this.worker?.call === 'function') {
          try {
            await this.worker.call('bridge/setEngine', {
              sessionId,
              engine: nextEngine,
              ...(cwd ? { cwd } : {}),
              ...(mode ? { mode } : {}),
              ...(mem.lastDshModel ? { lastDshModel: mem.lastDshModel } : {}),
              ...(mem.lastIcodeModel ? { lastIcodeModel: mem.lastIcodeModel } : {}),
            })
          } catch {}
          if (nextEngine === 'icode') {
            const dshTitle = this.readDshTitle(agent)
            if (dshTitle?.title) {
              Promise.resolve()
                .then(() => this.worker.call('bridge/setTitle', {
                  sessionId,
                  title: dshTitle.title,
                  custom: dshTitle.custom,
                }))
                .catch(() => {})
            }
          }
        }
        const status = this.getContextStatus(sessionId, agent)
        this.broadcastSse?.('icode/engine-changed', { ...status, sessionId, engine: nextEngine })
        if (nextEngine === 'icode' && mode) {
          this.broadcastSse?.('icode/bridge-state', { sessionId, mode })
        }
      })
      return
    }
    if (event.type === 'model/selection' && event.data) {
      this._rememberModel(sessionId, event.data)
      if (
        event.data.provider === 'icode'
        && typeof event.data.model === 'string'
        && event.data.model
        && !this.activeTurns.has(sessionId)
        && typeof this.worker?.call === 'function'
      ) {
        const agent = safeCall(() => this.ctx?.get?.('agents')?.get?.(sessionId))
        if (this.isIcodeAgent(agent) || this.sessionMeta.has(sessionId)) {
          const cwd = this._resolveCwd(agent)
          Promise.resolve()
            .then(() => this.worker.call('bridge/setModel', {
              sessionId,
              model: event.data.model,
              ...(cwd ? { cwd } : {}),
            }))
            .catch(error => {
              this.logger?.debug?.('[dsh-icode] bridge/setModel sync skipped: ' + (error?.message || String(error)))
            })
        }
      }
      return
    }
    const turn = this.activeTurns.get(sessionId)
    if (turn) {
      const producedId =
        (event.type === 'user/message' ? event.data?.id : undefined)
        ?? ((event.type === 'assistant/message' || event.type === 'tool/result') ? event.data?.message?.id : undefined)
        ?? event.data?.id
        ?? event.message?.id
        ?? (typeof event.id === 'string' ? event.id : undefined)
      if (typeof producedId === 'string' && producedId) {
        turn.producedMsgIds.add(producedId)
      }
    }
    if (event.type === 'assistant/message' || event.type === 'tool/result') {
      const msg = event.data?.message
      const msgId = msg?.id
      if (typeof msgId === 'string' && msgId && this.lastTurnEngine.get(sessionId) === 'icode') {
        const agent = safeCall(() => this.ctx?.get?.('agents')?.get?.(sessionId))
        if (this.getEffectiveEngine(agent, sessionId) === 'icode') {
          const synced = this._ensureSyncedSet(sessionId)
          if (!synced.has(msgId)) {
            synced.add(msgId)
            this._persistSyncState(sessionId, [msgId], false)
          }
        }
      }
    }
    if (event.type !== 'turn/end') return
    if (!this.activeTurns.has(sessionId)) return
    this.cleanupTurn(sessionId, 'DSH turn ended', { sendCancel: true })
  }

  _ensureNativeWaiter(turn, callId) {
    let waiter = turn.nativeWaiters.get(callId)
    if (waiter) return waiter
    const deferred = Promise.withResolvers()
    waiter = {
      promise: deferred.promise,
      resolve: deferred.resolve,
      settled: false,
      outcome: null,
    }
    turn.nativeWaiters.set(callId, waiter)
    return waiter
  }

  _resolveNativeTool(turn, event) {
    const callId = event?.callId ?? event?.call_id ?? event?.id
    if (!callId) return
    const outcome = {
      result: event.result !== undefined ? event.result : (event.text ?? event.output ?? ''),
      isError: Boolean(event.isError ?? event.is_error ?? event.failed),
      ...(Number.isSafeInteger(event.exitCode) ? { exitCode: event.exitCode } : {}),
      ...(Number.isSafeInteger(event.exit_code) && !Number.isSafeInteger(event.exitCode) ? { exitCode: event.exit_code } : {}),
      ...(event.meta !== undefined ? { meta: event.meta } : {}),
    }
    const existing = turn.nativeWaiters.get(callId)
    if (existing) {
      if (existing.settled) return
      existing.settled = true
      existing.outcome = outcome
      existing.resolve(outcome)
      return
    }
    turn.nativeWaiters.set(callId, {
      promise: Promise.resolve(outcome),
      resolve() {},
      settled: true,
      outcome,
    })
  }

  async _handleApprovalRequest(turn, event) {
    const requestId = event?.requestId ?? event?.request_id
    if (!requestId) return
    const replyKind = event.kind === 'hook' ? 'hook' : 'approval'
    const approval = this.ctx?.get?.('approval')
    if (!approval || typeof approval.request !== 'function') {
      if (!turn.done) {
        this.worker.sendBridgeReply({
          sessionId: turn.sessionId,
          requestId,
          replyKind,
          approved: false,
        })
      }
      return
    }
    const ac = new AbortController()
    turn.approvalControllers.set(requestId, ac)
    try {
      const curPolicy = safeCall(() => approval.overrideOf?.(turn.agent?.session)) ?? approval.config?.policy
      if (curPolicy === 'never' && this.resolveEffectiveIcodeMode(turn.agent) !== 'bypass') {
        this.syncIcodeModeToDsh(turn.sessionId, 'manual')
      }
      const outcome = await approval.request({
        agent: turn.agent,
        toolName: String(event.toolName ?? event.tool_name ?? 'icode_tool'),
        ...(event.callId ?? event.call_id ? { callId: event.callId ?? event.call_id } : {}),
        ...(event.reason ? { reason: String(event.reason) } : {}),
        signal: ac.signal,
      })
      if (!turn.done && !ac.signal.aborted) {
        this.worker.sendBridgeReply({
          sessionId: turn.sessionId,
          requestId,
          replyKind,
          approved: outcome === 'allowed-once',
        })
      }
    } catch (error) {
      this.logger?.warn?.('[dsh-icode] approval request failed: ' + (error?.message || String(error)))
      if (!turn.done && !ac.signal.aborted) {
        this.worker.sendBridgeReply({
          sessionId: turn.sessionId,
          requestId,
          replyKind,
          approved: false,
        })
      }
    } finally {
      turn.approvalControllers.delete(requestId)
    }
  }

  _handleApprovalDismiss(turn, event) {
    const requestId = event?.requestId ?? event?.request_id
    if (!requestId) return
    const ac = turn.approvalControllers.get(requestId)
    if (ac) {
      turn.approvalControllers.delete(requestId)
      ac.abort(new Error('Approval dismissed'))
    }
  }

  async _handleUserQuestion(turn, event) {
    const requestId = event?.requestId ?? event?.request_id
    if (!requestId) return
    const userQuestions = this.ctx?.get?.('userQuestions')
    const questions = Array.isArray(event.questions) ? event.questions : []
    if (!userQuestions || typeof userQuestions.ask !== 'function' || questions.length === 0) {
      if (!turn.done) {
        this.worker.sendBridgeReply({
          sessionId: turn.sessionId,
          requestId,
          replyKind: 'question',
          cancelled: true,
        })
      }
      return
    }
    const ac = new AbortController()
    turn.questionControllers.set(requestId, ac)
    try {
      const answer = await userQuestions.ask({
        agent: turn.agent,
        questions,
        signal: ac.signal,
      })
      if (!turn.done && !ac.signal.aborted) {
        this.worker.sendBridgeReply({
          sessionId: turn.sessionId,
          requestId,
          replyKind: 'question',
          answers: Array.isArray(answer?.answers) ? answer.answers : [],
          cancelled: false,
        })
      }
    } catch (error) {
      this.logger?.warn?.('[dsh-icode] user question failed: ' + (error?.message || String(error)))
      if (!turn.done && !ac.signal.aborted) {
        this.worker.sendBridgeReply({
          sessionId: turn.sessionId,
          requestId,
          replyKind: 'question',
          cancelled: true,
        })
      }
    } finally {
      turn.questionControllers.delete(requestId)
    }
  }

  _handleQuestionDismiss(turn, event) {
    const requestId = event?.requestId ?? event?.request_id
    if (!requestId) return
    const ac = turn.questionControllers.get(requestId)
    if (ac) {
      turn.questionControllers.delete(requestId)
      ac.abort(new Error('User question dismissed'))
    }
  }

  _computeDshTools(optionsTools) {
    if (this.safeMode) return []
    const config = this.getToolsConfig?.() || {}
    if (config.enabled === false) return []
    const allow = Array.isArray(config.allow) ? new Set(config.allow) : null
    const deny = new Set(Array.isArray(config.deny) ? config.deny : [])
    const visible = []
    for (const tool of Array.isArray(optionsTools) ? optionsTools : []) {
      if (!tool || typeof tool.name !== 'string') continue
      if (NATIVE_TOOL_NAMES.has(tool.name) || tool.name === FALLBACK_NATIVE_TOOL) continue
      if (deny.has(tool.name)) continue
      if (allow && !allow.has(tool.name)) continue
      visible.push({
        name: tool.name,
        description: tool.description ?? '',
        parameters: tool.parameters ?? { type: 'object', properties: {} },
      })
    }
    return visible
  }

  _extractNewUserMessages(messages, seenMessageIds) {
    if (!Array.isArray(messages) || messages.length === 0) return []
    let lastAssistantIndex = -1
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i]?.role === 'assistant') {
        lastAssistantIndex = i
        break
      }
    }
    const fresh = []
    for (let i = lastAssistantIndex + 1; i < messages.length; i++) {
      const msg = messages[i]
      if (!msg || msg.role !== 'user') continue
      if (msg.source?.kind === 'runtime-context' || msg.source?.kind === 'user-approval') continue
      if (msg.id && seenMessageIds.has(msg.id)) continue
      if (msg.id) seenMessageIds.add(msg.id)
      fresh.push(msg)
    }
    return fresh
  }

  async _extractPromptPayload(userMessages, signal) {
    const attachments = this.ctx?.get?.('attachments')
    const textParts = []
    const images = []
    const files = []
    for (const msg of userMessages) {
      for (const block of Array.isArray(msg.content) ? msg.content : []) {
        if (!block || typeof block !== 'object') continue
        if (block.type === 'text') {
          if (typeof block.text === 'string' && block.text.length > 0) textParts.push(block.text)
        } else if (block.type === 'image') {
          const ref = block.attachment
          if (ref && !block.offloaded && typeof attachments?.readImage === 'function') {
            try {
              const stored = await attachments.readImage(ref, signal)
              images.push({
                data: Buffer.from(stored.data).toString('base64'),
                mediaType: stored.ref?.mediaType || ref.mediaType || 'image/png',
                name: stored.ref?.name || ref.name || 'image',
              })
              continue
            } catch {
              // Fall back to placeholder text when bytes cannot be read.
            }
          }
          const imgPath = ref ? safeCall(() => attachments?.imageHostPath?.(ref)) : undefined
          const label = [ref?.name || 'image', imgPath].filter(Boolean).join(' · ')
          textParts.push(`[Image: ${label}]`)
        } else if (block.type === 'file') {
          const ref = block.attachment
          if (!ref) continue
          const hostPath = safeCall(() => attachments?.fileHostPath?.(ref))
          if (hostPath) {
            files.push({
              path: hostPath,
              name: ref.name || basename(hostPath),
              bytes: typeof ref.bytes === 'number' ? ref.bytes : 0,
            })
          } else {
            textParts.push(`[File: ${ref.name || 'file'} (${ref.bytes ?? 0} bytes)]`)
          }
        }
      }
    }
    return {
      prompt: textParts.join('\n\n'),
      images,
      files,
    }
  }

  async _serializeDshToolResult(result, signal) {
    if (!result) {
      return { error: 'DSH tool result unavailable', modelVisible: true }
    }
    if (result.isError) {
      return { error: formatToolError(result), modelVisible: true }
    }
    const attachments = this.ctx?.get?.('attachments')
    const content = []
    let remaining = MAX_TOOL_ATTACHMENT_BYTES
    for (const part of Array.isArray(result.content) ? result.content : []) {
      if (!part || typeof part !== 'object') continue
      if (part.type === 'text') {
        content.push({ type: 'text', text: String(part.text ?? '') })
        continue
      }
      if (part.type !== 'image' && part.type !== 'file') continue
      const ref = part.attachment
      if (!ref) continue
      const isImage = part.type === 'image'
      if (isImage && !part.offloaded && typeof attachments?.readImage === 'function' && (ref.bytes ?? 0) <= remaining) {
        try {
          const image = await attachments.readImage(ref, signal)
          remaining -= image.data.byteLength
          content.push({
            type: 'image',
            name: image.ref?.name || ref.name || 'image',
            mediaType: image.ref?.mediaType || ref.mediaType || 'image/png',
            data: Buffer.from(image.data).toString('base64'),
          })
          continue
        } catch {
          // Fall through to host path summary.
        }
      }
      const hostPath = isImage
        ? safeCall(() => attachments?.imageHostPath?.(ref))
        : safeCall(() => attachments?.fileHostPath?.(ref))
      if (!hostPath && !isImage && typeof attachments?.readFileStream === 'function' && (ref.bytes ?? 0) <= remaining) {
        try {
          const chunks = []
          let size = 0
          for await (const chunk of attachments.readFileStream(ref, signal)) {
            size += chunk.byteLength
            if (size > remaining) {
              chunks.length = 0
              break
            }
            chunks.push(chunk)
          }
          if (chunks.length > 0) {
            remaining -= size
            content.push({
              type: 'file',
              name: ref.name || 'file',
              data: Buffer.concat(chunks).toString('base64'),
            })
            continue
          }
        } catch {
          // Fall through to text summary.
        }
      }
      const summary = [ref.name || part.type, `${ref.bytes ?? 0} bytes`, hostPath].filter(Boolean).join(' · ')
      content.push({ type: 'text', text: summary })
    }
    const meta = result.meta !== undefined && result.meta !== null ? result.meta : undefined
    if (content.some(p => p.type !== 'text') || meta !== undefined) {
      return { result: { content, ...(meta !== undefined ? { meta } : {}) } }
    }
    return { result: content.map(p => p.text).join('\n') || 'Tool completed without text output.' }
  }

  _fallbackToolResultFromMessages(messages, callId) {
    if (!Array.isArray(messages)) return null
    for (let i = messages.length - 1; i >= 0; i--) {
      const msg = messages[i]
      if (msg?.role === 'tool' && msg.toolCallId === callId) {
        return {
          isError: Boolean(msg.isError),
          content: Array.isArray(msg.content) ? msg.content : [],
        }
      }
    }
    return null
  }

  _resolveCwd(agent) {
    const wd = this.ctx?.get?.('workingDirectory')
    return safeCall(() => wd?.get?.(agent.session))
      || safeCall(() => wd?.cwdOf?.(agent.session))
      || agent?.session?.header?.cwd
      || workingDirectory()
  }

  cleanupTurn(sessionId, reason = 'Cancelled', { sendCancel = false } = {}) {
    const turn = this.activeTurns.get(sessionId)
    if (!turn) return
    this.activeTurns.delete(sessionId)
    if (turn.done) return
    turn.done = true

    for (const ac of turn.approvalControllers.values()) {
      try { ac.abort(new Error(reason)) } catch {}
    }
    turn.approvalControllers.clear()

    for (const ac of turn.questionControllers.values()) {
      try { ac.abort(new Error(reason)) } catch {}
    }
    turn.questionControllers.clear()

    for (const waiter of turn.nativeWaiters.values()) {
      if (!waiter.settled) {
        waiter.settled = true
        waiter.outcome = { isError: true, result: reason }
        waiter.resolve(waiter.outcome)
      }
    }
    turn.nativeWaiters.clear()

    for (const pending of turn.pendingDshCalls.values()) {
      try {
        this.worker.sendToolResult(pending.bridgeId, { error: reason, modelVisible: true })
      } catch {}
    }
    turn.pendingDshCalls.clear()
    turn.completedDshResults.clear()

    if (sendCancel) {
      Promise.resolve()
        .then(() => this.worker.call('bridge/cancel', { sessionId }))
        .catch(() => {})
    }

    try { turn.closeStream?.() } catch {}
    turn.closeStream = null
    turn.queue.close()
  }

  async *runStepStream(agent, options) {
    const sessionId = agent.id
    const signal = options?.signal

    if (signal?.aborted) {
      if (this.activeTurns.has(sessionId)) {
        this.cleanupTurn(sessionId, 'Cancelled', { sendCancel: true })
      }
      yield {
        type: 'finish',
        reason: { kind: 'aborted', failure: { code: 'ABORTED', message: 'Cancelled' } },
      }
      return
    }

    let turn = this.activeTurns.get(sessionId)
    if (!turn || turn.done) {
      if (turn) this.cleanupTurn(sessionId, 'Superseded', { sendCancel: false })
      const allInitialMessages = Array.isArray(options?.messages) ? options.messages : []
      turn = {
        sessionId,
        agent,
        closeStream: null,
        queue: new AsyncEventQueue(),
        pendingDshCalls: new Map(),
        completedDshResults: new Map(),
        nativeWaiters: new Map(),
        approvalControllers: new Map(),
        questionControllers: new Map(),
        seenMessageIds: new Set(),
        producedMsgIds: new Set(),
        seenMessageCount: allInitialMessages.length,
        lastUsage: null,
        done: false,
      }
      const newUserMessages = this._extractNewUserMessages(options?.messages, turn.seenMessageIds)
      let payload
      try {
        payload = await this._extractPromptPayload(newUserMessages, signal)
      } catch (error) {
        if (signal?.aborted) {
          yield {
            type: 'finish',
            reason: { kind: 'aborted', failure: { code: 'ABORTED', message: 'Cancelled' } },
          }
          return
        }
        yield {
          type: 'finish',
          reason: { kind: 'error', failure: { code: 'ICODE', message: error?.message || String(error) } },
        }
        return
      }
      if (signal?.aborted) {
        yield {
          type: 'finish',
          reason: { kind: 'aborted', failure: { code: 'ABORTED', message: 'Cancelled' } },
        }
        return
      }

      const handoff = this._buildDshContextHandoff(sessionId, options?.messages, newUserMessages)
      const allMessages = Array.isArray(options?.messages) ? options.messages : []
      const newUserKeys = newUserMessages.map(msg => {
        const idx = allMessages.indexOf(msg)
        return this._messageKey(msg, idx >= 0 ? idx : allMessages.length)
      })

      const dshTools = this._computeDshTools(options?.tools)
      const dshInstructions = extractDshInstructions(options)
      const dshRuntimeContext = extractLatestRuntimeContext(allMessages)
      const cwd = this._resolveCwd(agent)
      const model = options?.provider === 'icode' ? options.model : undefined
      const dshPerm = this.readDshPermissionState(agent)
      const effectiveMode = this.resolveEffectiveIcodeMode(agent)
      if (dshPerm && (!this.explicitIcodeMode.has(sessionId) || this.lastSyncedDshPermission.get(sessionId) !== dshPerm.key)) {
        this.lastSyncedDshPermission.set(sessionId, dshPerm.key)
      }
      const dshTitle = this.readDshTitle(agent)
      this.sessionMeta.set(sessionId, {
        sessionId,
        cwd,
        ...(model ? { model } : {}),
        ...(dshTitle?.title
          ? { title: dshTitle.title, titleCustom: dshTitle.custom }
          : (this.sessionMeta.get(sessionId)?.title ? { title: this.sessionMeta.get(sessionId).title } : {})),
      })

      this.activeTurns.set(sessionId, turn)
      try {
        turn.closeStream = this.worker.open(
          'bridge/turn',
          {
            sessionId,
            cwd,
            ...(model ? { model } : {}),
            ...(effectiveMode ? { mode: effectiveMode } : {}),
            ...(dshTitle?.title ? { title: dshTitle.title, titleCustom: dshTitle.custom } : {}),
            prompt: payload.prompt,
            ...(handoff.text ? { contextHandoff: handoff.text } : {}),
            images: payload.images,
            files: payload.files,
            dshTools,
            ...(dshInstructions.length > 0 ? { dshInstructions } : {}),
            ...(dshRuntimeContext ? { dshRuntimeContext } : {}),
          },
          {
            send: event => {
              if (!event || typeof event !== 'object') return
              if (event.type === 'native-tool-result') {
                this._resolveNativeTool(turn, event)
                return
              }
              if (event.type === 'approval-request') {
                void this._handleApprovalRequest(turn, event)
                return
              }
              if (event.type === 'approval-dismiss') {
                this._handleApprovalDismiss(turn, event)
                return
              }
              if (event.type === 'user-question') {
                void this._handleUserQuestion(turn, event)
                return
              }
              if (event.type === 'question-dismiss') {
                this._handleQuestionDismiss(turn, event)
                return
              }
              if (event.type === 'sandbox-denied') {
                this.logger?.warn?.('[dsh-icode] sandbox denied: ' + (event.reason || event.message || event.path || 'blocked'))
                return
              }
              if (event.type === 'title' && typeof event.title === 'string' && event.title) {
                const prev = this.sessionMeta.get(sessionId) || { sessionId, cwd }
                this.sessionMeta.set(sessionId, { ...prev, title: event.title })
                return
              }
              turn.queue.push(event)
            },
            end: () => turn.queue.push({ type: '__stream-end' }),
            fail: error => turn.queue.push({ type: '__stream-fail', error }),
          },
        )
      } catch (error) {
        this.cleanupTurn(sessionId, error?.message || String(error), { sendCancel: false })
        yield {
          type: 'finish',
          reason: { kind: 'error', failure: { code: 'ICODE', message: error?.message || String(error) } },
        }
        return
      }

      const synced = this._ensureSyncedSet(sessionId)
      const newlySynced = []
      for (const key of [...handoff.syncedIds, ...newUserKeys]) {
        if (key && !synced.has(key)) {
          synced.add(key)
          newlySynced.push(key)
        } else if (key && handoff.pureIcodeSync) {
          newlySynced.push(key)
        }
      }
      this.lastTurnEngine.set(sessionId, 'icode')
      this.hadDshTurnsSinceLastIcode.set(sessionId, false)
      this.pendingDshTurnCount.set(sessionId, 0)
      if (handoff.text) {
        this.contextHandoffs.set(sessionId, (this.contextHandoffs.get(sessionId) || 0) + 1)
      }
      if (newlySynced.length > 0 || handoff.text) {
        this._persistSyncState(sessionId, newlySynced, Boolean(handoff.text))
      }
    } else {
      // Step N+1: record intermediate iCode step messages, forward any steered user message, and flush DSH tool results.
      const stepMessages = Array.isArray(options?.messages) ? options.messages : []
      if (stepMessages.length > 0) {
        const synced = this._ensureSyncedSet(sessionId)
        const newlySynced = []
        for (let i = 0; i < stepMessages.length; i++) {
          const msg = stepMessages[i]
          if (!isConversationalMessage(msg)) continue
          const key = this._messageKey(msg, i)
          if (!synced.has(key)) {
            synced.add(key)
            newlySynced.push(key)
          }
        }
        if (newlySynced.length > 0) {
          this._persistSyncState(sessionId, newlySynced, false)
        }
      }
      const steered = this._extractNewUserMessages(options?.messages, turn.seenMessageIds)
      const userSteerText = steered
        .flatMap(msg => Array.isArray(msg.content) ? msg.content : [])
        .filter(block => block?.type === 'text' && typeof block.text === 'string' && block.text.length > 0)
        .map(block => block.text)
        .join('\n\n')
      const dynamicContext = extractStepContextUpdates(stepMessages, turn.seenMessageCount)
      turn.seenMessageCount = stepMessages.length
      const steerText = [userSteerText, dynamicContext].filter(Boolean).join('\n\n')
      if (steerText) {
        try {
          await this.worker.call('bridge/steer', { sessionId, text: steerText }, signal)
        } catch (error) {
          if (!signal?.aborted) {
            this.logger?.warn?.('[dsh-icode] bridge/steer failed: ' + (error?.message || String(error)))
          }
        }
      }

      const pendingEntries = [...turn.pendingDshCalls.entries()]
      const recordedResults = new Map(turn.completedDshResults)
      turn.pendingDshCalls.clear()
      turn.completedDshResults.clear()

      for (const [callId, pending] of pendingEntries) {
        const result = recordedResults.get(callId)
          ?? this._fallbackToolResultFromMessages(options?.messages, callId)
        let wirePayload
        try {
          wirePayload = await this._serializeDshToolResult(result, signal)
        } catch (error) {
          wirePayload = { error: error?.message || String(error), modelVisible: true }
        }
        this.worker.sendToolResult(pending.bridgeId, wirePayload)
      }
    }

    let cancelRequested = false
    const onAbort = () => {
      if (cancelRequested) return
      cancelRequested = true
      Promise.resolve()
        .then(() => this.worker.call('bridge/cancel', { sessionId }))
        .catch(() => {})
    }
    signal?.addEventListener('abort', onAbort, { once: true })

    let nextIndex = 0
    let openBlock = null
    let emittedAnswerText = false

    const closeOpenBlock = () => {
      if (!openBlock) return null
      const chunk = {
        type: 'block-end',
        index: openBlock.index,
        block: { type: openBlock.type, text: openBlock.text },
      }
      openBlock = null
      return chunk
    }

    try {
      while (true) {
        const next = await turn.queue.next(signal)
        if (next.kind === 'aborted') {
          this.cleanupTurn(sessionId, 'Cancelled', { sendCancel: !cancelRequested })
          yield {
            type: 'finish',
            reason: { kind: 'aborted', failure: { code: 'ABORTED', message: 'Cancelled' } },
          }
          return
        }
        if (next.kind === 'closed') {
          const ended = closeOpenBlock()
          if (ended) yield ended
          const usage = turn.lastUsage
          turn.lastUsage = null
          this.cleanupTurn(sessionId, 'Stream closed', { sendCancel: false })
          if (usage) yield { type: 'usage', usage }
          yield { type: 'finish', reason: { kind: 'stop' } }
          return
        }

        const event = next.value
        if (!event || typeof event !== 'object') continue

        if (event.type === 'delta') {
          const text = typeof event.text === 'string' ? event.text : ''
          if (!text) continue
          const blockType = event.channel === 'reasoning' || event.channel === 'thinking' ? 'reasoning' : 'text'
          if (openBlock && openBlock.type !== blockType) {
            const ended = closeOpenBlock()
            if (ended) yield ended
          }
          if (!openBlock) {
            const index = nextIndex++
            openBlock = { index, type: blockType, text: '' }
            yield { type: 'block-start', index, blockType }
          }
          openBlock.text += text
          if (blockType === 'text') emittedAnswerText = true
          yield {
            type: blockType === 'reasoning' ? 'reasoning-delta' : 'text-delta',
            index: openBlock.index,
            text,
          }
          continue
        }

        if (event.type === 'discard') {
          const ended = closeOpenBlock()
          if (ended) yield ended
          continue
        }

        if (event.type === 'sandbox-denied') {
          this.logger?.warn?.('[dsh-icode] sandbox denied: ' + (event.reason || event.message || event.path || 'blocked'))
          continue
        }

        if (event.type === 'usage') {
          const usage = normalizeUsage(event)
          if (usage) turn.lastUsage = usage
          continue
        }

        if (isToolEvent(event)) {
          const batch = [event]
          const deadline = Date.now() + COALESCE_WINDOW_MS
          while (true) {
            const remaining = deadline - Date.now()
            const peek = await turn.queue.nextWithTimeout(remaining, signal)
            if (peek.kind === 'aborted') {
              this.cleanupTurn(sessionId, 'Cancelled', { sendCancel: !cancelRequested })
              yield {
                type: 'finish',
                reason: { kind: 'aborted', failure: { code: 'ABORTED', message: 'Cancelled' } },
              }
              return
            }
            if (peek.kind !== 'item') break
            if (isToolEvent(peek.value)) {
              batch.push(peek.value)
            } else {
              turn.queue.unshift(peek.value)
              break
            }
          }

          const ended = closeOpenBlock()
          if (ended) yield ended

          for (const call of batch) {
            const callId = String(call.callId ?? call.call_id ?? call.id ?? randomUUID())
            const rawArgs = call.args !== undefined ? call.args : call.arguments
            if (call.type === 'dsh-tool-call') {
              const bridgeId = String(call.bridgeId ?? call.bridge_id ?? call.id ?? callId)
              const toolName = String(call.name || '')
              turn.pendingDshCalls.set(callId, { bridgeId, callId, name: toolName })
              const argsJson = typeof rawArgs === 'string' ? rawArgs : JSON.stringify(rawArgs ?? {})
              const index = nextIndex++
              yield { type: 'block-start', index, blockType: 'tool-call' }
              yield { type: 'tool-call-delta', index, id: callId, name: toolName, argumentsDelta: argsJson }
              yield { type: 'block-end', index, block: { type: 'tool-call', id: callId, name: toolName, arguments: argsJson } }
            } else {
              const parsedArgs = parseMaybeJsonArgs(rawArgs)
              const mapped = mapNativeToolCall(String(call.name || ''), parsedArgs)
              this._ensureNativeWaiter(turn, callId)
              const argsJson = typeof mapped.args === 'string' ? mapped.args : JSON.stringify(mapped.args ?? {})
              const index = nextIndex++
              yield { type: 'block-start', index, blockType: 'tool-call' }
              yield { type: 'tool-call-delta', index, id: callId, name: mapped.toolName, argumentsDelta: argsJson }
              yield { type: 'block-end', index, block: { type: 'tool-call', id: callId, name: mapped.toolName, arguments: argsJson } }
            }
          }

          yield { type: 'finish', reason: { kind: 'tool-calls' } }
          return
        }

        if (event.type === '__stream-fail') {
          const message = event.error?.message || String(event.error || 'iCode turn failed')
          this.cleanupTurn(sessionId, message, { sendCancel: false })
          if (signal?.aborted) {
            yield {
              type: 'finish',
              reason: { kind: 'aborted', failure: { code: 'ABORTED', message: 'Cancelled' } },
            }
          } else {
            yield {
              type: 'finish',
              reason: { kind: 'error', failure: { code: 'ICODE', message } },
            }
          }
          return
        }

        if (event.type === '__stream-end' || event.type === 'turn-end') {
          const status = event.type === '__stream-end' ? 'completed' : (event.status || 'completed')
          const usage = event.usage ? normalizeUsage(event.usage) : turn.lastUsage
          turn.lastUsage = null

          if (status === 'cancelled' || signal?.aborted) {
            const message = event.error || 'Cancelled'
            this.cleanupTurn(sessionId, message, { sendCancel: false })
            yield {
              type: 'finish',
              reason: { kind: 'aborted', failure: { code: 'ABORTED', message } },
            }
            return
          }

          if (status === 'error') {
            const message = event.error || event.message || 'iCode turn failed'
            this.cleanupTurn(sessionId, message, { sendCancel: false })
            yield {
              type: 'finish',
              reason: { kind: 'error', failure: { code: 'ICODE', message } },
            }
            return
          }

          const finalText = event.finalText ?? event.final_text
          if (!emittedAnswerText && typeof finalText === 'string' && finalText.length > 0) {
            const ended = closeOpenBlock()
            if (ended) yield ended
            const index = nextIndex++
            yield { type: 'block-start', index, blockType: 'text' }
            yield { type: 'text-delta', index, text: finalText }
            yield { type: 'block-end', index, block: { type: 'text', text: finalText } }
            emittedAnswerText = true
          } else {
            const ended = closeOpenBlock()
            if (ended) yield ended
          }

          this.cleanupTurn(sessionId, 'Completed', { sendCancel: false })
          if (usage) yield { type: 'usage', usage }
          yield { type: 'finish', reason: { kind: 'stop' } }
          return
        }
      }
    } finally {
      signal?.removeEventListener('abort', onAbort)
    }
  }
}
