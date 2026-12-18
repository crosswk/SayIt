import { describe, expect, it, vi } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

import { cleanWrittenPrompt } from '../promptWriter'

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
