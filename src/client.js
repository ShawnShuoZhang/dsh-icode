// DSH Web Client plugin. The existing New Session button is the HOC child.
;(function bootstrapClient(){
  const loader=window.__ModuleLoader__
  if(!loader||typeof loader.load!=='function'){
    const message='DSH 客户端模块加载器不可用或形状不兼容；iCode 界面未注册，DSH 原标签仍可用。'
    console.warn('[dsh-icode] moduleLoader: '+message)
    window.dshIcode?.reportCapability?.('moduleLoader',message)
    return
  }
  loader.load({
  id: 'dsh-icode',
  factory(require) {
    if (!window.dshIcode) return {apply() {}}
    const {createElement:h, useState, useRef, useEffect, useLayoutEffect} = require('react')
    const api = window.dshIcode
    const {isIcode, activate} = api
    const report=(feature,message)=>{console.warn('[dsh-icode] '+feature+': '+message);api.reportCapability?.(feature,message)}
    const ui=isIcode?loadUi(require):{}
    function loadUi(require){
      const names=['Button','Tooltip','Menu','UserMessageBubble','writeClipboard',
        'IconInfoOutlineRegular','IconTerminalOutlineRegular','IconClockOutlineRegular','IconQuestionOutlineRegular',
        'IconFilesDiffOutlineRegular','IconDatabaseOutlineRegular','IconGaugeOutlineRegular','IconSettingsOutlineRegular',
        'IconQuestionOutlineMedium','IconFilesDiffOutlineMedium','IconCheckOutlineRegular','IconCopyOutlineRegular',
        'IconQuoteOutlineRegular','IconQueueOutlineRegular','IconGitBranchOutlineRegular','IconShieldOutlineRegular',
        'IconHubOutlineRegular','IconPluginPinwheelOutlineRegular','IconCordisPluginOutlineRegular','IconLinkOutlineRegular',
        'IconInspectOutlineRegular','IconBrowseOutlineRegular','IconEllipsisOutlineMedium','IconSlidersTwoOutlineRegular',
        'IconAgentPresetOutlineRegular','IconChecklistOutlineRegular','IconChevronDownOutlineRegular','IconStopFillRegular',
        'IconSendOutlineMedium','IconCodeOutlineRegular','IconFlatListOutlineRegular','IconDownloadOutlineRegular']
      let real={}; let loadError=''
      try{real=require('@deepseek-ai/dsh-client-ui-primitives/client')||{}}catch(error){loadError=error?.message||String(error)}
      const fallbackIcon=props=>h('svg',{viewBox:'0 0 24 24',width:props?.size||16,height:props?.size||16,fill:'none','aria-hidden':'true'},
        h('circle',{cx:12,cy:12,r:7,stroke:'currentColor',strokeWidth:1.6}),h('path',{d:'M9 12h6',stroke:'currentColor',strokeWidth:1.6}))
      const fallbacks={
        Button:({children,onClick,disabled,title,variant,size,...rest})=>h('button',{type:'button',onClick,disabled,title,...rest},children),
        Tooltip:({children})=>children,
        Menu:({open,anchor,items=[],onSelect,onClose})=>h('span',{className:'di-ui-fallback-menu'},anchor,open&&h('div',{role:'menu'},
          items.filter(item=>item.type!=='separator').map((item,index)=>h('button',{type:'button',role:'menuitem',key:item.id||index,
            onClick:()=>{onSelect?.(item.id,item);onClose?.()}},item.label)))),
        UserMessageBubble:({children,className})=>h('div',{className},children),
        writeClipboard:async text=>{try{await navigator.clipboard.writeText(text);return true}catch{return false}},
      }
      const ui={}
      const missing=[]
      // React component primitives are not always plain functions: in the real
      // DSH 0.4.0-rc.2 bundle Button is React.forwardRef(...) and therefore an
      // object ({$$typeof, render}). Accept either component type; icons and
      // writeClipboard remain function-only. Anything else is still missing and
      // falls back with a visible diagnostic.
      const componentExports=new Set(['Button','Tooltip','Menu','UserMessageBubble'])
      // W1-R-09: an object export is a valid React component only when it has
      // a real React symbol marker AND the structure that marker guarantees:
      // forwardRef.render is callable; memo/type is a callable or valid object
      // component; lazy carries its initializer payload. Arbitrary truthy
      // $$typeof values or non-callable render fields fall back visibly.
      const isComponentObject=value=>{
        if(typeof value!=='object'||value===null||typeof value.$$typeof!=='symbol')return false
        const tag=value.$$typeof
        if(tag===Symbol.for('react.forward_ref'))return typeof value.render==='function'
        if(tag===Symbol.for('react.memo'))return typeof value.type==='function'||isComponentObject(value.type)
        if(tag===Symbol.for('react.lazy'))return typeof value._init==='function'||Object.hasOwn(value,'_payload')
        return typeof value.render==='function'
      }
      const isExport=(name,value)=>typeof value==='function'||
        (componentExports.has(name)&&isComponentObject(value))
      for(const name of names){
        if(isExport(name,real[name])){ui[name]=real[name];continue}
        missing.push(name)
        ui[name]=fallbacks[name]||fallbackIcon
      }
      if(loadError||missing.length) report('ui.primitives',(loadError?'加载失败：'+loadError+'；':'')+'缺失导出 '+missing.length+'/'+names.length+'（'+(missing.slice(0,8).join(', ')||'无')+'），已使用内置控件/备用图标')
      return ui
    }
    const pageIcons={
      rename:ui.IconInfoOutlineRegular,access:ui.IconTerminalOutlineRegular,
      sessions:ui.IconClockOutlineRegular,btw:ui.IconQuestionOutlineRegular,
      diff:ui.IconFilesDiffOutlineRegular,usage:ui.IconDatabaseOutlineRegular,
      fold:ui.IconGaugeOutlineRegular,runtime:ui.IconSettingsOutlineRegular,
    }
    const sideGuide={
      btw:{order:40,description:()=>'单独提问，不打断主对话',icon:ui.IconQuestionOutlineMedium},
      diff:{order:50,description:()=>'按轮次查看文件差异',icon:ui.IconFilesDiffOutlineMedium},
    }

    // General settings belong to DSH. The iCode transport has its own event
    // stream, so read the accepted display settings when returning to iCode.
    // An optimistic DSH edit can also finish *after* the backend switch.
    function followDisplay(forms){
      if(isIcode){
        const sync=()=>forms.describe().ensure({refresh:true}).catch(api.panel.error)
        window.addEventListener('icode:show',sync)
        window.addEventListener('icode:display',sync)
        return ()=>{
          window.removeEventListener('icode:show',sync)
          window.removeEventListener('icode:display',sync)
        }
      }
      const code=forms.developerTools.enabled,chat=forms.get('ui-chat')
      const value=()=>[code.getSnapshot(),chat.getSnapshot().value?.performanceUsage].join('/')
      let previous=value()
      const notify=()=>{
        const next=value()
        if(previous===next)return
        previous=next
        const view=document.getElementById('dsh-icode-view')
        if(view&&!view.hidden)view.contentWindow?.dispatchEvent(new Event('icode:display'))
      }
      const stop=[code.subscribe(notify),chat.subscribe(notify)]
      return ()=>stop.forEach(unsubscribe=>unsubscribe())
    }

    // DSH owns the centre column, sidebar selection, drawer and active chat.
    // Mount a single destination in its keyed main slot, leaving the real
    // conversation selection (and any work in progress) owned by DSH.
    function MainView(){
      const host=useRef(null)
      useLayoutEffect(()=>api.panel.attach(host.current),[])
      return h('div',{className:'di-main-host',ref:host})
    }
    // Only the content belongs to iCode. DSH keeps its own header, tab
    // selection, pin menu, scrollport, composer and per-session draft.
    function ConversationView({sessionId,page}){
      const host=useRef(null)
      useLayoutEffect(()=>api.panel.conversation(host.current,page,sessionId),[sessionId,page])
      return h('div',{className:'di-conversation-host',ref:host})
    }
    function SideView({sessionId,useTabInfo,page,controller}){
      const host=useRef(null)
      const {tab}=useTabInfo()
      useLayoutEffect(()=>api.panel.dock(host.current,page,sessionId,()=>controller.close(tab.id)),
        [sessionId,page,tab.id,controller])
      return h('div',{className:'di-main-host',ref:host})
    }
    function SideTitle({useTabInfo,page}){
      const {tab}=useTabInfo()
      const title=useRef(null)
      useLayoutEffect(()=>{
        // DockKit reveals the active tab on selection. A resize or a font
        // change can also move its label under the strip's overflow mask.
        const chip=title.current.closest('[data-dockkit-tab]')
        const strip=chip?.closest('[data-dockkit-strip-tabs]')
        if(!strip)return
        const resize=new ResizeObserver(()=>{
          if(chip.ariaSelected==='true'&&strip.scrollWidth>strip.clientWidth)
            chip.scrollIntoView({behavior:'instant',inline:'nearest',block:'nearest',container:'nearest'})
        })
        resize.observe(strip)
        resize.observe(chip)
        return ()=>resize.disconnect()
      },[])
      return h('span',{ref:title,className:'di-tab-title'},h(pageIcons[page],{size:15}),h('span',null,tab.title))
    }
    function usePage(){
      const [page,setPage]=useState(()=>api.panel?.active())
      useEffect(()=>{
        if(!isIcode)return
        const changed=()=>setPage(api.panel.active())
        window.addEventListener('icode:view',changed)
        changed()
        return ()=>window.removeEventListener('icode:view',changed)
      },[])
      return page
    }
    function Icon({path}){
      return h('svg',{viewBox:'0 0 24 24',width:17,height:17,fill:'none',stroke:'currentColor',
        strokeWidth:1.65,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':'true'},h('path',{d:path}))
    }
    function Activity({sessionId,navigation}) {
      useLayoutEffect(()=>api.panel.connectSession(sessionId,navigation),[sessionId,navigation])
      const [status, setStatus] = useState('')
      const [waiting, setWaiting] = useState(null)
      const [pending, setPending] = useState(0)
      const [branch,setBranch]=useState('')
      const [tools,setTools]=useState(null)
      const [hooks,setHooks]=useState(0)
      const [sandbox,setSandbox]=useState(null)
      useEffect(()=>{
        let dead=false
        setBranch('')
        setTools(null)
        setHooks(0)
        setSandbox(null)
        setStatus(api.running.has(sessionId)?'运行中':'')
        if(!sessionId)return
        const read=async()=>{
          if(document.hidden||window.frameElement?.hidden)return
          try{
            const data=await api.request('session/header',{sessionId})
            if(!dead&&!data.missing){
              setBranch(data.branch)
              setTools(data.toolCount)
              setHooks(data.hookCount)
              setSandbox({active:data.sandbox==='active',warning:data.sandboxRequested&&data.sandbox!=='active'})
            }
          }catch{ /* the selected draft may already have been closed */ }
        }
        void read()
        const timer=setInterval(read,8000)
        return ()=>{dead=true;clearInterval(timer)}
      },[sessionId])
      useEffect(() => {
        if (!sessionId) return
        api.current = sessionId
        const update = e => {
          if(e.detail.id!==sessionId)return
          if(e.detail.toolCount!=null)setTools(e.detail.toolCount)
          else if(e.detail.hookCount!=null)setHooks(e.detail.hookCount)
          else setStatus(e.detail.text||'')
        }
        window.addEventListener('icode:status', update)
        const notice=()=>setWaiting([...api.flows.values()].find(f=>f.pending)||null)
        window.addEventListener('icode:workflow',notice)
        const requests=()=>setPending(api.pending.get(sessionId)||0)
        window.addEventListener('icode:pending',requests)
        requests()
        notice()
        return () => {
          window.removeEventListener('icode:status', update)
          window.removeEventListener('icode:workflow',notice)
          window.removeEventListener('icode:pending',requests)
          if (api.current===sessionId) api.current=undefined
        }
      }, [sessionId])
      const shield=sandbox?.active?'文件沙箱已启用':sandbox?.warning?'文件沙箱未完全生效':'文件沙箱未启用'
      return h('div',{className:'di-row di-state'},
        branch&&h('span',{className:'di-branch',title:'Git · '+branch},h(ui.IconGitBranchOutlineRegular,{size:14}),branch),
        sandbox&&h('button',{type:'button',className:'di-shield',title:shield,'aria-label':shield,
          'data-state':sandbox.active?'active':sandbox.warning?'warning':'off',
          onClick:()=>api.panel.open('sandbox',{sessionId})},
          h(ui.IconShieldOutlineRegular,{size:16}),
          sandbox.warning&&h('span',{},'沙箱受限')),
        hooks>0&&h('button',{type:'button',className:'di-hook-live',title:'打开钩子记录',
          onClick:()=>api.panel.open('hookLog',{sessionId})},'钩子 '+hooks),
        h('button',{type:'button',className:'di-status','data-runtime':!pending&&!waiting&&!status?'':undefined,
        title:pending?'待处理请求':waiting?'工作流等待处理':status?'iCode 运行状态':'查看当前工具、技能和记忆',
        onClick:()=>pending?api.panel.open('requests',{sessionId}):
          waiting?api.panel.open('workflow',{sessionId,key:waiting.key}):api.panel.open(status?'tasks':'runtime',{sessionId})},
        pending?'待处理 · '+pending:waiting?'工作流等待处理':status || (tools==null?'运行环境':tools+' 个原生工具')))
    }
    function PanelButton({page,label,icon,wide,addon}){
      const active=usePage()===page
      return h('button',{type:'button',className:'di-side-button',
        title:label+'  /'+page+({settings:'  (Ctrl+Alt+,)',guide:'  (F8)',diagnostics:'  (F6)'}[page]||''),'aria-label':label,'data-page':page,
        'aria-haspopup':page==='settings'?'dialog':undefined,
        'aria-current':active?'page':undefined,
        onClick:()=>active?api.panel.close():api.panel.open(page)},
        h(icon,{size:17}),wide&&label,wide&&addon)
    }
    function Navigation({wide}){
      const [count,setCount]=useState(0)
      useEffect(()=>{
        const update=()=>setCount(api.flows?.size||0)
        window.addEventListener('icode:workflow',update)
        update()
        return ()=>window.removeEventListener('icode:workflow',update)
      },[])
      return h('nav',{className:'di-side-nav','aria-label':'iCode 面板'},
        h(PanelButton,{page:'workflow',label:'工作流',wide,addon:count?h('span',{},count+' 运行中'):null,
          icon:ui.IconHubOutlineRegular}),
        h(PanelButton,{page:'plugins',label:'iCode 插件',wide,icon:ui.IconPluginPinwheelOutlineRegular}))
    }
    function Buddy(){
      const {createPortal}=require('react-dom')
      const anchor=useRef(null),pet=useRef(null)
      const [buddy,setBuddy]=useState(null)
      useLayoutEffect(()=>api.buddyFloat.mount(pet.current,anchor.current),[])
      useLayoutEffect(()=>api.buddyFloat.animate(pet.current.querySelector('img'),buddy),[buddy])
      useEffect(()=>{
        // The terminal and Web share one native save. Read it on return,
        // without replacing a newer hatch, pat or turn event in flight.
        const events=new AbortController(),opts={signal:events.signal}
        let version=0,timer
        const sync=()=>{
          clearTimeout(timer)
          if(document.hidden||!api.selected())return
          const token=++version
          timer=setTimeout(async()=>{
            try{
              const detail=await api.request('icode/buddy')
              if(token===version)window.dispatchEvent(new CustomEvent('icode:buddy',{detail}))
            }catch{ /* optional companion */ }
          },40)
        }
        window.addEventListener('icode:buddy',e=>{version++;clearTimeout(timer);setBuddy(e.detail)},opts)
        window.addEventListener('icode:show',sync,opts)
        window.addEventListener('focus',sync,opts)
        document.addEventListener('visibilitychange',sync,opts)
        sync()
        return ()=>{version++;clearTimeout(timer);events.abort()}
      },[])
      const active=!!buddy?.name
      const title=active?buddy.name+' · Lv. '+buddy.level+(buddy.muted?' · 已静音':'')+' · 打开伙伴':'孵化伙伴 · /buddy'
      const button=h('button',{type:'button',ref:pet,className:'di-pet'+(active?' di-buddy':''),title:title+' · 按住拖动',
          'aria-label':active?title:'伙伴','aria-haspopup':'dialog',
          onClick:()=>api.panel.open('buddy')},
        active&&buddy.icon?h('img',{src:buddy.icon,alt:'',draggable:false,className:'di-portrait'}):
          h(Icon,{path:'M5 9 4 3l5 3a10 10 0 0 1 6 0l5-3-1 6a9 9 0 1 1-14 0Zm4 2v1m6-1v1m-4 3h2'}))
      return h('span',{hidden:true,ref:anchor,'data-di-anchor':'buddy'},createPortal(button,document.body))
    }
    function Footer({wide}){
      const [open,setOpen]=useState(false)
      const trigger=useRef(null)
      useEffect(()=>{
        const hide=()=>setOpen(false)
        window.addEventListener('icode:hide',hide)
        window.addEventListener('icode:view',hide)
        return ()=>{
          window.removeEventListener('icode:hide',hide)
          window.removeEventListener('icode:view',hide)
        }
      },[])
      const select=id=>{
        setOpen(false)
        trigger.current?.focus()
        if(api.panel.active()===id)api.panel.close()
        else void api.panel.open(id)
      }
      const items=[
        {id:'settings',label:'iCode 设置',icon:h(ui.IconSettingsOutlineRegular,{size:14}),
          shortcut:{keys:['Ctrl','Alt',','],aria:'Control+Alt+,'}},
        {id:'tools',label:'DSH 工具',icon:h(ui.IconCordisPluginOutlineRegular,{size:14})},
        {type:'separator',id:'inspect'},
        {id:'hookLog',label:'钩子记录',icon:h(ui.IconLinkOutlineRegular,{size:14})},
        {id:'debug',label:'调试事件',icon:h(ui.IconInspectOutlineRegular,{size:14})},
        {id:'diagnostics',label:'日志',icon:h(ui.IconTerminalOutlineRegular,{size:14}),shortcut:{keys:['F6']}},
        {id:'guide',label:'指南',icon:h(ui.IconBrowseOutlineRegular,{size:14}),shortcut:{keys:['F8']}},
      ]
      return h('div',{className:'di-footer'+(wide?'':' di-narrow')},
        h(ui.Menu,{open,side:'top',portal:true,autoFocus:true,className:'di-more-anchor',listClassName:'di-more-list',
          anchor:h('button',{ref:trigger,type:'button',className:'di-side-button di-more',title:'更多',
            'aria-label':'更多','aria-haspopup':'menu','aria-expanded':open,onClick:()=>setOpen(v=>!v)},
            h(ui.IconEllipsisOutlineMedium,{size:14}),wide&&'更多'),
          items,onClose:()=>setOpen(false),onSelect:select}))
    }
    function Tabs({wide, children}){
      useEffect(()=>{api.restore?.()},[])
      const choices = [['dsh', 'DSH'], ['icode', 'iCode']]
      const selected = isIcode ? 'icode' : 'dsh'
      return h('div', {className:'di-stack' + (wide ? '' : ' di-narrow')},
        h('div', {role:'group','aria-label':'Agent 后端切换',className:'di-tabs'},
          ...choices.map(([id,label])=>h('button',{
            key:id,type:'button','data-backend':id,'aria-pressed':selected===id,
            title:id==='dsh'?'DeepSeek Harness':'iCode',
            onClick:()=>activate(id),
          },label))),
        children,isIcode&&h(Navigation,{wide}))
    }
    function ModelActions({dismiss,sessionId}){
      const manage=(page,label,key,icon)=>h('button',{type:'button',className:'di-model-action',role:'menuitem',
        onClick:()=>{dismiss();void api.panel.open(page,{sessionId})}},h(icon,{size:16}),label,h('kbd',null,key))
      return h('div',{className:'di-model-actions'},
        manage('models','管理模型','F4',ui.IconSlidersTwoOutlineRegular),
        manage('agents','编辑 Agent 预设','F2',ui.IconAgentPresetOutlineRegular))
    }
    function UndoTurn({sessionId,messageId}){
      if(!messageId)return null
      return h(ui.Tooltip,{label:'撤回本轮及之后的对话',side:'bottom'},
        h('button',{type:'button',className:'di-revert','aria-label':'撤回本轮及之后',
          onClick:()=>api.panel.open('rollback',{sessionId,messageId})},
          h(Icon,{path:'M4 10h10a6 6 0 0 1 0 12h-4M9 5l-5 5 5 5'})))
    }
    // DSH plugin-manager configuration page for this row. The DSH settings
    // service derives form snapshots from our native Schemastery Config;
    // saving writes tools.* into the active DSH profile patch.
    function ToolsConfigPage(props){
      const form=props?.form
      const state=form?.state
      const tools=state?.value&&typeof state.value==='object'&&state.value.tools&&typeof state.value.tools==='object'?state.value.tools:{}
      const currentEnabled=tools.enabled!==false
      const allow=Array.isArray(tools.allow)?tools.allow:[]
      const deny=Array.isArray(tools.deny)?tools.deny:[]
      const [enabled,setEnabled]=useState(currentEnabled)
      const [allowDraft,setAllowDraft]=useState(allow.join('\n'))
      const [denyDraft,setDenyDraft]=useState(deny.join('\n'))
      const [saving,setSaving]=useState(false)
      const [message,setMessage]=useState('')
      const revision=state?.revision
      useEffect(()=>{
        setEnabled(tools.enabled!==false)
        setAllowDraft(allow.join('\n'))
        setDenyDraft(deny.join('\n'))
      },[revision])
      if(props?.view==='summary')return h('span',null,'配置 DSH 工具桥的 enabled / allow / deny（仅影响 iCode 标签）')
      const writable=state?.writable!==false&&!!form
      const parseList=text=>text.split(/[\n,]/).map(item=>item.trim())
      const save=async()=>{
        if(!form||saving)return
        const ops=[]
        if(enabled!==currentEnabled)ops.push({op:'set',path:['tools','enabled'],value:enabled})
        if(allowDraft!==allow.join('\n')){
          if(allowDraft.trim()==='')ops.push({op:'unset',path:['tools','allow']})
          else ops.push({op:'set',path:['tools','allow'],value:parseList(allowDraft)})
        }
        if(denyDraft!==deny.join('\n')){
          if(denyDraft.trim()==='')ops.push({op:'unset',path:['tools','deny']})
          else ops.push({op:'set',path:['tools','deny'],value:parseList(denyDraft)})
        }
        if(!ops.length){setMessage('没有需要保存的更改。');return}
        setSaving(true);setMessage('')
        try{
          const ok=await form.mutate(ops,state?.revision)
          if(ok)setMessage('已保存到 DSH profile patch；下一次模型请求生效。')
          else{
            setEnabled(currentEnabled);setAllowDraft(allow.join('\n'));setDenyDraft(deny.join('\n'))
            setMessage('保存失败：配置不合法（工具名必须非空、不重复）或已被其他窗口修改；已恢复上次生效值。')
          }
        }catch(error){setEnabled(currentEnabled);setAllowDraft(allow.join('\n'));setDenyDraft(deny.join('\n'));setMessage('保存失败：'+(error?.message||error))}
        finally{setSaving(false)}
      }
      const currentAllow=allow.length?allow.join(', '):'未配置（默认关闭，不授权任何工具）'
      const currentDeny=deny.length?deny.join(', '):'（空）'
      return h('div',{'data-dsh-tools-config':'',className:'di-dsh-tools-config',
        style:{display:'grid',gap:'10px',maxWidth:'620px',padding:'10px 0',fontSize:'13px',lineHeight:'1.5'}},
        h('p',{style:{margin:0}},'配置保存在 DSH profile patch 的 dsh-icode 行；仅影响 iCode 标签的 DSH 工具共享，不改变 DSH 原标签。'),
        h('label',{style:{display:'flex',gap:'8px',alignItems:'center'}},
          h('input',{type:'checkbox','data-config-enabled':'',checked:enabled,disabled:!writable||saving,onChange:e=>setEnabled(!!e.target.checked)}),
          '启用 DSH 工具桥（关闭后不会向 iCode 模型提供任何 DSH 工具）'),
        h('label',{style:{display:'grid',gap:'4px'}},'显式 allow 工具名（每行或逗号分隔；留空保存会清除 allow，回到默认关闭）',
          h('textarea',{'data-config-allow':'',rows:3,value:allowDraft,disabled:!writable||saving,spellCheck:false,
            onChange:e=>setAllowDraft(e.target.value),style:{width:'100%',fontFamily:'monospace'}})),
        h('label',{style:{display:'grid',gap:'4px'}},'显式 deny 工具名（deny 始终优先于 allow；留空保存会清除 deny）',
          h('textarea',{'data-config-deny':'',rows:2,value:denyDraft,disabled:!writable||saving,spellCheck:false,
            onChange:e=>setDenyDraft(e.target.value),style:{width:'100%',fontFamily:'monospace'}})),
        h('div',{style:{display:'flex',gap:'10px',alignItems:'center'}},
          h('button',{type:'button','data-config-save':'',disabled:!writable||saving,onClick:save},saving?'保存中…':'保存'),
          h('span',{'data-config-message':'','aria-live':'polite'},message)),
        h('p',{'data-config-current':'',style:{margin:0,opacity:.82}},
          '当前生效来源 · dsh-icode config.tools · enabled '+String(currentEnabled)+' · allow '+currentAllow+' · deny '+currentDeny))
    }
    return {
      inject: ['slots','remote'],
      apply(ctx) {
        // Optional/internal DSH services can be missing or changed shape.
        // Guard each use: one incompatible optional feature degrades with a
        // diagnostic instead of aborting activation or the DSH original tabs.
        const remote=ctx.remote
        const remoteReady=typeof remote?.$on==='function'
        const onRemote=(event,handler)=>{
          if(!remoteReady) return ()=>{}
          try{return remote.$on(event,handler)}catch(error){
            report('remote.event','DSH 远程事件订阅失败：'+(error?.message||error)+'；相关实时更新已关闭')
            return ()=>{}
          }
        }
        if(!remoteReady) report('remote','DSH 远程事件接口不可用/形状不兼容；iCode 运行状态、通知与实时刷新关注已关闭，其余功能与 DSH 原标签可用')
        if(typeof ctx.get==='function'){
          const labels={shortcuts:'Desktop/iframe 快捷键转发',configForms:'主题/语言/用量偏好同步',sessionPanelActivities:'会话面板待办活动',
            contextMenus:'会话右键菜单',sidebarRightTabs:'右栏标签类型',sidebarRight:'右侧栏控制器',commandUi:'斜杠命令装饰',
            'remote:workspaceFiles':'工作区文件面板','remote.workspaceFiles':'工作区文件面板',sessions:'会话服务',uiWorkspace:'工作区 UI',layout:'布局服务'}
          for(const name of Object.keys(labels)) if(!ctx.get(name)) report('client.'+name,'可选 DSH Client 能力缺失；'+labels[name]+'已关闭，其余功能与 DSH 原标签可用')
        }
        // Every slot family gets its own visible degradation diagnostic when
        // missing/renamed. A callback that arrives later retracts that family's
        // diagnostic, so a healthy DSH 0.4.0-rc.2 baseline has no slot warnings.
        const slotLabels={
          'conversation.chat.user-actions':'消息逐轮撤回按钮',
          'conversation.input.overlay':'输入框旁浮动伙伴',
          'conversation.session.panel.activity.icon':'会话面板待办活动图标',
          'conversation.input.placeholder':'输入框 iCode 占位提示',
          'conversation.input.model.options':'模型菜单的“管理模型/编辑 Agent 预设”入口',
          'contextMenu.icon':'会话右键菜单图标',
          'sidebar.right.pane.tab':'右栏 iCode 侧标签内容（顺便问/文件变更）',
          'sidebar.right.pane.tab.title':'右栏 iCode 侧标签标题',
          'main':'iCode 主面板宿主（工作流/插件/设置等页面）',
          'sidebar.footer.action':'左下角“更多”菜单',
          'conversation.session.header.actions':'会话头活动/沙箱/钩子状态按钮',
          'conversation.trajectory.images':'DSH 轨迹标签说明增强',
          'conversation.view':'会话顶部 iCode 视图标签（执行轨迹/运行状态）',
          'sidebar.session.action':'DSH/iCode 后端切换入口',
        }
        const slotWarned=new Set()
        const slotsInject=typeof ctx.slots?.inject==='function'?ctx.slots.inject.bind(ctx.slots):null
        // W1-R-08: absence is only decided after a short settle window. DSH
        // registers some optional slots asynchronously; a callback that is
        // invoked within this window retracts the pending verdict exactly as
        // a late callback retracts an already-emitted diagnostic.
        const slotSettleMs=1000
        const injectSlot=(name,callback)=>{
          const feature='slot.'+name,label=slotLabels[name]||name
          if(!slotsInject){
            if(!slotWarned.has(feature)){slotWarned.add(feature);report(feature,'DSH slot "'+name+'"（'+label+'）不可用：slots.inject 缺失；该功能已降级，其他 iCode 功能与 DSH 原标签可用')}
            return ()=>{}
          }
          let active=false,disposed=false,pending=null,dispose
          const cancelPending=()=>{
            if(pending===null)return
            if(typeof clearTimeout==='function')clearTimeout(pending)
            pending=null
          }
          try{
            dispose=slotsInject(name,()=>{
              active=true
              cancelPending()
              slotWarned.delete(feature)
              api.clearCapability?.(feature)
              return callback()
            })
          }catch(error){
            report(feature,'DSH slot "'+name+'"（'+label+'）注册失败：'+(error?.message||error)+'；该功能已降级，其他 iCode 功能与 DSH 原标签可用')
            return ()=>{}
          }
          if(!active){
            const settle=()=>{
              pending=null
              if(active||disposed||slotWarned.has(feature))return
              slotWarned.add(feature)
              report(feature,'DSH slot "'+name+'"（'+label+'）缺失或已改名；对应 iCode 功能已降级，其他功能与 DSH 原标签可用')
            }
            pending=typeof setTimeout==='function'?setTimeout(settle,slotSettleMs):Promise.resolve().then(settle)
          }
          return ()=>{
            disposed=true
            cancelPending()
            try{dispose?.()}catch{}
          }
        }
        const safeMode=window.__DSH_ICODE_SAFE_MODE__===true
        if(safeMode) report('safeMode','安全模式已启用：DSH 工具共享、面板终端与 Desktop 快捷键转发已关闭；iCode 原生对话、双后端切换与 DSH 原标签仍可用')
        if (api.bindShortcuts && !safeMode) ctx.inject(['shortcuts'],scope=>scope.effect(
          ()=>api.bindShortcuts(scope.shortcuts),'dsh-icode: route Desktop shortcuts'))
        if(!isIcode) injectSlot('plugins.row.config',()=>ctx.slots.register({
          name:'plugins.row.config',key:'dsh-icode#dsh-icode',
        },ToolsConfigPage))
        ctx.inject(['configForms'],scope=>{
          const forms=scope.configForms
          if(typeof forms?.describe!=='function'||typeof forms?.get!=='function'||!forms?.developerTools?.enabled){
            report('configForms','DSH 配置表单接口形状不兼容，主题/语言/用量显示同步已关闭；请在 DSH 标签调整外观')
            return
          }
          scope.effect(()=>followDisplay(forms),'dsh-icode: follow DSH display preferences')
        })
        const active = new Set()
        const status = (id, running) => {
          if (running) active.add(id)
          else active.delete(id)
          window.dshIcode.activity(active.size > 0)
          if (isIcode) api.panel.status(id, running?'运行中':'')
        }
        onRemote('api-session/status', status)
        onRemote('api-session/added', s => status(s.sessionId,s.running))
        onRemote('api-session/removed', id => {
          status(id,false)
          api.panel?.clearReviews?.(id)
          api.panel?.clearAsideDraft?.(id)
        })
        if (isIcode) {
          api.panel.writeClipboard=ui.writeClipboard
          try{
            api.panel.installAside?.(require('react'),require('react-dom/client'),ui)
            api.panel.installTraceMenus?.(require('react'),require('react-dom/client'),ui)
          }catch(error){report('panel.install','附加上下文/轨迹菜单安装失败：'+(error?.message||error))}
          api.running=active
          api.flows=new Map()
          api.pending=new Map()
          onRemote('icode/buddy',data=>window.dispatchEvent(new CustomEvent('icode:buddy',{detail:data})))
          onRemote('icode/notification',info=>api.panel.alert(info))
          onRemote('icode/pending',(id,count)=>{
            if(count)api.pending.set(id,count)
            else api.pending.delete(id)
            window.dispatchEvent(new Event('icode:pending'))
          })
          onRemote('icode/workflow',item=>{
            const last=api.flows.get(item.key)
            if(item.active)api.flows.set(item.key,item)
            else api.flows.delete(item.key)
            if(last?.pending!==item.pending||last?.active!==item.active){
              status('workflow-'+item.key,item.active)
              window.dispatchEvent(new Event('icode:workflow'))
            }
          })
          ctx.inject(['remote','remote:workspaceFiles'], scope=>{
            api.workspaceFiles=scope.remote.workspaceFiles
            scope.on('dispose',()=>{delete api.workspaceFiles})
          })
          injectSlot('conversation.chat.user-actions',()=>ctx.slots.register({
            name:'conversation.chat.user-actions',id:'dsh-icode-rollback',order:30,
          },UndoTurn))
          injectSlot('conversation.input.overlay',()=>ctx.slots.register({
            name:'conversation.input.overlay',id:'dsh-icode-buddy',order:-100,
          },Buddy))
          ctx.inject(['sessionPanelActivities'],scope=>{
            const activities=scope.sessionPanelActivities
            if(typeof activities?.register!=='function'){
              report('sessionPanelActivities','DSH 会话待办活动接口不可用/形状不兼容；待办活动已关闭，其余功能与 DSH 原标签可用')
              return
            }
            try{
              scope.effect(()=>activities.register({
                id:'icode-todos',order:250,title:()=>'待办',observe:api.sidebar.observe,
              }),'dsh-icode: session todos')
            }catch(error){report('sessionPanelActivities','DSH 待办活动注册失败：'+(error?.message||error)+'；待办面板保持可用')}
          })
          injectSlot('conversation.session.panel.activity.icon',()=>ctx.slots.register({
            name:'conversation.session.panel.activity.icon',key:'icode-todos',
          },ui.IconChecklistOutlineRegular))
          injectSlot('conversation.input.placeholder',()=>ctx.slots.register({
            name:'conversation.input.placeholder',id:'dsh-icode-input',order:90,
            select:({sessionId})=>sessionId||null,
          },()=>h('span',{className:'di-placeholder'},
            '输入消息，/ 命令，@ 引用，# 智能体，$ 模型，! 终端',
            h('span',null,'　Ctrl+O 编辑草稿'))))
          injectSlot('conversation.input.model.options',()=>ctx.slots.register({
            name:'conversation.input.model.options',id:'dsh-icode-profiles',order:60,
          },ModelActions))
          for(const [id,Component] of Object.entries(pageIcons)){
            injectSlot('contextMenu.icon',()=>ctx.slots.register({
              name:'contextMenu.icon',key:'dsh-icode.'+id,
            },Component))
          }
          ctx.inject(['contextMenus'],scope=>{
            const menus=scope.contextMenus
            if(typeof menus?.register!=='function'){
              report('contextMenus','DSH 会话右键菜单接口不可用/形状不兼容；iCode 右键菜单已关闭，斜杠命令与面板入口保持可用')
              return
            }
            const actions=(target,entries)=>{
              try{
                return scope.effect(()=>menus.register({
                  id:'dsh-icode.'+target,target,order:250,
                  resolve:({sessionId})=>api.selected()?entries(sessionId).map(([id,label],index)=>({
                    id,label,icon:{key:'dsh-icode.'+id},separatorBefore:index===0,run:()=>api.panel.open(id,{sessionId}),
                  })):[],
                }),'dsh-icode: '+target+' actions')
              }catch(error){report('contextMenus.'+target,'DSH 右键菜单注册失败：'+(error?.message||error)+'；对应入口已降级为斜杠命令/面板')}
            }
            actions('session',()=>[['rename','会话信息'],['access','终端交接']])
            actions('sessionHeader',()=>[['sessions','iCode 会话记录'],...api.panel.missingReports()])
          })
          ctx.effect(api.panel.linkStats,'dsh-icode: expand native composer statistics')
          ctx.inject(['sidebarRightTabs','sidebarRight'],scope=>{
            const rightTabs=scope.sidebarRightTabs
            if(typeof rightTabs?.register!=='function'){
              report('sidebarRightTabs','DSH 右栏标签接口不可用/形状不兼容；右栏「顺便问/文件变更」标签与引导入口已关闭，聊天、斜杠命令与其余面板保持可用')
              return
            }
            for(const [page,entry] of Object.entries(sideGuide)){
              const kind='icode-'+page,controller=scope.sidebarRight,title=()=>api.panel.titles[page]
              try{
                scope.effect(()=>rightTabs.register({
                  id:kind,kind,title,
                  guide:[{id:page,title,...entry}],
                }),'dsh-icode: '+kind)
              }catch(error){report('sidebarRightTabs.'+kind,'DSH 右栏标签注册失败：'+(error?.message||error)+'；该侧栏入口已关闭')}
              injectSlot('sidebar.right.pane.tab',()=>ctx.slots.register({
                name:'sidebar.right.pane.tab',key:kind,inject:()=>({page,controller}),
              },SideView))
              injectSlot('sidebar.right.pane.tab.title',()=>ctx.slots.register({
                name:'sidebar.right.pane.tab.title',key:kind,inject:()=>({page}),
              },SideTitle))
            }
          })
          injectSlot('main',()=>ctx.slots.register({
            name:'main',key:api.panel.key,
          },MainView))
          ctx.inject(['sessions','uiWorkspace','layout'], scope=>{
            // The native message, shortcut and context-menu actions all use
            // this navigator, then open the id it returns. Keep DSH's title
            // and placement logic, offering the choice only after success.
            scope.effect(()=>{
              const workspace=scope.uiWorkspace,original=workspace?.forkSession
              if(typeof original!=='function'||!Object.isExtensible(workspace)){
                report('uiWorkspace.forkSession','DSH 会话 fork 接口不可用或对象被冻结；原生 fork 保持可用，但 iCode 目的地选择已关闭')
                return ()=>{}
              }
              const fork=async(...args)=>{
                const before=api.panel.current()||args[0]
                const id=await original.apply(workspace,args)
                return api.selected()?api.panel.chooseFork(id,before):id
              }
              try{workspace.forkSession=fork}catch(error){
                report('uiWorkspace.forkSession','无法包装 fork 接口：'+(error?.message||error)+'；原生 fork 保持可用')
                return ()=>{}
              }
              return ()=>{if(workspace.forkSession===fork)workspace.forkSession=original}
            },'dsh-icode: choose fork destination')
            scope.effect(()=>{
              const info=scope.layout?.panelInfo
              if(typeof info?.subscribe!=='function'||typeof info?.getSnapshot!=='function'){
                report('layout.panelInfo','DSH 面板状态接口不可用；iCode 面板切回对话时的自动收起已关闭')
                return ()=>{}
              }
              return info.subscribe(()=>{if(info.getSnapshot().activePanelId!==api.panel.key)api.panel.leftMain()})
            },'dsh-icode: follow panel navigation')
            scope.effect(()=>{
              const selection=scope.uiWorkspace?.selection
              if(typeof selection?.subscribe!=='function'){
                report('uiWorkspace.selection','DSH 会话选择观察接口不可用；窄屏侧栏随会话切换自动关闭已停用')
                return ()=>{}
              }
              return selection.subscribe(api.panel.selectionChanged)
            },'dsh-icode: close a narrow drawer when its session changes')
            onRemote('icode/history-reset', id=>{
              window.dispatchEvent(new CustomEvent('icode:history-reset',{detail:{id}}))
              // Native retry, rollback and CLI edits can replace a suffix or
              // shorten the log. A DSH follow stream accepts only ONE snapshot.
              // Reset only this session's projection cursors and let DSH open
              // a fresh subscription. The composer and its draft stay alive.
              if(typeof scope.sessions?.retainAgentScope!=='function'||typeof scope.sessions?.binding!=='function'){
                report('sessions.projection','DSH 会话投影内部接口不可用；历史重置后的实时投影刷新已关闭，刷新页面可恢复')
                return
              }
              let ref
              try{
                ref=scope.sessions.retainAgentScope(id)
                const {session}=scope.sessions.binding(id)
                if(typeof session?.projections?.clear!=='function'||typeof session?.resync!=='function'){
                  report('sessions.projection','DSH 会话投影形状变化；历史重置后的实时投影刷新已跳过，原生会话未受影响')
                  return
                }
                session.projections.clear()
                session.resync().catch(api.panel.error)
              }catch(error){report('sessions.projection','历史重置投影刷新失败：'+(error?.message||error))}
              finally{ref?.release?.()}
            })
            api.panel.bind({
              layout:scope.layout,
              active:()=>scope.uiWorkspace?.selection?.getSnapshot?.()?.sessionId || api.current,
              async select(id) {
                let refreshed=true
                if(typeof scope.sessions?.refresh==='function'){
                  try{await scope.sessions.refresh()}catch(error){
                    refreshed=false
                    report('sessions.refresh','DSH 会话列表刷新失败：'+(error?.message||error)+'；仍尝试打开所选会话')
                  }
                }else{
                  refreshed=false
                  report('sessions.refresh','DSH 会话列表刷新接口不可用/形状不兼容；跳过刷新，仍尝试打开所选会话')
                }
                if(typeof scope.uiWorkspace?.openSession==='function'){
                  try{scope.uiWorkspace.openSession(id)}catch(error){
                    report('uiWorkspace.openSession','DSH 打开会话失败：'+(error?.message||error)+'；请从 DSH 原生会话列表打开')
                    return {opened:false,refreshed,id}
                  }
                  return {opened:true,refreshed,id}
                }
                report('uiWorkspace.openSession','DSH 打开会话接口不可用/形状不兼容；已保留 DSH 原生会话列表入口')
                return {opened:false,refreshed,id}
              },
              service:key=>scope.get(key),
            })
          })
          // With a leading-input claim DSH normally waits for arguments.
          // A menu selection or a bare Enter should also work for optional
          // arguments. Keep typed arguments on DSH's normal submit path.
          ctx.inject(['commandUi'], scope=>{
            const commandUi=scope.commandUi
            if(typeof commandUi?.decorate!=='function'){
              report('commandUi','DSH 斜杠命令装饰接口不可用/形状不兼容；未带参数的可选命令入口已关闭，带参数直接输入、面板与 /man 仍可用')
              return
            }
            const optional=['resume','btw','rename','sessions','theme','language','workspace','chdir',
              'copy','fold','rollback','approval','models','buddy','agents','settings','plugins',
              'workflow','man','retry','inject','steer','guide','history',
              'cd','agent','config']
            for(const name of optional){
              try{
                scope.effect(()=>commandUi.decorate({
                  name,available:api.selected,ui:{kind:'action',run:({sessionId})=>{
                    void api.panel.run('/'+name,sessionId).catch(api.panel.error)
                  }},
                }),'dsh-icode: /'+name)
              }catch(error){report('commandUi.'+name,'DSH 命令装饰注册失败：'+(error?.message||error)+'；该命令仍可带参数直接输入或经面板执行')}
            }
          })
          ctx.on('command/executed', (sessionId,name,result)=>{
            // The DSH log-export client already handles a successful /export.
            if(name==='permission'||(name==='export'&&result?.kind==='success'))return
            return api.panel.handle(result)
          })
          onRemote('icode/activity',(id,row)=>api.panel.activity(id,row))
          injectSlot('sidebar.footer.action',()=>ctx.slots.register({
            name:'sidebar.footer.action',id:'dsh-icode-footer',order:100,
          }, Footer))
          injectSlot('conversation.session.header.actions',()=>{
            // Optional internal enhancement: when entries or the header store
            // shape is unavailable, register the activity without the shared store.
            let header
            try{header=typeof ctx.slots.entriesOfSlot==='function'?ctx.slots.entriesOfSlot('conversation.session.header')?.[0]:undefined}catch(error){report('slots.entriesOfSlot','读取会话头内部条目失败：'+(error?.message||error))}
            if(!header?.store||typeof header?.inject!=='function') report('slots.entriesOfSlot','DSH 会话头条目接口不可用/形状变化；活动标签已降级为独立只读渲染')
            return ctx.slots.register({
              name:'conversation.session.header.actions',id:'dsh-icode-activity',order:-9,
              store:header?.store,
              inject:(sessionId,actions)=>({navigation:typeof header?.inject==='function'?header.inject(sessionId,actions):undefined}),
            },Activity)
          })
          // DSH's optional developer tab owns this child slot. Its registration
          // can arrive after ours. Change only the label in the iCode document,
          // keeping its renderer, saved id and deep links to requests intact.
          injectSlot('conversation.trajectory.images',()=>{
            let raw
            try{raw=typeof ctx.slots.entries==='function'?ctx.slots.entries('conversation.view').find(e=>e.options.id==='trajectory')?.options:undefined}catch(error){report('slots.entries','读取视图内部条目失败：'+(error?.message||error))}
            if(!raw){report('slots.entries','DSH 视图条目接口不可用；DSH 轨迹标签保持原名');return}
            if(Object.isFrozen(raw)){report('slots.entries','DSH 视图条目被冻结；DSH 轨迹标签保持原名');return}
            const label=raw.label
            const detail=()=>{
              const value=typeof label==='function'?label():label
              return 'DSH '+(value||'轨迹')
            }
            raw.label=detail
            return ()=>{if(raw.label===detail)raw.label=label}
          })
          for(const [i,[page,label]] of Object.entries(api.panel.sessionViews).entries()){
            injectSlot('conversation.view',()=>ctx.slots.register({
              name:'conversation.view',id:'icode-'+page,order:i+1,label,inject:()=>({page}),
            },ConversationView))
          }
        }
        injectSlot('sidebar.session.action', () => ctx.slots.register({
          name: 'sidebar.session.action', id: 'dsh-icode-switch', order: -100,
        }, Tabs))
      },
    }
  },
})
})()
