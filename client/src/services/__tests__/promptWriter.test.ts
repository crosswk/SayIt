import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  workMode: 'server' as string,
  aiSource: 'managed' as string,
  settings: {} as Record<string, unknown>,
}))
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }))
vi.mock('../transcription', () => ({ getWorkMode: () => mocks.workMode }))
vi.mock('../transcription/serverAiSource', () => ({ loadServerAiSource: async () => mocks.aiSource }))
vi.mock('../runtimeConfig', () => ({ getBackendBaseUrl: () => 'http://server' }))
vi.mock('../bridge', () => ({ getClientRuntimeInfo: async () => ({ deviceId: 'sayit-test' }) }))
vi.mock('../debugLog', () => ({ addRuntimeEvent: vi.fn() }))
vi.mock('../store', () => ({ getSetting: async (key: string, fallback: unknown) => mocks.settings[key] ?? fallback }))

import {
  cleanDescription,
  cleanWrittenPrompt,
  describePromptWriterError,
  parseWrittenPreset,
  PRESET_DESCRIPTION_MAX_CHARS,
  resolvePromptWriter,
  writePreset,
  writePresetDescription,
} from '../promptWriter'

describe('cleanWrittenPrompt', () => {
  it('strips a code fence the model sometimes wraps around the prompt', () => {
    expect(cleanWrittenPrompt('```markdown\nYou are an editor.\nOnly output text.\n```')).toBe('You are an editor.\nOnly output text.')
    expect(cleanWrittenPrompt('```\nRole line\n```')).toBe('Role line')
  })

  it('keeps an unfenced prompt as is, only trimming whitespace', () => {
    expect(cleanWrittenPrompt('  Role line\n\nRules  \n')).toBe('Role line\n\nRules')
  })

  it('does not strip fences that only appear inside the prompt (examples)', () => {
    const prompt = 'Role\nExample:\n```\ncode\n```\nOnly output text.'
    expect(cleanWrittenPrompt(prompt)).toBe(prompt)
  })
})

describe('parseWrittenPreset', () => {
  it('splits the name line from the prompt', () => {
    expect(parseWrittenPreset('名称：会议纪要\n\n你是会议纪要助手。\n只输出纪要。')).toEqual({
      name: '会议纪要',
      description: '',
      prompt: '你是会议纪要助手。\n只输出纪要。',
    })
    expect(parseWrittenPreset('Name: Email reply\n\nYou write emails.')).toEqual({ name: 'Email reply', description: '', prompt: 'You write emails.' })
  })

  it('splits the summary line, with or without a blank line between', () => {
    const expected = { name: '会议纪要', description: '整理成分条的会议纪要', prompt: '你是会议纪要助手。' }
    expect(parseWrittenPreset('名称：会议纪要\n摘要：整理成分条的会议纪要。\n\n你是会议纪要助手。')).toEqual(expected)
    expect(parseWrittenPreset('名称：会议纪要\n\n摘要: 「整理成分条的会议纪要」\n你是会议纪要助手。')).toEqual(expected)
    expect(parseWrittenPreset('Name: Notes\nSummary: Bulleted notes.\n\nRole')).toEqual({ name: 'Notes', description: 'Bulleted notes', prompt: 'Role' })
  })

  it('reads the icon line and drops an icon that does not exist', () => {
    expect(parseWrittenPreset('名称：周报\n摘要：整理成周报\n图标：chart 周报和数据\n\n正文')).toEqual({ name: '周报', description: '整理成周报', icon: 'chart', prompt: '正文' })
    expect(parseWrittenPreset('Name: Notes\nIcon: unicorn\n\nRole')).toEqual({ name: 'Notes', description: '', prompt: 'Role' })
  })

  it('leaves a later summary line inside the prompt alone', () => {
    expect(parseWrittenPreset('名称：周报\n\n你是周报助手。\n摘要：放在最前面').prompt).toBe('你是周报助手。\n摘要：放在最前面')
  })

  it('accepts a half-width colon and quoted names', () => {
    expect(parseWrittenPreset('名称:「邮件回复」\n正文')).toEqual({ name: '邮件回复', description: '', prompt: '正文' })
  })

  it('treats the whole output as the prompt when there is no name line', () => {
    expect(parseWrittenPreset('你是整理助手。\n只输出文本。')).toEqual({ name: '', description: '', prompt: '你是整理助手。\n只输出文本。' })
  })

  it('strips a code fence around the prompt after the name line', () => {
    expect(parseWrittenPreset('名称：周报\n\n```\n你是周报助手。\n```')).toEqual({ name: '周报', description: '', prompt: '你是周报助手。' })
  })
})

describe('cleanDescription', () => {
  it('keeps one line without the label, quotes or closing period', () => {
    expect(cleanDescription('摘要：「整理成邮件」。\n多余的解释')).toBe('整理成邮件')
    expect(cleanDescription('字'.repeat(200))).toHaveLength(PRESET_DESCRIPTION_MAX_CHARS)
  })
})

describe('who writes', () => {
  const fetchMock = vi.fn()
  const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
  const ownAi = { 'cloudAi.provider': 'deepseek', 'cloudAi.apiUrl': 'https://x', 'cloudAi.apiKey': 'k', 'cloudAi.model': 'm' }

  beforeEach(() => {
    vi.clearAllMocks()
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    mocks.workMode = 'server'
    mocks.aiSource = 'managed'
    mocks.settings = {}
  })
  afterEach(() => vi.unstubAllGlobals())

  it('uses the server when it can write, even without an own AI provider', async () => {
    fetchMock.mockImplementation(async (url: string) => url.endsWith('/healthz')
      ? respond({ llm: true, ai_write: true })
      : respond({ text: '名称：邮件\n摘要：整理成邮件\n\n正文', elapsed_ms: 5 }))
    expect(await writePreset('写成邮件')).toEqual({ name: '邮件', description: '整理成邮件', prompt: '正文' })
    const [url, init] = fetchMock.mock.calls[1]
    expect(url).toBe('http://server/api/ai-write')
    expect(JSON.parse(init.body)).toMatchObject({ text: '写成邮件', machine_id: 'sayit-test' })
    expect(mocks.invoke).not.toHaveBeenCalled()
  })

  it('falls back to the own provider for older servers and servers without AI', async () => {
    fetchMock.mockImplementation(async () => respond({ llm: true }))
    expect(await resolvePromptWriter()).toBeNull()
    mocks.settings = ownAi
    expect(await resolvePromptWriter()).toBe('client')
    mocks.invoke.mockResolvedValue({ text: '整理成邮件。', elapsed_ms: 5 })
    expect(await writePresetDescription('你是邮件助手')).toBe('整理成邮件')
  })

  it('does not ask the server when the user picked their own AI or another mode', async () => {
    mocks.settings = ownAi
    mocks.aiSource = 'custom'
    expect(await resolvePromptWriter()).toBe('client')
    mocks.aiSource = 'managed'
    mocks.workMode = 'local'
    expect(await resolvePromptWriter()).toBe('client')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('blames the server, not the API key, when the server fails', async () => {
    fetchMock.mockImplementation(async (url: string) => url.endsWith('/healthz') ? respond({ ai_write: true }) : respond({}, 502))
    const error = await writePreset('写成邮件').catch((e: unknown) => e)
    expect(describePromptWriterError(error)).toContain('502')
  })
})
