// Renders share.html to client/src/features/whatsNew/share-{zh,en}.jpg, the long picture people can pass on.
//
//   node server/site/build.mjs                        the pictures in it come from the built home page
//   cd client && npx vite --port 1499 --strictPort    and the app window from client/dev-preview
//   node server/site/make-share.mjs [zh] [en]
//
// Drives Edge over its debugging port and waits for the page to say it is ready. --screenshot with a virtual
// clock was tried first and took the picture with half the images missing.
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const web = path.join(here, '..', 'web')
const out = path.join(here, '..', '..', 'client', 'src', 'features', 'whatsNew')
const edge = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p))
const appUrl = (lang) => `http://localhost:1499/dev-preview/index.html?theme=light&lang=${lang === 'zh' ? 'zh-CN' : 'en'}&showcase#/ai-instructions`
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const extra = { '/__share': ['.html', fs.readFileSync(path.join(here, 'share.html'))] }
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0])
  const file = path.join(web, p.endsWith('/') ? `${p}index.html` : p)
  const [ext, body] = extra[p] ?? (file.startsWith(web) && fs.existsSync(file) ? [path.extname(file), fs.readFileSync(file)] : [])
  if (!body) return res.writeHead(404).end()
  res.writeHead(200, { 'Content-Type': TYPES[ext] ?? 'application/octet-stream' }).end(body)
}).listen(0, '127.0.0.1')
await new Promise((r) => server.once('listening', r))
const base = `http://127.0.0.1:${server.address().port}`

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sayit-share-'))
const browser = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--hide-scrollbars', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' })
let send
try {
  const portFile = path.join(profile, 'DevToolsActivePort')
  for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await sleep(100)
  await sleep(200)
  const port = fs.readFileSync(portFile, 'utf8').split('\n')[0]
  const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page')
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((r) => ws.addEventListener('open', r))
  const waiting = new Map()
  let id = 0
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    waiting.get(m.id)?.(m.error ? Promise.reject(new Error(m.error.message)) : m.result)
    waiting.delete(m.id)
  })
  send = (method, params = {}) => new Promise((r) => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })) })

  // Opens a page and waits until `ready` (an expression in it) is true.
  const open = async (url, width, height, ready) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1.5, mobile: false })
    await send('Page.navigate', { url })
    for (let i = 0; i < 150; i++) {
      await sleep(200)
      const { result } = await send('Runtime.evaluate', { expression: ready })
      if (result.value) return result.value
    }
    const why = await send('Runtime.evaluate', { expression: '[...document.images].filter((i) => !i.naturalWidth).map((i) => i.src).join(" ")' })
    throw new Error(`${url} never got ready. Missing pictures: ${why.result.value || 'none'}`)
  }
  const shoot = async (params) => Buffer.from((await send('Page.captureScreenshot', params)).data, 'base64')

  for (const lang of process.argv.slice(2).length ? process.argv.slice(2) : ['zh', 'en']) {
    await open(appUrl(lang), 1000, 680, '!!document.querySelector("main h1") && document.readyState === "complete"')
    await sleep(1500) // switches and pills settle
    extra[`/__app-${lang}.png`] = ['.png', await shoot({ format: 'png' })]
    const height = await open(`${base}/__share?lang=${lang}`, 720, 1000, 'Number(document.body?.dataset.height || 0)')
    await send('Emulation.setDeviceMetricsOverride', { width: 720, height, deviceScaleFactor: 1.5, mobile: false })
    await sleep(500)
    const file = path.join(out, `share-${lang}.jpg`)
    fs.writeFileSync(file, await shoot({ format: 'jpeg', quality: 86 }))
    console.log(`share-${lang}.jpg  ${720 * 1.5} x ${height * 1.5}  ${Math.round(fs.statSync(file).size / 1024)} KB`)
  }
} finally {
  await Promise.race([send?.('Browser.close').catch(() => {}), sleep(1500)])
  spawnSync('taskkill', ['/PID', String(browser.pid), '/T', '/F'])
  await sleep(300)
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  server.closeAllConnections()
  server.close()
}
process.exit(process.exitCode ?? 0)
