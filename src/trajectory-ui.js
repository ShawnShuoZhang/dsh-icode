// Keep iCode's measured and estimated values distinct. The normal trace never
// fetches the original session document, even for a saved conversation.
(() => {
  const api=window.dshIcode
  if(!api?.isIcode)return
  const {pages,action,copyButton,download,notify,e,p,small,row,stack,card,title,pre,more,input,
    button,primary,empty,warn,code,name,filler,tiles,stat,table,fmt}=api.panel
  const buckets={model:'模型',tools:'工具',wait:'等待',idle:'空闲'}
  const rules={'unverified-change':'变更缺少验证','repeated-read':'重复读取',
    'failed-attempt-critical-path':'失败的尝试占用关键路径','retry-token-amplification':'重试增加令牌用量',
    'net-zero-churn':'反复修改后内容未变','approval-blocking-share':'等待审批耗时较长',
    'context-carrying-load':'重复携带的上下文'}
  const labels={count:'数量',verifies:'验证成功',verify_attempts:'尝试验证',unclassified_shell:'未分类命令',
    last_verify_turn:'上次验证轮次',result_tokens:'结果 Token',tokens:'Token',requests:'请求次数',
    load:'累计负载',origin_turn:'来源轮次'}
  const coverage=value=>({exact:'精确',estimated:'估算',missing:'缺失',unresolved:'无法确定'})[value]||value
  function findingMetric([key,value],precision){
    if(key==='percentage')return small('占比 '+fmt(value)+'%')
    if(key==='duration_ms')return small('耗时 ',duration({value:value*1e6,precision}))
    if(key.endsWith('_ns'))return small(key+' ',duration({value,precision}))
    return small((labels[key]||key)+' '+fmt(value))
  }
  function measure(m,format){
    const known=m?.value!=null&&!['unresolved','missing'].includes(m.precision)
    return e('span',{title:m?.reason||''},known?(m.precision==='estimated'?'约 ':'')+format(m.value):'—')
  }
  function duration(m){
    return measure(m,n=>n===0?'0 ms':n<1000000?'<1 ms':n<1e9?Math.round(n/1e6)+' ms':
      n<60e9?(n/1e9).toFixed(2)+' s':Math.floor(n/60e9)+' 分 '+Math.floor(n/1e9%60)+' 秒')
  }
  function times(m){
    const bar=e('div',{class:'di-usage-time','aria-hidden':'true'})
    const keys=row()
    for(const [bucket,label] of Object.entries(buckets)){
      const value=m.wall_time_ns?.[bucket]
      if(value?.value>0)bar.append(e('span',{'data-bucket':bucket,style:'flex:'+value.value}))
      keys.append(small(e('i',{'data-bucket':bucket}),label+' ',duration(value)))
    }
    return stack(bar,keys)
  }
  function totals(m){
    return tiles([stat('总耗时',duration(m.elapsed_ns)),stat('响应关键路径',duration(m.response_cp_ns)),
      stat('计算关键路径',duration(m.compute_cp_ns)),stat('并行节省',duration(m.overlap_gain_ns))])
  }
  function records(label,obj){
    if(!obj||!Object.keys(obj).length)return null
    const block=more(label)
    block.ontoggle=()=>{if(block.open&&block.childElementCount===1)block.append(pre(obj))}
    return block
  }
  function turnDetails(r){
    const m=r.metrics
    const waits=(group,label)=>Object.entries(group||{}).sort((a,b)=>b[1]-a[1]).map(([key,value])=>
      row(small(label),code(key),duration({value,precision:r.precision})))
    return card(totals(m),times(m),row(small('并行度 '),measure(m.parallelism,v=>v.toFixed(2)),
      small('令牌 '),measure(m.usage_tokens,fmt),r.retries>0&&code('重试 '+r.retries+' 次')),
      waits(r.tools,'关键路径上的工具'),waits(r.servers,'关键路径上的 MCP 服务'))
  }
  function insights(data,turns){
    const overview=data.overview
    if(!overview)return []
    const focus=n=>{
      const block=turns.get(n)
      if(!block)return
      block.open=true
      block.querySelector('summary').focus({preventScroll:true})
      block.scrollIntoView({block:'start'})
    }
    const jumps=[]
    for(const [label,metric] of [['耗时最长',m=>m.elapsed_ns],['等待最久',m=>m.wall_time_ns?.wait],
      ['计算关键路径最长',m=>m.compute_cp_ns]]){
      let best,value=0
      for(const t of data.turns){
        const m=metric(t.metrics)
        if(turns.has(t.number)&&m?.value>value){best=t;value=m.value}
      }
      if(best)jumps.push(button([label+' · 第 '+best.number+' 轮　',duration(metric(best.metrics))],()=>focus(best.number)))
    }
    const rows=(data.findings||[]).map(r=>{
      const n=r.turn_number
      const level=code(({error:'错误',warning:'警告',info:'提示'})[r.severity]||r.severity)
      level.dataset.severity=r.severity
      const label=name(rules[r.rule_id]||r.rule_id)
      label.title=r.rule_id
      return row(level,label,...r.detail_args.map(pair=>findingMetric(pair,r.precision)),filler(),
        turns.has(n)&&button('定位第 '+n+' 轮',()=>focus(n)))
    })
    const stats=(label,groups)=>groups?.length?more(label,table(['名称','调用','中位耗时','P95 耗时'],
      groups.map(g=>[g.label,fmt(g.calls),duration(g.median),duration(g.p95)]))):null
    return [totals(overview),card(title('耗时分布'),times(overview),
      small('按实际经过时间分摊，重叠区间只计算一次。约值来自 iCode 估算，缺失数据以 — 标记。')),
      title('分析与定位'),jumps.length?row(jumps):null,...rows,
      stats('工具耗时',data.tools),stats('MCP 服务耗时',data.servers),
      data.skills?.length?more('技能使用',table(['名称','加载次数','涉及轮次'],data.skills.map(s=>[s.label,s.calls,s.turns]))):null]
  }
  function archive(ctx){
    const host=stack()
    const hide=()=>{host.hidden=true;host.replaceChildren()}
    async function reveal(){
      if(!confirm('原始 session.json 可能包含完整消息、文件内容、工具输出和私人信息。确认只读查看本会话的存档？'))return
      const {id}=await ctx.session('identity')
      const query=input('在完整存档中查找','','search')
      const panel=pre('','di-session-data')
      const actions=row(),status=small()
      let revision,page=0,after=0,seq=0
      async function read(params){
        const turn=++seq
        const result=await ctx.call('icode/trace',{format:'session',id,confirm:true,revision,...params})
        if(turn!==seq||!ctx.live())return
        if(result.missing){status.textContent='未找到匹配内容';return}
        revision=result.revision
        page=result.page
        after=result.after
        const {content,mark,pages,path}=result
        panel.textContent=content
        panel.scrollTop=0
        status.textContent='第 '+(page+1)+' / '+pages+' 页 · '+fmt(result.bytes)+' 字节'
        actions.replaceChildren(...[
          page>0&&action('chevron-left','上一页',()=>read({page:page-1})),
          page+1<pages&&action('chevron-right','下一页',()=>read({page:page+1})),
          copyButton('复制存档路径',path,{help:'复制存档路径 · '+path}),action('close','关闭存档',()=>{seq++;hide()}),
        ].filter(Boolean))
        host.replaceChildren(title('原始会话数据 · 只读'),small(path),row(query,search),row(status,filler(),actions),panel)
        host.hidden=false
        if(mark>=0){
          const hit=e('mark',{},params.search)
          panel.replaceChildren(content.slice(0,mark),hit,content.slice(mark+params.search.length))
          hit.scrollIntoView({block:'center'})
        }
      }
      const search=primary('查找下一处',()=>query.value&&read({search:query.value,after}))
      query.oninput=()=>{after=0}
      query.onkeydown=ev=>{if(ev.key==='Enter'&&!ev.isComposing){ev.preventDefault();search.click()}}
      await read({page:0})
    }
    hide()
    return {host,reveal}
  }
  // Keep inspection and download choices off the reading surface. Use the
  // same anchored menus, focus handling and themed icons as the DSH sidebar.
  let traceMenus
  api.panel.installTraceMenus=({createElement:h,useState,useRef},{createRoot},ui)=>{
    function Menu({label,short,icon,options,ctx}){
      const [open,setOpen]=useState(false)
      const trigger=useRef(null)
      const items=options.map(([id,label,Icon])=>({id,label,icon:h(Icon,{size:15})}))
      const select=async id=>{
        setOpen(false)
        trigger.current?.focus({preventScroll:true})
        if(!ctx.live())return
        ctx.errorBar.hidden=true
        try{await options.find(item=>item[0]===id)[3]()}
        catch(err){if(ctx.live())api.panel.error(err,ctx)}
      }
      return h(ui.Menu,{open,portal:true,side:'bottom',autoFocus:true,items,onSelect:select,onClose:()=>setOpen(false),
        anchor:h('button',{type:'button',ref:trigger,className:'di-trace-menu',title:label,'aria-label':label,
          'aria-haspopup':'menu','aria-expanded':open,onClick:()=>setOpen(v=>!v)},h(icon,{size:16}),h('span',null,short))})
    }
    traceMenus=(ctx,original,formats,exportFile)=>{
      const host=e('span',{class:'di-trace-actions'})
      const root=createRoot(host)
      ctx.signal.addEventListener('abort',()=>queueMicrotask(()=>root.unmount()),{once:true})
      const icons={json:ui.IconCodeOutlineRegular,perfetto:ui.IconGaugeOutlineRegular,turns:ui.IconFlatListOutlineRegular,
        csv:ui.IconDatabaseOutlineRegular,'findings-csv':ui.IconInspectOutlineRegular}
      const downloads=formats.map(([id,label])=>[id,label,icons[id],()=>exportFile(id)])
      const render=inspect=>{
        const details=[inspect&&['requests','DSH 轨迹',ui.IconInspectOutlineRegular,inspect],
          original&&['raw','查看 session.json',ui.IconCodeOutlineRegular,original.reveal],
          !ctx.flow&&['log','会话日志',ui.IconFlatListOutlineRegular,()=>ctx.go('export')]].filter(Boolean)
        root.render(h('span',{className:'di-row'},
          details.length>0&&h(Menu,{ctx,label:'轨迹明细',short:'明细',icon:ui.IconInspectOutlineRegular,options:details}),
          downloads.length>0&&h(Menu,{ctx,label:'导出执行轨迹',short:'导出',icon:ui.IconDownloadOutlineRegular,options:downloads})))
      }
      if(ctx.tab)api.panel.observeDetails(ctx.sessionId,ctx.signal,render)
      else render(null)
      return host
    }
  }
  pages.trajectory=async ctx=>{
    const {call,show,sessionId,flow}=ctx
    const fetchData=format=>call(flow?'workflow/trace':'icode/trace',{id:flow,format})
    const result=flow?{available:true,...JSON.parse((await fetchData('json')).content)}:await fetchData()
    const formats=[['json','分析 JSON'],['perfetto','Perfetto']]
    if(!flow)formats.push(['turns','轮次 JSON'],['csv','指标 CSV'],['findings-csv','问题 CSV'])
    const exportFile=async format=>{
      const file=await fetchData(format)
      download('icode-'+(flow||sessionId)+'-'+format+(format.endsWith('csv')?'.csv':'.json'),file.content)
      if(file.incomplete)notify('部分原生事件缺失，导出数据可能不完整')
    }
    let data,problem
    if(!flow&&result.available){
      try{data=await fetchData('dashboard')}catch(err){problem=err.message}
    }
    const turns=new Map()
    const metrics=new Map((data?.turns||[]).map(r=>[r.number,r]))
    const list=(result.turns||[]).map((r,i)=>{
      const n=r.turnNumber??r.turn_number??i+1
      const detail=metrics.get(n)
      const summary=['第 '+n+' 轮　',detail?duration(detail.metrics.elapsed_ns):coverage(r.coverage)||'记录']
      const block=more(summary)
      block.className='di-trace-turn'
      block.dataset.turn=String(n)
      block.ontoggle=()=>{
        if(block.open&&block.childElementCount===1){
          if(detail)block.append(turnDetails(detail))
          block.append(records('轮次数据',r))
        }
      }
      turns.set(n,block)
      return block
    })
    if(!ctx.live())return
    const original=!flow&&result.sessionId?archive(ctx):null
    const toolbar=row(row(name(flow?'工作流运行':'执行概览'),!flow&&small(list.length+' 轮')),filler(),
      traceMenus(ctx,original,result.available?formats:[],exportFile))
    toolbar.classList.add('di-trace-toolbar')
    show(toolbar,original?.host,
      !result.available?empty('尚无轨迹事件。先执行一个任务。'):null,problem&&warn(problem),
      data?.incomplete&&warn('原生轨迹中有事件缺失，部分分析可能不完整。'),
      data?insights(data,turns):null,
      row(title('轮次记录'),code(coverage(result.coverage)||'iCode'),small('事件缺口 · '+(result.gapCount||0))),
      list,(result.workflow_runs||[]).map((run,i)=>records(['运行 '+(i+1)+'　',duration(run.elapsed_ns)],run)),
      records('会话层事件',result.sessionLevel),records('已撤销的轮次',result.supersededTurns),
      records('其他执行',result.unassignedPasses),records('完整轨迹数据',result))
  }
})()
