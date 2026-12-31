// Independent Wave 1 checks that do not need a running DSH or iCode process.
// These assertions are derived from contract.md / matrix.json, not from the
// implementation's internal helpers. Passing here is static/unit evidence only.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {findCliInfo, supportedDshVersions, testedVersion} from '../../scripts/dsh.js'
import {isSupportedNode, requireSupportedNode} from '../../scripts/runtime.js'
import {apply, inject as hostInject} from '../../src/index.js'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))

function withEnv(values, run) {
  const saved = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]))
  try {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    return run()
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

test('COMPAT-DSH-VERSION-01: manifest declares only 0.4.0-rc.2 and CLI target derives from it', () => {
  assert.equal(manifest.engines.dsh, '0.4.0-rc.2')
  assert.deepEqual(supportedDshVersions, ['0.4.0-rc.2'])
  assert.equal(testedVersion, manifest.engines.dsh)
  assert.equal(manifest.engines.node, '^24.22.3 || >=26.13.1')
})

test('COMPAT-NODE-GATE-01: Node bounds reject 24.12.0/25 and accept both supported floors', () => {
  for (const version of ['24.12.0', '24.22.2', '25.0.0', '26.13.0']) assert.equal(isSupportedNode(version), false, version)
  for (const version of ['24.22.3', '24.24.0', '26.13.1', '27.0.0']) assert.equal(isSupportedNode(version), true, version)
})

test('COMPAT-NODE-GATE-01: unsupported current runtime refuses product entry unless diagnostic override is explicit', () => {
  if (isSupportedNode()) {
    assert.doesNotThrow(() => requireSupportedNode('QA start'))
    return
  }
  assert.throws(() => requireSupportedNode('QA start'), /QA start 已拒绝.*engines\.node/s)
  for (const script of ['scripts/start.js', 'scripts/desktop.js']) {
    const env = {...process.env}
    delete env.DSH_ICODE_ALLOW_UNSUPPORTED_NODE
    const denied = spawnSync(process.execPath, [join(ROOT, script)], {cwd: ROOT, env, encoding: 'utf8', windowsHide: true, timeout: 15000})
    assert.notEqual(denied.status, 0, script + ' must refuse on unsupported Node: ' + denied.stdout + denied.stderr)
    assert.match(denied.stderr + denied.stdout, /不在.*支持范围|已拒绝|不支持/)
  }
})

test('COMPAT-DSH-CLI-01: current supported CLI is discovered as bundled 0.4.0-rc.2; wrong path/version rejected in isolation', t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-icode-qa-cli-'))
  t.after(() => rmSync(dir, {recursive: true, force: true, maxRetries: 4, retryDelay: 100}))
  const makeCli = (version, label) => {
    const base = join(dir, label)
    mkdirSync(join(base, 'lib'), {recursive: true})
    writeFileSync(join(base, 'package.json'), JSON.stringify({name: '@deepseek-ai/dsh', version}))
    const bin = join(base, 'lib', 'bin.js')
    writeFileSync(bin, '// QA fixture for CLI version validation only\n')
    return bin
  }
  const current = findCliInfo()
  assert.equal(current.version, '0.4.0-rc.2')
  assert.ok(['bundled', 'npm', 'wrapper'].includes(current.kind))
  assert.throws(() => withEnv({DSH_CLI: join(dir, 'missing', 'bin.js')}, () => findCliInfo()),
    /DSH_CLI 路径无效或不存在/)
  const old = makeCli('0.2.3-alpha.1', 'old')
  assert.throws(() => withEnv({DSH_CLI: old}, () => findCliInfo()),
    /0\.2\.3-alpha\.1.*不在.*支持范围|不在 dsh-icode 支持范围/)
  const future = makeCli('0.5.0', 'future')
  assert.throws(() => withEnv({DSH_CLI: future}, () => findCliInfo()), /不在.*支持范围/)
  const ok = makeCli('0.4.0-rc.2', 'exact')
  assert.deepEqual(withEnv({DSH_CLI: ok}, () => findCliInfo()),
    {path: realpathSync.native(ok), kind: 'npm', version: '0.4.0-rc.2'})
})

test('COMPAT-HOST-INJECT-01: Host declares only transport services and activates without optional tools/attachments/clientModules', t => {
  assert.deepEqual(hostInject, ['webServer', 'connection'])
  const handlers = new Map(), routes = []
  const disposers = []
  const logger = {info(){}, warn(){}}
  const ctx = {
    on(event, handler) { handlers.set(event, handler) },
    get() { return undefined },
    logger,
    effect(run) { const dispose = run(); if (dispose) disposers.push(dispose) },
    webServer: {
      register(route) { routes.push(route) },
      registerUpgrade() {},
      async readResource() { return new Response('<html>qa-owner</html>', {headers: {'Content-Type': 'text/html; charset=utf-8'}}) },
    },
  }
  assert.doesNotThrow(() => apply(ctx, {tools: {allow: ['qa']}}))
  t.after(() => disposers.forEach(dispose => { try { dispose() } catch {} }))
  assert.ok(routes.some(route => route.path === '/dsh-icode-view'))
  assert.ok(handlers.has('webserver/index-inject'))
  const injected = []
  handlers.get('webserver/index-inject')(injected, {principal: {kind: 'owner'}, signal: new AbortController().signal})
  assert.deepEqual(injected.map(row => row.kind), ['style', 'script'])
  assert.ok(injected.every(row => typeof row.text === 'string' && row.text.length > 100))
})

test('COMPAT-DOM-MARKERS-01: retired data-windows-menu selector is removed while used titlebar anchors remain', () => {
  const css = readFileSync(join(ROOT, 'src/style.css'), 'utf8')
  assert.ok(!css.includes('data-windows-menu'))
  assert.ok(css.includes('data-windows-titlebar'))
  assert.ok(css.includes('--dsh-windows-titlebar-height'))
  const boot = readFileSync(join(ROOT, 'src/boot.js'), 'utf8')
  assert.ok(!boot.includes('data-windows-menu'))
  assert.ok(boot.includes('data-sidebar-collapsed'))
})

test('P0-04 static audit: panel teardown cannot assume optional layout.panelInfo exists', () => {
  const panel = readFileSync(join(ROOT, 'src/panel.js'), 'utf8')
  assert.doesNotMatch(panel, /services\.layout\.panelInfo\.getSnapshot\(\)/,
    'src/panel.js close() dereferences services.layout.panelInfo.getSnapshot() without a shape guard')
  assert.doesNotMatch(panel, /services\.layout\.selectPanel\(/,
    'src/panel.js close() calls services.layout.selectPanel() without checking layout is present')
})

test('P1 IC-CAP-20: settings coverage is locked to the exact 0.43.0 field set, not a lower bound', () => {
  const configuration = readFileSync(join(ROOT, 'tests/configuration.test.js'), 'utf8')
  assert.doesNotMatch(configuration, /fields\.length\s*>=\s*83/,
    'configuration.test.js still accepts any field count >=83 instead of asserting the exact 85-field 0.43.0 set')
})
