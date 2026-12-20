// 页面顶部：大标题 + 可选的 ⓘ、标题旁的切换、右侧操作区、标题下的一句话。
//
// 所有页面都用它，标题到正文的距离才是同一个值（28px）。原来首页、历史、热词、关于、
// 统计、诊断各写一份，间距有 16 / 24 / 32 三种。

import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { InfoTip } from './info-tip'

export function PageHeader({
  title,
  info,
  beside,
  actions,
  description,
  className,
}: {
  title: string
  /** 收在标题旁 ⓘ 里的说明 */
  info?: ReactNode
  /** 紧跟标题的控件（历史页的全部/收藏、热词页的标签） */
  beside?: ReactNode
  /** 右侧操作区（搜索框、导出按钮） */
  actions?: ReactNode
  /** 标题下面的一句话（首页的用法提示） */
  description?: ReactNode
  className?: string
}) {
  return (
    <header className={cn('mb-7', className)}>
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 items-center gap-x-4 gap-y-2">
          <div className="flex min-w-0 items-center gap-2">
            <h1 className="text-2xl font-semibold leading-8">{title}</h1>
            {info && <InfoTip content={info} label={title} />}
          </div>
          {beside}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
      {description && <div className="mt-2 text-sm text-muted-foreground">{description}</div>}
    </header>
  )
}
