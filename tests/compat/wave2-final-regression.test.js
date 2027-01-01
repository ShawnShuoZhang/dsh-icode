// Independent final-regression evidence for Wave 2 additions. This file is
// authored by QA and does not reuse the implementers' test files/fixtures for
// its assertions. Unit-only cases are labelled as such; the real-iCode and
// cross-process cases use the installed runtime and operating-system processes.
import assert from 'node:assert/strict'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,statSync,writeFileSync} from 'node:fs'
import {spawn,spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {Config,normalizedConfig,validateConfig} from '../../src/config-schema.js'
import {Terminals} from '../../src/terminal.js'
import {workingDirectory,pythonPath} from '../../src/worker.js'
import {profileFile,requireLaunchProfile,resolveProfileName,root} from '../../scripts/dsh.js'
import {isSupportedNode,platformSupport,requireSupportedPlatform} from '../../scripts/runtime.js'

const temp = (t,label='t12-wave2-') => {
  const dir=mkdtempSync(join(tmpdir(),label))
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:12,retryDelay:150}))
  return dir
}

const py=(script,args=[],timeout=30000) => spawnSync(pythonPath(),['-c',script,...args],{
  encoding:'utf8',windowsHide:true,timeout,
  env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'},
})

test('FINAL-W2-Config DSH-INT-09: independent Standard Schema boundaries reject malformed tools config by path and never mutate input',()=>{
  assert.equal(Config['~standard'].version,1)
  assert.equal(Config['~standard'].vendor,'dsh-icode')
  assert.ok(Object.isFrozen(Config)&&Object.isFrozen(Config['~standard']))
  for(const empty of [undefined,null,{}]) assert.deepEqual(validateConfig(empty),{value:{tools:{}}})
  const input={tools:{enabled:false,allow:['alpha.tool','beta-tool_2'],deny:['gamma']}}
  const frozen=JSON.stringify(input)
  assert.deepEqual(Config['~standard'].validate(input),{value:{tools:{enabled:false,allow:['alpha.tool','beta-tool_2'],deny:['gamma']}}})
  assert.equal(JSON.stringify(input),frozen,'validation must not rewrite raw config')
  const allowResult=Config['~standard'].validate(input)
  allowResult.value.tools.allow.push('mutated')
  assert.deepEqual(input.tools.allow,['alpha.tool','beta-tool_2'],'output list must be independent')
  const denied=[
    [{tools:{allow:'alpha'}},'tools.allow 必须是字符串数组',['tools','allow']],
    [{tools:{allow:['ok',''] }},'每一项必须是非空工具名字符串',['tools','allow',1]],
    [{tools:{allow:['ok','  '] }},'每一项必须是非空工具名字符串',['tools','allow',1]],
    [{tools:{deny:['ok','ok'] }},'不应重复列出工具',['tools','deny',1]],
    [{tools:{deny:[false]}},'每一项必须是非空工具名字符串',['tools','deny',0]],
    [{tools:{enabled:'false'}},'tools.enabled 必须是布尔值',['tools','enabled']],
    [{tools:{enabled:1}},'tools.enabled 必须是布尔值',['tools','enabled']],
    [{tools:{futureOption:1}},'不支持的 tools 配置键',['tools','futureOption']],
    [{futureRoot:{}},'不支持的 dsh-icode 配置键',['futureRoot']],
    [{tools:[]},'tools 必须是对象',['tools']],
    [['tools'],'配置必须是对象',[]],
  ]
  for(const [bad,message,path] of denied){
    const result=validateConfig(bad)
    assert.equal(result.value,undefined)
    assert.equal(result.issues.length,1,JSON.stringify(bad))
    assert.match(result.issues[0].message,new RegExp(message))
    assert.deepEqual(result.issues[0].path.map(p=>p.key),path)
    assert.throws(()=>normalizedConfig(bad),new RegExp('dsh-icode 配置无效[\\s\\S]*'+message))
  }
  assert.deepEqual(validateConfig({tools:{allow:[],deny:[]}}),{value:{tools:{allow:[],deny:[]}}})
})

test('FINAL-W2-Entry BASE-07/BASE-05/DSH-OPS-03/05: product launchers refuse unsupported Node or foreign profiles before touching DSH_HOME',t=>{
  assert.deepEqual(platformSupport('win32'),{supported:true,platform:'win32',reason:'Windows x64 是当前唯一实测与声明的支持平台'})
  for(const name of ['darwin','linux','freebsd']){
    const support=platformSupport(name)
    assert.equal(support.supported,false)
    assert.match(support.reason,/仅 Windows x64|未声明支持/)
  }
  assert.equal(requireSupportedPlatform().supported,true)
  const home=join(temp(t),'Home 中文 & !')
  const env={...process.env,DSH_HOME:home,DSH_PROFILE:'other-team',DSH_CLI:join(home,'absent-cli.cmd')}
  delete env.DSH_ICODE_ALLOW_UNSUPPORTED_NODE
  const start=spawnSync(process.execPath,[join(root,'scripts','start.js'),'--no-open','--port','0'],{env,encoding:'utf8',windowsHide:true,timeout:20000})
  assert.equal(start.status,1,start.stdout+start.stderr)
  assert.match(start.stderr,isSupportedNode()?/DSH_PROFILE=other-team.*不匹配/:/不在 dsh-icode 声明的支持范围/)
  assert.equal(existsSync(home),false,'refused start must not create DSH_HOME/profile')
  // Explicit diagnostic override may pass the Node gate, but must still stop
  // at the profile gate before CLI discovery or any write.
  const withOverride={...env,DSH_ICODE_ALLOW_UNSUPPORTED_NODE:'1'}
  for(const [script,args,pattern] of [
    ['scripts/start.js',['--install-web'],/DSH_PROFILE=other-team.*不匹配/],
    ['scripts/desktop.js',['install'],/DSH_PROFILE=other-team.*不匹配/],
    ['scripts/start.js',['--no-open'],/DSH_PROFILE=\.\.\/escape.*不匹配/],
  ]){
    const childEnv={...withOverride}
    if(pattern.source.includes('escape')) childEnv.DSH_PROFILE='../escape'
    const run=spawnSync(process.execPath,[join(root,script),...args],{env:childEnv,encoding:'utf8',windowsHide:true,timeout:20000})
    assert.equal(run.status,1,script+' '+run.stdout+run.stderr)
    assert.match(run.stderr,pattern)
    assert.equal(existsSync(home),false)
  }
  const saved={...process.env}
  try{
    process.env.DSH_HOME=home
    delete process.env.DSH_PROFILE
    assert.equal(profileFile('Team_A-2.x'),join(home,'profiles','Team_A-2.x','package.json'))
    assert.equal(resolveProfileName('Team_A-2.x'),'Team_A-2.x')
    for(const bad of ['../x','a/b','a\\b','.', '..','','中文','a b','x'.repeat(65)]) assert.throws(()=>resolveProfileName(bad),/profile 名称无效/)
    process.env.DSH_PROFILE='Team_A-2.x'
    assert.throws(()=>requireLaunchProfile('web'),/不匹配/)
    assert.throws(()=>requireLaunchProfile('desktop'),/不匹配/)
    assert.equal(existsSync(home),false,'pure profile helpers must not touch disk')
  }finally{process.env=saved}
  // Non-Windows platforms are a controlled product refusal, not a claim of support.
  const oldPlatform=Object.getOwnPropertyDescriptor(process,'platform')
  try{
    // process.platform is configurable on Node; restore immediately after the gate.
    Object.defineProperty(process,'platform',{value:'darwin',configurable:true})
    assert.throws(()=>requireSupportedPlatform('start'),/start 已拒绝.*未声明支持.*仅.*Windows x64.*不启动、不改 profile/)
  }finally{Object.defineProperty(process,'platform',oldPlatform)}
})

test('FINAL-W2-Cwd DSH-OPS-05/DSH-INT-23: workdir override validates only an existing directory and plain Web leaves the choice to Host cwd',t=>{
  const dir=temp(t)
  const missing=join(dir,'must-not-be-created')
  const saved={...process.env}
  try{
    process.env.DSH_ICODE_WORKDIR=missing
    assert.throws(()=>workingDirectory(),/不存在.*不会静默创建/)
    assert.equal(existsSync(missing),false)
    const notDir=join(dir,'file.txt'); writeFileSync(notDir,'x')
    process.env.DSH_ICODE_WORKDIR=notDir
    assert.throws(()=>workingDirectory(),/不是可用的目录/)
    const valid=join(dir,'工作 & dir !'); mkdirSync(valid)
    process.env.DSH_ICODE_WORKDIR=valid
    assert.equal(workingDirectory(),valid)
    delete process.env.DSH_ICODE_WORKDIR
    if(!process.versions.electron) assert.equal(workingDirectory(),process.cwd())
    else {
      // Desktop keeps its documented first-run Documents/iCode default, but
      // the DSH_ICODE_WORKDIR override above must still win when set.
      assert.match(workingDirectory().toLowerCase(),/documents[\\/]icode$/)
    }
  }finally{process.env=saved}
})

test('FINAL-W2-Package DSH-INT-08/DSH-OPS-06: real package.py validates every explicit/discovered resource and names a missing source before packing',t=>{
  const dir=temp(t)
  const script=[
    'import importlib.util, pathlib, shutil, sys, tempfile',
    'repo=pathlib.Path(sys.argv[1])',
    'spec=importlib.util.spec_from_file_location("pkg",repo/"scripts/package.py")',
    'mod=importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)',
    'tmp=pathlib.Path(sys.argv[2])',
    'required=sorted(mod.required_resources(repo))',
    'for rel in required:',
    '  src=repo/rel; dst=tmp/rel; dst.parent.mkdir(parents=True,exist_ok=True); shutil.copy2(src,dst)',
    'mod.validate_sources(tmp)',
    'assert len(required)>=230, len(required)',
    'for core in ["src/config-schema.js","backend/viewlock.py","locale/en.json","locale/zh.json","icon.svg","README.md","docs/compat/contract.md","docs/compat/WAVE2-ICODE.md","docs/compat/WAVE2-DSH.md","tests/compat/wave1-transport-faults.test.js"]:',
    '  assert core in required, core',
    'for missing in ["src/config-schema.js","locale/en.json","docs/compat/contract.md"]:',
    '  saved=(tmp/missing).read_bytes(); (tmp/missing).unlink()',
    '  try:',
    '    try: mod.validate_sources(tmp); raise AssertionError("must reject "+missing)',
    '    except ValueError as exc:',
    '      assert "Missing required source resources" in str(exc) and missing in str(exc), str(exc)',
    '  finally: (tmp/missing).write_bytes(saved)',
    'mod.validate_sources(tmp)',
    'print("INDEPENDENT_PACKAGE_REQUIRED_OK",len(required),flush=True)',
  ].join('\n')
  const result=py(script,[root,dir],60000)
  assert.equal(result.status,0,result.stdout+result.stderr)
  assert.match(result.stdout,/INDEPENDENT_PACKAGE_REQUIRED_OK \d+/)
})

test('FINAL-W2-ThemeLocale DSH-INT-36/DSH-OPS-10/11/12: independent token/fallback and metadata scan records real English detail and no zh-Hans fallback claim',()=>{
  const src=root+'/src'
  let refs=0,missing=[],all=''
  for(const name of readdirSync(src).filter(n=>n.endsWith('.css'))){
    const css=readFileSync(join(src,name),'utf8')
    all+=css
    for(const match of css.matchAll(/var\(\s*(--(?:dsw|dsh)-[A-Za-z0-9-]+)\s*([^)]*)\)/g)){
      // Count reads, whether var() starts with whitespace or is directly packed.
      refs++
      if(!/^\s*,/.test(match[2])) missing.push(name+': '+match[1])
    }
  }
  assert.ok(refs>=60,'expected a meaningful private-token surface, saw '+refs)
  assert.deepEqual(missing,[])
  assert.ok(!all.includes('data-windows-menu'),'dead 0.4 DOM selector must be removed')
  assert.ok(all.includes('var(--dsh-windows-titlebar-height,0px)'))
  assert.ok(all.includes('light-dark('))
  const en=JSON.parse(readFileSync(join(root,'locale/en.json'),'utf8'))
  const zh=JSON.parse(readFileSync(join(root,'locale/zh.json'),'utf8'))
  for(const [label,locale] of [['en',en],['zh',zh]]){
    assert.equal(typeof locale.meta.title,'string'); assert.ok(locale.meta.title.trim())
    assert.equal(typeof locale.meta.description,'string'); assert.ok(locale.meta.description.trim())
    assert.equal(typeof locale.meta.detail,'string'); assert.ok(existsSync(join(root,locale.meta.detail)),label+' detail path')
  }
  assert.equal(en.meta.language,'en'); assert.equal(zh.meta.language,'zh-Hans')
  assert.notEqual(en.meta.fallback,'zh-Hans','English metadata must no longer declare a Chinese fallback')
  assert.notEqual(en.meta.title,zh.meta.title)
  assert.notEqual(en.meta.description,zh.meta.description)
  const detail=readFileSync(join(root,en.meta.detail),'utf8')
  assert.doesNotMatch(detail,/[\u3400-\u9fff\u3000-\u303f\uff01-\uff60\uffe0-\uffef]/,'English detail resource must not contain Chinese text or CJK punctuation')
  assert.match(detail,/Using iCode in DSH Desktop and Web/)
  assert.ok(en.meta.detail.endsWith('docs/DETAIL.en.md'))
  assert.notEqual(en.meta.detail,zh.meta.detail)
})

test('FINAL-W2-Lock DSH-OPS-08: two independent OS processes really serialize view writes, reject fresh contention without touching bytes, and reclaim stale locks',async t=>{
  const dir=temp(t)
  const target=join(dir,'view.json')
  const worker=[
    'import pathlib,sys,time',
    'sys.path.insert(0,sys.argv[1])',
    'from viewlock import ViewWriteLock',
    'target=pathlib.Path(sys.argv[2]); target.write_text("before",encoding="utf-8")',
    'with ViewWriteLock(target,timeout=1.0):',
    '  target.write_text("inside-locked",encoding="utf-8")',
    '  print("LOCKED",flush=True)',
    '  time.sleep(0.45)',
    '  target.write_text("last-writer-A",encoding="utf-8")',
    'assert not target.with_name("view.json.lock").exists()',
  ].join('\n')
  const child=spawn(pythonPath(),['-c',worker,join(root,'backend'),target],{stdio:['ignore','pipe','pipe'],windowsHide:true,env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}})
  let stderr=''; child.stderr.on('data',d=>{stderr+=d})
  try{
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('lock worker did not signal LOCKED: '+stderr)),10000)
      let out=''
      child.stdout.on('data',d=>{out+=d; if(out.includes('LOCKED')){clearTimeout(timer); resolve()}})
      child.on('exit',code=>{if(!out.includes('LOCKED')){clearTimeout(timer); reject(new Error('lock worker exited '+code+': '+stderr))}})
    })
    assert.equal(readFileSync(target,'utf8'),'inside-locked')
    const contender=[
      'import pathlib,sys',
      'sys.path.insert(0,sys.argv[1])',
      'from viewlock import ViewWriteLock',
      'target=pathlib.Path(sys.argv[2])',
      'before=target.read_bytes()',
      'try:',
      '  with ViewWriteLock(target,timeout=0.08): raise AssertionError("contender acquired a fresh lock")',
      'except ValueError as exc:',
      '  assert "另一个 iCode 窗口正在更新视图数据" in str(exc) and "本次未写入" in str(exc), str(exc)',
      'assert target.read_bytes()==before, "contending writer changed target bytes"',
      'print("CONTENTION_REFUSED_OK",flush=True)',
    ].join('\n')
    const contenderResult=py(contender,[join(root,'backend'),target],10000)
    assert.equal(contenderResult.status,0,contenderResult.stdout+contenderResult.stderr)
    assert.match(contenderResult.stdout,/CONTENTION_REFUSED_OK/)
    const [code]=await once(child,'exit')
    assert.equal(code,0,stderr)
    assert.equal(readFileSync(target,'utf8'),'last-writer-A','holder wrote after contender was refused')
    assert.equal(existsSync(target+'.lock'),false)
    const stale=[
      'import os,pathlib,sys,time',
      'sys.path.insert(0,sys.argv[1])',
      'from viewlock import ViewWriteLock',
      'target=pathlib.Path(sys.argv[2])',
      'lock=pathlib.Path(str(target)+".lock"); lock.write_text("orphan-pid",encoding="ascii")',
      'old=time.time()-40; os.utime(lock,(old,old))',
      'with ViewWriteLock(target,timeout=0.5,stale=15):',
      '  assert lock.exists() and lock.read_text().strip()==str(os.getpid())',
      'assert not lock.exists()',
      'print("STALE_RECLAIMED_OK",flush=True)',
    ].join('\n')
    const staleResult=py(stale,[join(root,'backend'),target],10000)
    assert.equal(staleResult.status,0,staleResult.stdout+staleResult.stderr)
    assert.match(staleResult.stdout,/STALE_RECLAIMED_OK/)
  }finally{
    if(child.exitCode===null){child.kill(); await once(child,'exit').catch(()=>{})}
  }
})

test('FINAL-W2-SafeMode DSH-OPS-09: independent Terminals gate refuses command and stream before any worker call',async()=>{
  let touched=0
  const spy={call:async()=>{touched++;throw new Error('must not be reached')}}
  const terminals=new Terminals(spy,{disabled:true})
  await assert.rejects(terminals.command('terminal/create',{cwd:root}),/安全模式已启用.*DSH 终端依赖已关闭.*DSH 原标签.*iCode 原生对话与双后端切换仍可用/)
  let failed=null
  assert.throws(()=>terminals.stream('terminal/attach',{sessionId:'irrelevant'},{send(){failed='send'},fail(e){failed=e}}),/安全模式已启用.*终端流已关闭/)
  assert.equal(touched,0)
  assert.equal(failed,null,'disabled stream must be refused synchronously, not sent/failed later')
  // Normal mode construction is not disabled by default.
  const normal=new Terminals(spy)
  assert.equal(normal.disabled,false)
  normal.dispose()
})

test('FINAL-W2-Backend IC-ARCH-05/IC-CAP-23/IC-UNICODE-EDGE: real iCode Python tail/device-name/manual edges and view recovery survive independent inputs',t=>{
  const dir=temp(t)
  const script=[
    'import asyncio, json, os, pathlib, subprocess, sys',
    'from types import SimpleNamespace',
    'from unittest.mock import patch',
    'root=pathlib.Path(sys.argv[1]); work=pathlib.Path(sys.argv[2])',
    'sys.path.insert(0,str(root/"backend"))',
    'from references import utf8_tail',
    'from media import safe_leaf',
    'from resources import reserved_windows_name',
    'from workspaces import Workspaces, identity',
    '# IC-CAP-23/P2-14: every limit keeps a complete trailing character and loses at most one partial char.',
    'body=("前文甲乙丙😀👩‍👩‍👧\\n"*3000).encode("utf-8")',
    'assert len(body)>65536',
    'for limit in list(range(1,25))+[100,1024,65536,65537,70000]:',
    '  out=utf8_tail(body,limit); encoded=out.encode("utf-8")',
    '  assert "\\ufffd" not in out',
    '  assert len(encoded)<=limit, (limit,len(encoded))',
    '  assert body.endswith(encoded)',
    'assert utf8_tail(body,0)==""',
    '# IC-CAP-23/P2-14: Windows device names are neutralized by media safe_leaf and rejected by resource names.',
    'for raw in ["CON.png","aux.txt","COM1","LPT9.log","CONIN$.txt","CONOUT$","name. ","..hidden"]:',
    '  leaf=safe_leaf(raw); assert not reserved_windows_name(leaf), (raw,leaf); assert leaf and not leaf.endswith((" ",".")), leaf',
    'for value in ["CON","dir/aux.txt","skills/COM1.md","LPT9.log","NUL"]: assert reserved_windows_name(value), value',
    'for value in ["console","COM0","LPT10","auxiliary","normal.md"]: assert not reserved_windows_name(value), value',
    '# IC-ARCH-05: a real NTFS junction and target share one identity; a distinct target does not.',
    'target=work/"真实 target"; other=work/"other target"; target.mkdir(); other.mkdir()',
    'alias=work/"junction alias"',
    'created=subprocess.run(["cmd","/c","mklink","/J",str(alias),str(target)],capture_output=True,text=True)',
    'assert created.returncode==0, created.stderr+created.stdout',
    'assert identity(alias)==identity(target) and identity(target)!=identity(other)',
    '# IC-ARCH-03/P2-15: real 0.43 manual registry has 28 commands and tolerates a future 29th.',
    'import commands as ic_commands',
    'from chrys.app.tui.screens.main.commands import MainSlashCommandRegistry',
    'ic_commands.manuals.cache_clear(); rows=ic_commands.manuals()',
    'assert len(rows)==28, len(rows)',
    'original=MainSlashCommandRegistry.build',
    'def extended(self):',
    '  values=list(original(self)); base_item=next(v for v in values if v.name=="new")',
    '  values.append(SimpleNamespace(name="future-native-29",description="",aliases=["future-alias"],synopsis="/future-native-29",man_page=base_item.man_page,options_help=())); return values',
    'ic_commands.manuals.cache_clear()',
    'with patch.object(MainSlashCommandRegistry,"build",extended): future_rows=ic_commands.manuals()',
    'assert len(future_rows)==29',
    'last=future_rows[-1]; assert last["name"]=="future-native-29" and last["description"]=="iCode 原生命令" and last["body"].strip() and last["aliases"]==["future-alias"], last',
    'with patch.object(MainSlashCommandRegistry,"build",extended): ic_commands.manuals.cache_clear(); en_rows=ic_commands.manuals("en"); last_en=en_rows[-1]',
    'assert last_en["name"]=="future-native-29" and last_en["description"]=="iCode native commands" and "Start a completely new" in last_en["body"], last_en',
    '# IC-CAP-24/P2-13: real view store recovers corrupt JSON, preserves valid unknown keys and native history bytes.',
    'native=work/"native-history.bin"; native.write_bytes(b"native-unchanged")',
    'store_root=work/"sessions"; store_root.mkdir()',
    'store=SimpleNamespace(sessions_root=str(store_root)); view=store_root.parent/"dsh-icode"/"view.json"; view.parent.mkdir()',
    'corrupt=b"{bad json\\n"*4; view.write_bytes(corrupt)',
    'ws=Workspaces(store,{},lambda *a,**k:None)',
    'assert ws.recovery and "view.json" in ws.recovery and "原生会话历史与配置未改动" in ws.recovery, ws.recovery',
    'backups=list(view.parent.glob("view.json.corrupt-*")); assert len(backups)==1 and backups[0].read_bytes()==corrupt',
    'recovered=json.loads(view.read_text("utf-8")); assert isinstance(recovered,dict)',
    'assert all(k in ws.state for k in ["pinned","archived","aliases","directories","names","sessionOrder","feedback","toolFilters"])',
    'assert native.read_bytes()==b"native-unchanged"',
    '# A later object with unknown valid top-level key and malformed known key normalizes only known state.',
    'view.write_text(json.dumps({"confirmedApprovalMode":True,"pinned":["keep"],"aliases":{"session-1":"x"},"archived":"bad"}),encoding="utf-8")',
    'ws2=Workspaces(store,{},lambda *a,**k:None)',
    'assert ws2.state["confirmedApprovalMode"] is True and ws2.state["pinned"]==["keep"] and ws2.state["aliases"]=={"session-1":"x"} and ws2.state["archived"]==[], ws2.state',
    'assert ws2.recovery and native.read_bytes()==b"native-unchanged"',
    'print("INDEPENDENT_BACKEND_EDGE_OK",flush=True)',
  ].join('\n')
  const result=py(script,[root,dir],45000)
  assert.equal(result.status,0,result.stdout+result.stderr)
  assert.match(result.stdout,/INDEPENDENT_BACKEND_EDGE_OK/)
  assert.equal(existsSync(join(dir,'__pycache__')),false,'fixture-invoked Python must not pollute packaging with pycache')
})

test('FINAL-W2-Manual REPRO IC-CAP-02/IC-CMD-28: every one of the 28 real iCode manual rows must have a non-whitespace body',()=>{
  const script=[
    'import pathlib, sys',
    'sys.path.insert(0,str(pathlib.Path(sys.argv[1])/"backend"))',
    'import commands',
    'commands.manuals.cache_clear()',
    'rows=commands.manuals()',
    'assert [r["name"] for r in rows]==["new","clear","exit","resume","fork","btw","rename","sessions","theme","language","workspace","chdir","copy","fold","diff","rollback","approval","models","buddy","agents","reload","runtime","usage","settings","plugins","workflow","help","man"]',
    'blank=[r["name"] for r in rows if not r["body"].strip()]',
    'print("REAL_MANUAL_BODY_AUDIT",len(rows),"blank="+",".join(blank),flush=True)',
    'assert not blank, "blank manual bodies for: "+", ".join(blank)',
  ].join('\n')
  const result=py(script,[root],30000)
  assert.equal(result.status,0,result.stdout+result.stderr)
  assert.match(result.stdout,/REAL_MANUAL_BODY_AUDIT 28 blank=\s*$/m)
})

test('FINAL-W2-Editor IC-CAP-18/IC-EXT-11/IC-CAP-23: real iCode DraftEditors keep Vim/insert state across idle pauses, resume a parked 17th editor and accept composed input once',t=>{
  const dir=temp(t)
  const script=[
    'import asyncio, pathlib, sys',
    'from types import SimpleNamespace',
    'root=pathlib.Path(sys.argv[1]); sys.path.insert(0,str(root/"backend"))',
    'from draft_keys import DraftEditors',
    'async def main():',
    '  ed=DraftEditors()',
    '  def chat(name): return SimpleNamespace(id=name,app=SimpleNamespace(settings=SimpleNamespace(editor_keymap="standard")))',
    '  def stroke(ch): return [ch,ch if len(ch)==1 else None]',
    '  a=chat("qa-editor-a"); b=chat("qa-editor-b")',
    '  v=ed.handle(a,{"mode":"vim","text":"xyzw","cursor":0,"anchor":0})',
    '  assert v["mode"]=="vim" and v["state"]=="normal" and v["acceptsText"] is False and v["cursor"]==0',
    '  await asyncio.sleep(2.15)',
    '  keyed=ed.handle(a,{"token":v["token"],"keys":[stroke("x")]})',
    '  assert keyed["mode"]=="vim" and keyed["state"]=="normal" and keyed["acceptsText"] is False and keyed["token"]==v["token"]',
    '  assert keyed.get("text")=="yzw" and keyed["cursor"]==0, keyed',
    '  ins=ed.handle(a,{"mode":"vim","text":"seed","cursor":0,"anchor":0})',
    '  inserted=ed.handle(a,{"token":ins["token"],"keys":[stroke("i")]})',
    '  assert inserted["state"]=="insert" and inserted["acceptsText"] is True',
    '  await asyncio.sleep(2.05)',
    '  typed=ed.handle(a,{"token":ins["token"],"keys":[["Z","Z"],["中","中"]]})',
    '  assert typed["state"]=="insert" and typed["text"]=="Z中seed", typed',
    '  saved=ed.handle(a,{"token":ins["token"],"keys":[stroke("escape"),stroke(":"),stroke("w"),stroke("q"),stroke("enter")]})',
    '  assert saved["intent"]=="accept" and saved["mode"]=="vim", saved',
    '  for start in [ed.handle(a,{"token":v["token"],"close":True}),ed.handle(a,{"token":ins["token"],"close":True})]: assert start=={}',
    '  rows=[]',
    '  for i in range(18):',
    '    who=a if i%2 else b',
    '    row=ed.handle(who,{"mode":"vim","text":"row-"+str(i),"cursor":0,"anchor":0}); rows.append((who,row["token"],i))',
    '  assert len(ed.buffers)==16 and len(ed.parked)==2, (len(ed.buffers),len(ed.parked))',
    '  old_who,old_token,old_i=rows[0]; fresh_who,fresh_token,fresh_i=rows[-1]',
    '  resumed=ed.handle(old_who,{"token":old_token,"keys":[stroke("x")]})',
    '  assert resumed["token"]==old_token and resumed["mode"]=="vim" and resumed.get("text") is not None, resumed',
    '  untouched=ed.handle(fresh_who,{"token":fresh_token,"keys":[]})',
    '  assert untouched["token"]==fresh_token and untouched["mode"]=="vim" and "text" not in untouched, untouched',
    '  try: ed.handle(b if old_who is a else a,{"token":old_token,"keys":[]}); raise AssertionError("cross-session token accepted")',
    '  except ValueError as exc: assert "过期" in str(exc), str(exc)',
    '  ed.handle(old_who,{"token":old_token,"close":True})',
    '  try: ed.handle(old_who,{"token":old_token,"keys":[stroke("x")]}); raise AssertionError("closed editor resumed")',
    '  except ValueError as exc: assert "过期" in str(exc), str(exc)',
    '  composed="e\\u0301"+"\\u2764\\ufe0f"+"\\U0001f469\\u200d\\U0001f469\\u200d\\U0001f467"+"中文"',
    '  c=ed.handle(a,{"mode":"standard","text":"","keys":[[composed,composed],["\\U0001f44d\\U0001f3fd","\\U0001f44d\\U0001f3fd"]]})',
    '  assert c["mode"]=="standard" and c["text"]==composed+"\\U0001f44d\\U0001f3fd", c',
    '  await asyncio.sleep(0.05)',
    '  print("INDEPENDENT_REAL_EDITOR_IDLE_OK",flush=True)',
    'asyncio.run(main())',
  ].join('\n')
  const result=py(script,[root],30000)
  assert.equal(result.status,0,result.stdout+result.stderr)
  assert.match(result.stdout,/INDEPENDENT_REAL_EDITOR_IDLE_OK/)
})
