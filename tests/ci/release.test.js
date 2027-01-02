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
  buildMarketIndex, compareSemver, formatGithubOutputs, formatReleaseNotes, parseBool,
  parseCliArgs, parseSha256Manifest, parseTag, resolveReleaseConfig, validateMarketIndex,
  verifyReleaseArtifacts,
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
  writeFileSync(join(dir, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"/>')
  writeFileSync(join(dir, 'src/index.js'), 'export {}\n')
  writeFileSync(join(dir, 'src/client.js'), 'export {}\n')
  writeFileSync(join(dir, 'locale/en.json'), '{"meta":{"title":"iCode backend switcher","description":"English description"}}\n')
  writeFileSync(join(dir, 'locale/zh.json'), '{"meta":{"title":"iCode 后端切换","description":"中文简介"}}\n')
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

test('parseTag and compareSemver follow SemVer 2.0.0 rules', () => {
  assert.deepEqual(parseTag('v0.3.2'), {tag: 'v0.3.2', version: '0.3.2', isPrereleaseTag: false})
  assert.deepEqual(parseTag('v0.3.2-rc.1'), {tag: 'v0.3.2-rc.1', version: '0.3.2-rc.1', isPrereleaseTag: true})
  for (const bad of ['', '0.3.2', 'v0.3', 'v0.3.2+build', 'v0.3.2;echo', 'v0.3.2\nfoo', 'release-0.3.2']) {
    assert.throws(() => parseTag(bad), /Invalid release tag/, JSON.stringify(bad))
  }
  const ordered = ['0.3.1', '0.3.2-alpha.1', '0.3.2-alpha.2', '0.3.2-beta.1', '0.3.2-rc.1', '0.3.2-rc.10', '0.3.2', '0.4.0']
  assert.deepEqual([...ordered].reverse().sort(compareSemver), ordered)
})

test('resolveReleaseConfig enforces tag-manifest match, market default and npm opt-in rules', t => {
  const {dir} = makeFixtureRepo(t, '0.3.2')
  const tagPush = resolveReleaseConfig({root: dir, event: 'push', refName: 'v0.3.2', inputDraft: true})
  assert.deepEqual(tagPush, {
    tag: 'v0.3.2',
    version: '0.3.2',
    prerelease: false,
    draft: false,
    publish_market: true,
    publish_npm: false,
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
  // Draft releases must never publish publicly to market index or npm.
  const manualDraft = resolveReleaseConfig({
    root: dir, event: 'workflow_dispatch', inputDraft: 'true', inputPrerelease: 'true',
    inputPublishMarket: 'true', inputPublishNpm: 'true',
  })
  assert.equal(manualDraft.tag, 'v0.3.2')
  assert.equal(manualDraft.draft, true)
  assert.equal(manualDraft.prerelease, true)
  assert.equal(manualDraft.publish_market, false)
  assert.equal(manualDraft.publish_npm, false)
  assert.equal(manualDraft.npm_tag, 'next')

  const manualNpm = resolveReleaseConfig({
    root: dir, event: 'workflow_dispatch', inputPublishMarket: 'false', inputPublishNpm: 'true',
  })
  assert.equal(manualNpm.publish_market, false)
  assert.equal(manualNpm.publish_npm, true)

  assert.throws(
    () => resolveReleaseConfig({root: dir, event: 'workflow_dispatch', inputTag: 'v9.9.9'}),
    /does not match package\.json version 0\.3\.2/,
  )

  const pre = makeFixtureRepo(t, '0.3.2-rc.1')
  const prePush = resolveReleaseConfig({root: pre.dir, event: 'push', refName: 'v0.3.2-rc.1'})
  assert.equal(prePush.prerelease, true)
  assert.equal(prePush.npm_tag, 'next')

  const priv = makeFixtureRepo(t, '0.3.2', {privatePkg: true})
  assert.equal(resolveReleaseConfig({root: priv.dir, event: 'push', refName: 'v0.3.2'}).publish_market, true)
  assert.throws(
    () => resolveReleaseConfig({root: priv.dir, event: 'workflow_dispatch', inputPublishNpm: 'true'}),
    /Cannot publish to npm while package\.json has "private": true/,
  )
})

test('buildMarketIndex and validateMarketIndex produce a valid DSH format-1 index', t => {
  const {dir} = makeFixtureRepo(t, '0.3.2')
  const index = buildMarketIndex({
    root: dir,
    repoUrl: 'https://github.com/ShawnShuoZhang/dsh-icode',
    entries: [
      {version: '0.3.1', commit: 'a'.repeat(40), publishTimestamp: 1798870000, dshEngine: '0.4.0-rc.2'},
      {version: '0.3.2', commit: 'b'.repeat(40), publishTimestamp: 1798875000, dshEngine: '0.4.0-rc.2'},
    ],
  })
  assert.equal(index.format, 1)
  assert.equal(index.plugins.length, 1)
  const [plugin] = index.plugins
  assert.equal(plugin.name, 'dsh-icode')
  assert.equal(plugin.title.en, 'iCode backend switcher')
  assert.equal(plugin.title.zh, 'iCode 后端切换')
  assert.match(plugin.icon, /^data:image\/svg\+xml;base64,/)
  assert.equal(plugin.repository.url, 'https://github.com/ShawnShuoZhang/dsh-icode')
  assert.deepEqual(plugin.versions.map(v => v.version), ['0.3.2', '0.3.1'])
  assert.deepEqual(plugin.versions[0].source, {
    type: 'git',
    url: 'https://github.com/ShawnShuoZhang/dsh-icode.git',
    commit: 'b'.repeat(40),
  })
  assert.deepEqual(plugin.versions[0].engines, {dsh: '0.4.0-rc.2'})

  // Validation must accept both HTTPS and git+ index URLs and reject invalid commits/format.
  validateMarketIndex(index, 'git+https://github.com/ShawnShuoZhang/dsh-icode.git?ref=market')
  const badCommit = structuredClone(index)
  badCommit.plugins[0].versions[0].source.commit = 'v0.3.2'
  assert.throws(() => validateMarketIndex(badCommit), /40-hex commit SHA/)
  const badLang = structuredClone(index)
  badLang.title = {'zh-Hans': 'bad'}
  assert.throws(() => validateMarketIndex(badLang), /lowercase language id/)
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

test('verifyReleaseArtifacts and formatReleaseNotes validate digests and report honest verification status', t => {
  const {dir, zip, tgz, base} = makeFixtureRepo(t, '0.3.2')
  const verified = verifyReleaseArtifacts({root: dir, tag: 'v0.3.2'})
  assert.equal(verified.assets.zip.sha256, sha256(zip))
  assert.equal(verified.assets.tgz.sha256, sha256(tgz))
  assert.deepEqual(parseSha256Manifest(`${sha256(zip)}  ${base}.zip\n${sha256(tgz)}  ${base}.tgz\n`, '0.3.2').size, 2)

  const marketNotes = formatReleaseNotes({
    root: dir,
    tag: 'v0.3.2',
    sha: 'abcdef1234567890',
    nativeStatus: 'skipped',
    marketStatus: 'published',
    marketIndexUrl: 'https://raw.githubusercontent.com/ShawnShuoZhang/dsh-icode/market/index.json',
    marketGitUrl: 'git+https://github.com/ShawnShuoZhang/dsh-icode.git?ref=market',
    npmStatus: 'skipped',
    runUrl: 'https://github.com/ShawnShuoZhang/dsh-icode/actions/runs/123',
    changesText: '- feat: example change (`abcdef1`)',
  })
  assert.match(marketNotes, /## dsh-icode v0\.3\.2/)
  assert.match(marketNotes, new RegExp(sha256(zip)))
  assert.match(marketNotes, new RegExp(sha256(tgz)))
  assert.match(marketNotes, /raw\.githubusercontent\.com\/ShawnShuoZhang\/dsh-icode\/market\/index\.json/)
  assert.match(marketNotes, /DSH Plugin Market Index\*\*: \*\*Updated\*\*/)
  assert.match(marketNotes, /npm registry\*\*: \*\*Skipped\*\*/)
  assert.match(marketNotes, /Windows native acceptance\*\*: \*\*Not run\*\*/)
  assert.match(marketNotes, /commit `abcdef123456`/)
  assert.match(marketNotes, /feat: example change/)

  const nativeNpmNotes = formatReleaseNotes({
    root: dir, tag: 'v0.3.2', nativeStatus: 'passed', marketStatus: 'skipped', npmStatus: 'published', npmTag: 'latest',
  })
  assert.match(nativeNpmNotes, /Windows native acceptance.*: \*\*PASS\*\*/)
  assert.match(nativeNpmNotes, /DSH Plugin Market Index\*\*: \*\*Skipped\*\*/)
  assert.match(nativeNpmNotes, /npm registry\*\*: \*\*Published\*\*/)

  writeFileSync(join(dir, 'dist', `${base}.zip`), Buffer.concat([zip, Buffer.from('corrupt')]))
  assert.throws(() => verifyReleaseArtifacts({root: dir, tag: 'v0.3.2'}), /sha256 mismatch/)
  assert.throws(() => formatReleaseNotes({root: dir, tag: 'v0.3.2'}), /sha256 mismatch/)
})

test('CLI resolves current repository version and generates validated market index.json', t => {
  const dir = temp(t)
  const outFile = join(dir, 'github_output.txt')
  const indexOut = join(dir, 'index.json')
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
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
  assert.match(written, /^publish_market=true$/m)
  assert.match(written, /^publish_npm=false$/m)
  assert.match(written, /^draft=false$/m)

  const marketRes = spawnSync(
    process.execPath,
    [script, 'market-index', '--current-tag', `v${pkg.version}`, '--out', indexOut],
    {cwd: ROOT, encoding: 'utf8', windowsHide: true, timeout: 15000},
  )
  assert.equal(marketRes.status, 0, marketRes.stderr)
  const parsedIndex = JSON.parse(readFileSync(indexOut, 'utf8'))
  validateMarketIndex(parsedIndex)
  assert.equal(parsedIndex.plugins[0].versions[0].version, pkg.version)

  const bad = spawnSync(
    process.execPath,
    [script, 'resolve', '--event', 'push', '--ref-name', 'v0.0.1'],
    {cwd: ROOT, encoding: 'utf8', windowsHide: true, timeout: 15000},
  )
  assert.equal(bad.status, 1)
  assert.match(bad.stderr, /does not match package\.json version/)
})

test('release.yml workflow adheres to triggers, least privilege, market/npm publish safety and injection hygiene', () => {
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
  assert.match(yml, /node scripts\/ci\/release\.mjs market-index/)
  assert.match(yml, /HEAD:refs\/heads\/market/)
  assert.match(yml, /tgz_path="\.\/dist\/\$\{TGZ_NAME\}"/, 'npm publish requires ./ prefix so npm-package-arg does not parse dist/... as a github spec')
  assert.match(yml, /npm publish "\$tgz_path".*--tag "\$NPM_TAG" --provenance/)
  // Ensure untrusted expressions are passed via env:, never interpolated directly inside run: blocks.
  const runBlocks = [...yml.matchAll(/^\s+run:\s*\|?\s*\n?([\s\S]*?)(?=\n\s{6}- |\n\s{2}[a-z_-]+:|\n*$)/gm)]
  for (const [, block] of runBlocks) {
    assert.doesNotMatch(block, /\$\{\{\s*(inputs\.|github\.ref_name)/, 'avoid direct expression interpolation inside run:')
  }
})
