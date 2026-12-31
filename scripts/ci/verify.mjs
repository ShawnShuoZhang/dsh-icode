#!/usr/bin/env node
// Reproducible verification entry point. See docs/compat/CI.md for the
// supported interface, suite boundaries, and current environment baseline.
//
// This file is the only executable for both suites. It deliberately uses
// the installed real programs only for --suite full; offline checks never
// launch DSH, iCode, Electron, or a browser.
import {spawn, spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {
  existsSync, readFileSync, readdirSync, realpathSync, statSync,
} from 'node:fs'
import {createRequire} from 'node:module'
import {dirname, extname, join, relative, resolve, sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gunzipSync} from 'node:zlib'
import {findCli, root as repoRoot} from '../../scripts/dsh.js'
import {findDesktop} from '../../scripts/desktop.js'
import {pythonPath} from '../../src/worker.js'

export const ROOT = resolve(repoRoot)
export const SUITES = ['offline', 'full', 'wave1']
export const CORE_TESTS = ['tests/client.test.js', 'tests/tools.test.js', 'tests/compat.test.js', 'tests/review-fixes.test.js']
export const OFFLINE_CHECK_IDS = [
  'node-policy', 'static-manifest', 'static-js', 'static-python',
  'package-build', 'package-artifacts', 'package-reproducible',
  'tests-core', 'tests-ci',
]
export const FULL_CHECK_IDS = [...OFFLINE_CHECK_IDS, 'npm-test', 'entry-tui', 'entry-browser', 'entry-desktop']
export const WAVE1_CHECK_IDS = [...OFFLINE_CHECK_IDS, 'wave1-client-guards', 'wave1-platform-contracts', 'wave1-icode-native', 'wave1-evidence', 'wave1-transport-faults', 'wave2-final-regression']
const ALL_CHECK_IDS = [...new Set([...FULL_CHECK_IDS, ...WAVE1_CHECK_IDS])]

const USAGE = `dsh-icode verification

Usage:
  node scripts/ci/verify.mjs --suite offline [options]
  node scripts/ci/verify.mjs --suite full    [options]
  node scripts/ci/verify.mjs --suite wave1   [options]

Suites:
  offline  No secrets, no external services, no DSH/iCode startup. Runs pure
           existing node tests, CI self-tests, static checks, and two npm pack
           builds to validate packaging and reproducibility.
  full     Runs offline first, then the existing "npm test" unchanged and
           reports environment-blocked native entries. Skips and failures are
           never counted as success.
  wave1    Runs offline first, then the independent QA contract tests in
           tests/compat (client guards, platform/static checks, real iCode
           0.43 native probes). Contract violations are reported as failures;
           this suite does not replace the DSH Desktop/browser evidence.

Options:
  --suite <offline|full|wave1> Required. --suite=<value> is also accepted.
  --require-supported-node   Make an engines.node mismatch fail. CI uses this;
                             without it the local Node 24.12.0 mismatch is a
                             visible warning, never silently accepted as support.
  --inject-failure=<checkId> Force that planned check to fail (non-zero exit).
                             Diagnostics only; checks never force a pass.
  -h, --help                 Show this help.

Exit codes: 0 all selected checks passed (warnings allowed); 1 verification
failed, including environment-blocked full entries; 2 invalid arguments.`

export class UsageError extends Error {}

/** Parse only documented arguments. Unknown input exits through main as usage. */
export function parseArgs(argv) {
  const opts = {suite: null, requireSupportedNode: false, injectFailures: [], help: false}
  if (argv.includes('--help') || argv.includes('-h')) return {...opts, help: true}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--require-supported-node') {
      opts.requireSupportedNode = true
    } else if (arg === '--suite' || arg.startsWith('--suite=')) {
      const value = arg.includes('=') ? arg.slice('--suite='.length) : argv[++i]
      if (!value || value.startsWith('--')) throw new UsageError('--suite requires offline or full')
      if (opts.suite) throw new UsageError('--suite may be specified only once')
      if (!SUITES.includes(value)) throw new UsageError('unknown suite "' + value + '"; choose offline or full')
      opts.suite = value
    } else if (arg === '--inject-failure' || arg.startsWith('--inject-failure=')) {
      const value = arg.includes('=') ? arg.slice('--inject-failure='.length) : argv[++i]
      if (!value || value.startsWith('--')) throw new UsageError('--inject-failure requires a check id')
      if (!ALL_CHECK_IDS.includes(value)) throw new UsageError('unknown check id "' + value + '"')
      opts.injectFailures.push(value)
    } else {
      throw new UsageError('unknown argument "' + arg + '"')
    }
  }
  if (opts.help) return opts
  if (!opts.suite) throw new UsageError('--suite is required (offline or full)')
  for (const id of opts.injectFailures) {
    const planned = opts.suite === 'offline' ? OFFLINE_CHECK_IDS : opts.suite === 'full' ? FULL_CHECK_IDS : WAVE1_CHECK_IDS
    if (!planned.includes(id)) throw new UsageError('"' + id + '" is not a check in the ' + opts.suite + ' suite')
  }
  return opts
}

// ---------------------------------------------------------------------------
// Runtime policy: small semver range evaluator for package.json engines.node.
// No dependency on the network or on npm's private semver module.
// ---------------------------------------------------------------------------
export function parseVersion(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(String(value).trim())
  if (!match) throw new Error('Not a numeric Node version: ' + value)
  return match.slice(1, 4).map(Number)
}

export function compareVersions(a, b) {
  const left = Array.isArray(a) ? a : parseVersion(a)
  const right = Array.isArray(b) ? b : parseVersion(b)
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return left[i] < right[i] ? -1 : 1
  return 0
}

function caretBounds([major, minor, patch]) {
  if (major > 0) return [[major, minor, patch], [major + 1, 0, 0]]
  if (minor > 0) return [[0, minor, patch], [0, minor + 1, 0]]
  return [[0, 0, patch], [0, 0, patch + 1]]
}

function tildeBounds([major, minor, patch]) {
  return [[major, minor, patch], [major, minor + 1, 0]]
}

/** Supports the comparator forms used by engines: ||, ^, ~, >=, >, <=, <, =, bare. */
export function satisfies(version, range) {
  const current = parseVersion(version)
  for (const alternative of String(range).split('||').map(value => value.trim()).filter(Boolean)) {
    let matched = true
    for (const token of alternative.split(/\s+/)) {
      const match = /^(\^|~|>=|>|<=|<|=)?(\d+\.\d+\.\d+)$/.exec(token)
      if (!match) throw new Error('Unsupported engines.node comparator: ' + token)
      const operator = match[1] || '='
      const base = parseVersion(match[2])
      let ok
      if (operator === '^') {
        const [lower, upper] = caretBounds(base)
        ok = compareVersions(current, lower) >= 0 && compareVersions(current, upper) < 0
      } else if (operator === '~') {
        const [lower, upper] = tildeBounds(base)
        ok = compareVersions(current, lower) >= 0 && compareVersions(current, upper) < 0
      } else {
        ok = {
          '>=': compareVersions(current, base) >= 0,
          '>': compareVersions(current, base) > 0,
          '<=': compareVersions(current, base) <= 0,
          '<': compareVersions(current, base) < 0,
          '=': compareVersions(current, base) === 0,
        }[operator]
      }
      if (!ok) {
        matched = false
        break
      }
    }
    if (matched) return true
  }
  return false
}

export function nodePolicy(version, engines, requireSupported = false) {
  if (!engines) throw new Error('package.json engines.node is missing')
  const supported = satisfies(version, engines)
  if (supported) return {status: 'PASS', detail: `Node v${version} satisfies engines ${engines}`}
  if (requireSupported) {
    return {status: 'FAIL', detail: `Node v${version} does not satisfy engines ${engines}; --require-supported-node is set`}
  }
  return {
    status: 'WARN',
    detail: `Node v${version} does not satisfy engines ${engines}; unsupported runtime, warning only (pass --require-supported-node to enforce)`,
  }
}

// ---------------------------------------------------------------------------
// Static checks.
// ---------------------------------------------------------------------------
function fail(message) {
  throw new Error(message)
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
  } catch (error) {
    fail(relative(ROOT, path) + ': invalid JSON (' + error.message + ')')
  }
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Validate manifest, lockfile, runtime declarations, exports, patch and locales. */
export function checkManifest(root) {
  const pkg = readJson(join(root, 'package.json'))
  const lock = readJson(join(root, 'package-lock.json'))
  if (pkg.name !== 'dsh-icode') fail('package.json name must be dsh-icode')
  if (!/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(pkg.version || '')) fail('package.json has an invalid version')
  if (lock.version !== pkg.version) fail(`package-lock.json version ${lock.version} differs from package ${pkg.version}`)
  if (lock.name !== pkg.name) fail('package-lock.json name differs from package.json')
  if (!lock.packages?.[''] || lock.packages[''].version !== pkg.version) fail('package-lock.json root package version is inconsistent')
  if (!pkg.dependencies || Object.keys(pkg.dependencies).length === 0) fail('package.json has no dependencies')
  for (const [name, version] of Object.entries(pkg.dependencies)) {
    if (lock.packages[''].dependencies?.[name] !== version) fail(`package-lock.json root dependency ${name} differs from package.json`)
    if (lock.packages['node_modules/' + name]?.version !== version) fail(`package-lock.json entry for ${name} differs from package.json`)
  }
  if (typeof pkg.engines?.node !== 'string' || !pkg.engines.node.trim()) fail('package.json engines.node is missing')
  satisfies(String(process.versions.node), pkg.engines.node) // syntax check the actual declared range
  if (!pkg.exports || typeof pkg.exports !== 'object') fail('package.json exports is missing')
  for (const [key, target] of Object.entries(pkg.exports)) {
    if (typeof target !== 'string' || !target.startsWith('./')) fail(`export ${key} has an invalid target`)
    const clean = target.replace(/^\.\//, '')
    if (!clean || clean.split('/').includes('..')) fail(`export ${key} points outside the package`)
    if (clean.includes('*')) {
      const directory = join(root, dirname(clean))
      if (!existsSync(directory)) fail(`export ${key} target ${target} is missing`)
      const base = clean.split('/').at(-1)
      const pattern = new RegExp('^' + base.split('*').map(escapeRegex).join('.*') + '$')
      if (!readdirSync(directory).some(name => pattern.test(name) && statSync(join(directory, name)).isFile())) {
        fail(`export ${key} matches no files for ${target}`)
      }
    } else if (!existsSync(join(root, clean)) || !statSync(join(root, clean)).isFile()) {
      fail(`export ${key} target ${target} is missing`)
    }
  }
  for (const target of ['src/index.js', 'src/client.js', 'icon.svg', 'package.json', 'locale/en.json', 'locale/zh.json']) {
    if (!existsSync(join(root, target))) fail('required file missing: ' + target)
  }
  let locales = 0
  for (const name of readdirSync(join(root, 'locale'))) {
    if (!name.endsWith('.json')) continue
    const locale = readJson(join(root, 'locale', name))
    if (!locale || typeof locale !== 'object' || Array.isArray(locale) || Object.keys(locale).length === 0) fail('locale ' + name + ' is empty or invalid')
    locales++
  }
  if (!locales) fail('no locale JSON files found')
  const patchPath = pkg.dsh?.bundle?.patch
  if (typeof patchPath !== 'string' || !existsSync(join(root, patchPath))) fail('dsh.bundle.patch target is missing')
  const patch = readFileSync(join(root, patchPath), 'utf8')
  if (!/^\s*-\s+insert:/m.test(patch) || !patch.includes('dsh-icode')) fail(patchPath + ' does not describe the dsh-icode bundle')
  if (pkg.dsh?.client?.platform !== 'web') fail('dsh.client.platform must be web')
  if (!pkg.scripts || typeof pkg.scripts !== 'object') fail('package.json scripts is missing')
  if (!pkg.scripts.test || !pkg.scripts.package) fail('package.json test/package scripts are missing')
  return {pkg, detail: `manifest ${pkg.name}@${pkg.version}, Node ${pkg.engines.node}, lock/exports/locale (${locales} JSON files)/bundle patch consistent`}
}

const SKIP_DIRECTORIES = new Set([
  '.git', '.github', '.agent-teams', '.local', 'dist', 'node_modules', '__pycache__',
])

/** Deterministic recursive file walk; ignores dependencies and generated output. */
export function listFiles(root, extensions, {skipDirs = SKIP_DIRECTORIES} = {}) {
  const found = []
  const visit = directory => {
    for (const entry of readdirSync(directory, {withFileTypes: true})) {
      if (entry.isSymbolicLink()) continue
      const path = join(directory, entry.name)
      if (entry.isDirectory()) {
        if (!skipDirs.has(entry.name)) visit(path)
      } else if (entry.isFile() && extensions.includes(extname(entry.name).toLowerCase())) {
        found.push(relative(root, path).split(sep).join('/'))
      }
    }
  }
  visit(root)
  return found.sort()
}

export function checkJsSyntax(root) {
  const files = listFiles(root, ['.js', '.mjs', '.cjs'])
  if (!files.some(file => file === 'src/client.js') || !files.some(file => file === 'scripts/ci/verify.mjs')) {
    fail('JS source discovery is incomplete')
  }
  for (const file of files) {
    // Parse through stdin with an explicit goal. On Node 24.12.0, `node
    // --check path.js` silently exits 0 for an unterminated expression, while
    // stdin module syntax checking correctly rejects it.
    const inputType = extname(file).toLowerCase() === '.cjs' ? 'commonjs' : 'module'
    const result = spawnSync(process.execPath, ['--check', '--input-type=' + inputType], {
      cwd: root, input: readFileSync(join(root, file), 'utf8'),
      encoding: 'utf8', windowsHide: true, timeout: 30000,
    })
    if (result.error || result.status !== 0) {
      const diagnostic = (result.error?.message || result.stderr || result.stdout || '').trim().split(/\r?\n/).slice(0, 6).join(' | ')
      fail('syntax check failed for ' + file + (diagnostic ? ': ' + diagnostic : ''))
    }
  }
  return {detail: `node --check --input-type=module passed for ${files.length} JS files (src, scripts, scripts/ci, tests, fixtures; no node_modules/dist)`}
}

export function findPython() {
  const candidates = [process.env.PYTHON, 'python', 'python3'].filter(Boolean)
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ['-I', '-B', '-X', 'utf8', '--version'], {encoding: 'utf8', windowsHide: true})
    if (!probe.error && probe.status === 0) return {command: candidate, version: (probe.stdout || probe.stderr || '').trim()}
  }
  fail('A standard Python 3 interpreter is required for static Python checks and npm run package; install Python 3 or set PYTHON')
}

const PYTHON_PARSE = [
  'import ast, sys, tokenize',
  'bad = []',
  'for path in sys.argv[1:]:',
  '    try:',
  '        with tokenize.open(path) as stream:',
  '            ast.parse(stream.read(), filename=path)',
  '    except SyntaxError as error:',
  '        bad.append(f"{path}:{error.lineno}: {error.msg}")',
  'if bad:',
  '    print("\\n".join(bad), file=sys.stderr)',
  '    sys.exit(1)',
  'print(f"parsed {len(sys.argv) - 1} Python files")',
].join('\n')

export function checkPythonSyntax(root, python = findPython()) {
  const files = listFiles(root, ['.py'])
  if (!files.some(file => file === 'scripts/package.py') || !files.some(file => file === 'backend/main.py')) {
    fail('Python source discovery is incomplete')
  }
  const result = spawnSync(python.command, ['-I', '-B', '-X', 'utf8', '-', ...files.map(file => join(root, file))], {
    cwd: root, input: PYTHON_PARSE, encoding: 'utf8', windowsHide: true, timeout: 30000,
  })
  if (result.error || result.status !== 0) {
    fail('static Python parse failed: ' + ((result.stderr || result.error?.message || '') + ' ' + (result.stdout || '')).trim())
  }
  const count = Number(/parsed (\d+) Python files/.exec(result.stdout)?.[1])
  if (count !== files.length) fail('Python source discovery count mismatch')
  return {detail: `ast.parse passed for ${files.length} Python files (backend, scripts, fixtures); interpreter ${python.version}`}
}

// ---------------------------------------------------------------------------
// Packaging validation. package.py builds and checks ZIP; these checks verify
// SHA-256 bindings and independently inspect the gzip tar member names/headers.
// ---------------------------------------------------------------------------
function cString(buffer, start, length) {
  const field = buffer.subarray(start, start + length)
  const zero = field.indexOf(0)
  return field.subarray(0, zero < 0 ? field.length : zero).toString('latin1')
}

function octal(buffer, start, length) {
  const text = buffer.subarray(start, start + length).toString('latin1').replace(/\0.*$/, '').trim()
  if (!text) return 0
  if (!/^[0-7]+$/.test(text)) throw new Error('not an octal tar field')
  return parseInt(text, 8)
}

/** Minimal ustar reader for npm's regular-file tarballs. */
export function inspectTarGz(bytes) {
  const buffer = gunzipSync(bytes)
  if (buffer.length < 1024) throw new Error('tar archive is too short')
  const names = []
  let offset = 0
  for (; offset + 512 <= buffer.length; offset += 512) {
    const header = buffer.subarray(offset, offset + 512)
    if (header.every(byte => byte === 0)) break
    const stored = octal(header, 148, 8)
    let sum = 0
    for (let i = 0; i < 512; i++) sum += (i >= 148 && i < 156) ? 32 : header[i]
    if (sum !== stored) throw new Error('bad tar header checksum at byte ' + offset)
    const type = String.fromCharCode(header[156])
    if (type !== '0' && type !== '\0') throw new Error('tar member is not a regular file (type ' + JSON.stringify(type) + ')')
    let name = cString(header, 0, 100)
    const prefix = cString(header, 345, 155)
    if (prefix) name = prefix + '/' + name
    const size = octal(header, 124, 12)
    names.push(name)
    offset += 512 + Math.ceil(size / 512) * 512 - 512
    if (offset > buffer.length) throw new Error('truncated tar member ' + name)
  }
  if (!names.length) throw new Error('tar archive has no members')
  return names
}

const TAR_REQUIRED = [
  'package.json', 'src/index.js', 'src/client.js', 'backend/main.py', 'node_modules/ws/package.json',
  'tests/fixtures/echo/package.json', 'tests/run-web.js', 'docs/DETAIL.md', 'docs/COVERAGE.md',
  'start.cmd', 'start-desktop.cmd', 'scripts/ci/verify.mjs', 'tests/ci/verify.test.js',
]

/** Validate emitted artifact hashes and the tgz contents. */
export function verifyPackageArtifacts(root, manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))) {
  if (manifest.name !== 'dsh-icode' || !/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(manifest.version || '')) {
    throw new Error('unexpected package name or version')
  }
  const base = `dsh-icode-${manifest.version}`
  const dist = join(root, 'dist')
  const files = {tgz: join(dist, base + '.tgz'), zip: join(dist, base + '.zip'), sums: join(dist, base + '.sha256')}
  for (const [kind, path] of Object.entries(files)) {
    if (!existsSync(path) || !statSync(path).isFile() || statSync(path).size === 0) throw new Error(`missing or empty ${kind} artifact ${path}`)
  }
  const expected = new Map()
  const lines = readFileSync(files.sums, 'utf8').split(/\r?\n/).filter(line => line.length)
  for (const line of lines) {
    const match = /^([0-9a-f]{64})  (dsh-icode-[^/\\]+\.(tgz|zip))$/.exec(line)
    if (!match || expected.has(match[2])) throw new Error('invalid or duplicate sha256 manifest line: ' + line)
    expected.set(match[2], match[1])
  }
  const sha = path => createHash('sha256').update(readFileSync(path)).digest('hex')
  for (const [kind, path] of Object.entries(files).filter(([kind]) => kind !== 'sums')) {
    const actual = sha(path)
    if (expected.get(base + '.' + kind) !== actual) throw new Error(`sha256 mismatch for ${path}`)
  }
  const zip = readFileSync(files.zip)
  if (zip.subarray(0, 4).toString('hex') !== '504b0304') throw new Error('zip artifact has no local file header')
  const names = inspectTarGz(readFileSync(files.tgz)).map(name => {
    if (!name.startsWith('package/') || name.includes('\\')) throw new Error('unsafe or unexpected archive member ' + name)
    const path = name.slice('package/'.length)
    const parts = path.split('/')
    if (!path || parts.some(part => part === '' || part === '.' || part === '..')) throw new Error('unsafe or unexpected archive member ' + name)
    if (parts.some(part => ['.local', '__pycache__', 'dist'].includes(part)) || path.endsWith('.pyc') || path.endsWith('.log')) {
      throw new Error('unexpected generated/local archive member ' + name)
    }
    if (parts[0] === 'node_modules' && parts[1] !== 'ws') throw new Error('unexpected bundled dependency ' + name)
    return path
  })
  if (new Set(names).size !== names.length) throw new Error('duplicate tar member')
  for (const key of TAR_REQUIRED) if (!names.includes(key)) throw new Error('required archive member missing: ' + key)
  if (!names.includes('tests/ci/verify.test.js') || !names.includes('scripts/ci/verify.mjs')) throw new Error('CI files missing from tar')
  return {detail: `${names.length} tgz members safe and required; ZIP header, 2/2 SHA-256 digests and package.py ZIP content verified`}
}

// ---------------------------------------------------------------------------
// Child processes.
// ---------------------------------------------------------------------------
function tail(text, max = 1800) {
  const clean = String(text || '').trim()
  return clean.length > max ? '…' + clean.slice(-max) : clean
}

function cmdNpm(args, {cwd, env = process.env, stream = false} = {}) {
  let command, commandArgs
  if (process.platform === 'win32') {
    command = env.ComSpec || 'cmd.exe'
    commandArgs = ['/d', '/s', '/c', 'npm ' + args.join(' ')]
  } else {
    command = 'npm'
    commandArgs = args
  }
  return new Promise((resolvePromise, rejectPromise) => {
    let stdout = '', stderr = '', settled = false
    const child = spawn(command, commandArgs, {cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']})
    child.stdout.on('data', chunk => { stdout += chunk; if (stream) process.stdout.write(chunk) })
    child.stderr.on('data', chunk => { stderr += chunk; if (stream) process.stderr.write(chunk) })
    child.on('error', error => {
      if (!settled) { settled = true; rejectPromise(error) }
    })
    child.on('close', (code, signal) => {
      if (settled) return
      settled = true
      resolvePromise({code, signal, stdout, stderr})
    })
  })
}

function runNode(args, {cwd, env = process.env}) {
  return new Promise(resolvePromise => {
    let stdout = '', stderr = '', settled = false
    const child = spawn(process.execPath, args, {cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']})
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr += chunk })
    child.on('error', error => {
      if (!settled) { settled = true; resolvePromise({code: -1, error, stdout, stderr}) }
    })
    child.on('close', (code, signal) => {
      if (settled) return
      settled = true
      resolvePromise({code, signal, stdout, stderr})
    })
  })
}

export function parseTestSummary(output) {
  const text = String(output || '')
  const read = label => {
    const matches = [...text.matchAll(new RegExp(`(?:^|\\n)\\s*[ℹi]\\s+${label}\\s+(\\d+)\\s*(?:\\n|$)`, 'g'))]
    return matches.length ? Number(matches.at(-1)[1]) : undefined
  }
  const tests = read('tests'), pass = read('pass'), fail = read('fail'), skipped = read('skipped'), todo = read('todo')
  return tests === undefined && pass === undefined && fail === undefined ? null : {tests, pass, fail, skipped, todo}
}

async function runNodeTests(root, files) {
  const result = await runNode(['--test', '--test-reporter=spec', ...files], {cwd: root})
  const summary = parseTestSummary(result.stdout + '\n' + result.stderr)
  const output = tail(result.stdout + '\n' + result.stderr)
  if (!summary) throw new Error(`node --test did not emit a summary (exit ${result.code}) ${output}`)
  if (result.code !== 0 || summary.fail !== 0) {
    const failing = [...new Set([...(result.stdout + '\n' + result.stderr).matchAll(/^✖ (.+?) \([^)]*\)\s*$/gm)]
      .map(match => match[1].trim()).filter(name => name !== 'failing tests'))]
    const names = failing.slice(0, 12).map(name => name.length > 150 ? name.slice(0, 147) + '…' : name).join('; ')
    throw new Error(`node --test exited ${result.code}: tests ${summary.tests}, pass ${summary.pass}, fail ${summary.fail}, skipped ${summary.skipped ?? 0}` +
      (names ? `; failing: ${names}` : ''))
  }
  if (!summary.tests || summary.pass !== summary.tests) throw new Error('unexpected test summary: ' + JSON.stringify(summary))
  return {detail: `${summary.tests} tests passed (${files.join(', ')}); exit 0`, summary}
}

async function buildPackage(root) {
  const started = Date.now()
  const result = await cmdNpm(['run', '--silent', 'package'], {cwd: root})
  const output = (result.stdout + '\n' + result.stderr).trim()
  if (result.code !== 0) throw new Error(`npm run package exited ${result.code}: ${tail(output)}`)
  const verified = /Verified (\d+) ZIP entries/.exec(result.stdout)
  if (!verified) throw new Error('package.py did not report verified ZIP entries: ' + tail(output))
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const sumsPath = join(root, 'dist', `dsh-icode-${pkg.version}.sha256`)
  if (!existsSync(sumsPath)) throw new Error('packaging did not emit ' + sumsPath)
  return {zipEntries: Number(verified[1]), checksum: readFileSync(sumsPath, 'utf8'), ms: Date.now() - started}
}

// ---------------------------------------------------------------------------
// Orchestration.
// ---------------------------------------------------------------------------
const LABEL = {PASS: 'PASS', FAIL: 'FAIL', WARN: 'WARN', SKIP: 'SKIP'}

async function runCheck(ctx, id, title, fn) {
  const started = Date.now()
  let status, detail
  try {
    const value = await fn()
    status = value?.status || 'PASS'
    detail = value?.detail || ''
  } catch (error) {
    status = 'FAIL'
    detail = String(error?.message || error).split(/\r?\n/).join(' | ')
  }
  if (ctx.injectFailures.has(id)) {
    status = 'FAIL'
    detail = 'injected failure via --inject-failure=' + id + (detail ? '; underlying: ' + detail : '')
  }
  const elapsed = Date.now() - started
  const record = {id, title, status, detail, ms: elapsed}
  ctx.results.push(record)
  process.stdout.write(`[${LABEL[status] || status}] ${id} (${elapsed}ms): ${detail}\n`)
  return record
}

function completed(ctx, id) {
  return ctx.results.find(result => result.id === id)?.status === 'PASS'
}

async function runOfflineChecks(ctx) {
  const {root, pkg, engine, opts, python} = ctx
  await runCheck(ctx, 'node-policy', 'Runtime policy', () => nodePolicy(process.versions.node, engine, opts.requireSupportedNode))
  await runCheck(ctx, 'static-manifest', 'Manifest, lock, exports, patch and locales', () => {
    const manifest = checkManifest(root)
    return {detail: manifest.detail}
  })
  await runCheck(ctx, 'static-js', 'Parse all JavaScript sources', () => checkJsSyntax(root))
  await runCheck(ctx, 'static-python', 'Parse all Python sources without an iCode environment', () => {
    if (!python) fail('A standard Python 3 interpreter was not found on PATH for static Python checks')
    return checkPythonSyntax(root, python)
  })
  await runCheck(ctx, 'package-build', 'Build npm archive and ready-to-run ZIP', async () => {
    const build = await buildPackage(root)
    ctx.build = build
    return {detail: `package.py verified ${build.zipEntries} ZIP entries and emitted tgz/zip/sha256 (${build.ms}ms)`}
  })
  await runCheck(ctx, 'package-artifacts', 'Verify SHA-256 bindings and tgz members independently', () => {
    if (!completed(ctx, 'package-build')) fail('not run: package-build did not pass')
    return verifyPackageArtifacts(root, pkg)
  })
  await runCheck(ctx, 'package-reproducible', 'Repeat packaging and compare exact output hashes', async () => {
    if (!completed(ctx, 'package-build')) fail('not run: package-build did not pass')
    const second = await buildPackage(root)
    if (second.checksum !== ctx.build.checksum) fail('two consecutive npm run package outputs differ')
    const result = verifyPackageArtifacts(root, pkg)
    return {detail: `second build verified ${second.zipEntries} ZIP entries; exact sha256 manifests identical; ${result.detail}`}
  })
  await runCheck(ctx, 'tests-core', 'Existing dependency-free node tests', () => runNodeTests(root, CORE_TESTS))
  await runCheck(ctx, 'tests-ci', 'CI harness auxiliary tests (tests/ci)', async () => {
    const files = existsSync(join(root, 'tests', 'ci'))
      ? readdirSync(join(root, 'tests', 'ci')).filter(name => name.endsWith('.test.js')).sort().map(name => 'tests/ci/' + name)
      : []
    if (!files.length) fail('no tests/ci/*.test.js auxiliary tests found')
    return runNodeTests(root, files)
  })
}

function probePlaywright() {
  try {
    createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright')
    return {ok: true, detail: 'Playwright module is installed'}
  } catch (error) {
    return {ok: false, detail: error.code === 'MODULE_NOT_FOUND' ? 'Playwright is not installed (set PLAYWRIGHT_MODULE only if you have it)' : error.message.split(/\r?\n/)[0]}
  }
}

function inspectNativeEnvironment() {
  const env = {}
  try { env.dshCli = findCli() } catch (error) { env.dshCliError = error.message }
  try { env.desktop = findDesktop() } catch (error) { env.desktopError = error.message }
  try { env.icode = pythonPath() } catch (error) { env.icodeError = error.message }
  env.playwright = probePlaywright()
  return env
}

async function runFull(ctx) {
  const {root, opts} = ctx
  await runOfflineChecks(ctx)
  const env = ctx.env = inspectNativeEnvironment()
  process.stdout.write('\nNative environment (full only):\n')
  process.stdout.write(`  DSH CLI: ${env.dshCli || 'NOT RESOLVED — ' + env.dshCliError}\n`)
  process.stdout.write(`  installed iCode Python: ${env.icode || 'NOT FOUND — ' + env.icodeError}\n`)
  process.stdout.write(`  DSH Desktop: ${env.desktop ? env.desktop.exe + ' (wrapper CLI ' + env.desktop.cli + ')' : 'NOT FOUND — ' + env.desktopError}\n`)
  process.stdout.write(`  Playwright: ${env.playwright.ok ? env.playwright.detail : 'NOT INSTALLED — ' + env.playwright.detail}\n\n`)

  await runCheck(ctx, 'npm-test', 'Existing complete npm test (native iCode / DSH tests are reported, never skipped)', async () => {
    process.stdout.write('--- npm test output (live) ---\n')
    // `npm run test` invokes the identical package.json script. Using the run
    // subcommand also works with portable Node distributions whose npm lacks
    // the optional `npm test` lifecycle shim (observed with npm 11.19.1).
    const result = await cmdNpm(['run', 'test'], {cwd: root, stream: true})
    process.stdout.write('--- npm test output end ---\n')
    const summary = parseTestSummary(result.stdout + '\n' + result.stderr)
    const counts = summary
      ? `tests ${summary.tests}, pass ${summary.pass}, fail ${summary.fail}, skipped ${summary.skipped ?? 0}`
      : 'test summary unavailable in output'
    if (result.code !== 0 || !summary || summary.fail > 0 || summary.pass !== summary.tests) {
      throw new Error(`npm test exited ${result.code}: ${counts}`)
    }
    return {detail: `npm test exit 0: ${counts}`}
  })

  await runCheck(ctx, 'entry-tui', 'Real installed iCode TUI reference (npm run test:tui)', async () => {
    if (!env.icode) return {status: 'SKIP', detail: 'environment missing: ' + env.icodeError}
    const result = await runNode(['tests/tui.js'], {cwd: root})
    const output = (result.stdout + result.stderr).trim()
    if (result.code !== 0 || !/TUI reference complete/.test(output)) {
      throw new Error(`tests/tui.js exited ${result.code}: ${tail(output || result.error?.message)}`)
    }
    return {detail: 'real iCode TUI reference exited 0 and reported TUI reference complete'}
  })

  await runCheck(ctx, 'entry-browser', 'Real DSH Web + Chromium + iCode browser acceptance (npm run test:browser)', async () => {
    const missing = []
    if (!env.playwright.ok) missing.push('Playwright')
    if (!env.dshCli) missing.push('compatible DSH CLI (findCli failed)')
    if (!env.icode) missing.push('installed iCode Python')
    if (missing.length) return {status: 'SKIP', detail: 'environment missing: ' + missing.join(', ') + '; not counted as passed'}
    process.stdout.write('--- npm run test:browser output (live) ---\n')
    const result = await cmdNpm(['run', 'test:browser'], {cwd: root, stream: true})
    process.stdout.write('--- npm run test:browser output end ---\n')
    if (result.code !== 0) throw new Error(`npm run test:browser exited ${result.code}`)
    return {detail: 'all existing browser acceptance suites exited 0'}
  })

  await runCheck(ctx, 'entry-desktop', 'Real installed DSH Desktop + Playwright Electron (npm run test:desktop)', async () => {
    const missing = []
    if (process.platform !== 'win32') missing.push('Windows (Desktop acceptance is Windows-only)')
    if (!env.playwright.ok) missing.push('Playwright')
    if (!env.desktop) missing.push('installed DSH Desktop (findDesktop failed)')
    if (!env.icode) missing.push('installed iCode Python')
    if (missing.length) return {status: 'SKIP', detail: 'environment missing: ' + missing.join(', ') + '; not counted as passed'}
    process.stdout.write('--- npm run test:desktop output (live) ---\n')
    const result = await cmdNpm(['run', 'test:desktop'], {cwd: root, stream: true})
    process.stdout.write('--- npm run test:desktop output end ---\n')
    if (result.code !== 0) throw new Error(`npm run test:desktop exited ${result.code}`)
    return {detail: 'real Windows Desktop acceptance exited 0'}
  })
}

async function runWave1(ctx) {
  const {root} = ctx
  await runOfflineChecks(ctx)
  await runCheck(ctx, 'wave1-client-guards', 'Independent client guards: P0-04 / P1-01 / DSH-INT-05 contract', () =>
    runNodeTests(root, ['tests/compat/wave1-client-guards.test.js']))
  await runCheck(ctx, 'wave1-platform-contracts', 'Independent platform checks: version, CLI, host inject, DOM markers, static guards', () =>
    runNodeTests(root, ['tests/compat/wave1-platform.test.js']))
  await runCheck(ctx, 'wave1-icode-native', 'Independent real iCode 0.43 acceptance: diff/rollback/fork, approval modes, API probe', () =>
    runNodeTests(root, ['tests/compat/wave1-icode-native.test.js']))
  await runCheck(ctx, 'wave1-evidence', 'Round-3 residual evidence: Host HTTP/WS boundaries, file-scope boundaries, real boot shortcuts', () =>
    runNodeTests(root, ['tests/compat/wave1-evidence.test.js']))
  await runCheck(ctx, 'wave1-transport-faults', 'Round-4 client/transport fault injection: primitives, storage, anchors, Desktop bridge, route guards', () =>
    runNodeTests(root, ['tests/compat/wave1-transport-faults.test.js']))
  await runCheck(ctx, 'wave2-final-regression', 'Final Wave2 independent regression: Config schema, launcher/profile gates, packaging, view lock, safe-mode gate, native editor/backend edges', () =>
    runNodeTests(root, ['tests/compat/wave2-final-regression.test.js']))
}

function printSummary(ctx, passed) {
  const counts = {PASS: 0, FAIL: 0, WARN: 0, SKIP: 0}
  for (const result of ctx.results) counts[result.status] = (counts[result.status] || 0) + 1
  process.stdout.write('\nSummary (' + ctx.opts.suite + '):\n')
  for (const result of ctx.results) process.stdout.write(`  ${LABEL[result.status] || result.status}  ${result.id}  ${result.detail}\n`)
  process.stdout.write(`  passed ${counts.PASS}, failed ${counts.FAIL}, warnings ${counts.WARN}, skipped/blocked ${counts.SKIP}\n`)
  process.stdout.write(`Result: ${passed ? 'PASS' : 'FAIL'} (${passed ? 'warnings do not force failure' : 'all failures and environment-blocked checks are listed above'})\n`)
}

export async function run(argv) {
  let opts
  try {
    opts = parseArgs(argv)
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write('verify: ' + error.message + '\n\n' + USAGE + '\n')
      return 2
    }
    throw error
  }
  if (opts.help) {
    process.stdout.write(USAGE + '\n')
    return 0
  }
  const root = ROOT
  let python
  try { python = findPython() } catch {}
  const ctx = {
    root, opts, python, engine: undefined, results: [], injectFailures: new Set(opts.injectFailures),
  }
  try {
    ctx.pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
    ctx.engine = ctx.pkg.engines?.node
  } catch (error) {
    process.stderr.write('verify: cannot read package.json: ' + error.message + '\n')
  }
  process.stdout.write(`dsh-icode verify — suite ${opts.suite}\nroot ${root}; ${process.platform} ${process.arch}; Node v${process.versions.node}; engines ${ctx.engine || 'UNREADABLE'}\n`)
  if (!opts.requireSupportedNode && ctx.engine && !satisfies(process.versions.node, ctx.engine)) {
    process.stdout.write('Runtime warning: this Node version is outside package.json engines. Offline checks below do not declare it supported; see docs/compat/CI.md.\n')
  }
  process.stdout.write('\n')
  if (opts.suite === 'offline') await runOfflineChecks(ctx)
  else if (opts.suite === 'full') await runFull(ctx)
  else if (opts.suite === 'wave1') await runWave1(ctx)
  const counts = {PASS: 0, FAIL: 0, WARN: 0, SKIP: 0}
  for (const result of ctx.results) counts[result.status] = (counts[result.status] || 0) + 1
  const passed = counts.FAIL === 0 && counts.SKIP === 0
  printSummary(ctx, passed)
  return passed ? 0 : 1
}

export async function main(argv = process.argv.slice(2)) {
  try {
    return await run(argv)
  } catch (error) {
    process.stderr.write('verify: unexpected failure: ' + (error?.stack || error) + '\n')
    return 1
  }
}

const invokedPath = process.argv[1] ? realpathSync.native(resolve(process.argv[1])) : ''
let thisPath = ''
try { thisPath = realpathSync.native(fileURLToPath(import.meta.url)) } catch {}
if (invokedPath && thisPath && invokedPath === thisPath) {
  process.exitCode = await main()
}
