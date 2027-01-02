// Unit and contract tests for the release helper and .github/workflows/release.yml.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {gzipSync} from 'node:zlib'
import {ROOT, UsageError} from '../../scripts/ci/verify.mjs'
import {
  formatGithubOutputs, formatReleaseNotes, parseBool, parseCliArgs,
  parseSha256Manifest, parseTag, resolveReleaseConfig, verifyReleaseArtifacts,
} from '../../scripts/ci/release.mjs'

const temp = (t, label = 'dsh-icode-release-') => {
  const dir = mkdtempSync(join(tmpdir(), label))
  t.after(() => rmSync(dir, {recursive: true, force: true, maxRetries: 4, retryDelay: 100}))
  return dir
}

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

function tarHeader(name, data) {
  const header = Buffer.alloc(512)
  header.write(name, 0, 100, 'latin1')
  header.write('0000644\0', 100, 8, 'latin1')
  header.write('0000000\0', 108, 8, 'latin1')
  header.write('0000000\0', 116, 8, 'latin1')
  header.write(data.length.toString(8).padStart(11, '0') + '\0', 124, 12, 'latin1')
  header.write('00000000000\0', 136, 12, 'latin1')
  header.fill(32, 148, 156)
  header[156] = 48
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

function makeFixtureRepo(t, version = '0.3.2', {privatePkg = false} = {}) {
  const dir = temp(t)
  for (const rel of ['src', 'locale', 'backend', 'dist', 'scripts/ci', 'tests/ci', 'tests/fixtures/echo', 'docs']) {
    mkdirSync(join(dir, rel), {recursive: true})
  }
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  pkg.version = version
  if (privatePkg) pkg.private = true
  else delete pkg.private
  const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8'))
  lock.version = version
  lock.packages[''].version = version
  writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg, null, 2))
  writeFileSync(join(dir, 'package-lock.json'), JSON.stringify(lock, null, 2))
  writeFileSync(join(dir, 'cordis.patch.yml'), readFileSync(join(ROOT, 'cordis.patch.yml')))
  writeFileSync(join(dir, 'icon.svg'), '<svg/>')
  writeFileSync(join(dir, 'src/index.js'), 'export {}\n')
  writeFileSync(join(dir, 'src/client.js'), 'export {}\n')
  writeFileSync(join(dir, 'locale/en.json'), '{"meta":{"title":"en"}}\n')
  writeFileSync(join(dir, 'locale/zh.json'), '{"meta":{"title":"zh"}}\n')
  const required = [
    'package.json', 'src/index.js', 'src/client.js', 'backend/main.py', 'node_modules/ws/package.json',
    'tests/fixtures/echo/package.json', 'tests/run-web.js', 'docs/DETAIL.md', 'docs/COVERAGE.md',
    'start.cmd', 'start-desktop.cmd', 'scripts/ci/verify.mjs', 'tests/ci/verify.test.js',
  ]
  const tgz = makeTarGz(required.map(name => ['package/' + name, 'fixture ' + name]))
  const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('fixture zip payload ' + version)])
  const base = `dsh-icode-${version}`
  writeFileSync(join(dir, 'dist', base + '.tgz'), tgz)
  writeFileSync(join(dir, 'dist', base + '.zip'), zip)
  const sums = `${sha256(zip)}  ${base}.zip\n${sha256(tgz)}  ${base}.tgz\n`
  writeFileSync(join(dir, 'dist', base + '.sha256'), sums)
  return {dir, base, zip, tgz, sums}
}

test('parseTag accepts strict v-prefixed semver tags and rejects malformed values', () => {
  assert.deepEqual(parseTag('v0.3.2'), {tag: 'v0.3.2', version: '0.3.2', isPrereleaseTag: false})
  assert.deepEqual(parseTag('v0.3.2-rc.1'), {tag: 'v0.3.2-rc.1', version: '0.3.2-rc.1', isPrereleaseTag: true})
  for (const bad of ['', '0.3.2', 'v0.3', 'v0.3.2+build', 'v0.3.2;echo', 'v0.3.2\nfoo', 'release-0.3.2']) {
    assert.throws(() => parseTag(bad), /Invalid release tag/, JSON.stringify(bad))
  }
})

test('resolveReleaseConfig enforces tag-manifest match, npm publish rules and trigger semantics', t => {
  const {dir} = makeFixtureRepo(t, '0.3.2')
  const tagPush = resolveReleaseConfig({root: dir, event: 'push', refName: 'v0.3.2', inputDraft: true})
  assert.deepEqual(tagPush, {
    tag: 'v0.3.2',
    version: '0.3.2',
    prerelease: false,
    draft: false,
    publish_npm: true,
    npm_tag: 'latest',
    zip_name: 'dsh-icode-0.3.2.zip',
    tgz_name: 'dsh-icode-0.3.2.tgz',
    sha256_name: 'dsh-icode-0.3.2.sha256',
    dsh_engine: '0.4.0-rc.2',
    node_engine: '^24.22.3 || >=26.13.1',
  })
  assert.throws(
    () => resolveReleaseConfig({root: dir, event: 'push', refName: 'v0.3.1'}),
    /Tag v0\.3\.1 \(version 0\.3\.1\) does not match package\.json version 0\.3\.2/,
  )
  // Draft releases must never publish publicly to npm.
  const manualDraft = resolveReleaseConfig({
    root: dir, event: 'workflow_dispatch', inputDraft: 'true', inputPrerelease: 'true', inputPublishNpm: 'true',
  })
  assert.equal(manualDraft.tag, 'v0.3.2')
  assert.equal(manualDraft.draft, true)
  assert.equal(manualDraft.prerelease, true)
  assert.equal(manualDraft.publish_npm, false)
  assert.equal(manualDraft.npm_tag, 'next')

  const manualNoNpm = resolveReleaseConfig({
    root: dir, event: 'workflow_dispatch', inputPublishNpm: 'false',
  })
  assert.equal(manualNoNpm.publish_npm, false)

  assert.throws(
    () => resolveReleaseConfig({root: dir, event: 'workflow_dispatch', inputTag: 'v9.9.9'}),
    /does not match package\.json version 0\.3\.2/,
  )

  const pre = makeFixtureRepo(t, '0.3.2-rc.1')
  const prePush = resolveReleaseConfig({root: pre.dir, event: 'push', refName: 'v0.3.2-rc.1'})
  assert.equal(prePush.prerelease, true)
  assert.equal(prePush.npm_tag, 'next')
  const preOverride = resolveReleaseConfig({root: pre.dir, event: 'workflow_dispatch', inputPrerelease: 'false'})
  assert.equal(preOverride.prerelease, false)
  assert.equal(preOverride.npm_tag, 'latest')

  const priv = makeFixtureRepo(t, '0.3.2', {privatePkg: true})
  assert.throws(
    () => resolveReleaseConfig({root: priv.dir, event: 'push', refName: 'v0.3.2'}),
    /Cannot publish to npm while package\.json has "private": true/,
  )
  assert.equal(
    resolveReleaseConfig({root: priv.dir, event: 'workflow_dispatch', inputPublishNpm: 'false'}).publish_npm,
    false,
  )
})

test('formatGithubOutputs rejects line breaks and parseBool/parseCliArgs enforce options', () => {
  assert.equal(formatGithubOutputs({tag: 'v0.3.2', draft: false}), 'tag=v0.3.2\ndraft=false\n')
  assert.throws(() => formatGithubOutputs({tag: 'v0.3.2\ninjected=1'}), /must not contain line breaks/)
  assert.equal(parseBool('true', 'draft'), true)
  assert.equal(parseBool('false', 'draft'), false)
  assert.throws(() => parseBool('yes', 'draft'), UsageError)
  assert.throws(() => parseCliArgs(['bogus']), UsageError)
  assert.throws(() => parseCliArgs(['resolve', '--nope', '1']), UsageError)
  assert.throws(() => parseCliArgs(['notes', '--tag']), UsageError)
  assert.equal(parseCliArgs(['--help']).help, true)
})

test('verifyReleaseArtifacts and formatReleaseNotes validate digests and report honest verification & npm status', t => {
  const {dir, zip, tgz, base} = makeFixtureRepo(t, '0.3.2')
  const verified = verifyReleaseArtifacts({root: dir, tag: 'v0.3.2'})
  assert.equal(verified.assets.zip.sha256, sha256(zip))
  assert.equal(verified.assets.tgz.sha256, sha256(tgz))
  assert.deepEqual(parseSha256Manifest(`${sha256(zip)}  ${base}.zip\n${sha256(tgz)}  ${base}.tgz\n`, '0.3.2').size, 2)

  const publishedNotes = formatReleaseNotes({
    root: dir,
    tag: 'v0.3.2',
    sha: 'abcdef1234567890',
    nativeStatus: 'skipped',
    npmStatus: 'published',
    npmTag: 'latest',
    runUrl: 'https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/123',
    changesText: '- feat: example change (`abcdef1`)',
  })
  assert.match(publishedNotes, /## dsh-icode v0\.3\.2/)
  assert.match(publishedNotes, new RegExp(sha256(zip)))
  assert.match(publishedNotes, new RegExp(sha256(tgz)))
  assert.match(publishedNotes, /https:\/\/www\.npmjs\.com\/package\/dsh-icode\/v\/0\.3\.2/)
  assert.match(publishedNotes, /npm registry\*\*: \*\*Published\*\*/)
  assert.match(publishedNotes, /Windows native acceptance\*\*: \*\*Not run\*\*/)
  assert.match(publishedNotes, /commit `abcdef123456`/)
  assert.match(publishedNotes, /feat: example change/)

  const nativeSkippedNpm = formatReleaseNotes({root: dir, tag: 'v0.3.2', nativeStatus: 'passed', npmStatus: 'skipped'})
  assert.match(nativeSkippedNpm, /Windows native acceptance.*: \*\*PASS\*\*/)
  assert.match(nativeSkippedNpm, /npm registry\*\*: \*\*Skipped\*\*/)

  writeFileSync(join(dir, 'dist', `${base}.zip`), Buffer.concat([zip, Buffer.from('corrupt')]))
  assert.throws(() => verifyReleaseArtifacts({root: dir, tag: 'v0.3.2'}), /sha256 mismatch/)
  assert.throws(() => formatReleaseNotes({root: dir, tag: 'v0.3.2'}), /sha256 mismatch/)
})

test('CLI resolves current repository version and writes GITHUB_OUTPUT file', t => {
  const dir = temp(t)
  const outFile = join(dir, 'github_output.txt')
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  assert.notEqual(pkg.private, true, 'package.json must be publishable to npm')
  assert.equal(pkg.publishConfig?.access, 'public')
  const script = join(ROOT, 'scripts', 'ci', 'release.mjs')
  const res = spawnSync(
    process.execPath,
    [script, 'resolve', '--event', 'push', '--ref-name', `v${pkg.version}`, '--output', outFile],
    {cwd: ROOT, encoding: 'utf8', windowsHide: true, timeout: 15000},
  )
  assert.equal(res.status, 0, res.stderr)
  const written = readFileSync(outFile, 'utf8')
  assert.match(written, new RegExp(`^tag=v${pkg.version.replaceAll('.', '\\.')}$`, 'm'))
  assert.match(written, new RegExp(`^version=${pkg.version.replaceAll('.', '\\.')}$`, 'm'))
  assert.match(written, /^publish_npm=true$/m)
  assert.match(written, /^draft=false$/m)

  const bad = spawnSync(
    process.execPath,
    [script, 'resolve', '--event', 'push', '--ref-name', 'v0.0.1'],
    {cwd: ROOT, encoding: 'utf8', windowsHide: true, timeout: 15000},
  )
  assert.equal(bad.status, 1)
  assert.match(bad.stderr, /does not match package\.json version/)
})

test('release.yml workflow adheres to triggers, least privilege, npm publish safety and injection hygiene', () => {
  const yml = readFileSync(join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8')
  assert.match(yml, /^\s+tags:\s*\n\s+-\s+'v\*'/m)
  assert.match(yml, /^\s+workflow_dispatch:/m)
  assert.match(yml, /^permissions:\s*\n\s+contents:\s*read/m)
  assert.match(yml, /id-token:\s*write/)
  assert.match(yml, /cancel-in-progress:\s*false/)
  const checkouts = yml.match(/uses:\s*actions\/checkout@v4/g) || []
  const noPersist = yml.match(/persist-credentials:\s*false/g) || []
  assert.ok(checkouts.length >= 4, 'expected checkouts in prepare, offline, native-windows, publish')
  assert.equal(noPersist.length, checkouts.length, 'every checkout must set persist-credentials: false')
  assert.match(yml, /needs\.native-windows\.result == 'skipped' && !\(github\.event_name == 'workflow_dispatch' && inputs\.native == true\)/)
  assert.match(yml, /node scripts\/ci\/verify\.mjs --suite offline --require-supported-node/)
  assert.match(yml, /node scripts\/ci\/verify\.mjs --suite full --require-supported-node/)
  assert.match(yml, /tgz_path="\.\/dist\/\$\{TGZ_NAME\}"/, 'npm publish requires ./ prefix so npm-package-arg does not parse dist/... as a github spec')
  assert.match(yml, /npm publish "\$tgz_path".*--tag "\$NPM_TAG" --provenance/)
  // Ensure untrusted expressions are passed via env:, never interpolated directly inside run: blocks.
  const runBlocks = [...yml.matchAll(/^\s+run:\s*\|?\s*\n?([\s\S]*?)(?=\n\s{6}- |\n\s{2}[a-z_-]+:|\n*$)/gm)]
  for (const [, block] of runBlocks) {
    assert.doesNotMatch(block, /\$\{\{\s*(inputs\.|github\.ref_name)/, 'avoid direct expression interpolation inside run:')
  }
})
