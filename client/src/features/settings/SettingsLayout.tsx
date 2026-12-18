// 设置类页面的排版骨架：分组标题 + 一行一个设置，行与行之间一条细线。
//
// 起因（用户 2026-12）：原来一个设置一张卡片，常规页 11 张、AI 整理页 5 张，
// 历史记录、音频保留、开机自启各占一张，看不出哪些是一类，也找不到重点。
// 改成按用途分组，右侧控件统一一列宽，上下对得齐。
//
// 分组本身**不画边框、不加底色**，只靠标题、间距和分隔线（和 Typeless、Codex 一样）。
// 第一版给每组套了一块圆角面板，用户看了说卡片还是太多、不够简洁（2026-12），别加回去。
// 真正需要卡片的只有「从几个里选一个」的东西（模型、服务、润色模式、主题），用 bare 分组直接排。

import { useId, useState, type ReactNode } from 'react'
import { ChevronDown, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * 右侧控件列的宽度：下拉框、快捷键框、成对的按钮都用它，上下对齐。开关不占这一列，靠右即可。
 * 这一列里的控件统一 h-8、12px 字（Select / Button 的 sm 尺寸）：h-9、14px 和左边 14px 的标题
 * 一样重，用户 2026-12 嫌「框都大了一点」。新加控件照这个尺寸来，别混用。
 */
export const SETTINGS_CONTROL_CLASS = 'w-48'

/**
 * 页面宽度：和「热词」页一致（max-w-4xl）。主页面（AI 整理、语音引擎、AI 供应商……）和设置弹窗里的页面
 * 都用这一个值；中间有一版改成了 max-w-3xl，几页宽窄不一，用户 2026-12 指出。
 */
export const SETTINGS_PAGE_WIDTH = 'max-w-4xl'

/** 行里、组标题上的小按钮（测试、新建、导出……）。h-7、12px 字：h-9 的按钮比旁边 14px 的标题还重 */
export const SETTINGS_SMALL_BUTTON = 'h-7 gap-1.5 px-2.5 text-xs'

/** 设置弹窗里一页的外框：标题 + 若干分组。 */
export function SettingsPage({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <div className={cn('mx-auto p-8', SETTINGS_PAGE_WIDTH)}>
      <h1 className="text-2xl font-semibold">{title}</h1>
      {description && <p className="mt-1.5 text-sm text-muted-foreground">{description}</p>}
      <div className="mt-7 space-y-9">{children}</div>
    </div>
  )
}

/**
 * 组标题用灰色、比行标题大一号、不加粗（Typeless 是 16px / 500 / 三级文字色）。
 * 上一版是 14px 加粗的黑字：一页五六个组，每个组标题都比下面的设置项更抢眼，
 * 页面读起来是一排黑标题而不是一列设置。标题退到灰色，黑字只留给设置项本身。
 */
function GroupHeading({ id, icon: Icon, title }: { id: string; icon: LucideIcon; title: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Icon className="h-[18px] w-[18px] shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden />
      <h2 id={id} className="text-[15px] font-medium leading-6 text-muted-foreground">{title}</h2>
    </div>
  )
}

/**
 * 一组设置。
 * - `description`：整组共用的一句说明（比如快捷键组的「按 Esc 取消」），放在标题下面。
 * - `action`：标题右侧的小控件（如润色模式的提示词语言）。
 * - `bare`：内容本身已经是卡片列表时不套面板，避免卡片套卡片。
 */
export function SettingsGroup({
  icon,
  title,
  description,
  action,
  bare = false,
  children,
}: {
  icon: LucideIcon
  title: string
  description?: ReactNode
  action?: ReactNode
  bare?: boolean
  children: ReactNode
}) {
  const headingId = useId()
  return (
    <section aria-labelledby={headingId}>
      <div className="mb-3 flex min-h-7 items-center justify-between gap-4">
        <GroupHeading id={headingId} icon={icon} title={title} />
        {action && <div className="shrink-0">{action}</div>}
      </div>
      {description && <p className="-mt-1.5 mb-3 text-xs leading-relaxed text-muted-foreground">{description}</p>}
      {bare ? children : <SettingsPanel>{children}</SettingsPanel>}
    </section>
  )
}

/**
 * 设置页里的分隔线颜色。用全局 border 色的 60%：100% 的 border 在白底上偏重，
 * 用户 2026-12 对比 Typeless 说「我们的分割线太醒目」。设置页里新加的线都用这个。
 */
export const SETTINGS_DIVIDER = 'border-border/60'

/**
 * 一组里的行：只在组标题下面画一条线，行与行之间靠间距分开（和 Typeless 一样）。
 * 上一版每行之间都有线、组的上下也各一条，用户 2026-12 嫌分割线太多。
 */
export function SettingsPanel({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('border-t pt-1', SETTINGS_DIVIDER, className)}>{children}</div>
}

/**
 * 可以收起的一组（AI 整理页的「高级」）。收起时标题后面跟一行摘要，告诉用户里面有什么，
 * 不用点开就知道要找的设置在不在这里。
 */
export function SettingsCollapsibleGroup({
  icon,
  title,
  summary,
  defaultOpen = false,
  children,
}: {
  icon: LucideIcon
  title: string
  summary: string
  defaultOpen?: boolean
  children: ReactNode
}) {
  const headingId = useId()
  const panelId = useId()
  const [open, setOpen] = useState(defaultOpen)
  return (
    <section aria-labelledby={headingId}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls={panelId}
        className="group mb-3 flex min-h-7 w-full items-center gap-3 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <GroupHeading id={headingId} icon={icon} title={title} />
        {!open && <span className="min-w-0 truncate text-xs text-muted-foreground">{summary}</span>}
        <ChevronDown
          className={cn('ml-auto h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:text-foreground', open && 'rotate-180')}
          aria-hidden
        />
      </button>
      {/* 展开后不再画线：标题本身是个按钮，已经和下面隔开了（用户 2026-12：「高级设置下面不需要分割线」） */}
      {open && <div id={panelId}>{children}</div>}
    </section>
  )
}

/**
 * 面板里的一行：左边名称和说明，右边控件。
 * - `wideControl`：控件占统一的那一列宽（下拉框、快捷键框、成对按钮）；开关之类不传。
 * - `hideControl`：设置读回之前先隐藏控件（pitfalls 11：先画默认值再跳成已保存值会闪一下）。
 *   用内联 style，不用 Tailwind 的 invisible 类。
 * - `children`：这一行下面的附加内容（提示、展开的子设置），和这一行算作一个整体。
 */
export function SettingsRow({
  title,
  titleId,
  description,
  control,
  wideControl = false,
  hideControl = false,
  muted = false,
  children,
}: {
  title: ReactNode
  titleId?: string
  description?: ReactNode
  control?: ReactNode
  wideControl?: boolean
  hideControl?: boolean
  muted?: boolean
  children?: ReactNode
}) {
  return (
    <div className="py-3">
      <div className="flex items-center justify-between gap-6">
        <div className="min-w-0 flex-1">
          <div id={titleId} className={cn('text-sm font-medium', muted && 'text-muted-foreground')}>{title}</div>
          {description && <div className="mt-1 text-xs leading-relaxed text-muted-foreground">{description}</div>}
        </div>
        {control && (
          <div
            className={cn('flex shrink-0 items-center justify-end', wideControl && SETTINGS_CONTROL_CLASS)}
            style={hideControl ? { visibility: 'hidden' } : undefined}
          >
            {control}
          </div>
        )}
      </div>
      {children && <div className="mt-3">{children}</div>}
    </div>
  )
}
