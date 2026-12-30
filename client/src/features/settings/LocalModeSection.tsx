// 本地模式配置面板 — 模型管理

import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { open } from '@tauri-apps/plugin-dialog'
import { FolderOpen, Copy, Check, CheckCircle2, ChevronDown, Cpu, Download, Loader2, Info, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SettingsGroup, SettingsRow } from './SettingsLayout'
import alibabaCloudLogo from '@/assets/vendors/alibabacloud-color.svg'
import nvidiaLogo from '@/assets/vendors/nvidia-color.svg'
import qwenLogo from '@/assets/vendors/qwen-color.svg'
import { Tooltip } from '@/components/ui/tooltip'
import { Feedback } from '@/components/ui/feedback'
import { Segmented } from '@/components/ui/segmented'
import { Select } from '@/components/ui/select'
import { Modal } from '@/components/ui/modal'
import { getSetting, setSetting } from '@/services/store'
import { refreshModeStatus } from '@/stores/modeStatus'
import { reconnectProvider } from '@/services/recorder'
import { describeDownloadError } from '@/lib/errorMessages'
import { getLocale, t } from '@/i18n'
import { IS_MAC } from '@/lib/platform'
import { useT } from '@/i18n/useT'
import { choiceCardClass, SelectedCheck } from '@/components/ui/choice-card'
import { iconButtonClass } from '@/components/ui/icon-button'
import { cn } from '@/lib/utils'
import { IconButton } from '@/components/ui/icon-button'
import { InfoTip } from '@/components/ui/info-tip'
import {
  localModelDisplayDescription,
  localModelDisplayLanguages,
  localModelDisplayName,
} from '@/i18n/displayNames'

/** 模型存储位置变更的窗口事件：次级设置卡片（LocalModeAdvancedSection）里改了
 *  目录后，通知模型列表卡片刷新已下载状态——两个卡片各自持有状态、不在同一组件树。 */
const MODELS_DIR_CHANGED_EVENT = 'sayit:models-dir-changed'

function formatList(items: string[]): string {
  return items.join(t('common.listSeparator'))
}

interface ModelFile {
  name: string
  url: string
  size_bytes: number
  sha256: string | null
}

interface DownloadSource {
  source: string
  files: ModelFile[]
}

interface ModelInfo {
  id: string
  name: string
  description: string
  model_type: string
  total_size_bytes: number
  languages: string[]
  sources: DownloadSource[]
  speed?: number
  accuracy?: number
  recommended?: boolean
  memory_mb?: number
  languages_label?: string
  quant?: string
  featured?: boolean
}

interface LocalModelInfo {
  id: string
  name: string
  model_type: string
  total_size_bytes: number
  path: string
  complete: boolean
}

interface DownloadProgress {
  model_id: string
  file_name: string
  downloaded_bytes: number
  total_bytes: number
  percent: number
  file_index: number
  file_count: number
  status: string
  error: string | null
}

interface ModelsDirInfo {
  current: string
  default_dir: string
  is_custom: boolean
}

// 本地 GGUF 引擎的诊断信息（Rust 命令 gguf_asr_diagnostics）
interface GgufDevice {
  kind: string
  name: string
  memory_mb: number
  /** 持久化用的稳定标识（PCI 总线 id，拿不到时是 "kind:name"）。设置里存这个。 */
  id: string
  /** ggml registry 索引。只用于排序展示，别拿它当持久化标识——驱动更新会让它变。 */
  index: number
  is_gpu: boolean
  /** 集显。只有集显时「自动」会实测它和 CPU 谁快（Rust 侧 load_fastest_with_igpu）。旧版后端没有这个字段。 */
  integrated?: boolean
}

interface GgufDiagnostics {
  devices: GgufDevice[]
  current_backend: string | null
  /** 实际绑定的设备描述。与用户选的那张可能不同（详见 Rust 侧 resolve_gpu_device），
   *  所以"当前使用"一行显示的必须是这个，不是设置值。 */
  current_device: string | null
  /** 正在加载中的模型 id。非 null 时 current_backend 一定是 null。 */
  loading_model: string | null
  native_version: string
  process_memory_mb: number
  /** 显卡出过错、现在用的是降过档的配置（Rust 侧 engine_host）。旧版后端没有这个字段。 */
  gpu_fallback?: { level: 'gpu_compat' | 'cpu'; reason: string; at: string } | null
}

/** 高级设置里换了计算后端或显卡、引擎重载完之后发，模型列表顶上的降级提示跟着刷新。 */
const LOCAL_ENGINE_CHANGED_EVENT = 'sayit:local-engine-changed'

/** 显卡名里的商标噪音（(R) / (TM)）去掉，列表里已经够长了。 */
function cleanDeviceName(name: string): string {
  return name.replace(/\((R|TM)\)/gi, '').trim()
}

/** 显卡标签：名字 +「（N GB 显存）」。mac 的 Apple 芯片是统一内存，没有显存可报，只写名字。 */
function gpuLabel(d: Pick<GgufDevice, 'name' | 'memory_mb'>): string {
  const vram = !IS_MAC && d.memory_mb > 0 ? t('local.vram', { gb: (d.memory_mb / 1024).toFixed(0) }) : ''
  return `${cleanDeviceName(d.name)}${vram}`
}

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(0)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`
}

/** 常驻内存的展示：350 → "~350 MB"，1400 → "~1.4 GB"。
 *  统一按 1024 进制、统一写「GB/MB」——同一页原来出现过 /1000 的「~1.4G」、
 *  /1024³ 的「1.4 GB」和 /1024 的「8 GB」三种口径，用户没法横向比。 */
function formatMemory(mb: number): string {
  if (mb < 1024) return `~${mb} MB`
  return `~${(mb / 1024).toFixed(1)} GB`
}

/** 下载源的展示名。同一个源在模型卡里叫「HF Mirror（国内推荐）」、在离线指引里叫
 *  「HF Mirror (China)」，收敛到一处。 */
function sourceLabel(source: string): string {
  return source === 'HuggingFace Mirror' ? t('local.source.mirror') : source
}

/**
 * 速度/准确度评级：10 分制细柱状条（无数字），两条排在同一行。
 * 两个指标各一种颜色，只为分清是哪个指标，不表示好坏，所以不按分数换色。
 * 用低饱和的颜色：纯灰分不清（用户 2026-12 先提），亮蓝亮绿又太抢眼（随后又提）。
 */
function MiniRating({ label, value, tone }: { label: string; value: number; tone: 'speed' | 'accuracy' }) {
  const pct = Math.max(0, Math.min(100, (value / 10) * 100))
  const bar = tone === 'speed' ? 'bg-info/45' : 'bg-success/45'
  return (
    <span className="flex min-w-0 flex-1 items-center gap-1.5 text-2xs text-muted-foreground">
      <span className="shrink-0">{label}</span>
      <span className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
        <span className={`block h-full rounded-full ${bar}`} style={{ width: `${pct}%` }} />
      </span>
    </span>
  )
}

/**
 * 模型卡左上角的厂商 logo（assets/vendors，来源和许可见那里的 README）。按模型 id 前缀认；
 * 新加的模型认不出时退回灰色的名字缩写，不会空着。
 * SenseVoice / Fun-ASR 出自阿里通义实验室（FunAudioLLM），用阿里云的标；Qwen3-ASR 用 Qwen 自己的标。
 */
function modelVendor(id: string): { logo: string | null; name: string; mark: string } {
  const key = id.toLowerCase()
  if (key.startsWith('qwen')) return { logo: qwenLogo, name: 'Qwen', mark: 'Qw' }
  if (key.startsWith('sensevoice') || key.startsWith('funasr') || key.startsWith('fun_asr') || key.startsWith('paraformer')) {
    return { logo: alibabaCloudLogo, name: 'Alibaba', mark: 'Ali' }
  }
  if (key.startsWith('parakeet') || key.startsWith('nemotron') || key.startsWith('canary')) {
    return { logo: nvidiaLogo, name: 'NVIDIA', mark: 'NV' }
  }
  return { logo: null, name: id, mark: id.slice(0, 2).toUpperCase() }
}

function CopyLink({ url, label }: { url: string; label: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="rounded-md bg-panel px-3 py-2">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">{label}</span>
        {/* 纯图标按钮必须自带 aria-label：Tooltip 只响应鼠标悬停，键盘和读屏用户拿不到它 */}
        <Tooltip content={copied ? t('record.copied') : t('common.copyLink')}>
          <button
            type="button"
            aria-label={copied ? t('common.copiedLink', { label }) : t('common.copyLinkAria', { label })}
            onClick={() => {
              void navigator.clipboard.writeText(url)
              setCopied(true)
              setTimeout(() => setCopied(false), 1500)
            }}
            className={iconButtonClass('xs')}
          >
            {copied
              ? <Check className="h-3.5 w-3.5 text-success-strong" aria-hidden />
              : <Copy className="h-3.5 w-3.5" aria-hidden />}
          </button>
        </Tooltip>
      </div>
      <code className="mt-1 block select-all break-all text-2xs leading-relaxed text-muted-foreground">{url}</code>
    </div>
  )
}

function OfflineGuideDialog({ models, onClose }: { models: ModelInfo[]; onClose: () => void }) {
  const [selectedSource, setSelectedSource] = useState(0)

  // 收集所有源名称
  const sourceNames = models[0]?.sources.map((s) => s.source) || []

  return (
    <Modal title={t('local.offlineGuideTitle')} onClose={onClose} showCloseButton panelClassName="w-[640px]">
      <>
        {/* 步骤 */}
        <div className="mt-3 space-y-1 text-xs text-muted-foreground">
          <p>{t('local.offlineStep1')}</p>
          <p>{t('local.offlineStep2')}</p>
          <p>{t('local.offlineStep3')}</p>
        </div>

        {/* 源切换 */}
        <Segmented
          variant="track"
          size="sm"
          label={t('local.downloadSourceAria')}
          value={selectedSource}
          options={sourceNames.map((name, i) => ({ value: i, label: sourceLabel(name) }))}
          onChange={setSelectedSource}
          className="mt-4 flex w-full [&>button]:flex-1"
        />

        {/* 模型文件链接 */}
        <div className="mt-4 space-y-4">
          {models.map((model) => {
            const modelName = localModelDisplayName(model)
            // 某模型没有当前标签对应的源时，回退到它的第一个源（防御，正常不会发生：
            // catalog 的测试保证所有模型提供同一组源）
            const source = model.sources[selectedSource] ?? model.sources[0]
            if (!source) return null
            return (
              <div key={model.id}>
                <div className="mb-2 flex items-center gap-2">
                  <span className="text-sm font-medium">{modelName}</span>
                  <code className="rounded bg-panel px-1.5 py-0.5 text-xs text-muted-foreground">{model.id}/</code>
                  <Tooltip content={t('local.openModelFolder')}>
                    <button
                      type="button"
                      aria-label={t('local.openModelFolderAria', { name: modelName })}
                      onClick={() => void invoke<string>('open_model_folder', { modelId: model.id })}
                      className="rounded p-1 text-muted-foreground transition-colors hover:text-foreground"
                    >
                      <FolderOpen className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </Tooltip>
                </div>
                <div className="space-y-1.5">
                  {source.files.map((file) => (
                    <CopyLink key={file.name} url={file.url} label={file.name} />
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      </>
    </Modal>
  )
}

/** 模型存储位置：查看 / 更改 / 恢复默认。更改时可选把已下载模型一并迁移。 */
function ModelsDirSection({ onChanged }: { onChanged: () => void }) {
  const [info, setInfo] = useState<ModelsDirInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // 待确认的目录变更：null=无。dir=null 表示恢复默认。
  const [pending, setPending] = useState<{ dir: string | null } | null>(null)

  const load = async () => {
    try { setInfo(await invoke<ModelsDirInfo>('get_models_dir')) } catch { /* ignore */ }
  }
  useEffect(() => { void load() }, [])

  async function pickDir() {
    setError('')
    try {
      const selected = await open({ directory: true, multiple: false, title: t('local.pickDirTitle') })
      if (typeof selected !== 'string') return // 取消
      if (info && selected === info.current) return // 未变化
      setPending({ dir: selected })
    } catch (err) {
      setError(String(err))
    }
  }

  function requestResetDefault() {
    if (!info || !info.is_custom) return
    setPending({ dir: null })
  }

  async function applyChange() {
    if (!pending) return
    setBusy(true)
    setError('')
    try {
      // 一律自动迁移已下载的模型到新目录
      await invoke<string>('set_models_dir', { dir: pending.dir, moveExisting: true })
      setPending(null)
      await load()
      onChanged() // 路径变了，刷新已下载模型列表
    } catch (err) {
      setError(String(err))
    } finally {
      setBusy(false)
    }
  }

  // 「高级设置」面板里的一行（原来单独一张卡）。
  return (
    <div>
      {/* 一行：名称在左；右边是白底的路径框（放不下就截断，悬停看全）、打开目录、「更改位置」。
          用户 2026-12-20 在对比页上选的方案 B。之前试过路径单独占一整行、路径做成名称下面的小字，都换掉了。 */}
      <SettingsRow
        title={(
          <span className="inline-flex items-center gap-1.5">
            {t('local.storageTitle')}
            <InfoTip content={t('local.storageHelp')} label={t('local.storageTitle')} />
          </span>
        )}
        // 改过位置之后才有「恢复默认」，做成名称下面的一个文字链接
        description={info?.is_custom ? (
          <button
            type="button"
            onClick={requestResetDefault}
            disabled={busy}
            className="underline decoration-dotted underline-offset-2 transition-colors hover:text-foreground disabled:opacity-50"
          >
            {t('local.restoreDefault')}
          </button>
        ) : undefined}
        control={(
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex h-8 w-[340px] min-w-0 max-w-[40vw] items-center rounded-lg border border-input-border bg-input-bg px-3 text-sm text-muted-foreground">
              <span className="mac-selectable select-text truncate" title={info?.current}>{info?.current || t('common.loading')}</span>
            </div>
            <IconButton label={t('local.openDir')} size="md" onClick={() => void invoke<string>('open_models_folder')}>
              <FolderOpen />
            </IconButton>
            <Button size="sm" variant="outline" onClick={() => void pickDir()} disabled={busy}>
              {t('local.changeLocation')}
            </Button>
          </div>
        )}
      >
        {error && <Feedback tone="error" message={t('local.dirOpFailed')} detail={error} />}
      </SettingsRow>

      {pending && (
        <Modal
          title={pending.dir === null ? t('local.restoreDefaultTitle') : t('local.changeLocationTitle')}
          onClose={() => setPending(null)}
          locked={busy}
          panelClassName="w-[420px]"
        >
          <>
            <p className="mt-2 break-all text-sm text-muted-foreground">
              {t('local.newLocation', { dir: pending.dir === null ? (info?.default_dir || t('local.defaultDir')) : pending.dir })}
            </p>
            <p className="mt-3 text-xs text-muted-foreground">
              {t('local.migrateNote')}
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setPending(null)} disabled={busy}>{t('common.cancel')}</Button>
              <Button onClick={() => void applyChange()} disabled={busy}>
                {busy ? (<><Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />{t('common.processing')}</>) : t('common.confirm')}
              </Button>
            </div>
          </>
        </Modal>
      )}
    </div>
  )
}

export default function LocalModeSection() {
  useT()
  const [availableModels, setAvailableModels] = useState<ModelInfo[]>([])
  const [downloadedModels, setDownloadedModels] = useState<LocalModelInfo[]>([])
  const [selectedModelId, setSelectedModelId] = useState('')
  const [downloadSource, setDownloadSource] = useState(
    () => getLocale() === 'en' ? 'HuggingFace' : 'HuggingFace Mirror',
  )
  const [preloadingModelId, setPreloadingModelId] = useState('')
  const [downloading, setDownloading] = useState<Record<string, DownloadProgress>>({})
  // 「更多模型」折叠。默认只展示 featured 的小/中/大三个，其余点开才看到。
  const [showMore, setShowMore] = useState(false)
  // 排在前面的模型：进页面那一刻「在用的」和「已下载的」。只在加载时定一次 ——
  // 跟着选中状态实时重排的话，点一下「使用」卡片就从鼠标底下跑掉了。
  const [frontOrder, setFrontOrder] = useState<{ inUse: string; downloaded: string[] }>({ inUse: '', downloaded: [] })
  // 模型清单的加载状态。原来 loadData 的 catch 是空的，list_available_models 失败时
  // 页面只剩标题 + 下载源一行 + 下面一片空白，看起来像"本地模式坏了"。
  const [listState, setListState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [listError, setListError] = useState('')
  // 离线下载指引的开关提到这一层：下载失败时也要能把用户直接送进去
  const [offlineGuideOpen, setOfflineGuideOpen] = useState(false)
  // 检测到的 GPU 摘要。选模型时最该知道的就是"这台机器什么水平"，
  // 而这条信息原来只出现在两张卡片之后的「计算后端」里。
  const [gpuSummary, setGpuSummary] = useState<string | null>(null)
  // 只有集显：不能说「会用 GPU 加速」，集显不一定比 CPU 快，「自动」会实测后选快的（用户 2026-12）
  const [integratedOnly, setIntegratedOnly] = useState(false)
  // 显卡出过错、引擎降了档时在模型列表上面说一声，带「重试显卡」
  const [gpuFallback, setGpuFallback] = useState<GgufDiagnostics['gpu_fallback']>(null)
  const [retryingGpu, setRetryingGpu] = useState(false)

  async function refreshGpuFallback() {
    try {
      const diag = await invoke<GgufDiagnostics>('gguf_asr_diagnostics')
      setGpuFallback(diag.gpu_fallback ?? null)
    } catch { /* 读不到就不提示 */ }
  }

  async function handleRetryGpu() {
    if (retryingGpu) return
    setRetryingGpu(true)
    try {
      await invoke('retry_local_gpu')
      setGpuFallback(null)
      const modelId = await getSetting('localAsr.modelId', 'sensevoice-small-gguf') as string
      const accelerator = await getSetting('localAsr.accelerator', 'auto') as string
      const gpuDevice = await getSetting('localAsr.gpuDevice', '') as string
      await invoke<string>('preload_local_model', { modelId, accelerator, gpuDevice })
    } catch { /* 加载失败由下面的刷新和识别阶段报出 */ } finally {
      await refreshGpuFallback()
      setRetryingGpu(false)
    }
  }

  useEffect(() => {
    void refreshGpuFallback()
    const onEngineChanged = () => { void refreshGpuFallback() }
    window.addEventListener(LOCAL_ENGINE_CHANGED_EVENT, onEngineChanged)
    return () => window.removeEventListener(LOCAL_ENGINE_CHANGED_EVENT, onEngineChanged)
  }, [])

  useEffect(() => {
    void loadData()
    const unlisten = listen<DownloadProgress>('model-download-progress', (event) => {
      const p = event.payload
      setDownloading((prev) => ({ ...prev, [p.model_id]: p }))
      if (p.status === 'completed' || p.status === 'failed') {
        void refreshDownloaded()
      }
    })
    // 模型存储位置（在次级设置卡片里）变更后，刷新已下载列表
    const onDirChanged = () => { void refreshDownloaded() }
    window.addEventListener(MODELS_DIR_CHANGED_EVENT, onDirChanged)
    return () => {
      void unlisten.then((fn) => fn())
      window.removeEventListener(MODELS_DIR_CHANGED_EVENT, onDirChanged)
    }
  }, [])

  async function loadData() {
    let available: ModelInfo[] = []
    let downloadedList: LocalModelInfo[] = []
    try {
      const [a, downloaded] = await Promise.all([
        invoke<ModelInfo[]>('list_available_models'),
        invoke<LocalModelInfo[]>('list_downloaded_models'),
      ])
      available = a
      downloadedList = downloaded
      setAvailableModels(a)
      setDownloadedModels(downloaded)
      setListState('ready')
      setListError('')
    } catch (err) {
      setListState('error')
      setListError(String(err))
    }

    // GPU 摘要：只为在模型列表顶部给一句硬件背景，失败就当没有（不影响选模型）
    try {
      const diag = await invoke<GgufDiagnostics>('gguf_asr_diagnostics')
      const gpus = diag.devices.filter((d) => d.kind !== 'cpu')
      // 只要名字，不带「（N GB 显存）」：驱动报的名字里常常已经带容量（Intel Arc 140T GPU (16GB)），
      // 再拼一个就成了「(16GB)（18 GB 显存）」（用户 2026-12 截图）。显存在高级设置里看得到。
      setGpuSummary(gpus.length > 0
        ? formatList(gpus.map((d) => cleanDeviceName(d.name)))
        : '')
      setIntegratedOnly(gpus.length > 0 && gpus.every((d) => d.integrated))
    } catch {
      setGpuSummary(null)
    }

    const selected = await getSetting('localAsr.modelId', 'sensevoice-small-gguf') as string
    setSelectedModelId(selected)
    const defaultSource = getLocale() === 'en' ? 'HuggingFace' : 'HuggingFace Mirror'
    setDownloadSource(await getSetting('localAsr.downloadSource', defaultSource) as string)

    // 在用的排第一，其次是已下载的（用户 2026-12）。在用的模型即使不在默认展示的那几个里也会排到最前，
    // 所以不用再为它展开「更多模型」。
    const completeIds = downloadedList.filter((m) => m.complete).map((m) => m.id)
    setFrontOrder({ inUse: completeIds.includes(selected) ? selected : '', downloaded: completeIds })
  }

  async function refreshDownloaded() {
    try {
      const downloaded = await invoke<LocalModelInfo[]>('list_downloaded_models')
      setDownloadedModels(downloaded)
    } catch { /* ignore */ }
  }

  async function handleDownload(modelId: string) {
    try {
      // 下载源现在在高级设置里改（另一个组件），所以每次下载前读一遍设置，不能只信这里的 state
      const source = await getSetting('localAsr.downloadSource', downloadSource) as string
      if (source !== downloadSource) setDownloadSource(source)
      await invoke('download_model', { modelId, source })
      // 下载完成后自动选中并预加载
      setSelectedModelId(modelId)
      await setSetting('localAsr.modelId', modelId)
      void refreshModeStatus() // 同步左下角的引擎指示
      try {
        const accelerator = await getSetting('localAsr.accelerator', 'auto') as string
        const gpuDevice = await getSetting('localAsr.gpuDevice', '') as string
        await invoke<string>('preload_local_model', { modelId, accelerator, gpuDevice })
      } catch { /* ignore */ }
      void refreshGpuFallback()
      // provider 缓存着上次的就绪结果，不重连的话刚下载完第一次按快捷键仍会被判未就绪。
      // 同 handleSelectModel：排在预加载之后，避免它的 onConnect 再排一轮加载。
      reconnectProvider()
    } catch (err) {
      setDownloading((prev) => ({
        ...prev,
        [modelId]: {
          ...prev[modelId],
          model_id: modelId,
          file_name: '',
          downloaded_bytes: 0,
          total_bytes: 0,
          percent: 0,
          status: 'failed',
          error: String(err),
        },
      }))
    }
  }

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)

  async function handleDelete(modelId: string) {
    setConfirmDeleteId(null)
    try {
      await invoke('delete_model', { modelId })
      await refreshDownloaded()
      setDownloading((prev) => {
        const next = { ...prev }
        delete next[modelId]
        return next
      })
      // 删掉的可能正是当前选中的模型 → 就绪状态变了，通知徽标与侧栏指示
      void refreshModeStatus()
      // 同时让 provider 重新判定：否则它仍缓存着"已就绪"，模型都删了还能照常开录
      reconnectProvider()
    } catch { /* ignore */ }
  }

  /** 切到另一个下载源并立刻重试。下载失败时最常见的下一步就是这个。 */
  async function retryWithOtherSource(modelId: string) {
    const options = availableModels[0]?.sources.map((s) => s.source) ?? []
    const next = options.find((s) => s !== downloadSource) ?? downloadSource
    setDownloadSource(next)
    await setSetting('localAsr.downloadSource', next)
    setDownloading((prev) => {
      const rest = { ...prev }
      delete rest[modelId]
      return rest
    })
    await handleDownload(modelId)
  }

  async function handleSelectModel(modelId: string) {
    if (preloadingModelId) return // 防止切换/加载中重复触发
    setSelectedModelId(modelId)
    setPreloadingModelId(modelId)
    await setSetting('localAsr.modelId', modelId)
    void refreshModeStatus() // 同步左下角的引擎指示
    try {
      const accelerator = await getSetting('localAsr.accelerator', 'auto') as string
      const gpuDevice = await getSetting('localAsr.gpuDevice', '') as string
      await invoke<string>('preload_local_model', { modelId, accelerator, gpuDevice })
    } catch { /* 未下载 / 加载失败都由就绪判定与识别阶段报出，这里不打断选择 */ } finally {
      setPreloadingModelId('')
      void refreshGpuFallback()
      // reconnectProvider 必须排在预加载**之后**：它的 onConnect 自己也会发一次
      // preload_local_model，而引擎的加载是全局单锁串行的。放在前面（原来的写法）
      // 等于一次点击排两轮"卸旧 + 载新"，等待时间可能翻倍。
      // 放在后面，它只会命中已经加载好的缓存，立刻返回。
      // 未下载的模型走的是同一条路：预加载报错后仍然要 reconnect 让 provider
      // 重新判定为未就绪，所以这行放在 finally 里而不是 try 的末尾。
      reconnectProvider()
    }
  }

  const downloadedIds = new Set(downloadedModels.filter((m) => m.complete).map((m) => m.id))

  // 小/中/大三个直接展示，其余折叠进「更多」。后端没标 featured 时全部展示兜底。
  const featuredModels = availableModels.some((m) => m.featured)
    ? availableModels.filter((m) => m.featured)
    : availableModels
  const moreModels = availableModels.filter((m) => !featuredModels.includes(m) && m.id !== frontOrder.inUse)
  const modelRank = (m: ModelInfo) => (m.id === frontOrder.inUse ? 0 : frontOrder.downloaded.includes(m.id) ? 1 : 2)
  const visibleModels = (showMore ? [...featuredModels, ...moreModels] : availableModels.filter((m) => featuredModels.includes(m) || m.id === frontOrder.inUse))
    // sort 是稳定的：同一档里保持目录原来的小 / 中 / 大顺序
    .sort((a, b) => modelRank(a) - modelRank(b))

  // 下载源按钮从 catalog 生成，保证和后端提供的源一一对应
  // （catalog 的测试保证了所有模型的源集合一致，取第一个模型的即可）
  const sourceOptions = availableModels[0]?.sources.map((s) => s.source) ?? []
  // 存储里的旧值（如已下线的 ModelScope）对不上任何源时，实际下载会回落到
  // 第一个源，这里让 UI 显示和实际行为一致
  const effectiveSource = sourceOptions.includes(downloadSource)
    ? downloadSource
    : sourceOptions[0] ?? downloadSource

  const currentModelName = selectedModelId && downloadedIds.has(selectedModelId)
    ? (availableModels.find((m) => m.id === selectedModelId)?.name || selectedModelId)
    : ''

  // 原来是一张大卡片里再套一张张模型卡（卡片套卡片）。现在模型卡直接排在分组标题下面，
  // 下载源和打开目录放到标题右侧，「当前使用 / 显卡」两句话做成组说明。
  return (
    <>
      <SettingsGroup
        icon={Cpu}
        title={t('local.modelTitle')}
        bare
        // 下载源和「打开模型目录」原来在标题右侧，平时用不到，收进了下面的高级设置（用户 2026-12）。
        // 下载失败时错误块里有「换个源重试」，不用先去找这个开关。
        // 只留一句硬件背景（选模型时要知道这台机器什么水平）。「当前模型」不再写：卡片上已经标了「使用中」。
        // 降到 CPU 时不写：下面的提示已经说明，再写「会用 GPU 加速」就自相矛盾了
        description={gpuSummary !== null && gpuFallback?.level !== 'cpu'
          ? (gpuSummary
            ? t(IS_MAC ? 'local.gpuDetectedMac' : integratedOnly ? 'local.igpuDetected' : 'local.gpuDetected', { gpu: gpuSummary })
            : t('local.noGpu'))
          : undefined}
      >
        <div className="space-y-2.5">
          {selectedModelId && !downloadedIds.has(selectedModelId) && listState === 'ready' && (
            <Feedback tone="warning" message={t('local.notDownloadedWarning')} />
          )}
          {gpuFallback && (
            <Feedback
              tone="warning"
              message={t(gpuFallback.level === 'cpu'
                ? (IS_MAC ? 'local.gpuFallbackCpuMac' : 'local.gpuFallbackCpu')
                : 'local.gpuFallbackCompat')}
              actions={[{
                label: t(retryingGpu ? 'local.gpuRetrying' : 'local.gpuRetry'),
                onClick: () => void handleRetryGpu(),
                disabled: retryingGpu,
              }]}
            />
          )}
          {listState === 'loading' && (
            <p className="py-4 text-sm text-muted-foreground">{t('local.loadingCatalog')}</p>
          )}
          {listState === 'error' && (
            <Feedback
              tone="error"
              message={t('local.catalogError')}
              detail={listError}
              actions={[{ label: t('local.reload'), onClick: () => void loadData() }]}
            />
          )}
          {listState === 'ready' && availableModels.length === 0 && (
            <Feedback tone="warning" message={t('local.catalogEmpty')} />
          )}

          {/* 三列小卡片（用户 2026-12 给的参考样式）：左上角厂商标、名字、一句说明；中间两条评分；
              底部体积 / 内存 / 语种，右下角一个圆角小按钮。比原来的整行长条信息更集中，一屏能看全。 */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {visibleModels.map((model) => {
              const modelName = localModelDisplayName(model)
              const modelDescription = localModelDisplayDescription(model)
              const modelLanguages = localModelDisplayLanguages(model)
              const isDownloaded = downloadedIds.has(model.id)
              const isSelected = selectedModelId === model.id && isDownloaded
              const canPick = isDownloaded && !isSelected && preloadingModelId === ''
              const progress = downloading[model.id]
              const isDownloading = progress?.status === 'downloading'
              const vendor = modelVendor(model.id)
              const sizeText = model.total_size_bytes > 0 ? formatSize(model.total_size_bytes) : ''
              // 卡片底部只留一行：体积 · 语种。内存占用收进悬停提示（选模型时先看的是多大、支持什么语言）
              const meta = [sizeText, modelLanguages].filter(Boolean).join(' · ')
              const metaFull = [
                sizeText,
                model.memory_mb ? t('local.memoryUsage', { size: formatMemory(model.memory_mb) }) : '',
                modelLanguages,
              ].filter(Boolean).join(' · ')

              return (
                <div
                  key={model.id}
                  // 已下载的卡片整张可点：点一下就改用这个模型，不再单独放「使用」按钮（用户 2026-12-19）。
                  // 没下载的点了没反应，要先点右下角的下载。卡片里的删除 / 下载按钮自己拦住点击，不会连带选中。
                  {...(canPick ? {
                    role: 'button',
                    tabIndex: 0,
                    'aria-label': `${t('local.select')} ${modelName}`,
                    onClick: () => void handleSelectModel(model.id),
                    onKeyDown: (e: React.KeyboardEvent) => {
                      if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); void handleSelectModel(model.id) }
                    },
                  } : {})}
                  className={choiceCardClass(isSelected, cn('group relative flex flex-col p-3', canPick && 'cursor-pointer'))}
                >

                  <div className="flex items-center gap-2.5">
                    <div
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border bg-background"
                      title={vendor.name}
                      aria-hidden
                    >
                      {vendor.logo
                        ? <img src={vendor.logo} alt="" className="h-4 w-4" draggable={false} />
                        : <span className="text-2xs font-semibold text-muted-foreground">{vendor.mark}</span>}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        {/* 名字前面：在用的是绿色对勾（和别的卡片同一个），正在加载的是转圈 */}
                        {isSelected && <SelectedCheck label={t('local.inUse')} className="h-3.5 w-3.5" />}
                        {preloadingModelId === model.id && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" aria-label={t('local.loadingModel')} />}
                        <p className="min-w-0 truncate text-xs font-semibold" title={modelName}>{modelName}</p>
                        {model.recommended && (
                          <span className="shrink-0 rounded-full bg-warning/10 px-1.5 py-px text-2xs font-medium text-warning-strong">{t('local.recommended')}</span>
                        )}
                      </div>
                      <p className="truncate text-2xs text-muted-foreground" title={modelDescription}>{modelDescription}</p>
                    </div>
                  </div>

                  {/* 速度、准确度排一行（用户 2026-12：两行太占地方） */}
                  {(model.speed || model.accuracy) ? (
                    <div className="mt-2.5 flex items-center gap-3">
                      {model.speed ? <MiniRating label={t('local.speed')} value={model.speed} tone="speed" /> : null}
                      {model.accuracy ? <MiniRating label={t('local.accuracy')} value={model.accuracy} tone="accuracy" /> : null}
                    </div>
                  ) : null}

                  <div className="mt-auto flex items-center justify-between gap-2 pt-2">
                    <p className="min-w-0 truncate text-2xs text-muted-foreground" title={metaFull}>{meta}</p>

                    {/* 动作：一个圆角小按钮（使用 / 下载），已在用的显示「使用中」、不再给按钮；
                      删除是次要且危险的操作，收成图标，悬停才显形，点了还有确认框 */}
                    <div className="flex shrink-0 items-center gap-1">
                      {isDownloaded && (
                        <Tooltip content={t('local.deleteModel')}>
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setConfirmDeleteId(model.id) }}
                            aria-label={t('local.deleteModelAria', { name: modelName })}
                            className="flex h-5 w-5 items-center justify-center rounded-full text-muted-foreground opacity-0 transition-all hover:bg-destructive/10 hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden />
                          </button>
                        </Tooltip>
                      )}
                      {!isDownloaded && (
                        <Tooltip content={t('local.downloadSize', { size: formatSize(model.total_size_bytes) })}>
                          <button
                            type="button"
                            onClick={() => void handleDownload(model.id)}
                            disabled={isDownloading}
                            aria-label={t('local.downloadAria', { name: modelName })}
                            className="flex h-5 w-5 items-center justify-center rounded-full bg-muted text-foreground transition-colors hover:bg-accent disabled:opacity-60"
                          >
                            {isDownloading
                              ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                              : <Download className="h-3 w-3" aria-hidden />}
                          </button>
                        </Tooltip>
                      )}
                    </div>
                  </div>

                  {isDownloading && progress && (
                    <div className="mt-3">
                      <div
                        role="progressbar"
                        aria-label={t('local.downloadingAria', { name: modelName })}
                        aria-valuenow={Math.round(progress.percent)}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        className="h-1 w-full overflow-hidden rounded-full bg-muted"
                      >
                        <div
                          className="h-full rounded-full bg-primary transition-all"
                          style={{ width: `${progress.percent}%` }}
                        />
                      </div>
                      {/* aria-live：下载过去对读屏用户是完全静默的 */}
                      <p className="mt-1 truncate text-2xs text-muted-foreground" aria-live="polite">
                        {progress.file_count > 1
                          ? t('local.fileProgress', { index: progress.file_index, count: progress.file_count })
                          : ''}
                        {progress.percent.toFixed(1)}%
                        {progress.total_bytes > 0
                          ? t('local.downloadProgressBytes', {
                            downloaded: formatSize(progress.downloaded_bytes),
                            total: formatSize(progress.total_bytes),
                          })
                          : t('local.downloadedBytes', { downloaded: formatSize(progress.downloaded_bytes) })}
                      </p>
                    </div>
                  )}
                  {/* 下载失败直接把「换个源重试」和「手动下载指引」两条降级路径放进错误块里，
                    否则用户会以为本地模式不能用。 */}
                  {progress?.status === 'failed' && (() => {
                    const friendly = describeDownloadError(progress.error ?? '')
                    const hasOtherSource = sourceOptions.some((s) => s !== effectiveSource)
                    return (
                      <Feedback
                        className="mt-3"
                        tone="error"
                        message={friendly.message}
                        detail={friendly.detail}
                        actions={[
                          ...(friendly.action === 'switch_source' && hasOtherSource
                            ? [{
                              label: t('local.switchSourceRetry', { source: sourceLabel(sourceOptions.find((s) => s !== effectiveSource) ?? '') }),
                              onClick: () => void retryWithOtherSource(model.id),
                            }]
                            : [{ label: t('common.retry'), onClick: () => void handleDownload(model.id) }]),
                          { label: t('local.manualGuide'), onClick: () => setOfflineGuideOpen(true) },
                        ]}
                      />
                    )
                  })()}
                </div>
              )
            })}
          </div>

          {/* 加载一个模型要读完整个权重文件再预热一次推理，大模型几十秒也正常。
              原来这段只让按钮变灰，界面看起来就是卡死了 —— 0.1.4 有用户因此强杀了进程。
              所以这条必须显眼，并且**用不停转的图标承担"还在动"的信息**。不用绿色：
              绿在这套配色里代表"成功/已完成"。role=status + aria-live：否则对读屏用户完全静默。 */}
          {preloadingModelId && (
            <div
              role="status"
              aria-live="polite"
              className="flex items-start gap-2 rounded-xl border border-info/25 bg-info/5 px-3.5 py-2.5"
            >
              <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-info-strong" aria-hidden />
              <p className="text-sm leading-relaxed text-foreground">
                {/* 显式 {' '}：两个表达式之间的换行会被 JSX 整个吃掉 */}
                {t('local.preloading', { name: availableModels.find((m) => m.id === preloadingModelId)?.name || preloadingModelId })}
                {' '}
                {t('local.preloadingNote')}
              </p>
            </div>
          )}

          {/* 更多模型：小众需求（更多语种 / 中间量化档）折叠收纳 */}
          {(moreModels.length > 0 || availableModels.length > 0) && (
            <div className="flex flex-wrap items-center justify-between gap-3 px-1 pt-1">
              {moreModels.length > 0 ? (
                <button
                  type="button"
                  aria-expanded={showMore}
                  onClick={() => setShowMore(!showMore)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  {showMore ? t('common.collapse') : t('local.moreModels', { count: moreModels.length })}
                  <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showMore ? 'rotate-180' : ''}`} aria-hidden />
                </button>
              ) : <span />}
              {availableModels.length > 0 && (
                <button
                  type="button"
                  onClick={() => setOfflineGuideOpen(true)}
                  className="text-xs text-muted-foreground underline decoration-muted-foreground/40 underline-offset-2 transition-colors hover:text-foreground hover:decoration-foreground/60"
                >
                  {t('local.slowDownloadHint')}
                </button>
              )}
            </div>
          )}
        </div>
      </SettingsGroup>

      {offlineGuideOpen && (
        <OfflineGuideDialog models={availableModels} onClose={() => setOfflineGuideOpen(false)} />
      )}

      {/* 删除确认对话框 */}
      {confirmDeleteId && (
        <Modal title={t('local.deleteModelTitle')} onClose={() => setConfirmDeleteId(null)} panelClassName="w-80">
          <>
            <p className="mt-2 text-sm text-muted-foreground">
              {t('local.deleteModelBody', { name: availableModels.find((m) => m.id === confirmDeleteId)?.name || confirmDeleteId })}
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirmDeleteId(null)}>{t('common.cancel')}</Button>
              <Button variant="destructive" onClick={() => void handleDelete(confirmDeleteId)}>{t('common.delete')}</Button>
            </div>
          </>
        </Modal>
      )}
    </>
  )
}

/** 本地模式的次级设置：识别语言、计算后端、模型驻留、模型存储位置。
 *  单独一个导出，由 VoiceEnginePage 放在「识别测试」之后——选模型是主操作，
 *  这些是偶尔动一次的，不该排在测试入口前面。 */
/** 高级设置里的「下载源」。源的清单来自模型目录（和后端提供的源一一对应），存的是同一个设置键。 */
function DownloadSourceRow() {
  const [sources, setSources] = useState<string[]>([])
  const [value, setValue] = useState('')
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const models = await invoke<ModelInfo[]>('list_available_models')
        const names = models[0]?.sources.map((s) => s.source) ?? []
        const fallback = getLocale() === 'en' ? 'HuggingFace' : 'HuggingFace Mirror'
        const saved = await getSetting('localAsr.downloadSource', fallback) as string
        if (!alive) return
        setSources(names)
        // 存的旧值（已下线的源）对不上时，实际下载会回落到第一个源，这里显示和它一致
        setValue(names.includes(saved) ? saved : names[0] ?? '')
      } catch { /* 目录读不到就不显示这一行，不影响别的设置 */ }
    })()
    return () => { alive = false }
  }, [])
  if (sources.length < 2) return null
  return (
    <SettingsRow
      titleId="download-source-heading"
      title={t('local.downloadSource')}
      wideControl
      control={(
        <Select
          size="sm"
          menuAlign="end"
          labelledBy="download-source-heading"
          value={value}
          options={sources.map((src) => ({ value: src, label: sourceLabel(src) }))}
          onChange={(src) => { setValue(src); void setSetting('localAsr.downloadSource', src) }}
          className="w-full"
        />
      )}
    />
  )
}

export function LocalModeAdvancedSection() {
  useT()
  const [asrLanguage, setAsrLanguage] = useState('auto')
  const [accelerator, setAccelerator] = useState('auto')
  /** GgufDevice.id，'' = 自动。只在多显卡机器上有界面，见下面 showGpuPicker。 */
  const [gpuDevice, setGpuDevice] = useState('')
  const [unloadIdleMinutes, setUnloadIdleMinutes] = useState(0)
  const [devices, setDevices] = useState<GgufDevice[]>([])
  const [currentBackend, setCurrentBackend] = useState<string | null>(null)
  const [currentDevice, setCurrentDevice] = useState<string | null>(null)
  // 打开本页时可能正好有一次加载在进行（最常见：本地模式启动时的后台预热）。
  // 那时后端还没绑定，显示"正在加载"比什么都不显示准确。
  const [loadingModel, setLoadingModel] = useState<string | null>(null)
  const [diagnosticsState, setDiagnosticsState] = useState<'loading' | 'ready' | 'error'>('loading')
  // 切换计算后端会就地重载当前模型（几秒），期间禁掉按钮防连点
  const [rebinding, setRebinding] = useState(false)

  /** 拉一次引擎实况。挂载时与换后端后都要用，别把这几个 setState 抄两份。 */
  async function refreshDiagnostics() {
    try {
      const diag = await invoke<GgufDiagnostics>('gguf_asr_diagnostics')
      setDevices(diag.devices)
      setCurrentBackend(diag.current_backend)
      setCurrentDevice(diag.current_device)
      setLoadingModel(diag.loading_model)
      setDiagnosticsState('ready')
    } catch {
      setDiagnosticsState('error')
    }
  }

  useEffect(() => {
    void (async () => {
      setAsrLanguage(await getSetting('localAsr.language', 'auto') as string)
      setAccelerator(await getSetting('localAsr.accelerator', 'auto') as string)
      setGpuDevice(await getSetting('localAsr.gpuDevice', '') as string)
      setUnloadIdleMinutes(Number(await getSetting('localAsr.unloadIdleMinutes', 0)) || 0)
      await refreshDiagnostics()
    })()
  }, [])

  const gpuDevices = devices.filter((d) => d.is_gpu)
  const hasGpu = gpuDevices.length > 0
  const integratedOnly = hasGpu && gpuDevices.every((d) => d.integrated)
  // 只要名字：驱动报的名字常常已带容量，再拼显存就成了「(16GB)（18 GB 显存）」。显存留给多卡时的下拉框（gpuLabel）
  const gpuSummary = formatList(gpuDevices
    .map((d) => cleanDeviceName(d.name)))

  /** 只有真的有多张显卡才给这个选择器。单卡机器上它永远只有一个有意义的值，
   *  摆在设置里只是多一个要读懂的东西。CPU 后端下也藏起来——那时它不起作用。 */
  const showGpuPicker = gpuDevices.length > 1 && accelerator !== 'cpu'

  /** 切换计算后端。引擎按 (模型, 后端, 显卡) 缓存，换任意一项都要重载模型——
   *  就地重新预加载当前模型，让切换立刻生效而不是等下次口述。
   *  模型未下载时预加载会报错，忽略即可（下载后会按新设置加载）。 */
  async function handleSelectAccelerator(value: string) {
    if (rebinding) return
    setAccelerator(value)
    await setSetting('localAsr.accelerator', value)
    // 用户明确改了设置：之前记下的显卡故障作废，按新设置从头试
    await invoke('retry_local_gpu').catch(() => { })
    await rebindEngine({ accelerator: value, gpuDevice })
  }

  /** 切换显卡。与换后端同一条路径：设置落盘 + 就地重载。 */
  async function handleSelectGpuDevice(value: string) {
    if (rebinding) return
    setGpuDevice(value)
    await setSetting('localAsr.gpuDevice', value)
    await invoke('retry_local_gpu').catch(() => { })
    await rebindEngine({ accelerator, gpuDevice: value })
  }

  /** 重新绑定引擎。两个切换共用，别把这段抄两份——漏掉 refreshDiagnostics 的那份
   *  会让"当前使用"一行停在换卡之前的设备上，看着像设置没生效。 */
  async function rebindEngine(opts: { accelerator: string; gpuDevice: string }) {
    setRebinding(true)
    try {
      const modelId = await getSetting('localAsr.modelId', 'sensevoice-small-gguf') as string
      await invoke<string>('preload_local_model', {
        modelId,
        accelerator: opts.accelerator,
        gpuDevice: opts.gpuDevice,
      })
    } catch { /* ignore */ } finally {
      await refreshDiagnostics()
      window.dispatchEvent(new Event(LOCAL_ENGINE_CHANGED_EVENT))
      setRebinding(false)
    }
  }

  async function handleSelectUnloadIdle(value: number) {
    setUnloadIdleMinutes(value)
    try {
      await setSetting('localAsr.unloadIdleMinutes', value)
      await invoke('set_local_model_idle_unload', { idleMinutes: value })
    } catch { /* 重启后仍会从持久化设置读取；即时更新失败不影响识别 */ }
  }

  // 四项原来各占一张卡，现在是「高级设置」面板里的四行（VoiceEnginePage 用 SettingsCollapsibleGroup 包着）。
  // 控件统一成右侧一列的下拉框（SETTINGS_CONTROL_CLASS），不再一行一种分段按钮。
  const backendReady = diagnosticsState === 'ready' && hasGpu
  return (
    <>
      <SettingsRow
        titleId="local-language-heading"
        title={t('local.languageTitle')}
        description={t('local.languageNote')}
        wideControl
        control={(
          <Select
            size="sm"
            menuAlign="end"
            labelledBy="local-language-heading"
            value={asrLanguage}
            options={[
              { value: 'auto', label: t('common.auto') },
              { value: 'zh', label: t('local.lang.zh') },
              { value: 'en', label: t('local.lang.en') },
            ]}
            onChange={(value) => { setAsrLanguage(value); void setSetting('localAsr.language', value) }}
            className="w-full"
          />
        )}
      />

      <SettingsRow
        titleId="accelerator-heading"
        // 原来标题旁有个绿色「GPU 已检测」胶囊，用户 2026-12 嫌太醒目；状态已经写在说明里了
        title={t('local.backendTitle')}
        // 只显示一行：GPU 就绪时说「用的是哪张卡 / 哪个后端」，否则说该怎么选。原来两行都显示，用户 2026-12 嫌说明太多
        description={(
          <>
            {backendReady && (
              <span className="block">
                {gpuSummary}
                {/* 加载中就说加载中：后端是在模型加载时才绑定的，这期间 currentBackend
                    一定是空，原来这里会什么都不显示，看着像检测失败。
                    多显卡机器上报设备名而不是后端名——那时用户真正想确认的是
                    "用的是哪张卡"，而 currentDevice 是实际绑定结果（可能与所选不同）。 */}
                {loadingModel
                  ? t('local.backendLoadingModel')
                  : showGpuPicker && currentDevice
                    ? t('local.backendCurrentDevice', { device: cleanDeviceName(currentDevice) })
                    // 只有集显 + 自动：说清是实测后选的，不然用户看到「当前用 CPU」会以为没检测到显卡
                    : integratedOnly && accelerator === 'auto' && currentBackend
                      ? t(currentBackend.toLowerCase().includes('cpu') ? 'local.backendIgpuPickedCpu' : 'local.backendIgpuPickedGpu')
                      : currentBackend
                        ? t('local.backendCurrent', { backend: currentBackend.toUpperCase() })
                        : ''}
              </span>
            )}
            {!backendReady && (
              <span className="block">
                {diagnosticsState === 'loading'
                  ? t('local.backendHintLoading')
                  : diagnosticsState === 'error'
                    ? t('local.backendHintError')
                    : t('local.backendHintCpu')}
              </span>
            )}
          </>
        )}
        wideControl
        control={(
          <Select
            size="sm"
            menuAlign="end"
            labelledBy="accelerator-heading"
            value={accelerator}
            disabled={rebinding}
            options={[
              { value: 'auto', label: t('common.auto') },
              { value: 'gpu', label: 'GPU' },
              { value: 'cpu', label: 'CPU' },
            ]}
            onChange={(value) => void handleSelectAccelerator(value)}
            className="w-full"
          />
        )}
      />

      {/* 多显卡才出现。单卡机器上这个下拉只有一个有意义的值，摆出来纯属噪音。 */}
      {showGpuPicker && (
        <SettingsRow
          titleId="gpu-device-heading"
          title={t('local.gpuDeviceTitle')}
          description={t('local.gpuDeviceHint')}
          wideControl
          control={(
            <Select
              size="sm"
              menuAlign="end"
              labelledBy="gpu-device-heading"
              value={gpuDevice}
              disabled={rebinding}
              onChange={(value) => void handleSelectGpuDevice(value)}
              options={[
                { value: '', label: t('local.gpuDeviceAuto') },
                ...gpuDevices.map((d) => ({
                  value: d.id,
                  label: gpuLabel(d),
                })),
              ]}
              className="w-full"
            />
          )}
        />
      )}

      <DownloadSourceRow />

      <SettingsRow
        titleId="unload-idle-heading"
        title={t('local.unloadTitle')}
        // 原来下面还有一行「当前：……」复述下拉框里选的值，删了：右边的下拉框已经写着
        description={t('local.unloadDesc')}
        wideControl
        control={(
          <Select
            size="sm"
            menuAlign="end"
            labelledBy="unload-idle-heading"
            value={String(unloadIdleMinutes)}
            options={[
              { value: '0', label: t('local.unload.never') },
              { value: '10', label: t('local.unload.10m') },
              { value: '30', label: t('local.unload.30m') },
              { value: '60', label: t('local.unload.1h') },
            ]}
            onChange={(value) => void handleSelectUnloadIdle(Number(value))}
            className="w-full"
          />
        )}
      />

      <ModelsDirSection onChanged={() => window.dispatchEvent(new Event(MODELS_DIR_CHANGED_EVENT))} />
    </>
  )
}
