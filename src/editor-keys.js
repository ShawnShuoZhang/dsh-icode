// Dispatch only command strokes to iCode. Leave composition, normal typing,
// paste and browser selection in the textarea whenever the current mode permits.
(() => {
  const tr=globalThis.__DSH_ICODE_I18N__.t
  const api=window.dshIcode
  if(!api?.isIcode)return
  const {select,row,small,code,close,error}=api.panel
  const modes=[['standard',tr('k0473')],['emacs','Emacs'],['vim','Vim']]
  const emacs=new Set(('ctrl+b ctrl+f ctrl+p ctrl+n ctrl+a ctrl+e alt+b alt+f alt+< alt+> ctrl+v alt+v '+
    'ctrl+/ ctrl+_ ctrl+space ctrl+@ ctrl+g ctrl+h ctrl+d alt+d alt+w ctrl+w ctrl+k ctrl+y backspace').split(' '))
  const names={ArrowLeft:'left',ArrowRight:'right',ArrowDown:'down',ArrowUp:'up',' ':'space'}
  const NAMED_KEY=/^[A-Z][a-zA-Z0-9]+$/
  function stroke(ev){
    const printable=!!ev.key&&!NAMED_KEY.test(ev.key)&&!ev.ctrlKey&&!ev.altKey&&!ev.metaKey
    const prefix=(ev.ctrlKey?'ctrl+':'')+(ev.altKey?'alt+':'')
    const key=printable?ev.key:prefix+(names[ev.key]||ev.key.toLowerCase())
    return [key==='ctrl+_'?'ctrl+underscore':key,printable?ev.key:null]
  }

  // An explicit choice lasts for this iCode view. A new window picks up
  // ui.editor.keymap from the native settings without rewriting that file.
  let preferred
  api.panel.editorKeys=async({text,slots,save,update,call,signal,live})=>{
    const mode=select(modes)
    mode.setAttribute('aria-label',tr('k0474'))
    const status=code(''),hint=small('')
    const rpc=params=>call('icode/editor',params)
    const markers=slots.map(s=>s.marker)
    let state={},last,block,processing=false,submit=false
    const pending=[]
    const release=token=>{if(token)void rpc({token,close:true}).catch(()=>{})}
    signal.addEventListener('abort',()=>release(state.token),{once:true})
    function apply(result){
      if(!live()){release(result.token);return}
      state=result
      mode.value=result.mode
      status.hidden=!result.label
      status.textContent=result.label||''
      text.readOnly=result.acceptsText===false
      text.dataset.keymap=result.mode
      text.dataset.state=result.state||''
      hint.textContent=result.mode==='vim'?tr('k0475'):
        result.mode==='emacs'?tr('k0476'):tr('k0477')
      if(result.text!=null){text.value=result.text;update()}
      last=text.value
      block=null
      if(result.cursor!=null){
        const {cursor,anchor}=result
        // Browsers suppress the caret in a read-only textarea. Paint a
        // normal-mode Vim block without treating it as a real selection.
        if(result.mode==='vim'&&text.readOnly&&anchor===cursor&&cursor<text.value.length){
          const width=text.value.codePointAt(cursor)>65535?2:1
          block={cursor,end:cursor+width}
          text.setSelectionRange(cursor,block.end)
        }else text.setSelectionRange(Math.min(cursor,anchor),Math.max(cursor,anchor),cursor<anchor?'backward':'forward')
        const lineHeight=parseFloat(getComputedStyle(text).lineHeight)||22
        const y=(text.value.slice(0,cursor).split('\n').length-1)*lineHeight
        if(y<text.scrollTop||y+25>text.scrollTop+text.clientHeight)text.scrollTop=Math.max(0,y-text.clientHeight/2)
      }
    }
    function snapshot(){
      const back=text.selectionDirection==='backward'
      const caret=block&&text.selectionStart===block.cursor&&text.selectionEnd===block.end
      return {anchor:caret?block.cursor:back?text.selectionEnd:text.selectionStart,
        cursor:caret?block.cursor:back?text.selectionStart:text.selectionEnd,
        height:Math.max(1,Math.floor(text.clientHeight/(parseFloat(getComputedStyle(text).lineHeight)||22))),
        ...(state.token?{token:state.token}:{markers}),...(last===text.value&&state.token?{}:{text:text.value})}
    }
    async function drain(){
      if(processing)return
      processing=true
      save.disabled=true
      try{
        while(pending.length&&live()){
          // A burst such as i + text + Escape can arrive before the first
          // round trip completes. Replay these in order in the same buffer.
          const before=text.value
          const keys=[]
          let next
          if(pending[0].mode)next=pending.shift().mode
          else while(pending.length&&!pending[0].mode&&keys.length<64)keys.push(pending.shift())
          const params={...snapshot(),mode:next||(!state.token?state.mode:undefined),keys}
          let result
          try{result=await rpc(params)}catch(firstError){
            // W2/P1-05: if backend state was lost (worker restart or an old
            // build), rebuild the same keymap/cursor once instead of dropping
            // this key batch and forcing the textarea back to standard.
            const message=firstError?.message||String(firstError)
            if(!live()||!params.token||!new RegExp('\\u8fc7\\u671f|expired','i').test(message))throw firstError
            const retry={...params,mode:params.mode||state.mode||preferred||'standard',
              text:text.value,markers}
            delete retry.token
            result=await rpc(retry)
          }
          if(!live()){release(result.token);return}
          if(before!==text.value){
            release(result.token)
            throw new Error(tr('k0478'))
          }
          if(next||result.mode!==state.mode)preferred=result.mode
          apply(result)
          if(result.intent==='accept')submit=true
          if(result.intent==='cancel_immediate'||result.intent==='request_escape_cancel'){close();return}
          if(submit){pending.length=0;break}
        }
      }catch(err){
        if(live()){
          release(state.token)
          apply({mode:'standard'})
          pending.length=0
          submit=false
          error(err)
        }
      }finally{
        processing=false
        save.disabled=false
        if(live()&&submit){submit=false;save.click()}
      }
    }
    const push=item=>{pending.push(item);void drain()}
    mode.onchange=()=>{push({mode:mode.value});text.focus()}
    text.onkeydown=ev=>{
      if(ev.isComposing||ev.key==='Process'||ev.key==='Dead'||['Control','Meta','Alt','Shift'].includes(ev.key))return
      if((ev.ctrlKey||ev.metaKey)&&!ev.altKey&&(['KeyS','KeyO'].includes(ev.code)||ev.key==='Enter')){
        ev.preventDefault()
        if(processing)pending.push(['ctrl+enter',null])
        else save.click()
        return
      }
      if(ev.key==='F3'&&!ev.ctrlKey&&!ev.metaKey){
        ev.preventDefault()
        push(['f3',null])
        return
      }
      const [key,char]=stroke(ev)
      if(ev.metaKey||ev.key==='Tab')return
      if(!processing){
        if(state.mode==='standard')return
        if(state.mode==='emacs'&&!emacs.has(key))return
        const hasRealSelection=text.selectionStart!==text.selectionEnd&&
          !(block&&text.selectionStart===block.cursor&&text.selectionEnd===block.end)
        if(state.mode==='vim'&&(state.acceptsText&&key!=='escape'||key==='ctrl+c'&&hasRealSelection))return
      }
      ev.preventDefault()
      push([key,char])
    }
    text.setSelectionRange(text.value.length,text.value.length)
    try{apply(await rpc({...snapshot(),mode:preferred}))}
    catch(err){apply({mode:'standard'});if(live())error(err)}
    return row(mode,status,hint)
  }
})()
