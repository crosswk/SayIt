/**
 * 从 WAV 字节算出播放条上画的音量波形。
 *
 * 分两步：`computeWaveformEnvelope` 每 2ms 取一个峰值（只算一次），
 * `binWaveform` 再按实际画得下的像素列聚合（宽度变了只重做这一步）。
 *
 * ── 刻度 ──
 * 每个点取这一小段里最大的样本绝对值（峰值），再开平方。不做归一化：一段只有底噪的
 * 录音就该画成一条几乎平的线，这正是用户要看的「到底有没有录到声音」。
 * 开平方是在两种失败之间取的：
 *  · 纯线性：说话声音正常但偏小时，整条几乎是平的，像没录到；
 *  · dBFS（第一版）：-60~-6 dB 线性映射，把正常说话全压进上半截，响一点轻一点的字
 *    一样高，用户看到的是「坨成一块、糊在一起」。
 * 开平方后底噪（约 -50 dBFS）只有约 5% 高，正常说话的起伏看得出来。
 *
 * 不用 AudioContext.decodeAudioData：我们的录音都是 Rust 写的 16-bit PCM WAV，
 * 直接读样本更快，也不用为画一张图开一个音频上下文（OverlayService 里有一个常驻的
 * AudioContext 会持续占 CPU 的教训）。认不出的格式返回 null，播放条退回原来的细线。
 */

/** 每个点覆盖的时长。2ms 下短录音铺满一条时，一列像素对应几毫秒，看得到真实的起伏 */
export const WAVEFORM_WINDOW_MS = 2
/** 点数上限：长录音把窗口放大（五分钟约 5ms 一个点），比一条条宽度能画下的列多得多 */
export const WAVEFORM_MAX_POINTS = 60000

function tag(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3),
  )
}

/** 峰值（样本已归一到 0~1）→ 0~1 的高度 */
export function peakToLevel(peak: number): number {
  if (!(peak > 0)) return 0
  return Math.min(1, Math.sqrt(peak))
}

export function computeWaveformEnvelope(bytes: Uint8Array): number[] | null {
  if (bytes.byteLength < 12) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (tag(view, 0) !== 'RIFF' || tag(view, 8) !== 'WAVE') return null

  let format = 0
  let channels = 0
  let sampleRate = 0
  let bits = 0
  let dataStart = -1
  let dataLen = 0
  let pos = 12
  while (pos + 8 <= bytes.byteLength) {
    const id = tag(view, pos)
    const size = view.getUint32(pos + 4, true)
    const body = pos + 8
    if (id === 'fmt ' && size >= 16 && body + 16 <= bytes.byteLength) {
      format = view.getUint16(body, true)
      channels = view.getUint16(body + 2, true)
      sampleRate = view.getUint32(body + 4, true)
      bits = view.getUint16(body + 14, true)
      // WAVE_FORMAT_EXTENSIBLE：真实格式在子格式 GUID 的前两个字节
      if (format === 0xfffe && size >= 26 && body + 26 <= bytes.byteLength) format = view.getUint16(body + 24, true)
    } else if (id === 'data') {
      dataStart = body
      // 流式写出的 WAV 可能把 size 写成 0xFFFFFFFF，以实际字节为准
      dataLen = Math.min(size, bytes.byteLength - body)
      break
    }
    pos = body + size + (size & 1)
  }

  const pcm16 = format === 1 && bits === 16
  const float32 = format === 3 && bits === 32
  if (dataStart < 0 || channels < 1 || sampleRate < 1 || !(pcm16 || float32)) return null

  const bytesPerSample = bits / 8
  const frameBytes = bytesPerSample * channels
  const frames = Math.floor(dataLen / frameBytes)
  if (frames === 0) return null

  const perWindow = Math.max(1, Math.round((sampleRate * WAVEFORM_WINDOW_MS) / 1000))
  const n = Math.min(WAVEFORM_MAX_POINTS, Math.ceil(frames / perWindow))
  const levels = new Array<number>(n)
  for (let b = 0; b < n; b++) {
    const from = Math.floor((b * frames) / n)
    const to = Math.floor(((b + 1) * frames) / n)
    let peak = 0
    for (let f = from; f < to; f++) {
      const base = dataStart + f * frameBytes
      for (let c = 0; c < channels; c++) {
        const at = base + c * bytesPerSample
        const s = pcm16 ? view.getInt16(at, true) / 32768 : view.getFloat32(at, true)
        const a = s < 0 ? -s : s
        if (a > peak) peak = a
      }
    }
    levels[b] = peakToLevel(peak)
  }
  return levels
}

/**
 * 把细粒度的点合并成 `cols` 列：每列取它覆盖那段里的最大值，
 * 这样一个短促的字不会被旁边的停顿平均掉。点比列少（很短的录音）时按就近取值。
 */
export function binWaveform(levels: number[], cols: number): number[] {
  if (cols < 1 || levels.length === 0) return []
  const out = new Array<number>(cols)
  for (let i = 0; i < cols; i++) {
    const from = Math.floor((i * levels.length) / cols)
    const to = Math.max(from + 1, Math.floor(((i + 1) * levels.length) / cols))
    let peak = 0
    for (let j = from; j < to && j < levels.length; j++) if (levels[j] > peak) peak = levels[j]
    out[i] = peak
  }
  return out
}
