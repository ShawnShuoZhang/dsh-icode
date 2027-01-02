// Context handoff helpers for incremental DSH <-> iCode session continuity.
//
// Extracts conversational turns executed by DSH, deduplicates them via stable
// message keys, and serializes a bounded `<dsh_context_handoff>` XML block
// whenever a session switches from DSH to iCode.

import { createHash } from 'node:crypto'
import {
  classifyUserMessage,
  extractDshInstructions,
  extractLatestRuntimeContext,
  extractStepContextUpdates,
  parseMaybeJsonArgs,
  safeCall,
} from './bridge-utils.js'

export { extractDshInstructions, extractLatestRuntimeContext, extractStepContextUpdates }

export const MAX_HANDOFF_CHARS = 28000
const RECENT_HANDOFF_TURNS = 6
const MAX_RECENT_MSG_CHARS = 4000
const MAX_COMPACT_MSG_CHARS = 400
const MAX_TOOL_ARGS_CHARS = 240
const MAX_TOOL_RESULT_CHARS = 800

const FILE_PATH_ARG_KEYS = [
  'file_path', 'path', 'filePath', 'target', 'old_path', 'new_path', 'oldPath', 'newPath', 'filename',
]
const PRIORITY_ARG_KEYS = [
  'file_path', 'path', 'filePath', 'command', 'cmd', 'pattern', 'query', 'regex', 'url', 'target', 'description',
]

export function truncateText(text, max) {
  const str = String(text ?? '')
  if (str.length <= max) return str
  if (max <= 1) return str.slice(0, max)
  return str.slice(0, max - 1) + '…'
}

export function isConversationalMessage(msg) {
  if (!msg || typeof msg !== 'object') return false
  if (msg.role === 'user') return classifyUserMessage(msg) === 'human'
  return msg.role === 'assistant' || msg.role === 'tool'
}

export function messageKey(msg, index) {
  if (msg?.id !== undefined && msg.id !== null && String(msg.id).length > 0) {
    return String(msg.id)
  }
  const digest = createHash('sha1')
    .update(safeCall(() => JSON.stringify(msg?.content ?? '')) || '')
    .digest('hex')
    .slice(0, 12)
  return `${msg?.role || 'unknown'}:${index}:${digest}`
}

export function readSessionMessages(agent) {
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
  return { text: textParts.join('\n').trim(), toolCalls, inlineToolResults }
}

export function groupMessagesIntoTurns(items) {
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

export function countTurns(items) {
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

export function formatDshContextHandoff(unsyncedItems, maxChars = MAX_HANDOFF_CHARS) {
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
  let remaining = Math.max(0, maxChars - overhead)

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
      omittedRecent = i
      break
    } else {
      omittedRecent = i + 1
      break
    }
  }

  const chosenOlder = []
  let omittedOlder = 0
  if (olderRendered.length > 0) {
    if (omittedRecent > 0) {
      omittedOlder = olderRendered.length
    } else {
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
  }

  const totalOmitted = omittedOlder + omittedRecent
  const bodySections = []
  if (totalOmitted > 0) {
    bodySections.push(`[... ${totalOmitted} earlier DSH turn(s) omitted to fit context budget]`)
  }
  if (chosenOlder.length > 0) bodySections.push(...chosenOlder)
  if (chosenRecent.length > 0) bodySections.push(...chosenRecent)

  const assembled = `${header}\n\n${bodySections.join('\n\n')}${footer}`
  return assembled.length > maxChars
    ? `${assembled.slice(0, maxChars - footer.length - 1)}…${footer}`
    : assembled
}

export function buildDshContextHandoff({
  messages,
  newUserMessages,
  syncedSet,
  pureIcodeContinuation = false,
  maxChars = MAX_HANDOFF_CHARS,
}) {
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

  let lastCompletedEnd = 0
  for (let i = cutoff - 1; i >= 0; i--) {
    const role = messages[i]?.role
    if (role === 'assistant' || role === 'tool') {
      lastCompletedEnd = i + 1
      break
    }
  }
  const effectiveCutoff = pureIcodeContinuation ? cutoff : lastCompletedEnd

  const prior = []
  for (let i = 0; i < effectiveCutoff; i++) {
    const msg = messages[i]
    if (!isConversationalMessage(msg)) continue
    prior.push({ key: messageKey(msg, i), msg })
  }

  if (prior.length === 0) {
    return { text: '', syncedIds: [], turnCount: 0, messageCount: 0, pureIcodeSync: false }
  }

  // Pure iCode continuation without any intervening DSH turn: mark prior
  // iCode-produced messages as synced and inject zero handoff overhead.
  if (pureIcodeContinuation) {
    const newlyMarked = []
    for (const item of prior) {
      if (!syncedSet.has(item.key)) {
        syncedSet.add(item.key)
        newlyMarked.push(item.key)
      }
    }
    return { text: '', syncedIds: newlyMarked, turnCount: 0, messageCount: 0, pureIcodeSync: true }
  }

  const unsynced = prior.filter(item => !syncedSet.has(item.key))
  if (unsynced.length === 0) {
    return { text: '', syncedIds: [], turnCount: 0, messageCount: 0, pureIcodeSync: false }
  }

  return {
    text: formatDshContextHandoff(unsynced, maxChars),
    syncedIds: unsynced.map(item => item.key),
    turnCount: countTurns(unsynced),
    messageCount: unsynced.length,
    pureIcodeSync: false,
  }
}
