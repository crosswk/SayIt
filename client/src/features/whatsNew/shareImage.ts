// 分享长图：复制和保存。图由 server/site/make-share.mjs 从官网页面生成。

import { save } from '@tauri-apps/plugin-dialog'
import { getLocale } from '@/i18n'
import { saveImageExport } from '@/services/bridge'
import shareEn from './share-en.jpg'
import shareZh from './share-zh.jpg'

export const REPO_URL = 'https://github.com/crosswk/SayIt'

export const shareImageUrl = () => (getLocale() === 'en' ? shareEn : shareZh)

/** 剪贴板只收 PNG，先画到画布上转一次 */
async function asPng(url: string): Promise<Blob> {
  const image = new Image()
  image.src = url
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  canvas.getContext('2d')?.drawImage(image, 0, 0)
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('toBlob failed'))), 'image/png'))
}

export async function copyShareImage(): Promise<void> {
  // 直接把 Promise 交给 ClipboardItem：先等图转完再写，mac 的 WebView 会认为已经不是用户点的那一下了
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': asPng(shareImageUrl()) })])
}

/** 返回 false = 用户在保存对话框里点了取消 */
export async function saveShareImage(): Promise<boolean> {
  const path = await save({ defaultPath: 'SayIt.jpg', filters: [{ name: 'JPEG', extensions: ['jpg'] }] })
  if (!path) return false
  const bytes = new Uint8Array(await (await fetch(shareImageUrl())).arrayBuffer())
  let binary = ''
  // 一次展开几十万个参数会爆栈，分段来
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  await saveImageExport(path, btoa(binary))
  return true
}
