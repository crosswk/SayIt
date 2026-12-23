import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { getPageBeforeSettings } from '@/lib/pageBeforeSettings'
import { BarChart3, Database, Settings, Stethoscope, Palette, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useBackdropDismiss } from '@/hooks/useBackdropDismiss'
import GeneralSettingsPage from './GeneralSettingsPage'
import AppearancePage from './AppearancePage'
import PersonalizationPage from './PersonalizationPage'
import DiagnosticsPage from './DiagnosticsPage'
import DataBackupPage from './DataBackupPage'
import type { TranslationKey } from '@/i18n'
import { useT } from '@/i18n/useT'
import { iconButtonClass } from '@/components/ui/icon-button'
import { isShortcutCaptureActive } from '@/services/webviewKeyboardFallback'

type SettingsView = 'general' | 'appearance' | 'data' | 'personalization' | 'diagnostics'

interface SettingsMenuItem {
  id: SettingsView
  icon: typeof Settings
  labelKey: TranslationKey
}

const menuItems: SettingsMenuItem[] = [
  { id: 'general', icon: Settings, labelKey: 'settingsNav.general' },
  { id: 'appearance', icon: Palette, labelKey: 'settingsNav.appearance' },
  // 历史 / 音频 / 日志保留和备份 2026-12 从常规页拆出来：一般只设一次，混在常规页里反而难找
  { id: 'data', icon: Database, labelKey: 'settingsNav.data' },
  { id: 'personalization', icon: BarChart3, labelKey: 'settingsNav.personalization' },
  { id: 'diagnostics', icon: Stethoscope, labelKey: 'settingsNav.diagnostics' },
]

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** 设置弹窗上面还盖着别的东西（二级弹窗、取色面板、展开的下拉）：这时的 Esc 是给它的 */
function hasLayerAbove(panel: HTMLElement | null): boolean {
  if (document.querySelector('[aria-haspopup="listbox"][aria-expanded="true"]')) return true
  return [...document.querySelectorAll('[role="dialog"], .fixed.inset-0')]
    .some((el) => el !== panel && !el.contains(panel))
}

export default function SettingsDialog() {
  const t = useT()
  const navigate = useNavigate()
  // 可以指定打开哪一页（「新功能」卡片跳到外观页用）
  const requestedView = (useLocation().state as { view?: SettingsView } | null)?.view
  const [activeView, setActiveView] = useState<SettingsView>(requestedView ?? 'general')

  // 从哪一页打开的就回哪一页
  const handleClose = () => {
    navigate(getPageBeforeSettings())
  }

  // Esc 关闭。挂在 window 的捕获阶段、先于别的监听判断：二级弹窗自己处理完 Esc 就卸载了，
  // 等轮到这里再看，已经分不清刚才上面有没有东西。
  const panelRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef(handleClose)
  closeRef.current = handleClose
  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null
    panelRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      const panel = panelRef.current
      if (event.key === 'Escape') {
        if (isShortcutCaptureActive() || hasLayerAbove(panel)) return
        event.preventDefault()
        event.stopPropagation()
        closeRef.current()
        return
      }
      if (event.key !== 'Tab' || !panel || hasLayerAbove(panel)) return
      // 焦点留在弹窗里，不跑到背后的侧栏上
      const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)]
        .filter((el) => el.getClientRects().length > 0 && el.tabIndex >= 0)
      if (items.length === 0) return
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      if (event.shiftKey && (active === first || active === panel || !panel.contains(active))) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (active === last || !panel.contains(active))) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      previouslyFocused?.focus?.()
    }
  }, [])

  const backdropDismiss = useBackdropDismiss(handleClose)

  return (
    <div
      // 从标题栏（h-10）下面开始盖：盖住标题栏的话，最小化、关闭窗口都点不到，点窗口的 × 关掉的是设置
      className="fixed inset-x-0 bottom-0 top-10 z-50 flex items-center justify-center bg-black/40"
      {...backdropDismiss}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={t('nav.settings')}
        tabIndex={-1}
        className="relative flex h-[85vh] w-[90vw] max-w-6xl overflow-hidden rounded-xl bg-background shadow-2xl outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 关闭按钮 */}
        <button
          onClick={handleClose}
          className={iconButtonClass('sm', 'absolute right-3 top-3 z-10 outline-none focus-visible:ring-2 focus-visible:ring-ring')}
          aria-label={t('window.close')}
        >
          <X className="h-4 w-4" />
        </button>

        {/* 左侧菜单 */}
        <div className="w-48 border-r border-border bg-card py-8">
          <div className="space-y-0.5 px-3">
            {menuItems.map(({ id, icon: Icon, labelKey }) => (
              <button
                key={id}
                onClick={() => setActiveView(id)}
                aria-current={activeView === id ? 'page' : undefined}
                className={cn(
                  'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-all',
                  activeView === id
                    ? 'bg-accent font-medium text-foreground'
                    : 'text-muted-foreground hover:bg-accent/40 hover:text-foreground',
                )}
              >
                <Icon className="h-[18px] w-[18px] shrink-0" />
                <span>{t(labelKey)}</span>
              </button>
            ))}
          </div>
        </div>

        {/* 右侧内容区 */}
        <div className="custom-scrollbar flex-1 overflow-y-auto">
          {activeView === 'general' && <GeneralSettingsPage />}
          {activeView === 'appearance' && <AppearancePage />}
          {activeView === 'data' && <DataBackupPage />}
          {activeView === 'personalization' && <PersonalizationPage />}
          {activeView === 'diagnostics' && <DiagnosticsPage />}
        </div>
      </div>
    </div>
  )
}
