(() => {
  const tr=globalThis.__DSH_ICODE_I18N__.t
  const api=window.dshIcode
  if(!api?.isIcode)return
  const {pages,e,row,stack,card,title,small,code,name,p,pre,more,field,input,area,select,check,button,
    primary,danger,jump,choice,empty,warn,when,form,notify,action,backTo,copyButton,download,table,filler,pick,recentDirectories,print,lazyMap,
    markdown:panelMarkdown}=api.panel
  const markdown=typeof panelMarkdown==='function'?panelMarkdown:(text=>p(text))
  const states=lazyMap({awaiting_retry:()=>tr('k1604'),running:()=>tr('k0094'),failed:()=>tr('k0841'),completed:()=>tr('k1605'),cancelled:()=>tr('k1009'),
    pending:()=>tr('k1606'),skipped:()=>tr('k1607'),waiting:()=>tr('k0002'),awaiting_user:()=>tr('k1608'),interrupted:()=>tr('k1609')})
  const state=value=>states[value]||value||'—'
  const formatPredicate=pred=>typeof pred==='string'?pred:print(pred)
  const origin=lazyMap({workdir:()=>tr('k0983'),global:()=>tr('k1610'),builtin:()=>tr('k0442'),plugin:()=>tr('k0401')})
  function diagram(spec,order,initial){
    const lane=new Map(),vertices=new Map(),points=new Map(),edges=[]
    const labels={python:'Python',agent:'Agent',loop:tr('k1611'),branch:tr('k1612'),join:tr('k1613')}
    const fallback=Math.max(0,...order.values())+1
    for(const n of spec.nodes||[]){
      const depth=order.get(n.id)??fallback
      if(!lane.has(depth))lane.set(depth,[])
      lane.get(depth).push(n)
    }
    const width=186,height=60,xGap=46,yGap=26,pad=24
    const columnsCount=Math.max(1,lane.size)
    const maxRows=Math.max(1,...[...lane.values()].map(v=>v.length))
    const totalWidth=2*pad+columnsCount*(width+xGap)-xGap
    const totalHeight=2*pad+maxRows*(height+yGap)-yGap
    const space=document.createElementNS('http://www.w3.org/2000/svg','svg')
    space.setAttribute('width',totalWidth)
    space.setAttribute('height',totalHeight)
    space.setAttribute('aria-hidden','true')
    const plane=e('div',{class:'di-flow-map'},space)
    plane.style.width=totalWidth+'px'
    plane.style.height=totalHeight+'px'
    const viewport=e('div',{class:'di-flow-viewport'},plane)
    const detail=stack(),size=small(),tip=small(tr('k1614'))
    let scale=1,selection='',focusedId='',focusedSnapshot=null,attempts=new Map()
    const zoom=adjust=>{
      scale=adjust?Math.min(1.6,Math.max(.4,scale+adjust)):1
      plane.style.zoom=String(scale)
      size.textContent=Math.round(scale*100)+'%'
    }
    zoom(0)
    function focus(id,scroll=false){
      const entry=vertices.get(id)
      if(!entry)return
      selection=id
      const {definition}=entry
      const n=attempts.get(id)
      const nextSnapshot=JSON.stringify(n??null)
      const sameNode=focusedId===id
      if(sameNode&&focusedSnapshot===nextSnapshot&&detail.childNodes.length){
        if(scroll)entry.button.scrollIntoView({block:'nearest',inline:'center'})
        return
      }
      const openStates=sameNode?[...detail.querySelectorAll('details')].map(el=>Boolean(el.open)):[]
      focusedId=id
      focusedSnapshot=nextSnapshot
      const links=(spec.edges||[]).filter(edge=>edge.src===id||edge.dst===id)
      for(const [key,{button:node}] of vertices)node.setAttribute('aria-pressed',String(key===id))
      for(const {edge,path} of edges)path.classList.toggle('selected',edge.src===id||edge.dst===id)
      detail.replaceChildren(row(name(id),code(definition.kind),small(n?state(n.state):''),
        filler(),button(tr('k1615'),()=>{
          selection=''
          focusedId=''
          focusedSnapshot=null
          entry.button.setAttribute('aria-pressed','false')
          for(const {path} of edges)path.classList.remove('selected')
          detail.replaceChildren()
        })),...links.map(link=>{
          const dest=link.src===id,peer=dest?link.dst:link.src
          return row(small(dest?tr('k1616'):tr('k1617')),button(peer,()=>focus(peer,true)),
            link.predicate?code(formatPredicate(link.predicate)):null)
        }),more(tr('k1618'),pre(definition),n?pre(n):null))
      if(sameNode&&openStates.length){
        const nextDetails=detail.querySelectorAll('details')
        for(let i=0;i<openStates.length&&i<nextDetails.length;i++)nextDetails[i].open=openStates[i]
      }
      if(scroll)entry.button.scrollIntoView({block:'nearest',inline:'center'})
    }
    const sortedLanes=[...lane].sort((a,b)=>a[0]-b[0])
    sortedLanes.forEach(([,items],colIndex)=>{
      items.forEach((n,i)=>{
        const x=pad+colIndex*(width+xGap)
        const y=(totalHeight-height)/2+(i-(items.length-1)/2)*(height+yGap)
        points.set(n.id,{x,y:y+height/2})
        const label=small(labels[n.kind]||n.kind),status=small()
        const node=button([name(n.id),row(label,filler(),status)],()=>focus(n.id),'di-flow-node',n.id)
        node.dataset.node=n.id
        node.style.left=x+'px'; node.style.top=y+'px'
        node.style.width=width+'px'; node.style.height=height+'px'
        plane.append(node)
        vertices.set(n.id,{button:node,definition:n,status})
      })
    })
    for(const edge of spec.edges||[]){
      const start=points.get(edge.src),end=points.get(edge.dst)
      if(!start||!end)continue
      const x=start.x+width,y=start.y,u=end.x,v=end.y,bend=(x+u)/2
      const path=document.createElementNS(space.namespaceURI,'path')
      const arrow=' M '+(u-6)+' '+(v-4)+' l 6 4 -6 4'
      const d=u>x?'M '+x+' '+y+' C '+bend+' '+y+' '+bend+' '+v+' '+u+' '+v:
        'M '+x+' '+y+' h 12 V 10 H '+(u-12)+' V '+v+' H '+u
      path.setAttribute('d',d+arrow)
      if(edge.predicate)path.setAttribute('stroke-dasharray','5 3')
      space.append(path)
      edges.push({edge,path})
    }
    const ui=stack(row(tip,filler(),button('−',()=>zoom(-.15)),size,button(tr('k1619'),()=>zoom(.15)),
      button(tr('k1620'),()=>zoom(0))),viewport,detail)
    ui.update=nodes=>{
      attempts=new Map(nodes.map(n=>[n.node_id,n]))
      for(const [id,{button,status}] of vertices){
        const n=attempts.get(id)
        button.dataset.state=n?.state||''
        status.textContent=n?state(n.state):id===spec.start?tr('k1621'):spec.outputs?.includes(id)?tr('k0839'):''
      }
      if(selection)focus(selection)
    }
    ui.update(initial)
    return ui
  }

  function levels(spec){
    const order=new Map([[spec.start,0]])
    const targets=new Map()
    for(const {src,dst} of spec.edges||[]){
      if(!targets.has(src))targets.set(src,[])
      targets.get(src).push(dst)
    }
    for(const [id,level] of order){
      for(const dst of targets.get(id)||[])if(!order.has(dst))order.set(dst,level+1)
    }
    return order
  }
  function graph(spec,nodes=[]){
    if(!spec?.nodes)return null
    const chosen=new Map(nodes.map(n=>[n.node_id,n]))
    const links=spec.edges||[]
    const order=levels(spec)
    const list=[...spec.nodes].sort((a,b)=>(order.get(a.id)??Infinity)-(order.get(b.id)??Infinity))
    return stack(row(code(tr('k1622')+spec.start),'→',code(tr('k1623')+(spec.outputs||[]).join(' / '))),
      diagram(spec,order,nodes),
      table([tr('k1624'),tr('k1625'),tr('k1626'),...(nodes.length?[tr('k1627')]:[])],list.map(n=>[
        more(n.id,pre(n)),n.kind,
        stack(links.filter(edge=>edge.src===n.id).map(edge=>small('→ '+edge.dst+(edge.predicate?' · '+formatPredicate(edge.predicate):'')))),
        ...(nodes.length?[state(chosen.get(n.id)?.state)]:[])])))
  }
  function answers(item,send,readPreview){
    if(!item.questions){
      const labels={EXACT_TURN:tr('k1628'),EXACT_SESSION:tr('k1629'),EXACT_WORKDIR:tr('k1630'),
        EXACT_WORKSPACE:tr('k1631')+(item.offer?.workspace?tr('k0624'):tr('k1632'))+tr('k1633'),
        PREFIX_SESSION:tr('k1634'),PREFIX_WORKSPACE:tr('k1631')+(item.offer?.workspace?tr('k0624'):tr('k1632'))+tr('k1635')}
      const reuse=select([['',tr('k1636')],...(item.reuse||[]).map(v=>[v,labels[v]])])
      const note=input(tr('k1637'))
      const prompt=item.editable?area(tr('k1638'),item.args.prompt||'',5):null
      const preview=stack()
      const approve=primary(tr('k1639'),async()=>{
        const remember=reuse.value
        if(remember&&!window.confirm(labels[remember]+tr('k0580')+item.offer.targets.join('\n')+
          (remember.startsWith('PREFIX')?tr('k1640'):'')))return
        await send({approve:true,remember,reason:note.value,...(prompt?{prompt:prompt.value}:{})})
      })
      reuse.onchange=()=>approve.textContent=reuse.value?tr('k1641'):tr('k1639')
      return card(row(title(item.tool),small(item.caller||'')),small(item.cwd||item.source||''),
        item.reason?markdown(item.reason,{variant:'compact'}):null,
        item.judging?small(tr('k1642')):null,
        item.humanOnly?small(tr('k1643')):null,
        item.review?warn(tr('k1644')+(item.review.reason||item.review.failure||tr('k1645'))):null,
        item.review?.triggered.length?more(tr('k1646'),pre(item.review.triggered)):null,
        item.input&&pre(item.input),item.message&&more(tr('k1647'),pre(item.message)),
        item.changes?.length?more(tr('k1648'),pre(item.changes)):null,
        item.args&&pre(item.args),prompt&&field(tr('k1649'),prompt),
        item.preview&&button(tr('k1650'),async()=>{
          const result=await readPreview()
          preview.replaceChildren(result.error?warn(tr('k1651')+result.error):
            pre(result.patch??result.content??tr('k1652'),'di-diff'))
        }),preview,item.offer&&stack(name(tr('k1653')+item.offer.kind),pre(item.offer.targets.join('\n')),field(tr('k1654'),reuse)),
        !item.hook&&note,row(approve,danger(tr('k1084'),()=>send({approve:false,reason:note.value}))))
    }
    const values=[]
    const fields=item.questions.map((q,index)=>{
      const options=q.options.map(o=>{
        const box=e('input',{type:q.multi_select?'checkbox':'radio',name:item.key+'-'+index,value:o.label})
        return {box,node:e('label',{class:'di-check'},box,stack(o.label,small(o.description)))}
      })
      const text=area(q.options.length?tr('k1655'):tr('k1656'),'',2)
      values.push(()=>{
        const checked=options.filter(o=>o.box.checked).map(o=>o.box.value)
        return checked.length?{values:checked,note:text.value}:{values:[text.value.trim()]}
      })
      return stack(markdown(q.question),options.map(o=>o.node),text)
    })
    return card(title(item.node?tr('k1657')+item.node:tr('k1658')),fields,
      row(primary(tr('k1659'),()=>send({answers:values.map(v=>v())}))))
  }
  pages.requests=async({session,show,tick,live})=>{
    const list=stack()
    let keys,seq=0
    const reload=async()=>{
      const id=++seq
      const requests=await session('requests')
      if(id!==seq||!live())return
      const next=JSON.stringify(requests.map(i=>[i.key,i.judging,!!i.review]))
      if(next===keys)return
      keys=next
      list.replaceChildren(...requests.map(item=>answers(item,async reply=>{
        const result=await session('respond',{key:item.key,...reply})
        api.panel.dismissNotices?.({page:'requests'})
        if(!result.remaining&&live())api.panel.close()
        else await reload()
      },()=>session('preview',{key:item.key}))))
      if(!requests.length)list.append(empty(tr('k1660')))
    }
    show(list,row(jump('approval'),jump('tasks')))
    await reload()
    tick(reload)
  }
  const output=end=>end?[
    end.error?warn(end.error):null,end.reason?small(end.reason):null,
    ...(end.outputs||[]).map(item=>card(row(name(item.node_id),filler(),copyButton(tr('k0006'),item.summary_text)),
      markdown(item.summary_text))),small(tr('k1661')+(end.duration||0).toFixed(2)+tr('k1311'))]:[]
  const renderOutput=val=>{
    if(typeof val==='string'&&val.trim())return markdown(val)
    if(val&&typeof val==='object'&&typeof val.summary_text==='string'&&val.summary_text.trim()){
      return [markdown(val.summary_text),more(tr('k1687'),pre(val))]
    }
    return pre(val)
  }
  const events=rows=>stack([...rows].reverse().map(r=>more([name(r.node_id||r.tool||r.kind||r.state||r.seq+''),
    tr('k0263'),String(r.text||r.summary_text||r.message||r.error||r.answer||r.outcome||state(r.state)).slice(0,110)],pre(r))))
  pages.workflow=async({call,args,go,show,tick,key,id,runId,workflow,rollback,live})=>{
    const rpc=(method,data={})=>call('workflow/'+method,{id,...data})
    const view=(opts={})=>go('workflow',opts)
    const back=()=>backTo(tr('k1662'),()=>view())
    const history=()=>action('clock',tr('k1663'),()=>view({id}),{showLabel:true})
    const reports=flow=>row(button(tr('k0627'),()=>go('diff',{flow})),button(tr('k0630'),()=>go('trajectory',{flow})))
    if(key){
      const top=stack(),pending=stack(),progress=stack(),result=stack(),log=stack(),map=stack()
      let canvas
      let revision=-1,requests='',finished=false,inFlight=false,pendingRefresh=false
      const refresh=async(force=false)=>{
        if(finished)return
        if(inFlight){if(force)pendingRefresh=true;return}
        inFlight=true
        try{
          const s=await rpc('status',{key,revision})
          if(!live()||revision===s.revision)return
          revision=s.revision
          finished=!s.active
          if(!canvas&&s.manifest?.nodes?.length){
            canvas=diagram(s.manifest,levels(s.manifest),s.nodes)
            map.replaceChildren(canvas)
          }else if(canvas)canvas.update(s.nodes)
          top.replaceChildren(row(back(),name(s.workflow),code(state(s.outcome)),filler(),
            s.active?danger(tr('k1664'),async()=>{
              if(!confirm(tr('k1664')))return
              await rpc('cancel',{key})
              await refresh(true)
            }):s.id?primary(tr('k1665'),()=>view({id:s.id,runId:s.run})):null))
          const ids=JSON.stringify(s.requests.map(i=>[i.key,i.judging,!!i.review]))
          if(ids!==requests){
            requests=ids
            pending.replaceChildren(...s.requests.map(i=>answers(i,async reply=>{
              await rpc('answer',{key,requestId:i.key,...reply})
              api.panel.dismissNotices?.({page:'workflow'})
              await refresh(true)
            },()=>rpc('filePreview',{key,requestId:i.key}))))
          }
          const rows=s.nodes.map(n=>[n.node_id,n.attempt||'—',state(n.state),
            n.state==='awaiting_retry'?button(tr('k1666'),async()=>{
              await rpc('retry',{key,activation:n.activation_id,attempt:n.attempt})
              await refresh(true)
            }):
            n.iteration||'—'])
          progress.replaceChildren(...s.nodes.filter(n=>n.error).map(n=>warn(n.node_id+' · '+n.error)),
            table([tr('k1624'),tr('k1667'),tr('k1627'),tr('k1668')],rows))
          result.replaceChildren(...[s.error?warn(s.error):null,...output(s.end)].filter(Boolean))
          const open=log.querySelector('details')?.open
          const box=more(tr('k1669')+s.events.length,events(s.events))
          box.open=open||false
          log.replaceChildren(box)
        }finally{
          inFlight=false
          if(pendingRefresh&&!finished&&live()){
            pendingRefresh=false
            void refresh(false).catch(()=>{})
          }
        }
      }
      show(top,pending,result,map,progress,log)
      await refresh()
      tick(()=>!finished&&refresh(),530)
      return
    }
    if(id&&runId){
      const rpcRun=opts=>rpc('history',{run:runId,...opts})
      if(rollback){
        const plan=await rpc('rollback',{run:runId})
        show(row(back(),history()),title(tr('k1670')),
          warn(tr('k1671')),plan.warnings.map(warn),
          plan.exclusions.length?more(tr('k1672'),pre(plan.exclusions)):null,
          plan.paths.length?pre(plan.paths.join('\n')):empty(tr('k1557')),
          plan.paths.length&&plan.token?row(danger(tr('k1673'),async()=>{
            const result=await rpc('rollback',{run:runId,token:plan.token,confirm:true})
            notify(tr('k1674')+result.changed+tr('k1570'))
            await view({id,runId})
          })):null)
        return
      }
      const h=await rpcRun()
      const source=stack(),detail=stack()
      let attemptSeq=0
      const attempt=async n=>{
        const seq=++attemptSeq
        const data=await rpcRun({activation:n.activation_id,attempt:n.attempt})
        if(seq!==attemptSeq||!live())return
        detail.replaceChildren(card(row(title(n.node_id),small(tr('k0777')+n.attempt+tr('k1675')),filler(),
          action('download',tr('k0497'),()=>download('node.json',print(data),'application/json'))),n.error?warn(n.error):null,
          name(tr('k1676')),pre(data.input),name(tr('k0839')),renderOutput(data.output),
          data.emits?.length?more(tr('k1677'),pre(data.emits)):null,
          data.diagnostics?more(tr('k0546'),pre(data.diagnostics)):null))
        detail.scrollIntoView({block:'nearest'})
      }
      show(row(back(),history(),filler(),code(state(h.end?.outcome))),title(h.start.title||h.start.workflow_id),
        small(runId),h.start.input_text?more(tr('k1676'),pre(h.start.input_text)):null,output(h.end),
        row(button(tr('k1678'),()=>view({workflow:h.start.workflow_id,id})),
          button(tr('k1679'),()=>view({id,runId,rollback:true})),
          action('download',tr('k1680'),()=>download(runId+'.json',print(h),'application/json')),
          button(tr('k1681'),async()=>{
            const res=await rpcRun({source:true})
            if(live())source.replaceChildren(pre(res.source))
          })),
        source,reports(id),more(tr('k1682'),graph(h.start.manifest,h.attempts)),
        title(tr('k1683')),detail,
        table([tr('k1624'),tr('k1667'),tr('k1627'),tr('k0619')],h.attempts.map(n=>[n.node_id,n.attempt,state(n.state),
          n.attempt?button(tr('k1684'),()=>attempt(n)):'—'])),more(tr('k1685'),pre(h.usage)),
        more(tr('k1686'),events(h.events)),more(tr('k1687'),pre(h.outputs)))
      return
    }
    const data=await rpc('list')
    if(!workflow&&args)workflow=args.trim()
    const session=data.sessions.find(s=>s.id===id)
    if(id&&!workflow){
      if(!session)return show(row(back()),empty(tr('k1737')))
      const runs=await rpc('history')
      const label=input(tr('k1688'),session.title)
      show(row(back(),code(session.workflow)),form(tr('k1440'),label,async()=>{
        await rpc('rename',{title:label.value});notify(tr('k1689'))
      }),small(session.cwd),row(primary(tr('k1690'),()=>view({id,workflow:session.workflow})),
        danger(tr('k1444'),async()=>{
          if(confirm(tr('k1691'))){
            await rpc('delete',{confirm:true})
            await view()
          }
        })),reports(id),title(tr('k1692')),runs.map(r=>choice(r.title||r.run,
          when(r.date)+' · '+state(r.outcome),()=>view({id,runId:r.run}))))
      return
    }
    if(workflow){
      const src=await rpc('inspect',{workflow})
      const ref={workflow,digest:src.digest,path:src.path}
      const model=select(api.panel.modelOptions(data.models),src.model)
      const approve=check(tr('k1693'))
      const directory=input(tr('k1694'),src.cwd)
      const options=()=>{
        if(!src.builtin&&!approve.box.checked)throw new Error(tr('k1695'))
        return {...ref,confirm:approve.box.checked,...(src.canChangeDirectory?{directory:directory.value.trim()}: {})}
      }
      const status=stack()
      directory.oninput=()=>status.replaceChildren()
      const validate=async()=>{
        const args=options()
        status.replaceChildren(small(tr('k1696')))
        let report
        try{report=await rpc('validate',args)}catch(err){status.replaceChildren();throw err}
        if(!live()||src.canChangeDirectory&&args.directory!==directory.value.trim())return
        const labels={resolve:tr('k1697'),read:tr('k1698'),metadata:tr('k0387'),environment:tr('k1699'),load:tr('k0702'),graph:tr('k1682'),bindings:tr('k1700')}
        const passed=report.status==='pass'
        status.replaceChildren(card(row(title(passed?tr('k1701'):tr('k1702')),filler(),
          action('download',tr('k1703'),()=>download(workflow+'-validation.json',print(report),'application/json'))),
          small(report.target.path),row(report.stages.map(s=>code((labels[s.name]||s.name)+' · '+s.status))),
          report.diagnostics.map(d=>stack(warn(d.message),small([d.stage,d.file,d.line,d.column].filter(Boolean).join(' · ')),
            d.hint?p(d.hint):null,d.source_line?pre(d.source_line):null)),more(tr('k1704'),pre(report))))
      }
      const previewFile=()=>{
        if(!src.readable.length)return null
        const member=select(src.readable)
        member.setAttribute('aria-label',tr('k1705'))
        const body=stack()
        let previewSeq=0
        return card(title(tr('k1706')),small(tr('k1707')),
          row(member,button(tr('k1708'),async()=>{
            const seq=++previewSeq
            const file=member.value
            body.replaceChildren()
            const read=await rpc('inspectFile',{...ref,file})
            if(seq!==previewSeq||!live())return
            body.replaceChildren(...[read.masked?warn(tr('k1709')):null,small(file),pre(read.source)].filter(Boolean))
          })),body)
      }
      const preview=async()=>{
        const args=options()
        if(id&&src.model!==model.value)await rpc('model',{model:model.value})
        const plan=await rpc('preview',{...args,model:model.value})
        const text=area(tr('k1710'),'',4)
        const timeout=input(tr('k1711'),'0','number')
        const bridge=check(tr('k1712'))
        const children=check(tr('k1713'))
        children.node.hidden=true
        bridge.box.onchange=()=>{children.node.hidden=!bridge.box.checked;children.box.checked=false}
        const start=async()=>{
          const task=await rpc('start',{token:plan.token,input:text.value,timeout:timeout.value,confirm:true,
            dshTools:bridge.box.checked,dshChildren:bridge.box.checked&&children.box.checked})
          await view({key:task.key})
        }
        show(row(back(),backTo(tr('k1714'),()=>view({id,workflow}))),title(plan.manifest.title||workflow),
          plan.manifest.description?markdown(plan.manifest.description,{variant:'compact'}):null,
          row(code(plan.approval),name(plan.model||src.model),small(plan.workspace.primary_cwd)),
          field(tr('k1676'),text),field(tr('k1711'),timeout),
          plan.manifest.nodes.some(n=>n.kind==='agent')?[bridge.node,children.node]:null,
          plan.warnings.map(w=>warn(w.message||print(w))),
          plan.bindings?card(title(tr('k1715')),pre(plan.bindings)):null,
          graph(plan.manifest),more(tr('k1716'),pre(plan.environment),pre(plan.workspace),
            pre(plan.manifest),pre(plan.nodes),small(plan.digest)),
          warn(tr('k1717')),
          row(primary(tr('k1718'),start)))
      }
      show(row(back(),id?history():null,code(origin[src.origin]||src.origin)),title(src.title||workflow),small(src.path),
        src.canChangeDirectory?stack(small(tr('k1719')),
          row(directory,pick(directory)),recentDirectories(directory)):
          small((id?tr('k1720'):tr('k1721'))+src.cwd),
        field(id?tr('k1722'):tr('k1723'),model),
        more(tr('k1724'),pre(src.digest),pre(src.files)),pre(src.environment),
        more(tr('k1725'),pre(src.source)),previewFile(),
        src.builtin?null:warn(tr('k1726')),
        src.builtin?null:approve.node,
        status,row(primary(tr('k1727'),preview),
          ['workdir','global'].includes(src.origin)?button(tr('k1728'),validate):null,
          action('download',tr('k1180'),()=>download(workflow+'.py',src.source)),
          !src.builtin&&!id?danger(tr('k1729'),async()=>{
            if(confirm(tr('k1730')+src.path+tr('k1731'))){
              await rpc('removeSource',{...ref,confirm:true});await view()
            }
          }):null))
      return
    }
    const query=input(tr('k1732'))
    const results=stack()
    query.oninput=()=>{
      const match=o=>JSON.stringify(o).toLowerCase().includes(query.value.trim().toLowerCase())
      const sources=data.items.filter(match)
      const history=data.sessions.filter(match)
      results.replaceChildren(title(tr('k1733')),...sources.map(s=>choice(s.title||s.workflow,
        (origin[s.origin]||s.origin)+' · '+s.workflow,()=>view({workflow:s.workflow}))),
        !sources.length?empty(tr('k1734')):small(data.cwd),
        title(tr('k1735')),...(history.length?history.map(s=>choice(s.title,
          state(s.status)+' · '+s.count+tr('k1736')+when(s.updated)+' · '+s.cwd,()=>view({id:s.id}))):[empty(tr('k1737'))]))
    }
    query.oninput()
    show(data.live.map(s=>choice(s.workflow,s.pending?tr('k1738')+s.pending:tr('k1739'),()=>view({key:s.key}))),
      query,results,data.skipped.length?more(tr('k1019'),pre(data.skipped)):null,
      data.shadowed.length?more(tr('k1740'),pre(data.shadowed)):null)
  }
})()
