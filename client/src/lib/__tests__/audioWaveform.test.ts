import { describe, it, expect } from 'vitest'
import { binWaveform, computeWaveformEnvelope, peakToLevel, WAVEFORM_MAX_POINTS } from '../audioWaveform'

/** 按 Rust 侧 save_pcm_as_wav_raw 的格式拼一个 16-bit WAV；extraChunk 插在 fmt 和 data 之间 */
function wav(samples: Int16Array, opts: { sampleRate?: number; channels?: number; bits?: number; extraChunk?: boolean } = {}) {
  const sampleRate = opts.sampleRate ?? 16000
  const channels = opts.channels ?? 1
  const bits = opts.bits ?? 16
  const data = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength)
  const extra = opts.extraChunk ? 8 + 3 + 1 : 0 // 奇数长度的块要补一个字节
  const out = new Uint8Array(44 + extra + data.byteLength)
  const v = new DataView(out.buffer)
  const put = (at: number, s: string) => { for (let i = 0; i < 4; i++) out[at + i] = s.charCodeAt(i) }
  put(0, 'RIFF'); v.setUint32(4, out.byteLength - 8, true); put(8, 'WAVE')
  put(12, 'fmt '); v.setUint32(16, 16, true)
  v.setUint16(20, 1, true); v.setUint16(22, channels, true); v.setUint32(24, sampleRate, true)
  v.setUint32(28, sampleRate * channels * (bits / 8), true); v.setUint16(32, channels * (bits / 8), true); v.setUint16(34, bits, true)
  let pos = 36
  if (opts.extraChunk) { put(pos, 'LIST'); v.setUint32(pos + 4, 3, true); pos += 12 }
  put(pos, 'data'); v.setUint32(pos + 4, data.byteLength, true)
  out.set(data, pos + 8)
  return out
}

function tone(seconds: number, amplitude: number, rate = 16000) {
  const s = new Int16Array(Math.round(seconds * rate))
  for (let i = 0; i < s.length; i++) s[i] = Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * amplitude * 32767)
  return s
}

describe('computeWaveformEnvelope', () => {
  it('每 2ms 一个点；静音整条是平线', () => {
    const levels = computeWaveformEnvelope(wav(new Int16Array(16000)))!
    expect(levels).toHaveLength(500)
    expect(levels.every((l) => l === 0)).toBe(true)
  })

  it('刻度是绝对的、不做归一化：底噪那么响的录音几乎是平的', () => {
    const loud = computeWaveformEnvelope(wav(tone(1, 0.7)))!
    expect(Math.min(...loud)).toBeGreaterThan(0.8)
    // 约 -50 dBFS，只有底噪。不能被拉成满格，这正是要让人看出来的情况
    const faint = computeWaveformEnvelope(wav(tone(1, 0.003)))!
    expect(Math.max(...faint)).toBeLessThan(0.1)
  })

  /** 第一版的 dBFS 刻度把轻声和大声压成差不多高，用户看到的是糊成一块 */
  it('轻声和大声的高度要拉得开', () => {
    const soft = Math.max(...computeWaveformEnvelope(wav(tone(0.2, 0.05)))!)
    const loud = Math.max(...computeWaveformEnvelope(wav(tone(0.2, 0.5)))!)
    expect(loud / soft).toBeGreaterThan(2.5)
  })

  it('看得出声音在哪一段', () => {
    const s = new Int16Array(32000)
    s.set(tone(1, 0.5), 16000) // 前一秒静音，后一秒有声
    const levels = computeWaveformEnvelope(wav(s))!
    expect(levels).toHaveLength(1000)
    expect(levels.slice(0, 500).every((l) => l === 0)).toBe(true)
    expect(levels.slice(500).every((l) => l > 0.6)).toBe(true)
  })

  it('跳过 fmt 和 data 之间的其他块，奇数长度的块要按补齐后的长度跳', () => {
    const levels = computeWaveformEnvelope(wav(tone(0.5, 0.5), { extraChunk: true }))!
    expect(levels.every((l) => l > 0.6)).toBe(true)
  })

  it('多声道按全部声道算', () => {
    const mono = tone(0.5, 0.5)
    const stereo = new Int16Array(mono.length * 2)
    for (let i = 0; i < mono.length; i++) stereo[i * 2] = mono[i] // 右声道全 0
    const levels = computeWaveformEnvelope(wav(stereo, { channels: 2 }))!
    expect(levels).toHaveLength(250)
    expect(levels.every((l) => l > 0.6)).toBe(true)
  })

  it('不到一个窗口的录音也给一个点', () => {
    expect(computeWaveformEnvelope(wav(new Int16Array(10)))).toHaveLength(1)
  })

  it('点数有上限：超长录音放大窗口，不会无限多', () => {
    // 采样率写成 100 Hz，每个样本就是一个窗口，7 万个样本 = 7 万个点 > 上限
    const levels = computeWaveformEnvelope(wav(new Int16Array(70000), { sampleRate: 100 }))!
    expect(levels).toHaveLength(WAVEFORM_MAX_POINTS)
  })

  it('认不出的输入返回 null，不抛', () => {
    expect(computeWaveformEnvelope(new Uint8Array(0))).toBeNull()
    expect(computeWaveformEnvelope(new TextEncoder().encode('not a wav file at all'))).toBeNull()
    expect(computeWaveformEnvelope(wav(new Int16Array(0)))).toBeNull()
    // 8-bit PCM 我们从来不写，不认
    expect(computeWaveformEnvelope(wav(new Int16Array(100), { bits: 8 }))).toBeNull()
  })

  it('五分钟录音算得够快，能在点播放时同步算', () => {
    const bytes = wav(tone(300, 0.3))
    const t0 = performance.now()
    const levels = computeWaveformEnvelope(bytes)!
    const ms = performance.now() - t0
    expect(levels).toHaveLength(WAVEFORM_MAX_POINTS)
    expect(ms).toBeLessThan(500)
  })
})

describe('binWaveform', () => {
  it('每列取它那一段的最大值，短促的一声不会被旁边的停顿平均掉', () => {
    const levels = new Array(100).fill(0)
    levels[37] = 0.9
    const cols = binWaveform(levels, 10)
    expect(cols).toHaveLength(10)
    expect(cols[3]).toBe(0.9)
    expect(cols.filter((b) => b > 0)).toHaveLength(1)
  })

  it('点比列少时按就近取值，照样排满', () => {
    expect(binWaveform([0.1, 0.9], 4)).toEqual([0.1, 0.1, 0.9, 0.9])
  })

  it('没有列或没有点时返回空', () => {
    expect(binWaveform([0.5], 0)).toEqual([])
    expect(binWaveform([], 10)).toEqual([])
  })
})

describe('peakToLevel', () => {
  it('开平方：0 是 0，满幅是 1，-50 dBFS 的底噪只有约 5%', () => {
    expect(peakToLevel(0)).toBe(0)
    expect(peakToLevel(1)).toBe(1)
    expect(peakToLevel(0.25)).toBeCloseTo(0.5)
    expect(peakToLevel(0.003)).toBeLessThan(0.06)
  })
})
