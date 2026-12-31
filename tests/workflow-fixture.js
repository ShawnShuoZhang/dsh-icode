import {join} from 'node:path'
import {mkdirSync,writeFileSync} from 'node:fs'

export const demo=`from chrys.workflows import WorkflowBuilder
wf = WorkflowBuilder("Loopback review")
async def ask(value, ctx):
    ctx.emit("Reading sample")
    answer = await ctx.ask("What is your name?")
    return "Hello " + str(answer)
node = wf.python("ask", ask)
wf.start(node)
wf.output(node)
workflow = wf.build()
`

export function addFlow(fx,source=demo,workflow='flow-demo'){
  const dir=join(fx.cwd,'.chrys','workflows')
  mkdirSync(dir,{recursive:true})
  const path=join(dir,workflow+'.py')
  writeFileSync(path,source)
  return {workflow,path}
}

export function addPackage(fx,workflow='folder-demo'){
  const dir=join(fx.cwd,'.chrys','workflows',workflow)
  mkdirSync(join(dir,'source'),{recursive:true})
  writeFileSync(join(dir,workflow+'.py'),demo)
  writeFileSync(join(dir,'source','info.py'),'def greeting():\n    return "package-note-158"\n')
  return {dir,workflow}
}
