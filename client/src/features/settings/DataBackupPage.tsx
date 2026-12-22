// 设置 →「数据与备份」：存什么、存多久，以及备份与迁移。
// 原来都在常规页的最下面，各占一张卡片；这些设置一般只设一次，和每天要用的麦克风、快捷键混在一起反而难找。

import { useEffect, useState } from 'react'
import { History, HardDriveDownload } from 'lucide-react'
import { Select } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { getSetting, setSetting } from '@/services/store'
import type { TranslationKey } from '@/i18n'
import { useT } from '@/i18n/useT'
import BackupSection from './BackupSection'
import WebDavSection from './WebDavSection'
import { SettingsGroup, SettingsPage, SettingsRow } from './SettingsLayout'
import { ClearDataRow } from './ClearDataRow'

/** 音频保留的下拉值：'off' 对应 audioRetentionEnabled=false，数字是保留天数（-1 = 永久） */
type AudioRetentionChoice = 'off' | '7' | '30' | '90' | '-1'

const AUDIO_OPTIONS = [
  { value: 'off', labelKey: 'settings.audio.off' },
  { value: '7', labelKey: 'settings.retention.7d' },
  { value: '30', labelKey: 'settings.retention.1m' },
  { value: '90', labelKey: 'settings.retention.3m' },
  { value: '-1', labelKey: 'settings.retention.forever' },
] as const satisfies readonly { value: AudioRetentionChoice; labelKey: TranslationKey }[]

const LOG_OPTIONS = [
  { value: '7', labelKey: 'settings.retention.7d' },
  { value: '15', labelKey: 'settings.retention.15d' },
  { value: '30', labelKey: 'settings.retention.1m' },
  { value: '90', labelKey: 'settings.retention.3m' },
] as const satisfies readonly { value: string; labelKey: TranslationKey }[]

export default function DataBackupPage() {
  const t = useT()
  const [historyEnabled, setHistoryEnabled] = useState(true)
  const [audioRetentionEnabled, setAudioRetentionEnabled] = useState(true)
  const [audioRetentionDays, setAudioRetentionDays] = useState(-1)
  const [logRetentionDays, setLogRetentionDays] = useState(30)
  // 读回之前控件先隐藏、不带过渡（pitfalls 11 的 ready / animate 两个标志）
  const [ready, setReady] = useState(false)
  const [animate, setAnimate] = useState(false)

  useEffect(() => {
    let cancelled = false
    // 每项自带 catch：Promise.all 一项失败就会提前放行 ready，其余项还没回来
    void (async () => {
      const [history, retention, audioDays, logDays] = await Promise.all([
        getSetting('historyEnabled', true).catch(() => true),
        getSetting('audioRetentionEnabled', true).catch(() => true),
        getSetting('audioRetentionDays', -1).catch(() => -1),
        getSetting('logRetentionDays', 30).catch(() => 30),
      ])
      if (cancelled) return
      setHistoryEnabled(Boolean(history))
      setAudioRetentionEnabled(Boolean(retention))
      const ad = Number(audioDays)
      if (ad === 7 || ad === 30 || ad === 90 || ad === -1) setAudioRetentionDays(ad)
      const ld = Number(logDays)
      if (ld === 7 || ld === 15 || ld === 30 || ld === 90) setLogRetentionDays(ld)
      setReady(true)
      requestAnimationFrame(() => requestAnimationFrame(() => { if (!cancelled) setAnimate(true) }))
    })()
    return () => { cancelled = true }
  }, [])

  const toggleHistory = async () => {
    const next = !historyEnabled
    setHistoryEnabled(next)
    await setSetting('historyEnabled', next)
  }

  // 「不保留」和保留天数原来是一个开关加一排分段按钮，合成一个下拉：
  // 选「不保留」只关开关、不动天数，重新打开时回到用户上次选的时长。
  const handleAudioChange = async (choice: AudioRetentionChoice) => {
    if (choice === 'off') {
      setAudioRetentionEnabled(false)
      await setSetting('audioRetentionEnabled', false)
      return
    }
    const days = Number(choice)
    setAudioRetentionEnabled(true)
    setAudioRetentionDays(days)
    await Promise.all([
      setSetting('audioRetentionEnabled', true),
      setSetting('audioRetentionDays', days),
    ])
  }

  const handleLogChange = async (value: string) => {
    const days = Number(value)
    setLogRetentionDays(days)
    await setSetting('logRetentionDays', days)
  }

  const audioChoice: AudioRetentionChoice = audioRetentionEnabled ? (String(audioRetentionDays) as AudioRetentionChoice) : 'off'

  return (
    <SettingsPage title={t('settingsNav.data')}>
      <SettingsGroup icon={History} title={t('settings.groups.retention')}>
        <SettingsRow
          titleId="history-enabled-label"
          title={t('settings.history.title')}
          description={t('settings.history.desc')}
          control={<Switch checked={historyEnabled} onChange={() => void toggleHistory()} labelledBy="history-enabled-label" noAnimation={!animate} hidden={!ready} />}
        />
        {/* 录音挂在历史记录上（AudioArchiveService 两个开关都开才存），关掉历史记录时这一行没有意义 */}
        {historyEnabled && (
          <SettingsRow
            titleId="audio-retention-label"
            title={t('settings.audio.title')}
            description={t('settings.audio.desc')}
            wideControl
            hideControl={!ready}
            control={(
              <Select
                size="sm"
                value={audioChoice}
                onChange={(value) => void handleAudioChange(value as AudioRetentionChoice)}
                options={AUDIO_OPTIONS.map((opt) => ({ value: opt.value, label: t(opt.labelKey) }))}
                labelledBy="audio-retention-label"
                menuAlign="end"
                className="w-full"
              />
            )}
          />
        )}
        <ClearDataRow />
        <SettingsRow
          titleId="log-retention-label"
          title={t('settings.log.title')}
          description={t('settings.log.desc')}
          wideControl
          hideControl={!ready}
          control={(
            <Select
                size="sm"
              value={String(logRetentionDays)}
              onChange={(value) => void handleLogChange(value)}
              options={LOG_OPTIONS.map((opt) => ({ value: opt.value, label: t(opt.labelKey) }))}
              labelledBy="log-retention-label"
              menuAlign="end"
              className="w-full"
            />
          )}
        />
      </SettingsGroup>

      <SettingsGroup icon={HardDriveDownload} title={t('backup.title')}>
        <BackupSection />
        <WebDavSection />
      </SettingsGroup>
    </SettingsPage>
  )
}
