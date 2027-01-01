import assert from 'node:assert/strict'
import {existsSync, mkdtempSync, readFileSync, rmSync, statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import test from 'node:test'
import {DshTools, redactTraceEvent} from '../src/tools.js'
import {parseSupportedDshVersions, supportedDshVersions, testedVersion} from '../scripts/dsh.js'

function traceRegistry(resultFactory) {
  const definition = {name: 'test_echo', description: 'trace fixture', parameters: {type: 'object'}, output: {}, execute() {}}
  return {
    get: name => name === 'test_echo' ? definition : undefined,
    getAll: () => [definition],
    async execute({calls, signal}) {
      signal?.throwIfAborted()
      assert.equal(calls.length, 1)
      const args = JSON.parse(calls[0].arguments)
      return {results: [{result: resultFactory(args)}]}
    },
  }
}

test('W1-R-07: bridge trace defaults to redacted digests, restricts paths to the temp dir, and needs explicit RAW opt-in for evidence', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-icode-trace-review-'))
  const traceFile = join(dir, 'bridge-trace.jsonl')
  // Use the parent of the OS temp directory as the "outside" target. A plain
  // relative path is not outside temp when this test runs from a temporary
  // clean worktree (release/QA verification), which made the guard assertion
  // depend on checkout location.
  const outside = resolve(tmpdir(), '..', 'dsh-icode-trace-outside-' + process.pid + '.jsonl')
  const oldTrace = process.env.DSH_ICODE_BRIDGE_TRACE
  const oldRaw = process.env.DSH_ICODE_BRIDGE_TRACE_RAW
  t.after(() => {
    if (oldTrace === undefined) delete process.env.DSH_ICODE_BRIDGE_TRACE
    else process.env.DSH_ICODE_BRIDGE_TRACE = oldTrace
    if (oldRaw === undefined) delete process.env.DSH_ICODE_BRIDGE_TRACE_RAW
    else process.env.DSH_ICODE_BRIDGE_TRACE_RAW = oldRaw
    rmSync(dir, {recursive: true, force: true, maxRetries: 8, retryDelay: 100})
    if (existsSync(outside)) rmSync(outside, {force: true})
  })
  assert.equal(existsSync(outside), false)
  delete process.env.DSH_ICODE_BRIDGE_TRACE_RAW
  process.env.DSH_ICODE_BRIDGE_TRACE = traceFile
  const nestedSecret = 'NESTED_SECRET_PASSWORD_98765'
  const secretArgs = {token: 'ARG_SECRET_TOKEN_VALUE', count: 2, nested: {password: nestedSecret}}
  const secretText = 'RESULT_SECRET_TEXT_12345 sensitive file body'
  const secretAttachment = 'SECRET_ATTACHMENT_NAME.png'
  const attachments = {
    readImage: async () => { throw new Error('offloaded image must not read bytes') },
    imageHostPath: () => undefined,
    fileHostPath: () => undefined,
  }
  const tools = new DshTools(traceRegistry(() => ({isError: false, content: [
    {type: 'text', text: secretText},
    {type: 'image', offloaded: true, data: 'not-forwarded', attachment: {name: secretAttachment, bytes: 17}},
  ]})), {allow: ['test_echo']}, attachments)

  await tools.execute('test_echo', secretArgs, new AbortController().signal)
  const rawFile = readFileSync(traceFile, 'utf8')
  const events = rawFile.trim().split('\n').map(line => JSON.parse(line))
  const start = events.find(event => event.phase === 'execute-start')
  const result = events.find(event => event.phase === 'execute-result')
  const attachment = events.find(event => event.phase === 'attachment' && event.method === 'offloaded-summary')
  assert.ok(start && result && attachment, 'trace phases must remain available for evidence: ' + rawFile)
  // Raw argument values, result text, nested secrets and attachment names never persist.
  for (const secret of ['ARG_SECRET_TOKEN_VALUE', nestedSecret, 'RESULT_SECRET_TEXT_12345', 'SECRET_ATTACHMENT_NAME.png'])
    assert.ok(!rawFile.includes(secret), 'default trace leaked ' + secret)
  assert.ok(!Object.values(start.args).some(value => value === nestedSecret || JSON.stringify(value).includes(nestedSecret)))
  assert.deepEqual(start.args.keys, ['token', 'count', 'nested'])
  assert.deepEqual(start.args.types, {token: 'string', count: 'number', nested: 'object'})
  assert.match(start.args.sha256, /^[0-9a-f]{64}$/)
  assert.equal(start.args.token, undefined)
  assert.equal(start.args.bytes, Buffer.byteLength(JSON.stringify(secretArgs)))
  const textPart = result.content.find(part => part.type === 'text')
  assert.equal(textPart.text, undefined)
  assert.equal(textPart.textLength, secretText.length)
  assert.match(textPart.textSha256, /^[0-9a-f]{64}$/)
  const imagePart = result.content.find(part => part.type === 'image')
  assert.equal(imagePart.ref.name.length, secretAttachment.length)
  assert.match(imagePart.ref.name.sha256, /^[0-9a-f]{64}$/)
  assert.equal(attachment.name, undefined)
  assert.equal(attachment.nameLength, secretAttachment.length)
  assert.match(attachment.nameSha256, /^[0-9a-f]{64}$/)
  if (process.platform !== 'win32') assert.equal(statSync(traceFile).mode & 0o077, 0, 'trace file must not be group/other accessible')

  // Opt-in RAW exists only for isolated evidence probes and restores the raw fields.
  process.env.DSH_ICODE_BRIDGE_TRACE_RAW = '1'
  await tools.execute('test_echo', secretArgs, new AbortController().signal)
  const rawOptIn = readFileSync(traceFile, 'utf8')
  assert.ok(rawOptIn.includes('ARG_SECRET_TOKEN_VALUE') && rawOptIn.includes('RESULT_SECRET_TEXT_12345') && rawOptIn.includes(secretAttachment))

  // A path outside the canonical OS temp directory is never opened, even with RAW.
  const before = readFileSync(traceFile, 'utf8')
  process.env.DSH_ICODE_BRIDGE_TRACE = outside
  await tools.execute('test_echo', {token: 'OUTSIDE_SECRET'}, new AbortController().signal)
  assert.equal(existsSync(outside), false, 'trace path outside temp must be ignored')
  assert.equal(readFileSync(traceFile, 'utf8'), before)

  // Error text/reason is redacted too (may echo tool arguments or file bodies).
  const directError = redactTraceEvent({phase: 'execute-result', name: 'test_echo', isError: true,
    error: {message: 'ERROR_SECRET_MESSAGE', code: 'DENIED', reason: 'ERROR_SECRET_REASON'}, content: []})
  assert.equal(directError.error.code, 'DENIED')
  assert.equal(directError.error.message.length, 'ERROR_SECRET_MESSAGE'.length)
  assert.ok(!JSON.stringify(directError).includes('ERROR_SECRET_MESSAGE') && !JSON.stringify(directError).includes('ERROR_SECRET_REASON'))
})

test('W1-R-11: engines.dsh accepts exact pins (or an || list of exact pins) and rejects semver operators/ranges', () => {
  assert.deepEqual(supportedDshVersions, ['0.4.0-rc.2'])
  assert.equal(testedVersion, '0.4.0-rc.2')
  assert.deepEqual([...parseSupportedDshVersions('0.4.0-rc.2')], ['0.4.0-rc.2'])
  assert.deepEqual([...parseSupportedDshVersions(' 0.4.0-rc.2 || 0.5.0 ') ], ['0.4.0-rc.2', '0.5.0'])
  assert.deepEqual([...parseSupportedDshVersions('0.4.0-rc.2 || 0.4.0-rc.2')], ['0.4.0-rc.2'])
  for (const invalid of ['^0.4.0-rc.2', '>=0.4.0', '<=0.4.0-rc.2', '~0.4.0-rc.2', '=0.4.0-rc.2', '*', 'x', '0.4.x',
    '0.4.0 - 0.4.1', '0.4.0-rc.2 || ^0.5.0', '0.4.0-rc.2 >=0.5.0', 'v0.4.0', '  ', '', null, undefined, 42]) {
    assert.throws(() => parseSupportedDshVersions(invalid), /engines\.dsh.*精确 DSH 版本/, String(invalid))
  }
  assert.ok(!supportedDshVersions.some(version => version.includes('^')))
})

test('W2-R-01/P2-16: default-closed tools panel explains admin opt-in through complete zh/en dictionaries instead of un-grantable checkboxes', () => {
  const views = readFileSync(new URL('../src/views.js', import.meta.url), 'utf8')
  const client = readFileSync(new URL('../src/client.js', import.meta.url), 'utf8')
  const boot = readFileSync(new URL('../src/boot.js', import.meta.url), 'utf8')
  const i18n = globalThis.__DSH_ICODE_I18N__
  assert.match(views, /tr\('k1506'\)/)
  assert.match(i18n.translate('zh', 'k1506'), /当前没有已授权的 DSH 工具：默认关闭，不能在此面板自助开启/)
  assert.match(i18n.translate('zh', 'k1506'), /tools\.yml \/ DSH 配置补丁中设置 tools\.allow 显式列出工具名/)
  assert.match(i18n.translate('en', 'k1506'), /No DSH tools are currently authorized/)
  assert.doesNotMatch(i18n.translate('en', 'k1506'), /[\u3400-\u9fff]/)
  // t48: /tools reports effective allow/deny/source; Desktop inner document mirrors current titlebar height.
  assert.match(views, /tr\('k1501'\)/)
  assert.match(views, /data\.bridge\.source/)
  assert.match(views, /tr\('k1503'\)/)
  assert.match(boot, /const syncTitlebar = \(\) =>/)
  assert.match(boot, /doc\.style\.setProperty\('--dsh-windows-titlebar-height', height\)/)
  assert.ok(!client.includes("aria-label':'Agent backend'"), 'mixed English aria-label must not remain')
  assert.match(client, /'aria-label':tr\('k0123'\)/)
  assert.match(boot, /panel\.title = tr\('k0079'\)/)
  assert.equal(i18n.translate('en', 'k0123'), 'Agent backend switcher')
  assert.equal(i18n.translate('zh', 'k0123'), 'Agent 后端切换')
  assert.equal(i18n.translate('en', 'k0079'), 'iCode backend view')
  assert.equal(i18n.translate('zh', 'k0079'), 'iCode 后端视图')
})
