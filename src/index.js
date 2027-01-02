import './i18n.js'
const tr=globalThis.__DSH_ICODE_I18N__.t
const i18n=globalThis.__DSH_ICODE_I18N__
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { WebSocketServer, WebSocket } from 'ws'
import { Worker } from './worker.js'
import { DshTools, safeModeGuidance } from './tools.js'
import { DshHostRuntime } from './host-runtime.js'
import {Config, normalizedConfig} from './config-schema.js'
import { Terminals } from './terminal.js'
import {fileRpc, watchFiles, binaryResponse} from './files.js'

export const name = 'dsh-icode'
export {Config}
// Only the browser transport is mandatory. tools, attachments and clientModules
// are optional capabilities obtained with ctx.get at use time so a profile
// without them still gets the iCode switcher and native conversation.
export const inject = ['webServer', 'connection']
const read = name => readFileSync(new URL(name, import.meta.url), 'utf8')
const styles = ['style.css','panel.css','settings.css','sidebar.css']
const scripts = ['i18n.js','transport-contract.js','boot.js','panel.js','views.js','aside-ui.js','reports-ui.js','trajectory-ui.js','config-ui.js','settings-ui.js','resources-ui.js',
  'management-ui.js','workflow-ui.js','support-ui.js','theme-ui.js','editor-keys.js','composer.js','sidebar.js','buddy.js']
const failure = message => ({code:'gateway/internal', message, details:{}})
// A stream frame error the real DSH Remote client can consume. These endpoints
// have no truthful iCode data; never fabricate []/false as if they were real.
export const disabledStream = (endpoint, feature) => Object.assign(
  new Error(tr('t0001',{p0:(feature),p1:(endpoint)})),
  {stubUnavailable:true, code:'gateway/invocation-unavailable', details:{endpoint}},
)
// Stream namespaces owned by DSH's connector/MCP shell. iCode has no truthful
// source for these; all other stream families keep their existing route.
export const dshOnlyStreamFeature = endpoint =>
  endpoint.startsWith('connectors/') ? tr('k0064')
    : endpoint.startsWith('mcpManager/') ? tr('k0485') : null
const isOwner = peer => peer?.principal?.kind === 'owner' && !peer.signal.aborted
const limit = 24 * 1024 * 1024

function responseSignal(res, peer) {
  const owner = new AbortController()
  res.once('close', () => owner.abort())
  if (res.destroyed) owner.abort()
  return AbortSignal.any([owner.signal,peer.signal])
}

async function readRpc(req) {
  const parts = []
  let size = 0
  for await (const chunk of req) {
    if ((size += chunk.length) > limit) throw new Error('Message is too large')
    parts.push(chunk)
  }
  const {type, rpcId, method, payload} = JSON.parse(Buffer.concat(parts).toString('utf8'))
  if (type !== 'client-request' || typeof rpcId !== 'string' || typeof method !== 'string' || !payload) {
    throw new Error('Invalid call')
  }
  return {rpcId, method, payload}
}

function streams(ws, peer, worker, ctx, instanceId, terminals, tools) {
  const noteDegraded = message => {
    if (typeof tools?.note === 'function') tools.note(message)
    else ctx?.logger?.warn?.('[dsh-icode] ' + message)
  }
  const streams = new Map()
  const send = data => {
    if (ws.readyState !== WebSocket.OPEN) return
    if (ws.bufferedAmount > limit) return ws.close(1013)
    ws.send(JSON.stringify(data))
  }
  const revoked = () => ws.close(1008)
  peer.signal.addEventListener('abort', revoked, {once:true})
  ws.on('close', () => {
    peer.signal.removeEventListener('abort', revoked)
    for (const dispose of streams.values()) dispose()
    streams.clear()
  })
  ws.on('error', () => ws.terminate())
  ws.on('message', (bytes, binary) => {
    if (binary || !isOwner(peer)) return ws.close(1008)
    let request
    try { request = JSON.parse(bytes.toString()) } catch { return ws.close(1007) }
    const {type, streamId, endpoint, payload} = request ?? {}
    if (typeof streamId !== 'string') return ws.close(1008)
    if (type === 'item') {
      try { streams.get(streamId)?.item?.(request.value) } catch (e) {
        streams.get(streamId)?.()
        streams.delete(streamId)
        send({type:'error',streamId,error:failure(e.message)})
      }
      return
    }
    if (type === 'cancel') {
      streams.get(streamId)?.()
      streams.delete(streamId)
    }
    if (type !== 'open') return
    if (streams.has(streamId) || streams.size >= 256 || typeof endpoint !== 'string') return ws.close(1008)
    // The browser carries its active DSH locale on every worker request; the
    // Host mirrors it only for locally authored diagnostics in this request.
    if(typeof payload?.args?.locale==='string')i18n.setActive(payload.args.locale)
    const sinks = {
      send: value => send({type:'item', streamId, value}),
      end: () => { streams.delete(streamId); send({type:'end', streamId}) },
      fail: err => { streams.delete(streamId); send({type:'error', streamId,
        error: err?.stubUnavailable ? {code:err.code, message:err.message, details:err.details || {}} : failure(err.message)}) },
    }
    try {
      // UI lifecycle streams that do not carry agent state.
      const shell = {
        'remoteAccess/follow': () => ({type:'baseline', owner:true}),
        // These two endpoints are not auto-subscribed on the 0.4.0-rc.2 startup
        // baseline. The real Host rejects an args-less cuaAccess/sessionApps call
        // (arguments-invalid) and productAnalytics/watchPolicy is invocation-
        // unavailable. iCode cannot supply truthful data for either, so both
        // return an explicit consumable unavailable error, never []/false.
        'cuaAccess/sessionApps': () => { throw disabledStream('cuaAccess/sessionApps',tr('k0486')) },
        'productAnalytics/watchPolicy': () => { throw disabledStream('productAnalytics/watchPolicy',tr('k0487')) },
        'pluginEvents/follow': () => {
          const modules = ctx.get('clientModules')
          if (typeof modules?.graphFor !== 'function') {
            noteDegraded(tr('k0488'))
            return {type:'baseline', graph:{rev:'', entries:[], batches:[]}}
          }
          try { return {type:'baseline', graph:modules.graphFor(peer.principal)} }
          catch (error) {
            noteDegraded(tr('k0489')+(error?.message||error))
            return {type:'baseline', graph:{rev:'', entries:[], batches:[]}}
          }
        },
        // W1-R-12: device presence, account state and connector accounts are
        // dynamic DSH shell state. iCode cannot truthfully reproduce arbitrary
        // signed-in/connector profiles, so never fabricate a baseline item.
        'deviceHub/presence': () => { throw disabledStream('deviceHub/presence',tr('k0490')) },
        'account/watch': () => { throw disabledStream('account/watch',tr('k0491')) },
        'connectorAccounts/watch': () => { throw disabledStream('connectorAccounts/watch',tr('k0066')) },
      }
      if (Object.hasOwn(shell, endpoint)) {
        streams.set(streamId, () => {})
        sinks.send(shell[endpoint]())
      } else if (endpoint.startsWith('terminal/')) {
        streams.set(streamId, terminals.stream(endpoint,payload?.args??{},sinks))
      } else if (endpoint === 'workspaceFiles/changes') {
        streams.set(streamId, watchFiles(ctx, worker, payload?.args ?? {}, sinks))
      } else if (dshOnlyStreamFeature(endpoint)) {
        // DSH-only connector/MCP server watches have no truthful iCode event
        // source. Fail explicitly here, never by opening an iCode worker stream
        // that would surface a generic gateway/internal "no event source" error.
        throw disabledStream(endpoint, dshOnlyStreamFeature(endpoint))
      } else streams.set(streamId, worker.open(endpoint, payload?.args ?? {}, sinks))
    } catch (error) { sinks.fail(error) }
  })
}

export function apply(ctx, rawConfig = {}) {
  const config = normalizedConfig(rawConfig)
  const safeMode = process.env.DSH_ICODE_SAFE_MODE === '1'
  const rawTools = ctx.get('tools')
  const hostRuntime = new DshHostRuntime(rawTools, ctx.logger)
  const tools = new DshTools(rawTools, safeMode ? {...config.tools, enabled:false, safeMode:true} : config.tools, ctx.get('attachments'), ctx.logger, hostRuntime)
  if (typeof ctx.inject === 'function') {
    ctx.inject(['agents', 'agentDefaultModel', 'agentPresets'], scope => {
      hostRuntime.attach(scope)
      if (typeof scope.effect === 'function') scope.effect(() => () => hostRuntime.dispose(), 'dsh-icode: real DSH host agent runtime')
    })
  } else if (typeof ctx.get === 'function') hostRuntime.attach(ctx)
  if (safeMode) tools.note(safeModeGuidance())
  // Optional route API shapes are guarded per registration: a missing/changed
  // webServer method must not abort plugin activation or take down DSH's own
  // pages. Each degraded capability is logged once with its exact feature.
  const warned = new Set()
  const warnRoute = (feature, error) => {
    if (warned.has(feature)) return
    warned.add(feature)
    ctx.logger?.warn?.('[dsh-icode] ' + feature + tr('k0492') + (error?.message || String(error)) + tr('k0493'))
  }
  const safe = (method, ...args) => {
    try {
      if (typeof ctx.webServer?.[method] !== 'function') throw new Error('webServer.' + method + tr('k0494'))
      return ctx.webServer[method](...args)
    } catch (error) { warnRoute('webServer.' + method, error); return () => {} }
  }
  const worker = new Worker(tools, ctx.logger)
  const terminals = new Terminals(worker, {disabled:safeMode})
  const wss = new WebSocketServer({noServer:true, maxPayload:limit, perMessageDeflate:false})
  const instanceId = randomUUID()
  ctx.effect(() => async () => {
    for (const ws of wss.clients) ws.terminate()
    wss.close()
    terminals.dispose()
    await worker.close()
  }, 'dsh-icode: worker')

  ctx.on('webserver/index-inject', (rows, peer) => {
    if (!isOwner(peer)) return
    // Read the small, local UI files on document loads only. Refreshing the
    // browser can then pick up style and panel edits without restarting chat.
    const css = styles.map(read).join('\n')
    const boot = scripts.map(read).join('\n;\n')
    rows.push({kind:'style', text:css}, {kind:'script', placement:'body', text:(safeMode?'window.__DSH_ICODE_SAFE_MODE__=true;':'')+boot})
  })
  // Desktop serves / from its archive and unlocks that document from a
  // main-frame-only preload. Use the Host's normal rendered Web index for
  // the second document. Keep the route at the root for <base href="./">.
  ctx.effect(() => safe('register', {
    path:'/dsh-icode-view', kind:'exact', auth:'required',
    async resource(request, peer) {
      if (!isOwner(peer)) return new Response(null, {status:403})
      if (typeof ctx.webServer?.readResource !== 'function') {
        warnRoute('webServer.readResource', new Error(tr('k0495')))
        return new Response(null, {status:503})
      }
      let index
      try {
        index = await ctx.webServer.readResource(new Request('http://localhost/', {
          method:request.method, signal:request.signal,
        }), peer)
      } catch (error) {
        warnRoute('webServer.readResource', error)
        return new Response(null, {status: isOwner(peer) ? 503 : 403})
      }
      if (!isOwner(peer)) {
        await index?.body?.cancel?.()
        return new Response(null, {status:403})
      }
      if (!index?.ok || !index.headers || !/^text\/html\b/i.test(index.headers.get('content-type') || '')) {
        await index?.body?.cancel?.()
        warnRoute('webServer.readResource', new Error(tr('k0496')))
        return new Response(null, {status:503})
      }
      const headers = new Headers(index.headers)
      headers.set('Cache-Control','no-store')
      headers.append('Content-Security-Policy',"frame-ancestors 'self'")
      return new Response(index.body, {headers})
    },
  }), 'dsh-icode: desktop document')
  ctx.effect(() => safe('registerUpgrade', {
    path:'/icode/api/remote.mux', auth:'required',
    handler(req, socket, head, peer) {
      if (!isOwner(peer)) return socket.destroy()
      wss.handleUpgrade(req, socket, head, ws => streams(ws, peer, worker, ctx, instanceId, terminals, tools))
    },
  }), 'dsh-icode: events')
  ctx.effect(()=>safe('register', {
    path:'/icode/session.export',kind:'exact',auth:'required',
    async handler(req,res,peer){
      if(!isOwner(peer))return res.writeHead(403).end()
      if(!['GET','HEAD'].includes(req.method))return res.writeHead(405).end()
      const sessionId=new URL(req.url,'http://localhost').searchParams.get('sessionId')
      if(!/^icode-[a-zA-Z0-9_-]+$/.test(sessionId))return res.writeHead(400).end()
      try{
        const zip=req.method==='HEAD'?null:await worker.call('session/export',{sessionId,zip:true},responseSignal(res,peer))
        if(!isOwner(peer)||res.destroyed)return res.end()
        res.writeHead(200,{'Content-Type':'application/zip','Cache-Control':'no-store',
          'Content-Disposition':'attachment; filename="'+sessionId+'.zip"'})
        res.end(zip?Buffer.from(zip,'base64'):undefined)
      }catch{res.writeHead(404).end()}
    },
  }),'dsh-icode: download')
  ctx.effect(() => safe('register', {
    path:'/icode/rpc', kind:'exact', auth:'required',
    async handler(req, res, peer) {
      if (!isOwner(peer)) return res.writeHead(403).end()
      if (req.method !== 'POST' || !/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) {
        return res.writeHead(415).end()
      }
      let call
      try { call = await readRpc(req) } catch { return res.writeHead(400).end() }
      if (!isOwner(peer)) return res.writeHead(403).end()
      const {rpcId, method, payload} = call
      let result
      try {
        const args = payload.args
        let value
        if (method.startsWith('terminal/')) {
          value = await terminals.command(method,args)
        } else if (method.startsWith('workspaceFiles/') || method==='fileReferences/list') {
          value = await fileRpc(ctx, worker, method, args, responseSignal(res,peer))
        } else {
          if (method==='session/clear' || method==='session/delete') {
            value = await worker.call(method,args)
            terminals.closeAll((args.request??args).sessionId)
          } else value = await worker.call(method, args ?? {}, responseSignal(res,peer))
        }
        result = {ok:true, value}
      } catch (e) {
        const message = e?.message || String(e)
        const unavailable = /^(?:\u8bf7\u5728 DSH \u6807\u7b7e\u4f7f\u7528|Use this in the DSH tab:\s*)/.exec(message)
        const endpoint = unavailable && (/iCode \u6807\u7b7e\u672a\u63d0\u4f9b ([^\uff1b\uff09]+)/.exec(message)?.[1]
          || /not provided by the iCode tab:\s*([^;]+?)\s*[;)]/.exec(message)?.[1])
        result = {ok:false, error: unavailable && endpoint
          ? {code:'gateway/invocation-unavailable', message, details:{endpoint}}
          : failure(message)}
      }
      if (res.destroyed || !isOwner(peer)) return res.end()
      const body = {type:'server-response', rpcId, result}
      if (result.value?.data instanceof Uint8Array) return binaryResponse(res, body)
      res.writeHead(200, {'Content-Type':'application/json', 'Cache-Control':'no-store'})
      res.end(JSON.stringify(body))
    },
  }), 'dsh-icode: commands')
  if (process.env.DSH_ICODE_DEBUG === '1') {
    ctx.on('ready', () => ctx.logger.info('DSH plugin tools: ' + tools.catalog().map(x => x.name).join(', ')))
  }
}
