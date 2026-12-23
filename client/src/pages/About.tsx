import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { ChevronRight, CirclePlay, Github, Loader2, RefreshCw } from 'lucide-react'
import { open as shellOpen } from '@tauri-apps/plugin-shell'
import { getAutoUpdateState, onAutoUpdateChange, checkForUpdateNow, installPendingUpdate, type AutoUpdateState } from '@/features/update/autoUpdate'
import { RELEASE_HIGHLIGHTS } from '@/features/update/releaseHighlights'
import appIcon from '@/assets/icon-128.png'
import { BrandWordmark } from '@/components/ui/brand-wordmark'
import { getLocale, t } from '@/i18n'
import { useT } from '@/i18n/useT'
import { PageHeader } from '@/components/ui/page-header'
import { Tooltip } from '@/components/ui/tooltip'
import { WhatsNewDialog } from '@/features/whatsNew/WhatsNewDialog'
import { WHATS_NEW, canReplayWhatsNew } from '@/features/whatsNew/whatsNew'
import { SettingsGroup } from '@/features/settings/SettingsLayout'

const currentVersion = __APP_VERSION__

const REPO_URL = 'https://github.com/crosswk/SayIt'
const RELEASES_URL = `${REPO_URL}/releases`

// 三个按钮同宽，上下对成一列；定宽还为了检查、下载、安装几种状态切换时不跳。英文「Check for updates」长，单独一档。
const actionWidth = (locale: string) => (locale === 'en' ? 'w-32 shrink-0' : 'w-[5.5rem] shrink-0')

function formatLastChecked(value: number) {
  // 当天只写「今天 几点几分」，不是今天才带日期。时间格式跟界面语言走。
  const date = new Date(value)
  const time = date.toLocaleTimeString(getLocale(), { hour: '2-digit', minute: '2-digit', hour12: false })
  if (date.toDateString() === new Date().toDateString()) return t('about.lastCheckedToday', { time })
  return t('about.lastChecked', { time: `${date.toLocaleDateString(getLocale())} ${time}` })
}

export default function About() {
  const t = useT()
  const actionClass = actionWidth(getLocale())
  const [state, setState] = useState<AutoUpdateState>(getAutoUpdateState)
  const [replaying, setReplaying] = useState(false)
  const canReplay = canReplayWhatsNew(WHATS_NEW, currentVersion)

  useEffect(() => {
    return onAutoUpdateChange(setState)
  }, [])

  const { phase, versionInfo, checkedAt, error, pending } = state
  const checking = phase === 'checking'
  const downloading = phase === 'downloading'
  const installing = phase === 'installing'
  // 「有包等着装」与 phase 正交：后台每 6 小时会跑一次检查，那期间 phase 是 'checking'，
  // 但安装按钮该一直在。别把这个条件写成 phase === 某个值（那正是卡住过的写法）。
  const ready = !!pending && !installing
  const hasUpdate = !!versionInfo?.hasUpdate

  const updateStatusText = (() => {
    if (installing) return t('about.installing')
    // ready 排在检查/下载之前：待安装的包可能是上次运行下载的，此时 versionInfo 还没回来；
    // 而且后台周期检查不该把"已经下载好了"这条更重要的信息挤掉。
    if (ready) return t('about.downloaded', { version: String(pending?.version) })
    if (checking) return t('about.checking')
    if (!versionInfo) return null
    if (versionInfo.error) return t('about.checkFailed')
    // String() 而不是 ?? ''：保持与改造前 `${...}` 完全一致的输出，
    // 这轮只做翻译，不顺手改 latestVersion 为空时的表现。
    if (downloading) return t('about.downloading', { version: String(versionInfo.latestVersion), percent: Math.round(state.downloadPercent ?? 0) })
    if (hasUpdate) return t('about.updateAvailable', { version: String(versionInfo.latestVersion) })
    return t('about.upToDate')
  })()

  const updateAction = (() => {
    if (installing) {
      return (
        <Button size="xs" className={actionClass} disabled>
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          {t('about.installingShort')}
        </Button>
      )
    }
    // 点了就直接装，不再叠一层确认框：用户是被侧栏那枚变绿的图标引到这一页、
    // 看完状态说明之后才按下这个按钮的，「立即安装」四个字本身就是确认。
    // about.readyHint 已经说过"不装的话关闭应用时也会自动完成"。
    if (ready) {
      return (
        <Button size="xs" className={actionClass} onClick={() => void installPendingUpdate()}>
          {t('about.installNow')}
        </Button>
      )
    }
    // 没有单独的「下载更新」按钮：发现新版就自动下载，下载失败时按「检查更新」会重来一遍。
    if (downloading) {
      return (
        <Button size="xs" className={actionClass} disabled>
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          {t('about.downloadingShort')}
        </Button>
      )
    }
    return (
      <Button variant="outline" size="xs" className={actionClass} onClick={() => void checkForUpdateNow()} disabled={checking}>
        {checking ? t('about.checkingShort') : t('about.checkUpdate')}
      </Button>
    )
  })()

  const hasNotes = RELEASE_HIGHLIGHTS.version === currentVersion && RELEASE_HIGHLIGHTS.items.length > 0
  // 状态和上次检查时间合成一行。有事发生（检查中、下载中、等着装）时只说那件事，不带检查时间。
  const busy = checking || downloading || installing || ready
  const statusLine = [updateStatusText, !busy && checkedAt ? formatLastChecked(checkedAt) : null]
    .filter(Boolean)
    .join(' · ') || t('about.neverChecked')

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title={t('about.title')} />

      {/* 顶部只介绍 SayIt，更新的事（状态、按钮、内容）都归到下面那一块（用户 2026-12-23 在三种排法里选的）。
          右侧三个按钮同宽，GitHub 正好在更新按钮正上方，右边缘和框对齐。 */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <img src={appIcon} alt="SayIt" className="h-[60px] w-[60px] shrink-0" draggable={false} />
        <div className="min-w-52 flex-1">
          <div className="flex items-center gap-2.5">
            <h2 className="flex h-6 items-center text-2xl">
              <BrandWordmark />
            </h2>
            <span className="text-note tabular-nums text-muted-foreground">v{currentVersion}</span>
          </div>
          <p className="mt-1 text-sm">{t('about.tagline')}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">by Liu Qianglong & Claude</p>
        </div>
        <Tooltip content={t('about.starHint')}>
          <Button variant="outline" size="xs" className={actionClass} onClick={() => void shellOpen(REPO_URL)}>
            <Github className="h-3.5 w-3.5" aria-hidden />
            GitHub
          </Button>
        </Tooltip>
      </div>

      <div className="mt-10">
        <SettingsGroup
          icon={RefreshCw}
          title={t('about.updateSection')}
          beside={(
            <span className={`text-note tabular-nums ${hasUpdate || ready ? 'text-primary' : 'text-muted-foreground'}`}>
              {statusLine}
            </span>
          )}
          action={(
            <div className="flex items-center gap-2">
              <Button variant="outline" size="xs" className={actionClass} onClick={() => void shellOpen(RELEASES_URL)}>
                {t('about.allReleases')}
              </Button>
              {updateAction}
            </div>
          )}
          // 待安装时补一句"不装也会装上"：用户在这一页才有机会知道退出兜底那条路
          description={(error || ready) ? (
            <>
              {error && <span className="block text-destructive-strong">{error}</span>}
              {ready && <span className="block">{t('about.readyHint')}</span>}
            </>
          ) : undefined}
          bare={!hasNotes && !canReplay}
        >
          {/* 更新时弹过的「新功能」卡片，从这里再点开。整行可点，不再往标题右侧加第三个按钮 */}
          {canReplay && WHATS_NEW && (
            <button
              type="button"
              onClick={() => setReplaying(true)}
              className="group -mx-2 my-1.5 flex w-[calc(100%+1rem)] items-center gap-2.5 rounded-lg px-2 py-2 text-left text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
            >
              <CirclePlay className="h-4 w-4 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1">{t('whatsNew.replay', { version: WHATS_NEW.version })}</span>
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground group-hover:text-foreground" aria-hidden />
            </button>
          )}
          {hasNotes && (
            <ul className={`space-y-2 py-3.5 ${canReplay ? 'border-t border-divider' : ''}`}>
              {RELEASE_HIGHLIGHTS.items.map((item, index) => (
                <li key={index} className="flex gap-2.5 text-sm text-foreground/75">
                  <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-faint" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          )}
        </SettingsGroup>
      </div>
      {replaying && WHATS_NEW && <WhatsNewDialog card={WHATS_NEW} onClose={() => setReplaying(false)} />}
    </div>
  )
}
