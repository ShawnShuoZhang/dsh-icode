(() => {
  const tr=globalThis.__DSH_ICODE_I18N__.t
  const api=window.dshIcode
  if(!api?.isIcode)return
  const {pages,e,pre,stack,row,card,button,small,input,select,empty,form,code,p,
    jump,copyButton,action,backTo,pauseButton,draft,download,error,choice,filler,pick,field,title,primary,more,warn}=api.panel

  function tone(){
    if(!window.AudioContext)return
    const ctx=new AudioContext()
    const osc=ctx.createOscillator(),gain=ctx.createGain()
    osc.frequency.value=640
    gain.gain.setValueAtTime(.025,ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(.0001,ctx.currentTime+.16)
    osc.connect(gain).connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime+.17)
    setTimeout(()=>ctx.close().catch(()=>{}),500)
  }
  api.panel.alert=info=>{
    if(!info||typeof info!=='object')return
    const {sessionId,flow,sound,popup,suppress,type,title:noticeTitle,message,page,level}=info
    const isActionPrompt=type==='approval_required'||type==='ask_user'
    const viewingTarget=!flow&&(!sessionId||sessionId===api.current)&&!api.panel?.active?.()
    if(suppress&&document.hasFocus()&&!document.hidden&&(!isActionPrompt||viewingTarget))return
    const titleText=typeof noticeTitle==='string'?noticeTitle.trim():''
    const messageText=typeof message==='string'?message.trim():''
    const hasRichBody=Boolean(titleText||messageText)
    if(!popup&&hasRichBody){
      const isAlert=level==='warning'||level==='error'||type==='sandbox_denied'
      const notice=api.notice('',!isAlert)
      if(level)notice.dataset.level=String(level)
      const closeBtn=notice.querySelector('button')
      const content=e('span',{},
        titleText&&messageText
          ?[e('strong',{},titleText),' · ',messageText]
          :(titleText||messageText))
      if(closeBtn)notice.insertBefore(content,closeBtn)
      else notice.append(content)
      if(page&&typeof api.panel?.open==='function'){
        const openPage=button(tr('k1131'),async()=>{
          notice.remove()
          window.top?.focus?.()
          await api.panel.open(page,sessionId?{sessionId}:{})
        })
        if(closeBtn)notice.insertBefore(openPage,closeBtn)
        else notice.append(openPage)
      }
      setTimeout(()=>{if(notice.isConnected)notice.remove()},isAlert?8000:5000)
      if(sound&&navigator.userActivation?.hasBeenActive)try{tone()}catch{}
      return
    }
    const labels={approval_required:tr('k1126'),ask_user:tr('k1127'),turn_complete:tr('k1128'),turn_error:tr('k1129')}
    const richFallback=[titleText,messageText].filter(Boolean).join(' · ')
    const text=labels[type]
      ?(flow?tr('k1130'):'iCode')+' · '+labels[type]
      :(richFallback||(flow?tr('k1130'):'iCode')+' · '+(type||''))
    if(popup){
      const select=async()=>{
        window.top?.focus?.()
        if(flow)await api.panel.open('workflow',{key:flow})
        else if(page&&!isActionPrompt)await api.panel.open(page,sessionId?{sessionId}:{})
        else{
          await api.panel.choose(sessionId)
          if(isActionPrompt)await api.panel.open('requests',{sessionId})
        }
      }
      if(window.Notification?.permission==='granted'){
        try{
          const notice=new Notification(text,{tag:'icode-'+(flow||sessionId),silent:!sound})
          notice.onclick=()=>{notice.close();select().catch(error)}
          return
        }catch{ /* some WebViews do not implement Notification */ }
      }
      if(api.selected()||isActionPrompt||hasRichBody){
        const notice=api.notice(text,true)
        notice.append(button(tr('k1131'),select))
        setTimeout(()=>notice.remove(),isActionPrompt?8000:5000)
      }
    }
    // A short local alert is available after the browser permits audio.
    if(sound&&navigator.userActivation?.hasBeenActive)try{tone()}catch{}
  }
  api.panel.notificationButton=()=>{
    const action=button(tr('k1132'),async()=>{
      if(window.Notification)await Notification.requestPermission()
      setTimeout(render)
    })
    function render(){
      action.disabled=!window.Notification||Notification.permission!=='default'
      action.textContent=!window.Notification?tr('k1133'):
        Notification.permission==='granted'?tr('k1134'):
        Notification.permission==='denied'?tr('k1135'):tr('k1132')
    }
    render()
    return action
  }

  pages.migrate=async({call,show,tick,live,go,plan})=>{
    const rpc=(action,args={})=>call('icode/migration',{action,...args})
    const {root,last}=await rpc('status')
    const route=item=>stack(small(tr('k1136')+item.source),small(tr('k1137')+item.destination))
    const failed=entries=>entries?.length?more(tr('k1138')+entries.length,
      pre(entries.map(x=>x.path+tr('k0263')+x.reason).join('\n'))):null
    const summary=(label,ids)=>ids?.length?more(label+' · '+ids.length,pre(ids.join('\n'))):null
    const back=()=>go('migrate')
    const info=small(tr('k1139')+root)
    if(last?.running){
      show(card(title(tr('k1140')),route(last),p(tr('k1141')+last.total+tr('k1142'))))
      tick(async()=>{if(!(await rpc('status')).last?.running&&live())await back()},650)
      return
    }
    if(plan){
      const names=present=>plan.items.filter(i=>i.present===present).map(i=>i.name)
      const list=names(false)
      const copy=async()=>{
        if(!confirm(tr('k1143')+list.length+tr('k1144')+plan.destination))return
        await rpc('copy',{key:plan.key,confirm:true})
        if(live())await back()
      }
      return show(card(title(tr('k1145')),route(plan),summary(tr('k1146'),list),summary(tr('k1147'),names(true)),
        failed(plan.rejected),row(button(tr('k1148'),back),list.length?primary(tr('k1149')+list.length+tr('k1150'),copy):
          small(tr('k1151')))),info)
    }
    const source=input(tr('k1152'),root)
    const destination=input(tr('k1153'))
    const preview=async()=>{
      const data=await rpc('preview',{source:source.value,destination:destination.value})
      if(live())await go('migrate',{plan:data})
    }
    show(last?card(title(tr('k1154')),route(last),last.error?warn(last.error):null,
      last.copied?p(tr('k1155')+last.copied.length+tr('k1150')):null,summary(tr('k1156'),last.copied),
      summary(tr('k1157'),last.present),summary(tr('k1158'),last.active),summary(tr('k1159'),last.busy),
      failed(last.failed),row(jump('sessions',tr('k0885')),action('download',tr('k1160'),()=>
        download('icode-migration.json',JSON.stringify(last,null,2),'application/json')))):null,
      card(title(tr('k1161')),info,p(tr('k1162')),
        field(tr('k0467'),row(source,pick(source))),field(tr('k1163'),row(destination,pick(destination))),
        row(primary(tr('k1164'),preview),button(tr('k1165'),()=>{
          const value=source.value;source.value=destination.value;destination.value=value
        }),jump('settings',tr('k1166'),{args:'sessions'}))),
      small(tr('k1167')))
  }

  pages.history=async({args,call,show,live,signal})=>{
    const search=input(tr('k1168'),args)
    const list=stack(),summary=small(),pager=row()
    let offset=0,seq=0,timer,previous=[]
    const load=async(start=0,nextPrev=previous)=>{
      const id=++seq
      const data=await call('icode/history',{query:search.value,offset:start})
      if(id!==seq||!live())return
      offset=start
      previous=nextPrev
      summary.textContent=tr('k1169')+data.count+tr('k0769')
      list.replaceChildren(...(data.enabled?data.items.length?data.items.map(text=>choice(
        text.split('\n')[0].slice(0,95),text.includes('\n')?text.slice(text.indexOf('\n')+1,text.indexOf('\n')+125):'',
        ()=>draft(text),tr('k1170'))):[empty(tr('k1171'))]:
        [card(p(tr('k1172')),jump('settings'))]))
      pager.replaceChildren()
      if(offset)pager.append(action('chevron-left',tr('k0736'),()=>load(previous.at(-1)||0,previous.slice(0,-1))))
      if(data.next<data.count)pager.append(action('chevron-right',tr('k0737'),()=>load(data.next,[...previous,offset])))
    }
    search.oninput=()=>{
      seq++
      clearTimeout(timer)
      timer=setTimeout(()=>load(0,[]).catch(err=>{if(live())error(err)}),200)
    }
    signal.addEventListener('abort',()=>clearTimeout(timer),{once:true})
    show(row(search,summary),small(tr('k1173')),list,pager)
    search.focus()
    await load()
  }

  pages.diagram=async({call,show,live})=>{
    const list=await call('icode/diagram')
    const source=api.panel.area(tr('k1174'),list[0]?.source||'',6)
    const choose=select([...list.map((v,i)=>[String(i),tr('k0777')+v.turn+tr('k0747')+
      (v.role==='assistant'?tr('k0239'):tr('k0238'))+' · '+v.source.split('\n')[0].slice(0,32)]),['custom',tr('k1175')]])
    choose.setAttribute('aria-label',tr('k1176'))
    const canvas=pre('','di-diagram'),info=small(),warnings=stack()
    let size=14,stamp=0
    const zoom=d=>{size=d?Math.max(10,Math.min(30,size+d)):14;canvas.style.fontSize=size+'px'}
    const draw=async()=>{
      const seq=++stamp
      const data=await call('icode/diagram',{source:source.value})
      if(!live()||seq!==stamp)return
      canvas.textContent=data.rows
      canvas.hidden=false
      canvas.scrollTop=canvas.scrollLeft=0
      info.textContent=data.kind+' · '+data.width+' × '+data.height
      warnings.replaceChildren(...data.warnings.map(warn))
    }
    const edit=more(tr('k1177'),source,row(primary(tr('k1178'),draw),copyButton(tr('k1179'),()=>source.value),
      action('download',tr('k1180'),()=>download('diagram.mmd',source.value))))
    edit.open=canvas.hidden=!list.length
    choose.onchange=()=>{
      if(choose.value==='custom'){source.value='';edit.open=true;source.focus();return}
      source.value=list[Number(choose.value)].source
      edit.open=false
      draw().catch(error)
    }
    source.oninput=()=>{choose.value='custom';stamp++}
    show(row(choose,info,filler(),action('disable',tr('k1181'),()=>zoom(-2)),button(tr('k1182'),()=>zoom(0)),
      action('plus',tr('k1183'),()=>zoom(2))),canvas,warnings,edit,
      small(tr('k1184')),
      row(copyButton(tr('k1185'),()=>canvas.textContent),action('download',tr('k1186'),()=>download('diagram.txt',canvas.textContent))))
    if(list.length)await draw().catch(err=>{if(live())error(err)})
  }

  // The guide comes from the user's installation. Never evaluate HTML,
  // remote images, commands or links embedded in a Markdown file.
  function guideBody(text){
    const block=e('article',{class:'di-guide'})
    let lines,paragraph=[]
    const append=(node,raw)=>{
      for(const fragment of raw.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)){
        if(fragment.startsWith('**')&&fragment.endsWith('**'))node.append(e('strong',{},fragment.slice(2,-2)))
        else if(fragment.startsWith('`')&&fragment.endsWith('`'))node.append(code(fragment.slice(1,-1)))
        else node.append(fragment)
      }
      block.append(node)
    }
    const flush=()=>{
      if(paragraph.length)append(p(),paragraph.join('\n'))
      paragraph=[]
    }
    for(const line of text.split(/\r?\n/)){
      if(/^\s*```/.test(line)){
        flush()
        if(lines){block.append(pre(lines.join('\n')));lines=null}
        else lines=[]
      }else if(lines)lines.push(line)
      else if(/^#{1,6}\s+/.test(line)){flush();append(e('h3'),line.replace(/^#+\s+/,''))}
      else if(!line.trim())flush()
      else paragraph.push(line.replace(/^(\s*)[-*]\s+/,'$1• '))
    }
    flush()
    if(lines)block.append(pre(lines.join('\n')))
    return block
  }
  pages.guide=async({args,call,show,go,id,locale})=>{
    const data=await call('icode/guide',{query:args,locale})
    const back=()=>go('guide',{args,locale:data.locale})
    const langs=select(data.locales.map(lang=>[lang,lang==='zh-Hans'?tr('k0979'):lang==='en'?'English':lang]),
      data.locale,()=>go('guide',{id,args,locale:langs.value}))
    langs.setAttribute('aria-label',tr('k1187'))
    if(id){
      const item=await call('icode/guide',{id,locale:data.locale})
      return show(row(backTo(tr('k1188'),back),langs,filler(),copyButton(tr('k1189'),item.body),
        action('download',tr('k1003'),()=>download(item.path.split(/[\\/]/).pop()||'guide.md',item.body,'text/markdown'))),
        guideBody(item.body))
    }
    const query=input(tr('k1190'),args)
    show(row(langs,small(tr('k1191')+data.items.length+tr('k1192'))),
      form(tr('k0441'),query,()=>go('guide',{args:query.value,locale:data.locale})),
      data.items.length?data.items.map(item=>choice(item.title,item.path,()=>go('guide',{
        id:item.id,locale:data.locale,args}))):empty(tr('k1193')))
  }
  pages.diagnostics=async({call,show,tick,live})=>{
    const issues=api.integration?.()||[]
    const backendInfo=await call('backend/info',{}).catch(()=>({warnings:[]}))
    const backendWarnings=Array.isArray(backendInfo?.warnings)?backendInfo.warnings:[]
    const module=select([['',tr('k1194')]])
    module.setAttribute('aria-label',tr('k1195'))
    const level=select([['debug','DEBUG'],['info','INFO'],['warning','WARNING'],['error','ERROR']],'info')
    level.setAttribute('aria-label',tr('k1196'))
    const list=pre(''),search=input(tr('k1197')),counter=small()
    list.classList.add('di-logs')
    let lines=[],cursor={},paused=false,seq=0
    const draw=(forceScroll=false)=>{
      const atBottom=forceScroll||list.scrollHeight-list.clientHeight-list.scrollTop<24
      const selected=lines.filter(v=>v.toLowerCase().includes(search.value.trim().toLowerCase()))
      list.textContent=selected.join('\n')||tr('k1198')
      if(atBottom)list.scrollTop=list.scrollHeight
      counter.textContent=selected.length+tr('k0769')
    }
    const update=async(reset=false)=>{
      if(paused&&!reset)return
      const id=++seq
      const reqCursor=reset?{}:cursor
      const data=await call('icode/logs',{cursor:reqCursor,module:module.value,level:level.value})
      if(!live()||id!==seq)return
      for(const key of data.modules){
        if(![...module.options].some(o=>o.value===key))module.append(e('option',{value:key},key))
      }
      cursor=data.cursor
      if(data.lines.length||reset){
        lines=(reset?data.lines:[...lines,...data.lines]).slice(-700)
        draw(reset)
      }
    }
    module.onchange=level.onchange=()=>update(true).catch(error)
    search.oninput=()=>draw(false)
    const pause=pauseButton(value=>{paused=value})
    show(issues.length?card(title(tr('k1199')+issues.length+tr('k1200')),
        stack(...issues.map(item=>small(code(item.feature),' · ',item.message)))):null,
      backendWarnings.length?card(title(tr('k1201')+backendWarnings.length+tr('k1111')),
        stack(...backendWarnings.map(item=>warn(String(item))))):null,
      p(tr('k1202')),
      row(module,level,pause,filler(),copyButton(tr('k1203'),()=>list.textContent)),
      row(search,counter),list)
    await update(true)
    tick(()=>update(),1500)
  }
})()
