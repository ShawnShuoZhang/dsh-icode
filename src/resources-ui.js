(() => {
  const api=window.dshIcode
  if(!api?.isIcode)return
  const {pages,titles,e,p,small,row,stack,card,title,pre,more,field,input,area,select,button,action,backTo,primary,danger,
    jump,notify,code,name,filler,choice,empty,warn,download,close,handle,jsonValue}=api.panel
  const scopes={global:'用户',workdir:'项目'}
  const defaults={skills:'---\nname: sample-skill\ndescription: 简述这个技能的用途\n---\n\n写下技能指令。\n',
    shortcuts:'---\ndescription: 快捷提示\n---\n\n请处理下面的任务。\n$ARGUMENTS'}
  const print=value=>JSON.stringify(value,null,2)
  const edit=async(kind,ctx,record)=>{
    const {show,go,call,run}=ctx
    const key=record?.name,scope=record?.scope
    const back=()=>go(kind)
    const backButton=()=>backTo(titles[kind],back)
    const which=select(Object.entries(scopes),scope||'global')
    const editor=key||kind==='hooks'?await call('resource/editor',{kind,scope,name:key}):{revision:'new'}
    const label=input(kind==='skills'?'技能名称':'快捷提示名称',key||'')
    label.disabled=which.disabled=!!key||kind==='hooks'
    const hooks=kind==='hooks',skill=kind==='skills'
    const text=area(hooks?'Hooks 配置 JSON':'Markdown 内容',hooks?print(editor.data):editor.data||defaults[kind],17)
    if(!key&&skill){
      let previous='sample-skill'
      label.oninput=()=>{
        if(!label.value||!/^[a-z0-9-]+$/.test(label.value))return
        text.value=text.value.replace('name: '+previous+'\n','name: '+label.value+'\n')
        previous=label.value
      }
    }
    const submit=async action=>{
      const name=label.value.trim()
      const data=action!=='save'?null:hooks?jsonValue(text.value,'Hooks'):text.value
      const message=action==='delete'?'确认删除此入口文件？其他文件会保留。':hooks?
        '确认将 Hooks 配置保存到 iCode？启用的 Hook 可在对应事件发生时运行本机程序，配置将使用标准格式写入。':
        '确认保存到 iCode '+scopes[which.value]+titles[kind]+'目录？'
      if(!confirm(message+'\n'+(editor.path||name)))return
      await call('resource/'+action,{kind,name,scope:which.value,revision:editor.revision,data,confirm:true})
      await back()
      notify('已更新。工具和发现规则可通过 /reload 刷新。')
    }
    const event=hooks?select(record.events,'user_prompt_submit'):null
    const add=()=>{
      const data=jsonValue(text.value,'Hooks')
      data.hooks||=[]
      data.hooks.push({id:'hook-'+(data.hooks.length+1),event:event.value,enabled:false,
        run:{type:'command',argv:['node','--version']}})
      text.value=print(data)
      text.focus()
      text.scrollTop=text.scrollHeight
    }
    show(row(backButton(),filler(),primary('保存文件',()=>submit('save'))),
      row(hooks?null:field('名称',label),field('生效位置',which)),editor.path?small(editor.path):null,
      hooks?[warn('Hook 可以在指定事件运行脚本或命令。添加的示例默认禁用。'),
        row(event,button('添加示例',add)),small('对于已有的私密字段，保留 '+editor.marker+' 即沿用原值。')]:
        skill?small('名称使用小写字母、数字和连字符，必须和头部 name 一致。'):
        small('支持 $1、$2 和 $ARGUMENTS。头部可以指定 description、model、agent。'),
      text,row(primary('保存',()=>submit('save')),
        action('download','下载',()=>download(hooks?'hooks.json':skill?'SKILL.md':(label.value||'shortcut')+'.md',text.value)),
        editor.revision==='new'?null:danger('删除文件',()=>submit('delete'))))
  }

  // Details use the same destination as the list that opened them.
  async function hookDetails({name:page,runId,session,show,go}){
    const detail=await session('hookLog',{runId})
    return show(row(backTo('返回列表',()=>go(page)),title(detail.record.hook_id),code(detail.record.hook_event)),
      pre(detail.record),detail.applied&&more('已应用的决定',pre(detail.applied)),
      detail.io&&more('输入、输出与决策',pre(detail.io)),more('完整执行信息',pre(detail)))
  }
  pages.hookLog=async ctx=>{
    if(ctx.runId)return hookDetails(ctx)
    const {session,show,go,tick}=ctx
    const states={running:'执行中',queued:'排队中',killed:'已停止',pending:'等待中',in_progress:'进行中',
      failed:'失败',success:'成功',done:'已完成',exited:'已结束'}
    const list=stack(),query=input('筛选钩子或事件','','search')
    let last,data
    const toggle=async show=>{await session('filterFinished',{area:'hooks',show});await update()}
    const hide=button('隐藏已结束',()=>toggle(false)),restore=button('',()=>toggle(true))
    const draw=()=>{
      const filter=query.value.trim().toLowerCase()
      const matches=r=>[r.hook_id,r.hook_event,r.outcome,r.state].join(' ').toLowerCase().includes(filter)
      const logged=new Set(data.records.map(r=>r.run_id).filter(Boolean))
      const rows=[
        ...data.running.filter(r=>!logged.has(r.run_id)&&matches(r)).map(r=>row(name(r.hook_id),small(r.queued?'排队中':'执行中'))),
        ...data.records.filter(matches).map(r=>row(small('#'+r.number),
          button(r.hook_id||r.hook_event,()=>go('hookLog',{runId:r.run_id})),code(r.hook_event),
          filler(),small(states[r.outcome||r.state]||r.outcome||r.state))),
      ]
      if(!rows.length)rows.push(empty(filter?'没有匹配的钩子。':'当前会话还没有钩子执行记录'))
      if(data.dropped)rows.push(small('已有 '+data.dropped+' 条较早记录过期'))
      list.replaceChildren(...rows)
    }
    const update=async()=>{
      const next=await session('sidebar',{tab:'hooks',full:true})
      if(next.missing)return show(empty('请选择会话'))
      const key=JSON.stringify(next)
      if(last===key)return
      last=key
      data=next
      hide.hidden=!next.records.some(r=>r.state==='ended')
      restore.hidden=!next.hidden
      restore.textContent='显示已隐藏的 '+next.hidden+' 条'
      draw()
    }
    await update()
    if(!data)return
    query.oninput=draw
    show(row(query,hide,restore,button('配置钩子',()=>go('hooks'))),list)
    tick(update,1200)
  }
  pages.hooks=async ctx=>{
    if(ctx.edit)return edit('hooks',ctx,ctx.edit)
    const {call,session,show,go,run}=ctx
    if(ctx.runId)return hookDetails(ctx)
    const [data,history]=await Promise.all([call('resource/list',{kind:'hooks'}),session('hookLog')])
    const edits=Object.entries(scopes).map(([scope,label])=>{
      const file=data.files.find(f=>f.scope===scope)
      return card(row(name(label+' Hooks'),code(file?.loaded?'已加载':file?'未加载':'未配置'),filler(),
        button(file?'编辑':'新建',()=>go('hooks',{edit:{scope,events:data.events}}))),
        small(file?.path||data.roots[scope]),file?.items.map(i=>row(code(i.event),name(i.name),
          small(i.type,i.enabled?' · 已启用':' · 已禁用'),small(i.description))),
        file?.shadowed.length?more('同目录其他配置',pre(file.shadowed)):null)
    })
    show(row(button('重载当前会话',()=>run('/reload')),jump('tasks','执行情况'),
      jump('settings','项目 Hook 设置',{filter:'workdir.hooks_enabled'})),
      data.eligible?null:small('当前配置未允许项目级 Hooks。'),edits,
      title('当前会话执行记录'),history.records.length?stack(history.records.map(r=>row(
        small('#'+r.number),button(r.hook_id,()=>go('hooks',{runId:r.run_id})),code(r.hook_event),
        small(r.outcome||r.state),r.effect&&code(r.effect),small(r.confirmation||'')))):
        small('当前进程中还没有执行记录。'),history.dropped?small('较早的 '+history.dropped+' 条记录已过期。'):null,
      title('原生检查'),data.diagnostics.length?data.diagnostics.map(d=>warn(
        [d.file,d.line,d.hook_id,d.code,d.message].filter(Boolean).join(' · '))):small('未报告配置错误。'),
      data.executions.length?more('最近的 Hook 执行',pre(data.executions)):null)
  }

  function page(kind){
    const skill=kind==='skills'
    return async ctx=>{
      const {show,go,call,args,preview,digest,parameters,commands,attachments,fields,run}=ctx
      if(ctx.edit)return edit(kind,ctx,ctx.edit)
      if(!skill&&preview&&args){
        const values=input('快捷提示参数',parameters)
        const shell=commands?.length
        const send=async()=>{
          const line='/'+args+(values.value.trim()?' '+values.value.trim():'')
          const answer=await call('commands/execute',{line,attachments,
            approved:!fields&&shell&&values.value===parameters?digest:undefined})
          if(answer.result.kind==='error')throw new Error(answer.result.text)
          if(!answer.result.ui?.panel)close()
          await handle(answer.result)
        }
        show(row(backTo('快捷提示',()=>go('shortcuts')),name('/'+args)),field('参数',values),
          fields?warn('请补全提示里的参数。包含空格的单个参数可以加引号。'):null,pre(preview),
          shell?[warn('发送前会在当前工作区执行以下本机命令，输出会发送给模型。'),pre(commands.join('\n'))]:null,
          row(primary(!fields&&shell?'确认执行并发送':'提交参数',send),button('取消',close)))
        return
      }
      const data=await call('resource/list',{kind})
      const search=input('搜索'+titles[kind],args)
      const results=stack()
      const draw=()=>{
        const matching=data.entries.filter(r=>print(r).toLowerCase().includes(search.value.trim().replace(/^\//,'').toLowerCase()))
        results.replaceChildren(...matching.map(item=>{
          const params=area(skill?'给这个技能的任务':'参数','',2)
          const submit=async()=>{
            const line='/'+item.name+' '+params.value
            if(skill)await ctx.session('prompt',{requestId:crypto.randomUUID(),mode:'queue',content:[{type:'text',text:line}]})
            else{
              const answer=await call('commands/execute',{line})
              if(answer.result.kind==='error')throw new Error(answer.result.text)
              if(answer.result.ui?.panel)return handle(answer.result)
            }
            close()
          }
          return card(row(name('/'+item.name),filler(),code(scopes[item.scope]||'外部'),
            item.scope?action('edit','编辑',()=>go(kind,{edit:item})):null),
            p(item.description),small(item.path),
            skill?small([item.resources!=null?item.resources+' 个资源':'',item.scripts!=null?item.scripts+' 个脚本':''].filter(Boolean).join(' · ')):
              small([item.agent,item.model].filter(Boolean).join(' · ')),
            item.reserved?warn('与内置命令同名。'):more('使用',stack(params,row(primary('发送',submit)))))
        }))
        if(!matching.length)results.append(empty('暂无匹配的'+titles[kind]+'。'))
      }
      search.oninput=draw
      draw()
      show(row(search,primary('新建'+titles[kind],()=>go(kind,{edit:{}}))),
        row(button('重载当前会话',()=>run('/reload')),
          skill?jump('agents','路径和内联技能',{edit:data.agent,section:'skills'}):null,
          skill?jump('settings','项目技能开关',{filter:'workdir.skills_enabled'}):null),
        skill&&!data.enabled?small('当前未启用项目技能自动发现。'):null,results,
        more('存放目录',pre(data.roots)),data.issues.length?more('未加载的技能',pre(data.issues)):null)
    }
  }
  pages.skills=page('skills')
  pages.shortcuts=page('shortcuts')
})()
