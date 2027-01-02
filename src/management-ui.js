(() => {
  const tr=globalThis.__DSH_ICODE_I18N__.t
  const api=window.dshIcode
  if(!api?.isIcode)return
  const {pages,small,row,stack,card,title,pre,more,field,input,area,select,button,action,backTo,primary,danger,
    jump,notify,code,name,filler,choice,empty,warn,download,pick,check,control,columns,jsonValue,print}=api.panel
  const resultBox=(label,value)=>card(row(name(label),filler(),action('download',tr('k0497'),()=>download('icode.json',print(value),'application/json'))),pre(value))
  const getScopes=()=>[['workdir',tr('k0498')],['user',tr('k0499')]]
  const list=v=>v.split(/[\r\n,]+/).map(s=>s.trim()).filter(Boolean)

  pages.plugins=async ctx=>{
    const {args,call,show,go,run,scope='workdir',argv}=ctx
    if(ctx.job)return watch(ctx,ctx.job)
    const request=data=>call('manage/plugin',data)
    const back=()=>go('plugins',{scope})
    const backButton=()=>backTo(tr('k0061'),back)
    const change=command=>go('plugins',{scope,argv:command})
    const command=input(tr('k0500'),args)
    const submit=async()=>{
      if(command.value.trim())await go('plugins',{scope,args:command.value.trim()})
    }
    const editor=more(tr('k0501'),stack(small(tr('k0502')),
      row(command,button(tr('k0503'),submit)),pre('list --scope user\nshow example/demo\nconfigure example/demo --scope workdir --consumer Code --attach mcp=mcp/demo\ntest example/demo extension/demo')))
    if(args||argv){
      const verb=argv?.[0]||String(args||'').trim().split(/\s+/)[0]
      const output=['pack','export'].includes(verb)
      if(output&&!confirm(tr('k0504')+(args||print(argv))))return back()
      const data=await request({args,argv,confirm:output})
      if(data.job)return watch(ctx,data.job)
      if(data.handle){
        const plan=data.plan
        const commit=async()=>{
          if(!confirm(data.purpose==='test'?tr('k0505'):tr('k0506')))return
          const r=await request({handle:data.handle,digest:data.digest,confirm:true})
          if(r.job)return watch(ctx,r.job)
          show(row(backButton(),button(tr('k0453'),async()=>{await run('/reload');await back()})),resultBox(tr('k0507'),r.result))
        }
        show(row(backButton(),code(data.purpose),name(plan.plugin_id||verb)),
          small(data.cwd),warn(tr('k0508')),
          plan.grants_to_issue?.length?card(title(tr('k0509')),pre(plan.grants_to_issue)):null,
          plan.grants_to_revoke?.length?card(title(tr('k0510')),pre(plan.grants_to_revoke)):null,
          plan.diagnostics?.length?pre(plan.diagnostics):null,pre(plan),small(tr('k0511')+data.digest),
          row(primary(data.purpose==='test'?tr('k0512'):tr('k0513'),commit),button(tr('k0514'),back)))
      }else show(row(backButton(),editor),resultBox(tr('k0515'),data.result))
      return
    }
    const {result:data}=await request({argv:['list','--scope',scope]})
    const chooser=select(getScopes(),scope,()=>go('plugins',{scope:chooser.value}))
    const path=input(tr('k0516'))
    const ref=input(tr('k0517')),subdir=input(tr('k0518')),roots=input(tr('k0519'))
    const inactive=check(tr('k0520'))
    const sourceArgs=()=>[path.value.trim(),...(ref.value?['--ref',ref.value]:[]),
      ...(subdir.value?['--subdir',subdir.value]:[])]
    const install=()=>change(['install',...sourceArgs(),'--scope',scope,
      ...inactive.box.checked?['--inactive']:list(roots.value).flatMap(id=>['--select',id])])
    const installed=item=>{
      const id=item.plugin_id,settings=area(tr('k0521'),'{}',3)
      const consumer=input(tr('k0522'),item.extension_agent||'')
      const attach=input(tr('k0523')),detach=input(tr('k0524'))
      const test=input(tr('k0525'))
      const invoke=(op,...parts)=>change([op,id,'--scope',scope,...parts])
      const options=()=>{
        const parsed=jsonValue(settings.value,tr('k0526'),{})
        if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new Error(tr('k0526')+tr('k0289'))
        const values=Object.entries(parsed).flatMap(([k,v])=>['--set',k+'='+JSON.stringify(v)])
        return invoke('configure',...values,...consumer.value?['--consumer',consumer.value]:[],
          ...list(attach.value).flatMap(v=>['--attach',v]),...list(detach.value).flatMap(v=>['--detach',v]))
      }
      return card(row(name(id),small(item.version),filler(),code(item.status)),small(item.description),
        small(item.active_roots?.join(' · ')||tr('k0527')),
        row(button(tr('k0528'),()=>invoke('show')),button(tr('k0331'),()=>invoke('enable')),button(tr('k0529'),()=>invoke('disable')),
          button(tr('k0530'),()=>invoke('update')),button(tr('k0531'),()=>invoke('rollback')),danger(tr('k0532'),()=>invoke('uninstall'))),
        more(tr('k0533'),stack(field(tr('k0521'),settings),consumer,attach,detach,
          row(primary(tr('k0534'),options),button(tr('k0535'),()=>invoke('configure','--reset-settings'))),
          row(test,button(tr('k0536'),()=>change(['test',id,test.value.trim()]))))),more(tr('k0537'),pre(item)))
    }
    show(row(chooser,filler(),button(tr('k0538'),()=>change(['scopes'])),button(tr('k0453'),async()=>{await run('/reload');await back()})),
      card(title(tr('k0539')),row(path,pick(path)),more(tr('k0540'),stack(ref,subdir,roots,inactive.node)),
        row(primary(tr('k0541'),install),button(tr('k0542'),()=>change(['inspect',...sourceArgs()])),
          button(tr('k0543'),()=>change(['validate',...sourceArgs()])))),editor,
      title(tr('k0544')+data.plugins.length),data.plugins.length?data.plugins.map(installed):empty(tr('k0545')),
      data.diagnostics?.length?more(tr('k0546'),pre(data.diagnostics)):null)
  }

  async function watch(ctx,job){
    const {show,call,tick,go,live}=ctx
    const destination=ctx.name
    const backOpts={}
    if(ctx.scope)backOpts.scope=ctx.scope
    if(ctx.area)backOpts.area=ctx.area
    let ended=false,seq=0
    const read=async()=>{
      if(ended)return
      const id=++seq
      const data=await call('manage/poll',{job})
      if(ended||!live()||id!==seq||data.active)return
      ended=true
      show(row(backTo(tr('k0547'),()=>go(destination,backOpts))),data.cancelled?empty(tr('k0548')):resultBox(tr('k0549'),data.result))
    }
    show(card(title(tr('k0550')),small(tr('k0551')),
      row(danger(tr('k0552'),async()=>{
        if(!confirm(tr('k0553')))return
        await call('manage/cancel',{job})
        await read()
      }))))
    await read()
    if(!ended)tick(()=>!ended&&read(),900)
  }
  const jobs=async(ctx,area)=>{
    const entries=(await ctx.call('manage/jobs')).filter(j=>j.area===area)
    return entries.length?more(tr('k0554')+entries.length,stack(entries.reverse().map(j=>
      choice(j.op,j.active?tr('k0094'):tr('k0555'),()=>ctx.go(ctx.name,{job:j.id}))))):null
  }

  pages.sandbox=async ctx=>{
    if(ctx.job)return watch(ctx,ctx.job)
    const {call,show,go}=ctx
    const run=(op,extra)=>call('manage/run',{area:'sandbox',op,...extra})
    const [data,grants,info]=await Promise.all([
      run('status').catch(err=>({supported:false,error:err?.message||String(err)})),
      run('grants').catch(()=>[]),
      call('backend/info'),
    ])
    const sandboxStateLabel=st=>({
      active:tr('k1787'),
      inactive:tr('k1788'),
      disabled:tr('k0077'),
      degraded:tr('k1799'),
    })[String(st||'').toLowerCase()]||st||tr('k1788')
    const sandboxDetailText=raw=>{
      const text=String(raw||'').trim()
      if(!text)return ''
      if(text.toLowerCase()==='confinement works')return tr('k1797')
      if(text==='Not checked; the selected Shell backend starts on its first command.')return tr('k1798')
      return text
    }
    const sandbox=info?.sandbox||{state:'inactive',requested:false,mechanism:'',reasons:[]}
    const grantList=Array.isArray(grants)?grants:[]
    const eventList=Array.isArray(data?.events)?data.events:[]
    const backends=data?.backends&&typeof data.backends==='object'?data.backends:{}
    const backendChoices=[['process',tr('k1778')],['jiuwenbox',tr('k1779')]]
    const currentBackend=data?.selected_backend&&['process','jiuwenbox'].includes(data.selected_backend)
      ?data.selected_backend:'process'
    const backendPicker=select(backendChoices,currentBackend)
    const enabledNext=Boolean(data?.enabled_at_next_start||data?.selected_enabled)
    const activeNow=sandbox.state==='active'||Boolean(data?.active_in_this_process)
    const needsRestart=enabledNext!==activeNow
    const applyToggle=async enable=>{
      const chosen=backendPicker.value||'process'
      const values=enable
        ?{'sandbox.backend':chosen,'sandbox.enabled':true,'sandbox.files.enabled':chosen==='process'}
        :{'sandbox.enabled':false,'sandbox.files.enabled':false}
      const settings=await call('config/settings')
      await call('config/saveSettings',{updates:values,revision:settings.revision,confirm:true})
      await go('sandbox')
      notify(enable?tr('k1780')+chosen+tr('k1781'):tr('k1782'))
    }
    const restartBackend=async()=>{
      if(!confirm(tr('k1783')))return
      const res=await call('bridge/restartWorker',{})
      const st=sandboxStateLabel(res?.sandbox?.state||'inactive')
      await go('sandbox')
      notify(tr('k1784')+st)
    }
    const probe=async()=>{
      if(!confirm(tr('k0556')))return
      const r=await run('probe',{confirm:true,background:true})
      await go('sandbox',{job:r.job})
    }
    show(row(name(tr('k0557')),code(sandboxStateLabel(sandbox.state)),small(sandboxDetailText(sandbox.mechanism)),filler(),jump('settings',tr('k0558'),{filter:'sandbox.'})),
      sandbox.requested&&sandbox.state!=='active'?warn(tr('k0559')):null,
      needsRestart?warn(tr('k1785')):null,
      (sandbox.reasons||[]).map(reason=>small(sandboxDetailText(reason))),small(tr('k0560')),
      card(
        row(name(tr('k1786')),filler(),code(activeNow?tr('k1787'):tr('k1788'))),
        row(backendPicker,
          enabledNext
            ?danger(tr('k1789'),()=>applyToggle(false))
            :primary(tr('k1790'),()=>applyToggle(true)),
          needsRestart
            ?primary(tr('k1791'),restartBackend)
            :button(tr('k1792'),restartBackend))),
      row(name(tr('k0561')),code(data?.selected_backend||tr('k0562'))),
      Object.entries(backends).map(([key,r])=>card(row(name(key),code(r.supported?tr('k0563'):tr('k0564'))),
        small(sandboxDetailText(r.live_check||r.mechanism)))),more(tr('k0565'),pre(data)),
      row(button(tr('k0566'),probe),jump('approval')),await jobs(ctx,'sandbox'),
      eventList.length?card(title(tr('k1793')),pre(eventList)):null,
      title(tr('k0567')),grantList.length?grantList.map(g=>card(row(code(g.kind),name(g.path),filler(),
        danger(tr('k0568'),async()=>{
          if(!confirm(tr('k0569')+g.id+tr('k0432')))return
          const out=await run('grants',{revoke:g.id,confirm:true})
          if(!out.revoked)throw new Error(print(out))
          await go('sandbox')
        })),more(tr('k0570'),pre(g)))):empty(tr('k0571')))
  }

  pages.grants=async ctx=>{
    if(ctx.job)return watch(ctx,ctx.job)
    const {show,call,go,scope='all',area='approval'}=ctx
    const baseline=area==='baseline'
    const load=(op,more)=>call('manage/run',{area,op,scope,...more})
    const rows=await load('list')
    const selected=select([['all',tr('k0572')],['session',tr('k0573')],['workdir',tr('k0574')],['workspace',tr('k0575')]],
      scope,()=>go('grants',{area,scope:selected.value}))
    const submit=async(op,values={})=>{
      const text={clear:tr('k0576'),revoke:tr('k0577'),activate:tr('k0578'),learn:tr('k0579')}
      if(!confirm(text[op]+tr('k0580')+(values.id||selected.selectedOptions[0].textContent)))return
      const r=await load(op,{confirm:true,background:op==='learn',...values})
      if(r?.job)return go('grants',{job:r.job,area})
      await go('grants',{area,scope})
      notify(typeof r==='string'?r:tr('k0581'))
    }
    const anchors=select([['both',tr('k0582')],['call',tr('k0583')],['query',tr('k0584')]])
    show(row(button(tr('k0585'),()=>go('grants'),!baseline?'di-primary':''),
      button(tr('k0586'),()=>go('grants',{area:'baseline'}),baseline?'di-primary':''),filler(),jump('approval')),
      row(baseline?small(tr('k0587')):null,selected,!baseline&&rows.length?
        danger(tr('k0588'),()=>submit('clear',{all:scope==='all'})):null),
      baseline?row(anchors,button(tr('k0589'),()=>submit('learn',{anchors:anchors.value}))):null,await jobs(ctx,'baseline'),
      rows.length?rows.map(r=>{
        const selector=input(tr('k0590'))
        return card(row(code(r.scope||r.status),name(r.id)),pre(r),row(
          baseline?selector:null,baseline?button(tr('k0591'),()=>submit('activate',{id:r.id,selector:selector.value})):null,
          danger(tr('k0568'),()=>submit('revoke',{id:r.id}))))
      }):empty(tr('k0592')))
  }

  pages.rsi=async ctx=>{
    if(ctx.job)return watch(ctx,ctx.job)
    const {call,show,go}=ctx
    const rpc=(op,data)=>call('manage/run',{area:'rsi',op,...data})
    const items=await rpc('list')
    const act=async(op,values={})=>{
      if(['get','tree','dataset'].includes(op)){
        const data=await rpc(op,values)
        return show(row(backTo(tr('k0547'),()=>go('rsi'))),resultBox('RSI · '+op,data))
      }
      const live=Boolean(values.agent||values.profile)
      if(!confirm(tr('k0593')+op+tr('k0432')+(live?tr('k0594'):'')+'\n'+print(values)))return
      const background=['eval','optimize','start','install'].includes(op)
      const data=await rpc(op,{...values,live,confirm:true,background})
      if(data.job)return go('rsi',{job:data.job})
      await go('rsi')
      notify(typeof data==='string'?data:tr('k0595'))
    }
    const dataset=input(tr('k0596'))
    const label=input(tr('k0597')),instructions=area(tr('k0598'),'',3),max=input(tr('k0599'),'2','number')
    const start=()=>act('create',{name:label.value,dataset:dataset.value,instruction:instructions.value,'max-iterations':max.value})
    const settings=(id='',op='eval')=>{
      const config={agent:tr('k0600'),profile:tr('k0601'),model:tr('k0602'),'optimizer-model':tr('k0603'),
        timeout:tr('k0604'),out:tr('k0605'),epochs:tr('k0606'),candidate:tr('k0607'),'user-dir':tr('k0608')}
      const keys={eval:['agent','profile','model','timeout','out'],optimize:['agent','profile','model','optimizer-model','timeout','epochs'],
        install:['out','user-dir','candidate']}[op]
      const cells=Object.fromEntries(keys.map(k=>[k,control(config[k],'')]))
      const force=check(tr('k0609'))
      const submit=()=>{
        const values=Object.fromEntries(keys.map(k=>[k,cells[k].read()]))
        if(op==='eval')Object.assign(values,id?{task:id}:{dataset:dataset.value},{stub:!(values.agent||values.profile)})
        if(op==='install')values.force=force.box.checked
        return act(op,{id,...values})
      }
      return more({eval:tr('k0610'),optimize:tr('k0611'),install:tr('k0612')}[op],stack(
        op==='install'?force.node:warn(tr('k0613')),
        columns(keys.map(k=>cells[k].node)),row(primary(tr('k0614'),submit))))
    }
    show(card(title(tr('k0615')),label,instructions,field(tr('k0599'),max),dataset,row(
      primary(tr('k0616'),start),button(tr('k0617'),()=>act('dataset',{path:dataset.value}))),settings()),
      await jobs(ctx,'rsi'),title(tr('k0618')+items.length),items.map(r=>{
        const id=r.task_id
        return card(row(name(r.name),code(r.status),filler(),small(id)),
          row(button(tr('k0619'),()=>act('get',{id})),button(tr('k0620'),()=>act('tree',{id})),
            button(tr('k0621'),()=>act('start',{id})),danger(tr('k0622'),()=>act('delete',{id}))),
          settings(id),settings(id,'optimize'),settings(id,'install'))
      }))
  }
})()
