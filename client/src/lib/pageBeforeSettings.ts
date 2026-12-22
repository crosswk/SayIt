// 打开设置之前在哪一页。设置是一个路由（/settings），但看起来是盖在主界面上的弹窗，
// 关掉它应该回到原来那一页，而不是一律跳回首页。
// 不用 navigate(-1)：托盘、应用菜单可能连着触发两次「打开设置」，退一步还是设置页。

let page = '/'

export function rememberPageBeforeSettings(pathname: string) {
  if (pathname !== '/settings') page = pathname
}

export function getPageBeforeSettings(): string {
  return page
}
