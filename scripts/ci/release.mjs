#!/usr/bin/env node
// Release validation, artifact verification, slim runtime tree preparation,
// DSH plugin market index generation, and release-notes generator used by
// .github/workflows/release.yml (and safe to invoke locally for dry runs).
// Uses only Node built-ins plus scripts/ci/verify.mjs.
import {spawnSync} from 'node:child_process'
import {
  appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync,
  readFileSync, realpathSync, statSync, writeFileSync,
} from 'node:fs'
import {dirname, join, relative, resolve, sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync} from 'node:zlib'
import {
  ROOT, UsageError, checkIndexAssets, checkJsRelativeImports, checkManifest,
  listFiles, verifyPackageArtifacts,
} from './verify.mjs'

const TAG_RE = /^v(\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?)$/
const EXACT_SEMVER_RE = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*)?(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?$/
const COMMIT_RE = /^[0-9a-f]{40}$/
const LANGUAGE_ID_RE = /^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/
const PACKAGE_NAME_RE = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/
const DATA_ICON_RE = /^data:(?:image\/svg\+xml|image\/png|image\/jpeg|image\/webp);base64,([A-Za-z0-9+/]*={0,2})$/
const BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/
const MAX_INLINE_ICON_BYTES = 32 * 1024
const MAX_PUBLISH_TIMESTAMP = 1e11
const MAX_SLIM_DIST_BYTES = 2 * 1024 * 1024
const MAX_SLIM_GZIP_BYTES = 512 * 1024

const SLIM_SINGLE_FILES = [
  'cordis.patch.yml',
  'icon.svg',
  'README.md',
  'docs/DETAIL.md',
  'docs/DETAIL.en.md',
  'scripts/dsh.js',
  'scripts/runtime.js',
  'scripts/desktop.js',
  'scripts/start.js',
]
const SLIM_RUNTIME_SCRIPTS = ['start', 'install:web', 'remove:web', 'start:desktop', 'install:desktop', 'remove:desktop']

const USAGE = `dsh-icode release helper

Usage:
  node scripts/ci/release.mjs resolve [options]
  node scripts/ci/release.mjs verify-artifacts [--tag <vX.Y.Z>]
  node scripts/ci/release.mjs prepare-slim-dist --out-dir <dir> [--output <path>]
  node scripts/ci/release.mjs prev-tag [--tag <vX.Y.Z>]
  node scripts/ci/release.mjs market-index [options]
  node scripts/ci/release.mjs notes [options]

Subcommands:
  resolve           Validate tag/manifest/lockfile consistency and emit
                    release metadata (optionally writing to --output).
  verify-artifacts  Validate manifest and dist/dsh-icode-<version>.{zip,tgz,sha256}
                    integrity, ZIP CRC, and SHA-256 bindings.
  prepare-slim-dist Populate <dir> with only the runtime files needed by DSH
                    (excludes tests, docs/compat, screenshots/GIFs; verifies
                    ESM import closure and <=512 KiB tar.gz budget).
  prev-tag          Resolve the highest preceding SemVer v* tag merged into HEAD.
  market-index      Build and validate DSH format-1 plugin market index.json
                    from dist branch slim commits + repository v* release tags.
  notes             Verify dist/ artifacts and generate Markdown release notes.

Options (resolve):
  --event <push|workflow_dispatch|local>  Trigger event (default: GITHUB_EVENT_NAME or local)
  --ref-name <name>                       Git ref name (default: GITHUB_REF_NAME)
  --tag <vX.Y.Z>                          Explicit tag override (workflow_dispatch/local)
  --draft <true|false>                    Create draft release (default: false)
  --prerelease <auto|true|false>          Prerelease mode (default: auto)
  --publish-market <true|false>           Update DSH dist + market branches (default: true; forced false on draft)
  --publish-npm <true|false>              Publish verified tarball to npm (default: false; forced false on draft)
  --output <path>                         Append key=value lines (e.g. $GITHUB_OUTPUT)

Options (prepare-slim-dist):
  --out-dir <dir>                         Target directory to populate with runtime-only files

Options (market-index):
  --repo-url <https://github.com/o/r>     Canonical HTTPS repository URL (without trailing .git)
  --index-url <url>                       Published index.json URL used for validation
  --dist-repo <dir>                       Optional git checkout of the slim dist branch to prefer slim SHAs
  --current-tag <vX.Y.Z>                  Include/update current release tag
  --current-sha <40-hex-sha>              Commit SHA for --current-tag (prefer slim dist commit SHA)
  --current-timestamp <unix-seconds>      Publish timestamp for --current-tag
  --out <path>                            Write index.json to file instead of stdout

Options (notes):
  --tag <vX.Y.Z>                          Release tag (defaults to v<package.json version>)
  --sha <commit>                          Verified source commit SHA
  --slim-sha <commit>                     Optional slim dist-branch commit SHA for fast CLI install command
  --native-status <passed|skipped>        Whether Windows native acceptance passed in this run
  --market-status <published|skipped>     Whether DSH plugin market index.json is updated in this run
  --market-index-url <url>                HTTPS URL of index.json
  --market-git-url <url>                  Git URL of index.json
  --npm-status <published|skipped>        Whether the package tarball was published to npm
  --npm-tag <latest|next|...>             npm dist-tag used when published (default: latest)
  --run-url <url>                         Workflow run URL
  --changes-file <path>                   Optional Markdown changelog section to append
  --out <path>                            Write notes to file instead of stdout

Exit codes: 0 success; 1 validation/artifact failure; 2 usage error.`

export function parseTag(tag) {
  const value = String(tag ?? '').trim()
  const match = TAG_RE.exec(value)
  if (!match) {
    throw new Error(`Invalid release tag "${value}": expected v<major>.<minor>.<patch> (with optional prerelease suffix)`)
  }
  const version = match[1]
  return {tag: value, version, isPrereleaseTag: version.includes('-')}
}

export function parseBool(value, name) {
  if (typeof value === 'boolean') return value
  const normalized = String(value ?? '').trim().toLowerCase()
  if (normalized === 'true') return true
  if (normalized === 'false') return false
  throw new UsageError(`--${name} must be true or false (got "${value}")`)
}

/** SemVer 2.0.0 precedence comparator (<0 if a<b, 0 if equal, >0 if a>b). */
export function compareSemver(a, b) {
  const split = v => {
    const clean = String(v).split('+', 1)[0]
    const dash = clean.indexOf('-')
    const core = (dash >= 0 ? clean.slice(0, dash) : clean).split('.').map(Number)
    const pre = dash >= 0 ? clean.slice(dash + 1).split('.') : []
    return {core, pre}
  }
  const left = split(a)
  const right = split(b)
  for (let i = 0; i < 3; i++) {
    if (left.core[i] !== right.core[i]) return left.core[i] < right.core[i] ? -1 : 1
  }
  if (!left.pre.length && !right.pre.length) return 0
  if (!left.pre.length) return 1
  if (!right.pre.length) return -1
  const len = Math.max(left.pre.length, right.pre.length)
  for (let i = 0; i < len; i++) {
    if (i >= left.pre.length) return -1
    if (i >= right.pre.length) return 1
    const x = left.pre[i]
    const y = right.pre[i]
    if (x === y) continue
    const xNum = /^\d+$/.test(x)
    const yNum = /^\d+$/.test(y)
    if (xNum && yNum) return Number(x) < Number(y) ? -1 : 1
    if (xNum !== yNum) return xNum ? -1 : 1
    return x < y ? -1 : 1
  }
  return 0
}

export function resolveReleaseConfig({
  root = ROOT,
  event = 'local',
  refName = '',
  inputTag = '',
  inputDraft = false,
  inputPrerelease = 'auto',
  inputPublishMarket = true,
  inputPublishNpm = false,
} = {}) {
  const {pkg} = checkManifest(root)
  const trigger = String(event || 'local').trim()
  const ref = String(refName || '').trim()
  const explicitTag = String(inputTag || '').trim()

  let rawTag
  if (trigger === 'push') {
    if (!ref) throw new Error('Tag push event requires --ref-name / GITHUB_REF_NAME')
    if (explicitTag && explicitTag !== ref) {
      throw new Error(`Conflicting tag input "${explicitTag}" for pushed ref "${ref}"`)
    }
    rawTag = ref
  } else if (trigger === 'workflow_dispatch' || trigger === 'local') {
    rawTag = explicitTag || `v${pkg.version}`
  } else {
    throw new UsageError(`Unsupported release event "${trigger}"`)
  }

  const parsed = parseTag(rawTag)
  if (parsed.version !== pkg.version) {
    throw new Error(`Tag ${parsed.tag} (version ${parsed.version}) does not match package.json version ${pkg.version}`)
  }

  const preInput = String(inputPrerelease ?? 'auto').trim().toLowerCase()
  let prerelease
  if (preInput === 'auto' || preInput === '') prerelease = parsed.isPrereleaseTag
  else if (preInput === 'true') prerelease = true
  else if (preInput === 'false') prerelease = false
  else throw new UsageError(`--prerelease must be auto, true, or false (got "${inputPrerelease}")`)

  const draft = trigger === 'push' ? false : parseBool(inputDraft, 'draft')
  // On automatic tag pushes, prereleases (e.g. v0.4.0-rc.1) do not update the
  // stable DSH Discover market index by default so stable users are not
  // prompted to install RCs. Manual workflow_dispatch can still opt in.
  const requestedMarket = trigger === 'push' ? !prerelease : parseBool(inputPublishMarket, 'publish-market')
  const requestedNpm = trigger === 'push' ? false : parseBool(inputPublishNpm, 'publish-npm')
  const publishMarket = draft ? false : requestedMarket
  const publishNpm = draft ? false : requestedNpm
  if (publishNpm && pkg.private === true) {
    throw new Error('Cannot publish to npm while package.json has "private": true')
  }
  const npmTag = prerelease ? 'next' : 'latest'
  const base = `dsh-icode-${pkg.version}`
  return {
    tag: parsed.tag,
    version: pkg.version,
    prerelease,
    draft,
    publish_market: publishMarket,
    publish_npm: publishNpm,
    npm_tag: npmTag,
    zip_name: `${base}.zip`,
    tgz_name: `${base}.tgz`,
    sha256_name: `${base}.sha256`,
    dsh_engine: String(pkg.engines?.dsh || ''),
    node_engine: String(pkg.engines?.node || ''),
  }
}

export function formatGithubOutputs(record) {
  const lines = []
  for (const [key, raw] of Object.entries(record)) {
    const value = String(raw ?? '')
    if (!/^[A-Za-z0-9_]+$/.test(key)) throw new Error(`Invalid output key "${key}"`)
    if (/[\r\n]/.test(value)) throw new Error(`Output "${key}" must not contain line breaks`)
    lines.push(`${key}=${value}`)
  }
  return lines.join('\n') + '\n'
}

export function parseSha256Manifest(text, version) {
  const base = `dsh-icode-${version}`
  const digests = new Map()
  for (const line of String(text || '').split(/\r?\n/).filter(Boolean)) {
    const match = /^([0-9a-f]{64})  (dsh-icode-[^/\\]+\.(?:tgz|zip))$/.exec(line)
    if (!match || digests.has(match[2])) throw new Error(`Invalid or duplicate sha256 manifest line: ${line}`)
    digests.set(match[2], match[1])
  }
  for (const ext of ['.zip', '.tgz']) {
    const file = base + ext
    if (!digests.has(file)) throw new Error(`Missing ${file} entry in sha256 manifest`)
  }
  return digests
}

function formatBytes(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MiB (${bytes} B)`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB (${bytes} B)`
  return `${bytes} B`
}

export function verifyReleaseArtifacts({root = ROOT, tag = '', verifyZip = false} = {}) {
  const {pkg} = checkManifest(root)
  const targetTag = String(tag || '').trim() || `v${pkg.version}`
  const parsed = parseTag(targetTag)
  if (parsed.version !== pkg.version) {
    throw new Error(`Tag ${parsed.tag} (version ${parsed.version}) does not match package.json version ${pkg.version}`)
  }
  const verified = verifyPackageArtifacts(root, pkg, {verifyZip})
  const base = `dsh-icode-${pkg.version}`
  const dist = join(root, 'dist')
  const shaPath = join(dist, `${base}.sha256`)
  const digests = parseSha256Manifest(readFileSync(shaPath, 'utf8'), pkg.version)
  return {
    pkg,
    tag: parsed.tag,
    detail: verified.detail,
    digests,
    assets: {
      zip: {name: `${base}.zip`, path: join(dist, `${base}.zip`), size: statSync(join(dist, `${base}.zip`)).size, sha256: digests.get(`${base}.zip`)},
      tgz: {name: `${base}.tgz`, path: join(dist, `${base}.tgz`), size: statSync(join(dist, `${base}.tgz`)).size, sha256: digests.get(`${base}.tgz`)},
      sha256: {name: `${base}.sha256`, path: shaPath, size: statSync(shaPath).size},
    },
  }
}

function estimateTarGzBytes(baseDir, relFiles) {
  const chunks = []
  for (const rel of relFiles) {
    const data = readFileSync(join(baseDir, rel))
    const header = Buffer.alloc(512)
    const name = rel.slice(0, 100)
    header.write(name, 0, 100, 'utf8')
    header.write('0000644\0', 100, 8, 'ascii')
    header.write('0000000\0', 108, 8, 'ascii')
    header.write('0000000\0', 116, 8, 'ascii')
    header.write(data.length.toString(8).padStart(11, '0') + '\0', 124, 12, 'ascii')
    header.write('00000000000\0', 136, 12, 'ascii')
    header.fill(32, 148, 156)
    header[156] = 48
    header.write('ustar\0', 257, 6, 'ascii')
    header.write('00', 263, 2, 'ascii')
    let sum = 0
    for (const byte of header) sum += byte
    header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii')
    const padLen = Math.ceil(data.length / 512) * 512
    const padded = Buffer.alloc(padLen)
    data.copy(padded)
    chunks.push(header, padded)
  }
  chunks.push(Buffer.alloc(1024))
  return gzipSync(Buffer.concat(chunks), {level: 9}).length
}

// ---------------------------------------------------------------------------
// Slim runtime distribution tree (for fast Git installs via DSH plugin-market).
// Excludes tests/, docs/compat/, and large PNG/GIF screenshots so GitHub
// codeload tarball shrinks from ~6.3 MiB to ~370 KiB (~17x smaller).
// ---------------------------------------------------------------------------
function walkRegularFiles(baseDir, relPrefix) {
  const found = []
  const visit = dir => {
    for (const entry of readdirSync(dir, {withFileTypes: true})) {
      if (entry.isSymbolicLink() || entry.name === '__pycache__' || entry.name.startsWith('.')) continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) visit(full)
      else if (entry.isFile() && !entry.name.endsWith('.pyc') && !entry.name.endsWith('.log')) {
        found.push(join(relPrefix, relative(baseDir, full)).split(sep).join('/'))
      }
    }
  }
  visit(baseDir)
  return found.sort()
}

export function prepareSlimDist({root = ROOT, outDir} = {}) {
  if (!outDir || !String(outDir).trim()) throw new UsageError('--out-dir is required')
  const {pkg} = checkManifest(root)
  const target = resolve(outDir)
  mkdirSync(target, {recursive: true})

  const relFiles = new Set()
  for (const rel of SLIM_SINGLE_FILES) {
    if (!existsSync(join(root, rel))) throw new Error(`Missing required slim runtime file: ${rel}`)
    relFiles.add(rel)
  }
  for (const rel of walkRegularFiles(join(root, 'src'), 'src')) relFiles.add(rel)
  for (const rel of walkRegularFiles(join(root, 'backend'), 'backend')) {
    if (rel.endsWith('.py')) relFiles.add(rel)
  }
  for (const name of readdirSync(join(root, 'locale')).sort()) {
    if (name.endsWith('.json')) relFiles.add(`locale/${name}`)
  }

  let totalBytes = 0
  const copied = []
  for (const rel of [...relFiles].sort()) {
    if (/\.(?:png|gif|jpe?g|webp)$/i.test(rel)) {
      throw new Error(`Slim runtime tree must not include binary image asset: ${rel}`)
    }
    const srcPath = join(root, rel)
    const dstPath = join(target, rel)
    mkdirSync(dirname(dstPath), {recursive: true})
    copyFileSync(srcPath, dstPath)
    totalBytes += statSync(dstPath).size
    copied.push(rel)
  }

  const slimScripts = {}
  for (const key of SLIM_RUNTIME_SCRIPTS) {
    if (pkg.scripts?.[key]) slimScripts[key] = pkg.scripts[key]
  }
  const slimPkg = {
    name: pkg.name,
    version: pkg.version,
    description: pkg.description,
    ...(pkg.keywords ? {keywords: pkg.keywords} : {}),
    ...(pkg.homepage ? {homepage: pkg.homepage} : {}),
    ...(pkg.bugs ? {bugs: pkg.bugs} : {}),
    ...(pkg.repository ? {repository: pkg.repository} : {}),
    ...(pkg.publishConfig ? {publishConfig: pkg.publishConfig} : {}),
    type: pkg.type,
    exports: pkg.exports,
    dsh: pkg.dsh,
    scripts: slimScripts,
    engines: pkg.engines,
    files: [
      'src',
      'backend/*.py',
      'scripts/*.js',
      'locale/*.json',
      'docs/DETAIL.md',
      'docs/DETAIL.en.md',
      'icon.svg',
      'cordis.patch.yml',
      'README.md',
    ],
    ...(pkg.dependencies && Object.keys(pkg.dependencies).length ? {dependencies: pkg.dependencies} : {}),
  }
  const pkgBytes = Buffer.from(JSON.stringify(slimPkg, null, 2) + '\n', 'utf8')
  writeFileSync(join(target, 'package.json'), pkgBytes)
  totalBytes += pkgBytes.length
  copied.push('package.json')

  // Self-verify critical runtime targets inside the slim output tree.
  for (const must of [
    'package.json', 'cordis.patch.yml', 'icon.svg', 'README.md',
    'src/index.js', 'src/client.js', 'src/terminal.js', 'src/worker.js',
    'scripts/dsh.js', 'backend/main.py', 'locale/en.json', 'locale/zh.json',
    'docs/DETAIL.md', 'docs/DETAIL.en.md',
  ]) {
    if (!existsSync(join(target, must))) throw new Error(`Slim runtime tree missing required file: ${must}`)
  }
  for (const localeFile of ['locale/en.json', 'locale/zh.json']) {
    const meta = JSON.parse(readFileSync(join(target, localeFile), 'utf8')).meta
    if (meta?.detail && !existsSync(join(target, meta.detail))) {
      throw new Error(`Slim runtime tree missing locale detail file ${meta.detail} referenced by ${localeFile}`)
    }
  }
  // Verify every package export, relative JS import, and index.js asset resolves
  // inside the slim output tree so dist commits can never drop a runtime file.
  for (const [key, expTarget] of Object.entries(slimPkg.exports || {})) {
    const clean = String(expTarget).replace(/^\.\//, '')
    if (clean.includes('*')) {
      const dir = join(target, dirname(clean))
      if (!existsSync(dir) || !readdirSync(dir).some(f => f.endsWith('.json'))) {
        throw new Error(`Slim runtime tree missing export ${key} (${expTarget})`)
      }
    } else if (!existsSync(join(target, clean))) {
      throw new Error(`Slim runtime tree missing export ${key} (${expTarget})`)
    }
  }
  const slimJsFiles = listFiles(target, ['.js', '.mjs', '.cjs'])
  checkJsRelativeImports(target, slimJsFiles)
  if (readFileSync(join(target, 'src', 'index.js'), 'utf8').includes('const styles')) {
    checkIndexAssets(target)
  }
  if (totalBytes > MAX_SLIM_DIST_BYTES) {
    throw new Error(`Slim runtime tree too large (${totalBytes} B > ${MAX_SLIM_DIST_BYTES} B limit)`)
  }
  const sortedFiles = copied.sort()
  const gzipBytes = estimateTarGzBytes(target, sortedFiles)
  if (gzipBytes > MAX_SLIM_GZIP_BYTES) {
    throw new Error(`Slim runtime tar.gz too large (${gzipBytes} B > ${MAX_SLIM_GZIP_BYTES} B limit)`)
  }
  return {files: sortedFiles, fileCount: sortedFiles.length, totalBytes, gzipBytes, version: pkg.version}
}

// ---------------------------------------------------------------------------
// DSH official format-1 Plugin Market Index generator & validator.
// Rules mirror @deepseek-ai/dsh-plugin-market-index (format: 1) so DSH's
// built-in plugin-market / Discover tab accepts the generated index.json and
// performs native Git-commit update detection + one-click upgrades.
// ---------------------------------------------------------------------------
function assertLocalizedText(value, path) {
  if (typeof value === 'string') {
    if (!value.trim()) throw new Error(`${path} must be a non-empty string`)
    return
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${path} must be a string or localized object`)
  }
  for (const [lang, text] of Object.entries(value)) {
    if (!LANGUAGE_ID_RE.test(lang)) throw new Error(`${path}.${lang} must be a lowercase language id`)
    if (typeof text !== 'string' || !text.trim()) throw new Error(`${path}.${lang} must be non-empty`)
  }
  if (!Object.hasOwn(value, 'en')) throw new Error(`${path} must contain en`)
}

export function validateMarketIndex(index, indexUrl = 'https://raw.githubusercontent.com/ShawnShuoZhang/dsh-icode/market/index.json') {
  const base = new URL(indexUrl)
  if (!['https:', 'http:'].includes(base.protocol) && !base.protocol.startsWith('git+')) {
    throw new Error(`Invalid index URL protocol: ${indexUrl}`)
  }
  if (!index || typeof index !== 'object' || Array.isArray(index)) throw new Error('$ must be an object')
  if (index.format !== 1) throw new Error('$.format must be 1')
  assertLocalizedText(index.title, '$.title')
  if (index.description !== undefined) assertLocalizedText(index.description, '$.description')
  if (!Array.isArray(index.plugins)) throw new Error('$.plugins must be an array')
  const seenPlugins = new Set()
  for (let i = 0; i < index.plugins.length; i++) {
    const p = index.plugins[i]
    const path = `$.plugins[${i}]`
    if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error(`${path} must be an object`)
    if (typeof p.name !== 'string' || p.name.length > 214 || !PACKAGE_NAME_RE.test(p.name)) {
      throw new Error(`${path}.name must be a valid npm package name`)
    }
    if (seenPlugins.has(p.name)) throw new Error(`${path}.name duplicates ${p.name}`)
    seenPlugins.add(p.name)
    if (p.title !== undefined) assertLocalizedText(p.title, `${path}.title`)
    if (p.description !== undefined) assertLocalizedText(p.description, `${path}.description`)
    if (p.icon !== undefined) {
      if (typeof p.icon !== 'string' || !p.icon.trim()) throw new Error(`${path}.icon must be non-empty`)
      if (p.icon.startsWith('data:')) {
        const match = DATA_ICON_RE.exec(p.icon)
        if (!match || !match[1] || !BASE64_RE.test(match[1])) throw new Error(`${path}.icon must be a valid base64 data image URL`)
        const payload = match[1]
        const bytes = payload.length / 4 * 3 - (payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0)
        if (bytes > MAX_INLINE_ICON_BYTES) throw new Error(`${path}.icon exceeds ${MAX_INLINE_ICON_BYTES} bytes`)
      } else {
        const resolved = new URL(p.icon, base)
        if (resolved.protocol !== 'https:') throw new Error(`${path}.icon must resolve to https:`)
      }
    }
    if (p.homepage !== undefined) {
      const hp = new URL(p.homepage)
      if (!['https:', 'http:'].includes(hp.protocol)) throw new Error(`${path}.homepage must be http(s)`)
    }
    if (p.repository !== undefined) {
      if (!p.repository || typeof p.repository !== 'object' || Array.isArray(p.repository)) {
        throw new Error(`${path}.repository must be an object`)
      }
      const repo = new URL(p.repository.url)
      if (!['https:', 'http:'].includes(repo.protocol) || repo.username || repo.password || repo.href.includes('?') || repo.href.includes('#')) {
        throw new Error(`${path}.repository.url must be a clean http(s) URL`)
      }
    }
    if (!Array.isArray(p.versions) || p.versions.length === 0) throw new Error(`${path}.versions must be a non-empty array`)
    const seenVersions = new Set()
    for (let j = 0; j < p.versions.length; j++) {
      const v = p.versions[j]
      const vPath = `${path}.versions[${j}]`
      if (typeof v.version !== 'string' || !EXACT_SEMVER_RE.test(v.version)) throw new Error(`${vPath}.version must be an exact SemVer`)
      if (seenVersions.has(v.version)) throw new Error(`${vPath}.version duplicates ${v.version}`)
      seenVersions.add(v.version)
      if (!Number.isInteger(v.publishTimestamp) || v.publishTimestamp < 0 || v.publishTimestamp >= MAX_PUBLISH_TIMESTAMP) {
        throw new Error(`${vPath}.publishTimestamp must be an integer Unix seconds timestamp`)
      }
      if (!v.source || typeof v.source !== 'object') throw new Error(`${vPath}.source must be an object`)
      if (v.source.type === 'git') {
        if (typeof v.source.commit !== 'string' || !COMMIT_RE.test(v.source.commit)) {
          throw new Error(`${vPath}.source.commit must be a lowercase 40-hex commit SHA`)
        }
        const git = new URL(v.source.url)
        if (git.protocol !== 'https:' || git.href !== v.source.url || git.username || git.password ||
            git.href.includes('?') || git.href.includes('#') || !/^(?:\/[^/]+){2,}$/.test(git.pathname) ||
            /\.(?:tgz|tar\.gz)$/i.test(git.pathname)) {
          throw new Error(`${vPath}.source.url must be a canonical https Git repository URL`)
        }
      } else if (v.source.type === 'npm') {
        if (v.source.registry !== undefined) {
          const reg = new URL(v.source.registry)
          if (!['https:', 'http:'].includes(reg.protocol) || reg.href.includes('?') || reg.href.includes('#')) {
            throw new Error(`${vPath}.source.registry must be a clean http(s) URL`)
          }
        }
      } else {
        throw new Error(`${vPath}.source.type must be "git" or "npm"`)
      }
      if (v.engines?.dsh !== undefined) {
        if (typeof v.engines.dsh !== 'string' || !v.engines.dsh.trim() || v.engines.dsh.startsWith('workspace:')) {
          throw new Error(`${vPath}.engines.dsh must be a valid SemVer range`)
        }
      }
    }
  }
  return index
}

function normalizeRepoBaseUrl(raw) {
  const cleaned = String(raw || '').trim().replace(/^git\+/, '').replace(/\.git$/i, '').replace(/\/+$/, '')
  const parsed = new URL(cleaned)
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error(`Invalid canonical HTTPS repository URL: "${raw}"`)
  }
  return parsed.href
}

/** Find the highest preceding SemVer v* tag merged into HEAD (correct SemVer ordering, unlike git's default v:refname). */
export function findPreviousTag({root = ROOT, currentTag = ''} = {}) {
  const current = currentTag ? parseTag(currentTag) : null
  const tagList = spawnSync('git', ['tag', '--list', 'v*', '--merged', 'HEAD'], {cwd: root, encoding: 'utf8', windowsHide: true})
  if (tagList.error || tagList.status !== 0) {
    throw new Error(`Failed to list merged git tags: ${tagList.stderr || tagList.error?.message || tagList.status}`)
  }
  const candidates = []
  for (const raw of tagList.stdout.split(/\r?\n/).map(line => line.trim()).filter(Boolean)) {
    let parsed
    try { parsed = parseTag(raw) } catch { continue }
    if (current) {
      if (parsed.tag === current.tag) continue
      if (compareSemver(parsed.version, current.version) >= 0) continue
    }
    candidates.push(parsed)
  }
  if (!candidates.length) return ''
  // For a stable release, prefer comparing against the previous stable release
  // when one exists; otherwise fall back to the highest preceding tag.
  const pool = current && !current.isPrereleaseTag && candidates.some(c => !c.isPrereleaseTag)
    ? candidates.filter(c => !c.isPrereleaseTag)
    : candidates
  pool.sort((a, b) => compareSemver(b.version, a.version))
  return pool[0].tag
}

export function collectGitVersionEntries(root = ROOT, {includePrerelease = false} = {}) {
  const tagList = spawnSync('git', ['tag', '--list', 'v*'], {cwd: root, encoding: 'utf8', windowsHide: true})
  if (tagList.error || tagList.status !== 0) {
    throw new Error(`Failed to list git tags: ${tagList.stderr || tagList.error?.message || tagList.status}`)
  }
  const entries = []
  for (const tag of tagList.stdout.split(/\r?\n/).map(line => line.trim()).filter(Boolean)) {
    let parsed
    try { parsed = parseTag(tag) } catch { continue }
    if (!includePrerelease && parsed.isPrereleaseTag) continue
    const rev = spawnSync('git', ['rev-list', '-n', '1', '--format=%H %ct', tag], {cwd: root, encoding: 'utf8', windowsHide: true})
    if (rev.error || rev.status !== 0) continue
    const match = /([0-9a-f]{40})\s+(\d+)/.exec(rev.stdout)
    if (!match) continue
    const [, commit, ts] = match
    const show = spawnSync('git', ['show', `${commit}:package.json`], {cwd: root, encoding: 'utf8', windowsHide: true})
    if (show.error || show.status !== 0) continue
    let manifest
    try { manifest = JSON.parse(show.stdout) } catch { continue }
    if (manifest?.name !== 'dsh-icode' || manifest?.version !== parsed.version) continue
    if (!manifest?.dsh?.bundle) continue
    entries.push({
      version: parsed.version,
      commit,
      publishTimestamp: Number(ts),
      dshEngine: typeof manifest.engines?.dsh === 'string' && manifest.engines.dsh.trim() ? manifest.engines.dsh.trim() : undefined,
    })
  }
  return entries
}

/** Collect slim distribution entries from a checkout of the append-only `dist` branch (newest commit per version wins). */
export function collectDistBranchEntries(distRepoDir, {includePrerelease = false} = {}) {
  const log = spawnSync('git', ['log', '--format=%H %ct', 'HEAD'], {cwd: distRepoDir, encoding: 'utf8', windowsHide: true})
  if (log.error || log.status !== 0) {
    throw new Error(`Failed to read dist branch commits: ${log.stderr || log.error?.message || log.status}`)
  }
  const seen = new Set()
  const entries = []
  for (const line of log.stdout.split(/\r?\n/).map(v => v.trim()).filter(Boolean)) {
    const match = /^([0-9a-f]{40})\s+(\d+)$/.exec(line)
    if (!match) continue
    const [, commit, ts] = match
    const show = spawnSync('git', ['show', `${commit}:package.json`], {cwd: distRepoDir, encoding: 'utf8', windowsHide: true})
    if (show.error || show.status !== 0) continue
    let manifest
    try { manifest = JSON.parse(show.stdout) } catch { continue }
    if (manifest?.name !== 'dsh-icode' || typeof manifest?.version !== 'string' || !EXACT_SEMVER_RE.test(manifest.version)) continue
    if (!includePrerelease && manifest.version.includes('-')) continue
    if (!manifest?.dsh?.bundle || seen.has(manifest.version)) continue
    seen.add(manifest.version)
    entries.push({
      version: manifest.version,
      commit,
      publishTimestamp: Number(ts),
      dshEngine: typeof manifest.engines?.dsh === 'string' && manifest.engines.dsh.trim() ? manifest.engines.dsh.trim() : undefined,
    })
  }
  return entries
}

export function buildMarketIndex({
  root = ROOT,
  repoUrl,
  entries,
  indexUrl,
} = {}) {
  const {pkg} = checkManifest(root)
  const baseRepo = normalizeRepoBaseUrl(repoUrl || pkg.repository?.url || 'https://github.com/ShawnShuoZhang/dsh-icode')
  const gitRepoUrl = `${baseRepo}.git`
  const resolvedIndexUrl = indexUrl || `${baseRepo.replace('https://github.com/', 'https://raw.githubusercontent.com/')}/market/index.json`
  const enLocale = JSON.parse(readFileSync(join(root, 'locale', 'en.json'), 'utf8'))
  const zhLocale = JSON.parse(readFileSync(join(root, 'locale', 'zh.json'), 'utf8'))
  const iconSvg = readFileSync(join(root, 'icon.svg'))
  const iconDataUrl = `data:image/svg+xml;base64,${iconSvg.toString('base64')}`

  const byVersion = new Map()
  for (const item of entries || []) {
    byVersion.set(item.version, item)
  }
  const versions = [...byVersion.values()]
    .sort((left, right) => compareSemver(right.version, left.version))
    .map(item => {
      const record = {
        version: item.version,
        publishTimestamp: item.publishTimestamp,
        source: {
          type: 'git',
          url: gitRepoUrl,
          commit: String(item.commit || '').trim().toLowerCase(),
        },
      }
      if (item.dshEngine) record.engines = {dsh: item.dshEngine}
      return record
    })

  const owner = new URL(baseRepo).pathname.split('/').filter(Boolean)[0] || 'ShawnShuoZhang'
  const index = {
    format: 1,
    title: {
      en: 'dsh-icode Plugin Index',
      zh: 'dsh-icode 插件索引',
    },
    description: {
      en: 'Official GitHub release index for dsh-icode (slim ~370 KB runtime packages with native DSH Discover installation and one-click upgrades).',
      zh: 'dsh-icode 官方 GitHub 发布索引（约 370 KB 精简运行包，支持 DSH「发现」快速安装与新版本原生一键更新）。',
    },
    plugins: [
      {
        name: pkg.name,
        title: {
          en: enLocale.meta?.title || pkg.name,
          zh: zhLocale.meta?.title || enLocale.meta?.title || pkg.name,
        },
        description: {
          en: enLocale.meta?.description || pkg.description,
          zh: zhLocale.meta?.description || enLocale.meta?.description || pkg.description,
        },
        icon: iconDataUrl,
        author: owner,
        homepage: pkg.homepage || `${baseRepo}#readme`,
        repository: {url: baseRepo},
        metadata: {
          keywords: Array.isArray(pkg.keywords) && pkg.keywords.length ? [...pkg.keywords] : ['dsh-plugin', 'deepseek-harness', 'icode'],
        },
        versions,
      },
    ],
  }
  return validateMarketIndex(index, resolvedIndexUrl)
}

function readExpectedIcodeVersion(root) {
  const compatPath = join(root, 'backend', 'compat.py')
  if (existsSync(compatPath)) {
    const match = /^EXPECTED_VERSION\s*=\s*"([^"]+)"/m.exec(readFileSync(compatPath, 'utf8'))
    if (match) return match[1]
  }
  return '0.43.0'
}

export function formatReleaseNotes({
  root = ROOT,
  tag = '',
  sha = '',
  slimSha = '',
  slimBytes = 0,
  nativeStatus = 'skipped',
  marketStatus = 'skipped',
  marketIndexUrl = '',
  marketGitUrl = '',
  npmStatus = 'skipped',
  npmTag = 'latest',
  runUrl = '',
  changesText = '',
} = {}) {
  const normalizedNative = String(nativeStatus || 'skipped').trim().toLowerCase()
  if (!['passed', 'skipped'].includes(normalizedNative)) {
    throw new UsageError(`--native-status must be passed or skipped (got "${nativeStatus}")`)
  }
  const normalizedMarket = String(marketStatus || 'skipped').trim().toLowerCase()
  if (!['published', 'skipped'].includes(normalizedMarket)) {
    throw new UsageError(`--market-status must be published or skipped (got "${marketStatus}")`)
  }
  const normalizedNpm = String(npmStatus || 'skipped').trim().toLowerCase()
  if (!['published', 'skipped'].includes(normalizedNpm)) {
    throw new UsageError(`--npm-status must be published or skipped (got "${npmStatus}")`)
  }
  const cleanNpmTag = String(npmTag || 'latest').trim()
  if (!/^[A-Za-z0-9._-]+$/.test(cleanNpmTag)) {
    throw new UsageError(`--npm-tag contains invalid characters: "${npmTag}"`)
  }
  const cleanSlimSha = String(slimSha || '').trim().toLowerCase()
  if (cleanSlimSha && !COMMIT_RE.test(cleanSlimSha)) {
    throw new UsageError(`--slim-sha must be a 40-hex commit SHA (got "${slimSha}")`)
  }
  const parsedSlimBytes = Number(slimBytes || 0)
  const slimSizeLabel = Number.isFinite(parsedSlimBytes) && parsedSlimBytes > 0
    ? `~${Math.round(parsedSlimBytes / 1024)} KB`
    : '~360 KB'
  const icodeVersion = readExpectedIcodeVersion(root)
  const info = verifyReleaseArtifacts({root, tag})
  const {pkg, assets} = info
  const shortSha = sha ? String(sha).trim().slice(0, 12) : ''
  const repoBase = normalizeRepoBaseUrl(pkg.repository?.url || 'https://github.com/ShawnShuoZhang/dsh-icode')
  const npmUrl = `https://www.npmjs.com/package/${pkg.name}/v/${pkg.version}`
  const depSummary = pkg.dependencies && Object.keys(pkg.dependencies).length
    ? 'bundled ' + Object.entries(pkg.dependencies).map(([k, v]) => `\`${k}@${v}\``).join(', ')
    : 'zero runtime npm dependencies'
  const lines = [
    `## dsh-icode ${info.tag}`,
    '',
    '### Support Baseline',
    '',
    '| Item | Baseline |',
    '| --- | --- |',
    `| Plugin | \`${pkg.name}@${pkg.version}\` (${depSummary}) |`,
    `| Platform | Windows x64 (macOS / Linux are not supported) |`,
    `| DSH | \`engines.dsh = ${pkg.engines?.dsh || 'unspecified'}\` (Desktop / Web) |`,
    `| Node | \`${pkg.engines?.node || 'unspecified'}\` |`,
    `| iCode | iCode-TUI \`${icodeVersion}\` (Python 3.14) |`,
    '',
    '### Quick Install & Native DSH Auto-Update (Windows x64)',
    '',
  ]
  if (normalizedMarket === 'published' && (marketIndexUrl || marketGitUrl)) {
    const urls = [marketIndexUrl && `\`${marketIndexUrl}\``, marketGitUrl && `\`${marketGitUrl}\``].filter(Boolean).join(' or ')
    lines.push(
      `- **DSH Plugin Index / Discover (recommended, ${slimSizeLabel} slim runtime package + native update detection)**:`,
      '  1. In DSH Desktop/Web open **Plugins**, enable the experimental **Custom Plugin Index** bundle (once).',
      `  2. Open the **Discover** tab -> **Index sources** and add ${urls}.`,
      `  3. Install \`${pkg.name}\` from **Discover** (if a previous local-folder install exists, quit Desktop, uninstall it and remove any leftover \`node_modules\\dsh-icode\` junction; your iCode sessions are preserved). Future releases automatically show **Update available** in Discover with one-click upgrade.`,
    )
    if (cleanSlimSha) {
      lines.push(
        `- **Fast CLI install (slim ${slimSizeLabel} commit, links with the Discover index above)**:`,
        `  \`dsh plugin --profile desktop add git+${repoBase}.git#${cleanSlimSha}\``,
        '  *(If upgrading from a local-folder install on Windows, quit Desktop and clear any stale `%USERPROFILE%\\.dsh\\profiles\\desktop\\node_modules\\dsh-icode` junction first to avoid `ERR_PNPM_EPERM`.)*',
      )
    }
  }
  if (normalizedNpm === 'published') {
    lines.push(
      `- **npm registry**: [\`${pkg.name}@${pkg.version}\`](${npmUrl}) (dist-tag \`${cleanNpmTag}\`) — install via **Plugins -> Add plugin** -> \`${pkg.name}\`.`,
    )
  }
  lines.push(
    `- **Offline ZIP**: download \`${assets.zip.name}\`, verify its SHA-256 against \`${assets.sha256.name}\`, extract to a separate folder, quit DeepSeek Harness completely, and run \`start-desktop.cmd\` (or \`start.cmd\` for Web).`,
    '',
    '### Release Assets & SHA-256',
    '',
    '| File | Size | SHA-256 |',
    '| --- | --- | --- |',
    `| \`${assets.zip.name}\` | ${formatBytes(assets.zip.size)} | \`${assets.zip.sha256}\` |`,
    `| \`${assets.tgz.name}\` | ${formatBytes(assets.tgz.size)} | \`${assets.tgz.sha256}\` |`,
    `| \`${assets.sha256.name}\` | ${formatBytes(assets.sha256.size)} | Checksum manifest for the ZIP and TGZ archives above |`,
    '',
    '### Verification Summary',
    '',
    '- **Offline matrix** (`ubuntu-latest` / `windows-latest` × Node `24.22.3` / `26.13.1`): **PASS** (`verify.mjs --suite offline --require-supported-node`, including manifest/lockfile check, JS/Python syntax parse, core & CI unit tests, and two reproducible package builds).',
  )
  if (normalizedNative === 'passed') {
    lines.push('- **Windows native acceptance** (`verify.mjs --suite full --require-supported-node`): **PASS** in this release workflow run.')
  } else {
    lines.push('- **Windows native acceptance**: **Not run** in this release workflow (offline checks + reproducible packaging only; trigger `Release` or `CI` manually with `native=true` to run hosted Windows native acceptance).')
  }
  if (normalizedMarket === 'published') {
    const refLabel = marketIndexUrl ? `[index.json](${marketIndexUrl})` : 'the `market` branch `index.json`'
    const slimNote = cleanSlimSha ? `, slim \`dist\` commit \`${cleanSlimSha.slice(0, 12)}\`` : ''
    lines.push(`- **DSH Plugin Market Index**: **Updated** (${refLabel}${slimNote}, validated against DSH format-1 schema).`)
  } else {
    lines.push('- **DSH Plugin Market Index**: **Skipped** in this release workflow run.')
  }
  if (normalizedNpm === 'published') {
    lines.push(`- **npm registry**: **Published** [\`${pkg.name}@${pkg.version}\`](${npmUrl}) (\`--tag ${cleanNpmTag}\`, exact verified \`.tgz\`).`)
  } else {
    lines.push('- **npm registry**: **Skipped** in this release workflow run.')
  }
  if (shortSha || runUrl) {
    const parts = []
    if (shortSha) parts.push(`source commit \`${shortSha}\``)
    if (cleanSlimSha) parts.push(`slim dist \`${cleanSlimSha.slice(0, 12)}\``)
    if (runUrl) parts.push(`[workflow run](${String(runUrl).trim()})`)
    lines.push(`- **Provenance**: ${parts.join(' · ')}`)
  }
  const cleanChanges = String(changesText || '').trim()
  if (cleanChanges) {
    if (/^#{1,3}\s+/.test(cleanChanges)) lines.push('', cleanChanges)
    else lines.push('', '### Changes', '', cleanChanges)
  }
  return lines.join('\n') + '\n'
}

export function parseCliArgs(argv) {
  if (!argv.length || argv.includes('--help') || argv.includes('-h')) return {help: true}
  const [command, ...rest] = argv
  if (!['resolve', 'verify-artifacts', 'prepare-slim-dist', 'prev-tag', 'market-index', 'notes'].includes(command)) {
    throw new UsageError(`unknown subcommand "${command}"`)
  }
  const flags = {}
  const allowed = {
    resolve: new Set(['event', 'ref-name', 'tag', 'draft', 'prerelease', 'publish-market', 'publish-npm', 'output']),
    'verify-artifacts': new Set(['tag']),
    'prepare-slim-dist': new Set(['out-dir', 'output']),
    'prev-tag': new Set(['tag']),
    'market-index': new Set(['repo-url', 'index-url', 'dist-repo', 'current-tag', 'current-sha', 'current-timestamp', 'include-prerelease', 'out']),
    notes: new Set([
      'tag', 'sha', 'slim-sha', 'slim-bytes', 'native-status', 'market-status', 'market-index-url', 'market-git-url',
      'npm-status', 'npm-tag', 'run-url', 'changes-file', 'out',
    ]),
  }[command]

  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]
    if (!arg.startsWith('--')) throw new UsageError(`unexpected positional argument "${arg}"`)
    const eq = arg.indexOf('=')
    const name = eq >= 0 ? arg.slice(2, eq) : arg.slice(2)
    if (!allowed.has(name)) throw new UsageError(`unknown option "--${name}" for ${command}`)
    let value
    if (eq >= 0) {
      value = arg.slice(eq + 1)
    } else {
      if (i + 1 >= rest.length) throw new UsageError(`--${name} requires a value`)
      value = rest[++i]
    }
    flags[name] = value
  }
  return {help: false, command, flags}
}

export function run(argv, {root = ROOT, env = process.env} = {}) {
  let parsed
  try {
    parsed = parseCliArgs(argv)
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(`release: ${error.message}\n\n${USAGE}\n`)
      return 2
    }
    throw error
  }
  if (parsed.help) {
    process.stdout.write(USAGE + '\n')
    return 0
  }
  const {command, flags} = parsed
  try {
    if (command === 'resolve') {
      const config = resolveReleaseConfig({
        root,
        event: flags.event ?? env.GITHUB_EVENT_NAME ?? 'local',
        refName: flags['ref-name'] ?? env.GITHUB_REF_NAME ?? '',
        inputTag: flags.tag ?? '',
        inputDraft: flags.draft ?? false,
        inputPrerelease: flags.prerelease ?? 'auto',
        inputPublishMarket: flags['publish-market'] ?? true,
        inputPublishNpm: flags['publish-npm'] ?? false,
      })
      const output = formatGithubOutputs(config)
      if (flags.output) appendFileSync(flags.output, output, 'utf8')
      process.stdout.write(output)
      return 0
    }
    if (command === 'verify-artifacts') {
      const result = verifyReleaseArtifacts({root, tag: flags.tag ?? '', verifyZip: true})
      process.stdout.write(
        `[PASS] release artifacts verified for ${result.tag}: ${result.detail}\n` +
        `  ${result.assets.zip.name} (${result.assets.zip.size} B) sha256=${result.assets.zip.sha256}\n` +
        `  ${result.assets.tgz.name} (${result.assets.tgz.size} B) sha256=${result.assets.tgz.sha256}\n`
      )
      return 0
    }
    if (command === 'prepare-slim-dist') {
      const result = prepareSlimDist({root, outDir: flags['out-dir']})
      if (flags.output) {
        appendFileSync(flags.output, formatGithubOutputs({
          slim_file_count: result.fileCount,
          slim_total_bytes: result.totalBytes,
          slim_gzip_bytes: result.gzipBytes,
          slim_gzip_kb: Math.round(result.gzipBytes / 1024),
        }), 'utf8')
      }
      process.stdout.write(
        `[PASS] prepared slim runtime tree for dsh-icode@${result.version}: ` +
        `${result.fileCount} files (${formatBytes(result.totalBytes)} unpacked, ${formatBytes(result.gzipBytes)} tar.gz)\n`
      )
      return 0
    }
    if (command === 'prev-tag') {
      const prev = findPreviousTag({root, currentTag: flags.tag ?? ''})
      if (prev) process.stdout.write(prev + '\n')
      return 0
    }
    if (command === 'market-index') {
      const {pkg} = checkManifest(root)
      const currentTag = flags['current-tag'] ?? `v${pkg.version}`
      const parsedCurrent = parseTag(currentTag)
      if (parsedCurrent.version !== pkg.version) {
        throw new Error(`--current-tag ${parsedCurrent.tag} does not match package.json version ${pkg.version}`)
      }
      const includePrerelease = flags['include-prerelease'] !== undefined
        ? parseBool(flags['include-prerelease'], 'include-prerelease')
        : parsedCurrent.isPrereleaseTag
      const entries = collectGitVersionEntries(root, {includePrerelease})
      if (flags['dist-repo']) {
        // Slim dist-branch commits take precedence over full-repo v* tags.
        entries.push(...collectDistBranchEntries(flags['dist-repo'], {includePrerelease}))
      }
      let currentSha = (flags['current-sha'] ?? env.GITHUB_SHA ?? '').trim().toLowerCase()
      if (!currentSha) {
        const head = spawnSync('git', ['rev-parse', 'HEAD'], {cwd: root, encoding: 'utf8', windowsHide: true})
        if (head.error || head.status !== 0) throw new Error('Unable to resolve current commit SHA')
        currentSha = head.stdout.trim().toLowerCase()
      }
      let currentTs = flags['current-timestamp'] !== undefined ? Number(flags['current-timestamp']) : NaN
      if (!Number.isInteger(currentTs)) {
        const tsDir = flags['dist-repo'] || root
        const tsRes = spawnSync('git', ['show', '-s', '--format=%ct', currentSha], {cwd: tsDir, encoding: 'utf8', windowsHide: true})
        currentTs = tsRes.status === 0 ? Number(tsRes.stdout.trim()) : Math.floor(Date.now() / 1000)
      }
      entries.push({
        version: parsedCurrent.version,
        commit: currentSha,
        publishTimestamp: currentTs,
        dshEngine: typeof pkg.engines?.dsh === 'string' && pkg.engines.dsh.trim() ? pkg.engines.dsh.trim() : undefined,
      })
      const index = buildMarketIndex({
        root,
        repoUrl: flags['repo-url'],
        entries,
        indexUrl: flags['index-url'],
      })
      const serialized = JSON.stringify(index, null, 2) + '\n'
      if (flags.out) writeFileSync(flags.out, serialized, 'utf8')
      else process.stdout.write(serialized)
      return 0
    }
    if (command === 'notes') {
      let changesText = ''
      if (flags['changes-file']) {
        if (!existsSync(flags['changes-file'])) throw new Error(`Changes file not found: ${flags['changes-file']}`)
        changesText = readFileSync(flags['changes-file'], 'utf8')
      }
      const notes = formatReleaseNotes({
        root,
        tag: flags.tag ?? '',
        sha: flags.sha ?? env.GITHUB_SHA ?? '',
        slimSha: flags['slim-sha'] ?? '',
        slimBytes: flags['slim-bytes'] ?? 0,
        nativeStatus: flags['native-status'] ?? 'skipped',
        marketStatus: flags['market-status'] ?? 'skipped',
        marketIndexUrl: flags['market-index-url'] ?? '',
        marketGitUrl: flags['market-git-url'] ?? '',
        npmStatus: flags['npm-status'] ?? 'skipped',
        npmTag: flags['npm-tag'] ?? 'latest',
        runUrl: flags['run-url'] ?? '',
        changesText,
      })
      if (flags.out) writeFileSync(flags.out, notes, 'utf8')
      else process.stdout.write(notes)
      return 0
    }
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(`release: ${error.message}\n\n${USAGE}\n`)
      return 2
    }
    process.stderr.write(`release: ${error?.message || error}\n`)
    return 1
  }
  return 0
}

let invokedPath = ''
try { invokedPath = process.argv[1] ? realpathSync.native(resolve(process.argv[1])) : '' } catch {}
let thisPath = ''
try { thisPath = realpathSync.native(fileURLToPath(import.meta.url)) } catch {}
if (invokedPath && thisPath && invokedPath === thisPath) {
  process.exitCode = run(process.argv.slice(2))
}
