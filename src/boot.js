// Runs before DSH installs its connection service. Only the iCode document
// gets a different transport. Its model, navigation and drafts are independent.
(() => {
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
      const message='DSH 私有输出桥 '+name+' 未能在当前文档安全发布（写入被移除或改形）；iCode 连接未启动，DSH 原标签保持可用'
      note(feature,message)
      window.__DSH_ICODE_BOOT_PROBLEM__=message
      return false
    }
    try{ Object.freeze(value); Object.defineProperty(window,name,{value,writable:false,configurable:false,enumerable:true}) }catch{}
    if(!usable()){
      const message='DSH 私有输出桥 '+name+' 锁定失败（其他脚本占用或改形）；iCode 连接未启动，DSH 原标签保持可用'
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
  const storageIsolation={localStorage:'unknown',sessionStorage:'unknown',indexedDB:'unknown',cookies:'unknown',serviceWorker:'unknown'}
  const preferenceMemory = new Map()
  let raw
  let rawSession
  function storageAvailable(source){
    return !!source && typeof source.getItem==='function' && typeof source.setItem==='function' && typeof source.removeItem==='function'
  }
  function storageNote(){
    note('storage','浏览器存储不可用或形状不兼容（缺失/改形/访问被拒绝）；当前标签偏好改用仅本次页面有效的内存存储，不持久化，DSH 原标签不受影响')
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
      const message = 'DSH 客户端 fetch 接口缺失或形状不兼容；iCode 传输未启动，DSH 原标签保持可用'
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
        note('desktop.transport','DSH Desktop 本地传输地址缺失或形状不兼容；iCode 流式连接已停用，DSH 原标签不受影响')
        window.__DSH_ICODE_BOOT_PROBLEM__ = '无法连接 DSH Desktop 本地服务（传输地址缺失或形状变化）；已返回 DSH 原标签。'
        return
      }
      streamBase = host.origin + '/'
      const picker = parent.__DSH_DIRECTORY_PICKER__
      if (typeof picker?.pick === 'function') {
        window.__DSH_DIRECTORY_PICKER__ = { pick:() => selected() ? picker.pick() : Promise.resolve(null) }
      } else {
        note('desktop.directoryPicker','DSH Desktop 目录选择全局缺失或形状不兼容；iCode 的目录选择委托已关闭，请在 DSH 原标签使用目录选择')
      }
      const hostPaths = parent.__DSH_HOST_PATHS__
      if (typeof hostPaths?.pathFor === 'function') {
        window.__DSH_HOST_PATHS__ = { pathFor:file => selected() ? hostPaths.pathFor(file) : '' }
      } else {
        note('desktop.hostPaths','DSH Desktop 宿主路径全局缺失或形状不兼容；iCode 的宿主路径解析已关闭，请在 DSH 原标签使用')
      }
      // Use DSH's own Desktop layout, including the caption sidebar toggle
      // and collapsed New Session button. The native menu lives outside #root.
      const shell = parent.document.documentElement
      const doc = document.documentElement
      const shortcutBridge = parent.dshDesktop
      const hasShortcutBridge = typeof parent.dshIcode?.shortcutConfig==='function' &&
        typeof shortcutBridge?.keyboard?.subscribe==='function' && typeof shortcutBridge?.shortcuts?.subscribe==='function'
      if (shell.dataset.platform && !hasShortcutBridge) {
        note('desktop.shortcuts','DSH Desktop 快捷键父桥缺失或形状不兼容（需要 dshIcode.shortcutConfig 与 dshDesktop.keyboard/shortcuts.subscribe）；iCode 快捷键转发已关闭，原生快捷键与 iCode 菜单仍可用')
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
    // Keep the original fetch reference: the patched window.fetch must never
    // call itself recursively, even if Function.prototype.bind was changed.
    const nativeFetch=window.fetch
    window.fetch=async (input,init)=>{
      if(typeof input==='string'&&input.includes('session.')){
        let url
        try { url=new URL(input,document.baseURI) } catch { return Reflect.apply(nativeFetch,window,[input,init]) }
        if(url.origin===location.origin){
          if(url.pathname===exportPath.pathname){
            const response=await Reflect.apply(nativeFetch,window,[exportUrl(url),init])
            if(!response.ok){
              const message='iCode 导出下载失败（HTTP '+response.status+'）；导出入口仍可用，可复制导出链接或重试'
              note('download.export',message)
              try{notice(message)}catch{}
            }
            return response
          }
          if(url.pathname===markdownPath.pathname){
            let text
            try { text=await request('session/export',{sessionId:url.searchParams.get('sessionId')}) }
            catch(error){
              const message='iCode Markdown 导出失败：'+(error?.message||error)+'；请在 DSH 标签导出或重试'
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
      note('download.anchor','原生 HTMLAnchorElement.click 缺失或形状不兼容；iCode 导出链接改道下载已关闭，请复制导出链接或使用面板')
    }
    if (anchorProto) {
      const override=function(){
        const exportLink=!!this.download&&this.origin===location.origin&&this.pathname===exportPath.pathname
        if(!exportLink) return clickNative ? clickNative.call(this) : undefined
        this.href=exportUrl(this)
        if(!clickNative){
          try{notice('iCode 导出下载无法启动：浏览器原生锚点点击接口不可用，请复制链接重试')}catch{}
          return
        }
        try{return clickNative.call(this)}catch(error){
          const message='iCode 导出下载失败：'+(error?.message||error)+'；导出入口仍可用，可复制导出链接或重试'
          note('download.anchor',message)
          try{notice(message)}catch{}
        }
      }
      try{
        anchorProto.click=override
        if(anchorProto.click!==override){
          Object.defineProperty(anchorProto,'click',{configurable:true,writable:true,value:override})
          if(anchorProto.click!==override) note('download.anchor','无法接管 HTMLAnchorElement.click（属性只读）；iCode 导出下载改道已关闭，DSH 原链接行为未改')
        }
      }catch(error){ note('download.anchor','无法接管 HTMLAnchorElement.click：'+(error?.message||error)+'；iCode 导出下载改道已关闭，DSH 原链接行为未改') }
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
    catch(error){ note('storage','无法隔离当前文档的 localStorage：'+(error?.message||error)+'；DSH 外壳的存储未被改写，iCode 偏好持久化可能不可用') }
    if (Object.getOwnPropertyDescriptor(window,'localStorage')?.value === storage) storageIsolation.localStorage='prefixed'
    // sessionStorage: namespace every iCode public key; only the original
    // preferenceSource above shares dsh-icode.active with the outer shell.
    if(rawSession){
      const memory=new Map()
      function sessionRaw(){ return rawSession }
      function sessionKeys(){
        try{return Object.keys(sessionRaw()).filter(k=>k.startsWith(prefix))}
        catch{ rawSession=null; note('storage.sessionStorage','当前文档 sessionStorage 读取被拒绝；已切换为仅本次页面有效的内存存储，DSH 原标签不受影响'); return [...memory.keys()] }
      }
      const sessionStore={
        getItem:name=>{ const k=prefixedKey(name); try{return sessionRaw()?.getItem(k) ?? null}catch{rawSession=null;note('storage.sessionStorage','当前文档 sessionStorage 读取被拒绝；已切换为内存存储，DSH 原标签不受影响');return memory.has(k)?memory.get(k):null} },
        setItem:(name,value)=>{ const k=prefixedKey(name),v=String(value); memory.set(k,v); try{sessionRaw()?.setItem(k,v)}catch{rawSession=null;note('storage.sessionStorage','当前文档 sessionStorage 写入被拒绝；已切换为内存存储，DSH 原标签不受影响')} },
        removeItem:name=>{ const k=prefixedKey(name); memory.delete(k); try{sessionRaw()?.removeItem(k)}catch{rawSession=null;note('storage.sessionStorage','当前文档 sessionStorage 删除被拒绝；已切换为内存存储，DSH 原标签不受影响')} },
        key:i=>{ const keys=sessionKeys(); return keys[i]?.slice(prefix.length)??null },
        get length(){ return sessionKeys().length },
        clear(){ const keys=sessionKeys(); memory.clear(); try{for(const k of keys)sessionRaw()?.removeItem(k)}catch{rawSession=null;note('storage.sessionStorage','当前文档 sessionStorage 清理被拒绝；已切换为内存存储，DSH 原标签不受影响')} },
      }
      try{ Object.defineProperty(window,'sessionStorage',{configurable:true,value:sessionStore}); if(Object.getOwnPropertyDescriptor(window,'sessionStorage')?.value===sessionStore)storageIsolation.sessionStorage='prefixed' }
      catch(error){ note('storage.sessionStorage','无法隔离当前文档的 sessionStorage：'+(error?.message||error)+'；DSH 外壳的存储未被改写') }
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
    }catch(error){ storageIsolation.indexedDB='unavailable'; note('storage.indexedDB','无法隔离当前文档的 IndexedDB：'+(error?.message||error)+'；依赖 IndexedDB 的能力可能降级，DSH 原标签不受影响') }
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
    }catch(error){ storageIsolation.cookies='unavailable'; note('storage.cookies','无法隔离当前文档的 Cookie：'+(error?.message||error)+'；DSH 原 Cookie 未被改写') }
    // Service Worker registration could share the outer DSH scope. iCode owns
    // none; explicitly disable registration and hide outer registrations in
    // this document, with a readable refusal instead of a fake success.
    try{
      const sw=window.navigator?.serviceWorker
      if(sw&&typeof sw.register==='function'){
        const refuse=async()=>{ throw new DOMException('iCode 标签已禁用 Service Worker 注册；请在 DSH 原标签使用，DSH 原注册不受影响','NotSupportedError') }
        Object.defineProperty(sw,'register',{configurable:true,writable:false,value:refuse})
        try{Object.defineProperty(sw,'getRegistrations',{configurable:true,value:async()=>[]})}catch{}
        try{Object.defineProperty(sw,'getRegistration',{configurable:true,value:async()=>undefined})}catch{}
        storageIsolation.serviceWorker='registration-disabled'
      }else storageIsolation.serviceWorker='not-available'
    }catch(error){ storageIsolation.serviceWorker='unavailable'; note('storage.serviceWorker','无法限制当前文档的 Service Worker：'+(error?.message||error)+'；DSH 原注册未受影响') }
    const uploadBridge = {
      async fetch(input, init) {
        const query = new URL(input,document.baseURI).searchParams
        const blob = init.body instanceof Blob ? init.body : await new Response(init.body).blob()
        if (blob.size > 16*1024*1024) throw new Error('附件超过 16 MiB')
        const data = await new Promise((resolve,reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(reader.result.split(',')[1])
          reader.onerror = () => reject(reader.error)
          reader.readAsDataURL(blob)
        })
        init.signal?.throwIfAborted()
        const args = {sessionId:query.get('sessionId'), name:query.get('name'), mediaType:query.get('mediaType'), data}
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
    if (!contractValid) note('transport.contract', 'DSH iframe 传输允许清单缺失或形状不兼容；所有外壳 RPC 已在 iCode 标签显式停用，DSH 原标签不受影响')
    // DSH-native shell features that the iCode backend does not emulate:
    // classify them by method/prefix and fail readably in this document instead
    // of sending them to the iCode worker. `shared` methods above still go to
    // the real Host API; iCode's own settings/usage/model RPCs use `config/*`,
    // `icode/*` and the dedicated worker methods, never these DSH shell paths.
    const dshOnlyFeature = path => path.startsWith('pluginManager/') ? '插件管理'
      : path.startsWith('settings/') ? 'DSH 设置'
      : path.startsWith('remoteConnection/') ? '远程连接'
      : path.startsWith('connectors/') || path.startsWith('mcpManager/') ? '连接器/自定义服务器'
      : path.startsWith('account/') ? '账号'
      : path.startsWith('connectorAccounts/') ? '连接器账号'
      : path.startsWith('cuaAccess/') ? 'CUA 与电脑操作'
      : path.startsWith('deviceHub/') ? '设备中心'
      : path.startsWith('schedule/') ? '计划任务'
      : path.startsWith('automation/') ? '自动化任务' : '此 DSH 功能'
    const deniedNotices = new Set()
    const denyUnlisted = (path, rpcId) => {
      const feature = dshOnlyFeature(path)
      const message = `请在 DSH 标签使用${feature}（iCode 标签未提供 ${path}；DSH 原标签不受影响）`
      window.dshIcode.reportCapability?.('transport.denied', path + ' 未在 iCode 标签中实现；' + message)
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
              error:{code:'gateway/internal',message:'请先切换到 iCode。',details:{}}}})
          }
          if(path==='session/prompt')return window.dshIcode.sendPrompt(init)
          if(path==='commands/execute'){
            // DSH's permission selector calls live.command directly, which
            // skips the composer's command/executed event. The caller owns
            // the confirmation, so never broadcast it to other browsers.
            const args=JSON.parse(init.body).payload.args
            if(/^\/permission(?:\s|$)/.test((args.request||args).line) && workerAllowed.has(path)){
              return fetch('icode/rpc',init).then(async response=>{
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
          return fetch('icode/rpc',{...init,body:JSON.stringify(body)})
        }
        if (path==='settings/mutate') {
          let body
          try { body=JSON.parse(init.body) } catch { return new Response(null,{status:400}) }
          const args=body?.payload?.args
          if (nativeConditional.get(path)?.has(args?.ns)) return fetch(input,init)
          return denyUnlisted(path, body?.rpcId || '')
        }
        if (shared.has(path)) return fetch(input, init)
        if (workerAllowed.has(path)) return fetch('icode/rpc', init)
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
    if((method==='commands/execute'||method==='session/prompt')&&!selected())throw new Error('请先切换到 iCode。')
    // iCode can spend 60 s inspecting a workflow before resolving its
    // profiles. Be explicit when the UI stops waiting for a long operation.
    const long=/^(?:workflow\/(?:preview|validate|start|rollback)|manage\/(?:run|plugin)|config\/(?:discoverModels|checkConnection)|icode\/migration)$/.test(method)
    const response = await fetch('icode/rpc', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({type:'client-request',rpcId:crypto.randomUUID(),method,payload:{args}}),
      // iCode's buddy reply already observes the selected model's timeout.
      signal:method==='icode/buddy'&&args.args==='pet'?undefined:AbortSignal.timeout(long ? 120000 : 45000),
    }).catch(err=>{
      if(err.name==='TimeoutError')throw new Error('等待 iCode 响应超时。操作可能仍在执行，请刷新状态后再试。')
      throw err
    })
    if (!response.ok) throw new Error('iCode 连接失败，请在 DSH 本机窗口重试。')
    const {result} = await response.json()
    if (!result?.ok) throw new Error(result?.error?.message || 'iCode 后端不可用')
    return result.value
  }

  function notice(message, loading=false) {
    const box = document.createElement('div')
    box.className = 'di-notice'
    box.setAttribute('role', loading ? 'status' : 'alert')
    box.textContent = message
    if (!loading) {
      const close = document.createElement('button')
      close.textContent = '关闭'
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
      const status = switching = notice('正在连接 iCode…', true)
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
      panel.title = 'iCode 后端视图'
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
          notice(problem || (desktop ? 'iCode 界面加载失败。请确认 DSH Desktop 已启用插件，然后重试。'
            : 'DSH 外壳未能在隔离文档中启动；iCode 视图已关闭，请重试或继续使用 DSH 原标签。'))
          return
        }
        if (desktop) panel.contentWindow.dispatchEvent(new Event(panel.hidden?'icode:hide':'icode:show'))
        activity(running)
        if(sandbox?.requested&&sandbox.state!=='active')
          panel.contentWindow?.dshIcode?.notice('iCode 文件沙箱未完全生效。请查看 /sandbox。')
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
      window.dshIcode.reportCapability?.('shortcuts.registry','DSH 快捷键内部注册表不可用/被冻结；Desktop 快捷键转发已关闭，原生快捷键与 iCode 菜单仍可用')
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
