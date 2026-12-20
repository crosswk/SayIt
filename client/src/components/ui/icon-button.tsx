// 只有图标的按钮（刷新、打开文件夹、删除、关闭……）。
//
// 原来都是手写的 <button>：有的 p-1、有的 p-1.5、有的 h-7 w-7，hover 底色和聚焦环也不齐，
// 还经常忘了 aria-label。这里 label 是必填的，同时当作悬停提示。

import * as React from 'react'
import { cn } from '@/lib/utils'

export interface IconButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> {
  /** 无障碍名称，同时是悬停提示 */
  label: string
  /** sm 28px（默认，行内）；md 32px（和输入框、按钮并排时） */
  size?: 'sm' | 'md'
  /** danger：删除类操作，hover 时变红 */
  tone?: 'default' | 'danger'
}

/**
 * 只要类名的场合用这个（按钮外面还包着别的组件、或者是个 <a>）。
 * xs 24px：卡片角上、列表行里那种很挤的位置；sm 28px；md 32px。
 */
export function iconButtonClass(size: 'xs' | 'sm' | 'md' = 'sm', className?: string): string {
  return cn(
    'inline-flex shrink-0 items-center justify-center text-muted-foreground outline-none transition-colors',
    'hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50',
    size === 'xs' ? 'h-6 w-6 rounded' : size === 'sm' ? 'h-7 w-7 rounded-md' : 'h-8 w-8 rounded-md',
    className,
  )
}

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ label, size = 'sm', tone = 'default', className, children, title, ...props }, ref) => (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={title ?? label}
      className={iconButtonClass(
        size,
        cn('[&_svg]:h-4 [&_svg]:w-4', tone === 'danger' && 'hover:bg-destructive/10 hover:text-destructive-strong', className),
      )}
      {...props}
    >
      {children}
    </button>
  ),
)
IconButton.displayName = 'IconButton'
