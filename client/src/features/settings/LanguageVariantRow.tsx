// 语言变体：识别结果里的中文统一成简体或繁体（issue #107 / #108），所有工作模式共用一个设置。
// 原来是热词页「文本处理」里的一张卡「输出繁体中文」，用户 2026-12 说应该放进设置的语言里，
// 和 Typeless 的「语言变体」一样。现在只有中文一种，所以是一行下拉框，不做弹窗。
// 转换本身在 services/chineseScript.ts，这里只负责选。

import { useEffect, useState } from 'react'
import { InfoTip } from '@/components/ui/info-tip'
import { Select } from '@/components/ui/select'
import { useT } from '@/i18n/useT'
import { CHINESE_SCRIPT_KEY, getChineseScript, type ChineseScript } from '@/services/chineseScript'
import { setSetting } from '@/services/store'
import { SettingsRow } from './SettingsLayout'

export default function LanguageVariantRow() {
  const t = useT()
  const [script, setScript] = useState<ChineseScript | null>(null)

  useEffect(() => {
    let cancelled = false
    void getChineseScript().then((value) => {
      if (!cancelled) setScript(value)
    })
    return () => { cancelled = true }
  }, [])

  return (
    <SettingsRow
      titleId="language-variant-label"
      title={(
        <span className="inline-flex items-center gap-1.5">
          {t('settings.general.variant.title')}
          <InfoTip content={t('chineseScript.help')} label={t('settings.general.variant.title')} />
        </span>
      )}
      description={t('settings.general.variant.desc')}
      wideControl
      // 读回之前先藏起来，免得先显示「简体」再跳成已保存的值（pitfalls 11）
      hideControl={script === null}
      control={(
        <Select
          size="sm"
          menuAlign="end"
          labelledBy="language-variant-label"
          value={script ?? 'simplified'}
          options={[
            { value: 'simplified', label: t('settings.general.variant.simplified') },
            { value: 'traditional', label: t('settings.general.variant.traditional') },
          ]}
          onChange={(value) => {
            const next = value as ChineseScript
            setScript(next)
            // 每次插字前都现读这个设置（applyTextTransforms），不用刷新录音器
            void setSetting(CHINESE_SCRIPT_KEY, next)
          }}
          className="w-full"
        />
      )}
    />
  )
}
