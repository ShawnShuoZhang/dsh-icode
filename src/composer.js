// iCode input features on the existing DSH per-session composer.
(() => {
  const tr=globalThis.__DSH_ICODE_I18N__.t
  const api=window.dshIcode
  if(!api?.isIcode)return
  const {pages,service,close,open,notify,error,request,current,e,row,card,input,area,primary,button,action,copyButton,
    small,code,filler,stack}=api.panel
  function composer(id=current()){
    const binding=service('sessions')?.binding(id)
    return binding&&service('conversation')?.input.for(binding.ctx)
  }

  function imageChoice(choice,signal){
    return new Promise(resolve=>{
      const label=tr('k0218')
      const {options}=choice
      const models=api.panel.select(api.panel.modelOptions(options))
      models.setAttribute('aria-label',tr('k0219'))
      const dialog=e('dialog',{class:'di-panel di-image-choice','aria-label':label,
        onkeydown:ev=>ev.stopPropagation(),onclose:()=>{
          signal?.removeEventListener('abort',cancel)
          dialog.remove()
          resolve({mode:dialog.returnValue,model:models.value})
        }},
        e('h3',{},label),
        e('p',{},choice.model+tr('k0220')+choice.count+tr('k0221')),
        options.length?card(small(tr('k0222')),
          row(models,primary(tr('k0223'),()=>dialog.close('vision')))):null,
        row(button(tr('k0224'),()=>dialog.close()),filler(),button(tr('k0225'),()=>dialog.close('paths'))))
      const cancel=()=>dialog.close()
      document.body.append(dialog)
      dialog.showModal()
      if(signal?.aborted)cancel()
      else signal?.addEventListener('abort',cancel,{once:true})
    })
  }
  // A receipt belongs to a single native chat. Neither cancellation nor the
  // check for a text-only model consumes the receipt or posts a user turn.
  api.sendPrompt=async init=>{
    const rpc=JSON.parse(init.body)
    const req=rpc.payload.args.request||rpc.payload.args
    const refused=message=>Response.json({type:'server-response',rpcId:rpc.rpcId,result:{ok:false,
      error:{code:'gateway/internal',message,details:{}}}})
    req.interactive=true
    const send=async mode=>{
      req.imageMode=mode
      const response=await fetch('icode/rpc',{...init,body:JSON.stringify(rpc)})
      if(!response.ok)return response
      const value=(await response.clone().json()).result?.value
      if(value?.inUse){
        void open('access',{sessionId:req.sessionId,unsent:true})
        return refused(tr('k0226'))
      }
      if(!value?.imageChoice)return response
      const selected=await imageChoice(value.imageChoice,init.signal)
      init.signal?.throwIfAborted()
      if(selected.mode==='paths')return send('paths')
      if(selected.mode==='vision'){
        await request('session/selectModel',{sessionId:req.sessionId,provider:'icode',model:selected.model})
        return send('vision')
      }
      return refused(tr('k0227'))
    }
    return send(req.content?.some(p=>p.type!=='text'||p.text.includes('@'))?'ask':undefined)
  }

  // Replace structured spans with distinct, movable markers in a plain
  // textarea. When reassembling, DSH expects offsets in UTF-16 code units.
  function editable(draft){
    const slots=[...draft.references.map(it=>({it,kind:'references'})),
      ...(draft.quotes||[]).map(it=>({it,kind:'quotes'}))].sort((a,b)=>a.it.offset-b.it.offset)
    let pos=0,value='',i=0
    for(const slot of slots){
      const {offset,length}=slot.it
      let marker
      do{marker=tr('k0228')+(++i)+tr('k0229')}while(draft.text.includes(marker))
      slot.marker=marker
      slot.text=draft.text.slice(offset,offset+length)
      value+=draft.text.slice(pos,offset)+marker
      pos=offset+length
    }
    value+=draft.text.slice(pos)
    function assemble(value){
      let pos=0,text=''
      const result={references:[],quotes:[]}
      const order=slots.map(s=>({...s,index:value.indexOf(s.marker)})).filter(s=>s.index>=0).sort((a,b)=>a.index-b.index)
      for(const {kind,it,index,marker,text:part} of order){
        if(value.lastIndexOf(marker)!==index)throw new Error(tr('k0230')+marker)
        text+=value.slice(pos,index)
        result[kind].push({...it,offset:text.length})
        text+=part
        pos=index+marker.length
      }
      if(order.length!==slots.length&&!confirm(tr('k0231')+(slots.length-order.length)+tr('k0232')))return
      result.text=text+value.slice(pos)
      if(draft.command){
        const token=draft.command.token.trimEnd()
        if(result.text===token||result.text.startsWith(token+' '))result.command=draft.command
      }
      return result
    }
    return {value,slots,assemble}
  }
  async function previewReference(slot,slots,sessionId,signal){
    const {pre,p}=api.panel
    const {it,kind}=slot
    if(kind==='quotes')return pre(it.text)
    if(it.appearance==='file'||it.appearance==='folder'){
      const path=it.ref.replace(/^@"?/, '').replace(/"$/,'')
      const args={workspaceFileScopeId:sessionId,location:{path}}
      if(it.appearance==='folder'){
        const listing=await request('workspaceFiles/list',args)
        return stack(small(path),pre(listing.entries.slice(0,80).map(r=>r.name+(r.type==='directory'?'/':'')).join('\n')),
          listing.entries.length>80||listing.truncated?small(tr('k0233')):null)
      }
      const dot=path.lastIndexOf('.'),slash=Math.max(path.lastIndexOf('/'),path.lastIndexOf('\\'))
      const ext=dot>slash?path.slice(dot+1).toLowerCase():''
      if(['png','jpg','jpeg','gif','webp'].includes(ext)){
        const files=api.workspaceFiles
        if(!files)throw new Error(tr('k0234'))
        const result=await files.readBytes(sessionId,{path},{},signal)
        if(!result.ok)throw new Error(result.error.message)
        signal.throwIfAborted()
        const blob=new Blob([result.value.data],{type:'image/'+(ext==='jpg'?'jpeg':ext)})
        const url=URL.createObjectURL(blob)
        signal.addEventListener('abort',()=>URL.revokeObjectURL(url),{once:true})
        return stack(small(path),e('img',{class:'di-reference-image',src:url,alt:it.label}))
      }
      const file=await request('workspaceFiles/read',{...args,range:{limit:160}})
      const body=typeof file?.text==='string'?file.text:String(file?.content??'')
      return stack(small(path),pre(body.slice(0,32768)),
        !file?.eof||body.length>32768?small(tr('k0235')):null)
    }
    if(it.appearance==='session'||/dsh-(session|plugin):/.test(it.ref)){
      // The byte cap is shared by all session mentions in one submission.
      const mention=slots.filter(s=>s.kind==='references'&&/dsh-(session|plugin):/.test(s.it.ref))
        .map(s=>s.it.ref).join(' ')
      const refs=await request('session/referencePreview',{sessionId,mention})
      return stack(p(tr('k0236')),
        refs.map(r=>r.messages?card(row(code(r.label),r.truncated?small(tr('k0237')):null),
          r.messages.map(m=>stack(small(m.role==='user'?tr('k0238'):tr('k0239')),pre(m.text)))):pre(r)),
        !refs.length?small(tr('k0240')):null)
    }
    return pre(slot.text)
  }
  pages.editor=async({show,sessionId,live,signal,call})=>{
    const target=composer(sessionId)
    const draft=target?.draftSnapshot
    if(!draft)throw new Error(tr('k0241'))
    const {value,slots,assemble}=editable(draft)
    const text=area(tr('k0242'),value,16)
    const count=small()
    const update=()=>{count.textContent=Array.from(text.value).length+tr('k0243')+text.value.split('\n').length+tr('k0244')}
    update()
    text.oninput=update
    const file=e('input',{type:'file',hidden:true,'aria-label':tr('k0245')})
    const choose=action('upload',tr('k0246'),()=>file.click(),{showLabel:true,help:tr('k0247')})
    file.onchange=async()=>{
      const item=file.files[0]
      if(!item||!live())return
      file.value=''
      const before=text.value,at=text.selectionStart
      choose.disabled=true
      try{
        if(item.size>1024*1024)throw new Error(tr('k0248'))
        const data=await new Promise((resolve,reject)=>{
          const reader=new FileReader()
          reader.onload=()=>resolve(reader.result.split(',')[1])
          reader.onerror=()=>reject(reader.error)
          reader.readAsDataURL(item)
        })
        if(!live())return
        const task=await request('icode/taskText',{data})
        if(!live())return
        if(text.value!==before)throw new Error(tr('k0249'))
        if(slots.some(({marker})=>{
          const i=before.indexOf(marker)
          return task.text.includes(marker)||(i>=0&&i<at&&at<i+marker.length)
        }))
          throw new Error(tr('k0250'))
        text.setRangeText(task.text,at,at,'end')
        update()
        text.focus()
        notify(tr('k0251')+item.name+' · '+task.encoding+tr('k0252'))
      }catch(err){if(live())error(err)}finally{choose.disabled=false}
    }
    const save=primary(tr('k0253'),()=>{
      if(!live()||current()!==sessionId||composer()!==target||target.draftSnapshot!==draft)
        throw new Error(tr('k0254'))
      const result=assemble(text.value)
      if(!result)return
      if(target.requestDraftInitialization({prompt:result,whenDraftExists:'replace'})!=='applied')
        throw new Error(tr('k0255'))
      close()
      target.focus()
    })
    const keymapSlot=row()
    const find=input(tr('k0256'))
    const next=()=>{
      if(!find.value)return
      const index=text.value.indexOf(find.value,text.selectionEnd)
      const start=index<0?text.value.indexOf(find.value):index
      if(start<0)return notify(tr('k0257'))
      text.focus()
      text.setSelectionRange(start,start+find.value.length)
    }
    find.onkeydown=ev=>{if(ev.key==='Enter'&&!ev.isComposing){ev.preventDefault();next()}}
    // Mount the textarea before editorKeys reads its clientHeight/lineHeight.
    show(row(find,action('chevron-down',tr('k0258'),next),filler(),count),keymapSlot,text,
      row(save,button(tr('k0259'),close),choose,file,copyButton(tr('k0260'),()=>text.value),
        small(tr('k0261'))),
      slots.length?card(small(tr('k0262')),
        slots.map(s=>{
          const preview=stack()
          const toggle=api.panel.more([code(s.marker),tr('k0263'),s.it.label||s.it.text?.slice(0,90)||s.text,tr('k0264')],preview)
          toggle.ontoggle=async()=>{
            if(!toggle.open||preview.childElementCount)return
            preview.append(small(tr('k0265')))
            try{
              const result=await previewReference(s,slots,sessionId,signal)
              if(live())preview.replaceChildren(result)
            }catch(err){if(live())preview.replaceChildren(small(err.message))}
          }
          return toggle
        })):null)
    const keymap=await api.panel.editorKeys({text,slots,save,update,call,signal,live})
    if(!live())return
    keymapSlot.replaceWith(keymap)
    text.focus()
  }

  let popup,query,items=[],index=0,epoch=0,owner,source,catalog,loading=false,pickOnLoad=false
  function dismiss(){
    epoch++
    popup?.remove()
    popup=source=owner=query=catalog=null
    pickOnLoad=loading=false
    items=[]
  }
  window.addEventListener('icode:hide',dismiss)
  function position(){
    if(!popup)return
    if(!source?.isConnected||!source.getClientRects().length)return dismiss()
    const box=source.getBoundingClientRect()
    popup.style.left=Math.max(8,Math.min(box.left,innerWidth-popup.offsetWidth-10))+'px'
    popup.style.bottom=Math.max(8,innerHeight-box.top+12)+'px'
  }
  function highlight(n){
    if(!popup||!items.length)return
    index=(n+items.length)%items.length
    popup.querySelectorAll('button').forEach((node,i)=>node.setAttribute('aria-selected',String(index===i)))
    popup.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest'})
  }
  async function choose(item){
    const node=source,id=owner,draft=composer(id)?.draftSnapshot,raw=query
    if(!node||current()!==id||draft?.text!==raw||draft.references.length||draft.quotes?.length)return dismiss()
    const agent=/^[#\uFF03]/.test(raw)
    dismiss()
    try{
      if(agent)await request('session/agent',{sessionId:id,agent:item.id})
      else await request('session/selectModel',{sessionId:id,provider:'icode',model:item.id})
      const target=current()===id&&composer(id)
      if(target&&target.draftSnapshot===draft){
        target.requestDraftInitialization({prompt:'',whenDraftExists:'replace'})
        target.focus()
      }
      notify((agent?'Agent':tr('k0266'))+' · '+item.name)
    }catch(err){error(err)}
  }
  async function update(node){
    if(!api.selected())return dismiss()
    const raw=node.textContent||''
    if(query===raw&&node===source)return
    if(!/^[#\uFF03$\uFF04][^\s#$\uFF03\uFF04]{0,90}$/.test(raw)||node!==document.activeElement)return dismiss()
    const agent=/^[#\uFF03]/.test(raw),id=current()
    if(!id)return dismiss()
    const cached=source===node&&owner===id&&query?.[0]===raw[0]?catalog:null
    dismiss()
    const stamp=epoch
    source=node;query=raw;owner=id
    const term=raw.slice(1).toLowerCase()
    loading=true
    catalog=cached||request('icode/picker',{sessionId:id,agents:agent})
    let rows,now
    try{({items:rows,current:now}=await catalog)}
    catch(err){if(stamp===epoch){dismiss();error(err)}return}
    if(stamp!==epoch)return
    loading=false
    if(node!==document.activeElement||node.textContent!==raw||current()!==id)return dismiss()
    const rank=v=>v.id.toLowerCase()===term?0:v.id.toLowerCase().startsWith(term)?1:2
    items=rows.filter(v=>(v.name+' '+v.id+' '+(v.description||'')).toLowerCase().includes(term))
      .sort((a,b)=>rank(a)-rank(b))
    if(!items.length)return dismiss()
    if(pickOnLoad)return choose(items[0])
    popup=e('div',{class:'di-quick',role:'listbox','aria-label':agent?tr('k0267'):tr('k0268'),
      onmousedown:ev=>ev.preventDefault()},small((agent?'Agent':tr('k0266'))+tr('k0269')),
      items.map(v=>e('button',{role:'option',type:'button',onclick:()=>choose(v)},
        row(e('b',{},v.name),filler(),v.id===now?small(tr('k0270')):small(v.id!==v.name?v.id:'')),
        v.description&&v.description!==v.name?small(v.description):null)))
    document.body.append(popup)
    position()
    highlight(0)
  }
  const field=ev=>ev.target?.closest?.('[data-composer-input]')
  const refresh=ev=>{
    const node=field(ev)
    if(node&&!ev.isComposing)queueMicrotask(()=>update(node).catch(error))
  }
  for(const name of ['input','keyup','compositionend'])window.addEventListener(name,ev=>{
    if(name!=='keyup'||!['Escape','Enter','Tab'].includes(ev.key))refresh(ev)
  },true)
  window.addEventListener('focusout',ev=>{
    if(source&&source===ev.target&&(!ev.relatedTarget||!source.contains(ev.relatedTarget)))dismiss()
  },true)
  window.addEventListener('resize',position)
  window.addEventListener('keydown',ev=>{
    const node=field(ev)
    if(!api.selected()||!node||ev.isComposing||ev.altKey||ev.metaKey||document.querySelector('dialog[open]'))return
    const stop=()=>{ev.preventDefault();ev.stopImmediatePropagation()}
    if(ev.ctrlKey&&!ev.shiftKey){
      if(ev.code==='KeyJ'){
        stop()
        dismiss()
        // Use the editor's Shift+Enter path so the caret lands on the new
        // line and reference chips remain part of the original draft.
        const line=new InputEvent('beforeinput',{inputType:'insertLineBreak',bubbles:true,cancelable:true})
        if(node.dispatchEvent(line))document.execCommand('insertLineBreak')
      }
      if(ev.code==='KeyT'&&api.running?.has(current())){
        stop()
        request('session/controlAction',{sessionId:current(),action:'background'}).catch(error)
      }
      if(ev.code==='KeyO'){stop();dismiss();void open('editor')}
      if(ev.code==='KeyB'){
        stop()
        request('session/cancel',{sessionId:current()}).catch(error)
      }
      return
    }
    if((ev.key==='!'||ev.key==='\uFF01')&&!node.textContent&&!composer()?.draftSnapshot?.text){
      const sidebar=service('sidebarRight')
      const target=sidebar?.commandTarget(node)
      if(target){
        stop()
        sidebar.openTabFromTarget('terminal',target)
      }
      return
    }
    if(node!==source||ev.shiftKey)return
    if(ev.key==='Escape'){stop();dismiss();return}
    if(loading&&['Enter','Tab'].includes(ev.key)&&node.textContent===query){stop();pickOnLoad=true;return}
    if(!popup)return
    if(ev.key==='ArrowDown'||ev.key==='ArrowUp'){stop();highlight(index+(ev.key==='ArrowDown'?1:-1))}
    else if(ev.key==='Enter'||ev.key==='Tab'){stop();void choose(items[index])}
  },true)
})()
