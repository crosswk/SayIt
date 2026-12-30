// 使用统计「应用使用次数」：把同一个软件的几种写法并成一行。
//
// 实测一台机器上记事本出现了三次（2026-12-30 用户指出）：
//   - 使用计数（userStats.appUsageCount）按当时拿到的进程名记账，Windows 给的大小写不固定，
//     于是 Notepad.exe 1284、notepad.exe 832、更早版本记的 notepad 80 各是一行；
//   - 历史记录里存的是规则 id（notepad），显示成「记事本」，又是一行。
// 现在统一换成一个键：认得出的内置软件用规则 id（显示名跟界面语言走），认不出的用去掉 .exe 的小写进程名。

import { BUILTIN_APP_RULES } from './defaults'

/** 进程名（小写、去掉 .exe）→ 内置软件 id。mac 那边的 Bundle ID 也收进来 */
const PROCESS_TO_APP_ID = new Map<string, string>()
for (const rule of BUILTIN_APP_RULES) {
  PROCESS_TO_APP_ID.set(rule.appId.toLowerCase(), rule.appId)
  for (const name of rule.matcher.processNames) PROCESS_TO_APP_ID.set(bareName(name).toLowerCase(), rule.appId)
}

function bareName(name: string): string {
  return name.trim().replace(/\.exe$/i, '')
}

export interface AppUsageRow {
  /** 合并用的键：内置软件是规则 id，其余是小写进程名 */
  key: string
  /** 内置软件的规则 id；认不出的没有 */
  appId?: string
  /** 认不出的软件显示什么：几种写法里用得最多的那个（去掉 .exe） */
  rawName: string
  count: number
}

const BUILTIN_IDS = new Set(BUILTIN_APP_RULES.map((rule) => rule.appId))

/**
 * 一条历史记录算到哪个软件头上。记录里的 appId 是命中的应用规则：内置的就是软件 id（notepad），
 * 自建规则是一串随机 id（custom_xxx），那种得用 appName。
 */
export function historyAppSource(record: { appId?: string; appName?: string }): string {
  if (record.appId && BUILTIN_IDS.has(record.appId)) return record.appId
  return record.appName || record.appId || ''
}

export function appUsageKey(nameOrId: string): { key: string; appId?: string } {
  const bare = bareName(nameOrId)
  const appId = PROCESS_TO_APP_ID.get(bare.toLowerCase())
  return appId ? { key: appId, appId } : { key: bare.toLowerCase() }
}

/**
 * historyCounts：按历史记录数出来的（键是记录里的 appId 或 appName）；
 * statsCounts：使用计数（键是进程名），只有「全部」时间范围才传。
 *
 * 两份数据各自先按键合并（同一来源的几种写法是不同的记录，直接相加），再取两份里大的那个：
 * 它们数的是同一批录音，相加会重复算；历史记录又可能被清过、早期版本还没记软件名，所以不能只信一份。
 */
export function mergeAppUsage(
  historyCounts: Iterable<[string, number]>,
  statsCounts?: Record<string, number>,
): AppUsageRow[] {
  type Acc = { appId?: string; count: number; names: Map<string, number> }
  const collect = (entries: Iterable<[string, number]>) => {
    const out = new Map<string, Acc>()
    for (const [name, count] of entries) {
      if (!name.trim() || !(count > 0)) continue
      const { key, appId } = appUsageKey(name)
      const acc = out.get(key) ?? { appId, count: 0, names: new Map<string, number>() }
      acc.count += count
      const bare = bareName(name)
      acc.names.set(bare, (acc.names.get(bare) ?? 0) + count)
      out.set(key, acc)
    }
    return out
  }
  const fromHistory = collect(historyCounts)
  const fromStats = collect(Object.entries(statsCounts ?? {}))

  const keys = new Set([...fromHistory.keys(), ...fromStats.keys()])
  const rows: AppUsageRow[] = []
  for (const key of keys) {
    const a = fromHistory.get(key)
    const b = fromStats.get(key)
    const names = new Map<string, number>()
    for (const acc of [a, b]) for (const [name, n] of acc?.names ?? []) names.set(name, (names.get(name) ?? 0) + n)
    const rawName = [...names.entries()].sort(([, x], [, y]) => y - x)[0]?.[0] ?? key
    rows.push({ key, appId: a?.appId ?? b?.appId, rawName, count: Math.max(a?.count ?? 0, b?.count ?? 0) })
  }
  return rows.sort((x, y) => y.count - x.count)
}
