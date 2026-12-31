// iCode input features on the existing DSH per-session composer.
(() => {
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
      const label='当前模型不支持图片'
      const {options}=choice
      const models=api.panel.select(api.panel.modelOptions(options))
      models.setAttribute('aria-label','支持图片的模型')
      const dialog=e('dialog',{class:'di-panel di-image-choice','aria-label':label,
        onkeydown:ev=>ev.stopPropagation(),onclose:()=>{
          signal?.removeEventListener('abort',cancel)
          dialog.remove()
          resolve({mode:dialog.returnValue,model:models.value})
        }},
        e('h3',{},label),
        e('p',{},choice.model+' 无法读取此次提交的 '+choice.count+' 张图片。可以仅发送本机文件路径，或返回编辑。'),
        options.length?card(small('切换后，本会话的后续消息也将使用所选模型。'),
          row(models,primary('切换模型并发送图片',()=>dialog.close('vision')))):null,
        row(button('返回编辑',()=>dialog.close()),filler(),button('仅发送本机路径',()=>dialog.close('paths'))))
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
        return refused('会话正在其他 iCode 窗口使用。请完成交接后再发送。')
      }
      if(!value?.imageChoice)return response
      const selected=await imageChoice(value.imageChoice,init.signal)
      init.signal?.throwIfAborted()
      if(selected.mode==='paths')return send('paths')
      if(selected.mode==='vision'){
        await request('session/selectModel',{sessionId:req.sessionId,provider:'icode',model:selected.model})
        return send('vision')
      }
      return refused('已取消发送，请检查图片或模型。')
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
      do{marker='〔引用 '+(++i)+'〕'}while(draft.text.includes(marker))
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
        if(value.lastIndexOf(marker)!==index)throw new Error('引用标记重复 · '+marker)
        text+=value.slice(pos,index)
        result[kind].push({...it,offset:text.length})
        text+=part
        pos=index+marker.length
      }
      if(order.length!==slots.length&&!confirm('将移除 '+(slots.length-order.length)+' 条引用。确定继续？'))return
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
          listing.entries.length>80||listing.truncated?small('仅显示前 80 项'):null)
      }
      const ext=path.split('.').at(-1).toLowerCase()
      if(['png','jpg','jpeg','gif','webp'].includes(ext)){
        const files=api.workspaceFiles
        if(!files)throw new Error('请在 DSH 中启用工作区文件插件')
        const result=await files.readBytes(sessionId,{path},{},signal)
        if(!result.ok)throw new Error(result.error.message)
        signal.throwIfAborted()
        const blob=new Blob([result.value.data],{type:'image/'+(ext==='jpg'?'jpeg':ext)})
        const url=URL.createObjectURL(blob)
        signal.addEventListener('abort',()=>URL.revokeObjectURL(url),{once:true})
        return stack(small(path),e('img',{class:'di-reference-image',src:url,alt:it.label}))
      }
      const file=await request('workspaceFiles/read',{...args,range:{limit:160}})
      return stack(small(path),pre(file.text.slice(0,32768)),
        !file.eof||file.text.length>32768?small('仅显示文件开头'):null)
    }
    if(it.appearance==='session'||/dsh-(session|plugin):/.test(it.ref)){
      // The byte cap is shared by all session mentions in one submission.
      const mention=slots.filter(s=>s.kind==='references'&&/dsh-(session|plugin):/.test(s.it.ref))
        .map(s=>s.it.ref).join(' ')
      const refs=await request('session/referencePreview',{sessionId,mention})
      return stack(p('以下内容按当前草稿中的会话和插件引用汇总，发送时将重新读取。'),
        refs.map(r=>r.messages?card(row(code(r.label),r.truncated?small('已截取最近内容'):null),
          r.messages.map(m=>stack(small(m.role==='user'?'用户':'助手'),pre(m.text)))):pre(r)),
        !refs.length?small('没有可用的引用内容。'):null)
    }
    return pre(slot.text)
  }
  pages.editor=async({show,sessionId,live,signal,call})=>{
    const target=composer(sessionId)
    const draft=target?.draftSnapshot
    if(!draft)throw new Error('此会话还没有可编辑的输入框。')
    const {value,slots,assemble}=editable(draft)
    const text=area('编辑聊天草稿',value,16)
    const count=small()
    const update=()=>{count.textContent=Array.from(text.value).length+' 字符 · '+text.value.split('\n').length+' 行'}
    update()
    text.oninput=update
    const file=e('input',{type:'file',hidden:true,'aria-label':'选择任务文件'})
    const choose=action('upload','导入任务文件',()=>file.click(),{showLabel:true,help:'选取不超过 1 MiB 的文本，在光标处插入正文'})
    file.onchange=async()=>{
      const item=file.files[0]
      if(!item||!live())return
      file.value=''
      const before=text.value,at=text.selectionStart
      choose.disabled=true
      try{
        if(item.size>1024*1024)throw new Error('任务文件超过 1 MiB。')
        const data=await new Promise((resolve,reject)=>{
          const reader=new FileReader()
          reader.onload=()=>resolve(reader.result.split(',')[1])
          reader.onerror=()=>reject(reader.error)
          reader.readAsDataURL(item)
        })
        if(!live())return
        const task=await request('icode/taskText',{data})
        if(!live())return
        if(text.value!==before)throw new Error('草稿已变化，请重新选择插入位置。')
        if(slots.some(({marker})=>{
          const i=before.indexOf(marker)
          return task.text.includes(marker)||(i>=0&&i<at&&at<i+marker.length)
        }))
          throw new Error('任务文本或插入位置与引用标记冲突。')
        text.setRangeText(task.text,at,at,'end')
        update()
        text.focus()
        notify('已插入 '+item.name+' · '+task.encoding+'，请核对后再发送。')
      }catch(err){if(live())error(err)}finally{choose.disabled=false}
    }
    const save=primary('更新草稿',()=>{
      if(!live()||current()!==sessionId||composer()!==target||target.draftSnapshot!==draft)
        throw new Error('会话或草稿已变化，无法直接覆盖。请先复制编辑内容。')
      const result=assemble(text.value)
      if(!result)return
      if(target.requestDraftInitialization({prompt:result,whenDraftExists:'replace'})!=='applied')
        throw new Error('当前输入框繁忙，请稍后重试。')
      close()
      target.focus()
    })
    const keymap=await api.panel.editorKeys({text,slots,save,update,call,signal,live})
    if(!live())return
    const find=input('查找草稿内容')
    const next=()=>{
      if(!find.value)return
      const index=text.value.indexOf(find.value,text.selectionEnd)
      const start=index<0?text.value.indexOf(find.value):index
      if(start<0)return notify('未找到匹配内容')
      text.focus()
      text.setSelectionRange(start,start+find.value.length)
    }
    find.onkeydown=ev=>{if(ev.key==='Enter'&&!ev.isComposing){ev.preventDefault();next()}}
    show(row(find,action('chevron-down','下一处',next),filler(),count),keymap,text,
      row(save,button('取消',close),choose,file,copyButton('复制文本',()=>text.value),
        small('Ctrl + S 保存到输入框，不会发送')),
      slots.length?card(small('保留标记可以移动引用。删除标记会移除对应引用。'),
        slots.map(s=>{
          const preview=stack()
          const toggle=api.panel.more([code(s.marker),'　',s.it.label||s.it.text?.slice(0,90)||s.text,' · 预览'],preview)
          toggle.ontoggle=async()=>{
            if(!toggle.open||preview.childElementCount)return
            preview.append(small('读取中…'))
            try{
              const result=await previewReference(s,slots,sessionId,signal)
              if(live())preview.replaceChildren(result)
            }catch(err){if(live())preview.replaceChildren(small(err.message))}
          }
          return toggle
        })):null)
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
    const agent=/^[#＃]/.test(raw)
    dismiss()
    try{
      if(agent)await request('session/agent',{sessionId:id,agent:item.id})
      else await request('session/selectModel',{sessionId:id,provider:'icode',model:item.id})
      const target=current()===id&&composer(id)
      if(target&&target.draftSnapshot===draft){
        target.requestDraftInitialization({prompt:'',whenDraftExists:'replace'})
        target.focus()
      }
      notify((agent?'Agent':'模型')+' · '+item.name)
    }catch(err){error(err)}
  }
  async function update(node){
    if(!api.selected())return dismiss()
    const raw=node.textContent||''
    if(query===raw&&node===source)return
    if(!/^[#＃$＄][^\s#$＃＄]{0,90}$/.test(raw)||node!==document.activeElement)return dismiss()
    const agent=/^[#＃]/.test(raw),id=current()
    if(!id)return dismiss()
    const cached=source===node&&owner===id&&query?.[0]===raw[0]?catalog:null
    dismiss()
    const stamp=epoch
    source=node;query=raw;owner=id
    const term=raw.slice(1).toLowerCase()
    loading=true
    catalog=cached||request('icode/picker',{sessionId:id,agents:agent})
    const {items:rows,current:now}=await catalog
    if(stamp!==epoch)return
    loading=false
    if(node!==document.activeElement||node.textContent!==raw||current()!==id)return dismiss()
    const rank=v=>v.id.toLowerCase()===term?0:v.id.toLowerCase().startsWith(term)?1:2
    items=rows.filter(v=>(v.name+' '+v.id+' '+(v.description||'')).toLowerCase().includes(term))
      .sort((a,b)=>rank(a)-rank(b))
    if(!items.length)return dismiss()
    if(pickOnLoad)return choose(items[0])
    popup=e('div',{class:'di-quick',role:'listbox','aria-label':agent?'切换 Agent':'切换模型',
      onmousedown:ev=>ev.preventDefault()},small((agent?'Agent':'模型')+'　↑ ↓ 选择　Enter 应用　Esc 取消'),
      items.map(v=>e('button',{role:'option',type:'button',onclick:()=>choose(v)},
        row(e('b',{},v.name),filler(),v.id===now?small('当前'):small(v.id!==v.name?v.id:'')),
        v.description&&v.description!==v.name?small(v.description):null)))
    document.body.append(popup)
    position()
    highlight(0)
  }
  const field=ev=>ev.target?.closest?.('[data-composer-input]')
  const refresh=ev=>{
    const node=field(ev)
    if(node&&!ev.isComposing)queueMicrotask(()=>update(node).catch(err=>{dismiss();error(err)}))
  }
  for(const name of ['input','keyup','compositionend'])window.addEventListener(name,ev=>{
    if(name!=='keyup'||!['Escape','Enter','Tab'].includes(ev.key))refresh(ev)
  },true)
  window.addEventListener('focusout',ev=>{if(source===ev.target)dismiss()},true)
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
    if((ev.key==='!'||ev.key==='！')&&!node.textContent&&!composer()?.draftSnapshot.text){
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
