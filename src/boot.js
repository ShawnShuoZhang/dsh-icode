// Runs before DSH installs its connection service. Only the iCode document
// gets a different transport. Its model, navigation and drafts are independent.
(() => {
  const key = 'dsh-icode.active'
  const view = 'dsh-icode-view'
  // Only the view created by the backend tabs owns iCode shortcuts and UI.
  const isIcode = window.frameElement?.id === view && new URL(location.href).searchParams.get(view) === '1'
  const selected = () => isIcode && !!window.frameElement && !window.frameElement.hidden && !window.frameElement.inert
  let panel
  let switching
  let running = false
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
  const raw = window.localStorage
  const prefix = 'dsh-icode:'
  if (isIcode) {
    document.documentElement.setAttribute('data-di-icode','')
    // DSH's log-export plugin uses direct fetch and a detached download
    // anchor outside its normal RPC transport. Match only those two routes.
    const exportPath = new URL('api/session.export',document.baseURI)
    const markdownPath = new URL('api/session.markdown',document.baseURI)
    const exportUrl = url => {
      const target=new URL('icode/session.export',document.baseURI)
      target.search=url.search
      return target.href
    }
    const fetchNative=window.fetch.bind(window)
    window.fetch=async (input,init)=>{
      if(typeof input==='string'&&input.includes('session.')){
        const url=new URL(input,document.baseURI)
        if(url.origin===location.origin){
          if(url.pathname===exportPath.pathname)return fetchNative(exportUrl(url),init)
          if(url.pathname===markdownPath.pathname){
            const text=await request('session/export',{sessionId:url.searchParams.get('sessionId')})
            return new Response(text,{headers:{'Content-Type':'text/markdown; charset=utf-8'}})
          }
        }
      }
      return fetchNative(input,init)
    }
    const clickNative=HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click=function(){
      if(this.download&&this.origin===location.origin&&this.pathname===exportPath.pathname)
        this.href=exportUrl(this)
      return clickNative.call(this)
    }
    // The native web client indexes its current session under a fixed key.
    // Scope storage in this one browsing context, leaving the outer app alone.
    const storage = {
      getItem: name => raw.getItem(prefix + name),
      setItem: (name, value) => raw.setItem(prefix + name, value),
      removeItem: name => raw.removeItem(prefix + name),
      key: i => Object.keys(raw).filter(k => k.startsWith(prefix))[i]?.slice(prefix.length) ?? null,
      get length() { return Object.keys(raw).filter(k => k.startsWith(prefix)).length },
      clear() { for (const k of Object.keys(raw)) if (k.startsWith(prefix)) raw.removeItem(k) },
    }
    Object.defineProperty(window, 'localStorage', { configurable: true, value: storage })
    window.__DSH_FILE_UPLOAD__ = {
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
    // Only UI preferences, the plugin inventory and native picker are shared.
    // No unknown request is allowed to fall through to the DSH agent.
    const shared = new Set([
      'settings/describe', 'pluginInventory/list', 'web/listProviders',
      'directoryPicker/pick', 'directoryPicker/list', 'directoryPicker/createDirectory',
      'remoteConnection/status',
    ])
    window.__DSH_TRANSPORT__ = {
      streamBaseUrl: new URL('icode/', document.baseURI).href,
      fetch(input, init) {
        const path = String(input).replace(/^api\//, '')
        if(!selected()&&(path==='commands/execute'||path==='session/prompt')){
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
          if(/^\/permission(?:\s|$)/.test((args.request||args).line)){
            return fetch('icode/rpc',init).then(async response=>{
              if(response.ok){
                const {result}=await response.clone().json()
                if(result.ok)void window.dshIcode.panel.handle(result.value.result)
              }
              return response
            })
          }
        }
        if (path==='pluginManager/listBundles'){
          const body=JSON.parse(init.body)
          body.payload.args.sessionId=window.dshIcode.panel?.current()
          return fetch('icode/rpc',{...init,body:JSON.stringify(body)})
        }
        if (path==='settings/mutate') {
          const args=JSON.parse(init.body)?.payload?.args
          if (['ui-theme','locale'].includes(args?.ns)) return fetch(input,init)
        }
        return fetch(shared.has(path) ? input : 'icode/rpc', init)
      },
    }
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
        sessionStorage.setItem(key, 'dsh')
        notice(err.message)
        return
      } finally {
        status.remove()
        if(switching===status)switching=undefined
      }
      panel = document.createElement('iframe')
      panel.title = 'iCode'
      panel.id = 'dsh-icode-view'
      panel.src = './?' + view + '=1'
      panel.addEventListener('load', () => {
        activity(running)
        if(sandbox?.requested&&sandbox.state!=='active')
          panel.contentWindow?.dshIcode?.notice('iCode 文件沙箱未完全生效。请查看 /sandbox。')
      })
      panel.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0;z-index:2147483000;background:Canvas'
      document.body.append(panel)
    }
    sessionStorage.setItem(key, backend)
    const root = document.getElementById('root')
    if (root) root.inert = show
    if (panel) {
      panel.hidden = panel.inert = !show
      panel.contentWindow.dispatchEvent(new Event(show?'icode:show':'icode:hide'))
    }
    if (show) panel.focus()
    else document.querySelector('[data-backend="dsh"]')?.focus()
  }
  window.dshIcode = { isIcode, selected, activate, notice, activity }
  if (isIcode) window.dshIcode.request = request
  if (!isIcode) {
    if (sessionStorage.getItem(key) === 'icode') {
      window.addEventListener('DOMContentLoaded', () => activate('icode'), { once: true })
    }
  }
})()
