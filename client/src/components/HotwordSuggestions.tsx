import { useEffect, useId, useMemo, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { InfoTip } from '@/components/ui/info-tip'
import { Tooltip } from '@/components/ui/tooltip'
import { t } from '@/i18n'
import { addRuntimeEvent } from '@/services/debugLog'
import { getManualCorrections, getSetting, listHistory, setSetting } from '@/services/store'
import type { HotwordSuggestion, SuggestionEvidence } from '@/services/hotwords/suggest'

/** 用户点过「忽略」的词，以后不再推荐 */
const DISMISSED_KEY = 'hotwordSuggestionsDismissed'
/** 只看最近这么多条：再往前的说法多半已经不常用了，几千条也要算零点几秒 */
const HISTORY_LIMIT = 3000
/** 一次最多列几个。推荐要低调（用户 2026-12-29 定），列一长串就成了待办清单 */
const SHOWN = 8

interface Loaded {
  list: HotwordSuggestion[]
  normalize: (word: string) => string
}

function evidenceText(suggestion: HotwordSuggestion): string {
  const heard = suggestion.heardAs
    .map((item) => t('dict.suggest.quoted', { text: item.text }))
    .join(t('common.listSeparator'))
  return suggestion.fromManual
    ? t('dict.suggest.heardManual', { heard })
    : t('dict.suggest.heardTimes', { heard, count: suggestion.times })
}

/**
 * 热词页底部的「可能想加的热词」。从历史记录里找反复被识别错、又被改对的词（见 services/hotwords/suggest.ts），
 * 只列出来，加不加由用户点。没有可推荐的就整块不显示。
 *
 * knownWords：用户已有的全部热词，包括关着的分类里的。推荐只在打开页面时算一次，加了或忽略之后在这里就地滤掉，
 * 不用重算。
 */
export default function HotwordSuggestions({
  knownWords,
  onAdd,
}: {
  knownWords: readonly string[]
  onAdd: (word: string) => Promise<void>
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [dismissed, setDismissed] = useState<string[]>([])
  const [adding, setAdding] = useState<string | null>(null)
  const idPrefix = useId()

  useEffect(() => {
    let cancelled = false
    // 推迟一点再算：拼音库要单独加载，几千条历史要算零点几秒，别和热词页首屏抢
    const timer = setTimeout(() => {
      void (async () => {
        const startedAt = performance.now()
        try {
          const [engine, history, corrections, saved] = await Promise.all([
            import('@/services/hotwords/suggest'),
            listHistory({ limit: HISTORY_LIMIT }),
            getManualCorrections(),
            getSetting<string[]>(DISMISSED_KEY, []),
          ])
          if (cancelled) return
          const evidence: SuggestionEvidence[] = [
            ...history.map((record) => ({ asr: record.asrText, final: record.llmText, timestamp: record.timestamp })),
            ...corrections
              .filter((item) => item.editedAsrText && item.editedAsrText !== item.originalAsrText)
              .map((item) => ({ asr: item.originalAsrText, final: item.editedAsrText, manual: true, timestamp: item.createdAt })),
          ]
          const dismissedWords = Array.isArray(saved) ? saved.filter((w): w is string => typeof w === 'string') : []
          // 多要一些：已有热词在渲染时才滤掉（打开页面那一刻热词表可能还没读完），名额不能先被它们占了
          const list = engine.suggestHotwords(evidence, knownWords, { dismissed: dismissedWords, limit: SHOWN * 4 })
          setDismissed(dismissedWords)
          setLoaded({ list, normalize: engine.normalizeTerm })
          // 只记数量，不记词：词来自用户说过的话
          addRuntimeEvent('info', 'hotwords', 'Hotword suggestions computed', {
            records: evidence.length,
            suggestions: list.length,
            ms: Math.round(performance.now() - startedAt),
          })
        } catch (error) {
          // 算不出来就不显示，不影响热词页本身
          addRuntimeEvent('warn', 'hotwords', 'Hotword suggestions failed', { error: String(error) })
        }
      })()
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
    // 只在打开页面时算一次，见组件注释
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const visible = useMemo(() => {
    if (!loaded) return []
    const skip = new Set([...knownWords, ...dismissed].map(loaded.normalize))
    return loaded.list.filter((item) => !skip.has(loaded.normalize(item.word))).slice(0, SHOWN)
  }, [dismissed, knownWords, loaded])

  if (visible.length === 0) return null

  const dismiss = (word: string) => {
    const next = [...dismissed, word]
    setDismissed(next)
    void setSetting(DISMISSED_KEY, next)
  }

  const add = async (word: string) => {
    setAdding(word)
    try {
      await onAdd(word)
    } finally {
      setAdding(null)
    }
  }

  return (
    <section className="mt-8" aria-labelledby="hotword-suggestions-title">
      {/* 只留一行灰字标题，说明收进 ⓘ：两行灰字挨着分不出谁是标题（规范「文字」一节） */}
      <div className="flex items-center gap-1.5">
        <h2 id="hotword-suggestions-title" className="text-sm text-muted-foreground">{t('dict.suggest.title')}</h2>
        <InfoTip content={<span className="block max-w-[320px]">{t('dict.suggest.desc')}</span>} label={t('dict.suggest.title')} />
      </div>
      {/* 小标签排成一行（用户在几种排法里选的）：一行一个词时右边大半是空的。
          标签里只写次数，「识别成什么」放进悬停提示；读屏从加号按钮的描述里读到它。
          虚线框和上面热词分类里的实底标签区分开，免得看成已经加进去了 */}
      <ul className="mt-2.5 flex flex-wrap gap-1.5">
        {visible.map((item, index) => {
          const evidence = evidenceText(item)
          const evidenceId = `${idPrefix}-${index}`
          return (
            <li key={item.word}>
              <Tooltip content={evidence}>
                <span className="inline-flex items-center gap-1 rounded-md border border-dashed border-faint py-0.5 pl-2 pr-0.5 text-xs">
                  <span>{item.word}</span>
                  <span className="text-muted-foreground">
                    {item.fromManual ? t('dict.suggest.manualShort') : t('dict.suggest.times', { count: item.times })}
                  </span>
                  <span id={evidenceId} hidden>
                    {evidence}
                  </span>
                  <button
                    type="button"
                    disabled={adding === item.word}
                    onClick={() => void add(item.word)}
                    aria-label={t('dict.suggest.addWord', { word: item.word })}
                    aria-describedby={evidenceId}
                    className="rounded-full p-0.5 text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => dismiss(item.word)}
                    aria-label={t('dict.suggest.dismissWord', { word: item.word })}
                    className="rounded-full p-0.5 text-faint outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </span>
              </Tooltip>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
