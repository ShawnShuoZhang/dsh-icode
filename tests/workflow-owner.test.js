// Root-cause regression for hosted Windows elevated-token workflow ownership.
// Test fixtures written by Node on an elevated runner default to an Administrators
// group owner; native iCode owner verification compares the file owner with the
// current TokenUser SID and legitimately skips such files. The fixture writer uses
// iCode's own owner-only atomic writer so the unmodified native check accepts it.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import test from 'node:test'
import {pythonPath} from '../src/worker.js'
import {demo, writeOwnedWorkflow} from './workflow-fixture.js'

const probe = fileURLToPath(new URL('./workflow-owner-probe.py', import.meta.url))
const ownerWriter = fileURLToPath(new URL('./workflow-owner.py', import.meta.url))
const repo = fileURLToPath(new URL('..', import.meta.url))

test('workflow fixture uses owner-correct writes so native owner verification accepts them, while a foreign owner is still rejected', t => {
  const python = process.env.DSH_ICODE_PYTHON || pythonPath()
  // Match tests/fixture.js: canonicalize the temp root. A hosted TMP/TEMP can
  // be an 8.3 short spelling or junction; native iCode compares the opened
  // handle's final DOS path with the input spelling and rejects the alias.
  const root = mkdtempSync(join(realpathSync.native(tmpdir()), 'dsh-icode-owner-'))
  t.after(() => rmSync(root, {recursive: true, force: true, maxRetries: 8, retryDelay: 100}))
  const workdir = join(root, 'sample'), wfdir = join(workdir, '.chrys', 'workflows'), config = join(root, 'config')
  mkdirSync(wfdir, {recursive: true}); mkdirSync(config, {recursive: true})
  const path = join(wfdir, 'flow-demo.py')
  // Deliberately use the same fixture helper as tests/workflow.test.js,
  // tests/web-extended.js, tests/web-review.js and tests/web-handoff.js.
  const written = writeOwnedWorkflow(path, demo, python)
  assert.equal(written, path, 'canonical root must already be the final spelling')
  assert.equal(readFileSync(written, 'utf8'), demo, 'the Node test process can still read the fixture')
  const run = spawnSync(python, ['-E', '-u', probe, written, workdir, config, repo], {windowsHide: true, encoding: 'utf8', timeout: 30000})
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

test('owner-correct fixture writer canonicalizes 8.3 short and junction parents while raw aliases stay rejected by native iCode', {skip: process.platform !== 'win32' ? 'Windows 8.3/junction path spelling variant' : false}, t => {
  const python = process.env.DSH_ICODE_PYTHON || pythonPath()
  const root = mkdtempSync(join(realpathSync.native(tmpdir()), 'dsh-icode-owner-paths-'))
  t.after(() => rmSync(root, {recursive: true, force: true, maxRetries: 8, retryDelay: 100}))
  const config = join(root, 'config'); mkdirSync(config, {recursive: true})

  // Variant A: an ordinary directory reached through its real Windows 8.3 short name.
  const longWork = join(root, 'long-temporary-work-directory-for-short-alias', 'sample')
  const longWf = join(longWork, '.chrys', 'workflows')
  mkdirSync(longWf, {recursive: true})
  const shortResult = spawnSync(python, ['-E', '-c',
    'import ctypes,sys; b=ctypes.create_unicode_buffer(32768); n=ctypes.windll.kernel32.GetShortPathNameW(sys.argv[1],b,len(b)); print(b.value if n else "")', longWork],
    {windowsHide: true, encoding: 'utf8', timeout: 30000})
  assert.equal(shortResult.status, 0, String(shortResult.stderr || '').slice(0, 300))
  const shortWork = shortResult.stdout.trim()
  assert.ok(shortWork && shortWork !== longWork && shortWork.includes('~'), 'this NTFS volume must expose an 8.3 alias for the variant: ' + JSON.stringify(shortResult.stdout) + ' stderr=' + JSON.stringify(shortResult.stderr) + ' path=' + longWork)
  const shortAliasFile = join(shortWork, '.chrys', 'workflows', 'flow-demo.py')
  // Raw alias passed straight to the real native owner-only writer demonstrates
  // the hosted error without weakening or monkeypatching the verifier.
  const rawShort = spawnSync(python, ['-E', '-u', ownerWriter, shortAliasFile], {input: Buffer.from(demo, 'utf8'), windowsHide: true, encoding: 'utf8', timeout: 30000})
  assert.notEqual(rawShort.status, 0, 'native iCode must reject the uncanonicalized 8.3 alias')
  assert.match(rawShort.stderr || '', /Secure Windows file resolved outside its validated parents/)
  // The test fixture canonicalizes only the parent; the real verifier accepts it.
  const canonicalShort = writeOwnedWorkflow(shortAliasFile, demo, python)
  assert.equal(canonicalShort, join(longWf, 'flow-demo.py'))
  const shortProbe = spawnSync(python, ['-E', '-u', probe, canonicalShort, longWork, config, repo], {windowsHide: true, encoding: 'utf8', timeout: 30000})
  assert.equal(shortProbe.status, 0, '8.3 variant probe failed: ' + String(shortProbe.stderr || shortProbe.stdout).slice(0, 500))
  const shortResultJson = JSON.parse(shortProbe.stdout.trim().split('\n').at(-1))
  assert.equal(shortResultJson.accepted, true)
  assert.equal(shortResultJson.acceptedText, demo)

  // Variant B: a parent reached through an NTFS junction (reparse point).
  const junctionRealRoot = join(root, 'junction-real')
  const junctionRealWork = join(junctionRealRoot, 'sample')
  const junctionRealWf = join(junctionRealWork, '.chrys', 'workflows')
  mkdirSync(junctionRealWf, {recursive: true})
  const junctionAliasRoot = join(root, 'junction-alias')
  symlinkSync(junctionRealRoot, junctionAliasRoot, 'junction')
  const junctionAliasFile = join(junctionAliasRoot, 'sample', '.chrys', 'workflows', 'flow-demo.py')
  const rawJunction = spawnSync(python, ['-E', '-u', ownerWriter, junctionAliasFile], {input: Buffer.from(demo, 'utf8'), windowsHide: true, encoding: 'utf8', timeout: 30000})
  assert.notEqual(rawJunction.status, 0, 'native iCode must reject a junction parent spelling')
  assert.match(rawJunction.stderr || '', /Secure file parent is a reparse point|resolved outside its validated parents/)
  const canonicalJunction = writeOwnedWorkflow(junctionAliasFile, demo, python)
  assert.equal(canonicalJunction, join(junctionRealWf, 'flow-demo.py'))
  const junctionProbe = spawnSync(python, ['-E', '-u', probe, canonicalJunction, junctionRealWork, config, repo], {windowsHide: true, encoding: 'utf8', timeout: 30000})
  assert.equal(junctionProbe.status, 0, 'junction variant probe failed: ' + String(junctionProbe.stderr || junctionProbe.stdout).slice(0, 500))
  const junctionResultJson = JSON.parse(junctionProbe.stdout.trim().split('\n').at(-1))
  assert.equal(junctionResultJson.accepted, true)
  assert.equal(junctionResultJson.acceptedText, demo)
})
