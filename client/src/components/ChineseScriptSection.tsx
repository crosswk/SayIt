// 输出繁体中文（issue #107 / #108）：识别结果统一成简体或繁体，所有工作模式共用一个设置。
// 放在热词页的「文本处理」里，和格式规范、文本替换一样是识别后的文本处理。
// 做成开关而不是「简体 / 繁体」下拉：默认简体，要的人只需要打开一个开关。
// 转换本身在 services/chineseScript.ts，这里只负责开关。

import { useEffect, useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { InfoTip } from '@/components/ui/info-tip'
import { Switch } from '@/components/ui/switch'
import { useT } from '@/i18n/useT'
import { CHINESE_SCRIPT_KEY, getChineseScript, type ChineseScript } from '@/services/chineseScript'
import { setSetting } from '@/services/store'

export default function ChineseScriptSection() {
  const t = useT()
  const [script, setScript] = useState<ChineseScript | null>(null)
  // 读回值那一帧不带过渡，隔两帧再开（pitfalls 11：否则「默认值→已保存值」会被动画一遍）
  const [animate, setAnimate] = useState(false)

  useEffect(() => {
    let cancelled = false
    void getChineseScript().then((value) => {
      if (cancelled) return
      setScript(value)
      requestAnimationFrame(() => requestAnimationFrame(() => setAnimate(true)))
    })
    return () => { cancelled = true }
  }, [])

  // 读回之前不画，免得先显示「关」再跳成已保存的值
  if (script === null) return null

  const traditional = script === 'traditional'

  return (
    // mb-6 与下面的「格式规范」卡一致（这个 tab 里的卡片靠各自的下边距隔开）
    <Card className="mb-6">
      <CardContent className="p-6">
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 id="chinese-script-heading" className="text-lg font-semibold">{t('chineseScript.title')}</h2>
              <InfoTip content={t('chineseScript.help')} label={t('chineseScript.title')} />
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{t('chineseScript.desc')}</p>
          </div>
          <Switch
            checked={traditional}
            labelledBy="chinese-script-heading"
            noAnimation={!animate}
            onChange={() => {
              const next: ChineseScript = traditional ? 'simplified' : 'traditional'
              setScript(next)
              // 每次插字前都现读这个设置（applyTextTransforms），不用刷新录音器
              void setSetting(CHINESE_SCRIPT_KEY, next)
            }}
            className="shrink-0"
          />
        </div>
      </CardContent>
    </Card>
  )
}
