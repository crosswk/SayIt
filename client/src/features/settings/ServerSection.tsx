// 服务器模式配置 — 服务地址 + 连接状态

import { useEffect, useState, type ReactNode } from 'react'
import { Info, Server } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip } from '@/components/ui/tooltip'
import { Feedback, type FeedbackTone } from '@/components/ui/feedback'
import { Select } from '@/components/ui/select'
import { InfoTip } from '@/components/ui/info-tip'
import { SettingsGroup, SettingsRow } from './SettingsLayout'
import {
  getBackendBaseUrl,
  getDefaultBackendBaseUrl,
  resetBackendBaseUrl,
  setBackendBaseUrl as persistBackendBaseUrl,
} from '@/services/runtimeConfig'
import { reconnectProvider } from '@/services/recorder'
import { checkForUpdateNow, discardPendingForChannelSwitch } from '@/features/update/autoUpdate'
import { getSetting, setSetting } from '@/services/store'
import { setEngineDraftDirty } from '@/stores/engineDraft'
import { describeServerError } from '@/lib/errorMessages'
import { t } from '@/i18n'
import { useT } from '@/i18n/useT'
import { inputClass } from '@/components/ui/input'

interface ServiceResult {
  tone: FeedbackTone
  message: string
  detail?: string
}

/** children：跟在这一组最后的行（语音引擎页把「识别测试」放进来，三行排在同一组里）。 */
export default function ServerSection({ children }: { children?: ReactNode }) {
  const t = useT()
  const [backendBaseUrl, setBackendBaseUrl] = useState('')
  /** 已保存的地址。输入框与它不一致就是「未保存」 */
  const [savedBaseUrl, setSavedBaseUrl] = useState('')
  const [defaultBaseUrl, setDefaultBaseUrl] = useState('')
  const [result, setResult] = useState<ServiceResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [asrLanguage, setAsrLanguage] = useState('auto')

  useEffect(() => {
    const current = getBackendBaseUrl()
    setBackendBaseUrl(current)
    setSavedBaseUrl(current)
    setDefaultBaseUrl(getDefaultBackendBaseUrl())
    void getSetting('server.language', 'auto').then((v) => setAsrLanguage(String(v || 'auto')))
    // 切走路由时把"有未保存改动"复位，别把脏状态留给下一次进入
    return () => setEngineDraftDirty(false)
  }, [])

  const normalize = (v: string) => v.trim().replace(/\/+$/, '')

  const isDirty = normalize(backendBaseUrl) !== normalize(savedBaseUrl)
  const isCustom = normalize(savedBaseUrl) !== normalize(defaultBaseUrl)

  function handleUrlChange(value: string) {
    setBackendBaseUrl(value)
    setResult(null)
    setEngineDraftDirty(normalize(value) !== normalize(savedBaseUrl))
  }

  /** 探一次 /healthz。成功返回后端上报的 ASR/LLM 开关，失败抛出原始异常。 */
  async function probeHealth(url: string): Promise<{ asr?: boolean; llm?: boolean }> {
    const response = await fetch(`${url}/healthz`, { cache: 'no-store' })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return await response.json() as { asr?: boolean; llm?: boolean }
  }

  /** 把 /healthz 的 asr/llm 布尔量翻译成人话。原来直接显示「ASR=on，LLM=off」，
   *  那是把后端的 JSON 字段原样贴给用户。 */
  function describeHealth(payload: { asr?: boolean; llm?: boolean }, prefix: string): ServiceResult {
    if (payload.asr === false) {
      return {
        tone: 'warning',
        message: t('server.asrNotReady', { prefix }),
      }
    }
    if (payload.llm === false) {
      return {
        tone: 'success',
        message: t('server.noAi', { prefix }),
      }
    }
    return { tone: 'success', message: t('server.allGood', { prefix }) }
  }

  /**
   * 保存并测试。
   *
   * 这里原来是两个同权重的按钮：「测试连接」只测不存（用输入框里的值），「保存」存了再测。
   * 用户点前者看到「连接成功」，合理地以为配置生效了——它没有。两个动作合并成一个之后，
   * 界面上就不再存在"测试通过但没保存"这种状态。
   */
  async function handleSaveAndTest() {
    if (busy) return
    const normalized = normalize(backendBaseUrl)
    if (!normalized) {
      setResult({ tone: 'warning', message: t('server.urlEmpty') })
      return
    }
    try {
      new URL(normalized)
    } catch {
      setResult({
        tone: 'warning',
        message: t('server.urlInvalid'),
      })
      return
    }

    setBusy(true)
    setResult(null)
    try {
      const next = await persistBackendBaseUrl(normalized)
      setBackendBaseUrl(next)
      setSavedBaseUrl(next)
      setEngineDraftDirty(false)
      // 地址已变更：无论下方健康检查成功与否，都按新地址强制重连，
      // 让左下角连接状态反映新配置（改成错误地址后应显示未连接，而非仍旧"已连接"）
      reconnectProvider()
      // 更新检查跟随这个地址，所以换了地址就要重新查一次（见 getUpdateBaseUrl）。
      // 必须先丢弃已下载的包：ensureDownloaded 只按版本号判断"已经在盘上了"，
      // 版本号相同不代表来自同一台服务器，留着会让"指到测试服务器验一遍"
      // 实际装的还是上一个来源那个包。
      await discardPendingForChannelSwitch()
      void checkForUpdateNow()
    } catch (error) {
      setResult({ tone: 'error', message: t('server.saveFailed'), detail: String(error) })
      setBusy(false)
      return
    }

    try {
      const payload = await probeHealth(normalized)
      setResult(describeHealth(payload, t('server.savedPrefix')))
    } catch (error) {
      const friendly = describeServerError(error, normalize(normalized) !== normalize(defaultBaseUrl))
      setResult({
        tone: 'error',
        message: t('server.savedButUnreachable', { message: friendly.message }),
        detail: friendly.detail,
      })
    } finally {
      setBusy(false)
    }
  }

  /** 恢复到内置默认地址并立刻重连，省得用户自己回忆默认值是什么 */
  async function handleResetDefault() {
    if (busy) return
    setBusy(true)
    setResult(null)
    try {
      const next = await resetBackendBaseUrl()
      setBackendBaseUrl(next)
      setSavedBaseUrl(next)
      setEngineDraftDirty(false)
      reconnectProvider()
      await discardPendingForChannelSwitch()
      void checkForUpdateNow()
      const payload = await probeHealth(next)
      setResult(describeHealth(payload, t('server.restoredPrefix', { url: next })))
    } catch (error) {
      const friendly = describeServerError(error, false)
      setResult({
        tone: 'error',
        message: t('server.restoredButUnreachable', { message: friendly.message }),
        detail: friendly.detail,
      })
    } finally {
      setBusy(false)
    }
  }

  // 和设置页同一套分组：「服务地址」「识别语言」原来各占一张卡，现在是一个面板里的两行。
  return (
    <SettingsGroup icon={Server} title={t('server.groupTitle')}>
      {/* 地址这一行和下面的「识别语言」「识别测试」是同一种行：左边名称和说明，右边控件，右边缘对齐。
          原来输入框单独占满一整行、按钮在最右，和下面两行排法不一样，用户 2026-12-20 说这一组很乱。
          地址框固定宽度，够放下常见的域名和「http://192.168.x.x:8000」；更长的地址在框里可以左右滚动。 */}
      <SettingsRow
        titleId="server-base-url-label"
        // 这一行的 ⓘ 一直显示（用户 2026-12-30）：里面说的是公共服务器不保证一直可用，要让人看得到
        pinInfo
        title={(
          <span className="inline-flex items-center gap-1.5">
            {t('server.title')}
            <InfoTip content={t('server.help')} label={t('server.title')} />
            {/* 输入框内容只活在 local state 里，切页就没了。原来这件事完全无提示，
                用户会以为改完就生效了。 */}
            {isDirty && (
              <span className="rounded-full bg-warning/10 px-2 py-0.5 text-2xs font-medium text-warning-strong">
                {t('server.unsaved')}
              </span>
            )}
          </span>
        )}
        description={(
          <>
            {t('server.desc')}
            {/* 「恢复默认」是改过地址之后才有的次要操作，做成说明后面的文字链接，不占右边那一列 */}
            {isCustom && (
              <button
                type="button"
                onClick={() => void handleResetDefault()}
                disabled={busy}
                className="ml-2 underline decoration-dotted underline-offset-2 transition-colors hover:text-foreground disabled:opacity-50"
              >
                {t('server.restoreDefault')}
              </button>
            )}
          </>
        )}
        control={(
          <div className="flex items-center gap-2">
            <input
              aria-labelledby="server-base-url-label"
              type="url"
              inputMode="url"
              value={backendBaseUrl}
              onChange={(e) => handleUrlChange(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void handleSaveAndTest() }}
              placeholder={defaultBaseUrl || 'https://sayitapp.site'}
              className={inputClass('w-56')}
            />
            {/* 没改过地址时这个按钮只是「重新测一次」，不该是整页最显眼的黑块：有改动才用主色 */}
            <Button
              variant={isDirty ? 'default' : 'outline'}
              size="sm" className="shrink-0"
              onClick={() => void handleSaveAndTest()}
              disabled={busy}
            >
              {busy ? t('server.savingAndTesting') : isDirty ? t('server.saveAndTest') : t('server.retest')}
            </Button>
          </div>
        )}
      >
        {result && (
          <Feedback
            tone={result.tone}
            message={result.message}
            detail={result.detail}
          />
        )}
      </SettingsRow>

      <SettingsRow
        titleId="server-language-heading"
        title={(
          <span className="inline-flex items-center gap-1.5">
            {t('server.languageTitle')}
            <InfoTip content={t('server.languageNote')} label={t('server.languageTitle')} />
          </span>
        )}
        description={t('server.languageShortNote')}
        compactControl
        control={(
          <Select
            size="sm"
            menuAlign="end"
            labelledBy="server-language-heading"
            value={asrLanguage}
            options={[
              { value: 'auto', label: t('common.auto') },
              { value: 'zh', label: t('local.lang.zh') },
              { value: 'en', label: t('local.lang.en') },
            ]}
            onChange={(value) => { setAsrLanguage(value); void setSetting('server.language', value) }}
            className="w-full"
          />
        )}
      />
      {children}
    </SettingsGroup>
  )
}
