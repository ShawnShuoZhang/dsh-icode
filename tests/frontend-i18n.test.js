// Frontend i18n ownership and completeness (RM-F04-I18N-01 M1/M2/M4).
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import test from 'node:test'
import {pathToFileURL} from 'node:url'
import vm from 'node:vm'
import '../src/i18n.js'
import {root} from '../scripts/dsh.js'

const i18n=globalThis.__DSH_ICODE_I18N__
const CJK=/[\u2018-\u201f\u3000-\u303f\u3400-\u9fff\uff01-\uff60\uffe0-\uffef]/

test('t49 M1/M2: every tr() key used by src resolves to complete zh/en dictionaries with zero CJK leakage in English',()=>{
  const zhKeys=Object.keys(i18n.ZH).sort(),enKeys=Object.keys(i18n.EN).sort()
  assert.deepEqual(enKeys,zhKeys,'zh/en dictionaries must carry identical key sets')
  assert.ok(zhKeys.length>=1740,'dictionary must cover all extracted visible literals, got '+zhKeys.length)
  const leaked=[]
  for(const key of enKeys){
    assert.equal(typeof i18n.EN[key],'string',key+' English value must be string')
    assert.ok(i18n.EN[key].length>0,key+' English value must not be empty')
    if(CJK.test(i18n.EN[key]))leaked.push([key,i18n.EN[key]])
  }
  assert.deepEqual(leaked,[],'English dictionary must contain no Chinese/CJK punctuation')
  assert.equal(i18n.EN.k0271,'!','internal fullwidth trigger key is not exposed in English dictionary')

  const dir=join(root,'src')
  const files=readdirSync(dir).filter(name=>name.endsWith('.js')&&name!=='i18n.js')
  const used=new Set(),raw=[]
  for(const file of files){
    const text=readFileSync(join(dir,file),'utf8')
    for(const match of text.matchAll(/tr\('([kt][0-9]{4})'/g))used.add(match[1])
    const lines=text.split(/\r?\n/)
    for(let i=0;i<lines.length;i++){
      const line=lines[i]
      if(/^\s*(?:\/\/|\*|\/\*)/.test(line))continue
      if(CJK.test(line))raw.push(file+':'+(i+1)+': '+line.trim().slice(0,160))
    }
  }
  assert.deepEqual(raw,[],'src user-visible text must be wrapped by tr() dictionary ids; raw Chinese/fullwidth literal remains')
  for(const key of used){
    assert.ok(Object.hasOwn(i18n.ZH,key),'zh dictionary missing '+key)
    assert.ok(Object.hasOwn(i18n.EN,key),'en dictionary missing '+key)
  }
  assert.ok(used.size>=1700,'source should reference translated strings, got '+used.size+' keys')
  assert.ok(used.has('k0262')&&used.has('k1506')&&used.has('k0116')&&used.has('k0001'))
})

test('t49 M4: DSH zh maps to native zh-Hans; en and every other shipped/custom locale fall back to English, never Chinese',()=>{
  for(const id of ['zh','zh-Hans','zh-Hant','zh-CN','ZH'])assert.equal(i18n.normalize(id),'zh',id)
  for(const id of ['en','en-US','ja','es','fr','de','ru','pt','pt-PT','it','custom'])assert.equal(i18n.normalize(id),'en',id)
  assert.equal(i18n.nativeLocale('zh'),'zh-Hans')
  assert.equal(i18n.nativeLocale('zh-Hans'),'zh-Hans')
  for(const id of ['en','en-US','ja','es','fr','de','ru','pt','it','custom'])assert.equal(i18n.nativeLocale(id),'en',id)
  assert.equal(i18n.translate('zh','k0116'),'iCode 设置')
  for(const id of ['en','ja','es','fr','de','ru','pt','it'])assert.equal(i18n.translate(id,'k0116'),'iCode Settings',id+' must fall back to English')
  assert.equal(i18n.translate('en','t0001',{p0:'Plugins',p1:'pluginManager/x'}),'Use the DSH tab for Plugins (the iCode tab does not provide pluginManager/x; the original DSH tab is unaffected)')
  assert.equal(i18n.translate('zh','t0001',{p0:'插件管理',p1:'pluginManager/x'}),'请在 DSH 标签使用插件管理（iCode 标签未提供 pluginManager/x；DSH 原标签不受影响）')
  // Chinese is preserved, not reduced to English.
  for(const key of ['k0262','k0613','k0866','k1270','k1415','k1577','k1660'])assert.ok(CJK.test(i18n.ZH[key]),key+' zh copy must remain Chinese')
})

test('t49 M1/M2/M4: official DSH locale register/bind drives the same dictionaries, and metadata/detail resources are complete',()=>{
  const client=readFileSync(join(root,'src/client.js'),'utf8')
  const index=readFileSync(join(root,'src/index.js'),'utf8')
  const boot=readFileSync(join(root,'src/boot.js'),'utf8')
  assert.match(client,/locale\.register\('dsh-icode',\{zh:i18n\.ZH,en:i18n\.EN\}\)/,'plugin must register through official ctx.locale.register')
  assert.match(client,/const officialT=locale\.bind\('dsh-icode'\)/,'plugin must bind official translate namespace')
  assert.match(client,/locale\.subscribe\(\(\)=>syncLocale\(locale\.getSnapshot\(\)\)\)/,'plugin must follow official locale changes')
  assert.match(index,/const scripts = \['i18n\.js',/,'runtime must load before other injected plugin scripts')
  // Frontend transport carries active native locale; it displays backend text verbatim.
  assert.match(boot,/localeArgs\(args\)/,'request must attach backend locale')
  assert.match(boot,/window\.dshIcode\.sendPrompt\(localeInit\(init\)\)/,'DSH prompt transport must attach backend locale')
  assert.match(readFileSync(join(root,'src/reports-ui.js'),'utf8'),/api\.panel\.applyLanguage\(id\)/,'/language UI must use the synchronized language action')
  assert.match(readFileSync(join(root,'src/panel.js'),'utf8'),/config\/saveSettings',\{sessionId,updates:\{'ui\.locale':native\}/,'panel must persist native ui.locale')

  const en=JSON.parse(readFileSync(join(root,'locale/en.json'),'utf8'))
  const zh=JSON.parse(readFileSync(join(root,'locale/zh.json'),'utf8'))
  assert.equal(en.meta.detail,'docs/DETAIL.en.md');assert.equal(zh.meta.detail,'docs/DETAIL.md')
  assert.equal(en.meta.fallback,undefined,'English metadata must not claim zh-Hans fallback')
  assert.match(en.meta.title,/iCode backend switcher/)
  assert.match(en.meta.description,/English\/Chinese interface dictionaries|English/)
  const detail=readFileSync(join(root,'docs/DETAIL.en.md'),'utf8')
  assert.ok(detail.length>8000,'English detail must be a substantive guide, got '+detail.length)
  assert.doesNotMatch(detail,CJK,'English detail resource must not contain Chinese')
  assert.doesNotMatch(detail,/[\u3000-\u303f\uff01-\uff60\uffe0-\uffef]/,'English detail must not use CJK/fullwidth punctuation')
})

// t52: Node 24 has a built-in navigator.language even outside a browser. A
// hosted Linux runner reports en-US there, which must not pick the provisional
// English dictionary before DSH's official locale service has bound. These
// tests force that exact environment in a child process and exercise the real
// Host modules, not a mocked translator.
const NODE_CJK=/[\u3000-\u303f\u3400-\u9fff\uff01-\uff60\uffe0-\uffef]/

test('t52 Node regression: pure Node keeps Chinese baseline even when navigator is forced to en-US, then explicit en/zh switches all user-facing Host guidance',()=>{
  const temp=mkdtempSync(join(tmpdir(),'dsh-icode-t52-'))
  try{
    const preload=join(temp,'navigator-en.mjs')
    writeFileSync(preload,[
      'Object.defineProperty(globalThis,"navigator",{value:{language:"en-US",languages:["en-US"]},configurable:true});',
      '',
    ].join('\n'))
    const url=name=>JSON.stringify(pathToFileURL(join(root,'src',name)).href)
    const terminalAnchor=JSON.stringify(join(root,'tests','fixtures','missing-terminal-modules','anchor.js'))
    const childScript=`
import {resolve} from 'node:path'
import ${url('i18n.js')}
import {DshTools,safeModeGuidance} from ${url('tools.js')}
import {backendCompatibilityProblem} from ${url('worker.js')}
import {normalizedConfig,validateConfig} from ${url('config-schema.js')}
import {fileScope} from ${url('files.js')}
import {resolveTerminalModules} from ${url('terminal.js')}
const i=globalThis.__DSH_ICODE_I18N__
const plain={name:'demo',description:'Example',parameters:{type:'object'},host:'independent'}
const imageResult=()=>({isError:false,content:[{type:'text',text:'public'},{type:'image',data:'x'}]})
function registry(result,onExecute){
  return {
    get:()=>plain,
    getAll:()=>[plain],
    execute:async()=>{onExecute?.();return {results:[{result:result()}]}},
  }
}
async function snapshot(locale){
  if(locale)i.setActive(locale)
  const sig=new AbortController().signal
  const defaultTools=new DshTools(registry(imageResult))
  const catalog=defaultTools.catalog()
  const defaultStatus=defaultTools.status()
  let denied=''
  try{await new DshTools(registry(imageResult),{enabled:false}).execute('demo',{},sig)}catch(error){denied=error.message}
  const allowed=new DshTools(registry(imageResult),{allow:['demo']})
  let missingAttachment=''
  try{await allowed.execute('demo',{},sig)}catch(error){missingAttachment=error.message}
  const unavailableRegistry={
    get:()=>{throw new Error('ToolRegistryUnavailableError: root unloaded')},
    getAll:()=>[plain],
  }
  const unavailable=new DshTools(unavailableRegistry,{allow:['demo']},{},{warn(){}})
  let serviceError=''
  try{await unavailable.execute('demo',{},sig)}catch(error){serviceError=error.message}
  const degraded=new DshTools({
    get:()=>plain,
    getAll:()=>{throw new Error('ToolCompositionError: duplicate tool name')},
  },undefined,{}, {warn(){}})
  const degradedCatalog=degraded.catalog()
  const degradedStatus=degraded.status()
  const originalToolFailure='approval policy denied'
  const failedTool=new DshTools(registry(()=>({isError:true,
    error:{message:'',info:{code:'DENIED',reason:originalToolFailure}},content:[]})),{allow:['demo']})
  let propagatedToolError=''
  try{await failedTool.execute('demo',{},sig)}catch(error){propagatedToolError=error.message}
  let executeCalls=0
  const askError='tool "demo" requires approval, but the call has no agent to route it through'
  const askTools=new DshTools(registry(()=>({isError:true,error:{message:askError,info:{code:'APPROVAL_UNAVAILABLE'}},
    content:[{type:'text',text:askError}]})),{allow:['demo']},{},{warn(){}})
  const askStatus=askTools.status()
  let agentlessError=''
  try{await askTools.execute('demo',{},sig)}catch(error){agentlessError=error.message}
  const safeTools=new DshTools(registry(imageResult),{enabled:true,allow:['demo'],safeMode:true})
  const safeCatalog=safeTools.catalog()
  const safeStatus=safeTools.status()
  const compat=backendCompatibilityProblem('backend/info',{compatibility:{ok:false}})
  const compatOriginal=backendCompatibilityProblem('backend/info',{compatibility:{ok:false,message:'version mismatch: custom'}})
  const configIssue=validateConfig({tools:{allow:'bad'}}).issues[0].message
  let normalizedConfigError=''
  try{normalizedConfig({tools:{allow:'bad'}})}catch(error){normalizedConfigError=error.message}
  let fileOutside=''
  try{await fileScope({call:async()=>[resolve('/allowed-workspace')]},
    {workspaceFileScopeId:'session-1',location:{path:resolve('/outside-workspace/file.txt')}})}catch(error){fileOutside=error.message}
  let terminalError=''
  try{resolveTerminalModules([${terminalAnchor}])}catch(error){terminalError=error.message}
  return {
    active:i.active,native:i.native,rendered:i.rendered,bound:i.bound,
    catalog:catalog.length,defaultStatus,denied,missingAttachment,serviceError,
    degradedCatalog:degradedCatalog.length,degradedStatus,
    propagatedToolError,askStatus,agentlessError,executeCalls,
    safeGuidance:safeModeGuidance(),safeCatalog:safeCatalog.length,safeStatus,
    compat,compatOriginal,configIssue,normalizedConfigError,fileOutside,terminalError,
  }
}
const initial=await snapshot(null)
const en=await snapshot('en')
const zhAgain=await snapshot('zh')
console.log(JSON.stringify({
  navigator:globalThis.navigator?.language,
  nodeGlobals:{window:typeof globalThis.window,document:typeof globalThis.document},
  initial,en,zhAgain,
}))
`
    const env={...process.env,LANG:'en_US.UTF-8',LC_ALL:'en_US.UTF-8'}
    const run=spawnSync(process.execPath,['--import',pathToFileURL(preload).href,'--input-type=module','-e',childScript],
      {encoding:'utf8',timeout:30000,env,maxBuffer:4*1024*1024})
    assert.equal(run.status,0,'forced-en Node child failed: '+(run.error?.message||run.stderr||run.stdout))
    let observed
    try{observed=JSON.parse(run.stdout.trim())}catch(error){
      assert.fail('forced-en Node child must emit one JSON observation: '+error.message+' stdout='+run.stdout+' stderr='+run.stderr)
    }
    assert.equal(observed.navigator,'en-US','preload must actually replace Node 24 built-in navigator')
    assert.deepEqual(observed.nodeGlobals,{window:'undefined',document:'undefined'},
      'pure Node has no browser window/document; navigator alone must not be treated as a browser')

    const initial=observed.initial
    assert.equal(initial.active,'zh','pure Node without hints must start in the conservative Chinese baseline')
    assert.equal(initial.native,'zh-Hans')
    assert.equal(initial.rendered,'zh')
    assert.equal(initial.bound,false)
    assert.equal(initial.catalog,1)
    assert.equal(initial.defaultStatus.mode,'default-open')
    assert.match(initial.defaultStatus.summary,/默认开放可独立使用的 DSH 注册\/插件工具/)
    assert.match(initial.defaultStatus.approval.message,/^无 Agent 时不支持 DSH each-ask/)
    assert.match(initial.denied,/^DSH 工具不可用或未授权$/)
    assert.match(initial.missingAttachment,/^DSH 附件服务不可用，无法回传 image 内容/)
    assert.match(initial.serviceError,/^DSH 工具服务不可用：ToolRegistryUnavailableError: root unloaded$/)
    assert.equal(initial.degradedCatalog,0)
    assert.match(initial.degradedStatus.problem,/duplicate tool name/)
    assert.match(initial.degradedStatus.summary,/iCode 原生功能仍可用/)
    assert.equal(initial.propagatedToolError,'approval policy denied (DENIED)','original tool error data is propagated verbatim with structured code, not translated')
    assert.match(initial.askStatus.approval.message,/^无 Agent 时不支持 DSH each-ask/)
    assert.match(initial.agentlessError,/^无 Agent 时不支持 DSH each-ask/)
    assert.equal(initial.executeCalls,0,'an agentless each-ask rejection must never execute the tool body')
    assert.equal(initial.safeCatalog,0)
    assert.equal(initial.safeStatus.mode,'safe-mode')
    assert.match(initial.safeGuidance,/^安全模式已启用/)
    assert.equal(initial.safeStatus.problem,initial.safeGuidance)
    assert.match(initial.safeStatus.summary,/^安全模式已启用/)
    assert.equal(initial.compat,'当前 iCode 的私有 API 契约不满足，已停用 iCode 后端。')
    assert.equal(initial.compatOriginal,'version mismatch: custom','backend compatibility message supplied by backend stays verbatim')
    assert.match(initial.configIssue,/^tools\.allow 必须是字符串数组/)
    assert.match(initial.normalizedConfigError,/^dsh-icode 配置无效：/)
    assert.match(initial.fileOutside,/^文件位于当前 iCode 工作区之外$/)
    assert.match(initial.terminalError,/^DSH 终端依赖不可用（node-pty \/ @xterm）/)

    const en=observed.en
    assert.equal(en.active,'en')
    assert.equal(en.native,'en')
    assert.equal(en.rendered,'zh','rendered tracks the document bootstrap locale; setActive is a runtime translation override in Node')
    assert.equal(en.catalog,1)
    assert.equal(en.defaultStatus.mode,'default-open')
    assert.match(en.defaultStatus.summary,/Independently runnable DSH registered\/plugin tools are open by default/)
    assert.match(en.defaultStatus.summary,/DSH each-ask is unavailable without an Agent/)
    assert.match(en.defaultStatus.summary,/use allow to opt them in or deny to exclude/)
    assert.match(en.askStatus.approval.message,/^DSH each-ask is unavailable without an Agent/)
    assert.match(en.askStatus.approval.message,/APPROVAL_UNAVAILABLE/)
    assert.match(en.askStatus.approval.message,/original DSH tab/)
    assert.equal(en.denied,'DSH tool unavailable or not authorized')
    assert.equal(en.missingAttachment,'DSH attachments service unavailable; cannot return image content; enable attachments and retry')
    assert.equal(en.serviceError,'DSH tool service unavailable: ToolRegistryUnavailableError: root unloaded')
    assert.equal(en.degradedCatalog,0)
    assert.match(en.degradedStatus.problem,/duplicate tool name/)
    assert.match(en.degradedStatus.summary,/^DSH tool bridge unavailable: .*duplicate tool name.*; native iCode features remain available$/)
    assert.equal(en.propagatedToolError,'approval policy denied (DENIED)')
    assert.match(en.agentlessError,/^DSH each-ask is unavailable without an Agent: /)
    assert.match(en.agentlessError,/APPROVAL_UNAVAILABLE/)
    assert.match(en.agentlessError,/original DSH error: tool "demo" requires approval, but the call has no agent to route it through\)$/)
    assert.equal(en.executeCalls,0)
    assert.equal(en.safeCatalog,0)
    assert.equal(en.safeStatus.mode,'safe-mode')
    assert.match(en.safeGuidance,/^Safe mode enabled: .*DSH_ICODE_SAFE_MODE=1/)
    assert.equal(en.safeStatus.problem,en.safeGuidance)
    assert.match(en.safeStatus.summary,/^Safe mode enabled: DSH tool bridge disabled/)
    assert.doesNotMatch(en.safeStatus.summary,/config\.tools\.enabled=false/)
    assert.equal(en.compat,'The current iCode private API contract is not satisfied; the iCode backend is disabled.')
    assert.equal(en.compatOriginal,'version mismatch: custom')
    assert.match(en.configIssue,/^tools\.allow must be an array of strings/)
    assert.match(en.normalizedConfigError,/^Invalid dsh-icode configuration:\n/)
    assert.match(en.normalizedConfigError,/tools\.allow must be an array of strings/)
    assert.equal(en.fileOutside,'File is outside the current iCode workspace')
    assert.match(en.terminalError,/^DSH terminal dependencies unavailable \(node-pty \/ @xterm\); iCode's own terminal entry is disabled/)

    // Every generated user-facing field must be genuinely English, not merely
    // a partially translated wrapper with Chinese punctuation or fallback text.
    const generatedEn={
      defaultSummary:en.defaultStatus.summary,denial:en.denied,attachment:en.missingAttachment,
      serviceError:en.serviceError,degradedProblem:en.degradedStatus.problem,degradedSummary:en.degradedStatus.summary,
      approval:en.askStatus.approval.message,agentlessError:en.agentlessError,
      safeGuidance:en.safeGuidance,safeProblem:en.safeStatus.problem,safeSummary:en.safeStatus.summary,
      compatibilityFallback:en.compat,configIssue:en.configIssue,normalizedConfigError:en.normalizedConfigError,
      fileOutside:en.fileOutside,terminalError:en.terminalError,
    }
    for(const [field,text] of Object.entries(generatedEn)){
      assert.equal(typeof text,'string',field+' must produce text')
      assert.ok(text.length>0,field+' must not be empty')
      assert.doesNotMatch(text,NODE_CJK,field+' English output leaked CJK: '+JSON.stringify(text))
    }

    // Setting zh back restores every generated message exactly; the switch is
    // runtime state, not a one-way environment guess.
    const zhAgain=observed.zhAgain
    assert.equal(zhAgain.active,'zh')
    assert.equal(zhAgain.native,'zh-Hans')
    assert.equal(zhAgain.rendered,'zh')
    assert.deepEqual(zhAgain,initial,'explicit setActive("zh") must restore the exact Chinese baseline after English')
  }finally{
    rmSync(temp,{recursive:true,force:true})
  }
})

test('t52 browser provisional locale: only browser-shaped globals read document.lang/navigator; official binding and explicit switches still win',()=>{
  const source=readFileSync(join(root,'src/i18n.js'),'utf8')
  const runBrowser=(documentLang,navigatorLanguage='en-US',storedLocale)=>{
    const values=storedLocale===undefined?{}:{'dsh-icode:i18n-locale':storedLocale}
    const storage={getItem:key=>Object.hasOwn(values,key)?values[key]:null}
    const context={
      window:{},
      document:{documentElement:{lang:documentLang}},
      navigator:{language:navigatorLanguage,languages:[navigatorLanguage]},
      localStorage:storage,sessionStorage:storage,
    }
    vm.runInNewContext(source,context,{filename:join(root,'src','i18n.js')})
    return context.__DSH_ICODE_I18N__
  }

  const en=runBrowser('en-US')
  assert.equal(en.active,'en','browser document/navigator en-US must keep the provisional English dictionary before official binding')
  assert.equal(en.native,'en')
  assert.equal(en.rendered,'en')
  assert.equal(en.bound,false)
  assert.equal(en.t('k0116'),'iCode Settings')
  en.setActive('zh')
  assert.equal(en.active,'zh');assert.equal(en.native,'zh-Hans')
  assert.equal(en.t('k0116'),'iCode 设置')
  en.setActive('en')
  assert.equal(en.t('k0116'),'iCode Settings')
  const official=(key)=>'official:'+key
  en.bindOfficial(official,'zh')
  assert.equal(en.bound,true);assert.equal(en.active,'zh');assert.equal(en.native,'zh-Hans')
  assert.equal(en.t('k0116'),'official:k0116','official DSH translator overrides local dictionary once bound')
  const other=runBrowser('en-US')
  other.bindOfficial(official,'ja')
  assert.equal(other.active,'en','non-Chinese official locales fall back to English dictionary')
  assert.equal(other.native,'en');assert.equal(other.bound,true)
  assert.equal(other.t('k1279'),'official:k1279')
  assert.equal(other.translate('ja','k1279'),'DSH tool service unavailable: ')

  const zh=runBrowser('zh-CN')
  assert.equal(zh.active,'zh','browser document.lang zh-CN still derives Chinese provisional dictionary')
  assert.equal(zh.native,'zh-Hans')
  assert.equal(zh.t('k0116'),'iCode 设置')
  zh.bindOfficial(official,'en')
  assert.equal(zh.active,'en');assert.equal(zh.t('k0116'),'official:k0116')

  const navigatorOnly=runBrowser('', 'en-US')
  assert.equal(navigatorOnly.active,'en','a real browser document with no lang keeps navigator fallback')
  const zhNavigator=runBrowser('', 'zh-CN')
  assert.equal(zhNavigator.active,'zh')
  const hintWins=runBrowser('zh-CN','zh-CN','en')
  assert.equal(hintWins.active,'en','explicit stored locale hint still has priority over browser language')

  // The parent test process is pure Node (no window/document); even if its
  // navigator reports en-US, the imported runtime must remain on zh.
  assert.equal(typeof globalThis.window,'undefined')
  assert.equal(typeof globalThis.document,'undefined')
  assert.equal(i18n.active,'zh','pure Node process with imported runtime must keep zh baseline regardless of navigator')
})

test('t54 iCode iframe official binding: bound DSH translator always wins over provisional rendered locale (zh and en)',()=>{
  const source=readFileSync(join(root,'src','i18n.js'),'utf8')
  const runIframe=(documentLang,navigatorLanguage=documentLang)=>{
    const values={}
    const storage={getItem:key=>Object.hasOwn(values,key)?values[key]:null,setItem:(key,value)=>{values[key]=String(value)}}
    const context={
      frameElement:{id:'dsh-icode-view'},
      window:{},
      document:{documentElement:{lang:documentLang}},
      navigator:{language:navigatorLanguage,languages:[navigatorLanguage]},
      localStorage:storage,sessionStorage:storage,
    }
    vm.runInNewContext(source,context,{filename:join(root,'src','i18n.js')})
    return context.__DSH_ICODE_I18N__
  }

  // Reproduction shape of t49/t54: the isolated iframe was provisionally
  // built with English (en-US document/navigator), then DSH's official locale
  // service binds the authoritative Chinese active locale. Live t() calls
  // must immediately return official Chinese, including punctuation used by
  // model options, even while rendered remains the document's English build.
  const englishProvisional=runIframe('en-US')
  assert.equal(englishProvisional.active,'en')
  assert.equal(englishProvisional.rendered,'en')
  assert.equal(englishProvisional.bound,false)
  assert.equal(englishProvisional.t('k0116'),'iCode Settings')
  assert.equal(englishProvisional.t('k0089'),'(')
  let officialLocale='zh'
  const officialT=(key,params)=>englishProvisional.translate(officialLocale,key,params)
  englishProvisional.bindOfficial(officialT,'zh')
  assert.equal(englishProvisional.bound,true)
  assert.equal(englishProvisional.active,'zh')
  assert.equal(englishProvisional.native,'zh-Hans')
  assert.equal(englishProvisional.rendered,'en','rendered still records the provisional dictionary used to build module tables')
  assert.equal(englishProvisional.t('k0116'),'iCode 设置','official zh must override provisional rendered en in iframe, not return "iCode Settings"')
  assert.equal(englishProvisional.t('k0089'),'（','official zh punctuation must override provisional rendered en ASCII parenthesis')
  assert.equal(englishProvisional.t('k0283'),'）')
  assert.equal(englishProvisional.t('k1279'),'DSH 工具服务不可用：')
  assert.equal(englishProvisional.rendered,'en','calling t() must not mutate rendered')
  // The official locale can subsequently become English and the very same
  // document must immediately follow it, without depending on rendered.
  officialLocale='en'
  englishProvisional.bindOfficial(officialT,'en')
  assert.equal(englishProvisional.active,'en');assert.equal(englishProvisional.native,'en')
  assert.equal(englishProvisional.t('k0116'),'iCode Settings')
  assert.equal(englishProvisional.t('k0089'),'(')

  // Inverse reproduction: iframe built with provisional Chinese (zh-CN),
  // then DSH official locale is English. t() must use official English and
  // never keep Chinese from rendered. Non-Chinese official locales also
  // follow the official translator and map active/native to the English
  // fallback without overriding what the official service returns.
  const chineseProvisional=runIframe('zh-CN')
  assert.equal(chineseProvisional.active,'zh');assert.equal(chineseProvisional.rendered,'zh')
  assert.equal(chineseProvisional.t('k0116'),'iCode 设置')
  assert.equal(chineseProvisional.t('k0089'),'（')
  let zhOfficialLocale='en'
  const zhOfficialT=(key,params)=>chineseProvisional.translate(zhOfficialLocale,key,params)
  chineseProvisional.bindOfficial(zhOfficialT,'en')
  assert.equal(chineseProvisional.bound,true);assert.equal(chineseProvisional.active,'en');assert.equal(chineseProvisional.native,'en')
  assert.equal(chineseProvisional.rendered,'zh')
  assert.equal(chineseProvisional.t('k0116'),'iCode Settings','official en must override provisional rendered zh in iframe, not return "iCode 设置"')
  assert.equal(chineseProvisional.t('k0089'),'(')
  assert.equal(chineseProvisional.t('k1279'),'DSH tool service unavailable: ')
  zhOfficialLocale='zh'
  chineseProvisional.bindOfficial(zhOfficialT,'zh')
  assert.equal(chineseProvisional.active,'zh');assert.equal(chineseProvisional.t('k0116'),'iCode 设置')
  // ja/es/etc. normalize to English fallback while the bound official
  // translator remains the single source for returned strings.
  zhOfficialLocale='en'
  chineseProvisional.bindOfficial(zhOfficialT,'ja')
  assert.equal(chineseProvisional.active,'en');assert.equal(chineseProvisional.native,'en')
  assert.equal(chineseProvisional.t('k0116'),'iCode Settings')

  // If the official translator itself throws, t() falls back to translate()
  // with the official active locale (not provisional rendered). With active
  // zh and rendered en this must still produce Chinese.
  const fallback=runIframe('en-US')
  fallback.bindOfficial(()=>{throw new Error('official translator unavailable')},'zh')
  assert.equal(fallback.bound,true);assert.equal(fallback.active,'zh');assert.equal(fallback.rendered,'en')
  assert.equal(fallback.t('k0116'),'iCode 设置')
  assert.equal(fallback.t('k0089'),'（')
  fallback.bindOfficial(()=>{throw new Error('official translator unavailable')},'en')
  assert.equal(fallback.t('k0116'),'iCode Settings')
})
