// 设置 →「数据与备份」里的「清理」：看录音占了多少，一次清空录音或整个历史。
// 录音默认永久保留，原来看不到占了多大，要清只能在历史记录里一条条删。

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Feedback } from '@/components/ui/feedback'
import { Modal } from '@/components/ui/modal'
import { useT } from '@/i18n/useT'
import { errorDetailText } from '@/lib/errorMessages'
import * as bridge from '@/services/bridge'
import { countHistory } from '@/services/store'
import { SettingsRow } from './SettingsLayout'

type Target = 'audio' | 'history'

function formatSize(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`
  return `${Math.ceil(bytes / 1024)} KB`
}

export function ClearDataRow() {
  const t = useT()
  const [usage, setUsage] = useState<bridge.RecordingUsage | null>(null)
  const [records, setRecords] = useState(0)
  const [target, setTarget] = useState<Target | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; message: string } | null>(null)

  const refresh = useCallback(async () => {
    const [nextUsage, count] = await Promise.all([
      bridge.recordingUsage().catch(() => null),
      countHistory({}),
    ])
    setUsage(nextUsage)
    setRecords(count)
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  const clear = async () => {
    if (!target || busy) return
    setBusy(true)
    try {
      const removed = await bridge.clearRecordings(target === 'history')
      setNotice({ tone: 'success', message: t('settings.clear.done', { size: formatSize(removed.bytes) }) })
    } catch (error) {
      setNotice({ tone: 'error', message: t('settings.clear.failed', { reason: errorDetailText(error) }) })
    }
    await refresh()
    setBusy(false)
    setTarget(null)
  }

  return (
    <>
      <SettingsRow
        title={t('settings.clear.title')}
        description={usage
          ? t('settings.clear.usage', { records, files: usage.files, size: formatSize(usage.bytes) })
          : t('common.loading')}
        control={(
          <div className="flex items-center gap-2">
            <Button variant="outline" disabled={!usage?.files} onClick={() => setTarget('audio')}>{t('settings.clear.audio')}</Button>
            <Button variant="outline" disabled={records === 0} onClick={() => setTarget('history')}>{t('settings.clear.history')}</Button>
          </div>
        )}
      >
        {notice && <Feedback tone={notice.tone} message={notice.message} />}
      </SettingsRow>
      {target && (
        <Modal
          title={t(target === 'audio' ? 'settings.clear.audioTitle' : 'settings.clear.historyTitle')}
          onClose={() => setTarget(null)}
          locked={busy}
          panelClassName="w-[420px]"
        >
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            {t(target === 'audio' ? 'settings.clear.audioBody' : 'settings.clear.historyBody')}
          </p>
          <div className="mt-5 flex items-center justify-end gap-2">
            <Button variant="outline" disabled={busy} data-modal-autofocus onClick={() => setTarget(null)}>{t('common.cancel')}</Button>
            <Button variant="destructive" disabled={busy} onClick={() => void clear()}>
              {busy ? t('common.processing') : t(target === 'audio' ? 'settings.clear.audio' : 'settings.clear.history')}
            </Button>
          </div>
        </Modal>
      )}
    </>
  )
}
