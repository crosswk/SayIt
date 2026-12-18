import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NUDGE_AFTER_IGNORED, noteInsertCardOutcome, shouldNudgeAllowDirectInsert } from '../insertCardNudge'

describe('insertCardNudge', () => {
  beforeEach(() => {
    const data = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => { data.set(k, v) },
    })
  })

  it('同一程序连续直接关掉几次后才提醒，不区分大小写', () => {
    for (let i = 0; i < NUDGE_AFTER_IGNORED - 1; i += 1) noteInsertCardOutcome('Quark.exe', 'closed')
    expect(shouldNudgeAllowDirectInsert('quark.exe')).toBe(false)
    noteInsertCardOutcome('quark.exe', 'closed')
    expect(shouldNudgeAllowDirectInsert('QUARK.EXE')).toBe(true)
    // 别的程序不受影响
    expect(shouldNudgeAllowDirectInsert('doubao.exe')).toBe(false)
  })

  it('点过复制就清零：那一次没写进去，「连续」被打断', () => {
    for (let i = 0; i < NUDGE_AFTER_IGNORED; i += 1) noteInsertCardOutcome('quark.exe', 'closed')
    noteInsertCardOutcome('quark.exe', 'copied')
    expect(shouldNudgeAllowDirectInsert('quark.exe')).toBe(false)
  })

  it('存不了（没有 localStorage）时不报错，也不提醒', () => {
    vi.stubGlobal('localStorage', undefined)
    expect(() => noteInsertCardOutcome('quark.exe', 'closed')).not.toThrow()
    expect(shouldNudgeAllowDirectInsert('quark.exe')).toBe(false)
  })
})
