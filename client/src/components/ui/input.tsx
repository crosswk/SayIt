// 输入框与多行文本框。
//
// 为什么要有：页面里原来手写了 40 多处 <input> / <textarea>，高度有 h-8、h-9、py-1.5 三种写法，
// 有的有聚焦环有的没有，占位符颜色也各写各的。规范里控件只有 32px 和 28px 两档高度，
// 输入框统一 32px、14px 字，和旁边的按钮、下拉框同高同字号（见 .kiro/design/app-ui.md）。
//
// PasswordInput 等自己拼 <input> 的组件用 inputClass() 拿同一串类名，不要再手抄一份。

import * as React from 'react'
import { cn } from '@/lib/utils'

const FIELD_BASE =
  'w-full rounded-lg border border-input-border bg-input-bg text-foreground transition-colors ' +
  'placeholder:text-input-placeholder hover:border-foreground/20 ' +
  'focus-visible:border-input-focus-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-input-focus-ring/20 ' +
  'disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-destructive'

/** 单行输入框的类名。invalid 时调用方设 aria-invalid，不用自己换边框色。 */
export function inputClass(className?: string): string {
  // 32px 高、14px 字、8px 圆角，全站一个样（方案 D）。不要再给设置行里的输入框传 text-xs
  return cn(FIELD_BASE, 'h-8 px-3 text-sm', className)
}

/**
 * 多行文本框的类名。
 * size="lg"：写提示词这种长文本用 14px，其余（备注、补充说明）和单行输入框一样 12px。
 */
export function textareaClass(size: 'default' | 'lg' = 'default', className?: string): string {
  return cn(
    FIELD_BASE,
    'custom-scrollbar resize-y',
    size === 'lg' ? 'px-3 py-2 text-sm leading-relaxed' : 'px-2.5 py-1.5 text-xs leading-normal',
    className,
  )
}

export type InputProps = React.InputHTMLAttributes<HTMLInputElement>

export const Input = React.forwardRef<HTMLInputElement, InputProps>(({ className, type = 'text', ...props }, ref) => (
  <input ref={ref} type={type} className={inputClass(className)} {...props} />
))
Input.displayName = 'Input'

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  size?: 'default' | 'lg'
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(({ className, size = 'default', ...props }, ref) => (
  <textarea ref={ref} className={textareaClass(size, className)} {...props} />
))
Textarea.displayName = 'Textarea'
