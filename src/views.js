(() => {
  const api=window.dshIcode
  if(!api?.isIcode)return
  const {pages,titles,service,close,choose,copy,download,notify,error,e,p,small,row,stack,card,title,pre,
    more,field,input,area,select,button,icon,action,copyButton,primary,danger,check,jump}=api.panel
  const fmt=n=>(n??0).toLocaleString()
  const bytes=n=>n>=1048576?(n/1048576).toFixed(1)+' MiB':n>=1024?(n/1024).toFixed(1)+' KiB':fmt(n)+' B'
  const when=t=>new Date(t).toLocaleString()
  const empty=text=>e('div',{class:'di-empty'},text)
  const warn=text=>e('div',{class:'di-warn'},text)
  const code=text=>e('code',{},text)
  const name=text=>e('b',{},text)
  const filler=()=>e('span',{class:'di-fill'})
  const choice=(label,detail,run,addon=icon('chevron-right'))=>button([e('div',{},name(label),small(detail)),addon],run,'di-choice')
  const tiles=items=>e('div',{class:'di-tile-grid'},items)
  const stat=(key,n)=>card(small(key),e('div',{class:'di-stat'},n))
  function form(label,node,fn){
    const submit=primary(label,fn)
    node.addEventListener('keydown',ev=>{
      if(!ev.isComposing&&ev.key==='Enter'&&(node.tagName!=='TEXTAREA'||ev.ctrlKey||ev.metaKey)){
        ev.preventDefault()
        submit.click()
      }
    })
    return row(node,submit)
  }
  function table(labels,records){
    return e('div',{class:'di-tables'},e('table',{},
      e('thead',{},e('tr',{},labels.map(v=>e('th',{},v)))),
      e('tbody',{},records.map(items=>e('tr',{},items.map(v=>e('td',{},v)))))))
  }
  const pick=target=>action('folder-open','浏览…',async()=>{
    const path=await service('uiWorkspace').pickDirectory()
    if(path){
      target.value=path
      target.dispatchEvent(new Event('input',{bubbles:true}))
    }
  })
  function recentDirectories(target){
    const box=stack()
    const toggle=more('常用和最近的目录',box)
    toggle.ontoggle=async()=>{
      if(!toggle.open)return
      box.replaceChildren(small('正在读取 iCode 目录…'))
      try{
        const {favorites,recent,limit}=await api.request('workspace/recentDirectories')
        if(!toggle.isConnected)return
        const render=([label,path])=>choice(label,path,()=>{
          target.value=path
          target.dispatchEvent(new Event('input',{bubbles:true}))
          toggle.open=false
          target.focus()
        },'填入')
        box.replaceChildren(...favorites.map(render),small(limit?'最近使用':'最近目录已关闭'),
          ...recent.map(render),...(limit&&!recent.length?[small('还没有最近使用的目录。')]:[]))
      }catch(err){box.replaceChildren(small(err.message))}
    }
    return toggle
  }
  Object.assign(api.panel,{empty,warn,code,name,filler,choice,tiles,stat,form,table,pick,recentDirectories,fmt,when})

  pages.sessions=async({sessionId,show,call,go,refresh,signal,tick})=>{
    // The reply text can be visible before iCode has saved the turn and
    // released its tools. Listen before the initial snapshot to cover that gap.
    const changes=new Set(),hits=new WeakMap()
    window.addEventListener('icode:status',({detail})=>{
      if(detail.text===''||detail.text==='运行中')changes.add(detail.id)
    },{signal})
    const chats=await call('icode/chats')
    const filter=input('搜索标题、目录或会话 ID，按回车查全文')
    const scope=select([['include','全部会话'],['exclude','未归档'],['only','已归档']],'include',()=>reset())
    const list=stack(),status=row()
    const byId=new Map(chats.map(c=>[c.id,c]))
    const fields={title:'标题',prompt:'提问',response:'回答','tool-call':'工具调用','tool-result':'工具结果'}
    let search
    const snippet=hit=>{
      const span=hit.highlights[0],text=hit.snippet
      return p(small(fields[hit.field]),span?[text.slice(0,span.start),e('mark',{},text.slice(span.start,span.end)),
        text.slice(span.end)]:text)
    }
    const entry=(c,hit)=>{
      const label=c.id===sessionId?(c.running?'当前 · 运行中':'当前'):c.running?'运行中':'打开'
      const item=card(
        choice(c.title||'新会话',c.cwd,()=>choose(c.id),c.running?code(label):e('span',{},label)),
        hit?snippet(hit):null,
        small(when(c.updated),' · ',c.agent,' · ',c.archived?'已归档 · ':'',c.nativeId||'尚未保存'),
        row(small(fmt(c.turns)+' 轮'),small(bytes(c.bytes)),small(c.model||'未选模型')),
        row(action('info','会话信息',()=>go('rename',{sessionId:c.id,afterSave:refresh})),
          action('branch','分叉',()=>api.panel.run('/fork',c.id)),
          action(c.archived?'unarchive':'archive',c.archived?'取消归档':'归档',async()=>{
            await call('workspace/'+(c.archived?'unarchiveSession':'archiveSession'),{sessionId:c.id})
            await refresh()
          }),
          action('trash','删除',()=>go('clear',{sessionId:c.id,remove:true,subject:c.title}),{cls:'di-remove'}),
          filler(),
          c.attached&&!c.running?action('terminal','交还终端',async()=>{
            await call('session/release',{sessionId:c.id})
            await refresh()
            notify('已释放会话，可在 iCode 终端继续。重新发送消息时会重新接入。')
          },{showLabel:true,help:'保留历史并释放 iCode 会话锁，重新连接时恢复手动审批'}):
          c.nativeId&&!c.running?action('terminal','会话交接',()=>go('access',{sessionId:c.id}),{showLabel:true}):null))
      item.dataset.icodeSession=c.id
      if(hit)hits.set(item,hit)
      return item
    }
    tick(async()=>{
      if(!changes.size)return
      const ids=new Set([...changes].filter(id=>byId.has(id)))
      changes.clear()
      if(!ids.size)return
      const latest=await call('icode/chats')
      if(signal.aborted)return
      for(const c of latest)if(ids.has(c.id))Object.assign(byId.get(c.id),c)
      // Preserve the active search, snippets and row order.
      for(const node of Array.from(list.children)){
        const id=node.dataset.icodeSession
        if(ids.has(id))node.replaceWith(entry(byId.get(id),hits.get(node)))
      }
    },650)
    function reset(){
      search?.abort()
      const found=chats.filter(c=>(scope.value==='include'||(scope.value==='only')===c.archived)&&
        [c.title,c.id,c.nativeId,c.cwd].some(x=>x?.toLowerCase().includes(filter.value.trim().toLowerCase())))
      status.replaceChildren(small('标题、目录和 ID 匹配 '+found.length+' 个会话'))
      list.replaceChildren(...found.map(c=>entry(c)),...(!found.length?[empty('没有匹配的会话')]:[]))
    }
    async function lookup(seen=[]){
      const query=filter.value.trim()
      if(!query)return reset()
      search?.abort()
      search=new AbortController()
      const cancel=AbortSignal.any([signal,search.signal])
      if(!seen.length)list.replaceChildren()
      status.replaceChildren(small('正在查找正文和工具记录…'),button('停止搜索',reset))
      const options={query,archived:scope.value,seen:[...seen],expanded:!!seen.length,continuation:!!seen.length}
      try{
        for await(const frame of service('sessions').searchStream(options,cancel)){
          if(cancel.aborted)return
          if(frame.type==='matches'){
            for(const hit of frame.items){
              const c=byId.get(hit.sessionId)
              seen.push(hit.sessionId)
              if(c)list.append(entry(c,hit))
            }
          }else{
            status.replaceChildren(small('全文匹配 '+list.childElementCount+' 个会话'+(frame.complete?'':'，部分历史无法读取')))
            if(frame.hasMore)status.append(button('加载更多',()=>lookup(seen)))
            if(!list.childElementCount)list.append(empty('正文和工具记录中没有匹配内容'))
          }
        }
      }catch(err){if(!cancel.aborted){reset();throw err}}
    }
    filter.oninput=reset
    reset()
    show(row(scope,jump('workflow','工作流历史'),jump('migrate')),
      form('全文搜索',filter,()=>lookup()),status,list)
  }
  pages.access=async({sessionId,session,show,unsent,refresh,tick,live})=>{
    let prior='',working=false
    const load=async()=>{
      if(working)return
      const s=await session('access')
      if(working||!live()||prior===JSON.stringify(s))return
      prior=JSON.stringify(s)
      const connect=async transfer=>{
        if(transfer&&!confirm('请求关闭另一端空闲的 iCode 终端实例，将这条会话交给当前 Web 窗口？请先确认另一端没有未保存的草稿。'))return
        working=true
        try{
          if(transfer)await session('requestRelease',{confirm:true,offer:s.offer})
          await session('connect',{confirm:true,id:s.id})
          if(!live())return
          await choose(sessionId)
          notify(unsent?'交接完成。请核对草稿后重新发送。':'已连接到 iCode 会话。')
        }finally{working=false}
      }
      show(title(s.title||'iCode 会话'),small(s.cwd),code(s.id||'未保存'),
        unsent?warn('本次消息未发送。完成交接后，请核对输入框中的草稿和附件。'):null,
        s.state==='here'?p('当前 Web 服务正在使用这条会话。'):
        s.state==='free'?p('会话已空闲，可以在当前窗口继续。'):
        s.state==='offered'?warn('另一端 iCode 终端已空闲并支持交接。请求交接将关闭该终端实例。'):
        s.state==='busy'?p('另一个 iCode 客户端正在写入此会话。请在另一端完成工作后退出或释放，页面会自动更新。'):
        p('此会话还没有已保存的原生记录。'),
        row(s.state==='here'?button('交还终端',async()=>{
          await session('release')
          await refresh()
          notify('已释放会话，可在 iCode 终端继续。')
        }):null,s.state==='offered'?danger('请求终端交接',()=>connect(true)):
          s.state==='free'?primary('连接到 Web',()=>connect(false)):
          s.state==='here'?primary('回到聊天',()=>choose(sessionId)):null,
          action('refresh','重新检查',refresh),button('关闭',close)))
    }
    await load()
    tick(load,1900)
  }
  const identityCard=(info,session)=>info.id?card(
    row(title('原生会话 ID'),filler(),copyButton('复制 ID',info.id)),code(info.id),
    info.path?stack(row(small('存档目录'),filler(),
      copyButton('复制路径',info.path),
      info.canOpen&&action('folder-open','打开存档目录',()=>session('openFolder',{id:info.id,confirm:true}))),
    small(info.path)):small('会话尚未写入磁盘。'),
    info.resume&&row(code(info.resume),filler(),copyButton('复制恢复命令',info.resume))):small('首次保存后可查看原生会话 ID 和存档。')
  pages.forked=async({sessionId,session,show,pick,previous})=>{
    const info=await session('identity')
    const terminal=action('terminal','在新终端打开',async()=>{
      await session('openTerminal',{id:info.id,confirm:true})
      pick(previous)
      notify('分支已交给新终端。')
    },{showLabel:true})
    terminal.disabled=!info.terminal
    if(!info.terminal)terminal.title='当前环境无法打开新终端，请复制恢复命令。'
    show(title(info.title||'新分支'),small(info.turns+' 轮 · '+bytes(info.bytes)),
      identityCard(info,session),row(button('留在原会话',()=>pick(previous)),terminal,
        filler(),primary('切换到分支',()=>pick(sessionId))))
  }
  pages.rename=async({session,show,afterSave})=>{
    const info=await session('identity')
    const text=input('会话标题',info.custom||'')
    text.placeholder=info.automatic||'留空使用自动标题'
    text.maxLength=140
    const save=async value=>{
      await session('rename',{title:value})
      close()
      if(afterSave)await afterSave()
      notify(value.trim()?'已更新会话标题':'已恢复自动标题')
    }
    show(form('保存标题',text,()=>save(text.value)),row(small('自动标题 · '+(info.automatic||'首次发送后生成')),filler(),
      info.custom&&button('恢复自动标题',()=>save(''))),identityCard(info,session))
    text.focus()
  }
  pages.clear=async({session,sessionId,show,remove,subject,go})=>{
    const {values}=await session('projections')
    const action=remove?'删除会话':'清除并新建'
    show(title(subject||values.title||'新会话'),
      warn('将永久删除这条 iCode 会话、历史和快照。工作目录中的文件会保留。'),
      row(danger(action,async()=>{
        const replace=!remove||sessionId===api.panel.current()
        const result=await session(replace?'clear':'delete',{confirm:true})
        if(!replace)await go('sessions',{sessionId:api.panel.current()})
        else await choose(result.sessionId)
      }),button('取消',close)))
  }
  pages.copy=async({show,session,text})=>{
    const result=area('复制内容',text||(await session('copy',{args:'all'})).text,13)
    result.readOnly=true
    const role=select([['all','全部'],['agent','助手'],['user','用户']])
    const count=input('条数','all')
    show(row(role,count,button('提取',async()=>{
      result.value=(await session('copy',{args:role.value+' '+(count.value||'all')})).text
    })),result,row(primary('复制到剪贴板',()=>copy(result.value)),button('全选',()=>result.select())))
  }
  pages.chdir=async({args,show,session})=>{
    const path=input('新的工作目录',args||(await session('monitor')).cwd)
    show(p('保留对话，切换工作目录。会话会离开当前命名工作区。'),row(path,pick(path)),
      recentDirectories(path),
      primary('确认切换目录',async()=>{const result=await session('chdir',{cwd:path.value,confirm:true})
        await choose(result.sessionId);notify('已切换至 '+result.cwd)}))
  }
  pages.workspace=async({args,call,session,show,go,expanded})=>{
    const {workspaces,current}=await call('workspace/catalog')
    const [op,...tail]=args.trim().split(/\s+/)
    const value=tail.join(' ')
    const active=workspaces.find(w=>w.workspaceId===current)
    const selected=workspaces.find(w=>[w.title,w.workspaceId].includes(value))||active
    const fresh=input('新工作区名称',op==='new'?value:'')
    const path=input('选择已有目录')
    const create=card(title('添加工作区'),row(fresh,path,pick(path)),recentDirectories(path),primary('创建工作区', async()=>{
      const result=await call('workspace/create',{path:path.value,title:fresh.value})
      await service('uiWorkspace').openWorkspace(result.workspace.workspaceId)
      close()
    }))
    const rows=workspaces.map(w=>{
      const workspaceId=w.workspaceId
      const edit=(command,extra={})=>call('workspace/'+command,{workspaceId,...extra})
      const reload=()=>go('workspace',{expanded:w.path})
      const here=current===workspaceId, target=selected===w
      const local=input('工作区名称',here&&op==='rename'&&value?value:w.title)
      const extra=input('附加目录或文件路径',here&&op==='add-folder'?value:'')
      const folders=w.resources.slice(1).map(folder=>row(e('span',{class:'di-fill'},folder.path),action('close','移除',async()=>{
        if(window.confirm('从工作区移除此引用？磁盘文件会保留。')){
          await edit('removeFolder',{path:folder.path});await reload()
        }
      })))
      const details=more('编辑工作区及附加目录',
        stack(row(local,button('保存名称',async()=>{await edit('rename',{title:local.value});await reload()})),
        folders,row(extra,pick(extra),button('添加引用',async()=>{await edit('addFolder',{path:extra.value});await reload()})),
        recentDirectories(extra),
        w.native&&row(danger('移除工作区',async()=>{
          if(window.confirm('移除工作区“'+w.title+'”的注册？本机目录和聊天记录会保留。')){
            await edit('delete');await reload()
          }
        }))))
      details.open=w.path===expanded||target&&['rename','add-folder','remove-folder','delete','switch'].includes(op)
      return card(row(name(w.title),here&&code('当前'),!w.native&&small('按目录分组'),filler(),
        button('打开',async()=>{await service('uiWorkspace').openWorkspace(workspaceId);close()}),
        !here&&w.native&&button('迁移当前聊天',async()=>{
          if(window.confirm('将当前会话的工作目录切换至 '+w.path+'？')){
            const out=await session('chdir',{workspaceId,confirm:true});await choose(out.sessionId)
          }
        })),p(w.path),details)
    })
    show(row(jump('chdir'),small('移除工作区会保留本机文件和历史。')),create,rows)
  }
  pages.approval=async({args,session,show,call,refresh})=>{
    const [state,defaults]=await Promise.all([session('monitor'),call('icode/defaultApproval')])
    const modes=[['manual','手动审批','需要授权的工具会逐次询问。'],['auto','自动审核','iCode 先自动评估工具请求，必要时再交给你。'],
      ['bypass','跳过审批','工具可以直接运行，可能修改文件或执行命令。仅用于你信任的会话。']]
    show(p('设置只应用到当前 iCode 会话，不改变 DSH 的权限。'),
      state.gitWrites?warn('iCode 允许工作区内 Git 仓库的普通文件写入。即使手动审批，此类写入也可能直接执行。'):
        p('已关闭 Git 仓库普通文件写入的自动放行。其余工具遵循原生策略和已有授权。'),
      row(jump('settings','Git 写入设置',{filter:'approval.allow_git_writes'}),
        jump('requests'),jump('grants'),jump('sandbox')),modes.map(([value,label,desc])=>
      choice(label,desc,async()=>{
        if(value!=='manual'&&!window.confirm('启用“'+label+'”？\n'+desc))return
        await session('approval',{mode:value})
        close();notify('iCode · '+label)
      },state.mode===value?'当前':args===value?'确认选择':'选择')),
      card(title('新会话默认审批'),p('当前 Web 新会话使用 '+defaults.newChat+'，本机 iCode 配置为 '+defaults.configured+'。交还终端、恢复历史时使用手动审批。'),
        row(jump('settings','修改 iCode 默认模式',{filter:'approval.default_mode'}),
          defaults.configured!=='manual'?button(defaults.newChat==='manual'?'新会话采用 iCode 默认模式':'新会话恢复手动审批',async()=>{
            const mode=defaults.newChat==='manual'?defaults.configured:'manual'
            if(!confirm('让以后新建的 iCode Web 会话使用 '+mode+' 模式？\n'+modes.find(m=>m[0]===mode)[2]))return
            await call('icode/defaultApproval',{mode,confirm:true})
            await refresh()
          }):null)))
  }
  pages.tools=async({session,show,refresh})=>{
    const data=await session('tools')
    const all=check('自动共享 DSH 列表中的工具，包括后续新增工具',data.all)
    const query=input('查找工具名称或描述')
    const list=stack()
    const entries=data.items.map(item=>{
      const main=check('主会话',item.main)
      const child=check('子 Agent',item.children)
      const sync=()=>{
        if(!main.box.checked)child.box.checked=false
        child.box.disabled=!main.box.checked
      }
      main.box.onchange=()=>{all.box.checked=false;sync()}
      sync()
      const node=card(row(code(item.name),filler(),main.node,child.node),
        item.name!=='dsh_'+item.key?small('DSH · '+item.key):null,p(item.description))
      list.append(node)
      return {item,main,child,node,sync}
    })
    const toggle=on=>entries.forEach(({main,sync})=>{main.box.checked=on;sync()})
    all.box.onchange=()=>{if(all.box.checked)toggle(true)}
    query.oninput=()=>{
      for(const {item,node} of entries)
        node.hidden=![item.name,item.key,item.description].join(' ').toLowerCase().includes(query.value.toLowerCase())
    }
    const selected=k=>entries.filter(v=>v[k].box.checked).map(v=>v.item.key)
    const save=async()=>{
      const main=selected('main'),children=selected('child')
      if(children.length&&!window.confirm('将 '+children.length+' 个 DSH 工具也提供给当前会话中的子 Agent？包括只读用途的子 Agent。工具审批跟随 iCode 策略。'))return
      await session('tools',{save:true,confirm:true,main,children,all:all.box.checked})
      await refresh()
      notify('已更新 DSH 工具，下一轮生效。')
    }
    show(row(name('DSH · '+data.items.length+' 个工具'),filler(),
      button('关闭共享',()=>{toggle(false);all.box.checked=false}),primary('保存范围',save)),
      all.node,small('主会话选择保存在本机。子 Agent 默认关闭，交还终端或重启后需要重新开启。工作流每次运行单独确认。'),
      data.bridge?.summary?small((data.bridge.problem?'⚠ ':'')+data.bridge.summary):null,
      data.bridge?small('生效来源 · '+(data.bridge.source||'dsh-icode config.tools')+' · 模式 '+data.bridge.mode+' · enabled '+String(data.bridge.enabled)):null,
      data.bridge?small('生效 allow · '+(Array.isArray(data.bridge.allow)?(data.bridge.allow.length?data.bridge.allow.join(', '):'（空列表，不授权任何工具）'):'未配置（默认关闭，不授权任何工具）')+' · deny · '+(data.bridge.deny?.length?data.bridge.deny.join(', '):'（空）')):null,
      data.bridge&&!data.bridge.allow&&data.bridge.mode==='explicit-allow'?small('注意 · 空 allow 列表仍为显式模式，但不会授权任何工具；要启用工具请列出明确名称。'):null,
      data.bridge?.approval?.agentless?warn(data.bridge.approval.message):null,
      data.items.length?query:empty('当前没有已授权的 DSH 工具：默认关闭，不能在此面板自助开启。请由管理员在 dsh-icode 的 tools.yml / DSH 配置补丁中设置 tools.allow 显式列出工具名，然后刷新或重启；DSH 原标签不受影响。'),list)
  }
  pages.rollback=async({args,session,show,go,sessionId,messageId})=>{
    const target=args.match(/^to\s+(\d+)$/i), count=args.match(/^\d+$/)
    if(args&&!target&&!count)throw new Error('用法 /rollback、/rollback 轮数 或 /rollback to 目标轮次')
    const plan=await session('rollbackPlan',messageId?{messageId}:target?{target:Number(target[1])}:count?{count:Number(args)}:{})
    if(!plan.targets.length)return show(empty('当前还没有可回滚的聊天轮次。'))
    const options=plan.targets.map(t=>[t.value,'保留 '+t.value+' 轮 · 从「'+(t.prompt||'第 '+(t.value+1)+' 轮').slice(0,66)+'」开始撤销'])
    const picker=select(options,plan.target,()=>go('rollback',{args:'to '+picker.value}))
    const canCopy=new Set(plan.copies)
    const modes=[['none','只回退对话']]
    if(plan.files.length)modes.push(['restore','恢复所选文件'])
    if(!plan.blocked&&(canCopy.size||plan.recovery.length))modes.push(['save','另存文件副本'])
    const mode=select(modes,'none')
    mode.setAttribute('aria-label','文件处理')
    const labels={create:'创建',delete:'删除',modify:'修改',rename:'重命名'}
    const reasons={backup_limit:'备份超限',backup_removed:'备份缺失',unverified_content:'磁盘内容有变化',
      move_poisoned:'移动来源无法恢复',foreign:'其他会话变更',contested:'多个会话均已修改',
      peer_modified_since:'其他会话后来修改过',unrestorable:'没有可用的内容备份'}
    function preview(file){
      if(file.omitted)return small('无法预览文本 · '+file.omitted)
      if(!file.patch)return small('无文本差异')
      const patch=pre('','di-inverse')
      for(const line of file.patch.split('\n')){
        const cls=line.startsWith('@@')?'di-hunk':line.startsWith('-')?'di-minus':line.startsWith('+')?'di-plus':''
        patch.append(e('span',{class:cls},line+'\n'))
      }
      return stack(patch,file.truncated&&small('差异过长，预览已截断。'))
    }
    const files=plan.files.map((file,i)=>{
      const {path,label,operation}=file
      const {node,box}=check(label,true)
      const diff=more('比较版本')
      diff.ontoggle=()=>{if(diff.open&&diff.childElementCount===1)diff.append(preview(file))}
      diff.open=i===0
      return {path,box,node:card(row(node,filler(),code(labels[operation]||operation)),small(path),diff)}
    })
    const note=small()
    const update=()=>{
      for(const f of files){
        const eligible=mode.value!=='save'||canCopy.has(f.path)
        f.box.disabled=mode.value==='none'||!eligible
        f.box.checked=!f.box.disabled
      }
      note.textContent={none:'文件保持不变。下方可查看 iCode 记录的变更后版本与回滚目标的差异。',
        restore:'红色为移除的行，绿色为恢复的行。勾选的文件会在工作区直接恢复。',
        save:'只把可用的旧版本另存到 iCode 恢复目录。工作区文件保持不变。'}[mode.value]
    }
    mode.onchange=update
    update()
    const rollback=async()=>{
      const paths=files.filter(f=>f.box.checked&&!f.box.disabled).map(f=>f.path)
      const saveCopies=mode.value==='save'
      if(mode.value!=='none'&&!paths.length&&!(saveCopies&&plan.recovery.length)){
        throw new Error('请先选择文件，或切换到「只回退对话」。')
      }
      const action=saveCopies?'另存文件副本，工作区保持不变':paths.length?'恢复 '+paths.length+' 个工作区文件':'工作区保持不变'
      if(!window.confirm('确定撤销 '+(plan.current-plan.target)+' 轮对话？'+action+'。此操作无法撤销。'))return
      const r=await session('rollback',{token:plan.token,confirm:true,revert:!!paths.length,paths,saveCopies})
      show(title('已保留 '+r.kept+' 轮对话'),p('撤销 '+r.discarded+' 轮，恢复 '+r.restored+' 个文件。'),
        r.warnings?.length?warn(r.warnings.join('\n')):null,r.recovery&&row(p('备份位置 · '+r.recovery),copyButton('复制备份路径',r.recovery)),
        r.files.map(f=>p((f.ok?'已处理 · ':'未恢复 · ')+f.path+' '+f.reason)),
        r.draft?more('已撤销的第一条提示',pre(r.draft),row(button('放回输入框',()=>api.panel.draft(r.draft)),
          copyButton('复制提示',r.draft))):null,
        primary('回到聊天',()=>choose(sessionId)))
    }
    show(warn('只回退当前聊天。建议先创建独立分支保留原对话。'),
      field('当前共 '+plan.current+' 轮',picker),plan.blocked?warn('备份缺失或不可读，本次只能回退对话。'):
        modes.length>1?stack(row(mode,note),files.map(f=>f.node),
          plan.recovery.length?more('仅可另存的备份 · '+plan.recovery.length,plan.recovery.map(pth=>p(pth))):null):p('没有可恢复的文件。'),
      plan.excluded.map(([key,value])=>small('已排除 '+key+' · '+(reasons[value]||value))),plan.warnings.map(warn),
      row(danger('确认回滚',rollback),button('取消',close)))
  }
  // DSH unmounts inactive tabs. Keep unfinished text in this window only.
  const reviews=new Map()
  api.panel.clearReviews=id=>{
    for(const [key,review] of reviews)if(review.sessionId===id)reviews.delete(key)
  }
  pages.diff=async({session,sessionId,show,go,period,flow,call,tick,live,signal,split,dismiss=close})=>{
    const key=JSON.stringify([sessionId,flow])
    const saved=reviews.get(key)
    period??=saved?.period??0
    split??=saved?.split??false
    const read=quote=>flow?call('workflow/diff',{id:flow,period,quote}):session('diff',{period,quote})
    const data=await read()
    if(!live())return
    let commenting=false,anchor
    const refresh=()=>go('diff',{period,flow,split})
    if(!flow){
      const changed=ev=>{
        if(ev.detail.id!==sessionId||commenting)return
        if(ev.type==='icode:history-reset')void go('diff',{period:0,split})
        else if(ev.detail.text==='')void refresh()
      }
      window.addEventListener('icode:status',changed,{signal})
      window.addEventListener('icode:history-reset',changed,{signal})
    }
    if(data.running)tick(async()=>{
      if(commenting)return
      const next=await read()
      if(live()&&!commenting&&(!next.running||next.total!==data.total||
        next.files.map(f=>f.id).join()!==data.files.map(f=>f.id).join()))await refresh()
    },1800)
    const comment=async(file,line,parent,restore)=>{
      if(commenting)return notify('请先完成当前评论。')
      commenting=true
      try{
        const quote={file:file.id,line}
        const q=restore?.quote||await read(quote)
        if(!live())return
        const text=area('写一条行评论',restore?.text||'',3)
        text.oninput=()=>text.value?reviews.set(key,{sessionId,period,split,id:file.id,line,quote:q,text:text.value}):reviews.delete(key)
        if(restore)text.oninput()
        const add=async()=>{
          // The main conversation can keep editing the file while this tab is open.
          const current=await read(quote)
          if(!live()||!box.isConnected)return
          api.panel.draft(current.text+(text.value.trim()?'\n\n'+text.value.trim():''),sessionId,dismiss)
          reviews.delete(key)
        }
        const box=card(title((q.line[0]==='before'?'修改前':'修改后')+' · 第 '+q.line[1]+' 行'),
          pre(q.text),q.truncated&&warn('过长的行已截断。'),q.omitted&&small('上下文过长，仅引用当前行。'),
          text,row(primary('追加到聊天草稿',add),button('取消',()=>{reviews.delete(key);commenting=false;box.remove()})))
        parent.after(box)
        if(!restore)text.focus()
        box.scrollIntoView({block:'nearest'})
      }catch(err){commenting=false;throw err}
    }
    const selector=select([[0,'全部变更'],...Array.from({length:data.total},(_,i)=>[i+1,'第 '+(i+1)+(flow?' 次运行':' 轮')])],
      data.period,()=>go('diff',{period:Number(selector.value),flow,split}))
    const retained=e('div',{})
    retained.hidden=true
    selector.setAttribute('aria-label','变更范围')
    show(row(selector,small(data.files.length+' 个文件'),data.running&&code('实时刷新'),filler(),
      action('refresh','刷新',refresh),
      data.files.length?action(split?'flat-list':'compare-split',split?'统一视图':'左右对比',()=>go('diff',{period,flow,split:!split})):null,
      data.files.length?action('download',data.files.some(f=>f.truncated||f.omitted)?'下载可见差异':'下载 Diff',
        ()=>download('iCode.diff',data.files.map(f=>f.patch).join('\n'))):null,
      flow?action('chevron-left','返回工作流',dismiss,{showLabel:true}):button('回滚',()=>go('rollback'))),
      retained,data.files.length?small('选择代码行添加评论，回到输入框后可以编辑再发送。'):null,
      data.files.length?data.files.map(f=>{
        const patch=e('div',{class:'di-patch'})
        if(saved?.period===period&&saved.id===f.id)anchor={file:f,patch}
        const lines=f.patch.split('\n')
        let left=0,right=0,minus=[],plus=[],index=0
        const flush=()=>{
          for(let i=0;i<Math.max(minus.length,plus.length);i++)
            patch.append(e('div',{class:'di-split'},minus[i]||e('span'),plus[i]||e('span')))
          minus=[];plus=[]
        }
        const draw=()=>{
          const stop=Math.min(index+1000,lines.length)
          while(index<stop){
            const i=index++,line=lines[i],sign=line[0]
            const match=line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/)
            if(match){left=Number(match[1]);right=Number(match[2])}
            if(i<3||match||![' ','+','-'].includes(sign)){
              flush()
              if(line)patch.append(e('div',{class:'di-hunk'},line))
              continue
            }
            const old=sign==='+'?'':left++,current=sign==='-'?'':right++
            const cls=sign==='+'?'di-plus':sign==='-'?'di-minus':''
            const label=(sign==='-'?'修改前':'修改后')+'第 '+(current||old)+' 行'
            const part=(n,idx)=>button([e('span',{},n),e('span',{},line)],()=>comment(f,i,patch),
              'di-code-row '+cls,'评论'+label+(idx||''))
            if(!split)patch.append(part(String(old).padStart(4)+' '+String(current).padStart(4)))
            else if(sign==='-')minus.push(part(old))
            else if(sign==='+')plus.push(part(current))
            else{
              flush()
              patch.append(e('div',{class:'di-split'},part(old,'（左）'),part(current,'（右）')))
            }
          }
          flush()
          if(index<lines.length)patch.append(button('继续显示',ev=>{ev.currentTarget.remove();draw()}))
        }
        draw()
        const box=more(f.label,stack(p(f.path),row(code(f.operation),small(f.source)),f.oldPath&&small(f.oldPath),
          f.omitted?warn('无文本预览 · '+f.omitted):patch,f.truncated&&small('超长差异，仅展示前 50 万字符')))
        box.open=true
        return box
      }):empty('此范围没有记录到的文件变更。'))
    if(anchor)await comment(anchor.file,saved.line,anchor.patch,saved)
    else if(saved){
      commenting=true
      retained.hidden=false
      retained.append(card(warn(saved.period!==period?'其他范围有未完成的行评论。':'差异已变化，请复制评论后重新选行。'),
        pre(saved.text),row(saved.period!==period&&button('回到原范围',()=>go('diff',{period:saved.period,flow,split})),
          copyButton('复制评论',saved.text),button('放弃评论',()=>{reviews.delete(key);return refresh()}))))
    }
  }
  for(const id of ['inject','steer','retry'])pages[id]=async({show,session})=>{
    const text=area(titles[id])
    show(p({inject:'在下一次模型请求前加入当前轮次。',steer:'中止当前尚未完成的输出和工具，接着已完成的工作继续。',
      retry:'重试中断或出错的原轮次。可填写补充说明。'}[id]),
      form(titles[id],text,async()=>{
        if(id==='retry')await session('retry',{text:text.value})
        else await session('inject',{text:text.value,steer:id==='steer'})
        close()
      }))
  }
})()
