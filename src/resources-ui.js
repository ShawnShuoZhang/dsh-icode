(() => {
  const tr=globalThis.__DSH_ICODE_I18N__.t
  const api=window.dshIcode
  if(!api?.isIcode)return
  const {pages,titles,p,small,row,stack,card,title,pre,more,field,input,area,select,button,action,backTo,primary,danger,
    jump,notify,code,name,filler,empty,warn,download,close,handle,jsonValue,print,lazyMap}=api.panel
  const scopeEntries=()=>[['global',tr('k0238')],['workdir',tr('k0983')]]
  const scopes=lazyMap({global:()=>tr('k0238'),workdir:()=>tr('k0983')})
  const defaultTemplate=kind=>kind==='skills'?tr('k0984'):tr('k0985')
  const randomId=()=>typeof globalThis.crypto?.randomUUID==='function'
    ?globalThis.crypto.randomUUID()
    :'id-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,10)
  const reloadResources=async({call,go},target)=>{
    await call('backend/refresh',{})
    await go(target)
  }
  const edit=async(kind,ctx,record)=>{
    const {show,go,call}=ctx
    const key=record?.name,scope=record?.scope
    const back=()=>go(kind)
    const backButton=()=>backTo(titles[kind],back)
    const which=select(scopeEntries(),scope||'global')
    const editor=key||kind==='hooks'?await call('resource/editor',{kind,scope,name:key}):{revision:'new'}
    const label=input(kind==='skills'?tr('k0373'):tr('k0986'),key||'')
    label.disabled=which.disabled=!!key||kind==='hooks'
    const hooks=kind==='hooks',skill=kind==='skills'
    const text=area(hooks?tr('k0987'):tr('k0988'),hooks?print(editor.data):editor.data||defaultTemplate(kind),17)
    if(!key&&skill){
      let previous='sample-skill'
      label.oninput=()=>{
        if(!label.value||!/^[a-z0-9-]+$/.test(label.value))return
        text.value=text.value.replace('name: '+previous+'\n','name: '+label.value+'\n')
        previous=label.value
      }
    }
    const submit=async actionKind=>{
      const resourceName=label.value.trim()
      const data=actionKind!=='save'?null:hooks?jsonValue(text.value,'Hooks'):text.value
      const message=actionKind==='delete'?tr('k0989'):hooks?
        tr('k0990'):
        tr('k0991')+scopes[which.value]+titles[kind]+tr('k0992')
      if(!confirm(message+'\n'+(editor.path||resourceName)))return
      await call('resource/'+actionKind,{kind,name:resourceName,scope:which.value,revision:editor.revision,data,confirm:true})
      await back()
      notify(tr('k0993'))
    }
    const event=hooks?select(record.events,'user_prompt_submit'):null
    const add=()=>{
      const data=jsonValue(text.value,'Hooks',{})
      if(!data||typeof data!=='object'||Array.isArray(data))throw new Error('Hooks'+tr('k0289'))
      if(!Array.isArray(data.hooks))data.hooks=[]
      const used=new Set(data.hooks.map(h=>h?.id))
      let n=data.hooks.length+1
      while(used.has('hook-'+n))n++
      data.hooks.push({id:'hook-'+n,event:event.value,enabled:false,
        run:{type:'command',argv:['node','--version']}})
      text.value=print(data)
      text.focus()
      text.scrollTop=text.scrollHeight
    }
    show(row(backButton(),filler(),primary(tr('k0994'),()=>submit('save'))),
      row(hooks?null:field(tr('k0995'),label),field(tr('k0996'),which)),editor.path?small(editor.path):null,
      hooks?[warn(tr('k0997')),
        row(event,button(tr('k0998'),add)),small(tr('k0999')+editor.marker+tr('k1000'))]:
        skill?small(tr('k1001')):
        small(tr('k1002')),
      text,row(primary(tr('k0140'),()=>submit('save')),
        action('download',tr('k1003'),()=>download(hooks?'hooks.json':skill?'SKILL.md':(label.value||'shortcut')+'.md',text.value)),
        editor.revision==='new'?null:danger(tr('k1004'),()=>submit('delete'))))
  }

  // Details use the same destination as the list that opened them.
  async function hookDetails({name:pageName,runId,session,show,go}){
    const detail=await session('hookLog',{runId})
    return show(row(backTo(tr('k1005'),()=>go(pageName)),title(detail.record.hook_id),code(detail.record.hook_event)),
      pre(detail.record),detail.applied&&more(tr('k1006'),pre(detail.applied)),
      detail.io&&more(tr('k1007'),pre(detail.io)),more(tr('k1008'),pre(detail)))
  }
  pages.hookLog=async ctx=>{
    if(ctx.runId)return hookDetails(ctx)
    const {session,show,go,tick,live}=ctx
    const states={running:tr('k0762'),queued:tr('k0761'),killed:tr('k1009'),pending:tr('k0002'),in_progress:tr('k0757'),
      failed:tr('k0841'),success:tr('k1010'),done:tr('k0581'),exited:tr('k1011')}
    const list=stack(),query=input(tr('k1012'),'','search')
    let last,data,seq=0,missing=false
    const toggle=async showFinished=>{await session('filterFinished',{area:'hooks',show:showFinished});await update()}
    const hide=button(tr('k0767'),()=>toggle(false)),restore=button('',()=>toggle(true))
    const draw=()=>{
      const filter=query.value.trim().toLowerCase()
      const matches=r=>[r.hook_id,r.hook_event,r.outcome,r.state].join(' ').toLowerCase().includes(filter)
      const logged=new Set(data.records.map(r=>r.run_id).filter(Boolean))
      const rows=[
        ...data.running.filter(r=>!logged.has(r.run_id)&&matches(r)).map(r=>row(name(r.hook_id),small(r.queued?tr('k0761'):tr('k0762')))),
        ...data.records.filter(matches).map(r=>row(small('#'+r.number),
          button(r.hook_id||r.hook_event,()=>go('hookLog',{runId:r.run_id})),code(r.hook_event),
          filler(),small(states[r.outcome||r.state]||r.outcome||r.state))),
      ]
      if(!rows.length)rows.push(empty(filter?tr('k1013'):tr('k1014')))
      if(data.dropped)rows.push(small(tr('k1015')+data.dropped+tr('k1016')))
      list.replaceChildren(...rows)
    }
    const update=async()=>{
      if(missing)return
      const id=++seq
      const next=await session('sidebar',{tab:'hooks',full:true})
      if(!live()||id!==seq)return
      if(next.missing){missing=true;return show(empty(tr('k0730')))}
      const key=JSON.stringify(next)
      if(last===key)return
      last=key
      data=next
      hide.hidden=!next.records.some(r=>r.state==='ended')
      restore.hidden=!next.hidden
      restore.textContent=tr('k0768')+next.hidden+tr('k0769')
      draw()
    }
    await update()
    if(!data||missing)return
    query.oninput=draw
    show(row(query,hide,restore,button(tr('k1017'),()=>go('hooks'))),list)
    tick(()=>!missing&&update(),1200)
  }
  pages.hooks=async ctx=>{
    if(ctx.edit)return edit('hooks',ctx,ctx.edit)
    const {call,session,show,go}=ctx
    if(ctx.runId)return hookDetails(ctx)
    const [data,history]=await Promise.all([
      call('resource/list',{kind:'hooks'}),
      session('hookLog').catch(()=>({records:[],dropped:0})),
    ])
    const edits=scopeEntries().map(([scope,label])=>{
      const file=data.files.find(f=>f.scope===scope)
      return card(row(name(label+' Hooks'),code(file?.loaded?tr('k1018'):file?tr('k1019'):tr('k1020')),filler(),
        button(file?tr('k0447'):tr('k0434'),()=>go('hooks',{edit:{scope,events:data.events}}))),
        small(file?.path||data.roots[scope]),file?.items.map(i=>row(code(i.event),name(i.name),
          small(i.type,i.enabled?tr('k1021'):tr('k1022')),small(i.description))),
        file?.shadowed.length?more(tr('k1023'),pre(file.shadowed)):null)
    })
    show(row(button(tr('k0453'),()=>reloadResources(ctx,'hooks')),jump('tasks',tr('k1024')),
      jump('settings',tr('k1025'),{filter:'workdir.hooks_enabled'})),
      data.eligible?null:small(tr('k1026')),edits,
      title(tr('k1027')),history.records.length?stack(history.records.map(r=>row(
        small('#'+r.number),button(r.hook_id,()=>go('hooks',{runId:r.run_id})),code(r.hook_event),
        small(r.outcome||r.state),r.effect&&code(r.effect),small(r.confirmation||'')))):
        small(tr('k1028')),history.dropped?small(tr('k1029')+history.dropped+tr('k1030')):null,
      title(tr('k1031')),data.diagnostics.length?data.diagnostics.map(d=>warn(
        [d.file,d.line,d.hook_id,d.code,d.message].filter(Boolean).join(' · '))):small(tr('k1032')),
      data.executions.length?more(tr('k1033'),pre(data.executions)):null)
  }

  function showShortcutPreview({show,go,call,args,preview,digest,parameters,commands,attachments,fields}){
    const values=input(tr('k1034'),parameters??'')
    const shell=commands?.length
    const send=async()=>{
      const line='/'+args+(values.value.trim()?' '+values.value.trim():'')
      const answer=await call('commands/execute',{line,attachments,
        approved:!fields&&shell&&values.value===(parameters??'')?digest:undefined})
      if(answer.result.kind==='error')throw new Error(answer.result.text)
      if(!answer.result.ui?.panel)close()
      await handle(answer.result)
    }
    show(row(backTo(tr('k0633'),()=>go('shortcuts')),name('/'+args)),field(tr('k1035'),values),
      fields?warn(tr('k1036')):null,pre(preview),
      shell?[warn(tr('k1037')),pre(commands.join('\n'))]:null,
      row(primary(!fields&&shell?tr('k1038'):tr('k1039'),send),button(tr('k0259'),close)))
  }

  function renderResourceCard(kind,ctx,item){
    const {go,call}=ctx
    const skill=kind==='skills'
    const params=area(skill?tr('k1041'):tr('k1035'),'',2)
    const submit=async()=>{
      const line='/'+item.name+(params.value.trim()?' '+params.value:'')
      if(skill){
        await ctx.session('prompt',{requestId:randomId(),mode:'queue',content:[{type:'text',text:line}]})
        close()
      }else{
        const answer=await call('commands/execute',{line})
        if(answer.result.kind==='error')throw new Error(answer.result.text)
        if(!answer.result.ui?.panel)close()
        await handle(answer.result)
      }
    }
    return card(row(name('/'+item.name),filler(),code(scopes[item.scope]||tr('k1042')),
      item.scope?action('edit',tr('k0447'),()=>go(kind,{edit:item})):null),
      p(item.description),small(item.path),
      skill?small([item.resources!=null?item.resources+tr('k1043'):'',item.scripts!=null?item.scripts+tr('k1044'):''].filter(Boolean).join(' · ')):
        small([item.agent,item.model].filter(Boolean).join(' · ')),
      item.reserved?warn(tr('k1045')):more(tr('k0446'),stack(params,row(primary(tr('k1046'),submit)))))
  }

  function page(kind){
    const skill=kind==='skills'
    return async ctx=>{
      const {show,go,call,args,preview}=ctx
      if(ctx.edit)return edit(kind,ctx,ctx.edit)
      if(!skill&&preview&&args)return showShortcutPreview(ctx)
      const data=await call('resource/list',{kind})
      const search=input(tr('k1040')+titles[kind],args)
      const results=stack()
      const draw=()=>{
        const term=search.value.trim().replace(/^\//,'').toLowerCase()
        const matching=data.entries.filter(r=>print(r).toLowerCase().includes(term))
        results.replaceChildren(...matching.map(item=>renderResourceCard(kind,ctx,item)))
        if(!matching.length)results.append(empty(tr('k1047')+titles[kind]+tr('k1048')))
      }
      search.oninput=draw
      draw()
      show(row(search,primary(tr('k0434')+titles[kind],()=>go(kind,{edit:{}}))),
        row(button(tr('k0453'),()=>reloadResources(ctx,kind)),
          skill?jump('agents',tr('k1049'),{edit:data.agent,section:'skills'}):null,
          skill?jump('settings',tr('k1050'),{filter:'workdir.skills_enabled'}):null),
        skill&&!data.enabled?small(tr('k1051')):null,results,
        more(tr('k1052'),pre(data.roots)),data.issues.length?more(tr('k1053'),pre(data.issues)):null)
    }
  }
  pages.skills=page('skills')
  pages.shortcuts=page('shortcuts')
})()
