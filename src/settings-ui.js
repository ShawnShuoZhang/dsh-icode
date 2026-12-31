// iCode preferences use the DSH settings layout. The backend provides the
// setting definitions and localized labels, including values added by iCode.
(() => {
  const api=window.dshIcode
  if(!api?.isIcode)return
  const {pages,e,small,row,stack,code,input,select,control,check,button,primary,empty,
    pick,warn,notify,service,icon}=api.panel
  const tabs=[
    ['general','通用设置',['app','ui','log','otel','workspace','history'],'settings'],
    ['models','模型与智能体',['agent','model','llm','context'],'agent-preset'],
    ['safety','安全',['approval','sandbox','workdir'],'shield'],
    ['sessions','会话',['storage','session','rollback','mutations','trajectory'],'queue'],
    ['tools','工具',['tools'],'cordis-plugin'],
    ['notifications','通知',['notifications'],'mail-unread'],
  ]
  const groupNames={
    ui:'iCode 终端',app:'应用',workspace:'工作区',history:'历史记录',log:'日志',otel:'遥测',
    model:'模型配置',agent:'智能体',context:'上下文',llm:'模型请求',
    approval:'审批',workdir:'工作目录',sandbox:'沙箱',session:'会话偏好',trajectory:'执行轨迹',
    storage:'存储',rollback:'回滚',mutations:'文件变更',tools:'工具偏好',notifications:'通知偏好',
    'notifications.events':'通知事件','notifications.delivery':'通知方式','tools.web_search':'网络搜索',
    'tools.web_fetch':'网页读取','tools.web_egress':'网络代理','tools.ask_user':'提问','sandbox.files':'文件访问',
  }
  const source={DEFAULT:'默认',USER:'用户配置',WORKDIR:'工作目录',ENV:'环境变量',CLI:'启动参数',SESSION:'会话'}
  const applies={LIVE:'即时生效',RELOAD:'重新加载生效',RESTART:'重启生效'}
  const labels={'approval.baseline_learning_interval_replies':'审批基线学习间隔（回复数）','model.role.buddy':'伙伴模型'}
  const choices={system:'跟随系统','zh-Hans':'中文',en:'English',standard:'标准',manual:'手动审批',auto:'自动',
    bypass:'跳过审批',off:'关闭',on:'开启',local:'本地',remote:'远程',refuse:'拒绝',warn:'警告',
    guarded:'受限',host:'主机',offline:'离线'}
  const print=value=>JSON.stringify(value,null,2)
  const ask=text=>{if(!confirm(text))throw new Error('已取消')}
  function group(title,nodes){
    return e('section',{class:'di-pref-group'},e('h4',{},title),e('div',{class:'di-pref-list'},nodes))
  }
  function webPreferences(){
    const theme=service('theme'),locale=service('locale')
    if(!theme||!locale)return null
    const snapshot=locale.getSnapshot()
    const languages=snapshot.available||snapshot.locales||[{id:'zh',label:'中文'},{id:'en',label:'English'}]
    const language=select(languages.map(o=>[o.id||o,o.label||o.name||o]),snapshot.active,()=>locale.setLocale(language.value))
    language.setAttribute('aria-label','界面语言')
    const modes=e('div',{class:'di-appearance'})
    const render=()=>{
      const items=[['light','浅色','light'],['dark','深色','dark'],['system','跟随系统','followsystem']]
      modes.replaceChildren(...items.map(([id,label,glyph])=>{
        const item=button([icon(glyph),label],async()=>{await theme.setTheme(id);render()})
        item.setAttribute('aria-pressed',String(theme.getTheme().preference===id))
        return item
      }))
    }
    render()
    const size=select(Array.from({length:13},(_,i)=>[i+10,i+10+' px']),theme.getTheme().fontSizes?.text||14,
      ()=>theme.setFontSize('text',Number(size.value)))
    size.setAttribute('aria-label','对话字号')
    return group('常规',[
      e('label',{class:'di-pref-row'},'语言',language),
      e('div',{class:'di-pref-row di-pref-wide'},'外观',modes),
      e('label',{class:'di-pref-row'},stack('字号大小',small('仅影响会话内容字号')),size),
    ])
  }
  pages.settings=async({args,show,call,go,filter,actions,onDirty,live,contents,scrollTop=0})=>{
    const data=await call('config/settings')
    if(!live())return
    const query=input('查找设置项',filter||'','search')
    const summary=small(),list=e('div',{class:'di-pref-scroll'})
    const navigation=e('nav',{'aria-label':'设置分类',class:'di-setting-tabs'})
    let tab=tabs.some(t=>t[0]===args)?args:'general'
    const models=api.panel.modelOptions(data.models)
    const defaultName=models.find(([id])=>id===data.defaultModel)?.[1]
    const sessionName=models.find(([id])=>id===data.sessionModel)?.[1]
    const rows=data.fields.map(s=>{
      const label=labels[s.key]||s.label
      let options=s.choices?.map(k=>[k,k?choices[k]||k:'默认'])
      if(s.key==='agent.default_profile')options=[['','默认'],...data.agents.map(k=>[k,k])]
      const model=/^model\.(profile\.active$|role\.)/.test(s.key)
      if(model){
        const active=s.key==='model.profile.active'
        const fallback=active?defaultName:sessionName
        options=[['',fallback?(active?'默认 · ':'跟随会话 · ')+fallback:'默认'],...models]
      }
      if(options&&!options.some(([key])=>key===s.value))options.unshift([s.value,s.value||'默认'])
      const editor=control(label,s.value,{list:options,marker:data.marker,secret:s.private,
        optional:s.kind==='OPTIONAL_INT',number:['FLOAT','INT','OPTIONAL_INT'].includes(s.kind)})
      const reset=check('移除用户设置')
      reset.box.onchange=()=>{editor.element.disabled=reset.box.checked;count()}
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
          el.title=[el.selectedOptions[0]?.textContent,el.value&&'配置 ID · '+el.value].filter(Boolean).join('\n')
        }
        editor.element.addEventListener('change',update)
        update()
      }
      if(s.kind==='BOOL')setting.append(editor.element)
      const details=e('details',{class:'di-pref-info'},
        e('summary',{title:'来源和默认值','aria-label':label+'的来源和默认值'},'⌄'),
        stack(code(s.key),small((source[s.source]||s.source)+' · '+(applies[s.apply]||s.apply)),
          small('默认值 · '+print(s.default)),small('工作区覆盖 · '+s.workdir),reset.node))
      // The setting stays a real checkbox, input or select. Metadata and
      // reset live in its disclosure so identifiers do not replace labels.
      const view=e('div',{class:'di-card di-setting','data-setting':s.key},
        setting,
        s.key==='ui.theme'?row(button('编辑终端配色',()=>go('palette'))):null,
        s.kind==='PATH'?row(pick(editor.element)):null,
        s.key==='notifications.delivery.desktop'?row(api.panel.notificationButton(),small('未授权时仅在页面内提醒。')):null,
        s.key==='approval.allow_git_writes'?small('开启后，iCode 可直接修改 Git 工作区内的普通文件。'):null,
        s.key==='approval.default_mode'?small('Web 新会话默认使用手动审批。可通过 /approval 选择是否沿用此设置。'):null,
        s.risk==='DANGEROUS'?small('此设置会更改执行权限，请检查后再保存。'):null,details)
      const group=s.key.split('.').slice(0,2).join('.')
      const category=tabs.find(t=>t[2].includes(s.group))?.[0]||'general'
      view.addEventListener('input',()=>count())
      return {s,editor,reset,changed,view,category,group:Object.hasOwn(groupNames,group)?group:s.group,
        search:[s.key,label,s.searchLabel,s.group,groupNames[s.group],model?editor.element.title:''].join(' ').toLowerCase()}
    })
    const isDirty=()=>rows.some(item=>item.changed())
    onDirty(isDirty)
    function count(){
      const n=rows.filter(item=>item.changed()).length
      summary.textContent=n?'已修改 '+n+' 项':''
      summary.hidden=!n
      submit.disabled=!n
      submit.classList.toggle('di-primary',!!n)
    }
    const draw=()=>{
      const filter=query.value.trim().toLowerCase()
      const groups=new Map()
      for(const item of rows){
        if(filter?!item.search.includes(filter):item.category!==tab)continue
        if(!groups.has(item.group))groups.set(item.group,[])
        groups.get(item.group).push(item.view)
      }
      for(const item of navigation.children){
        if(item.dataset.tab===tab&&!filter)item.setAttribute('aria-current','page')
        else item.removeAttribute('aria-current')
      }
      const web=tab==='general'&&!filter
      const heading=filter?'搜索结果':tabs.find(t=>t[0]===tab)[1]
      const nodes=[e('h3',{},heading)]
      if(!data.models.length&&!filter&&(tab==='general'||tab==='models'))nodes.push(
        row(warn('iCode 尚未配置可用的模型。'),primary('新建模型',()=>go('models',{edit:''}))))
      if(web)nodes.push(webPreferences())
      if(!groups.size)nodes.push(empty('没有匹配项。'))
      for(const [key,items] of groups)nodes.push(group(groupNames[key]||key,items))
      if(!filter)nodes.push(small('界面偏好即时生效。iCode 原生配置需保存，部分设置在重启后生效。'),
        e('small',{title:data.path},'iCode 用户设置 · 共 '+rows.length+' 项'))
      list.replaceChildren(...nodes.filter(Boolean))
      list.scrollTop=0
      count()
    }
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
    const save=async()=>{
      const updates={},remove=[]
      for(const item of rows.filter(f=>f.changed())){
        if(item.reset.box.checked)remove.push(item.s.key)
        else updates[item.s.key]=item.editor.read()
      }
      const keys=[...Object.keys(updates),...remove]
      if(!keys.length)return notify('没有待保存的设置')
      if(updates['approval.allow_git_writes']===true||['auto','bypass'].includes(updates['approval.default_mode'])||
        rows.some(({s})=>s.risk==='DANGEROUS'&&updates[s.key]===true))
        ask('这些修改可能减少工具执行前的人工确认。确定继续？')
      ask('将更新 iCode 用户设置，影响使用这份配置的客户端。请确认以下字段。\n'+keys.join('\n'))
      const save=cleanup=>call('config/saveSettings',{updates,remove,revision:data.revision,confirm:true,cleanup})
      const result=await save()
      if(result.cleanup){
        ask('iCode 将按以下保留天数和目录清理旧文件快照，清理后无法再用于恢复。确认应用？\n'+print(result.cleanup))
        const checked=await save(result.cleanup)
        if(checked.cleanup)throw new Error('清理范围已变化，请重新检查设置。')
      }
      if(!live())return
      onDirty(null)
      await go('settings',{args:tab,filter:query.value,scrollTop:list.scrollTop})
      notify('已保存。环境变量和工作区设置可能具有更高优先级。')
    }
    const submit=button('保存修改',save)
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
    contents.addEventListener('keydown',ev=>{
      if((ev.ctrlKey||ev.metaKey)&&ev.code==='KeyF'){
        ev.preventDefault()
        query.select()
      }
    })
  }
})()
