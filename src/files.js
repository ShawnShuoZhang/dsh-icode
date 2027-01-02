import './i18n.js'
const tr=globalThis.__DSH_ICODE_I18N__.t
import {realpath} from 'node:fs/promises'
import {dirname, isAbsolute, join, relative, resolve, sep} from 'node:path'

const READ_ONLY_FILE_METHODS = new Set([
  'workspaceFiles/list',
  'workspaceFiles/search',
  'workspaceFiles/read',
  'workspaceFiles/stat',
  'workspaceFiles/readBytes',
])

// The Web file provider expects trusted session roots. Resolve them from the
// native iCode session, never from the browser's choice of location.
const contains = (root, file) => {
  const rel = relative(root, file)
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
}

async function resolveScopeFromRoots(sessionId, paths, location, options) {
  if (typeof sessionId !== 'string' || !sessionId || typeof location?.path !== 'string' || !location.path || location.hostId) {
    throw new Error(tr('k0479'))
  }
  const base = options?.baseFile
  if (base !== undefined && (typeof base !== 'string' || !isAbsolute(base))) throw new Error(tr('k0480'))
  const rawPath = base ? resolve(dirname(base), location.path) : location.path
  if (!isAbsolute(rawPath)) throw new Error(tr('k0481'))
  const normalizedPath = resolve(rawPath)
  const roots = paths.map(rootDir => ({host:{kind:'local'}, rootDir}))
  // Canonicalize all accessible roots so symlinked roots and cross-root symlinks
  // within authorized roots are checked accurately without failing on one deleted root.
  const canonicalRoots = []
  for (const dir of paths) {
    try { canonicalRoots.push(await realpath(dir)) } catch {}
  }
  let actual
  try { actual = await realpath(normalizedPath) } catch {
    throw new Error(tr('k0482'))
  }
  if (canonicalRoots.some(dir => contains(dir, actual))) {
    return {scope:{sessionId, roots}, location:{path: normalizedPath}}
  }
  throw new Error(tr('k0482'))
}

export async function fileScope(worker, args, signal) {
  const sessionId = args?.workspaceFileScopeId
  const location = args?.location
  if (typeof sessionId !== 'string' || !sessionId || typeof location?.path !== 'string' || !location.path || location.hostId) {
    throw new Error(tr('k0479'))
  }
  const paths = await worker.call('session/roots', {sessionId}, signal)
  if (!Array.isArray(paths) || !paths.length) throw new Error(tr('k0482'))
  return resolveScopeFromRoots(sessionId, paths, location, args?.options)
}

export async function fileRpc(ctx, worker, method, args, signal) {
  const files = ctx.get('workspaceFiles')
  if (!files) throw new Error(tr('k0234'))
  if (method === 'fileReferences/list') return fileReferences(ctx, worker, args ?? {}, signal)
  if (!READ_ONLY_FILE_METHODS.has(method)) throw new Error(tr('k0483'))
  signal?.throwIfAborted()
  const {scope, location} = await fileScope(worker, args ?? {}, signal)
  signal?.throwIfAborted()
  switch (method) {
    case 'workspaceFiles/list': return files.list(scope, location, signal)
    case 'workspaceFiles/search': return files.search(scope, location, args?.request, signal)
    case 'workspaceFiles/read': return files.read(scope, location, args?.range ?? {}, signal)
    case 'workspaceFiles/stat': return files.stat(scope, location, signal)
    case 'workspaceFiles/readBytes':
      return files.readBytes(scope, location, {range: args?.options?.range}, signal)
    default: throw new Error(tr('k0483'))
  }
}

// Use the same scoped file service as the file tree. The stock DSH mention
// provider needs an Agent workingDirectory, which an iCode chat does not own.
export async function fileReferences(ctx, worker, args = {}, signal) {
  const files = ctx.get('workspaceFiles')
  if (!files) throw new Error(tr('k0234'))
  const agentId = args?.agentId
  if (typeof agentId !== 'string' || !agentId) return []
  const query = typeof args?.query === 'string' ? args.query : ''
  signal?.throwIfAborted()
  const roots = await worker.call('session/roots', {sessionId: agentId}, signal)
  if (!Array.isArray(roots) || !roots.length) return []
  const q = query.trimStart().replaceAll('\\', '/')
  const absolute = isAbsolute(q)
  const parent = q.slice(0, q.lastIndexOf('/') + 1)
  if (parent.split('/').includes('..')) return []
  const term = q.slice(parent.length).toLowerCase()
  const directory = q.endsWith('/') || !q || absolute
  const lists = await Promise.all(roots.map(async (root, index) => {
    const folder = resolve(root, parent || '.')
    if (!contains(root, folder)) return []
    try {
      const {scope, location} = await resolveScopeFromRoots(agentId, roots, {path: folder})
      signal?.throwIfAborted()
      let entries
      if (directory) {
        const result = await files.list(scope, location, signal)
        entries = (result?.entries || []).filter(i => i.name.toLowerCase().includes(term)).map(i => ({type: i.type, path: i.name}))
      } else {
        const request = {query: term, includeHidden: term.startsWith('.'), respectGitignore: true, excludedPaths: []}
        const result = await files.search(scope, location, request, signal)
        entries = result?.matches || []
      }
      return entries.filter(e => ['file', 'directory'].includes(e.type)).map(e => {
        const path = join(folder, e.path)
        return {path: (index === 0 && !absolute ? relative(root, path) : path).replaceAll('\\', '/'), kind: e.type}
      })
    } catch (e) {
      signal?.throwIfAborted()
      if (e?.code === 'ENOENT' || e?.code === 'ENOTDIR' || e?.code === 'EACCES' || e?.code === 'EPERM' || e?.message === tr('k0482')) return []
      throw e
    }
  }))
  const unique = new Map(lists.flat().map(entry => [entry.path, entry]))
  const rank = e => Number(!(e.path.split('/').at(-1) || '').toLowerCase().startsWith(term))
  return [...unique.values()].sort((a, b) => rank(a) - rank(b) || a.path.length - b.path.length || a.path.localeCompare(b.path)).slice(0, 80)
}

export function watchFiles(ctx, worker, args, sinks) {
  const controller = new AbortController()
  const {signal} = controller
  async function watch() {
    const {scope, location} = await fileScope(worker, args ?? {}, signal)
    const files = ctx.get('workspaceFiles')
    if (!files) throw new Error(tr('k0484'))
    if (signal.aborted) return
    for await (const frame of files.changes(scope, location, signal)) {
      if (signal.aborted) return
      sinks.send(frame)
    }
    if (!signal.aborted) sinks.end()
  }
  watch().catch(error => { if (!signal.aborted) sinks.fail(error) })
  return () => controller.abort()
}

// DSH's Connection RPC sends Uint8Array fields as multipart binary parts.
export async function binaryResponse(res, body) {
  const value = body.result.value
  const form = new FormData()
  form.set('bytes-0', new Blob([value.data]))
  const result = {ok:true, value:{...value, data:null}}
  const attachments = [{path:['data'], codec:'bytes', part:'bytes-0'}]
  form.set('metadata', JSON.stringify({...body, result, attachments}))
  const response = new Response(form)
  const payload = Buffer.from(await response.arrayBuffer())
  if (res.destroyed) return
  res.writeHead(200, {'Content-Type':response.headers.get('content-type'), 'Cache-Control':'no-store'})
  res.end(payload)
}
