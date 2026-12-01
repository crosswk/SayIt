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
