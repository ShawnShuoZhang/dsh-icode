// Runs before DSH installs its connection service. Only the iCode document
// gets a different transport. Its model, navigation and drafts are independent.
(() => {
  const tr=globalThis.__DSH_ICODE_I18N__.t
  const key = 'dsh-icode.active'
  const view = 'dsh-icode-view'
  const desktop = location.protocol === 'dsh-app:' && location.hostname === 'app'
  // Only the view created by the backend tabs owns iCode shortcuts and UI.
  const isIcode = window.frameElement?.id === view && new URL(location.href).searchParams.get(view) === '1'
  const selected = () => isIcode && !!window.frameElement && !window.frameElement.hidden && !window.frameElement.inert
  let panel
  let switching
  let running = false
  const integration=[]
  function note(feature,message){
    if(!integration.some(item=>item.feature===feature&&item.message===message)){
      integration.push({feature,message})
      console.warn('[dsh-icode] '+feature+': '+message)
    }
  }
  // A capability that arrives later (for example a slot declared after this
  // plugin's apply) retracts its earlier degradation diagnostic.
  function resolveCapability(feature){
    for(let i=integration.length-1;i>=0;i--) if(integration[i].feature===feature) integration.splice(i,1)
  }
  // Output bridges are written by this document for DSH's inner client. Verify
  // the write actually landed as the expected callable shape, repair a
  // replaceable interceptor once, then freeze the published contract so later
  // removal/reshape cannot break DSH's shell silently.
  function publishOutput(name,value,feature){
    try{ window[name]=value }catch{}
    try{
      if(window[name]!==value||typeof window[name]?.fetch!=='function')
        Object.defineProperty(window,name,{configurable:true,writable:true,enumerable:true,value})
    }catch{}
    const usable=()=>window[name]===value&&typeof window[name]?.fetch==='function'
    if(!usable()){
      const message=tr('k0022')+name+tr('k0023')
      note(feature,message)
      window.__DSH_ICODE_BOOT_PROBLEM__=message
      return false
    }
    try{ Object.freeze(value); Object.defineProperty(window,name,{value,writable:false,configurable:false,enumerable:true}) }catch{}
    if(!usable()){
      const message=tr('k0022')+name+tr('k0024')
      note(feature,message)
      window.__DSH_ICODE_BOOT_PROBLEM__=message
      return false
    }
    return true
  }
  // A key event already queued for the previous document must not reach
  // either its DSH shortcut service or the iCode-specific handlers.
  window.addEventListener('keydown',event=>{
    if(isIcode?!selected():panel&&!panel.hidden){
      event.preventDefault()
      event.stopImmediatePropagation()
    }
  },true)
  // Share just a busy indicator, never cross-post chat IDs or contents.
  function activity(busy) {
    running = busy
    const other = isIcode ? parent : panel?.contentWindow
    other?.document.documentElement?.toggleAttribute('data-di-other-running',busy)
  }
  const prefix = 'dsh-icode:'
  // The backend receives the active DSH locale on every iCode worker request.
  // Native iCode messages are localized by the backend (t50); this plugin only
  // transports the explicit locale and never rewrites returned native text.
  const backendLocale=()=>globalThis.__DSH_ICODE_I18N__?.native||'en'
  const localeArgs=args=>{
    if(!args||typeof args!=='object'||Array.isArray(args))return args
    return args.locale===undefined?{...args,locale:backendLocale()}:args
  }
  const localeInit=init=>{
    try{
      const body=JSON.parse(init.body)
      if(body?.payload&&body.payload.args&&typeof body.payload.args==='object')
        body.payload.args=localeArgs(body.payload.args)
      return {...init,body:JSON.stringify(body)}
    }catch{return init}
  }
  const storageIsolation={localStorage:'unknown',sessionStorage:'unknown',indexedDB:'unknown',cookies:'unknown',serviceWorker:'unknown'}
  const preferenceMemory = new Map()
  let raw
  let rawSession
  function storageAvailable(source){
    return !!source && typeof source.getItem==='function' && typeof source.setItem==='function' && typeof source.removeItem==='function'
  }
  function storageNote(){
    note('storage',tr('k0025'))
  }
  try {
    const candidate = window.localStorage
    if (storageAvailable(candidate)) raw = candidate
    else storageNote()
  } catch { storageNote() }
  try {
    const candidate = window.sessionStorage
    if (storageAvailable(candidate)) rawSession = candidate
    else storageNote()
  } catch { storageNote() }
  let preferenceSource
  // Web preference intentionally shares only `dsh-icode.active` with the outer
  // shell through the ORIGINAL sessionStorage object; the iframe-public
  // sessionStorage below is namespaced for every other key.
  preferenceSource = desktop ? raw : rawSession
  if (preferenceSource !== null && !storageAvailable(preferenceSource)) { preferenceSource = null; storageNote() }
  const preference = {
    getItem(name) {
      if (preferenceSource) { try { return preferenceSource.getItem(name) } catch { preferenceSource = null; storageNote() } }
      return preferenceMemory.has(name) ? preferenceMemory.get(name) : null
    },
    setItem(name, value) {
      const text = String(value)
      preferenceMemory.set(name, text)
      if (preferenceSource) { try { preferenceSource.setItem(name, text) } catch { preferenceSource = null; storageNote() } }
    },
  }
  if (isIcode) {
    document.documentElement.setAttribute('data-di-icode','')
    // Without the native fetch primitive the RPC/stream bridge cannot start.
    // Fail before touching DSH's bundle: the outer iCode switcher observes the
    // readable boot problem, removes this document and returns to DSH.
    if (typeof window.fetch !== 'function') {
      const message = tr('k0026')
      note('transport.fetch', message)
      window.__DSH_ICODE_BOOT_PROBLEM__ = message
      return
    }
    // Electron forwards relative HTTP requests. Only streams use the
    // per-launch loopback origin published by the top-level Desktop client.
    // Leave the rest of Desktop's preload (including boot) in that window.
    let streamBase = document.baseURI
    if (desktop) {
      const transport = parent.__DSH_TRANSPORT__
      let host
      try { host = new URL(transport?.streamBaseUrl) } catch { host = null }
      if (!transport?.ownsHost || !host || !/^https?:$/.test(host.protocol) ||
          host.hostname !== '127.0.0.1' || !host.port || host.username || host.password){
        note('desktop.transport',tr('k0027'))
        window.__DSH_ICODE_BOOT_PROBLEM__ = tr('k0028')
        return
      }
      streamBase = host.origin + '/'
      const picker = parent.__DSH_DIRECTORY_PICKER__
      if (typeof picker?.pick === 'function') {
        window.__DSH_DIRECTORY_PICKER__ = { pick:() => selected() ? picker.pick() : Promise.resolve(null) }
      } else {
        note('desktop.directoryPicker',tr('k0029'))
      }
      const hostPaths = parent.__DSH_HOST_PATHS__
      if (typeof hostPaths?.pathFor === 'function') {
        window.__DSH_HOST_PATHS__ = { pathFor:file => selected() ? hostPaths.pathFor(file) : '' }
      } else {
        note('desktop.hostPaths',tr('k0030'))
      }
      // Use DSH's own Desktop layout, including the caption sidebar toggle
      // and collapsed New Session button. The native menu lives outside #root.
      const shell = parent.document.documentElement
      const doc = document.documentElement
      const shortcutBridge = parent.dshDesktop
      const hasShortcutBridge = typeof parent.dshIcode?.shortcutConfig==='function' &&
        typeof shortcutBridge?.keyboard?.subscribe==='function' && typeof shortcutBridge?.shortcuts?.subscribe==='function'
      if (shell.dataset.platform && !hasShortcutBridge) {
        note('desktop.shortcuts',tr('k0031'))
      }
      if (shell.dataset.platform && hasShortcutBridge) {
        doc.dataset.platform = shell.dataset.platform
        const {keyboard,shortcuts} = shortcutBridge
        function subscribe(source,listener) {
          const off=source.subscribe(listener)
          const cleanup=()=>{
            window.removeEventListener('pagehide',cleanup)
            off()
          }
          window.addEventListener('pagehide',cleanup,{once:true})
          return cleanup
        }
        // Electron consumes configured shortcuts before Chromium dispatches
        // keydown. Give the iCode editor and panels first refusal just like
        // the Web client. For example Ctrl+O edits a draft with composer focus
        // and opens a folder elsewhere. Unclaimed chords stay native.
        function localKey(input) {
          const {code,control,alt,shift,meta}=input
          if (input.secondCode || !code || shift || !document.activeElement) return false
          const local = control && !alt && /^Key[BGJORT]$/.test(code) ||
            (control || meta) && code==='Comma' || control && alt && code==='KeyI' ||
            !control && !alt && !meta && /^F\d+$/.test(code) ||
            (control || meta) && document.activeElement.closest('.di-panel,.di-main-host')
          if (!local || document.activeElement.closest('.xterm')) return false
          const key=code==='Comma' ? ',' : code.startsWith('Key') ? code.slice(3).toLowerCase() : code
          return !document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{
            key,code,ctrlKey:control,altKey:alt,shiftKey:shift,metaKey:meta,bubbles:true,cancelable:true,
          }))
        }
        window.dshDesktop = {
          protocolVersion:1,
          shortcuts:{
            // Keep the outer client as the sole owner of Desktop's command
            // definitions. This document reads the same accepted preferences.
            get:async()=>parent.dshIcode.shortcutConfig(),
            subscribe:listener=>subscribe(shortcuts,listener),
          },
          keyboard:{
            subscribe:listener=>subscribe(keyboard,input=>{
              if (!selected() || input.repeat) return
              if (input.kind === 'menu') {
                if (input.commandId==='settings.open' && localKey({control:true,code:'Comma'})) return
                listener(input)
              } else if (input.kind === 'iframe' && input.frameName === window.name && !localKey(input))
                listener({...input,kind:'keyboard'})
            }),
            closeWindow:revision=>selected() && keyboard.closeWindow(revision),
          },
        }
      }
      // The inner view boots before the outer Desktop shell may have applied
      // its theme/titlebar CSS variables; mirror both presence and the current
      // computed height again on show/RAF/resize so the notice offset never
      // silently falls back to 0px while the native caption exists.
      const syncTitlebar = () => {
        const present = shell.hasAttribute('data-windows-titlebar')
        doc.toggleAttribute('data-windows-titlebar', present)
        const height = present ? getComputedStyle(shell).getPropertyValue('--dsh-windows-titlebar-height').trim() : ''
        if (height) doc.style.setProperty('--dsh-windows-titlebar-height', height)
        else doc.style.removeProperty('--dsh-windows-titlebar-height')
      }
      syncTitlebar()
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => { if (selected()) syncTitlebar() })
      const originalCaptionStart = shell.style.getPropertyValue('--di-caption-start')
      const outerCollapsed = () => !!parent.document.querySelector('#root [data-sidebar-collapsed="true"]') ||
        !!parent.document.querySelector('[data-sidebar-collapsed="true"]')
      const syncCaption = () => {
        doc.toggleAttribute('data-fullscreen',shell.hasAttribute('data-fullscreen'))
        if (selected()) {
          const collapsed = !!doc.querySelector('[data-sidebar-collapsed="true"]')
          shell.style.setProperty('--di-caption-start', collapsed ? '84px' : '48px')
          // DSH Desktop's own caption menu host reads this attribute from the
          // outer root (`--dsh-windows-menu-start: 84px`). Mirror the iCode
          // shell's collapsed sidebar so the native menu clears New Session.
          shell.toggleAttribute('data-windows-sidebar-collapsed', collapsed)
        } else {
          // Returning to DSH restores the outer root's own sidebar state.
          if (originalCaptionStart) shell.style.setProperty('--di-caption-start', originalCaptionStart)
          else shell.style.removeProperty('--di-caption-start')
          shell.toggleAttribute('data-windows-sidebar-collapsed', outerCollapsed())
        }
      }
      const caption = new MutationObserver(syncCaption)
      caption.observe(shell,{attributeFilter:['data-fullscreen']})
      caption.observe(doc,{subtree:true,attributeFilter:['data-sidebar-collapsed']})
      window.addEventListener('icode:show',() => { syncTitlebar(); syncCaption() })
      window.addEventListener('icode:hide',syncCaption)
      window.addEventListener('resize',syncTitlebar)
      window.addEventListener('pagehide',()=>caption.disconnect(),{once:true})
      syncCaption()
    }
    // DSH's log-export plugin uses direct fetch and a detached download
    // anchor outside its normal RPC transport. Match only those two routes.
    const exportPath = new URL('api/session.export',document.baseURI)
    const markdownPath = new URL('api/session.markdown',document.baseURI)
    const exportUrl = url => {
      const target=new URL('icode/session.export',document.baseURI)
      target.search=url.search
      return target.href
    }
    // dsh-better-sidebar (installed in the real Desktop profile) builds its
    // file tree from the DSH host session cwd. In the iCode document that
    // session is unrelated to the native iCode workspace, so its right panel
    // would show the Desktop profile directory. Serve its read-only file API
    // from the current iCode session roots and existing workspaceFiles RPC,
    // and reject writes/uploads instead of sending them to the wrong root.
    const sidebarApiPath=url=>url.pathname.startsWith('/sidebar/api/')||url.pathname==='/sidebar/write'||url.pathname==='/sidebar/upload'
    const sidebarSession=()=>{
      try{return window.dshIcode?.panel?.current?.()||JSON.parse(localStorage.getItem('dsh.sessions.current')||'{}').sessionId||''}catch{return ''}
    }
    const sidebarJoin=(root,raw)=>{
      const value=String(raw??'').replaceAll('\\','/')
      if(/^[A-Za-z]:\//.test(value)||value.startsWith('//')||value.startsWith('/'))return value.replaceAll('/','\\')
      return String(root).replace(/[\\/]+$/,'')+'\\'+value.replace(/^\/+/,'').replaceAll('/','\\')
    }
    const sidebarError=message=>Response.json({ok:false,error:{code:'icode-sidebar',message}},{status:400})
    const sidebarLevel=async(root,raw,sessionId)=>{
      const path=sidebarJoin(root,raw)
      try{
        const listed=await request('workspaceFiles/list',{workspaceFileScopeId:sessionId,location:{path}})
        const entries=(listed.entries||[]).map(entry=>{
          const name=String(entry.name)
          const isDir=entry.type==='directory'||entry.isDirectory===true
          return {name,path:sidebarJoin(path,name),isDir,hidden:name.startsWith('.'),isSymlink:false,broken:false}
        })
        return {path,entries,truncated:!!listed.truncated}
      }catch(error){return {path,entries:[],truncated:false,error:String(error?.message||error)}}
    }
    const sidebarApi=async(url,init)=>{
      if(url.pathname==='/sidebar/write'||url.pathname==='/sidebar/upload')
        return Response.json({ok:false,error:{code:'icode-sidebar-readonly',message:tr('k1743')}},{status:403})
      const method=url.pathname.slice('/sidebar/api/'.length)
      let payload={}
      try{payload=JSON.parse(String(init?.body||'{}'))||{}}catch{}
      const sessionId=sidebarSession()
      if(!sessionId)return sidebarError(tr('k1743'))
      try{
        if(method==='session.cwd'){
          const roots=await request('session/roots',{sessionId})
          const cwd=roots[0]
          if(!cwd)return sidebarError(tr('k1743'))
          const parts=String(cwd).split(/[\\/]+/).filter(Boolean)
          return Response.json({ok:true,value:{sessionId:payload.sessionId||sessionId,cwd,root:parts[parts.length-1]||cwd,
            parent:parts.length>1?String(cwd).replace(/[\\/]+[^\\/]+$/,''):null}})
        }
        const roots=await request('session/roots',{sessionId})
        const root=roots[0]
        if(!root)return sidebarError(tr('k1743'))
        if(method==='fs.tree')return Response.json({ok:true,value:await sidebarLevel(root,payload.path,sessionId)})
        if(method==='fs.trees'){
          const paths=Array.isArray(payload.paths)?payload.paths.slice(0,64):[]
          return Response.json({ok:true,value:{levels:await Promise.all(paths.map(raw=>sidebarLevel(root,raw,sessionId)))}})
        }
        if(method==='fs.search'){
          const query=String(payload.query||'')
          const searched=await request('workspaceFiles/search',{workspaceFileScopeId:sessionId,location:{path:sidebarJoin(root,'')},
            request:{query,includeHidden:query.startsWith('.'),respectGitignore:false,excludedPaths:[]}})
          const dirs=[],matches=[]
          for(const item of searched.matches||[]){
            const path=typeof item==='string'?item:(item.path||'')
            if(!path)continue
            if(item&&(item.type==='directory'||item.kind==='directory'))dirs.push(path)
            else matches.push(path)
          }
          return Response.json({ok:true,value:{matches,dirs,truncated:!!searched.truncated}})
        }
        if(method==='fs.read'){
          const target=sidebarJoin(root,payload.path)
          const read=await request('workspaceFiles/read',{workspaceFileScopeId:sessionId,location:{path:target},range:{}})
          if(read.kind==='text'||read.kind==='binary'||read.kind==='too-large')return Response.json({ok:true,value:read})
          const content=String(read.text??read.content??'')
          return Response.json({ok:true,value:{kind:'text',content,size:Number.isFinite(read.size)?read.size:content.length,mtimeMs:read.mtimeMs}})
        }
        return sidebarError(tr('k1743'))
      }catch(error){return sidebarError(String(error?.message||error))}
    }
    // Keep the original fetch reference: the patched window.fetch must never
    // call itself recursively, even if Function.prototype.bind was changed.
    const nativeFetch=window.fetch
    window.fetch=async (input,init)=>{
      if(isIcode&&typeof input==='string'){
        let sidebarUrl
        try{sidebarUrl=new URL(input,document.baseURI)}catch{}
        if(sidebarUrl&&sidebarUrl.origin===location.origin&&sidebarApiPath(sidebarUrl)){
          const handled=await sidebarApi(sidebarUrl,init)
          if(handled)return handled
        }
      }
      if(typeof input==='string'&&input.includes('session.')){
        let url
        try { url=new URL(input,document.baseURI) } catch { return Reflect.apply(nativeFetch,window,[input,init]) }
        if(url.origin===location.origin){
          if(url.pathname===exportPath.pathname){
            const response=await Reflect.apply(nativeFetch,window,[exportUrl(url),init])
            if(!response.ok){
              const message=tr('k0032')+response.status+tr('k0033')
              note('download.export',message)
              try{notice(message)}catch{}
            }
            return response
          }
          if(url.pathname===markdownPath.pathname){
            let text
            try { text=await request('session/export',{sessionId:url.searchParams.get('sessionId')}) }
            catch(error){
              const message=tr('k0034')+(error?.message||error)+tr('k0035')
              note('download.markdown',message)
              try{notice(message)}catch{}
              throw error
            }
            return new Response(text,{headers:{'Content-Type':'text/markdown; charset=utf-8'}})
          }
        }
      }
      return Reflect.apply(nativeFetch,window,[input,init])
    }
    // DSH's log export clicks a detached anchor. Only that export route is
    // redirected; if the native click primitive is absent/changed/fails, keep
    // the failure readable and visible instead of throwing from the click.
    const anchorProto=window.HTMLAnchorElement?.prototype
    const clickNative=typeof anchorProto?.click==='function' ? anchorProto.click : null
    if (!anchorProto || !clickNative) {
      note('download.anchor',tr('k0036'))
    }
    if (anchorProto) {
      const override=function(){
        const exportLink=!!this.download&&this.origin===location.origin&&this.pathname===exportPath.pathname
        if(!exportLink) return clickNative ? clickNative.call(this) : undefined
        this.href=exportUrl(this)
        if(!clickNative){
          try{notice(tr('k0037'))}catch{}
          return
        }
        try{return clickNative.call(this)}catch(error){
          const message=tr('k0038')+(error?.message||error)+tr('k0039')
          note('download.anchor',message)
          try{notice(message)}catch{}
        }
      }
      try{
        anchorProto.click=override
        if(anchorProto.click!==override){
          Object.defineProperty(anchorProto,'click',{configurable:true,writable:true,value:override})
          if(anchorProto.click!==override) note('download.anchor',tr('k0040'))
        }
      }catch(error){ note('download.anchor',tr('k0041')+(error?.message||error)+tr('k0042')) }
    }
    // The native web client indexes its current session under fixed keys.
    // Scope storage in this one browsing context, leaving the outer app alone;
    // if the browser rejects storage or its shape changed, mirror operations to
    // this document's memory so DSH's inner client still has a usable Storage.
    const storageMemory = new Map()
    const prefixedKey = name => prefix + String(name)
    function backingKeys(){
      if(raw){
        try{return Object.keys(raw).filter(k=>k.startsWith(prefix))}
        catch{ raw=null; storageNote() }
      }
      return [...storageMemory.keys()]
    }
    const storage = {
      getItem: name => { const k=prefixedKey(name); if(raw){try{return raw.getItem(k)}catch{raw=null;storageNote()}} return storageMemory.has(k)?storageMemory.get(k):null },
      setItem: (name, value) => { const k=prefixedKey(name),v=String(value); storageMemory.set(k,v); if(raw){try{raw.setItem(k,v)}catch{raw=null;storageNote()}} },
      removeItem: name => { const k=prefixedKey(name); storageMemory.delete(k); if(raw){try{raw.removeItem(k)}catch{raw=null;storageNote()}} },
      key: i => { const keys=backingKeys(); return keys[i]?.slice(prefix.length) ?? null },
      get length() { return backingKeys().length },
      clear() { const keys=backingKeys(); storageMemory.clear(); if(raw){try{for(const k of keys) raw.removeItem(k)}catch{raw=null;storageNote()}} },
    }
    try{ Object.defineProperty(window, 'localStorage', { configurable: true, value: storage }) }
    catch(error){ note('storage',tr('k0043')+(error?.message||error)+tr('k0044')) }
    if (Object.getOwnPropertyDescriptor(window,'localStorage')?.value === storage) storageIsolation.localStorage='prefixed'
    // sessionStorage: namespace every iCode public key; only the original
    // preferenceSource above shares dsh-icode.active with the outer shell.
    if(rawSession){
      const memory=new Map()
      function sessionRaw(){ return rawSession }
      function sessionKeys(){
        try{return Object.keys(sessionRaw()).filter(k=>k.startsWith(prefix))}
        catch{ rawSession=null; note('storage.sessionStorage',tr('k0045')); return [...memory.keys()] }
      }
      const sessionStore={
        getItem:name=>{ const k=prefixedKey(name); try{return sessionRaw()?.getItem(k) ?? null}catch{rawSession=null;note('storage.sessionStorage',tr('k0046'));return memory.has(k)?memory.get(k):null} },
        setItem:(name,value)=>{ const k=prefixedKey(name),v=String(value); memory.set(k,v); try{sessionRaw()?.setItem(k,v)}catch{rawSession=null;note('storage.sessionStorage',tr('k0047'))} },
        removeItem:name=>{ const k=prefixedKey(name); memory.delete(k); try{sessionRaw()?.removeItem(k)}catch{rawSession=null;note('storage.sessionStorage',tr('k0048'))} },
        key:i=>{ const keys=sessionKeys(); return keys[i]?.slice(prefix.length)??null },
        get length(){ return sessionKeys().length },
        clear(){ const keys=sessionKeys(); memory.clear(); try{for(const k of keys)sessionRaw()?.removeItem(k)}catch{rawSession=null;note('storage.sessionStorage',tr('k0049'))} },
      }
      try{ Object.defineProperty(window,'sessionStorage',{configurable:true,value:sessionStore}); if(Object.getOwnPropertyDescriptor(window,'sessionStorage')?.value===sessionStore)storageIsolation.sessionStorage='prefixed' }
      catch(error){ note('storage.sessionStorage',tr('k0050')+(error?.message||error)+tr('k0051')) }
    }
    // IndexedDB: namespace database names so outer DSH databases never collide
    // with the iCode shell's inner client. Proxy preserves IDBFactory identity.
    try{
      const idb=window.indexedDB
      if(idb&&typeof idb.open==='function'){
        const scopedIdb=new Proxy(idb,{get(target,prop){
          if(prop==='open')return (name,...rest)=>target.open(prefix+String(name),...rest)
          if(prop==='deleteDatabase')return name=>target.deleteDatabase(prefix+String(name))
          if(prop==='databases')return typeof target.databases==='function'?async()=>((await target.databases()).filter(d=>String(d.name).startsWith(prefix)).map(d=>({...d,name:String(d.name).slice(prefix.length)}))):undefined
          const value=Reflect.get(target,prop,target)
          return typeof value==='function'?value.bind(target):value
        }})
        Object.defineProperty(window,'indexedDB',{configurable:true,value:scopedIdb})
        if(Object.getOwnPropertyDescriptor(window,'indexedDB')?.value===scopedIdb)storageIsolation.indexedDB='prefixed'
      }else storageIsolation.indexedDB='not-available'
    }catch(error){ storageIsolation.indexedDB='unavailable'; note('storage.indexedDB',tr('k0052')+(error?.message||error)+tr('k0053')) }
    // Cookies: hide outer DSH cookies and prefix iCode-set cookie names. The
    // network cookie jar itself is a browser boundary (functional isolation,
    // not a security boundary), same as the localStorage namespace.
    try{
      const descriptor=window.Document?.prototype?Object.getOwnPropertyDescriptor(window.Document.prototype,'cookie'):null
      if(descriptor?.get&&descriptor?.set){
        Object.defineProperty(document,'cookie',{configurable:true,enumerable:true,
          get(){ const rawCookie=descriptor.get.call(document)||''; return rawCookie.split(/;\s*/).filter(Boolean).map(part=>{const eq=part.indexOf('='); if(eq<0)return null; const name=part.slice(0,eq); if(!name.startsWith(prefix))return null; return name.slice(prefix.length)+part.slice(eq)}).filter(Boolean).join('; ') },
          set(value){ const text=String(value),semi=text.indexOf(';'),pair=semi<0?text:text.slice(0,semi),tail=semi<0?'':text.slice(semi),eq=pair.indexOf('='); if(eq<=0)return; const name=pair.slice(0,eq).trim(); if(!name)return; descriptor.set.call(document,prefix+name+pair.slice(eq)+tail) },
        })
        storageIsolation.cookies='prefixed'
      }else storageIsolation.cookies='not-available'
    }catch(error){ storageIsolation.cookies='unavailable'; note('storage.cookies',tr('k0054')+(error?.message||error)+tr('k0055')) }
    // Service Worker registration could share the outer DSH scope. iCode owns
    // none; explicitly disable registration and hide outer registrations in
    // this document, with a readable refusal instead of a fake success.
    try{
      const sw=window.navigator?.serviceWorker
      if(sw&&typeof sw.register==='function'){
        const refuse=async()=>{ throw new DOMException(tr('k0056'),'NotSupportedError') }
        Object.defineProperty(sw,'register',{configurable:true,writable:false,value:refuse})
        try{Object.defineProperty(sw,'getRegistrations',{configurable:true,value:async()=>[]})}catch{}
        try{Object.defineProperty(sw,'getRegistration',{configurable:true,value:async()=>undefined})}catch{}
        storageIsolation.serviceWorker='registration-disabled'
      }else storageIsolation.serviceWorker='not-available'
    }catch(error){ storageIsolation.serviceWorker='unavailable'; note('storage.serviceWorker',tr('k0057')+(error?.message||error)+tr('k0058')) }
    const uploadBridge = {
      async fetch(input, init) {
        const query = new URL(input,document.baseURI).searchParams
        const blob = init.body instanceof Blob ? init.body : await new Response(init.body).blob()
        if (blob.size > 16*1024*1024) throw new Error(tr('k0059'))
        const data = await new Promise((resolve,reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(reader.result.split(',')[1])
          reader.onerror = () => reject(reader.error)
          reader.readAsDataURL(blob)
        })
        init.signal?.throwIfAborted()
        const args = {sessionId:query.get('sessionId'), name:query.get('name'), mediaType:query.get('mediaType'), data, locale:backendLocale()}
        const response = await fetch('icode/rpc', {
          method:'POST', headers:{'Content-Type':'application/json'}, signal:init.signal,
          body:JSON.stringify({type:'client-request',rpcId:crypto.randomUUID(), method:'session/upload',payload:{args}}),
        })
        if (!response.ok) return response
        return Response.json((await response.json()).result)
      },
    }
    if (!publishOutput('__DSH_FILE_UPLOAD__', uploadBridge, 'upload.bridge')) return
    // Explicit versioned allowlist (src/transport-contract.js, DSH 0.4.0-rc.2).
    // There is no default worker fallback: unlisted/new/renamed shell RPCs are
    // denied in this document with a consumable invocation-unavailable error.
    const transportContract = globalThis.__DSH_ICODE_TRANSPORT_CONTRACT__
    const contractValid = transportContract?.schema === 'dsh-icode.transport-contract/1' &&
      Array.isArray(transportContract.nativeShared) && Array.isArray(transportContract.workerRpc) && Array.isArray(transportContract.nativeConditional)
    const shared = new Set(contractValid ? transportContract.nativeShared : [])
    const workerAllowed = new Set(contractValid ? transportContract.workerRpc : [])
    const nativeConditional = new Map(contractValid ? transportContract.nativeConditional
      .filter(rule => rule && typeof rule.path === 'string' && Array.isArray(rule.namespaces))
      .map(rule => [rule.path, new Set(rule.namespaces)]) : [])
    if (!contractValid) note('transport.contract', tr('k0060'))
    // DSH-native shell features that the iCode backend does not emulate:
    // classify them by method/prefix and fail readably in this document instead
    // of sending them to the iCode worker. `shared` methods above still go to
    // the real Host API; iCode's own settings/usage/model RPCs use `config/*`,
    // `icode/*` and the dedicated worker methods, never these DSH shell paths.
    const dshOnlyFeature = path => path.startsWith('pluginManager/') ? tr('k0061')
      : path.startsWith('settings/') ? tr('k0062')
      : path.startsWith('remoteConnection/') ? tr('k0063')
      : path.startsWith('connectors/') || path.startsWith('mcpManager/') ? tr('k0064')
      : path.startsWith('account/') ? tr('k0065')
      : path.startsWith('connectorAccounts/') ? tr('k0066')
      : path.startsWith('cuaAccess/') ? tr('k0067')
      : path.startsWith('deviceHub/') ? tr('k0068')
      : path.startsWith('schedule/') ? tr('k0069')
      : path.startsWith('automation/') ? tr('k0070') : tr('k0071')
    const deniedNotices = new Set()
    const denyUnlisted = (path, rpcId) => {
      const feature = dshOnlyFeature(path)
      const message = tr('t0001',{p0:(feature),p1:(path)})
      window.dshIcode.reportCapability?.('transport.denied', path + tr('k0072') + message)
      // Settings/remote/plugin-manager views often replace the gateway error
      // with their own generic retry copy. Surface the same truthful guidance
      // once per affected category in iCode's visible notice strip. Never shown
      // for background CUA/device/schedule probes at startup.
      if (/^(?:pluginManager\/|settings\/|remoteConnection\/)/.test(path) && !deniedNotices.has(feature)) {
        deniedNotices.add(feature)
        try { window.dshIcode.notice?.(message) } catch {}
      }
      return Response.json({type:'server-response',rpcId,result:{ok:false,
        error:{code:'gateway/invocation-unavailable',message,details:{endpoint:path}}}})
    }
    const transportBridge = {
      streamBaseUrl: new URL('icode/', streamBase).href,
      fetch(input, init) {
        const path = String(input).replace(/^api\//, '')
        // W2-R-02: each special route is gated by its own allowlist entry, not
        // by an OR that would let one listed path activate the other.
        if((path==='session/prompt' && workerAllowed.has(path)) || (path==='commands/execute' && workerAllowed.has(path))){
          if(!selected()){
            const {rpcId}=JSON.parse(init.body)
            return Response.json({type:'server-response',rpcId,result:{ok:false,
              error:{code:'gateway/internal',message:tr('k0073'),details:{}}}})
          }
          if(path==='session/prompt')return window.dshIcode.sendPrompt(localeInit(init))
          if(path==='commands/execute'){
            // DSH's permission selector calls live.command directly, which
            // skips the composer's command/executed event. The caller owns
            // the confirmation, so never broadcast it to other browsers.
            const args=JSON.parse(init.body).payload.args
            if(/^\/permission(?:\s|$)/.test((args.request||args).line) && workerAllowed.has(path)){
              return fetch('icode/rpc',localeInit(init)).then(async response=>{
                if(response.ok){
                  const {result}=await response.clone().json()
                  if(result.ok)void window.dshIcode.panel.handle(result.value.result)
                }
                return response
              })
            }
          }
        }
        if (path==='pluginManager/listBundles' && workerAllowed.has(path)){
          const body=JSON.parse(init.body)
          body.payload.args.sessionId=window.dshIcode.panel?.current()
          return fetch('icode/rpc',localeInit({...init,body:JSON.stringify(body)}))
        }
        if (path==='settings/mutate') {
          let body
          try { body=JSON.parse(init.body) } catch { return new Response(null,{status:400}) }
          const args=body?.payload?.args
          if (nativeConditional.get(path)?.has(args?.ns)) return fetch(input,init)
          return denyUnlisted(path, body?.rpcId || '')
        }
        if (shared.has(path)) return fetch(input, init)
        if (workerAllowed.has(path)) return fetch('icode/rpc', localeInit(init))
        let rpcId=''
        try { rpcId=JSON.parse(init.body).rpcId || '' } catch { rpcId='' }
        return denyUnlisted(path,rpcId)
      },
    }
    if (!publishOutput('__DSH_TRANSPORT__', transportBridge, 'transport.bridge')) return
  }

  // A terminal iCode instance may have registered a workspace or saved a
  // chat while this document was hidden. Keep its UI and in-flight run alive.
  async function request(method, args={}) {
    if((method==='commands/execute'||method==='session/prompt')&&!selected())throw new Error(tr('k0073'))
    // iCode can spend 60 s inspecting a workflow before resolving its
    // profiles. Be explicit when the UI stops waiting for a long operation.
    const long=/^(?:workflow\/(?:preview|validate|start|rollback)|manage\/(?:run|plugin)|config\/(?:discoverModels|checkConnection)|icode\/migration)$/.test(method)
    const response = await fetch('icode/rpc', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({type:'client-request',rpcId:crypto.randomUUID(),method,payload:{args:localeArgs(args)}}),
      // iCode's buddy reply already observes the selected model's timeout.
      signal:method==='icode/buddy'&&args.args==='pet'?undefined:AbortSignal.timeout(long ? 120000 : 45000),
    }).catch(err=>{
      if(err.name==='TimeoutError')throw new Error(tr('k0074'))
      throw err
    })
    if (!response.ok) throw new Error(tr('k0075'))
    const {result} = await response.json()
    if (!result?.ok) throw new Error(result?.error?.message || tr('k0076'))
    return result.value
  }

  function notice(message, loading=false) {
    const box = document.createElement('div')
    box.className = 'di-notice'
    box.setAttribute('role', loading ? 'status' : 'alert')
    box.textContent = message
    if (!loading) {
      const close = document.createElement('button')
      close.textContent = tr('k0077')
      close.onclick = () => box.remove()
      box.append(close)
    }
    document.body.append(box)
    return box
  }

  async function activate(backend) {
    if (isIcode) {
      // Both documents share an origin. Release the DSH editor before this
      // click returns so an immediate paste cannot land in iCode's draft.
      if (backend === 'dsh') return parent.dshIcode.activate('dsh')
      return
    }
    const show = backend === 'icode'
    if(!show&&switching){
      switching.remove()
      switching=undefined
    }
    if (panel && show && panel.hidden) {
      request('backend/refresh').catch(err => panel.contentWindow?.dshIcode?.notice(err.message))
    }
    if (!panel && show) {
      if (switching) return
      const status = switching = notice(tr('k0078'), true)
      let sandbox
      try {
        // Fail back to the working DSH document when iCode isn't installed.
        sandbox = (await request('backend/info', {refresh:true})).sandbox
        if(switching!==status)return
      } catch (err) {
        if(switching!==status)return
        preference.setItem(key, 'dsh')
        notice(err.message)
        return
      } finally {
        status.remove()
        if(switching===status)switching=undefined
      }
      panel = document.createElement('iframe')
      panel.title = tr('k0079')
      panel.id = 'dsh-icode-view'
      if (desktop && window.dshIcode.shortcutConfig) {
        panel.name = 'dsh-icode-' + crypto.randomUUID()
        panel.setAttribute('data-sidebar-browser-frame','')
      }
      panel.src = (desktop ? './dsh-icode-view?' : './?') + view + '=1'
      panel.addEventListener('load', () => {
        const child=panel?.contentDocument?.defaultView
        if (!child?.dshIcode?.isIcode) {
          const problem=child?.__DSH_ICODE_BOOT_PROBLEM__
          panel?.remove()
          panel = undefined
          activate('dsh')
          notice(problem || (desktop ? tr('k0080')
            : tr('k0081')))
          return
        }
        if (desktop) panel.contentWindow.dispatchEvent(new Event(panel.hidden?'icode:hide':'icode:show'))
        activity(running)
        if(sandbox?.requested&&sandbox.state!=='active')
          panel.contentWindow?.dshIcode?.notice(tr('k0082'))
      })
      document.body.append(panel)
    }
    preference.setItem(key, backend)
    const root = document.getElementById('root')
    if (root) root.inert = show
    if (desktop) document.documentElement.toggleAttribute('data-di-desktop-active',show)
    if (panel) {
      panel.hidden = panel.inert = !show
      panel.contentWindow.dispatchEvent(new Event(show?'icode:show':'icode:hide'))
    }
    if (show) panel.focus()
    else document.querySelector('[data-backend="dsh"]')?.focus()
  }
  window.dshIcode = { isIcode, selected, activate, notice, activity, reportCapability:note, clearCapability:resolveCapability, integration:()=>integration.slice(), storageIsolation }
  if (desktop && !isIcode) window.dshIcode.bindShortcuts = shortcuts => {
    // DSH forwards embedded-frame chords to the outer registry as well as
    // the focused frame. Only the visible client should resolve the action.
    const registry = shortcuts.registry
    if (typeof registry?.dispatch !== 'function' || typeof registry.invoke !== 'function' ||
        !Object.isExtensible(registry) || !shortcuts.config?.getSnapshot){
      window.dshIcode.reportCapability?.('shortcuts.registry',tr('k0083'))
      return
    }
    const {dispatch,invoke} = registry
    const active = () => panel && !panel.hidden
    const routeKeys = function(...args) {
      if (active()) return {status:'pass'}
      return dispatch.apply(this,args)
    }
    const routeMenu = function(...args) {
      if (!active()) return invoke.apply(this,args)
    }
    registry.dispatch = routeKeys
    registry.invoke = routeMenu
    window.dshIcode.shortcutConfig = () => shortcuts.config.getSnapshot()
    return () => {
      if (registry.dispatch === routeKeys) registry.dispatch = dispatch
      if (registry.invoke === routeMenu) registry.invoke = invoke
      delete window.dshIcode.shortcutConfig
    }
  }
  if (isIcode) window.dshIcode.request = request
  if (!isIcode && preference.getItem(key) === 'icode') {
    // Desktop injects asynchronously and may already have fired DOMContentLoaded.
    // Restore only once the shell has mounted its shortcut and layout services.
    if (desktop) window.dshIcode.restore = () => {
      delete window.dshIcode.restore
      if (preference.getItem(key) === 'icode') activate('icode')
    }
    else window.addEventListener('DOMContentLoaded', () => activate('icode'), { once: true })
  }
})()
