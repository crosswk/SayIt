import { describe, expect, it } from 'vitest'
import { looksUntranslated, withStrictTranslation } from '../untranslated'

describe('looksUntranslated', () => {
  it('中译英却交回中文：没翻译', () => {
    expect(looksUntranslated('今天下午三点开会', '今天下午三点开会。', 'en')).toBe(true)
  })

  it('中译英正常翻译：不算', () => {
    expect(looksUntranslated('今天下午三点开会', 'The meeting is at 3 pm today.', 'en')).toBe(false)
  })

  it('中文里夹英文术语，按词计仍是中文为主：没翻译', () => {
    expect(looksUntranslated('今天部署 Kubernetes', '今天部署 Kubernetes。', 'en')).toBe(true)
  })

  it('英译中却交回英文：没翻译', () => {
    expect(looksUntranslated('Please review the pull request', 'Please review the pull request.', 'zh-Hans')).toBe(true)
  })

  it('译文里留着英文专有名词但以中文为主：不算', () => {
    expect(looksUntranslated('Deploy Kubernetes today', '今天部署 Kubernetes。', 'zh-Hans')).toBe(false)
  })

  it('原文本来就是目标文字：判断不了，不算（英译法、简译繁）', () => {
    expect(looksUntranslated('See you tomorrow', 'See you tomorrow', 'fr')).toBe(false)
    expect(looksUntranslated('软件更新', '软件更新', 'zh-Hant')).toBe(false)
  })

  it('日语译文整句都是汉字也不算没翻译', () => {
    expect(looksUntranslated('Meeting minutes', '会議議事録', 'ja')).toBe(false)
    expect(looksUntranslated('Meeting minutes', 'Meeting minutes', 'ja')).toBe(true)
  })

  it('俄语目标交回中文：没翻译', () => {
    expect(looksUntranslated('明天见', '明天见', 'ru')).toBe(true)
    expect(looksUntranslated('明天见', 'До завтра', 'ru')).toBe(false)
  })

  it('太短或没有文字时不判断', () => {
    expect(looksUntranslated('好', '好', 'en')).toBe(false)
    expect(looksUntranslated('123', '123', 'en')).toBe(false)
  })

  it('两套文字都常用的语言不判断（塞尔维亚语）', () => {
    expect(looksUntranslated('明天见', 'Vidimo se sutra', 'sr')).toBe(false)
  })
})

describe('withStrictTranslation', () => {
  it('在原提示词后补一句，并点名目标语言', () => {
    const prompt = withStrictTranslation('Translate into English.', 'en')
    expect(prompt.startsWith('Translate into English.\n\n')).toBe(true)
    expect(prompt).toContain('English')
  })

  it('没有原提示词时只给那一句', () => {
    expect(withStrictTranslation('', 'en').startsWith('Important:')).toBe(true)
  })
})
