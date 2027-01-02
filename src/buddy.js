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
    const detail=event.detail||{}
    const {petted,petId}=detail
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

  function isElementHidden(el){
    if(!el||el.hidden)return true
    if(typeof getComputedStyle==='function'){
      const cs=getComputedStyle(el)
      if(cs.display==='none'||cs.visibility==='hidden'||parseFloat(cs.opacity)===0)return true
    }
    return false
  }

  function computeChatBounds(viewport,content){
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

  function collectBuddyObstacles(scanRoot,chatBounds,area,box,{card,node,anchor,seat,viewport,content}){
    const dockBlocks=[],cardObstacles=[],controls=[],seen=new Set()
    const addSiblingBlocks=(parent,maxH=area.height*0.72)=>{
      if(!parent?.children)return
      for(const el of parent.children){
        if(seen.has(el)||el===card||el===node||el.contains(anchor)||el.contains(card)||card.contains(el))continue
        seen.add(el)
        if(isElementHidden(el))continue
        const r=el.getBoundingClientRect()
        if(r.width>0&&r.height>0&&r.height<=maxH&&r.bottom>=box.top-120&&r.top<=box.bottom+12)dockBlocks.push(r)
      }
    }
    if(seat){
      for(let cur=card;cur&&cur!==seat;cur=cur.parentElement)addSiblingBlocks(cur.parentElement)
      addSiblingBlocks(seat)
      addSiblingBlocks(seat.parentElement)
    }
    if(content&&content!==seat&&content!==seat?.parentElement)addSiblingBlocks(content)

    for(const el of scanRoot.querySelectorAll('[data-session-panel],[data-genui],[data-artifact],section,aside,div')){
      if(el===card||el===node||el===seat||el===viewport||el===content||el.contains(card)||card.contains(el)||el.contains(anchor)||isElementHidden(el))continue
      const r=el.getBoundingClientRect()
      if(r.width<=0||r.height<=0||r.height>area.height*0.78)continue
      if(r.right<=chatBounds.left||r.left>=chatBounds.right||r.bottom<=chatBounds.top||r.top>=chatBounds.bottom)continue
      const isTagged=el.matches?.('[data-session-panel],[data-genui],[data-artifact]')
      const isAboveComposer=r.width>=Math.max(160,box.width*0.45)&&r.height>=28&&r.bottom>=box.top-28&&r.bottom<=box.top+12&&r.top<box.top-12
      if(isTagged||isAboveComposer){
        cardObstacles.push(r)
        if(isAboveComposer)dockBlocks.push(r)
      }
    }
    for(const el of scanRoot.querySelectorAll('button,[role="button"],[role="tab"],select,.di-select-trigger')){
      if(el===node||node.contains(el)||isElementHidden(el))continue
      const r=el.getBoundingClientRect()
      if(r.width<=0||r.height<=0||r.width>360||r.height>120)continue
      if(r.right<=chatBounds.left||r.left>=chatBounds.right||r.bottom<=chatBounds.top||r.top>=chatBounds.bottom)continue
      controls.push(r)
    }
    const aboveDock=dockBlocks.filter(r=>r.top<box.top&&r.bottom<=box.bottom+12)
    return {dockBlocks,cardObstacles,controls,topAnchor:Math.min(box.top,...aboveDock.map(r=>r.top))}
  }

  function resolveBuddySpot(chatBounds,{w,h},box,block,obstacles,savedPos,drag){
    const minX=chatBounds.left+4,maxX=chatBounds.right-w-4
    const minY=chatBounds.top+4,maxY=chatBounds.bottom-h-4
    if(maxX<minX||maxY<minY)return null
    if(drag?.moving)return [clamp(drag.x,minX,maxX),clamp(drag.y,minY,maxY)]

    const overlaps=(x,y,r,pad=8)=>!!r&&r.width>0&&r.height>0&&x<r.right+pad&&x+w>r.left-pad&&y<r.bottom+pad&&y+h>r.top-pad
    const isFree=(x,y)=>x>=minX&&x<=maxX&&y>=minY&&y<=maxY
      &&!overlaps(x,y,box,6)
      &&!overlaps(x,y,block,8)
      &&!obstacles.dockBlocks.some(r=>overlaps(x,y,r,8))
      &&!obstacles.cardObstacles.some(r=>overlaps(x,y,r,8))
      &&!obstacles.controls.some(r=>overlaps(x,y,r,8))

    if(savedPos){
      const px=clamp(minX+(maxX-minX)*savedPos.across,minX,maxX)
      const py=clamp(box.top+savedPos.dy,minY,maxY)
      if(isFree(px,py))return [px,py]
    }
    const middle=clamp(box.top+Math.max(0,Math.min(116,box.height)-h)/2,minY,maxY)
    const top=obstacles.topAnchor-h-8
    const candidates=[[box.left-w-8,middle],[box.right+8,middle],[box.right-w-6,top],[box.left+6,top]]
    const spot=candidates.find(([cx,cy])=>isFree(cx,cy))
    return spot?[clamp(spot[0],minX,maxX),clamp(spot[1],minY,maxY)]:null
  }

  function bindBuddyDrag(node,card,viewport,content,on,schedule,dragState){
    on(node,'mousedown',ev=>ev.stopPropagation())
    on(node,'pointerdown',ev=>{
      dragState.tapped=false
      if(!ev.isPrimary||ev.button!==0)return
      dragState.moved=false
      const r=node.getBoundingClientRect()
      dragState.drag={id:ev.pointerId,startX:ev.clientX,startY:ev.clientY,dx:ev.clientX-r.left,dy:ev.clientY-r.top}
      node.setPointerCapture(dragState.drag.id)
    })
    on(node,'pointermove',ev=>{
      const d=dragState.drag
      if(d?.id!==ev.pointerId)return
      if(!d.moving&&Math.hypot(ev.clientX-d.startX,ev.clientY-d.startY)<5)return
      dragState.moved=d.moving=true
      d.x=ev.clientX-d.dx
      d.y=ev.clientY-d.dy
      node.dataset.dragging=''
      schedule()
    })
    const finish=ev=>{
      const d=dragState.drag
      if(d?.id!==ev.pointerId)return
      dragState.tapped=ev.pointerType==='touch'&&!d.moving&&ev.type==='pointerup'
      if(d.moving&&ev.type==='pointerup'){
        const bounds=computeChatBounds(viewport,content)
        const span=Math.max(1,(bounds.right-bounds.left)-node.offsetWidth-8)
        save({across:clamp((ev.clientX-d.dx-(bounds.left+4))/span,0,1),dy:ev.clientY-d.dy-card.getBoundingClientRect().top})
      }
      dragState.drag=null
      delete node.dataset.dragging
      schedule()
    }
    for(const name of ['pointerup','pointercancel','lostpointercapture'])on(node,name,finish)
    on(node,'touchend',ev=>{
      if(ev.cancelable)ev.preventDefault()
      if(dragState.tapped&&!ev.touches.length)node.click()
      dragState.tapped=false
    },{passive:false})
    on(node,'click',ev=>{
      if(dragState.moved&&ev.detail){ev.preventDefault();ev.stopPropagation()}
      dragState.moved=false
    },{capture:true})
  }

  function mount(node,anchor){
    const card=anchor.closest('[data-composer-card]')
    const viewport=anchor.closest('[data-conversation-scroll]')
    const seat=anchor.closest('[data-composer-seat]')
    const content=anchor.closest('[data-conversation-content]')
    if(!card||!viewport)return
    const refs={card,node,anchor,seat,viewport,content}
    const dragState={drag:null,moved:false,tapped:false}
    let panel,raf=0
    const events=new AbortController()
    const on=(el,name,fn,opts={})=>el.addEventListener(name,fn,{...opts,signal:events.signal})

    function place(){
      raf=0
      const area=viewport.getBoundingClientRect(),box=card.getBoundingClientRect()
      const w=node.offsetWidth,h=node.offsetHeight
      if(!w||!h||!area.width||!box.width){node.style.visibility='hidden';return}
      const visiblePanel=content?.querySelector('[data-session-panel]')
      if(panel!==visiblePanel){
        if(panel)observer.unobserve(panel)
        panel=visiblePanel
        if(panel)observer.observe(panel)
      }
      const chatBounds=computeChatBounds(viewport,content)
      const obstacles=collectBuddyObstacles(content||viewport,chatBounds,area,box,refs)
      const spot=resolveBuddySpot(chatBounds,{w,h},box,panel?.getBoundingClientRect(),obstacles,position,dragState.drag)
      if(!spot){node.style.visibility='hidden';return}
      node.style.transform='translate('+Math.round(spot[0])+'px,'+Math.round(spot[1])+'px)'
      node.style.visibility='visible'
    }

    const schedule=()=>{
      if(!raf){
        raf=typeof requestAnimationFrame==='function'?requestAnimationFrame(place):(place(),0)
      }
    }
    const observer=new ResizeObserver(schedule)
    for(const el of [viewport,content,card,seat,node])if(el)observer.observe(el)
    let mutationRaf=0
    const onMutation=records=>{
      if(!records.some(r=>r.target!==node&&!node.contains(r.target)))return
      if(!mutationRaf){
        mutationRaf=typeof requestAnimationFrame==='function'
          ?requestAnimationFrame(()=>{mutationRaf=0;schedule()})
          :(schedule(),0)
      }
    }
    const seatMutation=typeof MutationObserver==='function'?new MutationObserver(onMutation):null
    if(seatMutation){
      const root=content||viewport
      seatMutation.observe(root,{childList:true,subtree:true})
      if(seat&&!root.contains(seat))seatMutation.observe(seat,{childList:true,subtree:true})
    }
    for(const ev of ['resize','icode:show','icode:buddy-position'])on(window,ev,schedule)
    on(viewport,'scroll',schedule,{passive:true})
    bindBuddyDrag(node,card,viewport,content,on,schedule,dragState)
    place()
    return ()=>{
      events.abort()
      observer.disconnect()
      seatMutation?.disconnect()
      if(typeof cancelAnimationFrame==='function'){
        cancelAnimationFrame(raf)
        cancelAnimationFrame(mutationRaf)
      }
    }
  }
  api.buddyFloat={mount,animate,bindReply,pet,displayReply,moved:()=>!!position,reset:()=>save(null)}
})()
