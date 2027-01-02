// Auxiliary tests for the CI harness itself. They do not launch DSH or iCode
// and never recursively invoke `--suite offline`.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {gzipSync} from 'node:zlib'
import {
  ROOT, UsageError, checkJsRelativeImports, checkJsSyntax, checkManifest,
  checkPythonSyntax, checkRepoHygiene, extractWorkflowRunBlocks, findPython,
  inspectTarGz, listFiles, nodePolicy, parseArgs, parseTestSummary, satisfies,
  verifyPackageArtifacts, verifyZipArchive,
} from '../../scripts/ci/verify.mjs'

const temp = (t, label = 'dsh-icode-ci-') => {
  const dir = mkdtempSync(join(tmpdir(), label))
  t.after(() => rmSync(dir, {recursive: true, force: true, maxRetries: 4, retryDelay: 100}))
  return dir
}

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

function tarHeader(name, data, type = 48) {
  const header = Buffer.alloc(512)
  header.write(name, 0, 100, 'latin1')
  header.write('0000644\0', 100, 8, 'latin1')
  header.write('0000000\0', 108, 8, 'latin1')
  header.write('0000000\0', 116, 8, 'latin1')
  header.write(data.length.toString(8).padStart(11, '0') + '\0', 124, 12, 'latin1')
  header.write('00000000000\0', 136, 12, 'latin1')
  header.fill(32, 148, 156)
  header[156] = type // 48 = '0' regular file
  header.write('ustar\0', 257, 6, 'latin1')
  header.write('00', 263, 2, 'latin1')
  let sum = 0
  for (const byte of header) sum += byte
  header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'latin1')
  const padded = Buffer.alloc(Math.ceil(data.length / 512) * 512)
  data.copy(padded)
  return Buffer.concat([header, padded])
}

function makeTarGz(entries) {
  return gzipSync(Buffer.concat([...entries.map(([name, data]) => tarHeader(name, Buffer.from(data))), Buffer.alloc(1024)]))
}

test('parseArgs enforces the documented interface and diagnostics', () => {
  assert.deepEqual(parseArgs(['--suite', 'offline']), {
    suite: 'offline', requireSupportedNode: false, injectFailures: [], help: false,
  })
  assert.equal(parseArgs(['--suite=full', '--require-supported-node']).suite, 'full')
  assert.equal(parseArgs(['--suite=full', '--require-supported-node']).requireSupportedNode, true)
  assert.deepEqual(parseArgs(['--suite', 'offline', '--inject-failure=node-policy']).injectFailures, ['node-policy'])
  assert.equal(parseArgs(['--help']).help, true)
  assert.equal(parseArgs(['--suite', 'full', '--inject-failure', 'entry-browser']).injectFailures[0], 'entry-browser')
  for (const invalid of [[], ['--suite'], ['--suite', 'staging'], ['--suite', 'offline', '--bogus'],
    ['--suite', 'offline', '--suite', 'offline'], ['--suite', 'offline', '--inject-failure=nope'],
    ['--suite', 'offline', '--inject-failure=entry-browser'], ['--suite', 'offline', '--inject-failure'],
    ['--require-supported-node']]) {
    assert.throws(() => parseArgs(invalid), UsageError, invalid.join(' '))
  }
})

test('engines.node policy respects caret lower bounds, alternatives and the CI opt-in', () => {
  const range = '^24.22.3 || >=26.13.1'
  for (const version of ['24.22.3', '24.24.0', '26.13.1', '27.0.0']) assert.equal(satisfies(version, range), true, version)
  for (const version of ['24.12.0', '24.22.2', '25.0.0', '26.13.0', '26.12.99']) assert.equal(satisfies(version, range), false, version)
  assert.equal(satisfies('1.2.9', '^1.2.3'), true)
  assert.equal(satisfies('2.0.0', '^1.2.3'), false)
  assert.equal(satisfies('24.12.9', '~24.12.0'), true)
  assert.equal(satisfies('24.13.0', '~24.12.0'), false)
  assert.throws(() => satisfies('24.12.0', '>=next'), /Unsupported engines\.node/)
  const local = nodePolicy('24.12.0', range)
  assert.equal(local.status, 'WARN')
  assert.match(local.detail, /unsupported runtime, warning only/)
  assert.equal(nodePolicy('24.12.0', range, true).status, 'FAIL')
  assert.equal(nodePolicy('24.22.3', range).status, 'PASS')
  assert.equal(nodePolicy('26.13.1', range, true).status, 'PASS')
})

test('manifest check accepts this repository and rejects a drifted lock version', t => {
  const checked = checkManifest(ROOT)
  assert.equal(checked.pkg.name, 'dsh-icode')
  assert.match(checked.detail, /lock\/exports\/icon\/locale \(2 JSON files\)\/bundle patch consistent/)
  const dir = temp(t)
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  const currentVersion = pkg.version
  pkg.version = '9.9.9'
  writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg, null, 2))
  writeFileSync(join(dir, 'package-lock.json'), readFileSync(join(ROOT, 'package-lock.json')))
  assert.throws(() => checkManifest(dir), new RegExp(`package-lock\\.json version ${currentVersion.replaceAll('.', '\\.')} differs from package 9\\.9\\.9`))
  // Rejects stray lockfile dependencies when package.json is zero-dep.
  const driftDir = temp(t)
  const cleanPkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  const badLock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8'))
  badLock.packages[''].dependencies = {ws: '8.23.4'}
  writeFileSync(join(driftDir, 'package.json'), JSON.stringify(cleanPkg, null, 2))
  writeFileSync(join(driftDir, 'package-lock.json'), JSON.stringify(badLock, null, 2))
  assert.throws(() => checkManifest(driftDir), /package-lock\.json root dependencies differ from package\.json/)
})

test('static source discovery includes CI files and ignores generated/dependency trees', () => {
  const js = listFiles(ROOT, ['.js', '.mjs', '.cjs'])
  for (const file of ['scripts/ci/verify.mjs', 'tests/ci/verify.test.js', 'src/client.js', 'tests/fixtures/echo/index.js']) {
    assert.ok(js.includes(file), file)
  }
  assert.ok(!js.some(file => /^(node_modules|dist|\.local|\.git|\.github|\.agent-teams)\//.test(file)))
  const py = listFiles(ROOT, ['.py'])
  for (const file of ['backend/main.py', 'scripts/package.py', 'tests/fixtures/tui.py']) assert.ok(py.includes(file), file)
  assert.ok(!py.some(file => file.includes('__pycache__')))
  assert.deepEqual([...js].sort(), js, 'discovery order must be deterministic')
})

test('static JS check reports file-scoped syntax failures', t => {
  const dir = temp(t)
  mkdirSync(join(dir, 'src'), {recursive: true})
  mkdirSync(join(dir, 'scripts', 'ci'), {recursive: true})
  writeFileSync(join(dir, 'src', 'client.js'), 'export const ok = true\n')
  writeFileSync(join(dir, 'scripts', 'ci', 'verify.mjs'), 'export const ok = true\n')
  const clean = checkJsSyntax(dir)
  assert.match(clean.detail, /node --check --input-type=module passed for 2 JS files/)
  writeFileSync(join(dir, 'src', 'broken-import.js'), 'import "./does-not-exist.js"\n')
  assert.throws(() => checkJsRelativeImports(dir), /unresolved relative import "\.\/does-not-exist\.js" in src\/broken-import\.js/)
  rmSync(join(dir, 'src', 'broken-import.js'))
  writeFileSync(join(dir, 'src', 'broken.js'), 'export const broken = (\n')
  assert.throws(() => checkJsSyntax(dir), /syntax check failed for src\/broken\.js/)
})

test('static Python check enforces SyntaxWarning as error', t => {
  const dir = temp(t)
  mkdirSync(join(dir, 'scripts'), {recursive: true})
  mkdirSync(join(dir, 'backend'), {recursive: true})
  writeFileSync(join(dir, 'scripts', 'package.py'), 'print("ok")\n')
  writeFileSync(join(dir, 'backend', 'main.py'), 'x = "\\d+"\n')
  assert.throws(() => checkPythonSyntax(dir, findPython()), /invalid escape sequence|SyntaxWarning/)
})

test('static repo hygiene validates this repository and rejects LF .cmd, broken doc links, workflow injection and secrets', t => {
  const ok = checkRepoHygiene(ROOT, findPython())
  assert.match(ok.detail, /JSON valid.*CRLF \.cmd valid.*secret-free/)

  const makeMiniRepo = () => {
    const dir = temp(t, 'dsh-icode-hygiene-')
    mkdirSync(join(dir, '.github', 'workflows'), {recursive: true})
    mkdirSync(join(dir, 'src'), {recursive: true})
    writeFileSync(join(dir, 'package.json'), readFileSync(join(ROOT, 'package.json')))
    writeFileSync(join(dir, 'package-lock.json'), readFileSync(join(ROOT, 'package-lock.json')))
    writeFileSync(join(dir, 'start.cmd'), '@echo off\r\necho ok\r\n')
    writeFileSync(join(dir, 'start-desktop.cmd'), '@echo off\r\necho ok\r\n')
    writeFileSync(join(dir, 'README.md'), '# ok\nSee [src](src/index.js)\n')
    writeFileSync(join(dir, 'cordis.patch.yml'), '- insert:\n    - id: dsh-icode\n      name: dsh-icode\n      disabled: !!js "!ctx.get(\'profileContext\')"\n')
    writeFileSync(join(dir, 'src', 'index.js'), 'export const ok = 1\n')
    writeFileSync(join(dir, '.github', 'workflows', 'ci.yml'), [
      'name: CI',
      'on: push',
      'permissions:',
      '  contents: read',
      'jobs:',
      '  test:',
      '    runs-on: ubuntu-latest',
      '    timeout-minutes: 10',
      '    steps:',
      '      - uses: actions/checkout@v7',
      '        with:',
      '          persist-credentials: false',
      '      - run: echo ok',
      '',
    ].join('\n'))
    return dir
  }

  const good = makeMiniRepo()
  assert.match(checkRepoHygiene(good, findPython()).detail, /secret-free/)

  const badCmd = makeMiniRepo()
  writeFileSync(join(badCmd, 'start.cmd'), '@echo off\necho lf-only\n')
  assert.throws(() => checkRepoHygiene(badCmd, findPython()), /start\.cmd must use CRLF/)

  const badLink = makeMiniRepo()
  writeFileSync(join(badLink, 'README.md'), '# ok\nSee [missing](docs/nope.md)\n')
  assert.throws(() => checkRepoHygiene(badLink, findPython()), /broken Markdown link in README\.md: docs\/nope\.md/)

  const badWorkflow = makeMiniRepo()
  writeFileSync(join(badWorkflow, '.github', 'workflows', 'ci.yml'), [
    'name: CI',
    'on: workflow_dispatch',
    'permissions:',
    '  contents: read',
    'jobs:',
    '  test:',
    '    runs-on: ubuntu-latest',
    '    timeout-minutes: 10',
    '    steps:',
    '      - uses: actions/checkout@v7',
    '        with:',
    '          persist-credentials: false',
    '      - run: |',
    '          echo ${{ inputs.tag }}',
    '',
  ].join('\n'))
  assert.throws(() => checkRepoHygiene(badWorkflow, findPython()), /interpolates untrusted GitHub expression/)

  const badSecret = makeMiniRepo()
  writeFileSync(join(badSecret, 'src', 'index.js'), 'const t = "gh' + 'p_' + 'A'.repeat(36) + '"\n')
  assert.throws(() => checkRepoHygiene(badSecret, findPython()), /potential secret credential matched in src\/index\.js/)
})

test('verifyZipArchive validates real ZIP CRC and rejects corrupt or escaping ZIPs', t => {
  const dir = temp(t, 'dsh-icode-zip-')
  const py = findPython()
  const makeZip = (outPath, entries) => {
    const code = [
      'import json, sys, zipfile',
      'out, items = sys.argv[1], json.loads(sys.argv[2])',
      'with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED) as zf:',
      '    for name, body in items:',
      '        zf.writestr(name, body.encode("utf-8"))',
    ].join('\n')
    const res = spawnSync(py.command, ['-I', '-B', '-X', 'utf8', '-c', code, outPath, JSON.stringify(entries)], {encoding: 'utf8'})
    assert.equal(res.status, 0, res.stderr)
  }
  const goodZip = join(dir, 'good.zip')
  const prefix = 'dsh-icode-1.2.3'
  makeZip(goodZip, [
    [`${prefix}/package.json`, '{}'],
    [`${prefix}/package-lock.json`, '{}'],
    [`${prefix}/src/index.js`, 'export {}\n'],
    [`${prefix}/backend/main.py`, 'print(1)\n'],
    [`${prefix}/start-desktop.cmd`, '@echo off\r\n'],
  ])
  assert.equal(verifyZipArchive(goodZip, prefix, py), 5)

  const escapeZip = join(dir, 'escape.zip')
  makeZip(escapeZip, [[`${prefix}/../evil.txt`, 'bad']])
  assert.throws(() => verifyZipArchive(escapeZip, prefix, py), /unsafe ZIP member/)
})

test('ci.yml adheres to Node 24 actions, PR-only cancellation, least privilege and native gating', () => {
  const yml = readFileSync(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8')
  assert.match(yml, /^permissions:\s*\r?\n\s+contents:\s*read/m)
  assert.match(yml, /cancel-in-progress:\s*\$\{\{\s*github\.event_name == 'pull_request'\s*\}\}/)
  assert.match(yml, /native-windows:[\s\S]*?needs:\s*\[offline\]/)
  const checkouts = yml.match(/uses:\s*actions\/checkout@v7/g) || []
  const noPersist = yml.match(/persist-credentials:\s*false/g) || []
  assert.equal(checkouts.length, 2)
  assert.equal(noPersist.length, 2)
  assert.doesNotMatch(yml, /actions\/(?:checkout|setup-node)@v4|actions\/setup-python@v5/)
  for (const block of extractWorkflowRunBlocks(yml)) {
    assert.doesNotMatch(block, /\$\{\{\s*(?:inputs\.|github\.ref_name|github\.event\.)/)
  }
})

test('node test summary parser reports counts and refuses absent summaries', () => {
  const sample = [
    '✔ alpha (1ms)', '✔ beta (2ms)', 'ℹ tests 2', 'ℹ suites 0', 'ℹ pass 2',
    'ℹ fail 0', 'ℹ cancelled 0', 'ℹ skipped 0', 'ℹ todo 0',
  ].join('\n')
  assert.deepEqual(parseTestSummary(sample), {tests: 2, pass: 2, fail: 0, skipped: 0, todo: 0})
  assert.deepEqual(parseTestSummary('✖ alpha\nℹ tests 3\nℹ pass 1\nℹ fail 2\nℹ skipped 1'), {tests: 3, pass: 1, fail: 2, skipped: 1, todo: undefined})
  assert.equal(parseTestSummary('no reporter footer'), null)
})

test('package artifact checker validates the tgz and SHA-256 bindings and rejects tampering', t => {
  const dir = temp(t)
  const dist = join(dir, 'dist')
  mkdirSync(dist)
  const manifest = {name: 'dsh-icode', version: '1.2.3'}
  const required = [
    'package.json', 'src/index.js', 'src/client.js', 'backend/main.py',
    'tests/fixtures/echo/package.json', 'tests/run-web.js', 'docs/DETAIL.md', 'docs/COVERAGE.md',
    'start.cmd', 'start-desktop.cmd', 'scripts/ci/verify.mjs', 'tests/ci/verify.test.js',
  ]
  const tgz = makeTarGz(required.map(name => ['package/' + name, 'fixture ' + name]))
  const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('fixture zip payload')])
  const base = 'dsh-icode-1.2.3'
  for (const [path, bytes] of [[join(dist, base + '.tgz'), tgz], [join(dist, base + '.zip'), zip]]) writeFileSync(path, bytes)
  const sums = sha256(zip) + '  ' + base + '.zip\n' + sha256(tgz) + '  ' + base + '.tgz\n'
  const sumsPath = join(dist, base + '.sha256')
  writeFileSync(sumsPath, sums)
  const good = verifyPackageArtifacts(dir, manifest)
  assert.match(good.detail, /12 tgz members safe and required; ZIP header, 2\/2 SHA-256 digests/)

  // Any bundled node_modules entry must be rejected in zero-dep v2.
  const withBundledDep = makeTarGz([...required, 'node_modules/ws/package.json'].map(name => ['package/' + name, 'fixture ' + name]))
  writeFileSync(join(dist, base + '.tgz'), withBundledDep)
  writeFileSync(sumsPath, sha256(zip) + '  ' + base + '.zip\n' + sha256(withBundledDep) + '  ' + base + '.tgz\n')
  assert.throws(() => verifyPackageArtifacts(dir, manifest), /unexpected bundled dependency/)
  writeFileSync(join(dist, base + '.tgz'), tgz)
  writeFileSync(sumsPath, sums)

  writeFileSync(join(dist, base + '.zip'), Buffer.concat([zip, Buffer.from('tampered')]))
  assert.throws(() => verifyPackageArtifacts(dir, manifest), /sha256 mismatch for .*\.zip/)
  writeFileSync(join(dist, base + '.zip'), zip)
  writeFileSync(sumsPath, sums.replace(sha256(zip), '0'.repeat(64)))
  assert.throws(() => verifyPackageArtifacts(dir, manifest), /sha256 mismatch for .*\.zip/)
  writeFileSync(sumsPath, sums)
  const escaping = makeTarGz([['package/../escape', 'bad']])
  writeFileSync(join(dist, base + '.tgz'), escaping)
  writeFileSync(sumsPath, sha256(zip) + '  ' + base + '.zip\n' + sha256(escaping) + '  ' + base + '.tgz\n')
  assert.throws(() => verifyPackageArtifacts(dir, manifest), /unsafe or unexpected archive member/)
  writeFileSync(join(dist, base + '.tgz'), tgz)
  const corruptStream = makeTarGz(required.map(name => ['package/' + name, 'fixture ' + name]))
  corruptStream[corruptStream.length - 8] ^= 255 // gzip CRC/ISIZE no longer matches the payload
  writeFileSync(join(dist, base + '.tgz'), corruptStream)
  writeFileSync(sumsPath, sha256(zip) + '  ' + base + '.zip\n' + sha256(corruptStream) + '  ' + base + '.tgz\n')
  assert.throws(() => verifyPackageArtifacts(dir, manifest), /incorrect data check|invalid|unexpected end/i)
})

test('tar reader checks header checksums and regular-file-only members', () => {
  const valid = makeTarGz([['package/a.txt', 'ok']])
  assert.deepEqual(inspectTarGz(valid), ['package/a.txt'])
  const truncated = Buffer.from(valid)
  truncated[truncated.length - 1] ^= 255
  assert.throws(() => inspectTarGz(truncated))
  const badChecksum = Buffer.from(tarHeader('package/a.txt', Buffer.from('ok')))
  badChecksum[0] ^= 1 // name changed without updating the header checksum
  assert.throws(() => inspectTarGz(gzipSync(Buffer.concat([badChecksum, Buffer.alloc(1024)]))), /bad tar header checksum/)
  const nonRegular = tarHeader('package/a.txt', Buffer.from('ok'), 53) // '5' directory
  assert.throws(() => inspectTarGz(gzipSync(Buffer.concat([nonRegular, Buffer.alloc(1024)]))), /not a regular file/)
})

test('CLI help succeeds and invalid invocations exit non-zero without running checks', () => {
  const verify = join(ROOT, 'scripts', 'ci', 'verify.mjs')
  const run = args => spawnSync(process.execPath, [verify, ...args], {cwd: ROOT, encoding: 'utf8', windowsHide: true, timeout: 20000})
  const help = run(['--help'])
  assert.equal(help.status, 0, help.stderr)
  assert.match(help.stdout, /--suite offline/)
  assert.match(help.stdout, /--suite full/)
  assert.match(help.stdout, /--inject-failure=<checkId>/)
  for (const args of [['--bogus'], ['--suite', 'staging'], [], ['--suite', 'offline', '--inject-failure=entry-browser']]) {
    const failed = run(args)
    assert.equal(failed.status, 2, args.join(' '))
    assert.match(failed.stderr, /^verify: /)
    assert.match(failed.stderr, /Usage:/)
  }
})
