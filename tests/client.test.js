import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {Script} from 'node:vm'
import {apply} from '../src/index.js'

// Parse the actual injected bootstrap as a single script. A syntax error in
// any of its parts also prevents DSH from displaying the backend switcher.
test('DSH Web injects a complete, parseable client for the active owner only',t=>{
  const handlers=new Map()
  apply({
    on:(event,handler)=>handlers.set(event,handler),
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
  apply({on(){},webServer,effect(run){const dispose=run();if(dispose)t.after(dispose)}})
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
