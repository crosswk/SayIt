import { useEffect, useMemo, useRef, useState } from 'react'
import { binWaveform } from '@/lib/audioWaveform'
import { formatElapsed, type RecordingPlayback } from './useRecordingPlayback'

const PLAYBACK_RATES = [0.75, 1, 1.5, 2, 2.5]

/** 播放头竖线宽（CSS px） */
const HEAD_PX = 1
/** 再安静也留 1px：平线本身就是「这里没声音」的意思，不能直接消失 */
const MIN_H_PX = 1

/**
 * 一列设备像素一个值，上沿连起来、下沿镜像回去，围成一整块填充形状。
 *
 * 用户先后否掉了 2px 柱 + 1px 间隔（像小柱子）和 1px 线 + 1px 间隔（还有空隙），
 * 要的是连续、中间没有缝的波形。点取在每列中心（x + 0.5），线段之间由抗锯齿
 * 平滑过渡；左右两端补到 0 和 W，形状正好铺满整条。
 */
function waveformShape(cols: number[], W: number, H: number, minH: number): Path2D {
  const path = new Path2D()
  const mid = H / 2
  const half = (v: number) => Math.max(minH / 2, (v * H) / 2)
  path.moveTo(0, mid - half(cols[0]))
  for (let i = 0; i < cols.length; i++) path.lineTo(i + 0.5, mid - half(cols[i]))
  path.lineTo(W, mid - half(cols[cols.length - 1]))
  path.lineTo(W, mid + half(cols[cols.length - 1]))
  for (let i = cols.length - 1; i >= 0; i--) path.lineTo(i + 0.5, mid + half(cols[i]))
  path.lineTo(0, mid + half(cols[0]))
  path.closePath()
  return path
}

/** 从 canvas 自身取颜色变量（变量会继承，主题切换后读到的就是新值） */
function cssColor(el: Element, name: string): string {
  const v = getComputedStyle(el).getPropertyValue(name).trim()
  return v ? `hsl(${v})` : '#888'
}

/**
 * 颜色用哪几个变量。播过的部分原来是主文字色（近黑），用户嫌太黑、不好看：
 * 一整块近黑在一行浅色界面里太抢眼。改成次要文字色，没播的用边框色，
 * 播放头和播过的部分同色。
 */
const PLAYED_VAR = '--muted-foreground'
const REST_VAR = '--border'
const HEAD_VAR = '--muted-foreground'

/**
 * 播放条上的音量波形 + 播放头竖线，全画在一张 canvas 上。
 *
 * 第一版用 SVG 拉伸 + clipPath 裁切 + 一个 `w-px -translate-x-1/2` 的 div 当播放头，
 * 播放时用户觉得「一闪一闪、在晃」。div 按百分比定位又平移半像素，几乎总落在半个
 * 像素上，被画成一条发虚的 2px 线，位置一变就在「实」和「虚」之间跳；SVG 的柱子
 * 也落在小数像素上被抗锯齿。（实测过 currentTime 本身是单调的，不是时间在来回跳。）
 *
 * 所以这里一律按**设备像素取整**：播放头落在整像素上，深浅分界（裁切边）也在
 * 同一个整像素上，边缘是实的，播放头没挪过一个像素时画面完全不变。
 * 第二版去掉过竖线，用户要回来了：有一根线在走，比只看深浅分界清楚。
 *
 * 开销：音量点只在第一次播放时算一次；这里每次重画是一条几百个点的路径填两遍，
 * 只在播放头跨过一个设备像素或尺寸、主题变了时才重画。
 */
function Waveform({ levels, progress }: { levels: number[]; progress: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0, dpr: 1 })
  // 换主题时颜色变量会变，要重画
  const [themeTick, setThemeTick] = useState(0)

  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setSize({ w: width, h: height, dpr: window.devicePixelRatio || 1 })
    })
    ro.observe(el)
    const mo = new MutationObserver(() => setThemeTick((n) => n + 1))
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] })
    return () => { ro.disconnect(); mo.disconnect() }
  }, [])

  // 全部按设备像素算：150% 缩放下 CSS 像素落在半个设备像素上，按 CSS 像素画会发虚
  const W = Math.round(size.w * size.dpr)
  const H = Math.round(size.h * size.dpr)
  const minH = Math.max(1, Math.round(MIN_H_PX * size.dpr))

  const shape = useMemo(() => {
    if (W === 0 || H === 0) return null
    const cols = binWaveform(levels, W)
    return cols.length > 0 ? waveformShape(cols, W, H, minH) : null
  }, [levels, W, H, minH])
  const headW = Math.max(1, Math.round(HEAD_PX * size.dpr))
  // 播放头的设备像素位置：只有它跨过一个整像素时才需要重画
  const headX = W > 0 ? Math.round(Math.min(1, Math.max(0, progress)) * (W - headW)) : 0

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !shape) return
    if (canvas.width !== W) canvas.width = W
    if (canvas.height !== H) canvas.height = H
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, W, H)
    ctx.fillStyle = cssColor(canvas, REST_VAR)
    ctx.fill(shape)
    // 播过的部分：同一个形状再填一遍，裁到播放头左边。裁切边是整像素，不会切出半透明的一列
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, headX, H)
    ctx.clip()
    ctx.fillStyle = cssColor(canvas, PLAYED_VAR)
    ctx.fill(shape)
    ctx.restore()
    ctx.fillStyle = cssColor(canvas, HEAD_VAR)
    ctx.fillRect(headX, 0, headW, H)
  }, [shape, headX, headW, W, H, themeTick])

  return <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden />
}

/**
 * 录音进度条 + 倍速。历史记录列表和「纠正识别」面板共用。
 *
 * 真正的 <input type=range> 是透明的、叠在自绘的波形（或细线和圆点）上面 ——
 * 原生 range 的样式在 WebView2 里没法调到这个细度，但键盘可达性要靠它。
 *
 * 高度固定 h-7，有没有波形都一样：「纠正识别」面板里这条一直显示着，
 * 第一次点播放时才有波形，高度要是跟着变，整个面板会往下跳一下。
 */
export function AudioProgressBar({ playback, className = '' }: { playback: RecordingPlayback; className?: string }) {
  const { currentTime, duration, playbackRate, progress, waveform, seek, changeRate } = playback
  const wave = waveform && waveform.length > 0 ? waveform : null

  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <span className="w-[72px] shrink-0 text-2xs tabular-nums text-muted-foreground">
        {formatElapsed(currentTime)} / {formatElapsed(duration)}
      </span>
      <div className="relative h-7 min-w-0 flex-1 overflow-visible">
        {wave ? (
          <Waveform levels={wave} progress={progress} />
        ) : (
          <>
            <div className="absolute left-0 right-0 top-1/2 h-px -translate-y-1/2 bg-border" />
            <div className="absolute left-0 top-1/2 h-px -translate-y-1/2 bg-foreground" style={{ width: `${progress * 100}%` }} />
            <div
              className="absolute top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-foreground bg-card shadow-sm"
              style={{ left: `${progress * 100}%` }}
            />
          </>
        )}
        <input
          type="range"
          min={0}
          max={Math.max(duration, 0.1)}
          step={0.1}
          value={Math.min(currentTime, duration || 0)}
          onChange={(e) => seek(Number(e.target.value))}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
      </div>
      <div className="flex shrink-0 gap-0.5">
        {PLAYBACK_RATES.map((rate) => (
          <button
            key={rate}
            type="button"
            onClick={() => changeRate(rate)}
            className={`rounded px-1.5 py-0.5 text-2xs transition-colors ${playbackRate === rate
              ? 'bg-foreground text-background font-medium'
              : 'text-muted-foreground hover:bg-accent'
              }`}
          >
            {rate}x
          </button>
        ))}
      </div>
    </div>
  )
}
