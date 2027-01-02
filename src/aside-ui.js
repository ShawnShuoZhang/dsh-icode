// The DSH dock and the narrow drawer share a single React view per open tab.
// Only UI state lives here. Session/side is still served by native iCode.
(() => {
  const tr=globalThis.__DSH_ICODE_I18N__.t
  const api=window.dshIcode
  if(!api?.isIcode)return
  const {pages,e,copy,error}=api.panel
  const drafts=new Map()
  const STORAGE_PREFIX='dsh-icode:btw-draft:'
  const LEGACY_PREFIX='btw-draft:'
  const rawStorage=()=>{try{return window.localStorage}catch{return null}}
  function readDraft(id){
    if(drafts.has(id))return drafts.get(id)
    try{
      const storage=rawStorage()
      const raw=storage?.getItem(STORAGE_PREFIX+id)??storage?.getItem(LEGACY_PREFIX+id)
      const saved=raw?JSON.parse(raw):null
      if(saved&&typeof saved.text==='string'&&saved.text){
        const draft={text:saved.text,thread:typeof saved.thread==='string'?saved.thread:''}
        drafts.set(id,draft)
        return draft
      }
    }catch{ /* Memory drafts still work when persisted storage is unavailable. */ }
    return undefined
  }
  function writeDraft(id,draft){
    if(draft){
      const normalized={
        text:typeof draft.text==='string'?draft.text:String(draft.text??''),
        thread:typeof draft.thread==='string'?draft.thread:'',
        ...(draft.pending?{pending:draft.pending}:{}),
      }
      drafts.set(id,normalized)
      try{
        const storage=rawStorage()
        storage?.setItem(STORAGE_PREFIX+id,JSON.stringify({text:normalized.text,thread:normalized.thread}))
        storage?.removeItem(LEGACY_PREFIX+id)
      }catch{}
    }else{
      drafts.delete(id)
      try{
        const storage=rawStorage()
        storage?.removeItem(STORAGE_PREFIX+id)
        storage?.removeItem(LEGACY_PREFIX+id)
      }catch{}
    }
  }
  api.panel.clearAsideDraft=id=>writeDraft(id,undefined)
  const pending=r=>r.state==='running'||r.state==='queued'
  const stateLabel=state=>({
    running:()=>tr('k0001'),
    queued:()=>tr('k0002'),
    cancelled:()=>tr('k0003'),
    failed:()=>tr('k0004'),
  })[state]?.()||''
  function buildThreadChoices(data){
    const choices=new Map([['',tr('k0011')]])
    for(const r of data.history)if(r.thread&&!choices.has(r.thread))choices.set(r.thread,tr('k0012')+String(r.question||'').slice(0,36))
    for(const r of data.pending)if(r.thread&&!choices.has(r.thread))choices.set(r.thread,tr('k0012')+String(r.question||'').slice(0,36))
    return choices
  }
  // DSH can unmount the tab before iCode acknowledges the question.
  // The receipt belongs to this revision of the draft, not the view.
  async function postAsideDraft(sessionId,update,draft){
    try{
      await update({question:draft.text,thread:draft.thread})
      window.dispatchEvent(new CustomEvent('icode:aside',{detail:{sessionId}}))
      if(drafts.get(sessionId)!==draft)return false
      writeDraft(sessionId,undefined)
      return true
    }finally{delete draft.pending}
  }

  function createAnswerWidgets({createElement:h,useState,useRef,useEffect},ui){
    function Action({label,tip=label,icon,send=false,...props}){
      return h(ui.Tooltip,{label:tip,side:send?'top':'bottom',portal:true,disabled:!!props.disabled},
        h(send?'button':ui.Button,{...(send?{type:'button'}:{variant:'ghost',size:'sm'}),
          className:send?'di-icon di-send':'di-icon','aria-label':label,...props},h(icon,{size:16})))
    }
    function CopyAnswer({answer}){
      const [copied,setCopied]=useState(false)
      const timer=useRef()
      const mounted=useRef(true)
      useEffect(()=>()=>{mounted.current=false;clearTimeout(timer.current)},[])
      return h(Action,{label:copied?tr('k0005'):tr('k0006'),icon:copied?ui.IconCheckOutlineRegular:ui.IconCopyOutlineRegular,
        async onClick(){
          if(copied)return
          let ok=false
          try{ok=await copy(String(answer??''),true)}catch{return}
          if(!ok||!mounted.current)return
          setCopied(true)
          timer.current=setTimeout(()=>{if(mounted.current)setCopied(false)},1000)
        }})
    }
    function Answer({item,follow}){
      const content=useRef(null)
      const answerText=String(item.answer??'')
      const quote=()=>{
        const sel=getSelection(),answer=content.current
        const body=sel&&answer?.contains(sel.anchorNode)&&answer.contains(sel.focusNode)&&sel.toString().trim()||answerText
        follow(item.thread,body.split('\n').map(line=>'> '+line).join('\n')+'\n\n')
      }
      const date=new Date(item.time)
      const clock=date.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',hour12:false})
      return h('article',null,h(ui.UserMessageBubble,{className:'di-side-prompt'},item.question),
        h('p',{ref:content},answerText),
        h('div',{className:'di-answer-actions'},
          h(CopyAnswer,{answer:answerText}),
          h(Action,{label:tr('k0007'),tip:tr('k0008'),icon:ui.IconQuoteOutlineRegular,
            onMouseDown:ev=>ev.preventDefault(),onClick:quote}),
          h(Action,{label:tr('k0009'),tip:tr('k0010'),icon:ui.IconQueueOutlineRegular,
            onClick:()=>follow(item.thread)}),
          h('time',{title:date.toLocaleString()},date.toDateString()===new Date().toDateString()?clock:
            date.toLocaleDateString()+' '+clock)))
    }
    return {Action,Answer}
  }

  function createAsideChrome({createElement:h,useState},ui,{Action,Answer}){
    function ThreadPicker({choices,threadId,onSelect}){
      const [open,setOpen]=useState(false)
      const activeLabel=choices.get(threadId)||choices.get('')||tr('k0011')
      const items=Array.from(choices,([id,label])=>({
        id,
        label,
        icon:id===threadId?h(ui.IconCheckOutlineRegular,{size:14}):h('span',{style:{display:'inline-block',width:'14px',height:'14px'},'aria-hidden':'true'}),
      }))
      return h('div',{className:'di-topic-select'},
        h(ui.Menu,{
          open,portal:true,side:'bottom',autoFocus:true,items,
          onClose:()=>setOpen(false),
          onSelect:id=>{setOpen(false);onSelect(id)},
          anchor:h(ui.Button,{
            variant:'ghost',size:'sm',className:'di-select-trigger',
            'aria-label':tr('k0013'),'aria-haspopup':'menu','aria-expanded':open,
            onClick:()=>setOpen(v=>!v),
          },h('span',{className:'di-select-label'},activeLabel),h(ui.IconChevronDownOutlineRegular,{size:14})),
        }))
    }
    function AsideLog({listRef,data,cancelling,follow,onCancel,onScroll}){
      return h('div',{ref:listRef,className:'di-asides',role:'log','aria-label':tr('k0015'),onScroll},
        data.history.map(r=>h(Answer,{key:r.thread+'-'+r.time,item:r,follow})),
        data.pending.map(r=>h('article',{key:r.id},h(ui.UserMessageBubble,{className:'di-side-prompt'},r.question),
          h('div',{className:'di-pending-answer'},h('p',null,r.error||r.answer||stateLabel(r.state)),
            pending(r)&&h(Action,{label:tr('k0016'),icon:ui.IconStopFillRegular,disabled:cancelling.has(r.id),
              onClick:()=>void onCancel(r.id)})))),
        !data.history.length&&!data.pending.length&&h('div',{className:'di-empty'},tr('k0017')))
    }
    function AsideComposer({textRef,defaultValue,ready,sending,onInput,onSend}){
      return h('div',{className:'di-aside-input'},
        h('textarea',{ref:textRef,placeholder:tr('k0018'),'aria-label':tr('k0018'),spellCheck:false,
          defaultValue,rows:1,onInput:()=>onInput(),onKeyDown:ev=>{
            if(ev.key==='Enter'&&!ev.nativeEvent.isComposing&&!ev.shiftKey){
              ev.preventDefault()
              if(!ev.repeat)void onSend()
            }
          }}),
        h('div',{className:'di-row'},h('small',null,tr('k0019')),h('span',{className:'di-fill'}),
          h(Action,{send:true,label:tr('k0020'),tip:tr('k0021'),icon:ui.IconSendOutlineMedium,
            disabled:!ready||sending,'aria-busy':sending,onMouseDown:ev=>ev.preventDefault(),onClick:onSend})))
    }
    return {ThreadPicker,AsideLog,AsideComposer}
  }

  function createAsideComponent({createElement:h,useState,useRef,useLayoutEffect},{ThreadPicker,AsideLog,AsideComposer}){
    return function Aside({data,sessionId,update,live,report}){
      const list=useRef(null),text=useRef(null)
      const saved=useRef(readDraft(sessionId))
      const atBottom=useRef(true)
      const [threadId,setThreadId]=useState(()=>saved.current?.thread||'')
      const threadRef=useRef(threadId)
      threadRef.current=threadId
      const [ready,setReady]=useState(()=>!!saved.current?.text.trim())
      const [sending,setSending]=useState(()=>!!saved.current?.pending)
      const [cancelling,setCancelling]=useState(()=>new Set())
      const choices=buildThreadChoices(data)
      useLayoutEffect(()=>{
        if(atBottom.current&&list.current)list.current.scrollTop=list.current.scrollHeight
      },[data])
      const save=nextThread=>{
        const thread=typeof nextThread==='string'?nextThread:threadRef.current
        const value=text.current?.value||''
        if(value)writeDraft(sessionId,{text:value,thread})
        else writeDraft(sessionId)
        setReady(!!value.trim())
      }
      const chooseThread=next=>{
        const id=typeof next==='string'?next:String(next??'')
        threadRef.current=id
        setThreadId(id)
        save(id)
      }
      const follow=(thread,quote)=>{
        const id=typeof thread==='string'?thread:String(thread??'')
        chooseThread(id)
        const box=text.current
        if(!box)return
        if(quote)box.setRangeText(quote,box.selectionStart,box.selectionEnd,'end')
        save(id)
        box.focus()
      }
      async function cancelPending(id){
        if(cancelling.has(id))return
        setCancelling(prev=>new Set([...prev,id]))
        try{
          await update({cancel:id})
          window.dispatchEvent(new CustomEvent('icode:aside',{detail:{sessionId}}))
        }catch(err){report(err)}finally{
          if(live())setCancelling(prev=>{const next=new Set(prev);next.delete(id);return next})
        }
      }
      async function receipt(pendingDraft){
        try{
          if(await pendingDraft&&live()&&!drafts.has(sessionId)){
            if(text.current)text.current.value=''
            setReady(false)
          }
        }catch(err){report(err)}finally{if(live())setSending(false)}
      }
      useLayoutEffect(()=>{if(saved.current?.pending)void receipt(saved.current.pending)},[])
      const send=()=>{
        if(sending||!text.current?.value.trim()||drafts.get(sessionId)?.pending)return
        save()
        const draft=drafts.get(sessionId)
        setSending(true)
        atBottom.current=true
        text.current.focus()
        draft.pending=postAsideDraft(sessionId,update,draft)
        void receipt(draft.pending)
      }
      return h('div',{className:'di-btw'},
        h('div',{className:'di-topic'},h(ThreadPicker,{choices,threadId,onSelect:chooseThread}),h('small',null,tr('k0014'))),
        h(AsideLog,{listRef:list,data,cancelling,follow,onCancel:cancelPending,
          onScroll:ev=>{const el=ev.currentTarget;atBottom.current=el.scrollHeight-el.scrollTop-el.clientHeight<36}}),
        h(AsideComposer,{textRef:text,defaultValue:saved.current?.text||'',ready,sending,onInput:()=>save(),onSend:send}))
    }
  }

  function createBtwPage(h,createRoot,Aside){
    return async({session,sessionId,show,args,tick,live,signal,frame,errorBar})=>{
      let stamp='',pollSeq=0,mutationSeq=0,refreshAt=0,activeUntil=Date.now()+3000,root
      const report=err=>{if(live())error(err,{frame,errorBar})}
      async function update(params){
        const isMutation=!!params
        if(isMutation){errorBar.hidden=true;mutationSeq++}
        const m=mutationSeq,p=++pollSeq
        const data=await session('side',params)
        if(!live())return
        // Never let an earlier background poll drop a mutation response, and
        // never let a stale poll overwrite newer state after a mutation.
        if(!isMutation&&(m!==mutationSeq||p!==pollSeq))return
        if(isMutation&&m!==mutationSeq)return
        if(data.pending.some(pending))activeUntil=Date.now()+3000
        refreshAt=Date.now()+(Date.now()<activeUntil?750:15000)
        const key=JSON.stringify(data)
        if(key===stamp)return
        stamp=key
        if(!root){
          const host=e('div',{class:'di-aside-host'})
          show(host)
          root=createRoot(host)
          // A DSH tab change can abort the view inside a React layout effect.
          signal.addEventListener('abort',()=>queueMicrotask(()=>root.unmount()),{once:true})
        }
        root.render(h(Aside,{data,sessionId,update,live,report}))
      }
      window.addEventListener('icode:aside',ev=>{
        if(ev.detail?.sessionId===sessionId)void update().catch(report)
      },{signal})
      await update(args?{question:args}:undefined)
      if(live())tick(()=>Date.now()>=refreshAt&&update(),900)
    }
  }

  api.panel.installAside=(react,{createRoot},ui)=>{
    const answers=createAnswerWidgets(react,ui)
    const chrome=createAsideChrome(react,ui,answers)
    const Aside=createAsideComponent(react,chrome)
    pages.btw=createBtwPage(react.createElement,createRoot,Aside)
  }
})()
