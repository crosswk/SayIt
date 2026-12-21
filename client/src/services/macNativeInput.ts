// Only the system default, built-in microphone is eligible. The native side checks
// this again immediately before opening. No device is kept warm between recordings.
import { Channel, invoke } from '@tauri-apps/api/core'
import type { ActiveMicrophoneInfo } from './audio'
import { addRuntimeEvent } from './debugLog'
import { MacMicReadiness } from './recorder/MacMicReadiness'

const START_LIMIT_MS = 900
const CLOSE_LIMIT_MS = 1500

export function openNativeInput(
  label: string,
  onData: (data: ArrayBuffer) => void,
  onVolume: ((volume: number) => void) | undefined,
  onFrame: ((pcm: Int16Array) => void) | undefined,
  onLost: () => void,
  observe: (pcm: Int16Array) => void,
) {
  const frames = new Channel<ArrayBuffer>()
  const id = frames.id
  const started = performance.now()
  const probe = new MacMicReadiness()
  const initial: ArrayBuffer[] = []
  let live = false
  let closing = false
  let finished = false
  let unloading = false
  let interrupted = false
  let firstMs: number | undefined
  let resolveOpen!: (mic: ActiveMicrophoneInfo | null) => void
  let rejectOpen!: (e: Error) => void
  const opened = new Promise<ActiveMicrophoneInfo | null>((resolve, reject) => {
    resolveOpen = resolve
    rejectOpen = reject
  })
  let resolveClosed!: () => void
  const closed = new Promise<void>((resolve) => { resolveClosed = resolve })
  let closeTimer: ReturnType<typeof setTimeout> | undefined
  const startup = setTimeout(() => void stop(), START_LIMIT_MS)
  const pulse = setInterval(() => {
    void invoke('pulse_native_input', { id }).catch(() => {
      if (closing || finished) return
      interrupted = true
      void stop()
    })
  }, 1000)
  function unload() {
    unloading = true
    void stop()
  }
  window.addEventListener('pagehide', unload)

  function finish(unconfirmed = false) {
    if (finished) return
    finished = true
    clearTimeout(startup)
    clearTimeout(closeTimer)
    clearInterval(pulse)
    window.removeEventListener('pagehide', unload)
    initial.length = 0
    resolveClosed()
    if (!live) {
      // Do not open a second input until the first one has released the device.
      if (unloading) rejectOpen(new DOMException('Capture cancelled', 'AbortError'))
      else if (unconfirmed) rejectOpen(new Error('Native microphone did not acknowledge stop'))
      else resolveOpen(null)
      return
    }
    if (!closing || interrupted) onLost()
  }

  function stop() {
    if (!finished && !closing) {
      closing = true
      clearTimeout(startup)
      clearInterval(pulse)
      closeTimer = setTimeout(() => finish(true), CLOSE_LIMIT_MS)
      void invoke('stop_native_input', { id }).catch(() => {
        addRuntimeEvent('warn', 'audio', 'Native input stop failed; waiting for release')
      })
    }
    return closed
  }

  function deliver(data: ArrayBuffer) {
    const frame = new Int16Array(data)
    if (onVolume) onVolume(Math.sqrt(frame.reduce((sum, x) => sum + x * x, 0) / frame.length) / 32768)
    onFrame?.(frame)
    onData(data)
  }

  frames.onmessage = (data) => {
    if (finished) return
    // The native worker sends a zero-length packet after releasing the queue.
    // The Channel delivers it in order, after any final packets from Stop.
    if (data.byteLength === 0) return finish()
    if (data.byteLength % 2 !== 0) return finish(true)
    const frame = new Int16Array(data)
    observe(frame)
    if (live) return deliver(data)
    if (closing) return
    const now = performance.now()
    firstMs ??= Math.round(now - started)
    initial.push(data)
    probe.push(frame, now)
    if (!probe.ready(now)) return
    clearTimeout(startup)
    live = true
    addRuntimeEvent('info', 'audio', 'Microphone capture started', {
      source: 'AudioQueue', sampleRate: 16000, firstMs,
      readyMs: Math.round(now - started), maxGapMs: probe.maxGapMs,
    })
    // Commit the whole prefix once. A failed probe must never contaminate fallback audio.
    for (const buffer of initial) deliver(buffer)
    initial.length = 0
    resolveOpen({ label, deviceId: '', groupId: '', devices: [] })
  }
  // A rejected command can mean another session still owns the device.
  // Only an ordered close from the worker authorizes a WebKit retry.
  void invoke('start_native_input', { frames }).catch(() => finish(true))
  return { opened, closed, stop }
}
