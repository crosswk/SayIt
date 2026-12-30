import { describe, expect, it } from 'vitest'
import { appUsageKey, mergeAppUsage } from '../appUsage'

describe('mergeAppUsage', () => {
  it('同一个内置软件的几种写法并成一行，按规则 id 合并', () => {
    const rows = mergeAppUsage([['notepad', 104]], { 'Notepad.exe': 1284, 'notepad.exe': 832, notepad: 80 })
    expect(rows).toEqual([{ key: 'notepad', appId: 'notepad', rawName: 'Notepad', count: 2196 }])
  })

  it('历史和使用计数数的是同一批录音：取大的，不相加', () => {
    const [row] = mergeAppUsage([['kiro', 495]], { 'Kiro.exe': 969, Kiro: 41 })
    expect(row).toMatchObject({ key: 'kiro', count: 1010 })
    const [onlyHistory] = mergeAppUsage([['kiro', 495]], { 'Kiro.exe': 100 })
    expect(onlyHistory.count).toBe(495)
  })

  it('进程名和规则 id 不一样的也认得（ms-teams.exe 是 Teams）', () => {
    expect(appUsageKey('ms-teams.exe')).toEqual({ key: 'teams', appId: 'teams' })
    expect(appUsageKey('OUTLOOK.EXE')).toEqual({ key: 'outlook', appId: 'outlook' })
  })

  it('认不出的软件按小写进程名合并，显示用得最多的那种写法', () => {
    const rows = mergeAppUsage([], { 'MobaXterm.exe': 684, 'mobaxterm.exe': 3 })
    expect(rows).toEqual([{ key: 'mobaxterm', appId: undefined, rawName: 'MobaXterm', count: 687 }])
  })

  it('没有使用计数时只看历史；空名字和 0 次跳过；按次数从多到少排', () => {
    const rows = mergeAppUsage([['claude', 38], ['', 9], ['teams', 0], ['kiro', 495]])
    expect(rows.map((r) => [r.key, r.count])).toEqual([['kiro', 495], ['claude', 38]])
  })
})
