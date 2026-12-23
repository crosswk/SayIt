// 重新生成 README 配图和配置指南里的应用截图。用 dev-preview 的假数据（?showcase）在无头 Edge 里
// 渲染真实页面并截图，界面改版后重跑即可，不用手工截图。
//
//   先起 vite：在 client/ 下 `npx vite --port 1499 --strictPort`（tauri dev 开着时 1420 也行）
//   README 配图：node dev-preview/readme-shots.mjs [http://localhost:1499] [--only=history-zh]
//              → docs/images/readme/{home,voice-engine,ai-cleanup,ai-providers,history,appearance}-{zh,en}.png
//   配置指南：  node dev-preview/readme-shots.mjs --guides
//              → docs/images/ai/sayit-config-deepseek-api.png、docs/images/asr/sayit-config-asr.png（带红框和步骤编号）
//   换主题复查：node dev-preview/readme-shots.mjs --theme=dark --out=<目录>（不碰 docs，截到别处看）
//
// 窗口按应用默认的 1120x768（tauri.conf.json）、2 倍像素截。以前用过 920x640，图里字大一些，
// 但比例和用户打开软件看到的不一样，看着别扭（用户 2026-12-24）。字小的问题交给 README：
// 图片不写 width，按 GitHub 正文栏的全宽显示。
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const docs = path.resolve(here, '../../docs/images')
const argv = process.argv.slice(2)
const flag = (name) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const base = (argv.find((a) => !a.startsWith('--')) || 'http://localhost:1499').replace(/\/$/, '')
const only = flag('only')?.split(',')
const theme = flag('theme') || 'light'
const customOut = flag('out')
const guides = argv.includes('--guides')
const W = 1120
const H = 768

// 页面里用的小工具：按文字找元素、往受控输入框里填值、画红框和编号。
// 找元素取面积最小的那个：外层容器的 textContent 常常和里面的按钮一模一样。
const HELPERS = `(() => {
  const visible = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  window.__byText = (text, { scope = 'body', starts = false, maxLeft, minLeft } = {}) => {
    const roots = [...document.querySelectorAll(scope)]
    const hits = roots.flatMap((r) => [...r.querySelectorAll('*')]).filter((e) => {
      const t = (e.textContent || '').trim()
      if (!(starts ? t.startsWith(text) : t === text) || !visible(e)) return false
      const r = e.getBoundingClientRect()
      return (maxLeft === undefined || r.left <= maxLeft) && (minLeft === undefined || r.left >= minLeft)
    })
    const area = (e) => { const r = e.getBoundingClientRect(); return r.width * r.height }
    return hits.sort((a, b) => area(a) - area(b))[0] || null
  }
  window.__inputAfter = (label) => [...document.querySelectorAll('input, textarea')].find((i) => visible(i) && (label.compareDocumentPosition(i) & Node.DOCUMENT_POSITION_FOLLOWING))
  window.__fill = (input, value) => {
    const proto = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  window.__mark = (els, n, pad = 4) => {
    els = els.filter(Boolean)
    if (!els.length) return 'mark ' + n + ': nothing'
    const rs = els.map((e) => e.getBoundingClientRect())
    const x1 = Math.min(...rs.map((r) => r.left)) - pad, y1 = Math.min(...rs.map((r) => r.top)) - pad
    const x2 = Math.max(...rs.map((r) => r.right)) + pad, y2 = Math.max(...rs.map((r) => r.bottom)) + pad
    const box = document.createElement('div')
    box.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483646;border:2px solid #ef4444;border-radius:6px;' +
      'left:' + x1 + 'px;top:' + y1 + 'px;width:' + (x2 - x1) + 'px;height:' + (y2 - y1) + 'px'
    const dot = document.createElement('div')
    dot.textContent = String(n)
    dot.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;width:22px;height:22px;border-radius:50%;background:#ef4444;color:#fff;' +
      'font:600 13px/22px Segoe UI,sans-serif;text-align:center;box-shadow:0 0 0 2px #fff;left:' + (x1 - 11) + 'px;top:' + (y1 - 11) + 'px'
    document.body.append(box, dot)
    return 'marked ' + n
  }
  return 'helpers'
})()`

const clickText = (re) => `(() => {
  const el = [...document.querySelectorAll('button, a, [role=button]')].find((b) => ${re}.test((b.textContent || '').trim()))
  if (!el) return 'not found: ' + ${JSON.stringify(String(re))}
  el.click(); return 'clicked'
})()`

// 截图里没有系统窗口边框，白底页面在 GitHub 白底上会和背景连成一片，补一圈细边。
const frame = `(() => {
  const d = document.createElement('div')
  d.style.cssText = 'position:fixed;inset:0;border:1px solid rgba(0,0,0,.14);pointer-events:none;z-index:2147483647'
  document.body.appendChild(d); return 'framed'
})()`

const PAGES = [
  { name: 'home', route: '/' },
  // 本地模式：其余几页已经是云 API 的卡片，这张放本地模型清单，三种模式才都露面
  { name: 'voice-engine', route: '/voice-engine', query: '&mode=local' },
  { name: 'ai-cleanup', route: '/ai-instructions' },
  { name: 'ai-providers', route: '/ai-service' },
  { name: 'history', route: '/history', eval: [`(() => { const b = document.querySelector('main [aria-expanded="false"]'); if (!b) return 'no row'; b.click(); return 'expanded' })()`] },
  { name: 'appearance', route: '/settings', eval: [clickText('/^(外观|Appearance)$/')] },
]
const LANGS = [
  { suffix: 'zh', lang: 'zh-CN' },
  { suffix: 'en', lang: 'en' },
]

// 两份配置指南（只有中文版）里的应用截图。密钥是假的，输入框本来就显示成圆点。
const SIDEBAR = 'maxLeft: 200'
const GUIDES = [
  {
    out: path.join(docs, 'ai', 'sayit-config-deepseek-api.png'),
    route: '/ai-service',
    eval: [
      clickText('/^新建服务$/'),
      `(() => { const l = __byText('API Key', { scope: '[role=dialog]' }); __fill(__inputAfter(l), 'sk-0d3f9a7c2b6e4185a9c0e7d2b4f1a8c3'); return 'key' })()`,
      `__mark([__byText('AI 服务', { ${SIDEBAR} })], 1)`,
      `__mark([__byText('新建服务', { minLeft: 200 })], 2)`,
      `__mark([__byText('供应商', { scope: '[role=dialog]' }), __byText('可以一次填多个', { scope: '[role=dialog]', starts: true })], 3, 8)`,
      `__mark([__byText('保存并测试', { scope: '[role=dialog]' })], 4)`,
    ],
  },
  {
    out: path.join(docs, 'asr', 'sayit-config-asr.png'),
    route: '/voice-engine',
    eval: [
      clickText('/^新建服务$/'),
      clickText('/^旧版控制台$/'),
      `(() => {
        const d = '[role=dialog]'
        const id = __byText('App ID', { scope: d }) || __byText('APP ID', { scope: d })
        const tok = __byText('Access Token', { scope: d })
        if (!id || !tok) return 'labels not found'
        __fill(__inputAfter(id), '8160421151'); __fill(__inputAfter(tok), 'YIT4kq0aUNXgHmTW9kwsQZt3dwBM')
        return 'filled'
      })()`,
      `__mark([__byText('语音引擎', { ${SIDEBAR} })], 1)`,
      // 「云 API 模式」那张卡被弹窗盖住了，不标；指南正文里写了先切到云 API 模式（「新建服务」只在这个模式下有）
      `__mark([__byText('新建服务', { minLeft: 200 })], 2)`,
      `(() => { const d = '[role=dialog]'; const tok = __byText('Access Token', { scope: d }); return __mark([__byText('供应商', { scope: d }), tok && __inputAfter(tok)], 3, 8) })()`,
      `__mark([__byText('保存', { scope: '[role=dialog]' })], 4)`,
    ],
  },
]

const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find((p) => fs.existsSync(p))
if (!edge) { console.log('Microsoft Edge not found'); process.exit(1) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function shoot(url, out, evals) {
  // 每张图一个新的 user-data-dir：同一个目录连着截第二张会静默不出图
  const port = 9300 + Math.floor(Math.random() * 500)
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'readme-shot-'))
  const proc = spawn(edge, ['--headless=new', '--hide-scrollbars', '--force-color-profile=srgb', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' })
  let ws
  let seq = 0
  const pending = new Map()
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })
  try {
    let target
    for (let i = 0; i < 60 && !target; i++) {
      try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page')?.webSocketDebuggerUrl } catch { }
      if (!target) await sleep(200)
    }
    ws = new WebSocket(target)
    await new Promise((r) => ws.addEventListener('open', r, { once: true }))
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data)
      const p = msg.id && pending.get(msg.id)
      if (p) { pending.delete(msg.id); msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result) }
    })
    await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 2, mobile: false })
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    await send('Page.enable')
    await send('Page.navigate', { url })
    await sleep(3500)
    const notes = []
    for (const expression of [HELPERS, ...evals, frame]) {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true })
      notes.push(r.exceptionDetails ? `EXC ${r.exceptionDetails.exception?.description?.split('\n')[0] || ''}` : String(r.result?.value))
      await sleep(700)
    }
    const shot = await send('Page.captureScreenshot', { format: 'png' })
    fs.mkdirSync(path.dirname(out), { recursive: true })
    fs.writeFileSync(out, Buffer.from(shot.data, 'base64'))
    console.log(`OK ${path.basename(out)} (${notes.slice(1).join(', ')})`)
  } catch (e) {
    console.log(`ERROR ${path.basename(out)} ${e.message}`)
    process.exitCode = 1
  } finally {
    // 只调 proc.kill() 在 Windows 上只结束启动进程，渲染、GPU 等子进程会留下来一直占 CPU（攒多了整机卡死）。
    // 先让浏览器自己退，再把进程树清掉。
    try { await Promise.race([send('Browser.close'), sleep(1500)]) } catch { }
    try { ws && ws.close() } catch { }
    try { execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' }) } catch { /* 已经退干净了 */ }
    await sleep(600)
    try { fs.rmSync(prof, { recursive: true, force: true }) } catch { }
  }
}

if (guides) {
  for (const g of GUIDES) {
    await shoot(`${base}/dev-preview/index.html?theme=light&lang=zh-CN&showcase#${g.route}`, g.out, g.eval)
  }
} else {
  const outDir = customOut ? path.resolve(customOut) : path.join(docs, 'readme')
  for (const { suffix, lang } of LANGS) {
    for (const page of PAGES) {
      const name = `${page.name}-${suffix}`
      if (only && !only.includes(name)) continue
      const url = `${base}/dev-preview/index.html?theme=${theme}&lang=${lang}&showcase${page.query || ''}#${page.route}`
      await shoot(url, path.join(outDir, `${name}.png`), page.eval || [])
    }
  }
}
