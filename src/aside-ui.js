// The DSH dock and the narrow drawer share a single React view per open tab.
// Only UI state lives here. Session/side is still served by native iCode.
(() => {
  const tr=globalThis.__DSH_ICODE_I18N__.t
  const api=window.dshIcode
  if(!api?.isIcode)return
  const {pages,e,copy,error}=api.panel
  const drafts=new Map()
  // The iframe's public localStorage is already prefixed by boot.js, so these
  // unsent btw drafts persist across a real Web refresh or Desktop reload and
  // restart without exposing an unprefixed key to the outer DSH document.
  const STORAGE_PREFIX='btw-draft:'
  const rawStorage=()=>{try{return window.localStorage}catch{return null}}
  function readDraft(id){
    if(drafts.has(id))return drafts.get(id)
    try{
      const raw=rawStorage()?.getItem(STORAGE_PREFIX+id)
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
      drafts.set(id,draft)
      try{rawStorage()?.setItem(STORAGE_PREFIX+id,JSON.stringify({text:draft.text,thread:draft.thread||''}))}catch{}
    }else{
      drafts.delete(id)
      try{rawStorage()?.removeItem(STORAGE_PREFIX+id)}catch{}
    }
  }
  api.panel.clearAsideDraft=id=>writeDraft(id,undefined)
  const pending=r=>r.state==='running'||r.state==='queued'
  const stateKeys={running:()=>tr('k0001'),queued:()=>tr('k0002'),cancelled:()=>tr('k0003'),failed:()=>tr('k0004')}
  const states=new Proxy(stateKeys,{get:(o,k)=>Object.hasOwn(o,k)?o[k]():undefined})

  api.panel.installAside=({createElement:h,useState,useRef,useLayoutEffect,useEffect},{createRoot},ui)=>{
    function Action({label,tip=label,icon,send=false,...props}){
      return h(ui.Tooltip,{label:tip,side:send?'top':'bottom',portal:true,disabled:!!props.disabled},
        h(send?'button':ui.Button,{...(send?{type:'button'}:{variant:'ghost',size:'sm'}),
          className:send?'di-icon di-send':'di-icon','aria-label':label,...props},h(icon,{size:16})))
    }
    function CopyAnswer({answer}){
      const [copied,setCopied]=useState(false)
      const timer=useRef()
      useEffect(()=>()=>clearTimeout(timer.current),[])
      return h(Action,{label:copied?tr('k0005'):tr('k0006'),icon:copied?ui.IconCheckOutlineRegular:ui.IconCopyOutlineRegular,
        async onClick(){
          if(copied||!await copy(answer,true))return
          setCopied(true)
          timer.current=setTimeout(()=>setCopied(false),1000)
        }})
    }
    function Answer({item,follow}){
      const content=useRef(null)
      const quote=()=>{
        const sel=getSelection(),answer=content.current
        const body=sel&&answer.contains(sel.anchorNode)&&answer.contains(sel.focusNode)&&sel.toString().trim()||item.answer
        follow(item.thread,body.split('\n').map(line=>'> '+line).join('\n')+'\n\n')
      }
      const date=new Date(item.time)
      const clock=date.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',hour12:false})
      return h('article',null,h(ui.UserMessageBubble,{className:'di-side-prompt'},item.question),
        h('p',{ref:content},item.answer),
        h('div',{className:'di-answer-actions'},
          h(CopyAnswer,{answer:item.answer}),
          h(Action,{label:tr('k0007'),tip:tr('k0008'),icon:ui.IconQuoteOutlineRegular,
            onMouseDown:ev=>ev.preventDefault(),onClick:quote}),
          h(Action,{label:tr('k0009'),tip:tr('k0010'),icon:ui.IconQueueOutlineRegular,
            onClick:()=>follow(item.thread)}),
          h('time',{title:date.toLocaleString()},date.toDateString()===new Date().toDateString()?clock:
            date.toLocaleDateString()+' '+clock)))
    }
    function Aside({data,sessionId,update,live,report}){
      const list=useRef(null),text=useRef(null)
      const saved=useRef(readDraft(sessionId))
      const atBottom=useRef(true)
      const [threadId,setThreadId]=useState(()=>saved.current?.thread||'')
      const [topicOpen,setTopicOpen]=useState(false)
      const threadRef=useRef(threadId)
      threadRef.current=threadId
      const [ready,setReady]=useState(()=>!!saved.current?.text.trim())
      const [sending,setSending]=useState(()=>!!saved.current?.pending)
      const choices=new Map([['',tr('k0011')]])
      for(const r of data.history)if(!choices.has(r.thread))choices.set(r.thread,tr('k0012')+r.question.slice(0,36))
      const activeThread=choices.has(threadId)?threadId:''
      const activeLabel=choices.get(activeThread)||tr('k0011')
      useLayoutEffect(()=>{
        if(atBottom.current)list.current.scrollTop=list.current.scrollHeight
      },[data])
      const save=(overrideThread)=>{
        const value=text.current.value
        const nextThread=overrideThread!==undefined?overrideThread:threadRef.current
        if(value)writeDraft(sessionId,{text:value,thread:nextThread})
        else writeDraft(sessionId)
        setReady(!!value.trim())
      }
      const pickThread=id=>{
        const next=choices.has(id)?id:''
        threadRef.current=next
        setThreadId(next)
        setTopicOpen(false)
        save(next)
      }
      const follow=(thread,quote)=>{
        const next=choices.has(thread)?thread:''
        threadRef.current=next
        setThreadId(next)
        const box=text.current
        if(quote)box.setRangeText(quote,box.selectionStart,box.selectionEnd,'end')
        save(next)
        box.focus()
      }
      // DSH can unmount the tab before iCode acknowledges the question.
      // The receipt belongs to this revision of the draft, not the view.
      async function post(draft){
        try{
          await update({question:draft.text,thread:draft.thread})
          if(drafts.get(sessionId)!==draft)return false
          writeDraft(sessionId,undefined)
          return true
        }finally{delete draft.pending}
      }
      async function receipt(pending){
        try{
          if(await pending&&live()&&!drafts.has(sessionId)){
            text.current.value=''
            setReady(false)
          }
        }catch(err){report(err)}finally{if(live())setSending(false)}
      }
      useLayoutEffect(()=>{
        if(saved.current?.pending)void receipt(saved.current.pending)
      },[])
      const send=()=>{
        if(sending||!text.current.value.trim()||drafts.get(sessionId)?.pending)return
        save()
        const draft=drafts.get(sessionId)
        setSending(true)
        atBottom.current=true
        text.current.focus()
        draft.pending=post(draft)
        void receipt(draft.pending)
      }
      const topicItems=Array.from(choices,([id,label])=>({
        id:id||'__new__',
        label,
        icon:id===activeThread?h(ui.IconCheckOutlineRegular,{size:14}):h('span',{style:{display:'inline-block',width:'14px',height:'14px'},'aria-hidden':'true'}),
      }))
      return h('div',{className:'di-btw'},
        h('div',{className:'di-topic'},
          h('div',{className:'di-topic-select'},
            h(ui.Menu,{
              open:topicOpen,
              portal:true,
              side:'bottom',
              autoFocus:true,
              items:topicItems,
              onClose:()=>setTopicOpen(false),
              onSelect:id=>pickThread(id==='__new__'?'':id),
              anchor:h(ui.Button,{
                variant:'ghost',
                size:'sm',
                className:'di-topic-trigger',
                'aria-label':tr('k0013'),
                'aria-haspopup':'menu',
                'aria-expanded':topicOpen,
                onClick:()=>setTopicOpen(v=>!v),
              },
              h('span',{className:'di-topic-label'},activeLabel),
              h(ui.IconChevronDownOutlineRegular,{size:14})),
            })),
          h('small',null,tr('k0014'))),
        h('div',{ref:list,className:'di-asides',role:'log','aria-label':tr('k0015'),
          onScroll:ev=>{const el=ev.currentTarget;atBottom.current=el.scrollHeight-el.scrollTop-el.clientHeight<36}},
          data.history.map(r=>h(Answer,{key:r.thread+'-'+r.time,item:r,follow})),
          data.pending.map(r=>h('article',{key:r.id},h(ui.UserMessageBubble,{className:'di-side-prompt'},r.question),
            h('div',{className:'di-pending-answer'},h('p',null,r.error||r.answer||states[r.state]),
              pending(r)&&h(Action,{label:tr('k0016'),icon:ui.IconStopFillRegular,
                onClick:()=>update({cancel:r.id}).catch(report)})))),
          !data.history.length&&!data.pending.length&&h('div',{className:'di-empty'},tr('k0017'))),
        h('div',{className:'di-aside-input'},
          h('textarea',{ref:text,placeholder:tr('k0018'),'aria-label':tr('k0018'),spellCheck:false,
            defaultValue:saved.current?.text||'',rows:1,onInput:save,onKeyDown:ev=>{
              if(ev.key==='Enter'&&!ev.nativeEvent.isComposing&&!ev.shiftKey){
                ev.preventDefault()
                if(!ev.repeat)void send()
              }
            }}),
          h('div',{className:'di-row'},h('small',null,tr('k0019')),h('span',{className:'di-fill'}),
            h(Action,{send:true,label:tr('k0020'),tip:tr('k0021'),icon:ui.IconSendOutlineMedium,
              disabled:!ready||sending,'aria-busy':sending,onMouseDown:ev=>ev.preventDefault(),onClick:send}))))
    }
    pages.btw=async({session,sessionId,show,args,tick,live,signal,frame,errorBar})=>{
      let stamp='',sequence=0,refreshAt=0,activeUntil=Date.now()+3000,root
      const report=err=>{if(live())error(err,{frame,errorBar})}
      async function update(params){
        if(params)errorBar.hidden=true
        const n=++sequence
        const data=await session('side',params)
        if(!live()||n!==sequence)return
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
        if(ev.detail.sessionId===sessionId)void update().catch(report)
      },{signal})
      await update(args?{question:args}:undefined)
      if(live())tick(()=>Date.now()>=refreshAt&&update(),900)
    }
  }
})()
