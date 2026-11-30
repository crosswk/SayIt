// 云端识别语种（issue #102）：自动识别会把相近的语言认错（乌尔都语被 xAI 认成印地语、输出天城文），
// 知道自己说什么语言的人可以直接指定。
//
// 全局一个设置，不跟着服务卡走：换一家服务不用重选。只有 supportsCloudAsrLanguage 的服务会收到它，
// 当前服务不支持时就在下面说一句「会自动识别」，而不是让人以为设了就生效。

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { InfoTip } from '@/components/ui/info-tip'
import { Select, type SelectOption } from '@/components/ui/select'
import { getLocale } from '@/i18n'
import { useT } from '@/i18n/useT'
import { CLOUD_ASR_LANGUAGE_CODES, supportsCloudAsrLanguage } from '@/lib/asrModels'
import { refreshRecorderSettings } from '@/services/recorder'
import { getSetting, setSetting } from '@/services/store'
import { languageName, nativeLanguageName } from '@/services/voiceActions/languages'
import { getModeStatus, subscribeModeStatus } from '@/stores/modeStatus'

export default function CloudAsrLanguageSection() {
  const t = useT()
  const [language, setLanguage] = useState<string | null>(null)
  const [provider, setProvider] = useState('')
  // 换服务卡时 CloudAPISection 会 refreshModeStatus，借它的通知重读当前服务
  const modeStatus = useSyncExternalStore(subscribeModeStatus, getModeStatus)

  useEffect(() => {
    let cancelled = false
    void getSetting('cloudAsr.language', 'auto').then((value) => {
      if (!cancelled) setLanguage(typeof value === 'string' && value ? value : 'auto')
    })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    let cancelled = false
    void getSetting('cloudAsr.provider', '').then((value) => {
      if (!cancelled) setProvider(String(value ?? ''))
    })
    return () => { cancelled = true }
  }, [modeStatus])

  const locale = getLocale()
  const options: SelectOption[] = useMemo(() => [
    { value: 'auto', label: t('common.auto') },
    ...CLOUD_ASR_LANGUAGE_CODES.map((code) => {
      const localized = languageName(code, locale)
      const native = nativeLanguageName(code)
      return { value: code, label: localized, ...(native !== localized && { hint: native }) }
    }),
  ], [locale, t])

  // 读回之前不画，免得先显示「自动」再跳成已保存的语种（pitfalls 11）
  if (language === null) return null

  const unsupported = language !== 'auto' && provider !== '' && !supportsCloudAsrLanguage(provider)

  return (
    <Card>
      <CardContent className="p-6">
        {/* 下拉框对左边整列垂直居中。「不支持」的提示必须放在左列里、做成一行字：
            原来是放在整行下方的提示框，卡片变高而下拉框只对上面两行居中，看着就飘在卡片上半截；
            改成和标题行顶对齐更糟（离下面的说明更远）。两种都截图对比过。 */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 id="cloud-asr-language-heading" className="text-lg font-semibold">{t('cloudAsrLanguage.title')}</h2>
              <InfoTip content={t('cloudAsrLanguage.help')} label={t('cloudAsrLanguage.title')} />
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{t('cloudAsrLanguage.desc')}</p>
            {unsupported && (
              <p className="mt-1.5 text-xs text-amber-600 dark:text-amber-500">
                {t('cloudAsrLanguage.unsupported', { name: modeStatus.detail || provider })}
              </p>
            )}
          </div>
          <Select
            size="sm"
            menuAlign="end"
            labelledBy="cloud-asr-language-heading"
            value={language}
            options={options}
            onChange={(value) => {
              setLanguage(value)
              void setSetting('cloudAsr.language', value).then(() => refreshRecorderSettings())
            }}
            // 语种名最长也就「Macedonian」这个量级；列表按内容撑开（menuAlign="end"），触发器不用宽
            className="w-32 shrink-0"
          />
        </div>
      </CardContent>
    </Card>
  )
}
