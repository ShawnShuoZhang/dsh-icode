(() => {
  const api=window.dshIcode
  if(!api?.isIcode)return
  const {pages,e,pre,stack,row,card,button,small,input,select,empty,form,code,p,
    jump,copyButton,action,backTo,pauseButton,draft,download,error,choice,filler,pick,field,title,primary,more,warn}=api.panel

  function tone(){
    if(!window.AudioContext)return
    const ctx=new AudioContext()
    const osc=ctx.createOscillator(),gain=ctx.createGain()
    osc.frequency.value=640
    gain.gain.setValueAtTime(.025,ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(.0001,ctx.currentTime+.16)
    osc.connect(gain).connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime+.17)
    setTimeout(()=>ctx.close().catch(()=>{}),500)
  }
  api.panel.alert=info=>{
    const {sessionId,flow,sound,popup,suppress,type}=info
    if(suppress&&document.hasFocus()&&!document.hidden&&!window.frameElement?.hidden)return
    const labels={approval_required:'等待你的审批',ask_user:'有待回答的问题',turn_complete:'任务已完成',turn_error:'任务遇到错误'}
    const text=(flow?'iCode 工作流':'iCode')+' · '+labels[type]
    if(popup){
      const select=async()=>{
        window.top.focus()
        if(window.frameElement?.hidden)await parent.dshIcode.activate('icode')
        if(flow)await api.panel.open('workflow',{key:flow})
        else{
          await api.panel.choose(sessionId)
          if(type==='approval_required'||type==='ask_user')await api.panel.open('requests',{sessionId})
        }
      }
      if(window.Notification?.permission==='granted'){
        try{
          const notice=new Notification(text,{tag:'icode-'+(flow||sessionId),silent:!sound})
          notice.onclick=()=>{notice.close();select().catch(error)}
          return
        }catch{ /* some WebViews do not implement Notification */ }
      }
      if(api.selected()){
        const notice=api.notice(text,true)
        notice.append(button('查看',select))
        setTimeout(()=>notice.remove(),5000)
      }
    }
    // A short local alert is available after the browser permits audio.
    if(sound&&navigator.userActivation?.hasBeenActive)try{tone()}catch{}
  }
  api.panel.notificationButton=()=>{
    const action=button('启用浏览器通知',async()=>{
      if(window.Notification)await Notification.requestPermission()
      setTimeout(render)
    })
    function render(){
      action.disabled=!window.Notification||Notification.permission!=='default'
      action.textContent=!window.Notification?'此浏览器仅支持页面提醒':
        Notification.permission==='granted'?'已允许桌面通知':
        Notification.permission==='denied'?'浏览器已拒绝，请在站点设置中修改':'启用浏览器通知'
    }
    render()
    return action
  }

  pages.migrate=async({call,show,tick,live,go,plan})=>{
    const rpc=(action,args={})=>call('icode/migration',{action,...args})
    const {root,last}=await rpc('status')
    const route=item=>stack(small('来源　'+item.source),small('目标　'+item.destination))
    const failed=entries=>entries?.length?more('无法复制 · '+entries.length,
      pre(entries.map(x=>x.path+'　'+x.reason).join('\n'))):null
    const summary=(label,ids)=>ids?.length?more(label+' · '+ids.length,pre(ids.join('\n'))):null
    const back=()=>go('migrate')
    const info=small('当前存储目录　'+root)
    if(last?.running){
      show(card(title('正在复制会话'),route(last),p('共 '+last.total+' 个条目。可以关闭面板，复制期间请保持服务运行。')))
      tick(async()=>{if(!(await rpc('status')).last?.running&&live())await back()},650)
      return
    }
    if(plan){
      const names=present=>plan.items.filter(i=>i.present===present).map(i=>i.name)
      const list=names(false)
      const copy=async()=>{
        if(!confirm('将 '+list.length+' 个会话复制到以下目录，可能包含对话、附件和日志。确认目标可信且仅供本人使用？\n'+plan.destination))return
        await rpc('copy',{key:plan.key,confirm:true})
        if(live())await back()
      }
      return show(card(title('迁移预览'),route(plan),summary('待复制',list),summary('已存在，将跳过',names(true)),
        failed(plan.rejected),row(button('返回修改',back),list.length?primary('复制 '+list.length+' 个会话',copy):
          small('没有可复制的会话。'))),info)
    }
    const source=input('源会话目录',root)
    const destination=input('目标会话目录')
    const preview=async()=>{
      const data=await rpc('preview',{source:source.value,destination:destination.value})
      if(live())await go('migrate',{plan:data})
    }
    show(last?card(title('最近一次迁移'),route(last),last.error?warn(last.error):null,
      last.copied?p('已复制 '+last.copied.length+' 个会话'):null,summary('复制成功',last.copied),
      summary('目标已存在',last.present),summary('正在使用',last.active),summary('写入繁忙',last.busy),
      failed(last.failed),row(jump('sessions','查看会话'),action('download','下载报告',()=>
        download('icode-migration.json',JSON.stringify(last,null,2),'application/json')))):null,
      card(title('复制原生会话'),info,p('保留源目录，跳过已存在或正在使用的会话。可先在会话列表中选择「交还终端」释放锁。'),
        field('来源',row(source,pick(source))),field('目标',row(destination,pick(destination))),
        row(primary('预览迁移',preview),button('交换目录',()=>{
          const value=source.value;source.value=destination.value;destination.value=value
        }),jump('settings','存储设置',{args:'sessions'}))),
      small('迁移仅复制 iCode 会话数据。当前存储目录保持不变，修改存储路径后请重启后端。'))
  }

  pages.history=async({args,call,show,live,signal})=>{
    const search=input('搜索历史提示',args)
    const list=stack(),summary=small(),pager=row()
    let offset=0,seq=0,timer,previous=[]
    const load=async(start=0)=>{
      const id=++seq
      const data=await call('icode/history',{query:search.value,offset:start})
      if(id!==seq||!live())return
      offset=start
      summary.textContent='匹配 '+data.count+' 条'
      list.replaceChildren(...(data.enabled?data.items.length?data.items.map(text=>choice(
        text.split('\n')[0].slice(0,95),text.includes('\n')?text.slice(text.indexOf('\n')+1,text.indexOf('\n')+125):'',
        ()=>draft(text),'放回输入框')):[empty('暂无匹配的历史提示。')]:
        [card(p('iCode 提示历史已关闭。可以在设置中搜索 history.prompt.enabled，修改后重启后端。'),jump('settings'))]))
      pager.replaceChildren()
      if(offset)pager.append(action('chevron-left','上一页',()=>load(previous.pop()||0)))
      if(data.next<data.count)pager.append(action('chevron-right','下一页',()=>{previous.push(offset);return load(data.next)}))
    }
    search.oninput=()=>{
      previous=[]
      seq++
      clearTimeout(timer)
      timer=setTimeout(()=>load().catch(err=>{if(live())error(err)}),200)
    }
    signal.addEventListener('abort',()=>clearTimeout(timer),{once:true})
    show(row(search,summary),small('来自 iCode 提示历史，按时间倒序。选择一条追加到草稿，原内容会保留。'),list,pager)
    search.focus()
    await load()
  }

  pages.diagram=async({call,show,live})=>{
    const list=await call('icode/diagram')
    const source=api.panel.area('Mermaid 源码',list[0]?.source||'',6)
    const choose=select([...list.map((v,i)=>[String(i),'第 '+v.turn+' 轮 · '+
      (v.role==='assistant'?'助手':'用户')+' · '+v.source.split('\n')[0].slice(0,32)]),['custom','输入源码']])
    choose.setAttribute('aria-label','选择 Mermaid 图表')
    const canvas=pre('','di-diagram'),info=small(),warnings=stack()
    let size=14,stamp=0
    const zoom=d=>{size=d?Math.max(10,Math.min(30,size+d)):14;canvas.style.fontSize=size+'px'}
    const draw=async()=>{
      const seq=++stamp
      const data=await call('icode/diagram',{source:source.value})
      if(!live()||seq!==stamp)return
      canvas.textContent=data.rows
      canvas.hidden=false
      canvas.scrollTop=canvas.scrollLeft=0
      info.textContent=data.kind+' · '+data.width+' × '+data.height
      warnings.replaceChildren(...data.warnings.map(warn))
    }
    const edit=more('编辑源码',source,row(primary('渲染',draw),copyButton('复制源码',()=>source.value),
      action('download','下载源码',()=>download('diagram.mmd',source.value))))
    edit.open=canvas.hidden=!list.length
    choose.onchange=()=>{
      if(choose.value==='custom'){source.value='';edit.open=true;source.focus();return}
      source.value=list[Number(choose.value)].source
      edit.open=false
      draw().catch(error)
    }
    source.oninput=()=>{choose.value='custom';stamp++}
    show(row(choose,info,filler(),action('disable','缩小',()=>zoom(-2)),button('重置字号',()=>zoom(0)),
      action('plus','放大',()=>zoom(2))),canvas,warnings,edit,
      small('使用本机 iCode 离线排版。打开对话中的 Mermaid 代码块，或粘贴源码预览。'),
      row(copyButton('复制图表',()=>canvas.textContent),action('download','下载图表',()=>download('diagram.txt',canvas.textContent))))
    if(list.length)await draw()
  }

  // The guide comes from the user's installation. Never evaluate HTML,
  // remote images, commands or links embedded in a Markdown file.
  function guideBody(text){
    const block=e('article',{class:'di-guide'})
    let lines,paragraph=[]
    const append=(node,raw)=>{
      for(const fragment of raw.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)){
        if(fragment.startsWith('**')&&fragment.endsWith('**'))node.append(e('strong',{},fragment.slice(2,-2)))
        else if(fragment.startsWith('`')&&fragment.endsWith('`'))node.append(code(fragment.slice(1,-1)))
        else node.append(fragment)
      }
      block.append(node)
    }
    const flush=()=>{
      if(paragraph.length)append(p(),paragraph.join('\n'))
      paragraph=[]
    }
    for(const line of text.split(/\r?\n/)){
      if(/^\s*```/.test(line)){
        flush()
        if(lines){block.append(pre(lines.join('\n')));lines=null}
        else lines=[]
      }else if(lines)lines.push(line)
      else if(/^#{1,6}\s+/.test(line)){flush();append(e('h3'),line.replace(/^#+\s+/,''))}
      else if(!line.trim())flush()
      else paragraph.push(line.replace(/^(\s*)[-*]\s+/,'$1• '))
    }
    flush()
    if(lines)block.append(pre(lines.join('\n')))
    return block
  }
  pages.guide=async({args,call,show,go,id,locale})=>{
    const data=await call('icode/guide',{query:args,locale})
    const back=()=>go('guide',{args,locale:data.locale})
    const langs=select(data.locales.map(lang=>[lang,lang==='zh-Hans'?'中文':lang==='en'?'English':lang]),
      data.locale,()=>go('guide',{id,locale:langs.value}))
    langs.setAttribute('aria-label','指南语言')
    if(id){
      const item=await call('icode/guide',{id,locale:data.locale})
      return show(row(backTo('全部主题',back),langs,filler(),copyButton('复制原文',item.body),
        action('download','下载',()=>download(item.path.split('/').pop(),item.body,'text/markdown'))),
        guideBody(item.body))
    }
    const query=input('搜索标题和正文',args)
    show(row(langs,small('本机 iCode · '+data.items.length+' 个主题')),
      form('查找',query,()=>go('guide',{args:query.value,locale:data.locale})),
      data.items.length?data.items.map(item=>choice(item.title,item.path,()=>go('guide',{
        id:item.id,locale:data.locale,args}))):empty('没有匹配的主题。'))
  }
  pages.diagnostics=async({call,show,tick,live})=>{
    const issues=api.integration?.()||[]
    const backendInfo=await call('backend/info',{}).catch(()=>({warnings:[]}))
    const backendWarnings=Array.isArray(backendInfo?.warnings)?backendInfo.warnings:[]
    const module=select([['','所有模块']])
    module.setAttribute('aria-label','日志模块')
    const level=select([['debug','DEBUG'],['info','INFO'],['warning','WARNING'],['error','ERROR']],'info')
    level.setAttribute('aria-label','最低日志级别')
    const list=pre(''),search=input('筛选已加载的日志'),counter=small()
    list.classList.add('di-logs')
    let lines=[],cursor={},paused=false,seq=0
    const draw=()=>{
      const selected=lines.filter(v=>v.toLowerCase().includes(search.value.trim().toLowerCase()))
      list.textContent=selected.join('\n')||'暂无匹配的模块日志'
      list.scrollTop=list.scrollHeight
      counter.textContent=selected.length+' 条'
    }
    const update=async(reset=false)=>{
      if(paused&&!reset)return
      const id=++seq
      if(reset){cursor={};lines=[]}
      const data=await call('icode/logs',{cursor,module:module.value,level:level.value})
      if(!live()||id!==seq)return
      for(const key of data.modules){
        if(![...module.options].some(o=>o.value===key))module.append(e('option',{value:key},key))
      }
      cursor=data.cursor
      if(data.lines.length||reset){
        lines=[...lines,...data.lines].slice(-700)
        draw()
      }
    }
    module.onchange=level.onchange=()=>update(true).catch(error)
    search.oninput=draw
    const pause=pauseButton(value=>{paused=value})
    show(issues.length?card(title('DSH 集成自检 · '+issues.length+' 项已降级'),
        stack(...issues.map(item=>small(code(item.feature)+' · '+item.message)))):null,
      backendWarnings.length?card(title('iCode 后端启动告警 · '+backendWarnings.length+' 项'),
        stack(...backendWarnings.map(item=>warn(String(item))))):null,
      p('当前 iCode 进程的内存日志，可能包含项目路径和内容。复制前请检查隐私。'),
      row(module,level,pause,filler(),copyButton('复制日志',()=>list.textContent)),
      row(search,counter),list)
    await update(true)
    tick(()=>update(),1500)
  }
})()
