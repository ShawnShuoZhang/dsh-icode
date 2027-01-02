#!/usr/bin/env node
// Release validation, artifact verification and release-notes generator used by
// .github/workflows/release.yml (and safe to invoke locally for dry runs).
// Uses only Node built-ins plus scripts/ci/verify.mjs; no network calls.
import {appendFileSync, existsSync, readFileSync, realpathSync, statSync, writeFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {ROOT, UsageError, checkManifest, verifyPackageArtifacts} from './verify.mjs'

const TAG_RE = /^v(\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?)$/
const USAGE = `dsh-icode release helper

Usage:
  node scripts/ci/release.mjs resolve [options]
  node scripts/ci/release.mjs verify-artifacts [--tag <vX.Y.Z>]
  node scripts/ci/release.mjs notes [options]

Subcommands:
  resolve           Validate tag/manifest/lockfile consistency and emit
                    release metadata (optionally writing to --output).
  verify-artifacts  Validate manifest and dist/dsh-icode-<version>.{zip,tgz,sha256}
                    integrity and SHA-256 bindings.
  notes             Verify dist/ artifacts and generate Markdown release notes.

Options (resolve):
  --event <push|workflow_dispatch|local>  Trigger event (default: GITHUB_EVENT_NAME or local)
  --ref-name <name>                       Git ref name (default: GITHUB_REF_NAME)
  --tag <vX.Y.Z>                          Explicit tag override (workflow_dispatch/local)
  --draft <true|false>                    Create draft release (default: false)
  --prerelease <auto|true|false>          Prerelease mode (default: auto)
  --publish-npm <true|false>              Publish verified tarball to npm (default: true; forced false on draft)
  --output <path>                         Append key=value lines (e.g. $GITHUB_OUTPUT)

Options (notes):
  --tag <vX.Y.Z>                          Release tag (defaults to v<package.json version>)
  --sha <commit>                          Verified commit SHA
  --native-status <passed|skipped>        Whether Windows native acceptance passed in this run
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

export function resolveReleaseConfig({
  root = ROOT,
  event = 'local',
  refName = '',
  inputTag = '',
  inputDraft = false,
  inputPrerelease = 'auto',
  inputPublishNpm = true,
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
  const requestedNpm = trigger === 'push' ? true : parseBool(inputPublishNpm, 'publish-npm')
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

export function verifyReleaseArtifacts({root = ROOT, tag = ''} = {}) {
  const {pkg} = checkManifest(root)
  const targetTag = String(tag || '').trim() || `v${pkg.version}`
  const parsed = parseTag(targetTag)
  if (parsed.version !== pkg.version) {
    throw new Error(`Tag ${parsed.tag} (version ${parsed.version}) does not match package.json version ${pkg.version}`)
  }
  const verified = verifyPackageArtifacts(root, pkg)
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

export function formatReleaseNotes({
  root = ROOT,
  tag = '',
  sha = '',
  nativeStatus = 'skipped',
  npmStatus = 'skipped',
  npmTag = 'latest',
  runUrl = '',
  changesText = '',
} = {}) {
  const normalizedNative = String(nativeStatus || 'skipped').trim().toLowerCase()
  if (!['passed', 'skipped'].includes(normalizedNative)) {
    throw new UsageError(`--native-status must be passed or skipped (got "${nativeStatus}")`)
  }
  const normalizedNpm = String(npmStatus || 'skipped').trim().toLowerCase()
  if (!['published', 'skipped'].includes(normalizedNpm)) {
    throw new UsageError(`--npm-status must be published or skipped (got "${npmStatus}")`)
  }
  const cleanNpmTag = String(npmTag || 'latest').trim()
  if (!/^[A-Za-z0-9._-]+$/.test(cleanNpmTag)) {
    throw new UsageError(`--npm-tag contains invalid characters: "${npmTag}"`)
  }
  const info = verifyReleaseArtifacts({root, tag})
  const {pkg, assets} = info
  const shortSha = sha ? String(sha).trim().slice(0, 12) : ''
  const npmUrl = `https://www.npmjs.com/package/${pkg.name}/v/${pkg.version}`
  const lines = [
    `## dsh-icode ${info.tag}`,
    '',
    '### Support Baseline',
    '',
    '| Item | Baseline |',
    '| --- | --- |',
    `| Plugin | \`${pkg.name}@${pkg.version}\` (bundled \`ws@${pkg.dependencies?.ws || 'unknown'}\`) |`,
    `| Platform | Windows x64 (macOS / Linux are not supported) |`,
    `| DSH | \`engines.dsh = ${pkg.engines?.dsh || 'unspecified'}\` (Desktop / Web) |`,
    `| Node | \`${pkg.engines?.node || 'unspecified'}\` |`,
    '| iCode | iCode-TUI `0.43.0` (Python 3.14) |',
    '',
    '### Quick Install (Windows x64)',
    '',
  ]
  if (normalizedNpm === 'published') {
    lines.push(
      `- **DSH Plugin Manager (recommended, native update detection)**: open **Plugins -> Add plugin** in DSH Desktop/Web and enter \`${pkg.name}\` (or run \`dsh plugin --profile desktop add ${pkg.name}\`). Future versions published to npm appear directly in the plugin page for one-click upgrade.`,
      `- **npm package**: [\`${pkg.name}@${pkg.version}\`](${npmUrl}) (dist-tag \`${cleanNpmTag}\`)`,
      `- **Offline ZIP**: download \`${assets.zip.name}\`, verify its SHA-256 against \`${assets.sha256.name}\`, extract to a separate folder, quit DeepSeek Harness completely, and run \`start-desktop.cmd\` (or \`start.cmd\` for Web).`,
    )
  } else {
    lines.push(
      `1. Download \`${assets.zip.name}\` (and verify its SHA-256 against \`${assets.sha256.name}\`).`,
      '2. Extract the archive to a stable directory separate from the DeepSeek Harness installation directory.',
      '3. **DSH Desktop**: quit DeepSeek Harness completely, then double-click `start-desktop.cmd` (use `start-desktop.cmd install` / `remove` for install-only or uninstall).',
      '4. **DSH Web**: double-click `start.cmd` (or run `.\\start.cmd --port 0` if the default port is in use).',
    )
  }
  lines.push(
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
  if (normalizedNpm === 'published') {
    lines.push(`- **npm registry**: **Published** [\`${pkg.name}@${pkg.version}\`](${npmUrl}) (\`--tag ${cleanNpmTag}\`, exact verified \`.tgz\`).`)
  } else {
    lines.push('- **npm registry**: **Skipped** in this release workflow run.')
  }
  if (shortSha || runUrl) {
    const parts = []
    if (shortSha) parts.push(`commit \`${shortSha}\``)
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
  if (!['resolve', 'verify-artifacts', 'notes'].includes(command)) {
    throw new UsageError(`unknown subcommand "${command}"`)
  }
  const flags = {}
  const allowed = {
    resolve: new Set(['event', 'ref-name', 'tag', 'draft', 'prerelease', 'publish-npm', 'output']),
    'verify-artifacts': new Set(['tag']),
    notes: new Set(['tag', 'sha', 'native-status', 'npm-status', 'npm-tag', 'run-url', 'changes-file', 'out']),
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
        inputPublishNpm: flags['publish-npm'] ?? true,
      })
      const output = formatGithubOutputs(config)
      if (flags.output) appendFileSync(flags.output, output, 'utf8')
      process.stdout.write(output)
      return 0
    }
    if (command === 'verify-artifacts') {
      const result = verifyReleaseArtifacts({root, tag: flags.tag ?? ''})
      process.stdout.write(
        `[PASS] release artifacts verified for ${result.tag}: ${result.detail}\n` +
        `  ${result.assets.zip.name} (${result.assets.zip.size} B) sha256=${result.assets.zip.sha256}\n` +
        `  ${result.assets.tgz.name} (${result.assets.tgz.size} B) sha256=${result.assets.tgz.sha256}\n`
      )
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
        nativeStatus: flags['native-status'] ?? 'skipped',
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

const invokedPath = process.argv[1] ? realpathSync.native(resolve(process.argv[1])) : ''
let thisPath = ''
try { thisPath = realpathSync.native(fileURLToPath(import.meta.url)) } catch {}
if (invokedPath && thisPath && invokedPath === thisPath) {
  process.exitCode = run(process.argv.slice(2))
}
