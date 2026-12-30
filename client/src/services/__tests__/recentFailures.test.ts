import { beforeEach, describe, expect, it, vi } from 'vitest'

const memory = new Map<string, unknown>()
vi.mock('../store', () => ({
  getSetting: vi.fn(async (key: string, fallback: unknown) => (memory.has(key) ? memory.get(key) : fallback)),
  setSetting: vi.fn(async (key: string, value: unknown) => {
    memory.set(key, value)
  }),
}))

import { countRecentFailures, keepRecentFailures, noteUserVisibleFailure, RECENT_FAILURE_WINDOW_MS } from '../recentFailures'

const NOW = 1_800_000_000_000
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('recentFailures', () => {
  beforeEach(() => memory.clear())

  it('keeps only well-formed timestamps inside the last day', () => {
    const saved = [NOW - RECENT_FAILURE_WINDOW_MS, NOW - RECENT_FAILURE_WINDOW_MS + 1, NOW - 1000, NOW + 5000, 'x', Number.NaN, null]
    expect(keepRecentFailures(saved, NOW)).toEqual([NOW - RECENT_FAILURE_WINDOW_MS + 1, NOW - 1000])
    expect(keepRecentFailures('not a list', NOW)).toEqual([])
  })

  it('counts failures noted back to back without losing one', async () => {
    noteUserVisibleFailure(NOW - 2000)
    noteUserVisibleFailure(NOW - 1000)
    noteUserVisibleFailure(NOW)
    await flush()
    await flush()
    expect(await countRecentFailures(NOW)).toBe(3)
    // 一天之后就不算了，首页回到默认不勾
    expect(await countRecentFailures(NOW + RECENT_FAILURE_WINDOW_MS)).toBe(0)
  })
})
