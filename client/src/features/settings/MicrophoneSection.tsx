import { useMemo } from 'react'
import { Mic } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/select'
import { buildMicOptions } from './utils'
import type { TranslationKey } from '@/i18n'
import { useT } from '@/i18n/useT'

export type MicVolumeLevel = 'idle' | 'silent' | 'low' | 'normal'

/** 存 key 而不是文案：这是模块级常量，只求值一次，存好的中文串切语言时不会变。 */
const VOLUME_CONFIG: Record<MicVolumeLevel, { labelKey: TranslationKey | null; color: string; descKey: TranslationKey | null }> = {
  idle: { labelKey: null, color: '', descKey: null },
  silent: { labelKey: 'mic.level.silent', color: 'text-destructive', descKey: 'mic.level.silentDesc' },
  low: { labelKey: 'mic.level.low', color: 'text-warning-strong', descKey: 'mic.level.lowDesc' },
  normal: { labelKey: 'mic.level.normal', color: 'text-success-strong', descKey: 'mic.level.normalDesc' },
}

/**
 * 「录音」组的第一行：麦克风。
 *
 * 和组里别的行不一样，它不挤在右侧那一列里，而是下拉框占满整行（用户 2026-12 要求「展示得宽一点」）：
 * 设备名常常很长（`耳机 (Plantronics Blackwire 5220 Series)`），塞进 14rem 的列里只剩半截，
 * 而这一行恰恰是用户来认设备的地方。测试时波形也铺满整行，和下拉框一样宽。
 */
export default function MicrophoneSection({
  mics,
  selectedMic,
  testing,
  volumeLevel,
  errorMessage,
  onCanvasRef,
  onMicChange,
  onTestMic,
  virtualDefaultNote,
  autoDeviceName,
}: {
  /** 系统默认是虚拟声卡、录音会改用别的麦克风时的说明；空串不显示 */
  virtualDefaultNote?: string
  /** 自动选择时录音实际会用的设备名（跳过了虚拟声卡时和系统默认不同）；空串 = 按系统默认显示 */
  autoDeviceName?: string
  mics: MediaDeviceInfo[]
  selectedMic: string
  testing: boolean
  volumeLevel: MicVolumeLevel
  errorMessage?: string
  onCanvasRef: (node: HTMLCanvasElement | null) => void
  onMicChange: (deviceId: string) => void
  onTestMic: () => void
}) {
  const t = useT()
  const micOptions = useMemo(() => {
    const options = buildMicOptions(mics, selectedMic, {
      systemDefault: t('mic.systemDefault'),
      systemDefaultWith: (deviceName) => t('mic.systemDefaultWith', { device: deviceName }),
      unnamed: (idPrefix) => t('mic.unnamed', { id: idPrefix }),
      unavailable: t('mic.unavailable'),
    })
    // 「自动选择」后面括号里写录音真正会用的那个：系统默认是虚拟声卡时，录音会换成真实麦克风，
    // 这时还写系统默认的名字，括号里就是一个录音根本不会用的设备。
    if (autoDeviceName && options[0]?.value === '') {
      const label = t('mic.systemDefaultWith', { device: autoDeviceName })
      options[0] = { ...options[0], label, title: label }
    }
    return options
  }, [mics, selectedMic, autoDeviceName, t])

  const vol = VOLUME_CONFIG[volumeLevel]

  return (
    // 标准的一行：名称和说明在左，下拉框和「测试」在右（用户 2026-12-20 在对比页上选的方案 B）。
    // 原来下拉框单独占一整行，和这一页别的行排法不一样。下拉框比别的行宽：设备名普遍很长，
    // 放不下的截断，列表里和悬停提示能看到全名。2026-12-21 按钮从「测试麦克风」缩成图标 +「测试」，
    // 省出来的宽度给了下拉框（260 → 320px）；再宽左边的说明会被挤成两行。
    <div className="py-3.5">
      {/* 放不下就换行：窗口缩到 800 时右边两个控件占掉整行，左边不设最小宽度的话，
          「麦克风」和说明会被挤成一字一行（2026-12-22）。lg 以下正好放不下，右边那组就占满一整行。 */}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="min-w-[12rem] flex-1">
          <p id="mic-section-heading" className="text-sm font-medium leading-5">{t('mic.title')}</p>
          <p className="mt-1 text-note text-muted-foreground">
            {virtualDefaultNote || t('mic.desc')}
          </p>
        </div>
        <div className="flex w-full items-center gap-2 lg:w-auto lg:shrink-0">
          {/* 读屏的名字由 labelledBy 指向这一行的标题 */}
          <Select
            value={selectedMic}
            onChange={onMicChange}
            options={micOptions}
            labelledBy="mic-section-heading"
            menuAlign="end"
            className="min-w-0 flex-1 lg:w-[320px] lg:flex-none"
          />
          <Button variant="outline" onClick={onTestMic} disabled={testing} className="shrink-0">
            <Mic className="h-3.5 w-3.5" aria-hidden />
            {testing ? t('mic.testing') : t('mic.test')}
          </Button>
        </div>
      </div>

      {testing && (
        // 波形和结果居中排在一条里（以前就是居中的；左对齐时整条右半边是空的，用户 2026-12 指出）
        <div className="mt-3 flex flex-col items-center gap-1.5 rounded-lg bg-panel px-3 py-2.5">
          {/* 波形是固定 24 根条（waveform.ts），画布拉宽只会把条拉变形，所以保持原尺寸 */}
          <canvas
            ref={onCanvasRef}
            width={160}
            height={32}
            style={{ width: '160px', height: '32px' }}
          />
          {/* 固定占一行高度：结果 0.5 秒后才出来，不占位的话这一条会跳一下 */}
          <p className="min-h-4 text-center text-xs" aria-live="polite">
            {volumeLevel !== 'idle' && (
              <>
                <span className={`font-medium ${vol.color}`}>{vol.labelKey ? t(vol.labelKey) : ''}</span>
                <span className="ml-2 text-muted-foreground">{vol.descKey ? t(vol.descKey) : ''}</span>
              </>
            )}
          </p>
        </div>
      )}

      {errorMessage && !testing && (
        <p className="mt-2 text-xs text-destructive">{errorMessage}</p>
      )}
    </div>
  )
}
