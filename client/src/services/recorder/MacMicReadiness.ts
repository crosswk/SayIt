/**
 * 区分采集启动时的全零填充和内置麦克风实际交付的采样。
 * 就绪只看输入是否持续变化，绝不要求先说话，也不裁剪或修改音频。
 * 按 16 kHz 的采样数分窗，支持不足一整包的尾帧。
 */
const WINDOW_SAMPLES = 256 // 16 ms
const LIVE_WINDOWS = 5 // 80 ms 稳定输入后才允许播放提示音
const MAX_GAP_MS = 180

export class MacMicReadiness {
  private lastAt: number | null = null
  private largestGapMs = 0
  private count = 0
  private changes = 0
  private previous = 0
  private live = 0

  push(frame: Int16Array, now: number) {
    if (!frame.length) return
    if (this.lastAt !== null) {
      const gap = now - this.lastAt
      this.largestGapMs = Math.max(this.largestGapMs, gap)
      if (gap > MAX_GAP_MS) {
        this.count = this.changes = this.live = 0
      }
    }
    this.lastAt = now
    for (const sample of frame) {
      // 首个窗口从实际信号开始，不能把一包开头的零填充算进稳定时长。
      if (!this.live && !this.count && sample === 0) continue
      if (this.count > 0 && sample !== this.previous) this.changes++
      this.previous = sample
      if (++this.count < WINDOW_SAMPLES) continue
      // 一个孤立的尖峰有两次跳变。即使底噪只有 ±1，也能满足这个条件。
      this.live = this.changes >= 4 ? this.live + 1 : 0
      this.count = this.changes = 0
    }
  }

  ready(now: number) {
    return this.live >= LIVE_WINDOWS && this.lastAt !== null && now - this.lastAt <= MAX_GAP_MS
  }

  get maxGapMs() { return Math.round(this.largestGapMs) }
}
