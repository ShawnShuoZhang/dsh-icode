(() => {
  const tr=globalThis.__DSH_ICODE_I18N__.t
  const api=window.dshIcode
  if(!api?.isIcode)return
  const {pages,service,copyButton,action,backTo,pauseButton,download,notify,error,e,p,small,row,stack,card,title,pre,more,field,
    input,select,button,primary,danger,jump,empty,warn,code,name,filler,choice,tiles,stat,form,table,fmt,when,lazyMap}=api.panel
  const groups=(object)=>stack(Object.entries(object).map(([key,items])=>row(name(key),items.map(code))))
  const details=(label,items)=>items&&(Array.isArray(items)?items.length:Object.keys(items).length)?
    more(label,pre(items)):null
  const pretty=lazyMap({
    SessionReady:()=>tr('k0683'),AgentRuntimeUpdated:()=>tr('k0684'),ProfileSwitched:()=>tr('k0685'),
    SessionSaved:()=>tr('k0686'),TurnStarted:()=>tr('k0687'),TurnFinished:()=>tr('k0688'),
    AgentLoadStarted:()=>tr('k0689'),AgentLoadFinished:()=>tr('k0690'),
    InvocationToolCallStart:()=>tr('k0583'),InvocationToolCallResult:()=>tr('k0691'),InvocationToolCallProgress:()=>tr('k0692'),
    InvocationToolCallArgsUpdated:()=>tr('k0693'),InvocationToolCallStatusUpdated:()=>tr('k0694'),
    InvocationPaused:()=>tr('k0656'),InvocationResumed:()=>tr('k0695'),InvocationAborted:()=>tr('k0696'),InvocationCascadeAborted:()=>tr('k0697'),
    InvocationStarted:()=>tr('k0698'),InvocationProgress:()=>tr('k0699'),InvocationRetryAttempt:()=>tr('k0678'),InvocationSteered:()=>tr('k0681'),
    UserInjectResult:()=>tr('k0700'),SandboxAccessDenied:()=>tr('k0701'),AgentLoadProgress:()=>tr('k0702'),Error:()=>tr('k0703'),Warning:()=>tr('k0704'),
    InvocationCompactionStarted:()=>tr('k0680'),InvocationCompactionFinished:()=>tr('k0705'),ContextCompressed:()=>tr('k0706'),
    InvocationCompactionCommitted:()=>tr('k0707'),TodoListUpdated:()=>tr('k0708'),SideQuestion:()=>tr('k0709'),BackgroundTasksChanged:()=>tr('k0710'),
    InvocationCompactionProgress:()=>tr('k0711'),CompactionProgress:()=>tr('k0712'),ToolCompacted:()=>tr('k0713'),
    InvocationContextUpdate:()=>tr('k0714'),InvocationMessage:()=>tr('k0715'),ApprovalReviewed:()=>tr('k0716'),
    ImageAttachmentCompressionStarted:()=>tr('k0717'),ImageAttachmentCompressionFinished:()=>tr('k0718'),
    UnansweredInputDropped:()=>tr('k0719'),InvocationContextPressure:()=>tr('k0720'),
  })
  const phase=value=>({running:tr('k0094'),done:tr('k0581'),completed:tr('k0581'),cancelled:tr('k0003'),canceled:tr('k0003'),
    succeeded:tr('k0721'),failed:tr('k0722'),aborted:tr('k0723'),paused:tr('k0724'),pending:tr('k0002'),error:tr('k0725')})[value]||value
  pages.debug=async({show,session,onActivity,live})=>{
    const query=input(tr('k0726'),'','search')
    const list=stack(),count=small(),none=empty(tr('k0727'))
    const events=new Map()
    let frozen=null,ready=false,frame=0
    const draw=()=>{
      if(frame)cancelAnimationFrame(frame)
      frame=0
      if(!live())return
      const visible=frozen||events
      const term=query.value.trim().toLowerCase()
      const matches=[]
      for(const [id,item] of [...visible].reverse()){
        if(term&&!item.search.includes(term))continue
        if(!item.node){
          const v=item.value
          const label=v.tool_name||v.agent_name||v.status||''
          const entry=more([small(new Date(v.time).toLocaleTimeString([],{hour12:false})),
            e('span',{},pretty[v.kind]||v.kind),pretty[v.kind]&&code(v.kind),label&&small(label)])
          entry.dataset.event=id
          entry.ontoggle=()=>{
            if(entry.open&&entry.childElementCount===1)entry.append(pre(v))
          }
          item.node=entry
        }
        matches.push(item.node)
      }
      count.textContent=(term?matches.length+' / ':'')+visible.size+tr('k0728')
      none.textContent=term?tr('k0729'):tr('k0727')
      list.replaceChildren(...(matches.length?matches:[none]))
    }
    const add=value=>{
      if(events.has(value.sequence))return
      const search=[pretty[value.kind],value.kind,value.text,value.tool_name,value.agent_name,value.status].join(' ').toLowerCase()
      events.set(value.sequence,{value,search})
      if(events.size>600)events.delete(events.keys().next().value)
      if(ready&&!frozen&&!frame)frame=requestAnimationFrame(draw)
    }
    // Subscribe before taking the snapshot. A turn may finish during the RPC.
    const pending=[]
    onActivity(value=>ready?add(value):pending.push(value))
    const data=await session('sidebar',{tab:'debug',full:true})
    if(data.missing)return show(empty(tr('k0730')))
    data.events.forEach(add)
    pending.forEach(add)
    pending.length=0
    ready=true
    const pause=pauseButton(paused=>{
      frozen=paused?new Map(events):null
      draw()
    },tr('k0530'))
    query.oninput=draw
    show(row(query,count,pause),list)
    draw()
  }
  pages.tasks=async({show,session,tick,live,go,jobId,from,tab})=>{
    if(jobId){
      const log=pre(''),info=row(),actions=row()
      let latest,seq=0
      const reload=async()=>{
        const id=++seq
        const {job,text,logPath,from:offset,next}=await session('jobLog',{jobId,from})
        if(!live()||id!==seq)return
        const total=job.output.total
        if(latest===job.status+total)return
        latest=job.status+total
        info.replaceChildren(code(phase(job.status)),name(job.label),small(offset+' – '+next+' / '+total+tr('k0731')))
        const bottom=log.scrollHeight-log.clientHeight-log.scrollTop<24
        log.textContent=text||tr('k0732')
        if(bottom&&from===undefined)log.scrollTop=log.scrollHeight
        const jumpTo=n=>go('tasks',{jobId,from:n})
        actions.replaceChildren(backTo(tr('k0733'),()=>go('tasks')),copyButton(tr('k0734'),text))
        if(logPath)actions.append(copyButton(tr('k0735'),logPath,{showLabel:true,help:logPath}))
        if(offset)actions.append(action('chevron-left',tr('k0736'),()=>jumpTo(Math.max(0,offset-131072))))
        if(next<total)actions.append(action('chevron-right',tr('k0737'),()=>jumpTo(next)))
        if(from!==undefined)actions.append(button(tr('k0738'),()=>jumpTo()))
        if(job.status==='running')actions.append(danger(tr('k0739'),async()=>{
          await session('controlAction',{action:'stopJob',id:jobId})
          await reload()
        }))
      }
      show(info,log,actions)
      await reload()
      if(from===undefined)tick(reload)
      return
    }
    const controls=stack(), history=stack()
    const filter=select([['key',tr('k0740')],['all',tr('k0741')],['tool',tr('k0390')],['sub',tr('k0362')],['issue',tr('k0742')],['compact',tr('k0743')]])
    filter.setAttribute('aria-label',tr('k0744'))
    let key='',seq=0
    const control=async(action,id)=>{
      await session('controlAction',{action,id})
      notify(tr('k0745'))
      await refresh()
    }
    const refresh=async()=>{
      const id=++seq
      const status=await session('monitor')
      if(!live()||id!==seq)return
      const next=JSON.stringify([filter.value,status.running,status.events.at(-1),status.jobs,status.hiddenJobs,status.injections,status.hooks,status.retry,status.paused,status.todos,status.background,status.sleepIds,status.waitId,status.agent,status.modelName,status.stats.turns,status.stats.steps])
      if(next===key)return
      key=next
      const events=status.events.slice().reverse()
      const selected=events.filter(item=>{
        switch(filter.value){
          // Keep setup chatter and incremental tool argument fragments out of
          // the normal progress list. Full records remain in All events.
          case 'key':return !/^(AgentLoad|SessionReady|SessionSaved|AgentRuntimeUpdated|InvocationToolCallArgsUpdated|InvocationToolCallStatusUpdated)/.test(item.kind)
          case 'tool':return !!item.tool_name
          case 'sub':return item.origin==='sub_agent'
          case 'issue':return /Error|Failed|Warn|Denied|Retry|Paused|Abort/.test(item.kind)
          case 'compact':return /Compact|Context/.test(item.kind)
          default:return true
        }
      })
      const list=[row(code(status.running?tr('k0094'):tr('k0746')),name(status.agent),small(status.modelName||status.model),
        small(status.stats.turns+tr('k0747')+status.stats.steps+tr('k0748')),filler(),
        status.running&&action('stop-fill',tr('k0749'),()=>session('cancel'),{cls:'di-danger',showLabel:true}),
        status.retry&&!status.running&&jump('retry',tr('k0750')))]
      if(status.running)list.push(row(jump('inject'),jump('steer'),status.background&&button(tr('k0751'),()=>control('background')),
        status.waitId&&action('play',tr('k0752'),()=>control('skipRetry',status.waitId),{showLabel:true}),
        status.sleepIds.map((id,index)=>{
          const label=status.sleepIds.length>1?tr('k0753')+(index+1):tr('k0754')
          const task=events.find(e=>e.call_id===id&&e.kind==='InvocationToolCallStart')
          return action('play',label,()=>control('skipSleep',id),{showLabel:true,help:task?.text||label})
        })))
      if(status.injections.length)list.push(...status.injections.map(msg=>row(small(msg.content[0].text),
        button(tr('k0755'),()=>control('steerInject',msg.id)),button(tr('k0756'),()=>control('cancelInject',msg.id)))))
      if(status.todos.length)list.push(card(title(tr('k0181')),status.todos.map(t=>row(code(
        ({in_progress:tr('k0757'),completed:tr('k0581'),pending:tr('k0758')})[t.status]||t.status),
        e('span',{title:t.active_form},t.content)))))
      else if(!status.running&&!status.jobs.length&&!Object.keys(status.paused).length&&(!tab||!events.length))
        list.push(empty(tr('k0759')))
      if(status.hooks.length)list.push(card(title(tr('k0760')),status.hooks.map(h=>row(h.hook_id,code(h.queued?tr('k0761'):tr('k0762')))),jump('hookLog',tr('k0763'))))
      for(const [id,reason] of Object.entries(status.paused)){
        list.push(card(title(tr('k0764')+id),p(reason),row(primary(tr('k0765'),()=>control('retryAgent',id)),
          danger(tr('k0697'),()=>control('abortAgent',id)))))
      }
      const filterJobs=async show=>{await session('filterFinished',{area:'jobs',show});await refresh()}
      if(status.jobs.length||status.hiddenJobs)list.push(card(row(title(tr('k0766')),filler(),
        status.jobs.some(t=>t.status!=='running')&&button(tr('k0767'),()=>filterJobs(false)),
        status.hiddenJobs>0&&button(tr('k0768')+status.hiddenJobs+tr('k0769'),()=>filterJobs(true))),
        status.jobs.map(t=>row(code(phase(t.status)),t.label,
        button(tr('k0770'),()=>go('tasks',{jobId:t.id})),
        t.status==='running'&&action('stop-fill',tr('k0771'),()=>control('stopJob',t.id))))))
      const agents=Object.groupBy(events.filter(x=>x.origin==='sub_agent'&&x.invocation),x=>x.invocation)
      const tree=(id,depth=0)=>{
        const rows=agents[id],first=rows.at(-1)
        const parentId=rows.find(r=>r.parent_call_id)?.parent_call_id
        const sent=parentId&&events.find(r=>r.call_id===parentId&&r.kind==='InvocationToolCallStart')
        const answer=parentId&&events.find(r=>r.call_id===parentId&&r.kind==='InvocationToolCallResult')
        return stack(row(code(first.agent_name||tr('k0362')),small(id),answer?tr('k0772'):pretty[rows[0].kind]||rows[0].kind),
          sent&&more(tr('k0773'),pre(sent.text)),answer&&more(tr('k0774')+answer.duration_ms+' ms',pre(answer.text)),
          rows.filter(r=>r.kind==='InvocationToolCallStart').map(r=>small('↳ '+r.tool_name)),
          depth<10&&Object.keys(agents).filter(key=>agents[key][0].parent===id).map(key=>tree(key,depth+1)))
      }
      const roots=Object.keys(agents).filter(id=>!(agents[id][0].parent in agents))
      if(roots.length)list.push(card(title(tr('k0362')),roots.map(id=>tree(id))))
      controls.replaceChildren(...list)
      const opened=new Set([...history.querySelectorAll('details[open]')].map(n=>n.dataset.key))
      history.replaceChildren(...selected.map(item=>{
        const box=more([small(new Date(item.time).toLocaleTimeString()),'  ',
          pretty[item.kind]||item.kind,'  ',item.tool_name||item.agent_name||'',item.status?' · '+phase(item.status):''],
          item.text?pre(item.text):null,pre({...item,text:undefined}))
        box.dataset.key=[item.time,item.kind,item.call_id].join('-')
        box.open=opened.has(box.dataset.key)
        return box
      }),...(!selected.length?[empty(tr('k0775'))]:[]))
    }
    filter.onchange=()=>refresh().catch(err=>{if(live())error(err)})
    show(controls,row(title(tr('k0776')),filter,!tab&&[filler(),jump('requests'),jump('hookLog'),jump('trajectory')]),history)
    await refresh()
    tick(refresh,900)
  }
  async function metrics(session){
    const {values}=await session('projections')
    return {usage:values.tokenUsage,stats:values.sessionStats,context:values.contextPressure}
  }
  pages.fold=async({session,show,go,index,offset=0})=>{
    const sections=await session('folds')
    const selection=sections.find(s=>s.index===index)
    const header=item=>tr('k0777')+item.range.join(' – ')+tr('k0747')+item.id
    if(selection){
      const {rows,next}=await session('folds',{id:selection.id,index,offset})
      const labels={prompt:tr('k0238'),response:tr('k0778'),'tool-call':tr('k0583'),'tool-result':tr('k0691')}
      show(row(backTo(tr('k0779'),()=>go('fold')),code(header(selection))),
        more(tr('k0780'),pre(selection.summary)),title(tr('k0781')),
        offset?button(tr('k0782'),()=>go('fold',{index})):null,
        rows.length?rows.map(r=>card(row(name(labels[r.kind]),filler(),copyButton(tr('k0006'),r.text)),
          pre(r.text),r.truncated?small(tr('k0783')):null)):empty(tr('k0784')),
        next!==null?primary(tr('k0737'),()=>go('fold',{index,offset:next})):null)
      return
    }
    const [page,{context}]=await Promise.all([session('events'),metrics(session)])
    const used=context?.pressureTokens,capacity=context?.contextWindow
    const measured=used!=null&&capacity>0
    const percent=measured?Math.round(used/capacity*1000)/10:null
    const rows=page.records.map(r=>r.event)
    const calls=rows.filter(r=>r.type==='tool/call')
    const results=new Map(rows.filter(r=>r.type==='tool/result'&&r.data?.message?.toolCallId).map(r=>[r.data.message.toolCallId,r]))
    const boxes=calls.map(r=>{
      const result=results.get(r.data.callId)
      const content=result?.data?.message?.content
      const emptyContent=content==null||content===''||(Array.isArray(content)&&!content.length)
      return more(r.data.name,pre(r.data.arguments),pre(emptyContent?tr('k0785'):content))
    })
    show(row(title(tr('k0786')),filler(),measured&&name(percent===0&&used>0?'< 0.1%':percent+'%')),
      measured?stack(e('progress',{class:'di-context-bar',value:used,max:capacity,'aria-label':tr('k0786')}),
        row(small(fmt(used)+' / '+fmt(capacity)+' Token'),filler(),small(tr('k0787')+fmt(Math.max(0,capacity-used))+' Token'))):
        small(used==null?tr('k0788'):fmt(used)+tr('k0789')),
      title(tr('k0790')),sections.length?sections.map(s=>card(
      row(name(s.range.length?header(s):s.id||tr('k0780')),filler(),
        s.readable?button(tr('k0791'),()=>go('fold',{index:s.index})):small(tr('k0792'))),
      pre(s.summary))):empty(tr('k0793')),
      title(tr('k0794')),boxes.length?row(button(tr('k0795'),()=>boxes.forEach(b=>b.open=true)),
        button(tr('k0796'),()=>boxes.forEach(b=>b.open=false))):empty(tr('k0797')),boxes)
  }
  pages.runtime=async({call,show,run,go})=>{
    const d=await call('icode/runtime')
    show(row(name(d.agent),code(({manual:tr('k0798'),auto:tr('k0799'),bypass:tr('k0357')})[d.approval]||d.approval),
      code(d.model.model_id||'default'),d.model.vision&&code(tr('k0444'))),
      card(small(d.cwd),small(tr('k0800')+d.session),more(tr('k0801'),pre(d.model))),
      title(tr('k0802')),groups(d.builtin_tools),
      d.context_tools.length&&row(name(tr('k0743')),d.context_tools.map(code)),
      d.sub_agent_tools.length&&row(name(tr('k0362')),d.sub_agent_tools.map(code)),
      row(title(tr('k0803')),jump('tools',tr('k0804'))),
      d.dsh_tools.length?row(d.dsh_tools.map(code)):p(tr('k0805')),
      d.dsh_children.length?row(small(tr('k0806')),d.dsh_children.map(code)):null,
      title('MCP'),Object.keys(d.mcp_tools).length?groups(d.mcp_tools):p(tr('k0807')),
      details(tr('k0808'),d.mcp_failures),details(tr('k0809'),d.skill_details),
      details(tr('k0633'),d.shortcuts),details(tr('k0416'),d.memory_sources),details('Hooks',d.hook_sources),
      details(tr('k0349'),d.web_search_providers),details(tr('k0810'),d.extensions),details(tr('k0811'),d.extension_failures),
      row(jump('agents'),jump('mcp'),jump('skills'),primary(tr('k0812'),async()=>{await run('/reload');await go('runtime')})))
  }
  const dayAt=(date,offset)=>new Date(Date.parse(date+'T00:00:00Z')+offset*86400000).toISOString().slice(0,10)
  const monday=date=>dayAt(date,-((new Date(date+'T00:00:00Z').getUTCDay()+6)%7))
  const bucket=(days,start,width)=>{
    let sum=0
    for(let i=0;i<width;i++)sum+=days[dayAt(start,i)]||0
    return sum
  }
  // Bound DOM work for long ranges, including empty days. Each UTC date
  // here represents one of iCode's local calendar labels, not an instant.
  function trend(data,query,weekly){
    const block=card()
    let page=0
    function draw(){
      const first=weekly?monday(data.start):data.start
      const stride=weekly?7:1
      const count=Math.floor((Date.parse(data.end)-Date.parse(first))/86400000/stride)+1
      const stop=count-page*28,begin=Math.max(stop-28,0)
      const items=[]
      for(let i=begin;i<stop;i++){
        const a=i===0?data.start:dayAt(first,i*stride)
        const b=i===count-1?data.end:dayAt(first,(i+1)*stride-1)
        const n=bucket(data.days,a,1+(Date.parse(b)-Date.parse(a))/86400000)
        items.push({a,b,n,label:(weekly?a+tr('k0813')+b:a)+tr('k0814')+fmt(n)+tr('k0815')})
      }
      const max=Math.max(1,...items.map(i=>i.n))
      const detail=small(items.at(-1).label)
      const change=mode=>{weekly=mode;page=0;draw()}
      const nav=(label,delta)=>button(label,()=>{page+=delta;draw()})
      const bars=items.map(({a,b,n,label})=>{
        const bar=button('',()=>query(a,b),'',label)
        bar.style.setProperty('--amount',n?Math.max(1,100*n/max)+'%':'0%')
        bar.setAttribute('aria-label',label)
        bar.onmouseenter=bar.onfocus=()=>{detail.textContent=label}
        return bar
      })
      block.replaceChildren(row(title(tr('k0816')),filler(),
        button(tr('k0817'),()=>change(false),weekly?'':'di-active'),
        button(tr('k0818'),()=>change(true),weekly?'di-active':'')),
        detail,e('div',{class:'di-trend'},bars),
        row(begin>0&&nav(tr('k0819'),1),small(items[0].a),filler(),small(items.at(-1).b),page>0&&nav(tr('k0820'),-1)))
    }
    draw()
    return block
  }
  function calendar(data,query){
    const block=card()
    let month=data.end.slice(0,7)
    function draw(){
      const first=month+'-01'
      const date=new Date(first+'T00:00:00Z')
      const pad=(date.getUTCDay()+6)%7
      date.setUTCMonth(date.getUTCMonth()+1)
      const next=date.toISOString().slice(0,10)
      const last=dayAt(next,-1)
      const prev=dayAt(first,-1).slice(0,7)
      const total=Number(last.slice(8))
      const max=Math.max(...Object.entries(data.days).filter(([k])=>k.startsWith(month)).map(([,n])=>n),1)
      const grid=e('div',{class:'di-calendar'},[...tr('k0821')].map(k=>small(k)),small(tr('k0822')))
      for(let i=0;i<pad;i++)grid.append(e('span'))
      for(let day=1;day<=total;day++){
        const key=month+'-'+String(day).padStart(2,'0')
        const value=data.days[key]||0
        const label=key+' · '+fmt(value)+tr('k0823')
        const cell=button(String(day),()=>query(key,key),'',label)
        cell.setAttribute('aria-label',label)
        cell.setAttribute('aria-pressed',String(key>=data.start&&key<=data.end))
        if(value)cell.style.setProperty('--amount',(12+Math.round(Math.sqrt(value/max)*38))+'%')
        grid.append(cell)
        if((day+pad)%7===0||day===total){
          const rem=(day+pad)%7
          if(rem)for(let i=0;i<7-rem;i++)grid.append(e('span'))
          const a=monday(key),b=dayAt(a,6)
          const sum=bucket(data.days,a,7)
          const label=tr('k0824')+a+tr('k0813')+b+' · '+fmt(sum)+tr('k0815')
          const loc=globalThis.__DSH_ICODE_I18N__?.active==='zh'?'zh-CN':'en-US'
          const week=button(sum.toLocaleString(loc,{notation:'compact',maximumFractionDigits:1}),
            ()=>query(a,b),'di-week',label)
          week.setAttribute('aria-label',label)
          grid.append(week)
        }
      }
      block.replaceChildren(row(action('chevron-left',tr('k0825'),()=>{month=prev;draw()}),
        button(month,()=>query(first,last),'',tr('k0826')),
        action('chevron-right',tr('k0827'),()=>{month=next.slice(0,7);draw()})),grid,small(tr('k0828')))
    }
    draw()
    return block
  }
  function hourly(hours){
    const max=Math.max(1,...hours)
    const peak=hours.indexOf(max)
    const label=i=>String(i).padStart(2,'0')+':00 · '+fmt(hours[i])+tr('k0823')
    const detail=small(peak<0?tr('k0829'):tr('k0830')+label(peak))
    return card(title(tr('k0831')),detail,
      e('div',{class:'di-hours'},hours.map((n,i)=>{
        const bar=button('',()=>{detail.textContent=label(i)},'',label(i))
        bar.style.setProperty('--amount',100*n/max+'%')
        bar.setAttribute('aria-label',label(i))
        bar.addEventListener('mouseenter',()=>{detail.textContent=label(i)})
        bar.addEventListener('focus',()=>{detail.textContent=label(i)})
        return bar
      })),row(small('00'),filler(),small('06'),filler(),small('12'),filler(),small('18'),filler(),small('23')),
      small(tr('k0832')))
  }
  pages.usage=async({call,session,show,go,start,end})=>{
    const [data,live]=await Promise.all([call('icode/usage',{start,end}),metrics(session)])
    const from=input(tr('k0833'),data.start,'date'),to=input(tr('k0834'),data.end,'date')
    const t=data.total
    const days=Object.entries(data.days).filter(([k])=>k>=data.start&&k<=data.end)
    const high=Math.max(...days.map(([,val])=>val),1)
    const stats=group=>table([tr('k0835'),tr('k0836'),tr('k0837'),tr('k0838'),tr('k0839'),tr('k0840'),tr('k0841')],data[group].map(r=>[
      r.label||tr('k0842'),fmt(r.calls),fmt(r.new_input),fmt(r.cache_read),fmt(r.output),r.speed?.toFixed(1)??'—',r.failed]))
    const query=(start,end)=>go('usage',{start,end})
    const {uncachedInputTokens:inputTokens,cacheReadTokens:read,cacheWriteTokens:write,outputTokens:output}=live.usage
    const total=inputTokens+read+write+output
    show(row(title(tr('k0573')),small(live.stats.turns+tr('k0747')+live.stats.steps+tr('k0748'))),
      tiles([stat(tr('k0843'),fmt(total)),stat(tr('k0844'),fmt(inputTokens)),stat(tr('k0845'),fmt(read)),stat(tr('k0839'),fmt(output))]),
      more(tr('k0846'),pre(live)),
      title(tr('k0847')),row(from,to,primary(tr('k0848'),()=>query(from.value,to.value)),
      button(tr('k0849'),()=>query(data.today,data.today)),
      button(tr('k0850'),()=>query(monday(data.today),data.today)),
      [7,30].map(n=>button(tr('k0851')+n+tr('k0852'),()=>query(dayAt(data.today,1-n),data.today))),
      button(tr('k0853'),()=>go('usage'))),
      tiles([stat(tr('k0854'),fmt(t.new_tokens)),stat(tr('k0855'),fmt(t.calls)),stat(tr('k0856'),t.cache_hit==null?'—':(t.cache_hit*100).toFixed(1)+'%')]),
      t.unreported?small(t.unreported+tr('k0857')):null,data.errors?warn(data.errors+tr('k0858')):null,
      e('div',{class:'di-columns'},calendar(data,query),hourly(data.hours)),
      trend(data,query,!start&&!end),
      days.length?more(tr('k0859'),days.map(([day,value])=>
        e('div',{class:'di-strip'},button(day,()=>go('usage',{start:day,end:day})),
          e('div',{class:'di-bar',style:'width:'+100*value/high+'%'}),fmt(value)))):null,
      title(tr('k0266')),stats('models'),
      more(tr('k0860'),stats('profiles')),more(tr('k0861'),stats('sources')),more(tr('k0862'),stats('workdirs')))
  }
  pages.export=async({sessionId,session,show})=>{
    const markdown=await session('export')
    const url=new URL('icode/session.export',document.baseURI)
    url.searchParams.set('sessionId',sessionId)
    show(row(primary(tr('k0863'),()=>api.downloadUrl?api.downloadUrl(url.href,sessionId+'.zip'):e('a',{href:url.href,download:sessionId+'.zip'}).click()),
      action('download',tr('k0864'),()=>download(sessionId+'.md',markdown,'text/markdown')),
      copyButton(tr('k0865'),markdown),jump('trajectory')),
      p(tr('k0866')),pre(markdown))
  }
  pages.man=async({call,show,args})=>{
    const {commands,extra}=await call('icode/manual')
    const query=input(tr('k0867'),args.replace(/^\//,''))
    const list=stack()
    const all=[...commands,...Object.entries(extra).map(([name,[description,hint]])=>({name,description,usage:'/'+name+' '+hint}))]
    const draw=()=>{
      const term=query.value.toLowerCase()
      const result=all.filter(c=>[c.name,c.description,...(c.aliases||[])].some(k=>String(k||'').toLowerCase().includes(term)))
      list.replaceChildren(...result.map(c=>{
        const block=more([code('/'+c.name),tr('k0263'),c.description||''],stack(name(c.usage),
          c.aliases?.length?small(tr('k0868')+c.aliases.join(tr('k0869'))):null,c.body?pre(c.body):null))
        block.open=result.length===1
        return block
      }))
    }
    query.oninput=draw
    draw()
    show(query,p(tr('k0870')),list)
  }
  pages.help=({show})=>show(title(tr('k0871')),
    p(tr('k0872')),
    card(title(tr('k0873')),
      p(tr('k0874'),code('/'),tr('k0875'),code('@'),tr('k0876'),code(tr('k0877')),tr('k0878')),
      p(tr('k0879'),code('#'),tr('k0880'),code('$'),tr('k0881'),code('!'),tr('k0882')),
      p(tr('k0883')),
      p(tr('k0884'))),
    card(title(tr('k0885')),
      p(tr('k0886')),
      p(tr('k0887')),
      p(tr('k0888')),
      p(tr('k0889')),
      p(tr('k0890'))),
    card(title(tr('k0891')),
      p(tr('k0892'),code('/tasks'),tr('k0893'),code('/steer'),tr('k0894'),code('/btw'),tr('k0895')),
      p(tr('k0896')),
      p(tr('k0897'))),
    card(title(tr('k0898')),
      p(tr('k0899'),code('/fork'),tr('k0900')),
      p(tr('k0901'))),
    card(title(tr('k0902')),p(tr('k0903')),
      p(tr('k0904')),
      small(tr('k0905'))))
  pages.buddy=async({call,show,args,go,signal,live,sessionId})=>{
    const requestPet=/^pet(?:\s|$)/i.test(args.trim())
    const data=await call('icode/buddy',{args:requestPet?'':args})
    if(!live())return
    const warning=data.severity==='warning'?warn(data.message):null
    const reset=api.buddyFloat.moved()?button(tr('k0906'),()=>{api.buddyFloat.reset();reset.remove()}):null
    if(!data.name)return show(warning||p(requestPet?tr('k0907'):tr('k0908')),
      row(primary(tr('k0909'),()=>go('buddy',{args:'hatch'})),reset))
    const traits={focus:tr('k0910'),curiosity:tr('k0911'),grit:tr('k0912'),charm:tr('k0913')}
    const species={alien:tr('k0914'),axolotl:tr('k0915'),bat:tr('k0916'),bee:tr('k0917'),cactus:tr('k0918'),capybara:tr('k0919'),
      cat:tr('k0920'),crab:tr('k0921'),dragon:tr('k0922'),duck:tr('k0923'),fox:tr('k0924'),frog:tr('k0925'),ghost:tr('k0926'),goose:tr('k0927'),
      jelly:tr('k0928'),llama:tr('k0929'),mushroom:tr('k0930'),octopus:tr('k0931'),owl:tr('k0932'),panda:tr('k0933'),penguin:tr('k0934'),
      rabbit:tr('k0935'),robot:tr('k0936'),shark:tr('k0937'),snail:tr('k0938'),snake:tr('k0939'),tabby:tr('k0940'),turtle:tr('k0941')}
    const text=input(tr('k0942'),data.rawName)
    text.maxLength=24
    const gain=e('span',{class:'di-pet-gain',role:'status'})
    const meter=(id,label,value,max,caption)=>e('div',{class:'di-meter','data-meter':id},
      row(e('span',{},label),id==='level'&&gain,filler(),small(caption??value)),
      e('progress',{value,max,'aria-label':label,'aria-valuetext':caption}))
    const answer=e('p',{role:'status','aria-live':'polite'},data.persona)
    const heading=e('span',{class:'di-heading'})
    const mute=button('',()=>go('buddy',{args:'mute'}))
    const note=small()
    const totals=small()
    const kind=small()
    const attributes=e('div',{class:'di-traits'})
    const progress=stack()
    const xpInfo=e('small',{class:'di-pet-xp'})
    let current=data
    const update=d=>{
      // A model reply can arrive after a turn advanced the same buddy.
      if(d.turns<current.turns||d.pets<current.pets)return
      current=d
      const muted=d.muted
      heading.textContent=d.name
      if(d.rarity)kind.replaceChildren(species[d.species]||d.species,' · ',d.shiny?
        e('span',{class:'di-shiny'},'✦ '+d.rarity+tr('k0943')):d.rarity)
      if(d.traits)attributes.replaceChildren(...Object.entries(d.traits).map(([key,value])=>
        meter(key,traits[key]||key,value,100)))
      mute.textContent=muted?tr('k0944'):tr('k0945')
      note.textContent=muted?tr('k0946'):
        tr('k0947')
      totals.textContent=d.turns+tr('k0948')+d.pets+tr('k0949')
      const xp=d.petXp
      gain.textContent=d.petted&&xp&&d.xp_for_level?tr('k0950')+xp.lastPet+' XP':''
      gain.hidden=!gain.textContent
      gain.dataset.capped=String(xp?.lastPet===0)
      xpInfo.hidden=!xp
      if(xp){
        const left=xp.limit-xp.counted,waiting=d.pets-xp.counted
        xpInfo.textContent=!d.xp_for_level?tr('k0951'):left?
          tr('k0952')+xp.perPet+tr('k0953')+left+tr('k0954'):
          tr('k0955')+xp.counted+'/'+xp.limit+tr('k0956')+(waiting?
            tr('k0957')+waiting+tr('k0958')+xp.perTurn+tr('k0954'):
            tr('k0959')+xp.perTurn+tr('k0954'))
      }
      progress.replaceChildren(meter('level',tr('k0960')+d.level,d.xp_for_level?d.xp_into_level:1,d.xp_for_level||1,
        d.xp_for_level?d.xp_into_level+' / '+d.xp_for_level+' XP':tr('k0961')),xpInfo)
    }
    update(data)
    window.addEventListener('icode:buddy',ev=>{if(ev.detail?.name)update(ev.detail)},{signal})
    api.buddyFloat.bindReply(sessionId,answer,data.persona,signal)
    const ask=async()=>{
      gain.hidden=true
      const result=await api.buddyFloat.pet(sessionId,{...current,replyUi:current.replyUi||data.replyUi})
      if(live()&&result)update(result)
    }
    const pet=primary(tr('k0962'),ask)
    const portrait=data.icon&&e('img',{src:data.icon,alt:'',class:'di-portrait',draggable:false})
    const touch=portrait&&button(portrait,()=>pet.click(),'di-pat',tr('k0962')+data.name)
    show(warning,
      row(touch,stack(heading,kind,totals)),
      answer,progress,attributes,
      row(pet,mute,reset,filler(),small(data.hatched+tr('k0963'))),note,
      form(tr('k0964'),text,()=>go('buddy',{args:'name '+text.value})))
    api.buddyFloat.animate(portrait,data,signal)
    if(requestPet){
      const result=await api.buddyFloat.pet(sessionId,data)
      if(live()&&result)update(result)
    }
  }
  pages.theme=async({show,args,go})=>{
    const themes=service('theme')
    if(!themes)return show(empty(tr('k0969')))
    const apply=async id=>{await themes.setTheme(id);notify(tr('k0965'))}
    const options=[['system',tr('k0966')],['light',tr('k0967')],['dark',tr('k0968')]]
    if(options.some(([id])=>id===args))await apply(args)
    else if(args)return go('palette',{selected:args})
    show(p(tr('k0969')),row(options.map(([id,label])=>button(label,()=>apply(id)))),
      title(tr('k0970')),['text','code','terminal'].map((role,i)=>{
        const size=input(tr('k0971'),themes.getTheme().fontSizes?.[role]||14,'number')
        size.min='8';size.max='48'
        return row([tr('k0972'),tr('k0973'),tr('k0974')][i],size,button(tr('k0975'),async()=>{
          const n=Number(size.value)
          if(!Number.isFinite(n)||n<8||n>48)throw new Error(tr('k0971'))
          await themes.setFontSize(role,n)
        }))
      }),card(title(tr('k0976')),p(tr('k0977')),jump('palette',tr('k0978'))))
  }
  pages.language=async({show,args})=>{
    const locale=service('locale')
    if(!locale)return show(empty(tr('k0981')))
    const options=locale.getSnapshot().available||locale.getSnapshot().locales||[{id:'zh',label:tr('k0979')},{id:'en',label:'English'}]
    const apply=async id=>{
      await api.panel.applyLanguage(id)
      notify(tr('k0980'))
    }
    if(args)await apply(args.split('-')[0])
    show(p(tr('k0981')),
      row(options.map(o=>button(o.label||o.name||o.id||o,()=>apply(o.id||o)))),
      jump('settings',tr('k0982'),{filter:'ui.locale'}))
  }
})()
