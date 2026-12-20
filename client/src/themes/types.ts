/** 主题系统类型定义 */

/** 全局语义 CSS 变量 — 所有主题必须提供 */
export interface ThemeVars {
  // 基础色
  '--background': string
  '--foreground': string
  '--card': string
  '--card-foreground': string
  '--primary': string
  '--primary-foreground': string
  '--secondary': string
  '--secondary-foreground': string
  '--muted': string
  '--muted-foreground': string
  '--accent': string
  '--accent-foreground': string
  '--destructive': string
  '--destructive-foreground': string
  '--border': string
  '--input': string
  '--ring': string
  '--radius': string

  // 区域色
  '--sidebar-bg': string
  '--sidebar-border': string
  '--sidebar-item-active-bg': string
  '--sidebar-item-hover-bg': string
  '--sidebar-text': string
  '--sidebar-text-active': string
  '--titlebar-bg': string
  '--titlebar-text': string
  '--titlebar-close-hover-bg': string
  '--titlebar-close-hover-text': string

  // 表单控件
  '--input-bg': string
  '--input-border': string
  '--input-focus-border': string
  '--input-focus-ring': string
  '--input-placeholder': string

  // 层级色：文字三级（foreground / muted-foreground / faint-foreground），
  // 线两级（border 给控件和卡片，divider 给分割线），panel 是浅灰面板底色。
  // 页面里不要再用 text-faint、border-divider、bg-panel 这类带透明度的写法，
  // 用 text-faint、border-divider、bg-panel（scripts/check-ui.mjs 会拦）。
  '--faint-foreground': string
  '--divider': string
  '--panel': string

  // 状态色
  //
  // 每种状态有三个变量，用途不同，别混用：
  //   --xxx              色块本体（圆点、进度条填充、10% 淡底）
  //   --xxx-foreground   压在色块本体上的文字
  //   --xxx-strong       直接画在页面/卡片底色上的**文字**颜色
  //
  // 为什么要有 -strong：--success/--warning/--info 这类中等明度的彩色在浅色主题的
  // 白底上对比度只有 2~3.3:1，远低于正文 4.5:1 的要求（`text-warning` 那句
  // 「模型尚未下载」曾经是全卡最不可读的一行）。-strong 是同色相压暗/提亮到达标
  // 的版本，只用于文字与描边。
  '--success': string
  '--success-foreground': string
  '--success-strong': string
  '--warning': string
  '--warning-foreground': string
  '--warning-strong': string
  '--info': string
  '--info-foreground': string
  '--info-strong': string
  '--destructive-strong': string
}

/** 主题扩展变量 — 主题独有的特色变量（可选） */
export type ThemeExtras = Record<string, string>

/** 主题字体配置（可选） */
export interface ThemeFonts {
  /** body 正文字体 */
  body?: string
  /** 等宽字体 */
  mono?: string
}

/** 主题定义 */
export interface ThemeDefinition {
  /** 唯一标识 */
  id: string
  /** 显示名称 */
  name: string
  /** 是否为暗色主题（控制 Tailwind dark: 前缀） */
  isDark: boolean
  /** 预览色（用于设置页面的主题选择器） */
  previewColors: {
    bg: string
    sidebar: string
    primary: string
    accent: string
  }
  /** 全局 CSS 变量 */
  vars: ThemeVars
  /** 主题独有的扩展变量 */
  extras?: ThemeExtras
  /** 主题字体（不设置则使用全局默认字体） */
  fonts?: ThemeFonts
}

/** 主题 ID 类型 */
export type ThemeId = 'light' | 'dark' | 'claude'
