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
import { getSetting, setSetting } from '@/services/store'
import { refreshRecorderSettings } from '@/services/recorder'
import { MAX_RECORDING_SEC } from '@/services/recorder/types'
import { getWorkMode } from '@/services/transcription'
import { loadServerAiSource, type ServerAiSource } from '@/services/transcription/serverAiSource'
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

/**
 * 「使用的 AI」：直接在这里切换启用的 AI 服务，不用跑去「AI 供应商」页。
 *
 * 服务器模式、且 AI 来源是「SayIt 服务器」时，整理用的是服务器自带的模型，这里的列表不起作用，
 * 所以不给下拉框，只写明现状、给一个去改的入口 —— 否则用户换了半天发现毫无变化。
 * 添加、编辑服务仍然只在「AI 供应商」页做。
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
  const usesServerAi = serverSource === 'managed'

  const handleChange = async (id: string) => {
    setActiveId(id)
    await saveAiProfiles({ profiles, activeId: id })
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

  let description: ReactNode
  let control: ReactNode
  let wide = true
  if (usesServerAi) {
    // 服务器能不能整理只看它在 ready 里报的 llm（serverAiAvailability）：公共服务器 11 月 30 日停了
    // AI 整理会报 false，自建服务器一般报 true。不能只看「来源是服务器」就报停用 —— 2026-12 用户
    // 连着自建服务器（日志里 llm=true）也看到了「已不再提供」。还没连上（null）时按能用来写。
    description = availability.serverLlm === false
      ? <span className="text-warning-strong">{t('aiPage.modelServerNone')}</span>
      : t('aiPage.modelServer')
    control = providerLink(t('aiPage.changeSource'))
    wide = false
  } else if (usable.length === 0) {
    description = t('aiPage.modelNone')
    control = providerLink(t('aiPage.addModel'))
    wide = false
  } else {
    // 没填齐的服务不列（和「上下文感知」那里的选择器同一个口径）
    const options: SelectOption[] = usable.map((profile) => ({
      value: profile.id,
      label: profileTitle(profile),
      hint: profileSubtitle(profile),
      title: `${profileTitle(profile)} · ${profileSubtitle(profile)}`,
    }))
    // 说清「为什么是你自己的服务」：本地 / 云 API 模式下整理只能走自己配的 AI；服务器模式下是用户在
    // AI 供应商页选了「改用自己的 AI 服务」。原来只写「可以换成其他服务」，用户 2026-12 读成
    // 「它在劝我别用服务器的 AI」——他其实是云 API 模式，自己没意识到。
    const modeName = t(workMode === 'local' ? 'mode.local' : workMode === 'cloud_api' ? 'mode.cloudApi' : 'mode.server')
    description = (
      <span className="inline-flex flex-wrap items-center gap-x-2">
        <span>{workMode === 'server' ? t('aiPage.modelDescCustom') : t('aiPage.modelDesc', { mode: modeName })}</span>
        {providerLink(t('aiPage.manageModels'))}
      </span>
    )
    control = (
      <Select
        size="sm"
        value={usable.some((profile) => profile.id === activeId) ? activeId : ''}
        onChange={(value) => void handleChange(value)}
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

/** 「高级」里的「短语音不整理」：只有 AI 整理开着时才出现（整组都跟着开关隐藏）。 */
export function AiMinDurationRow() {
  const t = useT()
  const [minDurationSec, setMinDurationSec] = useState(0)

  useEffect(() => {
    void getSetting('aiMinDurationSec', 0).then((saved) => {
      setMinDurationSec(Math.max(0, Math.min(MAX_RECORDING_SEC, Number(saved) || 0)))
    })
  }, [])

  const saveMinDuration = async (next: number) => {
    setMinDurationSec(next)
    await setSetting('aiMinDurationSec', next)
    await refreshRecorderSettings()
  }

  const handleMinDurationChange = (value: string, input: HTMLInputElement) => {
    const next = value === '' ? 0 : Math.max(0, Math.min(MAX_RECORDING_SEC, Math.round(Number(value) || 0)))
    // 数值不变时 React 会跳过重渲染，浏览器便会保留 `00` 之类的原始输入；
    // 直接回写规范值，使 0 始终只有一个，也顺便限制在 0–300 内。
    input.value = String(next)
    void saveMinDuration(next)
  }

  // 数字本身不如「实际会怎样」容易理解，所以把生效结果做成紧跟标签的小徽标。
  // 只有非默认值才上主色：默认的「始终整理」是常态，不该抢注意力。
  const minDurationEffect = minDurationSec === 0
    ? t('aiProofread.minDurationDefaultHint')
    : t('aiProofread.minDurationActiveHint', { seconds: minDurationSec })
  const effectToneClass = minDurationSec === 0
    ? 'bg-muted text-muted-foreground'
    : 'bg-primary/10 text-primary'

  return (
    <SettingsRow
      title={(
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span id="ai-min-duration-label">{t('aiProofread.minDurationLabel')}</span>
          <span id="ai-min-duration-effect" className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${effectToneClass}`}>
            {minDurationEffect}
          </span>
        </span>
      )}
      description={<span id="ai-min-duration-desc">{t('aiProofread.minDurationDesc')}</span>}
      control={(
        <label className="flex items-center gap-1.5">
          <input
            type="number"
            min="0"
            max={MAX_RECORDING_SEC}
            step="1"
            value={minDurationSec}
            placeholder={t('aiProofread.minDurationOff')}
            onChange={(event) => handleMinDurationChange(event.target.value, event.currentTarget)}
            className="h-8 w-16 rounded-md border border-input bg-background px-2 text-right text-xs tabular-nums outline-none transition-colors placeholder:text-muted-foreground focus:border-primary focus:ring-2 focus:ring-primary/20"
            aria-labelledby="ai-min-duration-label"
            aria-describedby="ai-min-duration-effect ai-min-duration-desc"
          />
          <span className="text-xs text-muted-foreground">{t('aiProofread.seconds')}</span>
        </label>
      )}
    />
  )
}
