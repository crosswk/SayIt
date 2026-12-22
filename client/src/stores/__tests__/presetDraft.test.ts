import { beforeEach, describe, expect, it } from 'vitest'
import {
  clearPresetDraft,
  getPresetDraft,
  isPresetDraftDirty,
  patchPresetDraft,
  startPresetDraft,
} from '../presetDraft'

const preset = { id: 'x', name: '周报', systemPrompt: '整理成周报' }

describe('presetDraft', () => {
  beforeEach(() => clearPresetDraft())

  it('刚打开表单不算改过', () => {
    startPresetDraft(preset, 'Ctrl+1')
    expect(isPresetDraftDirty(getPresetDraft())).toBe(false)
  })

  it('改提示词、改快捷键、只写了描述都算改过，改回去就不算', () => {
    startPresetDraft(preset, 'Ctrl+1')
    patchPresetDraft({ preset: { ...preset, systemPrompt: '别的' } })
    expect(isPresetDraftDirty(getPresetDraft())).toBe(true)
    patchPresetDraft({ preset, shortcut: '' })
    expect(isPresetDraftDirty(getPresetDraft())).toBe(true)
    patchPresetDraft({ shortcut: 'Ctrl+1' })
    expect(isPresetDraftDirty(getPresetDraft())).toBe(false)
    patchPresetDraft({ aiDescription: '更简短' })
    expect(isPresetDraftDirty(getPresetDraft())).toBe(true)
  })

  it('取消之后迟到的写入不会把草稿变回来', () => {
    startPresetDraft(preset, '')
    clearPresetDraft()
    patchPresetDraft({ generated: true })
    expect(getPresetDraft()).toBeNull()
  })
})
