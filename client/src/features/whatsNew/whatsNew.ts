// 更新后弹出的「新功能」卡片：这一版弹不弹、弹什么。
//
// 大多数版本不弹。只有确实有重要更新时才在 WHATS_NEW 里写一份，其余版本保持原样不动就行：
// 看过的人不会再看到旧的，跳过好几版才升级的人还能补看一次。
//
// 写新的一份时：version 写首次带上这份内容的版本号，功能不超过 4 页，最后再加一页 share；
// 能用应用里的真组件演示就别画假的（字幕就是悬浮窗那一份），这样界面改了演示跟着变。
// 不想弹了就把 WHATS_NEW 设成 null。

import type { TranslationKey } from '@/i18n'
import { compareVersions } from '@/features/update/updateChecker'

/** 看过的最后一份卡片的版本号 */
export const WHATS_NEW_SEEN_KEY = 'whatsNewSeenVersion'

export type WhatsNewDemo = 'captions' | 'apps' | 'market' | 'site' | 'share'

export interface WhatsNewSlide {
  demo: WhatsNewDemo
  titleKey: TranslationKey
  bodyKey: TranslationKey
  /** 去看看：to 是应用里的页面（跳过去并关掉卡片），url 用浏览器打开（卡片留着） */
  action?: { labelKey: TranslationKey } & ({ to: string; state?: Record<string, unknown> } | { url: 'site' })
}

export interface WhatsNew {
  version: string
  slides: WhatsNewSlide[]
}

export const WHATS_NEW: WhatsNew | null = {
  version: '0.2.9',
  slides: [
    {
      demo: 'captions',
      titleKey: 'whatsNew.captions.title',
      bodyKey: 'whatsNew.captions.body',
      // 不做成「一键打开」：云端模型开了会降低准确率、热词变弱，设置页里有完整说明
      action: { labelKey: 'whatsNew.captions.action', to: '/settings', state: { view: 'appearance' } },
    },
    {
      demo: 'apps',
      titleKey: 'whatsNew.apps.title',
      bodyKey: 'whatsNew.apps.body',
      action: { labelKey: 'whatsNew.apps.action', to: '/ai-instructions' },
    },
    {
      demo: 'market',
      titleKey: 'whatsNew.market.title',
      bodyKey: 'whatsNew.market.body',
      action: { labelKey: 'whatsNew.market.action', to: '/ai-instructions', state: { openMarket: true } },
    },
    {
      demo: 'site',
      titleKey: 'whatsNew.site.title',
      bodyKey: 'whatsNew.site.body',
      action: { labelKey: 'whatsNew.site.action', url: 'site' },
    },
    // 最后一页固定是请人帮忙传一下：分享图、点 Star。按钮在演示区里，见 demos.tsx 的 ShareStage
    {
      demo: 'share',
      titleKey: 'whatsNew.share.title',
      bodyKey: 'whatsNew.share.body',
    },
  ],
}

/** 关于页能不能再点出来看：当前版本已经带上这份内容就行，看没看过都可以 */
export function canReplayWhatsNew(card: Pick<WhatsNew, 'version'> | null, current: string): boolean {
  return Boolean(card) && compareVersions(current, card!.version) <= 0
}

/**
 * 弹不弹。onboarded 是走完新手引导时的版本号：新装的人那时就已经是这一版（或更新），
 * 对他来说没有「新」功能，不弹。
 */
export function shouldShowWhatsNew({ card, current, onboarded, seen }: {
  card: Pick<WhatsNew, 'version'> | null
  current: string
  onboarded: string
  seen: string
}): boolean {
  if (!card || !onboarded) return false
  const newerThan = (a: string, b: string) => compareVersions(b, a) > 0
  if (newerThan(card.version, current)) return false
  if (!newerThan(card.version, onboarded)) return false
  return !seen || newerThan(card.version, seen)
}
