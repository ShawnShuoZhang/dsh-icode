// Frontend i18n ownership and completeness (RM-F04-I18N-01 M1/M2/M4).
import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import test from 'node:test'
import '../src/i18n.js'
import {root} from '../scripts/dsh.js'

const i18n=globalThis.__DSH_ICODE_I18N__
const CJK=/[\u2018-\u201f\u3000-\u303f\u3400-\u9fff\uff01-\uff60\uffe0-\uffef]/

test('t49 M1/M2: every tr() key used by src resolves to complete zh/en dictionaries with zero CJK leakage in English',()=>{
  const zhKeys=Object.keys(i18n.ZH).sort(),enKeys=Object.keys(i18n.EN).sort()
  assert.deepEqual(enKeys,zhKeys,'zh/en dictionaries must carry identical key sets')
  assert.ok(zhKeys.length>=1740,'dictionary must cover all extracted visible literals, got '+zhKeys.length)
  const leaked=[]
  for(const key of enKeys){
    assert.equal(typeof i18n.EN[key],'string',key+' English value must be string')
    assert.ok(i18n.EN[key].length>0,key+' English value must not be empty')
    if(CJK.test(i18n.EN[key]))leaked.push([key,i18n.EN[key]])
  }
  assert.deepEqual(leaked,[],'English dictionary must contain no Chinese/CJK punctuation')
  assert.equal(i18n.EN.k0271,'!','internal fullwidth trigger key is not exposed in English dictionary')

  const dir=join(root,'src')
  const files=readdirSync(dir).filter(name=>name.endsWith('.js')&&name!=='i18n.js')
  const used=new Set(),raw=[]
  for(const file of files){
    const text=readFileSync(join(dir,file),'utf8')
    for(const match of text.matchAll(/tr\('([kt][0-9]{4})'/g))used.add(match[1])
    const lines=text.split(/\r?\n/)
    for(let i=0;i<lines.length;i++){
      const line=lines[i]
      if(/^\s*(?:\/\/|\*|\/\*)/.test(line))continue
      if(CJK.test(line))raw.push(file+':'+(i+1)+': '+line.trim().slice(0,160))
    }
  }
  assert.deepEqual(raw,[],'src user-visible text must be wrapped by tr() dictionary ids; raw Chinese/fullwidth literal remains')
  for(const key of used){
    assert.ok(Object.hasOwn(i18n.ZH,key),'zh dictionary missing '+key)
    assert.ok(Object.hasOwn(i18n.EN,key),'en dictionary missing '+key)
  }
  assert.ok(used.size>=1700,'source should reference translated strings, got '+used.size+' keys')
  assert.ok(used.has('k0262')&&used.has('k1506')&&used.has('k0116')&&used.has('k0001'))
})

test('t49 M4: DSH zh maps to native zh-Hans; en and every other shipped/custom locale fall back to English, never Chinese',()=>{
  for(const id of ['zh','zh-Hans','zh-Hant','zh-CN','ZH'])assert.equal(i18n.normalize(id),'zh',id)
  for(const id of ['en','en-US','ja','es','fr','de','ru','pt','pt-PT','it','custom'])assert.equal(i18n.normalize(id),'en',id)
  assert.equal(i18n.nativeLocale('zh'),'zh-Hans')
  assert.equal(i18n.nativeLocale('zh-Hans'),'zh-Hans')
  for(const id of ['en','en-US','ja','es','fr','de','ru','pt','it','custom'])assert.equal(i18n.nativeLocale(id),'en',id)
  assert.equal(i18n.translate('zh','k0116'),'iCode 设置')
  for(const id of ['en','ja','es','fr','de','ru','pt','it'])assert.equal(i18n.translate(id,'k0116'),'iCode Settings',id+' must fall back to English')
  assert.equal(i18n.translate('en','t0001',{p0:'Plugins',p1:'pluginManager/x'}),'Use the DSH tab for Plugins (the iCode tab does not provide pluginManager/x; the original DSH tab is unaffected)')
  assert.equal(i18n.translate('zh','t0001',{p0:'插件管理',p1:'pluginManager/x'}),'请在 DSH 标签使用插件管理（iCode 标签未提供 pluginManager/x；DSH 原标签不受影响）')
  // Chinese is preserved, not reduced to English.
  for(const key of ['k0262','k0613','k0866','k1270','k1415','k1577','k1660'])assert.ok(CJK.test(i18n.ZH[key]),key+' zh copy must remain Chinese')
})

test('t49 M1/M2/M4: official DSH locale register/bind drives the same dictionaries, and metadata/detail resources are complete',()=>{
  const client=readFileSync(join(root,'src/client.js'),'utf8')
  const index=readFileSync(join(root,'src/index.js'),'utf8')
  const boot=readFileSync(join(root,'src/boot.js'),'utf8')
  assert.match(client,/locale\.register\('dsh-icode',\{zh:i18n\.ZH,en:i18n\.EN\}\)/,'plugin must register through official ctx.locale.register')
  assert.match(client,/const officialT=locale\.bind\('dsh-icode'\)/,'plugin must bind official translate namespace')
  assert.match(client,/locale\.subscribe\(\(\)=>syncLocale\(locale\.getSnapshot\(\)\)\)/,'plugin must follow official locale changes')
  assert.match(index,/const scripts = \['i18n\.js',/,'runtime must load before other injected plugin scripts')
  // Frontend transport carries active native locale; it displays backend text verbatim.
  assert.match(boot,/localeArgs\(args\)/,'request must attach backend locale')
  assert.match(boot,/window\.dshIcode\.sendPrompt\(localeInit\(init\)\)/,'DSH prompt transport must attach backend locale')
  assert.match(readFileSync(join(root,'src/reports-ui.js'),'utf8'),/api\.panel\.applyLanguage\(id\)/,'/language UI must use the synchronized language action')
  assert.match(readFileSync(join(root,'src/panel.js'),'utf8'),/config\/saveSettings',\{sessionId,updates:\{'ui\.locale':native\}/,'panel must persist native ui.locale')

  const en=JSON.parse(readFileSync(join(root,'locale/en.json'),'utf8'))
  const zh=JSON.parse(readFileSync(join(root,'locale/zh.json'),'utf8'))
  assert.equal(en.meta.detail,'docs/DETAIL.en.md');assert.equal(zh.meta.detail,'docs/DETAIL.md')
  assert.equal(en.meta.fallback,undefined,'English metadata must not claim zh-Hans fallback')
  assert.match(en.meta.title,/iCode backend switcher/)
  assert.match(en.meta.description,/English\/Chinese interface dictionaries|English/)
  const detail=readFileSync(join(root,'docs/DETAIL.en.md'),'utf8')
  assert.ok(detail.length>8000,'English detail must be a substantive guide, got '+detail.length)
  assert.doesNotMatch(detail,CJK,'English detail resource must not contain Chinese')
  assert.doesNotMatch(detail,/[\u3000-\u303f\uff01-\uff60\uffe0-\uffef]/,'English detail must not use CJK/fullwidth punctuation')
})
