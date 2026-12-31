import {setTimeout as delay} from 'node:timers/promises'
import {randomUUID} from 'node:crypto'
import {fixture} from './fixture.js'
import {Worker} from '../src/worker.js'

export async function until(check, name, timeout=25000) {
  const stop = Date.now()+timeout
  do {
    const result = await check()
    if (result) return result
    await delay(35)
  } while (Date.now()<stop)
  throw new Error('Timed out waiting for '+name)
}

export async function runtime(t, options={}) {
  const fx=await fixture()
  const cwd=process.cwd(), env=process.env
  process.env=fx.env
  process.chdir(fx.cwd)
  let worker, dispose
  let frames, clientId
  const close=async()=>{
    dispose?.()
    await worker?.close()
    process.chdir(cwd)
    process.env=env
    fx.close()
  }
  t?.after(close)
  const take=(test,name)=>until(()=>{
    const index=frames.findIndex(test)
    if(index>=0) return frames.splice(index,1)[0]
  },name)
  const open=async()=>{
    dispose?.()
    if(worker) await worker.close()
    worker=new Worker(options.tools || {catalog:()=>[]}, console)
    frames=[]
    dispose=worker.open('$events',{}, {send:f=>frames.push(f),fail:err=>frames.push({error:err}),end(){}})
    clientId=(await take(f=>f.type==='ready','ready')).clientId
  }
  const call=(method,request={})=>worker.call(method,{request})
  const session=(sessionId,method,args={})=>call('session/'+method,{sessionId,...args})
  const prompt=(id,text,extras={})=>session(id,'prompt',{requestId:randomUUID(),mode:'queue',content:[{type:'text',text}],...extras})
  const done=id=>take(f=>f.event==='api-session/status'&&f.args[0]===id&&!f.args[1],'completion')
  const answer=(eventId,value)=>worker.call('$events/result',{clientId,eventId,outcome:{kind:'result',value}})
  const chat=async(id,text)=>{
    await prompt(id,text)
    await done(id)
    const page=await session(id,'events')
    const end=page.records.findLast(r=>r.event.type==='turn/end')?.event
    if(end?.data.reason.kind!=='completed') throw new Error(JSON.stringify(end?.data.reason))
    return page.records.findLast(r=>r.event.type==='assistant/message')?.event.data.message.content.at(-1)?.text
  }
  await options.setup?.(fx)
  await open()
  return {fx,open,close,get worker(){return worker},get frames(){return frames},call,take,session,answer,prompt,chat,done}
}
