import test from 'node:test'
import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {mkdirSync, readFileSync} from 'node:fs'
import {fixture} from './fixture.js'
import {Worker} from '../src/worker.js'

async function until(fn, context) {
  for (let i = 0; i < 400; i++) {
    const result = fn()
    if (result) return result
    await delay(50)
  }
  assert.fail('Timed out waiting for ' + context)
}

function follow(worker, method, request = {}) {
  const frames = []
  let error
  const dispose = worker.open(method, {request}, {
    send: v => frames.push(v), fail: e => { error = e }, end() {},
  })
  const next = type => until(() => {
    if (error) throw error
    const index = frames.findIndex(v => v.type === type)
    if (index >= 0) return frames.splice(index,1)[0]
  }, method + '/' + type)
  return {next, frames, dispose}
}

test('native iCode sessions, models, approval, cancellation and disk replay', {timeout:110000}, async t => {
  const fx = await fixture()
  const cwd = process.cwd()
  const old = process.env
  process.env = fx.env
  process.chdir(fx.cwd)
  const executed = []
  const bridge = {
    catalog: () => [{name:'test_echo', description:'Echo', parameters:{
      type:'object', properties:{text:{type:'string'}}, required:['text'], additionalProperties:false,
    }}],
    async execute(name,args,signal) {
      signal.throwIfAborted()
      executed.push({name,args})
      return 'DSH-demo-a1234567'
    },
  }
  let worker = new Worker(bridge, console)
  t.after(async () => {
    await worker.close()
    process.chdir(cwd)
    process.env = old
    fx.close()
  })
  const call = (method,request = {}) => worker.call(method, {request})
  const list = async () => (await call('session/list')).items
  const prompt = (text, requestId = randomUUID()) => call('session/prompt',
    {sessionId, requestId, mode:'queue', content:[{type:'text', text}]})
  const done = async () => {
    const row = await until(() => events.frames.find(f => f.event === 'api-session/status' && !f.args[1]), 'idle')
    events.frames.splice(events.frames.indexOf(row),1)
    const turn = stream.frames.find(f => f.event?.type === 'turn/end')
    const output = stream.frames.flatMap(f => f.event?.type === 'assistant/message' ? f.event.data.message.content : [])
    stream.frames.length = 0
    assert.ok(turn)
    return {reason:turn.event.data.reason, text:output.map(x => x.text).join('')}
  }
  const complete = async text => {
    const result = await done()
    assert.deepEqual(result.reason,{kind:'completed'})
    assert.equal(result.text,text)
  }
  const approve = async (eventId, value) => worker.call('$events/result',{clientId,eventId,outcome:{kind:'result',value}})
  const events = follow(worker,'$events')
  const {clientId} = await events.next('ready')
  assert.deepEqual(await list(), [])
  const info = await call('backend/info')
  assert.deepEqual(info.tools.map(t=>t.name),['dsh_test_echo'])
  const catalog = await call('models/catalog')
  assert.equal(catalog.default.model,'ic-test')
  assert.equal(catalog.groups[0].models.length,2)
  assert.ok(!JSON.stringify(catalog).includes('local-fixture'))
  const folder = join(fx.dir,'project-a')
  mkdirSync(folder)
  const {workspace} = await call('workspace/create',{path:folder})
  assert.equal(workspace.title,'project-a')
  const {sessionId} = await call('session/create',{workspaceId:workspace.workspaceId})
  const stream = follow(worker,'session/follow',{address:{sessionId}})
  assert.equal((await stream.next('snapshot')).header.cwd,folder)
  const id = randomUUID()
  await prompt('TEST-917',id)
  await prompt('TEST-917',id)
  await complete('iCode OK')
  assert.equal(fx.model.calls.length,1)
  assert.ok(fx.model.calls[0].tools.some(t => t.function.name==='dsh_test_echo'))
  await call('session/selectModel',{sessionId, provider:'icode', model:'ic-alt'})
  await prompt('another')
  await complete('ALT OK')
  await prompt('tool-test')
  const first = await events.next('waterfall')
  assert.equal(first.event,'approval/request')
  assert.equal(first.request.toolName,'dsh_test_echo')
  assert.deepEqual(executed,[])
  await approve(first.eventId,'rejected')
  await complete('DECLINED')
  assert.deepEqual(executed,[])
  await prompt('tool-test')
  const second = await events.next('waterfall')
  await approve(second.eventId,'allowed-once')
  await complete('DSH-demo-a1234567')
  assert.deepEqual(executed,[{name:'test_echo',args:{text:'demo'}}])
  await prompt('tool-test')
  const third = await events.next('waterfall')
  await call('session/cancel',{sessionId})
  await approve(third.eventId,'allowed-once')
  assert.equal((await done()).reason.kind,'aborted')
  assert.equal(executed.length,1)
  await prompt('long-response')
  await until(() => stream.frames.some(f=>f.frame?.chunk?.text==='RUNNING'), 'partial response')
  await prompt('remove queued one')
  const queued = (await list()).find(s=>s.sessionId===sessionId).projections.values.inbox['next-turn']
  assert.equal(queued.length,1)
  await call('session/updateQueue',{sessionId,itemId:queued[0].id,action:{kind:'remove'}})
  await call('session/cancel',{sessionId})
  assert.equal((await done()).reason.kind,'aborted')
  await prompt('after cancel')
  await complete('ALT OK')
  const page = await call('session/events',{address:{sessionId},maxMessages:2})
  assert.ok(page.hasMore)
  const earlier = await call('session/events',{address:{sessionId},beforeSeq:page.records[0].event.seq})
  assert.equal(earlier.records.at(-1).event.seq+1,page.records[0].event.seq)
  await call('session/rename',{sessionId,title:'Restored session'})
  await call('workspace/pinSession',{sessionId})
  await worker.close()
  worker = new Worker(bridge, console)
  const restored = (await list()).find(s => s.sessionId === sessionId)
  assert.equal(restored.projections.values.title,'Restored session')
  const baseline = (await follow(worker,'workspace/follow').next('baseline')).value
  assert.deepEqual(baseline.pinnedSessionIds,[sessionId])
  assert.deepEqual(baseline.items.find(w=>w.workspaceId === workspace.workspaceId)?.sessionIds,[sessionId])
  assert.equal(JSON.parse(readFileSync(join(fx.config, 'workspaces.json'),'utf8')).workspaces.length,1)
  const fresh = follow(worker,'session/follow',{address:{sessionId}})
  const snapshot = await fresh.next('snapshot')
  assert.match(JSON.stringify(snapshot.records), /DSH-demo-a1234567/)
  assert.ok(snapshot.records.filter(f=>f.event.type==='assistant/message').every(f=>Array.isArray(f.event.data.stream)))
  const current = follow(worker,'$events')
  await current.next('ready')
  await prompt('remember-me')
  await until(() => current.frames.some(f => f.event === 'api-session/status' && !f.args[1]), 'restored turn')
  assert.match(JSON.stringify(fresh.frames), /RECALLED-917/)
})
