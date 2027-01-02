import './i18n.js'
const tr=globalThis.__DSH_ICODE_I18N__.t
import {realpath} from 'node:fs/promises'
import {dirname, isAbsolute, join, relative, resolve, sep} from 'node:path'

// The Web file provider expects trusted session roots. Resolve them from the
// native iCode session, never from the browser's choice of location.
const contains = (root, file) => {
  const rel = relative(root, file)
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel)
}

export async function fileScope(worker, args) {
  const sessionId = args.workspaceFileScopeId
  const location = args.location
  if (!sessionId || !location?.path || location.hostId) throw new Error(tr('k0479'))
  const paths = await worker.call('session/roots', {sessionId})
  const roots = paths.map(rootDir => ({host:{kind:'local'}, rootDir}))
  const base = args.options?.baseFile
  if (base && !isAbsolute(base)) throw new Error(tr('k0480'))
  const path = base ? resolve(dirname(base),location.path) : location.path
  if (!isAbsolute(path)) throw new Error(tr('k0481'))
  // Only look up files under an authorized directory. Reject links leaving it.
  const candidates = paths.filter(p=>contains(p,path))
  if (candidates.length) {
    const actual = await realpath(path)
    for (const dir of candidates) {
      if (contains(await realpath(dir),actual)) return {scope:{sessionId,roots}, location:{path}}
    }
  }
  throw new Error(tr('k0482'))
}

export async function fileRpc(ctx, worker, method, args, signal) {
  const files = ctx.get('workspaceFiles')
  if (!files) throw new Error(tr('k0234'))
  if (method==='fileReferences/list') return fileReferences(ctx,worker,args,signal)
  const {scope,location} = await fileScope(worker,args)
  signal.throwIfAborted()
  switch (method) {
    case 'workspaceFiles/list': return files.list(scope,location,signal)
    case 'workspaceFiles/search': return files.search(scope,location,args.request,signal)
    case 'workspaceFiles/read': return files.read(scope,location,args.range ?? {},signal)
    case 'workspaceFiles/stat': return files.stat(scope,location,signal)
    case 'workspaceFiles/readBytes':
      return files.readBytes(scope,location,{range:args.options?.range},signal)
    default: throw new Error(tr('k0483'))
  }
}

// Use the same scoped file service as the file tree. The stock DSH mention
// provider needs an Agent workingDirectory, which an iCode chat does not own.
export async function fileReferences(ctx,worker,{agentId,query=''},signal){
  const roots=await worker.call('session/roots',{sessionId:agentId})
  const q=query.trimStart().replaceAll('\\','/')
  const absolute=isAbsolute(q)
  const parent=q.slice(0,q.lastIndexOf('/')+1)
  if(parent.split('/').includes('..'))return []
  const term=q.slice(parent.length).toLowerCase()
  const directory=q.endsWith('/')||!q||absolute
  const lists=await Promise.all(roots.map(async(root,index)=>{
    const folder=resolve(root,parent)
    if(!contains(root,folder))return []
    try{
      const args={workspaceFileScopeId:agentId,location:{path:folder}}
      let entries
      if(directory){
        const result=await fileRpc(ctx,worker,'workspaceFiles/list',args,signal)
        entries=result.entries.filter(i=>i.name.toLowerCase().includes(term)).map(i=>({type:i.type,path:i.name}))
      }else{
        const request={query:term,includeHidden:term.startsWith('.'),respectGitignore:true,excludedPaths:[]}
        const result=await fileRpc(ctx,worker,'workspaceFiles/search',{...args,request},signal)
        entries=result.matches
      }
      return entries.filter(e=>['file','directory'].includes(e.type)).map(e=>{
        const path=join(folder,e.path)
        return {path:(index===0&&!absolute?relative(root,path):path).replaceAll('\\','/'),kind:e.type}
      })
    }catch(e){
      signal.throwIfAborted()
      if(e.code==='ENOENT'||e.code==='ENOTDIR')return []
      throw e
    }
  }))
  const unique=new Map(lists.flat().map(entry=>[entry.path,entry]))
  const rank=e=>Number(!e.path.split('/').at(-1).toLowerCase().startsWith(term))
  return [...unique.values()].sort((a,b)=>rank(a)-rank(b)||a.path.length-b.path.length||a.path.localeCompare(b.path)).slice(0,80)
}

export function watchFiles(ctx, worker, args, sinks) {
  const controller = new AbortController()
  const {signal} = controller
  async function watch() {
    const {scope,location} = await fileScope(worker,args)
    const files = ctx.get('workspaceFiles')
    if (!files) throw new Error(tr('k0484'))
    if (signal.aborted) return
    for await (const frame of files.changes(scope,location,signal)) {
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
  const result = {ok:true,value:{...value,data:null}}
  const attachments = [{path:['data'],codec:'bytes',part:'bytes-0'}]
  form.set('metadata', JSON.stringify({...body,result,attachments}))
  const response = new Response(form)
  res.writeHead(200, {'Content-Type':response.headers.get('content-type'), 'Cache-Control':'no-store'})
  res.end(Buffer.from(await response.arrayBuffer()))
}
