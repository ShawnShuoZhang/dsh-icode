import {basename, dirname, join, resolve} from 'node:path'
import {mkdirSync, realpathSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {pythonPath} from '../src/worker.js'

const ownerWriter = fileURLToPath(new URL('./workflow-owner.py', import.meta.url))

// Test-only fixture adaptation for hosted Windows elevated tokens: write via
// iCode's own owner-only atomic writer so the explicit TokenUser owner passes
// native secure_open_owner_verified_binary unchanged. Product code never calls
// this helper; ordinary Node/editor writes keep their normal ownership.
export function writeOwnedWorkflow(path, data, python = process.env.DSH_ICODE_PYTHON || pythonPath()) {
  // Native writer/verifier compares GetFinalPathNameByHandleW with
  // ntpath.abspath(input). A TMP/TEMP spelling through an 8.3 short name or
  // junction is not the final path, so pass a canonical parent exactly like
  // tests/fixture.js does with realpathSync.native(tmpdir()). Only the parent
  // is canonicalized: a leaf symlink stays visible to the native no-follow check.
  const target = join(realpathSync.native(dirname(resolve(path))), basename(path))
  const result = spawnSync(python, ['-E', '-u', ownerWriter, target], {
    input: Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8'),
    windowsHide: true,
  })
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error('workflow fixture owner-correct write failed for ' + target + ': ' +
      (result.stderr?.toString().trim() || 'exit ' + result.status) + (result.stdout?.toString().trim() ? ' | ' + result.stdout.toString().trim() : ''))
  }
  return target
}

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
  writeOwnedWorkflow(path,source,fx.env?.DSH_ICODE_PYTHON)
  return {workflow,path}
}

export function addPackage(fx,workflow='folder-demo'){
  const dir=join(fx.cwd,'.chrys','workflows',workflow)
  mkdirSync(join(dir,'source'),{recursive:true})
  writeOwnedWorkflow(join(dir,workflow+'.py'),demo,fx.env?.DSH_ICODE_PYTHON)
  writeOwnedWorkflow(join(dir,'source','info.py'),'def greeting():\n    return "package-note-158"\n',fx.env?.DSH_ICODE_PYTHON)
  return {dir,workflow}
}
