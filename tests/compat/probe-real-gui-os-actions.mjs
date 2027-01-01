// t47 IC-ARCH-07 real Desktop OS-action probe. Uses one isolated real Electron
// Desktop, warms a persisted native session, then calls the product renderer
// session/openFolder/openTerminal RPCs. It inventories actual Windows Explorer
// windows and newly spawned native iCode TUI processes/windows, closes only
// windows/processes created by this run, and probes real native-TUI takeover
// when the launched TUI advertises ownership. Anything not actually observed is
// reported as a boundary, never promoted to success.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {existsSync,mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {until} from '../runtime.js'
import {
  descendantWorkers,editor,icodeFrame,launchDesktop,openRealGuiFixture,processTable,
  selectIcode,submit,visible,
} from './real-gui-harness.mjs'

const evidenceDir=process.env.DSH_T47_EVIDENCE_DIR||join(process.cwd(),'.local','t47-gui-evidence')
mkdirSync(evidenceDir,{recursive:true})
const {rt,fx,desktopEnv,userData,setup}=await openRealGuiFixture()
desktopEnv.CHRYS_UPDATE_CHECK='0'
desktopEnv.CHRYS_LOCALE=desktopEnv.CHRYS_LOCALE||'zh-Hans'
let desk,failed=null
const report={probe:'IC-ARCH-07/real-OS-actions',node:rt.node,dshCli:rt.info,dshExe:rt.exe,evidenceDir,
  isolated:{fixture:fx.dir,home:fx.env.DSH_HOME,userData,nativeRoot:fx.env.CHRYS_SESSION_ROOT_DIR},phases:{}}
const save=()=>writeFileSync(join(evidenceDir,'os-actions-report.json'),JSON.stringify(report,null,2))
const trackedTui=new Set(),trackedWindows=new Set(),baselinePids=new Set()
const frameOf=page=>until(()=>icodeFrame(page),'Desktop iCode frame',8000)
const snap=async()=>{try{if(desk)await desk.page.screenshot({path:join(evidenceDir,'os-actions-desktop.png'),timeout:8000})}catch{}}
let term={tuiProcess:null},baselineInv={windows:[],explorer:[]}
function ps(script,timeout=25000){
  const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],
    {encoding:'utf8',windowsHide:true,timeout,maxBuffer:16*1024*1024})
  if(r.status!==0)throw new Error('PowerShell observation failed: '+(r.stderr||r.stdout||'').slice(0,500))
  return (r.stdout||'').replace(/^\uFEFF/,'').trim()
}
function inventory(){
  const script=`
$ErrorActionPreference='Stop'
Add-Type @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class T47OsWin {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  public static string[] List(){
    var rows=new List<string>();
    EnumWindows((h,l)=>{
      if(!IsWindowVisible(h))return true;
      uint pid; GetWindowThreadProcessId(h,out pid);
      var t=new StringBuilder(512); GetWindowText(h,t,512);
      var c=new StringBuilder(256); GetClassName(h,c,256);
      rows.Add(((long)h).ToString()+"|"+pid+"|"+c.ToString()+"|"+t.ToString().Replace("|","/"));
      return true;
    }, IntPtr.Zero);
    return rows.ToArray();
  }
}
"@
$shell=New-Object -ComObject Shell.Application
$explorer=@()
foreach($w in @($shell.Windows())){
  try{$explorer += [pscustomobject]@{hwnd=[int64]$w.HWND;locationURL=[string]$w.LocationURL;locationName=[string]$w.LocationName}}catch{}
}
$rows=@()
foreach($line in [T47OsWin]::List()){
  $p=$line.Split('|',4)
  $rows += [pscustomobject]@{hwnd=[int64]$p[0];pid=[int]$p[1];className=$p[2];title=$p[3]}
}
ConvertTo-Json -InputObject @{windows=$rows;explorer=$explorer} -Depth 5 -Compress
`
  const parsed=JSON.parse(ps(script))
  return {windows:Array.isArray(parsed.windows)?parsed.windows:parsed.windows?[parsed.windows]:[],
    explorer:Array.isArray(parsed.explorer)?parsed.explorer:parsed.explorer?[parsed.explorer]:[]}
}
function closeWindow(hwnd){
  const script=`
$ErrorActionPreference='Stop'
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class T47OsClose {
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
}
"@
[T47OsClose]::PostMessage([IntPtr]${Number(hwnd)},0x0010,[IntPtr]::Zero,[IntPtr]::Zero)
`
  return ps(script,10000).trim()
}
const rpc=(frame,method,args)=>frame.evaluate(async ({method,args})=>{
  try{return {ok:true,value:await window.dshIcode.request(method,args)}}
  catch(error){return {ok:false,error:String(error?.message||error)}}
},{method,args})
const decodePath=url=>{try{return decodeURIComponent(String(url)).replace(/^file:\/\/\/?/i,'').replace(/\//g,'\\')}catch{return String(url)}}
try{
  desk=await launchDesktop({exe:rt.exe,env:{...desktopEnv},userData,cwd:fx.cwd,transientProtocol:!setup.previous.trim()})
  const page=desk.page,ic=desk.ic
  await visible(page,'DSH test')
  await selectIcode(page,ic)
  const sid=await frameOf(page).then(f=>f.evaluate(()=>window.dshIcode.panel.current()))
  await submit(ic,'T47-OS-ACTIONS-WARM-47')
  await visible(ic,'iCode OK')
  const frame=await frameOf(page)
  const monitor=()=>frame.evaluate(()=>window.dshIcode.request('session/monitor',{sessionId:window.dshIcode.panel.current()}))
  await until(async()=>!(await monitor()).running,'Desktop warm turn idle',12000)
  const surrounded=await rpc(frame,'session/identity',{sessionId:sid})
  assert.equal(surrounded.ok,true,'identity RPC must succeed: '+JSON.stringify(surrounded))
  const identity=surrounded.value
  assert.ok(identity.id&&identity.path&&existsSync(identity.path),'native session directory must exist on disk')
  const folderBasename=identity.path.split(/[\\/]/).filter(Boolean).at(-1).toLowerCase()
  baselineInv=inventory()
  const baselineTable=processTable()
  for(const row of baselineTable)baselinePids.add(Number(row.ProcessId))
  report.phases.identity={desktopPid:desk.pid,sessionId:sid,nativeId:identity.id,path:identity.path,resume:identity.resume,
    canOpen:identity.canOpen,terminal:identity.terminal,turns:identity.turns,bytes:identity.bytes}
  console.log('OS_ACTIONS_IDENTITY '+JSON.stringify(report.phases.identity))

  // 1) Real openFolder through the Desktop renderer. Observe an actual new
  // Explorer Cabinet window for this isolated native session, then close only
  // that window through WM_CLOSE and verify cleanup.
  const folder={canOpen:identity.canOpen,path:identity.path,rpc:null,osWindowObserved:null,explorerShellObserved:null,closed:false,error:null}
  if(identity.canOpen){
    folder.rpc=await rpc(frame,'session/openFolder',{sessionId:sid,id:identity.id,confirm:true})
    if(folder.rpc.ok){
      const idLower=identity.id.toLowerCase()
      const baselineHandles=new Set(baselineInv.windows.map(w=>w.hwnd))
      try{
        folder.osWindowObserved=await until(()=>{
          const inv=inventory()
          const hit=inv.windows.find(w=>!baselineHandles.has(w.hwnd)&&w.title.toLowerCase().includes(folderBasename))
          return hit||null
        },'real OS file-manager window for native session',25000)
        // Shell.Application only enumerates Explorer's own windows; this
        // machine's default folder handler is Arke, observed via EnumWindows.
        folder.explorerShellObserved=inventory().explorer.find(w=>w.locationURL.toLowerCase().includes(idLower)||decodePath(w.locationURL).toLowerCase().includes(idLower))||null
      }catch(error){folder.error=String(error?.message||error)}
      if(folder.osWindowObserved){
        trackedWindows.add(folder.osWindowObserved.hwnd)
        folder.closePosted=closeWindow(folder.osWindowObserved.hwnd)
        try{
          await until(()=>!inventory().windows.some(w=>w.hwnd===folder.osWindowObserved.hwnd),'OS file-manager window closed',7000)
          folder.closed=true
        }catch(error){folder.error=(folder.error?folder.error+'; ':'')+String(error?.message||error)}
      }
    }else folder.error=folder.rpc.error
  }else folder.error='native identity reports canOpen=false (capability probe unavailable in this environment)'
  report.phases.openFolder=folder
  console.log('OS_ACTIONS_OPEN_FOLDER '+JSON.stringify(folder))
  await snap()

  // 2) Real openTerminal/launch_new_chrys_window. Inventory new OS processes
  // and visible windows while allowing the native TUI time to restore.
  term={terminalCapability:identity.terminal,rpc:null,tuiProcess:null,newWindows:[],exitObserved:null}
  if(identity.terminal){
    term.rpc=await rpc(frame,'session/openTerminal',{sessionId:sid,id:identity.id,confirm:true})
    if(term.rpc.ok){
      const idLower=identity.id.toLowerCase()
      try{
        await until(()=>{
          const now=processTable()
          const rows=now.filter(row=>!baselinePids.has(Number(row.ProcessId))&&
            /__tui_subprocess__/i.test(String(row.CommandLine||''))&&
            (/chrys\.app\.cli\.app/i.test(String(row.CommandLine||''))||/icode/i.test(String(row.CommandLine||''))))
          if(rows.length){term.tuiProcess=rows.map(row=>({pid:Number(row.ProcessId),parent:Number(row.ParentProcessId),name:String(row.Name||''),command:String(row.CommandLine||'')}));return rows}
          return null
        },'new native iCode TUI process',25000)
      }catch(error){term.processError=String(error?.message||error)}
      if(term.tuiProcess){
        for(const row of term.tuiProcess)trackedTui.add(row.pid)
        await delay(1200)
        const inv=inventory()
        const baseHandles=new Set(baselineInv.windows.map(w=>w.hwnd))
        term.newWindows=inv.windows.filter(w=>!baseHandles.has(w.hwnd)).filter(w=>
          term.tuiProcess.some(p=>p.pid===w.pid)||/console|cmd|chrys|icode/i.test(w.className+' '+w.title)||false)
        // Some console windows belong to conhost/cmd; retain all genuinely new
        // visible windows as evidence but never close unrelated pre-existing ones.
        term.allNewWindows=inv.windows.filter(w=>!baseHandles.has(w.hwnd))
        term.processStillAlive=processTable().filter(row=>trackedTui.has(Number(row.ProcessId))).map(row=>({pid:Number(row.ProcessId),name:String(row.Name||''),command:String(row.CommandLine||'')}))
        // The default local file-manager handler (Arke on this host) can start
        // slowly under load. If its genuinely new window becomes visible after
        // the folder poll window, the TUI inventory still reveals it; attribute
        // and close exactly that probe-spawned window here rather than losing it.
        if(!folder.osWindowObserved){
          const late=term.allNewWindows.find(w=>/ArkeWindow|Cabinet/i.test(w.className)&&w.title.toLowerCase().includes(folderBasename))
          if(late){
            folder.osWindowObserved=late;folder.error=null;trackedWindows.add(late.hwnd)
            folder.closePosted=closeWindow(late.hwnd)
            try{
              await until(()=>!inventory().windows.some(w=>w.hwnd===late.hwnd),'late OS file-manager window closed',7000)
              folder.closed=true
            }catch(error){folder.error='late window close: '+String(error?.message||error)}
            console.log('OS_ACTIONS_FILE_MANAGER_LATE_WINDOW '+JSON.stringify(late))
          }
        }
      }
    }else term.error=term.rpc.error
  }else term.error='native identity reports terminal=false (launch capability unavailable)'
  report.phases.openTerminal=term
  console.log('OS_ACTIONS_OPEN_TERMINAL '+JSON.stringify({...term,allNewWindows:term.allNewWindows?.slice(0,12)}))

  // 3) If a real TUI is alive, let it advertise its native owner and probe the
  // real cooperative takeover. Polling only observes; no fake peer replaces it.
  const handoff={nativeTuiPid:trackedTui.size?[...trackedTui]:[],states:[],offered:null,requestRelease:null,connect:null,afterState:null,error:null}
  if(term.rpc?.ok&&trackedTui.size){
    try{
      const access=await until(async()=>{
        const r=await rpc(frame,'session/access',{sessionId:sid})
        if(!r.ok){handoff.states.push({error:r.error});return null}
        handoff.states.push({state:r.value.state,hasOffer:!!r.value.offer})
        return r.value.state==='offered'?r.value:null
      },'native TUI advertises offered owner',22000)
      handoff.offered=access
      handoff.requestRelease=await rpc(frame,'session/requestRelease',{sessionId:sid,confirm:true,offer:access.offer})
      if(handoff.requestRelease.ok&&handoff.requestRelease.value?.released){
        handoff.connect=await rpc(frame,'session/connect',{sessionId:sid,confirm:true,id:identity.id})
        handoff.afterState=await rpc(frame,'session/access',{sessionId:sid})
        const alive=trackedTui.has(Number(term.tuiProcess?.[0]?.pid))
        handoff.nativeTuiAliveAfterRelease=alive
      }
    }catch(error){handoff.error=String(error?.message||error)}
  }else handoff.error='no live native TUI process to hand off from; not simulated'
  report.phases.tuiHandoff=handoff
  console.log('OS_ACTIONS_TUI_HANDOFF '+JSON.stringify(handoff))
  await snap()

  report.boundaries={
    realFileManagerWindowOpened:!!folder.osWindowObserved,
    realFileManagerWindowClosed:folder.closed,
    realNativeTuiProcessSpawned:!!term.tuiProcess,
    realNativeTuiVisibleWindowCount:term.newWindows?.length??0,
    realNativeTuiTakeoverOffered:!!handoff.offered,
    realNativeTuiReleaseSucceeded:!!(handoff.requestRelease?.ok&&handoff.requestRelease?.value?.released),
    notAutomated:[],
  }
  if(!folder.osWindowObserved)report.boundaries.notAutomated.push('openFolder 实际 OS 文件管理器窗口未观测（见 phases.openFolder.rpc/error）')
  if(!term.tuiProcess)report.boundaries.notAutomated.push('openTerminal/launch_new_chrys_window 新 TUI 进程未观测（见 phases.openTerminal.rpc/error）')
  if(!handoff.offered)report.boundaries.notAutomated.push('真实 TUI 广告 owner/offered 交接未观测（不冒充仿真 peer）')
  report.result=report.boundaries.realFileManagerWindowOpened&&report.boundaries.realNativeTuiProcessSpawned?'REAL_GUI_OS_ACTIONS_OK':'REAL_GUI_OS_ACTIONS_BOUNDED'
  save()
  console.log('REAL_GUI_OS_ACTIONS_RESULT '+JSON.stringify(report))
}catch(error){
  failed=error;report.result='FAILED';report.error=String(error?.stack||error)
  try{save()}catch{}
  console.error('REAL_GUI_OS_ACTIONS_FAIL',error?.stack||error)
  try{console.error('PARTIAL '+JSON.stringify(report))}catch{}
}finally{
  // Close only Explorer windows and TUI processes spawned by this probe.
  for(const hwnd of trackedWindows){try{closeWindow(hwnd)}catch{}}
  for(const pid of trackedTui){
    try{spawnSync('taskkill',['/pid',String(pid),'/T','/F'],{windowsHide:true,stdio:'ignore',timeout:10000})}catch{}
  }
  await delay(900)
  try{
    const finalInv=inventory()
    report.cleanup={closedOsWindows:[...trackedWindows].map(hwnd=>({hwnd,stillPresent:finalInv.windows.some(w=>w.hwnd===hwnd)})),
      killedTuiProcesses:[...trackedTui].map(pid=>({pid,stillAlive:processTable().some(r=>Number(r.ProcessId)===pid)})),
      remainingTuiOwnedWindows:finalInv.windows.filter(w=>!baselineInv.windows.some(b=>b.hwnd===w.hwnd)&&
        (term.tuiProcess?.some(p=>p.pid===w.pid)||/CASCADIA_HOSTING|PseudoConsoleWindow/i.test(w.className))),
    }
  }catch{}
  try{save()}catch{}
  try{await desk?.stop()}catch{}
  try{fx.close()}catch{}
}
if(failed)process.exitCode=1
process.exit(failed?1:0)
