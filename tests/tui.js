// Run the reference TUI in a throwaway profile with the same loopback model
// as the DSH tests. No terminal, API key or pre-existing sessions required.
import {execFile} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'
import assert from 'node:assert/strict'
import {fixture} from './fixture.js'

const fx=await fixture()
try{
  const script=fileURLToPath(new URL('./fixtures/tui.py',import.meta.url))
  const result=await promisify(execFile)(fx.env.DSH_ICODE_PYTHON,['-I','-B','-X','utf8',script],{
    windowsHide:true,cwd:fx.cwd,timeout:65000,
    env:{...fx.env,CHRYS_UPDATE_CHECK:'0',CHRYS_LOCALE:'zh-Hans'},
  })
  assert.match(result.stdout,/TUI reference complete/)
  assert.equal(fx.model.calls.length,2)
  console.log(result.stdout.trim())
}finally{fx.close()}
