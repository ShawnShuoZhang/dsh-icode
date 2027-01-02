// Native iCode built-in tool mirrors for DSH 0.4 (Mode 1).
//
// Each tool registers on `ctx.tools` inside `preset-icode` so DSH's official
// ReactLoopAgent, session log, and UI tool cards present iCode's native tool
// executions natively while iCode executes them in Python.

import { BridgeRegistry, sanitizeJson } from './bridge-utils.js'

export const name = 'dsh-icode-native-tools'
export const inject = ['tools']
export { sanitizeJson }

export const FALLBACK_NATIVE_TOOL = 'icode_native_tool'

export const STANDARD_CODER_TOOLS = Object.freeze([
  'read',
  'write',
  'edit',
  'multi_edit',
  'glob',
  'grep',
  'bash',
  'pwsh',
  'ask_user_question',
  'todo_write',
])

const NATIVE_TOOL_LIST = Object.freeze([
  'read_file',
  'edit_file',
  'write_file',
  'glob',
  'grep',
  'bash',
  'zsh',
  'pwsh',
  'git_bash',
  'todo_write',
  'ask_user',
  'sub_agent',
  'view_image',
  'convert_document',
  'sleep',
  'list_workspace_dirs',
  'delete_session_tmp',
  'compress_context',
  'list_compressed_contexts',
  'recall_context',
  'load_skill',
  'read_skill_resource',
  'run_skill_script',
])

export const NATIVE_TOOL_NAMES = new Set(NATIVE_TOOL_LIST)

export function mapNativeToolCall(toolName, args) {
  if (typeof toolName === 'string' && NATIVE_TOOL_NAMES.has(toolName)) {
    return { toolName, args }
  }
  return {
    toolName: FALLBACK_NATIVE_TOOL,
    args: { tool: toolName, args },
  }
}

const OUTPUT_SCHEMA = Object.freeze({
  type: 'object',
  properties: {
    text: { type: 'string' },
    exitCode: { type: 'integer' },
  },
  additionalProperties: true,
})

const PARAMETERS_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: true,
})

const SHELL_TOOL_NAMES = new Set(['bash', 'zsh', 'pwsh', 'git_bash'])

function asRecord(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

function pickString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.length > 0) return value
  }
  return ''
}

function pickRawString(...values) {
  for (const value of values) {
    if (typeof value === 'string') return value
  }
  return undefined
}

function pickLineNumber(...values) {
  for (const value of values) {
    if (typeof value === 'number' && Number.isInteger(value) && value >= 1) return value
  }
  return undefined
}

function extractResultText(result) {
  if (!Array.isArray(result?.content)) return ''
  return result.content
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
}

function extractInteger(record, keys) {
  if (!record || typeof record !== 'object') return undefined
  for (const key of keys) {
    const val = record[key]
    if (typeof val === 'number' && Number.isSafeInteger(val)) return Object.is(val, -0) ? 0 : val
  }
  return undefined
}

function extractExitCodeFromResult(result, text) {
  const metaCode = extractInteger(result?.meta, ['exitCode', 'exit_code', 'returncode', 'return_code'])
  if (metaCode !== undefined) return metaCode
  if (typeof text === 'string') {
    const match = text.match(/(?:^|\n)\[exit code:\s*(-?\d+)\]\s*$/i)
      || text.match(/(?:^|\n)Exit code:\s*(-?\d+)\s*$/i)
    if (match) {
      const parsed = Number.parseInt(match[1], 10)
      if (Number.isSafeInteger(parsed)) return parsed
    }
  }
  return undefined
}

function validDiffsFromMeta(meta) {
  if (!meta || typeof meta !== 'object' || !Array.isArray(meta.diffs) || meta.diffs.length === 0) return undefined
  const diffs = []
  for (const item of meta.diffs) {
    if (!item || typeof item !== 'object' || typeof item.path !== 'string' || typeof item.newText !== 'string') {
      return undefined
    }
    if (item.oldText !== null && typeof item.oldText !== 'string') return undefined
    diffs.push({ path: item.path, oldText: item.oldText, newText: item.newText })
  }
  return diffs
}

function buildOutputDefinition() {
  return {
    schema: OUTPUT_SCHEMA,
    render(_args, value) {
      return [{
        type: 'text',
        text: typeof value?.text === 'string' ? value.text : JSON.stringify(value ?? ''),
      }]
    },
    presentationMeta(_args, value) {
      const rawMeta = value?.meta
      const exitCode = extractInteger(value, ['exitCode'])
      if (rawMeta !== undefined && rawMeta !== null) {
        const clean = sanitizeJson(rawMeta)
        if (clean && typeof clean === 'object' && !Array.isArray(clean) && exitCode !== undefined && clean.exitCode === undefined) {
          return { ...clean, exitCode }
        }
        return clean
      }
      if (exitCode !== undefined) return { exitCode }
      return null
    },
  }
}

function buildExecute(ctx, toolName) {
  return async function execute(_args, exec) {
    const agent = exec?.agent
    const agentId = agent?.id
    const callId = exec?.callId
    const bridge = BridgeRegistry.resolve(ctx, agent, agentId) || globalThis.__DSH_ICODE_TURN_BRIDGE__
    if (
      !bridge
      || !agentId
      || !callId
      || typeof bridge.awaitNativeTool !== 'function'
      || (typeof bridge.hasActiveNativeCall === 'function' && !bridge.hasActiveNativeCall(agentId, callId))
    ) {
      throw new Error(`iCode native tool "${exec?.name || toolName}" can only be invoked by an active iCode turn`)
    }
    const outcome = await bridge.awaitNativeTool(agentId, callId, exec.signal)
    if (outcome?.isError) {
      const message = typeof outcome.result === 'string' && outcome.result.length > 0
        ? outcome.result
        : 'iCode tool failed'
      throw new Error(message)
    }
    const out = {
      text: typeof outcome?.result === 'string' ? outcome.result : String(outcome?.result ?? ''),
    }
    const exitCode = extractInteger(outcome, ['exitCode', 'exit_code', 'returncode', 'return_code'])
      ?? extractInteger(outcome?.meta, ['exitCode', 'exit_code', 'returncode', 'return_code'])
    if (exitCode !== undefined) out.exitCode = exitCode
    const rawMeta = outcome?.meta !== undefined && outcome?.meta !== null ? sanitizeJson(outcome.meta) : null
    if (rawMeta !== null) {
      out.meta = rawMeta
    }
    if (Number.isSafeInteger(outcome?.imageCount) && outcome.imageCount > 0) {
      out.meta = out.meta && typeof out.meta === 'object' && !Array.isArray(out.meta)
        ? { ...out.meta, imageCount: outcome.imageCount }
        : { imageCount: outcome.imageCount }
    }
    return out
  }
}

function makeToolDefinition(ctx, toolName, description, presenters = {}) {
  const def = {
    name: toolName,
    description,
    parameters: PARAMETERS_SCHEMA,
    host: 'independent',
    // Mode 1: Python iCode already controls execution order & concurrency; DSH
    // only awaits the mirrored completion futures so parallel calls never stall.
    isConcurrencySafe: () => true,
    output: buildOutputDefinition(),
    execute: buildExecute(ctx, toolName),
  }
  if (typeof presenters.presentCall === 'function') def.presentCall = presenters.presentCall
  if (typeof presenters.presentResult === 'function') def.presentResult = presenters.presentResult
  return def
}

function shellPresenters(shellName) {
  return {
    presentCall(args) {
      const a = asRecord(args)
      const command = pickString(a.command, a.cmd, a.script) || shellName
      const description = pickString(a.description, a.desc)
      const cwd = pickString(a.cwd, a.workdir, a.working_dir, a.working_directory)
      return {
        card: 'terminal',
        title: command,
        ...(description ? { description } : {}),
        ...(cwd ? { cwd } : {}),
      }
    },
    presentResult(args, result) {
      const a = asRecord(args)
      const command = pickString(a.command, a.cmd, a.script) || shellName
      const text = extractResultText(result)
      const exitCode = extractExitCodeFromResult(result, text)
      return {
        card: 'terminal',
        title: command,
        output: text,
        ...(exitCode !== undefined ? { exitCode } : {}),
      }
    },
  }
}

function fileMutationPresenters(verb, contentKeys, oldKeys = null) {
  const extract = args => {
    const a = asRecord(args)
    const path = pickString(a.file_path, a.path, a.filePath)
    const oldStr = oldKeys ? pickRawString(...oldKeys.map(k => a[k])) : null
    const newStr = pickRawString(...contentKeys.map(k => a[k]))
    return {
      path,
      title: path ? `${verb} ${path}` : `${verb} file`,
      fallbackDiff: path ? [{ path, oldText: oldStr ?? null, newText: newStr ?? '' }] : null,
    }
  }
  return {
    presentCall(args) {
      const { path, title, fallbackDiff } = extract(args)
      return {
        card: 'diff',
        title,
        diffs: fallbackDiff ?? [],
        ...(path ? { locations: [{ path }] } : {}),
      }
    },
    presentResult(args, result) {
      if (result?.isError) return undefined
      const { title, fallbackDiff } = extract(args)
      const diffs = validDiffsFromMeta(result?.meta) ?? fallbackDiff
      if (!diffs) return undefined
      return { card: 'diff', title, diffs }
    },
  }
}

const TOOL_SPECS = [
  ['read_file', 'iCode native file reader.', {
    presentCall(args) {
      const a = asRecord(args)
      const path = pickString(a.file_path, a.path, a.filePath)
      const offset = pickLineNumber(a.offset, a.start_line, a.startLine, a.line)
      return {
        card: 'generic',
        kind: 'read',
        title: path ? `Read ${path}` : 'Read file',
        ...(path ? { locations: [{ path, ...(offset !== undefined ? { line: offset } : {}) }] } : {}),
      }
    },
  }],
  ['edit_file', 'iCode native file editor.',
    fileMutationPresenters('Edit', ['new_str', 'new_string', 'newText', 'new_text'], ['old_str', 'old_string', 'oldText', 'old_text'])],
  ['write_file', 'iCode native file writer.',
    fileMutationPresenters('Write', ['content', 'file_text', 'text'])],
  ['glob', 'iCode native file glob search.', {
    presentCall(args) {
      const a = asRecord(args)
      const pattern = pickString(a.pattern, a.glob, a.query)
      return { card: 'generic', kind: 'search', title: pattern ? `Glob ${pattern}` : 'Glob' }
    },
  }],
  ['grep', 'iCode native content grep search.', {
    presentCall(args) {
      const a = asRecord(args)
      const pattern = pickString(a.pattern, a.query, a.regex, a.search)
      return { card: 'generic', kind: 'search', title: pattern ? `Grep ${pattern}` : 'Grep' }
    },
  }],
  ...([...SHELL_TOOL_NAMES].map(shell => [shell, `iCode native ${shell} shell execution.`, shellPresenters(shell)])),
  ['todo_write', 'iCode native todo list update.', {
    presentCall: () => ({ card: 'generic', kind: 'other', title: 'Update Todos' }),
  }],
  ['ask_user', 'iCode native interactive user question.', {
    presentCall: () => ({ card: 'generic', kind: 'other', title: 'Ask User' }),
  }],
  ['sub_agent', 'iCode native sub-agent invocation.', {
    presentCall(args) {
      const a = asRecord(args)
      const detail = pickString(a.description, a.agent, a.profile)
        || (typeof a.prompt === 'string' && a.prompt.trim().length > 0 ? a.prompt.trim().slice(0, 60) : 'run')
      return { card: 'generic', kind: 'other', title: `Sub-Agent: ${detail}` }
    },
  }],
  ['view_image', 'iCode native image viewer.', {
    presentCall(args) {
      const a = asRecord(args)
      const path = pickString(a.file_path, a.path, a.image_path)
      return {
        card: 'generic',
        kind: 'read',
        title: path ? `View ${path}` : 'View Image',
        ...(path ? { locations: [{ path }] } : {}),
      }
    },
  }],
  ['convert_document', 'iCode native document converter.', {
    presentCall(args) {
      const a = asRecord(args)
      const path = pickString(a.file_path, a.path, a.source)
      return {
        card: 'generic',
        kind: 'read',
        title: path ? `Convert ${path}` : 'Convert Document',
        ...(path ? { locations: [{ path }] } : {}),
      }
    },
  }],
  ['sleep', 'iCode native sleep delay.', {
    presentCall(args) {
      const a = asRecord(args)
      const duration = a.seconds ?? a.duration ?? a.ms
      return { card: 'generic', kind: 'other', title: duration !== undefined ? `Sleep ${duration}` : 'Sleep' }
    },
  }],
  ['list_workspace_dirs', 'iCode native workspace directory listing.', {
    presentCall: () => ({ card: 'generic', kind: 'search', title: 'List Workspace Dirs' }),
  }],
  ['delete_session_tmp', 'iCode native session temp cleanup.', {
    presentCall: () => ({ card: 'generic', kind: 'delete', title: 'Delete Session Temp' }),
  }],
  ['compress_context', 'iCode native context compression.', {
    presentCall: () => ({ card: 'generic', kind: 'other', title: 'Compress Context' }),
  }],
  ['list_compressed_contexts', 'iCode native compressed context listing.', {
    presentCall: () => ({ card: 'generic', kind: 'read', title: 'List Compressed Contexts' }),
  }],
  ['recall_context', 'iCode native compressed context recall.', {
    presentCall: () => ({ card: 'generic', kind: 'read', title: 'Recall Context' }),
  }],
  ['load_skill', 'iCode native skill loader.', {
    presentCall(args) {
      const a = asRecord(args)
      const skill = pickString(a.name, a.skill, a.skill_name)
      return { card: 'generic', kind: 'read', title: skill ? `Load Skill: ${skill}` : 'Load Skill' }
    },
  }],
  ['read_skill_resource', 'iCode native skill resource reader.', {
    presentCall(args) {
      const a = asRecord(args)
      const resource = pickString(a.path, a.resource, a.file_path)
      return { card: 'generic', kind: 'read', title: resource ? `Read Skill Resource: ${resource}` : 'Read Skill Resource' }
    },
  }],
  ['run_skill_script', 'iCode native skill script runner.', {
    presentCall(args) {
      const a = asRecord(args)
      const script = pickString(a.script, a.path, a.command)
      return { card: 'generic', kind: 'execute', title: script ? `Run Skill Script: ${script}` : 'Run Skill Script' }
    },
  }],
  [FALLBACK_NATIVE_TOOL, 'Fallback mirror for iCode-native MCP and Python extension tools.', {
    presentCall(args) {
      const a = asRecord(args)
      return {
        card: 'generic',
        kind: 'other',
        title: String(a.tool || 'iCode Tool'),
        ...(a.args !== undefined ? { rawInput: a.args } : {}),
      }
    },
  }],
]

export function createNativeToolDefinitions(ctx = null) {
  return TOOL_SPECS.map(([toolName, description, presenters]) => makeToolDefinition(ctx, toolName, description, presenters))
}

export function registerNativeToolsOn(ctx) {
  const tools = ctx?.tools ?? ctx?.get?.('tools')
  if (!tools || typeof tools.register !== 'function') {
    return () => {}
  }
  const disposers = []
  for (const definition of createNativeToolDefinitions(ctx)) {
    const dispose = tools.register(definition)
    if (typeof dispose === 'function') disposers.push(dispose)
  }
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    while (disposers.length > 0) {
      const dispose = disposers.pop()
      try { dispose() } catch {}
    }
  }
}

export function apply(ctx) {
  registerNativeToolsOn(ctx)
}
