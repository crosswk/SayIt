// AI 整理最多等多久。整理请求本身（clientAiPolish）和录音的处理超时（recorder/helpers）
// 都按这一份算：处理超时必须给整理留够时间，否则整理还在跑，处理超时先到了。

/** 整理请求的基线等待时间（调用方没指定时）。翻译另给 12 秒（RecorderOrchestrator 的 TRANSLATE_AI_TIMEOUT_MS）。 */
export const CLIENT_AI_TIMEOUT_MS = 8_000

/**
 * 整理请求每多一个字，多等这么久。原来不管多长都只等 8 秒：输出和输入差不多长，
 * 慢一点的模型（本地 Ollama、强制思考的模型）整理几百字就会超时、退回原文；
 * 选区编辑要把整段选区重写一遍，几千字的选区一定超时。
 * 本机 DeepSeek 实测 761 字用 2 秒，这个斜率给慢模型留了 5 倍以上的余量。
 */
export const AI_TIMEOUT_PER_CHAR_MS = 15

/** 上限。Rust 那边单次请求 60 秒（ai_openai_compat::polish），这里必须更早放弃，前端才能自己收尾。 */
export const AI_TIMEOUT_MAX_MS = 45_000

/** 这次整理最多等多久。inputChars = 口述字数 + 选区字数（输出长度跟这两者走）。 */
export function computeAiPolishTimeoutMs(baseMs: number, inputChars: number): number {
  const scaled = baseMs + Math.max(0, inputChars) * AI_TIMEOUT_PER_CHAR_MS
  return Math.max(baseMs, Math.min(AI_TIMEOUT_MAX_MS, scaled))
}

/**
 * 录音停止时还不知道识别出多少字，按语速上限估：英文口述约每秒 15 个字符、中文 4~5 个字，
 * 取 15 让估计值总是不小于实际。
 */
const MAX_SPOKEN_CHARS_PER_SEC = 15

/**
 * 处理超时要额外让给 AI 整理的时间：整理请求比原来多等的那一段（超过 8 秒基线的部分）。
 * 短录音几乎不变（10 秒录音多 2.25 秒），五分钟的录音或长选区最多多 37 秒。
 */
export function aiProcessingAllowanceMs(audioDurationSec: number, selectedChars: number): number {
  const safeSec = Number.isFinite(audioDurationSec) ? Math.max(0, audioDurationSec) : 0
  const estimatedChars = Math.ceil(safeSec * MAX_SPOKEN_CHARS_PER_SEC) + Math.max(0, selectedChars)
  return computeAiPolishTimeoutMs(CLIENT_AI_TIMEOUT_MS, estimatedChars) - CLIENT_AI_TIMEOUT_MS
}
