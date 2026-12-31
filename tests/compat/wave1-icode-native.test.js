// Independent QA acceptance for the two iCode Wave 1 P0 fixes. These tests
// drive the real iCode 0.43.0 backend through the product Worker with the
// existing isolated loopback-model fixture; they do not import backend/compat
// helpers or reuse the implementer's new assertions.
import assert from 'node:assert/strict'
import {existsSync, readFileSync, readdirSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import test from 'node:test'
import {runtime} from '../runtime.js'

test('QA IC-DIFF-ROLLBACK-043: real 0.43 diff/quote, confirmed rollback and fork atSeq preserve branch independence', {timeout: 150000}, async t => {
  const {fx, call, session, chat, prompt, take, answer, done} = await runtime(t)
  const {sessionId: source} = await call('session/create', {cwd: fx.cwd})
  const req = (method, args) => session(source, method, args)
  const file = join(fx.cwd, 'qa-note.txt')
  const original = 'original-qa-731\n'
  const edited = 'changed-qa-731\n'
  writeFileSync(file, original)
  fx.model.actions = [{trigger: 'qa-native-edit', name: 'write_file', args: {path: 'qa-note.txt', content: edited, overwrite: true}}]
  await chat(source, 'QA-BASELINE-731')
  await prompt(source, 'qa-native-edit')
  const approval = await take(frame => frame.event === 'approval/request', 'write approval')
  assert.equal(approval.request.toolName, 'write_file')
  await answer(approval.eventId, 'allowed-once')
  await done(source)
  assert.equal(readFileSync(file, 'utf8'), edited)

  // /diff + quote come from real native diff modules, not a mock response.
  const diff = await req('diff', {period: 2})
  const change = diff.files.find(entry => entry.patch.includes('qa-note.txt') || entry.patch.includes('changed-qa-731'))
  assert.ok(change, 'diff must include the real write_file edit')
  assert.match(change.patch, /-original-qa-731/)
  assert.match(change.patch, /\+changed-qa-731/)
  const quoted = await req('diff', {period: 2, quote: {line: 4, file: change.id}})
  assert.deepEqual(quoted.line, ['after', 1])
  assert.match(quoted.text, /changed-qa-731/)

  // Fork witness before rollback. It retains the edit.
  const {sessionId: branchKeep} = await req('fork')
  assert.notEqual(branchKeep, source)
  assert.match((await session(branchKeep, 'copy', {args: 'all'})).text, /qa-native-edit/)
  assert.match((await req('copy', {args: 'all'})).text, /qa-native-edit/)

  // Confirmed restore on the source: reverse patch, stale/reject guards, and
  // the witness branch keeps its independent history while bytes are shared.
  const plan = await req('rollbackPlan')
  assert.equal(plan.target, 1)
  assert.ok(plan.paths.includes(file))
  assert.match(plan.files[0].patch, /-changed-qa-731\n\+original-qa-731/)
  await assert.rejects(req('rollback', {token: plan.token}), /确认/)
  await assert.rejects(req('rollback', {token: plan.token, confirm: true, revert: true, paths: [join(fx.cwd, 'outside-preview.txt')]}), /预览|范围/)
  const restored = await req('rollback', {token: plan.token, confirm: true, revert: true, paths: [file]})
  assert.equal(restored.restored, 1)
  assert.equal(readFileSync(file, 'utf8'), original)
  assert.doesNotMatch((await req('copy', {args: 'all'})).text, /qa-native-edit/)
  assert.match((await session(branchKeep, 'copy', {args: 'all'})).text, /qa-native-edit/)
  await assert.rejects(req('rollback', {token: plan.token, confirm: true}), /失效|过期/)

  // fork atSeq trims only the new branch; witness conversation and worktree stay.
  const branchEvents = (await session(branchKeep, 'events')).records
  const firstEnd = branchEvents.find(record => record.event.type === 'turn/end')
  assert.ok(firstEnd)
  const {sessionId: earlier} = await session(branchKeep, 'fork', {atSeq: firstEnd.event.seq})
  assert.notEqual(earlier, branchKeep)
  const earlierText = (await session(earlier, 'copy', {args: 'all'})).text
  assert.match(earlierText, /QA-BASELINE-731/)
  assert.doesNotMatch(earlierText, /qa-native-edit/)
  assert.match((await session(branchKeep, 'copy', {args: 'all'})).text, /qa-native-edit/)
  assert.equal(readFileSync(file, 'utf8'), original)
  await assert.rejects(session(branchKeep, 'fork', {atSeq: 999999}), /无效|过期|位置/)
})

test('QA IC-CAP-05: saveCopies creates complete original backups while workspace bytes stay edited', {timeout: 150000}, async t => {
  const {fx, call, session, chat, prompt, take, answer, done} = await runtime(t)
  const {sessionId: source} = await call('session/create', {cwd: fx.cwd})
  const req = (method, args) => session(source, method, args)
  const file = join(fx.cwd, 'qa-backup.txt')
  const original = 'original-backup-731\n'
  const edited = 'changed-backup-731\n'
  writeFileSync(file, original)
  fx.model.actions = [{trigger: 'qa-backup-edit', name: 'write_file', args: {path: 'qa-backup.txt', content: edited, overwrite: true}}]
  await chat(source, 'QA-BACKUP-BASELINE-731')
  await prompt(source, 'qa-backup-edit')
  const approval = await take(frame => frame.event === 'approval/request', 'write approval')
  await answer(approval.eventId, 'allowed-once')
  await done(source)
  assert.equal(readFileSync(file, 'utf8'), edited)
  const {sessionId: branchKeep} = await req('fork')
  const plan = await req('rollbackPlan')
  assert.equal(plan.target, 1)
  assert.ok(plan.paths.includes(file))
  assert.match(plan.files[0].patch, /-changed-backup-731\n\+original-backup-731/)
  const saved = await req('rollback', {token: plan.token, saveCopies: true, confirm: true, paths: [file]})
  assert.ok(saved.kept >= 1)
  assert.equal(saved.restored, 0)
  assert.equal(readFileSync(file, 'utf8'), edited, 'saveCopies must not change workspace bytes')
  assert.ok(existsSync(saved.recovery))
  const copies = readdirSync(saved.recovery, {recursive: true, withFileTypes: true}).filter(entry => entry.isFile())
  assert.ok(copies.some(entry => readFileSync(join(entry.parentPath, entry.name), 'utf8') === original))
  assert.match((await session(branchKeep, 'copy', {args: 'all'})).text, /qa-backup-edit/)
})

test('QA IC-CMD-15: an out-of-range /diff period must return a readable error, not an empty success', {timeout: 60000}, async t => {
  const {fx, call, session, chat} = await runtime(t)
  const {sessionId: id} = await call('session/create', {cwd: fx.cwd})
  await chat(id, 'QA-DIFF-PERIOD-931')
  await assert.rejects(session(id, 'diff', {period: 99}), /无效|越界|范围|过期/)
})

test('QA IC-APPROVAL-MODE-043: live approval transitions, five preset values, auto execution and default isolation', {timeout: 150000}, async t => {
  const {fx, call, session, chat, prompt, done} = await runtime(t)
  const {sessionId: id} = await call('session/create', {cwd: fx.cwd})
  const req = (method, args) => session(id, method, args)
  await chat(id, 'QA-APPROVAL-BASELINE-442')
  const defaultMode = async () => ((await call('config/settings', {sessionId: id})).fields
    .find(field => field.key === 'approval.default_mode') || {}).value
  const before = await defaultMode()
  for (const mode of ['auto', 'bypass', 'manual', 'auto', 'manual']) {
    const changed = await req('approval', {mode})
    assert.equal(changed.currentValue, 'icode-' + mode)
    assert.equal((await req('monitor')).mode, mode)
  }
  for (const [value, mode] of [['icode-manual', 'manual'], ['icode-auto', 'auto'], ['auto', 'auto'],
    ['icode-bypass', 'bypass'], ['danger-full-access', 'bypass']]) {
    const result = await call('permissionPresets/set', {agentId: id, value})
    assert.equal(result.currentValue, 'icode-' + mode, value)
    assert.equal((await req('monitor')).mode, mode)
  }
  assert.equal(await defaultMode(), before, 'live switches must not rewrite persistent iCode default')
  await req('approval', {mode: 'auto'})
  fx.model.judge = {approved: true, reason: 'QA independent auto-approval fixture'}
  const autoFile = join(fx.cwd, 'qa-auto-write.txt')
  fx.model.actions = [{trigger: 'qa-auto-write', name: 'write_file', args: {path: 'qa-auto-write.txt', content: 'auto-ok\n', overwrite: true}}]
  await prompt(id, 'qa-auto-write')
  await done(id)
  assert.equal(readFileSync(autoFile, 'utf8').replace(/\r\n/g, '\n'), 'auto-ok\n')
  assert.equal(await defaultMode(), before)
  await assert.rejects(req('approval', {mode: 'invalid-mode'}))
})

test('QA IC-ARCH-01 / IC-PRIVATE-API-CONTRACT: real backend/info exposes a fully green 0.43 probe report', async t => {
  const {call} = await runtime(t)
  const info = await call('backend/info')
  assert.equal(info.compatibility.ok, true)
  assert.equal(info.compatibility.installedVersion, '0.43.0')
  assert.equal(info.compatibility.expectedVersion, '0.43.0')
  assert.deepEqual(info.compatibility.supportedVersions, ['0.43.0'])
  assert.equal(info.compatibility.summary.failed, 0)
  assert.equal(info.compatibility.summary.passed, info.compatibility.summary.total)
  assert.ok(info.compatibility.summary.total >= 300, 'probe inventory covers migrated imports/helpers plus runtime contracts')
  assert.ok(info.compatibility.checks.every(check => check.ok))
})
