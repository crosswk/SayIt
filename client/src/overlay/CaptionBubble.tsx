// 悬浮窗的实时字幕框。悬浮窗和「设置 → 外观」的预览用的是同一个组件：
// 预览原来自己抄了一份样式，字幕框改成「边出字边变宽」之后它还停在旧样子（用户 2026-12-22 指出）。

import { useRef } from 'react'
import { useT } from '@/i18n/useT'
import { prefersReducedMotion } from './pillMorph'
import { useCaptionFlow, useSmoothCaptionBox } from './smoothCaption'

/** 字幕框最多显示三行（text-sm leading-6 = 24px 一行），超出只露最新的。 */
const CAPTION_MAX_HEIGHT_PX = 72
/** 字幕框最宽多少，以及左右内边距 + 边框占的宽度（px-4 + border）。 */
export const CAPTION_MAX_WIDTH_PX = 440
const CAPTION_CHROME_PX = 34
/** 松键后字幕框淡出的时长。 */
export const CAPTION_FADE_OUT_MS = 150
/** 超过三行时最上面一行淡下去，提示前面还有字；没超过时不加，免得第一行无故发灰。 */
const CAPTION_TOP_FADE = 'linear-gradient(to bottom, rgba(0, 0, 0, 0.25), #000 26px)'

/** 只在要显示时挂载：宽度的进度跟着组件走，卸载就归零，下一次录音从头开始。 */
export function CaptionBubble({ live, text, maxWidth = CAPTION_MAX_WIDTH_PX }: {
  /** false = 正在淡出 */
  live: boolean
  text: string
  /** 预览放在设置页里，窗口窄时放不下 440，由调用方收窄 */
  maxWidth?: number
}) {
  const t = useT()
  const boxRef = useRef<HTMLDivElement | null>(null)
  const measureRef = useRef<HTMLSpanElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const hasText = text.trim().length > 0
  const target = hasText ? text : t('overlay.listening')
  // 文字和框的右边缘一起往前走，框体高度和换行上移走过渡，见 smoothCaption.ts
  const shown = useCaptionFlow(
    boxRef,
    measureRef,
    true,
    target,
    !hasText,
    maxWidth - CAPTION_CHROME_PX,
    CAPTION_CHROME_PX,
  )
  const box = useSmoothCaptionBox(contentRef, CAPTION_MAX_HEIGHT_PX, true)
  const reduceMotion = prefersReducedMotion()

  return (
    <div
      ref={boxRef}
      className="overlay-caption-enter pointer-events-none relative flex flex-col rounded-2xl border px-4 py-2.5"
      style={{
        background: 'var(--overlay-bg)',
        color: 'var(--overlay-text)',
        borderColor: 'var(--overlay-border)',
        maxWidth: `min(${maxWidth}px, calc(100vw - 24px))`,
        // 宽度由 useCaptionFlow 逐帧直接写到元素上，这里不能再写 width
        opacity: live ? 1 : 0,
        transition: reduceMotion ? undefined : `opacity ${CAPTION_FADE_OUT_MS}ms ease-out`,
      }}
    >
      {/* 宽度：开始小，右边缘跟着最新的字走、只涨不缩，到上限才换行（useCaptionFlow）。
          高度：随行数平滑长到 3 行，再往后整段文字平滑上移，只露最新内容。 */}
      <div
        className="relative overflow-hidden text-left text-sm leading-6"
        style={{
          color: hasText ? 'var(--overlay-text)' : 'var(--overlay-text-dim)',
          maxHeight: CAPTION_MAX_HEIGHT_PX,
          maskImage: box.offset < 0 ? CAPTION_TOP_FADE : undefined,
          height: box.boxHeight ?? undefined,
          transition: reduceMotion ? undefined : 'height 160ms ease-out',
        }}
      >
        {/* 量宽度用：同样的文字不换行时每个字到哪。只能放这一个文本节点。不可见、不占位 */}
        <span
          ref={measureRef}
          aria-hidden
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            visibility: 'hidden',
            whiteSpace: 'nowrap',
          }}
        >
          {target}
        </span>
        <div
          ref={contentRef}
          style={{
            // 一直按最宽时的宽度排版，断行不受框正在变宽的影响；min 兜住视口比预期窄的情况
            width: `calc(min(${maxWidth}px, 100vw - 24px) - ${CAPTION_CHROME_PX}px)`,
            transform: `translateY(${box.offset}px)`,
            transition: reduceMotion ? undefined : 'transform 160ms ease-out',
          }}
        >
          {shown}
          {hasText && (
            <span
              className="ml-0.5 inline-block h-[1.05em] w-[2px] rounded-full align-middle"
              style={{
                backgroundColor: 'var(--overlay-text)',
                animation: 'caret-blink 1.1s ease-in-out infinite',
              }}
            />
          )}
        </div>
      </div>
      {/* 底部朝下尖角：提示文字来自下方的录音胶囊 */}
      <span
        className="absolute left-1/2 h-0 w-0 -translate-x-1/2"
        style={{
          bottom: '-7px',
          borderLeft: '7px solid transparent',
          borderRight: '7px solid transparent',
          borderTop: '7px solid var(--overlay-bg)',
        }}
      />
    </div>
  )
}
