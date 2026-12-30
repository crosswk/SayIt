// 使用统计页的「每天口述」热力图（用户 2026-12-30 在对比页上选的 D 方案，GitHub 那种绿色）。
//
// 不跟页面顶上的时间范围走：它本身就是「近一年每天」的视图，切到「今天」只剩一格，没有意义。
// 悬停不弹 365 个提示框，图下面那一行跟着鼠标换成当天的数字，移开回到总结。
// 窗口窄的时候 53 周放不下，按实际宽度少显示几周（最小窗口 800 宽时大约 33 周）。

import { useEffect, useMemo, useRef, useState } from 'react'
import type { HistoryRecord } from '@/services/store'
import { getLocale, t } from '@/i18n'
import { cn } from '@/lib/utils'
// 数据文件故意不叫 usageHeatmap.ts：Windows 不分大小写，'./UsageHeatmap' 会解析到它而不是这个组件
import { buildUsageHeatmap, weeksFullyLoaded, type HeatDay } from './usageHeatmapData'

const CELL = 10
const GAP = 2
const STEP = CELL + GAP
const MAX_WEEKS = 53
const MIN_WEEKS = 8
/** 左边写「一 三 五」那一栏 */
const LABEL_W = 18

/** 0 档用凹面色；1~4 档是 success 色由浅到深 */
const LEVEL_CLASS = ['bg-muted', 'bg-success/25', 'bg-success/50', 'bg-success/75', 'bg-success'] as const

/** 2026-01-05 是周一，用它取各语言里「周一 / 周三 / 周五」的单字写法（中文一、三、五，英文 M、W、F） */
const weekdayLabel = (row: number) => new Date(2026, 0, 5 + row).toLocaleDateString(getLocale(), { weekday: 'narrow' })

/** truncated：历史条数超过了本页读取的上限，records 只是最近的一部分 */
export function UsageHeatmap({ records, truncated = false }: { records: HistoryRecord[]; truncated?: boolean }) {
  const boxRef = useRef<HTMLDivElement>(null)
  const [fitWeeks, setWeeks] = useState(MAX_WEEKS)
  const [hover, setHover] = useState<HeatDay | null>(null)

  useEffect(() => {
    const box = boxRef.current
    if (!box) return
    const fit = () => {
      const width = box.clientWidth
      if (width <= 0) return
      setWeeks(Math.max(MIN_WEEKS, Math.min(MAX_WEEKS, Math.floor((width - LABEL_W + GAP) / STEP))))
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(box)
    return () => observer.disconnect()
  }, [])

  // 放得下几周和读进来几周，取小的那个
  const weeks = truncated ? Math.min(fitWeeks, weeksFullyLoaded(records)) : fitWeeks
  const data = useMemo(() => buildUsageHeatmap(records, weeks), [records, weeks])
  const locale = getLocale()

  // 每个月第一次出现的那一列写月份；离下一个月不到 3 列就不写（最左边常是上个月的尾巴，两个月份会叠在一起）
  const monthLabels = data.columns.flatMap((column, i) => {
    const month = column[0].date.getMonth()
    if (i > 0 && data.columns[i - 1][0].date.getMonth() === month) return []
    const next = data.columns.findIndex((c, j) => j > i && c[0].date.getMonth() !== month)
    if (next !== -1 && next - i < 3) return []
    if (data.columns.length - i < 3) return []
    return [{ left: LABEL_W + i * STEP, text: column[0].date.toLocaleDateString(locale, { month: 'short' }) }]
  })

  const period = weeks >= 52 ? t('stats.heatmap.periodYear') : t('stats.heatmap.periodWeeks', { weeks })
  const summary = [
    t('stats.heatmap.active', { period, days: data.activeDays, chars: data.totalChars.toLocaleString() }),
    data.bestStreak > 0 ? t('stats.heatmap.best', { count: data.bestStreak }) : '',
    data.currentStreak > 0 ? t('stats.heatmap.current', { count: data.currentStreak }) : '',
  ].filter(Boolean).join(' · ')
  const dayText = (day: HeatDay) => {
    const date = day.date.toLocaleDateString(locale, { month: 'long', day: 'numeric' })
    return day.chars > 0
      ? t('stats.heatmap.day', { date, chars: day.chars.toLocaleString(), takes: day.takes })
      : t('stats.heatmap.dayEmpty', { date })
  }

  return (
    <div ref={boxRef}>
      <div
        role="img"
        aria-label={`${t('stats.heatmap.aria', { weeks })} ${summary}`}
        className="relative"
        style={{ paddingLeft: LABEL_W, paddingTop: 16 }}
      >
        {monthLabels.map((label) => (
          <span key={label.left} className="absolute top-0 whitespace-nowrap text-2xs text-muted-foreground" style={{ left: label.left }} aria-hidden>
            {label.text}
          </span>
        ))}
        <div className="absolute left-0 text-2xs text-muted-foreground" style={{ top: 16 }} aria-hidden>
          {[0, 1, 2, 3, 4, 5, 6].map((row) => (
            <div key={row} style={{ height: STEP, lineHeight: `${CELL}px` }}>{row % 2 === 0 && row < 6 ? weekdayLabel(row) : ''}</div>
          ))}
        </div>
        <div className="flex" style={{ gap: GAP }} onMouseLeave={() => setHover(null)}>
          {data.columns.map((column) => (
            <div key={column[0].key} className="flex flex-col" style={{ gap: GAP }}>
              {column.map((day) => (
                <div
                  key={day.key}
                  onMouseEnter={() => setHover(day)}
                  className={cn('rounded-sm', LEVEL_CLASS[day.level], hover?.key === day.key && 'ring-1 ring-foreground')}
                  style={{ width: CELL, height: CELL }}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-muted-foreground" style={{ paddingLeft: LABEL_W }}>
        <span className="tabular-nums" aria-live="polite">{hover ? dayText(hover) : summary}</span>
        <span className="flex shrink-0 items-center gap-1" aria-hidden>
          {t('stats.heatmap.less')}
          {LEVEL_CLASS.map((level) => <span key={level} className={cn('inline-block rounded-sm', level)} style={{ width: CELL, height: CELL }} />)}
          {t('stats.heatmap.more')}
        </span>
      </div>
    </div>
  )
}
