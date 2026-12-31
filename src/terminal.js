// DSH's terminal panel protocol, backed by a user-owned local PTY. No agent
// is involved in user input. iCode's own shell tool still runs inside iCode.
import {createRequire} from 'node:module'
import {existsSync} from 'node:fs'
import {join, delimiter, basename} from 'node:path'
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
    else if (process.platform==='win32') anchors.push(join(info.path.replace(/[\\/]runtime[\\/]cli[\\/]bin[\\/][^\\/]+$/, ''), 'app.asar', 'dsh', 'node_modules'))
  } catch {}
  if (process.argv[1]) anchors.push(process.argv[1])
  return [...new Set(anchors)]
}
export function resolveTerminalModules(anchors=terminalAnchors()) {
  const names=['node-pty','@xterm/headless','@xterm/addon-serialize']
  const missing=[]
  for (const anchor of anchors) {
    try {
      const req=createRequire(anchor)
      const modules={}
      for (const name of names) modules[name]=req(name)
      return {anchor,modules,names}
    } catch (error) { missing.push(`${anchor}: ${error?.code||error?.message||error}`) }
  }
  throw new Error('DSH 终端依赖不可用（node-pty / @xterm）；iCode 自有终端入口已禁用，请在 DSH 标签使用终端或升级/切换 DSH。尝试的解析位置：'+missing.join('；'))
}

const limits={maxInputBytes:65536,maxBufferedBytes:1048576,maxCols:500,maxRows:250,scrollback:4000}
const owner=args=>args.sessionId || args.agentId
const size=(n,max)=>Math.min(max,Math.max(2,Math.trunc(n)||2))
function localShells(){
  const win=process.platform==='win32'
  const paths=(process.env.PATH||process.env.Path||'').split(delimiter).filter(Boolean)
  const names=win?['pwsh.exe','powershell.exe','cmd.exe']:['zsh','bash','sh','fish']
  const shells=names.map(name=>paths.map(p=>join(p,name)).find(p=>existsSync(p)))
  if(win && process.env.SystemRoot && !shells[2])
    shells.push(join(process.env.SystemRoot,'System32','cmd.exe'))
  if(!win) shells.unshift(process.env.SHELL,'/bin/sh')
  return [...new Set(shells.filter(p=>p&&existsSync(p)))].map(path=>({
    name:basename(path),path,args:/^(powershell|pwsh)\.exe$/i.test(basename(path))?['-NoLogo']:[],
  }))
}

export class Terminals {
  constructor(worker){
    this.worker=worker
    this.groups=new Map()
    this.listeners=new Map()
    this.stopped=false
  }
  list(sid){
    return Array.from(this.groups.get(sid)?.values()??[],t=>t.info)
  }
  publish(sid){
    for(const sinks of this.listeners.get(sid)??[]) sinks.send(this.list(sid))
  }
  find(sid,id){
    const term=this.groups.get(sid)?.get(id)
    if(!term) throw new Error('找不到这个 iCode 终端')
    return term
  }
  async command(method,args){
    const sid=owner(args)
    const [cwd]=await this.worker.call('session/roots',{sessionId:sid})
    if(this.stopped) throw new Error('终端服务已停止')
    switch(method){
      case 'terminal/environment':return {cwd,...limits}
      case 'terminal/shells':return localShells()
      case 'terminal/list':return this.list(sid)
      case 'terminal/create':return this.create(sid,cwd,args.request)
      case 'terminal/close':this.close(sid,args.id);return
      case 'terminal/rename':{
        const t=this.find(sid,args.id)
        const title=args.title.trim()
        if(!title || title.length>120) throw new Error('请输入 1 到 120 字的终端标题')
        t.update({title})
        return
      }
      case 'terminal/handBack':return 'unavailable'
      default:throw new Error('无效的终端操作')
    }
  }
  create(sid,cwd,request){
    const {id,shellPath}=request
    if(!id || typeof id!=='string') throw new Error('终端编号无效')
    const group=this.groups.get(sid)??new Map()
    if(group.has(id)) return group.get(id).info
    if(group.size>=12) throw new Error('每个会话最多运行 12 个终端')
    const shells=localShells()
    const shell=shellPath?shells.find(s=>s.path===shellPath):shells[0]
    if(!shell) throw new Error('未找到可用的本机终端程序')
    // Resolve the native PTY against the running Host's own anchors.
    const resolved=resolveTerminalModules()
    const pty=resolved.modules['node-pty']
    const {Terminal}=resolved.modules['@xterm/headless']
    const {SerializeAddon}=resolved.modules['@xterm/addon-serialize']
    const cols=size(request.cols,limits.maxCols), rows=size(request.rows,limits.maxRows)
    const screen=new Terminal({allowProposedApi:true,cols,rows,scrollback:limits.scrollback})
    const serializer=new SerializeAddon()
    screen.loadAddon(serializer)
    const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>
      !/^(DSH_|NODE_OPTIONS|NODE_EXTRA_CA_CERTS|ELECTRON_|CODEX_)/i.test(k)))
    const proc=pty.spawn(shell.path,shell.args,{name:'xterm-256color',cols,rows,cwd,env:{...env,TERM:'xterm-256color'}})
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
    if(method!=='terminal/attach')throw new Error('无效的终端连接')
    const t=this.find(sid,args.id)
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
      const {sequence}=command
      if(t.closed||t.writer!==sinks||info.state!=='running')
        return sinks.send({type:'ack',sequence,refusal:info.state==='running'?'read-only':'not-running'})
      if(!Number.isSafeInteger(sequence)||sequence!==previous+1)throw new Error('终端输入顺序无效')
      previous=sequence
      if(command.type==='resize'){
        const cols=size(command.cols,limits.maxCols),rows=size(command.rows,limits.maxRows)
        proc.resize(cols,rows)
        screen.resize(cols,rows)
        t.update({cols,rows})
      }else if(command.type==='write'&&typeof command.data==='string'&&Buffer.byteLength(command.data)<=limits.maxInputBytes){
        proc.write(command.data)
      }else throw new Error('终端输入无效')
      sinks.send({type:'ack',sequence})
    }
    return dispose
  }
  close(sid,id){
    const t=this.groups.get(sid)?.get(id)
    if(!t)return
    t.closed=true
    if(t.info.state==='running') t.proc.kill()
    t.screen.dispose()
    for(const f of t.followers) f.end()
    this.groups.get(sid).delete(id)
    if(!this.groups.get(sid).size)this.groups.delete(sid)
    this.publish(sid)
  }
  closeAll(sid){
    for(const id of this.groups.get(sid)?.keys()??[])this.close(sid,id)
  }
  dispose(){
    this.stopped=true
    for(const sid of this.groups.keys())this.closeAll(sid)
    this.listeners.clear()
  }
}
