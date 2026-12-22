// macOS 原生录音的前端封装（Rust 侧见 src-tauri/src/commands/native_capture.rs）。
//
// 为什么 macOS 不再用 getUserMedia（issue #106）：WKWebView 只要判定页面不可见就把麦克风采集挂起，
// 主窗最小化到 Dock、⌘H 隐藏时按热键，悬浮窗弹出来了麦克风却迟迟不开。改成 Rust 直接从 CoreAudio
// 取数据后，采集和窗口状态无关；这里拿到的仍是 16 kHz 单声道 Int16 PCM，和网页采集的输出一样。
//
// 设备标识也换成了 CoreAudio 的设备 UID（重启、重插不变）。老版本设置里存的是 WebKit 的
// deviceId（按来源加盐的哈希），见 migrateSelectedMicToNative。
import { Channel, invoke } from '@tauri-apps/api/core'
import { IS_MAC } from '@/lib/platform'
import type { MicEndpoint } from './audio'
import { getSetting, setSetting } from './store'

export interface NativeInputDevice {
  uid: string
  name: string
  isDefault: boolean
  isVirtual: boolean
}

export interface NativeCaptureInfo {
  sessionId: number
  uid: string
  name: string
  isDefault: boolean
  deviceSampleRate: number
  deviceChannels: number
  openMs: number
}

export interface NativeCaptureStats {
  callbacks: number
  droppedCallbacks: number
  inputFrames: number
  outputSamples: number
  firstCallbackMs: number | null
  errors: string[]
}

/** macOS 上录音走原生采集。单独成函数，测试里好替换。 */
export function usesNativeCapture(): boolean {
  return IS_MAC
}

/**
 * Rust 报的错是字符串，开头带 getUserMedia 的错误名（NotFoundError / NotAllowedError）。
 * 转成带 name 的 Error，现有按错误名分支的代码（isMissingMicError、设置页的提示）不用改。
 */
export function toCaptureError(raw: unknown): Error {
  const text = raw instanceof Error ? raw.message : String(raw)
  const error = new Error(text)
  const match = /^(NotFoundError|NotAllowedError)\b/.exec(text)
  error.name = match ? match[1] : 'NativeCaptureError'
  return error
}

export async function listNativeInputs(): Promise<NativeInputDevice[]> {
  const list = await invoke<NativeInputDevice[]>('native_capture_list_devices')
  return Array.isArray(list) ? list : []
}

/** 原生设备 → 设置页、麦克风路由用的端点格式。groupId 也填 UID，matchRealEndpoint 靠它认出「系统默认」指向谁。 */
export function nativeEndpoints(list: NativeInputDevice[]): MicEndpoint[] {
  return list.map((device) => ({ deviceId: device.uid, groupId: device.uid, label: device.name }))
}

/**
 * 做成 enumerateDevices 那样的列表：第一项是「跟随系统默认」的伪设备（deviceId = default，
 * groupId 指向当前默认设备），后面是真实设备。设置页的下拉、「系统默认（某某）」的说明都按这个格式写的。
 */
export function nativeInputsAsMediaDevices(list: NativeInputDevice[]): MediaDeviceInfo[] {
  const toInfo = (deviceId: string, groupId: string, label: string) => ({
    deviceId,
    groupId,
    label,
    kind: 'audioinput' as MediaDeviceKind,
    toJSON() { return { deviceId, groupId, label, kind: 'audioinput' } },
  }) as MediaDeviceInfo
  const fallback = list.find((device) => device.isDefault)
  const pseudo = fallback ? [toInfo('default', fallback.uid, fallback.name)] : []
  return [...pseudo, ...list.map((device) => toInfo(device.uid, device.uid, device.name))]
}

/** 一路打开的麦克风。 */
export interface NativeCaptureHandle {
  info: NativeCaptureInfo
  /** 关掉这一路，等最后一块音频送到再返回。重复调用安全（第二次返回 null）。 */
  stop(): Promise<NativeCaptureStats | null>
}

/** 不会再有数据了：设备没了 / 设备换了采样率（设备还在，重开就行）/ 数据断了两秒。 */
export type NativeLostReason = 'disconnected' | 'invalidated' | 'stalled'

type ChannelMessage = ArrayBuffer | { type: string; message?: string; reason?: string }

/** 收到音频后多久给 Rust 回一次信。那边太久收不到就当页面没了、关掉麦克风（见 CaptureWatch）。 */
const ACK_INTERVAL_MS = 1000

/** stop 之后最多等多久让最后几块音频送到。Rust 侧在返回前就发完了，这里只是防消息乱序。 */
const END_WAIT_MS = 1500

/**
 * 打开一路麦克风。`deviceUid` 为空 = 系统默认。
 * `onPcm` 收到 16 kHz Int16 PCM（每块 30 ms），开流命令返回之前就可能开始收到；
 * `onStreamError` 是流运行中的错误，只用来记日志；`onLost` 才是「这一路没了」，最多调一次，主动关掉之后不调。
 */
export async function openNativeCapture(
  deviceUid: string | undefined,
  onPcm: (pcm: Int16Array) => void,
  onStreamError?: (message: string) => void,
  onLost?: (reason: NativeLostReason) => void,
): Promise<NativeCaptureHandle> {
  let closed = false
  let lost = false
  let sessionId = 0
  let lastAckAt = -Infinity
  // 跟着音频走，不用定时器：窗口最小化时网页定时器可能被放慢，正常的录音会被误关
  const acknowledge = () => {
    const now = performance.now()
    if (!sessionId || closed || now - lastAckAt < ACK_INTERVAL_MS) return
    lastAckAt = now
    void invoke('native_capture_ack', { sessionId }).catch(() => { })
  }
  let resolveEnded: () => void = () => { }
  const ended = new Promise<void>((resolve) => { resolveEnded = resolve })
  const channel = new Channel<ChannelMessage>()
  channel.onmessage = (message) => {
    if (message instanceof ArrayBuffer) {
      acknowledge()
      if (message.byteLength >= 2) onPcm(new Int16Array(message, 0, message.byteLength >> 1))
      return
    }
    if (message && typeof message === 'object') {
      if (message.type === 'end') resolveEnded()
      else if (message.type === 'error' && !closed) onStreamError?.(String(message.message ?? ''))
      else if (message.type === 'lost' && !closed && !lost) {
        lost = true
        onLost?.(message.reason as NativeLostReason)
      }
    }
  }
  let info: NativeCaptureInfo
  try {
    info = await invoke<NativeCaptureInfo>('native_capture_start', {
      deviceUid: deviceUid?.trim() || null,
      onEvent: channel,
    })
  } catch (error) {
    throw toCaptureError(error)
  }
  sessionId = info.sessionId
  let stopping: Promise<NativeCaptureStats | null> | null = null
  const stop = () => {
    if (!stopping) {
      stopping = (async () => {
        closed = true
        const stats = await invoke<NativeCaptureStats | null>('native_capture_stop', { sessionId: info.sessionId })
        // Rust 返回前已经把剩下的音频和 end 都发出去了；等 end 到达，保证调用方接着发 stop 时音频是全的
        if (stats) await Promise.race([ended, new Promise<void>((resolve) => setTimeout(resolve, END_WAIT_MS))])
        return stats
      })()
    }
    return stopping
  }
  return { info, stop }
}

/** 老 WebKit deviceId 的样子：64 位十六进制哈希。CoreAudio 的 UID 不是这个格式。 */
function looksLikeWebKitDeviceId(id: string): boolean {
  return /^[0-9a-f]{32,}$/i.test(id)
}

function nameKey(label: string): string {
  return label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '').replace(/\s+/g, ' ').trim().toLocaleLowerCase()
}

/**
 * 把设置里老版本存的 WebKit deviceId 换成 CoreAudio UID。只在 macOS 上做，做过一次就不再动。
 *
 * 换法：用 enumerateDevices 查这个 deviceId 当时叫什么名字，再在原生设备里找同名的那个（必须唯一）。
 * 查不到名字（没有持久麦克风权限时 label 是空的）或者那个设备现在不在，就先不动，下次再试；
 * 录音那一侧碰到认不出的 id 会按「选的麦克风不在」改用系统默认，不会录不了。
 * 名字查到了、原生设备里却对不上，说明以后也对不上了，改回「跟随系统默认」。
 *
 * 返回迁移后的值（没变就是原值）。
 */
export async function migrateSelectedMicToNative(): Promise<string> {
  const raw = String(await getSetting<string>('selectedMic', '').catch(() => '') || '').trim()
  if (!usesNativeCapture() || !raw || !looksLikeWebKitDeviceId(raw)) return raw
  let natives: NativeInputDevice[]
  try {
    natives = await listNativeInputs()
  } catch {
    return raw
  }
  if (natives.some((device) => device.uid === raw)) return raw
  let label = ''
  try {
    const web = await navigator.mediaDevices.enumerateDevices()
    label = web.find((device) => device.kind === 'audioinput' && device.deviceId === raw)?.label ?? ''
  } catch {
    return raw
  }
  if (!label.trim()) return raw
  const key = nameKey(label)
  const hits = natives.filter((device) => nameKey(device.name) === key)
  const next = hits.length === 1 ? hits[0].uid : ''
  await setSetting('selectedMic', next).catch(() => { })
  return next
}

/**
 * 设置页「测试麦克风」用：开一路原生采集，包成只有波形绘制和音量检测用得到的那几个 AnalyserNode 方法。
 * 测的是录音真正走的那条路（原生采集），而不是网页的 getUserMedia。
 */
export async function openNativeLevelMeter(deviceUid: string | undefined): Promise<{ analyser: AnalyserNode; close: () => void }> {
  const ring = new Float32Array(256)
  let pos = 0
  const handle = await openNativeCapture(deviceUid, (pcm) => {
    for (let i = 0; i < pcm.length; i++) {
      ring[pos] = pcm[i] / 32768
      pos = (pos + 1) % ring.length
    }
  })
  const analyser = {
    fftSize: ring.length,
    frequencyBinCount: ring.length / 2,
    getByteTimeDomainData(out: Uint8Array) {
      for (let i = 0; i < out.length; i++) {
        const v = 128 + ring[(pos + i) % ring.length] * 128
        out[i] = v < 0 ? 0 : v > 255 ? 255 : v
      }
    },
    getFloatTimeDomainData(out: Float32Array) {
      for (let i = 0; i < out.length; i++) out[i] = ring[(pos + i) % ring.length]
    },
  } as unknown as AnalyserNode
  return { analyser, close: () => { void handle.stop().catch(() => null) } }
}
