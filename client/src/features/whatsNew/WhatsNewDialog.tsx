// 更新后弹出的「新功能」卡片。弹不弹、弹什么在 whatsNew.ts。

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
import { WHATS_NEW, WHATS_NEW_SEEN_KEY, shouldShowWhatsNew, type WhatsNew } from './whatsNew'

const siteUrl = () => (getLocale() === 'en' ? 'https://sayitapp.site/' : 'https://sayitapp.site/zh/')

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
      setOpen(shouldShowWhatsNew({ card: WHATS_NEW, current: __APP_VERSION__, onboarded: String(onboarded), seen: String(seen) }))
    })().catch(() => { })
    return () => { cancelled = true }
  }, [])

  if (!open || !WHATS_NEW) return null
  const card = WHATS_NEW
  return (
    <WhatsNewDialog
      card={card}
      // 关掉才算看过：开机自启时窗口是藏着的，弹出来那一刻用户并没有看到
      onClose={() => {
        setOpen(false)
        void setSetting(WHATS_NEW_SEEN_KEY, card.version)
      }}
    />
  )
}

export function WhatsNewDialog({ card, onClose }: { card: WhatsNew; onClose: () => void }) {
  const t = useT()
  const navigate = useNavigate()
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

  return (
    <Modal title={t('whatsNew.title', { version: card.version })} onClose={onClose} showCloseButton panelClassName="w-[640px] [&>h3]:text-sm [&>h3]:font-normal [&>h3]:text-muted-foreground">
      {/* 高度固定，翻页时弹窗不跳 */}
      <div className="mt-4 h-[328px] overflow-hidden rounded-xl bg-panel">
        <WhatsNewDemoStage key={slide.demo} demo={slide.demo} />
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
    </Modal>
  )
}
