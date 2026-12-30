// 检查更新时顺带带上的几个数，服务器按天累加总数，用来知道有多少台电脑在用 SayIt
// （怎么数见 server/backend/app/update_stats.py）。
//
// 只带四样：版本号、工作模式、今天第几次检查、是不是本月第一次。没有设备 ID 这类能认出是谁的东西
// （用户 2026-12-29 定：只想知道多少人在用，不要标识）。
//
// 「今天第几次」必须记在设置里：每次重启都从 1 数起的话，重启几次就会被当成几台。

import { getSetting, setSetting } from '@/services/store'

const STORE_KEY = 'updateCheckCounter'

interface CounterState {
  /** 本地日期 YYYY-MM-DD */
  day: string
  n: number
  /** 本地月份 YYYY-MM */
  month: string
}

export interface CheckCount {
  /** 今天第几次检查，从 1 起 */
  n: number
  /** 本月第一次检查 */
  monthFirst: boolean
}

function localDay(now: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

function isCounterState(value: unknown): value is CounterState {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  return typeof v.day === 'string' && typeof v.month === 'string' && typeof v.n === 'number' && Number.isInteger(v.n) && v.n >= 1
}

/** 由上次存的状态算出这一次的计数和要存回去的状态 */
export function nextCheckCount(saved: unknown, now: Date): { state: CounterState; count: CheckCount } {
  const day = localDay(now)
  const month = day.slice(0, 7)
  const prev = isCounterState(saved) ? saved : null
  const n = prev && prev.day === day ? prev.n + 1 : 1
  return { state: { day, n, month }, count: { n, monthFirst: !prev || prev.month !== month } }
}

// 串行：手动检查和定时检查撞在一起时，两次都要读到对方写完的数
let queue: Promise<unknown> = Promise.resolve()

/** 记一次检查并返回这次的计数。存不进设置就返回 null，这次请求不带计数（服务器当旧版本记）。 */
export function takeCheckCount(now = new Date()): Promise<CheckCount | null> {
  const task = queue.then(async () => {
    const { state, count } = nextCheckCount(await getSetting<unknown>(STORE_KEY, null), now)
    await setSetting(STORE_KEY, state)
    return count
  })
  queue = task.catch(() => undefined)
  return task.catch(() => null)
}

/** 拼成 manifest 请求的查询串 */
export function updateCheckQuery(version: string, mode: string, count: CheckCount | null): string {
  const params = new URLSearchParams({ v: version, mode })
  if (count) {
    params.set('n', String(count.n))
    if (count.monthFirst) params.set('m', '1')
  }
  return params.toString()
}

/** 这一次检查要带的查询串。读不到工作模式就按默认的服务器模式报 */
export async function buildUpdateCheckQuery(version: string, now = new Date()): Promise<string> {
  const [count, mode] = await Promise.all([
    takeCheckCount(now),
    getSetting<string>('workMode', 'server').catch(() => 'server'),
  ])
  return updateCheckQuery(version, typeof mode === 'string' ? mode : 'server', count)
}
