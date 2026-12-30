import { pinyin } from 'pinyin-pro'
import { doubleMetaphone } from 'double-metaphone'
import { computeAsrDiff, normalizeForDiff, type AsrDiffKind } from '@/lib/asrDiff'

/**
 * 热词推荐：在历史记录里找「识别成 X、最后被改成 Y」反复出现、读音又相近的 Y，建议用户加进热词。
 *
 * 只给建议，不自动加：推荐要低调，加不加由用户决定（用户 2026-12-29 定）。以前录音校对页有过
 * 「被动学习热词」，后来按用户要求去掉了，别把它改回静默添加。
 *
 * 证据有两种：AI 整理前后的差异，和用户在录音校对里亲手改的。后者是用户确认过的答案，权重更高；
 * 前者是 AI 的猜测，所以要同一个词被改对至少两次才推荐。
 *
 * 设计与在真实历史上的回测见 dev-docs/hotword-selection-research.md。
 */

export interface SuggestionEvidence {
  /** 识别原文 */
  asr: string
  /** 最终文字：AI 整理的结果，或用户在录音校对里改好的文字 */
  final: string
  /** 用户亲手改的 */
  manual?: boolean
  timestamp?: number
}

export interface HotwordSuggestion {
  word: string
  /** 证据分：AI 改对的每条记录最多 MAX_PER_RECORD 分，用户手改的每条 MANUAL_WEIGHT 分 */
  score: number
  /** 被改对的记录数 */
  records: number
  /** 一共被改对了几处（同一条里出现两次算两处），界面上说「几次」用它 */
  times: number
  /** 有没有用户在录音校对里亲手改过 */
  fromManual: boolean
  /** 识别成了什么，按次数排，最多 3 个 */
  heardAs: { text: string; count: number }[]
  /** 识别原文里本来就写对的记录数：写对的远多于写错的，说明识别本来就认得它 */
  asrAlreadyRight: number
  lastSeenAt: number
}

export interface SuggestOptions {
  /** 用户点过「不需要」的词 */
  dismissed?: readonly string[]
  minScore?: number
  limit?: number
}

const MANUAL_WEIGHT = 2
const MAX_PER_RECORD = 2
const MIN_SCORE = 2
const LIMIT = 20
/** 读音相似度下限。0.5 会放进「然后 → 还有」这类整理时的改写 */
const SOUND_SIMILARITY_MIN = 0.6
/** 识别原文里写对的记录数超过「写错被改对」的这么多倍，就当识别本来认得这个词 */
const KNOWN_RATIO = 3
const KNOWN_MIN = 10
/** 太长的记录 diff 慢，也多半是长篇改写 */
const MAX_TEXT_CHARS = 4000
/** 多短的句子改用单字重合判断是不是整理（见 looksLikePolish） */
const SHORT_TEXT_CHARS = 30

const HAN = /[\u3400-\u9fff]/
const HAN_ALL = /^[\u3400-\u9fff]+$/
/** 以字母开头：「3. Tell」这种是 AI 给句子加了列表序号 */
const LATIN_TERM = /^[A-Za-z][A-Za-z0-9 .+#-]*$/
const EDGE_JUNK = /^[\s\p{P}\p{S}]+|[\s\p{P}\p{S}]+$/gu
const WORD_CHAR = /[A-Za-z0-9]/

/** 比较用的形式：不分大小写、不管空格和连字符。存进热词表、和已有热词去重都用它。 */
export function normalizeTerm(text: string): string {
  return text.toLowerCase().replace(/[\s\-_.]/g, '')
}

function bigrams(text: string): Set<string> {
  const chars = [...text.replace(/[^A-Za-z\u3400-\u9fff]/g, '').toLowerCase()]
  const out = new Set<string>()
  for (let i = 0; i + 1 < chars.length; i++) out.add(chars[i] + chars[i + 1])
  return out
}

/**
 * 最终文字是不是原文「整理」出来的。翻译、问答、长篇改写多出来的词不是听错的，不能当证据。
 * 判据：两边的字符二元组重合 ≥ 40%（在 5074 条真实历史上，这条线留下了 96% 的记录）。
 */
export function looksLikePolish(asr: string, final: string): boolean {
  const a = bigrams(asr)
  const b = bigrams(final)
  if (a.size === 0 || b.size === 0) return false
  let shared = 0
  for (const x of a) if (b.has(x)) shared++
  if (shared / (a.size + b.size - shared) >= 0.4) return true
  // 短句换掉一个词，二元组就掉一大半（「充值密码 → 重置密码」只剩 1/5）。短句改按单字比：
  // 字数差不多、一半以上的字还在，就还是同一句话
  const charsA = [...asr.replace(/[^A-Za-z\u3400-\u9fff]/g, '').toLowerCase()]
  const charsB = [...final.replace(/[^A-Za-z\u3400-\u9fff]/g, '').toLowerCase()]
  const longer = Math.max(charsA.length, charsB.length)
  if (longer > SHORT_TEXT_CHARS || longer > Math.min(charsA.length, charsB.length) * 1.5) return false
  const pool = new Map<string, number>()
  for (const c of charsB) pool.set(c, (pool.get(c) ?? 0) + 1)
  let kept = 0
  for (const c of charsA) {
    const left = pool.get(c) ?? 0
    if (left > 0) {
      kept++
      pool.set(c, left - 1)
    }
  }
  return kept / longer >= 0.5
}

function levenshtein(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    let diag = row[0]
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const next = Math.min(row[j] + 1, row[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1))
      diag = row[j]
      row[j] = next
    }
  }
  return row[b.length]
}

function similarity(a: string, b: string): number {
  if (!a || !b) return 0
  return 1 - levenshtein(a, b) / Math.max(a.length, b.length)
}

/** 汉字转无调拼音，拉丁字母保留小写，其余丢掉。 */
function pinyinKey(text: string): string {
  let out = ''
  for (const m of text.matchAll(/[A-Za-z]+|[\u3400-\u9fff]+/g)) {
    out += HAN.test(m[0]) ? pinyin(m[0], { toneType: 'none', separator: '' }) : m[0].toLowerCase()
  }
  return out
}

function metaphoneKey(text: string): string {
  return doubleMetaphone(text.replace(/[^A-Za-z]/g, ''))[0] || ''
}

/**
 * 两段文字听起来有多像（0~1）。英文同时比字母和 Double Metaphone，取高的那个：
 * Cloud / Claude 字母差两个，读音码都是 KLT。
 */
export function soundSimilarity(a: string, b: string): number {
  const keyA = pinyinKey(a)
  const keyB = pinyinKey(b)
  let score = similarity(keyA, keyB)
  if (!HAN.test(a) && !HAN.test(b)) {
    score = Math.max(score, similarity(metaphoneKey(a), metaphoneKey(b)))
  }
  return score
}

export interface Correction {
  from: string
  to: string
}

/**
 * 一条记录里「删掉 X、换成 Y」的地方。只要成对的替换：单纯加字、删字是整理（去口头禅、补标点），不是听错。
 * 英文替换补齐到整词：diff 有时只切出单词的一部分（Promp / t），推荐出来就成了半个词。
 */
export function extractCorrections(asr: string, final: string): Correction[] {
  // computeAsrDiff 两边都先 trim，位置要按同样的文字算
  const a = normalizeForDiff(asr)
  const b = normalizeForDiff(final)
  const segments = computeAsrDiff(a, b)
  const out: Correction[] = []

  // 每一段在两边的起点，用来把最终文字里的位置换算回原文
  const spans: { kind: AsrDiffKind; a: number; b: number; len: number }[] = []
  {
    let pa = 0
    let pb = 0
    for (const segment of segments) {
      spans.push({ kind: segment.kind, a: pa, b: pb, len: segment.text.length })
      if (segment.kind !== 'insert') pa += segment.text.length
      if (segment.kind !== 'delete') pb += segment.text.length
    }
  }
  /**
   * 最终文字里的位置对应原文的哪里。相同的段一一对应；新插入的字原文里没有，落在插入点上。
   * 「删掉 X、插入 Y」那一处的起点要算在删掉的 X 前面，不然原文那一侧会少掉 X。
   */
  const toOriginal = (posB: number, atEnd: boolean): number => {
    for (let k = 0; k < spans.length; k++) {
      const span = spans[k]
      if (span.kind === 'delete') continue
      const endB = span.b + span.len
      if (atEnd ? !(posB > span.b && posB <= endB) : !(posB >= span.b && posB < endB)) continue
      if (span.kind === 'equal') return span.a + (posB - span.b)
      const before = spans[k - 1]
      return !atEnd && before?.kind === 'delete' ? before.a : span.a
    }
    return atEnd ? a.length : 0
  }
  let posA = 0
  let posB = 0
  // 上一处替换补齐整词后延伸到了哪：同一个词被 diff 切成几段时，后面几段已经算进去了
  let coveredA = 0
  let coveredB = 0
  let i = 0
  while (i < segments.length) {
    if (segments[i].kind === 'equal') {
      posA += segments[i].text.length
      posB += segments[i].text.length
      i++
      continue
    }
    let startA = posA
    let startB = posB
    while (i < segments.length && segments[i].kind !== 'equal') {
      if (segments[i].kind === 'delete') posA += segments[i].text.length
      else posB += segments[i].text.length
      i++
    }
    let endA = posA
    let endB = posB
    if (startA < coveredA || startB < coveredB) continue
    // 单纯加字、删字是整理（去口头禅、补标点、加复数），不是听错
    if (endA === startA || endB === startB) continue
    const touchesWord = (text: string, s: number, e: number) =>
      WORD_CHAR.test(text[s - 1] ?? '') || WORD_CHAR.test(text[s] ?? '') || WORD_CHAR.test(text[e - 1] ?? '') || WORD_CHAR.test(text[e] ?? '')
    if (touchesWord(a, startA, endA) || touchesWord(b, startB, endB)) {
      // diff 常把 Cloud → Claude 切成「Cl / o→a / ud / +e」，只取改动的那几个字母会得到半个词。
      // 先把最终文字那边补成整词，再看它在原文里对应哪一段：Supabase 在原文里是 super base 两个词
      while (startB > 0 && WORD_CHAR.test(b[startB - 1])) startB--
      while (endB < b.length && WORD_CHAR.test(b[endB])) endB++
      startA = Math.min(startA, toOriginal(startB, false))
      endA = Math.max(endA, toOriginal(endB, true))
      while (startA > 0 && WORD_CHAR.test(a[startA - 1])) startA--
      while (endA < a.length && WORD_CHAR.test(a[endA])) endA++
      coveredA = endA
      coveredB = endB
    }
    const from = a.slice(startA, endA).replace(EDGE_JUNK, '')
    const to = b.slice(startB, endB).replace(EDGE_JUNK, '')
    if (from && to && from !== to) out.push({ from: trimToSoundAlike(from, to), to })
  }
  return out
}

/**
 * AI 整理常把口头禅连同听错的词一起删掉，diff 就把它们并成一处：「那个“石山」→「时长」。
 * 这时在原文那一侧找一段和 Y 差不多长、读音最像的，当作真正听错的部分。
 */
function trimToSoundAlike(from: string, to: string): string {
  const fromChars = [...from]
  const toLength = [...to].length
  if (fromChars.length <= toLength + 1 || soundSimilarity(from, to) >= SOUND_SIMILARITY_MIN) return from
  let best = from
  let bestScore = soundSimilarity(from, to)
  for (let len = Math.max(1, toLength - 1); len <= toLength + 1; len++) {
    for (let start = 0; start + len <= fromChars.length; start++) {
      const piece = fromChars.slice(start, start + len).join('').replace(EDGE_JUNK, '')
      if (!piece || /[\s\p{P}]/u.test(piece)) continue
      const score = soundSimilarity(piece, to)
      if (score > bestScore) {
        best = piece
        bestScore = score
      }
    }
  }
  return best
}

const lettersOf = (text: string) => text.toLowerCase().replace(/[^a-z]/g, '')

/**
 * 以虚词开头或结尾的中文片段是句子的一截，不是词：「解决得也」「字幕和」「再清洗」。
 * 两张表分开：「时长」「会话」开头的字可以出现在词首，但「涂色时」「搜索时也能」里的时、能不会是词尾。
 */
// i18n-allow-start: 中文虚词表，是数据不是界面文案
const HAN_BAD_START = new Set([...'的得地了也和与及或在再就都还把被让给对向往为是来去着'])
const HAN_BAD_END = new Set([...'的得地了也和与及或等着过吗呢吧啊嘛么就都还时会能要在'])
// i18n-allow-end

/** Y 像不像一个值得加进热词表的词，以及 X → Y 像不像听错。 */
export function isCandidate({ from, to }: Correction): boolean {
  if (HAN_ALL.test(to)) {
    // 单字的改动几乎都是「的 / 得 / 地」「他 / 它」这类用字修正。
    // 听错基本不改字数（石山 → 时长、充值 → 重置）；字数变了的是 AI 在改写句子（我确实想想 → 我确实想不出）
    if (to.length < 2 || to.length > 6) return false
    if (!HAN_ALL.test(from) || [...from].length !== [...to].length) return false
    if (HAN_BAD_START.has(to[0]) || HAN_BAD_END.has(to[to.length - 1])) return false
  } else {
    if (HAN.test(to) || !LATIN_TERM.test(to)) return false
    if ((to.match(/[A-Za-z]/g) || []).length < 2) return false
    if (to.trim().split(/\s+/).length > 4) return false
    // 只差数字（base → base64、列表序号）不是听错
    if (lettersOf(from) === lettersOf(to) && normalizeTerm(from) !== normalizeTerm(to)) return false
  }
  if (normalizeTerm(from) === normalizeTerm(to)) {
    // 拆开的合成词并回一个（Tail scale → Tailscale、Open Claw → OpenClaw）：英文口述最常见的错法之一，
    // 热词能让识别直接写对。只改大小写的不算：识别听对了，只是写法不同（回测里还冒出过 AI 写的 NanobalaNa）
    return /\s/.test(from) && !/\s/.test(to)
  }
  // 一边是中文、一边是英文：多半是翻译或改写，读音规则也比不了
  if (HAN.test(from) !== HAN.test(to)) return false
  return soundSimilarity(from, to) >= SOUND_SIMILARITY_MIN
}

function countMentions(word: string, texts: readonly string[]): number {
  const han = HAN.test(word)
  const needle = han ? word : word.toLowerCase()
  let n = 0
  for (const text of texts) if ((han ? text : text.toLowerCase()).includes(needle)) n++
  return n
}

export function suggestHotwords(
  evidence: readonly SuggestionEvidence[],
  existingHotwords: readonly string[],
  options: SuggestOptions = {},
): HotwordSuggestion[] {
  const minScore = options.minScore ?? MIN_SCORE
  const limit = options.limit ?? LIMIT
  const skip = new Set([...existingHotwords, ...(options.dismissed ?? [])].map(normalizeTerm))

  interface Tally {
    forms: Map<string, number>
    heard: Map<string, number>
    score: number
    records: number
    times: number
    fromManual: boolean
    lastSeenAt: number
  }
  const tallies = new Map<string, Tally>()

  for (const item of evidence) {
    const asr = item.asr?.trim() ?? ''
    const final = item.final?.trim() ?? ''
    if (!asr || !final || asr === final) continue
    if (asr.length > MAX_TEXT_CHARS || final.length > MAX_TEXT_CHARS) continue
    if (!item.manual && !looksLikePolish(asr, final)) continue

    const inRecord = new Map<string, number>()
    for (const correction of extractCorrections(asr, final)) {
      if (!isCandidate(correction)) continue
      const key = normalizeTerm(correction.to)
      if (skip.has(key)) continue
      let tally = tallies.get(key)
      if (!tally) {
        tally = { forms: new Map(), heard: new Map(), score: 0, records: 0, times: 0, fromManual: false, lastSeenAt: 0 }
        tallies.set(key, tally)
      }
      tally.times += 1
      if (item.manual) tally.fromManual = true
      tally.forms.set(correction.to, (tally.forms.get(correction.to) ?? 0) + 1)
      tally.heard.set(correction.from, (tally.heard.get(correction.from) ?? 0) + 1)
      const seen = inRecord.get(key) ?? 0
      inRecord.set(key, seen + 1)
      if (seen === 0) {
        tally.records += 1
        tally.lastSeenAt = Math.max(tally.lastSeenAt, item.timestamp ?? 0)
      }
      // 同一条里听错两次是两次独立的识别错误，算两分；再多不加，免得一大段话只围着一个词说就凑够了。
      // 用户手改的一次就够：那是他确认过的答案
      if (item.manual) {
        if (seen === 0) tally.score += MANUAL_WEIGHT
      } else if (seen < MAX_PER_RECORD) {
        tally.score += 1
      }
    }
  }

  const asrTexts = evidence.map((item) => item.asr ?? '')
  const finalTexts = evidence.map((item) => item.final ?? '')
  const topOf = (counts: Map<string, number>) => [...counts.entries()].sort((a, b) => b[1] - a[1])
  const common = (count: number, records: number) => count >= KNOWN_MIN && count > records * KNOWN_RATIO
  const out: HotwordSuggestion[] = []
  for (const tally of tallies.values()) {
    if (tally.score < minScore) continue
    const word = topOf(tally.forms)[0][0]
    // 识别原文里大多写对了（安卓 → 按住，「按住」写对过上百次）：识别本来认得它，偶尔写错是上下文问题
    const asrAlreadyRight = countMentions(word, asrTexts)
    if (common(asrAlreadyRight, tally.records)) continue
    // 反过来，被改掉的 X 在别的记录的最终文字里原样留着很多次（Kiro 被改成 Kilo）：X 本来就是用户常说的词，是 AI 改错了
    const heard = topOf(tally.heard)[0][0]
    if (common(countMentions(heard, finalTexts), tally.records)) continue
    out.push({
      word,
      score: tally.score,
      records: tally.records,
      times: tally.times,
      fromManual: tally.fromManual,
      heardAs: topOf(tally.heard).slice(0, 3).map(([text, count]) => ({ text, count })),
      asrAlreadyRight,
      lastSeenAt: tally.lastSeenAt,
    })
  }
  out.sort((a, b) => b.score - a.score || b.lastSeenAt - a.lastSeenAt)
  return out.slice(0, limit)
}
