import { describe, expect, it, vi } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

import { cleanWrittenPrompt, parseWrittenPreset } from '../promptWriter'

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
      prompt: '你是会议纪要助手。\n只输出纪要。',
    })
    expect(parseWrittenPreset('Name: Email reply\n\nYou write emails.')).toEqual({ name: 'Email reply', prompt: 'You write emails.' })
  })

  it('accepts a half-width colon and quoted names', () => {
    expect(parseWrittenPreset('名称:「邮件回复」\n正文')).toEqual({ name: '邮件回复', prompt: '正文' })
  })

  it('treats the whole output as the prompt when there is no name line', () => {
    expect(parseWrittenPreset('你是整理助手。\n只输出文本。')).toEqual({ name: '', prompt: '你是整理助手。\n只输出文本。' })
  })

  it('strips a code fence around the prompt after the name line', () => {
    expect(parseWrittenPreset('名称：周报\n\n```\n你是周报助手。\n```')).toEqual({ name: '周报', prompt: '你是周报助手。' })
  })
})
