import { beforeEach, describe, expect, it, vi } from 'vitest'

const stored = vi.hoisted(() => ({ values: {} as Record<string, unknown> }))

vi.mock('../../store', () => ({
  getSetting: vi.fn(async (key: string, fallback: unknown) => (key in stored.values ? stored.values[key] : fallback)),
  setSetting: vi.fn(async (key: string, value: unknown) => { stored.values[key] = value }),
}))
vi.mock('../../debugLog', () => ({ addRuntimeEvent: vi.fn(), SERVER_AI_LOG_SOURCE: 'server_ai' }))

import {
  getServerAiAvailability,
  noteServerLlm,
  resetServerAiAvailabilityForTests,
  switchToCustomAi,
  switchToOwnAiIfServerCannot,
  takeServerAiToast,
} from '../serverAiAvailability'
import { getRuntimeServerAiSource, setRuntimeServerAiSource } from '../serverAiSource'

describe('serverAiAvailability', () => {
  beforeEach(() => {
    resetServerAiAvailabilityForTests()
    stored.values = {}
    setRuntimeServerAiSource('managed')
  })

  it('records what the server reported', () => {
    expect(getServerAiAvailability().serverLlm).toBeNull()
    noteServerLlm(false)
    expect(getServerAiAvailability().serverLlm).toBe(false)
  })

  /** 提示每次运行最多一次：每段录音都弹一次会把人烦死 */
  it('shows the unavailable toast once per run, and only when this run was affected', () => {
    expect(takeServerAiToast(false)).toBeNull()
    expect(takeServerAiToast(true)).toEqual({ kind: 'unavailable' })
    expect(takeServerAiToast(true)).toBeNull()
  })

  /** 连接一直开着时不会再收到 ready，存完服务就得自己切，否则要重启才生效 */
  it('switches when a provider is saved and the connected server cannot polish', async () => {
    const saved = { serverMode: true, source: 'managed' as const, aiEnabled: true, ready: true, model: 'deepseek-flash' }
    expect(await switchToOwnAiIfServerCannot(saved)).toBe(false) // 还没连上，不知道服务器能不能整理
    noteServerLlm(true)
    expect(await switchToOwnAiIfServerCannot(saved)).toBe(false)
    noteServerLlm(false)
    expect(await switchToOwnAiIfServerCannot({ ...saved, serverMode: false })).toBe(false)
    expect(await switchToOwnAiIfServerCannot({ ...saved, source: 'custom' })).toBe(false)
    expect(await switchToOwnAiIfServerCannot({ ...saved, aiEnabled: false })).toBe(false)
    expect(await switchToOwnAiIfServerCannot({ ...saved, ready: false })).toBe(false)
    expect(stored.values['server.aiSource']).toBeUndefined()
    expect(await switchToOwnAiIfServerCannot(saved)).toBe(true)
    expect(stored.values['server.aiSource']).toBe('custom')
    expect(getServerAiAvailability().switchedTo).toBe('deepseek-flash')
  })

  it('switching persists the source, updates the runtime value and queues one notice', async () => {
    expect(await switchToCustomAi('deepseek-flash')).toBe(true)
    expect(stored.values['server.aiSource']).toBe('custom')
    expect(getRuntimeServerAiSource()).toBe('custom')
    expect(getServerAiAvailability().switchedTo).toBe('deepseek-flash')
    // 下一次插字后先说「已改用」，而且只说一次
    expect(takeServerAiToast(false)).toEqual({ kind: 'switched', model: 'deepseek-flash' })
    expect(takeServerAiToast(false)).toBeNull()
  })
})
