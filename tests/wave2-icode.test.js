// Wave 2 iCode integration evidence against the real iCode 0.43 runtime.
import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import test from 'node:test'
import {runtime, until} from './runtime.js'
import {addFlow, demo} from './workflow-fixture.js'

async function setup(t, options) {
  const rt = await runtime(t, options)
  const {sessionId:id} = await rt.call('session/create', {cwd:rt.fx.cwd})
  return {rt, id}
}

async function expectOk(label, promise) {
  try { return await promise } catch (error) { throw new Error(label + ': ' + error.message) }
}

test('W2/P1-10 IC-ANSWER-VALIDATE: $events/result and session/respond share native validation, pending survives rejection and cross-session answer is refused', async t => {
  const {rt, id} = await setup(t)
  const extraFrames = []
  const dispose = rt.worker.open('$events', {}, {send:f => extraFrames.push(f), fail(e) { extraFrames.push({error:e}) }, end() {}})
  t.after(() => dispose())
  const ready = await until(() => extraFrames.find(f => f.type === 'ready'), 'second events client')
  const rawAnswer = (eventId, outcome, extras={}) => rt.worker.call('$events/result', {clientId:ready.clientId, eventId, outcome, ...extras})
  const requests = async sid => rt.session(sid, 'requests')
  const eventsText = async sid => JSON.stringify((await rt.session(sid, 'events')).records)

  await rt.prompt(id, 'question-test')
  const first = await rt.take(f => f.event === 'user-questions/request', 'first question')
  const invalidDsh = [
    {answers:[]},
    {answers:[{id:'0',selected:['Amber','Cyan']}]},
    {answers:[{id:'1',selected:['Amber']}]},
    {answers:[{id:'0',selected:['Amber'],custom:'extra',bogus:true}]},
    {answers:[{id:'0',selected:[],custom:'   '}]},
    {answers:[{id:'0',selected:'Amber'}]},
    {answers:[{id:'0',selected:['Amber','Amber']}]},
  ]
  for (const value of invalidDsh) {
    await assert.rejects(rawAnswer(first.eventId, {kind:'result', value}), /回答不合法/, 'DSH invalid ' + JSON.stringify(value))
    assert.ok((await requests(id)).some(r => r.key === first.eventId), 'pending must survive rejected DSH input ' + JSON.stringify(value))
  }
  await assert.rejects(rawAnswer(first.eventId, {kind:'approval', value:{answers:[{id:'0',selected:['Amber']}]}}), /无效的交互答复格式/)
  assert.ok((await requests(id)).some(r => r.key === first.eventId), 'kind!=result must keep pending')
  await expectOk('DSH valid single', rawAnswer(first.eventId, {kind:'result', value:{answers:[{id:'0',selected:['Amber']}]}}))
  await rt.done(id)
  assert.match(await eventsText('' + id), /User response: Amber/)
  await assert.rejects(rawAnswer(first.eventId, {kind:'result', value:{answers:[{id:'0',selected:['Amber']}]}}), /过期|其他窗口/)
  assert.deepEqual(await requests(id), [])

  // Same one-select contract through session/respond (iCode native values/note wire).
  await rt.prompt(id, 'question-test')
  const second = await rt.take(f => f.event === 'user-questions/request', 'second question')
  const respond = answers => rt.call('session/respond', {sessionId:id, key:second.eventId, answers})
  for (const answers of [[{values:['Amber','Cyan']}], [{id:'0',values:['Amber']}], [{values:['Amber'],note:1}],
    [{values:[]}], [{values:[],note:'   '}], [{values:['Amber','Amber']}], []]) {
    await assert.rejects(respond(answers), /回答不合法/, 'native invalid ' + JSON.stringify(answers))
    assert.ok((await requests(id)).some(r => r.key === second.eventId), 'pending must survive rejected native input ' + JSON.stringify(answers))
  }
  assert.equal((await expectOk('native valid single', respond([{values:['Amber']}]))).remaining, 0)
  await rt.done(id)
  assert.match(await eventsText(id), /User response: Amber/)
  await assert.rejects(respond([{values:['Amber']}]), /过期|其他窗口/)

  // Custom single answers are valid on both wires and reach the native answer equally.
  await rt.prompt(id, 'question-test')
  const third = await rt.take(f => f.event === 'user-questions/request', 'third question')
  await expectOk('DSH valid custom', rawAnswer(third.eventId, {kind:'result', value:{answers:[{id:'0',selected:[],custom:'Free text DSH'}]}}))
  await rt.done(id)
  assert.match(await eventsText(id), /User response: Free text DSH/)
  await rt.prompt(id, 'question-test')
  const fourth = await rt.take(f => f.event === 'user-questions/request', 'fourth question')
  await expectOk('native valid custom', rt.call('session/respond', {sessionId:id, key:fourth.eventId, answers:[{values:['Free text native']}]}))
  await rt.done(id)
  assert.match(await eventsText(id), /User response: Free text native/)

  // Cross-session pending key: a mismatched target session is rejected without
  // withdrawing the real owner's pending request.
  const {sessionId:other} = await rt.call('session/create', {cwd:rt.fx.cwd})
  await rt.prompt(other, 'question-test')
  const otherEvent = await rt.take(f => f.event === 'user-questions/request', 'other question')
  await assert.rejects(rawAnswer(otherEvent.eventId, {kind:'result', value:{answers:[{id:'0',selected:['Amber']}]}}, {sessionId:id}), /其他 iCode 会话/)
  assert.ok((await requests(other)).some(r => r.key === otherEvent.eventId), 'other session pending must survive cross-session attempt')
  await expectOk('other session DSH valid', rt.answer(otherEvent.eventId, {answers:[{id:'0',selected:['Amber']}]}))
  await rt.done(other)
  assert.deepEqual(await requests(other), [])
})

test('W2/P2-15 IC-WORKFLOW-EDGE: real workflow rejects invalid models/timeouts readably and empty rename restores automatic title', async t => {
  const {rt, id} = await setup(t)
  const {fx, call} = rt
  const flowRpc = (action, params={}) => call('workflow/' + action, {sessionId:id, ...params})
  const {workflow, path} = addFlow(fx, demo, 'wave2-edge-flow')
  const inspected = await flowRpc('inspect', {workflow, path})
  const ref = {...inspected, confirm:true}
  await assert.rejects(flowRpc('preview', {...ref, model:'definitely-missing-model'}), /未知 iCode 模型/)
  for (const timeout of [true, false, 'not-a-number', 'NaN', 'Infinity', -1, 999999999]) {
    const plan = await flowRpc('preview', {...ref, model:'ic-test'})
    await assert.rejects(flowRpc('start', {token:plan.token, confirm:true, timeout}), /超时时间必须/, 'timeout ' + String(timeout))
  }
  // Invalid start never creates a workflow session.
  assert.equal((await flowRpc('list')).sessions.length, 0)

  const fresh = await flowRpc('preview', {...ref, model:'ic-test'})
  const {key} = await flowRpc('start', {token:fresh.token, confirm:true, input:'loopback', timeout:10})
  const wait = (fn=()=>false) => until(async () => {
    const data = await flowRpc('status', {key})
    if (data.error) throw new Error(data.error)
    if (!data.active || fn(data)) return data
  }, 'workflow edge status', 30000)
  const pending = await wait(s => s.requests.length)
  const req = pending.requests[0]
  await flowRpc('answer', {key, requestId:req.key, answers:[{values:['edge-answer']}]})
  const done = await wait()
  assert.equal(done.end.outcome, 'completed')
  assert.ok(done.id)
  const clear = await flowRpc('rename', {id:done.id, title:'   '})
  assert.equal(clear.cleared, true)
  assert.ok(clear.title && clear.title.trim(), 'empty rename must restore a non-empty automatic title: ' + JSON.stringify(clear))
  const named = await flowRpc('rename', {id:done.id, title:'Edge 自定义标题'})
  assert.equal(named.title, 'Edge 自定义标题')
  const restored = await flowRpc('rename', {id:done.id, title:''})
  assert.equal(restored.title, clear.title)
  assert.equal((await flowRpc('list')).sessions.find(s => s.id === done.id).title, clear.title)
})

test('W2/P2-20/21 IC-CONTINUATION-AFFORDANCE + IC-WORKSPACE-RELEASE-MODE: host-verified continuation only and confirmed approval mode survives release/workspace edits', async t => {
  const {rt, id} = await setup(t)
  const {fx, call, session} = rt
  const other = join(fx.dir, 'extra-workspace-dir')
  mkdirSync(other)
  const w = (await call('workspace/create', {title:'wave2-mode-ws', path:fx.cwd})).workspace
  await call('workspace/addFolder', {workspaceId:w.workspaceId, path:other})
  assert.equal((await session(id, 'approval', {mode:'auto'})).currentValue, 'icode-auto')
  assert.equal((await session(id, 'monitor')).mode, 'auto')
  // Directory grant edit releases the native host; confirmed auto must not silently reset.
  await call('workspace/updateEnvironment', {workspaceId:w.workspaceId, resources:[{kind:'dir',path:fx.cwd}]})
  assert.equal((await session(id, 'monitor')).mode, 'auto', 'workspace directory edit must preserve confirmed approval mode')
  assert.equal(await rt.chat(id, 'after-workspace-edit'), 'iCode OK')
  assert.equal((await session(id, 'monitor')).mode, 'auto')
  await session(id, 'approval', {mode:'bypass'})
  assert.equal((await session(id, 'monitor')).mode, 'bypass')
  await session(id, 'release')
  assert.equal((await session(id, 'monitor')).mode, 'bypass', 'explicit release must preserve confirmed approval mode')
  assert.equal(await rt.chat(id, 'after-release'), 'iCode OK')
  assert.equal((await session(id, 'monitor')).mode, 'bypass')

  // A retryable real error keeps the verified continuation while attached and
  // after release captures that exact value; a cold worker reload derives it
  // from the persisted native turn outcome, never from native_id alone.
  const label = 'wave2-error-affordance'
  fx.model.failures = [{trigger:label, status:400, remaining:1}]
  await rt.prompt(id, label)
  await rt.done(id)
  const liveSeq = (await session(id, 'projections')).values.conversationContinuation
  assert.ok(Number.isInteger(liveSeq), 'host can_retry must show continuation for retryable error: ' + liveSeq)
  assert.equal((await session(id, 'monitor')).retry, true)
  await session(id, 'release')
  assert.equal((await session(id, 'projections')).values.conversationContinuation, liveSeq, 'release preserves host-verified retryable state')
  await rt.open()
  // Fresh worker/cold loaded chat reads persisted native aborted/error outcome.
  assert.equal((await session(id, 'monitor')).retry, true)
  const coldSeq = (await session(id, 'projections')).values.conversationContinuation
  assert.ok(Number.isInteger(coldSeq) && coldSeq > 0, 'cold persisted retryable turn keeps a valid target seq: ' + coldSeq)
  await session(id, 'retry', {text:'wave2 retry resumes'})
  await rt.done(id)
  assert.equal((await session(id, 'projections')).values.conversationContinuation, null)
  assert.equal((await session(id, 'monitor')).retry, false)
})

test('W2/P2-19 IC-WORKER-CRASH-RECOVERY: killed worker fails stream promptly and a fresh worker call reconnects without waiting 300s', async t => {
  const {rt, id} = await setup(t)
  const {fx} = rt
  const before = fx.model.calls.length
  await rt.prompt(id, 'long-response')
  await until(() => fx.model.calls.length > before && JSON.stringify(fx.model.calls.at(-1).messages).includes('long-response'), 'long turn started', 10000)
  const child = rt.worker.child
  assert.ok(child?.pid)
  const started = Date.now()
  process.kill(child.pid, 'SIGKILL')
  await until(() => rt.frames.some(f => f.error), 'stream fail after worker crash', 5000)
  assert.ok(Date.now() - started < 5000, 'worker crash must fail streams promptly')
  assert.ok(/退出|通信中断|iCode/.test(rt.frames.find(f => f.error).error.message))
  assert.match(rt.frames.find(f => f.error).error.message,/后端已退出.*重新发送消息重试.*切换回 DSH 标签继续使用/,
    'worker crash must remain readable and tell the user how to retry or return to DSH')
  // Next call lazily spawns a clean worker; native history/drafts stay on disk.
  const list = await rt.call('session/list')
  assert.ok(Array.isArray(list.items))
  await rt.open()
  const {sessionId:newId} = await rt.call('session/create', {cwd:fx.cwd})
  assert.equal(await rt.chat(newId, 'after-worker-crash'), 'iCode OK')
})

test('W2-R-05: direct owner calls to DSH-only placeholder RPCs reject readably instead of returning fake []/false/{} success', async t => {
  const {rt} = await setup(t)
  const unavailable = {
    'schedule/catalog':'计划任务', 'desktopFiles/canOpen':'Desktop 文件能力', 'desktopFiles/applications':'Desktop 应用列表',
    'cuaAccess/systemInputConfiguration':'CUA 系统输入配置', 'cuaAccess/animationsAvailable':'CUA 动画能力',
    'cuaAccess/previewAvailable':'CUA 预览能力', 'cuaAccess/applications':'CUA 应用列表',
    'cuaAccess/applicationIcons':'CUA 应用图标', 'cuaAccess/systemStatus':'CUA 系统状态',
    'deviceHub/reportBrowserDetails':'设备在线状态', 'deviceHub/reportRecognition':'设备识别',
  }
  for (const [method, feature] of Object.entries(unavailable)) {
    await assert.rejects(rt.worker.call(method, {}), error => {
      assert.equal(error.message, `请在 DSH 标签使用${feature}（iCode 标签未提供 ${method}；DSH 原标签不受影响）`)
      return true
    })
  }
  // Truthful iCode adapter values remain available.
  assert.deepEqual(await rt.worker.call('llm/listProviders', {}), [{id:'icode', name:'iCode'}])
})
