(() => {
  const api=window.dshIcode
  if(!api?.isIcode)return
  const {pages,small,row,stack,card,title,pre,more,field,input,area,select,button,action,backTo,primary,danger,
    jump,notify,code,name,filler,choice,empty,warn,download,pick,check,control,columns,jsonValue}=api.panel
  const print=value=>JSON.stringify(value,null,2)
  const resultBox=(label,value)=>card(row(name(label),filler(),action('download','下载 JSON',()=>download('icode.json',print(value)))),pre(value))
  const scopes=[['workdir','当前工作目录'],['user','用户全局']]
  const list=v=>v.split(/[\r\n,]+/).map(s=>s.trim()).filter(Boolean)

  pages.plugins=async ctx=>{
    const {args,call,show,go,run,scope='workdir',argv}=ctx
    if(ctx.job)return watch(ctx,ctx.job)
    const request=data=>call('manage/plugin',data)
    const back=()=>go('plugins',{scope})
    const backButton=()=>backTo('插件管理',back)
    const change=command=>go('plugins',{scope,argv:command})
    const command=input('iCode 插件子命令',args)
    const submit=async()=>{
      if(command.value.trim())await go('plugins',{scope,args:command.value.trim()})
    }
    const editor=more('插件子命令',stack(small('支持 /plugins 后的原生参数，包括 configure、import、export、pack、test 和 show --receipt。'),
      row(command,button('提交命令',submit)),pre('list --scope user\nshow example/demo\nconfigure example/demo --scope workdir --consumer Code --attach mcp=mcp/demo\ntest example/demo extension/demo')))
    if(args||argv){
      const verb=argv?.[0]||args.split(/\s+/)[0]
      const output=['pack','export'].includes(verb)
      if(output&&!confirm('确认按此命令将插件导出到本机？\n'+(args||print(argv))))return back()
      const data=await request({args,argv,confirm:output})
      if(data.job)return watch(ctx,data.job)
      if(data.handle){
        const plan=data.plan
        const commit=async()=>{
          if(!confirm(data.purpose==='test'?'允许在当前工作目录执行本次组件测试？':'确认应用所示 iCode 插件计划与授权？'))return
          const r=await request({handle:data.handle,digest:data.digest,confirm:true})
          if(r.job)return watch(ctx,r.job)
          show(row(backButton(),button('重载当前会话',()=>run('/reload'))),resultBox('执行结果',r.result))
        }
        show(row(backButton(),code(data.purpose),name(plan.plugin_id||verb)),
          small(data.cwd),warn('请核对来源、文件、组件和授权。确认操作将在 iCode 中生效。'),
          plan.grants_to_issue?.length?card(title('将授予'),pre(plan.grants_to_issue)):null,
          plan.grants_to_revoke?.length?card(title('将撤销'),pre(plan.grants_to_revoke)):null,
          plan.diagnostics?.length?pre(plan.diagnostics):null,pre(plan),small('计划摘要 · '+data.digest),
          row(primary(data.purpose==='test'?'确认测试':'确认应用',commit),button('放弃',back)))
      }else show(row(backButton(),editor),resultBox('操作结果',data.result))
      return
    }
    const {result:data}=await request({argv:['list','--scope',scope]})
    const chooser=select(scopes,scope,()=>go('plugins',{scope:chooser.value}))
    const path=input('插件目录、ZIP 或 Git 地址')
    const ref=input('Git 引用'),subdir=input('子目录'),roots=input('组件 ID，逗号分隔')
    const inactive=check('仅安装，暂不激活')
    const sourceArgs=()=>[path.value.trim(),...(ref.value?['--ref',ref.value]:[]),
      ...(subdir.value?['--subdir',subdir.value]:[])]
    const install=()=>change(['install',...sourceArgs(),'--scope',scope,
      ...inactive.box.checked?['--inactive']:list(roots.value).flatMap(id=>['--select',id])])
    const installed=item=>{
      const id=item.plugin_id,settings=area('设置 JSON','{}',3)
      const consumer=input('使用方 Agent 名称',item.extension_agent||'')
      const attach=input('挂载，例如 mcp=mcp/demo'),detach=input('解除挂载')
      const test=input('组件 ID')
      const invoke=(op,...parts)=>change([op,id,'--scope',scope,...parts])
      const options=()=>{
        const values=Object.entries(jsonValue(settings.value,'插件设置',{})).flatMap(([k,v])=>['--set',k+'='+print(v)])
        return invoke('configure',...values,...consumer.value?['--consumer',consumer.value]:[],
          ...list(attach.value).flatMap(v=>['--attach',v]),...list(detach.value).flatMap(v=>['--detach',v]))
      }
      return card(row(name(id),small(item.version),filler(),code(item.status)),small(item.description),
        small(item.active_roots?.join(' · ')||'没有已激活组件'),
        row(button('查看详情',()=>invoke('show')),button('启用',()=>invoke('enable')),button('禁用',()=>invoke('disable')),
          button('更新',()=>invoke('update')),button('回退',()=>invoke('rollback')),danger('卸载',()=>invoke('uninstall'))),
        more('配置与组件测试',stack(field('设置 JSON',settings),consumer,attach,detach,
          row(primary('预览更改',options),button('重置设置',()=>invoke('configure','--reset-settings'))),
          row(test,button('测试组件',()=>change(['test',id,test.value.trim()]))))),more('插件信息',pre(item)))
    }
    show(row(chooser,filler(),button('所有范围',()=>change(['scopes'])),button('重载当前会话',()=>run('/reload'))),
      card(title('添加 iCode 插件'),row(path,pick(path)),more('来源和激活选项',stack(ref,subdir,roots,inactive.node)),
        row(primary('预览安装',install),button('检查清单',()=>change(['inspect',...sourceArgs()])),
          button('校验',()=>change(['validate',...sourceArgs()])))),editor,
      title('已安装 · '+data.plugins.length),data.plugins.length?data.plugins.map(installed):empty('此范围暂无插件。'),
      data.diagnostics?.length?more('诊断',pre(data.diagnostics)):null)
  }

  async function watch(ctx,job){
    const {show,call,tick,go}=ctx
    const destination=ctx.name
    let ended=false
    const read=async()=>{
      if(ended)return
      const data=await call('manage/poll',{job})
      if(data.active)return
      ended=true
      show(row(backTo('返回',()=>go(destination))),data.cancelled?empty('任务已取消。'):resultBox('任务结果',data.result))
    }
    show(card(title('iCode 正在执行'),small('关闭面板后可返回查看结果。'),
      row(danger('停止管理任务',async()=>{
        if(!confirm('确认中断本次管理操作？'))return
        await call('manage/cancel',{job})
        await read()
      }))))
    await read()
    tick(read,900)
  }
  const jobs=async(ctx,area)=>{
    const entries=(await ctx.call('manage/jobs')).filter(j=>j.area===area)
    return entries.length?more('任务记录 · '+entries.length,stack(entries.reverse().map(j=>
      choice(j.op,j.active?'运行中':'查看结果',()=>ctx.go(ctx.name,{job:j.id}))))):null
  }

  pages.sandbox=async ctx=>{
    if(ctx.job)return watch(ctx,ctx.job)
    const {call,show,go}=ctx
    const run=(op,extra)=>call('manage/run',{area:'sandbox',op,...extra})
    const [data,grants,{sandbox}]=await Promise.all([run('status'),run('grants'),call('backend/info')])
    const probe=async()=>{
      if(!confirm('使用 iCode 原生沙箱检查启动受限的测试进程？'))return
      const r=await run('probe',{confirm:true,background:true})
      await go('sandbox',{job:r.job})
    }
    show(row(name('iCode 当前进程'),code(sandbox.state),small(sandbox.mechanism||''),filler(),jump('settings','沙箱设置',{filter:'sandbox.'})),
      sandbox.requested&&sandbox.state!=='active'?warn('已请求沙箱，当前进程的限制未完全生效。'):null,
      sandbox.reasons.map(reason=>small(reason)),small('沙箱启动策略在下次启动时加载。DSH 插件工具和手动终端由 DSH 进程托管。'),
      row(name('进程沙箱后端'),code(data.selected_backend||'未选择')),
      Object.entries(data.backends||{}).map(([key,r])=>card(row(name(key),code(r.supported?'平台可用':'平台不可用')),
        small(r.live_check||r.mechanism))),more('完整状态与会话事件',pre(data)),
      row(button('检查进程沙箱',probe),jump('approval')),await jobs(ctx,'sandbox'),
      title('持久授权'),grants.length?grants.map(g=>card(row(code(g.kind),name(g.path),filler(),
        danger('撤销',async()=>{
          if(!confirm('撤销沙箱授权 '+g.id+'？'))return
          const out=await run('grants',{revoke:g.id,confirm:true})
          if(!out.revoked)throw new Error(print(out))
          await go('sandbox')
        })),more('授权详情',pre(g)))):empty('没有持久授权。'))
  }

  pages.grants=async ctx=>{
    if(ctx.job)return watch(ctx,ctx.job)
    const {show,call,go,scope='all',area='approval'}=ctx
    const baseline=area==='baseline'
    const load=(op,more)=>call('manage/run',{area,op,scope,...more})
    const rows=await load('list')
    const selected=select([['all','全部范围'],['session','当前会话'],['workdir','当前目录'],['workspace','当前工作区']],
      scope,()=>go('grants',{area,scope:selected.value}))
    const submit=async(op,values={})=>{
      const text={clear:'清除当前筛选范围的已记忆授权',revoke:'撤销此授权',activate:'激活审批规则',learn:'使用当前模型分析此会话的授权记录'}
      if(!confirm(text[op]+'？\n'+(values.id||selected.selectedOptions[0].textContent)))return
      const r=await load(op,{confirm:true,background:op==='learn',...values})
      if(r?.job)return go('grants',{job:r.job,area})
      await go('grants',{area,scope})
      notify(typeof r==='string'?r:'已完成')
    }
    const anchors=select([['both','问题与调用'],['call','工具调用'],['query','问题']])
    show(row(button('记忆授权',()=>go('grants'),!baseline?'di-primary':''),
      button('审批基线',()=>go('grants',{area:'baseline'}),baseline?'di-primary':''),filler(),jump('approval')),
      row(baseline?small('应用范围'):null,selected,!baseline&&rows.length?
        danger('清除所选范围',()=>submit('clear',{all:scope==='all'})):null),
      baseline?row(anchors,button('从当前会话学习',()=>submit('learn',{anchors:anchors.value}))):null,await jobs(ctx,'baseline'),
      rows.length?rows.map(r=>{
        const selector=input('可选规则选择器')
        return card(row(code(r.scope||r.status),name(r.id)),pre(r),row(
          baseline?selector:null,baseline?button('激活',()=>submit('activate',{id:r.id,selector:selector.value})):null,
          danger('撤销',()=>submit('revoke',{id:r.id}))))
      }):empty('暂无记录。'))
  }

  pages.rsi=async ctx=>{
    if(ctx.job)return watch(ctx,ctx.job)
    const {call,show,go}=ctx
    const rpc=(op,data)=>call('manage/run',{area:'rsi',op,...data})
    const items=await rpc('list')
    const act=async(op,values={})=>{
      if(['get','tree','dataset'].includes(op)){
        const data=await rpc(op,values)
        return show(row(backTo('返回',()=>go('rsi'))),resultBox('RSI · '+op,data))
      }
      const live=Boolean(values.agent||values.profile)
      if(!confirm('确认执行 iCode RSI '+op+'？'+(live?'\n真实评测由 iCode 免审批运行，请只使用可信数据集和项目。':'')+'\n'+print(values)))return
      const background=['eval','optimize','start','install'].includes(op)
      const data=await rpc(op,{...values,live,confirm:true,background})
      if(data.job)return go('rsi',{job:data.job})
      await go('rsi')
      notify(typeof data==='string'?data:'操作已完成')
    }
    const dataset=input('数据集 JSON 路径')
    const label=input('任务名称'),instructions=area('优化说明','',3),max=input('模拟迭代次数','2','number')
    const start=()=>act('create',{name:label.value,dataset:dataset.value,instruction:instructions.value,'max-iterations':max.value})
    const settings=(id='',op='eval')=>{
      const config={agent:'原生 Agent 名称',profile:'Agent YAML 路径',model:'评测模型','optimizer-model':'优化模型',
        timeout:'每例超时（秒）',out:'输出路径',epochs:'优化轮数',candidate:'候选 ID','user-dir':'另存到指定用户 Agent 目录'}
      const keys={eval:['agent','profile','model','timeout','out'],optimize:['agent','profile','model','optimizer-model','timeout','epochs'],
        install:['out','user-dir','candidate']}[op]
      const cells=Object.fromEntries(keys.map(k=>[k,control(config[k],'')]))
      const force=check('允许覆盖目标文件')
      const submit=()=>{
        const values=Object.fromEntries(keys.map(k=>[k,cells[k].read()]))
        if(op==='eval')Object.assign(values,id?{task:id}:{dataset:dataset.value},{stub:!(values.agent||values.profile)})
        if(op==='install')values.force=force.box.checked
        return act(op,{id,...values})
      }
      return more({eval:'运行评测',optimize:'优化候选',install:'导出候选 Agent'}[op],stack(
        op==='install'?force.node:warn('留空 Agent 和配置文件可使用样例数据。指定真实 Agent 时，iCode 将免审批运行数据集。'),
        columns(keys.map(k=>cells[k].node)),row(primary('执行',submit))))
    }
    show(card(title('任务与数据集'),label,instructions,field('模拟迭代次数',max),dataset,row(
      primary('创建任务',start),button('检查数据集',()=>act('dataset',{path:dataset.value}))),settings()),
      await jobs(ctx,'rsi'),title('RSI 任务 · '+items.length),items.map(r=>{
        const id=r.task_id
        return card(row(name(r.name),code(r.status),filler(),small(id)),
          row(button('详情',()=>act('get',{id})),button('演化树',()=>act('tree',{id})),
            button('模拟运行',()=>act('start',{id})),danger('删除任务',()=>act('delete',{id}))),
          settings(id),settings(id,'optimize'),settings(id,'install'))
      }))
  }
})()
