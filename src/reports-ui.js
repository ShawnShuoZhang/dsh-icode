(() => {
  const api=window.dshIcode
  if(!api?.isIcode)return
  const {pages,service,close,copyButton,action,backTo,pauseButton,download,notify,e,p,small,row,stack,card,title,pre,more,field,
    input,select,button,primary,danger,jump,empty,warn,code,name,filler,choice,tiles,stat,form,table,fmt,when}=api.panel
  const groups=(object)=>stack(Object.entries(object).map(([key,items])=>row(name(key),items.map(code))))
  const details=(label,items)=>items&&(Array.isArray(items)?items.length:Object.keys(items).length)?
    more(label,pre(items)):null
  const pretty={
    SessionReady:'会话就绪',AgentRuntimeUpdated:'运行环境已更新',ProfileSwitched:'已切换智能体',
    SessionSaved:'已保存会话',TurnStarted:'开始回复',TurnFinished:'结束回复',
    AgentLoadStarted:'开始加载 Agent',AgentLoadFinished:'Agent 已就绪',
    InvocationToolCallStart:'工具调用',InvocationToolCallResult:'工具结果',InvocationToolCallProgress:'执行进度',
    InvocationToolCallArgsUpdated:'参数更新',InvocationToolCallStatusUpdated:'状态更新',
    InvocationPaused:'暂停',InvocationResumed:'恢复',InvocationAborted:'中止',InvocationCascadeAborted:'中止子任务',
    InvocationStarted:'开始执行',InvocationProgress:'运行进度',InvocationRetryAttempt:'正在重试',InvocationSteered:'已调整方向',
    UserInjectResult:'插入消息',SandboxAccessDenied:'沙箱拒绝',AgentLoadProgress:'加载',Error:'错误',Warning:'提示',
    InvocationCompactionStarted:'压缩上下文',InvocationCompactionFinished:'压缩完成',ContextCompressed:'已压缩上下文',
    InvocationCompactionCommitted:'已提交压缩',TodoListUpdated:'待办更新',SideQuestion:'旁路提问',BackgroundTasksChanged:'后台任务更新',
    InvocationCompactionProgress:'上下文压缩进度',CompactionProgress:'压缩进度',ToolCompacted:'工具记录压缩',
    InvocationContextUpdate:'扩展上下文',InvocationMessage:'子 Agent 回复',ApprovalReviewed:'审批结果',
    ImageAttachmentCompressionStarted:'正在压缩附件',ImageAttachmentCompressionFinished:'已压缩附件',
    UnansweredInputDropped:'未答复的输入',InvocationContextPressure:'上下文容量预警',
  }
  const phase=value=>({running:'运行中',done:'已完成',completed:'已完成',cancelled:'已取消',canceled:'已取消',
    succeeded:'已成功',failed:'已失败',aborted:'已中止',paused:'已暂停',pending:'等待中',error:'出错'})[value]||value
  pages.debug=async({show,session,onActivity,live})=>{
    const query=input('筛选事件、工具或内容','','search')
    const list=stack(),count=small(),none=empty('运行后可在这里查看 iCode 事件')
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
      count.textContent=(term?matches.length+' / ':'')+visible.size+' 条事件'
      none.textContent=term?'没有匹配的事件。':'运行后可在这里查看 iCode 事件'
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
    if(data.missing)return show(empty('请选择会话'))
    data.events.forEach(add)
    pending.forEach(add)
    pending.length=0
    ready=true
    const pause=pauseButton(paused=>{
      frozen=paused?new Map(events):null
      draw()
    },'更新')
    query.oninput=draw
    show(row(query,count,pause),list)
    draw()
  }
  pages.tasks=async({show,session,tick,go,jobId,from,tab})=>{
    if(jobId){
      const log=pre(''),info=row(),actions=row()
      let latest
      const reload=async()=>{
        const {job,text,logPath,from:offset,next}=await session('jobLog',{jobId,from})
        const total=job.output.total
        if(latest===job.status+total)return
        latest=job.status+total
        info.replaceChildren(code(phase(job.status)),name(job.label),small(offset+' – '+next+' / '+total+' 字节'))
        const bottom=log.scrollHeight-log.clientHeight-log.scrollTop<24
        log.textContent=text||'等待命令输出…'
        if(bottom&&from===undefined)log.scrollTop=log.scrollHeight
        const jumpTo=n=>go('tasks',{jobId,from:n})
        actions.replaceChildren(backTo('返回任务',()=>go('tasks')),copyButton('复制这段输出',text))
        if(logPath)actions.append(copyButton('复制日志路径',logPath,{showLabel:true,help:logPath}))
        if(offset)actions.append(action('chevron-left','上一页',()=>jumpTo(Math.max(0,offset-131072))))
        if(next<total)actions.append(action('chevron-right','下一页',()=>jumpTo(next)))
        if(from!==undefined)actions.append(button('跟随最新输出',()=>jumpTo()))
        if(job.status==='running')actions.append(danger('停止命令',()=>session('controlAction',{action:'stopJob',id:jobId})))
      }
      show(info,log,actions)
      await reload()
      if(from===undefined)tick(reload)
      return
    }
    const controls=stack(), history=stack()
    const filter=select([['key','关键事件'],['all','全部事件'],['tool','工具'],['sub','子 Agent'],['issue','错误和重试'],['compact','上下文']])
    filter.setAttribute('aria-label','筛选运行事件')
    let key=''
    const control=async(action,id)=>{
      await session('controlAction',{action,id})
      notify('已发送操作')
    }
    const refresh=async()=>{
      const status=await session('monitor')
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
      const list=[row(code(status.running?'运行中':'空闲'),name(status.agent),small(status.modelName||status.model),
        small(status.stats.turns+' 轮 · '+status.stats.steps+' 步'),filler(),
        status.running&&action('stop-fill','停止当前任务',()=>session('cancel'),{cls:'di-danger',showLabel:true}),
        status.retry&&!status.running&&jump('retry','重试原轮次'))]
      if(status.running)list.push(row(jump('inject'),jump('steer'),status.background&&button('命令转后台',()=>control('background')),
        status.waitId&&action('play','跳过重试等待',()=>control('skipRetry',status.waitId),{showLabel:true}),
        status.sleepIds.map((id,index)=>{
          const label=status.sleepIds.length>1?'跳过休眠 '+(index+1):'跳过休眠'
          const task=events.find(e=>e.call_id===id&&e.kind==='InvocationToolCallStart')
          return action('play',label,()=>control('skipSleep',id),{showLabel:true,help:task?.text||label})
        })))
      if(status.injections.length)list.push(...status.injections.map(msg=>row(small(msg.content[0].text),
        button('立即调整',()=>control('steerInject',msg.id)),button('撤回',()=>control('cancelInject',msg.id)))))
      if(status.todos.length)list.push(card(title('待办'),status.todos.map(t=>row(code(
        ({in_progress:'进行中',completed:'已完成',pending:'待开始'})[t.status]||t.status),
        e('span',{title:t.active_form},t.content)))))
      else if(!status.running&&!status.jobs.length&&!Object.keys(status.paused).length&&(!tab||!events.length))
        list.push(empty('当前会话暂无待办。'))
      if(status.hooks.length)list.push(card(title('运行中的 Hook'),status.hooks.map(h=>row(h.hook_id,code(h.queued?'排队中':'执行中'))),jump('hookLog','执行记录')))
      for(const [id,reason] of Object.entries(status.paused)){
        list.push(card(title('等待操作 · '+id),p(reason),row(primary('重试子任务',()=>control('retryAgent',id)),
          danger('中止子任务',()=>control('abortAgent',id)))))
      }
      const filterJobs=async show=>{await session('filterFinished',{area:'jobs',show});await refresh()}
      if(status.jobs.length||status.hiddenJobs)list.push(card(row(title('后台命令'),filler(),
        status.jobs.some(t=>t.status!=='running')&&button('隐藏已结束',()=>filterJobs(false)),
        status.hiddenJobs>0&&button('显示已隐藏的 '+status.hiddenJobs+' 条',()=>filterJobs(true))),
        status.jobs.map(t=>row(code(phase(t.status)),t.label,
        button('查看输出',()=>go('tasks',{jobId:t.id})),
        t.status==='running'&&action('stop-fill','停止',()=>control('stopJob',t.id))))))
      const agents=Object.groupBy(events.filter(x=>x.origin==='sub_agent'),x=>x.invocation)
      const tree=(id,depth=0)=>{
        const rows=agents[id],first=rows.at(-1)
        const parentId=rows.find(r=>r.parent_call_id)?.parent_call_id
        const sent=parentId&&events.find(r=>r.call_id===parentId&&r.kind==='InvocationToolCallStart')
        const answer=parentId&&events.find(r=>r.call_id===parentId&&r.kind==='InvocationToolCallResult')
        return stack(row(code(first.agent_name||'子 Agent'),small(id),answer?'已返回':pretty[rows[0].kind]||rows[0].kind),
          sent&&more('委派内容',pre(sent.text)),answer&&more('执行结果 · '+answer.duration_ms+' ms',pre(answer.text)),
          rows.filter(r=>r.kind==='InvocationToolCallStart').map(r=>small('↳ '+r.tool_name)),
          depth<10&&Object.keys(agents).filter(key=>agents[key][0].parent===id).map(key=>tree(key,depth+1)))
      }
      const roots=Object.keys(agents).filter(id=>!(agents[id][0].parent in agents))
      if(roots.length)list.push(card(title('子 Agent'),roots.map(id=>tree(id))))
      controls.replaceChildren(...list)
      const opened=new Set([...history.querySelectorAll('details[open]')].map(n=>n.dataset.key))
      history.replaceChildren(...selected.map(item=>{
        const box=more([small(new Date(item.time).toLocaleTimeString()),'  ',
          pretty[item.kind]||item.kind,'  ',item.tool_name||item.agent_name||'',item.status?' · '+phase(item.status):''],
          item.text?pre(item.text):null,pre({...item,text:undefined}))
        box.dataset.key=[item.time,item.kind,item.call_id].join('-')
        box.open=opened.has(box.dataset.key)
        return box
      }),...(!selected.length?[empty('当前没有这些事件。已保存的执行历史可在“执行轨迹”查看。')]:[]))
    }
    filter.onchange=refresh
    show(controls,row(title('实时事件'),filter,!tab&&[filler(),jump('requests'),jump('hookLog'),jump('trajectory')]),history)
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
    const header=item=>'第 '+item.range.join(' – ')+' 轮 · '+item.id
    if(selection){
      const {rows,next}=await session('folds',{id:selection.id,index,offset})
      const labels={prompt:'用户',response:'回答','tool-call':'工具调用','tool-result':'工具结果'}
      show(row(backTo('上下文摘要',()=>go('fold')),code(header(selection))),
        more('摘要',pre(selection.summary)),title('压缩前的历史'),
        offset?button('回到开头',()=>go('fold',{index})):null,
        rows.length?rows.map(r=>card(row(name(labels[r.kind]),filler(),copyButton('复制',r.text)),
          pre(r.text),r.truncated?small('仅展示前 65536 个字符'):null)):empty('没有可显示的消息。'),
        next!==null?primary('下一页',()=>go('fold',{index,offset:next})):null)
      return
    }
    const [page,{context}]=await Promise.all([session('events'),metrics(session)])
    const used=context?.pressureTokens,capacity=context?.contextWindow
    const measured=used!=null&&capacity>0
    const percent=measured?Math.round(used/capacity*1000)/10:null
    const rows=page.records.map(r=>r.event)
    const calls=rows.filter(r=>r.type==='tool/call')
    const boxes=calls.map(r=>{
      const result=rows.find(other=>other.type==='tool/result'&&other.data.message.toolCallId===r.data.callId)
      return more(r.data.name,pre(r.data.arguments),pre(result?.data.message.content||'等待结果'))
    })
    show(row(title('上下文占用'),filler(),measured&&name(percent===0&&used>0?'< 0.1%':percent+'%')),
      measured?stack(e('progress',{class:'di-context-bar',value:used,max:capacity,'aria-label':'上下文占用'}),
        row(small(fmt(used)+' / '+fmt(capacity)+' Token'),filler(),small('剩余 '+fmt(Math.max(0,capacity-used))+' Token'))):
        small(used==null?'暂未收到 iCode 的上下文用量。':fmt(used)+' Token · 模型未提供窗口大小'),
      title('iCode 压缩历史'),sections.length?sections.map(s=>card(
      row(name(s.range.length?header(s):s.id||'摘要'),filler(),
        s.readable?button('查看原始消息',()=>go('fold',{index:s.index})):small('仅保留摘要')),
      pre(s.summary))):empty('尚未产生压缩记录。'),
      title('最近的工具调用'),boxes.length?row(button('展开全部',()=>boxes.forEach(b=>b.open=true)),
        button('折叠全部',()=>boxes.forEach(b=>b.open=false))):empty('当前会话还没有工具调用。'),boxes)
  }
  pages.runtime=async({call,show,run,go})=>{
    const d=await call('icode/runtime')
    show(row(name(d.agent),code(({manual:'手动审批',auto:'自动审核',bypass:'跳过审批'})[d.approval]||d.approval),
      code(d.model.model_id||'default'),d.model.vision&&code('视觉')),
      card(small(d.cwd),small('原生会话 · '+d.session),more('模型详情',pre(d.model))),
      title('运行中的内置工具'),groups(d.builtin_tools),
      d.context_tools.length&&row(name('上下文'),d.context_tools.map(code)),
      d.sub_agent_tools.length&&row(name('子 Agent'),d.sub_agent_tools.map(code)),
      row(title('DSH 插件工具'),jump('tools','设置共享范围')),
      d.dsh_tools.length?row(d.dsh_tools.map(code)):p('当前没有共享工具'),
      d.dsh_children.length?row(small('子 Agent 也可以使用'),d.dsh_children.map(code)):null,
      title('MCP'),Object.keys(d.mcp_tools).length?groups(d.mcp_tools):p('没有已加载的 MCP 工具'),
      details('MCP 连接失败',d.mcp_failures),details('技能及来源',d.skill_details),
      details('快捷提示',d.shortcuts),details('记忆文件',d.memory_sources),details('Hooks',d.hook_sources),
      details('网络搜索',d.web_search_providers),details('扩展',d.extensions),details('扩展加载失败',d.extension_failures),
      row(jump('agents'),jump('mcp'),jump('skills'),primary('重新加载',async()=>{await run('/reload');await go('runtime')})))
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
        items.push({a,b,n,label:(weekly?a+' ～ '+b:a)+' · 新增 '+fmt(n)+' 令牌'})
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
      block.replaceChildren(row(title('新增令牌趋势'),filler(),
        button('按日',()=>change(false),weekly?'':'di-active'),
        button('按周',()=>change(true),weekly?'di-active':'')),
        detail,e('div',{class:'di-trend'},bars),
        row(begin>0&&nav('更早',1),small(items[0].a),filler(),small(items.at(-1).b),page>0&&nav('更晚',-1)))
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
      const grid=e('div',{class:'di-calendar'},[...'一二三四五六日'].map(k=>small(k)),small('周合计'))
      for(let i=0;i<pad;i++)grid.append(e('span'))
      for(let day=1;day<=total;day++){
        const key=month+'-'+String(day).padStart(2,'0')
        const value=data.days[key]||0
        const label=key+' · '+fmt(value)+' 新增令牌'
        const cell=button(String(day),()=>query(key,key),'',label)
        cell.setAttribute('aria-label',label)
        cell.setAttribute('aria-pressed',String(key>=data.start&&key<=data.end))
        if(value)cell.style.setProperty('--amount',(12+Math.round(Math.sqrt(value/max)*38))+'%')
        grid.append(cell)
        if((day+pad)%7===0||day===total){
          const a=monday(key),b=dayAt(a,6)
          const sum=bucket(data.days,a,7)
          const label='周合计 '+a+' ～ '+b+' · '+fmt(sum)+' 令牌'
          const week=button(sum.toLocaleString('zh-CN',{notation:'compact',maximumFractionDigits:1}),
            ()=>query(a,b),'di-week',label)
          week.setAttribute('aria-label',label)
          grid.append(week)
        }
      }
      block.replaceChildren(row(action('chevron-left','上个月',()=>{month=prev;draw()}),
        button(month,()=>query(first,last),'','查询整月'),
        action('chevron-right','下个月',()=>{month=next.slice(0,7);draw()})),grid,small('点击日、周合计或月份查看用量。周合计含跨月的完整自然周。'))
    }
    draw()
    return block
  }
  function hourly(hours){
    const max=Math.max(1,...hours)
    const peak=hours.indexOf(max)
    const label=i=>String(i).padStart(2,'0')+':00 · '+fmt(hours[i])+' 新增令牌'
    const detail=small(peak<0?'此区间没有用量记录。':'高峰 '+label(peak))
    return card(title('按小时合计'),detail,
      e('div',{class:'di-hours'},hours.map((n,i)=>{
        const bar=button('',()=>{detail.textContent=label(i)},'',label(i))
        bar.style.setProperty('--amount',100*n/max+'%')
        bar.setAttribute('aria-label',label(i))
        bar.addEventListener('mouseenter',()=>{detail.textContent=label(i)})
        return bar
      })),row(small('00'),filler(),small('06'),filler(),small('12'),filler(),small('18'),filler(),small('23')),
      small('按所选日期区间的本地时间统计，单位为新增令牌。'))
  }
  pages.usage=async({call,session,show,go,start,end})=>{
    const [data,live]=await Promise.all([call('icode/usage',{start,end}),metrics(session)])
    const from=input('开始日期',data.start,'date'),to=input('结束日期',data.end,'date')
    const t=data.total
    const days=Object.entries(data.days).filter(([k])=>k>=data.start&&k<=data.end)
    const high=Math.max(...days.map(([,val])=>val),1)
    const stats=group=>table(['分组','调用','新输入','缓存','输出','令牌/秒','失败'],data[group].map(r=>[
      r.label||'未指定',fmt(r.calls),fmt(r.new_input),fmt(r.cache_read),fmt(r.output),r.speed?.toFixed(1)??'—',r.failed]))
    const query=(start,end)=>go('usage',{start,end})
    const {uncachedInputTokens:inputTokens,cacheReadTokens:read,cacheWriteTokens:write,outputTokens:output}=live.usage
    const total=inputTokens+read+write+output
    show(row(title('当前会话'),small(live.stats.turns+' 轮 · '+live.stats.steps+' 步')),
      tiles([stat('总 Token',fmt(total)),stat('未缓存输入',fmt(inputTokens)),stat('命中缓存',fmt(read)),stat('输出',fmt(output))]),
      more('当前会话 · Token 和计时',pre(live)),
      title('全部会话'),row(from,to,primary('查询',()=>query(from.value,to.value)),
      button('今天',()=>query(data.today,data.today)),
      button('本周',()=>query(monday(data.today),data.today)),
      [7,30].map(n=>button('近 '+n+' 天',()=>query(dayAt(data.today,1-n),data.today))),
      button('全部',()=>go('usage'))),
      tiles([stat('新增令牌',fmt(t.new_tokens)),stat('模型调用',fmt(t.calls)),stat('缓存命中率',t.cache_hit==null?'—':(t.cache_hit*100).toFixed(1)+'%')]),
      t.unreported?small(t.unreported+' 次调用未上报用量。'):null,data.errors?warn(data.errors+' 份日志未能读取。'):null,
      e('div',{class:'di-columns'},calendar(data,query),hourly(data.hours)),
      trend(data,query,!start&&!end),
      days.length?more('每日用量 · 点击日期查看当天',days.map(([day,value])=>
        e('div',{class:'di-strip'},button(day,()=>go('usage',{start:day,end:day})),
          e('div',{class:'di-bar',style:'width:'+100*value/high+'%'}),fmt(value)))):null,
      title('模型'),stats('models'),
      more('模型配置',stats('profiles')),more('调用来源',stats('sources')),more('工作目录',stats('workdirs')))
  }
  pages.export=async({sessionId,session,show})=>{
    const markdown=await session('export')
    const url=new URL('icode/session.export',document.baseURI)
    url.searchParams.set('sessionId',sessionId)
    show(row(primary('下载 ZIP',()=>e('a',{href:url.href,download:sessionId+'.zip'}).click()),
      action('download','下载 Markdown',()=>download(sessionId+'.md',markdown,'text/markdown')),
      copyButton('复制 Markdown',markdown),jump('trajectory')),
      p('导出仅保存到本机。消息和工具输出可能包含私人信息。附件以引用形式保留。'),pre(markdown))
  }
  pages.man=async({call,show,args,run})=>{
    const {commands,extra}=await call('icode/manual')
    const query=input('搜索命令',args.replace(/^\//,''))
    const list=stack()
    const draw=()=>{
      const term=query.value.toLowerCase()
      const all=[...commands,...Object.entries(extra).map(([name,[description,hint]])=>({name,description,usage:'/'+name+' '+hint}))]
      const result=all.filter(c=>[c.name,c.description,...(c.aliases||[])].some(k=>k.toLowerCase().includes(term)))
      list.replaceChildren(...result.map(c=>{
        const block=more([code('/'+c.name),'　',c.description],stack(name(c.usage),
          c.aliases?.length?small('别名 · '+c.aliases.join('、')):null,c.body?pre(c.body):null))
        block.open=result.length===1
        return block
      }))
    }
    query.oninput=draw
    draw()
    show(query,p('手册正文来自当前 iCode 安装。终端快捷键仅适用于原生终端界面。'),list)
  }
  pages.help=({show})=>show(title('在 DSH 中使用 iCode'),
    p('在左上角切换后端。工作区、会话和草稿分别保留，切走时任务继续运行。'),
    card(title('输入和发送'),
      p('输入 ',code('/'),' 查找命令，',code('@'),' 引用文件、会话或插件。用 ',code('/man 命令名'),' 查用法。'),
      p('在空输入框按 ',code('#'),' 选 Agent，',code('$'),' 选模型，',code('!'),' 打开终端。'),
      p('输入框旁的伙伴可以拖动。点击头像查看等级和属性、摸摸伙伴，或恢复默认位置。'),
      p('Enter 发送，Ctrl+J 换行，Ctrl+O 放大编辑或导入任务文件，Ctrl+R 查看提示历史。')),
    card(title('查看会话'),
      p('打开已有会话或发送第一条消息后，点「执行轨迹」查看各轮耗时、定位问题或导出数据。点「运行状态」查看当前任务和工具调用。'),
      p('在 DSH 通用设置中开启「显示代码工作视图」后，可从「执行轨迹」的「明细」菜单打开「DSH 轨迹」，查看原生时间线。'),
      p('点输入框下的上下文百分比或 Token 数，先看摘要，再点浮层底部的「上下文与压缩历史」或「用量统计」。点会话标题旁的工具数查看「运行环境」。'),
      p('标签放不下时，点标签栏的「更多会话视图」。如果缺少工具数或用量指示，可以从会话标题的「更多操作」打开相应详情。'),
      p('打开右侧边栏，在「开始」页选择「顺便问」或「文件变更」。已有标签时，点右栏的「＋」打开「开始」页。')),
    card(title('任务、工具和审批'),
      p('在会话面板查看待办和后台命令，输入 ',code('/tasks'),' 打开「运行状态」。回复时发送的新消息会排队。用 ',code('/steer'),' 调整方向，',code('/btw'),' 单独提问。'),
      p('Ctrl+B 停止当前任务。执行命令时可用 Ctrl+T 转后台。'),
      p('从左下角「更多」进入「DSH 工具」，设置共享范围。输入框下方选择审批方式，点会话标题旁的待处理提示查看请求。')),
    card(title('检查和恢复'),
      p('在会话「更多操作」中打开「iCode 会话记录」，查找和恢复以前的会话。用 ',code('/fork'),' 创建分支。'),
      p('点用户消息旁的撤回按钮可预览回滚范围，默认只回退对话。左侧会话菜单可交还终端。')),
    card(title('常用快捷键'),p('Ctrl+G 收放侧栏　Ctrl+Alt+, 设置'),
      p('F1 会话　F2 Agent　F4 模型　F6 日志　F8 指南　F9 终端配色　F10 设置　F12 执行轨迹'),
      small('浏览器可能保留部分快捷键。可以改用界面菜单或斜杠命令。')))
  pages.buddy=async({call,show,args,go,signal,live,sessionId})=>{
    const requestPet=/^pet(?:\s|$)/i.test(args.trim())
    const data=await call('icode/buddy',{args:requestPet?'':args})
    if(!live())return
    const warning=data.severity==='warning'?warn(data.message):null
    const reset=api.buddyFloat.moved()?button('恢复默认位置',()=>{api.buddyFloat.reset();reset.remove()}):null
    if(!data.name)return show(warning||p(requestPet?'还没有伙伴，先孵化一只再摸摸吧。':'孵化一只 iCode 伙伴，聊天时它会陪在输入框旁边。'),
      row(primary('孵化伙伴',()=>go('buddy',{args:'hatch'})),reset))
    const traits={focus:'专注',curiosity:'好奇',grit:'毅力',charm:'魅力'}
    const species={alien:'外星人',axolotl:'六角恐龙',bat:'蝙蝠',bee:'蜜蜂',cactus:'仙人掌',capybara:'水豚',
      cat:'猫',crab:'螃蟹',dragon:'龙',duck:'鸭子',fox:'狐狸',frog:'青蛙',ghost:'幽灵',goose:'鹅',
      jelly:'水母',llama:'美洲驼',mushroom:'蘑菇',octopus:'章鱼',owl:'猫头鹰',panda:'熊猫',penguin:'企鹅',
      rabbit:'兔子',robot:'机器人',shark:'鲨鱼',snail:'蜗牛',snake:'蛇',tabby:'虎斑猫',turtle:'乌龟'}
    const text=input('伙伴新名字',data.rawName)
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
        e('span',{class:'di-shiny'},'✦ '+d.rarity+' 闪光'):d.rarity)
      if(d.traits)attributes.replaceChildren(...Object.entries(d.traits).map(([key,value])=>
        meter(key,traits[key]||key,value,100)))
      mute.textContent=muted?'取消静音':'静音'
      note.textContent=muted?'已静音。抚摸仍会计数和播放动作，不会请求模型。':
        '摸摸时会将本会话最近的对话片段发给伙伴模型，未单独设置时跟随当前模型。'
      totals.textContent=d.turns+' 轮对话 · '+d.pets+' 次抚摸'
      const xp=d.petXp
      gain.textContent=d.petted&&xp&&d.xp_for_level?'本次 +'+xp.lastPet+' XP':''
      gain.hidden=!gain.textContent
      gain.dataset.capped=String(xp?.lastPet===0)
      xpInfo.hidden=!xp
      if(xp){
        const left=xp.limit-xp.counted,waiting=d.pets-xp.counted
        xpInfo.textContent=!d.xp_for_level?'已满级，抚摸仍会计数。':left?
          '每次抚摸 +'+xp.perPet+' XP，当前还可计入 '+left+' 次。':
          '抚摸经验已达当前上限（'+xp.counted+'/'+xp.limit+' 次）。'+(waiting?
            '还有 '+waiting+' 次待计入，每完成一轮对话最多再计 '+xp.perTurn+' 次。':
            '完成一轮对话后可再计入 '+xp.perTurn+' 次。')
      }
      progress.replaceChildren(meter('level','等级 '+d.level,d.xp_for_level?d.xp_into_level:1,d.xp_for_level||1,
        d.xp_for_level?d.xp_into_level+' / '+d.xp_for_level+' XP':'已满级'),xpInfo)
    }
    update(data)
    window.addEventListener('icode:buddy',ev=>{if(ev.detail.name)update(ev.detail)},{signal})
    api.buddyFloat.bindReply(sessionId,answer,data.persona,signal)
    const ask=async()=>{
      gain.hidden=true
      const result=await api.buddyFloat.pet(sessionId,{...current,replyUi:current.replyUi||data.replyUi})
      if(live()&&result)update(result)
    }
    const pet=primary('摸摸',ask)
    const portrait=data.icon&&e('img',{src:data.icon,alt:'',class:'di-portrait',draggable:false})
    const touch=portrait&&button(portrait,()=>pet.click(),'di-pat','摸摸'+data.name)
    show(warning,
      row(touch,stack(heading,kind,totals)),
      answer,progress,attributes,
      row(pet,mute,reset,filler(),small(data.hatched+' 孵化')),note,
      form('改名',text,()=>go('buddy',{args:'name '+text.value})))
    api.buddyFloat.animate(portrait,data,signal)
    if(requestPet)await api.buddyFloat.pet(sessionId)
  }
  pages.theme=async({show,args,go})=>{
    const themes=service('theme')
    const apply=id=>{themes.setTheme(id);notify('已应用界面主题')}
    const options=[['system','跟随系统'],['light','浅色'],['dark','深色']]
    if(options.some(([id])=>id===args))apply(args)
    else if(args)return go('palette',{selected:args})
    show(p('使用 DSH Web 的外观设置，两个标签共用。'),row(options.map(([id,label])=>button(label,()=>apply(id)))),
      title('字号'),['text','code','terminal'].map((role,i)=>{
        const size=input('像素',themes.getTheme().fontSizes?.[role]||14,'number')
        return row(['界面','代码','终端'][i],size,button('应用',()=>themes.setFontSize(role,Number(size.value))))
      }),card(title('iCode 终端'),p('预览内置配色，创建或编辑自定义主题。'),jump('palette','管理终端主题')))
  }
  pages.language=async({show,args})=>{
    const locale=service('locale')
    const options=locale.getSnapshot().available||locale.getSnapshot().locales||[{id:'zh',label:'中文'},{id:'en',label:'English'}]
    const apply=id=>{locale.setLocale(id);notify('已应用界面语言')}
    if(args)apply(args.split('-')[0])
    show(p('调整 DSH Web 界面语言。iCode 的原生配置可以在设置中单独管理。'),
      row(options.map(o=>button(o.label||o.name||o.id||o,()=>apply(o.id||o)))),
      jump('settings','iCode 终端语言',{filter:'ui.locale'}))
  }
})()
