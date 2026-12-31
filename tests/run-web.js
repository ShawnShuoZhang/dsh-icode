// Run in sequence: DSH uses one generated overlay and a shared set of captures.
import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {once} from 'node:events'

const suites=['standard','installed','missing-icode','extended','admin','blank','media',
  'activity','surfaces','navigation','reports','tools','support','editor','review','queue','commands','handoff','layout','entries','side','icons','tabs']
const requested=process.argv.slice(2)
if(requested.some(id=>!suites.includes(id)))throw new Error('Choose from '+suites.join(', '))
const failed=[]
const selected=requested.length?requested:suites
for(const id of selected){
  const flags=id==='standard'?[]:['installed','missing-icode','extended'].includes(id)?['--'+id]:['--extended','--'+id]
  console.log('\n>>> Testing '+id)
  const started=Date.now()
  const child=spawn(process.execPath,[fileURLToPath(new URL('./web.js',import.meta.url)),...flags],
    {stdio:'inherit',windowsHide:true})
  const [code]=await once(child,'exit')
  if(code!==0)failed.push(id)
  console.log('<<< '+id+' '+(code===0?'PASS':'FAIL')+' '+Math.round((Date.now()-started)/1000)+'s')
}
console.log('\nBrowser suites passed '+(selected.length-failed.length)+'/'+selected.length)
if(failed.length){
  console.error('Failed: '+failed.join(', '))
  process.exitCode=1
}
