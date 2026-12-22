// 润色模式的编辑草稿（新建 / 编辑表单里还没保存的内容）。
//
// 原来放在「AI 整理」页的组件 state 里：写到一半点一下侧栏别的页，页面卸载，写的东西全没了，
// 也没有任何提示。挪到模块里之后，切走再回来表单还开着、内容还在；只有保存或取消才清掉。
// 只留在内存，不落盘：关掉应用就不要了。

import type { PromptPreset } from '@/services/store'

/** 「让 AI 写」默认拿哪个模式当底稿：意图整理是最通用的那个，大多数需求都是在它上面加几条规则。 */
export const DEFAULT_BASE_PRESET_ID = 'intent'

export interface PresetDraft {
  preset: PromptPreset
  /** 快捷键草稿：保存时才落库 */
  shortcut: string
  /** 「想要什么效果」那一格 */
  aiDescription: string
  baseId: string
  templateId: string
  /** 用户点了「自己写」 */
  manual: boolean
  /** AI 已经写过一次，表单里是它的结果 */
  generated: boolean
  /** 打开表单那一刻的内容，用来判断有没有改过 */
  baseline: string
}

type Listener = () => void

let current: PresetDraft | null = null
const listeners = new Set<Listener>()

function update(next: PresetDraft | null) {
  current = next
  for (const listener of listeners) listener()
}

const snapshot = (preset: PromptPreset, shortcut: string) => JSON.stringify([preset, shortcut])

export function getPresetDraft(): PresetDraft | null {
  return current
}

export function subscribePresetDraft(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function startPresetDraft(preset: PromptPreset, shortcut: string) {
  update({
    preset,
    shortcut,
    aiDescription: '',
    baseId: DEFAULT_BASE_PRESET_ID,
    templateId: '',
    manual: false,
    generated: false,
    baseline: snapshot(preset, shortcut),
  })
}

export function patchPresetDraft(patch: Partial<Omit<PresetDraft, 'baseline'>>) {
  if (current) update({ ...current, ...patch })
}

export function clearPresetDraft() {
  if (current) update(null)
}

export function isPresetDraftDirty(draft: PresetDraft | null): boolean {
  return draft !== null
    && (draft.aiDescription.trim() !== '' || snapshot(draft.preset, draft.shortcut) !== draft.baseline)
}
