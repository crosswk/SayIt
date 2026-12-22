import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const platform = vi.hoisted(() => ({ isMac: false }))
vi.mock('@/lib/platform', () => ({ get IS_MAC() { return platform.isMac } }))
vi.mock('../debugLog', () => ({ addRuntimeEvent: vi.fn() }))

interface FakeChannel { onmessage: (message: unknown) => void }
const tauri = vi.hoisted(() => ({
  invoke: vi.fn(async (_cmd: string, _args?: Record<string, unknown>): Promise<unknown> => null),
  channels: [] as FakeChannel[],
}))
vi.mock('@tauri-apps/api/core', () => ({
  invoke: tauri.invoke,
  Channel: class { onmessage: (message: unknown) => void = () => { } },
}))
vi.mock('../store', () => ({ getSetting: vi.fn(async (_key: string, fallback: unknown) => fallback), setSetting: vi.fn() }))

import { addRuntimeEvent } from '../debugLog'
import { startCapture, stopCapture } from '../audio'

afterEach(async () => {
  await stopCapture()
  tauri.invoke.mockReset()
  tauri.invoke.mockImplementation(async () => null)
  tauri.channels.length = 0
  vi.unstubAllGlobals()
  platform.isMac = false
})

describe('采集约束按平台区分（issue #115）', () => {
  async function requestedConstraints(deviceId: string | undefined, noiseSuppression: boolean) {
    const getUserMedia = vi.fn().mockRejectedValue(new Error('no device'))
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
    await expect(startCapture(deviceId, vi.fn(), undefined, undefined, noiseSuppression)).rejects.toThrow('no device')
    return getUserMedia.mock.calls[0][0]
  }

  it('Windows 保持原样：关回声消除、关自动增益、单声道', async () => {
    expect(await requestedConstraints('mic', true)).toEqual({
      audio: {
        channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: false,
        deviceId: { exact: 'mic' },
      },
    })
  })

  it('macOS 不走 getUserMedia（录音改用原生采集）', async () => {
    platform.isMac = true
    const getUserMedia = vi.fn()
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
    tauri.invoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'native_capture_start') throw 'NotFoundError: microphone X is not available'
      return null
    })
    await expect(startCapture('X', vi.fn())).rejects.toMatchObject({ name: 'NotFoundError' })
    expect(getUserMedia).not.toHaveBeenCalled()
  })
})

describe('macOS 原生采集（issue #106）', () => {
  beforeEach(() => {
    platform.isMac = true
    vi.mocked(addRuntimeEvent).mockClear()
  })

  function pcmBuffer(values: number[]) {
    return new Int16Array(values).buffer
  }

  it('开流返回之前就到的音频不丢；关流时等最后一块送到再返回', async () => {
    const devices = [{ uid: 'BuiltIn', name: 'MacBook Pro麦克风', isDefault: true, isVirtual: false }]
    tauri.invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'native_capture_list_devices') return devices
      if (cmd === 'native_capture_start') {
        const channel = args!.onEvent as FakeChannel
        tauri.channels.push(channel)
        // Rust 侧流一开就推数据，比命令返回还早
        channel.onmessage(pcmBuffer([100, -100]))
        return { sessionId: 7, uid: 'BuiltIn', name: 'MacBook Pro麦克风', isDefault: true, deviceSampleRate: 48000, deviceChannels: 1, openMs: 12 }
      }
      if (cmd === 'native_capture_stop') {
        expect(args).toEqual({ sessionId: 7 })
        const channel = tauri.channels[0]
        channel.onmessage(pcmBuffer([5, 6, 7]))
        // end 晚一点到：stopCapture 必须等它
        setTimeout(() => channel.onmessage({ type: 'end' }), 20)
        return { callbacks: 3, droppedCallbacks: 0, inputFrames: 1440, outputSamples: 5, firstCallbackMs: 4, errors: [] }
      }
      return null
    })

    const received: number[] = []
    const info = await startCapture(undefined, (buffer) => received.push(...new Int16Array(buffer)))
    expect(info).toMatchObject({ deviceId: 'BuiltIn', label: 'MacBook Pro麦克风' })
    expect(info.devices).toEqual([{ deviceId: 'BuiltIn', groupId: 'BuiltIn', label: 'MacBook Pro麦克风' }])
    expect(received).toEqual([100, -100])

    await stopCapture()
    expect(received).toEqual([100, -100, 5, 6, 7])
    const summary = vi.mocked(addRuntimeEvent).mock.calls.find((c) => c[2] === 'Capture stop summary')?.[3] as Record<string, unknown>
    expect(summary).toMatchObject({ source: 'native', receivedPcm: true, native: { callbacks: 3 } })
  })
})

describe('macOS 原生采集中途断开', () => {
  const info = (sessionId: number, rate: number) => ({
    sessionId, uid: 'AirPods', name: 'AirPods', isDefault: true, deviceSampleRate: rate, deviceChannels: 1, openMs: 5,
  })
  let calls: string[]
  let failSecondOpen: boolean
  const pcm = (...values: number[]) => new Int16Array(values).buffer

  beforeEach(() => {
    platform.isMac = true
    calls = []
    failSecondOpen = false
    tauri.invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'native_capture_list_devices') return []
      if (cmd === 'native_capture_start') {
        calls.push('start')
        if (failSecondOpen && tauri.channels.length === 1) throw 'NotFoundError: gone'
        tauri.channels.push(args!.onEvent as FakeChannel)
        return info(tauri.channels.length, tauri.channels.length === 1 ? 48000 : 16000)
      }
      if (cmd === 'native_capture_stop') {
        const id = args!.sessionId as number
        calls.push(`stop ${id}`)
        tauri.channels[id - 1].onmessage({ type: 'end' })
        return { callbacks: 1, droppedCallbacks: 0, inputFrames: 1, outputSamples: 1, firstCallbackMs: 1, errors: [] }
      }
      if (cmd === 'native_capture_ack') calls.push(`ack ${args!.sessionId as number}`)
      return null
    })
  })

  async function start() {
    const received: number[] = []
    const onLost = vi.fn()
    await startCapture(undefined, (buffer) => received.push(...new Int16Array(buffer)), undefined, undefined, true, onLost)
    return { received, onLost }
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

  it('设备没了：通知录音流程一次，不重开', async () => {
    const { onLost } = await start()
    tauri.channels[0].onmessage({ type: 'lost', reason: 'disconnected' })
    tauri.channels[0].onmessage({ type: 'lost', reason: 'stalled' })
    await settle()
    expect(onLost).toHaveBeenCalledTimes(1)
    expect(onLost).toHaveBeenCalledWith('disconnected')
    expect(calls.filter((c) => c === 'start')).toHaveLength(1)
  })

  it('只是换了采样率：关掉旧的重开一次，接着录，不打断录音', async () => {
    const { received, onLost } = await start()
    tauri.channels[0].onmessage(pcm(1, 2))
    tauri.channels[0].onmessage({ type: 'lost', reason: 'invalidated' })
    await settle()
    tauri.channels[1].onmessage(pcm(3, 4))
    expect(calls.filter((c) => !c.startsWith('ack'))).toEqual(['start', 'stop 1', 'start'])
    expect(received).toEqual([1, 2, 3, 4])
    expect(onLost).not.toHaveBeenCalled()
    await stopCapture()
    expect(calls).toContain('stop 2')
  })

  it('重开之后又断、或者重开失败：不再重试，通知录音流程', async () => {
    const first = await start()
    tauri.channels[0].onmessage({ type: 'lost', reason: 'invalidated' })
    await settle()
    tauri.channels[1].onmessage({ type: 'lost', reason: 'invalidated' })
    await settle()
    expect(first.onLost).toHaveBeenCalledTimes(1)
    await stopCapture()

    tauri.channels.length = 0
    failSecondOpen = true
    const second = await start()
    tauri.channels[0].onmessage({ type: 'lost', reason: 'invalidated' })
    await settle()
    expect(second.onLost).toHaveBeenCalledTimes(1)
  })

  it('主动停止之后才到的断开消息不算数', async () => {
    const { onLost } = await start()
    await stopCapture()
    tauri.channels[0].onmessage({ type: 'lost', reason: 'disconnected' })
    await settle()
    expect(onLost).not.toHaveBeenCalled()
  })

  it('收到音频会给 Rust 回信，但一秒内只回一次', async () => {
    await start()
    for (let i = 0; i < 20; i++) tauri.channels[0].onmessage(pcm(1))
    expect(calls.filter((c) => c === 'ack 1')).toHaveLength(1)
  })
})

describe('开头几秒的电平随 Capture stop summary 落盘', () => {
  let spn: { onaudioprocess: ((e: unknown) => void) | null; connect: () => void; disconnect: () => void }

  beforeEach(() => {
    vi.mocked(addRuntimeEvent).mockClear()
    spn = { onaudioprocess: null, connect: () => { }, disconnect: () => { } }
    // 没有 audioWorklet → 走 ScriptProcessor；16 kHz 上下文 → 不重采样，一次回调正好一个 500ms 窗口
    class FakeAudioContext {
      sampleRate = 16000
      state = 'running'
      destination = {}
      createMediaStreamSource() { return { connect: () => { }, disconnect: () => { } } }
      createScriptProcessor() { return spn }
      async close() { this.state = 'closed' }
    }
    vi.stubGlobal('window', { AudioContext: FakeAudioContext })
    const track = { label: 'Mic', getSettings: () => ({}), stop: () => { } }
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn(async () => ({ getAudioTracks: () => [track], getTracks: () => [track] })),
        enumerateDevices: vi.fn(async () => []),
      },
    })
  })

  function feed(amplitude: number) {
    const input = new Float32Array(8000)
    for (let i = 0; i < input.length; i++) input[i] = i % 2 === 0 ? amplitude : -amplitude
    spn.onaudioprocess?.({ inputBuffer: { getChannelData: () => input } })
  }

  it('先全 0、后有声音：记成 -120 与真实 dBFS，并记下第一帧和第一次有声的时刻', async () => {
    await startCapture(undefined, vi.fn())
    feed(0)
    feed(0)
    feed(0.1)
    feed(0.1)
    await stopCapture()

    const summary = vi.mocked(addRuntimeEvent).mock.calls.find((c) => c[2] === 'Capture stop summary')?.[3] as {
      startupLevelsDb: number[]
      startupTiming: { gumMs: number; graphReadyMs: number; firstPcmMs: number; firstSignalMs: number }
    }
    expect(summary.startupLevelsDb).toEqual([-120, -120, -20, -20])
    const t = summary.startupTiming
    for (const v of [t.gumMs, t.graphReadyMs, t.firstPcmMs, t.firstSignalMs]) expect(typeof v).toBe('number')
    expect(t.firstSignalMs).toBeGreaterThanOrEqual(t.firstPcmMs)
  })
})
