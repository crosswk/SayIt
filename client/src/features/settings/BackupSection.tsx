import { useEffect, useMemo, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Check, Download, FolderOpen, Loader2, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip } from '@/components/ui/tooltip'
import { SettingsRow } from './SettingsLayout'
import {
  ConfigExportDialog,
  ConfigImportDialog,
  FullImportConfirmDialog,
  ImportDoneDialog,
} from './ConfigTransferDialogs'
import {
  exportConfigFile,
  exportFullFile,
  inspectConfigImport,
  pickImportFile,
  runImport,
  restartApp,
  onBackupExportProgress,
  type BackupExportProgress,
  type ConfigExportSelection,
  type ConfigImportPreview,
} from '@/services/backup'
import { formatBytes } from '@/lib/utils'
import type { TranslationKey } from '@/i18n'
import { useT } from '@/i18n/useT'

type ImportKind = 'config' | 'full'

type ImportConfirmation =
  | { kind: 'config'; path: string; preview: ConfigImportPreview }
  | { kind: 'full'; path: string }

type BusyAction = 'exportConfig' | 'exportFull' | 'importConfig' | 'importFull' | null

const phaseLabelKeys: Record<BackupExportProgress['phase'], TranslationKey> = {
  preparing: 'backup.status.preparing',
  packingData: 'backup.status.packingData',
  packingAudio: 'backup.status.packingAudio',
  finalizing: 'backup.status.finalizing',
  completed: 'backup.status.completed',
  failed: 'backup.status.failed',
}

function SavedPath({
  label,
  path,
  onOpen,
  success = false,
}: {
  label: string
  path: string
  onOpen: () => void
  success?: boolean
}) {
  const t = useT()
  return (
    <div className={`mt-2 flex min-w-0 items-center gap-2 rounded-md px-3 py-2 text-xs ${success ? 'bg-success/10 text-success' : 'bg-muted/50 text-muted-foreground'}`}>
      {success && <Check className="h-3.5 w-3.5 shrink-0" />}
      <span className="shrink-0">{label}</span>
      <span className="min-w-0 flex-1 truncate text-foreground/80" title={path}>{path}</span>
      <Tooltip content={t('backup.openFolder')}>
        <button
          type="button"
          onClick={onOpen}
          aria-label={t('backup.openFolder')}
          className="shrink-0 rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <FolderOpen className="h-3.5 w-3.5" />
        </button>
      </Tooltip>
    </div>
  )
}

function ExportProgress({ progress }: { progress: BackupExportProgress }) {
  const t = useT()
  const percent = Math.max(0, Math.min(100, progress.percent))
  const detail = progress.phase === 'packingAudio' && progress.totalFiles > 0
    ? t('backup.fileProgress', {
      done: progress.processedFiles,
      total: progress.totalFiles,
      doneBytes: formatBytes(progress.processedBytes),
      totalBytes: formatBytes(progress.totalBytes),
    })
    : progress.currentFile || t('backup.pleaseWait')

  return (
    <div className="mt-3 rounded-md border border-border bg-muted/30 px-3 py-2.5">
      <div className="flex items-center justify-between gap-3 text-xs">
        <span className="font-medium text-foreground">{t(phaseLabelKeys[progress.phase])}</span>
        <span className="tabular-nums text-muted-foreground">{Math.round(percent)}%</span>
      </div>
      <div
        className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label={t('backup.fullProgressAria')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(percent)}
      >
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-200"
          style={{ width: `${percent}%` }}
        />
      </div>
      <p className="mt-1.5 truncate text-xs text-muted-foreground" title={detail}>{detail}</p>
      <p className="mt-1 truncate text-[11px] text-muted-foreground/80" title={progress.filePath}>
        {t('backup.savedTo', { path: progress.filePath })}
      </p>
    </div>
  )
}

export default function BackupSection() {
  const t = useT()
  const [busyAction, setBusyAction] = useState<BusyAction>(null)
  const [configPath, setConfigPath] = useState('')
  const [fullPath, setFullPath] = useState('')
  const [fullProgress, setFullProgress] = useState<BackupExportProgress | null>(null)
  const [configExportOpen, setConfigExportOpen] = useState(false)
  // 导入确认（配置先预检并展示变更；全部数据保持覆盖确认）
  const [importConfirm, setImportConfirm] = useState<ImportConfirmation | null>(null)
  // 导入成功后展示提示并自动重启
  const [importDone, setImportDone] = useState(false)
  // 导出/导入的错误提示，改为应用内内联横幅
  const [actionError, setActionError] = useState('')

  useEffect(() => {
    const unlisten = onBackupExportProgress((progress) => {
      setFullProgress(progress)
      if (progress.filePath) setFullPath(progress.filePath)
    })
    return () => { void unlisten.then((fn) => fn()) }
  }, [])

  const isBusy = busyAction !== null
  const fullExportRunning = fullProgress?.status === 'running'
  const fullProgressError = useMemo(
    () => fullProgress?.status === 'failed' ? fullProgress.error || t('backup.unknownError') : '',
    [fullProgress, t],
  )

  const revealFile = (filePath: string) => {
    void invoke('reveal_file_in_folder', { filePath })
  }

  const handleExportConfig = async (selection: ConfigExportSelection) => {
    setConfigExportOpen(false)
    setBusyAction('exportConfig')
    setActionError('')
    try {
      const result = await exportConfigFile(selection)
      if (result.filePath) setConfigPath(result.filePath)
    } catch (error) {
      setActionError(t('backup.exportFailed', { message: String(error) }))
    } finally {
      setBusyAction(null)
    }
  }

  const handleExportFull = async () => {
    setBusyAction('exportFull')
    setActionError('')
    setFullProgress(null)
    try {
      const result = await exportFullFile()
      if (result.filePath) setFullPath(result.filePath)
    } catch (error) {
      setActionError(t('backup.exportFailed', { message: String(error) }))
    } finally {
      setBusyAction(null)
    }
  }

  // 第一步：选文件。按扩展名分：.zip 是全部数据（沿用覆盖确认），其余当配置文件，
  // 先自动识别并计算变更预览。
  const handleImport = async () => {
    setBusyAction('importConfig')
    setActionError('')
    try {
      const path = await pickImportFile()
      if (!path) return
      const kind: ImportKind = path.toLowerCase().endsWith('.zip') ? 'full' : 'config'
      if (kind === 'config') {
        const preview = await inspectConfigImport(path)
        setImportConfirm({ kind, path, preview })
      } else {
        setImportConfirm({ kind, path })
      }
    } catch (error) {
      setActionError(t('backup.importFailed', { message: String(error) }))
    } finally {
      setBusyAction(null)
    }
  }

  // 第二步：确认覆盖后执行导入，成功则展示提示并自动重启
  const confirmImport = async () => {
    if (!importConfirm) return
    const { kind, path } = importConfirm
    const importToken = importConfirm.kind === 'config'
      ? importConfirm.preview.importToken
      : undefined
    setImportConfirm(null)
    setBusyAction(kind === 'config' ? 'importConfig' : 'importFull')
    setActionError('')
    try {
      await runImport(kind, path, importToken)
      setImportDone(true)
      // 略作停留让用户看到提示，再自动重启使更改生效
      setTimeout(() => { void restartApp() }, 1500)
    } catch (error) {
      setActionError(t('backup.importFailed', { message: String(error) }))
      setBusyAction(null)
    }
  }

  const exporting = busyAction === 'exportConfig' || busyAction === 'exportFull'
  const importing = busyAction === 'importConfig' || busyAction === 'importFull'

  // 原来「配置」「全部数据」各一行、各一对导出 / 导入按钮，四个按钮看着像四件事（用户 2026-12 嫌复杂）。
  // 现在只有一行：导出时在弹窗里选导出什么；导入按文件类型自己分（.json = 配置，.zip = 全部数据）。
  // 弹窗不走 portal，和这一行包在同一个元素里，免得被面板的分隔线当成一行。
  return (
    <div>
      <SettingsRow
        title={t('backup.rowTitle')}
        description={t('backup.rowDesc')}
        control={(
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" className="h-7 gap-1.5 px-2.5 text-xs" onClick={() => setConfigExportOpen(true)} disabled={isBusy}>
              {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              {exporting ? t(busyAction === 'exportFull' ? 'backup.packing' : 'backup.exporting') : t('backup.export')}
            </Button>
            <Button variant="outline" size="sm" className="h-7 gap-1.5 px-2.5 text-xs" onClick={() => void handleImport()} disabled={isBusy}>
              {importing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              {importing ? t('backup.importing') : t('backup.import')}
            </Button>
          </div>
        )}
      >
        {configPath || (fullExportRunning && fullProgress) || (fullProgress?.status === 'completed' && fullPath) || fullProgressError || actionError ? (
          <>
            {configPath && (
              <SavedPath label={t('backup.savedToLabel')} path={configPath} success onOpen={() => revealFile(configPath)} />
            )}
            {fullExportRunning && fullProgress && <ExportProgress progress={fullProgress} />}
            {fullProgress?.status === 'completed' && fullPath && (
              <SavedPath label={t('backup.savedToLabel')} path={fullPath} success onOpen={() => revealFile(fullPath)} />
            )}
            {fullProgressError && (
              <div className="mt-2 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {t('backup.exportFailed', { message: fullProgressError })}
              </div>
            )}
            {actionError && (
              <div className="mt-2 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {actionError}
              </div>
            )}
          </>
        ) : null}
      </SettingsRow>

      <>
        {configExportOpen && (
          <ConfigExportDialog
            onClose={() => setConfigExportOpen(false)}
            onExport={(selection) => { void handleExportConfig(selection) }}
            onExportAll={() => { setConfigExportOpen(false); void handleExportFull() }}
          />
        )}

        {importConfirm?.kind === 'config' && (
          <ConfigImportDialog
            filePath={importConfirm.path}
            preview={importConfirm.preview}
            onClose={() => setImportConfirm(null)}
            onConfirm={() => { void confirmImport() }}
          />
        )}

        {importConfirm?.kind === 'full' && (
          <FullImportConfirmDialog
            filePath={importConfirm.path}
            onClose={() => setImportConfirm(null)}
            onConfirm={() => { void confirmImport() }}
          />
        )}

        {importDone && <ImportDoneDialog />}
      </>
    </div>
  )
}
