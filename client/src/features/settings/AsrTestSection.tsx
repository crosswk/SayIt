// ASR 测试卡片 — 用内置测试音频测试当前模式的识别效果

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Play, Pause } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SettingsRow } from './SettingsLayout'
import { Feedback } from '@/components/ui/feedback'
import { getSetting } from '@/services/store'
import { getEngineDraftDirty, subscribeEngineDraft } from '@/stores/engineDraft'
import { buildAsrExtra, isIntegratedAsrProvider, isQwenOmniProvider, resolveAsrDisplayModel } from '@/lib/asrModels'
import { describeProviderError, describeServerError } from '@/lib/errorMessages'
import type { WorkMode } from '@/services/transcription'
import { useT } from '@/i18n/useT'

interface TestResult {
  text: string
  asrMs: number
  mode: WorkMode
  model: string
  audioDurationSec: number
}

interface TestError {
  message: string
  detail?: string
}

export default function AsrTestSection({ workMode }: { workMode: WorkMode }) {
  const t = useT()
  const [testing, setTesting] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [result, setResult] = useState<TestResult | null>(null)
  // 失败原来是被写进 result.text 的，于是用与成功完全相同的面板渲染出来，
  // 外面还配着「ASR 0ms」的徽标——失败长得像"成功识别出了『测试失败:』这几个字"。
  const [error, setError] = useState<TestError | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)

  // 上方配置有未保存改动时，这里读到的还是旧值，测出来的结果没有意义
  const draftDirty = useSyncExternalStore(subscribeEngineDraft, getEngineDraftDirty)

  // 换了工作模式，旧结果就不再说明任何事情，直接作废
  useEffect(() => {
    setResult(null)
    setError(null)
  }, [workMode])

  async function handlePlay() {
    if (playing && audioRef.current) {
      audioRef.current.pause()
      audioRef.current.currentTime = 0
      setPlaying(false)
      return
    }
    try {
      const b64 = await invoke<string>('get_test_audio_b64')
      const audio = new Audio(`data:audio/wav;base64,${b64}`)
      audioRef.current = audio
      audio.onended = () => setPlaying(false)
      setPlaying(true)
      await audio.play()
    } catch {
      setPlaying(false)
    }
  }

  async function handleTest() {
    setTesting(true)
    setResult(null)
    setError(null)

    try {
      // 获取测试音频并计算时长
      const wavB64 = await invoke<string>('get_test_audio_b64')
      const wavBytes = Uint8Array.from(atob(wavB64), (c) => c.charCodeAt(0))
      const pcmBytes = wavBytes.slice(44)
      const audioDurationSec = pcmBytes.length / 2 / 16000

      if (workMode === 'local') {
        const modelId = await getSetting('localAsr.modelId', 'sensevoice-small-gguf') as string
        const language = await getSetting('localAsr.language', 'auto') as string
        const accelerator = await getSetting('localAsr.accelerator', 'auto') as string
        const gpuDevice = await getSetting('localAsr.gpuDevice', '') as string
        const r = await invoke<{ text: string; elapsed_ms: number; model_id: string }>('run_asr_benchmark', {
          modelId, language, accelerator, gpuDevice,
        })
        setResult({ text: r.text, asrMs: r.elapsed_ms, mode: 'local', model: r.model_id, audioDurationSec })
      } else if (workMode === 'cloud_api') {
        let pcmB64 = ''
        const chunk = 8192
        for (let i = 0; i < pcmBytes.length; i += chunk) {
          const slice = pcmBytes.subarray(i, Math.min(i + chunk, pcmBytes.length))
          pcmB64 += String.fromCharCode(...slice)
        }
        pcmB64 = btoa(pcmB64)

        const asrProvider = await getSetting('cloudAsr.provider', 'doubao_v2') as string
        const asrApiKey = await getSetting('cloudAsr.apiKey', '') as string
        const asrAppId = await getSetting('cloudAsr.appId', '') as string
        const asrModel = await getSetting('cloudAsr.model', '') as string

        // 模型解析一律走 @/lib/asrModels。这里原来自己抄了一份映射表，还留着几个
        // 已经不在 ASR_PROVIDERS 里的旧 key——测试可能用与实际配置不同的模型。
        // 发不发 System Prompt 与录音同一个判据；isQwenOmniProvider 只管换算成 qwen_omni
        const savedPrompt = isIntegratedAsrProvider(asrProvider)
          ? await getSetting('cloudAsr.omniSystemPrompt', '') as string
          : ''
        // baseUrl 只有「地址自己填」那两张卡是非空的，其余一律空串（见 asrEndpointUrl）
        const baseUrl = await getSetting('cloudAsr.baseUrl', '') as string
        const protocol = await getSetting('cloudAsr.protocol', 'auto') as string
        // 这里测的是用户自己说的话，要和真实录音走同一个语种
        const language = await getSetting('cloudAsr.language', 'auto') as string
        const extra = buildAsrExtra(asrProvider, {
          model: asrModel,
          instructions: savedPrompt,
          baseUrl,
          protocol,
          language,
        })

        const start = performance.now()
        const r = await invoke<{ text: string; elapsed_ms: number }>('cloud_transcribe', {
          request: {
            audio_b64: pcmB64,
            sample_rate: 16000,
            asr_config: {
              provider: isQwenOmniProvider(asrProvider) ? 'qwen_omni' : asrProvider,
              api_key: asrApiKey,
              app_id: asrAppId,
              ...(extra && { extra }),
            },
          },
        })
        const totalMs = Math.round(performance.now() - start)
        setResult({
          text: r.text,
          asrMs: totalMs,
          mode: 'cloud_api',
          // 报的必须是**真正发出去的**那个模型，否则这个面板就成了误导源
          model: extra?.model || resolveAsrDisplayModel(asrProvider),
          audioDurationSec,
        })
      } else {
        // 服务器模式
        const { getWSUrl } = await import('@/services/runtimeConfig')
        const { getClientRuntimeInfo } = await import('@/services/bridge')
        const wsUrl = getWSUrl()
        const clientMeta = await getClientRuntimeInfo().catch(() => null)

        const r = await new Promise<{ text: string; asrMs: number }>((resolve, reject) => {
          const timeout = setTimeout(() => { try { sock.close() } catch { } reject(new Error(t('asrTest.timeout'))) }, 30000)
          const sock = new WebSocket(wsUrl)
          sock.binaryType = 'arraybuffer'
          sock.onopen = () => {
            // 服务端准入（guard admission）要求 start 带 device_id / client_version、source 只认
            // live / history_reprocess，否则回「连接异常，请使用最新版 SayIt 客户端」并断开。
            // 用 history_reprocess 而不是 live：测试音频是一次性推完的，live 会被推流检测拦，
            // stop 也得带按键时长；这和历史记录重新识别是同一种请求，按同一条道走。
            const startMsg: Record<string, unknown> = { cmd: 'start', source: 'history_reprocess', disable_ai: true }
            if (clientMeta) {
              startMsg.client_meta = {
                user_id: clientMeta.userId,
                device_id: clientMeta.deviceId,
                client_version: clientMeta.clientVersion,
                platform: clientMeta.platform,
                os_version: clientMeta.osVersion,
              }
            }
            sock.send(JSON.stringify(startMsg))
            // 分块发送 PCM（每块 3200 字节 = 100ms @16kHz 16bit mono）
            const chunkSize = 3200
            for (let i = 0; i < pcmBytes.length; i += chunkSize) {
              sock.send(pcmBytes.slice(i, i + chunkSize).buffer)
            }
            sock.send(JSON.stringify({ cmd: 'stop' }))
          }
          sock.onmessage = (e) => {
            if (typeof e.data !== 'string') return
            try {
              const msg = JSON.parse(e.data)
              if (msg.type === 'final') {
                clearTimeout(timeout)
                resolve({ text: msg.asr_text || '', asrMs: msg.asr_ms || 0 })
                sock.close()
              } else if (msg.type === 'error') {
                clearTimeout(timeout)
                reject(new Error(msg.message || t('asrTest.serverError')))
                sock.close()
              }
            } catch { }
          }
          sock.onerror = () => { clearTimeout(timeout); reject(new Error(t('asrTest.wsFailed'))) }
        })

        setResult({ text: r.text, asrMs: r.asrMs, mode: 'server', model: '', audioDurationSec })
      }
    } catch (err) {
      const friendly = workMode === 'server'
        ? describeServerError(err, true)
        : describeProviderError(err)
      setError({ message: friendly.message, detail: friendly.detail })
    } finally {
      setTesting(false)
    }
  }

  // 这块只测 ASR。服务器模式下请求里写着 disable_ai: true，本地和云 API 也不经过 AI 整理——
  // 原来界面上还渲染一个恒为 0 的「LLM 0ms」，会让人以为 AI 整理坏了。现在把范围说清，并不再展示那个假字段。
  // 两个按钮平分窄一档的那一列，和上面「识别语言」的下拉框左右都对齐（用户 2026-12-21）。
  // 上面不画线（用户 2026-12）：它跟在引擎配置后面，靠组间距隔开就够了
  return (
    <div>
      <SettingsRow
        title={t('asrTest.title')}
        description={t('asrTest.desc')}
        compactControl
        control={(
          <div className="grid w-full grid-cols-2 gap-2">
            <Button size="sm" variant="outline" onClick={() => void handlePlay()}>
              {playing ? <Pause className="h-3.5 w-3.5" aria-hidden /> : <Play className="h-3.5 w-3.5" aria-hidden />}
              {playing ? t('asrTest.pause') : t('asrTest.play')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void handleTest()}
              disabled={testing || draftDirty}
            >
              {testing ? t('asrTest.testing') : t('asrTest.start')}
            </Button>
          </div>
        )}
      >
        {(draftDirty || error || result) ? <div className="space-y-3">

          {/* 测试读的是已保存的配置。粘完密钥直接点测试必然失败，用户会误判成"密钥是坏的"。 */}
          {draftDirty && (
            <Feedback tone="warning" message={t('asrTest.unsavedWarning')} />
          )}

          {error && (
            <Feedback
              tone="error"
              message={t('asrTest.failed', { message: error.message })}
              detail={error.detail}
              actions={[{ label: t('common.retry'), onClick: () => void handleTest(), disabled: testing }]}
            />
          )}

          {result && (
            <div className="rounded-lg border border-border bg-panel p-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span className="rounded bg-primary/10 px-2 py-0.5 text-primary">
                  {t(result.mode === 'local' ? 'asrTest.modeLocal' : result.mode === 'cloud_api' ? 'asrTest.modeCloudApi' : 'asrTest.modeServer')}
                </span>
                <span className="rounded bg-muted px-2 py-0.5">{result.mode === 'server' ? t('asrTest.serverModel') : result.model}</span>
                <span>{t('asrTest.audioLen', { sec: result.audioDurationSec.toFixed(1) })}</span>
                <span>{t('asrTest.elapsed', { ms: result.asrMs })}</span>
              </div>
              {/* mac-selectable：mac 上界面文字默认不可选，识别结果要能选中拷贝（index.css） */}
              <p className="mac-selectable mt-2 text-sm text-foreground">{result.text || t('asrTest.noResult')}</p>
            </div>
          )}
        </div> : null}
      </SettingsRow>
    </div>
  )
}
