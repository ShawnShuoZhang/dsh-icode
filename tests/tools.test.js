import assert from 'node:assert/strict'
import {join} from 'node:path'
import test from 'node:test'
import {DshTools} from '../src/tools.js'
import {fileScope} from '../src/files.js'

function registry() {
  const entries = new Map(['demo','spare','team_task_list','plugin_manager','session_query'].map(
    name=>[name,{name,description:'Example',parameters:{type:'object'},output:{},execute() {}}]))
  return {
    get: name => entries.get(name),
    getAll: () => [...entries.values()],
    remove: name => entries.delete(name),
    async execute({calls,signal,agent}) {
      signal.throwIfAborted()
      assert.equal(agent,undefined)
      assert.equal(calls.length,1)
      assert.equal(calls[0].type,'tool-call')
      assert.equal(calls[0].name,'demo')
      assert.deepEqual(JSON.parse(calls[0].arguments),{word:'你好'})
      return {results:[{result:{isError:false,value:'internal',content:[
        {type:'text',text:'public'}, {type:'image',data:'unavailable'}, {type:'text',text:'value'},
      ]}}]}
    },
  }
}

test('only standalone DSH tools are declared and only model-facing text is returned', async () => {
  const tools = new DshTools(registry())
  assert.deepEqual(tools.catalog().map(t=>t.name),['demo','spare'])
  assert.deepEqual(Object.keys(tools.catalog()[0]),['name','description','parameters'])
  assert.equal(await tools.execute('demo',{word:'你好'},new AbortController().signal),'public\nvalue')
})

test('deny, allow, disabled, unload and abort are enforced at execution', async () => {
  const reg = registry()
  const tools = new DshTools(reg,{allow:['demo','spare'],deny:['spare']})
  assert.deepEqual(tools.catalog().map(t=>t.name),['demo'])
  const signal = new AbortController().signal
  await assert.rejects(tools.execute('spare',{},signal),/不可用/)
  await assert.rejects(tools.execute('demo',{},AbortSignal.abort()),{name:'AbortError'})
  await assert.rejects(new DshTools(reg,{enabled:false}).execute('demo',{},signal),/不可用/)
  assert.deepEqual(new DshTools(reg,{allow:[]}).catalog(),[])
  reg.remove('demo')
  await assert.rejects(tools.execute('demo',{},signal),/不可用/)
  assert.deepEqual(tools.catalog(),[])
})

test('a DSH tool failure propagates to iCode', async () => {
  const reg = registry()
  reg.execute = async () => ({results:[{result:{isError:true,content:[{type:'text',text:'unavailable here'}]}}]})
  await assert.rejects(new DshTools(reg).execute('demo',{},new AbortController().signal),/unavailable here/)
})

test('native workspace roots are authoritative for the file panel', async () => {
  const worker = {call: async (method,req) => {
    assert.equal(method,'session/roots')
    assert.equal(req.sessionId,'test')
    return [import.meta.dirname]
  }}
  const scope = (path,options) => fileScope(worker,{workspaceFileScopeId:'test',location:{path},options})
  const actual = await scope(import.meta.filename)
  assert.equal(actual.location.path,import.meta.filename)
  await assert.rejects(scope(join(import.meta.dirname,'../package.json')),/工作区之外/)
  await assert.rejects(scope('../package.json',{baseFile:import.meta.filename}),/工作区之外/)
  await assert.rejects(scope('file.txt'),/绝对路径/)
})
