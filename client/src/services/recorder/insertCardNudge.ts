// 「可能已写入」卡片（insert_unconfirmed，以及粘贴后没变化的 paste_unconfirmed）的提醒：同一个程序里用户连续几次直接关掉卡片、
// 没点复制，说明文字其实都写进去了，这时把「已写入，不再提示」按钮做得显眼一些。
//
// 为什么不自动加进名单：用户没确认过。万一哪一次真没写进去，加进名单后就不再弹卡片，
// 文字悄无声息地丢了（历史里还有，但他不会知道要去找）。所以只提醒，由用户自己点。
//
// 存 localStorage（主窗）而不是只放内存：「连续几次」跨重启才有意义，常驻托盘的程序也会重启。

export const NUDGE_AFTER_IGNORED = 3

const STORAGE_KEY = 'sayit.insertCardIgnored'

type Counts = Record<string, number>

function readCounts(): Counts {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : {}
    return parsed && typeof parsed === 'object' ? parsed as Counts : {}
  } catch {
    return {}
  }
}

function writeCounts(counts: Counts) {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(counts))
  } catch {
    // 存不下只是少一次提醒，不影响插字
  }
}

function key(process: string) {
  return process.trim().toLowerCase()
}

export function shouldNudgeAllowDirectInsert(process: string): boolean {
  return (readCounts()[key(process)] ?? 0) >= NUDGE_AFTER_IGNORED
}

/**
 * 记录一张 insert_unconfirmed 卡片是怎么收场的。
 * - closed：直接关掉（Esc 或关闭按钮），计一次「文字大概写进去了」；
 * - copied：点了复制，说明这次没写进去，清零（「连续」被打断）；
 * - allowed：点了「已写入，不再提示」，以后不会再弹，清掉记录。
 */
export function noteInsertCardOutcome(process: string, outcome: 'closed' | 'copied' | 'allowed') {
  const k = key(process)
  if (!k) return
  const counts = readCounts()
  if (outcome === 'closed') counts[k] = (counts[k] ?? 0) + 1
  else delete counts[k]
  writeCounts(counts)
}
