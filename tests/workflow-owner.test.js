// Root-cause regression for hosted Windows elevated-token workflow ownership.
// Test fixtures written by Node on an elevated runner default to an Administrators
// group owner; native iCode owner verification compares the file owner with the
// current TokenUser SID and legitimately skips such files. The fixture writer uses
// iCode's own owner-only atomic writer so the unmodified native check accepts it.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import test from 'node:test'
import {pythonPath} from '../src/worker.js'
import {demo, writeOwnedWorkflow} from './workflow-fixture.js'

const probe = fileURLToPath(new URL('./workflow-owner-probe.py', import.meta.url))
const repo = fileURLToPath(new URL('..', import.meta.url))

test('workflow fixture uses owner-correct writes so native owner verification accepts them, while a foreign owner is still rejected', t => {
  const python = process.env.DSH_ICODE_PYTHON || pythonPath()
  const root = mkdtempSync(join(tmpdir(), 'dsh-icode-owner-'))
  t.after(() => rmSync(root, {recursive: true, force: true, maxRetries: 8, retryDelay: 100}))
  const workdir = join(root, 'sample'), wfdir = join(workdir, '.chrys', 'workflows'), config = join(root, 'config')
  mkdirSync(wfdir, {recursive: true}); mkdirSync(config, {recursive: true})
  const path = join(wfdir, 'flow-demo.py')
  // Deliberately use the same fixture helper as tests/workflow.test.js,
  // tests/web-extended.js, tests/web-review.js and tests/web-handoff.js.
  writeOwnedWorkflow(path, demo, python)
  assert.equal(readFileSync(path, 'utf8'), demo, 'the Node test process can still read the fixture')
  const run = spawnSync(python, ['-E', '-u', probe, path, workdir, config, repo], {windowsHide: true, encoding: 'utf8', timeout: 30000})
  assert.equal(run.error, undefined, String(run.error || ''))
  assert.equal(run.status, 0, 'owner probe failed: ' + (run.stderr || run.stdout).toString().slice(0, 500))
  const result = JSON.parse(run.stdout.trim().split('\n').at(-1))
  assert.equal(result.accepted, true, 'unmodified secure_open_owner_verified_binary must accept the helper-written workflow')
  assert.equal(result.acceptedText, demo)
  if (process.platform === 'win32') {
    assert.match(result.mismatchError, /not owned by the current Windows user/)
    assert.equal(result.mismatchFind, false, 'owner mismatch must not resolve a workflow source')
    assert.equal(result.mismatchSkipped.length, 1)
    assert.equal(result.mismatchSkipped[0].workflow_id, 'flow-demo')
    assert.equal(result.mismatchSkipped[0].source_kind, 'workdir')
    assert.match(result.mismatchSkipped[0].reason, /not owned by the current Windows user/)
    assert.equal(result.mismatchBuiltinStillReadable, true, 'builtins are independent of user-file ownership')
    assert.match(result.backendError, /工作流来源不可用，已被来源校验跳过/)
    assert.match(result.backendError, /not owned by the current Windows user/)
    assert.match(result.backendError, /重新读取源码/)
    assert.doesNotMatch(result.backendError, /工作流已移动或更新/)
    assert.equal(result.missingGeneric, '工作流已移动或更新，请重新读取源码。')
  }
})
