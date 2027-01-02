(() => {
  const tr=globalThis.__DSH_ICODE_I18N__.t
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
  const pick=target=>action('folder-open',tr('k1372'),async()=>{
    const path=await service('uiWorkspace').pickDirectory()
    if(path){
      target.value=path
      target.dispatchEvent(new Event('input',{bubbles:true}))
    }
  })
  function recentDirectories(target){
    const box=stack()
    const toggle=more(tr('k1373'),box)
    let seq=0
    toggle.ontoggle=async()=>{
      if(!toggle.open)return
      const token=++seq
      box.replaceChildren(small(tr('k1374')))
      try{
        const {favorites,recent,limit}=await api.request('workspace/recentDirectories')
        if(!toggle.isConnected||!toggle.open||token!==seq)return
        const render=([label,path])=>choice(label,path,()=>{
          target.value=path
          target.dispatchEvent(new Event('input',{bubbles:true}))
          toggle.open=false
          target.focus()
        },tr('k1375'))
        box.replaceChildren(...favorites.map(render),small(limit?tr('k1376'):tr('k1377')),
          ...recent.map(render),...(limit&&!recent.length?[small(tr('k1378'))]:[]))
      }catch(err){if(toggle.isConnected&&token===seq)box.replaceChildren(small(err.message))}
    }
    return toggle
  }
  Object.assign(api.panel,{empty,warn,code,name,filler,choice,tiles,stat,form,table,pick,recentDirectories,fmt,when})

  pages.sessions=async({sessionId,show,call,go,refresh,signal,tick})=>{
    // The reply text can be visible before iCode has saved the turn and
    // released its tools. Listen before the initial snapshot to cover that gap.
    const changes=new Set(),hits=new WeakMap()
    window.addEventListener('icode:status',({detail})=>{
      if(detail.text===''||detail.text===tr('k0094'))changes.add(detail.id)
    },{signal})
    const chats=await call('icode/chats')
    const filter=input(tr('k1379'))
    const scope=select([['include',tr('k0847')],['exclude',tr('k1380')],['only',tr('k1381')]],'include',()=>reset())
    const list=stack(),status=row()
    const byId=new Map(chats.map(c=>[c.id,c]))
    const fields={title:tr('k1382'),prompt:tr('k0020'),response:tr('k0778'),'tool-call':tr('k0583'),'tool-result':tr('k0691')}
    let search
    const snippet=hit=>{
      const span=hit.highlights?.[0],text=hit.snippet||''
      return p(small(fields[hit.field]),span?[text.slice(0,span.start),e('mark',{},text.slice(span.start,span.end)),
        text.slice(span.end)]:text)
    }
    const entry=(c,hit)=>{
      const label=c.id===sessionId?(c.running?tr('k1383'):tr('k0270')):c.running?tr('k0094'):tr('k1384')
      const item=card(
        choice(c.title||tr('k1385'),c.cwd,()=>choose(c.id),c.running?code(label):e('span',{},label)),
        hit?snippet(hit):null,
        small(when(c.updated),' · ',c.agent,' · ',c.archived?tr('k1386'):'',c.nativeId||tr('k1387')),
        row(small(fmt(c.turns)+tr('k1328')),small(bytes(c.bytes)),small(c.model||tr('k1388'))),
        row(action('info',tr('k0189'),()=>go('rename',{sessionId:c.id,afterSave:refresh})),
          action('branch',tr('k1389'),()=>api.panel.run('/fork',c.id)),
          action(c.archived?'unarchive':'archive',c.archived?tr('k1390'):tr('k1391'),async()=>{
            await call('workspace/'+(c.archived?'unarchiveSession':'archiveSession'),{sessionId:c.id})
            await refresh()
          }),
          action('trash',tr('k1392'),()=>go('clear',{sessionId:c.id,remove:true,subject:c.title}),{cls:'di-remove'}),
          filler(),
          c.attached&&!c.running?action('terminal',tr('k1393'),async()=>{
            await call('session/release',{sessionId:c.id})
            await refresh()
            notify(tr('k1394'))
          },{showLabel:true,help:tr('k1395')}):
          c.nativeId&&!c.running?action('terminal',tr('k0649'),()=>go('access',{sessionId:c.id}),{showLabel:true}):null))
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
      status.replaceChildren(small(tr('k1396')+found.length+tr('k1150')))
      list.replaceChildren(...found.map(c=>entry(c)),...(!found.length?[empty(tr('k1397'))]:[]))
    }
    async function lookup(seen=[]){
      const query=filter.value.trim()
      if(!query)return reset()
      search?.abort()
      search=new AbortController()
      const cancel=AbortSignal.any([signal,search.signal])
      if(!seen.length)list.replaceChildren()
      status.replaceChildren(small(tr('k1398')),button(tr('k1399'),reset))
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
            const matches=list.querySelectorAll('[data-icode-session]').length
            status.replaceChildren(small(tr('k1400')+matches+tr('k1150')+(frame.complete?'':tr('k1401'))))
            if(frame.hasMore)status.append(button(tr('k1402'),()=>lookup(seen)))
            if(!matches)list.replaceChildren(empty(tr('k1403')))
          }
        }
      }catch(err){if(!cancel.aborted){reset();throw err}}
    }
    filter.oninput=reset
    reset()
    show(row(scope,jump('workflow',tr('k1404')),jump('migrate')),
      form(tr('k1405'),filter,()=>lookup()),status,list)
  }
  pages.access=async({sessionId,session,show,unsent,refresh,tick,live})=>{
    let prior='',working=false
    const load=async()=>{
      if(working)return
      const s=await session('access')
      if(working||!live()||prior===JSON.stringify(s))return
      prior=JSON.stringify(s)
      const connect=async transfer=>{
        if(transfer&&!confirm(tr('k1406')))return
        working=true
        try{
          if(transfer)await session('requestRelease',{confirm:true,offer:s.offer})
          await session('connect',{confirm:true,id:s.id})
          if(!live())return
          await choose(sessionId)
          notify(unsent?tr('k1407'):tr('k1408'))
        }finally{working=false}
      }
      show(title(s.title||tr('k1409')),small(s.cwd),code(s.id||tr('k1410')),
        unsent?warn(tr('k1411')):null,
        s.state==='here'?p(tr('k1412')):
        s.state==='free'?p(tr('k1413')):
        s.state==='offered'?warn(tr('k1414')):
        s.state==='busy'?p(tr('k1415')):
        p(tr('k1416')),
        row(s.state==='here'?button(tr('k1393'),async()=>{
          await session('release')
          await refresh()
          notify(tr('k1417'))
        }):null,s.state==='offered'?danger(tr('k1418'),()=>connect(true)):
          s.state==='free'?primary(tr('k1419'),()=>connect(false)):
          s.state==='here'?primary(tr('k1420'),()=>choose(sessionId)):null,
          action('refresh',tr('k1421'),refresh),button(tr('k0077'),close)))
    }
    await load()
    tick(load,1900)
  }
  const identityCard=(info,session)=>info.id?card(
    row(title(tr('k1422')),filler(),copyButton(tr('k1423'),info.id)),code(info.id),
    info.path?stack(row(small(tr('k1424')),filler(),
      copyButton(tr('k1425'),info.path),
      info.canOpen&&action('folder-open',tr('k1426'),()=>session('openFolder',{id:info.id,confirm:true}))),
    small(info.path)):small(tr('k1427')),
    info.resume&&row(code(info.resume),filler(),copyButton(tr('k1428'),info.resume))):small(tr('k1429'))
  pages.forked=async({sessionId,session,show,pick,previous})=>{
    const info=await session('identity')
    const terminal=action('terminal',tr('k1430'),async()=>{
      await session('openTerminal',{id:info.id,confirm:true})
      pick(previous)
      notify(tr('k1431'))
    },{showLabel:true})
    terminal.disabled=!info.terminal
    if(!info.terminal)terminal.title=tr('k1432')
    show(title(info.title||tr('k1433')),small(info.turns+tr('k0747')+bytes(info.bytes)),
      identityCard(info,session),row(button(tr('k1434'),()=>pick(previous)),terminal,
        filler(),primary(tr('k1435'),()=>pick(sessionId))))
  }
  pages.rename=async({session,show,afterSave,live})=>{
    const info=await session('identity')
    if(!live())return
    const text=input(tr('k1436'),info.custom||'')
    text.placeholder=info.automatic||tr('k1437')
    text.maxLength=140
    const save=async value=>{
      await session('rename',{title:value})
      if(!live())return
      close()
      if(afterSave)await afterSave()
      notify(value.trim()?tr('k1438'):tr('k1439'))
    }
    show(form(tr('k1440'),text,()=>save(text.value)),row(small(tr('k1441')+(info.automatic||tr('k1442'))),filler(),
      info.custom&&button(tr('k1443'),()=>save(''))),identityCard(info,session))
    text.focus()
  }
  pages.clear=async({session,sessionId,show,remove,subject,go,live})=>{
    const {values}=await session('projections')
    if(!live())return
    const action=remove?tr('k1444'):tr('k1445')
    show(title(subject||values.title||tr('k1385')),
      warn(tr('k1446')),
      row(danger(action,async()=>{
        const replace=!remove||sessionId===api.panel.current()
        const result=await session(replace?'clear':'delete',{confirm:true})
        if(!live())return
        if(!replace)await go('sessions',{sessionId:api.panel.current()})
        else await choose(result.sessionId)
      }),button(tr('k0259'),close)))
  }
  pages.copy=async({show,session,text})=>{
    const result=area(tr('k1447'),text||(await session('copy',{args:'all'})).text,13)
    result.readOnly=true
    const role=select([['all',tr('k0853')],['agent',tr('k0239')],['user',tr('k0238')]])
    const count=input(tr('k1448'),'all')
    show(row(role,count,button(tr('k1449'),async()=>{
      result.value=(await session('copy',{args:role.value+' '+(count.value||'all')})).text
    })),result,row(primary(tr('k1450'),()=>copy(result.value)),button(tr('k1451'),()=>result.select())))
  }
  pages.chdir=async({args,show,session,live})=>{
    const path=input(tr('k1452'),args||(await session('monitor')).cwd)
    if(!live())return
    show(p(tr('k1453')),row(path,pick(path)),
      recentDirectories(path),
      primary(tr('k1454'),async()=>{const result=await session('chdir',{cwd:path.value,confirm:true})
        if(!live())return
        await choose(result.sessionId);notify(tr('k0423')+result.cwd)}))
  }
  pages.workspace=async({args,call,session,show,go,expanded,live})=>{
    const {workspaces,current}=await call('workspace/catalog')
    if(!live())return
    const [op,...tail]=args.trim().split(/\s+/)
    const value=tail.join(' ')
    const active=workspaces.find(w=>w.workspaceId===current)
    const selected=workspaces.find(w=>[w.title,w.workspaceId].includes(value))||active
    const fresh=input(tr('k1455'),op==='new'?value:'')
    const path=input(tr('k1456'))
    const create=card(title(tr('k1457')),row(fresh,path,pick(path)),recentDirectories(path),primary(tr('k1458'), async()=>{
      const result=await call('workspace/create',{path:path.value,title:fresh.value})
      if(!live())return
      await service('uiWorkspace').openWorkspace(result.workspace.workspaceId)
      if(live())close()
    }))
    const rows=workspaces.map(w=>{
      const workspaceId=w.workspaceId
      const edit=(command,extra={})=>call('workspace/'+command,{workspaceId,...extra})
      const reload=()=>go('workspace',{expanded:w.path})
      const here=current===workspaceId, target=selected===w
      const local=input(tr('k1459'),here&&op==='rename'&&value?value:w.title)
      const extra=input(tr('k1460'),here&&op==='add-folder'?value:'')
      const folders=w.resources.slice(1).map(folder=>row(e('span',{class:'di-fill'},folder.path),action('close',tr('k0344'),async()=>{
        if(window.confirm(tr('k1461'))){
          await edit('removeFolder',{path:folder.path});await reload()
        }
      })))
      const details=more(tr('k1462'),
        stack(row(local,button(tr('k1463'),async()=>{await edit('rename',{title:local.value});await reload()})),
        folders,row(extra,pick(extra),button(tr('k1464'),async()=>{await edit('addFolder',{path:extra.value});await reload()})),
        recentDirectories(extra),
        w.native&&row(danger(tr('k1465'),async()=>{
          if(window.confirm(tr('k1466')+w.title+tr('k1467'))){
            await edit('delete');await reload()
          }
        }))))
      details.open=w.path===expanded||target&&['rename','add-folder','remove-folder','delete','switch'].includes(op)
      return card(row(name(w.title),here&&code(tr('k0270')),!w.native&&small(tr('k1468')),filler(),
        button(tr('k1384'),async()=>{await service('uiWorkspace').openWorkspace(workspaceId);if(live())close()}),
        !here&&w.native&&button(tr('k1469'),async()=>{
          if(window.confirm(tr('k1470')+w.path+tr('k0432'))){
            const out=await session('chdir',{workspaceId,confirm:true});if(live())await choose(out.sessionId)
          }
        })),p(w.path),details)
    })
    show(row(jump('chdir'),small(tr('k1471'))),create,rows)
  }
  pages.approval=async({args,session,sessionId,show,call,refresh,live})=>{
    const [state,defaults]=await Promise.all([session('monitor'),call('icode/defaultApproval')])
    if(!live())return
    const modes=[['manual',tr('k0798'),tr('k1472')],['auto',tr('k0799'),tr('k1473')],
      ['bypass',tr('k0357'),tr('k1474')]]
    show(p(tr('k1475')),
      state.gitWrites?warn(tr('k1476')):
        p(tr('k1477')),
      row(jump('settings',tr('k1478'),{filter:'approval.allow_git_writes'}),
        jump('requests'),jump('grants'),jump('sandbox')),modes.map(([value,label,desc])=>
      choice(label,desc,async()=>{
        if(value!=='manual'&&!window.confirm(tr('k1479')+label+tr('k1480')+desc))return
        await call('bridge/setMode',{sessionId,mode:value})
        if(live()){close();notify('iCode · '+label)}
      },state.mode===value?tr('k0270'):args===value?tr('k1481'):tr('k1482'))),
      card(title(tr('k1483')),p(tr('k1484')+defaults.newChat+tr('k1485')+defaults.configured+tr('k1486')),
        row(jump('settings',tr('k1487'),{filter:'approval.default_mode'}),
          defaults.configured!=='manual'?button(defaults.newChat==='manual'?tr('k1488'):tr('k1489'),async()=>{
            const mode=defaults.newChat==='manual'?defaults.configured:'manual'
            const desc=modes.find(m=>m[0]===mode)?.[2]||mode
            if(!confirm(tr('k1490')+mode+tr('k1491')+desc))return
            await call('icode/defaultApproval',{mode,confirm:true})
            await refresh()
          }):null)))
  }
  pages.tools=async({session,show,refresh})=>{
    const data=await session('tools')
    const all=check(tr('k1492'),data.all)
    const query=input(tr('k1493'))
    const list=stack()
    const entries=data.items.map(item=>{
      const main=check(tr('k1494'),item.main)
      const child=check(tr('k0362'),item.children)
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
      if(children.length&&!window.confirm(tr('k1143')+children.length+tr('k1495')))return
      await session('tools',{save:true,confirm:true,main,children,all:all.box.checked})
      await refresh()
      notify(tr('k1496'))
    }
    show(row(name('DSH · '+data.items.length+tr('k1497')),filler(),
      button(tr('k1498'),()=>{toggle(false);all.box.checked=false}),primary(tr('k1499'),save)),
      all.node,small(tr('k1500')),
      data.bridge?.summary?small((data.bridge.problem?'⚠ ':'')+data.bridge.summary):null,
      data.bridge?small(tr('k1501')+(data.bridge.source||'dsh-icode config.tools')+tr('k1502')+data.bridge.mode+' · enabled '+String(data.bridge.enabled)):null,
      data.bridge?small(tr('k1503')+(Array.isArray(data.bridge.allow)?(data.bridge.allow.length?data.bridge.allow.join(', '):tr('k1504')):tr('k0133'))+' · deny · '+(data.bridge.deny?.length?data.bridge.deny.join(', '):tr('k0134'))):null,
      data.bridge&&!data.bridge.allow&&data.bridge.mode==='explicit-allow'?small(tr('k1505')):null,
      data.bridge?.approval?.agentless?warn(data.bridge.approval.message):null,
      data.items.length?query:empty(tr('k1506')),list)
  }
  pages.rollback=async({args,session,show,go,sessionId,messageId})=>{
    const target=args.match(/^to\s+(\d+)$/i), count=args.match(/^\d+$/)
    if(args&&!target&&!count)throw new Error(tr('k1507'))
    const plan=await session('rollbackPlan',messageId?{messageId,fallbackLatest:true}:target?{target:Number(target[1])}:count?{count:Number(args)}:{})
    if(!plan.targets.length)return show(empty(tr('k1508')))
    const options=plan.targets.map(t=>[t.value,tr('k1509')+t.value+tr('k1510')+(t.prompt||tr('k0777')+(t.value+1)+tr('k1328')).slice(0,66)+tr('k1511')])
    const picker=select(options,plan.target,()=>go('rollback',{args:'to '+picker.value}))
    const canCopy=new Set(plan.copies)
    const modes=[['none',tr('k1512')]]
    if(plan.files.length)modes.push(['restore',tr('k1513')])
    if(!plan.blocked&&(canCopy.size||plan.recovery.length))modes.push(['save',tr('k1514')])
    const mode=select(modes,'none')
    mode.setAttribute('aria-label',tr('k1515'))
    const labels={create:tr('k1516'),delete:tr('k1392'),modify:tr('k1517'),rename:tr('k1518')}
    const reasons={backup_limit:tr('k1519'),backup_removed:tr('k1520'),unverified_content:tr('k1521'),
      move_poisoned:tr('k1522'),foreign:tr('k1523'),contested:tr('k1524'),
      peer_modified_since:tr('k1525'),unrestorable:tr('k1526')}
    function preview(file){
      if(file.omitted)return small(tr('k1527')+file.omitted)
      if(!file.patch)return small(tr('k1528'))
      const patch=pre('','di-inverse')
      for(const line of file.patch.split('\n')){
        const cls=line.startsWith('@@')?'di-hunk':line.startsWith('-')?'di-minus':line.startsWith('+')?'di-plus':''
        patch.append(e('span',{class:cls},line+'\n'))
      }
      return stack(patch,file.truncated&&small(tr('k1529')))
    }
    const files=plan.files.map((file,i)=>{
      const {path,label,operation}=file
      const {node,box}=check(label,true)
      const diff=more(tr('k1530'))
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
      note.textContent={none:tr('k1531'),
        restore:tr('k1532'),
        save:tr('k1533')}[mode.value]
    }
    mode.onchange=update
    update()
    const rollback=async()=>{
      const paths=files.filter(f=>f.box.checked&&!f.box.disabled).map(f=>f.path)
      const saveCopies=mode.value==='save'
      if(mode.value!=='none'&&!paths.length&&!(saveCopies&&plan.recovery.length)){
        throw new Error(tr('k1534'))
      }
      const action=saveCopies?tr('k1535'):paths.length?tr('k1536')+paths.length+tr('k1537'):tr('k1538')
      if(!window.confirm(tr('k1539')+(plan.current-plan.target)+tr('k1540')+action+tr('k1541')))return
      const r=await session('rollback',{token:plan.token,confirm:true,revert:!!paths.length,paths,saveCopies})
      show(title(tr('k1542')+r.kept+tr('k1543')),p(tr('k1544')+r.discarded+tr('k1545')+r.restored+tr('k1546')),
        r.warnings?.length?warn(r.warnings.join('\n')):null,r.recovery&&row(p(tr('k1547')+r.recovery),copyButton(tr('k1548'),r.recovery)),
        r.files.map(f=>p((f.ok?tr('k1549'):tr('k1550'))+f.path+' '+f.reason)),
        r.draft?more(tr('k1551'),pre(r.draft),row(button(tr('k1170'),()=>api.panel.draft(r.draft)),
          copyButton(tr('k1552'),r.draft))):null,
        primary(tr('k1420'),()=>choose(sessionId)))
    }
    show(warn(tr('k1553')),
      field(tr('k1554')+plan.current+tr('k1328'),picker),plan.blocked?warn(tr('k1555')):
        modes.length>1?stack(row(mode,note),files.map(f=>f.node),
          plan.recovery.length?more(tr('k1556')+plan.recovery.length,plan.recovery.map(pth=>p(pth))):null):p(tr('k1557')),
      plan.excluded.map(([key,value])=>small(tr('k1558')+key+' · '+(reasons[value]||value))),plan.warnings.map(warn),
      row(danger(tr('k1559'),rollback),button(tr('k0259'),close)))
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
    period=data.period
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
      if(commenting)return notify(tr('k1560'))
      commenting=true
      try{
        const quote={file:file.id,line}
        const q=restore?.quote||await read(quote)
        if(!live())return
        const text=area(tr('k1561'),restore?.text||'',3)
        text.oninput=()=>text.value?reviews.set(key,{sessionId,period,split,id:file.id,line,quote:q,text:text.value}):reviews.delete(key)
        if(restore)text.oninput()
        const add=async()=>{
          // The main conversation can keep editing the file while this tab is open.
          const current=await read(quote)
          if(!live()||!box.isConnected)return
          api.panel.draft(current.text+(text.value.trim()?'\n\n'+text.value.trim():''),sessionId,dismiss)
          reviews.delete(key)
        }
        const box=card(title((q.line[0]==='before'?tr('k1562'):tr('k1563'))+tr('k1325')+q.line[1]+tr('k0244')),
          pre(q.text),q.truncated&&warn(tr('k1564')),q.omitted&&small(tr('k1565')),
          text,row(primary(tr('k1566'),add),button(tr('k0259'),()=>{reviews.delete(key);commenting=false;box.remove()})))
        parent.after(box)
        if(!restore)text.focus()
        box.scrollIntoView({block:'nearest'})
      }catch(err){commenting=false;throw err}
    }
    const selector=select([[0,tr('k1567')],...Array.from({length:data.total},(_,i)=>[i+1,tr('k0777')+(i+1)+(flow?tr('k1568'):tr('k1328'))])],
      data.period,()=>go('diff',{period:Number(selector.value),flow,split}))
    const retained=e('div',{})
    retained.hidden=true
    selector.setAttribute('aria-label',tr('k1569'))
    show(row(selector,small(data.files.length+tr('k1570')),data.running&&code(tr('k1571')),filler(),
      action('refresh',tr('k0660'),refresh),
      data.files.length?action(split?'flat-list':'compare-split',split?tr('k1572'):tr('k1573'),()=>go('diff',{period,flow,split:!split})):null,
      data.files.length?action('download',data.files.some(f=>f.truncated||f.omitted)?tr('k1574'):tr('k1575'),
        ()=>download('iCode.diff',data.files.map(f=>f.patch).join('\n'))):null,
      flow?action('chevron-left',tr('k1576'),dismiss,{showLabel:true}):button(tr('k0628'),()=>go('rollback'))),
      retained,data.files.length?small(tr('k1577')):null,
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
            const label=(sign==='-'?tr('k1562'):tr('k1563'))+tr('k0777')+(current||old)+tr('k0244')
            const part=(n,idx)=>button([e('span',{},n),e('span',{},line)],()=>comment(f,i,patch),
              'di-code-row '+cls,tr('k1578')+label+(idx||''))
            if(!split)patch.append(part(String(old).padStart(4)+' '+String(current).padStart(4)))
            else if(sign==='-')minus.push(part(old))
            else if(sign==='+')plus.push(part(current))
            else{
              flush()
              patch.append(e('div',{class:'di-split'},part(old,tr('k1579')),part(current,tr('k1580'))))
            }
          }
          // Only flush remaining paired +/- lines when the change block ends,
          // so split-diff chunks across the 1000-line boundary stay aligned.
          const nextSign=lines[index]?.[0]
          if(!split||index>=lines.length||(nextSign!=='+'&&nextSign!=='-'))flush()
          if(index<lines.length)patch.append(button(tr('k1581'),ev=>{ev.currentTarget.remove();draw()}))
        }
        draw()
        const box=more(f.label,stack(p(f.path),row(code(f.operation),small(f.source)),f.oldPath&&small(f.oldPath),
          f.omitted?warn(tr('k1582')+f.omitted):patch,f.truncated&&small(tr('k1583'))))
        box.open=true
        return box
      }):empty(tr('k1584')))
    if(anchor)await comment(anchor.file,saved.line,anchor.patch,saved)
    else if(saved){
      commenting=true
      retained.hidden=false
      retained.append(card(warn(saved.period!==period?tr('k1585'):tr('k1586')),
        pre(saved.text),row(saved.period!==period&&button(tr('k1587'),()=>go('diff',{period:saved.period,flow,split})),
          copyButton(tr('k1588'),saved.text),button(tr('k1589'),()=>{reviews.delete(key);return refresh()}))))
    }
  }
  for(const id of ['inject','steer','retry'])pages[id]=async({show,session,live})=>{
    const text=area(titles[id])
    show(p({inject:tr('k1590'),steer:tr('k1591'),
      retry:tr('k1592')}[id]),
      form(titles[id],text,async()=>{
        if(id==='retry')await session('retry',{text:text.value})
        else await session('inject',{text:text.value,steer:id==='steer'})
        if(live())close()
      }))
  }
})()
