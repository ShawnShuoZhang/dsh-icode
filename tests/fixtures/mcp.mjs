// Minimal real stdio MCP peer. No external access or application credentials.
import {createInterface} from 'node:readline'
const tools=[{name:'ping_test',description:'Fixture echo',inputSchema:{
  type:'object',required:['word'],properties:{word:{type:'string'}},
}}]
for await(const line of createInterface({input:process.stdin})){
  const {method,id,params}=JSON.parse(line)
  if(id===undefined)continue
  let result={}
  if(method==='initialize')result={protocolVersion:params.protocolVersion,capabilities:{tools:{}},
    serverInfo:{name:'DSHFixture',version:'1.0.0'}}
  if(method==='tools/list')result={tools}
  if(method==='tools/call'&&params.name===tools[0].name)
    result={content:[{type:'text',text:'MCP-PONG-'+params.arguments.word}]}
  process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,result})+'\n')
}
