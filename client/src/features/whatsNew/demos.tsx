// 「新功能」卡片里的演示。自动循环；系统设了减少动态效果时直接停在结果那一幕。

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Check, Copy, Download, MousePointer2, Plus, Share2, Sparkles, Star, WifiOff } from 'lucide-react'
import { open as shellOpen } from '@tauri-apps/plugin-shell'
import { Button } from '@/components/ui/button'
import { SelectedCheck } from '@/components/ui/choice-card'
import { PresetIcon } from '@/components/ui/preset-icon'
import { OverlayPreview } from '@/features/settings/AppearancePage'
import { getLocale } from '@/i18n'
import { useT } from '@/i18n/useT'
import { DEFAULT_CUSTOM_WAVE, buildWavePalette, getWaveThinkingColor } from '@/lib/overlayWaveColors'
import { cn } from '@/lib/utils'
import { CAPTION_FADE_OUT_MS, CaptionBubble } from '@/overlay/CaptionBubble'
import { prefersReducedMotion } from '@/overlay/pillMorph'
import { useLingeringCaption } from '@/overlay/smoothCaption'
import { computeBarsFromPCM, createWaveformBarState } from '@/services/waveform'
import { DEMO_TEXT, type DemoApp, type MarketCard } from './demoText'
import codexLogo from './logos/codex.svg'
import outlookLogo from './logos/outlook.svg'
import teamsLogo from './logos/teams.svg'
import wechatLogo from './logos/wechat.svg'
import whatsappLogo from './logos/whatsapp.svg'
import { REPO_URL, copyShareImage, saveShareImage, shareImageUrl } from './shareImage'
import siteEn from './site-en.webp'
import siteZh from './site-zh.webp'
import type { WhatsNewDemo } from './whatsNew'

/** 一幕一幕往下走，走完从头再来。still：减少动态效果时停在哪一幕。 */
function useScenes(durations: readonly number[], still: number): { scene: number; round: number } {
  const [state, setState] = useState({ scene: prefersReducedMotion() ? still : 0, round: 0 })
  useEffect(() => {
    if (prefersReducedMotion()) return
    const timer = setTimeout(() => setState(({ scene, round }) => (
      scene + 1 < durations.length ? { scene: scene + 1, round } : { scene: 0, round: round + 1 }
    )), durations[state.scene])
    return () => clearTimeout(timer)
  }, [durations, state])
  return state
}

function CaptionsDemo() {
  const t = useT()
  return (
    <div className="relative h-full">
      <span className="absolute left-1/2 top-5 inline-flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full border border-border bg-card px-2.5 py-1 text-xs text-muted-foreground">
        <WifiOff className="h-3.5 w-3.5" aria-hidden />
        {t('whatsNew.captions.offline')}
      </span>
      <div className="flex h-full scale-125 items-center justify-center pb-1">
        <OverlayPreview theme="black-rainbow" customWave={DEFAULT_CUSTOM_WAVE} showDuration={false} barCount={12} streaming />
      </div>
    </div>
  )
}

// ── 换个软件，自动换写法：同一句话，落进两个软件 ──

const APPS: Record<DemoApp, { name: string; logo: string; chat: boolean }> = {
  wechat: { name: 'WeChat', logo: wechatLogo, chat: true },
  teams: { name: 'Teams', logo: teamsLogo, chat: true },
  outlook: { name: 'Outlook', logo: outlookLogo, chat: false },
  codex: { name: 'Codex', logo: codexLogo, chat: false },
  whatsapp: { name: 'WhatsApp', logo: whatsappLogo, chat: true },
}
/** 说话、整理、看结果 */
const STYLE_SCENES = [5200, 1300, 7000] as const
const STYLE_STILL = 2
const WAVE = buildWavePalette(12, 'black-rainbow', DEFAULT_CUSTOM_WAVE)
const THINKING_COLOR = getWaveThinkingColor('black-rainbow', DEFAULT_CUSTOM_WAVE)

/**
 * 合成语音此刻的音量：一句长一句短、中间换气，每个音节轻重不同。
 * 只用一个正弦当音量不行：自动增益会把它拉平，十几根条一直停在差不多的高度上抖（算过，平均高度只差 3px）。
 * 官网 server/web/app.js 的 spokenLevel 是同一个式子。
 */
function spokenLevel(seconds: number): number {
  const stress = (k: number) => { const x = Math.sin(k * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x) }
  const phrase = Math.floor(seconds / 1.5)
  const within = seconds / 1.5 - phrase
  const breath = 0.68 + 0.14 * stress(phrase)
  if (within > breath) return 0.002
  const beat = seconds * 4.6
  const syllable = Math.sin((beat - Math.floor(beat)) * Math.PI) ** 1.3
  return 0.09 * (0.3 + 0.7 * stress(Math.floor(beat) + 50)) * (0.12 + 0.88 * syllable)
    * Math.min(1, (breath - within) * 8) * (0.85 + Math.random() * 0.3)
}

/**
 * 悬浮窗的声波：喂一段合成的语音，走录音时那套真算法（services/waveform.ts），每 33ms 一帧。
 * 每根条是同一帧声音里的一小段，所以会跟着嗓音一起起来、慢慢落下。第一版让每根条各自按固定节拍
 * 伸缩，用户一眼看出不对。
 */
function VoiceBars({ speaking }: { speaking: boolean }) {
  const refs = useRef<Array<HTMLSpanElement | null>>([])
  const speakingRef = useRef(speaking)
  speakingRef.current = speaking
  useEffect(() => {
    if (prefersReducedMotion()) return
    const state = createWaveformBarState()
    const perBar = 4
    const pcm = new Int16Array(WAVE.length * perBar)
    const timer = setInterval(() => {
      const loudness = speakingRef.current ? spokenLevel(performance.now() / 1000) : 0
      for (let bar = 0; bar < WAVE.length; bar++) {
        const slice = loudness * (0.45 + Math.random() * 1.1) * 32767
        for (let i = 0; i < perBar; i++) pcm[bar * perBar + i] = i % 2 ? -slice : slice
      }
      computeBarsFromPCM(pcm, state, { barCount: WAVE.length, minHeight: 3, maxHeight: 18 }).forEach((height, i) => {
        const el = refs.current[i]
        if (!el) return
        el.style.height = `${Math.round(height)}px`
        el.style.opacity = String(0.7 + (Math.min(18, height) / 18) * 0.3)
      })
    }, 33)
    return () => clearInterval(timer)
  }, [])
  return (
    <>
      {WAVE.map((color, i) => (
        <span key={i} ref={(el) => { refs.current[i] = el }} className="w-[2.5px] rounded-full" style={{ background: color, height: 3, opacity: 0.75 }} />
      ))}
    </>
  )
}

/** 识别结果一阵一阵地来，和真的一样；怎么连续地显示交给 CaptionBubble */
function useIncomingText(text: string, active: boolean, ms: number): string {
  const [count, setCount] = useState(0)
  const units = text.includes(' ') ? text.match(/\S+\s*/g) ?? [] : [...text]
  const total = units.length
  useEffect(() => {
    setCount(0)
    if (!active) return
    const steps = Math.max(6, Math.round(total / (text.includes(' ') ? 6 : 10)))
    let step = 0
    const timer = setInterval(() => {
      step += 1
      setCount(Math.ceil((step / steps) * total))
      if (step >= steps) clearInterval(timer)
    }, ms / (steps + 1))
    return () => clearInterval(timer)
  }, [active, ms, text, total])
  return units.slice(0, count).join('')
}

/**
 * 悬浮窗，和真的一样：字幕在上、胶囊在下，说完字幕淡出、胶囊变成「AI 整理中」，插入后整个消失。
 * 样式照 overlay/Overlay.tsx 的胶囊。第一版把波形和字塞进同一个黑框，用户说「悬浮窗效果有点不对」。
 */
function DemoOverlay({ said, scene }: { said: string; scene: number }) {
  const t = useT()
  const talking = scene === 0
  const text = useIncomingText(said, talking, STYLE_SCENES[0] - 500)
  const caption = useLingeringCaption(talking, text, true, CAPTION_FADE_OUT_MS)
  return (
    <div
      className="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex flex-col items-center gap-2 transition-opacity duration-150"
      style={{ opacity: scene === 2 ? 0 : 1 }}
      aria-hidden
    >
      {caption.mounted && <CaptionBubble live={talking} text={caption.text} />}
      <div
        className="flex items-center overflow-hidden whitespace-nowrap rounded-full border px-4 py-2"
        style={{ minHeight: 38, background: 'var(--overlay-bg)', borderColor: 'var(--overlay-border)' }}
      >
        {talking ? (
          <span className="flex h-5 items-center gap-[2px]"><VoiceBars speaking /></span>
        ) : (
          <span className="overlay-pill-content-enter flex items-center gap-2">
            <span className="relative h-1 w-12 overflow-hidden rounded-full bg-white/10" style={{ '--estimate': '1.2s' } as CSSProperties}>
              <span className="overlay-progress-estimate absolute inset-0">
                <span className="absolute inset-0 rounded-full" style={{ background: THINKING_COLOR }} />
              </span>
            </span>
            <span className="flex items-center gap-1 text-xs" style={{ color: THINKING_COLOR }}>
              <Sparkles className="overlay-ai-sparkle h-3.5 w-3.5 shrink-0" strokeWidth={2.2} />
              {t('overlay.processingAi')}
            </span>
          </span>
        )}
      </div>
    </div>
  )
}

function AppsDemo() {
  const t = useT()
  const { scene, round } = useScenes(STYLE_SCENES, STYLE_STILL)
  const pairs = DEMO_TEXT[getLocale()].pairs
  const pair = pairs[round % pairs.length]
  const shown = scene === 2
  return (
    <div className="relative flex h-full flex-col gap-2.5 p-4">
      <DemoOverlay key={round} said={pair.said} scene={scene} />
      {/* 右边那个字多、还分层，给宽一点，少折几行 */}
      <div className="grid min-h-0 w-full flex-1 grid-cols-[4fr_5fr] gap-3">
        {pair.results.map((result) => {
          const app = APPS[result.app]
          return (
            <div key={result.app} className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card">
              <div className="flex h-8 shrink-0 items-center gap-2 border-b border-divider px-3 text-xs text-muted-foreground">
                <span className="flex h-5 w-5 items-center justify-center rounded bg-white p-0.5">
                  <img src={app.logo} alt="" className="h-full w-full" draggable={false} />
                </span>
                <span className="text-foreground">{result.app === 'wechat' ? t('whatsNew.apps.wechat') : app.name}</span>
                <span className="ml-auto truncate">{result.style}</span>
              </div>
              <p className={cn('mx-3 mt-2.5 w-fit max-w-[88%] text-xs leading-4', app.chat ? 'rounded-lg bg-muted px-2.5 py-1.5' : 'text-muted-foreground')}>{result.ask}</p>
              <div className={cn('min-h-0 flex-1 px-3 py-2 text-xs leading-4', app.chat && 'flex items-start justify-end')}>
                {shown && (
                  <p
                    className={cn('whats-new-swap whitespace-pre-wrap', app.chat && 'rounded-lg px-2.5 py-1.5')}
                    style={app.chat ? CHAT_BUBBLE[result.app] : undefined}
                  >
                    {result.text}
                  </p>
                )}
              </div>
            </div>
          )
        })}
      </div>
      {/* 看结果时留着原话，才对得上「同一句话」。一直占着位置，窗口不会忽高忽低 */}
      <p className={cn('line-clamp-2 h-8 shrink-0 text-center text-xs leading-4 text-muted-foreground transition-opacity', !shown && 'opacity-0')}>
        {t('whatsNew.apps.said', { text: pair.said })}
      </p>
    </div>
  )
}

/** 聊天气泡用各自软件的颜色，深浅色主题下都一样 */
const CHAT_BUBBLE: Partial<Record<DemoApp, { background: string; color: string }>> = {
  wechat: { background: '#95ec69', color: '#111111' },
  teams: { background: '#e8ebfa', color: '#242424' },
  whatsapp: { background: '#d9fdd3', color: '#111b21' },
}

// ── 模板市场：先用别人的，再把自己的分享出去 ──

/**
 * 坐标写死：两栏之间要有卡片飞来飞去，用 transform 走绝对坐标最稳。按 590 宽摆、在舞台里居中（舞台 692 宽，窗口最小时约 600）。
 * 0 停一下  1 指针移到别人的模板  2 点「添加」，飞到右边  3 看一眼
 * 4 指针移到自己那份  5 点「分享」，飞到左边、审核中  6 已上架
 */
const MARKET_SCENES = [900, 1100, 1500, 1300, 1200, 2000, 2800] as const
const MARKET_STILL = 6
const CARD = { w: 252, h: 48 }
const LEFT_X = 20
const RIGHT_X = 318
const rowY = (row: number) => 44 + row * 56

function MarketDemo() {
  const t = useT()
  const { scene, round } = useScenes(MARKET_SCENES, MARKET_STILL)
  const text = DEMO_TEXT[getLocale()]
  const [picked, ...others] = text.market
  const added = scene >= 2
  const shared = scene >= 5
  const cursor = scene < 1
    ? { x: 292, y: 236 }
    : scene < 4
      ? { x: LEFT_X + CARD.w - 26, y: rowY(0) + 26 }
      : { x: RIGHT_X + CARD.w - 26, y: rowY(1) + 26 }
  const by = (author?: string) => t('templateMarket.by', { author: author ?? '' })
  return (
    // key 带上 round：每轮从头开始，飞过去的卡片不会倒着飞回来
    <div key={round} className="relative mx-auto h-full w-[590px] max-w-full">
      <ColumnTitle x={LEFT_X}>{t('templateMarket.title')}</ColumnTitle>
      <ColumnTitle x={RIGHT_X}>{t('whatsNew.market.mine')}</ColumnTitle>

      {/* 左：市场 */}
      <DemoCard card={picked} x={LEFT_X} y={rowY(0)} note={by(picked.author)}>
        {added ? <SelectedCheck label={t('templateMarket.added')} /> : <Plus className="h-4 w-4" aria-hidden />}
      </DemoCard>
      {others.map((card, i) => (
        <DemoCard key={card.name} card={card} x={LEFT_X} y={rowY(i + 1)} note={by(card.author)}>
          <Plus className="h-4 w-4" aria-hidden />
        </DemoCard>
      ))}
      <DemoCard
        card={text.own}
        x={shared ? LEFT_X : RIGHT_X}
        y={shared ? rowY(3) : rowY(1)}
        note={scene >= 6 ? by(t('whatsNew.market.you')) : ''}
        hidden={!shared}
        flying
      >
        <span className={cn('text-xs', scene >= 6 ? 'text-success-strong' : 'text-muted-foreground')}>
          {t(scene >= 6 ? 'templateMarket.statusApproved' : 'templateMarket.statusPending')}
        </span>
      </DemoCard>

      {/* 右：我的模式 */}
      <DemoCard card={{ name: t('builtinPreset.faithful'), icon: 'proofread' }} x={RIGHT_X} y={rowY(0)} />
      <DemoCard card={text.own} x={RIGHT_X} y={rowY(1)}>
        <Share2 className="h-4 w-4" aria-hidden />
      </DemoCard>
      <DemoCard card={picked} x={added ? RIGHT_X : LEFT_X} y={added ? rowY(2) : rowY(0)} hidden={!added} flying />

      <MousePointer2
        className={cn('absolute left-0 top-0 z-20 h-5 w-5 fill-foreground text-background', prefersReducedMotion() && 'hidden')}
        style={{ transform: `translate(${cursor.x}px, ${cursor.y}px)`, transition: 'transform 800ms cubic-bezier(.4, 0, .2, 1)' }}
        aria-hidden
      />
      {(scene === 2 || scene === 5) && (
        <span
          key={scene}
          className="whats-new-tap absolute z-10 h-7 w-7 rounded-full bg-foreground/20"
          style={{ left: cursor.x - 12, top: cursor.y - 12 }}
          aria-hidden
        />
      )}
    </div>
  )
}

function ColumnTitle({ x, children }: { x: number; children: ReactNode }) {
  return <p className="absolute top-4 text-xs text-muted-foreground" style={{ left: x }}>{children}</p>
}

function DemoCard({ card, x, y, note, hidden = false, flying = false, children }: {
  card: MarketCard
  x: number
  y: number
  note?: string
  hidden?: boolean
  flying?: boolean
  children?: ReactNode
}) {
  return (
    <div
      className={cn('absolute left-0 top-0 flex items-center gap-2.5 rounded-lg border border-border bg-card px-2.5', flying && 'z-10')}
      style={{
        width: CARD.w,
        height: CARD.h,
        transform: `translate(${x}px, ${y}px)`,
        opacity: hidden ? 0 : 1,
        transition: flying ? 'transform 650ms cubic-bezier(.3, 0, .1, 1), opacity 120ms linear' : undefined,
      }}
    >
      <PresetIcon icon={card.icon} className="h-7 w-7" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs">{card.name}</span>
        {note && <span className="block truncate text-2xs text-muted-foreground">{note}</span>}
      </span>
      <span className="flex shrink-0 items-center text-muted-foreground">{children}</span>
    </div>
  )
}

function SiteDemo() {
  return (
    <div className="h-full px-10 pt-6">
      <div className="flex h-full flex-col overflow-hidden rounded-t-lg border border-b-0 border-border bg-card">
        <div className="flex h-7 shrink-0 items-center gap-1.5 border-b border-divider px-3">
          {[0, 1, 2].map((i) => <span key={i} className="h-2 w-2 rounded-full bg-muted" />)}
          <span className="ml-3 text-2xs text-muted-foreground">sayitapp.site</span>
        </div>
        <div className="min-h-0 flex-1 overflow-hidden">
          <img src={getLocale() === 'en' ? siteEn : siteZh} alt="" draggable={false} className="whats-new-pan w-full" />
        </div>
      </div>
    </div>
  )
}

/** 最后一页：左边是分享图（慢慢往下滚着看），右边三个按钮 */
function ShareStage() {
  const t = useT()
  const [done, setDone] = useState<'copied' | 'saved' | 'failed' | null>(null)
  const run = (work: () => Promise<boolean | void>, result: 'copied' | 'saved') => {
    setDone(null)
    work().then((ok) => { if (ok !== false) setDone(result) }).catch(() => setDone('failed'))
  }
  return (
    <div className="flex h-full items-center justify-center gap-12 px-8">
      <div className="h-[256px] w-[216px] shrink-0 overflow-hidden rounded-lg border border-border bg-white">
        <img src={shareImageUrl()} alt={t('whatsNew.share.alt')} draggable={false} className="whats-new-pan-long w-full" />
      </div>
      <div className="flex w-40 flex-col gap-2.5">
        <Button onClick={() => run(copyShareImage, 'copied')}>
          {done === 'copied' ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
          {t(done === 'copied' ? 'whatsNew.share.copied' : 'whatsNew.share.copy')}
        </Button>
        <Button variant="outline" onClick={() => run(saveShareImage, 'saved')}>
          {done === 'saved' ? <Check className="h-4 w-4" aria-hidden /> : <Download className="h-4 w-4" aria-hidden />}
          {t(done === 'saved' ? 'whatsNew.share.saved' : 'whatsNew.share.save')}
        </Button>
        <Button variant="outline" onClick={() => void shellOpen(REPO_URL)}>
          <Star className="h-4 w-4" aria-hidden />
          {t('whatsNew.share.star')}
        </Button>
        {done === 'failed' && <p className="text-xs text-destructive-strong" role="alert">{t('whatsNew.share.failed')}</p>}
      </div>
    </div>
  )
}

const DEMOS: Record<WhatsNewDemo, () => ReactNode> = {
  captions: CaptionsDemo,
  apps: AppsDemo,
  market: MarketDemo,
  site: SiteDemo,
  share: ShareStage,
}

export function WhatsNewDemoStage({ demo }: { demo: WhatsNewDemo }) {
  const Demo = DEMOS[demo]
  return <Demo />
}
