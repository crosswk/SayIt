import { describe, expect, it } from 'vitest'
import en from '@/i18n/locales/en.json'
import zh from '@/i18n/locales/zh-CN.json'
import { WHATS_NEW, availableWhatsNew, formatWhatsNewDate, shouldShowWhatsNew } from '../whatsNew'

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

describe('availableWhatsNew', () => {
  const cards = [{ version: '0.2.9' }, { version: '0.3.10' }, { version: '0.3.2' }]
  const versions = (current: string) => availableWhatsNew(cards, current).map((c) => c.version)

  it('lists the cards this version already carries, newest first, whatever order they were written in', () => {
    expect(versions('0.3.10')).toEqual(['0.3.10', '0.3.2', '0.2.9'])
    expect(versions('0.3.5')).toEqual(['0.3.2', '0.2.9'])
    expect(versions('0.2.9')).toEqual(['0.2.9'])
  })

  it('leaves out a card written ahead for an unreleased version', () => {
    expect(versions('0.2.8')).toEqual([])
  })

  // 自动弹窗取第一份：跳过几版直接升上来的人只弹最新的，不连弹几个
  it('puts the card the popup should show first', () => {
    const latest = availableWhatsNew(cards, '0.3.5')[0]
    expect(shouldShowWhatsNew({ card: latest, current: '0.3.5', onboarded: '0.2.5', seen: '' })).toBe(true)
    expect(latest.version).toBe('0.3.2')
  })
})

describe('formatWhatsNewDate', () => {
  it('shows year and month in the interface language, without slipping a month in any time zone', () => {
    expect(formatWhatsNewDate('2026-12-01', 'zh-CN')).toBe('2026年12月')
    expect(formatWhatsNewDate('2026-12-23', 'en')).toBe('Dec 2026')
  })
})

describe('WHATS_NEW', () => {
  it('has at most four features plus the share page, a release date, and every text in both languages', () => {
    expect(WHATS_NEW.length).toBeGreaterThan(0)
    const seen = new Set<string>()
    for (const entry of WHATS_NEW) {
      expect(seen.has(entry.version), entry.version).toBe(false)
      seen.add(entry.version)
      expect(entry.date, entry.version).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(entry.slides.length).toBeGreaterThan(0)
      expect(entry.slides.length).toBeLessThanOrEqual(5)
      expect(entry.slides[entry.slides.length - 1].demo).toBe('share')
      for (const slide of entry.slides) {
        for (const key of [slide.titleKey, slide.bodyKey, slide.action?.labelKey]) {
          if (!key) continue
          expect((zh as Record<string, string>)[key], key).toBeTruthy()
          expect((en as Record<string, string>)[key], key).toBeTruthy()
        }
      }
    }
  })
})
