// Loopback OpenAI-compatible HTTP proxy routing iCode LLM calls through DSH's
// native `ctx.llm.stream(...)` runtime. Enables any DSH-configured model (and
// its selected `reasoningEffort`) to drive the iCode engine transparently.

import { createServer } from 'node:http'
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { positiveInt, safeCall } from './bridge-utils.js'

const MAX_BODY_BYTES = 50 * 1024 * 1024
const MAX_ROUTES_PER_SESSION = 8
const MAX_TOTAL_ROUTES = 2048
const SUPPORTED_IMAGE_MEDIA_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
])

const proxySignals = new WeakSet()

export function isProxySignal(signal) {
  return Boolean(signal && typeof signal === 'object' && proxySignals.has(signal))
}

function writeJson(res, status, payload) {
  if (res.destroyed || res.writableEnded) return
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  })
  res.end(JSON.stringify(payload))
}

function openAiError(message, type = 'invalid_request_error', code = null) {
  return {
    error: {
      message: String(message || 'Unknown error'),
      type,
      ...(code ? { code } : {}),
    },
  }
}

function mapFinishReason(reason, hasToolCalls) {
  const kind = reason?.kind
  if (kind === 'tool-calls') return 'tool_calls'
  if (kind === 'max-tokens' || kind === 'length') return 'length'
  if (kind === 'stop' || kind === 'end-turn') return 'stop'
  if (kind === 'error') return 'error'
  if (kind === 'aborted') return 'aborted'
  return hasToolCalls ? 'tool_calls' : 'stop'
}

function mapUsageToOpenAi(raw) {
  if (!raw || typeof raw !== 'object') return null
  const input = typeof raw.inputTokens === 'number' && Number.isFinite(raw.inputTokens) ? raw.inputTokens : 0
  const cacheRead = typeof raw.cacheReadTokens === 'number' && Number.isFinite(raw.cacheReadTokens) ? raw.cacheReadTokens : 0
  const cacheWrite = typeof raw.cacheWriteTokens === 'number' && Number.isFinite(raw.cacheWriteTokens) ? raw.cacheWriteTokens : 0
  const completion = typeof raw.outputTokens === 'number' && Number.isFinite(raw.outputTokens) ? raw.outputTokens : 0
  const prompt = input + cacheRead + cacheWrite
  const total = typeof raw.totalTokens === 'number' && Number.isFinite(raw.totalTokens)
    ? raw.totalTokens
    : (prompt + completion)
  const usage = {
    prompt_tokens: prompt,
    completion_tokens: completion,
    total_tokens: total,
  }
  if (raw.cacheReadTokens !== undefined) {
    usage.prompt_tokens_details = { cached_tokens: cacheRead }
  }
  if (raw.reasoningTokens !== undefined) {
    usage.completion_tokens_details = { reasoning_tokens: raw.reasoningTokens }
  }
  return usage
}

function extractTextFromContent(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const part of content) {
    if (typeof part === 'string') {
      if (part.length > 0) parts.push(part)
    } else if (part && typeof part === 'object' && (part.type === 'text' || part.type === 'input_text')) {
      const text = typeof part.text === 'string' ? part.text : ''
      if (text.length > 0) parts.push(text)
    }
  }
  return parts.join('\n')
}

function translateTools(rawTools) {
  if (!Array.isArray(rawTools) || rawTools.length === 0) return []
  const out = []
  for (const item of rawTools) {
    if (!item || typeof item !== 'object') continue
    const fn = item.type === 'function' && item.function && typeof item.function === 'object'
      ? item.function
      : (typeof item.name === 'string' ? item : null)
    if (!fn || typeof fn.name !== 'string' || !fn.name.trim()) continue
    out.push({
      name: fn.name.trim(),
      description: typeof fn.description === 'string' ? fn.description : '',
      parameters: fn.parameters && typeof fn.parameters === 'object'
        ? fn.parameters
        : { type: 'object', properties: {} },
    })
  }
  return out
}

function normalizeStop(rawStop) {
  if (typeof rawStop === 'string' && rawStop.length > 0) return [rawStop]
  if (Array.isArray(rawStop)) {
    const cleaned = rawStop.filter(item => typeof item === 'string' && item.length > 0)
    return cleaned.length > 0 ? cleaned : undefined
  }
  return undefined
}

async function readJsonBody(req) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > MAX_BODY_BYTES) {
      const err = new Error('Request body exceeds maximum size')
      err.httpStatus = 413
      throw err
    }
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    const err = new Error('Invalid JSON request body')
    err.httpStatus = 400
    throw err
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    const err = new Error('Request body must be a JSON object')
    err.httpStatus = 400
    throw err
  }
  return parsed
}

export class DshLlmProxy {
  constructor(ctx, options = {}) {
    this.ctx = ctx
    this.logger = options.logger ?? ctx?.logger ?? null
    this.token = randomBytes(32).toString('hex')
    this._tokenBuf = Buffer.from(this.token, 'utf8')
    this.server = null
    this.port = 0
    this._startPromise = null
    this._seq = 0
    this.routes = new Map()
    this._sessionRoutes = new Map()
    this._activeControllers = new Set()
    this._disposed = false
  }

  _getLlm() {
    return safeCall(() => this.ctx?.get?.('llm')) ?? safeCall(() => this.ctx?.llm) ?? null
  }

  _getAttachments() {
    return safeCall(() => this.ctx?.get?.('attachments')) ?? safeCall(() => this.ctx?.attachments) ?? null
  }

  async ensureStarted() {
    if (this._disposed) throw new Error('DshLlmProxy has been disposed')
    if (this.server && this.port > 0) {
      return { port: this.port, baseUrl: `http://127.0.0.1:${this.port}/v1` }
    }
    if (this._startPromise) return await this._startPromise

    this._startPromise = new Promise((resolve, reject) => {
      const server = createServer((req, res) => {
        void this._handleRequest(req, res)
      })
      const onError = err => {
        this._startPromise = null
        reject(err)
      }
      server.once('error', onError)
      server.listen(0, '127.0.0.1', () => {
        server.off('error', onError)
        server.unref?.()
        const addr = server.address()
        if (!addr || typeof addr === 'string' || !addr.port) {
          this._startPromise = null
          try { server.close() } catch {}
          reject(new Error('DshLlmProxy failed to bind loopback port'))
          return
        }
        if (this._disposed) {
          this._startPromise = null
          try { server.close() } catch {}
          reject(new Error('DshLlmProxy was disposed during startup'))
          return
        }
        this.server = server
        this.port = addr.port
        resolve({ port: this.port, baseUrl: `http://127.0.0.1:${this.port}/v1` })
      })
    })
    return await this._startPromise
  }

  async prepareRoute(sessionId, selection = {}) {
    const provider = typeof selection.provider === 'string' ? selection.provider.trim() : ''
    const model = typeof selection.model === 'string' ? selection.model.trim() : ''
    if (!provider || !model) {
      throw new Error('prepareRoute requires non-empty provider and model')
    }
    const reasoningEffort = typeof selection.reasoningEffort === 'string' && selection.reasoningEffort.trim()
      ? selection.reasoningEffort.trim()
      : undefined

    const { baseUrl } = await this.ensureStarted()

    const llm = this._getLlm()
    let info = null
    try {
      if (typeof llm?.resolveModelInfo === 'function') {
        info = await llm.resolveModelInfo(provider, model)
      } else if (typeof llm?.resolveModel === 'function') {
        info = await llm.resolveModel(provider, model)
      }
    } catch {
      info = null
    }

    const name = typeof info?.name === 'string' && info.name.trim() ? info.name.trim() : undefined
    const contextWindow = positiveInt(info?.context?.contextWindow ?? info?.contextWindow ?? info?.context_window)
    const maxTokens = positiveInt(info?.defaultMaxTokens ?? info?.maxTokens ?? info?.max_tokens)
    const vision = info?.vision === true
      || (Array.isArray(info?.inputModalities) && info.inputModalities.includes('image'))
    const rawEfforts = info?.reasoning?.efforts
    const supportedEfforts = Array.isArray(rawEfforts) && rawEfforts.length > 0
      ? new Set(rawEfforts.map(e => (typeof e === 'string' ? e : e?.id)).filter(Boolean))
      : null

    const sid = typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : 'anon'
    const routeModel = `dsh:${sid}:${++this._seq}`
    this.routes.set(routeModel, {
      provider,
      model,
      reasoningEffort,
      sessionId: sid,
      supportedEfforts,
    })

    let list = this._sessionRoutes.get(sid)
    if (!list) {
      list = []
      this._sessionRoutes.set(sid, list)
    }
    list.push(routeModel)
    while (list.length > MAX_ROUTES_PER_SESSION) {
      const evicted = list.shift()
      if (evicted) this.routes.delete(evicted)
    }
    while (this.routes.size > MAX_TOTAL_ROUTES) {
      const oldestKey = this.routes.keys().next().value
      if (!oldestKey) break
      const oldest = this.routes.get(oldestKey)
      this.routes.delete(oldestKey)
      if (oldest) {
        const ownerList = this._sessionRoutes.get(oldest.sessionId)
        if (ownerList) {
          const idx = ownerList.indexOf(oldestKey)
          if (idx >= 0) ownerList.splice(idx, 1)
          if (ownerList.length === 0) this._sessionRoutes.delete(oldest.sessionId)
        }
      }
    }

    return {
      baseUrl,
      apiKey: this.token,
      routeModel,
      provider,
      model,
      ...(name ? { name } : {}),
      ...(reasoningEffort ? { reasoningEffort } : {}),
      ...(contextWindow ? { contextWindow } : {}),
      ...(maxTokens ? { maxTokens } : {}),
      vision: Boolean(vision),
    }
  }

  _isAuthorized(req) {
    const header = req.headers?.authorization
    if (typeof header !== 'string') return false
    const match = /^Bearer\s+(\S+)$/i.exec(header.trim())
    if (!match) return false
    const supplied = Buffer.from(match[1], 'utf8')
    if (supplied.length !== this._tokenBuf.length) return false
    return timingSafeEqual(supplied, this._tokenBuf)
  }

  async _translateImagePart(part) {
    const rawUrl = typeof part?.image_url === 'string'
      ? part.image_url
      : (typeof part?.image_url?.url === 'string' ? part.image_url.url : '')
    if (!rawUrl) return null
    const dataMatch = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(rawUrl)
    if (dataMatch) {
      const rawType = dataMatch[1].toLowerCase()
      const mediaType = rawType === 'image/jpg' ? 'image/jpeg' : rawType
      const attachments = this._getAttachments()
      if (SUPPORTED_IMAGE_MEDIA_TYPES.has(mediaType) && typeof attachments?.saveImage === 'function') {
        try {
          const ref = await attachments.saveImage({
            data: Buffer.from(dataMatch[2], 'base64'),
            mediaType,
            name: 'image',
          })
          return { type: 'image', attachment: ref }
        } catch {
          // Fall back to text placeholder when attachment admission fails.
        }
      }
      return { type: 'text', text: `[Image: ${mediaType}]` }
    }
    return { type: 'text', text: `[Image: ${rawUrl.slice(0, 256)}]` }
  }

  async _translateContentParts(content) {
    if (typeof content === 'string') {
      return [{ type: 'text', text: content }]
    }
    if (!Array.isArray(content)) {
      if (content === null || content === undefined) return [{ type: 'text', text: '' }]
      return [{ type: 'text', text: typeof content === 'object' ? JSON.stringify(content) : String(content) }]
    }
    const blocks = []
    for (const part of content) {
      if (typeof part === 'string') {
        blocks.push({ type: 'text', text: part })
        continue
      }
      if (!part || typeof part !== 'object') continue
      if (part.type === 'text' || part.type === 'input_text') {
        blocks.push({ type: 'text', text: String(part.text ?? '') })
      } else if (part.type === 'image_url') {
        const translated = await this._translateImagePart(part)
        if (translated) blocks.push(translated)
      } else if (part.type === 'image' && part.attachment) {
        blocks.push({ type: 'image', attachment: part.attachment })
      }
    }
    return blocks
  }

  async _translateMessages(rawMessages, route) {
    const systemParts = []
    const messages = []
    if (!Array.isArray(rawMessages)) return { system: undefined, messages }

    for (const msg of rawMessages) {
      if (!msg || typeof msg !== 'object') continue
      const role = typeof msg.role === 'string' ? msg.role : ''

      if (role === 'system' || role === 'developer') {
        const text = extractTextFromContent(msg.content)
        if (text.trim().length > 0) systemParts.push(text)
        continue
      }

      if (role === 'user') {
        const content = await this._translateContentParts(msg.content)
        messages.push({ role: 'user', content })
        continue
      }

      if (role === 'assistant') {
        const blocks = []
        const reasoning = typeof msg.reasoning_content === 'string'
          ? msg.reasoning_content
          : (typeof msg.reasoning === 'string' ? msg.reasoning : '')
        if (reasoning.length > 0) {
          blocks.push({ type: 'reasoning', text: reasoning })
        }
        if (typeof msg.content === 'string') {
          if (msg.content.length > 0) blocks.push({ type: 'text', text: msg.content })
        } else if (Array.isArray(msg.content)) {
          for (const part of msg.content) {
            if (typeof part === 'string') {
              if (part.length > 0) blocks.push({ type: 'text', text: part })
              continue
            }
            if (!part || typeof part !== 'object') continue
            if (part.type === 'text' && typeof part.text === 'string' && part.text.length > 0) {
              blocks.push({ type: 'text', text: part.text })
            } else if (part.type === 'reasoning' || part.type === 'thinking') {
              const rText = typeof part.text === 'string'
                ? part.text
                : (typeof part.thinking === 'string' ? part.thinking : '')
              if (rText.length > 0) blocks.push({ type: 'reasoning', text: rText })
            } else if (part.type === 'tool-call' || part.type === 'tool_use') {
              const rawArgs = part.arguments ?? part.input ?? {}
              blocks.push({
                type: 'tool-call',
                id: String(part.id || `call_${randomUUID().replace(/-/g, '').slice(0, 24)}`),
                name: String(part.name || ''),
                arguments: typeof rawArgs === 'string' ? rawArgs : JSON.stringify(rawArgs ?? {}),
              })
            }
          }
        }
        if (Array.isArray(msg.tool_calls)) {
          for (const tc of msg.tool_calls) {
            if (!tc || typeof tc !== 'object') continue
            const id = String(tc.id || `call_${randomUUID().replace(/-/g, '').slice(0, 24)}`)
            const name = String(tc.function?.name ?? tc.name ?? '')
            const rawArgs = tc.function?.arguments ?? tc.arguments ?? '{}'
            blocks.push({
              type: 'tool-call',
              id,
              name,
              arguments: typeof rawArgs === 'string' ? rawArgs : JSON.stringify(rawArgs ?? {}),
            })
          }
        }
        messages.push({
          id: randomUUID(),
          role: 'assistant',
          content: blocks,
          source: { kind: 'model', provider: route.provider, model: route.model },
        })
        continue
      }

      if (role === 'tool') {
        const toolCallId = String(msg.tool_call_id ?? msg.toolCallId ?? '')
        const content = await this._translateContentParts(msg.content)
        messages.push({
          id: randomUUID(),
          role: 'tool',
          toolCallId,
          source: { kind: 'tool', callId: toolCallId },
          content,
          ...(msg.is_error !== undefined || msg.isError !== undefined
            ? { isError: Boolean(msg.is_error ?? msg.isError) }
            : {}),
        })
      }
    }

    const system = systemParts.length > 0 ? systemParts.join('\n\n') : undefined
    return { system, messages }
  }

  _resolveEffectiveEffort(route, body) {
    if (route.reasoningEffort) return route.reasoningEffort
    const bodyEffort = typeof body.reasoning_effort === 'string' && body.reasoning_effort.trim()
      ? body.reasoning_effort.trim()
      : undefined
    if (!bodyEffort) return undefined
    if (route.supportedEfforts && !route.supportedEfforts.has(bodyEffort)) return undefined
    return bodyEffort
  }

  async _handleRequest(req, res) {
    if (!this._isAuthorized(req)) {
      writeJson(res, 401, openAiError('Unauthorized', 'authentication_error', 'invalid_api_key'))
      return
    }

    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const pathname = url.pathname.replace(/\/+$/, '')
    if (pathname !== '/v1/chat/completions' && pathname !== '/chat/completions') {
      writeJson(res, 404, openAiError('Not found', 'invalid_request_error', 'not_found'))
      return
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST')
      writeJson(res, 405, openAiError('Method not allowed', 'invalid_request_error', 'method_not_allowed'))
      return
    }

    let body
    try {
      body = await readJsonBody(req)
    } catch (error) {
      writeJson(res, error?.httpStatus || 400, openAiError(error?.message || 'Bad request'))
      return
    }

    const routeKey = typeof body.model === 'string' ? body.model : ''
    const route = this.routes.get(routeKey)
    if (!route) {
      writeJson(res, 404, openAiError(`Unknown proxy model route: ${routeKey || '(empty)'}`, 'invalid_request_error', 'model_not_found'))
      return
    }

    const llm = this._getLlm()
    if (typeof llm?.stream !== 'function') {
      writeJson(res, 503, openAiError('DSH LLM service is not available', 'service_unavailable', 'llm_unavailable'))
      return
    }

    const ac = new AbortController()
    proxySignals.add(ac.signal)
    this._activeControllers.add(ac)

    const onResClose = () => {
      if (!res.writableEnded) ac.abort(new Error('Client disconnected'))
    }
    const onReqAborted = () => {
      ac.abort(new Error('Client request aborted'))
    }
    res.once('close', onResClose)
    req.once('aborted', onReqAborted)

    try {
      const { system, messages } = await this._translateMessages(body.messages, route)
      const tools = translateTools(body.tools)
      const effectiveEffort = this._resolveEffectiveEffort(route, body)
      const temperature = typeof body.temperature === 'number' && Number.isFinite(body.temperature)
        ? body.temperature
        : undefined
      const maxTokens = positiveInt(body.max_completion_tokens ?? body.max_tokens)
      const stop = normalizeStop(body.stop)

      // Intentionally omit `sessionId`; `isProxySignal(ac.signal)` also prevents
      // `IcodeTurnBridge` from re-intercepting this proxy call.
      const generateOptions = {
        provider: route.provider,
        model: route.model,
        ...(effectiveEffort ? { reasoningEffort: effectiveEffort } : {}),
        ...(system ? { system } : {}),
        messages,
        ...(tools.length > 0 ? { tools } : {}),
        ...(temperature !== undefined ? { temperature } : {}),
        ...(maxTokens ? { maxTokens } : {}),
        ...(stop ? { stop } : {}),
        signal: ac.signal,
      }

      const stream = await llm.stream(generateOptions)
      const isStreaming = body.stream !== false
      const completionId = `chatcmpl-${randomUUID().replace(/-/g, '')}`
      const created = Math.floor(Date.now() / 1000)

      if (isStreaming) {
        await this._serveSseStream(res, stream, { completionId, created, responseModel: routeKey, signal: ac.signal })
      } else {
        await this._serveJsonCompletion(res, stream, { completionId, created, responseModel: routeKey, signal: ac.signal })
      }
    } catch (error) {
      this.logger?.warn?.('[dsh-icode] DshLlmProxy request failed: ' + (error?.message || String(error)))
      if (!res.headersSent) {
        writeJson(res, 502, openAiError(error?.message || 'Upstream LLM stream failed', 'upstream_error', 'upstream_failed'))
      } else if (!res.writableEnded && !res.destroyed) {
        try {
          res.write('data: [DONE]\n\n')
          res.end()
        } catch {}
      }
    } finally {
      res.off('close', onResClose)
      req.off('aborted', onReqAborted)
      this._activeControllers.delete(ac)
    }
  }

  async _serveSseStream(res, stream, { completionId, created, responseModel, signal }) {
    let headersSent = false
    let sentRole = false
    let capturedUsage = null
    let finishReason = null
    let nextToolIndex = 0
    const toolCallsByBlock = new Map()

    const ensureHeaders = () => {
      if (headersSent || res.destroyed || res.writableEnded) return
      headersSent = true
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-store',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      })
      res.flushHeaders?.()
    }

    const writeChunk = payload => {
      if (res.destroyed || res.writableEnded) return false
      ensureHeaders()
      try {
        res.write(`data: ${JSON.stringify(payload)}\n\n`)
        res.flush?.()
        return true
      } catch {
        return false
      }
    }

    const writeDelta = delta => {
      const enriched = sentRole ? delta : { role: 'assistant', ...delta }
      sentRole = true
      return writeChunk({
        id: completionId,
        object: 'chat.completion.chunk',
        created,
        model: responseModel,
        choices: [{ index: 0, delta: enriched, finish_reason: null }],
      })
    }

    const getOrCreateTool = blockIndex => {
      const key = Number.isInteger(blockIndex) ? blockIndex : nextToolIndex
      let entry = toolCallsByBlock.get(key)
      if (!entry) {
        entry = {
          tcIndex: nextToolIndex++,
          id: '',
          name: '',
          arguments: '',
          announced: false,
        }
        toolCallsByBlock.set(key, entry)
      }
      return entry
    }

    for await (const chunk of stream) {
      if (signal.aborted || res.destroyed || res.writableEnded) return
      if (!chunk || typeof chunk !== 'object') continue

      if (chunk.type === 'block-start') {
        if (chunk.blockType === 'tool-call') {
          getOrCreateTool(chunk.index)
        }
        continue
      }

      if (chunk.type === 'text-delta') {
        const text = typeof chunk.text === 'string' ? chunk.text : (typeof chunk.delta === 'string' ? chunk.delta : '')
        if (text.length > 0 && !writeDelta({ content: text })) return
        continue
      }

      if (chunk.type === 'reasoning-delta') {
        const text = typeof chunk.text === 'string' ? chunk.text : (typeof chunk.delta === 'string' ? chunk.delta : '')
        if (text.length > 0 && !writeDelta({ reasoning_content: text })) return
        continue
      }

      if (chunk.type === 'tool-call-delta') {
        const entry = getOrCreateTool(chunk.index)
        if (typeof chunk.id === 'string' && chunk.id) entry.id = chunk.id
        if (!entry.id) entry.id = `call_${randomUUID().replace(/-/g, '').slice(0, 24)}`
        const hadName = Boolean(entry.name)
        if (typeof chunk.name === 'string' && chunk.name) entry.name = chunk.name
        const argsDelta = typeof chunk.argumentsDelta === 'string'
          ? chunk.argumentsDelta
          : (typeof chunk.arguments === 'string' ? chunk.arguments : '')
        entry.arguments += argsDelta

        if (!entry.announced) {
          entry.announced = true
          if (!writeDelta({
            tool_calls: [{
              index: entry.tcIndex,
              id: entry.id,
              type: 'function',
              function: { name: entry.name, arguments: argsDelta },
            }],
          })) return
        } else if (argsDelta.length > 0 || (!hadName && entry.name)) {
          if (!writeDelta({
            tool_calls: [{
              index: entry.tcIndex,
              function: {
                ...(!hadName && entry.name ? { name: entry.name } : {}),
                arguments: argsDelta,
              },
            }],
          })) return
        }
        continue
      }

      if (chunk.type === 'block-end') {
        const block = chunk.block
        if (block?.type === 'tool-call') {
          const entry = getOrCreateTool(chunk.index)
          if (!entry.id && typeof block.id === 'string' && block.id) entry.id = block.id
          if (!entry.id) entry.id = `call_${randomUUID().replace(/-/g, '').slice(0, 24)}`
          if (!entry.name && typeof block.name === 'string' && block.name) entry.name = block.name
          const finalArgs = typeof block.arguments === 'string'
            ? block.arguments
            : JSON.stringify(block.arguments ?? {})
          if (!entry.announced) {
            entry.announced = true
            entry.arguments = finalArgs
            if (!writeDelta({
              tool_calls: [{
                index: entry.tcIndex,
                id: entry.id,
                type: 'function',
                function: { name: entry.name, arguments: finalArgs },
              }],
            })) return
          } else if (entry.arguments.length === 0 && finalArgs.length > 0) {
            entry.arguments = finalArgs
            if (!writeDelta({
              tool_calls: [{
                index: entry.tcIndex,
                function: { arguments: finalArgs },
              }],
            })) return
          }
        }
        continue
      }

      if (chunk.type === 'usage') {
        const mapped = mapUsageToOpenAi(chunk.usage)
        if (mapped) capturedUsage = mapped
        continue
      }

      if (chunk.type === 'finish') {
        const mappedReason = mapFinishReason(chunk.reason, toolCallsByBlock.size > 0)
        if (mappedReason === 'error' || mappedReason === 'aborted') {
          const failure = chunk.reason?.failure
          if (!headersSent) {
            writeJson(
              res,
              502,
              openAiError(
                failure?.message || (mappedReason === 'aborted' ? 'Upstream LLM request aborted' : 'Upstream LLM error'),
                'upstream_error',
                failure?.code || mappedReason,
              ),
            )
            return
          }
          finishReason = 'stop'
          break
        }
        finishReason = mappedReason
        break
      }
    }

    if (res.destroyed || res.writableEnded) return
    const effectiveFinish = finishReason || (toolCallsByBlock.size > 0 ? 'tool_calls' : 'stop')
    writeChunk({
      id: completionId,
      object: 'chat.completion.chunk',
      created,
      model: responseModel,
      choices: [{ index: 0, delta: {}, finish_reason: effectiveFinish }],
    })
    if (capturedUsage) {
      writeChunk({
        id: completionId,
        object: 'chat.completion.chunk',
        created,
        model: responseModel,
        choices: [],
        usage: capturedUsage,
      })
    }
    if (!res.destroyed && !res.writableEnded) {
      res.write('data: [DONE]\n\n')
      res.end()
    }
  }

  async _serveJsonCompletion(res, stream, { completionId, created, responseModel, signal }) {
    const textParts = []
    const reasoningParts = []
    let capturedUsage = null
    let finishReason = null
    let nextToolIndex = 0
    const toolCallsByBlock = new Map()

    const getOrCreateTool = blockIndex => {
      const key = Number.isInteger(blockIndex) ? blockIndex : nextToolIndex
      let entry = toolCallsByBlock.get(key)
      if (!entry) {
        entry = {
          tcIndex: nextToolIndex++,
          id: '',
          name: '',
          arguments: '',
        }
        toolCallsByBlock.set(key, entry)
      }
      return entry
    }

    for await (const chunk of stream) {
      if (signal.aborted || res.destroyed || res.writableEnded) return
      if (!chunk || typeof chunk !== 'object') continue

      if (chunk.type === 'block-start') {
        if (chunk.blockType === 'tool-call') getOrCreateTool(chunk.index)
        continue
      }

      if (chunk.type === 'text-delta') {
        const text = typeof chunk.text === 'string' ? chunk.text : (typeof chunk.delta === 'string' ? chunk.delta : '')
        if (text.length > 0) textParts.push(text)
        continue
      }

      if (chunk.type === 'reasoning-delta') {
        const text = typeof chunk.text === 'string' ? chunk.text : (typeof chunk.delta === 'string' ? chunk.delta : '')
        if (text.length > 0) reasoningParts.push(text)
        continue
      }

      if (chunk.type === 'tool-call-delta') {
        const entry = getOrCreateTool(chunk.index)
        if (typeof chunk.id === 'string' && chunk.id) entry.id = chunk.id
        if (!entry.id) entry.id = `call_${randomUUID().replace(/-/g, '').slice(0, 24)}`
        if (typeof chunk.name === 'string' && chunk.name) entry.name = chunk.name
        const argsDelta = typeof chunk.argumentsDelta === 'string'
          ? chunk.argumentsDelta
          : (typeof chunk.arguments === 'string' ? chunk.arguments : '')
        entry.arguments += argsDelta
        continue
      }

      if (chunk.type === 'block-end') {
        const block = chunk.block
        if (block?.type === 'tool-call') {
          const entry = getOrCreateTool(chunk.index)
          if (!entry.id && typeof block.id === 'string' && block.id) entry.id = block.id
          if (!entry.id) entry.id = `call_${randomUUID().replace(/-/g, '').slice(0, 24)}`
          if (!entry.name && typeof block.name === 'string' && block.name) entry.name = block.name
          const finalArgs = typeof block.arguments === 'string'
            ? block.arguments
            : JSON.stringify(block.arguments ?? {})
          if (entry.arguments.length === 0 && finalArgs.length > 0) {
            entry.arguments = finalArgs
          }
        }
        continue
      }

      if (chunk.type === 'usage') {
        const mapped = mapUsageToOpenAi(chunk.usage)
        if (mapped) capturedUsage = mapped
        continue
      }

      if (chunk.type === 'finish') {
        const mappedReason = mapFinishReason(chunk.reason, toolCallsByBlock.size > 0)
        if (mappedReason === 'error' || mappedReason === 'aborted') {
          const failure = chunk.reason?.failure
          writeJson(
            res,
            502,
            openAiError(
              failure?.message || (mappedReason === 'aborted' ? 'Upstream LLM request aborted' : 'Upstream LLM error'),
              'upstream_error',
              failure?.code || mappedReason,
            ),
          )
          return
        }
        finishReason = mappedReason
        break
      }
    }

    if (res.destroyed || res.writableEnded) return
    const content = textParts.join('')
    const reasoning = reasoningParts.join('')
    const toolCalls = [...toolCallsByBlock.values()]
      .sort((a, b) => a.tcIndex - b.tcIndex)
      .map(tc => ({
        id: tc.id || `call_${randomUUID().replace(/-/g, '').slice(0, 24)}`,
        type: 'function',
        function: { name: tc.name, arguments: tc.arguments || '{}' },
      }))
    const message = {
      role: 'assistant',
      content: content.length > 0 ? content : (toolCalls.length > 0 ? null : ''),
      ...(reasoning.length > 0 ? { reasoning_content: reasoning } : {}),
      ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
    }
    const effectiveFinish = finishReason || (toolCalls.length > 0 ? 'tool_calls' : 'stop')
    writeJson(res, 200, {
      id: completionId,
      object: 'chat.completion',
      created,
      model: responseModel,
      choices: [{ index: 0, message, finish_reason: effectiveFinish }],
      ...(capturedUsage ? { usage: capturedUsage } : {}),
    })
  }

  dispose() {
    this._disposed = true
    for (const ac of [...this._activeControllers]) {
      try { ac.abort(new Error('DshLlmProxy disposed')) } catch {}
    }
    this._activeControllers.clear()
    this.routes.clear()
    this._sessionRoutes.clear()
    const server = this.server
    this.server = null
    this.port = 0
    this._startPromise = null
    if (server) {
      try { server.close() } catch {}
      try { server.closeAllConnections?.() } catch {}
    }
  }
}
