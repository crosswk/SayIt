// 使用统计页「每天口述」热力图的数据：按天汇总历史记录，切成一列一周。
//
// 用户 2026-12-30 在对比页上选的 D：GitHub 那种绿色格子。界面规范里页面不加主色以外的颜色，
// 这是唯一一处带颜色的图，用的是主题里的 success 色（深色主题跟着变）。

import type { HistoryRecord } from '@/services/store'

export type HeatLevel = 0 | 1 | 2 | 3 | 4

export interface HeatDay {
  /** 本地日期，y-m-d（月从 1 开始） */
  key: string
  date: Date
  chars: number
  takes: number
  level: HeatLevel
}

export interface UsageHeatmapData {
  /** 一列一周，周一在最上面（中文习惯）；最后一列是本周，只到今天，可能不满 7 天 */
  columns: HeatDay[][]
  activeDays: number
  totalChars: number
  bestStreak: number
  /** 今天还没用不算断：从今天往回数，今天没有就从昨天数起 */
  currentStreak: number
}

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`

/**
 * 档位按有字那些天的字数分位数分（25 / 50 / 75%），和 GitHub 一样。
 * 不按最大值线性分：一天说得特别多，其余的天会全被压成最浅的一档。
 */
function levelFor(chars: number, q1: number, q2: number, q3: number): HeatLevel {
  if (chars <= 0) return 0
  if (chars <= q1) return 1
  if (chars <= q2) return 2
  if (chars <= q3) return 3
  return 4
}

/**
 * 历史记录只读进了最近的一部分时，能完整画出几周（含本周）。最早那条所在的那一周可能只读到一半，不算。
 * 更早的周画成空格会被读成「那时没用」。
 */
export function weeksFullyLoaded(records: Pick<HistoryRecord, 'timestamp'>[], now: Date = new Date()): number {
  const mondayOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)).getTime()
  const oldest = records.reduce((min, r) => Math.min(min, r.timestamp), now.getTime())
  // 四舍五入：跨夏令时的那一周不是整 7×24 小时
  return Math.max(1, Math.round((mondayOf(now) - mondayOf(new Date(oldest))) / (7 * 24 * 3600 * 1000)))
}

export function buildUsageHeatmap(
  records: Pick<HistoryRecord, 'timestamp' | 'charCount' | 'isEmpty'>[],
  weeks: number,
  now: Date = new Date(),
): UsageHeatmapData {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const mondayOffset = (today.getDay() + 6) % 7
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - mondayOffset - (Math.max(1, weeks) - 1) * 7)

  // 只算出了字的记录：没识别出东西的那几次不算「口述过」
  const totals = new Map<string, { chars: number; takes: number }>()
  for (const record of records) {
    const chars = record.isEmpty ? 0 : record.charCount || 0
    if (chars <= 0 || record.timestamp < start.getTime()) continue
    const key = dayKey(new Date(record.timestamp))
    const entry = totals.get(key) ?? { chars: 0, takes: 0 }
    entry.chars += chars
    entry.takes += 1
    totals.set(key, entry)
  }

  const days: Omit<HeatDay, 'level'>[] = []
  // 用年月日加天数构造，跨夏令时不会多一天少一天
  for (let i = 0; ; i++) {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
    if (date > today) break
    const key = dayKey(date)
    const entry = totals.get(key)
    days.push({ key, date, chars: entry?.chars ?? 0, takes: entry?.takes ?? 0 })
  }

  const sorted = days.map((d) => d.chars).filter((c) => c > 0).sort((a, b) => a - b)
  const at = (q: number) => sorted[Math.floor(q * (sorted.length - 1))] ?? 0
  const [q1, q2, q3] = [at(0.25), at(0.5), at(0.75)]

  const columns: HeatDay[][] = []
  days.forEach((day, i) => {
    const column = (columns[Math.floor(i / 7)] ??= [])
    column.push({ ...day, level: levelFor(day.chars, q1, q2, q3) })
  })

  let bestStreak = 0
  let run = 0
  for (const day of days) {
    run = day.chars > 0 ? run + 1 : 0
    bestStreak = Math.max(bestStreak, run)
  }
  let i = days.length - 1
  if (i >= 0 && days[i].chars === 0) i--
  let currentStreak = 0
  for (; i >= 0 && days[i].chars > 0; i--) currentStreak++

  return {
    columns,
    activeDays: sorted.length,
    totalChars: sorted.reduce((a, b) => a + b, 0),
    bestStreak,
    currentStreak,
  }
}
