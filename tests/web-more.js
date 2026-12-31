// The overflow menu is portalled by DSH into the iCode document.
export const entries={settings:'iCode 设置',tools:'DSH 工具',hooks:'钩子记录',debug:'调试事件',diagnostics:'日志',guide:'指南'}
export async function chooseMore(ic,id){
  await ic.locator('.di-more').click()
  const list=ic.locator('.di-more-list')
  await list.getByText(entries[id],{exact:true}).click()
  await list.waitFor({state:'hidden'})
}
