// 新手引导里「配置 AI 整理」那一步：选一家、粘一个 API Key。可以不填，不填就没有 AI 整理，插入的是识别原文。
//
// 为什么要有：公共服务器 2026-11-30 起不再提供 AI 整理，而引导一直在讲「AI 整理」。新用户照着走完，
// 第一句话拿到的是识别原文和一条警告。这里把「要自己的密钥」说清楚，并且当场就能填好（用户 2026-12-22 定）。
//
// 只放「地址固定、填个密钥就能用」的几家；要自己填地址的（OpenAI 兼容、Ollama）去「AI 服务」页加。

import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { open as shellOpen } from '@tauri-apps/plugin-shell'
import { ExternalLink, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Feedback, FormatHint } from '@/components/ui/feedback'
import { inputClass } from '@/components/ui/input'
import { PasswordInput } from '@/components/ui/password-input'
import { Select } from '@/components/ui/select'
import {
  aiProvidersForDisplay,
  blankProfile,
  checkAiKeyFormat,
  findProvider,
  isProfileComplete,
  preferredAiProviderValue,
  resolveActiveProfile,
  type AiProfile,
} from '@/features/settings/aiProviderCatalog'
import { loadAiProfiles, saveAiProfiles } from '@/features/settings/aiProfileStore'
import { useT } from '@/i18n/useT'
import { describeProviderError } from '@/lib/errorMessages'
import { getWorkMode } from '@/services/transcription'
import { getServerAiAvailability } from '@/services/transcription/serverAiAvailability'
import { SERVER_AI_SOURCE_KEY, setRuntimeServerAiSource } from '@/services/transcription/serverAiSource'
import { setSetting } from '@/services/store'
import { setAiEnabled } from '@/stores/aiEnabled'

type Status =
  | { state: 'idle' }
  | { state: 'testing' }
  | { state: 'ok' }
  | { state: 'error'; message: string }

const EASY_PROVIDERS = () => aiProvidersForDisplay().filter((p) => !p.keyless && p.value !== 'openai_compat')

export function useWelcomeAi() {
  const [provider, setProvider] = useState(preferredAiProviderValue)
  const [apiKey, setApiKey] = useState('')
  const [status, setStatus] = useState<Status>({ state: 'idle' })
  /** 已经有一份填齐的服务（刚存的，或者以前就配过）；存的是模型名 */
  const [readyModel, setReadyModel] = useState('')
  /** 这一步存出来的那份：改了密钥再存是更新它，不能每点一次多一张卡 */
  const savedRef = useRef<AiProfile | null>(null)

  useEffect(() => {
    let cancelled = false
    void loadAiProfiles().then((state) => {
      const active = resolveActiveProfile(state.profiles, state.activeId)
      if (!cancelled && active && isProfileComplete(active)) setReadyModel(active.model)
    }).catch(() => { })
    return () => { cancelled = true }
  }, [])

  const dirty = apiKey.trim() !== ''
    && (savedRef.current?.apiKey !== apiKey.trim() || savedRef.current?.provider !== provider)

  const save = async (): Promise<AiProfile> => {
    const base = savedRef.current?.provider === provider ? savedRef.current : blankProfile(provider)
    const entry = findProvider(provider)
    const profile: AiProfile = {
      ...base,
      id: savedRef.current?.id ?? base.id,
      apiUrl: entry.defaultUrl,
      model: entry.defaultModels[0],
      apiKey: apiKey.trim(),
      check: undefined,
    }
    const state = await loadAiProfiles()
    const others = state.profiles.filter((p) => p.id !== profile.id)
    await saveAiProfiles({ profiles: [...others, profile], activeId: profile.id })
    savedRef.current = profile
    // 刚填了自己的密钥就是想用它：服务器模式下也改走本机这份，下一步「试一试」立刻就能看到效果
    await setSetting(SERVER_AI_SOURCE_KEY, 'custom')
    setRuntimeServerAiSource('custom')
    await setAiEnabled(true)
    setReadyModel(profile.model)
    return profile
  }

  const saveAndTest = async () => {
    if (!apiKey.trim() || status.state === 'testing') return
    setStatus({ state: 'testing' })
    try {
      const profile = await save()
      const result = await invoke<{ ok: boolean; message: string }>('test_ai_connection', {
        config: { provider: profile.provider, api_url: profile.apiUrl, api_key: profile.apiKey, model: profile.model },
      })
      setStatus(result.ok ? { state: 'ok' } : { state: 'error', message: describeProviderError(result.message).message })
    } catch (error) {
      setStatus({ state: 'error', message: describeProviderError(error).message })
    }
  }

  /** 离开这一步。填了没点保存的也收下；什么都没填就关掉 AI 整理，免得开关亮着、插入的却是原文。 */
  const leave = async () => {
    if (dirty) {
      await save()
      return
    }
    if (readyModel) return
    if (getWorkMode() === 'server' && getServerAiAvailability().serverLlm === true) return
    await setAiEnabled(false)
  }

  return {
    provider,
    apiKey,
    status,
    readyModel,
    /** 什么都没填：下一步的按钮写「跳过」 */
    empty: !readyModel && !dirty,
    changeProvider: (value: string) => { setProvider(value); setStatus({ state: 'idle' }) },
    changeKey: (value: string) => { setApiKey(value); setStatus({ state: 'idle' }) },
    saveAndTest,
    leave,
  }
}

export function WelcomeAiStep({ ai }: { ai: ReturnType<typeof useWelcomeAi> }) {
  const t = useT()
  const entry = findProvider(ai.provider)
  const keyHint = checkAiKeyFormat(ai.provider, ai.apiKey)
  const testing = ai.status.state === 'testing'
  return (
    <div>
      <div className="mb-5 flex flex-col items-center text-center">
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10">
          <Sparkles className="h-7 w-7 text-primary" />
        </div>
        <h2 className="text-xl font-bold">{t('welcome.aiTitle')}</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{t('welcome.aiDesc')}</p>
      </div>
      <Card>
        <CardContent className="space-y-4 p-4">
          <div>
            <label id="welcome-ai-provider" className="mb-1.5 block text-sm text-muted-foreground">{t('ai.provider')}</label>
            <Select
              labelledBy="welcome-ai-provider"
              value={ai.provider}
              onChange={ai.changeProvider}
              options={EASY_PROVIDERS().map((p) => ({ value: p.value, label: p.label, hint: p.defaultModels[0] }))}
            />
          </div>
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-3">
              <label htmlFor="welcome-ai-key" className="text-sm text-muted-foreground">API Key</label>
              {entry.consoleUrl && (
                <button
                  type="button"
                  onClick={() => void shellOpen(entry.consoleUrl as string)}
                  className="inline-flex items-center gap-1 text-xs text-muted-foreground underline underline-offset-2 transition-colors hover:text-foreground"
                >
                  {t('ai.openConsole', { provider: entry.label })}
                  <ExternalLink className="h-3 w-3" aria-hidden />
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <PasswordInput
                  id="welcome-ai-key"
                  label="API Key"
                  value={ai.apiKey}
                  onChange={ai.changeKey}
                  onSubmit={() => void ai.saveAndTest()}
                  placeholder={t('ai.keyPlaceholder')}
                  className={inputClass()}
                />
              </div>
              <Button variant="outline" className="shrink-0" disabled={!ai.apiKey.trim() || testing} onClick={() => void ai.saveAndTest()}>
                {testing ? t('common.processing') : t('ai.saveAndTest')}
              </Button>
            </div>
            {ai.status.state === 'idle' && keyHint && <FormatHint text={keyHint} />}
          </div>
          {ai.status.state === 'ok' && <Feedback tone="success" message={t('welcome.aiOk')} />}
          {ai.status.state === 'error' && (
            <Feedback tone="error" message={t('ai.msg.savedButFailed', { message: ai.status.message })} />
          )}
          {ai.status.state === 'idle' && ai.readyModel && !ai.apiKey && (
            <Feedback tone="success" message={t('welcome.aiReady', { model: ai.readyModel })} />
          )}
        </CardContent>
      </Card>
      <p className="mt-3 text-center text-xs text-muted-foreground">{t('welcome.aiOptional')}</p>
    </div>
  )
}
