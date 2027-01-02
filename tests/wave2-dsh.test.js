// Wave 2B DSH ecosystem unit/VM contracts: Config Standard Schema, platform and
// profile/path gates, theme token fallbacks, locale metadata, package source
// validation, cross-process view lock, and safe-mode terminal gate.
import assert from 'node:assert/strict'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,statSync,writeFileSync,utimesSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {Config,validateConfig,normalizedConfig} from '../src/config-schema.js'
import {apply as applyHost, createNativeToolsView} from '../src/index.js'
import {Terminals} from '../src/terminal.js'
import {workingDirectory,pythonPath} from '../src/worker.js'
import {resolveProfileName,requireLaunchProfile,profileFile,root} from '../scripts/dsh.js'
import {cleanupStaleProfileLink,cleanupStaleProfileTempDirs} from '../scripts/desktop.js'
import {platformSupport} from '../scripts/runtime.js'

function stdlibPython() {
  try { return pythonPath() } catch {}
  for (const candidate of [process.env.PYTHON, 'python', 'python3'].filter(Boolean)) {
    const probe = spawnSync(candidate, ['-I', '-B', '-X', 'utf8', '--version'], {encoding:'utf8', windowsHide:true})
    if (!probe.error && probe.status === 0) return candidate
  }
  throw new Error('No Python 3 interpreter found for stdlib-only unit checks')
}

test('W2/P2-01 DSH-INT-09: exported Config is a synchronous Standard Schema; valid tools normalize, invalid types/keys reject readably', () => {
  // t48: DSH 0.4 Config.listConfigs recognizes only the native Schemastery
  // graph (symbol marker, type/meta/dict, toJSON), not a bare Standard Schema.
  assert.equal(Reflect.get(Config, Symbol.for('schemastery')), true)
  assert.equal(Config.type, 'object')
  assert.equal(Config.meta.default && typeof Config.meta.default, 'object')
  assert.equal(typeof Config.toJSON, 'function')
  assert.equal(Config.dict.tools.type, 'object')
  assert.equal(Config.dict.tools.meta.volatile, true)
  assert.equal(Config.dict.tools.dict.enabled.type, 'boolean')
  assert.equal(Config.dict.tools.dict.allow.type, 'array')
  assert.equal(Config.dict.tools.dict.allow.inner.type, 'string')
  assert.equal(Config.dict.tools.dict.deny.type, 'array')
  assert.ok(JSON.stringify(Config.toJSON()).includes('"volatile":true'))
  assert.equal(typeof Config['~standard'].validate, 'function')
  assert.equal(Config['~standard'].vendor, 'dsh-icode')
  assert.deepEqual(Config['~standard'].validate(undefined), {value:{tools:{}}})
  const good = Config['~standard'].validate({tools:{enabled:true,allow:['test_echo','test_fail'],deny:['bash']}})
  assert.deepEqual(good, {value:{tools:{enabled:true,allow:['test_echo','test_fail'],deny:['bash']}}})
  assert.deepEqual(normalizedConfig({}), {tools:{}})
  const cases = [
    [{tools:{allow:'test_echo'}}, /tools\.allow 必须是字符串数组/],
    [{tools:{allow:['test_echo',3]}}, /每一项必须是非空工具名字符串/],
    [{tools:{allow:['']}}, /每一项必须是非空工具名字符串/],
    [{tools:{allow:['x','x']}}, /不应重复列出工具/],
    [{tools:{deny:{}}}, /tools\.deny 必须是字符串数组/],
    [{tools:{enabled:'yes'}}, /tools\.enabled 必须是布尔值/],
    [{tools:{unknownKey:true}}, /不支持的 tools 配置键/],
    [{topLevel:true}, /不支持的 dsh-icode 配置键/],
    [[], /配置必须是对象/],
  ]
  for (const [input, pattern] of cases) {
    const result = validateConfig(input)
    assert.ok(result.issues?.length, JSON.stringify(input) + ' must be rejected')
    assert.match(result.issues.map(i => i.message).join('\n'), pattern)
    assert.throws(() => normalizedConfig(input), pattern)
  }
  // Config/tools policy is default-open; schema must not silently honor
  // a string allow list as a Set of characters.
  assert.deepEqual(validateConfig({tools:{allow:[]}}), {value:{tools:{allow:[]}}})
})

test('W2/P1-07 BASE-07: only win32 is declared supported; darwin/linux are explicit controlled refusals, never guessed support', () => {
  assert.equal(platformSupport('win32').supported, true)
  for (const platform of ['darwin', 'linux', 'freebsd']) {
    const support = platformSupport(platform)
    assert.equal(support.supported, false)
    assert.match(support.reason, /未声明支持\/未验证/)
    assert.match(support.reason, /Windows x64/)
  }
})

test('W2/P2-05 DSH-OPS-05: profile names are strictly validated; custom profiles resolve under DSH_HOME while launchers refuse mismatched DSH_PROFILE before writes', () => {
  const base = mkdtempSync(join(tmpdir(), 'dsh-icode-profile-'))
  const old = {...process.env}
  try {
    process.env.DSH_HOME = join(base, 'Home 中文 & !')
    delete process.env.DSH_PROFILE
    assert.equal(resolveProfileName('web'), 'web')
    assert.equal(resolveProfileName('Team-A_1.2'), 'Team-A_1.2')
    for (const bad of ['../x', 'a/b', 'a\\b', '.', '..', '', '中文', 'a b', 'x'.repeat(65)]) {
      assert.throws(() => resolveProfileName(bad), /profile 名称无效/)
    }
    process.env.DSH_PROFILE = 'Team-A_1.2'
    assert.equal(profileFile(), join(base, 'Home 中文 & !', 'profiles', 'Team-A_1.2', 'package.json'))
    assert.equal(profileFile('Custom-2'), join(base, 'Home 中文 & !', 'profiles', 'Custom-2', 'package.json'))
    assert.equal(existsSync(join(base, 'Home 中文 & !')), false, 'profile resolution must never create directories')
    assert.throws(() => requireLaunchProfile('web'), /DSH_PROFILE=Team-A_1\.2.*不匹配/)
    assert.throws(() => requireLaunchProfile('desktop'), /DSH_PROFILE=Team-A_1\.2.*不匹配/)
    process.env.DSH_PROFILE = 'unsafe/../profile'
    assert.throws(() => profileFile(), /profile 名称无效/)
    process.env.DSH_PROFILE = 'web'
    assert.equal(requireLaunchProfile('web'), 'web')
    assert.equal(existsSync(join(base, 'Home 中文 & !')), false, 'launcher profile check must not touch disk')
  } finally {
    process.env = old
    rmSync(base, {recursive:true, force:true})
  }
})

test('W2/P2-05: DSH_ICODE_WORKDIR validates an existing directory and never silently creates a missing path', () => {
  const base = mkdtempSync(join(tmpdir(), 'dsh-icode-cwd-'))
  const old = {...process.env}
  try {
    const missing = join(base, '不存在 & 新目录')
    process.env.DSH_ICODE_WORKDIR = missing
    assert.throws(() => workingDirectory(), /DSH_ICODE_WORKDIR 指向的目录不存在.*不会静默创建/)
    assert.equal(existsSync(missing), false)
    const file = join(base, 'not-a-dir.txt')
    writeFileSync(file, 'x')
    process.env.DSH_ICODE_WORKDIR = file
    assert.throws(() => workingDirectory(), /不是可用的目录/)
    const valid = join(base, '工作 & dir !')
    mkdirSync(valid)
    process.env.DSH_ICODE_WORKDIR = valid
    assert.equal(workingDirectory(), valid)
  } finally {
    process.env = old
    rmSync(base, {recursive:true, force:true})
  }
})

test('W2/P2-02 DSH-OPS-10/INT-36: every private CSS token read has an explicit fallback (or owned declaration); dead data-windows-menu marker is gone', () => {
  const dir = join(root, 'src')
  let refs = 0, missing = []
  let all = ''
  for (const name of readdirSync(dir).filter(n => n.endsWith('.css'))) {
    const css = readFileSync(join(dir, name), 'utf8')
    all += css
    for (const match of css.matchAll(/var\((--(?:dsw|dsh)-[A-Za-z0-9-]+)([^)]*)\)/g)) {
      refs++
      if (!/^\s*,/.test(match[2])) missing.push(name + ': ' + match[1])
    }
  }
  assert.ok(refs >= 60, 'theme/private token fallback scan should cover plugin CSS, got ' + refs)
  assert.deepEqual(missing, [], 'private token reads without fallback would break when DSH renames a token')
  assert.ok(!all.includes('data-windows-menu'), 'deleted DSH 0.4 marker must not remain in plugin CSS')
  const style = readFileSync(join(dir, 'style.css'), 'utf8')
  assert.match(style, /var\(--dsh-windows-titlebar-height,\s*0px\)/)
  assert.ok(all.includes('light-dark('), 'native theme-aware colors remain used with fallbacks')
})

test('W2/P2-03 DSH-OPS-11/INT-02: locale metadata has complete en/zh title/description/detail and a real English detail resource (no zh-Hans fallback claim)', () => {
  const en = JSON.parse(readFileSync(join(root, 'locale/en.json'), 'utf8'))
  const zh = JSON.parse(readFileSync(join(root, 'locale/zh.json'), 'utf8'))
  for (const [name, meta, lang] of [['en', en.meta, 'en'], ['zh', zh.meta, 'zh-Hans']]) {
    assert.ok(meta.title && meta.description && meta.detail, name + ' metadata incomplete')
    assert.equal(meta.language, lang)
    assert.ok(existsSync(join(root, meta.detail)), name + ' detail path must resolve: ' + meta.detail)
  }
  assert.notEqual(en.meta.title, zh.meta.title)
  assert.notEqual(en.meta.description, zh.meta.description)
  assert.equal(en.meta.detail, 'docs/DETAIL.en.md')
  assert.equal(zh.meta.detail, 'docs/DETAIL.md')
  assert.notEqual(en.meta.fallback, 'zh-Hans')
  const englishDetail = readFileSync(join(root, en.meta.detail), 'utf8')
  assert.match(englishDetail, /Using iCode in DSH Desktop and Web/)
  assert.doesNotMatch(englishDetail, /[\u3400-\u9fff\u3000-\u303f\uff01-\uff60\uffe0-\uffef]/,
    'English Plugin Manager detail must not contain Chinese text or CJK/fullwidth punctuation')
})

test('W2/P2-04 DSH-OPS-06/INT-08: package.py required set is explicit, covers new source/config/docs/locale resources, and fails locally when a key resource is absent', () => {
  const script = [
    'import importlib.util, json, sys, tempfile',
    'from pathlib import Path',
    'spec = importlib.util.spec_from_file_location("dsh_package", sys.argv[1])',
    'mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)',
    'mod.validate_sources(Path(sys.argv[2]))',
    'req = mod.required_resources(Path(sys.argv[2]))',
    'must = ["src/config-schema.js","src/worker.js","src/i18n.js","locale/en.json","locale/zh.json","icon.svg","cordis.patch.yml","README.md","docs/DETAIL.md","docs/DETAIL.en.md","docs/compat/WAVE2-DSH.md","scripts/package.py","backend/viewlock.py"]',
    'absent = [key for key in must if key not in req]',
    'assert not absent, absent',
    'assert not any(key.startswith("node_modules/") for key in req), [k for k in req if k.startswith("node_modules/")]',
    'tmp = Path(tempfile.mkdtemp())',
    'try:',
    '  try: mod.validate_sources(tmp); raise AssertionError("temp root must fail")',
    '  except ValueError as exc: assert "Missing required source resources" in str(exc) and "icon.svg" in str(exc), str(exc)',
    'finally:',
    '  import shutil; shutil.rmtree(tmp)',
    'print("PACKAGE_REQUIRED_OK", len(req))',
  ].join('\n')
  const result = spawnSync(stdlibPython(), ['-c', script, join(root, 'scripts', 'package.py'), root], {encoding:'utf8', windowsHide:true, timeout:30000, env:{...process.env, PYTHONDONTWRITEBYTECODE:'1'}})
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.match(result.stdout, /PACKAGE_REQUIRED_OK \d+/)
})

test('W2/P1-06 DSH-OPS-08: cross-process view write lock serializes, rejects fresh contention readably without touching view.json, and reclaims stale locks', () => {
  const script = [
    'import json, os, sys, tempfile, time',
    'from pathlib import Path',
    'sys.path.insert(0, sys.argv[1])',
    'from viewlock import ViewWriteLock',
    'with tempfile.TemporaryDirectory() as d:',
    '  target = Path(d) / "view.json"; original = "{\\"pinned\\":[],\\"archived\\":[]}"',
    '  target.write_text(original, encoding="utf-8"); lock = target.with_name("view.json.lock")',
    '  lock.write_text("other", encoding="ascii")',
    '  try:',
    '    with ViewWriteLock(target, timeout=0.15): raise AssertionError("fresh lock must reject")',
    '  except ValueError as exc:',
    '    assert "另一个 iCode 窗口正在更新视图数据" in str(exc) and "本次未写入" in str(exc), str(exc)',
    '  assert target.read_text(encoding="utf-8") == original',
    '  old = time.time() - 30; os.utime(lock, (old, old))',
    '  with ViewWriteLock(target, timeout=0.5):',
    '    assert lock.exists() and lock.read_text().isdigit(), "stale lock reclaimed and current pid written"',
    '  assert not lock.exists(), "lock released after write"',
    'print("VIEW_LOCK_OK")',
  ].join('\n')
  const result = spawnSync(stdlibPython(), ['-c', script, join(root, 'backend')], {encoding:'utf8', windowsHide:true, timeout:30000, env:{...process.env, PYTHONDONTWRITEBYTECODE:'1'}})
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.match(result.stdout, /VIEW_LOCK_OK/)
})

test('W2/P2-07 DSH-OPS-09: safe-mode terminal commands and streams fail readably before touching the worker', async () => {
  let calls = 0
  const worker = {call:async()=>{calls++;throw new Error('worker must not be called in safe mode')}}
  const terminals = new Terminals(worker, {disabled:true})
  await assert.rejects(terminals.command('terminal/environment', {sessionId:'s'}), /安全模式已启用.*DSH 终端依赖已关闭.*DSH 原标签.*iCode 原生对话与双后端切换仍可用/)
  assert.throws(() => terminals.stream('terminal/watch', {sessionId:'s'}, {send(){},fail(){}}), /安全模式已启用.*终端流已关闭/)
  assert.equal(calls, 0)
})

test('W2/P2-07: Host safe mode disables tool bridge, reports readable degradation and injects owner-only client flag for shortcut skip', () => {
  const old = {...process.env}
  try {
    process.env.DSH_ICODE_SAFE_MODE = '1'
    const rows = [], warnings = [], handlers = new Map()
    const ctx = {
      webServer: {register(){return ()=>{}}, registerUpgrade(){return ()=>{}},
        readResource:async()=>new Response('<!doctype html><title>DSH</title>',{headers:{'Content-Type':'text/html'}})},
      connection: {}, logger:{warn:m=>warnings.push(String(m))}, get:()=>undefined,
      on(event,handler){handlers.set(event,handler)},
      effect(run){run()},
    }
    applyHost(ctx,{tools:{enabled:true,allow:['demo']}})
    assert.ok(warnings.some(line => line.includes('安全模式已启用') && line.includes('iCode 原生对话')), JSON.stringify(warnings))
    const owner = {principal:{kind:'owner'},signal:new AbortController().signal}
    handlers.get('webserver/index-inject')(rows,owner)
    const script = rows.find(row => row.kind === 'script' && row.placement === 'body')
    assert.ok(script?.text.startsWith('window.__DSH_ICODE_SAFE_MODE__=true;'))
    assert.ok(script.text.includes("window.dshIcode"))
    // A non-owner never receives the injection.
    const guestRows = []
    handlers.get('webserver/index-inject')(guestRows,{principal:{kind:'guest'},signal:new AbortController().signal})
    assert.deepEqual(guestRows, [])
  } finally {
    process.env = old
  }
})

test('t42/F-03 DSH-OPS-02: stale profile link and pnpm temp dir cleanup remove only managed remnants and never touch real packages', () => {
  const base=mkdtempSync(join(tmpdir(),'t42-link-clean-'))
  try{
    const profile=join(base,'profiles','desktop','package.json')
    mkdirSync(join(base,'profiles','desktop'),{recursive:true})
    assert.deepEqual(cleanupStaleProfileLink(profile),{removed:false,reason:'absent'})
    assert.deepEqual(cleanupStaleProfileTempDirs(profile),[])
    const modulesDir=join(base,'profiles','desktop','node_modules')
    const realDir=join(modulesDir,'dsh-icode')
    const siblingDir=join(modulesDir,'other-plugin')
    const tmpOne=join(modulesDir,'dsh-icode_tmp_1984_3')
    const tmpTwo=join(modulesDir,'dsh-icode_tmp_2027_9')
    mkdirSync(realDir,{recursive:true});writeFileSync(join(realDir,'package.json'),'{"name":"dsh-icode"}')
    mkdirSync(siblingDir,{recursive:true});writeFileSync(join(siblingDir,'package.json'),'{"name":"other-plugin"}')
    mkdirSync(tmpOne,{recursive:true});writeFileSync(join(tmpOne,'stale.txt'),'x')
    mkdirSync(tmpTwo,{recursive:true});writeFileSync(join(tmpTwo,'stale.txt'),'y')
    assert.deepEqual(cleanupStaleProfileLink(profile),{removed:false,reason:'not-a-link'})
    assert.deepEqual(cleanupStaleProfileTempDirs(profile).sort(),['dsh-icode_tmp_1984_3','dsh-icode_tmp_2027_9'])
    assert.equal(existsSync(tmpOne),false)
    assert.equal(existsSync(tmpTwo),false)
    assert.ok(existsSync(join(realDir,'package.json')),'real plugin directory must never be deleted by stale-link or temp cleanup')
    assert.ok(existsSync(join(siblingDir,'package.json')),'sibling packages must never be touched by temp cleanup')
  }finally{rmSync(base,{recursive:true,force:true})}
})

test('v2 nativeToolsView exposes agent-scoped DSH tools, excludes iCode native tools, and reports live bridge status', () => {
  const cfg = {tools: {}}
  const agentTools = [
    {name: 'bash', description: 'native iCode shell'},
    {name: 'icode_native_tool', description: 'fallback native mirror'},
    {name: 'web_search', description: 'Search web', parameters: {type: 'object', properties: {q: {type: 'string'}}}},
    {name: 'dsh_memory', description: 'Memory tool'},
    {name: 'dsh_memory', description: 'Duplicate ignored'},
  ]
  const rootTools = [{name: 'root_only_tool', description: 'Root fallback tool'}]
  const agentsMap = new Map([
    ['sess-1', {ctx: {tools: {getAll: () => agentTools}}}],
    ['sess-cordis', {ctx: {get: key => key === 'tools' ? {getAll: () => [{name: 'cordis_tool', description: 'via ctx.get'}]} : undefined}}],
  ])
  const ctx = {
    get(name) {
      if (name === 'agents') return {get: id => agentsMap.get(id), list: () => [...agentsMap.values()]}
      if (name === 'tools') return {getAll: () => rootTools}
      return undefined
    },
  }
  const view = createNativeToolsView(ctx, () => cfg.tools, false)
  assert.deepEqual(view.catalog({sessionId: 'sess-1'}).map(t => t.name), ['web_search', 'dsh_memory'])
  assert.deepEqual(view.catalog({sessionId: 'sess-cordis'}).map(t => t.name), ['cordis_tool'])
  const st = view.status()
  assert.deepEqual(
    {source: st.source, mode: st.mode, enabled: st.enabled, allow: st.allow, deny: st.deny, problem: st.problem},
    {
      source: 'dsh-icode config.tools',
      mode: 'native-open',
      enabled: true,
      allow: null,
      deny: [],
      problem: '',
    },
  )
  assert.equal(typeof st.summary, 'string')
  assert.ok(st.summary.length > 0)

  // Dynamic allow/deny and disabled updates take effect immediately.
  cfg.tools = {allow: ['dsh_memory'], deny: []}
  assert.deepEqual(view.catalog({sessionId: 'sess-1'}).map(t => t.name), ['dsh_memory'])
  assert.equal(view.status().mode, 'explicit-allow')
  assert.deepEqual(view.status().allow, ['dsh_memory'])

  cfg.tools = {deny: ['web_search']}
  assert.deepEqual(view.catalog({sessionId: 'sess-1'}).map(t => t.name), ['dsh_memory'])

  cfg.tools = {enabled: false}
  assert.deepEqual(view.catalog({sessionId: 'sess-1'}), [])
  assert.equal(view.status().mode, 'disabled')
  assert.equal(view.status().enabled, false)

  // Falls back to root ctx.get('tools') when no agents have tools.
  const emptyAgentsCtx = {
    get(name) {
      if (name === 'agents') return {get: () => undefined, list: () => []}
      if (name === 'tools') return {getAll: () => rootTools}
      return undefined
    },
  }
  const rootView = createNativeToolsView(emptyAgentsCtx, () => ({}), false)
  assert.deepEqual(rootView.catalog().map(t => t.name), ['root_only_tool'])

  // Safe mode forces empty catalog and mode='safe-mode', enabled=false.
  const safeView = createNativeToolsView(ctx, () => ({enabled: true}), true)
  assert.deepEqual(safeView.catalog({sessionId: 'sess-1'}), [])
  assert.equal(safeView.status().mode, 'safe-mode')
  assert.equal(safeView.status().enabled, false)
})
