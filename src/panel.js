// iCode-only pages, mounted beside the existing DSH workspace and composer.
// Always insert remote strings as text nodes, including logs, tool output and patches.
(() => {
  const api=window.dshIcode
  if(!api?.isIcode) return
  const pages={}, titles={
    sessions:'会话记录', workspace:'工作区', workflow:'工作流', btw:'顺便问', tasks:'运行状态',
    diff:'文件变更',rollback:'回滚',usage:'用量统计',trajectory:'执行轨迹',runtime:'运行环境',
    models:'模型',agents:'Agent',approval:'审批',settings:'iCode 设置',skills:'技能',plugins:'iCode 插件',mcp:'MCP',
    hookLog:'钩子记录',debug:'调试事件',hooks:'Hooks',sandbox:'沙箱',shortcuts:'快捷提示',buddy:'伙伴',man:'命令手册',help:'帮助',
    theme:'主题',language:'语言',chdir:'切换目录',rename:'会话信息',forked:'已创建 iCode 分支',clear:'清除会话',inject:'补充消息',
    steer:'调整方向',retry:'重试',copy:'复制',fold:'上下文与压缩历史',tools:'DSH 工具',
    grants:'授权记录',rsi:'RSI 评测',requests:'待处理请求',export:'导出会话',
    diagram:'图表',access:'会话交接',
    guide:'用户指南',diagnostics:'模块日志',history:'提示历史',migrate:'会话迁移',palette:'终端主题',editor:'编辑草稿',
  }
  const key='dsh-icode.page'
  // Chat actions stay with the composer. Browsing and configuration use
  // DSH's central panel, whose sidebar remains interactive.
  const mainPages=new Set(['sessions','workspace','workflow','plugins','tools','models','agents',
    'skills','mcp','hooks','sandbox','shortcuts','rsi','grants','migrate','trajectory',
    'guide','diagnostics','man','help','palette','theme','language'])
  // Keep DSH's active workspace or editor mounted beneath transient dialogs.
  const dialogPages=new Set(['settings','hookLog','debug','forked','rename','usage','fold','runtime'])
  const sidePages=new Set(['btw','diff'])
  const sessionViews={trajectory:titles.trajectory,tasks:titles.tasks}
  const initializedPins=new WeakSet()
  let services={}, activeView, overlayView, host, header, sessionView
  const topView=()=>overlayView||activeView||sessionView
  const changed=()=>window.dispatchEvent(new Event('icode:view'))
  const current=()=>services.active?.() || JSON.parse(localStorage.getItem('dsh.sessions.current')||'{}').sessionId
  const e=(tag,props,...children)=>{
    const node=document.createElement(tag)
    for(const [k,v] of Object.entries(props||{})){
      if(v===undefined||v===null)continue
      if(k==='class') node.className=v
      else if(k.startsWith('on'))node.addEventListener(k.slice(2).toLowerCase(),v)
      else if(k.startsWith('data-')||k.startsWith('aria-')||k==='role')node.setAttribute(k,v)
      else node[k]=v
    }
    for(const child of children.flat(Infinity)) if(child!=null&&child!==false)node.append(child)
    return node
  }
  const p=(...children)=>e('p',{},children)
  const small=(...children)=>e('small',{},children)
  const row=(...children)=>e('div',{class:'di-row'},children)
  const stack=(...children)=>e('div',{class:'di-group'},children)
  const card=(...children)=>e('div',{class:'di-card'},children)
  const title=text=>e('h3',{},text)
  const pre=(obj,cls='')=>e('pre',{class:cls},typeof obj==='string'?obj:JSON.stringify(obj,null,2))
  const more=(label,...children)=>e('details',{},e('summary',{},label),children)
  const field=(label,input)=>e('label',{class:'di-field'},e('span',{},label),input)
  const input=(placeholder,value='',type='text')=>e('input',{placeholder,value,type,'aria-label':placeholder})
  const area=(placeholder,value='',rows=4)=>e('textarea',{placeholder,value,rows,'aria-label':placeholder,spellcheck:false})
  const select=(options,value,onchange)=>{
    const node=e('select',{onchange},options.map(o=>Array.isArray(o)?
      e('option',{value:o[0]},o[1]):e('option',{value:o},o)))
    if(value!=null)node.value=String(value)
    return node
  }
  // The profile key selects an iCode configuration. Its display name and
  // the model sent to the provider may both be different from that key.
  function modelOptions(profiles){
    const counts=new Map()
    const rows=profiles.map(({id,name,model})=>{
      const label=[...new Set([name,model].filter(Boolean))].join(' · ')||id
      counts.set(label,(counts.get(label)||0)+1)
      return [id,label]
    })
    return rows.map(([id,label])=>[id,counts.get(label)>1?label+'（'+id+'）':label])
  }
  function error(err,view=topView()){
    const message=err?.message||String(err)
    const {frame,errorBar}=view||{}
    if(!frame?.isConnected)return api.notice(message)
    errorBar.textContent=message
    errorBar.hidden=false
  }
  function notify(message){
    if(!message)return
    const box=api.notice(message,true)
    const frame=topView()?.frame
    if(frame?.isConnected)frame.append(box)
    setTimeout(()=>box.remove(),2800)
  }
  const button=(label,run,cls='',help='')=>e('button',{type:'button',class:cls,title:help,
    async onclick(ev){
      const node=ev.currentTarget
      node.disabled=true
      const frame=node.closest('.di-panel')
      const view=frame&&{frame,errorBar:frame.querySelector('.di-error')}
      const errorBar=view?.errorBar
      if(errorBar)errorBar.hidden=true
      try{await run(ev)}catch(err){error(err,errorBar?view:undefined)}finally{node.disabled=false}
    }},label)
  const primary=(text,run)=>button(text,run,'di-primary')
  const danger=(text,run)=>button(text,run,'di-danger')
  // DOM pages use the same theme-owned symbols as DSH's React productIcon.
  // If a host version lacks a glyph, leave the named button usable.
  function icon(glyph,size=16){
    const id='dsw-icon-'+glyph+(glyph.endsWith('-fill')?'-regular':'-outline-regular')
    if(!document.getElementById(id))return null
    const ns='http://www.w3.org/2000/svg'
    const svg=document.createElementNS(ns,'svg'),use=document.createElementNS(ns,'use')
    svg.setAttribute('width',size)
    svg.setAttribute('height',size)
    svg.setAttribute('data-icon',id)
    svg.setAttribute('aria-hidden','true')
    use.setAttribute('href','#'+id)
    svg.append(use)
    return svg
  }
  function setAction(node,glyph,label,{help=label,showLabel=false}={}){
    const graphic=icon(glyph)
    node.setAttribute('aria-label',label)
    node.title=help
    node.classList.toggle('di-icon',!!graphic&&!showLabel)
    node.classList.toggle('di-labelled',!!graphic&&showLabel)
    node.replaceChildren(graphic||label)
    if(graphic&&showLabel)node.append(label)
    return node
  }
  const action=(glyph,label,run,opts)=>setAction(button(label,run,opts?.cls),glyph,label,opts)
  const backTo=(label,run)=>action('chevron-left',label,run,{showLabel:true})
  function pauseButton(change,suffix=''){
    let paused=false
    const node=action('pause','暂停'+suffix,()=>{
      paused=!paused
      change(paused)
      setAction(node,paused?'play':'pause',(paused?'继续':'暂停')+suffix)
    })
    return node
  }
  function copyButton(label,value,options){
    let timer
    const node=action('copy',label,async()=>{
      if(!await copy(typeof value==='function'?value():value,true))return
      clearTimeout(timer)
      setAction(node,'check',label,{...options,help:'已复制'})
      timer=setTimeout(()=>setAction(node,'copy',label,options),1000)
    },options)
    return node
  }
  const check=(label,checked=false)=>{
    const box=e('input',{type:'checkbox',checked})
    return {box,node:e('label',{class:'di-check'},box,e('span',{},label))}
  }
  const request=api.request
  const jump=(id,label=titles[id],opts={})=>button(label,()=>open(id,{sessionId:topView()?.sessionId,...opts}))
  function attach(node){
    host=node
    if(activeView?.main&&activeView.frame)host.append(activeView.frame)
    return ()=>{if(host===node)host=undefined}
  }
  function leftMain(){
    if(activeView?.main&&activeView.frame)dispose(activeView)
  }
  function selectionChanged(){
    api.buddyFloat?.displayReply()
    if(overlayView?.frame?.matches('.di-drawer')&&overlayView.sessionId!==current())dispose(overlayView)
  }
  function mount(view){
    const {name,main,slot,tab,dismiss=close}=view
    const side=sidePages.has(name)
    const title=(tab&&sessionViews[name])||titles[name]||name
    const contents=view.contents=e('div',{class:'di-body','data-view':name},p('读取中…'))
    const errorBar=view.errorBar=e('div',{class:'di-error',role:'alert',hidden:true})
    const closeButton=action('close','返回对话',dismiss,{cls:'di-close',help:'返回对话 (Esc)'})
    const refresh=action('refresh','刷新',()=>slot?view.remount(view.options):open(name,{...view.options,args:'',approved:false}),{cls:'di-refresh'})
    const toggle=action('panel-left','展开侧栏',()=>services.layout?.toggleSidebar?.(),{cls:'di-sidebar-toggle'})
    toggle.setAttribute('data-sidebar-opener','')
    const root=view.frame=e(main||slot?'section':side?'aside':'dialog',{
      class:'di-panel '+(tab?'di-conversation':side?slot?'di-dock':'di-drawer':main?'di-page':'di-action'),
      'aria-label':title,'data-icode-view':name,
      onkeydown:ev=>{
        ev.stopPropagation()
        if((side||tab)&&ev.key==='Escape'&&!ev.isComposing){ev.preventDefault();dismiss()}
      },
    },!slot&&e('header',{},main&&toggle,e('h2',{},side&&icon(name==='btw'?'question':'files-diff'),title),
      !side&&!['editor','rename','forked','clear','copy','chdir','inject','steer','retry'].includes(name)&&refresh,closeButton),
      errorBar,e('div',{class:'di-scroll'},tab&&refresh,contents))
    if(slot)slot.replaceChildren(root)
    else if(side){
      root.setAttribute('role','dialog')
      root.setAttribute('aria-modal','false')
      document.body.append(root)
      closeButton.focus({preventScroll:true})
    }else if(main){
      if(host)host.replaceChildren(root)
      const layout=services.layout
      if(typeof layout?.selectPanel==='function'){
        try{layout.selectPanel(key)}catch(error){api.panel?.error?.('DSH 面板切换失败：'+(error?.message||error))}
      }
    }else{
      root.onclick=ev=>{
        if(ev.target!==root)return
        const r=root.getBoundingClientRect()
        if(ev.clientX<r.left||ev.clientX>=r.right||ev.clientY<r.top||ev.clientY>=r.bottom)close()
      }
      if(dialogPages.has(name)){
        root.setAttribute('aria-modal','true')
        closeButton.setAttribute('aria-label','关闭'+title)
        closeButton.title='关闭'+title+' (Esc)'
      }
      if(name==='settings'){
        root.classList.add('di-settings')
        root.setAttribute('data-shortcut-modal','settings')
        closeButton.setAttribute('aria-label','关闭设置')
        closeButton.title='关闭设置 (Esc)'
        view.actions=e('div',{class:'di-setting-actions'})
        root.replaceChildren(e('header',{},e('h2',{},title),view.actions,closeButton),errorBar,contents)
      }
      root.oncancel=ev=>{ev.preventDefault();close()}
      root.onclose=()=>{if(topView()===view)dispose(view)}
      document.body.append(root)
      root.showModal()
    }
    changed()
  }
  function dispose(view){
    if(!view)return
    view.abort.abort()
    if(view===overlayView)overlayView=null
    if(view===activeView)activeView=null
    if(view===sessionView)sessionView=null
    if(view.frame?.open)view.frame.close()
    view.frame?.remove()
    changed()
  }
  function close(){
    // Navigation closes transient UI, never the session's selected DSH
    // view. In particular /new and /exit must not write "chat" to it.
    const view=overlayView||activeView
    if(view?.isDirty?.()&&!confirm('有尚未保存的设置，确定放弃修改？'))return false
    const main=view?.main
    dispose(view)
    if(!main)return
    const layout=services.layout
    let activePanelId=null
    try{
      const info=layout?.panelInfo
      if(typeof info?.getSnapshot==='function')activePanelId=info.getSnapshot()?.activePanelId??null
    }catch(error){api.panel?.error?.('读取 DSH 面板状态失败：'+(error?.message||error))}
    if(activePanelId===key&&typeof layout?.selectPanel==='function'){
      try{layout.selectPanel(null)}catch(error){api.panel?.error?.('DSH 面板关闭失败：'+(error?.message||error))}
      requestAnimationFrame(()=>{
        if(api.selected()&&!activeView)document.querySelector('[data-composer-input]')?.focus({preventScroll:true})
      })
    }
  }
  async function choose(id){
    if(!services.select)throw new Error('DSH 会话列表尚未就绪')
    close()
    await services.select(id)
  }
  function chooseFork(childId,previous=current()){
    return new Promise(resolve=>{
      const pick=id=>{resolve(id);close()}
      open('forked',{sessionId:childId,previous,pick}).then(()=>{
        const view=topView()
        if(view?.pick!==pick)return resolve(previous)
        view.abort.signal.addEventListener('abort',()=>resolve(previous),{once:true})
      },()=>resolve(previous))
    })
  }
  function draft(text,sessionId=topView()?.sessionId,dismiss=close){
    if(!text||sessionId!==current())throw new Error('请先打开对应的 iCode 聊天。')
    const binding=services.service('sessions')?.binding(sessionId)
    const input=services.service('conversation')?.input
    if(!binding||!input)throw new Error('请先打开聊天输入框。')
    const result=input.requestDraftInitialization(binding,{prompt:text,whenDraftExists:'append'})
    if(result!=='applied')throw new Error('输入框正在处理消息，请稍后重试。')
    dismiss()
    document.querySelector('[data-composer-input]')?.focus()
  }
  // The native session header disappears on the empty welcome screen.
  function connectSession(sessionId,navigation){
    if(!navigation?.selectView)return
    const {selectView,setPinned,hooks}=navigation
    // DSH exposes its own per-window pin store. Start the developer request
    // table in More once, then respect any explicit re-pin across sessions.
    if(setPinned&&hooks?.entryActions?.getSnapshot()&&!initializedPins.has(setPinned)){
      initializedPins.add(setPinned)
      setPinned('trajectory',false)
    }
    const connection={sessionId,selectView,hooks}
    header=connection
    return ()=>{if(header===connection)header=undefined}
  }
  function observeDetails(sessionId,signal,render){
    const {conversationViews,entryPins}=header?.hooks||{}
    if(header?.sessionId!==sessionId||!conversationViews||!entryPins)return render(null)
    const inspect=()=>{
      if(header?.sessionId===sessionId)header.selectView('trajectory')
    }
    const update=()=>{
      const available=entryPins.getSnapshot().includes('trajectory')&&
        conversationViews.getSnapshot().some(tab=>tab.id==='trajectory')
      render(available?inspect:null)
    }
    update()
    for(const source of [entryPins,conversationViews]){
      const unbind=source.subscribe(update)
      signal.addEventListener('abort',unbind,{once:true})
    }
  }
  // Both summaries are rendered by DSH, including their portaled popovers.
  // Extend only the one linked to this composer by its CSS anchor. Keep all
  // native rows, keyboard behavior and the user's compact/hidden setting.
  function statReport(trigger){
    const entry=trigger.closest('[data-composer-stat]')
    if(entry)return entry.dataset.composerStat==='usage'?'usage':null
    if(trigger.parentElement.style.anchorName?.startsWith('--dsh-context-'))return 'fold'
  }
  const statButtons='[data-composer-dock] button[aria-haspopup="dialog"]'
  function missingReports(){
    // Some models report neither token usage nor a context window. Offer
    // those reports in More only when the normal controls are unavailable.
    const visible=new Set([...document.querySelectorAll(statButtons)].filter(n=>n.getClientRects().length).map(statReport))
    if(document.querySelector('.di-status[data-runtime]')?.getClientRects().length)visible.add('runtime')
    return ['fold','usage','runtime'].filter(id=>!visible.has(id)).map(id=>[id,titles[id]])
  }
  function linkStats(){
    let frame,link
    const clicked=ev=>{
      const trigger=ev.target.closest?.(statButtons)
      if(!trigger||!api.selected())return
      const id=statReport(trigger)
      if(!id)return
      const sessionId=current()
      const anchor=trigger.parentElement.style.anchorName
      if(!sessionId||!anchor)return
      cancelAnimationFrame(frame)
      frame=requestAnimationFrame(()=>{
        if(!trigger.isConnected||trigger.ariaExpanded!=='true'||current()!==sessionId)return
        const popup=[...document.querySelectorAll('[role="dialog"]')].find(n=>n.style.positionAnchor===anchor)
        if(!popup||popup.querySelector('.di-report-link'))return
        link=e('button',{type:'button',class:'di-report-link','aria-haspopup':'dialog',onclick:()=>{
          if(!trigger.isConnected||current()!==sessionId)return
          trigger.focus({preventScroll:true})
          if(trigger.ariaExpanded==='true')trigger.click()
          void open(id,{sessionId})
        }},titles[id],icon('chevron-right',14))
        popup.append(link)
        if(ev.detail===0)link.focus({preventScroll:true})
      })
    }
    document.addEventListener('click',clicked,true)
    return ()=>{
      document.removeEventListener('click',clicked,true)
      cancelAnimationFrame(frame)
      link?.remove()
    }
  }
  function conversation(slot,name,sessionId){
    const back=()=>{if(header?.sessionId===sessionId)header.selectView('chat')}
    const scroller=slot.closest('[data-conversation-scroll]')
    if(scroller)scroller.scrollTop=0
    return dock(slot,name,sessionId,back,true)
  }
  function observeTrace(view){
    const {signal}=view.abort
    let dirty=false,timer
    const refresh=()=>{
      if(!dirty||!api.selected()||document.hidden)return
      // Leave selection, export format and expanded records intact while reading.
      if(view.contents.querySelector('details[open],.di-session-data,[aria-expanded=true],input:focus,select:focus')||view.edited){
        const button=view.frame.querySelector('.di-refresh')
        button.dataset.stale=''
        button.title='有新数据，点击刷新'
        button.setAttribute('aria-description',button.title)
        return
      }
      void view.remount(view.options)
    }
    const mark=ev=>{
      if(ev.detail.id!==view.sessionId||ev.type==='icode:status'&&ev.detail.text!=='')return
      dirty=true
      clearTimeout(timer)
      timer=setTimeout(refresh,160)
    }
    view.contents.addEventListener('input',()=>{view.edited=true},{signal})
    window.addEventListener('icode:status',mark,{signal})
    window.addEventListener('icode:history-reset',mark,{signal})
    window.addEventListener('icode:show',refresh,{signal})
    document.addEventListener('visibilitychange',refresh,{signal})
    signal.addEventListener('abort',()=>clearTimeout(timer),{once:true})
  }
  // DSH remounts tabs when navigating. Keep tab loads read-only and scoped
  // to their session. Never replay a slash command or a side question here.
  function dock(slot,name,sessionId,dismiss,tab=false){
    let view
    function remount(options={}){
      dispose(view)
      view={...options,options,name,sessionId,slot,tab,dismiss,remount,abort:new AbortController()}
      if(tab)sessionView=view
      mount(view)
      if(tab&&name==='trajectory')observeTrace(view)
      return renderPage(view)
    }
    void remount()
    return ()=>dispose(view)
  }
  async function open(name,options={}){
    if(!api.selected())return
    if(!Object.hasOwn(pages,name))return error('这个面板尚未加载，请刷新 iCode 页面')
    let sessionId=options.sessionId||current()
    const side=sidePages.has(name)
    const overlay=dialogPages.has(name)||side
    if(overlayView&&close()===false)return
    // A blank DSH session has no header or view area. Keep commands
    // available there, and keep workflow reports bound to their own run.
    if(sessionId&&sessionId===current()&&header?.sessionId===sessionId&&!options.flow&&
      !activeView?.main&&Object.hasOwn(sessionViews,name)){
      if(activeView)dispose(activeView)
      if(sessionView?.sessionId===sessionId&&sessionView.name===name)return sessionView.remount(options)
      header.selectView('icode-'+name)
      return
    }
    if(side&&sessionId&&sessionId===current()&&!options.flow&&!activeView&&innerWidth>=768){
      const right=services.service?.('sidebarRight')
      if(right){
        right.openTab('icode-'+name)
        if(name==='btw'&&options.args?.trim()){
          await request('session/side',{sessionId,question:options.args})
          window.dispatchEvent(new CustomEvent('icode:aside',{detail:{sessionId}}))
        }
        return
      }
    }
    const main=!overlay&&(!!activeView?.main||mainPages.has(name))
    const abort=new AbortController()
    const view={...options,name,sessionId,abort,main,options}
    if(overlay)overlayView=view
    else{
      dispose(activeView)
      activeView=view
    }
    const live=()=>!abort.signal.aborted
    // Keep the initial DSH navigation alive until it has created a session.
    // Calling selectPanel earlier would cancel that pending navigation.
    for(let wait=0;(!sessionId||!services.layout)&&live()&&wait<200;wait++){
      await new Promise(resolve=>setTimeout(resolve,50))
      sessionId=options.sessionId||current()
    }
    if(!live())return
    if(!api.selected()||!sessionId||!services.layout){
      dispose(view)
      if(api.selected())error('请先从工作区新建或打开一个 iCode 会话。')
      return
    }
    view.sessionId=sessionId
    try{mount(view)}catch(err){dispose(view);return error(err)}
    return renderPage(view)
  }
  async function renderPage(view){
    const {name,sessionId,abort,options}=view
    const live=()=>!abort.signal.aborted
    const call=(method,data={})=>request(method,{sessionId,...data})
    const session=(key,data)=>call('session/'+key,data)
    const show=(...nodes)=>{if(live())view.contents.replaceChildren(...nodes.flat(Infinity).filter(n=>n!=null&&n!==false))}
    const go=(id,more={})=>live()?(id===name&&view.slot?view.remount(more):open(id,{sessionId,...more})):undefined
    const tick=(fn,interval=1100)=>{
      if(!live())return
      let pending=false
      const timer=setInterval(async()=>{
        if(!live()||pending||document.hidden||window.frameElement?.hidden||view.slot&&!view.slot.getClientRects().length)return
        pending=true
        try{await fn()}catch(err){if(live())error(err,view);clearInterval(timer)}finally{pending=false}
      },interval)
      abort.signal.addEventListener('abort',()=>clearInterval(timer),{once:true})
    }
    try{
      await pages[name]({...view,args:view.args||'',call,session,go,show,live,tick,signal:abort.signal,
        onDirty:check=>{view.isDirty=check},
        onActivity:fn=>{view.onActivity=fn},
        run:(line,extra)=>run(line,sessionId,extra),refresh:()=>go(name,options)})
    }catch(err){if(live()){show();error(err,view)}}
  }
  function download(name,content,mime='text/plain'){
    const url=URL.createObjectURL(new Blob([content],{type:mime+';charset=utf-8'}))
    const anchor=e('a',{href:url,download:name})
    anchor.click()
    setTimeout(()=>URL.revokeObjectURL(url),5000)
  }
  async function copy(text,quiet=false){
    if(!text)throw new Error('没有可复制的消息')
    try{
      if(await api.panel.writeClipboard(text)){
        if(!quiet)notify('已复制')
        return true
      }
    }catch{ /* Offer manual copy if the host or browser refused clipboard access. */ }
    await open('copy',{text})
    return false
  }
  async function handle(result){
    if(!api.selected())return
    try{
      if(result?.kind==='error')throw new Error(result.text)
      const ui=result?.ui
      if(!ui)return
      if(ui.forked){
        const target=await chooseFork(ui.open)
        if(target===ui.open)await choose(target)
        return
      }
      if(ui.open) await choose(ui.open)
      if('copy' in ui)await copy(ui.copy)
      if(ui.notice)notify(ui.notice)
      if(ui.panel==='exit'){close();return api.activate('dsh')}
      if(ui.panel==='buddy'&&/^pet(?:\s|$)/i.test(ui.args?.trim())){
        void api.buddyFloat.pet(ui.sessionId||current()).catch(err=>error(err))
        return
      }
      if(ui.panel==='fold'&&!ui.args){
        // DSH may hide an expanded tool inside a collapsed turn process.
        // Open the enclosing groups first and close the tool rows first.
        const levels=[
          ()=>[...document.querySelectorAll('button[data-turn-process][aria-expanded]')]
            .filter(b=>Number(b.dataset.turnProcessToolCalls)>0&&!b.disabled),
          ()=>[...document.querySelectorAll('[data-step-process]:has([data-tool]) button[aria-controls][aria-expanded]')]
            .filter(b=>document.getElementById(b.getAttribute('aria-controls'))?.hasAttribute('data-step-process-body')),
          ()=>[...document.querySelectorAll('[data-tool] [data-disclosure-row][aria-expanded]')],
        ]
        const buttons=levels.flatMap(list=>list())
        const expand=buttons.some(b=>b.getAttribute('aria-expanded')==='false')
        const active=document.activeElement
        for(const list of (expand?levels:levels.reverse())){
          for(const b of list())if(b.getAttribute('aria-expanded')!==String(expand))b.click()
          await new Promise(requestAnimationFrame)
        }
        active?.focus?.({preventScroll:true})
        if(buttons.length)notify(expand?'已展开工具详情':'已折叠工具详情')
        else await open('fold',ui)
        return
      }
      if(ui.panel) await open(ui.panel,ui)
    }catch(err){error(err)}
  }
  async function run(line,sessionId=current(),extra={}){
    if(!api.selected())return
    const execution=await request('commands/execute',{line,sessionId,...extra})
    return handle(execution.result)
  }
  const status=(id,text)=>window.dispatchEvent(new CustomEvent('icode:status',{detail:{id,text}}))
  const activity=(id,event)=>{
    api.sidebar?.changed(id,event.kind)
    if(overlayView?.sessionId===id)overlayView.onActivity?.(event)
    if(event.toolCount!=null)window.dispatchEvent(new CustomEvent('icode:status',{detail:{id,toolCount:event.toolCount}}))
    if(event.hookCount!=null)window.dispatchEvent(new CustomEvent('icode:status',{detail:{id,hookCount:event.hookCount}}))
    const labels={InvocationToolCallStart:event.tool_name,InvocationToolCallProgress:event.tool_name,
      InvocationRetryAttempt:'正在重试',InvocationPaused:'子任务等待处理',InvocationCompactionStarted:'压缩上下文',
      InvocationCompactionFinished:'运行中',InvocationToolCallResult:'运行中',InvocationSteered:'已调整方向',
      ImageAttachmentCompressionStarted:'压缩图片 · '+event.image_count,ImageAttachmentCompressionFinished:'运行中'}
    if(labels[event.kind])status(id,labels[event.kind])
  }
  window.addEventListener('keydown',ev=>{
    if(!api.selected()||ev.isComposing)return
    if(ev.ctrlKey&&!ev.altKey&&!ev.shiftKey&&!ev.metaKey&&ev.code==='KeyG'&&
       !ev.target?.closest('.xterm')&&!document.querySelector('dialog[open],[role="dialog"][aria-modal="true"]')){
      ev.preventDefault()
      ev.stopImmediatePropagation()
      services.layout?.toggleSidebar?.()
      return
    }
    if((activeView?.main||overlayView?.frame?.matches('.di-drawer'))&&ev.key==='Escape'&&!document.querySelector('dialog[open],[role="menu"]')){
      ev.preventDefault()
      ev.stopImmediatePropagation()
      close()
      return
    }
    const pages={F1:'sessions',F2:'agents',F4:'models',F6:'diagnostics',F8:'guide',F9:'palette',F10:'settings',F12:'trajectory'}
    if(!ev.altKey&&!ev.ctrlKey&&!ev.metaKey&&!ev.shiftKey&&pages[ev.code]&&
       !ev.target?.closest('.xterm')&&!document.querySelector('dialog[open]')){
      ev.preventDefault()
      ev.stopImmediatePropagation()
      void open(pages[ev.code])
      return
    }
    if(ev.ctrlKey&&!ev.altKey&&!ev.shiftKey&&ev.code==='KeyR'&&ev.target?.closest('[data-composer-input]')){
      ev.preventDefault()
      ev.stopImmediatePropagation()
      void open('history')
    }
    if(!ev.shiftKey&&(((ev.ctrlKey||ev.metaKey)&&ev.code==='Comma')||(ev.ctrlKey&&ev.altKey&&ev.code==='KeyI'))){
      if(overlayView?.name!=='settings'&&document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]'))return
      ev.preventDefault()
      ev.stopImmediatePropagation()
      if(overlayView?.name==='settings')close()
      else void open('settings')
    }
  },true)
  api.panel={pages,titles,key,attach,dock,sessionViews,connectSession,observeDetails,linkStats,missingReports,conversation,leftMain,selectionChanged,active:()=>topView()?.name,
    bind:value=>{services=value},service:key=>services.service?.(key),
    current,open,close,choose,chooseFork,handle,run,request,copy,draft,download,notify,error,status,activity,
    e,p,small,row,stack,card,title,pre,more,field,input,area,select,modelOptions,button,primary,danger,check,jump,
    icon,action,copyButton,pauseButton,backTo}
})()
