// 预览页不许真的联网：它也被嵌在官网（/app-demo/），访客在演示里点「发送反馈」「提交纠错」
// 若真发出去，就是一条条进了生产库的假反馈。所以 fetch 一律在本地应答，写操作假装成功。
// 只拦 http(s) 的绝对地址和 /api、/healthz；vite 的模块加载不走 fetch，不受影响。
const realFetch = window.fetch.bind(window)

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  const isNetwork = /^https?:\/\//.test(url) && !url.startsWith(location.origin + '/app-demo/') && !url.includes('/dev-preview/')
  if (!isNetwork && !/\/(api|healthz)/.test(url)) return realFetch(input, init)
  await new Promise((r) => setTimeout(r, 300))
  if (url.includes('/healthz')) return json({ status: 'ok', asr: true, llm: true })
  if (url.includes('/api/notice')) return json({})
  if (url.includes('/manifest')) return json({}, 404)
  // 模板市场：演示里只有官方那几个模板，投稿假装成功但不留下
  if (url.includes('/api/preset-templates')) return json({ items: [] })
  if ((init?.method || 'GET').toUpperCase() !== 'GET') return json({ ok: true, id: 'demo' })
  return json({}, 404)
}

export { }
