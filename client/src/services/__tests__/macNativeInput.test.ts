import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startCapture, stopCapture } from '../audio'

const native = vi.hoisted(() => {
  let nextId = 0
  class Channel {
    readonly id = ++nextId
    constructor(public onmessage: (buffer: ArrayBuffer) => void = () => {}) {}
  }
  const streams = new Map<number, Channel>()
  const open = vi.fn(async (_frames: Channel) => {})
  const stop = vi.fn(async (id: number) => {
    streams.get(id)?.onmessage(new ArrayBuffer(0))
  })
  const invoke = vi.fn(async (command: string, args: { frames: Channel; id: number }) => {
    if (command === 'start_native_input') {
      streams.set(args.frames.id, args.frames)
      await open(args.frames)
    } else if (command === 'stop_native_input') {
      await stop(args.id)
    }
  })
  return { Channel, streams, open, stop, invoke }
})
vi.mock('@tauri-apps/api/core', () => ({ Channel: native.Channel, invoke: native.invoke }))
vi.mock('@/lib/platform', () => ({ IS_MAC: true }))
vi.mock('../debugLog', () => ({ addRuntimeEvent: vi.fn() }))

const label = 'MacBook Pro Microphone'
const webMic = { deviceId: 'webkit', label: 'WebKit input', groupId: '', devices: [] }
const track = {
  label: webMic.label,
  getSettings: () => ({ deviceId: webMic.deviceId }),
  stop: vi.fn(),
}
const webStream = { getAudioTracks: () => [track], getTracks: () => [track] }
const getUserMedia = vi.fn(async (_constraints: MediaStreamConstraints) => webStream)
const spn = { onaudioprocess: null as ((event: unknown) => void) | null, connect: vi.fn(), disconnect: vi.fn() }

// No AudioWorklet: use the same 16 kHz ScriptProcessor fallback as captureStartup.test.ts.
class FakeAudioContext {
  sampleRate = 16000
  state = 'running'
  destination = {}
  createMediaStreamSource() { return { connect: vi.fn(), disconnect: vi.fn() } }
  createScriptProcessor() { return spn }
  async close() { this.state = 'closed' }
}

// 256 samples @ 16 kHz = 16 ms. Even ±1 should pass after five contiguous live frames.
function packet(amplitude: number): ArrayBuffer {
  const frame = new Int16Array(256)
  for (let i = 0; i < frame.length; i++) frame[i] = i % 2 ? -amplitude : amplitude
  return frame.buffer
}

function capture() {
  const data: number[] = []
  const frames: number[] = []
  const lost = vi.fn()
  const controller = new AbortController()
  // startCapture first awaits teardown, so resolve this session's channel lazily.
  const index = native.open.mock.calls.length
  const opening = startCapture(undefined, (buffer) => data.push(...new Int16Array(buffer)),
    undefined, (frame) => frames.push(...frame), true, { label, signal: controller.signal, onLost: lost })
  const channel = () => native.open.mock.calls[index][0]
  const send = (...values: number[]) => {
    for (const value of values) channel().onmessage(packet(value))
  }
  return { data, frames, lost, controller, opening, channel, send }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', Object.assign(new EventTarget(), { AudioContext: FakeAudioContext }))
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia, enumerateDevices: vi.fn(async () => []) } })
  vi.stubGlobal('document', { hidden: false, visibilityState: 'visible', hasFocus: () => true })
  vi.clearAllMocks()
  spn.onaudioprocess = null
})

afterEach(async () => {
  await stopCapture()
  native.streams.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('macOS native microphone routing', () => {
  it('requires 80 ms of live input and preserves pre-roll, live audio and the stop tail exactly once', async () => {
    const session = capture()
    const ready = vi.fn()
    void session.opening.then(ready)
    await vi.advanceTimersByTimeAsync(0)
    session.send(0, 0, 1, 1, 1, 1)
    await vi.advanceTimersByTimeAsync(0)
    expect(ready).not.toHaveBeenCalled()
    session.send(1)
    expect(await session.opening).toMatchObject({ label })
    session.send(2700)

    native.stop.mockImplementationOnce(async (id) => {
      const channel = native.streams.get(id)!
      channel.onmessage(packet(73))
      channel.onmessage(new ArrayBuffer(0))
    })
    await stopCapture()
    expect(native.stop).toHaveBeenCalledWith(session.channel().id)
    expect(native.stop).toHaveBeenCalledOnce()
    expect(session.data).toEqual([0, 0, 1, 1, 1, 1, 1, 2700, 73]
      .flatMap((amplitude) => [...new Int16Array(packet(amplitude))]))
    expect(session.frames).toEqual(session.data)
    expect(session.lost).not.toHaveBeenCalled()
    expect(getUserMedia).not.toHaveBeenCalled()
  })

  it('does not fall back on rejected native start (e.g. a busy input)', async () => {
    native.open.mockRejectedValueOnce(new Error('Native input busy'))
    const session = capture()
    await expect(session.opening).rejects.toThrow()
    session.send(100)
    session.channel().onmessage(new ArrayBuffer(0))
    await vi.advanceTimersByTimeAsync(1200)
    expect(native.open).toHaveBeenCalledOnce()
    expect(getUserMedia).not.toHaveBeenCalled()
    expect(session.data).toEqual([])
    expect(session.lost).not.toHaveBeenCalled()
  })

  it('does not treat malformed PCM as a native close acknowledgement', async () => {
    const session = capture()
    await vi.advanceTimersByTimeAsync(0)
    session.channel().onmessage(new ArrayBuffer(3))
    await expect(session.opening).rejects.toThrow()
    expect(getUserMedia).not.toHaveBeenCalled()
    expect(session.data).toEqual([])
  })

  it('falls back once on a confirmed early close and delivers only the WebKit frames', async () => {
    const session = capture()
    await vi.advanceTimersByTimeAsync(0)
    session.send(1, 1, 1)
    expect(getUserMedia).not.toHaveBeenCalled()
    session.channel().onmessage(new ArrayBuffer(0))
    expect(await session.opening).toEqual(webMic)
    session.send(500)
    session.channel().onmessage(new ArrayBuffer(0))
    spn.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array([0.5, -0.5]) } })
    expect(session.data).toEqual([16383, -16384])
    expect(session.frames).toEqual(session.data)
    expect(session.lost).not.toHaveBeenCalled()
    expect(getUserMedia).toHaveBeenCalledOnce()
    await stopCapture()
    expect(track.stop).toHaveBeenCalledOnce()
  })

  it('closes a silent native queue after 900 ms before starting WebKit and discards its probe audio', async () => {
    let finishStop!: () => void
    native.stop.mockImplementationOnce((id) => new Promise<void>((resolve) => {
      finishStop = () => {
        native.streams.get(id)!.onmessage(new ArrayBuffer(0))
        resolve()
      }
    }))
    const session = capture()
    await vi.advanceTimersByTimeAsync(0)
    session.send(0, 0, 0, 0, 0, 0)
    await vi.advanceTimersByTimeAsync(899)
    expect(native.stop).not.toHaveBeenCalled()
    expect(getUserMedia).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(native.stop).toHaveBeenCalledWith(session.channel().id)
    expect(getUserMedia).not.toHaveBeenCalled()
    finishStop()
    expect(await session.opening).toEqual(webMic)
    session.send(3000)
    await vi.advanceTimersByTimeAsync(1000)
    expect(getUserMedia).toHaveBeenCalledOnce()
    expect(native.stop).toHaveBeenCalledOnce()
    expect(session.data).toEqual([])
    expect(session.frames).toEqual([])
    expect(session.lost).not.toHaveBeenCalled()
  })

  it.each(['abort', 'stop'])('cancels an in-flight open via %s and isolates the next capture from stale events', async (action) => {
    let complete!: () => void
    native.open.mockImplementationOnce(() => new Promise<void>((resolve) => { complete = resolve }))
    const first = capture()
    const cancelled = first.opening.catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(0)
    const stopping = action === 'stop' ? stopCapture() : first.controller.abort()
    complete()
    await stopping
    expect(await cancelled).toMatchObject({ name: 'AbortError' })
    expect(native.stop).toHaveBeenCalledWith(first.channel().id)
    await stopCapture()

    const next = capture()
    await vi.advanceTimersByTimeAsync(0)
    first.send(999, 999, 999, 999, 999)
    first.channel().onmessage(new ArrayBuffer(0))
    next.send(1, 1, 1, 1, 1)
    await next.opening
    await stopCapture()
    await vi.advanceTimersByTimeAsync(1200)
    expect(first.data).toEqual([])
    expect(next.data).toHaveLength(5 * 256)
    expect(next.data).not.toContain(999)
    expect(first.lost).not.toHaveBeenCalled()
    expect(next.lost).not.toHaveBeenCalled()
    expect(getUserMedia).not.toHaveBeenCalled()
  })

  it('does not open a native or WebKit input if already cancelled', async () => {
    const session = capture()
    session.controller.abort()
    await expect(session.opening).rejects.toMatchObject({ name: 'AbortError' })
    expect(native.open).not.toHaveBeenCalled()
    expect(getUserMedia).not.toHaveBeenCalled()
  })

  it('discards a WebKit stream returned after aborting fallback', async () => {
    let resolveStream!: (stream: typeof webStream) => void
    getUserMedia.mockImplementationOnce(() => new Promise<typeof webStream>((resolve) => { resolveStream = resolve }))
    const session = capture()
    await vi.advanceTimersByTimeAsync(0)
    session.channel().onmessage(new ArrayBuffer(0))
    await vi.advanceTimersByTimeAsync(0)
    expect(getUserMedia).toHaveBeenCalledOnce()
    session.controller.abort()
    resolveStream(webStream)
    await expect(session.opening).rejects.toMatchObject({ name: 'AbortError' })
    expect(track.stop).toHaveBeenCalledOnce()
    expect(session.data).toEqual([])
  })

  it('closes a running WebKit fallback on release while the provider is connecting', async () => {
    const session = capture()
    await vi.advanceTimersByTimeAsync(0)
    session.channel().onmessage(new ArrayBuffer(0))
    expect(await session.opening).toEqual(webMic)
    session.controller.abort()
    expect(track.stop).toHaveBeenCalledOnce()
  })

  it('does not re-open a microphone on navigation or after an unconfirmed release', async () => {
    const first = capture()
    const cancelled = first.opening.catch((err: unknown) => err)
    await vi.advanceTimersByTimeAsync(0)
    window.dispatchEvent(new Event('pagehide'))
    expect(await cancelled).toMatchObject({ name: 'AbortError' })
    await stopCapture()
    native.stop.mockImplementationOnce(async () => {})
    const second = capture()
    const error = second.opening.catch((err: unknown) => err)
    await vi.advanceTimersByTimeAsync(2500)
    expect(await error).toBeInstanceOf(Error)
    expect(getUserMedia).not.toHaveBeenCalled()
  })

  it('reports an unexpected disconnect once without switching microphones mid-recording', async () => {
    const session = capture()
    await vi.advanceTimersByTimeAsync(0)
    session.send(1, 1, 1, 1, 1)
    await session.opening
    session.channel().onmessage(new ArrayBuffer(0))
    session.channel().onmessage(new ArrayBuffer(0))
    session.send(500)
    await vi.advanceTimersByTimeAsync(5500)
    expect(session.lost).toHaveBeenCalledOnce()
    expect(session.data).toHaveLength(5 * 256)
    expect(getUserMedia).not.toHaveBeenCalled()
  })

  it('keeps explicit device selection and calls without a built-in microphone hint on WebKit', async () => {
    const data = vi.fn()
    const hint = { label, signal: new AbortController().signal, onLost: vi.fn() }
    expect(await startCapture('external', data, undefined, undefined, true, hint)).toEqual(webMic)
    expect(getUserMedia).toHaveBeenCalledWith({ audio: { deviceId: { exact: 'external' } } })
    await stopCapture()
    expect(await startCapture(undefined, data)).toEqual(webMic)
    expect(native.open).not.toHaveBeenCalled()
    expect(getUserMedia).toHaveBeenCalledTimes(2)
  })
})
