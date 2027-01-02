// Publish iCode's session-scoped activity through DSH's existing panel.
(() => {
  const tr=globalThis.__DSH_ICODE_I18N__.t
  const api=window.dshIcode
  if(!api?.isIcode)return
  const {open,request}=api.panel
  // DSH owns the session panel, per-session selection and background jobs.
  // Only publish native todos and paused children, and only while observed.
  const listeners=new Set()
  const ACTIVITY_KINDS=new Set(['TodoListUpdated','InvocationPaused','InvocationResumed','InvocationAborted','InvocationCascadeAborted','TurnStarted'])
  function observe(sessionId){
    let rows=[],snapshot='',timer,pending=false,dirty=false
    const subs=new Set()
    const action={kind:'goto',onClick:()=>open('tasks',{sessionId})}
    const isActiveForSession=()=>api.isIcodeSession?api.isIcodeSession(sessionId):api.selected()
    const notifySubs=()=>{
      for(const fn of [...subs]){try{fn()}catch{}}
    }
    const clearRows=()=>{
      clearTimeout(timer)
      timer=null
      dirty=false
      if(!rows.length&&!snapshot)return
      rows=[]
      snapshot=''
      notifySubs()
    }
    const sync=async()=>{
      timer=null
      if(!subs.size||document.hidden)return
      if(!isActiveForSession()){clearRows();return}
      if(pending){dirty=true;return}
      pending=true
      try{
        const data=await request('session/sidebar',{sessionId,tab:'tasks'})
        if(!subs.size)return
        if(!isActiveForSession()){clearRows();return}
        const {todos=[],paused=[]}=data
        const locale=globalThis.__DSH_ICODE_I18N__?.active||''
        const next=JSON.stringify([locale,todos,paused])
        if(next===snapshot)return
        snapshot=next
        const states={pending:'waiting',in_progress:'running',completed:'done'}
        rows=todos.map((t,i)=>({id:'todo-'+i,text:t.content,status:states[t.status]||'waiting',
          time:null,action,details:{statusText:t.status==='in_progress'?t.active_form:undefined}}))
        if(paused.length)rows.unshift({id:'paused',text:paused.length+tr('k1125'),status:'attention',time:null,action})
        notifySubs()
      }catch{ /* A closing draft or connection may have gone away. */ }
      finally{
        pending=false
        if(dirty){dirty=false;refresh()}
      }
    }
    const refresh=()=>{
      if(!isActiveForSession()){clearRows();return}
      if(!timer&&subs.size&&!document.hidden)timer=setTimeout(sync,80)
    }
    const changed=id=>{if(id===sessionId)refresh()}
    const status=event=>{if(event.detail?.text==='')changed(event.detail.id)}
    const reset=event=>{if(event.detail?.id===sessionId)refresh()}
    const onHide=()=>{if(!isActiveForSession())clearRows()}
    const onEngineChanged=event=>{
      const detail=event?.detail
      if(detail?.sessionId&&detail.sessionId!==sessionId)return
      if(detail?.engine==='dsh'||!isActiveForSession())clearRows()
      else refresh()
    }
    const onLocale=()=>{
      snapshot=''
      refresh()
    }
    return {getSnapshot:()=>rows,subscribe:fn=>{
      subs.add(fn)
      if(subs.size===1){
        listeners.add(changed)
        window.addEventListener('icode:status',status)
        window.addEventListener('icode:history-reset',reset)
        window.addEventListener('icode:show',refresh)
        window.addEventListener('icode:hide',onHide)
        window.addEventListener('icode:engine-changed',onEngineChanged)
        window.addEventListener('icode:locale',onLocale)
        document.addEventListener('visibilitychange',refresh)
        refresh()
      }
      return ()=>{
        subs.delete(fn)
        if(subs.size)return
        listeners.delete(changed)
        window.removeEventListener('icode:status',status)
        window.removeEventListener('icode:history-reset',reset)
        window.removeEventListener('icode:show',refresh)
        window.removeEventListener('icode:hide',onHide)
        window.removeEventListener('icode:engine-changed',onEngineChanged)
        window.removeEventListener('icode:locale',onLocale)
        document.removeEventListener('visibilitychange',refresh)
        clearTimeout(timer)
        timer=null
      }
    }}
  }
  api.sidebar={observe,changed:(id,kind)=>{
    if(ACTIVITY_KINDS.has(kind)){
      for(const fn of listeners)fn(id)
    }
  }}
})()
