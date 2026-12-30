// 更新后弹出的「新功能」卡片：这一版弹不弹、弹什么。
//
// 大多数版本不弹。只有确实有重要更新时才在 WHATS_NEW 最前面加一份，其余版本保持原样不动就行：
// 看过的人不会再看到旧的，跳过好几版才升级的人还能补看一次（只补最新那一份，更早的在关于页里看）。
//
// 写新的一份时：version 写首次带上这份内容的版本号，date 写 CHANGELOG 里那一版的日期，
// 功能不超过 4 页，最后再加一页 share；能用应用里的真组件演示就别画假的（字幕就是悬浮窗那一份），
// 这样界面改了演示跟着变。
// 旧的别删：关于页「重要版本的新功能」左边那条版本轴列的就是这里的每一份，用户可以点回去看。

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
  /** 那一版发布的日期，YYYY-MM-DD。版本轴上只显示年月 */
  date: string
  slides: WhatsNewSlide[]
}

/** 新的在前 */
export const WHATS_NEW: readonly WhatsNew[] = [{
  version: '0.2.9',
  date: '2026-12-23',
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
}]

/**
 * 当前版本已经带上的那几份，新的在前：关于页的版本轴列这些，看没看过都可以点。
 * 比当前版本新的不算（先写好、还没发版的那一份）。按版本号排一遍，不依赖上面的书写顺序。
 */
export function availableWhatsNew<T extends Pick<WhatsNew, 'version'>>(cards: readonly T[], current: string): T[] {
  return cards
    .filter((card) => compareVersions(current, card.version) <= 0)
    .sort((a, b) => compareVersions(a.version, b.version))
}

/** 版本轴上显示的年月，跟界面语言走（2026年12月 / Dec 2026） */
export function formatWhatsNewDate(date: string, locale: string): string {
  const [year, month] = date.split('-').map(Number)
  // 按本地时间造日期：new Date('2026-12-01') 是 UTC 零点，西半球会变成上个月
  return new Date(year, (month || 1) - 1, 1).toLocaleDateString(locale, { year: 'numeric', month: 'short' })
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
