// 用户最近亲眼见过的失败（失败卡片、错误提示）。首页意见反馈据此决定要不要默认勾上「附上诊断日志」。
//
// 判据刻意不用「日志里有没有 ERROR」：2026-12 数过开发机的日志，有日志的日子几乎天天都有 ERROR，
// 大头是 WebSocket 重连（一个月 1600 多条），用户根本感觉不到。按那个判，等于永远默认勾上。
// 用户看见过的失败才是他来反馈的原因，同期失败卡片只在四分之一的日子里出现过。
//
// 存在设置里而不是内存里：出了错先重启一下软件、再来写反馈，是很常见的顺序。

import { getSetting, setSetting } from './store'

const STORE_KEY = 'recentUserVisibleFailures'
export const RECENT_FAILURE_WINDOW_MS = 24 * 60 * 60 * 1000
/** 只用来数「最近一天几次」，留太多没意义 */
const MAX_KEPT = 50

/** 只留窗口内、格式正确的时间戳（设置里的值可能被旧版本或手改过） */
export function keepRecentFailures(saved: unknown, now: number): number[] {
  if (!Array.isArray(saved)) return []
  return saved
    .filter((ts): ts is number => typeof ts === 'number' && Number.isFinite(ts) && ts <= now && now - ts < RECENT_FAILURE_WINDOW_MS)
    .slice(-MAX_KEPT)
}

// 串行写：两次失败挨得很近时（开始录音失败紧跟一条错误提示），后一次要读到前一次写完的列表
let queue: Promise<void> = Promise.resolve()

/** 记一次用户看得见的失败。写不进去也不影响失败提示本身，所以吞掉错误。 */
export function noteUserVisibleFailure(now = Date.now()): void {
  queue = queue
    .then(async () => {
      const saved = await getSetting<unknown>(STORE_KEY, [])
      await setSetting(STORE_KEY, [...keepRecentFailures(saved, now), now])
    })
    .catch(() => undefined)
}

/** 最近一天见过几次失败 */
export async function countRecentFailures(now = Date.now()): Promise<number> {
  try {
    return keepRecentFailures(await getSetting<unknown>(STORE_KEY, []), now).length
  } catch {
    return 0
  }
}
