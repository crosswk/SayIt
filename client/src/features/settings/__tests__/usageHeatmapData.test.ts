import { describe, expect, it } from 'vitest'
import { buildUsageHeatmap, weeksFullyLoaded } from '../usageHeatmapData'

// 2026-12-30 是周三
const NOW = new Date(2026, 11, 30, 15, 0)
const at = (month: number, day: number, hour = 10) => new Date(2026, month - 1, day, hour).getTime()
const rec = (ts: number, charCount: number, isEmpty = false) => ({ timestamp: ts, charCount, isEmpty })

describe('weeksFullyLoaded', () => {
  it('历史只读进一部分时，最早那条所在的周不算，更早的不画', () => {
    // 本周从 12-28 起；最早一条在 12-16（往前第二周），能完整画出的是本周和上一周
    expect(weeksFullyLoaded([rec(at(12, 29), 1), rec(at(12, 16), 1)], NOW)).toBe(2)
    expect(weeksFullyLoaded([rec(at(12, 29), 1)], NOW)).toBe(1)
    expect(weeksFullyLoaded([], NOW)).toBe(1)
  })
})

describe('buildUsageHeatmap', () => {
  it('一列一周，从周一开始，最后一列只到今天', () => {
    const map = buildUsageHeatmap([], 2, NOW)
    expect(map.columns).toHaveLength(2)
    expect(map.columns[0]).toHaveLength(7)
    expect(map.columns[0][0].key).toBe('2026-12-21')
    expect(map.columns[0][0].date.getDay()).toBe(1)
    expect(map.columns[1].map((d) => d.key)).toEqual(['2026-12-28', '2026-12-29', '2026-12-30'])
  })

  it('同一天的记录合在一起；没出字的、早于起点的不算', () => {
    const map = buildUsageHeatmap([
      rec(at(12, 29, 9), 100),
      rec(at(12, 29, 20), 50),
      rec(at(12, 29, 21), 0, true),
      rec(at(12, 1), 999),
    ], 2, NOW)
    const day = map.columns[1][1]
    expect(day).toMatchObject({ key: '2026-12-29', chars: 150, takes: 2 })
    expect(map.activeDays).toBe(1)
    expect(map.totalChars).toBe(150)
  })

  it('档位按有字那些天的分位数分，没字是 0 档', () => {
    const map = buildUsageHeatmap([
      rec(at(12, 21), 100),
      rec(at(12, 22), 200),
      rec(at(12, 23), 300),
      rec(at(12, 24), 400),
    ], 2, NOW)
    expect(map.columns[0].slice(0, 5).map((d) => d.level)).toEqual([1, 2, 3, 4, 0])
  })

  it('一天特别多也不会把其余的天压成最浅一档', () => {
    const map = buildUsageHeatmap([
      rec(at(12, 21), 100),
      rec(at(12, 22), 120),
      rec(at(12, 23), 140),
      rec(at(12, 24), 100000),
    ], 2, NOW)
    expect(map.columns[0].slice(0, 4).map((d) => d.level)).toEqual([1, 2, 3, 4])
  })

  it('连续天数：今天还没用不算断', () => {
    const map = buildUsageHeatmap([
      rec(at(12, 22), 10),
      rec(at(12, 23), 10),
      rec(at(12, 24), 10),
      rec(at(12, 28), 10),
      rec(at(12, 29), 10),
    ], 2, NOW)
    expect(map.bestStreak).toBe(3)
    expect(map.currentStreak).toBe(2)
  })

  it('今天用了就从今天数起；昨天也没用就是 0', () => {
    expect(buildUsageHeatmap([rec(at(12, 29), 10), rec(at(12, 30), 10)], 2, NOW).currentStreak).toBe(2)
    expect(buildUsageHeatmap([rec(at(12, 28), 10)], 2, NOW).currentStreak).toBe(0)
  })
})
