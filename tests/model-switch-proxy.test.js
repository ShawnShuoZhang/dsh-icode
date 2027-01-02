import test from 'node:test'
import assert from 'node:assert/strict'
import { DshLlmProxy, isProxySignal } from '../src/dsh-llm-proxy.js'
import { IcodeTurnBridge } from '../src/icode-turn-bridge.js'
import { IcodeEngineSwitcher } from '../src/icode-engine-switcher.js'
import { DshSessionSync } from '../src/icode-session-sync.js'

function parseSseFrames(text) {
  const frames = []
  let done = false
  for (const block of text.split('\n\n')) {
    const trimmed = block.trim()
    if (!trimmed) continue
    for (const line of trimmed.split('\n')) {
      if (!line.startsWith('data:')) continue
      const payload = line.slice(5).trim()
      if (payload === '[DONE]') {
        done = true
      } else {
        frames.push(JSON.parse(payload))
      }
    }
  }
  return { frames, done }
}

test('DshLlmProxy: streaming SSE translates messages, tools, reasoningEffort, reasoning_content, tool_calls, and usage', async () => {
  const capturedCalls = []
  const savedImages = []
  const ctx = {
    llm: {
      async resolveModelInfo(provider, model) {
        return {
          provider,
          id: model,
          name: 'DeepSeek-V4.1-Flash',
          inputModalities: ['text', 'image'],
          context: { contextWindow: 1048576 },
          defaultMaxTokens: 256000,
          reasoning: {
            efforts: [
              { id: 'off', name: 'Off' },
              { id: 'low', name: 'Low' },
              { id: 'high', name: 'High' },
              { id: 'max', name: 'Max' },
            ],
            defaultEffort: 'high',
          },
        }
      },
      async *stream(options) {
        capturedCalls.push(options)
        yield { type: 'block-start', index: 0, blockType: 'reasoning' }
        yield { type: 'reasoning-delta', index: 0, text: 'Step 1: ' }
        yield { type: 'reasoning-delta', index: 0, text: 'check files' }
        yield { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'Step 1: check files' } }
        yield { type: 'block-start', index: 1, blockType: 'text' }
        yield { type: 'text-delta', index: 1, text: 'Calling tools now.' }
        yield { type: 'block-end', index: 1, block: { type: 'text', text: 'Calling tools now.' } }
        yield { type: 'block-start', index: 2, blockType: 'tool-call' }
        yield { type: 'tool-call-delta', index: 2, id: 'call_a', name: 'read_file', argumentsDelta: '{"path":' }
        yield { type: 'tool-call-delta', index: 2, id: 'call_a', argumentsDelta: '"a.txt"}' }
        yield { type: 'block-end', index: 2, block: { type: 'tool-call', id: 'call_a', name: 'read_file', arguments: '{"path":"a.txt"}' } }
        // Zero-arg tool call where adapter sends empty delta and full '{}' on block-end
        yield { type: 'block-start', index: 3, blockType: 'tool-call' }
        yield { type: 'tool-call-delta', index: 3, id: 'call_b', name: 'pwd', argumentsDelta: '' }
        yield { type: 'block-end', index: 3, block: { type: 'tool-call', id: 'call_b', name: 'pwd', arguments: '{}' } }
        yield {
          type: 'usage',
          usage: {
            inputTokens: 120,
            cacheReadTokens: 80,
            outputTokens: 45,
            reasoningTokens: 25,
            totalTokens: 245,
          },
        }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
      },
    },
    get(name) {
      if (name === 'llm') return this.llm
      if (name === 'attachments') {
        return {
          async saveImage(input) {
            savedImages.push(input)
            return {
              attachmentId: 'att-1',
              mediaType: input.mediaType,
              bytes: input.data.byteLength,
              width: 1,
              height: 1,
            }
          },
        }
      }
      return undefined
    },
  }

  const proxy = new DshLlmProxy(ctx)
  try {
    const route = await proxy.prepareRoute('sess-proxy-1', {
      provider: 'deepseek',
      model: 'deepseek-flash',
      reasoningEffort: 'max',
    })

    assert.match(route.baseUrl, /^http:\/\/127\.0\.0\.1:\d+\/v1$/)
    assert.equal(route.apiKey.length, 64)
    assert.match(route.routeModel, /^dsh:sess-proxy-1:\d+$/)
    assert.equal(route.provider, 'deepseek')
    assert.equal(route.model, 'deepseek-flash')
    assert.equal(route.name, 'DeepSeek-V4.1-Flash')
    assert.equal(route.reasoningEffort, 'max')
    assert.equal(route.contextWindow, 1048576)
    assert.equal(route.maxTokens, 256000)
    assert.equal(route.vision, true)

    const res = await fetch(`${route.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${route.apiKey}`,
      },
      body: JSON.stringify({
        model: route.routeModel,
        stream: true,
        temperature: 0.3,
        max_tokens: 4096,
        stop: ['END'],
        reasoning_effort: 'low',
        messages: [
          { role: 'system', content: 'System A' },
          { role: 'developer', content: 'Dev B' },
          {
            role: 'user',
            content: [
              { type: 'text', text: 'Inspect this image' },
              { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } },
            ],
          },
          {
            role: 'assistant',
            reasoning_content: 'Prior thought',
            content: 'Prior reply',
            tool_calls: [
              { id: 'call_prev', type: 'function', function: { name: 'ls', arguments: '{"dir":"."}' } },
            ],
          },
          { role: 'tool', tool_call_id: 'call_prev', content: 'file1.js' },
        ],
        tools: [
          {
            type: 'function',
            function: {
              name: 'read_file',
              description: 'Read file contents',
              parameters: { type: 'object', properties: { path: { type: 'string' } } },
            },
          },
        ],
      }),
    })

    assert.equal(res.status, 200)
    assert.match(res.headers.get('content-type') || '', /text\/event-stream/)
    const sseText = await res.text()
    const { frames, done } = parseSseFrames(sseText)
    assert.equal(done, true)

    // Verify DSH llm.stream invocation shape
    assert.equal(capturedCalls.length, 1)
    const call = capturedCalls[0]
    assert.equal(call.provider, 'deepseek')
    assert.equal(call.model, 'deepseek-flash')
    assert.equal(call.reasoningEffort, 'max', 'route reasoningEffort must take precedence over body reasoning_effort')
    assert.equal(call.system, 'System A\n\nDev B')
    assert.equal(call.temperature, 0.3)
    assert.equal(call.maxTokens, 4096)
    assert.deepEqual(call.stop, ['END'])
    assert.equal('sessionId' in call, false, 'proxy must not pass sessionId to ctx.llm.stream')
    assert.equal(isProxySignal(call.signal), true, 'proxy AbortSignal must be registered in proxySignals')
    assert.equal(isProxySignal(new AbortController().signal), false)

    // Verify translated messages
    assert.equal(call.messages.length, 3)
    assert.equal(call.messages[0].role, 'user')
    assert.equal(call.messages[0].content[0].text, 'Inspect this image')
    assert.equal(call.messages[0].content[1].type, 'image')
    assert.equal(call.messages[0].content[1].attachment.attachmentId, 'att-1')
    assert.equal(savedImages.length, 1)

    assert.equal(call.messages[1].role, 'assistant')
    assert.deepEqual(call.messages[1].source, { kind: 'model', provider: 'deepseek', model: 'deepseek-flash' })
    assert.deepEqual(call.messages[1].content, [
      { type: 'reasoning', text: 'Prior thought' },
      { type: 'text', text: 'Prior reply' },
      { type: 'tool-call', id: 'call_prev', name: 'ls', arguments: '{"dir":"."}' },
    ])

    assert.equal(call.messages[2].role, 'tool')
    assert.equal(call.messages[2].toolCallId, 'call_prev')
    assert.deepEqual(call.messages[2].source, { kind: 'tool', callId: 'call_prev' })
    assert.deepEqual(call.messages[2].content, [{ type: 'text', text: 'file1.js' }])

    assert.deepEqual(call.tools, [
      {
        name: 'read_file',
        description: 'Read file contents',
        parameters: { type: 'object', properties: { path: { type: 'string' } } },
      },
    ])

    // Verify OpenAI SSE output reconstruction
    const reasoning = frames.map(f => f.choices?.[0]?.delta?.reasoning_content || '').join('')
    const content = frames.map(f => f.choices?.[0]?.delta?.content || '').join('')
    assert.equal(reasoning, 'Step 1: check files')
    assert.equal(content, 'Calling tools now.')

    const tcMap = new Map()
    for (const f of frames) {
      for (const tc of f.choices?.[0]?.delta?.tool_calls || []) {
        const cur = tcMap.get(tc.index) || { id: '', name: '', arguments: '' }
        if (tc.id) cur.id = tc.id
        if (tc.function?.name) cur.name = tc.function.name
        if (typeof tc.function?.arguments === 'string') cur.arguments += tc.function.arguments
        tcMap.set(tc.index, cur)
      }
    }
    assert.deepEqual([...tcMap.keys()], [0, 1], 'tool_calls indices must be sequential 0, 1')
    assert.deepEqual(tcMap.get(0), { id: 'call_a', name: 'read_file', arguments: '{"path":"a.txt"}' })
    assert.deepEqual(tcMap.get(1), { id: 'call_b', name: 'pwd', arguments: '{}' })

    const finishFrame = frames.find(f => f.choices?.[0]?.finish_reason)
    assert.equal(finishFrame?.choices[0].finish_reason, 'tool_calls')

    const usageFrame = frames.find(f => f.usage)
    assert.deepEqual(usageFrame?.usage, {
      prompt_tokens: 200,
      completion_tokens: 45,
      total_tokens: 245,
      prompt_tokens_details: { cached_tokens: 80 },
      completion_tokens_details: { reasoning_tokens: 25 },
    })
  } finally {
    proxy.dispose()
  }
})

test('DshLlmProxy: non-streaming JSON aggregation, auth 401, unknown model 404, upstream 502, and route eviction', async () => {
  let mode = 'ok'
  const ctx = {
    llm: {
      async resolveModel(_provider, model) {
        return { name: `Mock ${model}`, contextWindow: 65536, maxTokens: 8192, vision: false }
      },
      async *stream(_options) {
        if (mode === 'error') {
          yield { type: 'finish', reason: { kind: 'error', failure: { code: 'RATE_LIMIT', message: 'Too many requests' } } }
          return
        }
        yield { type: 'reasoning-delta', index: 0, text: 'thinking...' }
        yield { type: 'text-delta', index: 1, text: 'Hello ' }
        yield { type: 'text-delta', index: 1, text: 'world!' }
        yield { type: 'tool-call-delta', index: 2, id: 'call_1', name: 'echo', argumentsDelta: '{"x":1}' }
        yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 5 } }
        yield { type: 'finish', reason: { kind: 'max-tokens' } }
      },
    },
  }

  const proxy = new DshLlmProxy(ctx)
  try {
    const route = await proxy.prepareRoute('sess-json', { provider: 'openai', model: 'gpt-4.1' })
    assert.equal(route.name, 'Mock gpt-4.1')
    assert.equal(route.contextWindow, 65536)
    assert.equal(route.maxTokens, 8192)
    assert.equal(route.vision, false)

    // 1. Missing / bad auth -> 401
    const unauth1 = await fetch(`${route.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: route.routeModel, messages: [] }),
    })
    assert.equal(unauth1.status, 401)

    const unauth2 = await fetch(`${route.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer wrong-token' },
      body: JSON.stringify({ model: route.routeModel, messages: [] }),
    })
    assert.equal(unauth2.status, 401)

    // 2. Unknown route model -> 404
    const notFound = await fetch(`${route.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${route.apiKey}` },
      body: JSON.stringify({ model: 'dsh:missing:999', messages: [] }),
    })
    assert.equal(notFound.status, 404)

    // 3. Non-streaming completion
    const okRes = await fetch(`${route.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${route.apiKey}` },
      body: JSON.stringify({
        model: route.routeModel,
        stream: false,
        messages: [{ role: 'user', content: 'hi' }],
      }),
    })
    assert.equal(okRes.status, 200)
    const json = await okRes.json()
    assert.equal(json.object, 'chat.completion')
    assert.equal(json.choices[0].finish_reason, 'length')
    assert.equal(json.choices[0].message.role, 'assistant')
    assert.equal(json.choices[0].message.content, 'Hello world!')
    assert.equal(json.choices[0].message.reasoning_content, 'thinking...')
    assert.deepEqual(json.choices[0].message.tool_calls, [
      { id: 'call_1', type: 'function', function: { name: 'echo', arguments: '{"x":1}' } },
    ])
    assert.deepEqual(json.usage, { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 })

    // 4. Upstream error before any chunks -> 502 (streaming & non-streaming)
    mode = 'error'
    const errStreamRes = await fetch(`${route.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${route.apiKey}` },
      body: JSON.stringify({ model: route.routeModel, stream: true, messages: [{ role: 'user', content: 'hi' }] }),
    })
    assert.equal(errStreamRes.status, 502)
    const errPayload = await errStreamRes.json()
    assert.match(errPayload.error.message, /Too many requests/)

    // 5. Route eviction (> 8 per session)
    const firstKey = route.routeModel
    for (let i = 0; i < 9; i++) {
      await proxy.prepareRoute('sess-json', { provider: 'openai', model: `m-${i}` })
    }
    assert.equal(proxy.routes.has(firstKey), false, 'oldest route must be evicted once session exceeds 8 routes')
    assert.equal(proxy.routes.size, 8)
  } finally {
    proxy.dispose()
    assert.equal(proxy.routes.size, 0)
  }
})

test('IcodeTurnBridge: bypasses llm/stream for proxy signals, forwards dshProxy for DSH models and reasoningEffort for iCode models', async () => {
  const openCalls = []
  const llmStreamListeners = []
  const directLlmCalls = []
  const agent = {
    id: 'sess-bridge-1',
    session: { id: 'sess-bridge-1', header: { agentPreset: 'icode', cwd: '/tmp/proj' } },
    model: { current: () => ({ provider: 'deepseek', model: 'deepseek-flash', reasoningEffort: 'max' }) },
  }

  const fakeCtx = {
    on(event, fn) {
      if (event === 'llm/stream') llmStreamListeners.push(fn)
      return () => {}
    },
    llm: {
      async resolveModelInfo(provider, model) {
        return {
          provider,
          id: model,
          name: 'DeepSeek-V4.1-Flash',
          context: { contextWindow: 1048576 },
          defaultMaxTokens: 256000,
          inputModalities: ['text', 'image'],
        }
      },
      async *stream(options) {
        // Simulate Cordis waterfall running IcodeTurnBridge's llm/stream listener!
        const next = async function* () {
          directLlmCalls.push(options)
          yield { type: 'text-delta', index: 0, text: 'from-real-dsh' }
          yield { type: 'finish', reason: { kind: 'stop' } }
        }
        const intercepted = llmStreamListeners[0](options, next)
        for await (const chunk of intercepted) yield chunk
      },
    },
    get(name) {
      if (name === 'llm') return this.llm
      if (name === 'agents') {
        return {
          currentInitiator: () => agent,
          get: id => (id === agent.id ? agent : undefined),
          list: () => [agent],
        }
      }
      if (name === 'agentPresets') return { composedPreset: () => 'icode' }
      return undefined
    },
  }

  const worker = {
    async call(method) {
      if (method === 'bridge/engines') return { defaultEngine: 'icode', sessions: {} }
      return { ok: true }
    },
    open(method, args, callbacks) {
      openCalls.push({ method, args })
      queueMicrotask(() => {
        callbacks.send({ type: 'delta', text: 'ok' })
        callbacks.send({ type: 'turn-end', status: 'completed' })
      })
      return () => {}
    },
  }

  const proxy = new DshLlmProxy(fakeCtx)
  const bridge = new IcodeTurnBridge(fakeCtx, worker, { dshLlmProxy: proxy })
  bridge.install()

  try {
    // 1. DSH model on iCode engine -> bridge/turn receives dshProxy with reasoningEffort
    const chunks1 = []
    for await (const c of bridge.interceptStream({
      provider: 'deepseek',
      model: 'deepseek-flash',
      reasoningEffort: 'max',
      messages: [{ id: 'u1', role: 'user', content: [{ type: 'text', text: 'test reasoning' }] }],
    }, () => { throw new Error('should intercept iCode turn') })) {
      chunks1.push(c)
    }
    assert.equal(openCalls.length, 1)
    const dshTurnArgs = openCalls[0].args
    assert.equal(dshTurnArgs.model, undefined)
    assert.ok(dshTurnArgs.dshProxy, 'DSH model turn must pass dshProxy to bridge/turn')
    assert.equal(dshTurnArgs.dshProxy.provider, 'deepseek')
    assert.equal(dshTurnArgs.dshProxy.model, 'deepseek-flash')
    assert.equal(dshTurnArgs.dshProxy.reasoningEffort, 'max')
    assert.equal(dshTurnArgs.dshProxy.contextWindow, 1048576)
    assert.equal(dshTurnArgs.dshProxy.vision, true)

    // 2. Calling the proxy URL while agents.currentInitiator() === iCode agent MUST NOT re-intercept!
    const httpRes = await fetch(`${dshTurnArgs.dshProxy.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${dshTurnArgs.dshProxy.apiKey}`,
      },
      body: JSON.stringify({
        model: dshTurnArgs.dshProxy.routeModel,
        stream: false,
        messages: [{ role: 'user', content: 'ping' }],
      }),
    })
    assert.equal(httpRes.status, 200)
    const proxyJson = await httpRes.json()
    assert.equal(proxyJson.choices[0].message.content, 'from-real-dsh')
    assert.equal(directLlmCalls.length, 1)
    assert.equal(directLlmCalls[0].reasoningEffort, 'max')
    assert.equal(openCalls.length, 1, 'proxy HTTP call must never re-enter bridge/turn')

    // 3. Native iCode model on iCode engine -> forwards model + reasoningEffort without dshProxy
    for await (const _c of bridge.interceptStream({
      provider: 'icode',
      model: 'ic-pro',
      reasoningEffort: 'high',
      messages: [{ id: 'u2', role: 'user', content: [{ type: 'text', text: 'native icode' }] }],
    }, () => { throw new Error('should intercept iCode turn') })) {
      // drain
    }
    assert.equal(openCalls.length, 2)
    assert.equal(openCalls[1].args.model, 'ic-pro')
    assert.equal(openCalls[1].args.reasoningEffort, 'high')
    assert.equal(openCalls[1].args.dshProxy, undefined)
  } finally {
    bridge.dispose()
    proxy.dispose()
  }
})

test('DshSessionSync & IcodeEngineSwitcher: syncs DSH proxy / iCode reasoningEffort on model/selection and preserves P2-02 model memory', async () => {
  const rpcCalls = []
  let currentModel = { provider: 'dsh-test', model: 'dsh-m1', reasoningEffort: 'high' }
  let activePreset = 'standard'

  const agent = {
    id: 'sess-sync-1',
    session: { id: 'sess-sync-1', header: { cwd: '/tmp/ws' } },
    model: {
      current: () => currentModel,
      select: sel => { currentModel = sel },
    },
  }

  const fakeCtx = {
    llm: {
      listProviders: () => [{ id: 'dsh-test' }, { id: 'deepseek' }, { id: 'icode' }],
      listModels: async provider => provider === 'icode'
        ? [{ id: 'ic-default' }, { id: 'ic-alt' }]
        : [{ id: 'dsh-m1' }],
      async resolveModelInfo(provider, model) {
        return { provider, id: model, name: `${provider}:${model}`, context: { contextWindow: 131072 } }
      },
    },
    get(name) {
      if (name === 'llm') return this.llm
      if (name === 'agents') return { get: id => (id === agent.id ? agent : undefined), list: () => [agent] }
      if (name === 'agentPresets') {
        return {
          defaultId: 'standard',
          select: async () => { throw new Error('agent-preset/locked') },
          recompose: async (_ctx, preset) => { activePreset = preset },
          composedPreset: () => activePreset,
        }
      }
      return undefined
    },
  }

  const worker = {
    async call(method, args) {
      rpcCalls.push({ method, args })
      if (method === 'bridge/engines') return { defaultEngine: 'dsh', sessions: {} }
      return { ok: true }
    },
  }

  const proxy = new DshLlmProxy(fakeCtx)
  const switcher = new IcodeEngineSwitcher(fakeCtx, worker, {
    getDefaultIcodeModel: () => 'ic-default',
  })
  const sync = new DshSessionSync(fakeCtx, worker, {
    switcher,
    dshLlmProxy: proxy,
    resolveCwd: () => '/tmp/ws',
  })

  try {
    // P2-02 check: dsh-test -> iCode(ic-alt) -> DSH(dsh-test with reasoningEffort) -> iCode(ic-alt)
    await switcher.switchEngine(agent.id, 'icode')
    assert.deepEqual(currentModel, { provider: 'icode', model: 'ic-default' })

    // User switches to ic-alt with reasoningEffort: 'high'
    currentModel = { provider: 'icode', model: 'ic-alt', reasoningEffort: 'high' }
    sync.handleSessionEvent(agent.id, {
      type: 'model/selection',
      data: { provider: 'icode', model: 'ic-alt', reasoningEffort: 'high' },
    })
    await new Promise(r => setTimeout(r, 20))

    const icodeSetModel = rpcCalls.findLast(c => c.method === 'bridge/setModel')
    assert.deepEqual(icodeSetModel?.args, {
      sessionId: agent.id,
      model: 'ic-alt',
      reasoningEffort: 'high',
      cwd: '/tmp/ws',
    })

    // Switch iCode -> DSH restores dsh-test/dsh-m1 INCLUDING reasoningEffort
    await switcher.switchEngine(agent.id, 'dsh')
    assert.deepEqual(currentModel, { provider: 'dsh-test', model: 'dsh-m1', reasoningEffort: 'high' })

    // Selecting a DSH model while on DSH engine must NOT trigger bridge/setModel
    const setModelCountOnDsh = rpcCalls.filter(c => c.method === 'bridge/setModel').length
    sync.handleSessionEvent(agent.id, {
      type: 'model/selection',
      data: { provider: 'dsh-test', model: 'dsh-m1', reasoningEffort: 'low' },
    })
    await new Promise(r => setTimeout(r, 20))
    assert.equal(rpcCalls.filter(c => c.method === 'bridge/setModel').length, setModelCountOnDsh)

    // Switch back to iCode restores ic-alt with reasoningEffort: 'high' (P2-02 preserved!)
    await switcher.switchEngine(agent.id, 'icode')
    assert.deepEqual(currentModel, { provider: 'icode', model: 'ic-alt', reasoningEffort: 'high' })

    // Now user explicitly selects a DSH model while on iCode engine!
    currentModel = { provider: 'deepseek', model: 'deepseek-flash', reasoningEffort: 'max' }
    sync.handleSessionEvent(agent.id, {
      type: 'model/selection',
      data: { provider: 'deepseek', model: 'deepseek-flash', reasoningEffort: 'max' },
    })
    await new Promise(r => setTimeout(r, 30))

    const dshProxySetModel = rpcCalls.findLast(c => c.method === 'bridge/setModel')
    assert.equal(dshProxySetModel?.args.sessionId, agent.id)
    assert.equal(dshProxySetModel?.args.cwd, '/tmp/ws')
    assert.ok(dshProxySetModel?.args.dshProxy, 'Selecting DSH model on iCode engine must sync dshProxy via bridge/setModel')
    assert.equal(dshProxySetModel.args.dshProxy.provider, 'deepseek')
    assert.equal(dshProxySetModel.args.dshProxy.model, 'deepseek-flash')
    assert.equal(dshProxySetModel.args.dshProxy.reasoningEffort, 'max')
    assert.equal(dshProxySetModel.args.dshProxy.contextWindow, 131072)

    // Switching iCode -> DSH -> iCode remembers the explicitly chosen DSH model for iCode!
    await switcher.switchEngine(agent.id, 'dsh')
    await switcher.switchEngine(agent.id, 'icode')
    assert.deepEqual(currentModel, { provider: 'deepseek', model: 'deepseek-flash', reasoningEffort: 'max' })
  } finally {
    sync.dispose()
    switcher.dispose()
    proxy.dispose()
  }
})
