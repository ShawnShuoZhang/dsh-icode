// Native DeepSeek Harness slash commands for iCode signature features.
// Registers cleanly on ctx.commands without colliding with DSH built-ins.
import { workingDirectory } from './worker.js'

const APPROVAL_MODES = new Set(['manual', 'auto', 'bypass'])
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const MAX_DIFF_PREVIEW_CHARS = 6000

function safeWorkingDirectory() {
  try {
    return workingDirectory()
  } catch {
    return process.cwd()
  }
}

function fmtNum(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString('en-US') : '0'
}

function truncate(text, max) {
  const str = String(text ?? '')
  return str.length > max ? str.slice(0, max - 1) + '…' : str
}

function defaultIsIcodeSession(ctx, agent) {
  if (!agent) return false
  const presets = ctx?.get?.('agentPresets')
  if (presets?.composedPreset?.(agent.ctx) === 'icode') return true
  if (presets?.presetForSession?.(agent.session) === 'icode') return true
  if (agent.session?.header?.agentPreset === 'icode') return true
  if (agent.model?.current?.()?.provider === 'icode') return true
  if (agent.session?.requestHeader?.()?.config?.provider === 'icode') return true
  return false
}

function checkIsIcode(ctx, helpers, agent) {
  if (typeof helpers?.isIcodeSession === 'function') return Boolean(helpers.isIcodeSession(agent))
  if (typeof helpers?.isIcodeAgent === 'function') return Boolean(helpers.isIcodeAgent(agent))
  return defaultIsIcodeSession(ctx, agent)
}

function resolveSessionId(agent) {
  return agent?.id || agent?.session?.id || ''
}

function resolveCwd(ctx, helpers, agent, sessionId) {
  const meta = sessionId ? helpers?.getSessionMeta?.(sessionId) : undefined
  let wdCwd = ''
  if (agent?.session) {
    try { wdCwd = ctx?.get?.('workingDirectory')?.get?.(agent.session) || '' } catch {}
  }
  return (
    meta?.cwd ||
    wdCwd ||
    agent?.session?.header?.cwd ||
    safeWorkingDirectory()
  )
}

function resolveModel(helpers, agent, sessionId) {
  const current = agent?.model?.current?.()
  if (current?.provider === 'icode' && current.model) return current.model
  const meta = sessionId ? helpers?.getSessionMeta?.(sessionId) : undefined
  return meta?.model || undefined
}

function nonIcodeError(commandName) {
  return {
    kind: 'error',
    text: `/${commandName} is only available in iCode sessions. Switch to or create a session using the "iCode" preset (or an iCode model) and try again.`,
  }
}

async function ensureBound(ctx, worker, helpers, agent, signal) {
  const dshSessionId = resolveSessionId(agent)
  if (!dshSessionId) {
    throw new Error('No active session ID is available for this command.')
  }
  const cwd = resolveCwd(ctx, helpers, agent, dshSessionId)
  const model = resolveModel(helpers, agent, dshSessionId)
  const mode = helpers?.resolveEffectiveMode?.(agent)
  const bound = await worker.call(
    'bridge/bind',
    { sessionId: dshSessionId, cwd, ...(model ? { model } : {}), ...(mode ? { mode } : {}) },
    signal,
  )
  const sessionId =
    (typeof bound?.icodeSessionId === 'string' && bound.icodeSessionId) ||
    (typeof bound?.chatId === 'string' && bound.chatId) ||
    (typeof bound?.sessionId === 'string' && bound.sessionId) ||
    dshSessionId
  return {
    dshSessionId,
    sessionId,
    cwd: (typeof bound?.cwd === 'string' && bound.cwd) || cwd,
    bound: bound && typeof bound === 'object' ? bound : {},
  }
}

function countDiffLines(patch) {
  let added = 0
  let removed = 0
  if (typeof patch !== 'string' || !patch) return { added, removed }
  for (const line of patch.split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---')) continue
    if (line.startsWith('+')) added++
    else if (line.startsWith('-')) removed++
  }
  return { added, removed }
}

function formatDiffResult(data, period) {
  const files = Array.isArray(data?.files) ? data.files : []
  if (files.length === 0) {
    return data?.running
      ? 'No iCode file changes recorded yet (turn is still running).'
      : 'No iCode file changes recorded in this session.'
  }
  const scope = period ? `turn ${period}` : 'all turns'
  const totalNote = data?.total ? `, ${data.total} turn${data.total === 1 ? '' : 's'} total` : ''
  const runningNote = data?.running ? ', turn running' : ''
  const lines = [
    `iCode Diff (${scope}, ${files.length} file${files.length === 1 ? '' : 's'}${totalNote}${runningNote})`,
    '',
  ]
  const patches = []
  let previewBudget = MAX_DIFF_PREVIEW_CHARS
  let previewTruncated = false

  for (const file of files) {
    const label = file.label || file.path || '(unknown)'
    const op = file.operation || 'modify'
    const from = file.oldPath ? ` (from ${file.oldPath})` : ''
    if (file.omitted) {
      lines.push(`- [${op}] ${label}${from} (omitted: ${file.omitted})`)
      continue
    }
    const { added, removed } = countDiffLines(file.patch)
    const truncTag = file.truncated ? ', truncated' : ''
    lines.push(`- [${op}] ${label}${from} (+${added} / -${removed}${truncTag})`)
    if (file.patch && previewBudget > 0) {
      if (file.patch.length <= previewBudget) {
        patches.push(file.patch)
        previewBudget -= file.patch.length
      } else {
        patches.push(file.patch.slice(0, previewBudget) + '\n… (diff preview truncated)')
        previewBudget = 0
        previewTruncated = true
      }
    } else if (file.patch) {
      previewTruncated = true
    }
  }

  if (patches.length > 0) {
    lines.push('', '```diff', patches.join('\n'), '```')
    if (previewTruncated) {
      lines.push('Some diff hunks were truncated. Open the iCode Diff panel to inspect all changes.')
    }
  }
  return lines.join('\n')
}

function formatRollbackPlan(plan) {
  const targets = Array.isArray(plan?.targets) ? plan.targets : []
  if (targets.length === 0) {
    return 'No iCode rollback snapshots are available for this session yet.'
  }
  const lines = [
    `iCode Rollback Preview (current turn: ${plan.current ?? '?'}, target turn: ${plan.target ?? '?'})`,
    '',
    'Available rollback targets:',
  ]
  for (const t of targets.slice(0, 10)) {
    const prompt = truncate(t.prompt || '(no prompt preview)', 80)
    const marker = t.value === plan.target ? ' *' : ''
    lines.push(`- Turn ${t.value}${marker}: ${prompt}`)
  }
  if (targets.length > 10) {
    lines.push(`  … and ${targets.length - 10} more target(s)`)
  }
  const files = Array.isArray(plan.files) ? plan.files : []
  lines.push('')
  if (plan.blocked) {
    lines.push('Warning: Backup files are missing; only conversation rollback is available.')
  } else if (files.length === 0) {
    lines.push('Files to revert: none (conversation-only rollback).')
  } else {
    lines.push(`Files to revert (${files.length}):`)
    for (const file of files.slice(0, 25)) {
      lines.push(`- [${file.operation || 'modify'}] ${file.label || file.path}`)
    }
    if (files.length > 25) {
      lines.push(`  … and ${files.length - 25} more file(s)`)
    }
  }
  if (Array.isArray(plan.excluded) && plan.excluded.length > 0) {
    lines.push('', `Excluded (${plan.excluded.length}):`)
    for (const entry of plan.excluded.slice(0, 10)) {
      const [path, reason] = Array.isArray(entry) ? entry : [String(entry), '']
      lines.push(`- ${path}${reason ? ` (${reason})` : ''}`)
    }
  }
  if (Array.isArray(plan.warnings) && plan.warnings.length > 0) {
    lines.push('', 'Warnings:')
    for (const warning of plan.warnings) lines.push(`- ${warning}`)
  }
  lines.push('', 'Preview only — no changes were applied. Use the iCode Rollback panel to confirm and apply.')
  return lines.join('\n')
}

function formatSideResult(data, submittedQuestion) {
  if (typeof data?.answer === 'string' && data.answer.trim()) {
    return data.answer.trim()
  }
  const history = Array.isArray(data?.history) ? data.history : []
  const pending = Array.isArray(data?.pending) ? data.pending : []

  if (submittedQuestion) {
    const active = [...pending].reverse().find(item => item?.question === submittedQuestion)
    if (active) {
      const lines = [
        `Side question submitted (${active.state || 'running'}): ${submittedQuestion}`,
      ]
      if (active.answer) lines.push('', active.answer)
      else lines.push('Run /icode-btw (with no arguments) or open the iCode Side Questions panel to view the answer.')
      return lines.join('\n')
    }
    const answered = [...history].reverse().find(item => item?.question === submittedQuestion && item?.answer)
    if (answered) {
      return `Q: ${answered.question}\n\n${answered.answer}`
    }
    return `Side question submitted: ${submittedQuestion}`
  }

  if (history.length === 0 && pending.length === 0) {
    return 'No side questions recorded in this session.\nUsage: /icode-btw <question>'
  }
  const lines = ['iCode Side Questions']
  if (pending.length > 0) {
    lines.push('', 'Pending:')
    for (const item of pending) {
      lines.push(`- [${item.state || 'running'}] ${truncate(item.question || '', 120)}`)
      if (item.error) lines.push(`  Error: ${item.error}`)
    }
  }
  if (history.length > 0) {
    lines.push('', `Recent answers (${history.length} total):`)
    for (const item of history.slice(-5)) {
      lines.push(`- Q: ${truncate(item.question || '', 120)}`)
      lines.push(`  A: ${truncate(item.answer || '(empty)', 400)}`)
    }
  }
  return lines.join('\n')
}

function normalizeModelsPayload(data) {
  let items = []
  let defaultId = ''
  if (Array.isArray(data)) {
    items = data
  } else if (data && typeof data === 'object') {
    if (Array.isArray(data.models)) items = data.models
    else if (Array.isArray(data.items)) items = data.items
    else if (Array.isArray(data.groups)) {
      items = data.groups.flatMap(g => (Array.isArray(g?.models) ? g.models : []))
    }
    defaultId =
      (typeof data.defaultModel === 'string' && data.defaultModel) ||
      (typeof data.default === 'string' && data.default) ||
      (typeof data.default?.model === 'string' && data.default.model) ||
      ''
  }
  return { items, defaultId }
}

function formatModelsResult(data) {
  const { items, defaultId } = normalizeModelsPayload(data)
  if (items.length === 0) {
    return 'No configured iCode model profiles found. Configure model profiles in iCode settings or the iCode Models panel.'
  }
  const lines = [`Configured iCode Models (${items.length}):`, '']
  for (const m of items) {
    const id = m.id || m.profile_id || ''
    const displayName = m.name || m.displayName || id
    const modelId = m.model || m.model_id || m.description || ''
    const isDefault = Boolean(m.isDefault || m.default || (defaultId && id === defaultId))
    const tags = []
    if (isDefault) tags.push('default')
    if (m.vision || (Array.isArray(m.inputModalities) && m.inputModalities.includes('image'))) tags.push('vision')
    const detail = [modelId && modelId !== displayName ? modelId : '', id && id !== displayName ? `id: ${id}` : '']
      .filter(Boolean)
      .join(', ')
    lines.push(`- ${displayName}${detail ? ` (${detail})` : ''}${tags.length ? ` [${tags.join(', ')}]` : ''}`)
  }
  return lines.join('\n')
}

function formatUsageResult(data, sessionMonitor) {
  const lines = []
  if (sessionMonitor?.usage) {
    const u = sessionMonitor.usage
    const uncached = u.uncachedInputTokens ?? 0
    const cacheRead = u.cacheReadTokens ?? 0
    const cacheWrite = u.cacheWriteTokens ?? 0
    const output = u.outputTokens ?? 0
    const total = uncached + cacheRead + cacheWrite + output
    lines.push(
      'Current iCode Session Usage:',
      `- Total tokens: ${fmtNum(total)} (input: ${fmtNum(uncached)}, cache read: ${fmtNum(cacheRead)}, output: ${fmtNum(output)})`,
    )
    if (sessionMonitor.stats) {
      lines.push(`- Turns: ${fmtNum(sessionMonitor.stats.turns)}, Steps: ${fmtNum(sessionMonitor.stats.steps)}`)
    }
    lines.push('')
  }
  const total = data?.total || {}
  const range = data?.start && data?.end ? `${data.start} to ${data.end}` : 'all recorded days'
  const cacheHit = typeof total.cache_hit === 'number' ? `${(total.cache_hit * 100).toFixed(1)}%` : '—'
  const speed = typeof total.speed === 'number' ? `${total.speed.toFixed(1)} tok/s` : '—'
  lines.push(
    `iCode Usage Summary (${range}):`,
    `- Calls: ${fmtNum(total.calls)}${total.failed ? ` (${fmtNum(total.failed)} failed)` : ''}`,
    `- New tokens: ${fmtNum(total.new_tokens)} (new input: ${fmtNum(total.new_input)}, output: ${fmtNum(total.output)})`,
    `- Cache read: ${fmtNum(total.cache_read)} (hit rate: ${cacheHit})`,
    `- Throughput: ${speed}`,
  )
  const models = Array.isArray(data?.models) ? data.models : []
  if (models.length > 0) {
    lines.push('', 'By model:')
    for (const row of models.slice(0, 10)) {
      lines.push(
        `- ${row.label || '(unknown)'}: ${fmtNum(row.calls)} calls, ${fmtNum(row.new_tokens)} new tok, ${fmtNum(row.cache_read)} cache read`,
      )
    }
  }
  if (data?.errors) {
    lines.push('', `Note: ${data.errors} unreadable usage log(s) skipped.`)
  }
  return lines.join('\n')
}

function formatBuddyResult(data) {
  const parts = []
  if (data?.message) parts.push(String(data.message).trim())
  if (data?.card && (!data.message || !String(data.card).includes(String(data.message).trim()))) {
    parts.push(String(data.card).trim())
  }
  if (parts.length > 0) return parts.join('\n\n')
  if (data?.name) {
    const status = [
      `${data.name} (${data.species || 'companion'}, Lv.${data.level ?? 0})`,
      `Muted: ${data.muted ? 'yes' : 'no'}`,
      `Turns: ${fmtNum(data.turns)}, Pets: ${fmtNum(data.pets)}`,
    ]
    if (data.persona) status.push(`Persona: ${data.persona}`)
    return status.join('\n')
  }
  return 'iCode companion status updated.'
}

function formatWorkflowList(data, fallbackCwd) {
  const items = Array.isArray(data?.items) ? data.items : []
  const live = Array.isArray(data?.live) ? data.live : []
  const sessions = Array.isArray(data?.sessions) ? data.sessions : []
  const cwd = data?.cwd || fallbackCwd || ''
  if (items.length === 0 && live.length === 0 && sessions.length === 0) {
    return `No iCode workflows discovered${cwd ? ` in ${cwd}` : ''}.`
  }
  const lines = [`iCode Workflows${cwd ? ` (${cwd})` : ''}`]
  if (live.length > 0) {
    lines.push('', `Running (${live.length}):`)
    for (const flow of live) {
      lines.push(`- ${flow.title || flow.workflow || flow.id} [${flow.status || 'running'}]`)
    }
  }
  if (items.length > 0) {
    lines.push('', `Available definitions (${items.length}):`)
    for (const wf of items) {
      const title = wf.title && wf.title !== wf.workflow ? ` — ${wf.title}` : ''
      const origin = wf.origin ? ` [${wf.origin}]` : ''
      lines.push(`- ${wf.workflow}${title}${origin}`)
    }
  }
  if (sessions.length > 0) {
    lines.push('', `Recent workflow sessions (${sessions.length} total):`)
    for (const s of sessions.slice(0, 5)) {
      lines.push(`- ${s.title || s.workflow} (${s.count ?? 0} run${s.count === 1 ? '' : 's'}, ${s.status || 'idle'})`)
    }
  }
  return lines.join('\n')
}

function formatAccessStatus(info) {
  const stateLabels = {
    here: 'Connected in this DSH session (active writer lock held here).',
    free: 'Saved on disk and free (no active TUI or host writer lock).',
    draft: 'Draft session (not persisted to iCode storage yet).',
    offered: 'Held by an idle iCode TUI instance (handoff available).',
    busy: 'Currently busy in another iCode client.',
  }
  const state = info?.state || 'unknown'
  const lines = [
    `iCode Session Access: ${state}`,
    stateLabels[state] || 'Unknown handoff state.',
  ]
  if (info?.id) lines.push(`Native session ID: ${info.id}`)
  if (info?.cwd) lines.push(`Working directory: ${info.cwd}`)
  if (state === 'here') lines.push('Use `/icode-access release` to release the session for iCode TUI.')
  else if (state === 'free' || state === 'offered') lines.push('Use `/icode-access connect` to attach this session here.')
  return lines.join('\n')
}

function formatRuntimeDetails(data, backendInfo) {
  const model = data?.model && typeof data.model === 'object' ? data.model : {}
  const modelLabel = [model.name, model.model_id].filter(Boolean).join(' · ') || 'default'
  const lines = [
    'iCode Engine Runtime',
    `- Agent: ${data?.agent || '(unknown)'}`,
    `- Approval mode: ${data?.approval || '(unknown)'}`,
    `- Model: ${modelLabel}${model.vision ? ' [vision]' : ''}`,
    `- Native session: ${data?.session || '(draft)'}`,
    `- Working directory: ${data?.cwd || '(unknown)'}`,
  ]
  const sandbox = data?.sandbox || backendInfo?.sandbox
  if (sandbox && typeof sandbox === 'object') {
    lines.push(`- Sandbox: ${sandbox.state || sandbox.mode || JSON.stringify(sandbox)}${sandbox.requested ? ` (requested: ${sandbox.requested})` : ''}`)
  } else if (typeof sandbox === 'string') {
    lines.push(`- Sandbox: ${sandbox}`)
  }

  const builtin = data?.builtin_tools && typeof data.builtin_tools === 'object' ? data.builtin_tools : {}
  const builtinNames = Object.values(builtin).flat().filter(Boolean)
  if (builtinNames.length > 0) {
    lines.push(`- Native tools (${builtinNames.length}): ${builtinNames.join(', ')}`)
  }
  if (Array.isArray(data?.context_tools) && data.context_tools.length > 0) {
    lines.push(`- Context tools (${data.context_tools.length}): ${data.context_tools.join(', ')}`)
  }
  if (Array.isArray(data?.sub_agent_tools) && data.sub_agent_tools.length > 0) {
    lines.push(`- Sub-agent tools (${data.sub_agent_tools.length}): ${data.sub_agent_tools.join(', ')}`)
  }
  const dshTools = Array.isArray(data?.dsh_tools) ? data.dsh_tools : []
  lines.push(`- DSH bridged tools (${dshTools.length}): ${dshTools.length ? dshTools.join(', ') : 'none'}`)
  if (Array.isArray(data?.dsh_children) && data.dsh_children.length > 0) {
    lines.push(`- DSH sub-agent tools (${data.dsh_children.length}): ${data.dsh_children.join(', ')}`)
  }
  const mcp = data?.mcp_tools && typeof data.mcp_tools === 'object' ? data.mcp_tools : {}
  const mcpServers = Object.keys(mcp)
  if (mcpServers.length > 0) {
    const mcpCount = Object.values(mcp).reduce((sum, list) => sum + (Array.isArray(list) ? list.length : 0), 0)
    lines.push(`- MCP servers (${mcpServers.length}, ${mcpCount} tools): ${mcpServers.join(', ')}`)
  }
  if (Array.isArray(data?.hook_sources) && data.hook_sources.length > 0) {
    lines.push(`- Hooks: ${data.hook_sources.length} source(s)`)
  }
  if (Array.isArray(data?.skill_details) && data.skill_details.length > 0) {
    lines.push(`- Skills: ${data.skill_details.length}`)
  }
  if (Array.isArray(data?.shortcuts) && data.shortcuts.length > 0) {
    lines.push(`- Shortcuts: ${data.shortcuts.length}`)
  }
  return lines.join('\n')
}

function formatModelRef(sel) {
  if (!sel || typeof sel !== 'object' || !sel.provider || !sel.model) return '(none)'
  const effort = sel.reasoningEffort ? ` [${sel.reasoningEffort}]` : ''
  return `${sel.provider}/${sel.model}${effort}`
}

function formatSandboxStatus(info, data) {
  const sandbox = info?.sandbox && typeof info.sandbox === 'object'
    ? info.sandbox
    : { state: 'inactive', requested: false, mechanism: '', reasons: [] }
  const state = sandbox.state || 'inactive'
  const mechanism = sandbox.mechanism || ''
  const selectedBackend = data?.selected_backend || 'process'
  const enabledNext = Boolean(data?.enabled_at_next_start ?? data?.selected_enabled)
  const activeNow = state === 'active' || Boolean(data?.active_in_this_process)
  const lines = [
    'iCode Sandbox Status',
    `- Active guard state: ${state}${mechanism ? ` (${mechanism})` : ''}`,
    `- Requested at startup: ${sandbox.requested ? 'yes' : 'no'}`,
    `- Selected backend: ${selectedBackend}`,
    `- Enabled at next start: ${enabledNext ? 'yes' : 'no'}`,
  ]
  if (enabledNext !== activeNow) {
    lines.push('- Restart required: yes (run `/icode-sandbox restart` to apply current configuration)')
  }
  const reasons = Array.isArray(sandbox.reasons) ? sandbox.reasons.filter(Boolean) : []
  if (reasons.length > 0) {
    lines.push('', 'Reasons / Diagnostics:')
    for (const reason of reasons) lines.push(`- ${reason}`)
  }
  if (data?.error) {
    lines.push('', `Status query note: ${data.error}`)
  }
  const backends = data?.backends && typeof data.backends === 'object' ? Object.entries(data.backends) : []
  if (backends.length > 0) {
    lines.push('', 'Backend Capabilities:')
    for (const [key, cap] of backends) {
      if (!cap || typeof cap !== 'object') continue
      const supported = cap.supported ? 'supported' : 'unsupported'
      const detail = cap.live_check || cap.mechanism || ''
      lines.push(`- ${key}: ${supported}${detail ? ` — ${detail}` : ''}`)
    }
  }
  return lines.join('\n')
}

function formatSandboxGrants(grants) {
  const list = Array.isArray(grants) ? grants : (Array.isArray(grants?.grants) ? grants.grants : [])
  if (list.length === 0) {
    return 'No durable iCode sandbox grants recorded.'
  }
  const lines = [`iCode Sandbox Grants (${list.length}):`, '']
  for (const g of list) {
    const kind = g?.kind || g?.type || 'grant'
    const target = g?.path || g?.target || g?.scope || '(unknown)'
    const id = g?.id ? ` (id: ${g.id})` : ''
    lines.push(`- [${kind}] ${target}${id}`)
  }
  return lines.join('\n')
}

function formatSandboxProbe(result) {
  if (typeof result === 'string') return result
  if (!result || typeof result !== 'object') return 'Sandbox confinement probe completed.'
  if (result.job) {
    return `Sandbox confinement probe started in background (job: ${result.job}). Open the iCode Sandbox panel to monitor progress.`
  }
  const lines = ['iCode Sandbox Confinement Probe']
  if (typeof result.supported === 'boolean') lines.push(`- Supported: ${result.supported ? 'yes' : 'no'}`)
  if (typeof result.ok === 'boolean') lines.push(`- Result: ${result.ok ? 'PASS' : 'FAIL'}`)
  else if (typeof result.passed === 'boolean') lines.push(`- Result: ${result.passed ? 'PASS' : 'FAIL'}`)
  if (result.mechanism) lines.push(`- Mechanism: ${result.mechanism}`)
  if (result.backend) lines.push(`- Backend: ${result.backend}`)
  if (result.summary) lines.push(`- Summary: ${result.summary}`)
  if (result.error) lines.push(`- Error: ${result.error}`)
  const checks = Array.isArray(result.checks) ? result.checks : (Array.isArray(result.results) ? result.results : [])
  if (checks.length > 0) {
    lines.push('', 'Checks:')
    for (const c of checks) {
      if (typeof c === 'string') {
        lines.push(`- ${c}`)
      } else if (c && typeof c === 'object') {
        const name = c.name || c.check || c.id || 'check'
        const status = c.passed === true || c.ok === true ? 'PASS' : (c.passed === false || c.ok === false ? 'FAIL' : (c.status || 'info'))
        const detail = c.detail || c.message || c.reason || ''
        lines.push(`- [${status}] ${name}${detail ? `: ${detail}` : ''}`)
      }
    }
  } else {
    lines.push('', '```json', truncate(JSON.stringify(result, null, 2), 4000), '```')
  }
  return lines.join('\n')
}

export const ICODE_COMMAND_DEFINITIONS = Object.freeze([
  {
    name: 'icode-switch',
    description: 'Hot-swap the active conversation engine between iCode and DSH',
    input: { hint: '[icode|dsh]' },
    sessionScoped: false,
    async run({ ctx, helpers, agent, rawInput }) {
      const arg = rawInput.trim().toLowerCase()
      let target = ''
      if (!arg) {
        const sid = resolveSessionId(agent)
        const current = helpers?.getContextStatus?.(sid, agent)?.engine
          || (checkIsIcode(ctx, helpers, agent) ? 'icode' : 'dsh')
        target = current === 'icode' ? 'dsh' : 'icode'
      } else if (arg === 'icode') {
        target = 'icode'
      } else if (arg === 'dsh' || arg === 'standard') {
        target = 'dsh'
      } else {
        return { kind: 'error', text: 'Usage: /icode-switch [icode|dsh]' }
      }
      if (typeof helpers?.switchEngine !== 'function') {
        return { kind: 'error', text: 'Engine switching is unavailable because the iCode turn bridge is not active.' }
      }
      const sessionId = resolveSessionId(agent)
      const cwd = sessionId ? resolveCwd(ctx, helpers, agent, sessionId) : ''
      const res = await helpers.switchEngine(sessionId, target, {
        ...(cwd ? { cwd } : {}),
        setDefault: true,
      })
      if (!sessionId) {
        const label = target === 'icode' ? 'iCode' : 'DSH'
        return { kind: 'success', text: `Default engine set to ${label} for new sessions.` }
      }
      const modelLabel = res?.selectedModel?.provider && res?.selectedModel?.model
        ? `${res.selectedModel.provider}/${res.selectedModel.model}`
        : ''
      const modelPart = modelLabel ? ` (model: ${modelLabel})` : ''
      if (res?.engine === 'icode') {
        const pending = Number(res?.pendingDshTurns || 0)
        const contextNote = pending > 0
          ? `Next turn will automatically inject ${pending} prior DSH turn(s).`
          : 'Context is up to date.'
        return {
          kind: 'success',
          text: `Switched session to iCode${modelPart}. ${contextNote}`,
        }
      }
      return {
        kind: 'success',
        text: `Switched session to DSH${modelPart}. Full conversation history is natively preserved.`,
      }
    },
  },
  {
    name: 'icode-context',
    description: 'Show DSH <-> iCode engine and bidirectional context sync status',
    sessionScoped: false,
    async run({ ctx, helpers, agent }) {
      const sessionId = resolveSessionId(agent)
      const status = typeof helpers?.getContextStatus === 'function'
        ? helpers.getContextStatus(sessionId, agent)
        : null
      const engine = status?.engine || (checkIsIcode(ctx, helpers, agent) ? 'icode' : 'dsh')
      const defaultEngine = status?.defaultEngine || 'dsh'
      const initialPreset = agent?.session?.header?.agentPreset || status?.preset || '(none)'
      const lines = [
        'DSH ⇄ iCode Context Status',
        `- Active engine: ${engine === 'icode' ? 'iCode' : 'DSH'} (default for new sessions: ${defaultEngine === 'icode' ? 'iCode' : 'DSH'})`,
        `- Initial preset: ${initialPreset}`,
        `- Synced messages: ${fmtNum(status?.syncedCount ?? 0)}`,
        `- Pending DSH turns awaiting injection: ${fmtNum(status?.pendingDshTurns ?? 0)} (${fmtNum(status?.pendingDshMessages ?? 0)} message(s))`,
        `- Completed context handoffs: ${fmtNum(status?.contextHandoffs ?? 0)}`,
        `- Remembered DSH model: ${formatModelRef(status?.lastDshModel)}`,
        `- Remembered iCode model: ${formatModelRef(status?.lastIcodeModel)}`,
      ]
      return { kind: 'success', text: lines.join('\n') }
    },
  },
  {
    name: 'icode-sandbox',
    description: 'Inspect, probe, toggle, or restart the iCode OS/container sandbox',
    input: { hint: '[status|grants|probe|enable [process|jiuwenbox]|disable|restart]' },
    sessionScoped: false,
    async run({ ctx, worker, helpers, agent, rawInput, signal }) {
      const tokens = rawInput.trim() ? rawInput.trim().split(/\s+/) : []
      const sub = (tokens[0] || 'status').toLowerCase()
      const sessionId = resolveSessionId(agent)
      const cwd = resolveCwd(ctx, helpers, agent, sessionId)
      const baseArgs = {
        ...(sessionId ? { sessionId } : {}),
        ...(cwd ? { cwd } : {}),
      }

      if (sub === 'status') {
        const [info, data] = await Promise.all([
          worker.call('backend/info', {}, signal),
          worker.call('manage/run', { area: 'sandbox', op: 'status', ...baseArgs }, signal)
            .catch(err => ({ supported: false, error: err?.message || String(err) })),
        ])
        return { kind: 'success', text: formatSandboxStatus(info, data) }
      }

      if (sub === 'grants') {
        const grants = await worker.call('manage/run', { area: 'sandbox', op: 'grants', ...baseArgs }, signal)
        return { kind: 'success', text: formatSandboxGrants(grants) }
      }

      if (sub === 'probe') {
        const result = await worker.call(
          'manage/run',
          { area: 'sandbox', op: 'probe', confirm: true, ...baseArgs },
          signal,
        )
        return { kind: 'success', text: formatSandboxProbe(result) }
      }

      if (sub === 'enable') {
        const chosen = (tokens[1] || 'process').toLowerCase()
        if (chosen !== 'process' && chosen !== 'jiuwenbox') {
          return { kind: 'error', text: 'Usage: /icode-sandbox enable [process|jiuwenbox]' }
        }
        await worker.call(
          'config/saveSettings',
          {
            scope: 'user',
            values: {
              'sandbox.backend': chosen,
              'sandbox.enabled': true,
              'sandbox.files.enabled': chosen === 'process',
            },
          },
          signal,
        )
        return {
          kind: 'success',
          text: `Saved iCode sandbox configuration (enabled, backend: ${chosen}). Run \`/icode-sandbox restart\` (or click Restart in the Sandbox panel) to activate it immediately.`,
        }
      }

      if (sub === 'disable') {
        await worker.call(
          'config/saveSettings',
          {
            scope: 'user',
            values: {
              'sandbox.enabled': false,
              'sandbox.files.enabled': false,
            },
          },
          signal,
        )
        return {
          kind: 'success',
          text: 'Saved iCode sandbox configuration (disabled). Run `/icode-sandbox restart` (or click Restart in the Sandbox panel) to apply immediately.',
        }
      }

      if (sub === 'restart') {
        if (typeof helpers?.restartWorker !== 'function') {
          return { kind: 'error', text: 'iCode backend restart is unavailable in this host context.' }
        }
        const res = await helpers.restartWorker(signal)
        const sb = res?.sandbox && typeof res.sandbox === 'object' ? res.sandbox : {}
        const state = sb.state || 'inactive'
        const mech = sb.mechanism ? ` (${sb.mechanism})` : ''
        const lines = [
          `iCode backend restarted${res?.version ? ` (v${res.version})` : ''}.`,
          `- Live sandbox state: ${state}${mech}`,
        ]
        if (Array.isArray(sb.reasons) && sb.reasons.length > 0) {
          for (const reason of sb.reasons) lines.push(`- Note: ${reason}`)
        }
        return { kind: 'success', text: lines.join('\n') }
      }

      return {
        kind: 'error',
        text: 'Usage: /icode-sandbox [status|grants|probe|enable [process|jiuwenbox]|disable|restart]',
      }
    },
  },
  {
    name: 'icode-diff',
    description: 'Show iCode file change diff summary for this session',
    sessionScoped: true,
    async run({ ctx, worker, helpers, agent, rawInput, signal }) {
      const trimmed = rawInput.trim()
      let period
      if (trimmed) {
        if (!/^\d+$/.test(trimmed)) {
          return { kind: 'error', text: 'Usage: /icode-diff [turn-number]' }
        }
        period = Number(trimmed)
      }
      const { sessionId } = await ensureBound(ctx, worker, helpers, agent, signal)
      const data = await worker.call(
        'session/diff',
        { sessionId, ...(period !== undefined ? { period } : {}) },
        signal,
      )
      return { kind: 'success', text: formatDiffResult(data, period) }
    },
  },
  {
    name: 'icode-rollback',
    description: 'Preview iCode rollback plan for this session',
    sessionScoped: true,
    async run({ ctx, worker, helpers, agent, rawInput, signal }) {
      const trimmed = rawInput.trim()
      const extra = {}
      if (trimmed) {
        const toMatch = /^to\s+(\d+)$/i.exec(trimmed)
        if (toMatch) extra.target = Number(toMatch[1])
        else if (/^\d+$/.test(trimmed)) extra.target = Number(trimmed)
        else return { kind: 'error', text: 'Usage: /icode-rollback [target-turn]' }
      }
      const { sessionId } = await ensureBound(ctx, worker, helpers, agent, signal)
      const plan = await worker.call('session/rollbackPlan', { sessionId, ...extra }, signal)
      return { kind: 'success', text: formatRollbackPlan(plan) }
    },
  },
  {
    name: 'icode-btw',
    description: 'Ask an iCode side question without polluting main history',
    input: { hint: '<question>' },
    sessionScoped: true,
    async run({ ctx, worker, helpers, agent, rawInput, signal }) {
      const question = rawInput.trim()
      const { sessionId } = await ensureBound(ctx, worker, helpers, agent, signal)
      const data = await worker.call(
        'session/side',
        question ? { sessionId, question } : { sessionId },
        signal,
      )
      return { kind: 'success', text: formatSideResult(data, question) }
    },
  },
  {
    name: 'icode-approval',
    description: 'View or switch iCode approval mode',
    input: { hint: '[manual|auto|bypass]' },
    sessionScoped: true,
    async run({ ctx, worker, helpers, agent, rawInput, signal }) {
      const mode = rawInput.trim().toLowerCase()
      const { dshSessionId, bound } = await ensureBound(ctx, worker, helpers, agent, signal)
      if (!mode) {
        const state = await worker.call('bridge/state', { sessionId: dshSessionId }, signal)
        const current = state?.mode || state?.approvalMode || state?.approval || bound?.mode || 'manual'
        return {
          kind: 'success',
          text: `Current iCode approval mode: ${current}\nAvailable modes: manual, auto, bypass\nUsage: /icode-approval [manual|auto|bypass]`,
        }
      }
      if (!APPROVAL_MODES.has(mode)) {
        return {
          kind: 'error',
          text: `Invalid approval mode "${mode}". Choose one of: manual, auto, bypass.`,
        }
      }
      const result = await worker.call('bridge/setMode', { sessionId: dshSessionId, mode }, signal)
      const effective = result?.mode || result?.approvalMode || result?.approval || mode
      helpers?.syncIcodeModeToDsh?.(dshSessionId, effective)
      return { kind: 'success', text: `iCode approval mode set to: ${effective}` }
    },
  },
  {
    name: 'icode-agent',
    description: 'List or switch iCode Agent profile',
    input: { hint: '[agent-name]' },
    sessionScoped: true,
    async run({ ctx, worker, helpers, agent, rawInput, signal }) {
      const requested = rawInput.trim()
      const { dshSessionId, bound } = await ensureBound(ctx, worker, helpers, agent, signal)
      if (!requested) {
        const state = await worker.call('bridge/state', { sessionId: dshSessionId }, signal)
        const current = state?.agent || state?.currentAgent || state?.agentProfile || state?.preset || bound?.agent || ''
        let agents = Array.isArray(state?.agents)
          ? state.agents
          : Array.isArray(state?.presets)
            ? state.presets
            : Array.isArray(state?.availableAgents)
              ? state.availableAgents
              : null
        if (!agents) {
          try {
            const list = await worker.call('agentPresets/list', {}, signal)
            agents = Array.isArray(list?.presets) ? list.presets : []
          } catch {
            agents = []
          }
        }
        const lines = [`Current iCode Agent: ${current || '(default)'}`]
        if (agents.length > 0) {
          lines.push('', 'Available iCode Agents:')
          for (const item of agents) {
            const id = typeof item === 'string' ? item : item?.id || item?.name || ''
            const label = typeof item === 'string' ? item : item?.name || item?.displayName || id
            const desc = typeof item === 'object' && item?.description ? ` — ${item.description}` : ''
            const marker = id === current || label === current ? ' (active)' : ''
            lines.push(`- ${label}${id && id !== label ? ` (${id})` : ''}${marker}${desc}`)
          }
        }
        lines.push('', 'Usage: /icode-agent <agent-name>')
        return { kind: 'success', text: lines.join('\n') }
      }
      const result = await worker.call('bridge/setAgent', { sessionId: dshSessionId, agent: requested }, signal)
      const effective =
        (typeof result === 'string' && result) ||
        result?.agent ||
        result?.currentAgent ||
        result?.agentProfile ||
        result?.preset ||
        requested
      return { kind: 'success', text: `iCode Agent switched to: ${effective}` }
    },
  },
  {
    name: 'icode-models',
    description: 'List configured iCode model profiles',
    sessionScoped: false,
    async run({ worker, signal }) {
      const data = await worker.call('bridge/models', {}, signal)
      return { kind: 'success', text: formatModelsResult(data) }
    },
  },
  {
    name: 'icode-usage',
    description: 'Show iCode session token & cost usage',
    sessionScoped: false,
    async run({ ctx, worker, helpers, agent, rawInput, signal }) {
      const tokens = rawInput.trim() ? rawInput.trim().split(/\s+/) : []
      const req = {}
      if (tokens.length === 1) {
        if (!ISO_DATE_RE.test(tokens[0])) {
          return { kind: 'error', text: 'Usage: /icode-usage [YYYY-MM-DD [YYYY-MM-DD]]' }
        }
        req.start = tokens[0]
        req.end = tokens[0]
      } else if (tokens.length === 2) {
        if (!ISO_DATE_RE.test(tokens[0]) || !ISO_DATE_RE.test(tokens[1])) {
          return { kind: 'error', text: 'Usage: /icode-usage [YYYY-MM-DD [YYYY-MM-DD]]' }
        }
        req.start = tokens[0]
        req.end = tokens[1]
      } else if (tokens.length > 2) {
        return { kind: 'error', text: 'Usage: /icode-usage [YYYY-MM-DD [YYYY-MM-DD]]' }
      }
      const usageData = await worker.call('icode/usage', req, signal)
      let sessionMonitor = null
      if (checkIsIcode(ctx, helpers, agent)) {
        try {
          const { sessionId } = await ensureBound(ctx, worker, helpers, agent, signal)
          sessionMonitor = await worker.call('session/monitor', { sessionId }, signal)
        } catch {
          // Global usage report still succeeds even when the session host is inactive.
        }
      }
      return { kind: 'success', text: formatUsageResult(usageData, sessionMonitor) }
    },
  },
  {
    name: 'icode-buddy',
    description: 'Interact with your iCode companion',
    input: { hint: '[pat|mute|unmute]' },
    sessionScoped: false,
    async run({ ctx, worker, helpers, agent, rawInput, signal }) {
      const trimmed = rawInput.trim()
      const normalized = /^pat(?=\s|$)/i.test(trimmed) ? trimmed.replace(/^pat/i, 'pet') : trimmed
      const isPet = /^pet(?:\s|$)/i.test(normalized)
      const isIcode = checkIsIcode(ctx, helpers, agent)
      let reqArgs = { args: normalized }
      if (isIcode) {
        const { sessionId } = await ensureBound(ctx, worker, helpers, agent, signal)
        reqArgs = { sessionId, args: normalized }
      } else if (isPet) {
        return {
          kind: 'error',
          text: 'Petting your iCode companion requires an active iCode session. Switch to an iCode session, or run /icode-buddy [mute|unmute] to inspect status or toggle notifications.',
        }
      }
      const data = await worker.call('icode/buddy', reqArgs, signal)
      return { kind: 'success', text: formatBuddyResult(data) }
    },
  },
  {
    name: 'icode-workflow',
    description: 'List iCode workflows',
    sessionScoped: false,
    async run({ ctx, worker, helpers, agent, signal }) {
      const isIcode = checkIsIcode(ctx, helpers, agent)
      let args
      let cwd
      if (isIcode) {
        const bound = await ensureBound(ctx, worker, helpers, agent, signal)
        args = { sessionId: bound.sessionId, cwd: bound.cwd }
        cwd = bound.cwd
      } else {
        const sessionId = resolveSessionId(agent)
        cwd = resolveCwd(ctx, helpers, agent, sessionId)
        args = { ...(sessionId ? { sessionId } : {}), cwd }
      }
      try {
        const data = await worker.call('workflow/list', args, signal)
        return { kind: 'success', text: formatWorkflowList(data, cwd) }
      } catch (error) {
        if (!isIcode) {
          return {
            kind: 'error',
            text: `Could not list iCode workflows outside an iCode session (${error?.message || String(error)}). Switch to an iCode session and run /icode-workflow again.`,
          }
        }
        throw error
      }
    },
  },
  {
    name: 'icode-access',
    description: 'TUI terminal handoff status / release / connect',
    input: { hint: '[release|connect]' },
    sessionScoped: true,
    async run({ ctx, worker, helpers, agent, rawInput, signal }) {
      const action = rawInput.trim().toLowerCase()
      const { sessionId } = await ensureBound(ctx, worker, helpers, agent, signal)
      if (!action || action === 'status') {
        const info = await worker.call('session/access', { sessionId }, signal)
        return { kind: 'success', text: formatAccessStatus(info) }
      }
      if (action === 'release') {
        const res = await worker.call('session/release', { sessionId }, signal)
        const nativeId = res?.released || ''
        return {
          kind: 'success',
          text: nativeId
            ? `Released iCode session ${nativeId}. You can now attach from iCode TUI (\`icode -s ${nativeId}\`).`
            : 'Released iCode session writer lock.',
        }
      }
      if (action === 'connect') {
        const info = await worker.call('session/access', { sessionId }, signal)
        if (info?.state === 'here') {
          return { kind: 'success', text: `Already connected to iCode session ${info.id || sessionId}.` }
        }
        if (info?.state === 'draft' || !info?.id) {
          return { kind: 'error', text: 'This session has not been persisted to iCode storage yet; send a prompt first.' }
        }
        if (info.state === 'busy') {
          return { kind: 'error', text: 'This iCode session is currently busy in another client. Wait for it to finish or stop it there first.' }
        }
        if (info.state === 'offered') {
          await worker.call('session/requestRelease', { sessionId, confirm: true, offer: info.offer }, signal)
        }
        const connected = await worker.call('session/connect', { sessionId, confirm: true, id: info.id }, signal)
        return { kind: 'success', text: `Connected to iCode session ${connected?.connected || info.id}.` }
      }
      return { kind: 'error', text: 'Usage: /icode-access [release|connect]' }
    },
  },
  {
    name: 'icode-runtime',
    description: 'Show active iCode engine runtime details (tools, hooks, sandbox, model, agent)',
    sessionScoped: true,
    async run({ ctx, worker, helpers, agent, signal }) {
      const { sessionId } = await ensureBound(ctx, worker, helpers, agent, signal)
      const data = await worker.call('icode/runtime', { sessionId }, signal)
      let backendInfo = null
      if (!data?.sandbox) {
        try {
          backendInfo = await worker.call('backend/info', {}, signal)
        } catch {
          // Optional sandbox supplement.
        }
      }
      return { kind: 'success', text: formatRuntimeDetails(data, backendInfo) }
    },
  },
])

async function executeDefinition(ctx, worker, helpers, def, invocation) {
  const { agent, rawInput = '', signal } = invocation || {}
  if (def.sessionScoped && !checkIsIcode(ctx, helpers, agent)) {
    return nonIcodeError(def.name)
  }
  try {
    return await def.run({ ctx, worker, helpers, agent, rawInput, signal })
  } catch (error) {
    if (signal?.aborted) throw error
    const message = (error?.message || String(error) || '').trim()
    return {
      kind: 'error',
      text: message || `/${def.name} failed unexpectedly.`,
    }
  }
}

export function registerIcodeCommands(ctx, worker, helpers = {}) {
  const mount = scope => {
    const commands = scope?.commands ?? scope?.get?.('commands')
    if (typeof commands?.register !== 'function') return () => {}
    const disposers = ICODE_COMMAND_DEFINITIONS.map(def =>
      commands.register({
        definitionId: `dsh-icode:${def.name}`,
        name: def.name,
        description: def.description,
        ...(def.input ? { input: def.input } : {}),
        handler: invocation => executeDefinition(scope, worker, helpers, def, invocation),
      }),
    )
    return () => {
      for (const dispose of disposers) {
        try {
          dispose?.()
        } catch {
          // Disposers are idempotent; ignore cleanup errors on teardown.
        }
      }
    }
  }

  if (typeof (ctx?.commands?.register ?? ctx?.get?.('commands')?.register) === 'function') {
    return mount(ctx)
  }
  if (typeof ctx?.inject === 'function') {
    let dispose = () => {}
    const sub = ctx.inject(['commands'], scope => {
      dispose = mount(scope)
    })
    return () => {
      try {
        dispose?.()
      } catch {}
      try {
        sub?.dispose?.()
      } catch {}
    }
  }
  return () => {}
}
