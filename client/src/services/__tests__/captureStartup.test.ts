import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const platform = vi.hoisted(() => ({ isMac: false }))
vi.mock('@/lib/platform', () => ({ get IS_MAC() { return platform.isMac } }))
vi.mock('../debugLog', () => ({ addRuntimeEvent: vi.fn() }))

import { addRuntimeEvent } from '../debugLog'
import { startCapture, stopCapture } from '../audio'

afterEach(async () => {
  await stopCapture()
  vi.useRealTimers()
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

  it('macOS 跟随系统默认、开降噪：与测麦页一样不加任何约束', async () => {
    platform.isMac = true
    expect(await requestedConstraints(undefined, true)).toEqual({ audio: {} })
  })

  it('macOS 仍然尊重指定设备与关降噪', async () => {
    platform.isMac = true
    expect(await requestedConstraints('mic', false)).toEqual({
      audio: { deviceId: { exact: 'mic' }, noiseSuppression: false },
    })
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

  it('全零首包、断流和低电平分别计时，下一次开麦重新统计', async () => {
    vi.useFakeTimers()
    await startCapture(undefined, vi.fn())
    feed(0)
    await vi.advanceTimersByTimeAsync(1663)
    feed(0.001)
    await vi.advanceTimersByTimeAsync(500)
    feed(0.1)
    await stopCapture()
    await startCapture(undefined, vi.fn())
    feed(0)
    await stopCapture()

    const summaries = vi.mocked(addRuntimeEvent).mock.calls
      .filter(c => c[2] === 'Capture stop summary').map(c => c[3])
    expect(summaries[0]).toMatchObject({ startupTiming: {
      firstPcmMs: 0, firstNonZeroPcmMs: 1663, firstSignalMs: 2163, maxStartupPcmGapMs: 1663,
    } })
    expect(summaries[1]).toMatchObject({ startupTiming: {
      firstPcmMs: 0, firstNonZeroPcmMs: null, firstSignalMs: null, maxStartupPcmGapMs: null,
    } })
  })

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
