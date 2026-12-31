import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {once} from 'node:events'
import {until} from './runtime.js'

export async function peer(fx,id,mode){
  const script=fileURLToPath(new URL('./fixtures/peer.py',import.meta.url))
  const child=spawn(fx.env.DSH_ICODE_PYTHON,['-I','-X','utf8',script,fx.dir,id,mode],
    {env:fx.env,cwd:fx.cwd,windowsHide:true,stdio:['pipe','pipe','pipe']})
  let output='',error=''
  child.stderr.on('data',d=>error+=d)
  child.stdout.on('data',d=>output+=d)
  const exit=once(child,'exit')
  const close=async()=>{
    child.stdin.end('\n')
    await exit
  }
  try{
    await until(()=>{
      if(child.exitCode!==null)throw new Error('Peer stopped: '+error)
      return output.includes('ready')
    },'idle test owner',12000)
    return close
  }catch(e){
    await close()
    throw e
  }
}
