// Structural DSH 0.4 LlmAdapter backed by the iCode Python worker.
//
// Advertises iCode's configured model profiles to DSH's model selector and
// serves pure LLM streaming completions (such as auxiliary session-title or
// direct provider: 'icode' calls on standard sessions) via `bridge/models` and
// `bridge/llm-stream`.

import { randomUUID } from 'node:crypto'
import {
  AsyncEventQueue,
  abortedFinish,
  errorFinish,
  normalizeUsage,
  positiveInt,
  safeCall,
} from './bridge-utils.js'

const STREAM_CHUNK_TYPES = new Set([
  'block-start',
  'text-delta',
  'reasoning-delta',
  'tool-call-delta',
  'block-end',
  'usage',
  'finish',
])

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
    if (typeof msg.content === 'string') {
      blocks.push({ type: 'text', text: msg.content })
    } else {
      for (const block of Array.isArray(msg.content) ? msg.content : []) {
        if (typeof block === 'string') {
          blocks.push({ type: 'text', text: block })
          continue
        }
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
          const path = block.attachment ? safeCall(() => attachments?.fileHostPath?.(block.attachment)) : undefined
          const label = [block.attachment?.name || 'file', path].filter(Boolean).join(' · ')
          blocks.push({ type: 'text', text: `[File: ${label}]` })
        }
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

function raceWithSignal(promise, signal) {
  if (!signal) return promise
  if (signal.aborted) {
    return Promise.reject(signal.reason ?? Object.assign(new Error('Aborted'), { name: 'AbortError' }))
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      reject(signal.reason ?? Object.assign(new Error('Aborted'), { name: 'AbortError' }))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      value => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      error => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

function parseCatalogReply(reply) {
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
  return { entries, order, defaultModel: defaultId || order[0]?.id || '' }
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
    this._refreshing = null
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

  async _fetchAndApplyCatalog(signal) {
    const reply = await this.worker.call('bridge/models', {}, signal)
    const { entries, order, defaultModel } = parseCatalogReply(reply)
    this._entries = entries
    this._order = order
    this._defaultModel = defaultModel
    this._loaded = true
  }

  async _loadCatalog(signal, force = false) {
    signal?.throwIfAborted()
    if (this._loaded && !force) return this._order
    let load = !force ? this._inflight : null
    if (!load) {
      load = (async () => {
        try {
          await this._fetchAndApplyCatalog(undefined)
        } catch (error) {
          this.logger?.warn?.('[dsh-icode] failed to load iCode model catalog: ' + (error?.message || String(error)))
        }
      })()
      this._inflight = load
      load.finally(() => {
        if (this._inflight === load) this._inflight = null
      })
    }
    await raceWithSignal(load, signal)
    signal?.throwIfAborted()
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
    if (!entry && this._loaded && this._order.length > 0) {
      throw new Error(`iCode model "${model}" is not configured or has been removed. Please select another model.`)
    }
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
    if (this._refreshing) return this._refreshing
    const run = (async () => {
      let ok = false
      try {
        await this._fetchAndApplyCatalog(undefined)
        ok = true
      } catch (error) {
        this.logger?.warn?.('[dsh-icode] failed to load iCode model catalog: ' + (error?.message || String(error)))
      }
      if (!ok) return
      try {
        ctx?.emit?.('llm/models-updated', this.providerId)
      } catch (error) {
        this.logger?.warn?.('[dsh-icode] llm/models-updated emit failed: ' + (error?.message || String(error)))
      }
    })()
    this._refreshing = run
    try {
      await run
    } finally {
      if (this._refreshing === run) this._refreshing = null
    }
  }

  _buildStreamRequest(options, messages) {
    const system = options.systemPrompt ?? options.system
    return {
      model: options.model,
      messages,
      ...(system !== undefined ? { system } : {}),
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
  }

  _flushBlock(state) {
    if (!state.openBlock) return null
    const { index, type, text } = state.openBlock
    state.openBlock = null
    return { type: 'block-end', index, block: { type, text } }
  }

  *_translatePassthroughChunk(state, event) {
    if (event.type === 'usage') {
      const normalized = normalizeUsage(event)
      if (normalized) state.lastUsage = normalized
      return
    }
    if (event.type === 'block-start' && typeof event.index === 'number') {
      state.nextIndex = Math.max(state.nextIndex, event.index + 1)
    }
    if (event.type === 'tool-call-delta') state.emittedToolCalls = true
    if (event.type === 'finish') {
      const ended = this._flushBlock(state)
      if (ended) yield ended
      if (state.lastUsage) {
        yield { type: 'usage', usage: state.lastUsage }
        state.lastUsage = null
      }
      state.emittedFinish = true
      state.stopLoop = true
    }
    yield event
  }

  *_translateDelta(state, event) {
    const text = typeof event.text === 'string' ? event.text : ''
    if (!text) return
    const blockType = event.channel === 'reasoning' || event.channel === 'thinking' ? 'reasoning' : 'text'
    if (state.openBlock && state.openBlock.type !== blockType) {
      const ended = this._flushBlock(state)
      if (ended) yield ended
    }
    if (!state.openBlock) {
      const index = state.nextIndex++
      state.openBlock = { index, type: blockType, text: '' }
      yield { type: 'block-start', index, blockType }
    }
    state.openBlock.text += text
    yield {
      type: blockType === 'reasoning' ? 'reasoning-delta' : 'text-delta',
      index: state.openBlock.index,
      text,
    }
  }

  *_translateStreamEvent(state, event) {
    if (STREAM_CHUNK_TYPES.has(event.type)) {
      yield* this._translatePassthroughChunk(state, event)
      return
    }
    if (event.type === 'delta') {
      yield* this._translateDelta(state, event)
      return
    }
    if (event.type === 'tool-call') {
      const ended = this._flushBlock(state)
      if (ended) yield ended
      const index = state.nextIndex++
      const id = String(event.id || event.callId || randomUUID())
      const name = String(event.name || '')
      const rawArgs = event.arguments !== undefined ? event.arguments : event.args
      const argsJson = typeof rawArgs === 'string' ? rawArgs : JSON.stringify(rawArgs ?? {})
      state.emittedToolCalls = true
      yield { type: 'block-start', index, blockType: 'tool-call' }
      yield { type: 'tool-call-delta', index, id, name, argumentsDelta: argsJson }
      yield { type: 'block-end', index, block: { type: 'tool-call', id, name, arguments: argsJson } }
      return
    }
    if (event.type === 'error') {
      const ended = this._flushBlock(state)
      if (ended) yield ended
      state.emittedFinish = true
      state.stopLoop = true
      yield errorFinish(event.message || event.error || 'iCode LLM stream failed', event.code)
      return
    }
    if (event.type === 'done' || event.type === 'complete' || event.type === 'turn-end') {
      if (event.usage) {
        const normalized = normalizeUsage(event.usage)
        if (normalized) state.lastUsage = normalized
      }
      if (typeof event.finishReason === 'string' && event.finishReason) {
        state.finishReasonHint = event.finishReason
      }
      state.stopLoop = true
      if (event.status === 'error') {
        const ended = this._flushBlock(state)
        if (ended) yield ended
        state.emittedFinish = true
        yield errorFinish(event.error || event.message || 'iCode LLM stream failed', event.code)
      } else if (event.status === 'cancelled') {
        state.emittedFinish = true
        yield abortedFinish(event.error || 'Cancelled')
      }
    }
  }

  *_emitFinish(state) {
    if (state.emittedFinish) return
    const ended = this._flushBlock(state)
    if (ended) yield ended
    if (state.lastUsage) {
      yield { type: 'usage', usage: state.lastUsage }
      state.lastUsage = null
    }
    const isMaxTokens = state.finishReasonHint === 'length'
      || state.finishReasonHint === 'max_tokens'
      || state.finishReasonHint === 'max-tokens'
    state.emittedFinish = true
    yield {
      type: 'finish',
      reason: isMaxTokens ? { kind: 'max-tokens' } : { kind: state.emittedToolCalls ? 'tool-calls' : 'stop' },
    }
  }

  async _openLlmStream(options, signal) {
    if (signal?.aborted) return { finish: abortedFinish('Aborted') }
    let messages
    try {
      messages = await serializeMessages(options?.messages, this.attachments, signal)
    } catch (error) {
      return { finish: signal?.aborted ? abortedFinish('Aborted') : errorFinish(error?.message || String(error)) }
    }
    if (signal?.aborted) return { finish: abortedFinish('Aborted') }

    const queue = new AsyncEventQueue()
    try {
      const closeStream = this.worker.open('bridge/llm-stream', this._buildStreamRequest(options, messages), {
        send: value => queue.push({ kind: 'event', value }),
        end: () => queue.push({ kind: 'end' }),
        fail: error => queue.push({ kind: 'fail', error }),
      })
      return { queue, closeStream }
    } catch (error) {
      queue.close()
      return { finish: errorFinish(error?.message || String(error)) }
    }
  }

  async *stream(options) {
    const signal = options?.signal
    const opened = await this._openLlmStream(options, signal)
    if (opened.finish) {
      yield opened.finish
      return
    }

    const { queue } = opened
    let closeStream = opened.closeStream
    const onAbort = () => {
      try { closeStream?.() } catch {}
      closeStream = null
      queue.close()
    }
    signal?.addEventListener('abort', onAbort, { once: true })

    const state = {
      nextIndex: 0,
      openBlock: null,
      lastUsage: null,
      emittedFinish: false,
      emittedToolCalls: false,
      finishReasonHint: null,
      stopLoop: false,
    }

    try {
      while (!state.stopLoop) {
        const next = await queue.next(signal)
        if (next.kind === 'aborted') {
          state.emittedFinish = true
          yield abortedFinish('Aborted')
          return
        }
        if (next.kind === 'closed') break

        const envelope = next.value
        if (envelope.kind === 'fail') {
          state.emittedFinish = true
          yield signal?.aborted
            ? abortedFinish('Aborted')
            : errorFinish(envelope.error?.message || String(envelope.error))
          return
        }
        if (envelope.kind === 'end') break

        const event = envelope.value
        if (!event || typeof event !== 'object') continue
        yield* this._translateStreamEvent(state, event)
      }

      yield* this._emitFinish(state)
    } finally {
      signal?.removeEventListener('abort', onAbort)
      try { closeStream?.() } catch {}
      closeStream = null
      queue.close()
    }
  }
}
