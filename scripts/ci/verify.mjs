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
  existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync,
  rmSync, statSync,
} from 'node:fs'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import {dirname, extname, join, relative, resolve, sep} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {gunzipSync} from 'node:zlib'
import {findCli, parseSupportedDshVersions, root as repoRoot} from '../../scripts/dsh.js'
import {findDesktop} from '../../scripts/desktop.js'
import {compareSemver, parseSemver, satisfiesSemver} from '../runtime.js'
import {pythonPath} from '../../src/worker.js'

export const ROOT = resolve(repoRoot)
export const SUITES = ['offline', 'full', 'wave1']
export const CORE_TESTS = [
  'tests/client.test.js',
  'tests/tools.test.js',
  'tests/compat.test.js',
  'tests/review-fixes.test.js',
  'tests/frontend-i18n.test.js',
  'tests/wave2-dsh.test.js',
]
export const COMPAT_OFFLINE_TESTS = [
  'tests/compat/wave1-client-guards.test.js',
  'tests/compat/wave1-evidence.test.js',
  'tests/compat/wave1-transport-faults.test.js',
]
export const OFFLINE_CHECK_IDS = [
  'node-policy', 'static-manifest', 'static-js', 'static-python', 'static-repo',
  'package-build', 'package-artifacts', 'package-reproducible', 'release-dry-run',
  'tests-core', 'tests-compat-offline', 'tests-ci',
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
// Runtime policy: delegates SemVer parsing, comparison and range checks to the
// single shared evaluator in scripts/runtime.js.
// ---------------------------------------------------------------------------
export function parseVersion(value) {
  const parsed = parseSemver(value)
  if (!parsed) throw new Error('Not a numeric Node version: ' + value)
  return parsed.core
}

export function compareVersions(a, b) {
  return compareSemver(a, b)
}

/** Supports the comparator forms used by engines: ||, ^, ~, >=, >, <=, <, =, bare. */
export function satisfies(version, range) {
  if (!parseSemver(version)) throw new Error('Not a numeric Node version: ' + version)
  return satisfiesSemver(version, range)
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
  const pkgDeps = pkg.dependencies && typeof pkg.dependencies === 'object' ? pkg.dependencies : {}
  const lockDeps = lock.packages[''].dependencies && typeof lock.packages[''].dependencies === 'object'
    ? lock.packages[''].dependencies : {}
  if (Object.keys(lockDeps).length !== Object.keys(pkgDeps).length) {
    fail('package-lock.json root dependencies differ from package.json')
  }
  for (const [name, version] of Object.entries(pkgDeps)) {
    if (lockDeps[name] !== version) fail(`package-lock.json root dependency ${name} differs from package.json`)
    if (lock.packages['node_modules/' + name]?.version !== version) fail(`package-lock.json entry for ${name} differs from package.json`)
  }
  if (typeof pkg.engines?.node !== 'string' || !pkg.engines.node.trim()) fail('package.json engines.node is missing')
  satisfies(String(process.versions.node), pkg.engines.node) // syntax check the actual declared range
  const dshVersions = parseSupportedDshVersions(pkg.engines?.dsh)
  if (pkg.bundleDependencies !== undefined) {
    if (!Array.isArray(pkg.bundleDependencies)) fail('package.json bundleDependencies must be an array')
    for (const dep of pkg.bundleDependencies) {
      if (!Object.hasOwn(pkgDeps, dep)) fail(`bundleDependencies entry "${dep}" is missing from dependencies`)
    }
  }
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
  const iconBytes = readFileSync(join(root, 'icon.svg'))
  if (iconBytes.length === 0 || iconBytes.length > 32 * 1024) fail(`icon.svg size ${iconBytes.length} B exceeds DSH 32 KiB limit`)
  if (!iconBytes.toString('utf8').includes('<svg')) fail('icon.svg does not appear to be valid SVG')
  let locales = 0
  for (const name of readdirSync(join(root, 'locale'))) {
    if (!name.endsWith('.json')) continue
    const locale = readJson(join(root, 'locale', name))
    if (!locale || typeof locale !== 'object' || Array.isArray(locale) || Object.keys(locale).length === 0) fail('locale ' + name + ' is empty or invalid')
    if (typeof locale.meta?.detail === 'string' && locale.meta.detail.trim()) {
      if (!existsSync(join(root, locale.meta.detail))) fail(`locale ${name} meta.detail target missing: ${locale.meta.detail}`)
    }
    locales++
  }
  if (!locales) fail('no locale JSON files found')
  const patchPath = pkg.dsh?.bundle?.patch
  if (typeof patchPath !== 'string' || !existsSync(join(root, patchPath))) fail('dsh.bundle.patch target is missing')
  const patch = readFileSync(join(root, patchPath), 'utf8')
  if (!/^\s*-\s+insert:/m.test(patch) || !patch.includes('dsh-icode')) fail(patchPath + ' does not describe the dsh-icode bundle')
  if (pkg.dsh?.client?.platform !== 'web') fail('dsh.client.platform must be web')
  if (!Array.isArray(pkg.dsh?.client?.inject) || pkg.dsh.client.inject.length === 0 || pkg.dsh.client.inject.some(v => typeof v !== 'string' || !v.trim())) {
    fail('dsh.client.inject must be a non-empty array of strings')
  }
  if (!pkg.scripts || typeof pkg.scripts !== 'object') fail('package.json scripts is missing')
  if (!pkg.scripts.test || !pkg.scripts.package) fail('package.json test/package scripts are missing')
  // Cross-file DSH pin consistency when transport-contract.js is present.
  const contractPath = join(root, 'src', 'transport-contract.js')
  if (existsSync(contractPath)) {
    const contractText = readFileSync(contractPath, 'utf8')
    const match = /\bdshVersion:\s*['"]([^'"]+)['"]/.exec(contractText)
    if (!match || !dshVersions.includes(match[1])) {
      fail(`src/transport-contract.js dshVersion (${match?.[1] || 'missing'}) disagrees with engines.dsh (${dshVersions.join(' || ')})`)
    }
  }
  return {pkg, detail: `manifest ${pkg.name}@${pkg.version}, Node ${pkg.engines.node}, DSH ${dshVersions.join(' || ')}, lock/exports/icon/locale (${locales} JSON files)/bundle patch consistent`}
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

/** Verify every static relative ESM import/re-export resolves inside root. */
export function checkJsRelativeImports(root, files = listFiles(root, ['.js', '.mjs', '.cjs'])) {
  const checked = []
  const patterns = [
    /^\s*import\s+['"](\.[^'"]+)['"]/gm,
    /^\s*(?:import|export)\b\s*(?:type\s+)?(?:[A-Za-z_$][\w$]*\s*,\s*)?(?:\{[^;{}]*\}\s*|\*(?:\s+as\s+[A-Za-z_$][\w$]*)?\s+|[A-Za-z_$][\w$]*\s+)from\s*['"](\.[^'"]+)['"]/gm,
    /\bimport\s*\(\s*['"](\.[^'"]+)['"]\s*\)/g,
  ]
  const cleanRoot = resolve(root)
  const rootPrefix = cleanRoot.endsWith(sep) ? cleanRoot : cleanRoot + sep
  for (const file of files) {
    const src = readFileSync(join(root, file), 'utf8')
    const stripped = src
      .replace(/\/\*[\s\S]*?\*\//g, block => block.replace(/[^\n]/g, ' '))
      .replace(/^\s*\/\/.*$/gm, '')
    const dir = dirname(join(root, file))
    for (const pattern of patterns) {
      pattern.lastIndex = 0
      for (const match of stripped.matchAll(pattern)) {
        const spec = match[1]
        if (!spec || spec.includes('${')) continue
        const target = resolve(dir, spec)
        if (target !== cleanRoot && !target.startsWith(rootPrefix)) {
          fail(`relative import "${spec}" in ${file} escapes package root`)
        }
        if (!existsSync(target) || !statSync(target).isFile()) {
          fail(`unresolved relative import "${spec}" in ${file}`)
        }
        checked.push(`${file} -> ${spec}`)
      }
    }
  }
  return checked.length
}

/** Verify styles[] and scripts[] loaded by src/index.js all exist in src/. */
export function checkIndexAssets(root) {
  const indexPath = join(root, 'src', 'index.js')
  if (!existsSync(indexPath)) return {styles: 0, scripts: 0}
  const src = readFileSync(indexPath, 'utf8')
  const counts = {styles: 0, scripts: 0}
  for (const key of ['styles', 'scripts']) {
    const match = new RegExp(`const\\s+${key}\\s*=\\s*\\[([\\s\\S]*?)\\]`).exec(src)
    if (!match) fail(`src/index.js missing ${key} asset declaration`)
    const items = [...match[1].matchAll(/['"]([^'"]+)['"]/g)].map(m => m[1])
    if (!items.length) fail(`src/index.js ${key} asset list is empty`)
    for (const item of items) {
      const target = join(root, 'src', item)
      if (!existsSync(target) || !statSync(target).isFile()) {
        fail(`src/index.js ${key} entry missing: src/${item}`)
      }
    }
    counts[key] = items.length
  }
  return counts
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
  const importCount = checkJsRelativeImports(root, files)
  const assets = checkIndexAssets(root)
  const assetNote = assets.styles || assets.scripts ? `, index assets ${assets.styles} CSS/${assets.scripts} JS` : ''
  return {detail: `node --check --input-type=module passed for ${files.length} JS files (${importCount} relative imports resolved${assetNote}; no node_modules/dist)`}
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
  'import ast, os, re, sys, tokenize, warnings',
  'root = sys.argv[1]',
  'files = sys.argv[2:]',
  'bad = []',
  'for path in files:',
  '    try:',
  '        with tokenize.open(path) as stream:',
  '            source = stream.read()',
  '        with warnings.catch_warnings():',
  '            warnings.simplefilter("error", SyntaxWarning)',
  '            ast.parse(source, filename=path)',
  '            compile(source, path, "exec")',
  '    except (SyntaxError, SyntaxWarning) as error:',
  '        lineno = getattr(error, "lineno", "?")',
  '        msg = getattr(error, "msg", str(error))',
  '        bad.append(f"{path}:{lineno}: {type(error).__name__}: {msg}")',
  'if bad:',
  '    print("\\n".join(bad), file=sys.stderr)',
  '    sys.exit(1)',
  'backend_dir = os.path.join(root, "backend")',
  'extras = []',
  'if os.path.isdir(backend_dir):',
  '    sys.path.insert(0, backend_dir)',
  '    if os.path.isfile(os.path.join(backend_dir, "i18n_catalog.py")):',
  '        import i18n_catalog',
  '        cjk = re.compile(r"[\\u3000-\\u303f\\u3400-\\u9fff\\uff01-\\uff60\\uffe0-\\uffef]")',
  '        for name in ("EXACT", "PHRASES"):',
  '            table = getattr(i18n_catalog, name, None)',
  '            if not isinstance(table, dict) or not table:',
  '                raise SystemExit(f"backend/i18n_catalog.py {name} must be a non-empty dict")',
  '            for k, v in table.items():',
  '                if not isinstance(k, str) or not k or not isinstance(v, str) or not v.strip():',
  '                    raise SystemExit(f"backend/i18n_catalog.py {name} has empty entry for {k!r}")',
  '                if cjk.search(v):',
  '                    raise SystemExit(f"backend/i18n_catalog.py {name} English value leaked CJK: {v!r}")',
  '        extras.append(f"i18n_catalog {len(i18n_catalog.EXACT)}+{len(i18n_catalog.PHRASES)}")',
  '    if os.path.isfile(os.path.join(backend_dir, "compat.py")):',
  '        import compat',
  '        if not compat.EXPECTED_VERSION or compat.EXPECTED_VERSION not in compat.SUPPORTED_VERSIONS:',
  '            raise SystemExit("backend/compat.py EXPECTED_VERSION/SUPPORTED_VERSIONS inconsistent")',
  '        stmts = list(compat._import_statements())',
  '        if len(stmts) < 50:',
  '            raise SystemExit(f"backend/compat.py _import_statements returned too few entries: {len(stmts)}")',
  '        extras.append(f"compat {compat.EXPECTED_VERSION}/{len(stmts)} imports")',
  '    for mod_name in ("viewlock", "archive_view"):',
  '        if os.path.isfile(os.path.join(backend_dir, mod_name + ".py")):',
  '            __import__(mod_name)',
  '            extras.append(mod_name)',
  'suffix = (" | " + ", ".join(extras)) if extras else ""',
  'print(f"parsed {len(files)} Python files{suffix}")',
].join('\n')

export function checkPythonSyntax(root, python = findPython()) {
  const files = listFiles(root, ['.py'])
  if (!files.some(file => file === 'scripts/package.py') || !files.some(file => file === 'backend/main.py')) {
    fail('Python source discovery is incomplete')
  }
  const result = spawnSync(python.command, ['-I', '-B', '-X', 'utf8', '-', root, ...files.map(file => join(root, file))], {
    cwd: root, input: PYTHON_PARSE, encoding: 'utf8', windowsHide: true, timeout: 30000,
  })
  if (result.error || result.status !== 0) {
    fail('static Python parse failed: ' + ((result.stderr || result.error?.message || '') + ' ' + (result.stdout || '')).trim())
  }
  const match = /parsed (\d+) Python files(.*)$/.exec(result.stdout.trim())
  const count = Number(match?.[1])
  if (count !== files.length) fail('Python source discovery count mismatch')
  return {detail: `compile/SyntaxWarning=error passed for ${files.length} Python files${match?.[2] || ''}; interpreter ${python.version}`}
}

/** Extract all run: command bodies from a GitHub Actions workflow YAML text. */
export function extractWorkflowRunBlocks(yml) {
  const lines = String(yml || '').split(/\r?\n/)
  const blocks = []
  for (let i = 0; i < lines.length; i++) {
    const match = /^(\s*)(?:-\s+)?run:\s*(.*)$/.exec(lines[i])
    if (!match) continue
    const baseIndent = match[1].length + (lines[i].trimStart().startsWith('- ') ? 2 : 0)
    const rest = match[2].trim()
    if (/^[|>][+-]?$/.test(rest)) {
      const body = []
      let j = i + 1
      for (; j < lines.length; j++) {
        const next = lines[j]
        if (!next.trim()) { body.push(''); continue }
        const indent = /^(\s*)/.exec(next)[1].length
        if (indent <= baseIndent) break
        body.push(next)
      }
      blocks.push(body.join('\n'))
      i = j - 1
    } else if (rest) {
      blocks.push(rest)
    }
  }
  return blocks
}

/** Extract top-level job definitions from a GitHub Actions workflow YAML text. */
export function extractWorkflowJobs(yml) {
  const lines = String(yml || '').split(/\r?\n/)
  const jobs = []
  let inJobs = false
  let jobIndent = null
  let current = null
  for (const line of lines) {
    if (!inJobs) {
      if (/^jobs:\s*(?:#.*)?$/.test(line)) inJobs = true
      continue
    }
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) {
      if (current) current.lines.push(line)
      continue
    }
    const indent = /^(\s*)/.exec(line)[1].length
    if (indent === 0) break
    if (jobIndent === null) jobIndent = indent
    if (indent === jobIndent) {
      const match = /^([A-Za-z0-9_-]+):\s*(?:#.*)?$/.exec(trimmed)
      if (match) {
        current = {name: match[1], indent, lines: []}
        jobs.push(current)
      }
      continue
    }
    if (current && indent > jobIndent) current.lines.push(line)
  }
  return jobs
}

function jobHasTimeoutMinutes(job) {
  let propIndent = null
  for (const line of job.lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const indent = /^(\s*)/.exec(line)[1].length
    if (propIndent === null || indent < propIndent) propIndent = indent
  }
  if (propIndent === null) return false
  return job.lines.some(line => {
    const indent = /^(\s*)/.exec(line)[1].length
    return indent === propIndent && /^timeout-minutes:\s*[1-9]\d*(?:\s*#.*)?$/.test(line.trim())
  })
}

const MATRIX_VERSION_RE = /^['"]?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)['"]?(?:\s*#.*)?$/

/** Extract explicit Node versions declared under strategy.matrix node/node-version lists. */
export function extractWorkflowMatrixNodeVersions(yml) {
  const lines = String(yml || '').split(/\r?\n/)
  const versions = []
  let matrixIndent = null
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const indent = /^(\s*)/.exec(line)[1].length
    if (matrixIndent !== null && indent <= matrixIndent) matrixIndent = null
    if (matrixIndent === null) {
      if (/^matrix:\s*(?:#.*)?$/.test(trimmed)) matrixIndent = indent
      continue
    }
    const keyMatch = /^(?:-\s+)?(?:node|node-version):\s*(.*)$/.exec(trimmed)
    if (!keyMatch) continue
    const rest = keyMatch[1].replace(/\s+#.*$/, '').trim()
    if (rest.startsWith('[')) {
      for (const m of rest.matchAll(/['"]?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)['"]?/g)) versions.push(m[1])
      continue
    }
    if (rest) {
      const scalar = MATRIX_VERSION_RE.exec(rest)
      if (scalar) versions.push(scalar[1])
      continue
    }
    const keyIndent = indent
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j]
      const nextTrimmed = next.trim()
      if (!nextTrimmed || nextTrimmed.startsWith('#')) continue
      const nextIndent = /^(\s*)/.exec(next)[1].length
      if (nextIndent < keyIndent) break
      if (nextIndent === keyIndent && !nextTrimmed.startsWith('-')) break
      const itemMatch = /^-\s+(.*)$/.exec(nextTrimmed)
      if (!itemMatch) break
      const ver = MATRIX_VERSION_RE.exec(itemMatch[1].trim())
      if (ver) versions.push(ver[1])
      i = j
    }
  }
  return versions
}

/** Validate repo-wide JSON, .cmd CRLF/BOM, cross-file version pins, Markdown links, workflow YAML/security and secret hygiene. */
export function checkRepoHygiene(root, python = null) {
  const pkg = readJson(join(root, 'package.json'))
  const dshVersions = parseSupportedDshVersions(pkg.engines?.dsh)

  // 1. All JSON files across the repo must parse cleanly.
  const jsonFiles = listFiles(root, ['.json'])
  if (!jsonFiles.includes('package.json') || !jsonFiles.includes('package-lock.json')) {
    fail('JSON discovery missed core manifests')
  }
  for (const rel of jsonFiles) readJson(join(root, rel))

  // 2. Windows .cmd launchers: no UTF-8 BOM, CRLF line endings only.
  const cmdFiles = ['start.cmd', 'start-desktop.cmd']
  for (const rel of cmdFiles) {
    const full = join(root, rel)
    if (!existsSync(full)) fail(`missing Windows launcher: ${rel}`)
    const raw = readFileSync(full)
    if (raw.length >= 3 && raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf) {
      fail(`${rel} must not contain a UTF-8 BOM`)
    }
    let hasCrlf = false
    for (let i = 0; i < raw.length; i++) {
      if (raw[i] === 0x0a) {
        if (i === 0 || raw[i - 1] !== 0x0d) fail(`${rel} must use CRLF line endings (found bare LF)`)
        hasCrlf = true
      }
    }
    if (!hasCrlf) fail(`${rel} appears empty or single-line without CRLF`)
  }

  // 3. Cross-file version pin consistency (prepare-native-hosted.ps1, backend/compat.py, workflows).
  const ps1Path = join(root, 'scripts', 'ci', 'prepare-native-hosted.ps1')
  const compatPyPath = join(root, 'backend', 'compat.py')
  if (existsSync(ps1Path) && existsSync(compatPyPath)) {
    const ps1 = readFileSync(ps1Path, 'utf8')
    const compatPy = readFileSync(compatPyPath, 'utf8')
    const pin = key => new RegExp(`^\\s*${key}\\s*=\\s*'([^']+)'`, 'm').exec(ps1)?.[1]
    const psNode = pin('Node')
    const psDsh = pin('DshVersion')
    const psDesktop = pin('DesktopVersion')
    const psIcode = pin('ICodeVersion')
    const compatIcode = /^EXPECTED_VERSION\s*=\s*"([^"]+)"/m.exec(compatPy)?.[1]
    if (!psNode || !satisfies(psNode, pkg.engines.node)) {
      fail(`prepare-native-hosted.ps1 Node pin (${psNode || 'missing'}) does not satisfy engines.node (${pkg.engines.node})`)
    }
    if (!psDsh || !dshVersions.includes(psDsh)) {
      fail(`prepare-native-hosted.ps1 DshVersion (${psDsh || 'missing'}) disagrees with engines.dsh (${dshVersions.join(' || ')})`)
    }
    if (!psDesktop || !dshVersions.includes(psDesktop)) {
      fail(`prepare-native-hosted.ps1 DesktopVersion (${psDesktop || 'missing'}) disagrees with engines.dsh (${dshVersions.join(' || ')})`)
    }
    if (!psIcode || !compatIcode || psIcode !== compatIcode) {
      fail(`prepare-native-hosted.ps1 ICodeVersion (${psIcode || 'missing'}) disagrees with backend/compat.py EXPECTED_VERSION (${compatIcode || 'missing'})`)
    }
  }

  // 4. User-facing Markdown relative links and images must resolve.
  const docsToCheck = ['README.md', 'docs/DETAIL.md', 'docs/DETAIL.en.md', 'docs/COVERAGE.md', 'docs/ACCEPTANCE.md', 'docs/ENTRY-AUDIT.md']
    .filter(rel => existsSync(join(root, rel)))
  let mdLinks = 0
  for (const rel of docsToCheck) {
    const full = join(root, rel)
    const stripped = readFileSync(full, 'utf8')
      .replace(/```[\s\S]*?```/g, '')
      .replace(/`[^`\n]+`/g, '')
    for (const match of stripped.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g)) {
      const rawHref = match[1]
      if (/^(?:https?:|mailto:|data:|#)/i.test(rawHref)) continue
      const targetRel = rawHref.split('#', 1)[0].split('?', 1)[0]
      if (!targetRel) continue
      const target = resolve(dirname(full), targetRel)
      if (!existsSync(target)) fail(`broken Markdown link in ${rel}: ${rawHref}`)
      mdLinks++
    }
  }

  // 5. GitHub workflow & cordis.patch.yml YAML validity + security hygiene.
  const workflowDir = join(root, '.github', 'workflows')
  const workflows = existsSync(workflowDir)
    ? readdirSync(workflowDir).filter(name => /\.ya?ml$/i.test(name)).sort().map(name => `.github/workflows/${name}`)
    : []
  const yamlFiles = [...workflows, ...(existsSync(join(root, 'cordis.patch.yml')) ? ['cordis.patch.yml'] : [])]
  let yamlParsedWithPyYaml = false
  if (python && yamlFiles.length) {
    const yamlCheck = [
      'import sys',
      'try:',
      '    import yaml',
      'except ImportError:',
      '    print("NO_PYYAML")',
      '    sys.exit(0)',
      'class CordisSafeLoader(yaml.SafeLoader):',
      '    pass',
      'CordisSafeLoader.add_constructor("tag:yaml.org,2002:js", lambda loader, node: loader.construct_scalar(node))',
      'for path in sys.argv[1:]:',
      '    with open(path, "r", encoding="utf-8") as fh:',
      '        data = yaml.load(fh, Loader=CordisSafeLoader)',
      '    if data is None:',
      '        raise SystemExit(f"empty YAML: {path}")',
      'print(f"PYYAML_OK {len(sys.argv) - 1}")',
    ].join('\n')
    const res = spawnSync(python.command, ['-I', '-B', '-X', 'utf8', '-', ...yamlFiles.map(rel => join(root, rel))], {
      cwd: root, input: yamlCheck, encoding: 'utf8', windowsHide: true, timeout: 15000,
    })
    if (res.error || res.status !== 0) {
      fail('YAML syntax check failed: ' + ((res.stderr || res.error?.message || '') + ' ' + (res.stdout || '')).trim())
    }
    yamlParsedWithPyYaml = res.stdout.includes('PYYAML_OK')
  }
  for (const rel of workflows) {
    const text = readFileSync(join(root, rel), 'utf8')
    if (/^\t/m.test(text)) fail(`${rel} contains tab indentation`)
    if (!/^permissions:\s*\r?\n\s+contents:\s*read\b/m.test(text)) {
      fail(`${rel} must declare top-level least-privilege "permissions: contents: read"`)
    }
    if (/^permissions:\s*(?:write-all|\r?\n\s+contents:\s*write)/m.test(text)) {
      fail(`${rel} must not grant write permissions at workflow top level`)
    }
    const checkoutCount = (text.match(/uses:\s*actions\/checkout@/g) || []).length
    const noPersistCount = (text.match(/persist-credentials:\s*false/g) || []).length
    if (checkoutCount > 0 && noPersistCount !== checkoutCount) {
      fail(`${rel} has ${checkoutCount} checkout step(s) but only ${noPersistCount} set persist-credentials: false`)
    }
    const jobs = extractWorkflowJobs(text)
    if (!jobs.length) fail(`${rel} must declare at least one job`)
    for (const job of jobs) {
      if (!jobHasTimeoutMinutes(job)) {
        fail(`${rel} job "${job.name}" must declare timeout-minutes`)
      }
    }
    for (const block of extractWorkflowRunBlocks(text)) {
      if (/\$\{\{\s*(?:inputs\.|github\.ref_name|github\.event\.)/.test(block)) {
        fail(`${rel} interpolates untrusted GitHub expression directly inside a run: block`)
      }
    }
    for (const match of text.matchAll(/^\s+node-version:\s*['"]?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)['"]?/gm)) {
      if (!satisfies(match[1], pkg.engines.node)) {
        fail(`${rel} uses Node ${match[1]} outside package.json engines.node (${pkg.engines.node})`)
      }
    }
    for (const version of extractWorkflowMatrixNodeVersions(text)) {
      if (!satisfies(version, pkg.engines.node)) {
        fail(`${rel} matrix Node ${version} is outside package.json engines.node (${pkg.engines.node})`)
      }
    }
  }

  // 6. Secret-pattern hygiene across runtime/script/workflow files.
  const secretPatterns = [
    new RegExp('\\bgh' + 'p_[A-Za-z0-9]{36}\\b'),
    new RegExp('\\bgithub_' + 'pat_[A-Za-z0-9_]{30,}\\b'),
    new RegExp('\\bnp' + 'm_[A-Za-z0-9]{36}\\b'),
    new RegExp('-----BEGIN (?:RSA |EC |OPENSSH )?' + 'PRIVATE KEY-----'),
  ]
  const scanFiles = [
    ...listFiles(root, ['.js', '.mjs', '.cjs', '.py', '.ps1', '.cmd', '.json', '.yml', '.yaml'])
      .filter(rel => /^(?:src|backend|scripts)\//.test(rel) || !rel.includes('/')),
    ...workflows,
  ]
  for (const rel of scanFiles) {
    const content = readFileSync(join(root, rel), 'utf8')
    for (const pattern of secretPatterns) {
      if (pattern.test(content)) fail(`potential secret credential matched in ${rel}`)
    }
  }

  return {
    detail: `${jsonFiles.length} JSON valid, ${cmdFiles.length} CRLF .cmd valid, ${docsToCheck.length} docs (${mdLinks} links) valid, ${workflows.length} workflow(s) ${yamlParsedWithPyYaml ? 'YAML+security' : 'security'} clean, ${scanFiles.length} files secret-free`,
  }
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
  'package.json', 'src/index.js', 'src/client.js', 'backend/main.py',
  'tests/fixtures/echo/package.json', 'tests/run-web.js', 'docs/DETAIL.md', 'docs/COVERAGE.md',
  'start.cmd', 'start-desktop.cmd', 'scripts/ci/verify.mjs', 'tests/ci/verify.test.js',
]

const ZIP_VERIFY_PY = [
  'import sys, zipfile',
  'zip_path, prefix = sys.argv[1], sys.argv[2] + "/"',
  'with zipfile.ZipFile(zip_path, "r") as zf:',
  '    bad = zf.testzip()',
  '    if bad is not None:',
  '        raise SystemExit(f"corrupt ZIP member: {bad}")',
  '    names = zf.namelist()',
  '    if not names:',
  '        raise SystemExit("ZIP archive is empty")',
  '    seen = set()',
  '    for name in names:',
  '        if not name.startswith(prefix) or "\\\\" in name:',
  '            raise SystemExit(f"unexpected ZIP member: {name}")',
  '        rel = name[len(prefix):]',
  '        parts = rel.split("/")',
  '        if not rel or any(p in ("", ".", "..") for p in parts):',
  '            raise SystemExit(f"unsafe ZIP member: {name}")',
  '        if name in seen:',
  '            raise SystemExit(f"duplicate ZIP member: {name}")',
  '        seen.add(name)',
  '    for required in ("package.json", "package-lock.json", "src/index.js", "backend/main.py", "start-desktop.cmd"):',
  '        if prefix + required not in seen:',
  '            raise SystemExit(f"missing required ZIP member: {required}")',
  'print(f"ZIP_OK {len(names)}")',
].join('\n')

/** Independently validate ZIP archive CRC integrity and member safety using Python stdlib zipfile. */
export function verifyZipArchive(zipPath, expectedPrefix, python = findPython()) {
  const res = spawnSync(python.command, ['-I', '-B', '-X', 'utf8', '-', zipPath, expectedPrefix], {
    input: ZIP_VERIFY_PY, encoding: 'utf8', windowsHide: true, timeout: 30000,
  })
  if (res.error || res.status !== 0) {
    throw new Error('ZIP integrity verification failed: ' + ((res.stderr || res.error?.message || '') + ' ' + (res.stdout || '')).trim())
  }
  const match = /ZIP_OK (\d+)/.exec(res.stdout)
  if (!match) throw new Error('ZIP verification produced unexpected output: ' + res.stdout)
  return Number(match[1])
}

/** Validate emitted artifact hashes, tgz contents, and optionally full ZIP CRC integrity. */
export function verifyPackageArtifacts(
  root,
  manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')),
  {verifyZip = false, python = null} = {},
) {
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
  let zipEntryCount = null
  if (verifyZip) {
    zipEntryCount = verifyZipArchive(files.zip, base, python || findPython())
  }
  const names = inspectTarGz(readFileSync(files.tgz)).map(name => {
    if (!name.startsWith('package/') || name.includes('\\')) throw new Error('unsafe or unexpected archive member ' + name)
    const path = name.slice('package/'.length)
    const parts = path.split('/')
    if (!path || parts.some(part => part === '' || part === '.' || part === '..')) throw new Error('unsafe or unexpected archive member ' + name)
    if (
      parts.some(part => ['.local', '__pycache__', 'dist', '.pytest_cache', '.DS_Store'].includes(part))
      || path === 'tests/qa/live-llm.json'
      || path.endsWith('.pyc') || path.endsWith('.log') || path.endsWith('.swp')
    ) {
      throw new Error('unexpected generated/local archive member ' + name)
    }
    if (parts[0] === 'node_modules') throw new Error('unexpected bundled dependency ' + name)
    return path
  })
  if (new Set(names).size !== names.length) throw new Error('duplicate tar member')
  for (const key of TAR_REQUIRED) if (!names.includes(key)) throw new Error('required archive member missing: ' + key)
  if (!names.includes('tests/ci/verify.test.js') || !names.includes('scripts/ci/verify.mjs')) throw new Error('CI files missing from tar')
  const zipNote = zipEntryCount !== null ? `${zipEntryCount} ZIP members CRC-verified` : 'ZIP header'
  return {detail: `${names.length} tgz members safe and required; ${zipNote}, 2/2 SHA-256 digests and package.py ZIP content verified`}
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

async function runReleaseDryRun(root, pkg) {
  const stage = mkdtempSync(join(tmpdir(), 'dsh-icode-slim-verify-'))
  try {
    const slimDir = join(stage, 'slim')
    const metaOut = join(stage, 'slim-meta.txt')
    const indexOut = join(stage, 'index.json')
    const releaseScript = join(root, 'scripts', 'ci', 'release.mjs')
    const prep = await runNode([releaseScript, 'prepare-slim-dist', '--out-dir', slimDir, '--output', metaOut], {cwd: root})
    if (prep.code !== 0) {
      fail('prepare-slim-dist failed: ' + tail(prep.stderr || prep.stdout || prep.error?.message))
    }
    const meta = Object.fromEntries(
      readFileSync(metaOut, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(line => line.split('=')),
    )
    // Smoke-import src/index.js and src/icode-native-tools.js (./native-tools)
    // directly from the isolated slim dist tree with zero node_modules,
    // proving true zero-dependency runtime for every public Node export.
    const indexUrl = JSON.stringify(pathToFileURL(join(slimDir, 'src', 'index.js')).href)
    const nativeToolsUrl = JSON.stringify(pathToFileURL(join(slimDir, 'src', 'icode-native-tools.js')).href)
    const smoke = await runNode([
      '--input-type=module', '-e',
      `const m = await import(${indexUrl}); ` +
      `if (m.name !== 'dsh-icode' || typeof m.apply !== 'function' || !m.Config) throw new Error('unexpected slim exports'); ` +
      `const nt = await import(${nativeToolsUrl}); ` +
      `if (nt.name !== 'dsh-icode-native-tools' || typeof nt.apply !== 'function' || typeof nt.createNativeToolDefinitions !== 'function') throw new Error('unexpected slim native-tools exports');`,
    ], {cwd: slimDir})
    if (smoke.code !== 0) {
      fail('slim dist live ESM smoke import failed: ' + tail(smoke.stderr || smoke.stdout || smoke.error?.message))
    }
    // Validate DSH format-1 market index generation on shallow checkouts too.
    const market = await runNode([
      releaseScript, 'market-index',
      '--current-tag', `v${pkg.version}`,
      '--current-sha', '0'.repeat(40),
      '--current-timestamp', String(Math.floor(Date.now() / 1000)),
      '--out', indexOut,
    ], {cwd: root})
    if (market.code !== 0) {
      fail('market-index dry run failed: ' + tail(market.stderr || market.stdout || market.error?.message))
    }
    const parsedIndex = readJson(indexOut)
    if (parsedIndex?.format !== 1 || parsedIndex?.plugins?.[0]?.name !== 'dsh-icode') {
      fail('market-index dry run emitted unexpected index.json shape')
    }
    const kb = (Number(meta.slim_gzip_bytes || 0) / 1024).toFixed(1)
    return {detail: `slim dist ${meta.slim_file_count} files (${kb} KiB tar.gz) live-imported cleanly; DSH format-1 market index validated`}
  } finally {
    rmSync(stage, {recursive: true, force: true, maxRetries: 6, retryDelay: 100})
  }
}

async function runOfflineChecks(ctx) {
  const {root, pkg, engine, opts, python} = ctx
  await runCheck(ctx, 'node-policy', 'Runtime policy', () => nodePolicy(process.versions.node, engine, opts.requireSupportedNode))
  await runCheck(ctx, 'static-manifest', 'Manifest, lock, exports, patch and locales', () => {
    const manifest = checkManifest(root)
    return {detail: manifest.detail}
  })
  await runCheck(ctx, 'static-js', 'Parse all JavaScript sources and resolve relative imports', () => checkJsSyntax(root))
  await runCheck(ctx, 'static-python', 'Compile all Python sources (SyntaxWarning=error) and pure backend sanity', () => {
    if (!python) fail('A standard Python 3 interpreter was not found on PATH for static Python checks')
    return checkPythonSyntax(root, python)
  })
  await runCheck(ctx, 'static-repo', 'Repo JSON, CRLF .cmd, version pins, doc links, workflow YAML/security and secret scan', () =>
    checkRepoHygiene(root, python))
  await runCheck(ctx, 'package-build', 'Build npm archive and ready-to-run ZIP', async () => {
    const build = await buildPackage(root)
    ctx.build = build
    return {detail: `package.py verified ${build.zipEntries} ZIP entries and emitted tgz/zip/sha256 (${build.ms}ms)`}
  })
  await runCheck(ctx, 'package-artifacts', 'Verify SHA-256 bindings, ZIP CRC integrity and tgz members independently', () => {
    if (!completed(ctx, 'package-build')) fail('not run: package-build did not pass')
    return verifyPackageArtifacts(root, pkg, {verifyZip: true, python})
  })
  await runCheck(ctx, 'package-reproducible', 'Repeat packaging and compare exact output hashes', async () => {
    if (!completed(ctx, 'package-build')) fail('not run: package-build did not pass')
    const second = await buildPackage(root)
    if (second.checksum !== ctx.build.checksum) fail('two consecutive npm run package outputs differ')
    const result = verifyPackageArtifacts(root, pkg, {verifyZip: true, python})
    return {detail: `second build verified ${second.zipEntries} ZIP entries; exact sha256 manifests identical; ${result.detail}`}
  })
  await runCheck(ctx, 'release-dry-run', 'Verify slim dist runtime import closure, gzip size budget and DSH market index schema', () =>
    runReleaseDryRun(root, pkg))
  await runCheck(ctx, 'tests-core', 'Dependency-free core unit & i18n/config/desktop tests', () => runNodeTests(root, CORE_TESTS))
  await runCheck(ctx, 'tests-compat-offline', 'Dependency-free compatibility & security contract tests (tests/compat)', () =>
    runNodeTests(root, COMPAT_OFFLINE_TESTS))
  await runCheck(ctx, 'tests-ci', 'CI & release harness tests (tests/ci)', async () => {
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

let invokedPath = ''
try { invokedPath = process.argv[1] ? realpathSync.native(resolve(process.argv[1])) : '' } catch {}
let thisPath = ''
try { thisPath = realpathSync.native(fileURLToPath(import.meta.url)) } catch {}
if (invokedPath && thisPath && invokedPath === thisPath) {
  main().then(code => { process.exitCode = code })
}
