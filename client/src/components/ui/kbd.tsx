// 键帽：正文里提到某个按键、快捷键框里显示已绑定的键，都用它。
// 原来首页和快捷键设置各写了一份，边框、底色、字号都不一样。

import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * size="text"：夹在一句话里的键帽，字号跟着那句话走（首页「按一下 右 Alt 开始口述」）。
 * 默认是 11px 的小键帽，用在快捷键框里。句子里用小键帽会比两边的字小一圈，用户 2026-12 说看着不舒服。
 */
export function Kbd({ children, className, size = 'sm' }: { children: ReactNode; className?: string; size?: 'sm' | 'text' }) {
  return (
    <kbd
      className={cn(
        // font-sans：<kbd> 默认是等宽字体，中文 Windows 上会落到宋体
        'rounded border border-border bg-muted px-1.5 font-sans text-muted-foreground',
        size === 'text'
          ? 'mx-0.5 inline-block py-px text-[1em] leading-normal'
          : 'inline-flex h-5 min-w-5 items-center justify-center align-middle text-2xs leading-none',
        className,
      )}
    >
      {children}
    </kbd>
  )
}
