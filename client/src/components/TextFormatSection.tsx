// 文本格式规范开关 — 不依赖 AI 的客户端文本处理

import { useEffect, useRef, useState } from 'react'
import { AlignLeft } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { InfoTip } from '@/components/ui/info-tip'
import { SettingsGroup, SettingsRow } from '@/features/settings/SettingsLayout'
import {
  getTextPostProcessOptions,
  saveTextPostProcessOptions,
  APPLIES_WITH_AI,
  DEFAULT_POST_PROCESS,
  type TextPostProcessOptions,
} from '@/services/textPostProcess'
import { useAiEnabled, useAiEnabledReady } from '@/hooks/useAiEnabled'
import type { TranslationKey } from '@/i18n'
import { useT } from '@/i18n/useT'

interface ToggleDef {
  key: keyof TextPostProcessOptions
  titleKey: TranslationKey
  /** 行内可见的简短说明 */
  hintKey: TranslationKey
  /** hover 问号显示的详细说明 + 例子（换行用 \n） */
  detailKey: TranslationKey
}

/**
 * 存 key 而不是文案。
 *
 * 这里的 detail 是「说明 + 例子 + AI 生效条件」三段拼起来的，所以拼接也放到渲染期，
 * 否则模块加载时就把当时的语言固化下来了。
 */
const TOGGLES: ToggleDef[] = [
  {
    key: 'autoSegment',
    titleKey: 'textFormat.autoSegment.title',
    hintKey: 'textFormat.autoSegment.hint',
    detailKey: 'textFormat.autoSegment.help',
  },
  {
    key: 'normalizeNumbers',
    titleKey: 'textFormat.normalizeNumbers.title',
    hintKey: 'textFormat.normalizeNumbers.hint',
    detailKey: 'textFormat.normalizeNumbers.help',
  },
  {
    key: 'stripTrailingPunctuation',
    titleKey: 'textFormat.stripTrailing.title',
    hintKey: 'textFormat.stripTrailing.hint',
    detailKey: 'textFormat.stripTrailing.help',
  },
  {
    key: 'punctuationToSpace',
    titleKey: 'textFormat.punctuationToSpace.title',
    hintKey: 'textFormat.punctuationToSpace.hint',
    detailKey: 'textFormat.punctuationToSpace.help',
  },
]

export default function TextFormatSection() {
  const t = useT()
  const [opts, setOpts] = useState<TextPostProcessOptions>(DEFAULT_POST_PROCESS)
  const initialized = useRef(false)
  // 开着 AI 整理时，被 APPLIES_WITH_AI 判为不执行的项要置灰 —— 否则用户点一个
  // 不起作用的开关，会以为功能坏了。aiReady 一起等：AI 开关的初值也是异步读回的，
  // 不等它就会先画出"未置灰"再跳到"已置灰"。
  const aiEnabled = useAiEnabled()
  const aiReady = useAiEnabledReady()
  // 读到已保存值之前，开关先隐藏、且不放动画：避免先画出默认值再跳到已保存值（闪一下）。
  // 用 finally 兜底，读取失败也让开关出现（呈默认值），不至于一直隐藏。
  const [ready, setReady] = useState(false)
  // animate 与 ready 分开：ready 决定何时显示，animate 决定何时允许过渡。
  // 若在揭开/赋值的同一帧就把 transition 加回来，按 CSS 规范浏览器会认为
  // 「有过渡且值变了」，于是把「默认值→已保存值」真的动画一遍（看起来就是闪一下）。
  // 所以揭开那一帧仍不带过渡，隔两帧待值稳定后才开过渡。
  const [animate, setAnimate] = useState(false)

  useEffect(() => {
    getTextPostProcessOptions()
      .then((loaded) => {
        setOpts(loaded)
        initialized.current = true
      })
      .finally(() => {
        setReady(true)
        requestAnimationFrame(() => requestAnimationFrame(() => setAnimate(true)))
      })
  }, [])

  useEffect(() => {
    if (!initialized.current) return
    void saveTextPostProcessOptions(opts)
  }, [opts])

  const toggle = (key: keyof TextPostProcessOptions) => {
    setOpts((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  /** 此刻这一项是不是不会执行（开着 AI 且该项不穿透）。置灰与文案都以它为准。 */
  const isInert = (key: keyof TextPostProcessOptions) =>
    aiReady && aiEnabled && !APPLIES_WITH_AI[key]

  // 和设置页同一套分组 + 行（SettingsLayout），不再是卡片（用户 2026-12：热词页还都是卡片）。
  // 组说明讲清生效条件：这几项是"没有 AI 时我们自己做的排版兜底"。开了 AI 整理，
  // 排版就归 AI 管，置灰的项不生效——两边都做会互相打架。文本替换不在此列。
  return (
    <SettingsGroup
      icon={AlignLeft}
      title={t('textFormat.title')}
      description={aiReady && aiEnabled ? t('textFormat.descAiOn') : t('textFormat.desc')}
    >
      {/* 变量名从 t 改成 def：t 现在是翻译函数，同名会被遮蔽掉 */}
      {TOGGLES.map((def) => {
        const inert = isInert(def.key)
        const labelId = `text-format-${def.key}`
        return (
          <SettingsRow
            key={def.key}
            titleId={labelId}
            muted={inert}
            title={(
              <span className="inline-flex items-center gap-1.5">
                {t(def.titleKey)}
                {/* aiNote 只加在"确实会被 AI 接管"的项上；穿透 AI 的项不该声称自己会失效。
                    AI 已经开着时也不重复——组说明已经说了。 */}
                <InfoTip
                  content={`${t(def.detailKey)}${!APPLIES_WITH_AI[def.key] && !inert ? t('textFormat.aiNote') : ''}`}
                  label={t(def.titleKey)}
                />
              </span>
            )}
            // 不生效时把说明换成原因，而不是再加一段文字：原因就落在用户此刻正在看的位置。
            // 被 AI 整理接管的行不再各写一遍「AI 整理开启时不生效」：组标题下已经说了一次，
            // 四行重复同一句只是噪音。行本身置灰、开关禁用，已经看得出来
            description={inert ? undefined : t(def.hintKey)}
            control={(
              <Switch
                // 不生效就画成关着 + 禁用，不画成「开着但灰」（和上下文感知、热词注入同一口径）；保存的值不动
                checked={!inert && opts[def.key]}
                onChange={() => toggle(def.key)}
                disabled={inert}
                labelledBy={labelId}
                noAnimation={!animate}
                hidden={!ready}
              />
            )}
          />
        )
      })}
    </SettingsGroup>
  )
}
