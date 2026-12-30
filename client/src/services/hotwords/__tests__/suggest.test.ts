import { describe, expect, it } from 'vitest'
import { extractCorrections, isCandidate, soundSimilarity, suggestHotwords, type SuggestionEvidence } from '../suggest'

const polish = (asr: string, final: string, extra: Partial<SuggestionEvidence> = {}): SuggestionEvidence => ({ asr, final, ...extra })

/** 让「识别本来认得 / 用户常说」的计数够得上门槛：同一句话重复若干条 */
const filler = (text: string, n: number) => Array.from({ length: n }, () => polish(text, text))

describe('extractCorrections', () => {
  it('英文替换补齐到整词，不留半个词', () => {
    expect(extractCorrections('我用 Cloud 写代码', '我用 Claude 写代码')).toEqual([{ from: 'Cloud', to: 'Claude' }])
  })

  it('原文一侧按最终文字里那个词对应的范围取：拆成两个词的也要整段拿到', () => {
    expect(extractCorrections('Can you push the super base migration', 'Can you push the Supabase migration'))
      .toEqual([{ from: 'super base', to: 'Supabase' }])
  })

  it('AI 连口头禅一起删掉时，只取读音最像的那一段', () => {
    const corrections = extractCorrections('比如说那个“石山”的问题', '比如“时长”的问题')
    expect(corrections).toContainEqual({ from: '石山', to: '时长' })
  })

  it('单纯加字、删字不算替换', () => {
    expect(extractCorrections('嗯我们开会吧', '我们开会吧')).toEqual([])
  })
})

describe('isCandidate', () => {
  it('同音、等长的中文替换算听错', () => {
    expect(isCandidate({ from: '充值', to: '重置' })).toBe(true)
  })

  it('单字用字修正、改了字数的句子、以虚词收尾的片段都不算', () => {
    expect(isCandidate({ from: '的', to: '得' })).toBe(false)
    expect(isCandidate({ from: '我确实想想', to: '我确实想不出' })).toBe(false)
    expect(isCandidate({ from: '解决了也', to: '解决得也' })).toBe(false)
  })

  it('拆开的英文合成词并回一个算听错', () => {
    expect(isCandidate({ from: 'Tail scale', to: 'Tailscale' })).toBe(true)
    expect(isCandidate({ from: 'super base', to: 'Supabase' })).toBe(true)
  })

  it('只改大小写、只差数字、跨中英文的都不算', () => {
    expect(isCandidate({ from: 'tailscale', to: 'Tailscale' })).toBe(false)
    expect(isCandidate({ from: 'base', to: 'base64' })).toBe(false)
    expect(isCandidate({ from: '泵', to: 'Prompt' })).toBe(false)
  })

  it('英文同时比字母和读音码：Cloud / Claude 字母差两个，读音码相同', () => {
    expect(soundSimilarity('Cloud', 'Claude')).toBeGreaterThanOrEqual(0.6)
    expect(isCandidate({ from: 'Cloud', to: 'Claude' })).toBe(true)
  })
})

describe('suggestHotwords', () => {
  it('两条记录里都被改对的词会被推荐，并带上识别成了什么', () => {
    const out = suggestHotwords([
      polish('我在用 TelScale 连服务器', '我在用 Tailscale 连服务器', { timestamp: 1 }),
      polish('TellScale 又断了', 'Tailscale 又断了', { timestamp: 2 }),
    ], [])
    expect(out.map((s) => s.word)).toEqual(['Tailscale'])
    expect(out[0].records).toBe(2)
    expect(out[0].times).toBe(2)
    expect(out[0].fromManual).toBe(false)
    expect(out[0].heardAs.map((h) => h.text).sort()).toEqual(['TelScale', 'TellScale'])
    expect(out[0].lastSeenAt).toBe(2)
  })

  it('AI 只改对过一次不推荐；用户在录音校对里亲手改一次就推荐', () => {
    const once = [polish('我们用 Moraki 的交换机', '我们用 Meraki 的交换机')]
    expect(suggestHotwords(once, [])).toEqual([])
    const manual = [polish('我们用 Moraki 的交换机', '我们用 Meraki 的交换机', { manual: true })]
    const fromManual = suggestHotwords(manual, [])
    expect(fromManual.map((s) => s.word)).toEqual(['Meraki'])
    expect(fromManual[0].fromManual).toBe(true)
  })

  it('同一条里听错两次算两分', () => {
    const out = suggestHotwords([polish('先充值密码，充值完再登录', '先重置密码，重置完再登录')], [])
    expect(out.map((s) => s.word)).toEqual(['重置'])
    expect(out[0].score).toBe(2)
  })

  it('已经是热词的、用户点过不需要的不再推荐（不分大小写和空格）', () => {
    const evidence = [
      polish('我在用 TelScale 连服务器', '我在用 Tailscale 连服务器'),
      polish('TellScale 又断了', 'Tailscale 又断了'),
    ]
    expect(suggestHotwords(evidence, ['tail scale'])).toEqual([])
    expect(suggestHotwords(evidence, [], { dismissed: ['TAILSCALE'] })).toEqual([])
  })

  it('翻译、问答这类不是整理的记录不当证据', () => {
    const translated = polish('翻译成英文：用 TelScale 连服务器', 'Connect to the server with Tailscale')
    expect(suggestHotwords([translated, translated], [])).toEqual([])
  })

  it('识别原文里大多写对的词不推荐：偶尔写错是上下文问题', () => {
    const evidence = [
      ...filler('按住说话就能录音', 12),
      polish('安卓说话没反应', '按住说话没反应'),
      polish('安卓以后松开', '按住以后松开'),
    ]
    expect(suggestHotwords(evidence, [])).toEqual([])
  })

  it('被改掉的词在别处原样留着很多次，是 AI 改错了，不推荐', () => {
    const evidence = [
      ...filler('我在 Kiro 里写代码', 12),
      polish('打开 Kiro 设置', '打开 Kilo 设置'),
      polish('Kiro 又卡了', 'Kilo 又卡了'),
    ]
    expect(suggestHotwords(evidence, [])).toEqual([])
  })
})
