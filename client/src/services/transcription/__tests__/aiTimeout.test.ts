import { describe, expect, it } from 'vitest'
import {
  AI_TIMEOUT_MAX_MS,
  CLIENT_AI_TIMEOUT_MS,
  aiProcessingAllowanceMs,
  computeAiPolishTimeoutMs,
} from '../aiTimeout'

describe('computeAiPolishTimeoutMs', () => {
  it('短句几乎还是原来的 8 秒', () => {
    expect(computeAiPolishTimeoutMs(CLIENT_AI_TIMEOUT_MS, 0)).toBe(8_000)
    expect(computeAiPolishTimeoutMs(CLIENT_AI_TIMEOUT_MS, 50)).toBe(8_750)
  })

  it('长文本按字放宽，最多 45 秒', () => {
    // 本机日志里最长的一段整理是 761 字（DeepSeek 用了 2 秒）
    expect(computeAiPolishTimeoutMs(CLIENT_AI_TIMEOUT_MS, 761)).toBe(19_415)
    expect(computeAiPolishTimeoutMs(CLIENT_AI_TIMEOUT_MS, 6_000)).toBe(AI_TIMEOUT_MAX_MS)
  })

  it('调用方给的基线比上限还大时不往下压（翻译 12 秒那类）', () => {
    expect(computeAiPolishTimeoutMs(12_000, 0)).toBe(12_000)
    expect(computeAiPolishTimeoutMs(60_000, 100)).toBe(60_000)
  })
})

describe('aiProcessingAllowanceMs', () => {
  it('处理超时让出的时间不小于整理请求实际多等的时间', () => {
    // 10 秒录音，中文实际约 50 字：整理多等 750ms，让出的按 150 字估 2250ms
    const allowance = aiProcessingAllowanceMs(10, 0)
    expect(allowance).toBe(2_250)
    expect(allowance).toBeGreaterThanOrEqual(computeAiPolishTimeoutMs(CLIENT_AI_TIMEOUT_MS, 50) - CLIENT_AI_TIMEOUT_MS)
  })

  it('选区字数也算进去，最多让出到整理的上限', () => {
    expect(aiProcessingAllowanceMs(3, 3_000)).toBe(AI_TIMEOUT_MAX_MS - CLIENT_AI_TIMEOUT_MS)
    expect(aiProcessingAllowanceMs(300, 0)).toBe(AI_TIMEOUT_MAX_MS - CLIENT_AI_TIMEOUT_MS)
  })

  it('时长异常时不让出', () => {
    expect(aiProcessingAllowanceMs(Number.NaN, 0)).toBe(0)
    expect(aiProcessingAllowanceMs(-5, 0)).toBe(0)
  })
})
