// t42 DSH-OPS-08 real multi-process iCode client probe. Starts TWO independent
// OS Python backend processes (real Worker class) against the same isolated
// fixture data directory, verifying native session in-use/refusal, queue/cancel
// isolation, persisted reconnect and view.json atomic consistency. It is a real
// two-process check, not the single-process viewlock unit test.
//   node tests/compat/probe-real-multiclient.mjs
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {existsSync, readFileSync} from 'node:fs'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {fixture} from '../fixture.js'
import {until} from '../runtime.js'
import {Worker} from '../../src/worker.js'
import {isSupportedNode} from '../../scripts/runtime.js'

assert.ok(isSupportedNode(), 'requires a supported Node (24.22.3+ or 26.13.1+)')
const fx = await fixture()
const oldCwd = process.cwd()
const oldEnv = process.env
process.env = fx.env
process.chdir(fx.cwd)
const logger = {warn(){}, info(){}, error(){}}
const tools = {catalog:()=>[], status:()=>({enabled:false, summary:'test'}), execute:async()=>''}
let w1, w2, failed = null
const report = {node:process.versions.node, steps:{}}
const call = (worker, method, args={}) => worker.call(method, {request:args})
try {
  w1 = new Worker(tools, logger)
  w2 = new Worker(tools, logger)
  const rt1 = await call(w1, 'backend/info')
  const rt2 = await call(w2, 'backend/info')
  assert.ok(rt1?.version && rt2?.version, 'both independent backend processes must start')
  const pids = [w1.child?.pid, w2.child?.pid]
  assert.ok(pids[0] && pids[1] && pids[0] !== pids[1], 'two distinct live OS backend processes: ' + JSON.stringify(pids))
  const {sessionId:sid} = await call(w1, 'session/create', {cwd:fx.cwd})
  assert.ok(sid, 'session created in process 1')
  report.pids = pids
  report.sessionId = sid
  // First persist a real completed turn so an independent backend process can
  // discover the native session on disk before contending for its in-use lock.
  await call(w1, 'session/prompt', {sessionId:sid, requestId:randomUUID(), mode:'queue', interactive:true, content:[{type:'text', text:'persist-first-client'}]})
  await until(async()=>{const m=await call(w1,'session/monitor',{sessionId:sid});return m.running?null:m},'process1 warm completion',8000)
  const nativeId = (await call(w1,'icode/chats')).find(c=>c.id===sid)?.nativeId
  assert.ok(nativeId, 'process 1 session must have a persisted native id')
  report.nativeId = nativeId

  // Process 1 begins a real held model stream (fixture queued-first keeps the
  // HTTP response open until release) so its native session is running/in-use.
  const prompt1 = await call(w1, 'session/prompt', {sessionId:sid, requestId:randomUUID(), mode:'queue', interactive:true, content:[{type:'text', text:'queued-first'}]})
  assert.equal(prompt1.accepted, true)
  await until(()=>typeof fx.model.release==='function','fixture held stream ready',5000)
  const mon1 = await until(async()=>{const m=await call(w1,'session/monitor',{sessionId:sid});return m.running?m:null},'process1 running',5000)
  report.steps.running = {pid:pids[0], running:mon1.running, queue:mon1.queue ?? null}
  console.log('MULTICLIENT_RUNNING_OK ' + JSON.stringify(report.steps.running))

  // Process 2 tries the same native session while process 1 holds it.
  let secondMonitor = null, secondPrompt = null, monitorError = '', promptError = ''
  await call(w2,'backend/refresh').catch(()=>{})
  const liveBefore = await call(w2,'icode/chats')
  const peer = liveBefore.find(c=>c.nativeId===nativeId)
  const peerId = peer?.id || sid
  try { secondMonitor = await call(w2,'session/monitor',{sessionId:peerId}) } catch (e) { monitorError = e.message }
  try { secondPrompt = await call(w2,'session/prompt',{sessionId:peerId, requestId:randomUUID(), mode:'queue', interactive:true, content:[{type:'text', text:'from-second-process'}]}) } catch (e) { promptError = e.message }
  const liveDocs = await call(w2,'icode/chats')
  const seen = liveDocs.find(c=>c.nativeId===nativeId)
  const secondError = monitorError || promptError
  report.steps.secondProcess = {pid:pids[1], peerId, sameNativeId:!!seen, monitorError, promptError, secondPromptAccepted:secondPrompt?.accepted ?? null,
    secondMonitorRunning:secondMonitor?.running ?? null, seen:seen ? {id:seen.id, running:seen.running, attached:seen.attached} : null, chatCount:liveDocs.length,
    secondModelCalls:fx.model.calls.filter(c=>JSON.stringify(c.messages).includes('from-second-process')).length}
  console.log('MULTICLIENT_SECOND_PROCESS ' + JSON.stringify(report.steps.secondProcess))
  // Real frontend sends interactive:true. The second OS backend must refuse
  // with inUse (never accept and silently strand/drop the prompt).
  assert.ok(secondError || secondMonitor?.running === true || seen, 'second process must either refuse readably or observe shared running state')
  if (secondError) assert.match(secondError, /使用|占用|in.?use|锁|lock|会话|session|正在|运行/i)
  assert.equal(secondPrompt?.accepted, false, 'second process prompt on in-use native session must not be accepted')
  assert.equal(secondPrompt?.inUse, true, 'second process refusal must carry explicit inUse flag')
  assert.equal(report.steps.secondProcess.secondModelCalls, 0, 'refused second prompt must never reach model concurrently')

  // Release process 1's held stream and wait for stable completion.
  fx.model.release()
  await until(async()=>{const m=await call(w1,'session/monitor',{sessionId:sid});return m.running?null:m},'process1 idle',8000)
  await call(w1,'session/cancel',{sessionId:sid}).catch(()=>{})
  await delay(400)
  const released = await call(w1,'session/release',{sessionId:sid})
  assert.equal(released.released,nativeId,'process 1 must explicitly hand back/release its native session lock')
  await delay(350)
  let secondOutcome = null, secondOutcomeError = ''
  try { secondOutcome = await call(w2,'session/monitor',{sessionId:peerId}) } catch (e) { secondOutcomeError = e.message }
  report.steps.secondProcess.afterRelease = {released:released.released, monitorRunning:secondOutcome?.running ?? null, error:secondOutcomeError || null,
    modelCalls:fx.model.calls.filter(c=>JSON.stringify(c.messages).includes('from-second-process')).length}
  console.log('MULTICLIENT_SECOND_OUTCOME ' + JSON.stringify(report.steps.secondProcess))

  // Process 2 reconnects after release: sees persisted turn state and completes a new prompt.
  await call(w2,'backend/refresh').catch(()=>{})
  const chats = await call(w2,'icode/chats')
  const persisted = chats.find(c=>c.nativeId===nativeId)
  assert.ok(persisted, 'process 2 must see persisted session after process 1 release')
  assert.notEqual(persisted.running, true, 'persisted session must be idle after release')
  fx.model.actions = [{trigger:'second-process-ok', name:'__none__', args:{}}]
  // Use normal fallback response (no server.actions for this prompt).
  fx.model.actions = []
  const prompt2 = await call(w2,'session/prompt',{sessionId:persisted.id, requestId:randomUUID(), mode:'queue', interactive:true, content:[{type:'text', text:'reconnect-second-process'}]})
  assert.equal(prompt2.accepted, true, 'process 2 prompt after release must be accepted')
  await until(async()=>{const m=await call(w2,'session/monitor',{sessionId:persisted.id});return m.running?null:m},'process2 completion',8000)
  const callsAfter = fx.model.calls.filter(c=>JSON.stringify(c.messages).includes('reconnect-second-process'))
  assert.ok(callsAfter.length>=1, 'process 2 real prompt reached model after reconnect')
  report.steps.reconnect = {pid:pids[1], persisted:true, running:persisted.running, promptAccepted:prompt2.accepted, modelCalls:callsAfter.length}
  console.log('MULTICLIENT_RECONNECT_OK ' + JSON.stringify(report.steps.reconnect))

  // Real cross-process view.json writers: pin from process 1 and archive from
  // process 2. Lock serializes atomic writes; file remains valid JSON and the
  // final observed state is one complete writer snapshot (last-writer-wins).
  const p1 = call(w1,'workspace/pinSession',{sessionId:sid})
  const p2 = call(w2,'workspace/archiveSession',{sessionId:persisted.id})
  const [r1,r2] = await Promise.allSettled([p1,p2])
  report.steps.view = {pin:r1.status==='fulfilled'?r1.value:null, pinError:r1.status==='rejected'?r1.reason.message:null,
    archive:r2.status==='fulfilled'?r2.value:null, archiveError:r2.status==='rejected'?r2.reason.message:null}
  const viewFile = join(fx.dir,'data','dsh-icode','view.json')
  assert.ok(existsSync(viewFile), 'view.json must exist after real cross-process writes')
  const parsed = JSON.parse(readFileSync(viewFile,'utf8'))
  assert.ok(Array.isArray(parsed.pinned) && Array.isArray(parsed.archived), 'view.json remains valid typed JSON')
  const pinId=r1.value?.pinnedSessionIds?.[0], archiveId=r2.value?.archivedSessionIds?.[0]
  assert.ok(parsed.pinned.includes(pinId) || parsed.archived.includes(archiveId), 'final view snapshot includes at least one complete writer result')
  report.steps.view.final = {pinned:parsed.pinned, archived:parsed.archived, validJson:true,
    pinResult:pinId, archiveResult:archiveId, bothPersisted:parsed.pinned.includes(pinId) && parsed.archived.includes(archiveId),
    policy:'view.json owner-only atomic replace serialized by cross-process lock; stale in-memory snapshots are deterministic last-writer-wins'}
  console.log('MULTICLIENT_VIEW_OK ' + JSON.stringify(report.steps.view))
  console.log('REAL_MULTICLIENT_OK ' + JSON.stringify(report))
} catch (error) {
  failed = error
  console.error('REAL_MULTICLIENT_FAIL', error?.stack || error)
  console.error('PARTIAL ' + JSON.stringify(report))
} finally {
  try { await w1?.close() } catch {}
  try { await w2?.close() } catch {}
  process.env = oldEnv
  process.chdir(oldCwd)
  fx.close()
}
if (failed) process.exitCode = 1
