import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {Script,runInNewContext} from 'node:vm'
import {apply} from '../src/index.js'

// Parse the actual injected bootstrap as a single script. A syntax error in
// any of its parts would break DSH's native iCode panels and controls.
test('DSH Web injects a complete, parseable, non-hijacking native client for the active owner only',t=>{
  const handlers=new Map()
  apply({
    on:(event,handler)=>handlers.set(event,handler),
    get:name=>({tools:{getAll:()=>[],get:()=>undefined,execute:async()=>({results:[]})},
      attachments:{},clientModules:{graphFor:()=>({rev:'',entries:[],batches:[]})}})[name],
    logger:{info(){},warn(){}},
    effect(run){
      const dispose=run()
      if(dispose)t.after(dispose)
    },
    webServer:{register(){},registerUpgrade(){}},
  })
  const inject=handlers.get('webserver/index-inject')
  const entries=[],owner={principal:{kind:'owner'},signal:new AbortController().signal}
  inject(entries,{...owner,principal:{kind:'guest'}})
  inject(entries,{...owner,signal:AbortSignal.abort()})
  assert.deepEqual(entries,[])
  inject(entries,owner)
  assert.deepEqual(entries.map(row=>row.kind),['style','script'])
  const boot=entries[1].text
  assert.match(boot,/window\.dshIcode/)
  assert.match(boot,/pages\.settings\s*=/)
  assert.doesNotMatch(boot,/dsh-icode-view/)
  // Must never overwrite or hijack DSH's transport global (read-only __DSH_TRANSPORT__?.fetch is allowed for Desktop).
  assert.doesNotMatch(boot,/__DSH_TRANSPORT__\s*=|defineProperty\([^)]*__DSH_TRANSPORT__/)
  new Script(boot,{filename:'dsh-icode native client bootstrap'})
  new Script(readFileSync(new URL('../src/client.js',import.meta.url),'utf8'),{filename:'client.js'})
})

test('Desktop dsh-app:// transport: RPC, streaming SSE events, and ZIP download work through __DSH_TRANSPORT__.fetch', async () => {
  const i18nSource = readFileSync(new URL('../src/i18n.js', import.meta.url), 'utf8')
  const bridgeSource = readFileSync(new URL('../src/icode-bridge-client.js', import.meta.url), 'utf8')
  const fetchCalls = []
  const dispatched = []
  const encoder = new TextEncoder()

  const transport = Object.freeze({
    ownsHost: true,
    async fetch(input, init) {
      fetchCalls.push({ url: String(input), method: init?.method, headers: init?.headers, body: init?.body })
      if (String(input).includes('/icode/rpc')) {
        return new Response(JSON.stringify({
          type: 'server-response',
          rpcId: 'test',
          result: { ok: true, value: { defaultModel: 'ic-test', models: [{ id: 'ic-test' }] } },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (String(input).includes('/icode/events')) {
        const stream = new ReadableStream({
          start(controller) {
            // Split an SSE frame across two chunks to verify streaming reassembly.
            controller.enqueue(encoder.encode(': connected\n\ndata: {"type":"emit","event":"icode/buddy",'))
            controller.enqueue(encoder.encode('"args":[{"name":"Mochi","level":3}]}\n\n'))
            controller.close()
          },
        })
        return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
      }
      return new Response('not found', { status: 404 })
    },
  })

  const listeners = new Map()
  const sandboxWindow = {
    __DSH_TRANSPORT__: transport,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(fn)
    },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn) },
    dispatchEvent(ev) {
      dispatched.push({ type: ev.type, detail: ev.detail })
      for (const fn of listeners.get(ev.type) ?? []) fn(ev)
      return true
    },
  }
  const sandbox = {
    window: sandboxWindow,
    globalThis: sandboxWindow,
    __DSH_TRANSPORT__: transport,
    document: {
      baseURI: 'dsh-app://app/',
      hidden: false,
      addEventListener() {},
      removeEventListener() {},
      createElement: () => ({ click() {}, setAttribute() {}, append() {}, remove() {} }),
      body: { append() {} },
    },
    navigator: {},
    console: { warn() {}, log() {}, error() {} },
    URL,
    Response,
    ReadableStream,
    TextEncoder,
    TextDecoder,
    AbortController,
    AbortSignal,
    CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail } },
    crypto: globalThis.crypto,
    setTimeout,
    clearTimeout,
    // Deliberately omit EventSource & global fetch to prove Desktop uses __DSH_TRANSPORT__.fetch exclusively.
  }
  runInNewContext(i18nSource + '\n;\n' + bridgeSource, sandbox)
  assert.equal(sandboxWindow.__DSH_TRANSPORT__, transport)
  const models = await sandboxWindow.dshIcode.request('bridge/models', {})
  assert.equal(models.defaultModel, 'ic-test')
  assert.equal(fetchCalls[0].url, 'dsh-app://app/icode/rpc')

  const disconnect = sandboxWindow.dshIcode.connectEvents()
  await new Promise(resolve => setTimeout(resolve, 40))
  disconnect()
  assert.ok(fetchCalls.some(c => c.url.startsWith('dsh-app://app/icode/events?locale=')))
  assert.ok(dispatched.some(e => e.type === 'icode:buddy' && e.detail?.name === 'Mochi' && e.detail?.level === 3))

  // Verify Desktop CSS clears Windows titlebar and disables window-drag on interactive controls.
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8')
  assert.match(css, /\.di-header-bar[\s\S]*?-webkit-app-region:\s*no-drag/)
  assert.match(css, /data-windows-titlebar[\s\S]*?\.di-panel\.di-drawer/)
})

test('Host registers only owner-authenticated native RPC, SSE events, and export routes (no iframe view)',async t=>{
  const routes=new Map(),abort=new AbortController()
  const owner={principal:{kind:'owner'},signal:abort.signal}
  const webServer={
    register(route){routes.set(route.path,route)},
    registerUpgrade(){ throw new Error('native mode must not register a fake WebSocket gateway') },
  }
  apply({on(){},webServer,get:()=>undefined,logger:{info(){},warn(){}},effect(run){const dispose=run();if(dispose)t.after(dispose)}})
  assert.equal(routes.has('/dsh-icode-view'),false)
  assert.equal(routes.has('/icode/api/remote.mux'),false)
  for(const path of ['/icode/rpc','/icode/events','/icode/session.export']){
    const route=routes.get(path)
    assert.ok(route, 'missing route ' + path)
    assert.equal(route.auth,'required')
    assert.equal(route.kind,'exact')
  }
  const fakeRes=()=>{
    const state={status:0,headers:{},body:'',ended:false,destroyed:false}
    return {
      state,
      once(){},
      writeHead(status,headers={}){state.status=status;state.headers=headers;return this},
      end(chunk=''){state.body+=String(chunk||'');state.ended=true;return this},
    }
  }
  const rpcRoute=routes.get('/icode/rpc')
  for(const peer of [undefined,{...owner,principal:{kind:'guest'}},{...owner,signal:AbortSignal.abort()}]){
    const res=fakeRes()
    await rpcRoute.handler({method:'POST',headers:{'content-type':'application/json'},async *[Symbol.asyncIterator](){}},res,peer)
    assert.equal(res.state.status,403)
  }
  const sseRoute=routes.get('/icode/events')
  for(const peer of [undefined,{...owner,principal:{kind:'guest'}},{...owner,signal:AbortSignal.abort()}]){
    const res=fakeRes()
    sseRoute.handler({method:'GET',url:'/icode/events',headers:{}},res,peer)
    assert.equal(res.state.status,403)
  }
})

test('client adapter probes every primitives export and falls back without crashing when exports are missing',()=>{
  const source=readFileSync(new URL('../src/client.js',import.meta.url),'utf8')
  const i18nSource=readFileSync(new URL('../src/i18n.js',import.meta.url),'utf8')
  const run=(primitives)=>{
    let loaded
    const issues=[]
    const react={createElement:()=>({}),useState:v=>[v,()=>{}],useRef:()=>({current:null}),useEffect(){},useLayoutEffect(){}}
    const window={dshIcode:{isIcode:true,reportCapability:(feature,message)=>issues.push({feature,message}),panel:{}},__ModuleLoader__:{load:def=>{loaded=def}}}
    runInNewContext(i18nSource+'\n;\n'+source,{window,console:{warn(){},log(){},error(){}},navigator:{}})
    const module=loaded.factory(name=>{
      if(name==='react')return react
      if(name==='@deepseek-ai/dsh-client-ui-primitives/client')return primitives
      throw new Error('unexpected require '+name)
    })
    return {module,issues}
  }
  const full=new Proxy({},{get:(_,name)=>name==='then'?undefined:()=>({})})
  const ok=run(full)
  assert.deepEqual(ok.issues,[])
  assert.equal(typeof ok.module.apply,'function')
  const forwardRef={$$typeof:Symbol.for('react.forward_ref'),render(){}}
  const nativeComponents=new Set(['Pill','Switch','Input','Button','Menu'])
  const withForwardRefs=new Proxy({},{get:(_,name)=>name==='then'?undefined:nativeComponents.has(name)?forwardRef:()=>({})})
  const okRef=run(withForwardRefs)
  assert.deepEqual(okRef.issues,[])
  for(const name of nativeComponents){
    assert.ok(source.includes(`'${name}'`),`loadUi must probe ${name}`)
  }
  const partial=run({})
  assert.equal(partial.issues.length,1)
  assert.equal(partial.issues[0].feature,'ui.primitives')
  assert.match(partial.issues[0].message,/缺失导出 \d+\/\d+/)
  assert.match(partial.issues[0].message,/已使用内置控件\/备用图标/)
  assert.equal(typeof partial.module.apply,'function')
})

test('DOM marker cleanup: retired DSH 0.4 data-windows-menu selector is gone and active markers stay in source',()=>{
  const css=readFileSync(new URL('../src/style.css',import.meta.url),'utf8')
  assert.ok(!css.includes('data-windows-menu'))
  assert.ok(css.includes('data-windows-titlebar'))
  assert.ok(css.includes('--dsh-windows-titlebar-height'))
  const boot=readFileSync(new URL('../src/boot.js',import.meta.url),'utf8')
  assert.match(boot,/reportCapability/)
  assert.match(boot,/data-sidebar-collapsed/)
  const client=readFileSync(new URL('../src/client.js',import.meta.url),'utf8')
  assert.ok(!/isIcode\?require\('@deepseek-ai\/dsh-client-ui-primitives\/client'\)/.test(client))
  assert.match(client,/loadUi\(require\)/)
})

test('Client mounts hero & header engine pills (no top-left sidebar switcher) and sandbox controls reactively',()=>{
  const source=readFileSync(new URL('../src/client.js',import.meta.url),'utf8')
  const i18nSource=readFileSync(new URL('../src/i18n.js',import.meta.url),'utf8')
  const css=readFileSync(new URL('../src/style.css',import.meta.url),'utf8')
  const mgmt=readFileSync(new URL('../src/management-ui.js',import.meta.url),'utf8')

  assert.match(css,/\.di-engine-pill/)
  assert.match(mgmt,/bridge\/restartWorker/)

  let loaded
  const registeredSlots=new Map()
  const switchCalls=[]
  const listeners=new Map()
  const window={
    dshIcode:{
      isIcode:true,
      reportCapability(){},
      clearCapability(){},
      setSessionPresetResolver(){},
      connectEvents:()=>()=>{},
      request:async ()=>({defaultEngine:'dsh',sessions:[]}),
      switchEngine:async (engine,sessionId,opts)=>{switchCalls.push({engine,sessionId,opts});return {engine,sessionId}},
      setDefaultEngine:async engine=>{switchCalls.push({engine,defaultOnly:true});return {defaultEngine:engine}},
      panel:{notify(){},error(){}},
    },
    __ModuleLoader__:{load:def=>{loaded=def}},
    addEventListener(type,fn){if(!listeners.has(type))listeners.set(type,new Set());listeners.get(type).add(fn)},
    removeEventListener(type,fn){listeners.get(type)?.delete(fn)},
    dispatchEvent(ev){for(const fn of listeners.get(ev.type)??[])fn(ev);return true},
  }
  const react={
    createElement:(type,props,...children)=>({type,props:props||{},children}),
    useState:v=>[typeof v==='function'?v():v,()=>{}],
    useRef:v=>({current:v}),
    useEffect(){},
    useLayoutEffect(){},
  }
  runInNewContext(i18nSource+'\n;\n'+source,{
    window,
    globalThis:window,
    location:{protocol:'http:',hostname:'127.0.0.1',href:'http://127.0.0.1/'},
    document:{hidden:false,addEventListener(){},removeEventListener(){}},
    CustomEvent:class CustomEvent{constructor(type,init){this.type=type;this.detail=init?.detail}},
    Event:class Event{constructor(type){this.type=type}},
    console:{warn(){},log(){},error(){}},
    navigator:{},
    setTimeout,
    clearTimeout,
  })
  const mod=loaded.factory(name=>{
    if(name==='react')return react
    if(name==='@deepseek-ai/dsh-client-ui-primitives/client'){
      return new Proxy({},{get:(_,k)=>k==='then'?undefined:(props)=>({type:'primitive:'+String(k),props:props||{}})})
    }
    throw new Error('unexpected require '+name)
  })
  const sessions={
    list:{
      getSnapshot:()=>({
        byId:{
          'sess-dsh-1':{agentPreset:'standard'},
          'sess-icode-1':{agentPreset:'icode'},
        },
      }),
      subscribe:()=>()=>{},
    },
  }
  const ctx={
    slots:{
      inject(name,cb){cb();return ()=>{}},
      register(opts,comp){registeredSlots.set(opts.name+':'+(opts.id||opts.key||''),comp);return ()=>{}},
      entriesOfSlot:()=>[],
    },
    remote:{$on:()=>()=>{}},
    locale:{register:()=>()=>{},bind:()=>k=>k,getSnapshot:()=>({active:'zh'}),subscribe:()=>()=>{}},
    get:name=>name==='sessions'?sessions:undefined,
    inject(){},
    effect(){},
    on:()=>()=>{},
  }
  mod.apply(ctx)

  const flatten=(node,depth=0)=>{
    if(!node||depth>5)return node
    if(Array.isArray(node))return node.map(n=>flatten(n,depth+1))
    if(typeof node==='object'&&typeof node.type==='function'){
      try{return flatten(node.type(node.props||{}),depth+1)}catch{return node}
    }
    if(typeof node==='object'&&Array.isArray(node.children)){
      return {...node,children:node.children.map(c=>flatten(c,depth+1))}
    }
    return node
  }

  assert.equal(
    registeredSlots.has('sidebar.session.action:dsh-icode-switcher'),
    false,
    'Must NOT register removed top-left [DSH | iCode] switcher on sidebar.session.action',
  )

  const HeroEngine=registeredSlots.get('conversation.hero.options:dsh-icode-hero-engine')
  assert.equal(typeof HeroEngine,'function','Must register engine pill on conversation.hero.options')
  const heroTree=flatten(HeroEngine({sessionId:''}))
  assert.ok(heroTree,'HeroEngine must render engine pill on New Session Hero screen')
  assert.match(JSON.stringify(heroTree),/data-icode-engine-pill|di-engine-pill/)

  const HeaderActions=registeredSlots.get('conversation.session.header.actions:dsh-icode-header')
  assert.equal(typeof HeaderActions,'function','Must register header engine pill on conversation.session.header.actions')
  // Renders engine pill on DSH sessions too.
  const dshHeader=flatten(HeaderActions({sessionId:'sess-dsh-1'}))
  assert.ok(dshHeader,'HeaderActions must render compact engine pill on DSH sessions too')
  const dshJson=JSON.stringify(dshHeader)
  assert.match(dshJson,/data-icode-engine-pill|di-engine-pill/)
  assert.match(dshJson,/"data-engine":"dsh"/)
  // Renders engine pill + iCode header controls on iCode sessions.
  const icodeHeader=flatten(HeaderActions({sessionId:'sess-icode-1'}))
  assert.ok(icodeHeader,'HeaderActions must render engine pill and iCode bar on iCode sessions')
  const icodeJson=JSON.stringify(icodeHeader)
  assert.match(icodeJson,/data-icode-engine-pill|di-engine-pill/)
  assert.match(icodeJson,/"data-engine":"icode"/)
})
