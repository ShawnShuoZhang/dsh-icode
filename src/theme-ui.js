// Web editor for iCode terminal palettes.
(() => {
  const api=window.dshIcode
  if(!api?.isIcode)return
  const {pages,e,stack,row,card,button,action,primary,small,input,select,code,p,title,more,notify,
    jump,pre,download,field,check,columns,danger,control,filler,warn}=api.panel
  const colors={primary:'主色',secondary:'次色',accent:'强调色',foreground:'文本',
    background:'背景',surface:'内容区',panel:'面板',boost:'高亮',success:'成功',warning:'警告',error:'错误'}
  const color=(node,key,value)=>{
    if(value&&CSS.supports('color',value))node.style[key]=value
    return node
  }
  function preview(palette){
    const text=(key,label)=>color(e('span',{},label),'color',palette[key])
    const sample=e('div',{class:'di-theme-preview'},row(text('primary','iCode'),text('secondary','~/project'),
      filler(),text('accent','Agent')),row(text('success','✓ 读取文件'),text('warning','等待确认'),text('error','已取消')),
      color(e('div',{},'›  输入消息或 / 查看命令'),'backgroundColor',palette.panel))
    color(sample,'backgroundColor',palette.background)
    color(sample,'color',palette.foreground)
    return stack(sample,row(Object.entries(colors).map(([key,label])=>color(
      e('span',{class:'di-swatch',title:label+' · '+palette[key]}),'backgroundColor',palette[key]))),
      Object.values(palette).some(v=>v?.startsWith('ansi_'))?small('ANSI 颜色取决于终端配色，网页仅作近似预览。'):null)
  }
  pages.palette=async({show,call,go,selected,edit,clone})=>{
    const rpc=(action,data={})=>call('config/themes',{action,...data})
    const options=await rpc('list')
    const settings=await call('config/settings')
    const active=settings.fields.find(s=>s.key==='ui.theme').value
    const names=[...options.user,...options.builtin]
    const name=selected||active
    const current=names.includes(name)?name:options.builtin[0]
    const item=await rpc('open',{name:current})
    const open=(params={})=>go('palette',{selected:current,...params})
    const back=()=>open()
    const details=preview(item.palette)
    const remove=async()=>{
      if(!confirm('从本机删除自定义终端主题「'+current+'」？'))return
      await rpc('delete',{name:current,revision:item.revision,confirm:true})
      await go('palette')
    }
    const apply=async()=>{
      if(!confirm('将「'+current+'」设为 iCode 的用户主题？'))return
      await call('config/saveSettings',{updates:{'ui.theme':current},revision:settings.revision,confirm:true})
      await back()
      notify('已写入 iCode 终端设置。环境变量可能覆盖该选项。')
    }
    if(!edit){
      const picker=select(names.map(v=>[v,v+(options.user.includes(v)?' · 自定义':'')+(v===active?' · 当前':'')]),
        current,()=>open({selected:picker.value}))
      picker.setAttribute('aria-label','选择终端主题')
      return show(row(jump('theme','‹ 外观'),picker,filler(),current!==active?primary('应用到 iCode 终端',apply):code('当前主题')),
        name!==current?warn('未找到主题 '+name+'，已显示默认配色。'):null,
        card(title(current),details,row(action('copy','复制为新主题',()=>open({edit:true,clone:true}),{showLabel:true}),
          item.builtin?null:action('edit','编辑主题',()=>open({edit:true})),
          action('download','导出配置',()=>download(current+'.json',JSON.stringify(item.data,null,2),'application/json')),
          item.builtin||current===active?null:danger('删除主题',remove))),
        small(options.folder),options.warnings.length?more('主题加载提示',pre(options.warnings)):null,
        more('查看原始配置',pre(item.data)),p('此处修改 iCode 终端的主题。DSH 界面仍沿用外观页面的设置。'))
    }
    const nameInput=input('主题名称',clone?item.suggest:current)
    nameInput.disabled=!clone
    const dark=check('深色',item.data.dark),ansi=check('ANSI 模式',item.data.ansi)
    const inputs=Object.entries(colors).map(([key,label])=>{
      const value=input(label,item.data[key]||'')
      return {key,value,node:field(label+' · '+key,value)}
    })
    const spread=control('亮度跨度',item.data.luminosity_spread,{number:true})
    const alpha=control('文本不透明度',item.data.text_alpha,{number:true})
    const variables=control('样式变量 JSON',item.data.variables,{multi:6,json:true})
    const submit=async save=>{
      const data={dark:dark.box.checked,ansi:ansi.box.checked,variables:variables.read(),
        luminosity_spread:spread.read(),text_alpha:alpha.read()}
      for(const {key,value} of inputs)if(value.value.trim())data[key]=value.value.trim()
      const req={name:nameInput.value.trim(),revision:clone?null:item.revision,data}
      const result=await rpc('validate',req)
      details.replaceChildren(preview(result.palette))
      details.scrollIntoView({block:'nearest'})
      if(!save||!confirm('保存 iCode 自定义终端主题「'+req.name+'」？'))return
      await rpc('save',{...req,confirm:true})
      await open({selected:req.name})
    }
    show(row(button('取消',back),nameInput,button('检查配色',()=>submit(false)),primary('保存主题',()=>submit(true))),
      details,row(dark.node,ansi.node),columns(...inputs.map(x=>x.node)),
      columns(spread.node,alpha.node),variables.node)
  }
})()
