import { describe, expect, it } from 'vitest'
import { translateUsesServerAi } from '../translateRoute'

const base = { workMode: 'server', serverAiSource: 'managed' as const, ownProfile: false, serverLlm: true }

describe('translateUsesServerAi', () => {
  it('服务器模式、来源是服务器、服务器有 AI：交给服务器', () => {
    expect(translateUsesServerAi(base)).toBe(true)
  })

  it('服务器没有 AI 或还不知道：本机调用', () => {
    expect(translateUsesServerAi({ ...base, serverLlm: false })).toBe(false)
    expect(translateUsesServerAi({ ...base, serverLlm: null })).toBe(false)
  })

  it('改用了自己的 AI 服务：本机调用', () => {
    expect(translateUsesServerAi({ ...base, serverAiSource: 'custom' })).toBe(false)
  })

  it('给翻译单独选了服务：总是用那一个', () => {
    expect(translateUsesServerAi({ ...base, ownProfile: true })).toBe(false)
  })

  it('不是服务器模式：本机调用', () => {
    expect(translateUsesServerAi({ ...base, workMode: 'cloud' })).toBe(false)
    expect(translateUsesServerAi({ ...base, workMode: 'local' })).toBe(false)
  })
})
