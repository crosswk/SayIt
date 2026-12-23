// 设置 →「常规」：录音、快捷键、文字插入、通用四组。
// 历史记录、音频 / 日志保留和备份在「数据与备份」页（DataBackupPage.tsx）。

import * as bridge from '@/services/bridge'
import { refreshPTTSetting } from '@/services/webviewKeyboardFallback'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ClipboardPaste, Info, Keyboard, Languages, Mic, Settings2, ShieldCheck } from 'lucide-react'
import LanguageVariantRow from './LanguageVariantRow'
import { Tooltip } from '@/components/ui/tooltip'
import { Select } from '@/components/ui/select'
import { listMicrophones, normalizeSelectedMicId } from '@/services/audio'
import { migrateSelectedMicToNative, openNativeLevelMeter, usesNativeCapture } from '@/services/nativeCapture'
import { resolveMicPlan, type MicPlan } from '@/services/micRouting'
import { refreshRecorderSettings } from '@/services/recorder'
import { getPresetShortcuts, getSetting, setSetting } from '@/services/store'
import { drawBars, resetWaveform } from '@/services/waveform'
import { Switch } from '@/components/ui/switch'
import AppSection from './AppSection'
import DirectInsertAppsRow from './DirectInsertAppsRow'
import { SettingsGroup, SettingsPage, SettingsRow } from './SettingsLayout'
import MicrophoneSection from './MicrophoneSection'
import type { MicVolumeLevel } from './MicrophoneSection'
import { ComboShortcutInput } from './ShortcutInputs'
import VoiceActionsSection from './VoiceActionsSection'
import { voiceActionShortcutConflict } from '@/services/voiceActions/shortcutConflicts'
import { t, type LanguagePreference, type TranslationKey } from '@/i18n'
import { useT } from '@/i18n/useT'
import { getLanguagePreference, switchLanguage } from '@/stores/language'
import { IS_MAC } from '@/lib/platform'
import { shortcutsCollide } from '@/lib/shortcutKeys'
import { MacPermissionsPanel } from '@/components/MacPermissionsPanel'

/** 语言名一律用该语言自己的写法（English / 简体中文），不做翻译 —— 看不懂当前
 *  界面语言的人，正是靠认出自己的语言名才能切回去的。 */
const LANGUAGE_OPTIONS = [
  { value: 'auto', labelKey: 'language.auto' },
  { value: 'zh-CN', labelKey: 'language.zhCN' },
  { value: 'en', labelKey: 'language.en' },
] as const satisfies readonly { value: LanguagePreference; labelKey: TranslationKey }[]

function ShortcutLabel({ label, help }: { label: string; help: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span>{label}</span>
      <Tooltip variant="light" content={help}>
        <Info
          aria-label={t('settings.helpAria', { label })}
          className="h-3.5 w-3.5 shrink-0 cursor-help text-faint transition-colors hover:text-muted-foreground"
        />
      </Tooltip>
    </span>
  )
}

export default function GeneralSettingsPage() {
  const t = useT()
  const [languagePreference, setLanguagePreference] = useState<LanguagePreference>('auto')
  const [autoLaunch, setAutoLaunch] = useState(false)
  const [mics, setMics] = useState<MediaDeviceInfo[]>([])
  const [selectedMic, setSelectedMic] = useState('')
  /** 跟随系统默认时录音实际会用哪个设备（系统默认是虚拟声卡时会换掉，见 micRouting.ts） */
  const [micPlan, setMicPlan] = useState<MicPlan | null>(null)
  const [testing, setTesting] = useState(false)
  const [volumeLevel, setVolumeLevel] = useState<MicVolumeLevel>('idle')
  const [micError, setMicError] = useState('')
  const [muteSystemAudio, setMuteSystemAudio] = useState(false)
  const [protectClipboard, setProtectClipboard] = useState(true)
  const [handsFreeKey, setHandsFreeKey] = useState('AltRight')
  const [readySoundEnabled, setReadySoundEnabled] = useState(true)
  // 读到已保存值之前，开关先隐藏、不放动画：避免「默认值 → 已保存值」闪一下
  const [ready, setReady] = useState(false)
  // animate 与 ready 分开：ready 决定何时显示，animate 决定何时允许过渡。
  // 若在揭开/赋值的同一帧就把 transition 加回来，按 CSS 规范浏览器会认为
  // 「有过渡且值变了」，于是把「默认值→已保存值」真的动画一遍（看起来就是闪一下）。
  // 所以揭开那一帧仍不带过渡，隔两帧待值稳定后才开过渡。
  const [animate, setAnimate] = useState(false)

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const animRef = useRef<number>(0)

  useEffect(() => {
    let cancelled = false
    // 开关类设置：先把值全部取回，再在同一个同步块里一次性落值 + 置 ready，让 React
    // 合成一次渲染 —— 不存在「已显示但值还没到」的中间态（那正是开关闪一下的成因）。
    // 每项自带 catch 兜底：Promise.all 是 fail-fast，只要一项 reject 就会在其余项
    // 还没回来时提前放行 ready。也不用 rAF，避免 setReady 与赋值分到不同批次。
    void (async () => {
      const [launch, mute, clip, readySound, language] = await Promise.all([
        bridge.getAutoLaunch().catch(() => false),
        getSetting('muteSystemAudioWhileRecording', false).catch(() => false),
        getSetting('protectClipboard', true).catch(() => true),
        getSetting('readySoundEnabled', true).catch(() => true),
        getLanguagePreference().catch(() => 'auto' as LanguagePreference),
      ])
      if (cancelled) return
      setAutoLaunch(Boolean(launch))
      setMuteSystemAudio(Boolean(mute))
      setProtectClipboard(Boolean(clip))
      setReadySoundEnabled(Boolean(readySound))
      setLanguagePreference(language)
      setReady(true)
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (!cancelled) setAnimate(true)
      }))
    })()
    // 存量数据里有 `selectedMic = "default"`（老版本的下拉把 Chromium 的伪设备也列
    // 出来，用户点了它）。伪设备已经不在设备列表里，不折成空串的话下拉找不到选中项、
    // 显示成"没有选择麦克风"。折完写回一次，否则录音那侧读到的仍是旧值。
    // macOS：老版本存的是 WebKit 的 deviceId，先换成 CoreAudio UID（见 migrateSelectedMicToNative）
    migrateSelectedMicToNative().then(async (raw) => {
      if (cancelled) return
      const normalized = normalizeSelectedMicId(raw)
      setSelectedMic(normalized)
      if (typeof raw === 'string' && raw !== normalized) {
        await setSetting('selectedMic', normalized)
        await refreshRecorderSettings()
      }
    }).catch(() => { })
    getSetting('shortcutHandsFree', 'AltRight').then((value) => setHandsFreeKey(value as string))
    listMicrophones().then(setMics).catch(() => { })
    return () => { cancelled = true }
  }, [])

  // 设备列表到位后算一遍录音会用哪个麦克风：设置页的说明和「测试麦克风」都要跟录音走同一条判断
  useEffect(() => {
    if (mics.length === 0) return
    let cancelled = false
    resolveMicPlan(selectedMic, { webDevices: mics })
      .then(({ plan }) => { if (!cancelled) setMicPlan(plan) })
      .catch(() => { })
    return () => { cancelled = true }
  }, [mics, selectedMic])

  // 先切内存里的语言让界面立刻响应，再落库。失败时把选中项回滚到真实的持久化值，
  // 不留「按钮已高亮但其实没保存」这种假成功。
  const handleLanguageChange = async (next: LanguagePreference) => {
    const previous = languagePreference
    setLanguagePreference(next)
    try {
      await switchLanguage(next)
    } catch {
      setLanguagePreference(previous)
      await switchLanguage(previous).catch(() => { })
    }
    // 托盘菜单（以及 mac 的顶部应用菜单）是原生的，不会跟着网页换语言，要让 Rust 改文字
    void bridge.refreshNativeMenus().catch(() => { })
  }
  const toggleAutoLaunch = async () => { const next = !autoLaunch; setAutoLaunch(next); await bridge.setAutoLaunch(next) }
  const handleMicChange = async (deviceId: string) => { setSelectedMic(deviceId); await setSetting('selectedMic', deviceId); await refreshRecorderSettings() }
  const toggleMuteSystemAudio = async () => { const next = !muteSystemAudio; setMuteSystemAudio(next); await setSetting('muteSystemAudioWhileRecording', next); await refreshRecorderSettings() }
  const toggleProtectClipboard = async () => { const next = !protectClipboard; setProtectClipboard(next); await setSetting('protectClipboard', next); await refreshRecorderSettings() }
  const toggleReadySound = async () => { const next = !readySoundEnabled; setReadySoundEnabled(next); await setSetting('readySoundEnabled', next); await refreshRecorderSettings() }
  const handleHandsFreeChange = async (value: string) => { setHandsFreeKey(value); await setSetting('shortcutHandsFree', value); bridge.notifyShortcutsChanged(); refreshPTTSetting() }


  // 应用内部快捷键互斥：免提、预设切换、AI 整理开关、翻译 / 随便问绑同一个键，
  // 两个功能会同时被触发。提交前拦下来，而不是等用户按了才发现行为诡异。
  // 独立的「按住说话」键 0.2.8 起并入免提键（按住免提键说话），这里不再有它。
  const validateHandsFree = useCallback(async (value: string) => {
    if (!value) return null
    const presetShortcuts = await getPresetShortcuts()
    if (Object.values(presetShortcuts).includes(value)) return t('settings.shortcuts.conflictPreset')
    return voiceActionShortcutConflict((existing) => shortcutsCollide(existing, value))
  }, [])

  const drawWaveform = useCallback((analyser: AnalyserNode) => {
    const canvas = canvasRef.current; if (!canvas) return
    const context = canvas.getContext('2d'); if (!context) return
    const draw = () => { drawBars(context, analyser, canvas.width, canvas.height); animRef.current = requestAnimationFrame(draw) }
    draw()
  }, [])

  const testMic = async () => {
    if (testing) return; setTesting(true); setVolumeLevel('idle'); setMicError('')
    try {
      // 跟随系统默认、而默认是虚拟声卡时，测的应该是录音真正会用的那个麦克风
      const testDeviceId = selectedMic || (micPlan?.reason === 'virtual_avoided' ? micPlan.deviceId : '')
      let analyser: AnalyserNode
      let close: () => void
      if (usesNativeCapture()) {
        // macOS 录音走原生采集，测的也得是这一路
        ({ analyser, close } = await openNativeLevelMeter(testDeviceId || undefined))
      } else {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: testDeviceId ? { deviceId: { exact: testDeviceId } } : true })
        const context = new AudioContext(); const source = context.createMediaStreamSource(stream)
        analyser = context.createAnalyser(); analyser.fftSize = 256; analyser.smoothingTimeConstant = 0.7
        source.connect(analyser)
        close = () => { stream.getTracks().forEach((t) => t.stop()); void context.close() }
      }
      resetWaveform(); drawWaveform(analyser)

      // 音量检测：每 500ms 采样一次，取 5 秒内的峰值 RMS 判断级别
      const dataArray = new Float32Array(analyser.frequencyBinCount)
      let peakRms = 0
      let sawNonZeroSignal = false
      const volumeCheckId = setInterval(() => {
        analyser.getFloatTimeDomainData(dataArray)
        let sum = 0
        for (let i = 0; i < dataArray.length; i++) {
          const v = dataArray[i]
          sum += v * v
          if (v !== 0) sawNonZeroSignal = true
        }
        const rms = Math.sqrt(sum / dataArray.length)
        if (rms > peakRms) peakRms = rms
        // 「没有声音」必须严格等于整段全 0；只要出现任何非零输入，就至少是声音偏低。
        if (!sawNonZeroSignal) setVolumeLevel('silent')
        else if (peakRms < 0.02) setVolumeLevel('low')
        else setVolumeLevel('normal')
      }, 500)

      setTimeout(() => {
        clearInterval(volumeCheckId)
        cancelAnimationFrame(animRef.current)
        close(); setTesting(false)
      }, 5000)
    } catch (err) {
      // 网页采集报的是 DOMException，原生采集报的是带同名 name 的 Error（见 toCaptureError）
      const errName = err instanceof Error || err instanceof DOMException ? err.name : ''
      const msg = errName === 'NotFoundError'
        ? t('mic.error.notFound')
        : errName === 'NotAllowedError'
          ? t('mic.error.denied')
          : t('mic.error.failed')
      setMicError(msg)
      setTesting(false); setVolumeLevel('idle')
    }
  }

  return (
    <SettingsPage title={t('settingsNav.general')}>
      {/* macOS：辅助功能 / 麦克风授权。没有它们热键和插字都用不了，所以排在前面 */}
      {IS_MAC && (
        <SettingsGroup icon={ShieldCheck} title={t('settings.macPermissions.title')}>
          <div className="py-3">
            <MacPermissionsPanel compact />
          </div>
        </SettingsGroup>
      )}

      {/* ⚠ 组说明是「按 Esc 能取消」在整个界面上的**唯一**出处 —— 悬浮窗上那行提示已经
          去掉了（见 overlay/Overlay.tsx 的 thinking 分支）。删掉这句，这个能力就没有
          任何地方告诉用户了。
          录音上限不在这里讲 —— 最后一分钟悬浮窗会显示剩余时间、到点自动结束，界面自己会说。
          「录音也不会保留」要写明：取消和「录了但没出字」在用户眼里很容易混。
          「录音或识别处理」是两个阶段，别连写 —— Esc 在两个阶段都能按。 */}
      <SettingsGroup icon={Keyboard} title={t('settings.groups.shortcuts')} description={t('settings.shortcuts.escHint')}>
        {/* 独立的「按住说话」键 0.2.8 起并入这个键：短按开关，按住说、松开即停（issue #110）。
            这个行为固定开着、没有设置项（用户 2026-12 定），用法写在说明和 ⓘ 里。 */}
        <ComboShortcutInput
          layout="row"
          value={handsFreeKey}
          onChange={handleHandsFreeChange}
          validate={validateHandsFree}
          allowCtrlWin="recommend"
          label={<ShortcutLabel label={t('settings.shortcuts.handsFree')} help={t(IS_MAC ? 'settings.shortcuts.handsFreeHelpMac' : 'settings.shortcuts.handsFreeHelp')} />}
          description={t('settings.shortcuts.handsFreeDesc')}
        />
        {/* 语音翻译 / 随便问：设了快捷键就是开启，没设时是「添加快捷键」的空位。
            「AI 整理快捷键」0.2.8 去掉了（用户 2026-12 定）：标题栏和托盘里都有开关，Rust 启动时清掉存量值（main.rs） */}
        <VoiceActionsSection />
      </SettingsGroup>

      {/* 录音排在快捷键后面（用户 2026-12-19 改的；之前定过麦克风排最前）：快捷键是每天都要看的，麦克风一般选一次就不动了。 */}
      <SettingsGroup icon={Mic} title={t('settings.groups.recording')}>
        <MicrophoneSection mics={mics} selectedMic={selectedMic} testing={testing} volumeLevel={volumeLevel}
          virtualDefaultNote={!selectedMic && micPlan?.reason === 'virtual_avoided'
            ? t('mic.virtualDefaultNote', { virtual: micPlan.avoidedName, device: micPlan.chosenName })
            : ''}
          autoDeviceName={!selectedMic && micPlan?.reason === 'virtual_avoided' ? micPlan.chosenName : ''}
          onCanvasRef={(node) => { canvasRef.current = node }} onMicChange={handleMicChange} onTestMic={testMic} errorMessage={micError} />
        <SettingsRow
          titleId="ready-sound-label"
          title={t('settings.prefs.readySound')}
          description={t('settings.prefs.readySoundDesc')}
          control={<Switch checked={readySoundEnabled} onChange={() => void toggleReadySound()} labelledBy="ready-sound-label" noAnimation={!animate} hidden={!ready} />}
        />
        <SettingsRow
          titleId="mute-system-audio-label"
          title={t('settings.prefs.muteSystemAudio')}
          description={t('settings.prefs.muteSystemAudioDesc')}
          control={<Switch checked={muteSystemAudio} onChange={() => void toggleMuteSystemAudio()} labelledBy="mute-system-audio-label" noAnimation={!animate} hidden={!ready} />}
        />
      </SettingsGroup>

      <SettingsGroup icon={ClipboardPaste} title={t('settings.groups.insert')}>
        <SettingsRow
          titleId="protect-clipboard-label"
          title={t('settings.prefs.protectClipboard')}
          description={t('settings.prefs.protectClipboardDesc')}
          control={<Switch checked={protectClipboard} onChange={() => void toggleProtectClipboard()} labelledBy="protect-clipboard-label" noAnimation={!animate} hidden={!ready} />}
        />
        <DirectInsertAppsRow />
      </SettingsGroup>

      {/* 语言放在后面（用户 2026-12 定）：一般只设一次，不必占着第一屏。分组照 Typeless：界面语言 + 语言变体。
          这一行自己走 t()，切换后标题跟着变，用户能立刻确认生效了。 */}
      <SettingsGroup icon={Languages} title={t('settings.groups.language')}>
        <SettingsRow
          titleId="ui-language-label"
          title={t('settings.general.language.title')}
          description={t('settings.general.language.hint')}
          wideControl
          hideControl={!ready}
          control={(
            <Select
              size="sm"
              value={languagePreference}
              onChange={(value) => void handleLanguageChange(value as LanguagePreference)}
              options={LANGUAGE_OPTIONS.map((opt) => ({ value: opt.value, label: t(opt.labelKey) }))}
              labelledBy="ui-language-label"
              menuAlign="end"
              className="w-full"
            />
          )}
        />
        {/* 原来是热词页「文本处理」里的「输出繁体中文」卡片 */}
        <LanguageVariantRow />
      </SettingsGroup>

      <SettingsGroup icon={Settings2} title={t('settings.groups.general')}>
        <AppSection autoLaunch={autoLaunch} onToggleAutoLaunch={toggleAutoLaunch} ready={ready} animate={animate} />
      </SettingsGroup>
    </SettingsPage>
  )
}
