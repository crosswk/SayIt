import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  values: {} as Record<string, unknown>,
  handlers: null as null | { onReady?: (d: { connectionId: string; asr: boolean; llm: boolean }) => void },
}))

vi.mock('../../websocket', () => ({
  connect: vi.fn(async (handlers: typeof h.handlers) => { h.handlers = handlers }),
  sendStart: vi.fn(() => true),
  sendAudio: vi.fn(),
  sendStop: vi.fn(() => true),
  disconnect: vi.fn(),
  isConnected: vi.fn(() => true),
}))
vi.mock('../../store', () => ({
  getSetting: vi.fn(async (key: string, fallback: unknown) => (key in h.values ? h.values[key] : fallback)),
  setSetting: vi.fn(async (key: string, value: unknown) => { h.values[key] = value }),
}))
vi.mock('../../debugLog', () => ({ addRuntimeEvent: vi.fn(), SERVER_AI_LOG_SOURCE: 'server_ai' }))

import { ServerProvider } from '../ServerProvider'
import { getRuntimeServerAiSource } from '../serverAiSource'
import { getServerAiAvailability, resetServerAiAvailabilityForTests } from '../serverAiAvailability'

const COMPLETE_AI = {
  'cloudAi.provider': 'deepseek',
  'cloudAi.apiUrl': 'https://api.deepseek.com/v1',
  'cloudAi.apiKey': 'sk-test',
  'cloudAi.model': 'deepseek-flash',
}

async function connectAndReady(llm: boolean) {
  const provider = new ServerProvider()
  await provider.connect({})
  h.handlers?.onReady?.({ connectionId: 'c1', asr: true, llm })
  // 自动切换在 onReady 里异步读 aiEnabled 再写设置，等它落地
  await new Promise((resolve) => setTimeout(resolve, 0))
  await new Promise((resolve) => setTimeout(resolve, 0))
  return provider
}

describe('ServerProvider：服务器不提供 AI 整理', () => {
  beforeEach(() => {
    resetServerAiAvailabilityForTests()
    h.handlers = null
    h.values = { 'server.aiSource': 'managed', aiEnabled: true }
  })

  it('本机 AI 配置完整时自动改用它', async () => {
    Object.assign(h.values, COMPLETE_AI)
    await connectAndReady(false)
    expect(getServerAiAvailability().serverLlm).toBe(false)
    expect(h.values['server.aiSource']).toBe('custom')
    expect(getRuntimeServerAiSource()).toBe('custom')
    expect(getServerAiAvailability().switchedTo).toBe('deepseek-flash')
  })

  it('本机没配 AI 时不改设置，只记下服务器的状态', async () => {
    await connectAndReady(false)
    expect(getServerAiAvailability().serverLlm).toBe(false)
    expect(h.values['server.aiSource']).toBe('managed')
    expect(getServerAiAvailability().switchedTo).toBeNull()
  })

  it('AI 整理关着时不替用户改来源', async () => {
    Object.assign(h.values, COMPLETE_AI, { aiEnabled: false })
    await connectAndReady(false)
    expect(h.values['server.aiSource']).toBe('managed')
  })

  it('服务器提供 AI 整理时什么都不动', async () => {
    Object.assign(h.values, COMPLETE_AI)
    await connectAndReady(true)
    expect(h.values['server.aiSource']).toBe('managed')
    expect(getServerAiAvailability().serverLlm).toBe(true)
  })
})
