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
export const SETTINGS_CONTROL_CLASS = 'w-[200px]'

/**
 * 窄一档的那一列：语音引擎页的「识别语言」和它下面「识别测试」的两个按钮共用，左右边都对齐。
 * 选项只有「自动 / 中文 / 英文」这类短词，200px 显得空，用户 2026-12-21 要求和下面两个按钮一样宽。
 */
export const SETTINGS_COMPACT_CONTROL_CLASS = 'w-44'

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
      <div className="mt-7 space-y-10">{children}</div>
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
    // shrink-0 + nowrap：窗口窄、右侧操作区又宽时，标题不能被挤成一个字一行（操作区自己换行）
    <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
      <Icon className="h-[18px] w-[18px] shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden />
      <h2 id={id} className="text-base font-medium leading-6 text-muted-foreground">{title}</h2>
    </div>
  )
}

/**
 * 一组设置。
 * - `description`：整组共用的一句说明（比如快捷键组的「按 Esc 取消」），放在标题下面。
 * - `beside`：紧跟标题的一句状态（关于页的「已是最新版本」）。
 * - `action`：标题右侧的小控件（如润色模式的提示词语言）。
 * - `bare`：内容本身已经是卡片列表时不套面板，避免卡片套卡片。
 */
export function SettingsGroup({
  icon,
  title,
  description,
  beside,
  action,
  bare = false,
  children,
}: {
  icon?: LucideIcon
  /** 不传标题：页面的第一组和页标题说的是同一件事时（「AI 整理」页的第一组），只留那条线 */
  title?: string
  description?: ReactNode
  beside?: ReactNode
  action?: ReactNode
  bare?: boolean
  children: ReactNode
}) {
  const headingId = useId()
  return (
    <section aria-labelledby={title ? headingId : undefined}>
      {title && icon && (
        <div className="mb-4 flex min-h-7 flex-wrap items-center justify-between gap-x-4 gap-y-2">
          {beside ? (
            <div className="flex min-w-0 flex-wrap items-center gap-x-3">
              <GroupHeading id={headingId} icon={icon} title={title} />
              {beside}
            </div>
          ) : (
            <GroupHeading id={headingId} icon={icon} title={title} />
          )}
          {action && <div className="min-w-0">{action}</div>}
        </div>
      )}
      {/* 组的说明放在分割线下面、12px：原来紧贴在标题下面，和标题都是灰字、字号又接近，
          用户 2026-12-19 说分不出哪个是标题。现在标题和说明之间隔着一条线，字号差两档。
          bare 的组（内容是一排卡片）原来标题下没有线，为此也补上，所有组一个样。 */}
      {bare ? (
        // 内容本身就是一排卡片：不再套框，也不画线（2026-12-21 起普通组装进框里，这里再画线就成了孤零零一条）
        <div>
          {description && <p className="mb-3 text-xs leading-relaxed text-muted-foreground">{description}</p>}
          {children}
        </div>
      ) : (
        <SettingsPanel>
          {description && <p className="pb-1 pt-2 text-xs leading-relaxed text-muted-foreground">{description}</p>}
          {children}
        </SettingsPanel>
      )}
    </section>
  )
}

/**
 * 设置页里的分隔线颜色。用全局 border 色的 60%：100% 的 border 在白底上偏重，
 * 用户 2026-12 对比 Typeless 说「我们的分割线太醒目」。设置页里新加的线都用这个。
 */
export const SETTINGS_DIVIDER = 'border-divider'

/**
 * 一组里的行装进一个圆角框，框线用分割线的颜色（和历史记录每天那张卡片同一种），行与行之间不画线。
 * 历史：最早每行之间都有线，用户 2026-12 嫌分割线太多；改成只在组标题下画一条线、不套框（照 Typeless），
 * 用户 2026-12-21 看了一天说各页都看不惯，在对比页上选了方案 B（A 无框 / B 细框 / C 灰底 / D 卡片色框）。
 */
const SETTINGS_PANEL_CLASS = cn('rounded-xl border px-5 py-1', SETTINGS_DIVIDER)

export function SettingsPanel({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn(SETTINGS_PANEL_CLASS, className)}>{children}</div>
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
  bare = false,
  children,
}: {
  icon: LucideIcon
  title: string
  summary: string
  defaultOpen?: boolean
  /** 里面是几个各自带框的 SettingsPanel，外面不再套一层 */
  bare?: boolean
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
        className="group mb-4 flex min-h-7 w-full items-center gap-3 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <GroupHeading id={headingId} icon={icon} title={title} />
        {!open && <span className="min-w-0 truncate text-xs text-muted-foreground">{summary}</span>}
        <ChevronDown
          className={cn('ml-auto h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:text-foreground', open && 'rotate-180')}
          aria-hidden
        />
      </button>
      {/* 展开后和普通组一样装进框里（2026-12-21 方案 B）。原来是不画线直接列行：「高级设置下面不需要分割线」 */}
      {open && <div id={panelId} className={bare ? 'space-y-3' : SETTINGS_PANEL_CLASS}>{children}</div>}
    </section>
  )
}

/**
 * 面板里的一行：左边名称和说明，右边控件。
 * - `wideControl`：控件占统一的那一列宽（下拉框、快捷键框、成对按钮）；开关之类不传。
 * - `compactControl`：占窄一档的那一列（SETTINGS_COMPACT_CONTROL_CLASS），上下相邻的几行要一起用才对得齐。
 * - `hideControl`：设置读回之前先隐藏控件（pitfalls 11：先画默认值再跳成已保存值会闪一下）。
 *   用内联 style，不用 Tailwind 的 invisible 类。
 * - `pinInfo`：标题后的 ⓘ 一直显示，不等鼠标移上来。只给用户必须知道的说明用（服务地址：公共服务器不保证一直可用）。
 * - `children`：这一行下面的附加内容（提示、展开的子设置），和这一行算作一个整体。
 */
export function SettingsRow({
  title,
  titleId,
  description,
  control,
  wideControl = false,
  compactControl = false,
  hideControl = false,
  muted = false,
  pinInfo = false,
  children,
}: {
  title: ReactNode
  titleId?: string
  description?: ReactNode
  control?: ReactNode
  wideControl?: boolean
  compactControl?: boolean
  hideControl?: boolean
  muted?: boolean
  pinInfo?: boolean
  children?: ReactNode
}) {
  return (
    // 说明必须比标题小一档（12 对 14）。试过照 Typeless 把两者都做成 14px：微软雅黑下深色的标题反而显得比灰色的说明小，
    // 用户 2026-12-19 说「标题比下面的描述还小，非常奇怪」。别再把说明调到和标题一样大。
    // 方案 D（用户 2026-12-20 在对比页上选的）：行上下各 14px，说明 13px。
    // 标题后面的 ⓘ 平时不显示，鼠标移到这一行才出来：每行都挂一个小圆圈很碎，Typeless 一个都没有；
    // 但里面的说明不能删（用户说过删了遇到问题没处查），所以留着、只是平时收起来。
    <div
      className={cn(
        'group/row py-3.5',
        !pinInfo && '[&_.lucide-info]:opacity-0 [&_.lucide-info]:transition-opacity hover:[&_.lucide-info]:opacity-100 focus-within:[&_.lucide-info]:opacity-100',
      )}
    >
      <div className="flex items-center justify-between gap-6">
        <div className="min-w-0 flex-1">
          <div id={titleId} className={cn('text-sm font-medium leading-5', muted && 'text-muted-foreground')}>{title}</div>
          {description && <div className="mt-1 text-note text-muted-foreground">{description}</div>}
        </div>
        {control && (
          <div
            className={cn(
              'flex shrink-0 items-center justify-end',
              wideControl && SETTINGS_CONTROL_CLASS,
              compactControl && SETTINGS_COMPACT_CONTROL_CLASS,
            )}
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
