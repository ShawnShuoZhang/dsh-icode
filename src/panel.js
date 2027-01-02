// iCode-only pages, mounted beside the existing DSH workspace and composer.
// Always insert remote strings as text nodes, including logs, tool output and patches.
(() => {
  const tr=globalThis.__DSH_ICODE_I18N__.t
  const api=window.dshIcode
  if(!api) return
  const lazyMap=resolvers=>new Proxy(resolvers,{
    get(o,k){
      if(typeof k!=='string'||!Object.hasOwn(o,k))return undefined
      const v=o[k]
      return typeof v==='function'?v():v
    },
    has(o,k){return Object.hasOwn(o,k)},
    ownKeys(o){return Reflect.ownKeys(o)},
    getOwnPropertyDescriptor(o,k){
      if(typeof k!=='string'||!Object.hasOwn(o,k))return undefined
      const v=o[k]
      return {configurable:true,enumerable:true,value:typeof v==='function'?v():v}
    },
  })
  const pages={}, titles=lazyMap({
    sessions:()=>tr('k0623'), workspace:()=>tr('k0624'), workflow:()=>tr('k0109'), btw:()=>tr('k0625'), tasks:()=>tr('k0626'),
    diff:()=>tr('k0627'), rollback:()=>tr('k0628'), usage:()=>tr('k0629'), trajectory:()=>tr('k0630'), runtime:()=>tr('k0106'),
    models:()=>tr('k0266'), agents:'Agent', approval:()=>tr('k0631'), settings:()=>tr('k0116'), skills:()=>tr('k0406'), plugins:()=>tr('k0111'), mcp:'MCP',
    hookLog:()=>tr('k0118'), debug:()=>tr('k0119'), hooks:'Hooks', sandbox:()=>tr('k0632'), shortcuts:()=>tr('k0633'), buddy:()=>tr('k0084'), man:()=>tr('k0634'), help:()=>tr('k0635'),
    theme:()=>tr('k0636'), language:()=>tr('k0637'), chdir:()=>tr('k0638'), rename:()=>tr('k0189'), forked:()=>tr('k0639'), clear:()=>tr('k0640'), inject:()=>tr('k0641'),
    steer:()=>tr('k0642'), retry:()=>tr('k0643'), copy:()=>tr('k0006'), fold:()=>tr('k0644'), tools:()=>tr('k0117'),
    grants:()=>tr('k0645'), rsi:()=>tr('k0646'), requests:()=>tr('k0101'), export:()=>tr('k0647'),
    diagram:()=>tr('k0648'), access:()=>tr('k0649'),
    guide:()=>tr('k0650'), diagnostics:()=>tr('k0651'), history:()=>tr('k0652'), migrate:()=>tr('k0653'), palette:()=>tr('k0654'), editor:()=>tr('k0655'),
  })
  const titleOf=page=>titles[page]||String(page||'')
  const key='dsh-icode.page'
  // Chat actions stay with the composer. Browsing and configuration use
  // DSH's central panel, whose sidebar remains interactive.
  const mainPages=new Set(['sessions','workspace','workflow','plugins','tools','models','agents',
    'skills','mcp','hooks','sandbox','shortcuts','rsi','grants','migrate','trajectory',
    'guide','diagnostics','man','help','palette','theme','language'])
  // Keep DSH's active workspace or editor mounted beneath transient dialogs.
  const dialogPages=new Set(['settings','hookLog','debug','forked','rename','usage','fold','runtime'])
  // Global iCode management pages can open from any DSH session (or welcome screen).
  const globalPages=new Set(['sessions','workspace','workflow','plugins','tools','models','agents',
    'skills','mcp','hooks','sandbox','shortcuts','rsi','grants','migrate','guide','diagnostics',
    'man','help','palette','theme','language','settings','buddy','hookLog','debug'])
  const sidePages=new Set(['btw','diff'])
  const sessionViews=lazyMap({trajectory:()=>titles.trajectory,tasks:()=>titles.tasks})
  const boundSessions=new Set()
  let services={}, activeView, overlayView, host, header, sessionView
  async function ensureBound(sessionId){
    if(!sessionId||boundSessions.has(sessionId))return
    if(typeof api.isIcodeSession==='function'&&!api.isIcodeSession(sessionId))return
    try{
      await request('bridge/bind',{sessionId})
      boundSessions.add(sessionId)
    }catch{ /* Let the underlying panel RPC surface any real error. */ }
  }
  const clearBound=id=>{if(id)boundSessions.delete(id)}
  function nativeMainViewReady(){
    try{
      const workspace=services.service?.('uiWorkspace')
      if(workspace&&Object.hasOwn(workspace,'mainReference'))return !!workspace.mainReference
    }catch{}
    return true
  }
  const topView=()=>overlayView||activeView||sessionView
  const changed=()=>window.dispatchEvent(new Event('icode:view'))
  const current=()=>{
    if(typeof services.active==='function')return services.active()||''
    try{return JSON.parse(localStorage.getItem('dsh.sessions.current')||'{}').sessionId||''}catch{return ''}
  }
  const e=(tag,props,...children)=>{
    const node=document.createElement(tag)
    for(const [k,v] of Object.entries(props||{})){
      if(v===undefined||v===null)continue
      if(k==='class') node.className=v
      else if(k.startsWith('on'))node.addEventListener(k.slice(2).toLowerCase(),v)
      else if(k.startsWith('data-')||k.startsWith('aria-')||k==='role')node.setAttribute(k,v)
      else node[k]=v
    }
    if(typeof props?.class==='string'){
      if(/\bdi-panel\b/.test(props.class)&&!node.hasAttribute('data-dsh-plugin')){
        node.setAttribute('data-dsh-plugin','dsh-icode')
        node.setAttribute('data-dsh-part','panel')
      }else if(/\bdi-quick\b/.test(props.class)&&!node.hasAttribute('data-dsh-plugin')){
        node.setAttribute('data-dsh-plugin','dsh-icode')
        node.setAttribute('data-dsh-part','menu')
      }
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
  // Safe pure-DOM GFM Markdown fallback (never uses innerHTML) + native ui.MarkdownText portal bridge.
  function isSafeMarkdownUrl(raw){
    const s=String(raw||'').trim()
    if(!s||/[\u0000-\u001f\u007f]/.test(s))return false
    try{
      const parsed=new URL(s)
      return parsed.protocol==='http:'||parsed.protocol==='https:'||parsed.protocol==='mailto:'
    }catch{return false}
  }
  function appendInlineMarkdown(parent,raw,inLink=false){
    const text=String(raw??'')
    let i=0,buf=''
    const flush=()=>{if(buf){parent.append(buf);buf=''}}
    while(i<text.length){
      const ch=text[i]
      if(ch==='\\'&&i+1<text.length&&/[\\`*_{}[\]()#+\-.!~|]/.test(text[i+1])){
        buf+=text[i+1];i+=2;continue
      }
      if(ch==='`'){
        let ticks=1
        while(text[i+ticks]==='`')ticks++
        const fence='`'.repeat(ticks)
        const end=text.indexOf(fence,i+ticks)
        if(end>i+ticks){
          flush()
          let inner=text.slice(i+ticks,end)
          if(ticks>1&&inner.startsWith(' ')&&inner.endsWith(' ')&&inner.trim())inner=inner.slice(1,-1)
          parent.append(e('code',{},inner))
          i=end+ticks
          continue
        }
      }
      if(ch==='['&&!inLink){
        let depth=1,j=i+1
        while(j<text.length&&depth>0){
          if(text[j]==='\\'&&j+1<text.length){j+=2;continue}
          if(text[j]==='[')depth++
          else if(text[j]===']')depth--
          j++
        }
        if(depth===0&&text[j]==='('){
          let pDepth=1,k=j+1
          while(k<text.length&&pDepth>0){
            if(text[k]==='\\'&&k+1<text.length){k+=2;continue}
            if(text[k]==='(')pDepth++
            else if(text[k]===')')pDepth--
            k++
          }
          if(pDepth===0){
            const label=text.slice(i+1,j-1)
            const url=text.slice(j+1,k-1).trim()
            flush()
            if(isSafeMarkdownUrl(url)){
              const link=e('a',{href:url,target:'_blank',rel:'noopener noreferrer'})
              appendInlineMarkdown(link,label,true)
              parent.append(link)
            }else{
              appendInlineMarkdown(parent,label,true)
            }
            i=k
            continue
          }
        }
      }
      if(ch==='*'&&text[i+1]==='*'){
        const end=text.indexOf('**',i+2)
        if(end>i+2){
          flush()
          const strong=e('strong',{})
          appendInlineMarkdown(strong,text.slice(i+2,end),inLink)
          parent.append(strong)
          i=end+2
          continue
        }
      }
      if(ch==='~'&&text[i+1]==='~'){
        const end=text.indexOf('~~',i+2)
        if(end>i+2){
          flush()
          const del=e('del',{})
          appendInlineMarkdown(del,text.slice(i+2,end),inLink)
          parent.append(del)
          i=end+2
          continue
        }
      }
      if(ch==='*'&&text[i+1]!=='*'&&text[i+1]&&!/\s/.test(text[i+1])){
        let end=i+1
        while(end<text.length){
          end=text.indexOf('*',end)
          if(end<0)break
          if(text[end+1]==='*'){end+=2;continue}
          if(end>i+1&&!/\s/.test(text[end-1]))break
          end++
        }
        if(end>i+1){
          flush()
          const em=e('em',{})
          appendInlineMarkdown(em,text.slice(i+1,end),inLink)
          parent.append(em)
          i=end+1
          continue
        }
      }
      if(ch==='_'&&text[i+1]!=='_'&&text[i+1]&&!/\s/.test(text[i+1])&&(i===0||!/[\w]/.test(text[i-1]))){
        let end=i+1
        while(end<text.length){
          end=text.indexOf('_',end)
          if(end<0)break
          if(end>i+1&&!/\s/.test(text[end-1])&&(end+1>=text.length||!/[\w]/.test(text[end+1])))break
          end++
        }
        if(end>i+1){
          flush()
          const em=e('em',{})
          appendInlineMarkdown(em,text.slice(i+1,end),inLink)
          parent.append(em)
          i=end+1
          continue
        }
      }
      buf+=ch
      i++
    }
    flush()
  }
  function splitMarkdownTableRow(line){
    let s=String(line||'').trim()
    if(s.startsWith('|'))s=s.slice(1)
    if(s.endsWith('|')&&!s.endsWith('\\|'))s=s.slice(0,-1)
    const cells=[]
    let cur=''
    for(let i=0;i<s.length;i++){
      if(s[i]==='\\'&&s[i+1]==='|'){cur+='|';i++;continue}
      if(s[i]==='|'){cells.push(cur.trim());cur='';continue}
      cur+=s[i]
    }
    cells.push(cur.trim())
    return cells
  }
  function isMarkdownTableSeparator(headerLine,sepLine){
    if(!headerLine||!sepLine||!headerLine.includes('|')||!sepLine.includes('|'))return false
    const sepCells=splitMarkdownTableRow(sepLine)
    if(!sepCells.length)return false
    if(!sepCells.every(c=>/^:?-{1,}:?$/.test(c)))return false
    const headerCells=splitMarkdownTableRow(headerLine)
    return headerCells.length>=2||headerLine.trim().startsWith('|')
  }
  function renderMarkdownFallback(container,rawText){
    const lines=String(rawText??'').replace(/\r\n?/g,'\n').split('\n')
    const isFence=line=>/^\s*(```|~~~)\s*([a-zA-Z0-9_+-]*)\s*$/.exec(line)
    const isHeading=line=>/^\s*(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line)
    const isHr=line=>/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)
    const isQuote=line=>/^\s*>\s?(.*)$/.exec(line)
    const isUl=line=>/^\s*[-*+]\s+(.*)$/.exec(line)
    const isOl=line=>/^\s*(\d+)[.)]\s+(.*)$/.exec(line)
    let i=0
    while(i<lines.length){
      const line=lines[i]
      if(/^\s*$/.test(line)){i++;continue}
      const fenceMatch=isFence(line)
      if(fenceMatch){
        const marker=fenceMatch[1],lang=fenceMatch[2]
        const body=[]
        i++
        while(i<lines.length&&!(lines[i].trim().startsWith(marker)&&lines[i].trim().replace(new RegExp(marker[0],'g'),'')==='')){
          body.push(lines[i++])
        }
        if(i<lines.length)i++
        const codeNode=e('code',lang?{'data-lang':lang}:{},body.join('\n'))
        container.append(e('pre',{class:'di-md-pre'},codeNode))
        continue
      }
      const headingMatch=isHeading(line)
      if(headingMatch){
        const hNode=e('h'+headingMatch[1].length,{class:'di-md-h'})
        appendInlineMarkdown(hNode,headingMatch[2])
        container.append(hNode)
        i++
        continue
      }
      if(isHr(line)){
        container.append(e('hr',{class:'di-md-hr'}))
        i++
        continue
      }
      if(isQuote(line)){
        const qLines=[]
        while(i<lines.length){
          const qm=isQuote(lines[i])
          if(!qm)break
          qLines.push(qm[1])
          i++
        }
        const bq=e('blockquote',{class:'di-md-quote'})
        renderMarkdownFallback(bq,qLines.join('\n'))
        container.append(bq)
        continue
      }
      if(i+1<lines.length&&isMarkdownTableSeparator(line,lines[i+1])){
        const headers=splitMarkdownTableRow(line)
        const aligns=splitMarkdownTableRow(lines[i+1]).map(c=>
          c.startsWith(':')&&c.endsWith(':')?'center':c.endsWith(':')?'right':c.startsWith(':')?'left':'')
        i+=2
        const theadRow=e('tr',{},headers.map((cell,idx)=>{
          const th=e('th',aligns[idx]?{'data-align':aligns[idx]}:{})
          appendInlineMarkdown(th,cell)
          return th
        }))
        const tbody=e('tbody',{})
        while(i<lines.length&&lines[i].trim()&&lines[i].includes('|')&&!isFence(lines[i])&&!isHeading(lines[i])&&!isHr(lines[i])){
          const cols=splitMarkdownTableRow(lines[i])
          const count=Math.max(headers.length,cols.length)
          const trEl=e('tr',{},Array.from({length:count},(_,idx)=>{
            const td=e('td',aligns[idx]?{'data-align':aligns[idx]}:{})
            appendInlineMarkdown(td,cols[idx]??'')
            return td
          }))
          tbody.append(trEl)
          i++
        }
        container.append(e('div',{class:'di-md-table-wrap'},e('table',{class:'di-md-table'},e('thead',{},theadRow),tbody)))
        continue
      }
      if(isUl(line)){
        const ul=e('ul',{class:'di-md-list'})
        while(i<lines.length){
          const um=isUl(lines[i])
          if(!um)break
          const li=e('li',{})
          appendInlineMarkdown(li,um[1])
          ul.append(li)
          i++
        }
        container.append(ul)
        continue
      }
      const olFirst=isOl(line)
      if(olFirst){
        const startNum=Number(olFirst[1])
        const ol=e('ol',startNum>1?{class:'di-md-list',start:startNum}:{class:'di-md-list'})
        while(i<lines.length){
          const om=isOl(lines[i])
          if(!om)break
          const li=e('li',{})
          appendInlineMarkdown(li,om[2])
          ol.append(li)
          i++
        }
        container.append(ol)
        continue
      }
      const paraLines=[]
      while(i<lines.length&&!/^\s*$/.test(lines[i])){
        if(paraLines.length&&(isFence(lines[i])||isHeading(lines[i])||isHr(lines[i])||isQuote(lines[i])||isUl(lines[i])||isOl(lines[i])||
          (i+1<lines.length&&isMarkdownTableSeparator(lines[i],lines[i+1]))))break
        paraLines.push(lines[i++])
      }
      const pNode=e('p',{class:'di-md-p'})
      paraLines.forEach((pl,idx)=>{
        if(idx>0)pNode.append(e('br',{}))
        appendInlineMarkdown(pNode,pl)
      })
      container.append(pNode)
    }
  }
  let mdPortalSeq=0
  let mdPortalSink=null
  let mdSyncScheduled=false
  let mdLastEmittedKey=null
  const mdPortals=new Map()
  function emitMarkdownPortals(force=false){
    if(!mdPortalSink)return
    const active=[]
    for(const entry of mdPortals.values()){
      if(entry.container.isConnected){
        active.push({id:entry.id,container:entry.container,text:entry.text,variant:entry.variant})
      }
    }
    const nextKey=active.map(p=>p.id).join('\0')
    if(!force&&nextKey===mdLastEmittedKey)return
    mdLastEmittedKey=nextKey
    mdPortalSink(active)
  }
  function pruneMarkdownPortals(force=false){
    let removed=false
    for(const [id,entry] of mdPortals){
      if(!entry.container.isConnected){
        mdPortals.delete(id)
        removed=true
      }
    }
    if(mdPortalSink&&(removed||force))emitMarkdownPortals(force)
  }
  function scheduleMarkdownSync(){
    if(mdSyncScheduled)return
    mdSyncScheduled=true
    Promise.resolve().then(()=>{
      mdSyncScheduled=false
      for(const [id,entry] of mdPortals){
        if(!entry.container.isConnected)mdPortals.delete(id)
      }
      if(mdPortalSink)emitMarkdownPortals(false)
    })
  }
  function setMarkdownPortalSink(sink){
    mdPortalSink=typeof sink==='function'?sink:null
    mdLastEmittedKey=null
    if(mdPortalSink){
      for(const [id,entry] of mdPortals){
        if(!entry.container.isConnected){
          mdPortals.delete(id)
        }else if(entry.fallback){
          entry.container.replaceChildren()
          entry.fallback=false
        }
      }
      emitMarkdownPortals(true)
    }else{
      for(const [id,entry] of mdPortals){
        if(!entry.container.isConnected)mdPortals.delete(id)
      }
      if(mdPortals.size){
        Promise.resolve().then(()=>{
          if(mdPortalSink)return
          for(const [id,entry] of mdPortals){
            if(!entry.container.isConnected){mdPortals.delete(id);continue}
            if(!entry.fallback){
              entry.container.replaceChildren()
              renderMarkdownFallback(entry.container,entry.text)
              entry.fallback=true
            }
          }
        })
      }
    }
  }
  function markdown(text,opts={}){
    const raw=String(text??'')
    const variant=opts?.variant==='compact'?'compact':'body'
    const props=variant==='compact'?{class:'di-md-body','data-variant':'compact'}:{class:'di-md-body'}
    const container=e('div',props)
    const id='di-md-'+(++mdPortalSeq)
    if(mdPortalSink){
      mdPortals.set(id,{id,container,text:raw,variant,fallback:false})
      scheduleMarkdownSync()
    }else{
      renderMarkdownFallback(container,raw)
      mdPortals.set(id,{id,container,text:raw,variant,fallback:true})
      scheduleMarkdownSync()
    }
    return container
  }
  const more=(label,...children)=>e('details',{},e('summary',{},label),children)
  const field=(label,input)=>e('label',{class:'di-field'},e('span',{},label),input)
  const input=(placeholder,value='',type='text')=>e('input',{placeholder,value,type,'aria-label':placeholder})
  const area=(placeholder,value='',rows=4)=>e('textarea',{placeholder,value,rows,'aria-label':placeholder,spellcheck:false})
  function createSelectSvg(pathD,className,strokeWidth,size=14){
    const ns='http://www.w3.org/2000/svg'
    const svg=document.createElementNS(ns,'svg')
    svg.setAttribute('viewBox','0 0 16 16')
    svg.setAttribute('width',size)
    svg.setAttribute('height',size)
    svg.setAttribute('class',className)
    svg.setAttribute('aria-hidden','true')
    const path=document.createElementNS(ns,'path')
    path.setAttribute('d',pathD)
    path.setAttribute('fill','none')
    path.setAttribute('stroke','currentColor')
    path.setAttribute('stroke-width',strokeWidth)
    path.setAttribute('stroke-linecap','round')
    path.setAttribute('stroke-linejoin','round')
    svg.append(path)
    return svg
  }
  const chevronSvg=(size=14)=>createSelectSvg('M4.25 6.25 8 10l3.75-3.75','di-select-chevron','1.6',size)
  const checkSvg=(size=14)=>createSelectSvg('M3.5 8.5 6.5 11.5 12.5 4.75','di-select-check','1.7',size)

  function positionSelectMenu(trigger,menu){
    const rect=trigger.getBoundingClientRect()
    const vw=window.innerWidth||document.documentElement?.clientWidth||1024
    const vh=window.innerHeight||document.documentElement?.clientHeight||768
    const spaceBelow=vh-rect.bottom-8
    const spaceAbove=rect.top-8
    const minW=Math.max(Math.round(rect.width),140)
    const maxW=Math.min(Math.max(Math.round(rect.width*1.4),340),vw-16)
    menu.style.minWidth=minW+'px'
    menu.style.maxWidth=maxW+'px'
    const naturalH=Math.min(menu.scrollHeight||220,280)
    const placeBelow=spaceBelow>=Math.min(naturalH,160)||spaceBelow>=spaceAbove
    const availH=Math.max(96,Math.min(280,(placeBelow?spaceBelow:spaceAbove)-4))
    menu.style.maxHeight=availH+'px'
    const actualH=Math.min(menu.scrollHeight||availH,availH)
    const actualW=Math.min(Math.max(menu.offsetWidth||minW,minW),maxW)
    const left=Math.max(8,Math.min(rect.left,vw-actualW-8))
    const top=placeBelow?Math.min(vh-actualH-8,rect.bottom+4):Math.max(8,rect.top-actualH-4)
    menu.style.left=Math.round(left)+'px'
    menu.style.top=Math.round(top)+'px'
  }

  function mountPopoverMenu(node,menu){
    const portalHost=node.closest?.('dialog[open]')||document.body
    if(typeof menu.showPopover==='function'){
      try{
        menu.popover='manual'
        portalHost.append(menu)
        menu.showPopover()
        return
      }catch{
        menu.removeAttribute('popover')
      }
    }
    if(!menu.isConnected)portalHost.append(menu)
  }

  const SELECT_KEY_COMMANDS={
    Escape:ctrl=>ctrl.close(true),
    Tab:ctrl=>{ctrl.close(false);return false},
    ArrowDown:ctrl=>ctrl.moveActive(1),
    ArrowUp:ctrl=>ctrl.moveActive(-1),
    Home:ctrl=>ctrl.setActive(0),
    End:ctrl=>ctrl.setActive(ctrl.items.length-1),
    Enter:ctrl=>ctrl.choose(ctrl.activeIndex,true),
    ' ':ctrl=>ctrl.choose(ctrl.activeIndex,true),
  }

  let selectUid=0
  const openSelects=new Set()
  function closeSelects(container){
    for(const ctrl of [...openSelects]){
      if(!ctrl.trigger.isConnected||(container&&container.contains(ctrl.trigger))){
        ctrl.close(false)
      }
    }
  }

  class CustomSelectController{
    constructor(options,value,onchange){
      this.uid=++selectUid
      this.listboxId='di-select-list-'+this.uid
      this.items=(options||[]).map(o=>Array.isArray(o)
        ?{value:String(o[0]??''),label:String(o[1]??o[0]??'')}
        :{value:String(o??''),label:String(o??'')})
      this.selectedIndex=this.items.length?0:-1
      if(value!=null){
        const idx=this.items.findIndex(it=>it.value===String(value))
        if(idx>=0)this.selectedIndex=idx
      }
      this.disabled=false
      this.isOpen=false
      this.activeIndex=this.selectedIndex
      this.menu=null
      this.menuEvents=null
      this.onchangeHandler=null
      this._suppressLabelClick=false
      this.labelSpan=e('span',{class:'di-select-label'})
      this.trigger=e('button',{
        type:'button',class:'di-select-trigger',role:'combobox',
        'aria-haspopup':'listbox','aria-expanded':'false','aria-controls':this.listboxId,
      },this.labelSpan,chevronSvg(14))
      this.node=e('div',{
        class:'di-select','data-dsh-plugin':'dsh-icode','data-dsh-part':'control',
      },this.trigger)
      this.syncLabel()
      this._bindTriggerEvents()
      this._attachSelectAdapter(onchange)
    }
    optionId(idx){return this.listboxId+'-opt-'+idx}
    syncLabel(){
      const cur=this.items[this.selectedIndex]
      this.labelSpan.textContent=cur?cur.label:''
      this.trigger.dataset.value=cur?cur.value:''
    }
    place(){
      if(!this.isOpen||!this.menu)return
      if(!this.trigger.isConnected||!this.trigger.getClientRects().length){this.close(false);return}
      positionSelectMenu(this.trigger,this.menu)
    }
    setActive(idx){
      if(!this.items.length)return
      this.activeIndex=(idx%this.items.length+this.items.length)%this.items.length
      this.updateHighlight()
    }
    moveActive(delta){this.setActive(this.activeIndex+delta)}
    updateHighlight(){
      if(!this.menu)return
      const buttons=this.menu.querySelectorAll('.di-select-option')
      let activeId=''
      buttons.forEach((btn,i)=>{
        if(i===this.activeIndex){
          btn.dataset.highlighted='true'
          activeId=btn.id||''
        }else delete btn.dataset.highlighted
      })
      if(activeId)this.trigger.setAttribute('aria-activedescendant',activeId)
      else this.trigger.removeAttribute('aria-activedescendant')
      buttons[this.activeIndex]?.scrollIntoView?.({block:'nearest'})
    }
    renderOptions(){
      if(!this.menu)return
      this.menu.replaceChildren(...this.items.map((item,idx)=>{
        const selected=idx===this.selectedIndex
        return e('button',{
          type:'button',id:this.optionId(idx),role:'option',class:'di-select-option',
          'aria-selected':String(selected),'data-value':item.value,
          onmouseenter:()=>{this.activeIndex=idx;this.updateHighlight()},
          onmousedown:ev=>ev.preventDefault(),
          onclick:ev=>{ev.stopPropagation();this.choose(idx,true)},
        },e('span',{class:'di-select-option-label'},item.label),selected?checkSvg(14):null)
      }))
      this.updateHighlight()
    }
    close(restoreFocus=false){
      openSelects.delete(this)
      if(!this.isOpen){
        this.menuEvents?.abort()
        this.menuEvents=null
        return
      }
      this.isOpen=false
      this.trigger.setAttribute('aria-expanded','false')
      this.trigger.removeAttribute('aria-activedescendant')
      delete this.node.dataset.open
      this.menuEvents?.abort()
      this.menuEvents=null
      if(this.menu){
        try{this.menu.hidePopover?.()}catch{}
        this.menu.remove()
        this.menu=null
      }
      if(restoreFocus&&this.trigger.isConnected)this.trigger.focus({preventScroll:true})
    }
    choose(idx,fromUser){
      if(idx<0||idx>=this.items.length)return
      const changed=idx!==this.selectedIndex
      this.selectedIndex=idx
      this.activeIndex=idx
      this.syncLabel()
      if(fromUser){
        this.close(true)
        if(changed){
          this.node.dispatchEvent(new Event('input',{bubbles:true}))
          this.node.dispatchEvent(new Event('change',{bubbles:true}))
        }
      }else if(this.isOpen){
        this.renderOptions()
      }
    }
    _handleKeyDown(ev){
      if(!this.isOpen||ev.isComposing||ev.keyCode===229)return
      if(!this.trigger.isConnected){this.close(false);return}
      const command=Object.hasOwn(SELECT_KEY_COMMANDS,ev.key)?SELECT_KEY_COMMANDS[ev.key]:null
      if(command){
        const keepHandling=command(this)
        if(keepHandling!==false){ev.preventDefault();ev.stopPropagation()}
        return
      }
      if(ev.key.length===1&&!ev.ctrlKey&&!ev.metaKey&&!ev.altKey){
        const ch=ev.key.toLowerCase()
        for(let step=1;step<=this.items.length;step++){
          const idx=(this.activeIndex+step)%this.items.length
          if(this.items[idx].label.toLowerCase().startsWith(ch)){this.setActive(idx);break}
        }
      }
    }
    open(initialIndex=this.selectedIndex){
      if(this.disabled||this.isOpen||!this.items.length)return
      this.isOpen=true
      this.activeIndex=initialIndex>=0&&initialIndex<this.items.length?initialIndex:0
      this.trigger.setAttribute('aria-expanded','true')
      this.node.dataset.open='true'
      const menu=this.menu=e('div',{
        id:this.listboxId,class:'di-select-menu',role:'listbox','data-dsh-plugin':'dsh-icode','data-dsh-part':'menu',
      })
      const ariaLabel=this.trigger.getAttribute('aria-label')||this.node.getAttribute('aria-label')
      if(ariaLabel)menu.setAttribute('aria-label',ariaLabel)
      Object.assign(menu.style,{position:'fixed',margin:'0',inset:'auto',right:'auto',bottom:'auto',zIndex:'2147483645',overflowY:'auto'})
      this.renderOptions()
      mountPopoverMenu(this.node,menu)
      this.place()
      if(!this.isOpen)return
      openSelects.add(this)
      this.updateHighlight()
      this.menuEvents=new AbortController()
      const {signal}=this.menuEvents
      document.addEventListener('pointerdown',ev=>{
        if(!this.trigger.isConnected){this.close(false);return}
        if(!this.node.contains(ev.target)&&!this.menu?.contains(ev.target)){
          const label=this.trigger.closest?.('label')
          if(label&&label.contains(ev.target)&&(!label.control||label.control===this.trigger)){
            this._suppressLabelClick=true
            const clear=()=>{setTimeout(()=>{this._suppressLabelClick=false},0)}
            document.addEventListener('pointerup',clear,{capture:true,once:true})
            document.addEventListener('pointercancel',clear,{capture:true,once:true})
          }
          this.close(false)
        }
      },{capture:true,signal})
      document.addEventListener('keydown',ev=>this._handleKeyDown(ev),{capture:true,signal})
      window.addEventListener('resize',()=>this.place(),{signal})
      window.addEventListener('scroll',ev=>{
        if(!this.menu||!ev.target||!this.menu.contains(ev.target))this.place()
      },{capture:true,passive:true,signal})
    }
    _bindTriggerEvents(){
      this.trigger.addEventListener('pointerdown',()=>{this._suppressLabelClick=false})
      this.trigger.addEventListener('click',ev=>{
        ev.preventDefault();ev.stopPropagation()
        if(this._suppressLabelClick){this._suppressLabelClick=false;return}
        if(this.isOpen)this.close(true)
        else this.open()
      })
      this.trigger.addEventListener('keydown',ev=>{
        if(this.isOpen||this.disabled||ev.isComposing||ev.keyCode===229)return
        if(!['ArrowDown','ArrowUp',' ','Enter'].includes(ev.key))return
        ev.preventDefault();ev.stopPropagation()
        const start=ev.key==='ArrowDown'?Math.min(this.items.length-1,Math.max(0,this.selectedIndex))
          :ev.key==='ArrowUp'?Math.max(0,this.selectedIndex):this.selectedIndex
        this.open(start)
      })
    }
    _attachSelectAdapter(onchange){
      const self=this,node=this.node
      const makeOptionObj=item=>({value:item.value,textContent:item.label,label:item.label,text:item.label})
      Object.defineProperties(node,{
        value:{
          configurable:true,
          get:()=>self.items[self.selectedIndex]?.value??'',
          set:next=>{
            const idx=self.items.findIndex(it=>it.value===(next==null?'':String(next)))
            if(idx>=0){self.selectedIndex=idx;self.activeIndex=idx;self.syncLabel();if(self.isOpen)self.renderOptions()}
          },
        },
        disabled:{
          configurable:true,
          get:()=>self.disabled,
          set:next=>{
            self.disabled=Boolean(next)
            self.trigger.disabled=self.disabled
            if(self.disabled){node.dataset.disabled='true';self.close(false)}
            else delete node.dataset.disabled
          },
        },
        selectedIndex:{
          configurable:true,
          get:()=>self.selectedIndex,
          set:idx=>{
            const n=Number(idx)
            if(Number.isInteger(n)&&n>=0&&n<self.items.length){self.selectedIndex=n;self.activeIndex=n;self.syncLabel();if(self.isOpen)self.renderOptions()}
          },
        },
        selectedOptions:{configurable:true,get:()=>self.selectedIndex>=0&&self.items[self.selectedIndex]?[makeOptionObj(self.items[self.selectedIndex])]:[]},
        options:{configurable:true,get:()=>self.items.map(makeOptionObj)},
        onchange:{configurable:true,get:()=>self.onchangeHandler,set:fn=>{self.onchangeHandler=typeof fn==='function'?fn:null}},
      })
      const nativeAppend=node.append.bind(node)
      node.append=(...children)=>{
        for(const child of children){
          if(child&&typeof child==='object'&&String(child.tagName||'').toUpperCase()==='OPTION'){
            self.items.push({value:String(child.value??child.getAttribute?.('value')??child.textContent??''),label:String(child.textContent??child.value??'')})
            if(self.selectedIndex<0){self.selectedIndex=0;self.syncLabel()}
            if(self.isOpen)self.renderOptions()
          }else nativeAppend(child)
        }
      }
      const nativeSetAttr=node.setAttribute.bind(node)
      node.setAttribute=(name,val)=>{
        nativeSetAttr(name,val)
        if(name==='aria-label'||name==='aria-labelledby'||name==='title')self.trigger.setAttribute(name,val)
      }
      node.focus=opts=>self.trigger.focus(opts)
      if(typeof onchange==='function')node.addEventListener('change',onchange)
      node.addEventListener('change',ev=>{if(ev.target===node&&self.onchangeHandler)self.onchangeHandler.call(node,ev)})
    }
  }
  const select=(options,value,onchange)=>new CustomSelectController(options,value,onchange).node
  // The profile key selects an iCode configuration. Its display name and
  // the model sent to the provider may both be different from that key.
  function modelOptions(profiles){
    const counts=new Map()
    const rows=profiles.map(({id,name,model})=>{
      const label=[...new Set([name,model].filter(Boolean))].join(' · ')||id
      counts.set(label,(counts.get(label)||0)+1)
      return [id,label]
    })
    return rows.map(([id,label])=>[id,counts.get(label)>1?label+tr('k0089')+id+tr('k0283'):label])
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
    const stack=box?.parentElement
    if(stack?.isConnected&&stack.classList?.contains('di-notice-stack')&&typeof HTMLElement!=='undefined'&&typeof HTMLElement.prototype?.showPopover==='function'){
      try{
        if(stack.getAttribute('popover')!=='manual')stack.setAttribute('popover','manual')
        if(stack.matches?.(':popover-open'))try{stack.hidePopover()}catch{}
        stack.showPopover()
      }catch{}
    }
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
    const node=action('pause',tr('k0656')+suffix,()=>{
      paused=!paused
      change(paused)
      setAction(node,paused?'play':'pause',(paused?tr('k0657'):tr('k0656'))+suffix)
    })
    return node
  }
  function copyButton(label,value,options){
    let timer
    const node=action('copy',label,async()=>{
      if(!await copy(typeof value==='function'?value():value,true))return
      clearTimeout(timer)
      setAction(node,'check',label,{...options,help:tr('k0005')})
      timer=setTimeout(()=>setAction(node,'copy',label,options),1000)
    },options)
    return node
  }
  const check=(label,checked=false)=>{
    const box=e('input',{type:'checkbox',checked})
    return {box,node:e('label',{class:'di-check'},box,e('span',{},label))}
  }
  const request=api.request
  const jump=(id,label=titleOf(id),opts={})=>button(label,()=>open(id,{sessionId:topView()?.sessionId,...opts}))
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
    const title=(tab&&Object.hasOwn(sessionViews,name)&&sessionViews[name])||titleOf(name)||name
    const contents=view.contents=e('div',{class:'di-body','data-view':name},p(tr('k0265')))
    if(typeof MutationObserver==='function'){
      const observer=new MutationObserver(mutations=>{
        if(!mdPortals.size)return
        for(const m of mutations){
          if(m.removedNodes&&m.removedNodes.length){scheduleMarkdownSync();break}
        }
      })
      observer.observe(contents,{childList:true,subtree:true})
      view.mdObserver=observer
    }
    const errorBar=view.errorBar=e('div',{class:'di-error',role:'alert',hidden:true})
    const closeButton=action('close',tr('k0658'),dismiss,{cls:'di-close',help:tr('k0659')})
    const refresh=action('refresh',tr('k0660'),()=>slot?view.remount(view.options):open(name,{...view.options,args:'',approved:false}),{cls:'di-refresh'})
    const toggle=action('panel-left',tr('k0661'),()=>services.layout?.toggleSidebar?.(),{cls:'di-sidebar-toggle'})
    toggle.setAttribute('data-sidebar-opener','')
    const root=view.frame=e(main||slot?'section':side?'aside':'dialog',{
      class:'di-panel '+(tab?'di-conversation':side?slot?'di-dock':'di-drawer':main?'di-page':'di-action'),
      'aria-label':title,'data-icode-view':name,'data-dsh-plugin':'dsh-icode','data-dsh-part':'panel',
      onkeydown:ev=>{
        ev.stopPropagation()
        if((side||tab)&&ev.key==='Escape'&&!ev.isComposing){ev.preventDefault();dismiss()}
      },
    },!slot&&e('header',{},main&&toggle,e('h2',{},side&&icon(name==='btw'?'question':'files-diff'),title),
      !side&&!['editor','rename','forked','clear','copy','chdir','inject','steer','retry'].includes(name)&&refresh,closeButton),
      errorBar,e('div',{class:'di-scroll'},tab&&refresh,contents))
    if(slot){closeSelects(slot);slot.replaceChildren(root)}
    else if(side){
      root.setAttribute('role','dialog')
      root.setAttribute('aria-modal','false')
      document.body.append(root)
      closeButton.focus({preventScroll:true})
    }else if(main){
      if(host){closeSelects(host);host.replaceChildren(root)}
      const layout=services.layout
      if(typeof layout?.selectPanel==='function'&&nativeMainViewReady()){
        try{layout.selectPanel(key)}catch(error){api.panel?.error?.(tr('k0662')+(error?.message||error))}
      }
    }else{
      root.onclick=ev=>{
        if(ev.target!==root)return
        const r=root.getBoundingClientRect()
        if(ev.clientX<r.left||ev.clientX>=r.right||ev.clientY<r.top||ev.clientY>=r.bottom)close()
      }
      if(dialogPages.has(name)){
        root.setAttribute('aria-modal','true')
        closeButton.setAttribute('aria-label',tr('k0077')+title)
        closeButton.title=tr('k0077')+title+' (Esc)'
      }
      if(name==='settings'){
        root.classList.add('di-settings')
        root.setAttribute('data-shortcut-modal','settings')
        closeButton.setAttribute('aria-label',tr('k0663'))
        closeButton.title=tr('k0664')
        view.actions=e('div',{class:'di-setting-actions'})
        closeSelects(root)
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
    closeSelects(view.frame)
    view.mdObserver?.disconnect()
    view.mdObserver=null
    view.abort.abort()
    if(view===overlayView)overlayView=null
    if(view===activeView)activeView=null
    if(view===sessionView)sessionView=null
    if(view.frame?.open)view.frame.close()
    view.frame?.remove()
    closeSelects()
    pruneMarkdownPortals(true)
    changed()
  }
  function close(){
    // Navigation closes transient UI, never the session's selected DSH
    // view. In particular /new and /exit must not write "chat" to it.
    const view=overlayView||activeView
    if(view?.isDirty?.()&&!confirm(tr('k0665')))return false
    const main=view?.main
    dispose(view)
    closeSelects()
    pruneMarkdownPortals()
    if(!main)return
    const layout=services.layout
    let activePanelId=null
    try{
      const info=layout?.panelInfo
      if(typeof info?.getSnapshot==='function')activePanelId=info.getSnapshot()?.activePanelId??null
    }catch(error){api.panel?.error?.(tr('k0666')+(error?.message||error))}
    if(activePanelId===key&&typeof layout?.selectPanel==='function'&&nativeMainViewReady()){
      try{layout.selectPanel(null)}catch(error){api.panel?.error?.(tr('k0667')+(error?.message||error))}
      requestAnimationFrame(()=>{
        if(!activeView)document.querySelector('[data-composer-input]')?.focus({preventScroll:true})
      })
    }
  }
  async function choose(id){
    if(!services.select)throw new Error(tr('k0668'))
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
    if(!text||sessionId!==current())throw new Error(tr('k0669'))
    const binding=services.service('sessions')?.binding(sessionId)
    const input=services.service('conversation')?.input
    if(!binding||!input)throw new Error(tr('k0670'))
    const result=input.requestDraftInitialization(binding,{prompt:text,whenDraftExists:'append'})
    if(result!=='applied')throw new Error(tr('k0671'))
    dismiss()
    document.querySelector('[data-composer-input]')?.focus()
  }
  // The native session header disappears on the empty welcome screen.
  function connectSession(sessionId,navigation){
    if(!navigation?.selectView)return
    const {selectView,hooks}=navigation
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
      if(!trigger)return
      const id=statReport(trigger)
      if(!id)return
      const sessionId=current()
      if(!sessionId||!(api.isIcodeSession?.(sessionId)??api.selected?.()))return
      const anchor=trigger.parentElement.style.anchorName
      if(!anchor)return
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
      if(!dirty||document.hidden||!(api.isIcodeSession?.(view.sessionId)??api.selected?.()))return
      // Leave selection, export format and expanded records intact while reading.
      if(view.contents.querySelector('details[open],.di-session-data,[aria-expanded=true],input:focus,select:focus,.di-select-trigger:focus')||view.edited){
        const button=view.frame.querySelector('.di-refresh')
        button.dataset.stale=''
        button.title=tr('k0672')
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
    if(!Object.hasOwn(pages,name))return error(tr('k0673'))
    let sessionId=options.sessionId||current()||''
    const isGlobal=globalPages.has(name)||!!options.flow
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
        await ensureBound(sessionId)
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
    const nativeMain=main&&typeof services.layout?.selectPanel==='function'
    for(let wait=0;((!isGlobal&&!sessionId)||!services.layout||(nativeMain&&!nativeMainViewReady()))&&live()&&wait<40;wait++){
      await new Promise(resolve=>setTimeout(resolve,50))
      sessionId=options.sessionId||current()||''
    }
    if(!live())return
    if((!isGlobal&&!sessionId)||!services.layout){
      dispose(view)
      error(tr('k0674'))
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
    const show=(...nodes)=>{
      if(!live())return
      closeSelects(view.contents)
      view.contents.replaceChildren(...nodes.flat(Infinity).filter(n=>n!=null&&n!==false))
      closeSelects()
      pruneMarkdownPortals(true)
    }
    const go=(id,more={})=>live()?(id===name&&view.slot?view.remount(more):open(id,{sessionId,...more})):undefined
    const tick=(fn,interval=1100)=>{
      if(!live())return
      let pending=false
      const timer=setInterval(async()=>{
        if(!live()||pending||document.hidden||(view.slot&&!view.slot.getClientRects().length))return
        pending=true
        try{await fn()}catch(err){if(live())error(err,view);clearInterval(timer)}finally{pending=false}
      },interval)
      abort.signal.addEventListener('abort',()=>clearInterval(timer),{once:true})
    }
    try{
      if(sessionId)await ensureBound(sessionId)
      if(!live())return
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
    if(!text)throw new Error(tr('k0675'))
    try{
      const writer=api.panel.writeClipboard||(v=>navigator.clipboard?.writeText?.(v).then(()=>true,()=>false))
      if(await writer(text)){
        if(!quiet)notify(tr('k0005'))
        return true
      }
    }catch{ /* Offer manual copy if the host or browser refused clipboard access. */ }
    await open('copy',{text})
    return false
  }
  async function handle(result){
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
      if(ui.panel==='exit'){close();return}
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
        if(buttons.length)notify(expand?tr('k0676'):tr('k0677'))
        else await open('fold',ui)
        return
      }
      if(ui.panel) await open(ui.panel,ui)
    }catch(err){error(err)}
  }
  async function run(line,sessionId=current(),extra={}){
    const execution=await request('commands/execute',{line,sessionId,...extra})
    return handle(execution.result)
  }
  const print=value=>JSON.stringify(value,null,2)
  const status=(id,text)=>window.dispatchEvent(new CustomEvent('icode:status',{detail:{id,text}}))
  const activity=(id,event)=>{
    api.sidebar?.changed(id,event.kind)
    for(const view of [overlayView,activeView,sessionView]){
      if(view?.sessionId===id)view.onActivity?.(event)
    }
    if(event.toolCount!=null)window.dispatchEvent(new CustomEvent('icode:status',{detail:{id,toolCount:event.toolCount}}))
    if(event.hookCount!=null)window.dispatchEvent(new CustomEvent('icode:status',{detail:{id,hookCount:event.hookCount}}))
    const labels={InvocationToolCallStart:event.tool_name,InvocationToolCallProgress:event.tool_name,
      InvocationRetryAttempt:tr('k0678'),InvocationPaused:tr('k0679'),InvocationCompactionStarted:tr('k0680'),
      InvocationCompactionFinished:tr('k0094'),InvocationToolCallResult:tr('k0094'),InvocationSteered:tr('k0681'),
      ImageAttachmentCompressionStarted:tr('k0682')+event.image_count,ImageAttachmentCompressionFinished:tr('k0094')}
    if(labels[event.kind])status(id,labels[event.kind])
  }
  window.addEventListener('keydown',ev=>{
    if(ev.isComposing)return
    if((activeView?.main||overlayView?.frame?.matches('.di-drawer'))&&ev.key==='Escape'&&!document.querySelector('dialog[open],[role="menu"],[role="listbox"]')){
      ev.preventDefault()
      ev.stopImmediatePropagation()
      close()
      return
    }
    if(!(api.isIcodeSession?.()??api.selected?.()))return
    if(ev.ctrlKey&&!ev.altKey&&!ev.shiftKey&&!ev.metaKey&&ev.code==='KeyG'&&
       !ev.target?.closest?.('.xterm')&&!document.querySelector('dialog[open],[role="dialog"][aria-modal="true"]')){
      ev.preventDefault()
      ev.stopImmediatePropagation()
      services.layout?.toggleSidebar?.()
      return
    }
    const shortcutPages={F1:'sessions',F2:'agents',F6:'diagnostics',F8:'guide',F9:'palette',F10:'settings',F12:'trajectory'}
    if(!ev.altKey&&!ev.ctrlKey&&!ev.metaKey&&!ev.shiftKey&&shortcutPages[ev.code]&&
       !ev.target?.closest?.('.xterm')&&!document.querySelector('dialog[open],[role="dialog"][aria-modal="true"]')){
      ev.preventDefault()
      ev.stopImmediatePropagation()
      void open(shortcutPages[ev.code])
      return
    }
    if(ev.ctrlKey&&!ev.altKey&&!ev.shiftKey&&ev.code==='KeyR'&&ev.target?.closest?.('[data-composer-input]')){
      ev.preventDefault()
      ev.stopImmediatePropagation()
      void open('history')
    }
    if(!ev.shiftKey&&ev.ctrlKey&&ev.altKey&&(ev.code==='Comma'||ev.code==='KeyI')){
      if(overlayView?.name!=='settings'&&document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]'))return
      ev.preventDefault()
      ev.stopImmediatePropagation()
      if(overlayView?.name==='settings')close()
      else void open('settings')
    }
  },true)
  // One explicit language action updates the native iCode backend preference
  // first, then asks the official DSH locale service to switch. DSH owns its
  // own shell and other tabs; this never writes their localization directly.
  async function applyLanguage(id){
    const locale=services.service?.('locale')
    if(!locale||typeof locale.setLocale!=='function')throw new Error(tr('k1742'))
    const native=globalThis.__DSH_ICODE_I18N__.nativeLocale(id)
    const sessionId=current()
    const info=await request('config/settings',{sessionId})
    await request('config/saveSettings',{sessionId,updates:{'ui.locale':native},confirm:true,revision:info.revision})
    globalThis.__DSH_ICODE_I18N__.rememberLocale(id)
    locale.setLocale(id)
    pruneMarkdownPortals(true)
    return {id,native}
  }
  function refresh(){
    const reloadView=view=>{
      if(!view||view.isDirty?.())return
      if(view.slot){void view.remount(view.options);return}
      const scrollTop=view.contents?.querySelector('.di-pref-scroll')?.scrollTop
      void open(view.name,scrollTop!=null?{...view.options,scrollTop}:view.options)
    }
    if(overlayView){
      if(activeView?.frame){
        const heading=activeView.frame.querySelector('header h2')
        const nextTitle=titleOf(activeView.name)
        if(heading&&nextTitle){
          activeView.frame.setAttribute('aria-label',nextTitle)
          heading.textContent=nextTitle
        }
      }
      reloadView(overlayView)
    }else if(activeView){
      reloadView(activeView)
    }
    if(sessionView)reloadView(sessionView)
  }
  api.panel={pages,titles,key,attach,dock,sessionViews,connectSession,observeDetails,linkStats,missingReports,conversation,leftMain,selectionChanged,clearBound,ensureBound,refresh,active:()=>topView()?.name,
    bind:value=>{services=value},service:key=>services.service?.(key),
    current,open,close,choose,chooseFork,handle,run,request,copy,draft,download,notify,error,status,activity,applyLanguage,print,lazyMap,
    setMarkdownPortalSink,markdown,
    e,p,small,row,stack,card,title,pre,more,field,input,area,select,modelOptions,button,primary,danger,check,jump,
    icon,action,copyButton,pauseButton,backTo}
})()
