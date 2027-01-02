// Position the iCode companion in the conversation overlay. DSH alone owns
// the composer bounds, including the hero layout, dock and wrapped toolbars.
(() => {
  const tr=globalThis.__DSH_ICODE_I18N__.t
  const api=window.dshIcode
  if(!api?.isIcode)return
  const key='buddy.offset'
  const clamp=(v,min,max)=>Math.max(min,Math.min(v,max))
  const saved=()=>{
    try{
      const p=JSON.parse(localStorage.getItem(key))
      if(Number.isFinite(p?.across)&&Number.isFinite(p?.dy))return p
    }catch{ /* Ignore a stale UI preference. */ }
  }
  let position=saved()
  function save(value){
    position=value
    if(position)localStorage.setItem(key,JSON.stringify(position))
    else localStorage.removeItem(key)
    window.dispatchEvent(new Event('icode:buddy-position'))
  }
  // The floating portrait and its detail dialog share one clock. The host
  // sends an indexed cycle, so even petting needs no per-frame RPC or layout.
  const portraits=new Map()
  let timer,petAt=-Infinity,localPet
  // Click feedback must not wait for the native save lock, event stream or
  // model. Only the backend is allowed to update the counters.
  function playPet(){
    petAt=performance.now()
    render()
  }
  function startPet(){
    localPet=crypto.randomUUID()
    playPet()
    return localPet
  }
  function render(){
    clearTimeout(timer)
    if(document.hidden||!api.selected?.()||!portraits.size)return
    const now=performance.now()
    let delay=Infinity
    for(const [image,anim] of portraits){
      // These are iCode's own sprite poses. Keep their native clock
      // independent of the browser's CSS animation preferences.
      const age=now-petAt
      const petting=age<anim.petDuration
      image.dataset.motion=petting?'pet':'idle'
      const sequence=petting?anim.pet:anim.idle
      const interval=petting?anim.petMs:anim.idleMs
      const elapsed=petting?age:now
      if(petting)delay=Math.min(delay,anim.petDuration-age)
      const index=sequence[Math.floor(elapsed/interval)%sequence.length]
      const url=anim.frames[index]
      if(image.getAttribute('src')!==url)image.src=url
      delay=Math.min(delay,interval-elapsed%interval)
    }
    if(Number.isFinite(delay))timer=setTimeout(render,Math.ceil(delay))
  }
  function animate(image,data,signal){
    if(!image||!data?.animation||signal?.aborted)return
    portraits.set(image,data.animation)
    const stop=()=>{
      portraits.delete(image)
      if(!portraits.size)clearTimeout(timer)
    }
    signal?.addEventListener('abort',stop,{once:true})
    render()
    return stop
  }
  window.addEventListener('icode:buddy',event=>{
    const {petted,petId}=event.detail
    if(petted&&(petId?petId!==localPet:performance.now()-petAt>=2000))playPet()
    else render()
  })
  window.addEventListener('icode:show',render)
  window.addEventListener('icode:hide',()=>clearTimeout(timer))
  document.addEventListener('visibilitychange',render)

  // One reply per window, shared by the portrait, button and slash command.
  // Closing the dialog moves the current line to a transient notification.
  let busy=false,reply,expiry,notice,inline
  function displayReply(){
    notice?.remove()
    notice=null
    if(reply&&(!api.selected?.()||reply.sessionId!==api.panel?.current?.())){
      clearTimeout(expiry)
      reply=null
    }
    if(inline){
      const message=reply?.sessionId===inline.sessionId?reply:null
      inline.node.textContent=message?.text||inline.persona
      inline.node.dataset.source=message?.source||''
    }else if(reply){
      notice=api.notice('',true)
      notice.classList.add('di-buddy-notice')
      notice.dataset.source=reply.source
      notice.append(api.panel.e('strong',{},reply.title),api.panel.e('span',{},reply.text))
    }
  }
  function bindReply(sessionId,node,persona,signal){
    inline={sessionId,node,persona}
    displayReply()
    signal.addEventListener('abort',()=>{
      if(inline?.node===node){inline=null;displayReply()}
    },{once:true})
  }
  window.addEventListener('icode:hide',displayReply)
  async function pet(sessionId,data){
    if(busy)return
    busy=true
    try{
      const command=!data
      data??=await api.request('icode/buddy',{sessionId})
      const quiet=!command&&data.muted
      const ui=data.replyUi||{}
      const show=(text,source,ms)=>{
        clearTimeout(expiry)
        reply=text?{sessionId,text,source,title:ui.title||tr('k0084')}:null
        displayReply()
        if(reply)expiry=setTimeout(()=>{reply=null;displayReply()},ms)
      }
      const petId=data.name&&(!data.muted||quiet)?startPet():undefined
      const lines=ui.thinking
      if(petId&&!quiet&&lines?.length){
        show(lines[Math.floor(Math.random()*lines.length)],'thinking',ui.thinkingMs)
      }else show(null)
      try{
        const result=await api.request('icode/buddy',{args:'pet',sessionId,quiet,petId})
        if(result.source!=='muted')show(result.message,result.source||'warning',ui.answerMs??10000)
        return result
      }catch(err){
        show(err.message,'warning',ui.answerMs??10000)
      }
    }finally{busy=false}
  }

  function mount(node,anchor){
    const card=anchor.closest('[data-composer-card]')
    const viewport=anchor.closest('[data-conversation-scroll]')
    const seat=anchor.closest('[data-composer-seat]')
    const content=anchor.closest('[data-conversation-content]')
    if(!card||!viewport)return
    let panel,drag,moved=false,tapped=false,raf=0
    const events=new AbortController()
    const on=(el,name,fn,opts={})=>el.addEventListener(name,fn,{...opts,signal:events.signal})
    function getChatBounds(){
      const area=viewport.getBoundingClientRect()
      const contentArea=content?content.getBoundingClientRect():area
      const vpRight=area.left+(viewport.clientWidth||area.width)
      const vpBottom=area.top+(viewport.clientHeight||area.height)
      const contentRight=content?Math.min(contentArea.right,contentArea.left+(content.clientWidth||contentArea.width)):vpRight
      const contentBottom=content?Math.min(contentArea.bottom,contentArea.top+(content.clientHeight||contentArea.height)):vpBottom
      const winW=typeof window!=='undefined'&&window.innerWidth?window.innerWidth:Infinity
      const winH=typeof window!=='undefined'&&window.innerHeight?window.innerHeight:Infinity
      return {
        left:Math.max(area.left,contentArea.left,0),
        top:Math.max(area.top,contentArea.top,0),
        right:Math.min(area.right,vpRight,contentArea.right,contentRight,winW),
        bottom:Math.min(area.bottom,vpBottom,contentArea.bottom,contentBottom,winH),
      }
    }
    function place(){
      raf=0
      const area=viewport.getBoundingClientRect(),box=card.getBoundingClientRect()
      const w=node.offsetWidth,h=node.offsetHeight
      if(!w||!h||!area.width||!box.width){node.style.visibility='hidden';return}
      const chatBounds=getChatBounds()
      const minX=chatBounds.left+4,maxX=chatBounds.right-w-4
      const minY=chatBounds.top+4,maxY=chatBounds.bottom-h-4
      if(maxX<minX||maxY<minY){node.style.visibility='hidden';return}
      const visiblePanel=content?.querySelector('[data-session-panel]')
      if(panel!==visiblePanel){
        if(panel)observer.unobserve(panel)
        panel=visiblePanel
        if(panel)observer.observe(panel)
      }
      const block=panel?.getBoundingClientRect()
      const isHidden=el=>{
        if(!el||el.hidden)return true
        if(typeof getComputedStyle==='function'){
          const cs=getComputedStyle(el)
          if(cs.display==='none'||cs.visibility==='hidden'||parseFloat(cs.opacity)===0)return true
        }
        return false
      }
      const dockBlocks=[]
      const seen=new Set()
      const collect=(parent,maxH=area.height*0.45)=>{
        if(!parent||!parent.children)return
        for(const el of parent.children){
          if(seen.has(el)||el===card||el===node||el.contains(anchor)||el.contains(card)||card.contains(el))continue
          seen.add(el)
          if(isHidden(el))continue
          const r=el.getBoundingClientRect()
          if(r.width>0&&r.height>0&&r.height<=maxH&&r.bottom>=box.top-120&&r.top<=box.bottom+12){
            dockBlocks.push(r)
          }
        }
      }
      if(seat){
        let cur=card
        while(cur&&cur!==seat){
          if(cur.parentElement)collect(cur.parentElement)
          cur=cur.parentElement
        }
        collect(seat)
        if(seat.parentElement&&seat.parentElement!==content)collect(seat.parentElement,96)
      }
      // Also guard against GenUI / artifact / session cards directly in the chat viewport.
      const cardObstacles=[]
      for(const el of viewport.querySelectorAll('[data-session-panel],[data-genui],[data-artifact]')){
        if(el===card||el===node||el.contains(card)||isHidden(el))continue
        const r=el.getBoundingClientRect()
        if(r.width>0&&r.height>0&&r.right>chatBounds.left&&r.left<chatBounds.right&&r.bottom>chatBounds.top&&r.top<chatBounds.bottom){
          cardObstacles.push(r)
        }
      }
      // Collect every visible interactive control in the viewport so Buddy never overlaps
      // buttons, tabs, selects, export/close actions, or composer controls.
      const controls=[]
      for(const el of viewport.querySelectorAll('button,[role="button"],[role="tab"],select,.di-select-trigger')){
        if(el===node||node.contains(el)||isHidden(el))continue
        const r=el.getBoundingClientRect()
        if(r.width<=0||r.height<=0||r.width>360||r.height>120)continue
        if(r.right<=chatBounds.left||r.left>=chatBounds.right||r.bottom<=chatBounds.top||r.top>=chatBounds.bottom)continue
        controls.push(r)
      }
      const aboveDockBlocks=dockBlocks.filter(r=>r.top<box.top&&r.bottom<=box.bottom+12)
      const topAnchor=Math.min(box.top,...aboveDockBlocks.map(r=>r.top))
      const left=box.left-w-8,right=box.right+8
      const middle=clamp(box.top+Math.max(0,Math.min(116,box.height)-h)/2,minY,maxY)
      const top=topAnchor-h-4
      const overlaps=(x,y,r)=>!!r&&r.width>0&&r.height>0&&x<r.right+2&&x+w>r.left-2&&y<r.bottom+2&&y+h>r.top-2
      const insideBounds=(x,y)=>x>=minX&&x<=maxX&&y>=minY&&y<=maxY
      const isFree=(x,y)=>insideBounds(x,y)
        &&!overlaps(x,y,box)
        &&!overlaps(x,y,block)
        &&!dockBlocks.some(r=>overlaps(x,y,r))
        &&!cardObstacles.some(r=>overlaps(x,y,r))
        &&!controls.some(r=>overlaps(x,y,r))
      const candidates=[
        [left,middle],
        [right,middle],
        [box.right-w-6,top],
        [box.left+6,top],
      ]
      let x,y
      if(drag?.moving){
        x=clamp(drag.x,minX,maxX)
        y=clamp(drag.y,minY,maxY)
      }else if(position){
        const px=clamp(minX+(maxX-minX)*position.across,minX,maxX)
        const py=clamp(box.top+position.dy,minY,maxY)
        if(isFree(px,py)){x=px;y=py}
        else{
          const spot=candidates.find(([cx,cy])=>isFree(cx,cy))
          if(!spot){node.style.visibility='hidden';return}
          ;[x,y]=spot
        }
      }else{
        const spot=candidates.find(([cx,cy])=>isFree(cx,cy))
        if(!spot){node.style.visibility='hidden';return}
        ;[x,y]=spot
      }
      x=clamp(x,minX,maxX)
      y=clamp(y,minY,maxY)
      node.style.transform='translate('+Math.round(x)+'px,'+Math.round(y)+'px)'
      node.style.visibility='visible'
    }
    const schedule=()=>{if(!raf)raf=requestAnimationFrame(place)}
    const observer=new ResizeObserver(schedule)
    for(const el of [viewport,content,card,seat,node])if(el)observer.observe(el)
    const seatMutation=typeof MutationObserver==='function'?new MutationObserver(schedule):null
    if(seatMutation){
      const root=content||viewport
      seatMutation.observe(root,{childList:true,subtree:true})
      if(seat&&!root.contains(seat))seatMutation.observe(seat,{childList:true,subtree:true})
    }
    on(window,'resize',schedule)
    on(window,'icode:show',schedule)
    on(window,'icode:buddy-position',schedule)
    on(viewport,'scroll',schedule,{passive:true})
    on(node,'mousedown',ev=>ev.stopPropagation())
    on(node,'pointerdown',ev=>{
      tapped=false
      if(!ev.isPrimary||ev.button!==0)return
      moved=false
      const r=node.getBoundingClientRect()
      drag={id:ev.pointerId,startX:ev.clientX,startY:ev.clientY,dx:ev.clientX-r.left,dy:ev.clientY-r.top}
      node.setPointerCapture(drag.id)
    })
    on(node,'pointermove',ev=>{
      if(drag?.id!==ev.pointerId)return
      if(!drag.moving&&Math.hypot(ev.clientX-drag.startX,ev.clientY-drag.startY)<5)return
      moved=drag.moving=true
      drag.x=ev.clientX-drag.dx
      drag.y=ev.clientY-drag.dy
      node.dataset.dragging=''
      schedule()
    })
    function finish(ev){
      if(drag?.id!==ev.pointerId)return
      tapped=ev.pointerType==='touch'&&!drag.moving&&ev.type==='pointerup'
      if(drag.moving&&ev.type==='pointerup'){
        const bounds=getChatBounds()
        const span=Math.max(1,(bounds.right-bounds.left)-node.offsetWidth-8)
        const across=(ev.clientX-drag.dx-(bounds.left+4))/span
        save({across:clamp(across,0,1),dy:ev.clientY-drag.dy-card.getBoundingClientRect().top})
      }
      drag=null
      delete node.dataset.dragging
      schedule()
    }
    for(const name of ['pointerup','pointercancel','lostpointercapture'])on(node,name,finish)
    // The on-screen keyboard can move the composer between touchend and
    // Chrome's synthetic mouse click. Activate the captured tap only once.
    on(node,'touchend',ev=>{
      if(ev.cancelable)ev.preventDefault()
      if(tapped&&!ev.touches.length)node.click()
      tapped=false
    },{passive:false})
    on(node,'click',ev=>{
      if(moved&&ev.detail){ev.preventDefault();ev.stopPropagation()}
      moved=false
    },{capture:true})
    place()
    return ()=>{events.abort();observer.disconnect();seatMutation?.disconnect();cancelAnimationFrame(raf)}
  }
  api.buddyFloat={mount,animate,bindReply,pet,displayReply,moved:()=>!!position,reset:()=>save(null)}
})()
