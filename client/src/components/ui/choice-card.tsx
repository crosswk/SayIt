// 「从几个里选一个」的卡片：工作模式、主题、润色模式、AI 服务、云服务、本地模型。
//
// 选中态全站只有这一种画法：白底、主色边框。原来六个文件各写一份，
// 语音引擎页是整圈黑框、本地模型是 50% 边框 + 3% 底，放在一起看不出是同一种东西。
// 选中不能只靠颜色：调用方要同时给 aria-checked / aria-pressed，卡片里放一个对勾。

import * as React from 'react'
import { cn } from '@/lib/utils'
import { CheckCircle2 } from 'lucide-react'

/** 只要类名的场合（卡片本身是 div、里面另有按钮）用这个。 */
export function choiceCardClass(selected: boolean, className?: string): string {
  return cn(
    'rounded-xl border text-left outline-none transition-colors',
    'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
    'disabled:pointer-events-none disabled:opacity-50',
    // 选中：卡片保持白底，只把边框换成主色，别的什么都不加。试过两种都被用户否了（2026-12）：
    // 「淡边框 + 5% 主色底」是一块灰；「深边框 + 外面一圈淡环」像背后有个印子。
    selected
      ? 'border-primary bg-card'
      : 'border-border bg-card hover:border-foreground/20 hover:bg-accent/40',
    className,
  )
}

/**
 * 选中标记：绿色的圆圈对勾，放在卡片标题前面。全站「这张卡在用」只用这一个图标
 * （工作模式、AI 服务、云服务、主题、本地模型、润色模式）。用户 2026-12-19：选中的标记要统一，不要有的绿有的黑、有的是胶囊。
 * label：读屏和悬停提示用的「使用中」。
 */
export function SelectedCheck({ label, className }: { label?: string; className?: string }) {
  return (
    <span className="inline-flex shrink-0" title={label}>
      <CheckCircle2 className={cn('h-4 w-4 text-success-strong', className)} aria-hidden />
      {label && <span className="sr-only">{label}</span>}
    </span>
  )
}

export interface ChoiceCardProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'role'> {
  selected: boolean
  /** radio：互斥的一组（外层要有 role="radiogroup"）；toggle：单独可开关的卡片 */
  kind?: 'radio' | 'toggle'
}

export const ChoiceCard = React.forwardRef<HTMLButtonElement, ChoiceCardProps>(
  ({ selected, kind = 'radio', className, children, ...props }, ref) => (
    <button
      ref={ref}
      type="button"
      {...(kind === 'radio' ? { role: 'radio', 'aria-checked': selected } : { 'aria-pressed': selected })}
      className={choiceCardClass(selected, cn('p-4', className))}
      {...props}
    >
      {children}
    </button>
  ),
)
ChoiceCard.displayName = 'ChoiceCard'
