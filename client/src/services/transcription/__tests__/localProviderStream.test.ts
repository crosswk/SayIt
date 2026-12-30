import { beforeEach, describe, expect, it, vi } from 'vitest'
// 本地模式开了实时字幕：录音中把音频推给 Rust 的流式会话、转发临时文字，松键后用会话的
// 最终结果；会话出问题时用完整录音整段识别，不能把失败报给用户。

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  transcribe: vi.fn(),
  listeners: [] as Array<(event: { payload: unknown }) => void>,
  settings: {} as Record<string, unknown>,
}))

vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => mocks.invoke(...args) }))
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (_name: string, handler: (event: { payload: unknown }) => void) => {
    mocks.listeners.push(handler)
    return () => { mocks.listeners = mocks.listeners.filter((h) => h !== handler) }
  },
}))
vi.mock('../../store', () => ({
  getSetting: async (key: string, fallback: unknown) => (key in mocks.settings ? mocks.settings[key] : fallback),
}))
vi.mock('../../debugLog', () => ({
  addRuntimeEvent: vi.fn(),
  AI_LOG_SOURCE: 'ai',
  AI_EVENT_REQUEST: 'request',
  AI_EVENT_OUTCOME: 'outcome',
}))
vi.mock('../../bridge', () => ({
  localTranscribeRaw: (...args: unknown[]) => mocks.transcribe(...args),
  framedBody: (meta: unknown, payload: Uint8Array) => ({ meta, payload }),
}))
vi.mock('../clientAiPolish', () => ({
  polishWithClientAi: async ({ asrText }: { asrText: string }) => ({ llmText: asrText, llmMs: 0 }),
}))

import { LocalProvider } from '../LocalProvider'

const oneSecond = () => new ArrayBuffer(32000)

function emitPartial(sessionId: number, text: string) {
  for (const handler of mocks.listeners) handler({ payload: { sessionId, text } })
}

function fedBytes(): number {
  return mocks.invoke.mock.calls
    .filter(([command]) => command === 'local_stream_feed')
    .reduce((n, [, body]) => n + (body as { payload: Uint8Array }).payload.byteLength, 0)
}

async function connected(finish: () => Promise<unknown>) {
  mocks.invoke.mockImplementation(async (command: string) => {
    switch (command) {
      case 'list_downloaded_models': return [{ id: 'sensevoice-small-gguf', complete: true }]
      case 'local_stream_open': return 7
      case 'local_stream_feed': return true
      case 'local_stream_finish': return finish()
      default: return undefined
    }
  })
  const callbacks = { onFinal: vi.fn(), onError: vi.fn(), onPartialASR: vi.fn() }
  const provider = new LocalProvider()
  await provider.connect(callbacks)
  return { provider, ...callbacks }
}

async function recordOnce(provider: LocalProvider, onFinal: ReturnType<typeof vi.fn>, onError: ReturnType<typeof vi.fn>) {
  provider.start({ runId: 1 })
  // 会话还在打开时就到达的音频
  provider.sendAudio(oneSecond())
  await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith('local_stream_open', expect.anything()))
  await new Promise((resolve) => setTimeout(resolve, 0))
  provider.sendAudio(oneSecond())
  provider.stop()
  await vi.waitFor(() => expect(onFinal.mock.calls.length + onError.mock.calls.length).toBe(1))
}

describe('LocalProvider streaming', () => {
  beforeEach(() => {
    mocks.invoke.mockReset()
    mocks.listeners = []
    mocks.transcribe.mockReset().mockResolvedValue({ text: '整段识别结果', elapsed_ms: 900 })
    mocks.settings = { streamingDisplayEnabled: true, aiEnabled: false }
  })

  it('streams all audio, forwards partials of its own session and uses the streamed result', async () => {
    const { provider, onFinal, onError, onPartialASR } = await connected(async () => ({ text: '流式结果', elapsed_ms: 40 }))
    provider.start({ runId: 1 })
    provider.sendAudio(oneSecond())
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith('local_stream_open', expect.objectContaining({ modelId: 'sensevoice-small-gguf' })))
    await new Promise((resolve) => setTimeout(resolve, 0))
    emitPartial(7, '临时')
    emitPartial(3, '别的会话')
    expect(onPartialASR).toHaveBeenCalledTimes(1)
    expect(onPartialASR).toHaveBeenCalledWith('临时')
    provider.sendAudio(oneSecond())
    provider.stop()
    await vi.waitFor(() => expect(onFinal.mock.calls.length + onError.mock.calls.length).toBe(1))

    // 开会话前到达的那一秒也要推过去，一共两秒、每段一次
    expect(fedBytes()).toBe(64000)
    expect(mocks.invoke).toHaveBeenCalledWith('local_stream_finish', { sessionId: 7 })
    expect(mocks.transcribe).not.toHaveBeenCalled()
    expect(onFinal.mock.calls[0][0]).toMatchObject({ asrText: '流式结果', asrMs: 40 })
    expect(mocks.listeners).toHaveLength(0)
  })

  it('recognizes the full recording when the streaming session fails at finish', async () => {
    const { provider, onFinal, onError } = await connected(async () => { throw new Error('worker panicked') })
    await recordOnce(provider, onFinal, onError)
    expect(mocks.transcribe).toHaveBeenCalledTimes(1)
    expect((mocks.transcribe.mock.calls[0][0] as Uint8Array).byteLength).toBe(64000)
    expect(onError).not.toHaveBeenCalled()
    expect(onFinal.mock.calls[0][0]).toMatchObject({ asrText: '整段识别结果' })
  })

  it('passes hotwords to both the stream and the full-recording path, the user’s own words first', async () => {
    const { provider, onFinal, onError } = await connected(async () => { throw new Error('worker panicked') })
    provider.start({ runId: 1, hotwords: ['Claude', '我的项目'] })
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith(
      'local_stream_open',
      expect.objectContaining({ hotwords: ['我的项目', 'Claude'] }),
    ))
    await new Promise((resolve) => setTimeout(resolve, 0))
    provider.sendAudio(oneSecond())
    provider.stop()
    await vi.waitFor(() => expect(onFinal.mock.calls.length + onError.mock.calls.length).toBe(1))
    expect(mocks.transcribe.mock.calls[0][1]).toMatchObject({ hotwords: ['我的项目', 'Claude'] })
  })

  it('preloads the model instead of streaming when live captions are off', async () => {
    mocks.settings.streamingDisplayEnabled = false
    const { provider, onFinal, onError } = await connected(async () => ({ text: 'x', elapsed_ms: 0 }))
    provider.start({ runId: 1 })
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith('preload_local_model', expect.anything()))
    provider.sendAudio(oneSecond())
    provider.stop()
    await vi.waitFor(() => expect(onFinal.mock.calls.length + onError.mock.calls.length).toBe(1))
    expect(mocks.invoke).not.toHaveBeenCalledWith('local_stream_open', expect.anything())
    expect(onFinal.mock.calls[0][0]).toMatchObject({ asrText: '整段识别结果' })
  })

  it('cancels the native session when the recording is canceled', async () => {
    const { provider } = await connected(async () => ({ text: 'x', elapsed_ms: 0 }))
    provider.start({ runId: 1 })
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith('local_stream_open', expect.anything()))
    await new Promise((resolve) => setTimeout(resolve, 0))
    provider.cancel()
    await vi.waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith('local_stream_cancel', { sessionId: 7 }))
    expect(mocks.listeners).toHaveLength(0)
  })
})
