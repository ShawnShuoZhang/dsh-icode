// Structural DSH 0.4 LlmAdapter backed by the iCode Python worker.
//
// Advertises iCode's configured model profiles to DSH's model selector and
// serves pure LLM streaming completions (such as auxiliary session-title or
// direct provider: 'icode' calls) via `bridge/models` and `bridge/llm-stream`.

import { randomUUID } from 'node:crypto'

const STREAM_CHUNK_TYPES = new Set([
  'block-start',
  'text-delta',
  'reasoning-delta',
  'tool-call-delta',
  'block-end',
  'usage',
  'finish',
])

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

  close() {
    if (this.closed) return
    this.closed = true
    while (this.waiters.length > 0) {
      const waiter = this.waiters.shift()
      waiter.settle({ kind: 'closed' })
    }
  }

  next(signal) {
    if (signal?.aborted) return Promise.resolve({ kind: 'aborted' })
    if (this.items.length > 0) return Promise.resolve({ kind: 'item', value: this.items.shift() })
    if (this.closed) return Promise.resolve({ kind: 'closed' })
    return new Promise(resolve => {
      const waiter = {
        settled: false,
        settle(result) {
          if (this.settled) return
          this.settled = true
          signal?.removeEventListener('abort', onAbort)
          resolve(result)
        },
      }
      const onAbort = () => {
        const index = this.waiters.indexOf(waiter)
        if (index >= 0) this.waiters.splice(index, 1)
        waiter.settle({ kind: 'aborted' })
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      this.waiters.push(waiter)
    })
  }
}

function nonNegativeInt(value) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return undefined
  return Object.is(value, -0) ? 0 : value
}

function positiveInt(value) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) return undefined
  return value
}

function normalizeUsage(raw) {
  if (!raw || typeof raw !== 'object') return null
  const inputTokens = nonNegativeInt(raw.inputTokens ?? raw.input_tokens) ?? 0
  const outputTokens = nonNegativeInt(raw.outputTokens ?? raw.output_tokens) ?? 0
  const totalTokens = nonNegativeInt(raw.totalTokens ?? raw.total_tokens)
  const cacheReadTokens = nonNegativeInt(raw.cacheReadTokens ?? raw.cache_read_tokens)
  const cacheWriteTokens = nonNegativeInt(raw.cacheWriteTokens ?? raw.cache_write_tokens)
  const reasoningTokens = nonNegativeInt(raw.reasoningTokens ?? raw.reasoning_tokens)
  return {
    inputTokens,
    outputTokens,
    ...(totalTokens !== undefined ? { totalTokens } : {}),
    ...(cacheReadTokens !== undefined ? { cacheReadTokens } : {}),
    ...(cacheWriteTokens !== undefined ? { cacheWriteTokens } : {}),
    ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
  }
}

function normalizeCatalogEntry(raw) {
  if (!raw || typeof raw !== 'object') return null
  const id = typeof raw.id === 'string' ? raw.id.trim() : ''
  if (!id) return null
  const name = typeof raw.name === 'string' && raw.name.trim().length > 0 ? raw.name.trim() : id
  const description = typeof raw.description === 'string' && raw.description.length > 0 ? raw.description : undefined
  const vision = raw.vision === true
    || (Array.isArray(raw.inputModalities) && raw.inputModalities.includes('image'))
  const contextWindow = positiveInt(raw.contextWindow ?? raw.context_window ?? raw.max_context_tokens)
  const maxTokens = positiveInt(raw.maxTokens ?? raw.max_tokens)
  const rawEfforts = raw.reasoningEfforts ?? raw.reasoning_efforts
  const seenEfforts = new Set()
  const reasoningEfforts = []
  if (Array.isArray(rawEfforts)) {
    for (const item of rawEfforts) {
      const effortId = typeof item === 'string' ? item : (typeof item?.id === 'string' ? item.id : '')
      if (!effortId || seenEfforts.has(effortId)) continue
      seenEfforts.add(effortId)
      const effortName = typeof item === 'object' && typeof item?.name === 'string' && item.name.length > 0
        ? item.name
        : effortId
      reasoningEfforts.push({ id: effortId, name: effortName })
    }
  }
  const rawDefaultEffort = raw.defaultEffort ?? raw.default_effort
  const defaultEffort = typeof rawDefaultEffort === 'string' && seenEfforts.has(rawDefaultEffort)
    ? rawDefaultEffort
    : undefined
  return {
    id,
    name,
    description,
    vision,
    contextWindow,
    maxTokens,
    reasoningEfforts,
    defaultEffort,
  }
}

async function serializeMessages(messages, attachments, signal) {
  if (!Array.isArray(messages)) return []
  const serialized = []
  for (const msg of messages) {
    if (!msg || typeof msg !== 'object') continue
    const blocks = []
    for (const block of Array.isArray(msg.content) ? msg.content : []) {
      if (!block || typeof block !== 'object') continue
      if (block.type === 'text') {
        blocks.push({ type: 'text', text: String(block.text ?? '') })
      } else if (block.type === 'reasoning') {
        blocks.push({ type: 'reasoning', text: String(block.text ?? '') })
      } else if (block.type === 'tool-call') {
        blocks.push({
          type: 'tool-call',
          id: String(block.id ?? ''),
          name: String(block.name ?? ''),
          arguments: typeof block.arguments === 'string' ? block.arguments : JSON.stringify(block.arguments ?? {}),
        })
      } else if (block.type === 'image') {
        if (!block.offloaded && block.attachment && typeof attachments?.readImage === 'function') {
          try {
            const stored = await attachments.readImage(block.attachment, signal)
            blocks.push({
              type: 'image',
              data: Buffer.from(stored.data).toString('base64'),
              mediaType: stored.ref?.mediaType || block.attachment.mediaType || 'image/png',
              name: stored.ref?.name || block.attachment.name || 'image',
            })
            continue
          } catch {
            // Fall through to text placeholder if attachment bytes cannot be read.
          }
        }
        blocks.push({ type: 'text', text: `[Image: ${block.attachment?.name || 'image'}]` })
      } else if (block.type === 'file') {
        let path
        try { path = block.attachment ? attachments?.fileHostPath?.(block.attachment) : undefined } catch {}
        const label = [block.attachment?.name || 'file', path].filter(Boolean).join(' · ')
        blocks.push({ type: 'text', text: `[File: ${label}]` })
      }
    }
    serialized.push({
      role: msg.role,
      content: blocks,
      ...(msg.toolCallId !== undefined ? { toolCallId: msg.toolCallId } : {}),
      ...(msg.isError !== undefined ? { isError: Boolean(msg.isError) } : {}),
    })
  }
  return serialized
}

function abortedFinish(message = 'Aborted') {
  return {
    type: 'finish',
    reason: { kind: 'aborted', failure: { code: 'ABORTED', message } },
  }
}

function errorFinish(message, code = 'ICODE') {
  return {
    type: 'finish',
    reason: { kind: 'error', failure: { code: code || 'ICODE', message: message || 'iCode LLM stream failed' } },
  }
}

export class IcodeLlmAdapter {
  constructor(worker, options = {}) {
    this.worker = worker
    this.logger = options.logger ?? null
    this.attachments = options.attachments ?? null
    this.providerId = options.provider || 'icode'
    this._entries = new Map()
    this._order = []
    this._defaultModel = ''
    this._loaded = false
    this._inflight = null
  }

  providerInfo(provider) {
    return { id: provider, name: 'iCode' }
  }

  providerRetryPolicy(_provider) {
    return undefined
  }

  imageRequestPricing(_provider, _model) {
    return undefined
  }

  imageRequestTarget(_provider, _model, image) {
    return {
      width: image.width,
      height: image.height,
      maxImageBytes: image.bytes,
      imageTargetBytes: image.bytes,
    }
  }

  defaultModelId() {
    return this._defaultModel || ''
  }

  async _loadCatalog(signal, force = false) {
    signal?.throwIfAborted()
    if (this._loaded && !force) return this._order
    if (this._inflight && !force) {
      await this._inflight
      signal?.throwIfAborted()
      return this._order
    }
    const load = (async () => {
      try {
        const reply = await this.worker.call('bridge/models', {}, signal)
        const rawList = Array.isArray(reply)
          ? reply
          : Array.isArray(reply?.models)
            ? reply.models
            : Array.isArray(reply?.items)
              ? reply.items
              : []
        const entries = new Map()
        const order = []
        for (const raw of rawList) {
          const normalized = normalizeCatalogEntry(raw)
          if (!normalized || entries.has(normalized.id)) continue
          entries.set(normalized.id, normalized)
          order.push(normalized)
        }
        const defaultId = typeof reply?.defaultModel === 'string'
          ? reply.defaultModel
          : typeof reply?.default_model === 'string'
            ? reply.default_model
            : ''
        this._entries = entries
        this._order = order
        this._defaultModel = defaultId || order[0]?.id || ''
        this._loaded = true
      } catch (error) {
        if (signal?.aborted) throw error
        this.logger?.warn?.('[dsh-icode] failed to load iCode model catalog: ' + (error?.message || String(error)))
        this._loaded = false
      }
    })()
    this._inflight = load
    try {
      await load
    } finally {
      if (this._inflight === load) this._inflight = null
    }
    return this._order
  }

  async listModels(provider) {
    try {
      const entries = await this._loadCatalog(undefined, false)
      return entries.map(entry => ({
        provider,
        id: entry.id,
        name: entry.name,
        ...(entry.description ? { description: entry.description } : {}),
        inputModalities: entry.vision ? ['text', 'image'] : ['text'],
        badge: { text: 'iCode', tone: 'info' },
      }))
    } catch {
      return []
    }
  }

  async resolveModel(provider, model, signal) {
    signal?.throwIfAborted()
    if (!this._loaded) {
      await this._loadCatalog(signal, false)
    }
    let entry = this._entries.get(model)
    if (!entry) {
      await this._loadCatalog(signal, true)
      entry = this._entries.get(model)
    }
    signal?.throwIfAborted()
    return {
      provider,
      id: model,
      name: entry?.name || model,
      ...(entry?.description ? { description: entry.description } : {}),
      inputModalities: entry?.vision ? ['text', 'image'] : ['text'],
      ...(entry?.contextWindow ? { context: { contextWindow: entry.contextWindow } } : {}),
      ...(entry?.maxTokens ? { defaultMaxTokens: entry.maxTokens } : {}),
      ...(entry?.reasoningEfforts?.length ? {
        reasoning: {
          efforts: entry.reasoningEfforts.map(e => ({ id: e.id, name: e.name })),
          ...(entry.defaultEffort ? { defaultEffort: entry.defaultEffort } : {}),
        },
      } : {}),
    }
  }

  async prepareCall(provider, model, signal) {
    return {
      model: await this.resolveModel(provider, model, signal),
      stream: options => this.stream(options),
    }
  }

  async refresh(ctx) {
    this._loaded = false
    this._entries.clear()
    this._order = []
    await this._loadCatalog(undefined, true)
    try {
      ctx?.emit?.('llm/models-updated', this.providerId)
    } catch (error) {
      this.logger?.warn?.('[dsh-icode] llm/models-updated emit failed: ' + (error?.message || String(error)))
    }
  }

  async *stream(options) {
    const signal = options?.signal
    if (signal?.aborted) {
      yield abortedFinish('Aborted')
      return
    }
    let messages
    try {
      messages = await serializeMessages(options?.messages, this.attachments, signal)
    } catch (error) {
      if (signal?.aborted) yield abortedFinish('Aborted')
      else yield errorFinish(error?.message || String(error))
      return
    }
    if (signal?.aborted) {
      yield abortedFinish('Aborted')
      return
    }

    const queue = new AsyncEventQueue()
    let closeStream = null
    const requestPayload = {
      model: options.model,
      messages,
      ...(options.system !== undefined ? { system: options.system } : {}),
      ...(Array.isArray(options.tools) ? {
        tools: options.tools.map(t => ({
          name: t.name,
          description: t.description ?? '',
          parameters: t.parameters ?? { type: 'object', properties: {} },
        })),
      } : {}),
      ...(options.maxTokens !== undefined ? { maxTokens: options.maxTokens } : {}),
      ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
      ...(options.stop !== undefined ? { stop: options.stop } : {}),
      ...(options.reasoningEffort !== undefined ? { reasoningEffort: options.reasoningEffort } : {}),
      ...(options.purpose !== undefined ? { purpose: options.purpose } : {}),
    }

    try {
      closeStream = this.worker.open('bridge/llm-stream', requestPayload, {
        send: value => queue.push({ kind: 'event', value }),
        end: () => queue.push({ kind: 'end' }),
        fail: error => queue.push({ kind: 'fail', error }),
      })
    } catch (error) {
      yield errorFinish(error?.message || String(error))
      return
    }

    const onAbort = () => {
      try { closeStream?.() } catch {}
      closeStream = null
      queue.close()
    }
    signal?.addEventListener('abort', onAbort, { once: true })

    let nextIndex = 0
    let openBlock = null
    let lastUsage = null
    let emittedFinish = false
    let emittedToolCalls = false
    let finishReasonHint = null

    const closeOpenBlock = () => {
      if (!openBlock) return null
      const block = { type: openBlock.type, text: openBlock.text }
      const chunk = { type: 'block-end', index: openBlock.index, block }
      openBlock = null
      return chunk
    }

    try {
      while (true) {
        const next = await queue.next(signal)
        if (next.kind === 'aborted') {
          yield abortedFinish('Aborted')
          emittedFinish = true
          return
        }
        if (next.kind === 'closed') {
          break
        }
        const envelope = next.value
        if (envelope.kind === 'fail') {
          if (signal?.aborted) {
            yield abortedFinish('Aborted')
          } else {
            yield errorFinish(envelope.error?.message || String(envelope.error))
          }
          emittedFinish = true
          return
        }
        if (envelope.kind === 'end') {
          break
        }

        const event = envelope.value
        if (!event || typeof event !== 'object') continue

        // Direct DSH StreamChunk passthrough.
        if (STREAM_CHUNK_TYPES.has(event.type)) {
          if (event.type === 'usage') {
            const normalized = normalizeUsage(event.usage ?? event)
            if (normalized) lastUsage = normalized
            continue
          }
          if (event.type === 'block-start' && typeof event.index === 'number') {
            nextIndex = Math.max(nextIndex, event.index + 1)
          }
          if (event.type === 'tool-call-delta') emittedToolCalls = true
          if (event.type === 'finish') {
            const ended = closeOpenBlock()
            if (ended) yield ended
            if (lastUsage) {
              yield { type: 'usage', usage: lastUsage }
              lastUsage = null
            }
            emittedFinish = true
            yield event
            return
          }
          yield event
          continue
        }

        // Simplified bridge event translation.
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
          yield {
            type: blockType === 'reasoning' ? 'reasoning-delta' : 'text-delta',
            index: openBlock.index,
            text,
          }
          continue
        }

        if (event.type === 'tool-call') {
          const ended = closeOpenBlock()
          if (ended) yield ended
          const index = nextIndex++
          const id = String(event.id || event.callId || randomUUID())
          const name = String(event.name || '')
          const rawArgs = event.arguments !== undefined ? event.arguments : event.args
          const argsJson = typeof rawArgs === 'string' ? rawArgs : JSON.stringify(rawArgs ?? {})
          emittedToolCalls = true
          yield { type: 'block-start', index, blockType: 'tool-call' }
          yield { type: 'tool-call-delta', index, id, name, argumentsDelta: argsJson }
          yield { type: 'block-end', index, block: { type: 'tool-call', id, name, arguments: argsJson } }
          continue
        }

        if (event.type === 'error') {
          const ended = closeOpenBlock()
          if (ended) yield ended
          emittedFinish = true
          yield errorFinish(event.message || event.error || 'iCode LLM stream failed', event.code)
          return
        }

        if (event.type === 'done' || event.type === 'complete' || event.type === 'turn-end') {
          if (event.usage) {
            const normalized = normalizeUsage(event.usage)
            if (normalized) lastUsage = normalized
          }
          if (typeof event.finishReason === 'string' && event.finishReason) {
            finishReasonHint = event.finishReason
          }
          if (event.status === 'error') {
            const ended = closeOpenBlock()
            if (ended) yield ended
            emittedFinish = true
            yield errorFinish(event.error || event.message || 'iCode LLM stream failed', event.code)
            return
          }
          if (event.status === 'cancelled') {
            emittedFinish = true
            yield abortedFinish(event.error || 'Cancelled')
            return
          }
          break
        }
      }

      if (!emittedFinish) {
        const ended = closeOpenBlock()
        if (ended) yield ended
        if (lastUsage) {
          yield { type: 'usage', usage: lastUsage }
        }
        const isMaxTokens = finishReasonHint === 'length'
          || finishReasonHint === 'max_tokens'
          || finishReasonHint === 'max-tokens'
        const reason = isMaxTokens
          ? { kind: 'max-tokens' }
          : { kind: emittedToolCalls ? 'tool-calls' : 'stop' }
        yield { type: 'finish', reason }
      }
    } finally {
      signal?.removeEventListener('abort', onAbort)
      try { closeStream?.() } catch {}
      closeStream = null
      queue.close()
    }
  }
}
