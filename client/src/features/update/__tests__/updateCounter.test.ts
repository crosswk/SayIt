import { beforeEach, describe, expect, it, vi } from 'vitest'

const memory = new Map<string, unknown>()
vi.mock('@/services/store', () => ({
  getSetting: vi.fn(async (key: string, fallback: unknown) => (memory.has(key) ? memory.get(key) : fallback)),
  setSetting: vi.fn(async (key: string, value: unknown) => {
    memory.set(key, value)
  }),
}))

import { buildUpdateCheckQuery, nextCheckCount, takeCheckCount, updateCheckQuery } from '../updateCounter'

const at = (y: number, m: number, d: number, h = 10) => new Date(y, m - 1, d, h)

describe('updateCounter', () => {
  beforeEach(() => memory.clear())

  it('counts checks within a local day and starts over the next day', () => {
    const first = nextCheckCount(null, at(2026, 12, 29))
    expect(first.count).toEqual({ n: 1, monthFirst: true })
    const second = nextCheckCount(first.state, at(2026, 12, 29, 23))
    expect(second.count).toEqual({ n: 2, monthFirst: false })
    const nextDay = nextCheckCount(second.state, at(2026, 12, 30, 0))
    expect(nextDay.count).toEqual({ n: 1, monthFirst: false })
    const nextMonth = nextCheckCount(nextDay.state, at(2027, 1, 1))
    expect(nextMonth.count).toEqual({ n: 1, monthFirst: true })
  })

  it('treats a broken saved value like a first check', () => {
    for (const saved of ['x', { day: '2026-12-29', n: 0, month: '2026-12' }, { day: 5 }]) {
      expect(nextCheckCount(saved, at(2026, 12, 29)).count).toEqual({ n: 1, monthFirst: true })
    }
  })

  it('keeps counting across restarts because the count lives in settings', async () => {
    // 重启 = 模块里的状态全丢，只剩设置。两次调用之间不共享任何内存状态也要接着数
    expect(await takeCheckCount(at(2026, 12, 29, 9))).toEqual({ n: 1, monthFirst: true })
    expect(await takeCheckCount(at(2026, 12, 29, 15))).toEqual({ n: 2, monthFirst: false })
    const [a, b] = await Promise.all([takeCheckCount(at(2026, 12, 29, 16)), takeCheckCount(at(2026, 12, 29, 16))])
    expect([a?.n, b?.n]).toEqual([3, 4])
  })

  it('builds a query with nothing that identifies the machine', async () => {
    memory.set('workMode', 'local')
    const query = await buildUpdateCheckQuery('0.3.1', at(2026, 12, 29))
    expect(Object.fromEntries(new URLSearchParams(query))).toEqual({ v: '0.3.1', mode: 'local', n: '1', m: '1' })
    expect(updateCheckQuery('0.3.1', 'server', null)).toBe('v=0.3.1&mode=server')
  })
})
