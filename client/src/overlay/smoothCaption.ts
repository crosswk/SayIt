import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { prefersReducedMotion } from './pillMorph'

/**
 * 实时字幕的「边出字边变宽」。
 *
 * 识别结果是一阵一阵来的：本地模型每 0.3~1 秒整段重识别一次，一次多出五到十个字；
 * 云端也常常一次给一个词组。直接换上去，字幕就是一跳一跳的（2026-12 用户反馈「一卡一卡」）。
 *
 * 这里只有**一个**在动的量：前沿 x，即「全文不换行时，已经显示到第几个像素」。前沿扫过的字
 * 就显示出来，框的右边缘就停在前沿上，两者不可能错开。之前文字和框各走各的动画，三种搭配都不好：
 * 框跟着字逐个撑，速度一顿一顿；框先按档张开，字还没到就空出一截（用户：「突然多了一个空白
 * 空间」）；框慢于字，最新的字被右边缘盖住。
 *
 * 前沿用临界阻尼追新的全文宽度：速度是连续的，下一批字在半路到达时接着加速，不会停一下再起步。
 */

/** 追赶的快慢（1/秒），越大越快。12 时一批字约 0.35 秒出完，正好接上下一批。 */
const FOLLOW_RATE = 12
/** 最低速度（px/秒）。临界阻尼越靠近终点越慢，不设下限最后一个字要拖很久才出来。 */
const MIN_SPEED = 90
/** 光标占的宽度：2px 间隔 + 2px 竖线。框要比文字多留这么多。 */
const CARET_PX = 4

/** 前沿走一帧。临界阻尼的解析解，掉帧（dt 很大）时也不会冲过头。 */
export function followStep(
  x: number,
  velocity: number,
  target: number,
  dtMs: number,
): { x: number; velocity: number } {
  if (x >= target) return { x: target, velocity: 0 }
  const dt = Math.max(0, dtMs) / 1000
  const offset = x - target
  const drift = (velocity + FOLLOW_RATE * offset) * dt
  const decay = Math.exp(-FOLLOW_RATE * dt)
  const next = Math.max(target + (offset + drift) * decay, x + MIN_SPEED * dt)
  if (next >= target) return { x: target, velocity: 0 }
  return { x: next, velocity: (velocity - FOLLOW_RATE * drift) * decay }
}

/** 前沿在 x 时能完整显示几个字。`edgeOf(n)` = 前 n 个字不换行时的宽度，随 n 递增。 */
export function countRevealed(total: number, x: number, edgeOf: (n: number) => number): number {
  let lo = 0
  let hi = total
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    // 半个像素的容差：Range 量出来的是小数，前沿停在终点时不能因为舍入少显示一个字
    if (edgeOf(mid) <= x + 0.5) lo = mid
    else hi = mid - 1
  }
  return lo
}

/**
 * 让文字和字幕框一起往前走。返回这一刻该显示的文字；框的宽度直接写到 `boxRef` 上
 * （逐帧变，不值得让整个悬浮窗跟着重渲染，所以 JSX 里**不能**再给这个元素写 width）。
 *
 * - 宽度从占位文字那么宽起步，同一次录音里只涨不缩，到 `maxWidth` 后换行、不再变宽。
 * - 识别结果改了前面已经显示的字（「转入」→「转录」、补个逗号）时前沿不动，字原地换掉，
 *   不删了重打：重打会让同一句话反复「打字」，比跳一下还晃。
 *
 * `measureRef` 指向一个不换行、不占位的隐藏元素，里面**只**放 `target` 这一个文本节点。
 * `placeholder` = 现在放的是「正在聆听」，直接整句显示。
 */
export function useCaptionFlow(
  boxRef: RefObject<HTMLElement | null>,
  measureRef: RefObject<HTMLElement | null>,
  mounted: boolean,
  target: string,
  placeholder: boolean,
  /** 内容区最宽多少（px），以及框的左右内边距 + 边框。 */
  maxWidth: number,
  chrome: number,
): string {
  const [shown, setShown] = useState('')
  const motionRef = useRef({ x: 0, velocity: 0, widest: 0 })
  const frameRef = useRef<number | null>(null)

  useLayoutEffect(() => {
    const motion = motionRef.current
    const stop = () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
      frameRef.current = null
    }
    const node = measureRef.current?.firstChild
    if (!mounted || !node) {
      motion.x = 0
      motion.velocity = 0
      motion.widest = 0
      setShown('')
      return
    }

    // 按字符（不是 UTF-16 单元）数，别把 emoji 切成两半
    const ends = [0]
    for (const ch of target) ends.push(ends[ends.length - 1] + ch.length)
    const total = ends.length - 1
    const range = document.createRange()
    range.setStart(node, 0)
    const edgeOf = (n: number) => {
      if (n <= 0) return 0
      range.setEnd(node, ends[n])
      return range.getBoundingClientRect().width
    }
    const end = edgeOf(total)

    const paint = () => {
      const caret = placeholder ? 0 : CARET_PX
      const width = Math.min(maxWidth, Math.max(motion.widest, motion.x + caret))
      motion.widest = width
      if (boxRef.current) boxRef.current.style.width = `${width + chrome}px`
      setShown(target.slice(0, ends[countRevealed(total, motion.x, edgeOf)]))
    }

    if (placeholder || prefersReducedMotion()) {
      motion.x = end
      motion.velocity = 0
      paint()
      // 占位文字不算进度，真正的字从头开始出
      if (placeholder) motion.x = 0
      return
    }

    motion.x = Math.min(motion.x, end)
    paint()
    if (motion.x >= end) {
      motion.velocity = 0
      return
    }
    let last: number | null = null
    const step = (ts: number) => {
      const next = followStep(motion.x, motion.velocity, end, last === null ? 16 : ts - last)
      last = ts
      motion.x = next.x
      motion.velocity = next.velocity
      paint()
      frameRef.current = next.x < end ? requestAnimationFrame(step) : null
    }
    frameRef.current = requestAnimationFrame(step)
    return stop
  }, [boxRef, measureRef, mounted, target, placeholder, maxWidth, chrome])

  return shown
}

/**
 * 松键后让字幕框多留 `fadeMs`，好把淡出放完。
 *
 * 状态一离开 listening，streamingText 当场清空，框也跟着卸载，看着是「啪」一下没了。
 * 这里记住最后的文字，淡出期间继续显示它。`canLinger` = 当前状态允许留（处理中 / 提示）；
 * 隐藏窗口前的 blank 和新一轮的 waiting 必须立刻清掉，不然下次显示会闪出旧字幕。
 */
export function useLingeringCaption(
  live: boolean,
  text: string,
  canLinger: boolean,
  fadeMs: number,
): { mounted: boolean; text: string } {
  const [held, setHeld] = useState(false)
  const lastTextRef = useRef('')

  useEffect(() => {
    if (live) {
      lastTextRef.current = text
      setHeld(true)
    }
  }, [live, text])

  useEffect(() => {
    if (live) return
    if (!canLinger) {
      setHeld(false)
      return
    }
    const id = setTimeout(() => setHeld(false), fadeMs)
    return () => clearTimeout(id)
  }, [live, canLinger, fadeMs])

  if (live) return { mounted: true, text }
  if (held && canLinger) return { mounted: true, text: lastTextRef.current }
  return { mounted: false, text: '' }
}

/**
 * 字幕框的高度和滚动跟着内容平滑变化。
 *
 * 字幕框最多显示 `maxHeight` 高（三行），超出时只露最新的几行。原来用 flex justify-end
 * 直接贴底，每多一行，框体一下子高 24px、或者整段文字一下子往上跳一行。这里量出内容
 * 实际高度，框体高度和文字的上移都交给 CSS 过渡。返回框体高度（null = 还没量到，
 * 先按内容自然撑开）和内层该上移多少。
 */
export function useSmoothCaptionBox(
  contentRef: RefObject<HTMLElement | null>,
  maxHeight: number,
  /** 字幕框是否挂在页面上。它是条件渲染的，挂上之后才量得到。 */
  mounted: boolean,
): { boxHeight: number | null; offset: number } {
  const [contentHeight, setContentHeight] = useState<number | null>(null)

  useLayoutEffect(() => {
    const el = contentRef.current
    if (!mounted || !el) {
      setContentHeight(null)
      return
    }
    const measure = () => setContentHeight(el.scrollHeight)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [contentRef, mounted])

  if (contentHeight === null) return { boxHeight: null, offset: 0 }
  const boxHeight = Math.min(contentHeight, maxHeight)
  return { boxHeight, offset: Math.min(0, boxHeight - contentHeight) }
}
