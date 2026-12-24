/**
 * RecorderOrchestrator 主路径的行为测试（模块 6.1：拆分之前先把现有行为钉住）。
 *
 * 不是读源码断言写法，而是真的把一次录音跑完：bridge 换成事件总线（可以发「按下 / 松开 / Esc」），
 * provider 换成可控的假对象，麦克风换成手动喂 PCM 帧的假采集。OverlayService、helpers、
 * 提示词路由这些用真的，这样拆分时它们被搬走也照样受这些测试约束。
 *
 * 断言的是用户能感知到的结果：状态回到哪、历史里记了什么、插没插字、弹的是卡片还是提示、
 * provider 收到了什么调用。拆分前后这些必须原样一致。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Handler = (payload?: unknown) => void

const h = vi.hoisted(() => {
  const handlers: Record<string, Handler[]> = {}
  const on = (name: string) => (cb: Handler) => {
    ; (handlers[name] ||= []).push(cb)
    return () => { }
  }
  const state = {
    handlers,
    pcm: null as null | ((frame: Int16Array) => void),
    data: null as null | ((buffer: ArrayBuffer) => void),
    probe: {
      editable: true,
      hwnd: '100',
      focusHwnd: '101',
      process: 'notepad.exe',
      probeId: 1,
      verdict: 'editable',
      detail: 'test',
    } as Record<string, unknown>,
    pasteResult: { ok: true, strategy: 'clipboard' } as Record<string, unknown>,
    settings: {} as Record<string, unknown>,
  }
  return { state, on }
})

vi.mock('../../bridge', () => {
  const fn = () => vi.fn(() => Promise.resolve(undefined))
  return {
    presentOverlay: fn(),
    showOverlay: fn(),
    hideOverlay: fn(),
    updateOverlay: fn(),
    setEscapeActionMode: fn(),
    setCardHotkeys: fn(),
    copyText: fn(),
    emit: fn(),
    listen: vi.fn(() => Promise.resolve(() => { })),
    muteSystemOutput: fn(),
    restoreSystemOutput: fn(),
    deleteAudioFile: fn(),
    getClientRuntimeInfo: vi.fn(() => Promise.resolve({ deviceId: 'test' })),
    getRecordingContext: vi.fn(() => Promise.resolve({
      appContext: { processName: 'notepad.exe', windowTitle: 'Untitled', reason: 'test' },
      probe: h.state.probe,
    })),
    getProbeResult: vi.fn(() => Promise.resolve(h.state.probe)),
    pasteText: vi.fn(() => Promise.resolve(h.state.pasteResult)),
    getOverlayHealth: fn(),
    onPTTDown: h.on('ptt-down'),
    onPTTUp: h.on('ptt-up'),
    onPTTToggle: h.on('ptt-toggle'),
    onToggleHandsFree: h.on('hands-free'),
    onHandsFreeUp: h.on('hands-free-up'),
    onHandsFreeInterrupted: h.on('hands-free-interrupted'),
    onToggleTranslate: h.on('translate'),
    onToggleAsk: h.on('ask'),
    onVoiceActionUp: h.on('voice-action-up'),
    onOverlayOpenLink: h.on('open-link'),
    onPTTTimeoutWarning: h.on('timeout-warning'),
    onEscapeAction: h.on('escape'),
    onCardDismissed: h.on('card-dismissed'),
    onCardHotkey: h.on('card-hotkey'),
    notifyCardDismissed: fn(),
  }
})

vi.mock('../../audio', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  startCapture: vi.fn(async (
    _mic: unknown,
    onData: (buffer: ArrayBuffer) => void,
    _onVolume: unknown,
    onPcm: (frame: Int16Array) => void,
  ) => {
    h.state.data = onData
    h.state.pcm = onPcm
    return { label: 'Test Mic', deviceId: 'default', groupId: 'g1', devices: [] }
  }),
  stopCapture: vi.fn(async () => {
    h.state.data = null
    h.state.pcm = null
  }),
}))

const provider = vi.hoisted(() => ({
  mode: 'server' as string,
  callbacks: null as null | Record<string, (...args: unknown[]) => void>,
  ready: true,
  stopAccepted: true,
  calls: [] as string[],
  connect: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  cancel: vi.fn(),
  sendAudio: vi.fn(),
  disconnect: vi.fn(),
  isReady: vi.fn(),
}))

vi.mock('../../transcription', () => ({
  getProvider: () => provider,
  MID_SESSION_DISCONNECT_ERROR: 'mid_session_disconnect',
}))
vi.mock('../../transcription/serverAiSource', () => ({ getRuntimeServerAiSource: () => 'managed' }))

const store = vi.hoisted(() => ({
  history: [] as Array<Record<string, unknown>>,
}))
vi.mock('../../store', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getSetting: vi.fn(async (key: string, fallback: unknown) => (key in h.state.settings ? h.state.settings[key] : fallback)),
  addHistory: vi.fn(async (record: Record<string, unknown>) => { store.history.push(record) }),
  updateHistoryRecord: vi.fn(async (id: string, patch: Record<string, unknown>) => {
    const rec = store.history.find((r) => r.id === id)
    if (rec) Object.assign(rec, patch)
  }),
  deleteHistory: vi.fn(async (id: string) => {
    store.history = store.history.filter((r) => r.id !== id)
  }),
  getPromptPresets: vi.fn(async () => []),
  getActivePresetId: vi.fn(async () => 'intent'),
  setActivePresetId: vi.fn(async () => { }),
}))
vi.mock('../../debugLog', () => ({
  addRuntimeEvent: vi.fn(),
  AI_LOG_SOURCE: 'ai',
  AI_EVENT_REQUEST: 'ai.request',
  AI_EVENT_OUTCOME: 'ai.outcome',
  AI_EVENT_ASK_REQUEST: 'ai.ask.request',
  AI_EVENT_ASK_OUTCOME: 'ai.ask.outcome',
}))
vi.mock('../../audioFileService', () => ({
  saveRecordingAudio: vi.fn(async (id: string) => `C:/audio/${id}.wav`),
}))
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => undefined) }))
vi.mock('../../textInsertion', () => ({
  captureActiveInsertionTarget: vi.fn(() => 'external'),
  clearCapturedInsertionTarget: vi.fn(),
  startInsertionTargetTracking: vi.fn(),
  stopInsertionTargetTracking: vi.fn(),
  insertTextIntoCapturedOrActiveElement: vi.fn(() => ({ ok: false })),
}))
vi.mock('../../personalization/store', async () => ({
  getActiveAppPromptRules: vi.fn(async () => []),
  getUserStats: vi.fn(async () => (await import('../../personalization/defaults')).createDefaultUserStats()),
  recordSessionStats: vi.fn(async () => (await import('../../personalization/defaults')).createDefaultUserStats()),
}))
vi.mock('../../../stores/activePreset', () => ({ setActivePresetKnown: vi.fn() }))
vi.mock('@/i18n', () => ({ t: (key: string) => key, getLocale: () => 'zh-CN' }))
// 简繁转换要动态 import 词典，真实加载耗时超出 flush() 的微任务轮数，插字就落到断言之后了。
// 这里测的是录音流程，不测字形转换，直接原样返回。
vi.mock('../../chineseScript', () => ({
  getChineseScript: vi.fn(async () => 'simplified'),
  convertChineseScript: vi.fn(async (text: string) => text),
}))

import * as bridge from '../../bridge'
import { startCapture } from '../../audio'
import { invoke } from '@tauri-apps/api/core'
import { addRuntimeEvent } from '../../debugLog'
import { RecorderOrchestrator } from '../RecorderOrchestrator'

// ── 驱动工具 ──

function emit(name: string, payload?: unknown) {
  for (const cb of h.state.handlers[name] ?? []) cb(payload)
}

/** 让排队的 Promise 和 0ms 定时器都跑完。用真实定时器时会让出一次事件循环。 */
async function flush(times = 20) {
  for (let i = 0; i < times; i++) await Promise.resolve()
  if (!vi.isFakeTimers()) await new Promise((resolve) => setTimeout(resolve, 0))
  for (let i = 0; i < times; i++) await Promise.resolve()
}

/** 喂 n 秒 16 kHz 的音频帧（每帧 128 采样，与 AudioWorklet 一致）。 */
function feedAudio(seconds: number, amplitude = 3000) {
  const frames = Math.round((seconds * 16000) / 128)
  for (let i = 0; i < frames; i++) {
    const frame = new Int16Array(128)
    for (let s = 0; s < frame.length; s++) frame[s] = s % 2 === 0 ? amplitude : -amplitude
    h.state.data?.(frame.buffer.slice(0))
    h.state.pcm?.(frame)
  }
}

function overlayStates(): string[] {
  const calls = [
    ...vi.mocked(bridge.presentOverlay).mock.calls,
    ...vi.mocked(bridge.updateOverlay).mock.calls,
  ]
  return calls.map((c) => String((c[0] as { state?: string })?.state ?? ''))
}

function finalResult(text: string, extra: Record<string, unknown> = {}) {
  return {
    asrText: text,
    llmText: text,
    text,
    asrMs: 120,
    llmMs: 0,
    durationSec: 2,
    ...extra,
  }
}

/** 麦克风中途没了：调用录音流程交给采集层的那个回调。 */
function loseMicrophone() {
  const [call] = vi.mocked(startCapture).mock.calls.slice(-1)
  call[5]!('disconnected')
}

function lastOverlay() {
  return vi.mocked(bridge.presentOverlay).mock.calls.slice(-1)[0][0]
}

let orch: RecorderOrchestrator

async function startedOrchestrator() {
  orch = new RecorderOrchestrator()
  await orch.init()
  await flush()
  return orch
}

/** 按下 → 喂音频 → 松开，停在 processing。 */
async function recordAndRelease(seconds = 2) {
  emit('ptt-down')
  await flush()
  if (orch.getState() !== 'recording') {
    const events = vi.mocked(addRuntimeEvent).mock.calls.map((c) => `${c[0]} ${c[1]} ${c[2]} ${JSON.stringify(c[3] ?? '').slice(0, 160)}`)
    throw new Error(`not recording; events:\n${events.slice(-15).join('\n')}`)
  }
  feedAudio(seconds)
  emit('ptt-up')
  await flush()
}

beforeEach(() => {
  for (const key of Object.keys(h.state.handlers)) delete h.state.handlers[key]
  store.history = []
  h.state.settings = {}
  h.state.probe = {
    editable: true, hwnd: '100', focusHwnd: '101', process: 'notepad.exe', probeId: 1, verdict: 'editable', detail: 'test',
  }
  h.state.pasteResult = { ok: true, strategy: 'clipboard' }
  provider.mode = 'server'
  provider.ready = true
  provider.stopAccepted = true
  provider.callbacks = null
  provider.connect.mockReset().mockImplementation(async (cbs: Record<string, (...args: unknown[]) => void>) => { provider.callbacks = cbs })
  provider.start.mockReset().mockImplementation(() => true)
  provider.stop.mockReset().mockImplementation(() => provider.stopAccepted)
  provider.cancel.mockReset()
  provider.sendAudio.mockReset()
  provider.disconnect.mockReset()
  provider.isReady.mockReset().mockImplementation(() => provider.ready)
  vi.mocked(bridge.pasteText).mockClear()
  vi.mocked(bridge.presentOverlay).mockClear()
  vi.mocked(bridge.updateOverlay).mockClear()
  vi.mocked(bridge.hideOverlay).mockClear()
  vi.mocked(bridge.deleteAudioFile).mockClear()
})

afterEach(() => {
  orch?.cleanup()
  vi.useRealTimers()
})

describe('RecorderOrchestrator 计时等第一帧再开始', () => {
  const listeningStarts = () => vi.mocked(addRuntimeEvent).mock.calls
    .filter((c) => c[2] === 'Listening started')
    .map((c) => (c[3] as { trigger: string }).trigger)

  beforeEach(() => vi.mocked(addRuntimeEvent).mockClear())

  it('进入录音时还没有音频：等第一帧到了才显示 listening', async () => {
    await startedOrchestrator()
    emit('ptt-down')
    await flush()
    expect(orch.getState()).toBe('recording')
    expect(overlayStates()).not.toContain('listening')

    feedAudio(128 / 16000, 0) // 全 0 也算：要的是麦克风开始交数据，不是用户开口
    expect(overlayStates()).toContain('listening')
    expect(listeningStarts()).toEqual(['first_pcm'])
  })

  it('建连期间音频已经到了：进入录音立刻开始', async () => {
    await startedOrchestrator()
    let connected!: () => void
    provider.connect.mockImplementationOnce(async (cbs: Record<string, (...args: unknown[]) => void>) => {
      provider.callbacks = cbs
      await new Promise<void>((resolve) => { connected = resolve })
    })
    emit('ptt-down')
    await flush()
    feedAudio(0.1)
    expect(overlayStates()).not.toContain('listening')
    connected()
    await flush()
    expect(overlayStates()).toContain('listening')
    expect(listeningStarts()).toEqual(['pcm_already_flowing'])
  })

  it('一直等不到第一帧：1.5 秒后照常开始，不卡在等待', async () => {
    vi.useFakeTimers()
    await startedOrchestrator()
    emit('ptt-down')
    await flush()
    await vi.advanceTimersByTimeAsync(1400)
    expect(overlayStates()).not.toContain('listening')
    await vi.advanceTimersByTimeAsync(200)
    expect(overlayStates()).toContain('listening')
    expect(listeningStarts()).toEqual(['wait_timeout'])
  })
})

describe('RecorderOrchestrator 主路径', () => {
  it('正常一次：按住说话 → 识别 → 插字 → 存历史 → 回到空闲', async () => {
    await startedOrchestrator()
    await recordAndRelease(2)

    expect(orch.getState()).toBe('processing')
    expect(provider.start).toHaveBeenCalledTimes(1)
    expect(provider.stop).toHaveBeenCalledTimes(1)
    expect(provider.sendAudio).toHaveBeenCalled()

    provider.callbacks!.onFinal(finalResult('你好世界'))
    await flush(60)
    provider.callbacks!.onDone()
    await flush(60)

    expect(bridge.pasteText).toHaveBeenCalledTimes(1)
    expect(vi.mocked(bridge.pasteText).mock.calls[0][0]).toBe('你好世界')
    expect(store.history).toHaveLength(1)
    expect(store.history[0]).toMatchObject({ asrText: '你好世界' })
    expect(store.history[0].audioFilePath).toMatch(/\.wav$/)
    expect(orch.getState()).toBe('idle')
    expect(overlayStates()).toContain('listening')
    expect(overlayStates()).toContain('thinking')
  })
})

describe('RecorderOrchestrator 失败与边界路径', () => {
  it('按住不到 0.5 秒：取消会话，不存历史，不插字', async () => {
    await startedOrchestrator()
    await recordAndRelease(0.2)

    expect(provider.cancel).toHaveBeenCalled()
    expect(provider.stop).not.toHaveBeenCalled()
    expect(store.history).toHaveLength(0)
    expect(bridge.pasteText).not.toHaveBeenCalled()
    expect(orch.getState()).toBe('idle')
  })

  it('识别没出文字：只给提示不弹卡片，历史记一条空记录（no_transcript）', async () => {
    await startedOrchestrator()
    await recordAndRelease(2)

    provider.callbacks!.onASR({ text: '', asrMs: 90, durationSec: 2 })
    await flush(60)

    expect(overlayStates()).toContain('toast')
    expect(overlayStates()).not.toContain('failure')
    expect(store.history).toHaveLength(1)
    expect(store.history[0]).toMatchObject({ isEmpty: true, failReasonCode: 'no_transcript' })
    expect(store.history[0].audioFilePath).toMatch(/\.wav$/)
    expect(bridge.pasteText).not.toHaveBeenCalled()
    expect(orch.getState()).toBe('idle')
  })

  it('处理中报错：弹失败卡，历史保留音频和失败原因', async () => {
    await startedOrchestrator()
    await recordAndRelease(2)

    provider.callbacks!.onError('quota exceeded')
    await flush(60)

    expect(overlayStates()).toContain('failure')
    expect(store.history).toHaveLength(1)
    expect(store.history[0].isEmpty).toBe(true)
    expect(store.history[0].failReasonCode).toBeTruthy()
    expect(store.history[0].audioFilePath).toMatch(/\.wav$/)
    expect(bridge.pasteText).not.toHaveBeenCalled()
    expect(orch.getState()).toBe('idle')
  })

  it('stop 没送出去（连接已断）：当场判失败，不进一分钟的等待', async () => {
    provider.stopAccepted = false
    await startedOrchestrator()
    await recordAndRelease(2)
    await flush(60)

    expect(overlayStates()).toContain('failure')
    expect(store.history).toHaveLength(1)
    expect(store.history[0]).toMatchObject({ failReasonCode: 'connection_lost' })
    expect(orch.getState()).toBe('idle')
  })

  it('录音中按 Esc：取消，不存历史，不插字，提示「已取消」', async () => {
    await startedOrchestrator()
    emit('ptt-down')
    await flush()
    expect(orch.getState()).toBe('recording')
    feedAudio(1)
    emit('escape', { mode: 'cancel_recording', token: 1 })
    await flush(60)

    expect(provider.cancel).toHaveBeenCalled()
    expect(provider.stop).not.toHaveBeenCalled()
    expect(store.history).toHaveLength(0)
    expect(overlayStates()).toContain('toast')
    expect(orch.getState()).toBe('idle')

    // 取消之后的 PTT up 不应该再触发 stop
    emit('ptt-up')
    await flush()
    expect(provider.stop).not.toHaveBeenCalled()
  })

  it('目标不可编辑：不插字，弹兜底卡片让用户复制，历史照存', async () => {
    h.state.probe = { ...h.state.probe, editable: false, verdict: 'not_editable' }
    await startedOrchestrator()
    await recordAndRelease(2)

    provider.callbacks!.onFinal(finalResult('请帮我复制'))
    await flush(60)

    expect(bridge.pasteText).not.toHaveBeenCalled()
    expect(overlayStates()).toContain('fallback')
    const fallback = [...vi.mocked(bridge.presentOverlay).mock.calls, ...vi.mocked(bridge.updateOverlay).mock.calls]
      .map((c) => c[0] as Record<string, unknown>)
      .find((p) => p.state === 'fallback')
    expect(JSON.stringify(fallback)).toContain('请帮我复制')
    expect(store.history).toHaveLength(1)
    expect(store.history[0]).toMatchObject({ asrText: '请帮我复制' })
  })

  it('判据没信号（no_signal）：照样插字，再弹卡片，带上程序名供「以后直接写入」', async () => {
    h.state.probe = { ...h.state.probe, editable: false, verdict: 'not_editable', gate: 'no_signal', process: 'quark.exe' }
    await startedOrchestrator()
    await recordAndRelease(2)

    provider.callbacks!.onFinal(finalResult('你好夸克'))
    await flush(60)

    expect(bridge.pasteText).toHaveBeenCalledTimes(1)
    const fallback = vi.mocked(bridge.presentOverlay).mock.calls
      .map((c) => c[0] as Record<string, unknown>)
      .find((p) => p.state === 'fallback')
    expect(fallback).toMatchObject({ fallbackText: '你好夸克', fallbackReason: 'insert_unconfirmed', fallbackProcess: 'quark.exe' })
  })

  it('明确拒绝（只读控件）：仍然不插字，卡片不带程序名', async () => {
    h.state.probe = { ...h.state.probe, editable: false, verdict: 'not_editable', gate: 'uia_read_only', process: 'quark.exe' }
    await startedOrchestrator()
    await recordAndRelease(2)

    provider.callbacks!.onFinal(finalResult('只读'))
    await flush(60)

    expect(bridge.pasteText).not.toHaveBeenCalled()
    const fallback = vi.mocked(bridge.presentOverlay).mock.calls
      .map((c) => c[0] as Record<string, unknown>)
      .find((p) => p.state === 'fallback')
    expect(fallback).toMatchObject({ fallbackReason: 'not_editable', fallbackProcess: '' })
  })

  it('按热键时焦点在按钮上、插字前还在：不插字，弹卡片', async () => {
    h.state.probe = { ...h.state.probe, editable: false, verdict: 'not_editable', gate: 'uia_non_text_control', process: 'MobaXterm.exe' }
    await startedOrchestrator()
    await recordAndRelease(2)

    provider.callbacks!.onFinal(finalResult('按钮上'))
    await flush(60)

    expect(bridge.getProbeResult).toHaveBeenCalled()
    expect(bridge.pasteText).not.toHaveBeenCalled()
    const fallback = vi.mocked(bridge.presentOverlay).mock.calls
      .map((c) => c[0] as Record<string, unknown>)
      .find((p) => p.state === 'fallback')
    expect(fallback).toMatchObject({ fallbackText: '按钮上', fallbackReason: 'not_editable', fallbackProcess: '' })
  })

  it('按热键时焦点在按钮上、说话时点回了输入框：插字前重探，照常插进去', async () => {
    const onButton = { ...h.state.probe, editable: false, verdict: 'not_editable', gate: 'uia_non_text_control', process: 'MobaXterm.exe' }
    h.state.probe = onButton
    await startedOrchestrator()
    await recordAndRelease(2)
    // 录音开始时的快照已经拍完；之后的现查拿到的是同一个窗口里的终端区
    h.state.probe = { ...onButton, editable: true, verdict: 'editable', gate: 'process_allowlist' }

    provider.callbacks!.onFinal(finalResult('点回终端'))
    await flush(60)

    expect(bridge.pasteText).toHaveBeenCalledTimes(1)
    const fallback = vi.mocked(bridge.presentOverlay).mock.calls
      .map((c) => c[0] as Record<string, unknown>)
      .find((p) => p.state === 'fallback')
    expect(fallback).toBeUndefined()
  })

  it('目标以管理员运行：插字报成功但拿不准，弹卡片说明权限', async () => {
    h.state.pasteResult = { ok: true, strategy: 'send_input', uncertain: true, reason: 'target_elevated' }
    await startedOrchestrator()
    await recordAndRelease(2)

    provider.callbacks!.onFinal(finalResult('管理员窗口'))
    await flush(60)

    expect(bridge.pasteText).toHaveBeenCalledTimes(1)
    const fallback = vi.mocked(bridge.presentOverlay).mock.calls
      .map((c) => c[0] as Record<string, unknown>)
      .find((p) => p.state === 'fallback')
    expect(fallback).toMatchObject({ fallbackText: '管理员窗口', fallbackReason: 'target_elevated' })
  })

  it('重复的 final 只处理一次', async () => {
    await startedOrchestrator()
    await recordAndRelease(2)

    provider.callbacks!.onFinal(finalResult('一次'))
    provider.callbacks!.onFinal(finalResult('一次'))
    await flush(60)

    expect(bridge.pasteText).toHaveBeenCalledTimes(1)
    expect(store.history).toHaveLength(1)
  })

  it('初始化还没完成就松开：建好后立刻停，时长不足按取消处理', async () => {
    await startedOrchestrator()
    emit('ptt-down')
    emit('ptt-up')
    await flush(60)

    expect(provider.start).toHaveBeenCalledTimes(1)
    expect(provider.cancel).toHaveBeenCalled()
    expect(store.history).toHaveLength(0)
    expect(orch.getState()).toBe('idle')
  })

  it('provider 没就绪：不进录音，提示错误并重新建连', async () => {
    await startedOrchestrator()
    provider.ready = false
    provider.connect.mockClear()
    emit('ptt-down')
    await flush()

    expect(orch.getState()).toBe('idle')
    expect(provider.start).not.toHaveBeenCalled()
    expect(overlayStates()).toContain('error')
    expect(provider.connect).toHaveBeenCalled()
  })
})

describe('RecorderOrchestrator 超时与迟到结果', () => {
  // 只假造定时器和 Date；performance.now 保持真实，录音时长按喂进去的采样数算。
  // 超时兜底里用的是 window.setTimeout；测试环境没有 window，指向全局对象即可拿到假定时器。
  const fake = () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
    vi.stubGlobal('window', globalThis)
  }
  afterEach(() => { vi.unstubAllGlobals() })

  it('超时后宽限期内等到迟到结果：照样存历史并插字', async () => {
    await startedOrchestrator()
    fake()
    await recordAndRelease(2)

    // 2 秒音频的处理超时 = 15s + 1s
    await vi.advanceTimersByTimeAsync(16_100)
    expect(orch.getState()).toBe('idle')
    expect(overlayStates()).toContain('thinking') // 宽限期提示「仍在获取结果」

    provider.callbacks!.onFinal(finalResult('迟到了'))
    await vi.advanceTimersByTimeAsync(100)
    await flush(60)

    expect(bridge.pasteText).toHaveBeenCalledTimes(1)
    expect(store.history).toHaveLength(1)
    expect(store.history[0]).toMatchObject({ asrText: '迟到了' })

    // 宽限期结束后不应再补一条超时记录
    await vi.advanceTimersByTimeAsync(16_000)
    expect(store.history).toHaveLength(1)
  })

  it('超时且宽限期内没等到：弹超时卡，历史记 processing_timeout', async () => {
    await startedOrchestrator()
    fake()
    await recordAndRelease(2)

    await vi.advanceTimersByTimeAsync(16_100 + 15_100)
    await flush(60)

    expect(overlayStates()).toContain('failure')
    expect(store.history).toHaveLength(1)
    expect(store.history[0]).toMatchObject({ failReasonCode: 'processing_timeout' })
    expect(bridge.pasteText).not.toHaveBeenCalled()
  })

  it('宽限期里按 Esc 放弃：迟到结果只存历史，不插字', async () => {
    await startedOrchestrator()
    fake()
    await recordAndRelease(2)

    await vi.advanceTimersByTimeAsync(16_100)
    emit('escape', { mode: 'abandon_late_result', token: 1 })
    provider.callbacks!.onFinal(finalResult('不要插'))
    await vi.advanceTimersByTimeAsync(100)
    await flush(60)

    expect(bridge.pasteText).not.toHaveBeenCalled()
    expect(store.history).toHaveLength(1)
    expect(store.history[0]).toMatchObject({ asrText: '不要插' })
  })
})

describe('RecorderOrchestrator 免提与中途断线', () => {
  it('免提：按一下开始、期间的按住说话事件被忽略、再按一下结束并正常出字', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
    await startedOrchestrator()
    emit('hands-free')
    await flush()
    expect(orch.getState()).toBe('recording')

    feedAudio(2)
    // 免提期间的 PTT 松开不能把录音停掉
    emit('ptt-up')
    await flush()
    expect(orch.getState()).toBe('recording')

    await vi.advanceTimersByTimeAsync(600) // 过 500ms 冷却
    emit('hands-free')
    await flush()
    expect(orch.getState()).toBe('processing')
    expect(provider.stop).toHaveBeenCalledTimes(1)

    provider.callbacks!.onFinal(finalResult('免提一句'))
    await vi.advanceTimersByTimeAsync(50)
    await flush(60)
    expect(bridge.pasteText).toHaveBeenCalledTimes(1)
    expect(store.history).toHaveLength(1)
  })

  it('免提：还在建连时再按一次，建好后立刻停，不会停不下来（issue #106）', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
    await startedOrchestrator()
    let connected: () => void = () => { }
    provider.connect.mockImplementationOnce((cbs: Record<string, (...args: unknown[]) => void>) => {
      provider.callbacks = cbs
      return new Promise<void>((resolve) => { connected = resolve })
    })
    emit('hands-free')
    await flush()
    expect(orch.getState()).toBe('idle')
    await vi.advanceTimersByTimeAsync(600)
    emit('hands-free')
    await flush()
    connected()
    await flush(60)
    expect(orch.getState()).toBe('idle')
    expect(provider.connect).toHaveBeenCalledTimes(1)

    // 之后还能正常开始下一次
    await vi.advanceTimersByTimeAsync(600)
    emit('hands-free')
    await flush()
    expect(orch.getState()).toBe('recording')
  })

  it('录音中途麦克风断开：立刻结束，前面说的照常识别插入，再说明原因', async () => {
    await startedOrchestrator()
    emit('hands-free')
    await flush()
    feedAudio(2)
    loseMicrophone()
    await flush()
    expect(orch.getState()).toBe('processing')
    expect(provider.stop).toHaveBeenCalledTimes(1)

    provider.callbacks!.onFinal(finalResult('断开前说的话'))
    await flush(60)
    expect(bridge.pasteText).toHaveBeenCalledTimes(1)
    expect(lastOverlay()).toMatchObject({ state: 'toast', toastText: 'overlay.toastMicLost' })
  })

  it('刚开始录麦克风就断了：没有可识别的内容，提示麦克风不可用', async () => {
    await startedOrchestrator()
    emit('hands-free')
    await flush()
    loseMicrophone()
    await flush()
    expect(orch.getState()).toBe('idle')
    expect(provider.stop).not.toHaveBeenCalled()
    expect(lastOverlay()).toMatchObject({ state: 'error', errorMessage: 'recorder.microphoneUnavailable' })
  })

  it('设置里选的麦克风不在了：改用系统默认照常录音，不判启动失败', async () => {
    h.state.settings = { selectedMic: 'gone-mic' }
    vi.mocked(startCapture).mockImplementationOnce(async () => {
      const error = new Error('Requested device not found')
      error.name = 'OverconstrainedError'
      throw error
    })
    await startedOrchestrator()
    emit('ptt-down')
    await flush()
    expect(orch.getState()).toBe('recording')
    const [first, second] = vi.mocked(startCapture).mock.calls.slice(-2)
    expect(first[0]).toBe('gone-mic')
    expect(second[0]).toBeUndefined()
  })

  describe('免提键的按住说话（issue #110）', () => {
    it('按住超过阈值再松开 = 松开即停', async () => {
      await startedOrchestrator()
      emit('hands-free')
      await flush()
      expect(orch.getState()).toBe('recording')
      feedAudio(2)
      emit('hands-free-up', { heldMs: 2000 })
      await flush()
      expect(orch.getState()).toBe('processing')
      expect(provider.stop).toHaveBeenCalledTimes(1)
    })

    it('短按松开不停，照旧当开关', async () => {
      await startedOrchestrator()
      emit('hands-free')
      await flush()
      feedAudio(1)
      emit('hands-free-up', { heldMs: 150 })
      await flush()
      expect(orch.getState()).toBe('recording')
      expect(provider.stop).not.toHaveBeenCalled()
    })

    it('语音翻译的单键也一样：按住再松开就停，短按不停', async () => {
      h.state.settings = { shortcutTranslate: 'F8' }
      await startedOrchestrator()
      emit('translate')
      await flush()
      expect(orch.getState()).toBe('recording')
      feedAudio(1)
      emit('voice-action-up', { event: 'toggle-translate', heldMs: 120 })
      await flush()
      expect(orch.getState()).toBe('recording')
      expect(provider.stop).not.toHaveBeenCalled()
    })

    it('冷却期内其他语音键的短按松开，不取消原来的长按候选', async () => {
      h.state.settings = { shortcutTranslate: 'F8', shortcutAsk: 'F9' }
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
      await startedOrchestrator()
      emit('translate', { source: 'rust_hook', vk: 0x77 })
      await flush()
      expect(orch.getState()).toBe('recording')
      feedAudio(2)
      await vi.advanceTimersByTimeAsync(100)
      emit('ask', { source: 'rust_hook', vk: 0x78 })
      await vi.advanceTimersByTimeAsync(100)
      emit('voice-action-up', { source: 'rust_hook', event: 'toggle-ask', vk: 0x78, heldMs: 100 })
      expect(orch.getState()).toBe('recording')
      await vi.advanceTimersByTimeAsync(800)
      emit('voice-action-up', { source: 'rust_hook', event: 'toggle-translate', vk: 0x77, heldMs: 1000 })
      await flush()
      expect(orch.getState()).toBe('processing')
      expect(provider.stop).toHaveBeenCalledTimes(1)
    })

    it('被忽略的其他键长按松开，不能提前停止原来的录音', async () => {
      h.state.settings = { shortcutTranslate: 'F8' }
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
      await startedOrchestrator()
      emit('hands-free', { source: 'rust_hook', vk: 0xA5 })
      await flush()
      feedAudio(2)
      await vi.advanceTimersByTimeAsync(100)
      emit('translate', { source: 'rust_hook', vk: 0x77 })
      await vi.advanceTimersByTimeAsync(400)
      emit('voice-action-up', { source: 'rust_hook', event: 'toggle-translate', vk: 0x77, heldMs: 400 })
      await flush()
      expect(orch.getState()).toBe('recording')
      expect(provider.stop).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(500)
      emit('hands-free-up', { source: 'rust_hook', vk: 0xA5, heldMs: 1000 })
      await flush()
      expect(orch.getState()).toBe('processing')
    })

    it('同一动作但不同物理键的松开不能消耗候选', async () => {
      h.state.settings = { shortcutTranslate: 'F8' }
      await startedOrchestrator()
      emit('translate', { source: 'rust_hook', vk: 0x77 })
      await flush()
      feedAudio(2)
      emit('voice-action-up', { source: 'rust_hook', event: 'toggle-translate', vk: 0x78, heldMs: 1200 })
      await flush()
      expect(orch.getState()).toBe('recording')
      emit('voice-action-up', { source: 'rust_hook', event: 'toggle-translate', vk: 0x77, heldMs: 1200 })
      await flush()
      expect(orch.getState()).toBe('processing')
    })

    it('等待 Ctrl + Win 松开停止时，仅接受相应动作的松开（任一组合成员）', async () => {
      h.state.settings = { shortcutAsk: 'ControlLeft+MetaLeft' }
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
      await startedOrchestrator()
      emit('hands-free', { source: 'rust_hook', vk: 0xA5 })
      await flush()
      feedAudio(2)
      emit('hands-free-up', { source: 'rust_hook', vk: 0xA5, heldMs: 100 })
      await vi.advanceTimersByTimeAsync(600)
      emit('ask', { source: 'rust_hook', chord: true, vk: 0x5B })
      emit('hands-free-up', { source: 'rust_hook', vk: 0xA5, heldMs: 1000 })
      await flush()
      expect(orch.getState()).toBe('recording')
      emit('voice-action-up', { source: 'rust_hook', event: 'toggle-ask', vk: 0xA2, heldMs: 1000 })
      await flush()
      expect(orch.getState()).toBe('processing')
      expect(provider.stop).toHaveBeenCalledTimes(1)
    })

    it('语音翻译按住超过阈值再松开 = 松开即停', async () => {
      h.state.settings = { shortcutTranslate: 'F8' }
      await startedOrchestrator()
      emit('translate')
      await flush()
      expect(orch.getState()).toBe('recording')
      feedAudio(2)
      emit('voice-action-up', { event: 'toggle-translate', heldMs: 1200 })
      await flush()
      expect(orch.getState()).toBe('processing')
      expect(provider.stop).toHaveBeenCalledTimes(1)
    })

    it('第一次用免提键录完、插字后提示一次这个用法', async () => {
      await startedOrchestrator()
      emit('hands-free')
      await flush()
      feedAudio(2)
      emit('hands-free-up', { heldMs: 1500 })
      await flush()
      expect(orch.getState()).toBe('processing')
      provider.callbacks!.onFinal(finalResult('按住说的'))
      await flush(60)
      expect(bridge.pasteText).toHaveBeenCalledTimes(1)
      const toasts = vi.mocked(bridge.presentOverlay).mock.calls
        .map((c) => c[0] as Record<string, unknown>)
        .filter((p) => p.state === 'toast')
      expect(toasts.map((p) => p.toastText)).toContain('overlay.toastHoldToTalkTip')
    })

    it('录音中按下去是停止：那一下按住再松开不会再开始或做别的', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
      await startedOrchestrator()
      emit('hands-free')
      await flush()
      feedAudio(2)
      emit('hands-free-up', { heldMs: 120 })
      await vi.advanceTimersByTimeAsync(600) // 过 500ms 冷却
      emit('hands-free')
      await flush()
      expect(orch.getState()).toBe('processing')
      emit('hands-free-up', { heldMs: 2000 })
      await flush()
      expect(orch.getState()).toBe('processing')
      expect(provider.start).toHaveBeenCalledTimes(1)
      expect(provider.stop).toHaveBeenCalledTimes(1)
    })
  })

  describe('选中文字后说指令', () => {
    const selection = (selectedText: string, more: object = {}) => ({
      appContext: {
        processName: 'notepad.exe', windowTitle: 'Untitled', reason: 'test', hwnd: '100',
        textContext: { source: 'uia', textBefore: '', selectedText, textAfter: '', selectionTruncated: false, ...more },
      },
      probe: h.state.probe,
    }) as never
    const edit = async (start: unknown, result: object, atPaste?: unknown) => {
      h.state.settings = { ...h.state.settings, contextAwareWritingEnabled: true, aiEnabled: true, aiMinDurationSec: 5 }
      vi.mocked(bridge.getRecordingContext).mockResolvedValueOnce(start as never)
      await startedOrchestrator()
      emit('ptt-down')
      await flush()
      expect(orch.getState()).toBe('recording')
      feedAudio(1)
      emit('ptt-up')
      await flush()
      if (atPaste) vi.mocked(bridge.getRecordingContext).mockResolvedValueOnce(atPaste as never)
      provider.callbacks!.onFinal({ ...finalResult('翻译成英文'), llmText: 'Hello', contextApplied: true, ...result })
      await flush(80)
    }
    const pasted = () => vi.mocked(bridge.pasteText).mock.calls.map((c) => c[0])
    const cardReason = () => vi.mocked(bridge.presentOverlay).mock.calls
      .map((c) => c[0] as Record<string, unknown>).filter((p) => p.fallbackReason).pop()?.fallbackReason

    it('选区没变就替换，保留末尾的换行；一秒的指令不受短语音门槛影响', async () => {
      await edit(selection('你好\n'), {}, selection('你好\n'))
      expect(pasted()).toEqual(['Hello\n'])
      expect(vi.mocked(provider.start).mock.calls[0][0]).toMatchObject({ aiMinDurationSec: 0 })
    })

    it('说话时点到了别处：不替换，结果放到卡片上', async () => {
      await edit(selection('你好'), {}, selection('别的字'))
      expect(pasted()).toEqual([])
      expect(cardReason()).toBe('selection_moved')
    })

    it('AI 没改成：不动原文，也不把指令写进去', async () => {
      await edit(selection('你好'), { llmText: '你好', contextApplied: false })
      expect(pasted()).toEqual([])
      expect(cardReason()).toBe('selection_failed')
    })

    it('选区太长没读全：指令不能盖掉整段原文', async () => {
      await edit(selection('你好', { selectionTruncated: true }), { llmText: '翻译成英文。', contextApplied: undefined })
      expect(pasted()).toEqual([])
      expect(cardReason()).toBe('selection_unreadable')
    })

    it('选区里有图片：不替换', async () => {
      await edit(selection('你好\uFFFC'), {}, selection('你好\uFFFC'))
      expect(pasted()).toEqual([])
      expect(cardReason()).toBe('selection_has_objects')
    })
  })

  describe('语音输入键设成 Ctrl + Win', () => {
    const fakeTimers = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
    const startByTap = async () => {
      fakeTimers()
      await startedOrchestrator()
      emit('hands-free', { chord: true })
      await flush()
      expect(orch.getState()).toBe('recording')
      feedAudio(2)
      emit('hands-free-up', { heldMs: 120 })
      await vi.advanceTimersByTimeAsync(600) // 过 500ms 冷却
    }

    it('短按开始；再按一次，松开时才停', async () => {
      await startByTap()
      emit('hands-free', { chord: true })
      await flush()
      expect(orch.getState()).toBe('recording')
      emit('hands-free-up', { heldMs: 120 })
      await flush()
      expect(orch.getState()).toBe('processing')
      expect(provider.stop).toHaveBeenCalledTimes(1)
    })

    it('录音中用 Ctrl+Win+方向键 切桌面，录音继续', async () => {
      await startByTap()
      emit('hands-free', { chord: true })
      emit('hands-free-interrupted', { heldMs: 2500 })
      emit('hands-free-up', { heldMs: 2600 })
      await flush()
      expect(orch.getState()).toBe('recording')
      expect(provider.stop).not.toHaveBeenCalled()
    })

    it('语音翻译设成它也一样：切桌面不停，再按一次松开才停', async () => {
      h.state.settings = { ...h.state.settings, shortcutTranslate: 'ControlLeft+MetaLeft' }
      fakeTimers()
      await startedOrchestrator()
      emit('translate', { chord: true })
      await flush()
      expect(orch.getState()).toBe('recording')
      feedAudio(2)
      emit('voice-action-up', { event: 'toggle-translate', heldMs: 120 })
      await vi.advanceTimersByTimeAsync(600)

      emit('translate', { chord: true })
      emit('hands-free-interrupted', { heldMs: 300 })
      emit('voice-action-up', { event: 'toggle-translate', heldMs: 500 })
      await flush()
      expect(orch.getState()).toBe('recording')

      emit('translate', { chord: true })
      await flush()
      expect(orch.getState()).toBe('recording')
      emit('voice-action-up', { event: 'toggle-translate', heldMs: 100 })
      await flush()
      expect(orch.getState()).toBe('processing')
    })

    it('随便问设成它：按住说，松开就停', async () => {
      h.state.settings = { ...h.state.settings, shortcutAsk: 'ControlLeft+MetaLeft' }
      await startedOrchestrator()
      emit('ask', { chord: true })
      await flush()
      expect(orch.getState()).toBe('recording')
      feedAudio(2)
      emit('voice-action-up', { event: 'toggle-ask', heldMs: 1500 })
      await flush()
      expect(orch.getState()).toBe('processing')
    })

    it('没录音时切桌面：刚开始的录音直接丢掉，不识别、不留历史', async () => {
      await startedOrchestrator()
      emit('hands-free', { chord: true })
      await flush()
      feedAudio(1)
      emit('hands-free-interrupted', { heldMs: 200 })
      emit('hands-free-up', { heldMs: 700 })
      await flush(60)
      expect(orch.getState()).toBe('idle')
      expect(provider.stop).not.toHaveBeenCalled()
      expect(provider.cancel).toHaveBeenCalled()
      expect(store.history).toHaveLength(0)
    })

    it('按住说了一阵才碰到别的键：不丢，松开照常出字', async () => {
      await startedOrchestrator()
      emit('hands-free', { chord: true })
      await flush()
      feedAudio(3)
      emit('hands-free-interrupted', { heldMs: 3000 })
      await flush()
      expect(orch.getState()).toBe('recording')
      emit('hands-free-up', { heldMs: 3200 })
      await flush()
      expect(orch.getState()).toBe('processing')
      expect(provider.stop).toHaveBeenCalledTimes(1)
    })
  })

  it('录音中途连接断开：立刻报失败，已经说的那段音频存进历史', async () => {
    await startedOrchestrator()
    emit('ptt-down')
    await flush()
    feedAudio(3)
    provider.callbacks!.onError('mid_session_disconnect')
    await flush(60)

    expect(overlayStates()).toContain('failure')
    expect(store.history).toHaveLength(1)
    expect(store.history[0].audioFilePath).toMatch(/\.wav$/)
    expect(orch.getState()).toBe('idle')

    // 失败收尾之后再松开，不能再发 stop
    emit('ptt-up')
    await flush()
    expect(provider.stop).not.toHaveBeenCalled()
  })
})

describe('RecorderOrchestrator 麦克风电平提醒', () => {
  function warnings(): string[] {
    return vi.mocked(bridge.updateOverlay).mock.calls
      .map((c) => (c[0] as { warning?: string }).warning)
      .filter((w): w is string => Boolean(w))
  }

  it('从开始就全是 0：2 秒后提示「未检测到声音」，停止时统计带 peakAmplitude=0', async () => {
    await startedOrchestrator()
    emit('ptt-down')
    await flush()
    feedAudio(2.5, 0)
    expect(warnings()).toContain('overlay.warnNoSignal')
    expect(warnings()).not.toContain('overlay.warnLowVolume')

    emit('ptt-up')
    await flush()
    const stopOpts = provider.stop.mock.calls[0][0] as { audioStats?: { peakAmplitude: number; silenceRatio: number } }
    expect(stopOpts.audioStats).toMatchObject({ peakAmplitude: 0, silenceRatio: 1 })
  })

  it('有声音但很小：只提示「请靠近麦克风」，不说「未检测到声音」', async () => {
    await startedOrchestrator()
    emit('ptt-down')
    await flush()
    feedAudio(2.5, 40)
    expect(warnings()).toContain('overlay.warnLowVolume')
    expect(warnings()).not.toContain('overlay.warnNoSignal')
  })

  it('正常说话后停顿：不报任何电平提醒', async () => {
    await startedOrchestrator()
    emit('ptt-down')
    await flush()
    feedAudio(1)
    feedAudio(1.5, 0)
    expect(warnings()).not.toContain('overlay.warnNoSignal')
  })

  it('系统报静音且音频确实全 0：红色高警，3 秒后自动取消录音，不存历史', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
    const { invoke } = await import('@tauri-apps/api/core')
    vi.mocked(invoke).mockImplementation(async (cmd: string) =>
      cmd === 'get_mic_mute_state' ? { matched: true, muted: true } : undefined)
    await startedOrchestrator()
    emit('ptt-down')
    await flush()
    expect(orch.getState()).toBe('recording')
    feedAudio(0.5, 0)
    expect(warnings()).toContain('overlay.warnMicMuted')

    await vi.advanceTimersByTimeAsync(3100)
    await flush(40)
    expect(orch.getState()).toBe('idle')
    expect(provider.cancel).toHaveBeenCalled()
    expect(store.history).toHaveLength(0)
    vi.mocked(invoke).mockImplementation(async () => undefined)
  })

  it('系统报静音但音频在流动：忽略这个标志，不弹红色高警', async () => {
    const { invoke } = await import('@tauri-apps/api/core')
    vi.mocked(invoke).mockImplementation(async (cmd: string) =>
      cmd === 'get_mic_mute_state' ? { matched: true, muted: true } : undefined)
    await startedOrchestrator()
    emit('ptt-down')
    await flush()
    feedAudio(1)
    expect(warnings()).not.toContain('overlay.warnMicMuted')
    expect(orch.getState()).toBe('recording')
    vi.mocked(invoke).mockImplementation(async () => undefined)
  })
})

describe('RecorderOrchestrator 插入卡住与各模式超时', () => {
  const fake = () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
    vi.stubGlobal('window', globalThis)
  }
  afterEach(() => { vi.unstubAllGlobals() })

  it('插入一直不返回：15 秒后把文字交还给用户（兜底卡片），回到空闲，能开始下一次', async () => {
    vi.mocked(bridge.pasteText).mockImplementationOnce(() => new Promise(() => { }))
    await startedOrchestrator()
    fake()
    await recordAndRelease(2)
    provider.callbacks!.onFinal(finalResult('卡住的这句'))
    await vi.advanceTimersByTimeAsync(100)
    expect(bridge.pasteText).toHaveBeenCalledTimes(1)
    expect(overlayStates()).not.toContain('fallback')

    await vi.advanceTimersByTimeAsync(15_100)
    expect(overlayStates()).toContain('fallback')
    const fallback = [...vi.mocked(bridge.presentOverlay).mock.calls, ...vi.mocked(bridge.updateOverlay).mock.calls]
      .map((c) => c[0] as Record<string, unknown>)
      .find((p) => p.state === 'fallback')
    expect(JSON.stringify(fallback)).toContain('卡住的这句')
    expect(orch.getState()).toBe('idle')
    expect(store.history).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(600)
    emit('ptt-down')
    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(20)
      await flush(60)
    }
    if (orch.getState() !== 'recording') {
      const events = vi.mocked(addRuntimeEvent).mock.calls.slice(-8).map((c) => `${c[1]} ${c[2]} ${JSON.stringify(c[3] ?? '').slice(0, 200)}`)
      throw new Error(events.join(' | '))
    }
  })

  it.each([
    ['server', 16_000],
    ['local', 30_000],
    ['cloud_api', 31_000],
  ])('%s 模式 2 秒音频的处理超时是 %i ms', async (mode, timeoutMs) => {
    provider.mode = mode
    await startedOrchestrator()
    fake()
    await recordAndRelease(2)
    await vi.advanceTimersByTimeAsync(timeoutMs - 200)
    expect(orch.getState()).toBe('processing')
    await vi.advanceTimersByTimeAsync(400)
    expect(orch.getState()).toBe('idle')
  })
})

describe('RecorderOrchestrator 开始录音时出错', () => {
  it('取上下文和路由那一段抛错：报「开始录音失败」，锁释放，下一次能正常开始', async () => {
    const personalization = await import('../../personalization/store')
    const defaults = await import('../../personalization/defaults')
    // 统计数据格式坏掉时，提示词路由会抛错（2026-10 补测试时撞到的真实路径）
    vi.mocked(personalization.getUserStats).mockResolvedValueOnce({} as never)
    await startedOrchestrator()

    emit('ptt-down')
    await flush(40)
    expect(orch.getState()).toBe('idle')
    expect(overlayStates()).toContain('error')

    vi.mocked(personalization.getUserStats).mockResolvedValue(defaults.createDefaultUserStats())
    await orch.refreshRuntimeSettings()
    emit('ptt-down')
    await flush(40)
    expect(orch.getState()).toBe('recording')
  })
})

describe('RecorderOrchestrator 语音翻译 / 随便问', () => {
  /** 按一次开始、再按一次结束。切换键开录后有 500ms 的防抖和 PTT 抑制，两次之间真等过去。 */
  async function toggleTwice(event: 'translate' | 'ask', seconds = 2) {
    emit(event)
    await flush()
    expect(orch.getState()).toBe('recording')
    feedAudio(seconds)
    await new Promise((resolve) => setTimeout(resolve, 550))
    emit(event)
    await flush()
    expect(orch.getState()).toBe('processing')
  }

  const startOptions = () => provider.start.mock.calls[0][0] as Record<string, unknown>

  it('没设快捷键（= 关闭）时，迟到的快捷键事件不开始录音', async () => {
    await startedOrchestrator()
    emit('translate')
    emit('ask')
    await flush()
    expect(orch.getState()).toBe('idle')
    expect(provider.start).not.toHaveBeenCalled()
  })

  it('翻译：AI 整理关着也要调本机 AI，用翻译提示词，不带编辑器正文，插入译文', async () => {
    h.state.settings = {
      aiEnabled: false,
      contextAwareWritingEnabled: true,
      shortcutTranslate: 'Control+Alt+T',
      'translate.targetLanguage': 'ja',
    }
    await startedOrchestrator()
    await toggleTwice('translate')

    const opts = startOptions()
    expect(opts.disableAi).toBe(false)
    expect(opts.textContext).toBeUndefined()
    expect(opts.aiConfig).toMatchObject({ aiEnabled: true, aiMinDurationSec: 0, selectionAiOverride: true })
    expect(String(opts.systemPrompt)).toContain('Japanese (日本語)')
    // 录音中悬浮窗挂着模式提示
    const listening = vi.mocked(bridge.updateOverlay).mock.calls.map((c) => c[0] as Record<string, unknown>)
      .filter((p) => p.state === 'listening')
    expect(listening.length).toBeGreaterThan(0)
    expect(listening.every((p) => p.modeLabel === 'overlay.modeTranslate')).toBe(true)
    expect(opts.aiTimeoutMs).toBeGreaterThan(8000)
    expect(provider.stop.mock.calls[0][0]).toMatchObject({ aiPolicy: { route: 'custom', allowCall: true } })

    provider.callbacks!.onFinal(finalResult('你好', { llmText: 'こんにちは', aiStatus: 'applied', aiSource: 'custom' }))
    await flush(60)
    expect(vi.mocked(bridge.pasteText).mock.calls[0][0]).toBe('こんにちは')
  })

  it('翻译没完成：不插原文，弹结果卡说明这是没翻译的原文', async () => {
    h.state.settings = { shortcutTranslate: 'Control+Alt+T' }
    await startedOrchestrator()
    await toggleTwice('translate')

    provider.callbacks!.onFinal(finalResult('你好', { aiStatus: 'failed', aiReason: 'call_timeout' }))
    await flush(60)
    expect(bridge.pasteText).not.toHaveBeenCalled()
    const card = vi.mocked(bridge.presentOverlay).mock.calls.map((c) => c[0] as Record<string, unknown>)
      .find((p) => p.state === 'fallback')
    expect(card).toMatchObject({ fallbackText: '你好', fallbackReason: 'translate_failed' })
    expect(store.history).toHaveLength(1)
  })

  it('随便问：只识别不整理，把问题和选区交给 AI，答案显示在卡片上，不插字', async () => {
    h.state.settings = {
      aiEnabled: true,
      shortcutAsk: 'Control+Alt+Q',
      'cloudAi.provider': 'deepseek',
      'cloudAi.apiUrl': 'https://api.deepseek.com',
      'cloudAi.apiKey': 'sk-test',
      'cloudAi.model': 'deepseek-flash',
    }
    vi.mocked(bridge.getRecordingContext).mockResolvedValueOnce({
      appContext: {
        processName: 'notepad.exe',
        windowTitle: 'Untitled',
        reason: 'test',
        textContext: { source: 'uia', textBefore: 'before', selectedText: 'the selection', textAfter: 'after', selectionTruncated: false },
      },
      probe: h.state.probe,
    } as never)
    vi.mocked(invoke).mockImplementation(async (command: string) => (command === 'ai_ask'
      ? { text: 'The answer', sources: [{ title: 'S', url: 'https://s.example' }], search: 'builtin', search_issue: '', elapsed_ms: 5 }
      : undefined))
    await startedOrchestrator()
    await toggleTwice('ask')

    expect(vi.mocked(bridge.getRecordingContext)).toHaveBeenLastCalledWith(true)
    const opts = startOptions()
    expect(opts.disableAi).toBe(true)
    expect(opts.textContext).toBeUndefined()

    provider.callbacks!.onFinal(finalResult('这是什么意思'))
    await flush(80)

    const askCall = vi.mocked(invoke).mock.calls.find((c) => c[0] === 'ai_ask')
    expect(askCall?.[1]).toMatchObject({ request: { question: '这是什么意思', selected_text: 'the selection' } })
    expect(bridge.pasteText).not.toHaveBeenCalled()
    const card = vi.mocked(bridge.presentOverlay).mock.calls.map((c) => c[0] as Record<string, unknown>)
      .find((p) => p.state === 'answer')
    expect(card).toMatchObject({ answerQuestion: '这是什么意思', answerText: 'The answer', answerNote: '' })
    expect(store.history).toHaveLength(1)
    expect(store.history[0]).toMatchObject({ asrText: '这是什么意思' })
    expect(orch.getState()).toBe('idle')
    const thinking = vi.mocked(bridge.updateOverlay).mock.calls.map((c) => c[0] as Record<string, unknown>)
      .find((p) => p.state === 'thinking')
    expect(thinking).toMatchObject({ modeLabel: 'overlay.modeAsk', thinkingNote: 'ask' })

    // 下一次普通口述不能带着上一次的模式提示
    vi.mocked(bridge.presentOverlay).mockClear()
    vi.mocked(bridge.updateOverlay).mockClear()
    emit('ptt-down')
    await flush()
    const next = [...vi.mocked(bridge.presentOverlay).mock.calls, ...vi.mocked(bridge.updateOverlay).mock.calls]
      .map((c) => c[0] as Record<string, unknown>)
      .filter((p) => p.state === 'waiting' || p.state === 'listening')
    expect(next.length).toBeGreaterThan(0)
    expect(next.every((p) => p.modeLabel === '')).toBe(true)
    vi.mocked(invoke).mockReset().mockImplementation(async () => undefined)
  })
})
