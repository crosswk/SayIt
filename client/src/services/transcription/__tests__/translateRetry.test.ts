import { beforeEach, describe, expect, it, vi } from 'vitest'
import { polishWithClientAi } from '../clientAiPolish'
import { resolveAiPolicy } from '../aiPolicy'

const mocks = vi.hoisted(() => ({ get: vi.fn(), invoke: vi.fn(), log: vi.fn() }))
vi.mock('../../store', () => ({ getSetting: (...args: unknown[]) => mocks.get(...args) }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => mocks.invoke(...args) }))
vi.mock('../../debugLog', () => ({
  addRuntimeEvent: (...args: unknown[]) => mocks.log(...args),
  AI_LOG_SOURCE: 'ai', AI_EVENT_REQUEST: 'request', AI_EVENT_OUTCOME: 'outcome',
}))

const aiConfig = { provider: 'deepseek', apiUrl: 'https://api.example/v1', apiKey: 'sk-test', model: 'm' }
const policy = resolveAiPolicy({
  workMode: 'local', aiEnabled: true, aiMinDurationSec: 0, serverAiSource: 'managed', audioDurationSec: 4,
})

function translate(asrText: string, translateTarget?: string) {
  return polishWithClientAi({
    asrText,
    startOptions: { runId: 1, systemPrompt: 'Translate into English.', selectionAiConfig: aiConfig, translateTarget },
    policy,
    outcomeContext: { operationId: crypto.randomUUID(), trigger: 'live' },
    logSource: 'local',
  })
}

function sentPrompts(): string[] {
  return mocks.invoke.mock.calls.map((call) => (call[1] as { request: { system_prompt: string } }).request.system_prompt)
}

describe('没有可整理的内容', () => {
  beforeEach(() => vi.clearAllMocks())

  it('识别结果只有标点时不调用 AI，原样返回', async () => {
    const result = await translate('。……')
    expect(mocks.invoke).not.toHaveBeenCalled()
    expect(result).toMatchObject({ llmText: '。……', aiAttempted: false, aiReason: 'empty_asr' })
  })
})

describe('语音翻译「没翻译」重试', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.get.mockImplementation(async (_key, fallback) => fallback)
  })

  it('交回原文时加严格要求重试一次，用重试的结果', async () => {
    mocks.invoke
      .mockResolvedValueOnce({ text: '今天下午三点开会。', elapsed_ms: 30 })
      .mockResolvedValueOnce({ text: 'The meeting is at 3 pm today.', elapsed_ms: 40 })

    const result = await translate('今天下午三点开会', 'en')

    expect(mocks.invoke).toHaveBeenCalledTimes(2)
    expect(sentPrompts()[0]).toBe('Translate into English.')
    expect(sentPrompts()[1]).toContain('Important:')
    expect(result).toMatchObject({ llmText: 'The meeting is at 3 pm today.', aiStatus: 'applied', llmMs: 70 })
  })

  it('正常翻译不重试', async () => {
    mocks.invoke.mockResolvedValueOnce({ text: 'The meeting is at 3 pm today.', elapsed_ms: 30 })
    const result = await translate('今天下午三点开会', 'en')
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
    expect(result?.llmText).toBe('The meeting is at 3 pm today.')
  })

  it('重试还是没翻译：保留第一次的结果', async () => {
    mocks.invoke
      .mockResolvedValueOnce({ text: '今天下午三点开会。', elapsed_ms: 30 })
      .mockResolvedValueOnce({ text: '今天下午三点开会', elapsed_ms: 40 })
    const result = await translate('今天下午三点开会', 'en')
    expect(mocks.invoke).toHaveBeenCalledTimes(2)
    expect(result?.llmText).toBe('今天下午三点开会。')
  })

  it('重试失败：保留第一次的结果，不算整理失败', async () => {
    mocks.invoke
      .mockResolvedValueOnce({ text: '今天下午三点开会。', elapsed_ms: 30 })
      .mockRejectedValueOnce(new Error('HTTP 500'))
    const result = await translate('今天下午三点开会', 'en')
    expect(result).toMatchObject({ llmText: '今天下午三点开会。', aiStatus: 'applied' })
  })

  it('不是翻译（没给目标语言）时从不重试', async () => {
    mocks.invoke.mockResolvedValueOnce({ text: '今天下午三点开会。', elapsed_ms: 30 })
    await translate('今天下午三点开会')
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
  })
})

describe('文本替换在送 AI 前先跑一遍', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.get.mockImplementation(async (key, fallback) => key === 'textReplacements'
      ? [{ id: 'r1', from: 'Cloud Code', to: 'Claude Code', enabled: true }]
      : fallback)
  })

  it('AI 收到的是替换后的文字，AI 失败时回落的仍是识别原文', async () => {
    mocks.invoke.mockResolvedValueOnce({ text: '打开 Claude Code。', elapsed_ms: 30 })
    await translate('打开 Cloud Code')
    expect((mocks.invoke.mock.calls[0][1] as { request: { text: string } }).request.text).toBe('打开 Claude Code')

    mocks.invoke.mockRejectedValueOnce(new Error('HTTP 500'))
    const failed = await translate('打开 Cloud Code')
    expect(failed?.llmText).toBe('打开 Cloud Code')
  })
})
