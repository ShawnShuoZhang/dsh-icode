// iCode preferences use the DSH settings layout. The backend provides the
// setting definitions and localized labels, including values added by iCode.
(() => {
  const tr=globalThis.__DSH_ICODE_I18N__.t
  const api=window.dshIcode
  if(!api?.isIcode)return
  const {pages,e,small,row,stack,code,input,select,control,check,button,primary,empty,
    pick,warn,notify,error,service,icon,print}=api.panel
  const getTabs=()=>[
    ['general',tr('k1054'),['app','ui','log','otel','workspace','history'],'settings'],
    ['models',tr('k1055'),['agent','model','llm','context'],'agent-preset'],
    ['safety',tr('k1056'),['approval','sandbox','workdir'],'shield'],
    ['sessions',tr('k1057'),['storage','session','rollback','mutations','trajectory'],'queue'],
    ['tools',tr('k0390'),['tools'],'cordis-plugin'],
    ['notifications',tr('k1058'),['notifications'],'mail-unread'],
  ]
  const getGroupNames=()=>({
    ui:tr('k0976'),app:tr('k0975'),workspace:tr('k0624'),history:tr('k1059'),log:tr('k0120'),otel:tr('k1060'),
    model:tr('k0860'),agent:tr('k1061'),context:tr('k0743'),llm:tr('k1062'),
    approval:tr('k0631'),workdir:tr('k0862'),sandbox:tr('k0632'),session:tr('k1063'),trajectory:tr('k0630'),
    storage:tr('k1064'),rollback:tr('k0628'),mutations:tr('k0627'),tools:tr('k1065'),notifications:tr('k1066'),
    'notifications.events':tr('k1067'),'notifications.delivery':tr('k1068'),'tools.web_search':tr('k0349'),
    'tools.web_fetch':tr('k1069'),'tools.web_egress':tr('k1070'),'tools.ask_user':tr('k0020'),'sandbox.files':tr('k1071'),
  })
  const getSource=()=>({DEFAULT:tr('k0443'),USER:tr('k1072'),WORKDIR:tr('k0862'),ENV:tr('k1073'),CLI:tr('k1074'),SESSION:tr('k1057')})
  const getApplies=()=>({LIVE:tr('k1075'),RELOAD:tr('k1076'),RESTART:tr('k1077')})
  const getLabels=()=>({'approval.baseline_learning_interval_replies':tr('k1078'),'model.role.buddy':tr('k1079')})
  const getChoices=()=>({system:tr('k0966'),'zh-Hans':tr('k0979'),en:'English',standard:tr('k0473'),manual:tr('k0798'),auto:tr('k1080'),
    bypass:tr('k0357'),off:tr('k0077'),on:tr('k1081'),local:tr('k1082'),remote:tr('k1083'),refuse:tr('k1084'),warn:tr('k1085'),
    guarded:tr('k1086'),host:tr('k1087'),offline:tr('k1088')})
  function group(title,nodes){
    return e('section',{class:'di-pref-group'},e('h4',{},title),e('div',{class:'di-pref-list'},nodes))
  }
  async function saveSettingsWithCleanup(call,payload){
    const submit=cleanup=>call('config/saveSettings',{...payload,confirm:true,cleanup})
    const result=await submit()
    if(!result?.cleanup)return true
    if(!confirm(tr('k1121')+print(result.cleanup)))return false
    const checked=await submit(result.cleanup)
    if(checked?.cleanup)throw new Error(tr('k1122'))
    return true
  }
  function webPreferences(onLocaleChanged){
    const theme=service('theme'),locale=service('locale')
    if(!theme||!locale)return null
    const snapshot=locale.getSnapshot()
    const languages=snapshot.available||snapshot.locales||[{id:'zh',label:tr('k0979')},{id:'en',label:'English'}]
    let activeLang=snapshot.active
    const language=select(languages.map(o=>[o.id||o,o.label||o.name||o]),activeLang,async()=>{
      const next=language.value
      language.disabled=true
      try{
        await api.panel.applyLanguage(next)
        activeLang=next
        notify(tr('k0980'))
        await onLocaleChanged?.()
      }catch(err){
        language.value=activeLang
        error(err)
      }finally{language.disabled=false}
    })
    language.setAttribute('aria-label',tr('k1089'))
    const items=[['light',tr('k0967'),'light'],['dark',tr('k0968'),'dark'],['system',tr('k0966'),'followsystem']]
    const buttons=items.map(([id,label,glyph])=>{
      const item=button([icon(glyph),label],async()=>{
        await theme.setTheme(id)
        syncAppearance()
      })
      item.dataset.mode=id
      return item
    })
    const syncAppearance=()=>{
      const pref=theme.getTheme().preference
      for(const item of buttons)item.setAttribute('aria-pressed',String(pref===item.dataset.mode))
    }
    syncAppearance()
    const modes=e('div',{class:'di-appearance'},buttons)
    const size=select(Array.from({length:13},(_,i)=>[i+10,i+10+' px']),theme.getTheme().fontSizes?.text||14,async()=>{
      try{await theme.setFontSize('text',Number(size.value))}
      catch(err){error(err)}
    })
    size.setAttribute('aria-label',tr('k1090'))
    return group(tr('k1091'),[
      e('label',{class:'di-pref-row'},tr('k0637'),language),
      e('div',{class:'di-pref-row di-pref-wide'},tr('k1092'),modes),
      e('label',{class:'di-pref-row'},stack(tr('k1093'),small(tr('k1094'))),size),
    ])
  }
  function buildFieldOptions(s,data,choices,models,defaultName,sessionName){
    let options=s.choices?.map(k=>[k,k?choices[k]||k:tr('k0443')])
    if(s.key==='agent.default_profile')options=[['',tr('k0443')],...data.agents.map(k=>[k,k])]
    const model=/^model\.(profile\.active$|role\.)/.test(s.key)
    if(model){
      const active=s.key==='model.profile.active'
      const fallback=active?defaultName:sessionName
      options=[['',fallback?(active?tr('k1097'):tr('k1098'))+fallback:tr('k0443')],...models]
    }
    if(options&&s.value!=null&&!options.some(([key])=>key===s.value))options.unshift([s.value,s.value||tr('k0443')])
    return {options,model}
  }
  function buildSettingRow(s,{data,tabs,groupNames,source,applies,labels,choices,models,defaultName,sessionName,go,onChange}){
    const label=labels[s.key]||s.label
    const {options,model}=buildFieldOptions(s,data,choices,models,defaultName,sessionName)
    const editor=control(label,s.value,{list:options,marker:data.marker,secret:s.private,
      optional:s.kind==='OPTIONAL_INT',number:['FLOAT','INT','OPTIONAL_INT'].includes(s.kind)})
    const reset=check(tr('k1099'))
    reset.box.onchange=()=>{
      const off=reset.box.checked
      editor.element.disabled=off||!!editor.forget?.checked
      if(editor.forget)editor.forget.disabled=off
      onChange()
    }
    const changed=()=>{
      if(reset.box.checked)return true
      try{return editor.read()!==s.value}catch{return true}
    }
    const setting=editor.node
    setting.classList.add('di-pref-row')
    if(model){
      setting.classList.add('di-pref-model')
      const update=()=>{
        const el=editor.element
        el.title=[el.selectedOptions[0]?.textContent,el.value&&tr('k1100')+el.value].filter(Boolean).join('\n')
      }
      editor.element.addEventListener('change',update)
      update()
    }
    if(s.kind==='BOOL')setting.append(editor.element)
    const details=e('details',{class:'di-pref-info'},
      e('summary',{title:tr('k1101'),'aria-label':label+tr('k1102')},icon('info',14)||'⋯'),
      stack(code(s.key),small((source[s.source]||s.source)+' · '+(applies[s.apply]||s.apply)),
        small(tr('k1103')+print(s.default)),small(tr('k1104')+s.workdir),reset.node))
    // The setting stays a real checkbox, input or select. Metadata and
    // reset live in its disclosure so identifiers do not replace labels.
    const view=e('div',{class:'di-card di-setting','data-setting':s.key},
      setting,
      s.key==='ui.theme'?row(button(tr('k1105'),()=>go('palette'))):null,
      s.kind==='PATH'?row(pick(editor.element)):null,
      s.key==='notifications.delivery.desktop'?row(api.panel.notificationButton(),small(tr('k1106'))):null,
      s.key==='approval.allow_git_writes'?small(tr('k1107')):null,
      s.key==='approval.default_mode'?small(tr('k1108')):null,
      s.risk==='DANGEROUS'?small(tr('k1109')):null,details)
    const subGroup=s.key.split('.').slice(0,2).join('.')
    const category=tabs.find(t=>t[2].includes(s.group))?.[0]||'general'
    view.addEventListener('input',onChange)
    return {s,editor,reset,changed,view,category,group:Object.hasOwn(groupNames,subGroup)?subGroup:s.group,
      search:[s.key,label,s.searchLabel,s.group,groupNames[s.group],model?editor.element.title:''].join(' ').toLowerCase()}
  }
  function collectDirtyChanges(rows){
    const updates={},remove=[]
    for(const item of rows.filter(f=>f.changed())){
      if(item.reset.box.checked)remove.push(item.s.key)
      else updates[item.s.key]=item.editor.read()
    }
    const keys=[...Object.keys(updates),...remove]
    const dangerous=updates['approval.allow_git_writes']===true
      ||['auto','bypass'].includes(updates['approval.default_mode'])
      ||rows.some(({s})=>s.risk==='DANGEROUS'&&Object.hasOwn(updates,s.key)&&updates[s.key]!==s.default&&updates[s.key]!==false)
    return {updates,remove,keys,dangerous}
  }
  function createSettingsRenderer({data,rows,tabs,groupNames,query,navigation,list,getTab,go,reloadRevision,count}){
    return ()=>{
      const tab=getTab()
      const term=query.value.trim().toLowerCase()
      const groups=new Map()
      for(const item of rows){
        if(term?!item.search.includes(term):item.category!==tab)continue
        if(!groups.has(item.group))groups.set(item.group,[])
        groups.get(item.group).push(item.view)
      }
      for(const item of navigation.children){
        if(item.dataset.tab===tab&&!term)item.setAttribute('aria-current','page')
        else item.removeAttribute('aria-current')
      }
      const heading=term?tr('k1112'):tabs.find(t=>t[0]===tab)[1]
      const nodes=[e('h3',{},heading)]
      if(!data.models.length&&!term&&(tab==='general'||tab==='models'))nodes.push(
        row(warn(tr('k1113')),primary(tr('k1114'),()=>go('models',{edit:''}))))
      if(tab==='general'&&!term)nodes.push(webPreferences(reloadRevision))
      if(!groups.size)nodes.push(empty(tr('k1115')))
      for(const [key,items] of groups)nodes.push(group(groupNames[key]||key,items))
      if(!term)nodes.push(small(tr('k1116')),
        e('small',{title:data.path},tr('k1117')+rows.length+tr('k1111')))
      list.replaceChildren(...nodes.filter(Boolean))
      list.scrollTop=0
      count()
    }
  }
  pages.settings=async({args,show,call,go,filter,actions,onDirty,live,frame,signal,scrollTop=0})=>{
    const data=await call('config/settings')
    if(!live())return
    const tabs=getTabs(),groupNames=getGroupNames(),source=getSource(),applies=getApplies(),labels=getLabels(),choices=getChoices()
    const query=input(tr('k1095'),filter||'','search')
    const summary=small(),list=e('div',{class:'di-pref-scroll'})
    const navigation=e('nav',{'aria-label':tr('k1096'),class:'di-setting-tabs'})
    let tab=tabs.some(t=>t[0]===args)?args:'general'
    const models=api.panel.modelOptions(data.models)
    const defaultName=models.find(([id])=>id===data.defaultModel)?.[1]
    const sessionName=models.find(([id])=>id===data.sessionModel)?.[1]
    const count=()=>{
      const n=rows.filter(item=>item.changed()).length
      summary.textContent=n?tr('k1110')+n+tr('k1111'):''
      summary.hidden=!n
      submit.disabled=!n
      submit.classList.toggle('di-primary',!!n)
    }
    const rowCtx={data,tabs,groupNames,source,applies,labels,choices,models,defaultName,sessionName,go,onChange:count}
    const rows=data.fields.map(s=>buildSettingRow(s,rowCtx))
    onDirty(()=>rows.some(item=>item.changed()))
    const reloadRevision=async()=>{
      if(!live())return
      const fresh=await call('config/settings')
      if(live()&&fresh?.revision)data.revision=fresh.revision
    }
    const save=async()=>{
      const {updates,remove,keys,dangerous}=collectDirtyChanges(rows)
      if(!keys.length)return notify(tr('k1118'))
      if(dangerous&&!confirm(tr('k1119')))return
      if(!confirm(tr('k1120')+keys.join('\n')))return
      const saved=await saveSettingsWithCleanup(call,{updates,remove,revision:data.revision})
      if(!saved||!live())return
      onDirty(null)
      await go('settings',{args:tab,filter:query.value,scrollTop:list.scrollTop})
      notify(tr('k1123'))
    }
    const submit=button(tr('k1124'),save)
    const draw=createSettingsRenderer({data,rows,tabs,groupNames,query,navigation,list,getTab:()=>tab,go,reloadRevision,count})
    for(const [key,label,,glyph] of tabs){
      const item=button([icon(glyph),label],()=>{
        tab=key
        query.value=''
        draw()
        item.scrollIntoView({block:'nearest',inline:'nearest'})
      })
      item.dataset.tab=key
      navigation.append(item)
    }
    query.oninput=draw
    summary.setAttribute('aria-live','polite')
    actions.append(query,summary,submit)
    draw()
    show(navigation,list)
    list.scrollTop=scrollTop
    const active=navigation.querySelector('[aria-current]')
    if(active){
      active.focus({preventScroll:true})
      active.scrollIntoView({block:'nearest',inline:'nearest'})
    }
    frame.addEventListener('keydown',ev=>{
      if((ev.ctrlKey||ev.metaKey)&&ev.code==='KeyF'){
        ev.preventDefault()
        query.select()
      }
    },{signal})
  }
})()
