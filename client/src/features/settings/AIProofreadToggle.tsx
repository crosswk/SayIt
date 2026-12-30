// AI 整理页最上面那一组：开关 + 用哪个 AI；以及「高级」里的短语音门槛。
// 开关的快捷键 2026-12 挪到了设置 → 常规 → 快捷键（和别的快捷键放在一起好查冲突）。

import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { Select, type SelectOption } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useAiEnabled } from '@/hooks/useAiEnabled'
import { toggleAiEnabled } from '@/stores/aiEnabled'
import { useT } from '@/i18n/useT'
import type { TranslationKey } from '@/i18n'
import { getSetting, setSetting } from '@/services/store'
import { refreshRecorderSettings } from '@/services/recorder'
import { MAX_RECORDING_SEC } from '@/services/recorder/types'
import { getWorkMode } from '@/services/transcription'
import { loadServerAiSource, SERVER_AI_SOURCE_KEY, setRuntimeServerAiSource, type ServerAiSource } from '@/services/transcription/serverAiSource'
import { DEFAULT_AI_MIN_DURATION_SEC } from '@/services/transcription/aiPolicy'
import { onContextAwareChange } from '@/services/contextAware'
import { getServerAiAvailability, subscribeServerAiAvailability } from '@/services/transcription/serverAiAvailability'
import { loadAiProfiles, saveAiProfiles } from './aiProfileStore'
import { isProfileComplete, profileSubtitle, profileTitle, type AiProfile } from './aiProviderCatalog'
import { SettingsRow } from './SettingsLayout'

/** 「整理识别结果」开关那一行。 */
export default function AIProofreadToggle() {
  const t = useT()
  const aiEnabled = useAiEnabled()
  return (
    // 开关原来既没有 label 也没有 aria-label —— 读屏念到的是一个没有名字的「切换按钮」
    <SettingsRow
      titleId="ai-proofread-heading"
      title={t('aiPage.cleanupRow')}
      description={aiEnabled ? t('aiProofread.onDesc') : t('aiProofread.offDesc')}
      control={<Switch checked={aiEnabled} onChange={() => { void toggleAiEnabled() }} labelledBy="ai-proofread-heading" />}
    />
  )
}

/** 下拉框里「SayIt 服务器」那一项的值。服务的 id 是随机串，撞不上 */
const SERVER_OPTION = '__server__'

/**
 * 「整理用的 AI」：直接在这里换 AI 整理用谁。「AI 服务」页点卡片改的是同两项设置，两处是同一个选择。
 *
 * 服务器模式下列表最上面多一项「SayIt 服务器」：选它 = AI 来源 managed；选自己的服务 = custom + 启用那一份。
 * 原来服务器模式下来源是「AI 服务」页上的一个开关，这里只能显示一行字、点进那页去改。
 * 添加、编辑服务仍然只在「AI 服务」页做。
 */
export function AiModelRow() {
  const t = useT()
  const navigate = useNavigate()
  const [profiles, setProfiles] = useState<AiProfile[]>([])
  const [activeId, setActiveId] = useState('')
  const [serverSource, setServerSource] = useState<ServerAiSource | null>(null)
  const [loaded, setLoaded] = useState(false)
  const availability = useSyncExternalStore(subscribeServerAiAvailability, getServerAiAvailability)
  const [workMode, setWorkMode] = useState(getWorkMode)

  useEffect(() => {
    let disposed = false
    const load = () => {
      setWorkMode(getWorkMode())
      void Promise.all([
        loadAiProfiles(),
        getWorkMode() === 'server' ? loadServerAiSource().catch(() => 'managed' as const) : Promise.resolve(null),
      ]).then(([state, source]) => {
        if (disposed) return
        setProfiles(state.profiles)
        setActiveId(state.activeId)
        setServerSource(source)
        setLoaded(true)
      }).catch(() => { if (!disposed) setLoaded(true) })
    }
    load()
    window.addEventListener('ai-profiles-changed', load)
    window.addEventListener('focus', load)
    return () => {
      disposed = true
      window.removeEventListener('ai-profiles-changed', load)
      window.removeEventListener('focus', load)
    }
  }, [])

  const goToProviders = () => navigate('/ai-service')
  const usable = profiles.filter(isProfileComplete)
  // serverSource 只在服务器模式下读（别的模式是 null），所以这里不用再判一次模式
  const isServerMode = serverSource !== null
  const usesServerAi = serverSource === 'managed'

  // 来源先落盘再改界面：写不进去时下拉框停在原来那项，和实际生效的一致
  const applySource = async (next: ServerAiSource) => {
    if (serverSource === next) return
    await setSetting(SERVER_AI_SOURCE_KEY, next)
    setServerSource(next)
    setRuntimeServerAiSource(next)
  }

  const handleChange = async (value: string) => {
    if (value === SERVER_OPTION) {
      await applySource('managed')
      return
    }
    if (isServerMode) await applySource('custom')
    setActiveId(value)
    await saveAiProfiles({ profiles, activeId: value })
  }

  // 去「AI 供应商」页是一次跳转，不是这一行的操作，所以做成文字链接而不是按钮（用户 2026-12 指出
  // 「更改」做成大按钮看着像要在这里改什么）。三种状态都用同一个样式的链接。
  const providerLink = (label: string) => (
    <button
      type="button"
      onClick={goToProviders}
      // 主色在默认主题里接近黑色，不加下划线就和普通文字分不出来
      className="inline-flex items-center gap-0.5 whitespace-nowrap text-xs font-medium text-foreground underline decoration-foreground/30 underline-offset-4 transition-colors hover:decoration-foreground focus-visible:decoration-foreground focus-visible:outline-none"
    >
      {label}
      <ChevronRight className="h-3.5 w-3.5" aria-hidden />
    </button>
  )

  // 没填齐的服务不列（和「上下文感知」那里的选择器同一个口径）
  const ownOptions: SelectOption[] = usable.map((profile) => ({
    value: profile.id,
    label: profileTitle(profile),
    hint: profileSubtitle(profile),
    title: `${profileTitle(profile)} · ${profileSubtitle(profile)}`,
    group: isServerMode ? t('aiPage.groupOwn') : undefined,
  }))

  let description: ReactNode
  let control: ReactNode
  let wide = true
  if (!isServerMode && usable.length === 0) {
    description = t('aiPage.modelNone')
    control = providerLink(t('aiPage.addModel'))
    wide = false
  } else {
    let text: ReactNode
    // 只在一份自己的服务都没有时给链接，去「AI 服务」页添加。有了之后不再放（用户 2026-12-30 问「有必要吗」）：
    // 换服务在旁边的下拉框里就能做，增删服务走侧栏；跟在说明后面的「管理 AI 服务 >」读起来像还要去那边设置什么
    let link: TranslationKey | null
    if (usesServerAi) {
      // 服务器能不能整理只看它在 ready 里报的 llm（serverAiAvailability）：公共服务器 11 月 30 日停了
      // AI 整理会报 false，自建服务器一般报 true。不能只看「来源是服务器」就报停用 —— 2026-12 用户
      // 连着自建服务器（日志里 llm=true）也看到了「已不再提供」。还没连上（null）时按能用来写。
      text = availability.serverLlm === false
        ? <span className="text-warning-strong">{t('aiPage.modelServerNone')}</span>
        : t('aiPage.modelServer')
      link = usable.length === 0 ? 'aiPage.changeSource' : null
    } else {
      // 说清「为什么是你自己的服务」：本地 / 云 API 模式下整理只能走自己配的 AI；服务器模式下是用户在
      // 这个下拉框里选了自己的服务。原来只写「可以换成其他服务」，用户 2026-12 读成
      // 「它在劝我别用服务器的 AI」——他其实是云 API 模式，自己没意识到。
      const modeName = t(workMode === 'local' ? 'mode.local' : workMode === 'cloud_api' ? 'mode.cloudApi' : 'mode.server')
      text = isServerMode ? t('aiPage.modelDescCustom') : t('aiPage.modelDesc', { mode: modeName })
      link = usable.length === 0 ? 'aiPage.addModel' : null
    }
    description = link ? (
      <span className="inline-flex flex-wrap items-center gap-x-2">
        <span>{text}</span>
        {providerLink(t(link))}
      </span>
    ) : text
    const options: SelectOption[] = isServerMode
      ? [{
        value: SERVER_OPTION,
        label: t('aiPage.serverOption'),
        hint: t(availability.serverLlm === false ? 'aiPage.serverOptionNoAi' : 'aiPage.serverOptionHint'),
        group: t('aiPage.groupServer'),
      }, ...ownOptions]
      : ownOptions
    control = (
      <Select
        size="sm"
        value={usesServerAi ? SERVER_OPTION : usable.some((profile) => profile.id === activeId) ? activeId : ''}
        onChange={(value) => void handleChange(value).catch(() => { })}
        options={options}
        placeholder={t('aiPage.modelPick')}
        labelledBy="ai-model-label"
        menuAlign="end"
        className="w-full"
      />
    )
  }

  return (
    <SettingsRow
      titleId="ai-model-label"
      title={t('aiPage.model')}
      description={description}
      control={control}
      wideControl={wide}
      hideControl={!loaded}
    />
  )
}

/** 只给四档，多了用户挑不过来（用户 2026-12-27）。生产数据：短于 3 / 5 / 10 秒占全部录音的 27% / 45% / 69% */
const MIN_DURATION_STEPS = [0, 3, 5, 10]

/** 总开关下面的「短语音不整理」：只有 AI 整理开着时才出现。有默认值，藏在「高级」里用户不知道它在起作用。 */
export function AiMinDurationRow() {
  const t = useT()
  const [minDurationSec, setMinDurationSec] = useState(DEFAULT_AI_MIN_DURATION_SEC)
  const [contextAware, setContextAware] = useState(false)
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    void Promise.all([getSetting('aiMinDurationSec', -1), getSetting('contextAwareWritingEnabled', false)]).then(([saved, context]) => {
      const value = Number(saved)
      // 没选过就显示默认档
      setMinDurationSec(value >= 0 ? Math.min(MAX_RECORDING_SEC, value) : DEFAULT_AI_MIN_DURATION_SEC)
      setContextAware(Boolean(context))
      setLoaded(true)
    })
    return onContextAwareChange(setContextAware)
  }, [])

  const saveMinDuration = async (next: number) => {
    setMinDurationSec(next)
    await setSetting('aiMinDurationSec', next)
    await refreshRecorderSettings()
  }

  // 下拉框，不是数字框：原来的数字框要自己输秒数，旁边还得再挂一个徽标解释「0 = 始终整理」（用户 2026-12-22 嫌乱）。
  // 以前自己填过的秒数不在档位里时单独列出来，不偷偷改掉。
  // 开着上下文感知时每段都整理：这一行显示「始终整理」并置灰，存着的秒数不动，关掉后还在
  const shown = contextAware ? 0 : minDurationSec
  const seconds = [...new Set([...MIN_DURATION_STEPS, shown])].sort((a, b) => a - b)

  return (
    <SettingsRow
      titleId="ai-min-duration-label"
      title={t('aiProofread.minDurationLabel')}
      description={t(contextAware ? 'aiProofread.minDurationContextAware' : 'aiProofread.minDurationDesc')}
      wideControl
      hideControl={!loaded}
      control={(
        <Select
          labelledBy="ai-min-duration-label"
          className="w-full"
          value={String(shown)}
          disabled={contextAware}
          onChange={(value) => void saveMinDuration(Number(value))}
          options={seconds.map((value) => ({
            value: String(value),
            label: value === 0 ? t('aiProofread.minDurationDefaultHint') : t('aiProofread.minDurationActiveHint', { seconds: value }),
          }))}
        />
      )}
    />
  )
}
