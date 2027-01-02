// Web editor for iCode terminal palettes.
(() => {
  const tr=globalThis.__DSH_ICODE_I18N__.t
  const api=window.dshIcode
  if(!api?.isIcode)return
  const {pages,e,stack,row,card,button,action,primary,small,input,select,code,p,title,more,notify,
    jump,pre,download,field,check,columns,danger,control,filler,warn,print,lazyMap}=api.panel
  const colors=lazyMap({primary:()=>tr('k1231'),secondary:()=>tr('k1232'),accent:()=>tr('k1233'),foreground:()=>tr('k1234'),
    background:()=>tr('k1235'),surface:()=>tr('k1236'),panel:()=>tr('k1237'),boost:()=>tr('k1238'),success:()=>tr('k1010'),warning:()=>tr('k1085'),error:()=>tr('k0703')})
  const color=(node,key,value)=>{
    if(value&&CSS.supports('color',value))node.style[key]=value
    return node
  }
  async function saveSettingsWithCleanup(call,payload){
    const submit=cleanup=>call('config/saveSettings',{...payload,confirm:true,cleanup})
    const result=await submit()
    if(!result?.cleanup)return true
    if(!confirm(tr('k1121')+print(result.cleanup)))return false
    const checked=await submit(result.cleanup)
    if(checked?.cleanup)throw new Error(tr('k1122'))
    return true
  }
  function preview(palette){
    const text=(key,label)=>color(e('span',{},label),'color',palette[key])
    const sample=e('div',{class:'di-theme-preview'},row(text('primary','iCode'),text('secondary','~/project'),
      filler(),text('accent','Agent')),row(text('success',tr('k1239')),text('warning',tr('k1240')),text('error',tr('k0003'))),
      color(e('div',{},tr('k1241')),'backgroundColor',palette.panel))
    color(sample,'backgroundColor',palette.background)
    color(sample,'color',palette.foreground)
    return stack(sample,row(Object.entries(colors).map(([key,label])=>color(
      e('span',{class:'di-swatch',title:label+' · '+palette[key]}),'backgroundColor',palette[key]))),
      Object.values(palette).some(v=>v?.startsWith('ansi_'))?small(tr('k1242')):null)
  }
  function renderPaletteViewer({show,options,names,name,active,current,item,details,open,apply,remove}){
    const picker=select(names.map(v=>[v,v+(options.user.includes(v)?tr('k1248'):'')+(v===active?tr('k0470'):'')]),
      current,()=>open({selected:picker.value}))
    picker.setAttribute('aria-label',tr('k1249'))
    return show(row(jump('theme',tr('k1250')),picker,filler(),current!==active?primary(tr('k1251'),apply):code(tr('k1252'))),
      name!==current?warn(tr('k1253')+name+tr('k1254')):null,
      card(title(current),details,row(action('copy',tr('k1255'),()=>open({edit:true,clone:true}),{showLabel:true}),
        item.builtin?null:action('edit',tr('k1256'),()=>open({edit:true})),
        action('download',tr('k1257'),()=>download(current+'.json',JSON.stringify(item.data,null,2),'application/json')),
        item.builtin||current===active?null:danger(tr('k1258'),remove))),
      small(options.folder),options.warnings.length?more(tr('k1259'),pre(options.warnings)):null,
      more(tr('k1260'),pre(item.data)),p(tr('k1261')))
  }
  function renderPaletteEditor({show,rpc,current,item,clone,details,open,back}){
    const nameInput=input(tr('k1262'),clone?item.suggest:current)
    nameInput.disabled=!clone
    const dark=check(tr('k0968'),item.data.dark),ansi=check(tr('k1263'),item.data.ansi)
    const inputs=Object.entries(colors).map(([key,label])=>{
      const value=input(label,item.data[key]||'')
      return {key,value,node:field(label+' · '+key,value)}
    })
    const spread=control(tr('k1264'),item.data.luminosity_spread,{number:true,optional:true})
    const alpha=control(tr('k1265'),item.data.text_alpha,{number:true,optional:true})
    const variables=control(tr('k1266'),item.data.variables??{},{multi:6,json:true,empty:{}})
    const submit=async save=>{
      const vars=variables.read()
      if(!vars||typeof vars!=='object'||Array.isArray(vars))throw new Error(tr('k1266')+tr('k0289'))
      const data={dark:dark.box.checked,ansi:ansi.box.checked,variables:vars}
      const spreadValue=spread.read(),alphaValue=alpha.read()
      if(spreadValue!=null)data.luminosity_spread=spreadValue
      if(alphaValue!=null)data.text_alpha=alphaValue
      for(const {key,value} of inputs)if(value.value.trim())data[key]=value.value.trim()
      const req={name:nameInput.value.trim(),revision:clone?null:item.revision,data}
      const result=await rpc('validate',req)
      details.replaceChildren(...preview(result.palette).childNodes)
      details.scrollIntoView({block:'nearest'})
      if(!save||!confirm(tr('k1267')+req.name+tr('k1244')))return
      await rpc('save',{...req,confirm:true})
      await open({selected:req.name})
    }
    show(row(button(tr('k0259'),back),nameInput,button(tr('k1268'),()=>submit(false)),primary(tr('k1269'),()=>submit(true))),
      details,row(dark.node,ansi.node),columns(...inputs.map(x=>x.node)),
      columns(spread.node,alpha.node),variables.node)
  }
  pages.palette=async({show,call,go,selected,edit,clone})=>{
    const rpc=(actionKind,data={})=>call('config/themes',{action:actionKind,...data})
    const [options,settings]=await Promise.all([rpc('list'),call('config/settings')])
    const active=settings.fields.find(s=>s.key==='ui.theme')?.value
    const names=[...options.user,...options.builtin]
    const name=selected||active
    const current=names.includes(name)?name:options.builtin[0]
    const item=await rpc('open',{name:current})
    const open=(params={})=>go('palette',{selected:current,...params})
    const back=()=>open()
    const details=preview(item.palette)
    const remove=async()=>{
      if(!confirm(tr('k1243')+current+tr('k1244')))return
      await rpc('delete',{name:current,revision:item.revision,confirm:true})
      await go('palette')
    }
    const apply=async()=>{
      if(!confirm(tr('k1245')+current+tr('k1246')))return
      const saved=await saveSettingsWithCleanup(call,{updates:{'ui.theme':current},revision:settings.revision})
      if(!saved)return
      await back()
      notify(tr('k1247'))
    }
    if(!edit)return renderPaletteViewer({show,options,names,name,active,current,item,details,open,apply,remove})
    return renderPaletteEditor({show,rpc,current,item,clone,details,open,back})
  }
})()
