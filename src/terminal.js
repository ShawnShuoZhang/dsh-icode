import './i18n.js'
const tr=globalThis.__DSH_ICODE_I18N__.t
// DSH's terminal panel protocol, backed by a user-owned local PTY. No agent
// is involved in user input. iCode's own shell tool still runs inside iCode.
import {createRequire} from 'node:module'
import {createHash} from 'node:crypto'
import {accessSync, closeSync, constants as fsConstants, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join, delimiter, basename, posix, resolve, sep} from 'node:path'
import {findCliInfo} from '../scripts/dsh.js'

// Resolve the PTY stack from anchors the running Host actually owns. Desktop
// resolves through its own entry (or DSH_ICODE_TERMINAL_MODULES during tests);
// a supported npm CLI resolves from its lib/bin.js. A bare bundled .cmd is not
// a Node module root, so it yields a readable diagnostic instead of guessing.
export function terminalAnchors() {
  const anchors=[]
  if (process.env.DSH_ICODE_TERMINAL_MODULES) anchors.push(...process.env.DSH_ICODE_TERMINAL_MODULES.split(delimiter).filter(Boolean))
  if (process.versions.electron && process.argv[1]) anchors.push(process.argv[1])
  try {
    const info=findCliInfo()
    if (info.kind==='npm') anchors.push(info.path)
    else if (info.kind==='bundled') anchors.push(join(dirname(dirname(dirname(dirname(info.path)))), 'app.asar', 'dsh', 'node_modules'))
  } catch {}
  if (process.argv[1]) anchors.push(process.argv[1])
  return [...new Set(anchors)]
}

const TERMINAL_PACKAGES=/^dsh\/node_modules\/(?:@xterm\/(?:headless|addon-serialize)|node-pty)\//
const TERMINAL_NAMES=['node-pty','@xterm/headless','@xterm/addon-serialize']

function readExact(fd, buffer, position) {
  let offset = 0
  while (offset < buffer.length) {
    const bytes = readSync(fd, buffer, offset, buffer.length - offset, position + offset)
    if (bytes <= 0) throw new Error(tr('k1209'))
    offset += bytes
  }
}

// Plain Node cannot traverse an Electron app.asar directory. The bundled DSH
// ships node-pty/xterm inside app.asar with native binaries mirrored under
// app.asar.unpacked. Reconstruct only these whitelisted packages into a
// per-asar/per-ABI cache; Electron-as-Node still resolves directly.
function verifiedTerminalCache(cache, root, key) {
  try {
    const dir=lstatSync(cache)
    if(!dir.isDirectory()||dir.isSymbolicLink()) return false
    const marker=lstatSync(join(cache,'.complete'))
    if(!marker.isFile()||marker.isSymbolicLink()) return false
    // Only trust a cache that resolves to the exact per-asar/per-ABI directory
    // we publish under the canonical temp root; a junction/symlink parent alias
    // or an attacker-precreated cache with a forged touch marker is rejected.
    const canonical=realpathSync.native(cache)
    const expected=join(root,key)
    const same=process.platform==='win32' ? canonical.toLowerCase()===expected.toLowerCase() : canonical===expected
    if(!same) return false
    if(process.platform!=='win32'){
      if(typeof process.geteuid==='function' && dir.uid!==process.geteuid()) return false
      if((dir.mode & 0o077)!==0 || (marker.mode & 0o077)!==0) return false
    }
    // .complete content must be this exact key, not just any marker file.
    const text=readFileSync(join(cache,'.complete'),'utf8').trim()
    return text===key
  } catch { return false }
}

function extractBundledTerminalModules(resources) {
  const asar=join(resources,'app.asar')
  const unpacked=join(resources,'app.asar.unpacked')
  if(!existsSync(asar)) throw new Error(tr('k1204')+asar)
  const stat=statSync(asar)
  const key=createHash('sha256').update([asar,stat.size,stat.mtimeMs,process.versions.modules||process.versions.node,process.platform,process.arch].join('|')).digest('hex').slice(0,24)
  const base=realpathSync.native(tmpdir())
  const root=join(base,'dsh-icode-terminal-deps')
  const cache=join(root,key)
  const anchor=join(cache,'dsh','noop.js')
  // Create and validate root ownership/type BEFORE inspecting or deleting any
  // child cache entry to prevent symlink-following attacks under tmpdir().
  mkdirSync(root,{recursive:true,mode:0o700})
  const rootStat=lstatSync(root)
  if(!rootStat.isDirectory()||rootStat.isSymbolicLink()) throw new Error(tr('k1206')+root)
  if(process.platform!=='win32'){
    if(typeof process.geteuid==='function' && rootStat.uid!==process.geteuid()) throw new Error(tr('k1207')+root)
    if((rootStat.mode & 0o077)!==0) throw new Error(tr('k1208')+root)
  }
  let staleNotice=''
  let cachePresent=false
  try { lstatSync(cache); cachePresent=true } catch (error) { if (error?.code !== 'ENOENT') throw error }
  if(cachePresent) {
    if(verifiedTerminalCache(cache,root,key)) return anchor
    // An old/forged/partially-written cache (including dangling symlinks) is
    // never loaded: remove it and rebuild; failures below include this notice.
    rmSync(cache,{recursive:true,force:true})
    staleNotice=tr('k1205')+cache
  }
  const temp=mkdtempSync(join(root,'.tmp-'))
  const fd=openSync(asar,'r')
  try{
    if(stat.size<16) throw new Error(tr('k1209'))
    const head=Buffer.alloc(8); readExact(fd,head,0)
    const headerSize=head.readUInt32LE(4)
    if(headerSize<8||headerSize>stat.size-8) throw new Error(tr('k1209'))
    const hb=Buffer.alloc(headerSize); readExact(fd,hb,8)
    const jsonLen=hb.readUInt32LE(4)
    if(jsonLen>headerSize-8) throw new Error(tr('k1210'))
    const header=JSON.parse(hb.toString('utf8',8,8+jsonLen))
    const baseOffset=8+headerSize
    const selected=[]
    const walk=(node,prefix)=>{
      for(const [name,entry] of Object.entries(node.files||{})){
        const raw=prefix?prefix+'/'+name:name
        // Asar header names must be normalized relative POSIX paths. Reject
        // absolute/drive/backslash and any '.'/'..'/empty segment before a
        // selected terminal entry can be materialized into the cache.
        const unsafe=raw.startsWith('/')||raw.startsWith('\\')||/^[A-Za-z]:/.test(raw)||raw.includes('\\')||raw.includes('\0')||
          raw.split('/').some(part=>part===''||part==='.'||part==='..')||posix.normalize(raw)!==raw
        if(unsafe){
          if(TERMINAL_PACKAGES.test(raw+'/')) throw new Error(tr('k1211')+raw)
          continue
        }
        const rel=raw
        if(entry.files) walk(entry,rel)
        else if(TERMINAL_PACKAGES.test(rel+'/')) selected.push({...entry,rel})
      }
    }
    walk(header,'')
    if(!selected.some(entry=>entry.rel==='dsh/node_modules/node-pty/package.json')||
       !selected.some(entry=>entry.rel==='dsh/node_modules/@xterm/headless/package.json')||
       !selected.some(entry=>entry.rel==='dsh/node_modules/@xterm/addon-serialize/package.json'))
      throw new Error(tr('k1212'))
    const tempRoot=resolve(temp)
    const unpackedRoot=resolve(unpacked)
    for(const entry of selected){
      const parts=entry.rel.split('/')
      if(parts.some(part=>part===''||part==='.'||part==='..')||posix.normalize(entry.rel)!==entry.rel)
        throw new Error(tr('k1211')+entry.rel)
      const dest=resolve(tempRoot,...parts)
      if(dest!==tempRoot&&!dest.startsWith(tempRoot+sep)) throw new Error(tr('k1213')+entry.rel)
      mkdirSync(dirname(dest),{recursive:true,mode:0o700})
      let data
      if(entry.unpacked){
        const source=resolve(unpackedRoot,...parts)
        if(source!==unpackedRoot&&!source.startsWith(unpackedRoot+sep)) throw new Error(tr('k1214')+entry.rel)
        if(!existsSync(source)) throw new Error(tr('k1215')+entry.rel)
        data=readFileSync(source)
      }else{
        const offset=Number(entry.offset), size=Number(entry.size)
        if(!Number.isSafeInteger(offset)||!Number.isSafeInteger(size)||offset<0||size<0||baseOffset+offset+size>stat.size)
          throw new Error(tr('k1216')+entry.rel)
        data=Buffer.alloc(size); readExact(fd,data,baseOffset+offset)
      }
      writeFileSync(dest,data,{mode:entry.executable?0o700:0o600})
    }
    writeFileSync(join(temp,'.complete'),key,{mode:0o600})
    try{renameSync(temp,cache)}catch(error){
      // Another process with the same asar/ABI may have published first. Trust
      // its cache only if it passes the same verification; never overwrite.
      if(verifiedTerminalCache(cache,root,key)){rmSync(temp,{recursive:true,force:true});return anchor}
      throw error
    }
    if(!verifiedTerminalCache(cache,root,key)) throw new Error(tr('k1217')+cache)
    return anchor
  }catch(error){
    throw new Error((staleNotice?staleNotice+tr('k0087'):'')+(error?.message||error))
  }finally{
    closeSync(fd)
    try{if(existsSync(temp))rmSync(temp,{recursive:true,force:true})}catch{}
  }
}

function loadTerminalModules(anchor) {
  const req=createRequire(resolve(anchor))
  const modules={}
  for(const name of TERMINAL_NAMES) modules[name]=req(name)
  return {anchor,modules,names:TERMINAL_NAMES}
}

export function resolveTerminalModules(anchors=terminalAnchors()) {
  const missing=[]
  for (const anchor of anchors) {
    try { return loadTerminalModules(anchor) }
    catch (error) { missing.push(`${anchor}: ${error?.code||error?.message||error}`) }
  }
  const suffix='/app.asar/dsh/node_modules'
  for (const anchor of anchors) {
    const normalized=anchor.split(String.fromCharCode(92)).join('/')
    const matches=process.platform==='win32'
      ? normalized.toLowerCase().endsWith(suffix)
      : normalized.endsWith(suffix)
    if(!matches) continue
    const resources=normalized.slice(0,-suffix.length)
    try { return {...loadTerminalModules(extractBundledTerminalModules(resources)),bundled:true} }
    catch (error) { missing.push(tr('t0002',{p0:(anchor),p1:(error?.message||error)})) }
  }
  throw new Error(tr('k1218')+missing.join(tr('k0087')))
}

const limits={maxInputBytes:65536,maxBufferedBytes:1048576,maxCols:500,maxRows:250,scrollback:4000}
const owner=args=>args?.sessionId || args?.agentId
const size=(n,max)=>Math.min(max,Math.max(2,Math.trunc(n)||2))
const NEEDS_CWD=new Set(['terminal/environment','terminal/create'])
function localShells(){
  const win=process.platform==='win32'
  const paths=(process.env.PATH||process.env.Path||'').split(delimiter)
    .map(p=>win?p.trim().replace(/^"(.*)"$/,'$1'):p)
    .filter(Boolean)
  const usable=path=>{
    try{
      const st=statSync(path,{throwIfNoEntry:false})
      if(!st?.isFile())return false
      // WindowsApps execution-alias stubs can exist with zero bytes yet fail
      // to start in a service/Node context; prefer real System32/Program Files
      // binaries and skip unlaunchable stubs.
      if(win){
        if(/[\\/]WindowsApps[\\/]/i.test(path)&&st.size===0)return false
        return st.size>0
      }
      accessSync(path,fsConstants.X_OK)
      return true
    }catch{return false}
  }
  const system=process.env.SystemRoot||'C:\\Windows'
  const names=win
    ?['pwsh.exe','powershell.exe','cmd.exe']
    :['zsh','bash','sh','fish']
  const fallbacks=win?[
    [join(process.env.ProgramFiles||'C:\\Program Files','PowerShell','7','pwsh.exe')],
    [join(system,'System32','WindowsPowerShell','v1.0','powershell.exe')],
    [join(system,'System32','cmd.exe')],
  ]:[]
  const shells=names.map((name,index)=>
    [...paths.map(p=>join(p,name)),...(fallbacks[index]||[])].find(usable))
  if(!win) shells.unshift(process.env.SHELL,'/bin/sh')
  return [...new Set(shells.filter(p=>p&&usable(p)))].map(path=>({
    name:basename(path),path,args:/^(powershell|pwsh)\.exe$/i.test(basename(path))?['-NoLogo']:[],
  }))
}

export class Terminals {
  constructor(worker,{disabled=false}={}){
    this.worker=worker
    this.disabled=disabled
    this.groups=new Map()
    this.listeners=new Map()
    this.stopped=false
    this.modulesCache=null
  }
  list(sid){
    return Array.from(this.groups.get(sid)?.values()??[],t=>t.info)
  }
  publish(sid){
    for(const sinks of this.listeners.get(sid)??[]) sinks.send(this.list(sid))
  }
  find(sid,id){
    const term=this.groups.get(sid)?.get(id)
    if(!term) throw new Error(tr('k1219'))
    return term
  }
  async command(method,args){
    if(this.disabled) throw new Error(tr('k1220'))
    if(this.stopped) throw new Error(tr('k1221'))
    const sid=owner(args)
    let cwd
    if(NEEDS_CWD.has(method)){
      const roots=await this.worker.call('session/roots',{sessionId:sid})
      if(this.stopped) throw new Error(tr('k1221'))
      cwd=Array.isArray(roots)?roots[0]:undefined
      if(!cwd) throw new Error(tr('k1221'))
    }
    switch(method){
      case 'terminal/environment':return {cwd,...limits}
      case 'terminal/shells':return localShells()
      case 'terminal/list':return this.list(sid)
      case 'terminal/create':return this.create(sid,cwd,args?.request)
      case 'terminal/close':this.close(sid,args?.id);return
      case 'terminal/rename':{
        const t=this.find(sid,args?.id)
        const title=typeof args?.title==='string'?args.title.trim():''
        if(!title || title.length>120) throw new Error(tr('k1222'))
        t.update({title})
        return
      }
      case 'terminal/handBack':return 'unavailable'
      default:throw new Error(tr('k1223'))
    }
  }
  create(sid,cwd,request){
    if(!request||typeof request!=='object') throw new Error(tr('k1224'))
    const {id,shellPath}=request
    if(!id || typeof id!=='string') throw new Error(tr('k1224'))
    const group=this.groups.get(sid)??new Map()
    if(group.has(id)) return group.get(id).info
    if(group.size>=12) throw new Error(tr('k1225'))
    const shells=localShells()
    const shell=shellPath?shells.find(s=>s.path===shellPath):shells[0]
    if(!shell) throw new Error(tr('k1226'))
    // Resolve the native PTY against the running Host's own anchors.
    const resolved=this.modulesCache ?? (this.modulesCache=resolveTerminalModules())
    const pty=resolved.modules['node-pty']
    const {Terminal}=resolved.modules['@xterm/headless']
    const {SerializeAddon}=resolved.modules['@xterm/addon-serialize']
    const cols=size(request.cols,limits.maxCols), rows=size(request.rows,limits.maxRows)
    const screen=new Terminal({allowProposedApi:true,cols,rows,scrollback:limits.scrollback})
    const serializer=new SerializeAddon()
    screen.loadAddon(serializer)
    const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>
      !/^(DSH_|NODE_OPTIONS|NODE_EXTRA_CA_CERTS|ELECTRON_|CODEX_)/i.test(k)))
    let proc
    try {
      proc=pty.spawn(shell.path,shell.args,{name:'xterm-256color',cols,rows,cwd,env:{...env,TERM:'xterm-256color'}})
    } catch (error) {
      screen.dispose()
      throw error
    }
    const info={id,shell,cwd,title:shell.name,origin:'user',control:'user',cols,rows,state:'running',exitCode:null}
    const term={info,screen,serializer,proc,seq:0,followers:new Set(),closed:false,
      update:patch=>{
        if(term.closed) return
        Object.assign(info,patch)
        for(const f of term.followers) f.send({type:'state',info,writable:info.state==='running'&&f===term.writer})
        this.publish(sid)
      },
    }
    group.set(id,term)
    this.groups.set(sid,group)
    // Sequence and serialization advance together, after xterm parsed the data.
    proc.onData(data=>{
      if(term.closed) return
      screen.write(data,()=>{
        if(term.closed) return
        const sequence=++term.seq
        for(const f of term.followers) f.send({type:'output',data,sequence})
      })
    })
    proc.onExit(({exitCode})=>term.update({state:'exited',exitCode}))
    this.publish(sid)
    return info
  }
  stream(method,args,sinks){
    if(this.disabled) throw new Error(tr('k1227'))
    if(this.stopped) throw new Error(tr('k1221'))
    const sid=owner(args)
    if(method==='terminal/watch'){
      const listeners=this.listeners.get(sid)??new Set()
      this.listeners.set(sid,listeners)
      listeners.add(sinks)
      sinks.send(this.list(sid))
      return ()=>{
        listeners.delete(sinks)
        if(!listeners.size) this.listeners.delete(sid)
      }
    }
    if(method==='terminal/retain'){
      sinks.send({type:'retained'})
      return ()=>{}
    }
    if(method!=='terminal/attach')throw new Error(tr('k1228'))
    const t=this.find(sid,args?.id)
    const {info,proc,screen}=t
    t.writer?.send({type:'state',info,writable:false})
    t.writer=sinks
    t.followers.add(sinks)
    sinks.send({type:'snapshot',sequence:t.seq,screen:t.serializer.serialize(),info,writable:info.state==='running'})
    const dispose=()=>{
      t.followers.delete(sinks)
      if(t.writer===sinks)t.writer=undefined
    }
    let previous=0
    dispose.item=command=>{
      if(!command||typeof command!=='object') throw new Error(tr('k1230'))
      const {sequence}=command
      if(t.closed||t.writer!==sinks||info.state!=='running')
        return sinks.send({type:'ack',sequence,refusal:info.state==='running'?'read-only':'not-running'})
      if(!Number.isSafeInteger(sequence)||sequence!==previous+1)throw new Error(tr('k1229'))
      previous=sequence
      if(command.type==='resize'){
        const cols=size(command.cols,limits.maxCols),rows=size(command.rows,limits.maxRows)
        try { proc.resize(cols,rows) } catch {
          return sinks.send({type:'ack',sequence,refusal:'not-running'})
        }
        screen.resize(cols,rows)
        t.update({cols,rows})
      }else if(command.type==='write'&&typeof command.data==='string'&&Buffer.byteLength(command.data)<=limits.maxInputBytes){
        try { proc.write(command.data) } catch {
          return sinks.send({type:'ack',sequence,refusal:'not-running'})
        }
      }else throw new Error(tr('k1230'))
      sinks.send({type:'ack',sequence})
    }
    return dispose
  }
  close(sid,id){
    const t=this.groups.get(sid)?.get(id)
    if(!t)return
    t.closed=true
    if(t.info.state==='running'){
      t.info.state='exited'
      try{t.proc.kill()}catch{}
    }
    t.screen.dispose()
    for(const f of t.followers) f.end()
    this.groups.get(sid).delete(id)
    if(!this.groups.get(sid).size)this.groups.delete(sid)
    this.publish(sid)
  }
  closeAll(sid){
    for(const id of [...(this.groups.get(sid)?.keys()??[])])this.close(sid,id)
  }
  dispose(){
    this.stopped=true
    for(const sid of [...this.groups.keys()])this.closeAll(sid)
    for(const listeners of this.listeners.values()){
      for(const sinks of listeners) sinks.end?.()
    }
    this.listeners.clear()
  }
}
