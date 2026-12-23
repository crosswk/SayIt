// 外观设置页面 — 主题 + 悬浮窗样式 + 预览

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { open as shellOpen } from '@tauri-apps/plugin-shell'
import { AudioLines, ExternalLink, Info, Palette } from 'lucide-react'
import { Tooltip } from '@/components/ui/tooltip'
import { SettingsGroup, SettingsPage, SettingsRow } from './SettingsLayout'
import { Switch } from '@/components/ui/switch'
import { Segmented } from '@/components/ui/segmented'
import { themeList } from '@/themes'
import { switchTheme, getActiveThemeId } from '@/stores/theme'
import { getSetting, setSetting } from '@/services/store'
import { refreshOverlaySettings, setStreamingDisplayCache } from '@/services/recorder'
import { OVERLAY_WIDTH_PRESETS, type OverlayWidthPreset } from '@/services/recorder/types'
import {
  buildWavePalette,
  DEFAULT_CUSTOM_WAVE,
  getWaveTimerColor,
  normalizeCustomWave,
  normalizeWaveTheme,
  type CustomWaveColors,
  type OverlayWaveTheme,
} from '@/lib/overlayWaveColors'
import { CustomWaveEditor } from './CustomWaveEditor'
import { type TranslationKey } from '@/i18n'
import { useT } from '@/i18n/useT'
import { choiceCardClass, SelectedCheck } from '@/components/ui/choice-card'
import { CAPTION_FADE_OUT_MS, CAPTION_MAX_WIDTH_PX, CaptionBubble } from '@/overlay/CaptionBubble'
import { useLingeringCaption } from '@/overlay/smoothCaption'
import { cn } from '@/lib/utils'

const OVERLAY_OPTIONS: Array<{
  theme: Exclude<OverlayWaveTheme, 'custom'>
  labelKey: TranslationKey
  barColors: string[]
}> = [
    { theme: 'black-white', labelKey: 'appearance.wave.blackWhite', barColors: ['#e2e8f0', '#cbd5e1', '#94a3b8'] },
    { theme: 'black-blue', labelKey: 'appearance.wave.blackBlue', barColors: ['#22d3ee', '#3b82f6', '#6366f1'] },
    { theme: 'black-rainbow', labelKey: 'appearance.wave.blackRainbow', barColors: ['#4ade80', '#facc15', '#fb923c', '#f87171'] },
  ]

/** 自定义配色连续拖动取色器时，写盘与刷新悬浮窗设置合并到停手之后。 */
const CUSTOM_WAVE_SAVE_DELAY_MS = 250

const WIDTH_OPTIONS: Array<{ value: OverlayWidthPreset; labelKey: TranslationKey }> = [
  { value: 'short', labelKey: 'appearance.width.short' },
  { value: 'medium', labelKey: 'appearance.width.medium' },
  { value: 'long', labelKey: 'appearance.width.long' },
]

/**
 * 预览里的字幕：先「正在聆听」，再像真实识别那样一阵一阵地来字，说完淡出，循环。
 * 只负责喂文字，怎么显示全在 CaptionBubble 里，和悬浮窗是同一份。
 */
function useCaptionDemo(enabled: boolean, fullText: string): { live: boolean; text: string } {
  const [state, setState] = useState({ live: false, text: '' })
  useEffect(() => {
    if (!enabled) {
      setState({ live: false, text: '' })
      return
    }
    // 中文按字、英文按词切，每次来一小批；和真实识别的节奏接近
    const units = fullText.includes(' ') ? fullText.match(/\S+\s*/g) ?? [] : [...fullText]
    const batch = fullText.includes(' ') ? 3 : 6
    let timer: ReturnType<typeof setTimeout>
    const show = (count: number) => {
      setState({ live: true, text: units.slice(0, count).join('') })
      timer = count < units.length
        ? setTimeout(() => show(Math.min(units.length, count + batch)), count === 0 ? 900 : 480)
        : setTimeout(() => {
          setState({ live: false, text: '' })
          timer = setTimeout(() => show(0), 900)
        }, 2200)
    }
    show(0)
    return () => clearTimeout(timer)
  }, [enabled, fullText])
  return state
}

/** 「新功能」卡片的字幕演示也用它 */
export function OverlayPreview({ theme, customWave, showDuration, barCount, streaming }: {
  theme: OverlayWaveTheme
  customWave: CustomWaveColors
  showDuration: boolean
  barCount: number
  streaming: boolean
}) {
  const t = useT()
  const palette = useMemo(() => buildWavePalette(barCount, theme, customWave), [barCount, theme, customWave])
  const previewText = t('appearance.streamingPreviewText')
  const barRefs = useRef<Array<HTMLDivElement | null>>([])
  const demo = useCaptionDemo(streaming, previewText)
  const caption = useLingeringCaption(demo.live, demo.text, streaming, CAPTION_FADE_OUT_MS)
  // 窗口窄时预览区放不下 440 宽的字幕框，按实际宽度收
  const rootRef = useRef<HTMLDivElement>(null)
  const [captionMaxWidth, setCaptionMaxWidth] = useState(CAPTION_MAX_WIDTH_PX)
  useLayoutEffect(() => {
    const el = rootRef.current
    if (!el) return
    const measure = () => setCaptionMaxWidth(Math.min(CAPTION_MAX_WIDTH_PX, Math.max(200, el.clientWidth - 24)))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const heights = new Array(barCount).fill(3)
    let running = true
    let rafId = 0
    let lastFrame = 0
    const FRAME_INTERVAL = 1000 / 30 // 30fps 足够流畅，且不占满主线程

    const animate = (now: number) => {
      if (!running) return
      if (now - lastFrame >= FRAME_INTERVAL) {
        lastFrame = now
        for (let i = 0; i < heights.length; i++) {
          const target = 3 + Math.random() * 15
          heights[i] = heights[i] + (target - heights[i]) * 0.15
          const el = barRefs.current[i]
          if (el) {
            const h = Math.min(18, Math.max(3, heights[i]))
            el.style.height = `${h}px`
            el.style.opacity = String(0.7 + (h / 18) * 0.3)
          }
        }
      }
      rafId = requestAnimationFrame(animate)
    }
    rafId = requestAnimationFrame(animate)
    return () => {
      running = false
      cancelAnimationFrame(rafId)
    }
  }, [barCount])

  return (
    // 开着字幕时高度固定（两行字幕 + 胶囊）、内容贴底：和悬浮窗一样只往上长，胶囊和下面的设置不会跟着跳
    <div ref={rootRef} className={cn('flex w-full flex-col items-center justify-end gap-2', streaming && 'h-[124px]')}>
      {caption.mounted && <CaptionBubble live={demo.live} text={caption.text} maxWidth={captionMaxWidth} />}
      {/* 颜色、边框、间距和 overlay/Overlay.tsx 的胶囊一致 */}
      <div
        className="flex min-h-[38px] items-center rounded-full border px-4 py-2"
        style={{ background: 'var(--overlay-bg)', borderColor: 'var(--overlay-border)' }}
      >
        <div className="flex items-center gap-[2px]" style={{ height: '20px' }}>
          {Array.from({ length: barCount }, (_, index) => {
            const color = palette[index]
            return (
              <div
                key={index}
                ref={(el) => { barRefs.current[index] = el }}
                className="w-[2.5px] rounded-full"
                style={{
                  backgroundColor: color,
                  height: '3px',
                  opacity: 0.7,
                  transition: 'height 50ms ease-out, opacity 50ms ease-out',
                }}
              />
            )
          })}
        </div>
        {showDuration && (
          <span
            className="ml-1.5 min-w-[24px] text-right font-mono tabular-nums text-xs"
            style={{ color: getWaveTimerColor(theme, customWave) }}
          >
            3.2s
          </span>
        )}
      </div>
    </div>
  )
}

export default function AppearancePage() {
  const t = useT()
  const [activeTheme, setActiveTheme] = useState(getActiveThemeId)
  const [overlayWaveTheme, setOverlayWaveTheme] = useState<OverlayWaveTheme>('black-rainbow')
  const [customWave, setCustomWave] = useState<CustomWaveColors>(DEFAULT_CUSTOM_WAVE)
  const customWaveSaveRef = useRef<{ timer: ReturnType<typeof setTimeout>; value: CustomWaveColors } | null>(null)
  const [overlayShowDuration, setOverlayShowDuration] = useState(true)
  const [overlayWidth, setOverlayWidth] = useState<OverlayWidthPreset>('medium')
  const [streamingDisplay, setStreamingDisplay] = useState(false)
  // 读到已保存值之前，控件先隐藏、且不带过渡：避免「默认值 → 已保存值」闪一下。
  // 注意过渡也必须一起关掉 —— visibility:hidden 只是看不见，CSS 过渡照样会跑；
  // 隐藏期间选中项仍是默认值，揭开的同一刻颜色会从旧值过渡到新值，看起来就是
  // 「默认项高亮淡出、已保存项淡入」（悬浮窗长度从「中」闪到「短」正是如此）。
  // 隐藏一律用内联 style，不用 Tailwind 的 invisible 类：类要靠扫描源码产出，
  // 一旦跑的是旧的 CSS 产物这层保护就整条失效（曾因此反复排查很久）。
  const [ready, setReady] = useState(false)
  // animate 与 ready 必须分开：
  // 按 CSS 过渡规范，浏览器看的是「变化之后」的样式里有没有 transition。若在揭开、
  // 赋值的同一帧把 transition 加上，浏览器就会认为「有过渡且颜色变了」，于是把
  // 「默认项高亮淡出、已保存项淡入」真的动画一遍 —— 那就是反复没修掉的那个「闪」。
  // 因此：揭开的那一帧仍然不带过渡，等再下一帧才允许过渡（此时颜色已无变化）。
  const [animate, setAnimate] = useState(false)

  useEffect(() => {
    // 先把所有值取回，再在同一个同步块里一次性落值 + 置 ready：React 会把这批更新
    // 合成一次渲染，因此不存在「已显示但值还没到」的中间态（那正是闪一下的成因）。
    //
    // 两个坑都在这里躲掉了：
    //  1. 每项自带 catch 兜底 —— Promise.all 是 fail-fast，只要有一项 reject 就会
    //     立刻往下走，那时其它项还没回来，ready 会在值到位前就被置上（并留下一个
    //     未处理的 rejection）。
    //  2. 不用 requestAnimationFrame —— 那会把 setReady 丢到与赋值不同的批次里，
    //     同样可能先提交出一帧「已显示但值是默认值」。
    let cancelled = false
    void (async () => {
      const [showDuration, streaming, waveTheme, waveCustom, width] = await Promise.all([
        getSetting('overlayShowDuration', true).catch(() => true),
        getSetting('streamingDisplayEnabled', false).catch(() => false),
        getSetting('overlayWaveTheme', 'black-rainbow').catch(() => 'black-rainbow'),
        getSetting<unknown>('overlayWaveCustom', DEFAULT_CUSTOM_WAVE).catch(() => DEFAULT_CUSTOM_WAVE),
        getSetting('overlayWidth', 'medium').catch(() => 'medium'),
      ])
      if (cancelled) return
      setOverlayShowDuration(Boolean(showDuration))
      setStreamingDisplay(Boolean(streaming))
      setOverlayWaveTheme(normalizeWaveTheme(waveTheme, 'black-rainbow'))
      setCustomWave(normalizeCustomWave(waveCustom))
      const w = width as OverlayWidthPreset
      if (w === 'short' || w === 'medium' || w === 'long') setOverlayWidth(w)
      setReady(true)
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (!cancelled) setAnimate(true)
      }))
    })()
    return () => { cancelled = true }
  }, [])

  const handleThemeChange = async (themeId: string) => {
    await switchTheme(themeId)
    setActiveTheme(themeId)
  }

  const themeCards: Array<{ theme: OverlayWaveTheme; labelKey: TranslationKey; barColors: string[] }> = [
    ...OVERLAY_OPTIONS,
    // 自定义卡的色条直接取当前配色，改了颜色卡片上也跟着变
    { theme: 'custom', labelKey: 'appearance.wave.custom', barColors: buildWavePalette(4, 'custom', customWave) },
  ]

  const handleOverlayThemeChange = async (theme: OverlayWaveTheme) => {
    setOverlayWaveTheme(theme)
    await setSetting('overlayWaveTheme', theme)
    await refreshOverlaySettings()
  }

  const persistCustomWave = async (value: CustomWaveColors) => {
    await setSetting('overlayWaveCustom', value)
    await refreshOverlaySettings()
  }

  // 预览立刻跟手，写盘合并到停手之后：拖动取色器每秒会触发几十次 onChange，
  // 每次都写库 + 让录音器重读设置没有意义。
  const handleCustomWaveChange = (next: CustomWaveColors) => {
    setCustomWave(next)
    if (customWaveSaveRef.current) clearTimeout(customWaveSaveRef.current.timer)
    const timer = setTimeout(() => {
      customWaveSaveRef.current = null
      void persistCustomWave(next)
    }, CUSTOM_WAVE_SAVE_DELAY_MS)
    customWaveSaveRef.current = { timer, value: next }
  }

  // 停手不到 250ms 就切走页面时，把还没写盘的那次补上，否则最后一下改动会丢。
  useEffect(() => () => {
    const pending = customWaveSaveRef.current
    if (!pending) return
    clearTimeout(pending.timer)
    customWaveSaveRef.current = null
    void persistCustomWave(pending.value)
  }, [])

  const handleToggleDuration = async () => {
    const next = !overlayShowDuration
    setOverlayShowDuration(next)
    await setSetting('overlayShowDuration', next)
    await refreshOverlaySettings()
  }

  const handleOverlayWidthChange = async (preset: OverlayWidthPreset) => {
    setOverlayWidth(preset)
    await setSetting('overlayWidth', preset)
    await refreshOverlaySettings()
  }

  const handleToggleStreamingDisplay = () => {
    const next = !streamingDisplay
    setStreamingDisplay(next)
    setStreamingDisplayCache(next) // 立即同步录音器缓存，无需重启即可生效
    void setSetting('streamingDisplayEnabled', next)
  }

  // 原来两张大卡片，第二张里塞着五样东西，行与行之间没有分隔、控件大小也不一（用户 2026-12 指出）。
  // 现在和其它设置页同一套分组：主题是一组卡片；悬浮窗是一个面板，预览放最上面（先看到效果，再往下改），
  // 下面一行一个设置。
  const widthOptions = WIDTH_OPTIONS.map((option) => ({ value: option.value, label: t(option.labelKey) }))
  return (
    <SettingsPage title={t('appearance.title')}>
      <SettingsGroup icon={Palette} title={t('appearance.appTheme')} bare>
        {/* 按最小宽度自动分列：固定三列时，窗口拉到最窄（800）英文界面的「Light / Dark / Warm」会撑出卡片外 */}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-3">
          {themeList.map((theme) => {
            const active = activeTheme === theme.id
            return (
              <button
                key={theme.id}
                type="button"
                aria-pressed={active}
                onClick={() => void handleThemeChange(theme.id)}
                className={choiceCardClass(active, 'flex items-center gap-3 px-3.5 py-3')}
              >
                <div className="flex -space-x-1">
                  {Object.values(theme.previewColors).map((color, i) => (
                    <span
                      key={i}
                      // 色块边上压一圈 10% 的细线：浅色主题有两颗白色块，没有这圈在白卡片上看不见
                      className="h-5 w-5 rounded-full border-2 border-card outline outline-1 outline-foreground/10 [outline-offset:-3px]"
                      style={{ backgroundColor: color }}
                    />
                  ))}
                </div>
                <span className="inline-flex items-center gap-1.5 text-sm font-medium">
                  {active && <SelectedCheck />}
                  {theme.name}
                </span>
              </button>
            )
          })}
        </div>
      </SettingsGroup>

      {/* 整块一起等值到位再显示。除了选择器，**悬浮窗预览**那颗胶囊的长度也跟着
          overlayWidth 变（它有可见边框），只盖住选择器的话，仍会看到预览从「中」
          的长度一下缩到「短」——那正是之前反复没修掉的那个「闪」。 */}
      <div style={ready ? undefined : { visibility: 'hidden' }}>
        <SettingsGroup icon={AudioLines} title={t('appearance.overlayStyle')}>
          {/* 预览：放在一块浅色底上，像它平时浮在桌面上的样子 */}
          <div className="my-4 flex flex-col items-center gap-2 rounded-xl bg-panel py-6">
            <OverlayPreview theme={overlayWaveTheme} customWave={customWave} showDuration={overlayShowDuration} barCount={OVERLAY_WIDTH_PRESETS[overlayWidth].barCount} streaming={streamingDisplay} />
          </div>

          <div className="py-3">
            <p className="text-sm font-medium">{t('appearance.waveTheme')}</p>
            {/* 四张卡：默认窗口宽度下排成一行；窗口拉窄到 lg 以下时两两一行，免得「黑底彩色」和色条挤在一起 */}
            <div className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
              {themeCards.map((option) => {
                const active = overlayWaveTheme === option.theme
                return (
                  <button
                    key={option.theme}
                    type="button"
                    aria-pressed={active}
                    onClick={() => void handleOverlayThemeChange(option.theme)}
                    // 设置值读回来之前不许有过渡（pitfalls 11），所以 transition 按 animate 开关
                    className={choiceCardClass(active, cn('flex h-8 items-center justify-between gap-2 rounded-lg px-3 text-xs', !animate && 'transition-none'))}
                  >
                    <span className="inline-flex min-w-0 items-center gap-1.5">
                      {active && <SelectedCheck className="h-3.5 w-3.5" />}
                      <span className="truncate">{t(option.labelKey)}</span>
                    </span>
                    <span className="flex shrink-0 gap-0.5">
                      {option.barColors.map((c, i) => (
                        <span key={i} className="h-3 w-1 rounded-sm" style={{ backgroundColor: c }} />
                      ))}
                    </span>
                  </button>
                )
              })}
            </div>
            {overlayWaveTheme === 'custom' && (
              <CustomWaveEditor value={customWave} onChange={handleCustomWaveChange} animate={animate} />
            )}
          </div>

          <SettingsRow
            titleId="overlay-width-label"
            title={t('appearance.overlayWidth')}
            control={(
              <Segmented
                labelledBy="overlay-width-label"
                value={overlayWidth}
                options={widthOptions}
                onChange={(value) => void handleOverlayWidthChange(value)}
                animated={animate}
                // sm：这一行只有标题没有说明，默认的 md（h-8、14px 字）比上下几行的内容都高，显得突兀
                size="sm"
              />
            )}
          />

          <SettingsRow
            titleId="overlay-duration-label"
            title={t('appearance.showDuration')}
            description={t('appearance.showDurationDesc')}
            control={<Switch checked={overlayShowDuration} onChange={handleToggleDuration} labelledBy="overlay-duration-label" noAnimation={!animate} hidden={!ready} />}
          />

          <SettingsRow
            titleId="overlay-streaming-label"
            title={(
              <span className="inline-flex items-center gap-1.5">
                {t('appearance.streaming')}
                <Tooltip
                  variant="light"
                  content={`${t('appearance.streamingHelp')}
${t('appearance.streamingSetupNote')}`}
                >
                  <Info className="h-3.5 w-3.5 shrink-0 cursor-help text-faint transition-colors hover:text-muted-foreground" />
                </Tooltip>
              </span>
            )}
            description={(
              <>
                {t('appearance.streamingDesc')}{t('appearance.streamingShortNote')}
                <button
                  type="button"
                  onClick={() => void shellOpen('https://console.volcengine.com/speech/new/setting/activate?projectName=default')}
                  className="inline-flex items-center gap-0.5 font-medium text-foreground underline decoration-foreground/30 underline-offset-2 transition-colors hover:decoration-foreground"
                >
                  {t('appearance.streamingActivate')}
                  <ExternalLink className="h-3 w-3" />
                </button>
              </>
            )}
            control={<Switch checked={streamingDisplay} onChange={handleToggleStreamingDisplay} labelledBy="overlay-streaming-label" noAnimation={!animate} hidden={!ready} />}
          />
        </SettingsGroup>
      </div>
    </SettingsPage>
  )
}
