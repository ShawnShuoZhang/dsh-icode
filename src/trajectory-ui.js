// Keep iCode's measured and estimated values distinct. The normal trace never
// fetches the original session document, even for a saved conversation.
(() => {
  const tr=globalThis.__DSH_ICODE_I18N__.t
  const api=window.dshIcode
  if(!api?.isIcode)return
  const {pages,action,copyButton,download,notify,e,p,small,row,stack,card,title,pre,more,input,
    button,primary,empty,warn,code,name,filler,tiles,stat,table,fmt,lazyMap}=api.panel
  const buckets=lazyMap({model:()=>tr('k0266'),tools:()=>tr('k0390'),wait:()=>tr('k1286'),idle:()=>tr('k0746')})
  const rules=lazyMap({'unverified-change':()=>tr('k1287'),'repeated-read':()=>tr('k1288'),
    'failed-attempt-critical-path':()=>tr('k1289'),'retry-token-amplification':()=>tr('k1290'),
    'net-zero-churn':()=>tr('k1291'),'approval-blocking-share':()=>tr('k1292'),
    'context-carrying-load':()=>tr('k1293')})
  const labels=lazyMap({count:()=>tr('k1294'),verifies:()=>tr('k1295'),verify_attempts:()=>tr('k1296'),unclassified_shell:()=>tr('k1297'),
    last_verify_turn:()=>tr('k1298'),result_tokens:()=>tr('k1299'),tokens:'Token',requests:()=>tr('k1300'),
    load:()=>tr('k1301'),origin_turn:()=>tr('k1302')})
  const coverage=value=>({exact:tr('k1303'),estimated:tr('k1304'),missing:tr('k1305'),unresolved:tr('k1306')})[value]||value
  function findingMetric([key,value],precision){
    if(key==='percentage')return small(tr('k1307')+fmt(value)+'%')
    if(key==='duration_ms'){
      const valid=value!=null&&Number.isFinite(value)&&value>=0
      return small(tr('k1308'),duration(valid?{value:value*1e6,precision}:{value:null,precision:'missing'}))
    }
    if(key.endsWith('_ns'))return small(key+' ',duration({value,precision}))
    return small((labels[key]||key)+' '+fmt(value))
  }
  function measure(m,format){
    const known=m?.value!=null&&!['unresolved','missing'].includes(m.precision)
    return e('span',{title:m?.reason||''},known?(m.precision==='estimated'?tr('k1309'):'')+format(m.value):'—')
  }
  function duration(m){
    return measure(m,n=>n===0?'0 ms':n<1000000?'<1 ms':n<1e9?Math.round(n/1e6)+' ms':
      n<60e9?(n/1e9).toFixed(2)+' s':Math.floor(n/60e9)+tr('k1310')+Math.floor(n/1e9%60)+tr('k1311'))
  }
  function times(m){
    const bar=e('div',{class:'di-usage-time','aria-hidden':'true'})
    const keys=row()
    for(const [bucket,label] of Object.entries(buckets)){
      const value=m.wall_time_ns?.[bucket]
      if(value?.value>0&&!['unresolved','missing'].includes(value.precision))
        bar.append(e('span',{'data-bucket':bucket,style:'flex:'+value.value}))
      keys.append(small(e('i',{'data-bucket':bucket}),label+' ',duration(value)))
    }
    return stack(bar,keys)
  }
  function totals(m){
    return tiles([stat(tr('k1312'),duration(m.elapsed_ns)),stat(tr('k1313'),duration(m.response_cp_ns)),
      stat(tr('k1314'),duration(m.compute_cp_ns)),stat(tr('k1315'),duration(m.overlap_gain_ns))])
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
    return card(totals(m),times(m),row(small(tr('k1316')),measure(m.parallelism,v=>v.toFixed(2)),
      small(tr('k1317')),measure(m.usage_tokens,fmt),r.retries>0&&code(tr('k1318')+r.retries+tr('k1319'))),
      waits(r.tools,tr('k1320')),waits(r.servers,tr('k1321')))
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
    for(const [label,metric] of [[tr('k1322'),m=>m.elapsed_ns],[tr('k1323'),m=>m.wall_time_ns?.wait],
      [tr('k1324'),m=>m.compute_cp_ns]]){
      let best,value=0
      for(const t of data.turns){
        const m=metric(t.metrics)
        if(turns.has(t.number)&&m?.value>value){best=t;value=m.value}
      }
      if(best)jumps.push(button([label+tr('k1325')+best.number+tr('k1326'),duration(metric(best.metrics))],()=>focus(best.number)))
    }
    const rows=(data.findings||[]).map(r=>{
      const n=r.turn_number
      const level=code(({error:tr('k0703'),warning:tr('k1085'),info:tr('k0704')})[r.severity]||r.severity)
      level.dataset.severity=r.severity
      const label=name(rules[r.rule_id]||r.rule_id)
      label.title=r.rule_id
      return row(level,label,...r.detail_args.map(pair=>findingMetric(pair,r.precision)),filler(),
        turns.has(n)&&button(tr('k1327')+n+tr('k1328'),()=>focus(n)))
    })
    const stats=(label,groups)=>groups?.length?more(label,table([tr('k0995'),tr('k0836'),tr('k1329'),tr('k1330')],
      groups.map(g=>[g.label,fmt(g.calls),duration(g.median),duration(g.p95)]))):null
    return [totals(overview),card(title(tr('k1331')),times(overview),
      small(tr('k1332'))),
      title(tr('k1333')),jumps.length?row(jumps):null,...rows,
      stats(tr('k1334'),data.tools),stats(tr('k1335'),data.servers),
      data.skills?.length?more(tr('k1336'),table([tr('k0995'),tr('k1337'),tr('k1338')],data.skills.map(s=>[s.label,s.calls,s.turns]))):null]
  }
  function archive(ctx){
    const host=stack()
    const hide=()=>{host.hidden=true;host.replaceChildren()}
    async function reveal(){
      if(!confirm(tr('k1339')))return
      const {id}=await ctx.session('identity')
      if(!ctx.live())return
      const pathLine=small()
      const query=input(tr('k1340'),'','search')
      const panel=pre('','di-session-data')
      const actions=row(),status=small()
      let revision,page=0,after=0,seq=0
      async function read(params){
        const turn=++seq
        const result=await ctx.call('icode/trace',{format:'session',id,confirm:true,revision,...params})
        if(turn!==seq||!ctx.live())return
        if(result.missing){status.textContent=tr('k0257');return}
        revision=result.revision
        page=result.page
        after=result.after
        const {content,mark,pages,path}=result
        pathLine.textContent=path
        panel.textContent=content
        panel.scrollTop=0
        status.textContent=tr('k0777')+(page+1)+' / '+pages+tr('k1341')+fmt(result.bytes)+tr('k0731')
        actions.replaceChildren(...[
          page>0&&action('chevron-left',tr('k0736'),()=>read({page:page-1})),
          page+1<pages&&action('chevron-right',tr('k0737'),()=>read({page:page+1})),
          copyButton(tr('k1342'),path,{help:tr('k1343')+path}),action('close',tr('k1344'),()=>{seq++;hide()}),
        ].filter(Boolean))
        host.hidden=false
        if(mark>=0&&params.search){
          const hit=e('mark',{},params.search)
          panel.replaceChildren(content.slice(0,mark),hit,content.slice(mark+params.search.length))
          hit.scrollIntoView({block:'center'})
        }
      }
      const search=primary(tr('k1346'),()=>query.value&&read({search:query.value,after}))
      query.oninput=()=>{after=0}
      query.onkeydown=ev=>{if(ev.key==='Enter'&&!ev.isComposing){ev.preventDefault();search.click()}}
      host.replaceChildren(title(tr('k1345')),pathLine,row(query,search),row(status,filler(),actions),panel)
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
        const details=[inspect&&['requests',tr('k1347'),ui.IconInspectOutlineRegular,inspect],
          original&&['raw',tr('k1348'),ui.IconCodeOutlineRegular,original.reveal],
          !ctx.flow&&['log',tr('k1349'),ui.IconFlatListOutlineRegular,()=>ctx.go('export')]].filter(Boolean)
        root.render(h('span',{className:'di-row'},
          details.length>0&&h(Menu,{ctx,label:tr('k1350'),short:tr('k1351'),icon:ui.IconInspectOutlineRegular,options:details}),
          downloads.length>0&&h(Menu,{ctx,label:tr('k1352'),short:tr('k1353'),icon:ui.IconDownloadOutlineRegular,options:downloads})))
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
    const formats=[['json',tr('k1354')],['perfetto','Perfetto']]
    if(!flow)formats.push(['turns',tr('k1355')],['csv',tr('k1356')],['findings-csv',tr('k1357')])
    const exportFile=async format=>{
      const file=await fetchData(format)
      const csv=format.endsWith('csv')
      download('icode-'+(flow||sessionId)+'-'+format+(csv?'.csv':'.json'),file.content,
        csv?'text/csv;charset=utf-8':'application/json')
      if(file.incomplete)notify(tr('k1358'))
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
      const summary=[tr('k0777')+n+tr('k1326'),detail?duration(detail.metrics.elapsed_ns):coverage(r.coverage)||tr('k1359')]
      const block=more(summary)
      block.className='di-trace-turn'
      block.dataset.turn=String(n)
      block.ontoggle=()=>{
        if(block.open&&block.childElementCount===1){
          if(detail)block.append(turnDetails(detail))
          block.append(records(tr('k1360'),r))
        }
      }
      turns.set(n,block)
      return block
    })
    if(!ctx.live())return
    const original=!flow&&result.sessionId?archive(ctx):null
    const toolbar=row(row(name(flow?tr('k1361'):tr('k1362')),!flow&&small(list.length+tr('k1328'))),filler(),
      traceMenus?traceMenus(ctx,original,result.available?formats:[],exportFile):null)
    toolbar.classList.add('di-trace-toolbar')
    show(toolbar,original?.host,
      !result.available?empty(tr('k1363')):null,problem&&warn(problem),
      data?.incomplete&&warn(tr('k1364')),
      data?insights(data,turns):null,
      row(title(tr('k1365')),code(coverage(result.coverage)||'iCode'),small(tr('k1366')+(result.gapCount||0))),
      list,(result.workflow_runs||[]).map((run,i)=>records([tr('k1367')+(i+1)+tr('k0263'),duration(run.elapsed_ns)],run)),
      records(tr('k1368'),result.sessionLevel),records(tr('k1369'),result.supersededTurns),
      records(tr('k1370'),result.unassignedPasses),records(tr('k1371'),result))
  }
})()
