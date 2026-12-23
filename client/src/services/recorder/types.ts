export type RecorderState = 'idle' | 'recording' | 'processing'
import { t } from '@/i18n'
import type { CustomWaveColors, OverlayWaveTheme } from '@/lib/overlayWaveColors'

export type { CustomWaveColors, OverlayWaveTheme }

export type OverlayWidthPreset = 'short' | 'medium' | 'long'

export interface OverlayWidthConfig {
  barCount: number
  windowWidth: number
}

export const OVERLAY_WIDTH_PRESETS: Record<OverlayWidthPreset, OverlayWidthConfig> = {
  short: { barCount: 12, windowWidth: 200 },
  medium: { barCount: 18, windowWidth: 280 },
  long: { barCount: 24, windowWidth: 360 },
}

export interface OverlayCommonPayload {
  theme: OverlayWaveTheme
  /**
   * 自定义配色。不管当前是不是 custom 主题都带上：原生侧对 payload 是整份替换，
   * 只在 custom 时才带的话，重放底稿时这个字段可能恰好缺席（见 OverlayService 里
   * activeFailureCard 的说明）。三个短字符串，成本可以忽略。
   */
  customWave: CustomWaveColors
  showDuration: boolean
  baseWidth?: number
  barCount?: number
  /**
   * 界面语言，随每次 overlay 更新一起下发。
   *
   * 悬浮窗是**独立的 React 根**，读不到主窗的内存状态；而它必须在按下快捷键后
   * 立刻出现，不能为了读一次设置加一条异步初始化（overlay 创建本身就脆，
   * 见 pitfalls 7）。所以复用这条现成通道 —— payload 在 Rust 侧是不透明 JSON，
   * 多带一个字段是零成本的。
   */
  locale?: string
}

export interface PTTEventPayload {
  source?: string
  keycode?: number
  rawcode?: number
  altKey?: boolean
  ctrlKey?: boolean
  shiftKey?: boolean
  reason?: string
  pttSetting?: string
  timestamp?: number
}

/**
 * 单次录音上限（秒）。到点会自动结束本次录音并进入识别。
 *
 * ⚠️ 必须与 Rust 侧 `keyboard/mod.rs` 的 HARD_RELEASE_AFTER_SECS 保持一致
 * （按住说话的硬释放在 Rust 看门狗里；免提的自动停止在 RecorderOrchestrator）。
 */
export const MAX_RECORDING_SEC = 300

/**
 * 免提键按住超过这个时长再松开才算按住说话（松开即停），短于它算短按（开关）。
 * 300ms：正常敲一下键在 100~200ms，想按住说话的人至少会按住半秒以上，中间留出余量。
 */
export const HANDS_FREE_HOLD_MS = 300

/**
 * 语音输入键是 Ctrl + Win 时，开始后这么久之内又按了别的键，就当成在用系统快捷键
 * （Ctrl+Win+方向键 切桌面），丢掉这次录音。超过它说明已经在说话了，碰到别的键不丢。
 */
export const CHORD_MISTOUCH_MS = 1000

/** 读光标附近文字最多等这么久。平时几毫秒；前台程序卡死时系统接口会一直不回，不能让录音跟着开不了头。 */
export const TEXT_CONTEXT_TIMEOUT_MS = 1500

/** 距上限还剩多少秒时，计时区改为显示倒计时（提醒即将到点） */
export const RECORDING_COUNTDOWN_SEC = 60

/** 上限的可读说明（如「5 分钟」/「5 min」）。界面文案一律用它，避免改了上限忘了改文案。 */
export function formatRecordingLimit(): string {
  if (MAX_RECORDING_SEC < 60) return t('duration.seconds', { count: MAX_RECORDING_SEC })
  const minutes = Math.floor(MAX_RECORDING_SEC / 60)
  const seconds = MAX_RECORDING_SEC % 60
  return seconds === 0
    ? t('duration.minutes', { count: minutes })
    : t('duration.minutesSeconds', { minutes, seconds })
}

/**
 * 悬浮窗计时区要显示的内容。
 *
 * 最后一分钟把"已录多久"换成"还剩多久"：到点会自动结束，此时用户更需要知道剩余时间。
 * 文案保持紧凑（`剩余 47s`）—— 胶囊宽度按波形条数固定，太长会被裁掉。
 */
export function formatRecordingTimer(elapsedSec: number): {
  text: string
  countdown: boolean
  remainingSec: number
} {
  const elapsed = Math.max(0, Math.floor(elapsedSec || 0))
  const remainingSec = Math.max(0, MAX_RECORDING_SEC - elapsed)
  const countdown = remainingSec <= RECORDING_COUNTDOWN_SEC
  return {
    text: countdown ? t('recording.remainingSeconds', { seconds: remainingSec }) : `${elapsed}s`,
    countdown,
    remainingSec,
  }
}
