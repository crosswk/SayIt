import { describe, expect, it } from 'vitest'
import en from '@/i18n/locales/en.json'
import zh from '@/i18n/locales/zh-CN.json'
import { WHATS_NEW, canReplayWhatsNew, shouldShowWhatsNew } from '../whatsNew'

const card = { version: '0.2.9' }
const base = { card, current: '0.2.9', onboarded: '0.2.5', seen: '' }

describe('shouldShowWhatsNew', () => {
  it('shows once after upgrading to the version that carries a card', () => {
    expect(shouldShowWhatsNew(base)).toBe(true)
    expect(shouldShowWhatsNew({ ...base, seen: '0.2.9' })).toBe(false)
  })

  it('stays quiet for versions without a card of their own', () => {
    expect(shouldShowWhatsNew({ ...base, current: '0.3.0', seen: '0.2.9' })).toBe(false)
    expect(shouldShowWhatsNew({ ...base, card: null })).toBe(false)
  })

  it('still shows to people who skipped the version that introduced it', () => {
    expect(shouldShowWhatsNew({ ...base, current: '0.3.1' })).toBe(true)
  })

  it('shows the next card to people who saw the previous one', () => {
    expect(shouldShowWhatsNew({ ...base, card: { version: '0.3.0' }, current: '0.3.0', seen: '0.2.9' })).toBe(true)
  })

  it('never shows to new installs, or before onboarding is finished', () => {
    expect(shouldShowWhatsNew({ ...base, onboarded: '0.2.9' })).toBe(false)
    expect(shouldShowWhatsNew({ ...base, onboarded: '' })).toBe(false)
  })

  it('does not show a card written for a later version', () => {
    expect(shouldShowWhatsNew({ ...base, current: '0.2.8' })).toBe(false)
  })
})

describe('canReplayWhatsNew', () => {
  it('can be reopened from the version that carries it onwards', () => {
    expect(canReplayWhatsNew(card, '0.2.9')).toBe(true)
    expect(canReplayWhatsNew(card, '0.3.0')).toBe(true)
    expect(canReplayWhatsNew(card, '0.2.8')).toBe(false)
    expect(canReplayWhatsNew(null, '0.2.9')).toBe(false)
  })
})

describe('WHATS_NEW', () => {
  it('has at most four features plus the share page, and every text in both languages', () => {
    if (!WHATS_NEW) return
    expect(WHATS_NEW.slides.length).toBeGreaterThan(0)
    expect(WHATS_NEW.slides.length).toBeLessThanOrEqual(5)
    expect(WHATS_NEW.slides[WHATS_NEW.slides.length - 1].demo).toBe('share')
    for (const slide of WHATS_NEW.slides) {
      for (const key of [slide.titleKey, slide.bodyKey, slide.action?.labelKey]) {
        if (!key) continue
        expect((zh as Record<string, string>)[key], key).toBeTruthy()
        expect((en as Record<string, string>)[key], key).toBeTruthy()
      }
    }
  })
})
