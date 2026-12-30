import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import { X, Search, RotateCcw, ChevronDown, ChevronUp, Plus, Trash2, Download, Info } from 'lucide-react'
import { InfoTip } from '@/components/ui/info-tip'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { Switch } from '@/components/ui/switch'
import { Tooltip } from '@/components/ui/tooltip'
import {
  ASR_PLATFORMS,
  ASR_PROVIDERS,
  asrModelsOf,
  type AsrPlatform,
} from '@/features/settings/asrProviderCatalog'
import {
  expectedClientCap,
  expectedHotwordDelivery,
  foldHotwordDelivery,
  hotwordDependsOnStreamingPath,
  hotwordUndecidedReason,
  type HotwordUiState,
  type HotwordUndecidedReason,
} from '@/lib/asrModels'
import { cn } from '@/lib/utils'
import * as bridge from '@/services/bridge'
import { exportHotwords } from '@/services/exports'
import { getSetting } from '@/services/store'
import { BUILTIN_SETS, MAX_HOTWORDS, orderForLocalAsr } from '@/services/hotwords/model'
import { builtinInputKey, useHotwordsManager } from '@/services/hotwords/useHotwordsManager'
import TextReplacementSection from '@/components/TextReplacementSection'
import HotwordSuggestions from '@/components/HotwordSuggestions'
import TextFormatSection from '@/components/TextFormatSection'
import { useSortable, DragHandle } from '@/components/ui/sortable'
import { t, type TranslationKey } from '@/i18n'
import { RichText } from '@/i18n/RichText'
import { useT } from '@/i18n/useT'
import { inputClass } from '@/components/ui/input'
import { Segmented } from '@/components/ui/segmented'
import { PageHeader } from '@/components/ui/page-header'
import { IconButton } from '@/components/ui/icon-button'
import { iconButtonClass } from '@/components/ui/icon-button'

type Tab = 'hotwords' | 'replacement'

/** 超过该数量的热词总数时，给出"过多可能反而降低准确率"的软提示 */
const HOTWORD_SOFT_LIMIT = 200
/** 单个分类内词条超过该数量时折叠，只显示前 N 个 + 展开按钮，避免一大片平铺 */
const CHIPS_COLLAPSE_LIMIT = 30
/** 本地模型带不上的词最多列这么多个：几百个词全列出来就没法读了，后面只说「等」。 */
const OVERFLOW_WORDS_SHOWN = 8

function formatWordList(words: string[]): string {
  const shown = words.slice(0, OVERFLOW_WORDS_SHOWN).join(t('common.listSeparator'))
  return words.length > OVERFLOW_WORDS_SHOWN ? t('dict.delivery.wordListMore', { words: shown }) : shown
}

/** 删除、恢复默认、拖动手柄：平时不显示，鼠标移到这一类上或键盘聚焦到它才出来（方案 B） */
const HOVER_ONLY = 'opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 focus-visible:opacity-100'

/**
 * 一个分类的标题行：名字、词数，右边是删除 / 恢复默认和开关。
 * 原来名字下面还有一行「自定义 · 2 / 2 词」「常见 AI 模型与术语 · 23 / 23 词」，两行灰字一类一份，
 * 方案 B 并成名字后面的一个数（关着的写「已关闭」，没全生效的写 生效 / 总数）。
 */
function CategoryHeader({
  titleId,
  name,
  active,
  activeCount,
  totalCount,
  action,
  toggle,
}: {
  titleId: string
  name: string
  active: boolean
  activeCount: number
  totalCount: number
  action: ReactNode
  toggle: ReactNode
}) {
  const count = !active
    ? t('dict.wordCountOff', { count: totalCount })
    : activeCount < totalCount
      ? t('dict.wordCountPartial', { active: activeCount, total: totalCount })
      : t('dict.wordCount', { count: totalCount })
  return (
    <div className={cn('flex items-center gap-3', active && 'mb-2.5')}>
      <div className="flex min-w-0 flex-1 items-baseline gap-2">
        <p id={titleId} className={cn('min-w-0 truncate text-sm font-medium', !active && 'text-muted-foreground')}>{name}</p>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{count}</span>
      </div>
      <div className="flex shrink-0 items-center gap-3">
        {action}
        {toggle}
      </div>
    </div>
  )
}

/**
 * 标签末尾的「+ 添加」，点一下就地变成一个小输入框：回车添加、可以接着输下一个；Esc 或空着点开就收回。
 * 代替原来每个分类一个整行的输入框和「添加」按钮。逗号分隔照旧；粘贴进来的换行换成逗号（单行输入框会把换行吞掉）。
 */
function AddWordChip({
  value,
  onChange,
  onSubmit,
}: {
  value: string
  onChange: (value: string) => void
  onSubmit: () => Promise<void> | void
}) {
  const [editing, setEditing] = useState(false)
  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => setEditing(true)}
        className="inline-flex items-center gap-1 rounded-md border border-dashed border-faint px-2 py-0.5 text-xs text-muted-foreground outline-none transition-colors hover:border-foreground/20 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Plus className="h-3 w-3" aria-hidden />
        {t('dict.addWordChip')}
      </button>
    )
  }
  return (
    <input
      autoFocus
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && value.trim()) {
          e.preventDefault()
          void onSubmit()
        }
        if (e.key === 'Escape') {
          e.preventDefault()
          onChange('')
          setEditing(false)
        }
      }}
      onPaste={(e) => {
        const text = e.clipboardData.getData('text')
        if (!/[\r\n]/.test(text)) return
        e.preventDefault()
        const joined = text.split(/[\r\n]+/).map((part) => part.trim()).filter(Boolean).join(', ')
        onChange(value.trim() ? `${value.trim()}, ${joined}` : joined)
      }}
      onBlur={() => { if (!value.trim()) setEditing(false) }}
      placeholder={t('dict.addWordInline')}
      aria-label={t('dict.addWordInline')}
      className={inputClass('h-6 w-48 rounded-md px-2 text-xs')}
    />
  )
}

/** 词条标签列表：数量多时折叠（搜索中不折叠，避免藏起匹配项）。tail 跟在最后一个标签后面（「+ 添加」）。 */
function WordChips({
  words,
  onRemove,
  expandAll = false,
  tail,
}: {
  words: string[]
  onRemove: (word: string) => void
  expandAll?: boolean
  tail?: ReactNode
}) {
  const [expanded, setExpanded] = useState(false)
  const overflow = words.length > CHIPS_COLLAPSE_LIMIT
  const shown = expanded || expandAll || !overflow ? words : words.slice(0, CHIPS_COLLAPSE_LIMIT)

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {shown.map((word) => (
          <span
            key={word}
            className="inline-flex items-center gap-1 rounded-md border bg-muted px-2 py-0.5 text-xs"
          >
            {word}
            <button
              onClick={() => onRemove(word)}
              className="rounded-full p-0.5 transition-colors hover:bg-destructive/10 hover:text-destructive"
              aria-label={t('dict.deleteWord', { word })}
            >
              <X className="h-2.5 w-2.5 text-muted-foreground" />
            </button>
          </span>
        ))}
        {tail}
      </div>
      {overflow && !expandAll && (
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          className="text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          {expanded ? t('dict.collapse') : t('dict.expandAll', { count: words.length })}
        </button>
      )}
    </div>
  )
}

/**
 * 那句话该说哪一条。
 *
 * 「未确定」有三种成因，**展示状态可以共用，说明不能共用**。原来三种都套同一句
 * 「等第一次识别或测试连接之后才能确定」，而那句只对「auto 协议还没探测」成立：
 * 声明缺失是 SayIt 的 bug，查询失败是命令没调通，这两种再录一百次也不会变 ——
 * 让用户反复口述去等一个永远不来的结果，是把可指认的故障说成正常等待。
 */
function deliveryMessageKey(
  ui: HotwordUiState,
  reason: HotwordUndecidedReason | null,
): TranslationKey {
  if (ui === 'sent') return 'dict.delivery.sent'
  if (ui === 'not_sent') return 'dict.delivery.notSent'
  switch (reason) {
    // Rust 返回 unknown_provider：我们漏了声明，不是用户配置的问题
    case 'declaration_missing': return 'dict.delivery.undecidedDeclaration'
    // 命令没调通（旧版本二进制没有这个 command、IPC 异常）
    case 'query_failed': return 'dict.delivery.undecidedQueryFailed'
    // auto 协议尚未探测 —— 只有这一种能靠"再用一次"解决
    default: return 'dict.delivery.undecided'
  }
}

/**
 * 当前这套配置拿热词做什么。
 *
 * 为什么不是一张「各模型对热词的支持」表：那张表（0.1.1 加的）硬编码 7 行、永远显示
 * 同一份内容，漏了 Groq / OpenAI / OpenAI 兼容 / OpenRouter / MiMo / Gemini 六家，
 * 还把「不支持」限定成本地模型的问题 —— 于是用 FunASR 的人看到的是一张"云端全是支持"
 * 的表，而他的热词一条都没进请求（issue #67）。
 *
 * 判据全部来自运行时：工作模式 + 当前 provider + 实时字幕开关，云端那档直接问 Rust
 * （providers/capabilities.rs 是唯一声明处）。前端不再自己存一份清单。
 */
/**
 * position：一切正常时页面顶上什么都不写，「各识别服务的热词支持」这个入口放到页面最下面（bottom）；
 * 有需要用户知道的情况（不发送、没确定、超过发送上限……）才在顶上（top）显示，入口跟在那句话后面。
 */
function HotwordDeliveryNotice({ hotwords, position }: { hotwords: string[]; position: 'top' | 'bottom' }) {
  const hotwordCount = hotwords.length
  const [tableOpen, setTableOpen] = useState(false)
  /** 本地模型：这张表实际带上哪些、哪些带不上，问 Rust（和识别同一份规则） */
  const [localPlan, setLocalPlan] = useState<bridge.LocalHotwordPlan | 'failed' | null>(null)
  const [state, setState] = useState<{
    ui: HotwordUiState
    /** 走流式还是回落会改变结论 —— 为真时要说明"取决于实时字幕这次能不能连上" */
    pathDependent: boolean
    /** SayIt 自设的发送条数上限，null = 不截断 */
    clientCap: number | null
    /** 云端模式才有转写后的空格还原 */
    hasSpacingRestore: boolean
    /** ui 为 'undecided' 时，究竟卡在哪一种未确定上（三种的处置办法完全不同） */
    undecidedReason: HotwordUndecidedReason | null
    /** 本地模型：「不支持」和「超过上限」的说明和云端不一样；带不带由选中的模型决定 */
    local?: { modelId: string }
  } | null>(null)

  useEffect(() => {
    let disposed = false

    const load = async () => {
      const mode = await getSetting('workMode', 'server') as string

      // 本地引擎：带不带、带哪些由选中的模型决定，问 Rust（catalog::hotword_policy），见下面的 localPlan。
      if (mode === 'local') {
        const modelId = await getSetting('localAsr.modelId', 'sensevoice-small-gguf') as string
        if (!disposed) {
          setState({
            ui: 'sent',
            pathDependent: false,
            clientCap: null,
            hasSpacingRestore: true,
            undecidedReason: null,
            local: { modelId },
          })
        }
        return
      }
      // 服务器模式：热词随 start 消息发给服务端（ServerProvider 的 start payload）。
      if (mode === 'server') {
        if (!disposed) {
          setState({
            ui: 'sent',
            pathDependent: false,
            clientCap: null,
            hasSpacingRestore: false,
            undecidedReason: null,
          })
        }
        return
      }

      const [provider, protocol, workspaceId, streamingOn] = await Promise.all([
        getSetting('cloudAsr.provider', '') as Promise<string>,
        getSetting('cloudAsr.protocol', 'auto') as Promise<string>,
        getSetting('cloudAsr.qwen.workspaceId', '') as Promise<string>,
        getSetting('streamingDisplayEnabled', false) as Promise<boolean>,
      ])
      // baseUrl + model 要一起给：auto 协议的探测结果按「地址 + 模型」缓存，
      // 少给一个就查不到那条缓存，会把已经探明的配置显示成"未确定"。
      const [baseUrl, model] = await Promise.all([
        getSetting('cloudAsr.baseUrl', '') as Promise<string>,
        getSetting('cloudAsr.model', '') as Promise<string>,
      ])
      const capability = await bridge.asrHotwordCapability(provider, {
        ...(model ? { model } : {}),
        ...(baseUrl ? { baseUrl } : {}),
        ...(protocol && protocol !== 'auto' ? { protocol } : {}),
      })
      if (disposed) return
      if (!capability) {
        // 查不到（老版本 Rust、IPC 失败）不能编一个答案，显示"未确定"。
        setState({
          ui: 'undecided',
          pathDependent: false,
          clientCap: null,
          hasSpacingRestore: true,
          // 和"协议还没探测"共用展示状态，但原因必须留住：那句"第一次识别之后就能
          // 确定"对这一种不成立 —— 命令根本没调通，再录一百次也不会变。
          undecidedReason: 'query_failed',
        })
        return
      }
      const pathOpts = {
        streamingDisplayEnabled: Boolean(streamingOn),
        provider,
        qwenWorkspaceId: workspaceId,
      }
      const delivery = expectedHotwordDelivery(capability, pathOpts)
      setState({
        ui: foldHotwordDelivery(delivery),
        pathDependent: hotwordDependsOnStreamingPath(capability),
        // 取**这条路径**上的上限，不是这家的概括。两者的区别在 OpenAI live 上会显形：
        // 关掉实时字幕走文件端点，热词一条都不发，这时报上限就是在自相矛盾。
        clientCap: expectedClientCap(capability, pathOpts),
        hasSpacingRestore: true,
        undecidedReason: hotwordUndecidedReason(delivery),
      })
    }

    void load()
    // 「OpenAI 兼容」的 auto 协议要到第一次转写才探测出来（探测发生在 cloud_transcribe
    // 内部）。不重查的话，热词页一直开着的用户会永远看到"还没探测出来"——
    // 而答案在他第一次口述之后就已经有了。
    const onCapabilityMaybeChanged = () => { void load() }
    window.addEventListener(bridge.ASR_CAPABILITY_MAYBE_CHANGED_EVENT, onCapabilityMaybeChanged)
    return () => {
      disposed = true
      window.removeEventListener(bridge.ASR_CAPABILITY_MAYBE_CHANGED_EVENT, onCapabilityMaybeChanged)
    }
  }, [])

  // 带不上的是哪几个取决于整张表和它的顺序，所以热词一变就重查。顺序要和识别时一样先过 orderForLocalAsr。
  const localModelId = state?.local?.modelId
  useEffect(() => {
    if (!localModelId) return
    let disposed = false
    bridge.localHotwordPlan(localModelId, orderForLocalAsr(hotwords))
      .then((plan) => { if (!disposed) setLocalPlan(plan) })
      .catch(() => { if (!disposed) setLocalPlan('failed') })
    return () => { disposed = true }
  }, [localModelId, hotwords])

  if (!state) return null
  // 本地模式的结论来自 localPlan。还没查回来时先不显示，免得先闪一句错的结论。
  if (state.local && localPlan === null) return null
  const plan = state.local && localPlan !== 'failed' ? localPlan : null
  const view = !state.local
    ? state
    : plan
      ? { ...state, ui: (plan.limit > 0 ? 'sent' : 'not_sent') as HotwordUiState, clientCap: plan.limit || null }
      : { ...state, ui: 'undecided' as HotwordUiState, undecidedReason: 'query_failed' as HotwordUndecidedReason }
  const overflowWords = plan?.overflow ?? []
  const unsupportedCount = plan && plan.limit > 0 ? plan.unsupported.length : 0
  const overCap = state.local
    ? overflowWords.length > 0
    : view.clientCap !== null && hotwordCount > view.clientCap
  const quiet = view.ui === 'sent' && !view.pathDependent && !overCap && unsupportedCount === 0
  if (quiet !== (position === 'bottom')) return null

  const tone = view.ui === 'sent'
    ? 'text-muted-foreground'
    : view.ui === 'undecided'
      ? 'text-muted-foreground'
      : 'text-warning-strong'

  return (
    <div className={cn('space-y-1 text-xs leading-relaxed', position === 'top' ? 'mb-4 -mt-1' : 'mt-4', tone)}>
      {/* 完整对照的入口跟在结论后面，同一行 —— 用户读完"当前这套会不会发送"，
          紧接着最想问的就是"那别的呢"。
          原来这里写的是"完整对照见文档《SayIt 语音识别配置》"，那句话没有落点：
          文档在仓库里，用户在应用内点不到，等于把他推去一个不存在的地方。
          现在改成应用内打开，表格现问 Rust 现渲染（见 HotwordSupportTable）。 */}
      <p>
        {/* 一切正常（热词会发送）时不写那句「热词会随每次识别一起发送」：这是默认情况，不用告诉用户。
            只有不发送、还没确定这类需要他知道的状态才写（用户 2026-12-19：这一页的说明有点乱）。 */}
        {view.ui !== 'sent' && (
          <>
            <RichText
              text={t(view.local && view.ui === 'not_sent'
                ? 'dict.delivery.localNotSent'
                : deliveryMessageKey(view.ui, view.undecidedReason))}
            />{' '}
          </>
        )}
        <button
          type="button"
          onClick={() => setTableOpen(true)}
          className="text-muted-foreground underline decoration-dotted underline-offset-2 transition-colors hover:text-foreground"
        >
          {t('dict.delivery.openTable')}
        </button>
      </p>
      {/* 回落会翻转结论的那两家（OpenAI live / Gemini live）必须说明，否则用户看到的
          结论会在建连失败那一次悄悄失效，而他不会知道。 */}
      {view.pathDependent && (
        <p><RichText text={t('dict.delivery.pathDependent')} /></p>
      )}
      {/* 客户端截断：说清是 SayIt 发送时的上限，不是服务端限制。
          clientCap 已经是**当前路径**上那份（见 expectedClientCap）—— 按 provider 取
          一个数会让 OpenAI live 关掉字幕时同时显示"不发送"和"最多发 100 个"。 */}
      {!view.local && overCap && view.clientCap !== null && (
        <p className="text-warning-strong">
          <RichText text={t('dict.delivery.clientCap', { cap: view.clientCap, count: hotwordCount })} />
        </p>
      )}
      {/* 本地模型名额少（50 个），只说「超出的不带」用户不知道是哪几个、该怎么调，所以把词列出来。
          列表来自 Rust 的 plan_vocabulary，和识别时实际发送的是同一份。 */}
      {view.local && overCap && view.clientCap !== null && (
        <p className="text-warning-strong">
          <RichText
            text={t('dict.delivery.localCap', {
              cap: view.clientCap,
              count: overflowWords.length,
              words: formatWordList(overflowWords),
            })}
          />
        </p>
      )}
      {unsupportedCount > 0 && (
        <p><RichText text={t('dict.delivery.localAsciiOnly', { count: unsupportedCount })} /></p>
      )}
      {/* 不进 ASR 时给替代路径，但必须说清它要两个开关都开着 —— 「热词注入提示词」
          默认关闭，且依赖 AI 整理（AI 整理本身还可能因短录音跳过或调用失败）。
          不能让用户以为有自动兜底。 */}
      {view.ui === 'not_sent' && (
        <p><RichText text={t('dict.delivery.fallbackHint')} /></p>
      )}
      {/* 原来这里还有一段「热词仍会用于识别后的写法还原（Say It → SayIt）」。用户 2026-12 嫌这一页说明太多，
          删了：下面那句「可以让 AI 纠正」已经回答了「热词还有没有用」，写法还原的细节留在热词支持对照表的脚注里。 */}
      {tableOpen && <HotwordSupportTable onClose={() => setTableOpen(false)} />}
    </div>
  )
}

/** 对照表里一行的展示状态。 */
interface SupportRow {
  /**
   * 平台 id，用于分组小标题。
   *
   * 存 id 而不是存 `entry.label` 的结果：那个 label 是个 getter（`t()` 调用），
   * 把它的返回值抓进 state 就把加载那一刻的语言固化了 —— 弹窗开着时切换语言，
   * 分组标题会留在旧语言上。渲染时再取，语言就永远是当前的。
   * 同一个坑在 `asrProviderCatalog.ts` 的 `AsrProvider.label` 上有注释。
   */
  platform: AsrPlatform
  /** 模型显示名（就是模型 id，和服务商文档、账单上的写法一致） */
  model: string
  /** 运行时 provider，用于和当前配置比对、以及取能力 */
  provider: string
  /** 这家有没有流式实现 */
  hasStreamingPath: boolean
  /** 开着实时字幕那条路的结论 */
  streaming: HotwordUiState
  /** 关掉实时字幕（或建连失败回落）那条路的结论 */
  buffered: HotwordUiState
  /** 两条路径各自的发送上限 */
  streamingCap: number | null
  bufferedCap: number | null
}

/**
 * 「各服务对热词的支持」完整对照表。
 *
 * ## 为什么这张表是生成的
 *
 * 它替代的是热词页 ⓘ 里那张**硬编码 7 行**的表（0.1.1 加的）：漏了 Groq、OpenAI、
 * OpenAI 兼容、OpenRouter、MiMo、Gemini 六家，而且不看用户选的是谁、永远显示同一份
 * 内容。issue #67 就撞在这上面 —— 用 FunASR 的人读到的是"云端全是支持"，而他的热词
 * 一条都没进请求。
 *
 * 所以问题不在"表格放界面里"，在**手写**：没有任何机制让它跟着实现走。这一版的行
 * 全部来自 Rust 的 `asr_hotword_capability_matrix`（唯一声明处的投影），前端只负责
 * 把 provider key 翻成用户看得懂的名字并排版。改了实现而表格没跟上，在结构上不可能。
 *
 * 显示顺序沿用服务目录（`ASR_PROVIDERS`）—— 那里的顺序是推荐顺序，且已按平台分组。
 */
function HotwordSupportTable({ onClose }: { onClose: () => void }) {
  // 语言切换要重渲染：表里的平台名、状态词、说明全走 t()。
  useT()
  const [rows, setRows] = useState<SupportRow[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [currentProvider, setCurrentProvider] = useState('')

  useEffect(() => {
    let disposed = false
    void (async () => {
      const [matrix, provider, mode] = await Promise.all([
        bridge.asrHotwordCapabilityMatrix(),
        getSetting('cloudAsr.provider', '') as Promise<string>,
        getSetting('workMode', 'server') as Promise<string>,
      ])
      if (disposed) return
      if (!matrix) {
        // 取不到就说取不到。**不要退化成一张空表** —— 空表看着像"所有服务都不支持"。
        setFailed(true)
        return
      }
      setCurrentProvider(mode === 'cloud_api' ? provider : '')
      setRows(ASR_PROVIDERS.flatMap((entry) => asrModelsOf(entry).map((model) => {
        const capability = matrix[model.provider]
        // 目录里有、Rust 矩阵里没有：那是漏声明，按"未确定"显示而不是"不支持"。
        // 前端测试会在这种情况下先红（遍历目录断言每个 provider 都有声明）。
        const streaming = capability ? foldHotwordDelivery(capability.streaming) : 'undecided'
        const buffered = capability ? foldHotwordDelivery(capability.buffered) : 'undecided'
        return {
          platform: entry.platform,
          model: model.id,
          provider: model.provider,
          hasStreamingPath: capability?.hasStreamingPath ?? false,
          streaming,
          buffered,
          streamingCap: capability?.streamingClientCap ?? null,
          bufferedCap: capability?.bufferedClientCap ?? null,
        }
      })))
    })()
    return () => { disposed = true }
  }, [])

  const label = (state: HotwordUiState) => t(
    state === 'sent' ? 'dict.table.sent'
      : state === 'not_sent' ? 'dict.table.notSent'
        : 'dict.table.undecided',
  )
  const stateClass = (state: HotwordUiState) => state === 'sent'
    ? 'text-foreground'
    : state === 'not_sent' ? 'text-warning-strong' : 'text-muted-foreground'

  /** 这一行的「热词」列怎么写：两条路径结论不同的那几家必须分开说。 */
  const renderState = (row: SupportRow) => {
    if (!row.hasStreamingPath || row.streaming === row.buffered) {
      return <span className={stateClass(row.buffered)}>{label(row.buffered)}</span>
    }
    // 这是 OpenAI live / Gemini live 那两家：开字幕与关字幕的答案相反。
    // 一栏里写一个词会必错一半，所以两行分开列。
    return (
      <span className="flex flex-col gap-0.5">
        <span className={stateClass(row.streaming)}>
          {t('dict.table.whenStreaming', { state: label(row.streaming) })}
        </span>
        <span className={stateClass(row.buffered)}>
          {t('dict.table.whenBuffered', { state: label(row.buffered) })}
        </span>
      </span>
    )
  }

  /** 说明列：只放对这一行成立的话（上限是 SayIt 的发送上限，不是服务端限制）。 */
  const renderNote = (row: SupportRow) => {
    const caps = new Set<number>()
    if (row.streaming === 'sent' && row.streamingCap !== null) caps.add(row.streamingCap)
    if (row.buffered === 'sent' && row.bufferedCap !== null) caps.add(row.bufferedCap)
    if (caps.size === 0) return null
    return t('dict.table.capNote', { cap: Array.from(caps).join(' / ') })
  }

  let lastPlatform: AsrPlatform | '' = ''

  return (
    <Modal
      title={t('dict.table.title')}
      onClose={onClose}
      showCloseButton
      /* 780 而不是更窄：模型名最长的那个有 34 个字符
         （qwen-audio-3.0-asr-flash-streaming），再加上「开实时字幕：不发送」两行式的
         状态列和说明列，600 下说明列会被挤到折行。Modal 自带
         max-w-[calc(100vw-2rem)]，小窗口下不会溢出。 */
      panelClassName="w-[780px]"
    >
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
        <RichText text={t('dict.table.intro')} />
      </p>

      {failed && (
        <p className="mt-4 text-xs text-warning-strong">{t('dict.table.unavailable')}</p>
      )}

      {rows && (
        <table className="mt-3 w-full border-collapse text-xs">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="pb-1.5 pr-3 font-normal">{t('dict.tableModel')}</th>
              <th className="pb-1.5 pr-3 font-normal">{t('dict.tableHotword')}</th>
              <th className="pb-1.5 font-normal">{t('dict.tableNote')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const isCurrent = row.provider === currentProvider
              const platformChanged = row.platform !== lastPlatform
              lastPlatform = row.platform
              return (
                <Fragment key={`${row.provider}-${row.model}`}>
                  {platformChanged && (
                    <tr>
                      <td colSpan={3} className="pb-0.5 pt-2.5 text-2xs font-medium text-muted-foreground">
                        {ASR_PLATFORMS[row.platform].label}
                      </td>
                    </tr>
                  )}
                  {/* 当前在用的那一行高亮 —— 用户来查表多半就是想确认自己这一行。
                      原来那张静态表做不到这件事（它压根不知道用户选了谁）。 */}
                  <tr className={cn('align-top', isCurrent && 'bg-accent/40')}>
                    <td className="py-1 pr-3">
                      {row.model}
                      {isCurrent && (
                        <span className="ml-1.5 text-2xs text-muted-foreground">
                          {t('dict.table.current')}
                        </span>
                      )}
                    </td>
                    <td className="py-1 pr-3">{renderState(row)}</td>
                    <td className="py-1 text-muted-foreground">{renderNote(row)}</td>
                  </tr>
                </Fragment>
              )
            })}
          </tbody>
        </table>
      )}

      {/* 本地与服务器模式不在服务目录里，但用户同样会问，所以单独两行补上。
          这两条的依据不在 Rust 矩阵里（矩阵只覆盖云端分发 key），是前端硬写的 ——
          能这么写是因为它们各自只有一个答案：服务器模式随 start 消息发送热词，
          本地引擎迁到 GGML 后没有热词通道（models/ 下搜 hotword 零命中）。 */}
      <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
        <RichText text={t('dict.table.otherModes')} />
      </p>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
        <RichText text={t('dict.table.footer')} />
      </p>
    </Modal>
  )
}

export default function Dictionary() {
  useT()
  const [tab, setTab] = useState<Tab>('hotwords')
  const [exportMessage, setExportMessage] = useState('')
  const [warnDismissed, setWarnDismissed] = useState(false)
  /** 正在新建分类：点了「新建分类」才出输入框 */
  const [creatingTheme, setCreatingTheme] = useState(false)
  const {
    hotwords,
    builtinSetWords,
    builtinSetActive,
    customThemes,
    customThemeActive,
    themeInputs,
    newThemeName,
    search,
    loading,
    showUnknown,
    filtered,
    filteredUnknown,
    visibleCustomThemes,
    getSetWordsInHotwords,
    getThemeWordsInHotwords,
    setNewThemeName,
    setSearch,
    setShowUnknown,
    setThemeInput,
    addTheme,
    addWordsToTheme,
    addWordsToBuiltinSet,
    removeTheme,
    moveTheme,
    toggleCustomTheme,
    removeWord,
    toggleBuiltinSet,
    resetBuiltinSet,
    addSuggestedWord,
  } = useHotwordsManager()

  // 推荐时要排除的词：关着的分类里的也算，用户已经有了
  const allSourceWords = useMemo(
    () => [...hotwords, ...Object.values(builtinSetWords).flat(), ...customThemes.flatMap((theme) => theme.words)],
    [builtinSetWords, customThemes, hotwords],
  )

  // 内置分类「恢复默认」的二次确认：记下哪个分类已点过第一下，3 秒没再点就撤回
  const [resetArmedKey, setResetArmedKey] = useState<string | null>(null)
  useEffect(() => {
    if (!resetArmedKey) return
    const timer = setTimeout(() => setResetArmedKey(null), 3000)
    return () => clearTimeout(timer)
  }, [resetArmedKey])
  const isBuiltinSetModified = (key: string) => {
    const words = builtinSetWords[key] || []
    const defaults = new Set(BUILTIN_SETS[key]?.words ?? [])
    return words.length !== defaults.size || words.some((word) => !defaults.has(word))
  }

  // 搜索时列表是过滤后的，序号对不上完整列表，因此搜索状态下不启用拖拽
  const themeSortable = useSortable({ onMove: (from, to) => void moveTheme(from, to) })

  const handleExport = async () => {
    const result = await exportHotwords()
    setExportMessage(result.canceled ? t('history.exportCanceled') : t('history.savedTo', { path: result.filePath ?? '' }))
  }

  return (
    <div className="mx-auto max-w-4xl">
      {/* 标题栏 + Tab */}
      <PageHeader
        title={t('nav.hotwords')}
        // 「让专有名词和术语识别得更准」和注意事项原来是标题下面单独一行，收进了标题旁的 ⓘ（和别的页一样）
        info={tab === 'hotwords' ? (
          <span className="block max-w-[380px] text-left leading-relaxed">
            <span className="block">{t('dict.intro')}</span>
            <span className="mt-1.5 block"><RichText text={t('dict.caveat')} /></span>
          </span>
        ) : undefined}
        beside={
          <Segmented
            variant="track"
            size="sm"
            label={t('nav.hotwords')}
            value={tab}
            options={[
              { value: 'hotwords', label: t('dict.tabHotwords') },
              { value: 'replacement', label: t('dict.tabTextProcess') },
            ]}
            onChange={setTab}
          />
        }
        // 搜索和导出只属于热词 Tab
        actions={tab === 'hotwords' && (
          <>
            <span className="text-xs tabular-nums text-muted-foreground">
              {hotwords.length} / {MAX_HOTWORDS}
            </span>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('dict.searchPlaceholder')}
                className={inputClass('w-52 pl-8 pr-3')}
              />
            </div>
            <IconButton label={t('history.export')} size="md" onClick={() => void handleExport()}>
              <Download />
            </IconButton>
          </>
        )}
      />

      {exportMessage && tab === 'hotwords' && (
        <p className="mb-2 text-sm text-muted-foreground">{exportMessage}</p>
      )}

      {/* ===== 文本处理 Tab ===== */}
      {tab === 'replacement' && (
        // 「输出繁体中文」挪到了设置 → 通用 → 语言变体（用户 2026-12）。两组和设置页同一套分组样式，不再是卡片
        <div className="mt-6 space-y-10">
          <TextFormatSection />
          <TextReplacementSection />
        </div>
      )}

      {/* ===== 热词 Tab ===== */}
      {tab === 'hotwords' && (
        <>
          {/* 当前这套配置拿热词做什么。
              取代了原来那张硬编码的「各模型对热词的支持」表：那张表漏了 6 家云服务，
              而且永远显示同一份内容、不看用户选的是谁（issue #67）。用户在这一页要
              回答的问题只有一个 —— 我配的热词现在有用吗。全模型对照移到了
              docs/SayIt 语音识别配置.md，那是做选型时才看的东西。 */}
          <HotwordDeliveryNotice hotwords={hotwords} position="top" />

          {hotwords.length > HOTWORD_SOFT_LIMIT && !warnDismissed && (
            <div className="mb-4 -mt-2 flex items-start gap-2 text-xs text-warning-strong">
              <p>
                <RichText text={t('dict.countHint', { count: hotwords.length })} />
              </p>
              <button
                type="button"
                onClick={() => setWarnDismissed(true)}
                className="shrink-0 rounded p-0.5 text-warning-strong/70 transition-colors hover:bg-warning/10 hover:text-warning-strong"
                aria-label={t('dict.dismissHint')}
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}

          {/* 「分类」标题 + 新建按钮（用户 2026-12-30 在对比页上选的方案 B）。原来顶上是一个整行的新建输入框、
              下面一行灰字排序说明，每个分类里又各有一个整行输入框，一页三四个输入框，用户说乱。
              排序说明收进 ⓘ；新建点了按钮才出输入框 */}
          <div className="mb-3 flex min-h-7 items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              <h2 className="text-sm text-muted-foreground">{t('dict.categories')}</h2>
              <InfoTip content={t('dict.orderHint')} label={t('dict.categories')} />
            </div>
            {!creatingTheme && (
              <Button variant="outline" size="xs" className="shrink-0" onClick={() => setCreatingTheme(true)}>
                <Plus className="h-3.5 w-3.5" aria-hidden />
                {t('dict.newCategory')}
              </Button>
            )}
          </div>
          {creatingTheme && (
            <div className="mb-3 flex items-center gap-2">
              <input
                autoFocus
                value={newThemeName}
                onChange={(e) => setNewThemeName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    if (newThemeName.trim()) void addTheme().then(() => setCreatingTheme(false))
                  }
                  if (e.key === 'Escape') { setNewThemeName(''); setCreatingTheme(false) }
                }}
                // 点到别处、又什么都没填，就当没点过
                onBlur={() => { if (!newThemeName.trim()) setCreatingTheme(false) }}
                placeholder={t('dict.newCategoryPlaceholder')}
                className={inputClass('flex-1')}
              />
              <Button
                onClick={() => void addTheme().then(() => setCreatingTheme(false))}
                variant="outline"
                disabled={!newThemeName.trim()}
                size="sm" className="shrink-0"
              >
                {t('dict.add')}
              </Button>
            </div>
          )}

          {loading ? (
            <p className="py-8 text-center text-muted-foreground">{t('dict.loading')}</p>
          ) : (
            <div>
              {/* 所有分类装在一个细框里，分类之间一条浅线（和设置页的分组、历史记录每天那张卡片同一种框，2026-12-21）。
                  不是一类一张卡：用户 2026-12 嫌热词页「还都是卡片」 */}
              <div className="divide-y divide-divider rounded-xl border border-divider px-5">
                {/* 自定义分类 */}
                {visibleCustomThemes.map((theme, themeIndex) => {
                  const canSort = !search && customThemes.length > 1
                  const active = !!customThemeActive[theme.id]
                  const activeWords = getThemeWordsInHotwords(theme)
                  const totalWords = theme.words.length

                  return (
                    <div
                      key={theme.id}
                      {...(canSort ? themeSortable.rowProps(themeIndex) : {})}
                      className={cn('group relative py-3.5', canSort && themeSortable.rowClassName(themeIndex))}
                    >
                      {/* 拖动手柄放进框的左内边距，不占位：名字和没有手柄的内置分类对齐。划过或键盘聚焦才出现 */}
                      {canSort && (
                        <DragHandle
                          {...themeSortable.handleProps(themeIndex, t('dict.dragCategory', { name: theme.name }))}
                          className={cn('absolute p-0.5', HOVER_ONLY)}
                          style={{ left: -19, top: 15 }}
                        />
                      )}
                      <CategoryHeader
                        titleId={`hotword-theme-${theme.id}`}
                        name={theme.name}
                        active={active}
                        activeCount={activeWords.length}
                        totalCount={totalWords}
                        action={(
                          <Tooltip content={t('dict.deleteCategory')}>
                            <button
                              type="button"
                              onClick={() => void removeTheme(theme.id)}
                              className={cn('rounded p-1.5 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive', HOVER_ONLY)}
                              aria-label={t('dict.deleteTheme', { name: theme.name })}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </Tooltip>
                        )}
                        toggle={(
                          <Switch
                            checked={active}
                            onChange={() => void toggleCustomTheme(theme.id)}
                            labelledBy={`hotword-theme-${theme.id}`}
                            size="sm"
                          />
                        )}
                      />

                      {active && (
                        <WordChips
                          words={activeWords}
                          onRemove={removeWord}
                          expandAll={!!search}
                          tail={(
                            <AddWordChip
                              value={themeInputs[theme.id] || ''}
                              onChange={(value) => setThemeInput(theme.id, value)}
                              onSubmit={() => addWordsToTheme(theme.id)}
                            />
                          )}
                        />
                      )}
                    </div>
                  )
                })}

                {/* 内置分类 */}
                {Object.entries(BUILTIN_SETS).map(([key, setDef]) => {
                  const active = !!builtinSetActive[key]
                  const activeWords = getSetWordsInHotwords(key)
                  const totalWords = (builtinSetWords[key] || []).length

                  if (search && activeWords.length === 0 && !setDef.label.toLowerCase().includes(search.toLowerCase())) {
                    return null
                  }

                  const inputKey = builtinInputKey(key)
                  const modified = isBuiltinSetModified(key)
                  const resetTip = t(modified ? 'dict.resetTip' : 'dict.resetTipDefault')

                  return (
                    <div key={key} className="group py-3.5">
                      <CategoryHeader
                        titleId={`hotword-set-${key}`}
                        name={setDef.label}
                        active={active}
                        activeCount={activeWords.length}
                        totalCount={totalWords}
                        action={
                          // 和自建分类的删除键同一种小图标按钮，划过才出现。词表没改过时置灰、点不了；
                          // 改过之后要点两下：第一下变成「确认恢复」（这时一直显示），3 秒内再点才执行 —— 它会清掉用户加的词，
                          // 以前是个带文字的大按钮，挨着开关，很容易误点。
                          resetArmedKey === key && modified ? (
                            <button
                              type="button"
                              onClick={() => { setResetArmedKey(null); void resetBuiltinSet(key) }}
                              className="rounded px-1.5 py-1 text-xs text-destructive transition-colors hover:bg-destructive/10"
                            >
                              {t('dict.resetConfirm')}
                            </button>
                          ) : (
                            <Tooltip content={resetTip} className={HOVER_ONLY}>
                              {/* 包一层 span：disabled 的 button 不派发鼠标事件，提示会出不来 */}
                              <span className="inline-flex">
                                <button
                                  type="button"
                                  disabled={!modified}
                                  onClick={() => setResetArmedKey(key)}
                                  className={iconButtonClass('sm', 'disabled:opacity-35')}
                                  aria-label={resetTip}
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
                                </button>
                              </span>
                            </Tooltip>
                          )
                        }
                        toggle={(
                          <Switch
                            checked={active}
                            onChange={() => void toggleBuiltinSet(key)}
                            labelledBy={`hotword-set-${key}`}
                            size="sm"
                          />
                        )}
                      />

                      {/* 和自建分类同一个「+ 添加」：用户常想把自己领域的词补进内置分类，而不是为一两个词另建分类 */}
                      {active && (
                        <WordChips
                          words={activeWords}
                          onRemove={removeWord}
                          expandAll={!!search}
                          tail={(
                            <AddWordChip
                              value={themeInputs[inputKey] || ''}
                              onChange={(value) => setThemeInput(inputKey, value)}
                              onSubmit={() => addWordsToBuiltinSet(key)}
                            />
                          )}
                        />
                      )}
                    </div>
                  )
                })}

                {/* 历史未分类词汇 */}
                {filteredUnknown.length > 0 && (
                  <div className="py-3.5">
                    <button
                      className="flex w-full items-center justify-between text-left"
                      onClick={() => setShowUnknown(!showUnknown)}
                    >
                      <div>
                        <p className="text-sm font-medium">{t('dict.legacyTitle')}</p>
                        <p className="text-xs text-muted-foreground">
                          {t('dict.legacyDesc')}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-muted-foreground">{filteredUnknown.length}</span>
                        {showUnknown ? <ChevronUp className="h-4 w-4 text-muted-foreground" /> : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
                      </div>
                    </button>

                    {showUnknown && (
                      <div className="mt-3">
                        <WordChips words={filteredUnknown} onRemove={removeWord} expandAll={!!search} />
                      </div>
                    )}
                  </div>
                )}
              </div>

              {!search && hotwords.length === 0 && (
                <p className="py-6 text-center text-xs text-muted-foreground">
                  {/* 已经建过分类却还是 0 个生效词时，叫人「先新建分类」就不对了 */}
                  {customThemes.length > 0 ? t('dict.emptyWithCategories') : t('dict.empty')}
                </p>
              )}

              {search && filtered.length === 0 && (
                <p className="py-8 text-center text-muted-foreground">{t('dict.noMatch')}</p>
              )}

              {/* 搜索时不显示：用户在找已有的词，推荐会混进结果里 */}
              {!search && <HotwordSuggestions knownWords={allSourceWords} onAdd={addSuggestedWord} />}
            </div>
          )}
          <HotwordDeliveryNotice hotwords={hotwords} position="bottom" />
        </>
      )}
    </div>
  )
}
