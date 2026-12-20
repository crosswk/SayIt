import type { ThemeDefinition } from './types'
import { t } from '@/i18n'

/**
 * 默认亮色主题 — 简洁黑白灰
 * 干净的无色调设计，经典 shadcn/ui 风格
 */
const light: ThemeDefinition = {
  id: 'light',
  get name() { return t('theme.light') },
  isDark: false,
  previewColors: {
    bg: '#ffffff',
    sidebar: '#ffffff',
    primary: '#1c1c1c',
    accent: '#f5f5f5',
  },
  vars: {
    // 基础色 — 纯净黑白灰
    '--background': '0 0% 100%',
    '--foreground': '0 0% 8%',
    '--card': '0 0% 100%',
    '--card-foreground': '0 0% 8%',
    '--primary': '0 0% 11%',
    '--primary-foreground': '0 0% 98%',
    '--secondary': '0 0% 96%',
    '--secondary-foreground': '0 0% 11%',
    '--muted': '0 0% 96%',
    '--muted-foreground': '0 0% 45%',
    '--accent': '0 0% 96%',
    '--accent-foreground': '0 0% 11%',
    '--destructive': '0 84.2% 60.2%',
    '--destructive-foreground': '0 0% 98%',
    '--destructive-strong': '0 74% 46%',   // 白底 5.6:1
    '--border': '0 0% 91%',
    '--input': '0 0% 91%',
    '--ring': '0 0% 11%',
    '--radius': '0.5rem',

    // 区域色
    '--sidebar-bg': '0 0% 100%',
    '--sidebar-border': '0 0% 91%',
    '--sidebar-item-active-bg': '0 0% 96%',
    '--sidebar-item-hover-bg': '0 0% 97.5%',
    '--sidebar-text': '0 0% 45%',
    '--sidebar-text-active': '0 0% 8%',
    '--titlebar-bg': '0 0% 100%',
    '--titlebar-text': '0 0% 45%',
    '--titlebar-close-hover-bg': '0 84.2% 60.2%',
    '--titlebar-close-hover-text': '0 0% 100%',

    // 表单控件
    '--input-bg': '0 0% 100%',
    '--input-border': '0 0% 91%',
    '--input-focus-border': '0 0% 11%',
    '--input-focus-ring': '0 0% 11%',
    '--input-placeholder': '0 0% 64%',

    // 层级色（规范见 .kiro/design/app-ui.md）：弱文字只用于占位符、禁用、装饰性图标；
    // 分割线比控件边框淡一档；panel 是浅灰面板的底色
    '--faint-foreground': '0 0% 62%',
    '--divider': '0 0% 94.5%',
    '--panel': '0 0% 98%',

    // 状态色（-strong 为白底上达标的文字色，见 types.ts 的说明）
    '--success': '142 76% 36%',
    '--success-foreground': '0 0% 100%',
    '--success-strong': '142 72% 29%',     // 白底 5.1:1
    '--warning': '38 92% 50%',
    '--warning-foreground': '0 0% 100%',
    '--warning-strong': '32 95% 34%',      // 白底 5.0:1
    '--info': '199 89% 48%',
    '--info-foreground': '0 0% 100%',
    '--info-strong': '199 89% 33%',        // 白底 5.4:1
  },
}

export default light
