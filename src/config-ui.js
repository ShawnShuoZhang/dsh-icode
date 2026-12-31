(() => {
  const api=window.dshIcode
  if(!api?.isIcode)return
  const {pages,e,p,small,row,stack,card,title,code,name,filler,choice,empty,warn,field,input,area,select,
    check,button,action,backTo,primary,danger,more,pre,jump,notify,download,close,pick}=api.panel
  const print=value=>JSON.stringify(value,null,2)
  const ask=text=>{if(!confirm(text))throw new Error('已取消')}
  function jsonValue(raw,label,empty=null){
    if(!raw.trim())return empty
    try{return JSON.parse(raw)}catch{throw new Error(label+' 的 JSON 格式有误。')}
  }
  const columns=(...items)=>e('div',{class:'di-columns'},items)
  function control(label,value,options={}){
    const {list,number,secret,multi,optional,placeholder,disabled,json,marker}=options
    const kept=!!marker&&value===marker
    const hint=placeholder||label
    const text=kept?'':json?print(value):value??''
    let element,read,node,forget
    if(typeof value==='boolean'){
      const toggle=check(label,value)
      element=toggle.box
      node=toggle.node
      read=()=>element.checked
    }else{
      element=list?select(list,text):multi&&!secret&&!kept?area(hint,text,multi):input(hint,text,secret||kept?'password':number?'number':'text')
      element.setAttribute('aria-label',label)
      if(secret||kept)element.autocomplete='new-password'
      if(kept){
        element.placeholder='已设置，留空保留'
        forget=check('清除此字段')
      }
      if(number)element.step=options.step||'any'
      node=field(label,stack(element,forget?.node))
      read=()=>{
        const raw=element.value
        if(kept&&forget.box.checked)return json?options.empty??null:''
        if(kept&&!raw)return marker
        if(json)return jsonValue(raw,label,options.empty)
        if(!number)return raw
        if(!raw&&optional)return null
        if(!raw||!Number.isFinite(Number(raw)))throw new Error('请填写有效数字 · '+label)
        return Number(raw)
      }
    }
    if(disabled)element.disabled=true
    return {element,node,read}
  }
  Object.assign(api.panel,{control,columns,jsonValue})

  const modelFields=[
    ['连接',[
      ['id','配置 ID'],['name','显示名'],['provider','提供商','providers'],['api_style','API 格式','styles'],
      ['base_url','服务 URL'],['api_key','API 密钥','password'],['model_id','模型 ID'],
      ['max_context_tokens','上下文上限'],['max_output_tokens','输出上限']]],
    ['能力与推理',[
      ['stream','流式输出'],['vision','图像输入'],['stream_requires_finish_reason','需要结束原因'],
      ['auto_interleaved_thinking','自动交错思考'],['thinking_block_binding','思考内容绑定','thinking']]],
    ['连接参数',[
      ['http_connect_timeout','连接超时（秒）'],['http_read_timeout','读取超时（秒）'],
      ['http_max_retries','HTTP 重试次数'],['verify_ssl','校验证书'],['bypass_proxy','直连服务'],
      ['http_headers','请求头 JSON','password'],['chat_options','附加模型参数 JSON','jsonText']]],
  ]
  function testControl(run,server){
    const output=stack()
    const start=async()=>{
      const target=server?.()
      if(server&&!target)throw new Error('请先填写 MCP 服务名称。')
      if(!confirm(server?'按当前表单连接 MCP 服务？stdio 服务将启动指定的本地命令。':
        '向当前模型地址发送一条测试请求？可能计入提供商用量。'))return
      output.replaceChildren(small('正在测试…'))
      try{
        const info=await run(target)
        output.replaceChildren(name('连接成功 · '+info.milliseconds+' ms'),
          info.server?more('MCP 工具和能力',pre(info.server)):small(info.provider+' · '+info.model))
      }catch(err){output.replaceChildren(warn(err.message))}
    }
    return stack(button('测试连接',start),output)
  }
  function modelEditor({data,key,marker},catalog,discover,test){
    const controls={},found=stack()
    const fields=modelFields.map(([label,items])=>card(title(label),columns(items.map(([k,description,kind])=>{
      const c=controls[k]=control(description,data[k],{number:typeof data[k]==='number',secret:kind==='password',
        list:catalog[kind],disabled:k==='id'&&!!key,multi:kind==='jsonText'?5:0,marker})
      return c.node
    })),label==='连接'?row(button('从提供商读取模型列表',async()=>{
      ask('将通过 iCode 向填写的模型服务请求可用模型列表。确认连接？')
      const response=await discover(read())
      const choices=select(response.items)
      found.replaceChildren(response.items.length?row(choices,button('使用所选模型',()=>{
        controls.model_id.element.value=choices.value
      })):small(response.auth?'服务拒绝了凭据。':response.unreachable?'无法连接提供商。':'服务未返回模型列表。'))
    }),testControl(test),found):null))
    const read=()=>Object.fromEntries(Object.entries(controls).map(([k,c])=>[k,c.read()]))
    return {fields,read}
  }

  function mcpEditor(mcp,marker,test){
    const list=stack(),forms=[]
    function add(record){
      const kind=control('传输方式',record.transport||'stdio',{list:['stdio','http']})
      const enabled=control('启用',record.enabled??true)
      const label=control('服务名称',record.name||'')
      const endpoint=control('HTTP 地址',record.url||'',{marker})
      const cmd=control('可执行文件',record.command||'',{marker})
      const args=control('参数数组 JSON',record.args||[],{marker,multi:3,json:true,empty:[]})
      const cwd=control('进程目录',record.cwd||'')
      const env=control('环境变量 JSON',record.env||{},{marker,multi:3,json:true,empty:{}})
      const headers=control('请求头 JSON',record.headers||{},{marker,multi:3,json:true,empty:{}})
      const {transport,name,command,url,headers:h,enabled:on,args:a,cwd:c,env:v,...others}=record
      const advanced=control('其他 MCP 参数 JSON',others,{multi:5,json:true,empty:{}})
      const http=stack(endpoint.node,headers.node),stdio=stack(cmd.node,args.node,cwd.node,env.node)
      function render(){
        http.style.display=kind.read()==='http'?'':'none'
        stdio.style.display=kind.read()==='stdio'?'':'none'
      }
      kind.element.onchange=render
      render()
      const read=()=>({
        ...advanced.read(),name:label.read(),transport:kind.read(),enabled:enabled.read(),
        ...kind.read()==='http'?{url:endpoint.read(),headers:headers.read()}:
          {command:cmd.read(),args:args.read(),cwd:cwd.read(),env:env.read()},
      })
      const node=card(row(label.node,kind.node),enabled.node,stdio,http,
        more('高级参数',advanced.node,small('可配置 allowed_tools、timeout、tool_name_prefix、load_prompts、read_paths 和 write_paths 等。')),
        row(testControl(test,label.read),danger('移除此服务',()=>{node.remove();forms.splice(forms.indexOf(read),1)})))
      forms.push(read)
      list.append(node)
    }
    mcp.forEach(add)
    return {node:stack(list,row(button('添加 stdio 服务',()=>add({})),button('添加 HTTP 服务',()=>add({transport:'http'})))),
      read:()=>forms.map(fn=>fn())}
  }

  function repeated(items,label,build){
    const list=stack(),editors=[]
    function add(value){
      const editor=build(value)
      const remove=action('close','移除',()=>{editors.splice(editors.indexOf(editor),1);line.remove()})
      const line=editor.compact?row(editor.node,remove):card(editor.node,row(remove))
      list.append(line)
      editors.push(editor)
    }
    items.forEach(add)
    return {node:stack(list,row(button('添加'+label,()=>add()))),read:()=>editors.map(i=>i.read())}
  }
  function valuesList(items,label,folder=false){
    const entries=repeated(items,label,(val='')=>{
      const text=input(label,val)
      return {compact:true,node:[text,folder?pick(text):null],read:()=>text.value.trim()}
    })
    return {node:entries.node,read:()=>entries.read().filter(Boolean)}
  }
  function toolPacks(catalog,items){
    const labels={'filesystem.read':'读取文件','filesystem.write':'修改文件',search:'搜索代码',
      web_search:'网络搜索',web_fetch:'网页抓取',shell:'执行命令',ask_user:'用户提问',
      doc_converter:'文档转换',todo:'待办清单'}
    const options=[...new Set([...items,...catalog.toolPacks])].map(id=>{
      const box=check(labels[id]||id,items.includes(id))
      return {id,box}
    })
    return {node:columns(...options.map(({id,box})=>row(box.node,code(id)))),
      read:()=>options.filter(i=>i.box.box.checked).map(i=>i.id)}
  }
  const ruleChoices=[['auto','自动判定'],['require','需要审批'],['skip','跳过审批']]
  function approvalRules(values){
    const list=repeated(Object.entries(values),'审批规则',([key='',val='require']=[])=>{
      const kind=input('工具类别或完整工具名',key)
      const rule=select(ruleChoices,val)
      rule.setAttribute('aria-label','审批方式')
      return {compact:true,node:[kind,rule],read:()=>[kind.value.trim(),rule.value]}
    })
    return {node:list.node,read:()=>{
      const entries=list.read()
      if(entries.some(([key])=>!key)||new Set(entries.map(([k])=>k)).size!==entries.length)
        throw new Error('审批规则中的工具类别或名称不能留空或重复。')
      return Object.fromEntries(entries)
    }}
  }
  function childAgents(catalog,items){
    return repeated(items,'子 Agent',(record={})=>{
      const choices=catalog.agents.map(v=>[v.key,v.name+' · '+v.key])
      if(record.profile&&!choices.some(([k])=>k===record.profile))choices.push([record.profile,record.profile+' · 不可用'])
      const profile=control('引用的 Agent',record.profile||'',
        {list:[['','请选择'],...choices]})
      const alias=input('工具名称',record.tool_name)
      const description=area('工具描述',record.tool_description,3)
      const limit=input('并发上限',record.max_concurrency??catalog.childLimit,'number')
      limit.min='1'
      return {node:stack(columns(profile.node,field('单个子 Agent 并发上限',limit)),row(alias),description),
        read:()=>{
          if(!profile.read())throw new Error('请为子 Agent 选择配置。')
          const max=Number(limit.value)
          if(!Number.isInteger(max)||max<1)throw new Error('子 Agent 的并发上限应为正整数。')
          return {...record,profile:profile.read(),tool_name:alias.value.trim(),tool_description:description.value,max_concurrency:max}
        }}
    })
  }
  function inlineSkills(items){
    return repeated(items,'内联技能',(record={})=>{
      const label=input('技能名称',record.name),desc=area('技能说明',record.description,2)
      const body=area('技能指令',record.instructions,6)
      const assets=control('技能资源 JSON',record.resources||[],{multi:4,json:true,empty:[]})
      const scripts=control('技能脚本 JSON',record.scripts||[],{multi:4,json:true,empty:[]})
      return {node:stack(label,desc,body,more('资源与脚本',assets.node,scripts.node)),
        read:()=>{
          if(!label.value.trim())throw new Error('请输入内联技能名称。')
          return {...record,name:label.value.trim(),description:desc.value,instructions:body.value,
            resources:assets.read(),scripts:scripts.read()}
        }}
    })
  }
  function agentEditor({data,key,builtin,marker},catalog,section,test){
    const controls=[],tabs=row(),body=stack()
    const fieldFor=(path,label,opts={})=>{
      const parts=path.split('.'),leaf=parts.pop()
      const lookup=obj=>parts.reduce((v,k)=>v[k],obj)
      const value=lookup(data)[leaf]
      if(opts.list&&value&&!opts.list.some(v=>(Array.isArray(v)?v[0]:v)===value))
        opts.list=[...opts.list,[value,value+' · 不可用']]
      const c=opts.editor?opts.editor(value):control(label,value,{number:typeof value==='number',marker,...opts})
      controls.push(obj=>{lookup(obj)[leaf]=c.read()})
      return c.node
    }
    const json=(path,label,value,lines=6)=>fieldFor(path,label+' · JSON',{json:true,multi:lines,empty:value})
    const strings=(path,label,folder)=>fieldFor(path,label,{editor:v=>valuesList(v,label,folder)})
    const mcp=mcpEditor(data.tools.mcp,marker,test)
    const groups=[
      ['basic','基本',columns(fieldFor('name','Agent 名称',{disabled:!!key}),fieldFor('display_name','显示名'),
        fieldFor('sub_agent_only','仅用作子 Agent',{disabled:builtin}),
        fieldFor('model.profile_id','模型偏好',{list:[['','使用会话模型'],...api.panel.modelOptions(catalog.models)]})),
        fieldFor('description','描述',{multi:3}),small('内部 ID · '+data.id),json('metadata','元数据',{},3)],
      ['instructions','指令',fieldFor('instructions','系统指令',{multi:18,disabled:builtin})],
      ['tools','工具',title('内置工具包'),
        fieldFor('tools.builtins','内置工具包',{editor:v=>toolPacks(catalog,v)}),
        small('iCode 始终加载 sleep。DSH 插件工具可在会话内单独管理。'),
        title('工具审批策略'),row(fieldFor('approval.default','默认策略',{list:ruleChoices}),
          fieldFor('approval.user_can_override','允许用户覆盖')),
        fieldFor('approval.overrides','单独规则',{editor:approvalRules}),
        more('命令过滤与网络设置',json('tools.shell_filter','Shell 过滤',null,3),
          json('tools.web_search','Web 搜索',null,4),json('tools.web_fetch','Web 抓取',null,4))],
      ['extensions','插件',strings('extensions','扩展标识')],
      ['sub_agents','子 Agent',fieldFor('sub_agents.max_total_concurrency','最大总并发数'),
        fieldFor('sub_agents.agents','代理列表',{editor:v=>childAgents(catalog,v)}),
        small('工具名称和描述留空时沿用原配置。外部 ACP 代理不会启动。')],
      ['skills','技能',fieldFor('skills.auto_load_user_agents_skills','自动加载用户技能'),
        fieldFor('skills.auto_load_cwd_agents_skills','自动加载工作目录技能'),
        fieldFor('skills.script_timeout','脚本超时（秒）'),
        more('脚本扩展名',strings('skills.script_extensions','脚本扩展名')),
        title('额外搜索路径'),strings('skills.paths','技能目录',true),
        title('内联技能'),fieldFor('skills.inline','内联技能',{editor:inlineSkills})],
      ['mcp','MCP',small('启动会话时，iCode 将按配置连接 HTTP 服务或启动本机程序。'),mcp.node],
      ['memory','记忆',small('可用绝对路径或工作目录中的相对路径，读取 .md 和 .txt 文件。'),
        title('记忆文件'),strings('memory.files','记忆文件'),title('记忆目录'),strings('memory.folders','记忆目录',true)],
      ['compaction','压缩',fieldFor('compaction.last_words_max_output_tokens','摘要输出上限'),
        fieldFor('compaction.phase4_side_call_token_budget','辅助请求令牌预算'),
        fieldFor('compaction.last_words_template','压缩模板',{multi:12,disabled:builtin})],
    ]
    function draw(selected){
      const chosen=groups.find(g=>g[0]===selected)||groups[0]
      tabs.replaceChildren(...groups.map(g=>button(g[1],()=>draw(g[0]),g===chosen?'di-primary':'')))
      body.replaceChildren(...chosen.slice(2))
    }
    draw(section)
    const read=()=>{
      const obj=structuredClone(data)
      controls.forEach(fn=>fn(obj))
      obj.tools.mcp=mcp.read()
      return obj
    }
    return {read,fields:[tabs,builtin?small('内置指令和压缩模板由 iCode 管理。复制为新 Agent 后可编辑。'):null,body]}
  }

  function profilePage(type){
    const agent=type==='agent',page=agent?'agents':'models',label=agent?'Agent':'模型'
    return async({call,show,go,edit,duplicate,section,session,args,run})=>{
      const info=await call('config/profiles')
      const list=info[page]
      const open=(opts={})=>go(page,opts)
      const selectProfile=async key=>{
        if(agent)await session('agent',{agent:key})
        else await session('selectModel',{model:key,provider:'icode'})
        await open()
        const profile=list.find(r=>r.key===key)
        notify('已切换至 '+(profile?.name||profile?.model||key))
      }
      if(edit!==undefined){
        const rec=await call('config/editor',{type,key:edit,copy:duplicate})
        const base={type,key:rec.key,revision:rec.revision,confirm:true}
        const discover=data=>call('config/discoverModels',{...base,data})
        const test=server=>call('config/checkConnection',{...base,server,data:form.read()})
        const form=agent?agentEditor(rec,info,section,test):modelEditor(rec,info,discover,test)
        const save=async use=>{
          const data=form.read()
          ask('保存到 iCode 原生'+label+'配置？同一用户下的其他 iCode 客户端也会读取。')
          const addPromptCache=!agent&&(await call('config/promptCache',{...base,data})).offer&&
            confirm('iCode 检测到此模型未启用提示缓存。添加 Anthropic 临时缓存参数？部分网关不支持，取消将按原样保存。')
          const result=await call('config/saveProfile',{...base,data,addPromptCache})
          if(use&&!data.sub_agent_only)await selectProfile(result.key)
          else await open()
          notify('已保存 '+result.key+'。当前会话的已加载配置可用 /reload 刷新。')
        }
        const remove=async()=>{
          ask(rec.builtin?'恢复内置配置并保留技能、MCP、记忆和扩展？':'删除 iCode '+label+'配置 '+rec.key+'？')
          await call('config/removeProfile',{...base,reset:rec.builtin})
          await open()
        }
        const heading=!agent&&rec.key?(rec.data.name||rec.data.model_id||rec.key):rec.key
        show(row(backTo(label+'列表',()=>open()),name(heading||'新建'+label),heading!==rec.key?code(rec.key):null,filler(),
          primary('保存',()=>save(false))),small('私密字段默认保留。JSON 里的 '+rec.marker+' 表示沿用原值，请勿移动占位符。'),
          form.fields,row(primary('保存配置',()=>save(false)),button('保存并使用',()=>save(true)),
            rec.key?danger(rec.builtin?'恢复内置配置':'删除配置',remove):null))
        return
      }
      const query=input('查找'+label,args)
      const rows=stack()
      const preferred=agent?info.defaultAgent:info.defaultModel
      const draw=()=>{
        const filtered=list.filter(r=>print(r).toLowerCase().includes(query.value.toLowerCase()))
        rows.replaceChildren(...filtered.map(r=>card(row(name(r.name||r.model||r.key),code(r.key),filler(),r.builtin?small('内置'):null,
          r.subOnly?small('子 Agent'):null,r.key===preferred?small('默认'):null,r.key===info[type]?code('当前'):null),
          agent?small(r.description||r.tools.join(' · ')):small([r.provider,r.style,r.model,r.vision?'视觉':'',r.context+' 上下文'].filter(Boolean).join(' · ')),
          row(!r.subOnly&&r.key!==info[type]&&r.selectable!==false?primary('使用',()=>selectProfile(r.key)):null,
            action('edit','编辑',()=>open({edit:r.key})),action('copy','复制配置',()=>open({edit:r.key,duplicate:true}),{showLabel:true,help:'复制为新配置'}),
            agent?button('MCP · '+r.mcp.length,()=>open({edit:r.key,section:'mcp'})):null))))
        if(!filtered.length)rows.append(empty('没有匹配的'+label+'配置。'))
      }
      query.oninput=draw
      draw()
      show(row(query,primary('新建'+label,()=>open({edit:''}))),row(action('settings','设置默认项',()=>go('settings',{args:'models'}),{showLabel:true}),
        action('refresh','重载当前会话',()=>run('/reload'),{showLabel:true})),rows)
    }
  }
  pages.agents=profilePage('agent')
  pages.models=profilePage('model')
  pages.mcp=async({call,go,show})=>{
    const {agent,agents}=await call('config/profiles')
    const {sources}=await call('config/mcpImportPreview')
    const source=select(sources),target=select(agents.map(a=>[a.key,a.name]),agent)
    const list=stack()
    const preview=async()=>{
      if(!confirm('读取所选应用的本机 MCP 配置以预览？这一步不会启动服务。'))return
      const values={source:source.value,key:target.value,confirm:true}
      const r=await call('config/mcpImportPreview',values)
      const boxes=r.items.map(item=>check(item.name))
      const write=async()=>{
        const selected=r.items.filter((item,i)=>boxes[i].box.checked).map(item=>item.id)
        if(!selected.length)throw new Error('请先勾选一个可用服务。')
        ask('导入选中的 '+selected.length+' 个服务到 '+values.key+'？配置中的私密字段将随服务保留，初始状态为停用。')
        await call('config/mcpImport',{...values,revision:r.revision,selected})
        await go('agents',{edit:values.key,section:'mcp'})
        notify('已导入。检查配置并启用后再保存。')
      }
      list.replaceChildren(stack(r.errors?warn(r.errors+' 处来源配置不可读。'):null,
        !r.items.length&&empty('没有可导入的服务。'),r.items.map((item,i)=>{
          boxes[i].box.disabled=!!item.conflict||!item.id
          return stack(row(boxes[i].node,code(item.transport||item.preview?.transport||'—'),
            item.conflict&&small('目标已存在同名服务'),item.problem&&warn(item.problem+' '+item.field)),
            small(item.source),item.warnings.map(warn),item.preview&&more('查看配置',pre(item.preview)))
        }),r.items.length?primary('导入选中服务',write):null))
    }
    source.onchange=target.onchange=()=>list.replaceChildren()
    show(small('MCP 连接按 iCode Agent 配置，保存后可通过 /reload 重新加载。'),
      card(title('从其他应用导入'),row(field('来源',source),field('目标 Agent',target),button('预览服务',preview)),list),
      agents.map(a=>choice(a.name+(a.key===agent?' · 当前':''),a.mcp.join(' · ')||'未配置服务',
        ()=>go('agents',{edit:a.key,section:'mcp'}))),jump('runtime','查看活动服务'))
  }
})()
