import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {Script,runInNewContext} from 'node:vm'
import {apply} from '../src/index.js'

// Parse the actual injected bootstrap as a single script. A syntax error in
// any of its parts also prevents DSH from displaying the backend switcher.
test('DSH Web injects a complete, parseable client for the active owner only',t=>{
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
  assert.match(boot,/dsh-icode-view/)
  assert.match(boot,/pages\.settings\s*=/)
  assert.match(boot,/api\.sidebar\s*=/)
  new Script(boot,{filename:'dsh-icode bootstrap'})
  new Script(readFileSync(new URL('../src/client.js',import.meta.url),'utf8'),{filename:'client.js'})
})

test('Desktop only renders a fresh same-origin Host document for a live owner',async t=>{
  const routes=new Map(),abort=new AbortController()
  const owner={principal:{kind:'owner'},signal:abort.signal}
  let count=0
  const webServer={
    register(route){routes.set(route.path,route)},registerUpgrade(){},
    async readResource(request,peer){
      count++
      assert.equal(peer,owner)
      assert.equal(request.url,'http://localhost/')
      assert.deepEqual([...request.headers],[])
      if(count===2)return new Response('Not the app')
      if(count===3)abort.abort()
      return new Response('<html>trusted</html>',{headers:{
        'Content-Type':'text/html; charset=utf-8','Cache-Control':'public','Content-Security-Policy':"object-src 'none'",
      }})
    },
  }
  apply({on(){},webServer,get:()=>undefined,logger:{info(){},warn(){}},effect(run){const dispose=run();if(dispose)t.after(dispose)}})
  const route=routes.get('/dsh-icode-view')
  assert.equal(route.auth,'required')
  assert.equal(route.kind,'exact')
  const request=new Request('http://localhost/dsh-icode-view?x=ignored',{headers:{'X-Test':'unused'}})
  for(const peer of [undefined,{...owner,principal:{kind:'guest'}},{...owner,signal:AbortSignal.abort()}])
    assert.equal((await route.resource(request,peer)).status,403)
  assert.equal(count,0)
  const ok=await route.resource(request,owner)
  assert.equal(await ok.text(),'<html>trusted</html>')
  assert.equal(ok.headers.get('Cache-Control'),'no-store')
  assert.match(ok.headers.get('Content-Security-Policy'),/object-src 'none'.*frame-ancestors 'self'/)
  assert.equal((await route.resource(request,owner)).status,503)
  assert.equal((await route.resource(request,owner)).status,403)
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
