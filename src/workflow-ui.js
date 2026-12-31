(() => {
  const api=window.dshIcode
  if(!api?.isIcode)return
  const {pages,e,row,stack,card,title,small,code,name,p,pre,more,field,input,area,select,check,button,
    primary,danger,jump,choice,empty,warn,when,form,notify,action,backTo,copyButton,download,table,filler,pick,recentDirectories}=api.panel
  const states={awaiting_retry:'等待重试',running:'运行中',failed:'失败',completed:'完成',cancelled:'已停止',
    pending:'待执行',skipped:'已跳过',waiting:'等待中',awaiting_user:'等待回答',interrupted:'已中断'}
  const state=value=>states[value]||value||'—'
  const print=x=>JSON.stringify(x,null,2)
  const origin={workdir:'项目',global:'全局',builtin:'内置',plugin:'插件'}
  function diagram(spec,order,initial){
    const lane=new Map(),vertices=new Map(),points=new Map(),edges=[]
    const labels={python:'Python',agent:'Agent',loop:'循环',branch:'分支',join:'合并'}
    const fallback=Math.max(0,...order.values())+1
    for(const n of spec.nodes){
      const depth=order.get(n.id)??fallback
      if(!lane.has(depth))lane.set(depth,[])
      lane.get(depth).push(n)
    }
    const width=186,height=60,xGap=46,yGap=26,pad=24
    const totalWidth=2*pad+lane.size*(width+xGap)-xGap
    const totalHeight=2*pad+Math.max(...[...lane.values()].map(v=>v.length))*(height+yGap)-yGap
    const space=document.createElementNS('http://www.w3.org/2000/svg','svg')
    space.setAttribute('width',totalWidth)
    space.setAttribute('height',totalHeight)
    space.setAttribute('aria-hidden','true')
    const plane=e('div',{class:'di-flow-map'},space)
    plane.style.width=totalWidth+'px'
    plane.style.height=totalHeight+'px'
    const viewport=e('div',{class:'di-flow-viewport'},plane)
    const detail=stack(),size=small(),tip=small('点选节点检查输入、分支条件和执行状态')
    let scale=1,selection='',attempts
    const zoom=adjust=>{
      scale=adjust?Math.min(1.6,Math.max(.4,scale+adjust)):1
      plane.style.zoom=String(scale)
      size.textContent=Math.round(scale*100)+'%'
    }
    zoom(0)
    function focus(id,scroll=false){
      selection=id
      const {definition}=vertices.get(id)
      const links=(spec.edges||[]).filter(edge=>edge.src===id||edge.dst===id)
      for(const [key,{button:node}] of vertices)node.setAttribute('aria-pressed',String(key===id))
      for(const {edge,path} of edges)path.classList.toggle('selected',edge.src===id||edge.dst===id)
      const n=attempts.get(id)
      detail.replaceChildren(row(name(id),code(definition.kind),small(n?state(n.state):''),
        filler(),button('收起节点',()=>{
          selection=''
          vertices.get(id).button.setAttribute('aria-pressed','false')
          for(const {path} of edges)path.classList.remove('selected')
          detail.replaceChildren()
        })),...links.map(link=>{
          const dest=link.src===id,peer=dest?link.dst:link.src
          return row(small(dest?'下游 →':'上游 ←'),button(peer,()=>focus(peer,true)),
            link.predicate?code(typeof link.predicate==='string'?link.predicate:print(link.predicate)):null)
        }),more('节点定义与执行信息',pre(definition),n?pre(n):null))
      if(scroll)vertices.get(id).button.scrollIntoView({block:'nearest',inline:'center'})
    }
    for(const [depth,items] of [...lane].sort((a,b)=>a[0]-b[0])){
      items.forEach((n,i)=>{
        const x=pad+depth*(width+xGap)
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
    }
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
    const ui=stack(row(tip,filler(),button('−',()=>zoom(-.15)),size,button('＋',()=>zoom(.15)),
      button('原始大小',()=>zoom(0))),viewport,detail)
    ui.update=nodes=>{
      attempts=new Map(nodes.map(n=>[n.node_id,n]))
      for(const [id,{button,status}] of vertices){
        const n=attempts.get(id)
        button.dataset.state=n?.state||''
        status.textContent=n?state(n.state):id===spec.start?'起点':spec.outputs?.includes(id)?'输出':''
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
    return stack(row(code('起点 '+spec.start),'→',code('输出 '+spec.outputs.join(' / '))),
      diagram(spec,order,nodes),
      table(['节点','类型','下游和条件',...(nodes.length?['状态']:[])],list.map(n=>[
        more(n.id,pre(n)),n.kind,
        stack(links.filter(edge=>edge.src===n.id).map(edge=>small('→ '+edge.dst+(edge.predicate?' · '+edge.predicate:'')))),
        ...(nodes.length?[state(chosen.get(n.id)?.state)]:[])])))
  }
  function answers(item,send,readPreview){
    if(!item.questions){
      const labels={EXACT_TURN:'本轮允许',EXACT_SESSION:'当前会话允许相同操作',EXACT_WORKDIR:'在当前目录中记住此授权',
        EXACT_WORKSPACE:'在当前'+(item.offer?.workspace?'工作区':'目录')+'记住相同操作',
        PREFIX_SESSION:'当前会话允许追加命令参数',PREFIX_WORKSPACE:'在当前'+(item.offer?.workspace?'工作区':'目录')+'允许追加命令参数'}
      const reuse=select([['','仅这一次'],...(item.reuse||[]).map(v=>[v,labels[v]])])
      const note=input('给 Agent 的说明，可留空')
      const prompt=item.editable?area('子 Agent 指令',item.args.prompt||'',5):null
      const preview=stack()
      const approve=primary('允许一次',async()=>{
        const remember=reuse.value
        if(remember&&!window.confirm(labels[remember]+'？\n'+item.offer.targets.join('\n')+
          (remember.startsWith('PREFIX')?'\n追加参数可能改变命令的含义和影响范围。':'')))return
        await send({approve:true,remember,reason:note.value,...(prompt?{prompt:prompt.value}:{})})
      })
      reuse.onchange=()=>approve.textContent=reuse.value?'允许并记住':'允许一次'
      return card(row(title(item.tool),small(item.caller||'')),small(item.cwd||item.source||''),p(item.reason),
        item.judging?small('iCode 正在自动审核。你也可以直接决定。'):null,
        item.humanOnly?small('该操作需要人工确认。'):null,
        item.review?warn('自动审核需要确认 · '+(item.review.reason||item.review.failure||'请检查请求')):null,
        item.review?.triggered.length?more('触发的规则',pre(item.review.triggered)):null,
        item.input&&pre(item.input),item.message&&more('触发请求的输入',pre(item.message)),
        item.changes?.length?more('Hook 参数更改',pre(item.changes)):null,
        item.args&&pre(item.args),prompt&&field('编辑这次委派的指令',prompt),
        item.preview&&button('预览文件变更',async()=>{
          const result=await readPreview()
          preview.replaceChildren(result.error?warn('无法预览 · '+result.error):
            pre(result.patch??result.content??'没有变更','di-diff'))
        }),preview,item.offer&&stack(name('授权对象 · '+item.offer.kind),pre(item.offer.targets.join('\n')),field('记住授权',reuse)),
        !item.hook&&note,row(approve,danger('拒绝',()=>send({approve:false,reason:note.value}))))
    }
    const values=[]
    const fields=item.questions.map((q,index)=>{
      const options=q.options.map(o=>{
        const box=e('input',{type:q.multi_select?'checkbox':'radio',name:item.key+'-'+index,value:o.label})
        return {box,node:e('label',{class:'di-check'},box,stack(o.label,small(o.description)))}
      })
      const text=area(q.options.length?'其他回答或补充说明':'请输入回答','',2)
      values.push(()=>{
        const checked=options.filter(o=>o.box.checked).map(o=>o.box.value)
        return checked.length?{values:checked,note:text.value}:{values:[text.value.trim()]}
      })
      return stack(name(q.question),options.map(o=>o.node),text)
    })
    return card(title(item.node?'节点提问 · '+item.node:'工具提问'),fields,
      row(primary('提交回答',()=>send({answers:values.map(v=>v())}))))
  }
  pages.requests=async({session,show,tick,live})=>{
    const list=stack()
    let keys
    const reload=async()=>{
      const requests=await session('requests')
      const next=JSON.stringify(requests.map(i=>i.key))
      if(next===keys||!live())return
      keys=next
      list.replaceChildren(...requests.map(item=>answers(item,async reply=>{
        const result=await session('respond',{key:item.key,...reply})
        if(!result.remaining&&live())api.panel.close()
        else await reload()
      },()=>session('preview',{key:item.key}))))
      if(!requests.length)list.append(empty('当前会话没有等待处理的审批或问题。'))
    }
    show(list,row(jump('approval'),jump('tasks')))
    await reload()
    tick(reload)
  }
  const output=end=>end?[
    end.error?warn(end.error):null,end.reason?small(end.reason):null,
    end.outputs.map(item=>card(row(name(item.node_id),filler(),copyButton('复制',item.summary_text)),
      pre(item.summary_text))),small('用时 '+(end.duration||0).toFixed(2)+' 秒')]:[]
  const events=rows=>stack([...rows].reverse().map(r=>more([name(r.node_id||r.tool||r.kind||r.state||r.seq+''),
    '　',String(r.text||r.summary_text||r.message||r.error||r.answer||r.outcome||state(r.state)).slice(0,110)],pre(r))))
  pages.workflow=async({call,args,go,show,tick,key,id,runId,workflow,rollback,live})=>{
    const rpc=(method,data={})=>call('workflow/'+method,{id,...data})
    const view=(opts={})=>go('workflow',opts)
    const back=()=>backTo('工作流列表',()=>view())
    const history=()=>action('clock','历史运行',()=>view({id}),{showLabel:true})
    const reports=flow=>row(button('文件变更',()=>go('diff',{flow})),button('执行轨迹',()=>go('trajectory',{flow})))
    if(key){
      const top=stack(),pending=stack(),progress=stack(),result=stack(),log=stack(),map=stack()
      let canvas
      let revision=-1,requests='',finished=false,inFlight=false
      const refresh=async()=>{
        if(finished||inFlight)return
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
            s.active?danger('停止运行',()=>rpc('cancel',{key})):s.id?primary('查看运行记录',()=>view({id:s.id,runId:s.run})):null))
          const ids=JSON.stringify(s.requests.map(i=>[i.key,i.judging]))
          if(ids!==requests){
            requests=ids
            pending.replaceChildren(...s.requests.map(i=>answers(i,async reply=>{
              await rpc('answer',{key,requestId:i.key,...reply})
              await refresh()
            },()=>rpc('filePreview',{key,requestId:i.key}))))
          }
          const rows=s.nodes.map(n=>[n.node_id,n.attempt||'—',state(n.state),
            n.state==='awaiting_retry'?button('重试节点',()=>rpc('retry',{key,activation:n.activation_id,attempt:n.attempt})):
            n.iteration||'—'])
          progress.replaceChildren(...s.nodes.filter(n=>n.error).map(n=>warn(n.node_id+' · '+n.error)),
            table(['节点','尝试','状态','迭代'],rows))
          result.replaceChildren(...[s.error?warn(s.error):null,...output(s.end)].filter(Boolean))
          const open=log.querySelector('details')?.open
          const box=more('运行事件 · '+s.events.length,events(s.events))
          box.open=open||false
          log.replaceChildren(box)
        }finally{inFlight=false}
      }
      show(top,pending,result,map,progress,log)
      await refresh()
      tick(refresh,530)
      return
    }
    if(id&&runId){
      const rpcRun=opts=>rpc('history',{run:runId,...opts})
      if(rollback){
        const plan=await rpc('rollback',{run:runId})
        show(row(back(),history()),title('恢复这次运行修改的文件'),
          warn('恢复会覆盖列出的工作区文件，运行记录将保留。'),plan.warnings.map(warn),
          plan.exclusions.length?more('跳过的文件',pre(plan.exclusions)):null,
          plan.paths.length?pre(plan.paths.join('\n')):empty('没有可恢复的文件。'),
          plan.paths.length&&plan.token?row(danger('确认恢复文件',async()=>{
            const result=await rpc('rollback',{run:runId,token:plan.token,confirm:true})
            notify('已恢复 '+result.changed+' 个文件')
            await view({id,runId})
          })):null)
        return
      }
      const h=await rpcRun()
      const source=stack(),detail=stack()
      const attempt=async n=>{
        const data=await rpcRun({activation:n.activation_id,attempt:n.attempt})
        detail.replaceChildren(card(row(title(n.node_id),small('第 '+n.attempt+' 次尝试'),filler(),
          action('download','下载 JSON',()=>download('node.json',print(data)))),n.error?warn(n.error):null,
          name('输入'),pre(data.input),name('输出'),pre(data.output),
          data.emits?.length?more('节点消息',pre(data.emits)):null,
          data.diagnostics?more('诊断',pre(data.diagnostics)):null))
        detail.scrollIntoView({block:'nearest'})
      }
      show(row(back(),history(),filler(),code(state(h.end?.outcome))),title(h.start.title||h.start.workflow_id),
        small(runId),h.start.input_text?more('输入',pre(h.start.input_text)):null,output(h.end),
        row(button('使用此工作流继续',()=>view({workflow:h.start.workflow_id,id})),
          button('检查文件恢复范围',()=>view({id,runId,rollback:true})),
          action('download','下载运行记录',()=>download(runId+'.json',print(h))),
          button('查看运行时源码',async()=>source.replaceChildren(pre((await rpcRun({source:true})).source)))),
        source,reports(id),more('流程图',graph(h.start.manifest,h.attempts)),
        title('节点记录'),detail,
        table(['节点','尝试','状态','详情'],h.attempts.map(n=>[n.node_id,n.attempt,state(n.state),
          n.attempt?button('输入和输出',()=>attempt(n)):'—'])),more('用量',pre(h.usage)),
        more('事件',events(h.events)),more('进程输出',pre(h.outputs)))
      return
    }
    const data=await rpc('list')
    if(!workflow&&args)workflow=args.trim()
    const session=data.sessions.find(s=>s.id===id)
    if(id&&!workflow){
      const runs=await rpc('history')
      const label=input('工作流会话标题',session.title)
      show(row(back(),code(session.workflow)),form('保存标题',label,async()=>{
        await rpc('rename',{title:label.value});notify('已重命名')
      }),small(session.cwd),row(primary('继续运行',()=>view({id,workflow:session.workflow})),
        danger('删除会话',async()=>{
          if(confirm('删除此工作流会话和运行记录？工作区文件将保留。')){
            await rpc('delete',{confirm:true})
            await view()
          }
        })),reports(id),title('运行记录'),runs.map(r=>choice(r.title||r.run,
          when(r.date)+' · '+state(r.outcome),()=>view({id,runId:r.run}))))
      return
    }
    if(workflow){
      const src=await rpc('inspect',{workflow})
      const ref={workflow,digest:src.digest,path:src.path}
      const model=select(api.panel.modelOptions(data.models),src.model)
      const approve=check('已检查并信任该 Python 代码、依赖和解释器，允许执行检查和预览')
      const directory=input('工作流运行目录',src.cwd)
      const options=()=>{
        if(!src.builtin&&!approve.box.checked)throw new Error('请先检查并确认信任来源。')
        return {...ref,confirm:approve.box.checked,...(src.canChangeDirectory?{directory:directory.value.trim()}: {})}
      }
      const status=stack()
      directory.oninput=()=>status.replaceChildren()
      const validate=async()=>{
        const args=options()
        status.replaceChildren(small('正在检查定义和运行环境…'))
        let report
        try{report=await rpc('validate',args)}catch(err){status.replaceChildren();throw err}
        if(!live()||src.canChangeDirectory&&args.directory!==directory.value.trim())return
        const labels={resolve:'路径',read:'文件',metadata:'元数据',environment:'环境',load:'加载',graph:'流程图',bindings:'节点绑定'}
        const passed=report.status==='pass'
        status.replaceChildren(card(row(title(passed?'工作流检查通过':'工作流检查未通过'),filler(),
          action('download','下载检查报告',()=>download(workflow+'-validation.json',print(report),'application/json'))),
          small(report.target.path),row(report.stages.map(s=>code((labels[s.name]||s.name)+' · '+s.status))),
          report.diagnostics.map(d=>stack(warn(d.message),small([d.stage,d.file,d.line,d.column].filter(Boolean).join(' · ')),
            d.hint?p(d.hint):null,d.source_line?pre(d.source_line):null)),more('完整检查结果',pre(report))))
      }
      const previewFile=()=>{
        if(!src.readable.length)return null
        const member=select(src.readable)
        member.setAttribute('aria-label','工作流包文件')
        const body=stack()
        return card(title('包内文件'),small('可在确认前查看 1 MiB 以内的 Python、Markdown 和文本文件。'),
          row(member,button('查看文件',async()=>{
            const file=member.value
            body.replaceChildren()
            const read=await rpc('inspectFile',{...ref,file})
            body.append(small(file),pre(read.source))
            if(read.masked)body.prepend(warn('检测到可能的私密内容，已在此处隐藏。请在本机核对原文件。'))
          })),body)
      }
      const preview=async()=>{
        const args=options()
        if(id&&src.model!==model.value)await rpc('model',{model:model.value})
        const plan=await rpc('preview',{...args,model:model.value})
        const text=area('工作流输入','',4)
        const timeout=input('超时秒数，0 表示不限','0','number')
        const bridge=check('将本会话已选的 DSH 插件工具提供给本次运行的全部 Agent 节点')
        const children=check('本次工作流的子 Agent 也可以调用这些工具')
        children.node.hidden=true
        bridge.box.onchange=()=>{children.node.hidden=!bridge.box.checked;children.box.checked=false}
        const start=async()=>{
          const task=await rpc('start',{token:plan.token,input:text.value,timeout:timeout.value,confirm:true,
            dshTools:bridge.box.checked,dshChildren:bridge.box.checked&&children.box.checked})
          await view({key:task.key})
        }
        show(row(back(),backTo('源码与模型',()=>view({id,workflow}))),title(plan.manifest.title||workflow),
          small(plan.manifest.description||''),row(code(plan.approval),name(plan.model||src.model),small(plan.workspace.primary_cwd)),
          field('输入',text),field('超时秒数，0 表示不限',timeout),
          plan.manifest.nodes.some(n=>n.kind==='agent')?[bridge.node,children.node]:null,
          plan.warnings.map(w=>warn(w.message||print(w))),
          plan.bindings?card(title('此次将使用下列插件'),pre(plan.bindings)):null,
          graph(plan.manifest),more('运行环境和完整定义',pre(plan.environment),pre(plan.workspace),
            pre(plan.manifest),pre(plan.nodes),small(plan.digest)),
          warn('确认运行后，iCode 将记录此次信任的定义和插件绑定。Python 节点可直接访问本机。'),
          row(primary('确认运行',start)))
      }
      show(row(back(),id?history():null,code(origin[src.origin]||src.origin)),title(src.title||workflow),small(src.path),
        src.canChangeDirectory?stack(small('运行目录仅用于此工作流。主聊天的目录保持不变。'),
          row(directory,pick(directory)),recentDirectories(directory)):
          small((id?'历史会话的运行目录 · ':'已绑定来源目录 · ')+src.cwd),
        field(id?'会话模型，预览前保存选择':'默认模型',model),
        more('来源摘要',pre(src.digest),pre(src.files)),pre(src.environment),
        more('查看 Python 源码',pre(src.source)),previewFile(),
        src.builtin?null:warn('检查和预览会加载并执行工作流的 Python 代码。请先核对源码、工作流目录中的依赖和运行环境。'),
        src.builtin?null:approve.node,
        status,row(primary('生成预览',preview),
          ['workdir','global'].includes(src.origin)?button('检查定义',validate):null,
          action('download','下载源码',()=>download(workflow+'.py',src.source)),
          !src.builtin&&!id?danger('删除入口文件',async()=>{
            if(confirm('将删除 '+src.path+'，保留历史运行记录。确定继续？')){
              await rpc('removeSource',{...ref,confirm:true});await view()
            }
          }):null))
      return
    }
    const query=input('查找工作流、目录和历史记录')
    const results=stack()
    query.oninput=()=>{
      const match=o=>JSON.stringify(o).toLowerCase().includes(query.value.trim().toLowerCase())
      const sources=data.items.filter(match)
      const history=data.sessions.filter(match)
      results.replaceChildren(title('工作流定义'),...sources.map(s=>choice(s.title||s.workflow,
        (origin[s.origin]||s.origin)+' · '+s.workflow,()=>view({workflow:s.workflow}))),
        !sources.length?empty('当前目录下没有匹配的工作流。'):small(data.cwd),
        title('历史会话'),...(history.length?history.map(s=>choice(s.title,
          state(s.status)+' · '+s.count+' 次 · '+when(s.updated)+' · '+s.cwd,()=>view({id:s.id}))):[empty('暂无历史记录。')]))
    }
    query.oninput()
    show(data.live.map(s=>choice(s.workflow,s.pending?'等待交互 · '+s.pending:'正在运行',()=>view({key:s.key}))),
      query,results,data.skipped.length?more('未加载',pre(data.skipped)):null,
      data.shadowed.length?more('同名定义',pre(data.shadowed)):null)
  }
})()
