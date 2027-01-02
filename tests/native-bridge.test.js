// Real-runtime E2E integration tests for dsh-icode Mode 1 native bridge:
// boots a 100% real DSH 0.4.0-rc.2 Cordis runtime together with real iCode
// (chrys 0.43.0) and the loopback chat-completions fixture (tests/fixture.js).

import assert from 'node:assert/strict'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { findCli, root, supportedDshVersions } from '../scripts/dsh.js'
import * as dshIcodePlugin from '../src/index.js'
import { pythonPath } from '../src/worker.js'
import { fixture } from './fixture.js'

function isSupportedDshBin(binPath) {
  if (!binPath || !existsSync(binPath)) return false
  try {
    const real = realpathSync.native(binPath)
    let dir = resolve(real, '..')
    for (let i = 0; i < 4; i++) {
      const pkgPath = join(dir, 'package.json')
      if (existsSync(pkgPath)) {
        const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
        if (pkg.name === '@deepseek-ai/dsh' && supportedDshVersions.includes(pkg.version)) {
          return real
        }
      }
      const parent = resolve(dir, '..')
      if (parent === dir) break
      dir = parent
    }
  } catch {
    // Ignore unreadable or broken candidates.
  }
  return null
}

function locateDshCli() {
  try {
    return findCli()
  } catch {
    // Fall back to dynamic env-relative locations (e.g., sibling test-env next
    // to DSH_ICODE_PYTHON or DSH_ICODE_ENV_ROOT) without hardcoding user paths.
  }

  const candidates = []
  const relBin = join('dsh-cli', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
  if (process.env.DSH_ICODE_ENV_ROOT) {
    candidates.push(join(resolve(process.env.DSH_ICODE_ENV_ROOT), relBin))
  }
  if (process.env.DSH_ICODE_PYTHON) {
    let dir = dirname(resolve(process.env.DSH_ICODE_PYTHON))
    for (let i = 0; i < 5; i++) {
      candidates.push(join(dir, relBin))
      const parent = dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  }
  candidates.push(join(root, '.local', 'test-env', relBin))

  for (const candidate of candidates) {
    const verified = isSupportedDshBin(candidate)
    if (verified) return verified
  }
  return null
}

function locatePython() {
  try {
    const py = pythonPath()
    return py && existsSync(py) ? py : null
  } catch {
    return null
  }
}

async function until(check, label, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  let lastError = null
  while (Date.now() < deadline) {
    try {
      const value = await check()
      if (value) return value
    } catch (error) {
      lastError = error
    }
    await delay(30)
  }
  throw new Error(
    `Timed out waiting for ${label}` + (lastError ? `: ${lastError.message}` : ''),
  )
}

function extractText(blocks) {
  if (!Array.isArray(blocks)) return ''
  return blocks
    .filter(b => b?.type === 'text' && typeof b.text === 'string')
    .map(b => b.text)
    .join('')
}

const dshCliPath = locateDshCli()
const icodePython = locatePython()
const skipReason = !dshCliPath
  ? `Supported DSH (${supportedDshVersions.join(', ')}) installation not found`
  : !icodePython
    ? 'iCode Python runtime not found'
    : false

describe('Real DSH 0.4.0-rc.2 + Real iCode Native Bridge E2E', { skip: skipReason }, () => {
  let dsh = null
  let fx = null
  let ctx = null
  let icodeHandle = null
  let stdHandle = null
  let stdAdapterCalls = []
  let origEnv = null
  let origCwd = null
  let customToolInvocations = []

  async function importDshPackage(specifier) {
    const dshRequire = createRequire(dshCliPath)
    const resolved = dshRequire.resolve(specifier)
    return await import(pathToFileURL(resolved).href)
  }

  before(async () => {
    const [
      cordis,
      loaderMod,
      sessionStoreMod,
      sessionDataPersistedMod,
      sessionProjectionMod,
      fsLocalMod,
      workingDirectoryMod,
      systemPromptMod,
      llmMod,
      toolsMod,
      toolRegistryNativeMod,
      agentMod,
      agentLoopMod,
      agentPresetRegistryMod,
      agentPresetMod,
      userApprovalMod,
      userQuestionsMod,
      goalMod,
      goalRoundDriverMod,
      commandsMod,
      scopeMod,
      permissionPresetsMod,
      sessionTitleMod,
    ] = await Promise.all([
      importDshPackage('@deepseek-ai/cordis'),
      importDshPackage('@deepseek-ai/cordis-plugin-loader'),
      importDshPackage('@deepseek-ai/dsh-session-store'),
      importDshPackage('@deepseek-ai/dsh-session-data-persisted'),
      importDshPackage('@deepseek-ai/dsh-session-projection'),
      importDshPackage('@deepseek-ai/dsh-fs-local'),
      importDshPackage('@deepseek-ai/dsh-working-directory'),
      importDshPackage('@deepseek-ai/dsh-system-prompt'),
      importDshPackage('@deepseek-ai/dsh-llm'),
      importDshPackage('@deepseek-ai/dsh-tools'),
      importDshPackage('@deepseek-ai/dsh-tool-registry-native'),
      importDshPackage('@deepseek-ai/dsh-agent'),
      importDshPackage('@deepseek-ai/dsh-agent-loop'),
      importDshPackage('@deepseek-ai/dsh-agent-preset-registry'),
      importDshPackage('@deepseek-ai/dsh-agent-preset'),
      importDshPackage('@deepseek-ai/dsh-user-approval'),
      importDshPackage('@deepseek-ai/dsh-user-questions'),
      importDshPackage('@deepseek-ai/dsh-goal'),
      importDshPackage('@deepseek-ai/dsh-goal-round-driver'),
      importDshPackage('@deepseek-ai/dsh-commands'),
      importDshPackage('@deepseek-ai/dsh-scope'),
      importDshPackage('@deepseek-ai/dsh-permission-presets'),
      importDshPackage('@deepseek-ai/dsh-session-title'),
    ])

    dsh = {
      Context: cordis.Context,
      Service: cordis.Service,
      Loader: loaderMod.default,
      SessionStore: sessionStoreMod.default,
      PersistedSessionDataService: sessionDataPersistedMod.default,
      SessionProjectionRegistry: sessionProjectionMod.default,
      LocalFileSystem: fsLocalMod.default,
      WorkingDirectoryService: workingDirectoryMod.default,
      SystemPrompt: systemPromptMod.default,
      LlmRuntime: llmMod.default,
      LlmAdapter: llmMod.LlmAdapter,
      HarnessError: llmMod.HarnessError,
      createUserMessage: llmMod.createUserMessage,
      ToolsService: toolsMod.default,
      defineTool: toolsMod.defineTool,
      toolRegistryNative: toolRegistryNativeMod,
      AgentRegistry: agentMod.default,
      AgentLoop: agentLoopMod.default,
      AgentPresetRegistry: agentPresetRegistryMod.default,
      AgentPreset: agentPresetMod.default,
      ApprovalService: userApprovalMod.default,
      UserQuestionService: userQuestionsMod.default,
      GoalService: goalMod.default,
      goalRoundDriver: goalRoundDriverMod,
      CommandRuntime: commandsMod.default,
      scopeOf: scopeMod.scopeOf,
      PermissionPresetService: permissionPresetsMod.default,
      SessionTitleService: sessionTitleMod.default,
    }

    fx = await fixture({ models: ['ic-test', 'ic-alt'] })
    origEnv = process.env
    origCwd = process.cwd()
    process.env = { ...fx.env }
    process.chdir(fx.cwd)

    class StubShellService extends dsh.Service {
      constructor(serviceCtx) {
        super(serviceCtx, 'shell')
        this.sandboxMode = 'workspace-write'
      }
    }

    ctx = new dsh.Context()
    ctx.baseUrl = pathToFileURL(dshCliPath).href
    const fibers = [
      ctx.plugin(dsh.Loader, { baseUrl: ctx.baseUrl }),
      ctx.plugin(dsh.SessionStore),
      ctx.plugin(dsh.PersistedSessionDataService),
      ctx.plugin(dsh.SessionProjectionRegistry),
      ctx.plugin(dsh.LocalFileSystem),
      ctx.plugin(dsh.WorkingDirectoryService, { defaultDirectory: fx.cwd }),
      ctx.plugin(dsh.SystemPrompt),
      ctx.plugin(dsh.LlmRuntime),
      ctx.plugin(dsh.ToolsService),
      ctx.plugin(dsh.toolRegistryNative),
      ctx.plugin(dsh.AgentRegistry),
      ctx.plugin(dsh.AgentLoop),
      ctx.plugin(dsh.AgentPresetRegistry, { default: 'standard' }),
      ctx.plugin(dsh.ApprovalService, { policy: 'ask' }),
      ctx.plugin(StubShellService),
      ctx.plugin(dsh.PermissionPresetService),
      ctx.plugin(dsh.SessionTitleService, { fallbackMaxWords: 8, fallbackMaxBytes: 64, maxTitleBytes: 140 }),
      ctx.plugin(dsh.UserQuestionService),
      ctx.plugin(dsh.GoalService, { defaultMaxGoalRounds: 1 }),
      ctx.plugin(dsh.goalRoundDriver),
      ctx.plugin(dsh.CommandRuntime),
    ]

    // Mount real AgentPresets: `standard` (baseline) and `icode` (native tools + real dsh-tool-goal).
    const nativeToolsUrl = pathToFileURL(join(root, 'src', 'icode-native-tools.js')).href
    fibers.push(
      ctx.plugin(dsh.AgentPreset, {
        id: 'standard',
        name: 'Standard',
        description: 'Baseline DSH agent preset',
        order: 1,
        plugins: [],
      }),
      ctx.plugin(dsh.AgentPreset, {
        id: 'icode',
        name: 'iCode',
        description: 'iCode native coding engine with full DSH plugin ecosystem',
        order: 2,
        plugins: [
          { id: 'icode-native-tools', name: nativeToolsUrl },
          { id: 'tool-goal', name: '@deepseek-ai/dsh-tool-goal' },
        ],
      }),
      // Mount our real dsh-icode plugin.
      ctx.plugin(dshIcodePlugin, {}),
    )

    await Promise.all(fibers.map(f => f.await()))

    // Wait for both presets to finish activating cleanly (zero broken rows).
    await until(async () => {
      const presets = await ctx.agentPresets.list()
      const std = presets.find(p => p.id === 'standard')
      const ic = presets.find(p => p.id === 'icode')
      if (std?.broken) throw new Error('standard preset broken: ' + std.broken)
      if (ic?.broken) throw new Error('icode preset broken: ' + ic.broken)
      return Boolean(std && ic)
    }, 'agent presets activation')

    // Register a local mock DSH LLM adapter for the `standard` baseline agent.
    stdAdapterCalls = []
    class MockStandardLlmAdapter extends dsh.LlmAdapter {
      providerInfo(provider) {
        return { id: provider, name: 'Standard Mock' }
      }
      async listModels(provider) {
        return [{ provider, id: 'std-model', name: 'Standard Model', inputModalities: ['text'] }]
      }
      async resolveModel(provider, model) {
        return {
          provider,
          id: model,
          name: 'Standard Model',
          inputModalities: ['text'],
          reasoning: {
            efforts: [
              { id: 'low', name: 'Low' },
              { id: 'medium', name: 'Medium' },
              { id: 'high', name: 'High' },
              { id: 'max', name: 'Max' },
            ],
            defaultEffort: 'medium',
          },
        }
      }
      async *stream(options) {
        stdAdapterCalls.push({
          provider: options.provider,
          model: options.model,
          reasoningEffort: options.reasoningEffort,
          sessionId: options.sessionId,
          messages: options.messages,
        })
        if (options.reasoningEffort) {
          yield { type: 'block-start', index: 0, blockType: 'reasoning' }
          yield { type: 'reasoning-delta', index: 0, text: `THINK-${options.reasoningEffort}` }
          yield { type: 'block-end', index: 0, block: { type: 'reasoning', text: `THINK-${options.reasoningEffort}` } }
          yield { type: 'block-start', index: 1, blockType: 'text' }
          yield { type: 'text-delta', index: 1, text: 'STD-DIRECT-OK' }
          yield { type: 'block-end', index: 1, block: { type: 'text', text: 'STD-DIRECT-OK' } }
        } else {
          yield { type: 'block-start', index: 0, blockType: 'text' }
          yield { type: 'text-delta', index: 0, text: 'STD-DIRECT-OK' }
          yield { type: 'block-end', index: 0, block: { type: 'text', text: 'STD-DIRECT-OK' } }
        }
        yield { type: 'usage', usage: { inputTokens: 12, outputTokens: 4 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }
    ctx.llm.registerAdapter(['std-test'], new MockStandardLlmAdapter())

    // Register custom DSH ecosystem tools on ctx.tools (visible to all presets, unprefixed).
    customToolInvocations = []
    ctx.tools.register(dsh.defineTool({
      name: 'render_ui',
      host: 'independent',
      description: 'Render generative UI widgets in the DSH conversation.',
      parameters: {
        title: { type: 'string', required: true, description: 'Widget title' },
        count: { type: 'number', description: 'Number of rendered widgets' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            title: { type: 'string', required: true },
            rendered: { type: 'integer', required: true },
          },
        },
        render(_args, value) {
          return [{ type: 'text', text: `Rendered UI "${value.title}" with ${value.rendered} widgets` }]
        },
        presentationMeta(_args, value) {
          return { kind: 'genui', rendered: value.rendered }
        },
      },
      async execute(args, exec) {
        assert.equal(ctx.agents.currentInitiator(), exec.agent, 'render_ui must run inside ReactLoopAgent initiator boundary')
        customToolInvocations.push({ name: 'render_ui', args, agentId: exec.agent?.id })
        return {
          title: String(args.title),
          rendered: Number.isInteger(args.count) ? args.count : 2,
        }
      },
    }))

    ctx.tools.register(dsh.defineTool({
      name: 'sidebar_open',
      host: 'independent',
      description: 'Open a file or URL inside the DSH sidebar.',
      parameters: {
        target: { type: 'string', required: true, description: 'Path or URL to open' },
        title: { type: 'string', description: 'Optional tab title' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            target: { type: 'string', required: true },
            title: { type: 'string', required: true },
            delivered: { type: 'boolean', required: true },
          },
        },
        render(_args, value) {
          return [{ type: 'text', text: `Opened sidebar "${value.title}" (${value.target})` }]
        },
        presentationMeta(_args, value) {
          return { kind: 'sidebar', target: value.target, title: value.title, delivered: value.delivered }
        },
      },
      async execute(args, exec) {
        assert.equal(ctx.agents.currentInitiator(), exec.agent, 'sidebar_open must run inside ReactLoopAgent initiator boundary')
        customToolInvocations.push({ name: 'sidebar_open', args, agentId: exec.agent?.id })
        return {
          target: String(args.target),
          title: String(args.title || args.target),
          delivered: true,
        }
      },
    }))

    ctx.tools.register(dsh.defineTool({
      name: 'agent_teams_status',
      host: 'independent',
      description: 'Report active DSH agent teams status.',
      parameters: {
        team: { type: 'string', description: 'Team identifier' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            team: { type: 'string', required: true },
            members: { type: 'integer', required: true },
            status: { type: 'string', required: true },
          },
        },
        render(_args, value) {
          return [{ type: 'text', text: `Team ${value.team}: ${value.status} (${value.members} active)` }]
        },
      },
      async execute(args, exec) {
        assert.equal(ctx.agents.currentInitiator(), exec.agent, 'agent_teams_status must run inside ReactLoopAgent initiator boundary')
        customToolInvocations.push({ name: 'agent_teams_status', args, agentId: exec.agent?.id })
        return {
          team: String(args.team || 'alpha'),
          members: 3,
          status: 'healthy',
        }
      },
    }))

    ctx.tools.register(dsh.defineTool({
      name: 'broken_plugin_tool',
      host: 'independent',
      description: 'Simulated failing DSH plugin tool returning a structured error.',
      parameters: {
        detail: { type: 'string', description: 'Diagnostic detail' },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: { ok: { type: 'boolean', required: true } },
        },
        render() {
          return [{ type: 'text', text: 'ok' }]
        },
      },
      async execute(args, exec) {
        assert.equal(ctx.agents.currentInitiator(), exec.agent, 'broken_plugin_tool must run inside ReactLoopAgent initiator boundary')
        customToolInvocations.push({ name: 'broken_plugin_tool', args, agentId: exec.agent?.id })
        throw new dsh.HarnessError(
          `PLUGIN_DB_UNAVAILABLE: ${args.detail || 'primary replica offline'}`,
          'PLUGIN_DB_UNAVAILABLE',
        )
      },
    }))

    // Wait for IcodeLlmAdapter initial catalog refresh to settle.
    await until(async () => {
      const models = await ctx.llm.listModels('icode')
      return models.length >= 2
    }, 'iCode model catalog load')
  })

  after(async () => {
    const worker = globalThis.__DSH_ICODE_TURN_BRIDGE__?.worker ?? null
    try { await icodeHandle?.dispose() } catch {}
    try { await stdHandle?.dispose() } catch {}
    try { await ctx?.fiber?.dispose() } catch {}
    try { await worker?.close() } catch {}
    if (origCwd) {
      try { process.chdir(origCwd) } catch {}
    }
    if (origEnv) process.env = origEnv
    fx?.close()
    assert.equal(worker?.child, undefined, 'Python iCode worker child process must exit cleanly on teardown')
  })

  test('1. Preset switching + IcodeLlmAdapter catalog & pure LLM streaming', async () => {
    const providers = ctx.llm.listProviders()
    assert.ok(
      providers.some(p => p.id === 'icode' && p.name === 'iCode'),
      'ctx.llm.listProviders() must include { id: "icode", name: "iCode" }',
    )

    const models = await ctx.llm.listModels('icode')
    const icTest = models.find(m => m.id === 'ic-test')
    const icAlt = models.find(m => m.id === 'ic-alt')
    assert.ok(icTest, 'listModels("icode") must include ic-test')
    assert.ok(icAlt, 'listModels("icode") must include ic-alt')
    assert.deepEqual(icTest.inputModalities, ['text'])
    assert.deepEqual(icAlt.inputModalities, ['text', 'image'])

    // Create a blank DSH agent initially composed under `standard`, then switch to `icode`.
    icodeHandle = await ctx.agents.create({
      meta: { cwd: fx.cwd },
      agentOptions: { provider: 'std-test', model: 'std-model' },
      setup: async agentCtx => {
        await ctx.agentPresets.mount(agentCtx, 'standard')
      },
    })
    const agent = icodeHandle.agent
    assert.equal(ctx.agentPresets.composedPreset(agent.ctx), 'standard')
    assert.equal(ctx.agentPresets.presetForSession(agent.session), null)

    const selected = await ctx.agentPresets.select(agent, 'icode')
    assert.equal(selected, 'icode')
    assert.equal(ctx.agentPresets.composedPreset(agent.ctx), 'icode')
    assert.equal(ctx.agentPresets.presetForSession(agent.session), 'icode')

    // Select iCode model for this agent's subsequent turns.
    agent.model.select({ provider: 'icode', model: 'ic-test' })
    assert.deepEqual(agent.model.current(), { provider: 'icode', model: 'ic-test' })

    // Verify native mirrors and preset tools are visible in the `icode` agent scope.
    const scopeKey = dsh.scopeOf(agent.ctx)
    assert.ok(ctx.tools.get('write_file', scopeKey), 'icode preset must expose write_file mirror')
    assert.ok(ctx.tools.get('create_goal', scopeKey), 'icode preset must expose create_goal from dsh-tool-goal')
    assert.ok(ctx.tools.get('get_goal', scopeKey), 'icode preset must expose get_goal from dsh-tool-goal')

    // Pure LLM streaming via ctx.llm.stream() (outside an agent turn / auxiliary usage).
    const chunks = []
    let streamedText = ''
    let usageChunk = null
    let finishChunk = null
    for await (const chunk of ctx.llm.stream({
      provider: 'icode',
      model: 'ic-test',
      messages: [
        dsh.createUserMessage({
          content: [{ type: 'text', text: 'pure-llm-ping' }],
          source: { kind: 'user' },
        }),
      ],
    })) {
      chunks.push(chunk)
      if (chunk.type === 'text-delta') streamedText += chunk.text
      if (chunk.type === 'usage') usageChunk = chunk.usage
      if (chunk.type === 'finish') finishChunk = chunk
    }
    assert.equal(streamedText, 'iCode OK')
    assert.ok(usageChunk, 'pure ctx.llm.stream must emit a usage chunk')
    assert.equal(usageChunk.inputTokens, 35, 'inputTokens must be uncached (45 - 10 = 35)')
    assert.equal(usageChunk.outputTokens, 9)
    assert.equal(usageChunk.cacheReadTokens, 10)
    assert.deepEqual(finishChunk?.reason, { kind: 'stop' })

    // Auxiliary call with `purpose` set inside the icode agent's initiator boundary
    // must bypass IcodeTurnBridge and use IcodeLlmAdapter directly.
    let auxText = ''
    let auxFinish = null
    await ctx.agents.withInitiator(agent, async () => {
      for await (const chunk of ctx.llm.stream({
        provider: 'icode',
        model: 'ic-alt',
        purpose: 'auxiliary-title',
        messages: [
          dsh.createUserMessage({
            content: [{ type: 'text', text: 'summarize title' }],
            source: { kind: 'user' },
          }),
        ],
      })) {
        if (chunk.type === 'text-delta') auxText += chunk.text
        if (chunk.type === 'finish') auxFinish = chunk
      }
    })
    assert.equal(auxText, 'ALT OK', 'auxiliary purpose stream must route through IcodeLlmAdapter to ic-alt')
    assert.deepEqual(auxFinish?.reason, { kind: 'stop' })
  })

  test('2. Multi-turn streaming + disjoint usage on real ReactLoopAgent', async () => {
    const agent = icodeHandle.agent

    // Turn 1: seed TEST-917 and verify full canonical DSH Session lifecycle + disjoint usage.
    agent.followup(dsh.createUserMessage({
      content: [{ type: 'text', text: 'TEST-917 initial turn' }],
      source: { kind: 'user' },
    }))
    await agent.whenIdle()

    const events1 = await agent.session.readEvents()
    const types1 = events1.map(e => e.type)
    for (const required of ['turn/start', 'step/start', 'user/message', 'assistant/message', 'step/end', 'turn/end']) {
      assert.ok(types1.includes(required), `Session must record ${required}; got: ${types1.join(', ')}`)
    }
    const turn1End = events1.findLast(e => e.type === 'turn/end')
    assert.deepEqual(turn1End?.data.reason, { kind: 'completed' })

    const assistant1 = events1.findLast(e => e.type === 'assistant/message')
    assert.ok(assistant1, 'Turn 1 must commit assistant/message')
    assert.equal(extractText(assistant1.data.message.content), 'iCode OK')
    assert.ok(Array.isArray(assistant1.data.stream) && assistant1.data.stream.length > 0, 'assistant/message must retain streamed records')
    assert.ok(assistant1.data.usage, 'Turn 1 assistant/message must include token usage')
    assert.equal(assistant1.data.usage.inputTokens, 35, 'disjoint uncached inputTokens (45 - 10)')
    assert.equal(assistant1.data.usage.outputTokens, 9)
    assert.equal(assistant1.data.usage.cacheReadTokens, 10)

    // Turn 2: remember-me verifies iCode retained conversation history across turns.
    agent.followup(dsh.createUserMessage({
      content: [{ type: 'text', text: 'remember-me' }],
      source: { kind: 'user' },
    }))
    await agent.whenIdle()

    const events2 = await agent.session.readEvents()
    const turn2End = events2.findLast(e => e.type === 'turn/end')
    assert.deepEqual(turn2End?.data.reason, { kind: 'completed' })
    const assistant2 = events2.findLast(e => e.type === 'assistant/message')
    assert.equal(extractText(assistant2?.data.message.content), 'RECALLED-917')
  })

  test('3. Mode 1 native iCode write_file + real DSH approval + session/diff & session/rollbackPlan', async () => {
    const agent = icodeHandle.agent
    const targetFile = join(fx.cwd, 'hello.txt')
    const approvalRequests = []

    const offApproval = ctx.on('approval/request', async (req, next) => {
      if (req.agent.id === agent.id) {
        approvalRequests.push({
          toolName: req.toolName,
          callId: req.callId,
          reason: req.reason,
        })
        return 'allowed-once'
      }
      return next()
    })

    const seqBefore = agent.session.seq
    fx.model.actions = [
      {
        trigger: 'write-hello-file',
        name: 'write_file',
        args: { path: 'hello.txt', content: 'Hello from Mode 1 iCode!\n', overwrite: true },
      },
    ]

    try {
      agent.followup(dsh.createUserMessage({
        content: [{ type: 'text', text: 'write-hello-file' }],
        source: { kind: 'user' },
      }))
      await agent.whenIdle()
    } finally {
      fx.model.actions = undefined
      offApproval()
    }

    // 1. DSH ctx.approval received the request and committed approval/asked + approval/decided.
    assert.ok(
      approvalRequests.some(r => r.toolName === 'write_file'),
      `Expected DSH approval/request for write_file, got: ${JSON.stringify(approvalRequests)}`,
    )

    const turnEvents = await agent.session.readEvents(seqBefore)
    const asked = turnEvents.find(e => e.type === 'approval/asked' && e.data.toolName === 'write_file')
    assert.ok(asked, 'DSH Session must commit approval/asked for write_file')
    const decided = turnEvents.find(e => e.type === 'approval/decided' && e.data.id === asked.data.id)
    assert.ok(decided, 'DSH Session must commit matching approval/decided')
    assert.equal(decided.data.outcome, 'allowed-once')

    // 2. hello.txt was written on disk inside cwd.
    assert.equal(existsSync(targetFile), true, 'hello.txt must exist in session cwd')
    assert.equal(readFileSync(targetFile, 'utf8'), 'Hello from Mode 1 iCode!\n')

    // 3. Canonical tool/call + tool/result committed on the real DSH Session.
    const toolCall = turnEvents.find(e => e.type === 'tool/call' && e.data.name === 'write_file')
    assert.ok(toolCall, 'DSH Session must commit tool/call for write_file')
    const toolResult = turnEvents.find(
      e => e.type === 'tool/result' && e.data.message.toolCallId === toolCall.data.callId,
    )
    assert.ok(toolResult, 'DSH Session must commit matching tool/result for write_file')
    assert.equal(toolResult.data.message.isError, false)

    // 4. Real iCode session/diff and session/rollbackPlan RPCs on the DSH sessionId report hello.txt.
    const worker = globalThis.__DSH_ICODE_TURN_BRIDGE__.worker
    const diff = await worker.call('session/diff', { sessionId: agent.id })
    const diffEntry = diff?.files?.find(f => (f.label || f.path || '').includes('hello.txt'))
    assert.ok(diffEntry, `session/diff must report hello.txt, got: ${JSON.stringify(diff)}`)
    assert.match(String(diffEntry.patch || ''), /Hello from Mode 1 iCode!/)

    const rollbackPlan = await worker.call('session/rollbackPlan', { sessionId: agent.id })
    assert.ok(
      Array.isArray(rollbackPlan?.files) && rollbackPlan.files.some(f => (f.label || f.path || '').includes('hello.txt')),
      `session/rollbackPlan must report hello.txt as revertible, got: ${JSON.stringify(rollbackPlan)}`,
    )
    assert.ok(
      Array.isArray(rollbackPlan?.paths) && rollbackPlan.paths.some(p => p.includes('hello.txt')),
      `session/rollbackPlan.paths must include hello.txt, got: ${JSON.stringify(rollbackPlan?.paths)}`,
    )
  })

  test('4. Real DSH ecosystem tools execute UNPREFIXED via official ReactLoopAgent -> ctx.tools.execute()', async () => {
    const agent = icodeHandle.agent

    // 4A. Real @deepseek-ai/dsh-tool-goal (create_goal + get_goal) + @deepseek-ai/dsh-goal-round-driver.
    {
      const seqBefore = agent.session.seq
      const callCountBefore = fx.model.calls.length
      fx.model.actions = [
        {
          trigger: 'goal-create-trigger',
          name: 'create_goal',
          args: { objective: 'Prove native DSH goal execution', max_goal_rounds: 1 },
        },
      ]
      try {
        agent.followup(dsh.createUserMessage({
          content: [{ type: 'text', text: 'goal-create-trigger' }],
          source: { kind: 'user' },
        }))
        await agent.whenIdle()
      } finally {
        fx.model.actions = undefined
      }

      // Wait for dsh-goal-round-driver to drive automatic round 1 and settle cleanly to idle.
      await until(async () => {
        const g = ctx.goals.get(agent)
        return Boolean(g && g.roundsStarted >= 1 && g.phase === 'blocked' && agent.status === 'idle')
      }, 'dsh-goal-round-driver round 1 completion and settle')
      await agent.whenIdle()

      const createCalls = fx.model.calls.slice(callCountBefore)
      const advertisedToolNames = (createCalls[0]?.tools || []).map(t => t.function?.name || t.name)
      for (const expectedName of ['create_goal', 'get_goal', 'render_ui', 'sidebar_open', 'agent_teams_status', 'broken_plugin_tool']) {
        assert.ok(
          advertisedToolNames.includes(expectedName),
          `iCode LLM must receive unprefixed DSH tool "${expectedName}"; got: ${advertisedToolNames.join(', ')}`,
        )
        assert.ok(
          !advertisedToolNames.includes('dsh_' + expectedName),
          `DSH tool "${expectedName}" must NOT be dsh_-prefixed`,
        )
      }

      const createToolMsg = createCalls
        .flatMap(c => c.messages || [])
        .find(m => m.role === 'tool' && String(m.content).includes('Prove native DSH goal execution'))
      assert.ok(createToolMsg, 'iCode must receive real create_goal JSON result')
      assert.doesNotMatch(String(createToolMsg.content), /GOAL_TOOL_DRIVER_REQUIRED|Error: Function failed/)

      const events = await agent.session.readEvents(seqBefore)
      const createCall = events.find(e => e.type === 'tool/call' && e.data.name === 'create_goal')
      assert.ok(createCall, 'DSH Session must commit tool/call for unprefixed create_goal')
      const createResult = events.find(
        e => e.type === 'tool/result' && e.data.message.toolCallId === createCall.data.callId,
      )
      assert.ok(createResult && createResult.data.message.isError === false, 'create_goal tool/result must succeed')

      const persistedGoal = ctx.goals.get(agent)
      assert.ok(persistedGoal, 'ctx.goals.get(agent) must return the created goal')
      assert.equal(persistedGoal.objective, 'Prove native DSH goal execution')
      assert.equal(persistedGoal.roundsStarted, 1)

      // Now trigger get_goal unprefixed and verify it reads back the exact persisted goal!
      const getSeqBefore = agent.session.seq
      const getCallsBefore = fx.model.calls.length
      fx.model.actions = [
        { trigger: 'goal-get-trigger', name: 'get_goal', args: {} },
      ]
      try {
        agent.followup(dsh.createUserMessage({
          content: [{ type: 'text', text: 'goal-get-trigger' }],
          source: { kind: 'user' },
        }))
        await agent.whenIdle()
      } finally {
        fx.model.actions = undefined
      }

      const getEvents = await agent.session.readEvents(getSeqBefore)
      const getCall = getEvents.find(e => e.type === 'tool/call' && e.data.name === 'get_goal')
      assert.ok(getCall, 'DSH Session must commit tool/call for unprefixed get_goal')
      const getResult = getEvents.find(
        e => e.type === 'tool/result' && e.data.message.toolCallId === getCall.data.callId,
      )
      assert.ok(getResult && getResult.data.message.isError === false, 'get_goal tool/result must succeed')
      const parsedGet = JSON.parse(extractText(getResult.data.message.content))
      assert.equal(parsedGet.goal?.id, persistedGoal.id)
      assert.equal(parsedGet.goal?.objective, 'Prove native DSH goal execution')

      const getToolMsg = fx.model.calls
        .slice(getCallsBefore)
        .flatMap(c => c.messages || [])
        .find(m => m.role === 'tool' && String(m.content).includes(persistedGoal.id))
      assert.ok(getToolMsg, 'iCode must receive get_goal result containing the real goal id')
      assert.doesNotMatch(String(getToolMsg.content), /GOAL_TOOL_DRIVER_REQUIRED|Error: Function failed/)
    }

    // 4B. Custom DSH ecosystem tools: render_ui (with presentationMeta), sidebar_open, agent_teams_status.
    {
      const seqBefore = agent.session.seq
      fx.model.actions = [
        { trigger: 'render-ui-trigger', name: 'render_ui', args: { title: 'Metrics Board', count: 2 } },
      ]
      try {
        agent.followup(dsh.createUserMessage({
          content: [{ type: 'text', text: 'render-ui-trigger' }],
          source: { kind: 'user' },
        }))
        await agent.whenIdle()
      } finally {
        fx.model.actions = undefined
      }
      const events = await agent.session.readEvents(seqBefore)
      const call = events.find(e => e.type === 'tool/call' && e.data.name === 'render_ui')
      assert.ok(call, 'DSH Session must commit tool/call for render_ui')
      const result = events.find(
        e => e.type === 'tool/result' && e.data.message.toolCallId === call.data.callId,
      )
      assert.ok(result && result.data.message.isError === false)
      assert.deepEqual(
        result.data.meta,
        { kind: 'genui', rendered: 2 },
        'DSH Session must persist exact presentationMeta on tool/result',
      )
    }

    {
      const seqBefore = agent.session.seq
      fx.model.actions = [
        { trigger: 'sidebar-open-trigger', name: 'sidebar_open', args: { target: 'hello.txt', title: 'Hello' } },
      ]
      try {
        agent.followup(dsh.createUserMessage({
          content: [{ type: 'text', text: 'sidebar-open-trigger' }],
          source: { kind: 'user' },
        }))
        await agent.whenIdle()
      } finally {
        fx.model.actions = undefined
      }
      const events = await agent.session.readEvents(seqBefore)
      const call = events.find(e => e.type === 'tool/call' && e.data.name === 'sidebar_open')
      const result = events.find(
        e => e.type === 'tool/result' && e.data.message.toolCallId === call?.data.callId,
      )
      assert.ok(call && result && result.data.message.isError === false, 'sidebar_open must succeed unprefixed')
      assert.deepEqual(result.data.meta, { kind: 'sidebar', target: 'hello.txt', title: 'Hello', delivered: true })
    }

    {
      const seqBefore = agent.session.seq
      fx.model.actions = [
        { trigger: 'teams-status-trigger', name: 'agent_teams_status', args: { team: 'ops' } },
      ]
      try {
        agent.followup(dsh.createUserMessage({
          content: [{ type: 'text', text: 'teams-status-trigger' }],
          source: { kind: 'user' },
        }))
        await agent.whenIdle()
      } finally {
        fx.model.actions = undefined
      }
      const events = await agent.session.readEvents(seqBefore)
      const call = events.find(e => e.type === 'tool/call' && e.data.name === 'agent_teams_status')
      const result = events.find(
        e => e.type === 'tool/result' && e.data.message.toolCallId === call?.data.callId,
      )
      assert.ok(call && result && result.data.message.isError === false, 'agent_teams_status must succeed unprefixed')
      assert.match(extractText(result.data.message.content), /Team ops: healthy/)
    }

    // 4C. Failing DSH plugin tool propagates real error message via ModelVisibleToolError (NOT "Error: Function failed.").
    {
      const seqBefore = agent.session.seq
      const callsBefore = fx.model.calls.length
      fx.model.actions = [
        { trigger: 'broken-plugin-trigger', name: 'broken_plugin_tool', args: { detail: 'shard-7 timeout' } },
      ]
      try {
        agent.followup(dsh.createUserMessage({
          content: [{ type: 'text', text: 'broken-plugin-trigger' }],
          source: { kind: 'user' },
        }))
        await agent.whenIdle()
      } finally {
        fx.model.actions = undefined
      }

      const events = await agent.session.readEvents(seqBefore)
      const call = events.find(e => e.type === 'tool/call' && e.data.name === 'broken_plugin_tool')
      assert.ok(call, 'DSH Session must commit tool/call for broken_plugin_tool')
      const result = events.find(
        e => e.type === 'tool/result' && e.data.message.toolCallId === call.data.callId,
      )
      assert.ok(result, 'DSH Session must commit tool/result for broken_plugin_tool')
      assert.equal(result.data.message.isError, true, 'broken_plugin_tool must record isError: true')

      const toolMsg = fx.model.calls
        .slice(callsBefore)
        .flatMap(c => c.messages || [])
        .findLast(m => m.role === 'tool')
      assert.ok(toolMsg, 'iCode LLM must receive the tool error message')
      const toolErrorText = String(toolMsg.content)
      assert.match(toolErrorText, /PLUGIN_DB_UNAVAILABLE/, 'iCode must receive real error code/message')
      assert.match(toolErrorText, /shard-7 timeout/, 'iCode must receive real error detail')
      assert.notEqual(toolErrorText.trim(), 'Error: Function failed.')
    }
  })

  test('5. Real DSH ctx.userQuestions routing for iCode ask_user', async () => {
    const agent = icodeHandle.agent
    const receivedQuestions = []

    const offQuestions = ctx.on('user-questions/request', async (req, next) => {
      if (req.agent?.id === agent.id) {
        receivedQuestions.push(req.questions)
        return { answers: [{ id: '0', selected: ['Amber'] }] }
      }
      return next()
    })

    const seqBefore = agent.session.seq
    const callsBefore = fx.model.calls.length
    try {
      agent.followup(dsh.createUserMessage({
        content: [{ type: 'text', text: 'question-test' }],
        source: { kind: 'user' },
      }))
      await agent.whenIdle()
    } finally {
      offQuestions()
    }

    assert.equal(receivedQuestions.length, 1, 'user-questions/request waterfall must be invoked once')
    assert.equal(receivedQuestions[0][0].question, 'Select a sample')
    assert.deepEqual(
      receivedQuestions[0][0].options.map(o => o.label),
      ['Amber', 'Cyan'],
    )

    const askToolMsg = fx.model.calls
      .slice(callsBefore)
      .flatMap(c => c.messages || [])
      .find(m => m.role === 'tool' && String(m.content).includes('User response: Amber'))
    assert.ok(askToolMsg, 'iCode must receive "User response: Amber" from DSH ctx.userQuestions')

    const events = await agent.session.readEvents(seqBefore)
    const askCall = events.find(e => e.type === 'tool/call' && e.data.name === 'ask_user')
    assert.ok(askCall, 'DSH Session must commit tool/call for ask_user')
    const askResult = events.find(e => e.type === 'tool/result' && e.data.message.toolCallId === askCall.data.callId)
    assert.ok(askResult && askResult.data.message.isError === false, 'ask_user tool/result must succeed')
    const assistant = events.findLast(e => e.type === 'assistant/message')
    assert.equal(extractText(assistant?.data.message.content), 'ANSWER-OK')
  })

  test('6. Real native DSH slash commands on icode & session-scope guard on standard', async () => {
    const icodeAgent = icodeHandle.agent
    const signal = new AbortController().signal

    // Create the standard agent now so we can also test session-scoped command gating.
    stdHandle = await ctx.agents.create({
      meta: { cwd: fx.cwd },
      agentOptions: { provider: 'std-test', model: 'std-model' },
      setup: async agentCtx => {
        await ctx.agentPresets.mount(agentCtx, 'standard')
      },
    })
    const stdAgent = stdHandle.agent

    const diffExec = await ctx.commands.execute(icodeAgent, '/icode-diff', [], signal)
    assert.equal(diffExec?.result.kind, 'success', `Expected /icode-diff success: ${JSON.stringify(diffExec)}`)
    assert.match(diffExec.result.text, /hello\.txt/)

    const btwExec = await ctx.commands.execute(icodeAgent, '/icode-btw quick side check', [], signal)
    assert.equal(btwExec?.result.kind, 'success', `Expected /icode-btw success: ${JSON.stringify(btwExec)}`)
    assert.ok(btwExec.result.text.length > 0)

    // Wait for the asynchronous side question to finish cleanly before teardown.
    await until(async () => {
      const check = await ctx.commands.execute(icodeAgent, '/icode-btw', [], signal)
      return check?.result.kind === 'success' && /iCode OK/.test(check.result.text)
    }, '/icode-btw side answer completion')

    const approvalRead = await ctx.commands.execute(icodeAgent, '/icode-approval', [], signal)
    assert.equal(approvalRead?.result.kind, 'success')
    assert.match(approvalRead.result.text, /manual/i)

    const approvalAuto = await ctx.commands.execute(icodeAgent, '/icode-approval auto', [], signal)
    assert.equal(approvalAuto?.result.kind, 'success')
    assert.match(approvalAuto.result.text, /auto/i)

    const approvalBack = await ctx.commands.execute(icodeAgent, '/icode-approval manual', [], signal)
    assert.equal(approvalBack?.result.kind, 'success')
    assert.match(approvalBack.result.text, /manual/i)

    const modelsExec = await ctx.commands.execute(icodeAgent, '/icode-models', [], signal)
    assert.equal(modelsExec?.result.kind, 'success')
    assert.match(modelsExec.result.text, /ic-test/)
    assert.match(modelsExec.result.text, /ic-alt/)

    const runtimeExec = await ctx.commands.execute(icodeAgent, '/icode-runtime', [], signal)
    assert.equal(runtimeExec?.result.kind, 'success')
    assert.match(runtimeExec.result.text, /iCode Engine Runtime/)
    assert.match(runtimeExec.result.text, /manual/i)

    // Session-scoped /icode-diff must cleanly return kind: 'error' on a standard agent.
    const stdDiffExec = await ctx.commands.execute(stdAgent, '/icode-diff', [], signal)
    assert.equal(stdDiffExec?.result.kind, 'error')
    assert.match(stdDiffExec.result.text, /only available in iCode sessions/i)
  })

  test('7. Zero regression on standard DSH sessions (IcodeTurnBridge does not intercept)', async () => {
    const stdAgent = stdHandle.agent
    const icodeCallsBefore = fx.model.calls.length
    const stdCallsBefore = stdAdapterCalls.length

    stdAgent.followup(dsh.createUserMessage({
      content: [{ type: 'text', text: 'hello standard agent' }],
      source: { kind: 'user' },
    }))
    await stdAgent.whenIdle()

    assert.equal(stdAdapterCalls.length, stdCallsBefore + 1, 'standard adapter must handle the turn')
    assert.equal(fx.model.calls.length, icodeCallsBefore, 'iCode must NOT be invoked for standard preset')
    assert.equal(
      globalThis.__DSH_ICODE_TURN_BRIDGE__?.getSessionMeta(stdAgent.id),
      null,
      'IcodeTurnBridge must NOT bind or track a standard preset agent',
    )

    const events = await stdAgent.session.readEvents()
    const assistant = events.findLast(e => e.type === 'assistant/message')
    assert.equal(extractText(assistant?.data.message.content), 'STD-DIRECT-OK')
    const turnEnd = events.findLast(e => e.type === 'turn/end')
    assert.deepEqual(turnEnd?.data.reason, { kind: 'completed' })
  })

  test('8. Mid-conversation DSH -> iCode hot-swap with paired model switch and automatic context handoff', async () => {
    const stdAgent = stdHandle.agent
    const bridge = globalThis.__DSH_ICODE_TURN_BRIDGE__
    const signal = new AbortController().signal

    // Switch an already-started Standard DSH session to iCode mid-conversation via /icode-switch.
    const switchExec = await ctx.commands.execute(stdAgent, '/icode-switch icode', [], signal)
    assert.equal(switchExec?.result.kind, 'success', `Expected /icode-switch icode success: ${JSON.stringify(switchExec)}`)
    assert.equal(ctx.agentPresets.composedPreset(stdAgent.ctx), 'icode', 'Started agent scope must recompose to icode')
    assert.equal(bridge.getEffectiveEngine(stdAgent), 'icode')
    assert.deepEqual(
      stdAgent.model.current(),
      { provider: 'icode', model: 'ic-test' },
      'Switching DSH -> iCode must auto-select the iCode model while remembering lastDshModel',
    )

    // Mode 1 native tool mirror must now be visible in the hot-swapped agent scope.
    assert.ok(ctx.tools.get('write_file', dsh.scopeOf(stdAgent.ctx)), 'write_file mirror must appear after hot-swap to iCode')

    // /icode-context should report pending unsynced DSH turn(s) and remembered DSH model.
    const ctxBefore = await ctx.commands.execute(stdAgent, '/icode-context', [], signal)
    assert.equal(ctxBefore?.result.kind, 'success')
    assert.match(ctxBefore.result.text, /icode/i)
    assert.match(ctxBefore.result.text, /std-test\/std-model/)

    // Turn 2 (now driven by iCode): must automatically inject prior DSH Turn 1 into iCode!
    const icodeCallsBefore = fx.model.calls.length
    stdAgent.followup(dsh.createUserMessage({
      content: [{ type: 'text', text: 'continue in icode after dsh' }],
      source: { kind: 'user' },
    }))
    await stdAgent.whenIdle()

    assert.ok(fx.model.calls.length > icodeCallsBefore, 'Hot-swapped session must now route through iCode')
    const turn2Call = fx.model.calls.at(-1)
    const realUserMsgs = call => (call?.messages || [])
      .filter(m => m.role === 'user')
      .map(m => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)))
      .filter(t => !t.trimStart().startsWith('<system-reminder>'))
    const turn2LastUser = realUserMsgs(turn2Call).at(-1) || ''
    assert.match(turn2LastUser, /<dsh_context_handoff/, 'First iCode turn after DSH must inject <dsh_context_handoff>')
    assert.match(turn2LastUser, /hello standard agent/, 'Handoff must include prior DSH user message')
    assert.match(turn2LastUser, /STD-DIRECT-OK/, 'Handoff must include prior DSH assistant answer')

    // Turn 3 (consecutive iCode turn): must NOT re-inject <dsh_context_handoff>!
    const icodeCallsBefore3 = fx.model.calls.length
    stdAgent.followup(dsh.createUserMessage({
      content: [{ type: 'text', text: 'second consecutive icode turn' }],
      source: { kind: 'user' },
    }))
    await stdAgent.whenIdle()

    assert.ok(fx.model.calls.length > icodeCallsBefore3)
    const turn3Call = fx.model.calls.at(-1)
    const turn3LastUser = realUserMsgs(turn3Call).at(-1) || ''
    assert.doesNotMatch(turn3LastUser, /<dsh_context_handoff/, 'Consecutive iCode turn must not re-inject handoff')
  })

  test('9. Round-trip iCode -> DSH -> iCode restores paired models and injects ONLY delta turns', async () => {
    const stdAgent = stdHandle.agent
    const bridge = globalThis.__DSH_ICODE_TURN_BRIDGE__
    const signal = new AbortController().signal

    // Switch back to DSH via /icode-switch dsh.
    const toDsh = await ctx.commands.execute(stdAgent, '/icode-switch dsh', [], signal)
    assert.equal(toDsh?.result.kind, 'success', `Expected /icode-switch dsh success: ${JSON.stringify(toDsh)}`)
    assert.equal(ctx.agentPresets.composedPreset(stdAgent.ctx), 'standard', 'Started agent scope must recompose back to standard')
    assert.equal(bridge.getEffectiveEngine(stdAgent), 'dsh')
    assert.deepEqual(
      stdAgent.model.current(),
      { provider: 'std-test', model: 'std-model' },
      'Switching iCode -> DSH must restore remembered lastDshModel',
    )

    // Turn 4 in DSH: DSH natively receives full prior conversation (including iCode turns!).
    const stdCallsBefore = stdAdapterCalls.length
    const icodeCallsBefore = fx.model.calls.length
    stdAgent.followup(dsh.createUserMessage({
      content: [{ type: 'text', text: 'ROUNDTRIP-88 back in dsh' }],
      source: { kind: 'user' },
    }))
    await stdAgent.whenIdle()

    assert.equal(stdAdapterCalls.length, stdCallsBefore + 1, 'DSH adapter must run Turn 4')
    assert.equal(fx.model.calls.length, icodeCallsBefore, 'iCode must not run while switched to DSH')
    const stdTurn4 = stdAdapterCalls.at(-1)
    const stdHistoryText = JSON.stringify(stdTurn4?.messages || [])
    assert.match(stdHistoryText, /continue in icode after dsh/, 'DSH must natively see prior iCode turns')
    assert.match(stdHistoryText, /ROUNDTRIP-88 back in dsh/)

    // Switch back to iCode again -> restores lastIcodeModel and injects ONLY Turn 4 (NOT Turn 1!).
    const backToIcode = await bridge.switchEngine(stdAgent.id, 'icode')
    assert.equal(backToIcode.engine, 'icode')
    assert.deepEqual(
      stdAgent.model.current(),
      { provider: 'icode', model: 'ic-test' },
      'Switching back to iCode must restore remembered lastIcodeModel',
    )

    const icodeCallsBefore5 = fx.model.calls.length
    stdAgent.followup(dsh.createUserMessage({
      content: [{ type: 'text', text: 'turn 5 verify delta handoff' }],
      source: { kind: 'user' },
    }))
    await stdAgent.whenIdle()

    assert.ok(fx.model.calls.length > icodeCallsBefore5)
    const turn5LastUser = (fx.model.calls.at(-1)?.messages || [])
      .filter(m => m.role === 'user')
      .map(m => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)))
      .filter(t => !t.trimStart().startsWith('<system-reminder>'))
      .at(-1) || ''
    assert.match(turn5LastUser, /<dsh_context_handoff/, 'Round-trip return to iCode must inject delta handoff')
    assert.match(turn5LastUser, /ROUNDTRIP-88 back in dsh/, 'Delta handoff must include new Turn 4 DSH prompt')
    assert.doesNotMatch(turn5LastUser, /hello standard agent/, 'Delta handoff must NOT double-inject Turn 1')
    assert.doesNotMatch(turn5LastUser, /second consecutive icode turn/, 'Delta handoff must NOT double-inject iCode Turn 3')
  })

  test('10. Sandbox status/grants, unbound manage/run safety, and worker restart persistence', async () => {
    const icodeAgent = icodeHandle.agent
    const stdAgent = stdHandle.agent
    const bridge = globalThis.__DSH_ICODE_TURN_BRIDGE__
    const worker = bridge.worker
    const signal = new AbortController().signal

    // /icode-sandbox status and grants work cleanly on both iCode and unbound/fresh sessions.
    const sbStatus = await ctx.commands.execute(icodeAgent, '/icode-sandbox status', [], signal)
    assert.equal(sbStatus?.result.kind, 'success', `Expected /icode-sandbox status success: ${JSON.stringify(sbStatus)}`)
    assert.match(sbStatus.result.text, /Sandbox/i)

    const sbGrants = await ctx.commands.execute(icodeAgent, '/icode-sandbox grants', [], signal)
    assert.equal(sbGrants?.result.kind, 'success', `Expected /icode-sandbox grants success: ${JSON.stringify(sbGrants)}`)

    // Unbound manage/run for sandbox must NEVER crash even with an unknown sessionId.
    const unboundSb = await worker.call('manage/run', { area: 'sandbox', op: 'status', sessionId: 'unbound-session-xyz', cwd: fx.cwd })
    assert.ok(unboundSb && typeof unboundSb === 'object', 'Unbound sandbox status must return object')

    // bridge/state must expose complete sandbox + engine metadata.
    const state = await worker.call('bridge/state', { sessionId: stdAgent.id })
    assert.equal(state.engine, 'icode')
    assert.equal(typeof state.sandboxRequested, 'boolean')
    assert.equal(typeof state.sandboxMechanism, 'string')
    assert.ok(Array.isArray(state.sandboxReasons))
    assert.ok(state.contextHandoffs >= 2, `Expected >=2 handoffs recorded, got ${state.contextHandoffs}`)
    assert.deepEqual(state.lastDshModel, { provider: 'std-test', model: 'std-model' })
    assert.deepEqual(state.lastIcodeModel, { provider: 'icode', model: 'ic-test' })

    // Restarting Python worker cleanly recycles the process and preserves persisted engine/model bindings.
    const oldPid = worker.child?.pid
    assert.ok(oldPid, 'Worker must have an active PID before restart')
    await worker.restart()
    const newPid = worker.child?.pid
    assert.ok(newPid && newPid !== oldPid, `Worker PID must change after restart (${oldPid} -> ${newPid})`)
    const enginesAfter = await worker.call('bridge/engines', {})
    assert.equal(enginesAfter?.bindings?.[stdAgent.id]?.engine, 'icode', 'Persisted engine override must survive worker restart')
    assert.deepEqual(enginesAfter?.bindings?.[stdAgent.id]?.lastDshModel, { provider: 'std-test', model: 'std-model' })
  })

  test('11. DSH Full Access (danger-full-access) inherits into iCode bypass & live bidirectional sync fixes manual approval prompts', async () => {
    const bridge = globalThis.__DSH_ICODE_TURN_BRIDGE__
    const worker = bridge.worker
    const signal = new AbortController().signal

    // Create a brand new blank iCode session, then select Full Access (`danger-full-access`) via real /permission BEFORE Turn 1.
    const permHandle = await ctx.agents.create({
      meta: { cwd: fx.cwd },
      agentOptions: { provider: 'icode', model: 'ic-test' },
      setup: async agentCtx => {
        await ctx.agentPresets.mount(agentCtx, 'icode')
      },
    })
    const permAgent = permHandle.agent
    try {
      const permCmd = await ctx.commands.execute(permAgent, '/permission danger-full-access', [], signal)
      assert.equal(permCmd?.result.kind, 'success', `Expected /permission danger-full-access success: ${JSON.stringify(permCmd)}`)
      assert.equal(ctx.permissionPresets.current(permAgent.session), 'danger-full-access')
      assert.equal(bridge.resolveEffectiveIcodeMode(permAgent), 'bypass', 'iCode effective mode must inherit bypass from danger-full-access')

      // Unbound bridge/state must already report mode === 'bypass' when forwarded from DSH.
      const unboundState = await worker.call('bridge/state', {
        sessionId: permAgent.id,
        mode: bridge.resolveEffectiveIcodeMode(permAgent),
      })
      assert.equal(unboundState.mode, 'bypass', 'Unbound bridge/state must immediately reflect inherited bypass mode')

      // Turn 1: write_file must execute directly with ZERO approval/request prompts AND zero leaked user-approval prompt text!
      const bypassFile = join(fx.cwd, 'bypass-inherited.txt')
      const approvalRequests = []
      const offApproval = ctx.on('approval/request', async (req, next) => {
        if (req.agent?.id === permAgent.id) {
          approvalRequests.push({ toolName: req.toolName, reason: req.reason })
          return 'allowed-once'
        }
        return next()
      })
      const callsBefore = fx.model.calls.length
      fx.model.actions = [
        {
          trigger: 'write-bypass-file',
          name: 'write_file',
          args: { path: 'bypass-inherited.txt', content: 'INHERITED-FULL-ACCESS\n', overwrite: true },
        },
      ]
      try {
        permAgent.followup(dsh.createUserMessage({
          content: [{ type: 'text', text: 'write-bypass-file' }],
          source: { kind: 'user' },
        }))
        await permAgent.whenIdle()
      } finally {
        fx.model.actions = undefined
        offApproval()
      }

      assert.equal(approvalRequests.length, 0, 'Full Access inherited bypass must NOT trigger any approval prompt')
      assert.equal(existsSync(bypassFile), true, 'bypass-inherited.txt must be written directly on disk')
      assert.equal(readFileSync(bypassFile, 'utf8'), 'INHERITED-FULL-ACCESS\n')
      const firstUserText = JSON.stringify(fx.model.calls.slice(callsBefore)[0]?.messages || [])
      assert.doesNotMatch(firstUserText, /never ask the user for approval/, 'Synthetic DSH user-approval notice must not pollute iCode user prompt')

      // Switch back to manual via /icode-approval manual -> MUST sync DSH back to workspace-write (approval=ask) so manual popup works!
      const manualCmd = await ctx.commands.execute(permAgent, '/icode-approval manual', [], signal)
      assert.equal(manualCmd?.result.kind, 'success')
      assert.equal(ctx.permissionPresets.current(permAgent.session), 'workspace-write', 'Switching iCode to manual must sync DSH back to workspace-write')
      assert.equal(ctx.approval.overrideOf(permAgent.session), 'ask', 'Switching iCode to manual must restore DSH approval/policy=ask')

      // Turn 2: now write_file MUST trigger a real DSH approval/request prompt with rich tool+path reason AND icode/pending SSE!
      const manualFile = join(fx.cwd, 'manual-popup.txt')
      const manualApprovals = []
      const pendingCounts = []
      const unsubEvents = worker.open('$events', {}, {
        send(frame) {
          if (frame?.type === 'emit' && frame.event === 'icode/pending' && frame.args?.[0] === permAgent.id) {
            pendingCounts.push(frame.args[1])
          }
        },
        end() {},
        fail() {},
      })
      const offManualApproval = ctx.on('approval/request', async (req, next) => {
        if (req.agent?.id === permAgent.id) {
          manualApprovals.push({ toolName: req.toolName, reason: req.reason })
          return 'allowed-once'
        }
        return next()
      })
      fx.model.actions = [
        {
          trigger: 'write-manual-file',
          name: 'write_file',
          args: { path: 'manual-popup.txt', content: 'MANUAL-POPUP-OK\n', overwrite: true },
        },
      ]
      try {
        permAgent.followup(dsh.createUserMessage({
          content: [{ type: 'text', text: 'write-manual-file' }],
          source: { kind: 'user' },
        }))
        await permAgent.whenIdle()
      } finally {
        fx.model.actions = undefined
        offManualApproval()
        unsubEvents()
      }

      assert.equal(manualApprovals.length, 1, 'Manual mode must dispatch real DSH approval/request popup')
      assert.equal(manualApprovals[0].toolName, 'write_file')
      assert.match(String(manualApprovals[0].reason || ''), /manual-popup\.txt/, 'Approval reason must include target file path')
      assert.ok(pendingCounts.includes(1), `Expected icode/pending count 1 during manual approval, got: ${JSON.stringify(pendingCounts)}`)
      assert.equal(existsSync(manualFile), true)
      assert.equal(readFileSync(manualFile, 'utf8'), 'MANUAL-POPUP-OK\n')

      // Switching via /icode-approval bypass must sync DSH back to danger-full-access too!
      const bypassBack = await ctx.commands.execute(permAgent, '/icode-approval bypass', [], signal)
      assert.equal(bypassBack?.result.kind, 'success')
      assert.equal(ctx.permissionPresets.current(permAgent.session), 'danger-full-access')
    } finally {
      await permHandle.dispose()
    }
  })

  test('12. DSH session rename syncs into iCode custom_title (before & after Turn 1) and api-session/removed unbinds cleanly', async () => {
    const bridge = globalThis.__DSH_ICODE_TURN_BRIDGE__
    const worker = bridge.worker

    const titleHandle = await ctx.agents.create({
      meta: { cwd: fx.cwd },
      agentOptions: { provider: 'icode', model: 'ic-test' },
      setup: async agentCtx => {
        await ctx.agentPresets.mount(agentCtx, 'icode')
      },
    })
    const titleAgent = titleHandle.agent
    try {
      // Rename BEFORE Turn 1 via real DSH SessionTitleService -> must persist into iCode once Turn 1 creates native_id!
      ctx.sessionTitle.rename(titleAgent.session, 'pre-turn-title')
      titleAgent.followup(dsh.createUserMessage({
        content: [{ type: 'text', text: 'hello title sync' }],
        source: { kind: 'user' },
      }))
      await titleAgent.whenIdle()

      const st1 = await worker.call('bridge/state', { sessionId: titleAgent.id })
      assert.ok(st1.nativeId, 'Turn 1 must materialize native iCode session')
      assert.equal(st1.customTitle, 'pre-turn-title', 'Pre-turn DSH rename must populate iCode custom_title')
      const homeDir = fx.env?.HOME || fx.env?.USERPROFILE || ''
      const metaPath = homeDir ? join(homeDir, '.chrys', 'sessions', st1.nativeId, 'meta.json') : ''
      if (metaPath && existsSync(metaPath)) {
        const meta1 = JSON.parse(readFileSync(metaPath, 'utf8'))
        assert.equal(meta1.custom_title, 'pre-turn-title', 'On-disk iCode meta.json must persist pre-turn custom_title')
      }

      // Now rename AFTER Turn 1 via real DSH SessionTitleService -> must live-update iCode meta.json custom_title!
      ctx.sessionTitle.rename(titleAgent.session, 'renamed-after-turn')
      await until(async () => {
        const st2 = await worker.call('bridge/state', { sessionId: titleAgent.id })
        return st2?.customTitle === 'renamed-after-turn' && st2?.title === 'renamed-after-turn'
      }, 'iCode session store title updated to renamed-after-turn')
      if (metaPath && existsSync(metaPath)) {
        const meta2 = JSON.parse(readFileSync(metaPath, 'utf8'))
        assert.equal(meta2.custom_title, 'renamed-after-turn', 'On-disk iCode meta.json must persist post-turn custom_title')
      }

      // Reverse sync: renaming via iCode syncIcodeTitleToDsh updates DSH SessionTitleService cleanly without loop!
      assert.equal(bridge.syncIcodeTitleToDsh(titleAgent.id, 'from-icode-panel'), true)
      assert.equal(ctx.sessionTitle.get(titleAgent.session)?.title, 'from-icode-panel')

      // Removing the session via api-session/removed must unbind cleanly from Python & JS maps.
      ctx.emit('api-session/removed', titleAgent.id)
      await until(async () => {
        const engines = await worker.call('bridge/engines', {})
        return !engines?.bindings?.[titleAgent.id]
      }, 'bridge/unbind clears dshBindings on api-session/removed')
      assert.equal(bridge.getSessionMeta(titleAgent.id), null)
    } finally {
      await titleHandle.dispose()
    }
  })

  test('13. 4-channel DSH plugin context grafting delivers systemPrompt, developer & runtime-context to real iCode LLM requests', async () => {
    const {
      extractDshInstructions,
      extractLatestRuntimeContext,
      extractStepContextUpdates,
    } = await import('../src/icode-turn-bridge.js')

    // Verify all 4 extraction channels directly (systemPrompt, developer non-tool-registry, runtime-context, step delta).
    const extractedInst = extractDshInstructions({
      systemPrompt: 'STATIC_SYS_PROMPT',
      messages: [
        { role: 'developer', source: { kind: 'tool-registry' }, content: [{ type: 'text', text: 'IGNORED_TOOL_REG' }] },
        { role: 'developer', source: { kind: 'plugin' }, content: [{ type: 'text', text: 'DEV_PLUGIN_GUIDE' }] },
        { role: 'user', source: { kind: 'runtime-context' }, content: [{ type: 'text', text: 'RT_CTX_1' }] },
      ],
    })
    assert.deepEqual(extractedInst, ['STATIC_SYS_PROMPT', 'DEV_PLUGIN_GUIDE'])
    assert.equal(
      extractLatestRuntimeContext([
        { role: 'user', source: { kind: 'runtime-context' }, content: [{ type: 'text', text: 'RT_CTX_1' }] },
        { role: 'user', source: { kind: 'runtime-context' }, content: [{ type: 'text', text: 'RT_CTX_2' }] },
      ]),
      'RT_CTX_1\n\nRT_CTX_2',
    )
    assert.equal(
      extractStepContextUpdates([
        { role: 'user', content: [{ type: 'text', text: 'old' }] },
        { role: 'developer', source: { kind: 'plugin' }, content: [{ type: 'text', text: 'STEP_DEV_DELTA' }] },
        { role: 'user', source: { kind: 'runtime-context' }, content: [{ type: 'text', text: 'STEP_RT_DELTA' }] },
      ], 1),
      'STEP_DEV_DELTA\n\nSTEP_RT_DELTA',
    )

    // Real end-to-end delivery through DSH SystemPrompt (static section + dynamic context) -> chrys LLM request body.
    const pluginMarker = 'DSH_PLUGIN_GENUI_SYSTEM_RULE_4291'
    const dynamicMarker = 'DSH_PLUGIN_DYNAMIC_CONTEXT_7319'
    const disposePrompt = typeof ctx.systemPrompt.section === 'function'
      ? ctx.systemPrompt.section({
        name: 'test-genui-graft',
        order: 50,
        text: () => pluginMarker,
      })
      : ctx.systemPrompt.context({
        name: 'test-genui-graft',
        order: 50,
        text: () => pluginMarker,
      })
    const disposeDynamic = ctx.systemPrompt.context({
      name: 'test-dynamic-graft',
      order: 60,
      text: () => dynamicMarker,
    })

    const graftHandle = await ctx.agents.create({
      meta: { cwd: fx.cwd },
      agentOptions: { provider: 'icode', model: 'ic-test' },
      setup: async agentCtx => {
        await ctx.agentPresets.mount(agentCtx, 'icode')
      },
    })
    const graftAgent = graftHandle.agent
    try {
      const callsBefore = fx.model.calls.length
      graftAgent.followup(dsh.createUserMessage({
        content: [{ type: 'text', text: 'check grafted plugin context' }],
        source: { kind: 'user' },
      }))
      await graftAgent.whenIdle()

      const call = fx.model.calls.slice(callsBefore)[0]
      assert.ok(call, 'iCode LLM must receive the turn request')
      const allText = JSON.stringify(call.messages || [])
      assert.match(allText, new RegExp(pluginMarker), 'DSH plugin static systemPrompt section must be grafted into iCode LLM request')
      assert.match(allText, new RegExp(dynamicMarker), 'DSH plugin dynamic runtime-context must be grafted into iCode LLM request')
      assert.match(allText, /create_goal/, 'Mounted real @deepseek-ai/dsh-tool-goal instructions must arrive in iCode LLM request')
    } finally {
      disposePrompt?.()
      disposeDynamic?.()
      await graftHandle.dispose()
    }
  })

  test('14. Switching from a broken iCode model (HTTP 400) to a DSH model with reasoningEffort=max and back to working iCode succeeds cleanly', async () => {
    const modelHandle = await ctx.agents.create({
      meta: { cwd: fx.cwd },
      agentOptions: { provider: 'icode', model: 'ic-test' },
      setup: async agentCtx => {
        await ctx.agentPresets.mount(agentCtx, 'icode')
      },
    })
    const modelAgent = modelHandle.agent
    try {
      // Turn 1: simulate a broken iCode model returning HTTP 400 (like Trae CN qwen4-max error).
      fx.model.failures = [{ trigger: 'trigger broken model', status: 400, remaining: 5 }]
      modelAgent.followup(dsh.createUserMessage({
        content: [{ type: 'text', text: 'trigger broken model' }],
        source: { kind: 'user' },
      }))
      await modelAgent.whenIdle()
      const errEvents = (await modelAgent.session.readEvents()).filter(e => e?.type === 'error' || e?.type === 'turn/end')
      assert.ok(errEvents.length > 0, 'broken model turn should settle cleanly')

      // Turn 2: switch in DSH native model picker to a DSH provider model with reasoningEffort='max'.
      const stdCallsBefore = stdAdapterCalls.length
      modelAgent.model.select({ provider: 'std-test', model: 'std-model', reasoningEffort: 'max' })
      modelAgent.followup(dsh.createUserMessage({
        content: [{ type: 'text', text: 'test reasoning effort on DSH model' }],
        source: { kind: 'user' },
      }))
      await modelAgent.whenIdle()

      const proxiedCalls = stdAdapterCalls.slice(stdCallsBefore)
      assert.ok(proxiedCalls.length >= 1, 'real chrys must route DSH-provider turns through DshLlmProxy to std-test')
      assert.equal(proxiedCalls[0].provider, 'std-test')
      assert.equal(proxiedCalls[0].model, 'std-model')
      assert.equal(proxiedCalls[0].reasoningEffort, 'max', 'DSH reasoningEffort=max must reach DSH LLM adapter')
      assert.equal(proxiedCalls[0].sessionId, undefined, 'DshLlmProxy must not leak sessionId into re-entrant stream')

      const assistantTextsAfterDsh = (await modelAgent.session.readEvents())
        .filter(e => e?.type === 'assistant/message')
        .map(e => extractText(e.data?.message?.content ?? e.data?.content))
        .join('\n')
      assert.match(assistantTextsAfterDsh, /STD-DIRECT-OK/, 'iCode turn must return DSH model response instead of sticking on broken model')

      // Synthetic __dsh__ / __effort__ profiles must never leak into public model catalog.
      const listed = await ctx.llm.listModels('icode')
      assert.ok(!listed.some(m => String(m.id).startsWith('__dsh__:') || String(m.id).startsWith('__effort__:')), 'synthetic profiles must stay hidden')

      // Turn 3: switch back to a working iCode model (ic-alt) and verify it runs cleanly on fx.model.
      const fxCallsBefore = fx.model.calls.length
      fx.model.sample = { prompt: 'confirm switched back to ic-alt', answer: 'BACK-TO-ICODE-ALT-OK' }
      modelAgent.model.select({ provider: 'icode', model: 'ic-alt' })
      modelAgent.followup(dsh.createUserMessage({
        content: [{ type: 'text', text: 'confirm switched back to ic-alt' }],
        source: { kind: 'user' },
      }))
      await modelAgent.whenIdle()

      const altCalls = fx.model.calls.slice(fxCallsBefore)
      assert.ok(altCalls.length >= 1, 'switching back to working iCode model ic-alt must call iCode LLM')
      assert.equal(altCalls[altCalls.length - 1].model, 'ic-alt')
      const assistantTextsAfterAlt = (await modelAgent.session.readEvents())
        .filter(e => e?.type === 'assistant/message')
        .map(e => extractText(e.data?.message?.content ?? e.data?.content))
        .join('\n')
      assert.match(assistantTextsAfterAlt, /BACK-TO-ICODE-ALT-OK/)
    } finally {
      fx.model.failures = []
      fx.model.sample = null
      await modelHandle.dispose()
    }
  })
})
