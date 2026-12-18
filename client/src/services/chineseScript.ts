// 中文字形统一（issue #107 / #108）
//
// 为什么在客户端转、不往识别接口传参数：服务器的 Qwen3-ASR 只认 language=Chinese，
// 没有简繁之分，训练数据简繁混着，于是同一段话里会随机冒出繁体字；Groq Whisper、
// Gemini 等云端服务又反过来常给简体。各家都没有统一的字形参数，所以识别结果回到
// 客户端后统一转一遍 —— 所有工作模式、开不开 AI 整理都经过 applyTextTransforms。
//
// 用的是 OpenCC 的「只换字形」配置（tw2s / s2tw），不用带词汇转换的 twp：
// 实测 twp 会把「打开文件」改成「開啟檔案」、「Python 脚本」改成「Python 指令碼」，
// 用户说的是哪个词就该是哪个词，只是字形要统一。想要台湾用语的可以用文本替换。

import { addRuntimeEvent } from './debugLog'
import { getSetting } from './store'

export type ChineseScript = 'simplified' | 'traditional'

export const CHINESE_SCRIPT_KEY = 'chineseScript'
export const DEFAULT_CHINESE_SCRIPT: ChineseScript = 'simplified'

export async function getChineseScript(): Promise<ChineseScript> {
  const value = await getSetting<unknown>(CHINESE_SCRIPT_KEY, DEFAULT_CHINESE_SCRIPT)
  return value === 'traditional' ? 'traditional' : 'simplified'
}

type Convert = (text: string) => string

// 动态 import：繁转简的词典约 100 KB，简转繁约 1.1 MB（词组表），只加载用得到的那一份。
let toSimplified: Promise<Convert> | null = null
let toTraditional: Promise<Convert> | null = null

function loadConverter(script: ChineseScript): Promise<Convert> {
  if (script === 'simplified') {
    toSimplified ??= import('opencc-js/t2cn').then((m) => m.Converter({ from: 'tw', to: 'cn' }))
    return toSimplified
  }
  toTraditional ??= import('opencc-js/cn2t').then((m) => m.Converter({ from: 'cn', to: 'tw' }))
  return toTraditional
}

const HAN = /\p{Script=Han}/u
// 平假名、片假名（含半角片假名）。有假名就是日文：日文汉字和繁体字形大量重合，
// 转了会把「会議」改成「會議」、「午後」改成「午后」。
const KANA = /[\u3040-\u30ff\u31f0-\u31ff\uff66-\uff9f]/

/** 有汉字、且不是日文时才需要转。 */
export function needsScriptConversion(text: string): boolean {
  return HAN.test(text) && !KANA.test(text)
}

/**
 * 把文本里的中文统一成指定字形。
 *
 * 转换失败（比如词典分块加载失败）就原样返回并记一条日志：字形不统一只是不好看，
 * 不能因为它让整段识别结果插不进去（applyTextTransforms 抛错会退化成兜底卡片）。
 */
export async function convertChineseScript(text: string, script: ChineseScript): Promise<string> {
  if (!text || !needsScriptConversion(text)) return text
  try {
    const convert = await loadConverter(script)
    return convert(text)
  } catch (error) {
    // 失败的 Promise 不能留在缓存里，否则这次会话里每次都直接失败
    if (script === 'simplified') toSimplified = null
    else toTraditional = null
    addRuntimeEvent('warn', 'text', 'Chinese script conversion failed; text left unchanged', {
      script,
      error: String(error),
      textLen: text.length,
    })
    return text
  }
}
