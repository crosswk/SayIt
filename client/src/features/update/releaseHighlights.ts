// 本次版本更新亮点（关于页面展示）。
// 每次发版时更新 version 与 items，保持与 CHANGELOG 同步。
// version 需与打包版本一致，关于页面仅在与当前版本匹配时展示，避免串版。
// （release_preflight.ps1 按 `version: '…'` 读这个版本号，别改这一行的写法。）
//
// 关于页按「新增 / 改进 / 修复」分三段，每条一个黑字短标题 + 一句灰字（用户 2026-12-30 在对比页上选的 B）。
// 原来是一条一句话、十条同样的灰字，长短差不多，没有能先看的地方，用户说没人会读。
//
// 写法约定：
// · 标题是名词短语，说「什么变了」，4~10 个字（英文 2~6 词），扫一遍标题就该知道这一版改了什么；
//   修复类写问题本身（「本地模型加载时闪退」），不用写「修复」两个字，段名已经说了。
// · 补充一句 ≤ 30 字（英文 ≤ 16 词），只写用户看得见的结果或例子；写不下的细节属于 CHANGELOG。
// · 每段内按重要性排，三段合计 10 条以内 —— 列太长等于没重点。
// · 语气平实、偏书面：别用宣传腔、别太口语；不写模块名、字段名、「重构」这类内部词。

import { t, type TranslationKey } from '@/i18n'

export type HighlightKind = 'new' | 'better' | 'fix'

export interface HighlightItem {
  kind: HighlightKind
  title: string
  detail: string
}

export interface ReleaseHighlights {
  version: string
  items: HighlightItem[]
}

const item = (kind: HighlightKind, n: number): HighlightItem => ({
  kind,
  title: t(`release.0.3.1.${n}.title` as TranslationKey),
  detail: t(`release.0.3.1.${n}.detail` as TranslationKey),
})

export const RELEASE_HIGHLIGHTS: ReleaseHighlights = {
  version: '0.3.1',
  // getter 防止模块加载时把语言冻结；About 已订阅 locale，重渲染后会重新读取。
  get items() {
    return [
      item('new', 1),
      item('new', 9),
      item('new', 11),
      item('new', 10),
      item('better', 12),
      item('better', 5),
      item('better', 6),
      item('fix', 3),
      item('fix', 4),
      item('fix', 8),
    ]
  },
}

/** 三段的先后和段名 */
export const HIGHLIGHT_SECTIONS: { kind: HighlightKind; labelKey: TranslationKey }[] = [
  { kind: 'new', labelKey: 'about.notes.new' },
  { kind: 'better', labelKey: 'about.notes.better' },
  { kind: 'fix', labelKey: 'about.notes.fix' },
]
