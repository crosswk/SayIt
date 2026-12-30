// 更新后弹出的「新功能」卡片，关于页也从这里再点开。弹不弹、弹什么在 whatsNew.ts。

import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { open as shellOpen } from '@tauri-apps/plugin-shell'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { getLocale } from '@/i18n'
import { useT } from '@/i18n/useT'
import { cn } from '@/lib/utils'
import { getSetting, setSetting } from '@/services/store'
import { WhatsNewDemoStage } from './demos'
import { WHATS_NEW, WHATS_NEW_SEEN_KEY, availableWhatsNew, formatWhatsNewDate, shouldShowWhatsNew, type WhatsNew } from './whatsNew'

const siteUrl = () => (getLocale() === 'en' ? 'https://sayitapp.site/' : 'https://sayitapp.site/zh/')

/** 只弹最新的那一份；跳过了好几份的人，更早的去关于页的版本轴上看 */
const latestCard = availableWhatsNew(WHATS_NEW, __APP_VERSION__)[0] ?? null

export default function WhatsNewHost() {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const [onboarded, seen] = await Promise.all([
        getSetting('onboardingVersion', ''),
        getSetting(WHATS_NEW_SEEN_KEY, ''),
      ])
      if (cancelled) return
      setOpen(shouldShowWhatsNew({ card: latestCard, current: __APP_VERSION__, onboarded: String(onboarded), seen: String(seen) }))
    })().catch(() => { })
    return () => { cancelled = true }
  }, [])

  if (!open || !latestCard) return null
  const card = latestCard
  return (
    <WhatsNewDialog
      initial={card}
      // 关掉才算看过：开机自启时窗口是藏着的，弹出来那一刻用户并没有看到
      onClose={() => {
        setOpen(false)
        void setSetting(WHATS_NEW_SEEN_KEY, card.version)
      }}
    />
  )
}

/**
 * timeline：从关于页打开时传，左边列出这几份（新的在前），点哪个看哪个，默认是 initial。
 * 更新后自动弹出时不传：那时只讲这一版。
 * 只有一份时轴上也只画一个点，不藏起来：以后加了新的一份，弹窗的宽度和排法都不变。
 */
export function WhatsNewDialog({ initial, timeline, onClose }: {
  initial: WhatsNew
  timeline?: readonly WhatsNew[]
  onClose: () => void
}) {
  const t = useT()
  const navigate = useNavigate()
  const [card, setCard] = useState(initial)
  const [index, setIndex] = useState(0)
  const slide = card.slides[index]
  const last = index === card.slides.length - 1

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight') setIndex((value) => Math.min(card.slides.length - 1, value + 1))
      else if (event.key === 'ArrowLeft') setIndex((value) => Math.max(0, value - 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [card.slides.length])

  const runAction = () => {
    const action = slide.action
    if (!action) return
    if ('url' in action) {
      void shellOpen(siteUrl())
      return
    }
    onClose()
    navigate(action.to, { state: action.state })
  }

  const selectVersion = (next: WhatsNew) => {
    setCard(next)
    setIndex(0)
  }

  return (
    // 演示区 692×370：用户嫌 760 宽的弹窗窄，比过 760 / 860 / 940 三档后用 860。带版本轴时多 120px，
    // 演示区和不带时一样大。窗口拉到最小（800）时弹窗被压到 768，演示区约 600，模板市场那页按 590 摆的，还放得下。
    <Modal
      title={t('whatsNew.title', { version: card.version })}
      onClose={onClose}
      showCloseButton
      panelClassName={cn(timeline ? 'w-[860px]' : 'w-[740px]', '[&>h3]:text-sm [&>h3]:font-normal [&>h3]:text-muted-foreground')}
    >
      <div className="mt-4 flex gap-6">
        {timeline && <VersionTimeline cards={timeline} selected={card.version} onSelect={selectVersion} />}
        <div className="min-w-0 flex-1">
          {/* 高度固定，翻页时弹窗不跳 */}
          <div className="h-[370px] overflow-hidden rounded-xl bg-panel">
            <WhatsNewDemoStage key={`${card.version}-${slide.demo}`} demo={slide.demo} />
          </div>
          <div className="mt-5 min-h-[4.5rem]" aria-live="polite">
            <p className="text-base font-semibold">{t(slide.titleKey)}</p>
            <p className="mt-1.5 text-sm text-muted-foreground">{t(slide.bodyKey)}</p>
          </div>
          <div className="mt-5 flex items-center justify-between gap-4">
            <div className="flex items-center gap-1">
              {card.slides.map((item, i) => (
                <button
                  key={item.demo}
                  type="button"
                  onClick={() => setIndex(i)}
                  aria-label={t(item.titleKey)}
                  aria-current={i === index}
                  className="group flex h-6 items-center rounded px-0.5 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className={cn('h-1.5 rounded-full transition-all', i === index ? 'w-5 bg-primary' : 'w-1.5 bg-faint group-hover:bg-foreground')} />
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              {slide.action && <Button variant="outline" onClick={runAction}>{t(slide.action.labelKey)}</Button>}
              <span data-modal-autofocus>
                <Button className="min-w-20" onClick={() => (last ? onClose() : setIndex(index + 1))}>
                  {t(last ? 'whatsNew.done' : 'whatsNew.next')}
                </Button>
              </span>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  )
}

/** 竖着的版本轴：一个点一版，新的在上，点之间连一条线 */
function VersionTimeline({ cards, selected, onSelect }: {
  cards: readonly WhatsNew[]
  selected: string
  onSelect: (card: WhatsNew) => void
}) {
  const t = useT()
  return (
    <nav aria-label={t('whatsNew.timeline')} className="w-24 shrink-0">
      <ol>
        {cards.map((item, i) => {
          const on = item.version === selected
          return (
            <li key={item.version} className="relative">
              {/* 从这个点下沿连到下一个点：left 对着点的中心（按钮左内边距 8 + 点宽一半） */}
              {i < cards.length - 1 && <span className="absolute bottom-[-10px] left-[12px] top-[22px] w-px bg-divider" aria-hidden />}
              <button
                type="button"
                onClick={() => onSelect(item)}
                aria-current={on}
                className="flex w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className={cn('mt-[5px] h-[9px] w-[9px] shrink-0 rounded-full', on ? 'bg-primary' : 'border border-faint bg-card')} aria-hidden />
                <span className="min-w-0">
                  <span className={cn('block text-sm tabular-nums', on ? 'font-semibold text-foreground' : 'text-muted-foreground')}>{item.version}</span>
                  <time dateTime={item.date} className="mt-0.5 block text-2xs text-muted-foreground">{formatWhatsNewDate(item.date, getLocale())}</time>
                </span>
              </button>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
