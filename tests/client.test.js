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
