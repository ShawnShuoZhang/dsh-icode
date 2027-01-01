import test from 'node:test'
import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {runtime} from './runtime.js'

const CJK=/[\u3400-\u9fff]/u
const hasCJK = value => CJK.test(typeof value === 'string' ? value : JSON.stringify(value))
const runPython=promisify(execFile)

// Resolve what the real native system branch returns on this host (en on the
// hosted English runner, zh-Hans on the local Chinese system), and also simulate
// both native branches in a clean Python process via a temporary OS-locale
// patch. No product hook or host-locale assumption is involved.
async function nativeDefaultProbe(fx,mode){
  const script=join(import.meta.dirname,'fixtures','i18n_defaults.py')
  const result=await runPython(fx.env.DSH_ICODE_PYTHON,['-I','-B','-X','utf8',script,mode],{
    env:fx.env,cwd:fx.cwd,windowsHide:true,timeout:30000,
  })
  return result.stdout.trim()
}

// Send the backend worker protocol directly, without the browser-side locale
// bridge attaching a top-level locale. This tests the documented transport
// forms (top-level msg.locale, args.locale, args.request.locale) and the
// persisted ui.locale fallback independently of frontend state.
function protocolCall(worker,method,args={},top={}){
  const id=randomUUID(),pending=Promise.withResolvers()
  worker.pending.set(id,pending)
  worker.write({kind:'call',method,args,id,...top})
  return pending.promise
}


async function setup(t){
  const rt=await runtime(t)
  const {sessionId:id}=await protocolCall(rt.worker,'session/create',{cwd:rt.fx.cwd})
  const call=(method,args={},top={})=>protocolCall(rt.worker,method,args,top)
  return {rt,id,call}
}

// Real iCode 0.43 Localizer en/zh, backend locale resolution, persisted
// ui.locale fallback, settings labels, guide/man manuals and editor labels.
test('RM-F04-I18N-01 M3/M4: real Localizer en/zh, request locale, persisted ui.locale, settings/manuals/guides/drafts',async t=>{
  const {rt,id,call}=await setup(t)
  const {fx}=rt
  const nativeDefault=await nativeDefaultProbe(fx,'actual')
  assert.ok(nativeDefault==='en'||nativeDefault==='zh-Hans','native system default must be one of the two real catalogs: '+nativeDefault)
  assert.match(await nativeDefaultProbe(fx,'simulate'),/native default en\/zh simulated checks passed/)

  // Top-level worker message locale is accepted for backend/info; unsupported
  // DSH locales (ja/es/fr/de/ru/pt) fall back to English, never to Chinese.
  const enInfo=await call('backend/info',{}, {locale:'en'})
  assert.equal(enInfo.locale,'en')
  assert.match(enInfo.compatibility.message,/compatibility checks passed/i)
  assert.equal(hasCJK(enInfo.compatibility.message),false)
  const zhInfo=await call('backend/info',{}, {locale:'zh-Hans'})
  assert.equal(zhInfo.locale,'zh-Hans')
  assert.match(zhInfo.compatibility.message,/兼容探测通过/)
  for(const locale of ['ja','es','fr','de','ru','pt','xx-unknown']){
    const info=await call('backend/info',{}, {locale})
    assert.equal(info.locale,'en',locale+' must fall back to en')
    assert.equal(hasCJK(info.compatibility.message),false)
  }
  // Without an explicit locale or persisted override the backend follows the
  // real native system branch: en on an English system, zh-Hans on a Chinese
  // system. Never hardcode either host outcome; the message must match it and
  // an English default must not leak Chinese.
  const defaultInfo=await call('backend/info',{})
  assert.equal(defaultInfo.locale,nativeDefault)
  if(nativeDefault==='en'){
    assert.match(defaultInfo.compatibility.message,/compatibility checks passed/i)
    assert.equal(hasCJK(defaultInfo.compatibility.message),false)
  }else assert.match(defaultInfo.compatibility.message,/兼容探测通过/)
  const defaultSettings=await call('config/settings',{sessionId:id})
  if(nativeDefault==='en'){
    assert.equal(defaultSettings.fields.every(field=>!hasCJK(field.label)&&!hasCJK(field.searchLabel||'')),true)
    assert.equal(defaultSettings.fields.find(f=>f.key==='notifications.enabled').label,'Enable notifications')
  }else{
    assert.equal(defaultSettings.fields.find(f=>f.key==='notifications.enabled').label,'启用通知')
    assert.ok(defaultSettings.fields.some(field=>hasCJK(field.label)))
  }

  // Settings labels come from Localizer(current), not a fixed zh-Hans bundle.
  const settingsEn=await call('config/settings',{sessionId:id,locale:'en'})
  assert.equal(settingsEn.fields.every(field=>!hasCJK(field.label)&&!hasCJK(field.searchLabel||'')),true)
  assert.equal(settingsEn.fields.find(f=>f.key==='notifications.enabled').label,'Enable notifications')
  const settingsZh=await call('config/settings',{sessionId:id,locale:'zh-Hans'})
  assert.equal(settingsZh.fields.find(f=>f.key==='notifications.enabled').label,'启用通知')
  assert.ok(settingsZh.fields.some(field=>hasCJK(field.label)))

  // Persisted ui.locale (written by /language in t49) drives requests without
  // an explicit locale. The request locale wins transiently and is not saved.
  const savedEn=await call('config/saveSettings',{sessionId:id,updates:{'ui.locale':'en'},confirm:true,
    revision:settingsZh.revision,locale:'en'})
  assert.ok(savedEn)
  const persistedEnSettings=await call('config/settings',{sessionId:id})
  assert.equal(persistedEnSettings.fields.find(f=>f.key==='notifications.enabled').label,'Enable notifications')
  assert.equal((await call('backend/info',{})).locale,'en')
  const transientZh=await call('config/settings',{sessionId:id,locale:'zh-Hans'})
  assert.equal(transientZh.fields.find(f=>f.key==='notifications.enabled').label,'启用通知')
  assert.equal((await call('config/settings',{sessionId:id})).fields.find(f=>f.key==='notifications.enabled').label,'Enable notifications')
  const savedZh=await call('config/saveSettings',{sessionId:id,updates:{'ui.locale':'zh-Hans'},confirm:true,
    revision:persistedEnSettings.revision,locale:'zh-Hans'})
  assert.ok(savedZh)
  assert.equal((await call('config/settings',{sessionId:id})).fields.find(f=>f.key==='notifications.enabled').label,'启用通知')

  // Native guide docs: real en/zh catalogs, unsupported locale -> en.
  const guideEn=await call('icode/guide',{locale:'en'})
  assert.equal(guideEn.locale,'en')
  assert.equal(guideEn.items.length,39)
  assert.equal(hasCJK(guideEn.items),false)
  const guideZh=await call('icode/guide',{locale:'zh-Hans'})
  assert.equal(guideZh.locale,'zh-Hans')
  assert.ok(guideZh.items.some(item=>hasCJK(item.title)))
  const zhGuideBody=await call('icode/guide',{locale:'zh-Hans',id:guideZh.items.find(item=>hasCJK(item.title)).id})
  assert.ok(zhGuideBody.body.length>0)
  assert.equal(hasCJK(zhGuideBody.body),true)
  for(const item of guideEn.items){
    const full=await call('icode/guide',{locale:'en',id:item.id})
    assert.ok(full.body.length>0,item.id)
    if(item.id==='agent_profile_reference'){
      // Native upstream en guide explicitly lists the alias example 代码检查
      // beside docs-v2/code.review. It is an identifier example, allowed as a
      // proper alias token; no other Chinese may appear.
      const chunks=[...new Set(full.body.match(/[㐀-鿿]+/g)||[])]
      assert.deepEqual(chunks,['代码检查'])
      assert.match(full.body,/Aliases such as `docs-v2`, `code\.review` and `代码检查` are valid/)
    }else assert.equal(hasCJK(full.body),false,item.id+' English guide body leaked Chinese')
  }
  const guideJa=await call('icode/guide',{locale:'ja'})
  assert.equal(guideJa.locale,'en')
  assert.equal(hasCJK(guideJa.items),false)

  // Native 28-command manual rendered through Localizer: native MessageRefs no
  // longer bypass the catalog via format_message; plugin metadata translated.
  const manualEn=await call('icode/manual',{locale:'en'})
  assert.equal(manualEn.commands.length,28)
  assert.equal(hasCJK(manualEn.commands),false)
  assert.equal(hasCJK(manualEn.extra),false)
  const workflowEn=manualEn.commands.find(c=>c.name==='workflow')
  assert.match(workflowEn.body,/^\/workflow — /)
  assert.match(workflowEn.body,/Usage: \/workflow/)
  assert.match(workflowEn.body,/native command metadata/)
  const manualZh=await call('icode/manual',{locale:'zh-Hans'})
  assert.ok(manualZh.commands.some(c=>hasCJK(c.description)&&hasCJK(c.body)))
  assert.match(manualZh.commands.find(c=>c.name==='man').description,/查看命令手册/)
  assert.match(manualZh.commands.find(c=>c.name==='workflow').body,/用法：\/workflow/)

  // Catalog includes aliases (quit/cd/config/details) and shortcut metadata.
  const listEn=await call('commands/list',{locale:'en'})
  assert.equal(hasCJK(listEn),false)
  assert.match(listEn.find(row=>row.name==='quit').description,/^\/exit · Leave iCode and return to DSH/)
  assert.match(listEn.find(row=>row.name==='man').input.hint,/^Command name$/)
  const listZh=await call('commands/list',{locale:'zh-Hans'})
  assert.ok(listZh.some(row=>hasCJK(row.description)))
  assert.match(listZh.find(row=>row.name==='quit').description,/离开 iCode/)

  // Command notices and command-level errors follow the active locale.
  await rt.chat(id,'hello-i18n')
  const execute=(line,locale)=>call('commands/execute',{sessionId:id,line,locale})
  assert.equal((await execute('/rename en-title','en')).result.ui.notice,'Session renamed')
  assert.equal((await execute('/rename zh-title','zh-Hans')).result.ui.notice,'会话已重命名')
  assert.equal((await execute('/permission manual','en')).result.ui.notice,'iCode approval mode · manual')
  assert.equal((await execute('/permission manual','zh-Hans')).result.ui.notice,'iCode 审批模式 · manual')
  assert.equal((await execute('/reload','en')).result.ui.notice,'iCode configuration reloaded')
  const errEn=(await execute('/copy bogus','en')).result
  assert.equal(errEn.kind,'error')
  assert.equal(errEn.text,'Usage: /copy [user|agent] [count|all] or /copy all')
  assert.equal(hasCJK(errEn.text),false)
  const errZh=(await execute('/copy bogus','zh-Hans')).result
  assert.equal(errZh.text,'用法 /copy [user|agent] [条数|all] 或 /copy all')
  const missingEn=(await execute('/no-such-shortcut','en')).result
  assert.equal(missingEn.kind,'error')
  assert.match(missingEn.text,/shortcut is no longer available/i)
  assert.equal(hasCJK(missingEn.text),false)

  // Native draft keymap labels use the actual Localizer bundle.
  const edit=args=>call('icode/editor',{sessionId:id,...args})
  const enVim=await edit({locale:'en',mode:'vim',text:'abc',cursor:0,anchor:0})
  assert.equal(enVim.label,'Normal')
  await edit({token:enVim.token,close:true})
  const zhVim=await edit({locale:'zh-Hans',mode:'vim',text:'abc',cursor:0,anchor:0})
  assert.equal(zhVim.label,'普通')
  await edit({token:zhVim.token,close:true})

  // Errors across config/validation and guide/task text surfaces are localized;
  // zh-Hans keeps the original Chinese.
  const settings=await call('config/settings',{sessionId:id})
  await assert.rejects(call('config/saveSettings',{sessionId:id,locale:'en',revision:settings.revision,confirm:true,
    updates:{'notifications.enabled':'not-a-bool','approval.default_mode':'made-up'}}),error=>{
    assert.equal(hasCJK(error.message),false,error.message)
    return /^iCode rejected this settings change · /.test(error.message)&&/notifications\.enabled \(EXPECTED_BOOL\)/.test(error.message)
  })
  await assert.rejects(call('config/saveSettings',{sessionId:id,locale:'en',revision:settings.revision,confirm:true,
    updates:{'not.a.setting':true}}),/There are invalid or duplicate settings/)
  await assert.rejects(call('config/saveSettings',{sessionId:id,locale:'zh-Hans',revision:settings.revision,confirm:true,
    updates:{'approval.default_mode':'made-up'}}),/iCode 拒绝此次设置变更 · approval\.default_mode/)
  await assert.rejects(call('config/saveSettings',{sessionId:id,locale:'zh-Hans',revision:settings.revision,confirm:true,
    updates:{'not.a.setting':true}}),/有无效或重复的设置项/)
  await assert.rejects(call('icode/guide',{locale:'en',id:'../other'}),/Guide topic does not exist/)
  await assert.rejects(call('icode/guide',{locale:'zh-Hans',id:'../other'}),/帮助主题不存在/)
  await assert.rejects(call('icode/taskText',{locale:'en',data:Buffer.from(' ').toString('base64')}),/Provide a text file containing the task content\.$/) 
  await assert.rejects(call('icode/taskText',{locale:'en',data:Buffer.alloc(1024*1024+1).toString('base64')}),/exceeds 1 MiB/)
  await assert.rejects(call('icode/taskText',{locale:'zh-Hans',data:Buffer.from(' ').toString('base64')}),/请提供包含任务内容的文本文件。$/) 
  await assert.rejects(call('icode/taskText',{locale:'zh-Hans',data:Buffer.alloc(1024*1024+1).toString('base64')}),/任务文件超过 1 MiB。/)
  await assert.rejects(call('icode/usage',{locale:'en',start:'2027-02-01',end:'2027-01-01'}),/Start date cannot be later/)
  await assert.rejects(call('icode/usage',{locale:'zh-Hans',start:'2027-02-01',end:'2027-01-01'}),/开始日期不能晚于结束日期/)
})

// Approval frame/errors, ask_user validation, buddy fallback, export roles and
// real iCode Localizer MessageRefs on a live session.
test('RM-F04-I18N-01 M3/M5: approvals, question validation, buddy, export and native reply localized en vs zh',async t=>{
  const {rt,id,call}=await setup(t)
  const {fx,worker}=rt
  await rt.chat(id,'seed-i18n')
  writeFileSync(join(fx.cwd,'example.md'),'before\n')
  fx.model.actions=[{trigger:'native-edit-en-i18n',name:'write_file',args:{path:'example.md',content:'after\n',overwrite:true}}]
  // Approval frame reason prefix is plugin-owned; at manual mode it stays the
  // native iCode tool summary, while subsequent rejections use localized text.
  await worker.call('session/prompt',{locale:'en',request:{sessionId:id,requestId:crypto.randomUUID(),mode:'queue',content:[{type:'text',text:'native-edit-en-i18n'}]}})
  const approval=await rt.take(e=>e.event==='approval/request','approval-en')
  const reason=approval.event?.data?.request?.reason ?? approval.request?.reason
  assert.match(reason,/^iCode · write_file · /)
  assert.equal(hasCJK(reason),false)
  const [pending]=await call('session/requests',{sessionId:id,locale:'en'})
  assert.equal(pending.tool,'write_file')
  const respondEn=await call('session/respond',{sessionId:id,key:pending.key,approve:true,locale:'en'})
  assert.equal(typeof respondEn.remaining,'number')
  await rt.done(id)
  await assert.rejects(call('session/respond',{sessionId:id,key:pending.key,approve:true,locale:'en'}),/The current request expired or was handled by another window/)
  await assert.rejects(call('session/respond',{sessionId:id,key:pending.key,approve:true,locale:'zh-Hans'}),/当前请求已过期或已由其他窗口处理/)

  // Question validation shares native format; user-visible rejection is localized.
  await rt.prompt(id,'question-test')
  const question=await rt.take(e=>e.event==='user-questions/request','question-i18n')
  await assert.rejects(call('session/respond',{sessionId:id,key:question.eventId,locale:'en',answers:[]}),error=>{
    assert.equal(hasCJK(error.message),false,error.message)
    return /^Invalid answers:/.test(error.message)
  })
  await assert.rejects(call('session/respond',{sessionId:id,key:question.eventId,locale:'zh-Hans',answers:[]}),/回答不合法/)
  const answered=await call('session/respond',{sessionId:id,key:question.eventId,locale:'en',answers:[{values:['Amber']}]})
  assert.equal(answered.remaining,0)
  await rt.done(id)

  // Export roles and petting fallback are plugin-owned strings.
  const exportEn=await call('session/export',{sessionId:id,locale:'en'})
  assert.match(exportEn,/## User\n/)
  assert.match(exportEn,/## Assistant\n/)
  assert.equal(exportEn.includes('## 用户'),false)
  assert.equal(exportEn.includes('## 助手'),false)
  const exportZh=await call('session/export',{sessionId:id,locale:'zh-Hans'})
  assert.match(exportZh,/## 用户\n/)
  assert.match(exportZh,/## 助手\n/)

  // Native Localizer renders buddy commands/cards; quiet petting disclosure is ours.
  const hatchEn=await call('icode/buddy',{sessionId:id,locale:'en',args:'hatch'})
  assert.ok(hatchEn.name)
  const petEn=await call('icode/buddy',{sessionId:id,locale:'en',args:'pet',quiet:true})
  assert.equal(petEn.message,'Petting recorded; the buddy is muted.')
  const petZh=await call('icode/buddy',{sessionId:id,locale:'zh-Hans',args:'pet',quiet:true})
  assert.equal(petZh.message,'已记录抚摸，伙伴已静音。')
  const hatchZh=await call('icode/buddy',{sessionId:id,locale:'zh-Hans',args:''})
  assert.ok(hatchZh.name)
  // Native Localizer-backed personality/description replies are English in en,
  // Chinese in zh-Hans (native MessageRefs, never a fixed Localizer).
  assert.ok(hatchEn.persona)
  assert.equal(hasCJK(hatchEn.persona),false)
  assert.ok(hasCJK(hatchZh.persona))
})
