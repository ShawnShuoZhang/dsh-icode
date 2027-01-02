(() => {
  const tr=globalThis.__DSH_ICODE_I18N__.t
  const api=window.dshIcode
  if(!api?.isIcode)return
  const {pages,e,small,row,stack,card,title,code,name,filler,choice,empty,warn,field,input,area,select,
    check,button,action,backTo,primary,danger,more,pre,jump,notify,pick,print}=api.panel
  function jsonValue(raw,label,empty=null){
    if(!raw.trim())return empty
    try{return JSON.parse(raw)}catch{throw new Error(label+tr('k0289'))}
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
        element.placeholder=tr('k0290')
        forget=check(tr('k0291'))
        if(disabled)forget.box.disabled=true
        forget.box.addEventListener('change',()=>{
          if(forget.box.checked){element.value='';element.disabled=true}
          else if(!disabled)element.disabled=false
        })
        element.addEventListener('input',()=>{
          if(element.value&&forget.box.checked)forget.box.checked=false
        })
      }
      if(number)element.step=options.step||'any'
      // Avoid nesting forget's <label> inside field()'s <label>.
      node=forget?e('div',{class:'di-field'},e('span',{},label),stack(element,forget.node)):field(label,stack(element))
      read=()=>{
        const raw=element.value
        if(kept&&forget.box.checked)return json?options.empty??null:''
        if(kept&&!raw)return marker
        if(json)return jsonValue(raw,label,options.empty)
        if(!number)return raw
        if(!raw&&optional)return null
        if(!raw||!Number.isFinite(Number(raw)))throw new Error(tr('k0292')+label)
        return Number(raw)
      }
    }
    if(disabled)element.disabled=true
    return {element,node,read,forget:forget?.box}
  }
  Object.assign(api.panel,{control,columns,jsonValue})

  const getModelFields=()=>[
    ['basic',tr('k0293'),[
      ['id',tr('k0294')],['name',tr('k0295')],['provider',tr('k0296'),'providers'],['api_style',tr('k0297'),'styles'],
      ['base_url',tr('k0298')],['api_key',tr('k0299'),'password'],['model_id',tr('k0300')],
      ['max_context_tokens',tr('k0301')],['max_output_tokens',tr('k0302')]]],
    ['capabilities',tr('k0303'),[
      ['stream',tr('k0304')],['vision',tr('k0305')],['stream_requires_finish_reason',tr('k0306')],
      ['auto_interleaved_thinking',tr('k0307')],['thinking_block_binding',tr('k0308'),'thinking']]],
    ['network',tr('k0309'),[
      ['http_connect_timeout',tr('k0310')],['http_read_timeout',tr('k0311')],
      ['http_max_retries',tr('k0312')],['verify_ssl',tr('k0313')],['bypass_proxy',tr('k0314')],
      ['http_headers',tr('k0315'),'password'],['chat_options',tr('k0316'),'jsonText']]],
  ]
  function testControl(run,server){
    const output=stack()
    const start=async()=>{
      const target=server?.()
      if(server&&!target)throw new Error(tr('k0317'))
      if(!confirm(server?tr('k0318'):
        tr('k0319')))return
      output.replaceChildren(small(tr('k0320')))
      try{
        const info=await run(target)
        output.replaceChildren(name(tr('k0321')+info.milliseconds+' ms'),
          info.server?more(tr('k0322'),pre(info.server)):small(info.provider+' · '+info.model))
      }catch(err){output.replaceChildren(warn(err.message))}
    }
    return stack(button(tr('k0323'),start),output)
  }
  function modelEditor({data,key,marker},catalog,discover,test){
    const controls={},found=stack()
    const fields=getModelFields().map(([groupKey,label,items])=>card(title(label),columns(items.map(([k,description,kind])=>{
      const c=controls[k]=control(description,data[k],{number:typeof data[k]==='number',secret:kind==='password',
        list:catalog[kind],disabled:k==='id'&&!!key,multi:kind==='jsonText'?5:0,marker})
      return c.node
    })),groupKey==='basic'?row(button(tr('k0324'),async()=>{
      if(!confirm(tr('k0325')))return
      const response=await discover(read())
      const choices=select(response.items)
      found.replaceChildren(response.items.length?row(choices,button(tr('k0326'),()=>{
        controls.model_id.element.value=choices.value
      })):small(response.auth?tr('k0327'):response.unreachable?tr('k0328'):tr('k0329')))
    }),testControl(test),found):null))
    const read=()=>Object.fromEntries(Object.entries(controls).map(([k,c])=>[k,c.read()]))
    return {fields,read}
  }

  function mcpEditor(mcp,marker,test){
    const list=stack(),forms=[]
    function add(record){
      const kind=control(tr('k0330'),record.transport||'stdio',{list:['stdio','http']})
      const enabled=control(tr('k0331'),record.enabled??true)
      const label=control(tr('k0332'),record.name||'')
      const endpoint=control(tr('k0333'),record.url||'',{marker})
      const cmd=control(tr('k0334'),record.command||'',{marker})
      const args=control(tr('k0335'),record.args||[],{marker,multi:3,json:true,empty:[]})
      const cwd=control(tr('k0336'),record.cwd||'')
      const env=control(tr('k0337'),record.env||{},{marker,multi:3,json:true,empty:{}})
      const headers=control(tr('k0315'),record.headers||{},{marker,multi:3,json:true,empty:{}})
      const {transport,name,command,url,headers:h,enabled:on,args:a,cwd:c,env:v,...others}=record
      const advanced=control(tr('k0338'),others,{multi:5,json:true,empty:{}})
      const http=stack(endpoint.node,headers.node),stdio=stack(cmd.node,args.node,cwd.node,env.node)
      function render(){
        http.style.display=kind.read()==='http'?'':'none'
        stdio.style.display=kind.read()==='stdio'?'':'none'
      }
      kind.element.onchange=render
      render()
      const read=()=>{
        const extra=advanced.read()
        if(!extra||typeof extra!=='object'||Array.isArray(extra))throw new Error(tr('k0338')+tr('k0289'))
        return {
          ...extra,name:label.read(),transport:kind.read(),enabled:enabled.read(),
          ...kind.read()==='http'?{url:endpoint.read(),headers:headers.read()}:
            {command:cmd.read(),args:args.read(),cwd:cwd.read(),env:env.read()},
        }
      }
      const node=card(row(label.node,kind.node),enabled.node,stdio,http,
        more(tr('k0339'),advanced.node,small(tr('k0340'))),
        row(testControl(test,label.read),danger(tr('k0341'),()=>{node.remove();forms.splice(forms.indexOf(read),1)})))
      forms.push(read)
      list.append(node)
    }
    mcp.forEach(add)
    return {node:stack(list,row(button(tr('k0342'),()=>add({})),button(tr('k0343'),()=>add({transport:'http'})))),
      read:()=>forms.map(fn=>fn())}
  }

  function repeated(items,label,build){
    const list=stack(),editors=[]
    function add(value){
      const editor=build(value)
      const remove=action('close',tr('k0344'),()=>{editors.splice(editors.indexOf(editor),1);line.remove()})
      const line=editor.compact?row(editor.node,remove):card(editor.node,row(remove))
      list.append(line)
      editors.push(editor)
    }
    items.forEach(add)
    return {node:stack(list,row(button(tr('k0345')+label,()=>add()))),read:()=>editors.map(i=>i.read())}
  }
  function valuesList(items,label,folder=false){
    const entries=repeated(items,label,(val='')=>{
      const text=input(label,val)
      return {compact:true,node:[text,folder?pick(text):null],read:()=>text.value.trim()}
    })
    return {node:entries.node,read:()=>entries.read().filter(Boolean)}
  }
  function toolPacks(catalog,items){
    const labels={'filesystem.read':tr('k0346'),'filesystem.write':tr('k0347'),search:tr('k0348'),
      web_search:tr('k0349'),web_fetch:tr('k0350'),shell:tr('k0351'),ask_user:tr('k0352'),
      doc_converter:tr('k0353'),todo:tr('k0354')}
    const options=[...new Set([...items,...catalog.toolPacks])].map(id=>{
      const box=check(labels[id]||id,items.includes(id))
      return {id,box}
    })
    return {node:columns(...options.map(({id,box})=>row(box.node,code(id)))),
      read:()=>options.filter(i=>i.box.box.checked).map(i=>i.id)}
  }
  const getRuleChoices=()=>[['auto',tr('k0355')],['require',tr('k0356')],['skip',tr('k0357')]]
  function approvalRules(values){
    const list=repeated(Object.entries(values),tr('k0358'),([key='',val='require']=[])=>{
      const kind=input(tr('k0359'),key)
      const rule=select(getRuleChoices(),val)
      rule.setAttribute('aria-label',tr('k0360'))
      return {compact:true,node:[kind,rule],read:()=>[kind.value.trim(),rule.value]}
    })
    return {node:list.node,read:()=>{
      const entries=list.read()
      if(entries.some(([key])=>!key)||new Set(entries.map(([k])=>k)).size!==entries.length)
        throw new Error(tr('k0361'))
      return Object.fromEntries(entries)
    }}
  }
  function childAgents(catalog,items){
    return repeated(items,tr('k0362'),(record={})=>{
      const choices=catalog.agents.map(v=>[v.key,v.name+' · '+v.key])
      if(record.profile&&!choices.some(([k])=>k===record.profile))choices.push([record.profile,record.profile+tr('k0363')])
      const profile=control(tr('k0364'),record.profile||'',
        {list:[['',tr('k0365')],...choices]})
      const alias=input(tr('k0366'),record.tool_name)
      const description=area(tr('k0367'),record.tool_description,3)
      const limit=input(tr('k0368'),record.max_concurrency??catalog.childLimit,'number')
      limit.min='1'
      return {node:stack(columns(profile.node,field(tr('k0369'),limit)),row(alias),description),
        read:()=>{
          if(!profile.read())throw new Error(tr('k0370'))
          const max=Number(limit.value)
          if(!Number.isInteger(max)||max<1)throw new Error(tr('k0371'))
          return {...record,profile:profile.read(),tool_name:alias.value.trim(),tool_description:description.value,max_concurrency:max}
        }}
    })
  }
  function inlineSkills(items){
    return repeated(items,tr('k0372'),(record={})=>{
      const label=input(tr('k0373'),record.name),desc=area(tr('k0374'),record.description,2)
      const body=area(tr('k0375'),record.instructions,6)
      const assets=control(tr('k0376'),record.resources||[],{multi:4,json:true,empty:[]})
      const scripts=control(tr('k0377'),record.scripts||[],{multi:4,json:true,empty:[]})
      return {node:stack(label,desc,body,more(tr('k0378'),assets.node,scripts.node)),
        read:()=>{
          if(!label.value.trim())throw new Error(tr('k0379'))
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
        opts.list=[...opts.list,[value,value+tr('k0363')]]
      const c=opts.editor?opts.editor(value):control(label,value,{number:typeof value==='number',marker,...opts})
      controls.push(obj=>{lookup(obj)[leaf]=c.read()})
      return c.node
    }
    const json=(path,label,value,lines=6)=>fieldFor(path,label+' · JSON',{json:true,multi:lines,empty:value})
    const strings=(path,label,folder)=>fieldFor(path,label,{editor:v=>valuesList(v,label,folder)})
    const mcp=mcpEditor(data.tools.mcp,marker,test)
    const groups=[
      ['basic',tr('k0380'),columns(fieldFor('name',tr('k0381'),{disabled:!!key}),fieldFor('display_name',tr('k0295')),
        fieldFor('sub_agent_only',tr('k0382'),{disabled:builtin}),
        fieldFor('model.profile_id',tr('k0383'),{list:[['',tr('k0384')],...api.panel.modelOptions(catalog.models)]})),
        fieldFor('description',tr('k0385'),{multi:3}),small(tr('k0386')+data.id),json('metadata',tr('k0387'),{},3)],
      ['instructions',tr('k0388'),fieldFor('instructions',tr('k0389'),{multi:18,disabled:builtin})],
      ['tools',tr('k0390'),title(tr('k0391')),
        fieldFor('tools.builtins',tr('k0391'),{editor:v=>toolPacks(catalog,v)}),
        small(tr('k0392')),
        title(tr('k0393')),row(fieldFor('approval.default',tr('k0394'),{list:getRuleChoices()}),
          fieldFor('approval.user_can_override',tr('k0395'))),
        fieldFor('approval.overrides',tr('k0396'),{editor:approvalRules}),
        more(tr('k0397'),json('tools.shell_filter',tr('k0398'),null,3),
          json('tools.web_search',tr('k0399'),null,4),json('tools.web_fetch',tr('k0400'),null,4))],
      ['extensions',tr('k0401'),strings('extensions',tr('k0402'))],
      ['sub_agents',tr('k0362'),fieldFor('sub_agents.max_total_concurrency',tr('k0403')),
        fieldFor('sub_agents.agents',tr('k0404'),{editor:v=>childAgents(catalog,v)}),
        small(tr('k0405'))],
      ['skills',tr('k0406'),fieldFor('skills.auto_load_user_agents_skills',tr('k0407')),
        fieldFor('skills.auto_load_cwd_agents_skills',tr('k0408')),
        fieldFor('skills.script_timeout',tr('k0409')),
        more(tr('k0410'),strings('skills.script_extensions',tr('k0410'))),
        title(tr('k0411')),strings('skills.paths',tr('k0412'),true),
        title(tr('k0372')),fieldFor('skills.inline',tr('k0372'),{editor:inlineSkills})],
      ['mcp','MCP',small(tr('k0413')),mcp.node],
      ['memory',tr('k0414'),small(tr('k0415')),
        title(tr('k0416')),strings('memory.files',tr('k0416')),title(tr('k0417')),strings('memory.folders',tr('k0417'),true)],
      ['compaction',tr('k0418'),fieldFor('compaction.last_words_max_output_tokens',tr('k0419')),
        fieldFor('compaction.phase4_side_call_token_budget',tr('k0420')),
        fieldFor('compaction.last_words_template',tr('k0421'),{multi:12,disabled:builtin})],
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
    return {read,fields:[tabs,builtin?small(tr('k0422')):null,body]}
  }

  function profilePage(type){
    const agent=type==='agent',page=agent?'agents':'models'
    return async({call,show,go,edit,duplicate,section,sessionId,args,run})=>{
      const label=agent?'Agent':tr('k0266')
      const info=await call('config/profiles')
      const list=info[page]
      const open=(opts={})=>go(page,opts)
      const selectProfile=async key=>{
        if(!agent)return
        await call('bridge/setAgent',{sessionId,agent:key})
        await open()
        const profile=list.find(r=>r.key===key)
        notify(tr('k0423')+(profile?.name||profile?.model||key))
      }
      if(edit!==undefined){
        const rec=await call('config/editor',{type,key:edit,copy:duplicate})
        const base={type,key:rec.key,revision:rec.revision,confirm:true}
        const discover=data=>call('config/discoverModels',{...base,data})
        const test=server=>call('config/checkConnection',{...base,server,data:form.read()})
        const form=agent?agentEditor(rec,info,section,test):modelEditor(rec,info,discover,test)
        const save=async use=>{
          const data=form.read()
          if(!confirm(tr('k0424')+label+tr('k0425')))return
          const addPromptCache=!agent&&(await call('config/promptCache',{...base,data})).offer&&
            confirm(tr('k0426'))
          const result=await call('config/saveProfile',{...base,data,addPromptCache})
          if(agent&&use&&!data.sub_agent_only)await selectProfile(result.key)
          else await open()
          notify(tr('k0427')+result.key+tr('k0428'))
        }
        const remove=async()=>{
          if(!confirm(rec.builtin?tr('k0429'):tr('k0430')+label+tr('k0431')+rec.key+tr('k0432')))return
          await call('config/removeProfile',{...base,reset:rec.builtin})
          await open()
        }
        const heading=!agent&&rec.key?(rec.data.name||rec.data.model_id||rec.key):rec.key
        show(row(backTo(label+tr('k0433'),()=>open()),name(heading||tr('k0434')+label),heading!==rec.key?code(rec.key):null,filler(),
          primary(tr('k0140'),()=>save(false))),small(tr('k0435')+rec.marker+tr('k0436')),
          form.fields,row(primary(tr('k0437'),()=>save(false)),agent?button(tr('k0438'),()=>save(true)):null,
            rec.key?danger(rec.builtin?tr('k0439'):tr('k0440'),remove):null))
        return
      }
      const query=input(tr('k0441')+label,args)
      const rows=stack()
      const preferred=agent?info.defaultAgent:info.defaultModel
      const draw=()=>{
        const filtered=list.filter(r=>print(r).toLowerCase().includes(query.value.toLowerCase()))
        rows.replaceChildren(...filtered.map(r=>card(row(name(r.name||r.model||r.key),code(r.key),filler(),r.builtin?small(tr('k0442')):null,
          r.subOnly?small(tr('k0362')):null,r.key===preferred?small(tr('k0443')):null,r.key===info[type]?code(tr('k0270')):null),
          agent?small(r.description||r.tools.join(' · ')):small([r.provider,r.style,r.model,r.vision?tr('k0444'):'',r.context+tr('k0445')].filter(Boolean).join(' · ')),
          row(agent&&!r.subOnly&&r.key!==info[type]&&r.selectable!==false?primary(tr('k0446'),()=>selectProfile(r.key)):null,
            action('edit',tr('k0447'),()=>open({edit:r.key})),action('copy',tr('k0448'),()=>open({edit:r.key,duplicate:true}),{showLabel:true,help:tr('k0449')}),
            agent?button('MCP · '+r.mcp.length,()=>open({edit:r.key,section:'mcp'})):null))))
        if(!filtered.length)rows.append(empty(tr('k0450')+label+tr('k0451')))
      }
      query.oninput=draw
      draw()
      show(!agent?small(tr('k1801')):null,row(query,primary(tr('k0434')+label,()=>open({edit:''}))),row(action('settings',tr('k0452'),()=>go('settings',{args:'models'}),{showLabel:true}),
        action('refresh',tr('k0453'),async()=>{await run('/reload');await open()},{showLabel:true})),rows)
    }
  }
  pages.agents=profilePage('agent')
  pages.models=profilePage('model')
  pages.mcp=async({call,go,show,live})=>{
    const {agent,agents}=await call('config/profiles')
    const {sources}=await call('config/mcpImportPreview')
    const source=select(sources),target=select(agents.map(a=>[a.key,a.name]),agent)
    const list=stack()
    let seq=0
    const preview=async()=>{
      if(!confirm(tr('k0454')))return
      const id=++seq
      const values={source:source.value,key:target.value,confirm:true}
      const r=await call('config/mcpImportPreview',values)
      if(id!==seq||!live())return
      const boxes=r.items.map(item=>check(item.name))
      const write=async()=>{
        const selected=r.items.filter((item,i)=>boxes[i].box.checked).map(item=>item.id)
        if(!selected.length)throw new Error(tr('k0455'))
        if(!confirm(tr('k0456')+selected.length+tr('k0457')+values.key+tr('k0458')))return
        await call('config/mcpImport',{...values,revision:r.revision,selected})
        await go('agents',{edit:values.key,section:'mcp'})
        notify(tr('k0459'))
      }
      list.replaceChildren(stack(r.errors?warn(r.errors+tr('k0460')):null,
        !r.items.length&&empty(tr('k0461')),r.items.map((item,i)=>{
          boxes[i].box.disabled=!!item.conflict||!item.id
          return stack(row(boxes[i].node,code(item.transport||item.preview?.transport||'—'),
            item.conflict&&small(tr('k0462')),item.problem&&warn(item.problem+' '+item.field)),
            small(item.source),item.warnings.map(warn),item.preview&&more(tr('k0463'),pre(item.preview)))
        }),r.items.length?primary(tr('k0464'),write):null))
    }
    source.onchange=target.onchange=()=>{seq++;list.replaceChildren()}
    show(small(tr('k0465')),
      card(title(tr('k0466')),row(field(tr('k0467'),source),field(tr('k0468'),target),button(tr('k0469'),preview)),list),
      agents.map(a=>choice(a.name+(a.key===agent?tr('k0470'):''),a.mcp.join(' · ')||tr('k0471'),
        ()=>go('agents',{edit:a.key,section:'mcp'}))),jump('runtime',tr('k0472')))
  }
})()
