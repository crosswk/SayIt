// 本地模式 Provider
// 音频在本地积攒，stop 时调用 Rust 侧本地 ASR 推理
// ASR 完成后可选调用云端 AI 校对
//
// 开了「流式实时字幕」时，录音过程中同时把音频推给 Rust 的本地流式会话
// （models/local_stream.rs），边说边收到临时文字；松键后由会话给出最终结果。
// 会话出任何问题都回落到「录完整段识别」，完整音频始终在 pcmBuffers 里。

import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import * as bridge from '../bridge'
import { getSetting } from '../store'
import { addRuntimeEvent } from '../debugLog'
import { BufferedProvider } from './BufferedProvider'
import { polishWithClientAi } from './clientAiPolish'
import { policyFromSnapshot, resolveAndLogAiOutcome, type AiOutcomeContext } from './aiPolicy'
import { orderForLocalAsr } from '../hotwords/model'
import { tidyLocalAsrText } from '../textPostProcess'
import type { StartOptions, TranscriptionCallbacks } from './types'

/** 推流间隔。和云端流式一致：太密是白白多发 IPC，太疏临时文字跟不上。 */
const STREAM_FLUSH_MS = 200

interface EngineSettings {
  modelId: string
  language: string
  accelerator: string
  gpuDevice: string
}

/** 一次录音对应的本地流式会话。 */
interface LocalStream {
  runId: number
  sessionId: number
  /** 还没推给 Rust 的音频 */
  pending: ArrayBuffer[]
  /** 推流串行链：收尾前必须等它排空，保证最后一段音频先于 finish 到达 */
  sendChain: Promise<void>
  timer: ReturnType<typeof setInterval> | null
  unlisten: UnlistenFn | null
  /** 会话在 Rust 侧已经不在了（被顶掉、推流失败），松键时直接整段识别 */
  broken: boolean
}

async function readEngineSettings(): Promise<EngineSettings> {
  const [modelId, language, accelerator, gpuDevice] = await Promise.all([
    getSetting('localAsr.modelId', 'sensevoice-small-gguf'),
    getSetting('localAsr.language', 'auto'),
    getSetting('localAsr.accelerator', 'auto'),
    // 必须跟着传：它是引擎缓存 key 的一部分，这里漏掉就会与预加载的那份不符，
    // 每次口述都白付一次"卸旧 + 载新 + 预热"。
    getSetting('localAsr.gpuDevice', ''),
  ])
  return {
    modelId: String(modelId || ''),
    language: String(language || 'auto'),
    accelerator: String(accelerator || 'auto'),
    gpuDevice: String(gpuDevice || ''),
  }
}

export class LocalProvider extends BufferedProvider {
  readonly mode = 'local' as const

  private stream: LocalStream | null = null

  /**
   * 本地模式的"就绪"= 选中的模型已完整下载到本地。
   *
   * 以前这里无论如何都报 `asr: true`（连预加载失败的 catch 里也报），于是模型被删光了
   * 按快捷键照样开始录音，录完才在识别阶段报错 —— 而设置页明明写着"按下快捷键不会有
   * 反应"，说到没做到。现在如实上报，未就绪由 RecorderOrchestrator 统一拦下并提示。
   *
   * 判断口径与左下角引擎指示（stores/modeStatus）保持一致：都看 list_downloaded_models
   * 里该模型是否 complete，避免同屏两处结论不同。
   */
  protected async onConnect(callbacks: TranscriptionCallbacks): Promise<boolean> {
    const modelId = await getSetting('localAsr.modelId', 'sensevoice-small-gguf') as string
    if (!modelId) {
      addRuntimeEvent('warn', 'local', 'No local model selected; provider is not ready')
      callbacks.onReady?.({ asr: false, llm: false })
      return false
    }

    let downloaded = false
    try {
      const models = await invoke<{ id: string; complete: boolean }[]>('list_downloaded_models')
      downloaded = models.some((m) => m.id === modelId && m.complete)
    } catch (err) {
      // 读不到列表时不敢断言就绪：宁可拦下并提示，也别录完才失败
      addRuntimeEvent('warn', 'local', 'Could not read local model list; provider is not ready', { error: String(err) })
      callbacks.onReady?.({ asr: false, llm: false })
      return false
    }

    if (!downloaded) {
      addRuntimeEvent('warn', 'local', 'Selected local model is not downloaded; provider is not ready', { modelId })
      callbacks.onReady?.({ asr: false, llm: false })
      return false
    }

    // 已下载：预加载失败（如文件损坏、显卡后端异常）不代表不能用，
    // 真正的失败会在识别阶段带着具体原因报出来，这里仍按就绪处理。
    try {
      const accelerator = await getSetting('localAsr.accelerator', 'auto') as string
      const gpuDevice = await getSetting('localAsr.gpuDevice', '') as string
      await invoke<string>('preload_local_model', { modelId, accelerator, gpuDevice })
    } catch (err) {
      addRuntimeEvent('warn', 'local', 'Local model preload failed; provider remains marked ready', { error: String(err) })
    }
    callbacks.onReady?.({ asr: true, llm: false })
    return true
  }

  protected async processAudio(pcm: Uint8Array, durationSec: number, runId: number): Promise<void> {
    if (!this.isRunCurrent(runId)) return
    const startOpts = this.startOpts
    const startTime = performance.now()

    addRuntimeEvent('info', 'local', 'Local ASR started', { durationSec, runId })
    let asrText = ''
    let asrMs = 0

    try {
      const streamed = await this.finishStream(runId)
      if (!this.isRunCurrent(runId)) return
      if (streamed) {
        asrText = streamed.text
        asrMs = streamed.elapsed_ms
      } else {
        const engine = await readEngineSettings()
        if (!this.isRunCurrent(runId)) return
        const result = await bridge.localTranscribeRaw(pcm, {
          ...engine,
          hotwords: orderForLocalAsr(startOpts?.hotwords ?? []),
        })
        if (!this.isRunCurrent(runId)) return
        asrText = result.text
        asrMs = result.elapsed_ms
      }
    } catch (err) {
      if (!this.isRunCurrent(runId)) return
      addRuntimeEvent('error', 'local', 'Local ASR failed', { error: String(err) })
      this.callbacks.onError?.(String(err))
      this.callbacks.onDone?.()
      return
    }

    if (!this.isRunCurrent(runId)) return
    asrText = tidyLocalAsrText(asrText, startOpts?.hotwords ?? [])
    this.callbacks.onASR?.({ text: asrText, asrMs, durationSec })

    // 策略与结果判据与实时录音、其它两种模式共用同一份；时长用本地 PCM 实际秒数，
    // 不四舍五入（"恰好等于门槛"这一档会判错）。
    const policy = policyFromSnapshot(startOpts?.aiConfig, 'local', durationSec)
    const outcomeContext: AiOutcomeContext = {
      operationId: startOpts?.operationId || `local-${runId}`,
      trigger: startOpts?.source === 'history_reprocess' ? 'history_reprocess' : 'live',
    }

    if (!asrText.trim()) {
      if (!this.isRunCurrent(runId)) return
      // 空识别也要有结论：以前这条路直接 return，日志里查不到"为什么没整理"。
      const outcome = resolveAndLogAiOutcome(outcomeContext, policy, { asrTextEmpty: true })
      this.callbacks.onFinal?.({
        asrText: '',
        llmText: '',
        asrMs,
        llmMs: 0,
        durationSec,
        aiSource: outcome.source,
        aiStatus: outcome.status,
      })
      this.callbacks.onDone?.()
      return
    }

    const polish = await polishWithClientAi({
      asrText,
      startOptions: startOpts,
      policy,
      outcomeContext,
      logSource: 'local',
      isCurrent: () => this.isRunCurrent(runId),
    })
    if (!polish || !this.isRunCurrent(runId)) return

    const totalMs = Math.round(performance.now() - startTime)
    addRuntimeEvent('info', 'local', 'Processing complete', {
      durationSec,
      asrMs,
      llmMs: polish.llmMs,
      totalMs,
      runId,
    })

    this.callbacks.onFinal?.({
      asrText,
      asrMs,
      durationSec,
      ...polish,
    })
    this.callbacks.onDone?.()
  }

  // ─── 流式会话 ───

  start(opts: StartOptions): boolean {
    if (!super.start(opts)) return false
    // 重新识别历史录音是一次性推完的，边推边识别只会白算
    if (opts.source !== 'history_reprocess') void this.prepareRun(opts)
    return true
  }

  sendAudio(buffer: ArrayBuffer): void {
    if (!this.sessionActive) return
    super.sendAudio(buffer)
    const stream = this.stream
    if (stream && stream.runId === this.activeRunId && !stream.broken) {
      stream.pending.push(buffer.slice(0))
    }
  }

  cancel(): void {
    const stream = this.stream
    super.cancel()
    if (stream) this.closeStream(stream, true)
  }

  protected onRunSkipped(runId: number): void {
    const stream = this.stream
    if (stream && stream.runId === runId) this.closeStream(stream, true)
  }

  /**
   * 录音一开始就做的准备：开了实时字幕就开流式会话，否则只预加载模型。
   *
   * 预加载是给「模型被空闲卸载了」的情况用的：加载和预热（大模型要好几秒）放在说话的
   * 同时进行，而不是松键之后才开始。模型已在内存里时它立即返回。
   */
  private async prepareRun(opts: StartOptions): Promise<void> {
    const runId = opts.runId
    try {
      const settingOn = Boolean(await getSetting('streamingDisplayEnabled', false))
      if (!this.isRunCurrent(runId)) return
      const engine = await readEngineSettings()
      if (!this.isRunCurrent(runId) || !engine.modelId) return
      if (!(settingOn || opts.streamingDisplay)) {
        void invoke('preload_local_model', {
          modelId: engine.modelId,
          accelerator: engine.accelerator,
          gpuDevice: engine.gpuDevice,
        }).catch((err) => {
          addRuntimeEvent('warn', 'local', 'Local model preload at recording start failed', { error: String(err) })
        })
        return
      }
      await this.openStream(runId, engine, orderForLocalAsr(opts.hotwords ?? []))
    } catch (err) {
      if (!this.isRunCurrent(runId)) return
      addRuntimeEvent('warn', 'local', 'Local streaming could not start; recognizing after recording instead', { error: String(err) })
    }
  }

  private async openStream(runId: number, engine: EngineSettings, hotwords: string[]): Promise<void> {
    // 先订阅再开会话，免得漏掉第一条临时文字
    let sessionId = 0
    let partials = 0
    const unlisten = await listen<{ sessionId?: number; text?: string }>('local-asr-partial', (event) => {
      if (!sessionId || event.payload?.sessionId !== sessionId) return
      if (!this.isRunCurrent(runId) || !this.sessionActive) return
      partials++
      if (partials === 1) {
        addRuntimeEvent('info', 'local', 'First local streaming partial received', { textLen: (event.payload.text ?? '').length })
      }
      this.callbacks.onPartialASR?.(event.payload.text ?? '')
    })
    if (!this.isRunCurrent(runId) || !this.sessionActive) {
      unlisten()
      return
    }
    try {
      sessionId = await invoke<number>('local_stream_open', {
        modelId: engine.modelId,
        language: engine.language,
        accelerator: engine.accelerator,
        gpuDevice: engine.gpuDevice,
        hotwords,
      })
    } catch (err) {
      unlisten()
      throw err
    }
    if (!this.isRunCurrent(runId) || !this.sessionActive) {
      // 开会话期间用户已经松键 / 取消：这次已经按整段识别处理了
      unlisten()
      void invoke('local_stream_cancel', { sessionId }).catch(() => { })
      return
    }
    const stream: LocalStream = {
      runId,
      sessionId,
      // 开会话之前录到的音频只进了 pcmBuffers，补进来，否则开头那几百毫秒就丢了
      pending: this.pcmBuffers.slice(),
      sendChain: Promise.resolve(),
      timer: null,
      unlisten,
      broken: false,
    }
    // 上一次的会话按理已经收尾；万一没有（处理中途抛错），这里清掉它的定时器和订阅
    if (this.stream) this.closeStream(this.stream, true)
    this.stream = stream
    stream.timer = setInterval(() => { void this.flushStream(stream) }, STREAM_FLUSH_MS)
    void this.flushStream(stream)
    addRuntimeEvent('info', 'local', 'Local streaming: ready', { sessionId, modelId: engine.modelId })
  }

  /** 把攒下的音频排进推流链。返回整条链，可 await 到全部送达。 */
  private flushStream(stream: LocalStream): Promise<void> {
    if (stream.pending.length === 0 || stream.broken) return stream.sendChain
    const chunks = stream.pending
    stream.pending = []
    const total = chunks.reduce((n, c) => n + c.byteLength, 0)
    const merged = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      merged.set(new Uint8Array(chunk), offset)
      offset += chunk.byteLength
    }
    const send = async () => {
      if (stream.broken) return
      try {
        const alive = await invoke<boolean>(
          'local_stream_feed',
          bridge.framedBody({ sessionId: stream.sessionId }, merged),
        )
        if (!alive) {
          stream.broken = true
          addRuntimeEvent('warn', 'local', 'Local streaming session is gone; recognizing after recording instead', { sessionId: stream.sessionId })
        }
      } catch (err) {
        stream.broken = true
        addRuntimeEvent('warn', 'local', 'Local streaming send failed; recognizing after recording instead', { error: String(err) })
      }
    }
    stream.sendChain = stream.sendChain.then(send, send)
    return stream.sendChain
  }

  /**
   * 松键后从流式会话拿最终结果。没有可用的会话返回 null，调用方整段识别；
   * 会话收尾失败也返回 null（完整录音还在，整段再识别一次，等于自动重试）。
   */
  private async finishStream(runId: number): Promise<{ text: string; elapsed_ms: number } | null> {
    const stream = this.stream
    if (!stream || stream.runId !== runId) return null
    if (stream.timer) { clearInterval(stream.timer); stream.timer = null }
    try {
      await this.flushStream(stream)
      if (stream.broken || !this.isRunCurrent(runId)) {
        this.closeStream(stream, true)
        return null
      }
      const result = await invoke<{ text: string; elapsed_ms: number }>('local_stream_finish', { sessionId: stream.sessionId })
      addRuntimeEvent('info', 'local', 'Local streaming: recognition complete', { waitMs: result.elapsed_ms, textLen: result.text.length })
      this.closeStream(stream, false)
      return result
    } catch (err) {
      addRuntimeEvent('warn', 'local', 'Local streaming finish failed; recognizing the full recording instead', { error: String(err) })
      this.closeStream(stream, false)
      return null
    }
  }

  /** 停推流、退订；`cancelNative` 为 true 时顺带让 Rust 丢掉会话。 */
  private closeStream(stream: LocalStream, cancelNative: boolean): void {
    if (stream.timer) { clearInterval(stream.timer); stream.timer = null }
    stream.unlisten?.()
    stream.unlisten = null
    stream.pending = []
    stream.broken = true
    if (this.stream === stream) this.stream = null
    if (cancelNative) {
      // 排在推流链后面，免得取消之后还有音频送到
      void stream.sendChain.then(() => invoke('local_stream_cancel', { sessionId: stream.sessionId })).catch(() => { })
    }
  }
}
