import { describe, expect, it } from 'vitest'
import { aiProfileUsages, serverAiUsages, type AiUsageInput } from '../aiProfileUsage'
import type { AiProfile } from '../aiProviderCatalog'

const profile = (id: string, patch: Partial<AiProfile> = {}): AiProfile => ({
  id,
  provider: 'openai_compat',
  apiUrl: 'https://api.example.com/v1',
  apiKey: 'sk-test',
  model: `model-${id}`,
  ...patch,
})

const deepseek = profile('ds', { provider: 'deepseek', apiUrl: 'https://api.deepseek.com', model: 'deepseek-flash' })

const base = (patch: Partial<AiUsageInput> = {}): AiUsageInput => ({
  profiles: [profile('a'), profile('b')],
  activeId: 'a',
  aiEnabled: true,
  cleanupUsesServer: false,
  translateFollowsServer: false,
  selection: { enabled: false, profileId: '' },
  translate: { enabled: false, profileId: '' },
  ask: { enabled: false, profileId: '' },
  ...patch,
})

describe('aiProfileUsages', () => {
  it('AI 整理用启用的那份', () => {
    expect(aiProfileUsages(base())).toEqual({ a: ['cleanup'] })
  })

  it('AI 整理关着、或交给服务器时，哪份都不算在整理', () => {
    expect(aiProfileUsages(base({ aiEnabled: false }))).toEqual({})
    expect(aiProfileUsages(base({ cleanupUsesServer: true }))).toEqual({})
  })

  it('没填齐的服务调不通，不算在用', () => {
    const input = base({ profiles: [profile('a', { apiKey: '' }), profile('b')] })
    expect(aiProfileUsages(input)).toEqual({})
  })

  it('选区编辑没单独选时跟着 AI 整理走，交给服务器时也跟着', () => {
    const selection = { enabled: true, profileId: '' }
    expect(aiProfileUsages(base({ selection }))).toEqual({ a: ['cleanup', 'selection'] })
    expect(aiProfileUsages(base({ selection, cleanupUsesServer: true }))).toEqual({})
  })

  it('选区编辑单独选了就用那份；选的已删掉时回到 AI 整理那份', () => {
    expect(aiProfileUsages(base({ selection: { enabled: true, profileId: 'b' } }))).toEqual({ a: ['cleanup'], b: ['selection'] })
    expect(aiProfileUsages(base({ selection: { enabled: true, profileId: 'gone' } }))).toEqual({ a: ['cleanup', 'selection'] })
  })

  it('选区编辑要 AI 整理开着才会发生', () => {
    expect(aiProfileUsages(base({ aiEnabled: false, selection: { enabled: true, profileId: 'b' } }))).toEqual({})
  })

  it('语音翻译不看 AI 整理开没开；没单独选时服务器有 AI 就交给服务器', () => {
    const translate = { enabled: true, profileId: '' }
    expect(aiProfileUsages(base({ aiEnabled: false, translate }))).toEqual({ a: ['translate'] })
    expect(aiProfileUsages(base({ aiEnabled: false, translate, translateFollowsServer: true }))).toEqual({})
    expect(aiProfileUsages(base({ aiEnabled: false, translate: { enabled: true, profileId: 'b' }, translateFollowsServer: true }))).toEqual({ b: ['translate'] })
  })

  it('随便问没单独选时优先能联网的 DeepSeek，没有就用启用的那份', () => {
    const ask = { enabled: true, profileId: '' }
    expect(aiProfileUsages(base({ aiEnabled: false, ask }))).toEqual({ a: ['ask'] })
    expect(aiProfileUsages(base({ aiEnabled: false, ask, profiles: [profile('a'), deepseek] }))).toEqual({ ds: ['ask'] })
  })

  it('随便问不交给服务器：AI 整理交给服务器时它照样用本机的服务', () => {
    expect(aiProfileUsages(base({ cleanupUsesServer: true, ask: { enabled: true, profileId: '' } }))).toEqual({ a: ['ask'] })
  })

  it('功能没开（翻译、随便问没设快捷键）就不出现', () => {
    expect(aiProfileUsages(base({ translate: { enabled: false, profileId: 'b' }, ask: { enabled: false, profileId: 'b' } }))).toEqual({ a: ['cleanup'] })
  })

  it('交给服务器的用途和落到服务上的互补：AI 整理、跟着它的选区编辑、跟随服务器的翻译', () => {
    const input = base({
      cleanupUsesServer: true,
      translateFollowsServer: true,
      selection: { enabled: true, profileId: '' },
      translate: { enabled: true, profileId: '' },
      ask: { enabled: true, profileId: '' },
    })
    expect(serverAiUsages(input)).toEqual(['cleanup', 'selection', 'translate'])
    // 随便问不交给服务器，落在本机那份上
    expect(aiProfileUsages(input)).toEqual({ a: ['ask'] })
  })

  it('单独选了服务的功能、AI 整理关着时，都不算服务器的', () => {
    expect(serverAiUsages(base({ cleanupUsesServer: true, selection: { enabled: true, profileId: 'b' } }))).toEqual(['cleanup'])
    expect(serverAiUsages(base({ aiEnabled: false, cleanupUsesServer: true, translateFollowsServer: true, translate: { enabled: true, profileId: 'b' } }))).toEqual([])
    expect(serverAiUsages(base())).toEqual([])
  })

  it('一份服务可以同时有几个用途，按固定顺序排', () => {
    const input = base({
      selection: { enabled: true, profileId: '' },
      translate: { enabled: true, profileId: '' },
      ask: { enabled: true, profileId: '' },
    })
    expect(aiProfileUsages(input)).toEqual({ a: ['cleanup', 'selection', 'translate', 'ask'] })
  })
})
