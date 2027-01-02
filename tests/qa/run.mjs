#!/usr/bin/env node
// Unified test runner for dsh-icode's isolated local testing environment.
// Works identically from fish, bash, zsh, or scripts; keeps git status clean
// and automatically checks/syncs toolchains whenever the plugin updates.
import {spawn, spawnSync} from 'node:child_process'
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {ensureEnv, QA_ROOT, ENV_ROOT, REPO_ROOT, SHIM_ROOT} from './setup.mjs'

const USAGE = `dsh-icode isolated QA & acceptance test runner

Usage:
  node tests/qa/run.mjs <command> [options]

Commands:
  sync [--force]                Sync/verify toolchains against package.json & backend/compat.py
  doctor                        Check environment status without reinstalling
  offline                       Run verify.mjs --suite offline --require-supported-node
  unit [files...]               Run real npm test (or specific test files) against iCode + DSH CLI
  tui                           Run real iCode TUI reference (npm run test:tui)
  browser [standard|all|ids...] Run real DSH Web + Chromium + iCode E2E browser suites
  bridge                        Run real DSH Host shadow Agent + default-open tools + error passthrough E2E
  accept                        Run 8-scenario classic ecosystem functional acceptance suite (FA-01..FA-08)
  journeys                      Run 9 classic real-user end-to-end functional journeys (UJ-01..UJ-09)
  new-arch                      Run 7-scenario quick real-browser acceptance for v2 zero-iframe architecture (NA-01..NA-07)
  accept-new-arch               Run comprehensive 15-case 5-pillar + real Skin Center + Sandbox + Swarm acceptance for v2 (P1..P5)
  swarm                         Run classic iframe @nanmicoder/dsh-agent-teams functional acceptance (SW-01..SW-08)
  accept-live                   Run real-LLM functional acceptance (configure .local/test-env/live-llm.json or DSH_ACCEPT_API_KEY)
  wave1                         Run independent QA compat contract suite (verify.mjs --suite wave1)
  package                       Build dist/dsh-icode-<ver>.zip and run E2E smoke test on the extracted ZIP
  all [--full-browser]          Run complete version verification (auto-detects v2 native vs classic stages)
  release                       Full release functional acceptance gate
  sandbox [options]             Launch an interactive isolated DSH Web + dsh-icode instance for manual testing
                                  --mode fixture|live (default fixture), --port <N>, --reset, --from-zip, --workspace <dir>

Options:
  --target <dir>                Run against another checkout/worktree directory (default: current repo root)

Examples:
  node tests/qa/run.mjs accept-new-arch
  node tests/qa/run.mjs all
  node tests/qa/run.mjs package
  node tests/qa/run.mjs sandbox --mode fixture --port 18765
`

function buildTestEnv(state, targetRoot) {
  return {
    ...process.env,
    DSH_ICODE_ENV_ROOT: ENV_ROOT,
    DSH_ICODE_TARGET_ROOT: targetRoot,
    DSH_ICODE_PACKAGE_ROOT: targetRoot,
    DSH_ICODE_PYTHON: state.paths.icodePython,
    ICODE_CLI: state.paths.icodeCli,
    DSH_CLI: state.paths.dshCliEntry,
    PLAYWRIGHT_MODULE: state.paths.playwrightModule,
    CHROME_PATH: state.paths.chromePath,
    DSH_ICODE_TEST_ROOT: SHIM_ROOT,
    PATH: `${state.paths.icodeBinDir}:${state.paths.dshBinDir}:${process.env.PATH || ''}`,
    // PTY tests emit POSIX shell syntax (`echo $((...))`); ensure bash even when
    // the user's interactive shell is fish.
    SHELL: '/bin/bash',
  }
}

function readTargetMeta(targetRoot) {
  const pkg = JSON.parse(readFileSync(join(targetRoot, 'package.json'), 'utf8'))
  const head = (spawnSync('git', ['rev-parse', '--short', 'HEAD'], {cwd: targetRoot, encoding: 'utf8'}).stdout || 'unknown').trim()
  const branch = (spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {cwd: targetRoot, encoding: 'utf8'}).stdout || '').trim()
  const dirty = (spawnSync('git', ['status', '--porcelain'], {cwd: targetRoot, encoding: 'utf8'}).stdout || '').trim().length > 0
  return {name: pkg.name, version: pkg.version, head: head + (dirty ? '-dirty' : ''), branch, dirty}
}

function runProcess(cmd, args, {env, cwd = REPO_ROOT, capture = false} = {}) {
  return new Promise(resolvePromise => {
    const started = Date.now()
    let out = ''
    const child = spawn(cmd, args, {
      cwd,
      env,
      stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    })
    const forward = sig => {
      if (child.exitCode === null) child.kill(sig)
    }
    const onSigInt = () => forward('SIGINT')
    const onSigTerm = () => forward('SIGTERM')
    process.on('SIGINT', onSigInt)
    process.on('SIGTERM', onSigTerm)
    const cleanupSignals = () => {
      process.off('SIGINT', onSigInt)
      process.off('SIGTERM', onSigTerm)
    }
    if (capture) {
      child.stdout.on('data', chunk => { out += chunk; process.stdout.write(chunk) })
      child.stderr.on('data', chunk => { out += chunk; process.stderr.write(chunk) })
    }
    child.on('error', err => { cleanupSignals(); resolvePromise({code: 1, ms: Date.now() - started, output: out + '\n' + err.message}) })
    child.on('close', code => { cleanupSignals(); resolvePromise({code: code ?? 1, ms: Date.now() - started, output: out}) })
  })
}

function parseNodeTestCounts(output) {
  const read = label => {
    const m = [...output.matchAll(new RegExp(`(?:^|\\n)\\s*[ℹi]\\s+${label}\\s+(\\d+)\\s*(?:\\n|$)`, 'g'))]
    return m.length ? Number(m.at(-1)[1]) : undefined
  }
  const tests = read('tests'), pass = read('pass'), fail = read('fail'), skipped = read('skipped')
  if (tests === undefined) return null
  return {tests, pass, fail, skipped}
}

function parseUnitFailures(output) {
  const idx = output.lastIndexOf('✖ failing tests:')
  if (idx < 0) return {linuxGate: [], real: []}
  const block = output.slice(idx)
  const entries = [...block.matchAll(/test at ([^\r\n]+)\r?\n✖ ([^\r\n]+)/g)]
  const linuxGate = []
  const real = []
  for (let i = 0; i < entries.length; i++) {
    const loc = entries[i][1].trim()
    const title = entries[i][2].trim()
    const start = entries[i].index
    const end = i + 1 < entries.length ? entries[i + 1].index : block.length
    const snippet = block.slice(start, end)
    const isGate = loc.startsWith('tests/launcher.test.js:') && /当前平台 linux 未声明支持/.test(snippet)
    ;(isGate ? linuxGate : real).push(`${loc} — ${title}`)
  }
  return {linuxGate, real}
}

async function runCommand(cmd, rawArgs) {
  let targetRoot = REPO_ROOT
  const args = []
  for (let i = 0; i < rawArgs.length; i++) {
    const a = rawArgs[i]
    if (a === '--target') targetRoot = resolve(rawArgs[++i])
    else if (a.startsWith('--target=')) targetRoot = resolve(a.slice('--target='.length))
    else args.push(a)
  }

  if (!cmd || cmd === '-h' || cmd === '--help' || cmd === 'help') {
    process.stdout.write(USAGE)
    return 0
  }
  if (cmd === 'sync') {
    ensureEnv({force: args.includes('--force')})
    return 0
  }
  if (cmd === 'doctor') {
    ensureEnv({checkOnly: true})
    return 0
  }
  if (cmd === 'sandbox') {
    const res = await runProcess(process.execPath, [join(QA_ROOT, 'sandbox.mjs'), ...args], {env: process.env})
    return res.code
  }

  // Auto-sync before any test run so version updates in package.json / compat.py
  // are picked up automatically.
  const state = ensureEnv()
  const env = buildTestEnv(state, targetRoot)
  const targetMeta = readTargetMeta(targetRoot)
  if (targetRoot !== REPO_ROOT) {
    console.log(`[test-env] Target worktree: ${targetRoot} (${targetMeta.branch} @ ${targetMeta.head}, v${targetMeta.version})`)
  }

  if (cmd === 'offline') {
    const res = await runProcess(process.execPath, ['scripts/ci/verify.mjs', '--suite', 'offline', '--require-supported-node'], {env, cwd: targetRoot})
    return res.code
  }

  if (cmd === 'unit') {
    const files = args.filter(a => !a.startsWith('-'))
    const nodeArgs = files.length
      ? ['--test', '--test-concurrency=3', ...files]
      : ['run', 'test']
    const bin = files.length ? process.execPath : 'npm'
    const res = await runProcess(bin, nodeArgs, {env, cwd: targetRoot})
    return res.code
  }

  if (cmd === 'tui') {
    const res = await runProcess(process.execPath, ['tests/tui.js'], {env, cwd: targetRoot})
    return res.code
  }

  if (cmd === 'browser') {
    const requested = args.length ? args : ['standard']
    const suiteArgs = requested.includes('all') ? [] : requested
    const res = await runProcess(process.execPath, ['tests/run-web.js', ...suiteArgs], {env, cwd: targetRoot})
    return res.code
  }

  if (cmd === 'bridge') {
    const res = await runProcess(process.execPath, [join(QA_ROOT, 'test-bridge.mjs')], {env, cwd: targetRoot})
    return res.code
  }

  if (cmd === 'accept') {
    const res = await runProcess(process.execPath, [join(QA_ROOT, 'test-acceptance.mjs'), ...args], {env, cwd: targetRoot})
    return res.code
  }

  if (cmd === 'journeys') {
    const res = await runProcess(process.execPath, [join(QA_ROOT, 'test-user-journeys.mjs'), ...args], {env, cwd: targetRoot})
    return res.code
  }

  if (cmd === 'new-arch') {
    const res = await runProcess(process.execPath, [join(QA_ROOT, 'test-new-arch.mjs'), ...args], {env, cwd: targetRoot})
    return res.code
  }

  if (cmd === 'accept-new-arch') {
    const res = await runProcess(process.execPath, [join(QA_ROOT, 'test-new-arch-5pillar.mjs'), ...args], {env, cwd: targetRoot})
    return res.code
  }

  if (cmd === 'swarm') {
    const res = await runProcess(process.execPath, [join(QA_ROOT, 'test-swarm.mjs'), ...args], {env, cwd: targetRoot})
    return res.code
  }

  if (cmd === 'accept-live') {
    const res = await runProcess(process.execPath, [join(QA_ROOT, 'test-live-llm.mjs'), ...args], {env, cwd: targetRoot})
    return res.code
  }

  if (cmd === 'wave1') {
    const res = await runProcess(process.execPath, ['scripts/ci/verify.mjs', '--suite', 'wave1', '--require-supported-node'], {env, cwd: targetRoot})
    return res.code
  }

  if (cmd === 'package') {
    const res = await runProcess(process.execPath, [join(QA_ROOT, 'test-package.mjs')], {env, cwd: targetRoot})
    return res.code
  }

  if (cmd === 'all' || cmd === 'release') {
    const fullBrowser = cmd === 'release' || args.includes('--full-browser')
    const isNativeV2 = existsSync(join(targetRoot, 'src', 'icode-turn-bridge.js'))
    const stages = isNativeV2
      ? [
          {id: 'offline', label: 'Offline verify (static + manifest + reproducible package + slim dist)', cmd: process.execPath, args: ['scripts/ci/verify.mjs', '--suite', 'offline', '--require-supported-node']},
          {id: 'unit', label: 'Full npm test (real iCode + DSH CLI + PTY)', cmd: 'npm', args: ['run', 'test']},
          {id: 'tui', label: 'Real iCode TUI reference', cmd: process.execPath, args: ['tests/tui.js']},
          {id: 'accept-new-arch', label: 'v2 5-Pillar Functional, Design & Multi-Skin Acceptance (P1..P5 + 5 Ecosystem Plugins)', cmd: process.execPath, args: [join(QA_ROOT, 'test-new-arch-5pillar.mjs')]},
          {id: 'package', label: 'Packaged ZIP install + E2E smoke test', cmd: process.execPath, args: [join(QA_ROOT, 'test-package.mjs')]},
        ]
      : [
          {id: 'offline', label: 'Offline verify (static + manifest + reproducible package)', cmd: process.execPath, args: ['scripts/ci/verify.mjs', '--suite', 'offline', '--require-supported-node']},
          {id: 'unit', label: 'Full npm test (real iCode + DSH CLI + PTY)', cmd: 'npm', args: ['run', 'test']},
          {id: 'tui', label: 'Real iCode TUI reference', cmd: process.execPath, args: ['tests/tui.js']},
          {id: 'browser', label: fullBrowser ? 'Real Browser E2E (all 23 suites)' : 'Real Browser E2E (standard)', cmd: process.execPath, args: fullBrowser ? ['tests/run-web.js'] : ['tests/run-web.js', 'standard']},
          {id: 'bridge', label: 'Real Shadow Agent + Default-Open Tools + Error Passthrough E2E', cmd: process.execPath, args: [join(QA_ROOT, 'test-bridge.mjs')]},
          {id: 'accept', label: 'Real Ecosystem Functional Acceptance (FA-01..FA-08: better-sidebar + dsh-ops + dsh-genui)', cmd: process.execPath, args: [join(QA_ROOT, 'test-acceptance.mjs')]},
          {id: 'package', label: 'Packaged ZIP install + E2E smoke test', cmd: process.execPath, args: [join(QA_ROOT, 'test-package.mjs')]},
        ]
    const results = []
    for (const stage of stages) {
      console.log(`\n==================== [${stage.id}] ${stage.label} ====================`)
      const res = await runProcess(stage.cmd, stage.args, {env, cwd: targetRoot, capture: true})
      const counts = stage.id === 'unit' ? parseNodeTestCounts(res.output) : null
      const failures = stage.id === 'unit' ? parseUnitFailures(res.output) : null
      const linuxGateOnly = stage.id === 'unit' && res.code !== 0
        && !!failures && failures.real.length === 0 && failures.linuxGate.length > 0
        && !!counts && counts.fail === failures.linuxGate.length
      results.push({
        id: stage.id,
        label: stage.label,
        code: res.code,
        status: res.code === 0 ? 'PASS' : (linuxGateOnly ? 'LINUX_GATE_ONLY' : 'FAIL'),
        ms: res.ms,
        counts,
        failures,
      })
    }

    const reportsDir = join(ENV_ROOT, 'reports')
    mkdirSync(reportsDir, {recursive: true})
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const base = `${stamp}-v${targetMeta.version}-${targetMeta.head}`
    const report = {
      timestamp: new Date().toISOString(),
      plugin: `${targetMeta.name}@${targetMeta.version}`,
      gitHead: targetMeta.head,
      branch: targetMeta.branch,
      targetRoot,
      node: process.versions.node,
      dshVersion: state.targets.dshVersion,
      icodeVersion: state.targets.icodeVersion,
      chromeVersion: state.paths.chromeVersion,
      results,
    }
    const jsonPath = join(reportsDir, `${base}.json`)
    writeFileSync(jsonPath, JSON.stringify(report, null, 2) + '\n', 'utf8')

    const unitRes = results.find(r => r.id === 'unit')
    const mdLines = [
      `# dsh-icode Test Report — ${report.plugin} (${report.gitHead})`,
      '',
      `- Time: ${report.timestamp}`,
      `- Runtime: Node v${report.node} | DSH ${report.dshVersion} | iCode-TUI ${report.icodeVersion} | ${report.chromeVersion}`,
      '',
      '| Stage | Status | Time | Notes |',
      '| --- | --- | ---: | --- |',
      ...results.map(r => {
        const note = r.counts
          ? `tests ${r.counts.tests}, pass ${r.counts.pass}, fail ${r.counts.fail} (real ${r.failures?.real.length ?? 0}, linux-gate ${r.failures?.linuxGate.length ?? 0}), skipped ${r.counts.skipped}`
          : ''
        return `| ${r.id} | **${r.status}** | ${(r.ms / 1000).toFixed(1)}s | ${note} |`
      }),
      '',
    ]
    if (unitRes?.failures?.real.length) {
      mdLines.push('## Real Unit Failures', '', ...unitRes.failures.real.map(x => `- ${x}`), '')
    }
    if (unitRes?.failures?.linuxGate.length) {
      mdLines.push('## Expected Linux Platform-Gate Refusals', '', ...unitRes.failures.linuxGate.map(x => `- ${x}`), '')
    }
    const mdPath = join(reportsDir, `${base}.md`)
    writeFileSync(mdPath, mdLines.join('\n'), 'utf8')

    console.log('\n==================== SUMMARY ====================')
    for (const r of results) {
      const extra = r.counts ? ` (tests=${r.counts.tests} pass=${r.counts.pass} fail=${r.counts.fail} skip=${r.counts.skipped})` : ''
      console.log(`  [${r.status}] ${r.id.padEnd(10)} ${(r.ms / 1000).toFixed(1).padStart(6)}s${extra}`)
    }
    console.log(`Report saved: ${mdPath}`)
    return results.every(r => r.status === 'PASS' || r.status === 'LINUX_GATE_ONLY') ? 0 : 1
  }

  console.error(`Unknown command: ${cmd}\n\n${USAGE}`)
  return 2
}

const [cmd, ...args] = process.argv.slice(2)
process.exitCode = await runCommand(cmd, args)
