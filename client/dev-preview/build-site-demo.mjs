// 把 dev-preview（真实前端 + 假 IPC）打包成官网「软件界面演示」那一块用的静态页，输出到 server/web/app-demo/。
// 官网用 iframe 嵌它，所以界面永远和应用一致；界面改版后、部署官网前重跑一次：
//
//   在 client/ 下：node dev-preview/build-site-demo.mjs
//
// 页面地址：/app-demo/index.html?lang=zh-CN|en&theme=light&showcase#/voice-engine（参数见 mock.ts）。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const here = path.dirname(fileURLToPath(import.meta.url))
const client = path.resolve(here, '..')
const outDir = path.resolve(client, '../server/web/app-demo')

await build({
  root: client,
  configFile: path.join(client, 'vite.config.ts'),
  // 相对路径：页面挂在 /app-demo/ 下，资源跟着它走
  base: './',
  logLevel: 'warn',
  build: {
    outDir,
    emptyOutDir: true,
    // 只要演示页；主窗口、悬浮窗、更新提示那几个入口这里用不到
    rollupOptions: { input: { index: path.join(here, 'index.html') } },
  },
})

// vite 按相对 root 的路径输出 html（app-demo/dev-preview/index.html），挪到 app-demo/index.html，
// 里面的资源引用是 ../assets/...，跟着改成 ./assets/...
const nested = path.join(outDir, 'dev-preview', 'index.html')
const html = fs.readFileSync(nested, 'utf8').replaceAll('../assets/', './assets/')
fs.writeFileSync(path.join(outDir, 'index.html'), html)
fs.rmSync(path.join(outDir, 'dev-preview'), { recursive: true, force: true })

const files = fs.readdirSync(path.join(outDir, 'assets'))
const total = files.reduce((n, f) => n + fs.statSync(path.join(outDir, 'assets', f)).size, 0)
console.log(`app-demo: ${files.length} assets, ${(total / 1024).toFixed(0)} KB -> ${path.relative(process.cwd(), outDir)}`)
