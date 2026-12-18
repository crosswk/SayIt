import { useEffect, useRef, useState } from 'react'
import { Loader2, Pencil, Sparkles, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Feedback } from '@/components/ui/feedback'
import { describeProviderError } from '@/lib/errorMessages'
import { isPromptWriterAvailable, writePresetPrompt } from '@/services/promptWriter'
import { useSortable, DragHandle } from '@/components/ui/sortable'
import { Select } from '@/components/ui/select'
import {
  getBuiltinPromptPresets,
  type BuiltinPromptLanguage,
  type PromptPreset,
} from '@/services/store'
import { ComboShortcutInput, type ShortcutValidate } from './ShortcutInputs'
import { displayAccelerator } from './utils'
import { useT } from '@/i18n/useT'
import { promptPresetDisplayName } from '@/i18n/displayNames'
import { IS_MAC } from '@/lib/platform'
import type { TranslationKey } from '@/i18n'

/** 内置润色模式的一句话说明（按 id）。用户改过内置提示词也还是这个模式，说明不变。 */
const BUILTIN_PRESET_DESC: Record<string, TranslationKey> = {
  intent: 'promptPreset.builtinDesc.intent',
  faithful: 'promptPreset.builtinDesc.faithful',
  zh2en: 'promptPreset.builtinDesc.zh2en',
  casual: 'promptPreset.builtinDesc.casual',
}

export default function PromptPresetSection({
  presets,
  activePresetId,
  editingPreset,
  presetShortcuts,
  editingShortcut,
  promptLanguage,
  onSelectPreset,
  onStartEditing,
  onEditingPresetChange,
  onEditingShortcutChange,
  onCancelEditing,
  onSavePreset,
  onDeletePreset,
  onMovePreset,
  validateShortcut,
}: {
  presets: PromptPreset[]
  activePresetId: string
  editingPreset: PromptPreset | null
  presetShortcuts: Record<string, string>
  /** 编辑中的快捷键草稿。**不即时落库** —— 见下方 onEditingShortcutChange 的说明 */
  editingShortcut: string
  promptLanguage: BuiltinPromptLanguage
  onSelectPreset: (id: string) => void
  onStartEditing: (preset: PromptPreset) => void
  onEditingPresetChange: (preset: PromptPreset) => void
  /**
   * 只改草稿，保存时才写库。
   * 以前这里是即时写库的，于是：给还没保存的新模式设了快捷键再点取消，会留下一条指向
   * 不存在模式的快捷键；而且写入时为保证组合键唯一会把占用同一组合键的旧模式清掉，
   * 取消后那个旧模式的快捷键也回不来了。
   */
  onEditingShortcutChange: (accelerator: string) => void
  onCancelEditing: () => void
  onSavePreset: (preset: PromptPreset) => void
  onDeletePreset: (id: string) => void
  /** 拖拽调整自定义模式的顺序（下标是在"自定义"这一段里的下标；内置顺序固定） */
  onMovePreset: (from: number, to: number) => void
  validateShortcut?: ShortcutValidate
}) {
  const t = useT()
  const presetSortable = useSortable({ onMove: onMovePreset })
  const nameInputRef = useRef<HTMLInputElement>(null)
  const [templateId, setTemplateId] = useState('')
  const editingPresetName = editingPreset ? promptPresetDisplayName(editingPreset) : ''

  // 是否在"新建"（草稿的 id 还不在已有列表里）
  const isCreating = !!editingPreset && !presets.some((preset) => preset.id === editingPreset.id)

  // 打开表单时把焦点放到名称框。
  // 依赖**只能**是 id / builtin 这类原始值：editingPreset 每次输入都是新对象，
  // 把它列进依赖会导致每敲一个字都重新聚焦，光标从提示词框被拽回名称框。
  const editingId = editingPreset?.id ?? null
  const editingBuiltin = !!editingPreset?.builtin
  useEffect(() => {
    if (!editingId) {
      setTemplateId('')
      return
    }
    if (!editingBuiltin) nameInputRef.current?.focus()
  }, [editingId, editingBuiltin])

  const latestEditing = useRef(editingPreset)
  latestEditing.current = editingPreset

  // 「让 AI 写」：只在 AI 供应商页有一份填齐的服务时提供
  const [writerAvailable, setWriterAvailable] = useState(false)
  const [aiDescription, setAiDescription] = useState('')
  const [writing, setWriting] = useState(false)
  const [writeError, setWriteError] = useState('')
  useEffect(() => {
    let disposed = false
    const load = () => { void isPromptWriterAvailable().then((ok) => { if (!disposed) setWriterAvailable(ok) }) }
    load()
    window.addEventListener('ai-profiles-changed', load)
    return () => {
      disposed = true
      window.removeEventListener('ai-profiles-changed', load)
    }
  }, [])
  // 关掉表单再新建，描述和报错从头来
  useEffect(() => {
    setAiDescription('')
    setWriteError('')
  }, [editingId])

  const handleWritePrompt = async () => {
    const description = aiDescription.trim()
    if (!description || writing) return
    setWriting(true)
    setWriteError('')
    try {
      const prompt = await writePresetPrompt(description)
      // 写的过程中用户可能关掉了表单或换了一个在编辑：只填回同一份草稿
      if (latestEditing.current?.id === editingId && latestEditing.current) {
        onEditingPresetChange({ ...latestEditing.current, systemPrompt: prompt })
      }
    } catch (error) {
      setWriteError(describeProviderError(error).message)
    } finally {
      setWriting(false)
    }
  }

  const applyTemplate = (id: string) => {
    setTemplateId(id)
    if (!id || !editingPreset) return
    const source = presets.find((preset) => preset.id === id)
    if (source) onEditingPresetChange({ ...editingPreset, systemPrompt: source.systemPrompt })
  }

  const missingName = !!editingPreset && !editingPreset.name.trim()
  const missingPrompt = !!editingPreset && !editingPreset.systemPrompt.trim()

  // 标题和提示词语言切换在 AI 整理页的分组标题上（PromptLanguageSwitch）；这里只有列表和编辑表单。
  // 列表本身就是一组卡片，所以分组不套面板（SettingsGroup bare）。
  return (
    <div>

      {/* 编辑/新建表单放在列表**上方**：以前在整个列表下面，列表一长就在屏幕外，
            点了「新建」看着像没反应。 */}
      {editingPreset && (
        <div className="mb-4 space-y-3 rounded-lg border border-primary/30 bg-muted p-4">
          <p className="text-sm font-medium">{isCreating ? t('promptPreset.createTitle') : t('promptPreset.editTitle', { name: editingPresetName })}</p>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground">{t('promptPreset.name')}</label>
            <input
              ref={nameInputRef}
              value={editingPreset.builtin ? editingPresetName : editingPreset.name}
              onChange={(event) => onEditingPresetChange({ ...editingPreset, name: event.target.value })}
              placeholder={t('promptPreset.namePlaceholder')}
              className="h-9 w-full rounded-md border border-input-border bg-input-bg px-3 text-sm"
              disabled={editingPreset.builtin}
            />
          </div>

          {/* 新建时先给「让 AI 写」：用户只说想要什么效果，专业的 Prompt 交给 AI（用户 2026-12 提）。
              没配好 AI 服务时只留一行说明，下面的「从已有模式开始」照样能用。 */}
          {isCreating && (
            <div className="rounded-lg border border-border bg-card p-3">
              <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                <Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden />
                {t('promptPreset.aiWriteTitle')}
              </div>
              {writerAvailable ? (
                <>
                  <textarea
                    value={aiDescription}
                    onChange={(event) => setAiDescription(event.target.value)}
                    placeholder={t('promptPreset.aiWritePlaceholder')}
                    aria-label={t('promptPreset.aiWriteTitle')}
                    rows={2}
                    disabled={writing}
                    className="mt-2 w-full resize-y rounded-md border border-input-border bg-input-bg px-3 py-2 text-xs leading-normal"
                  />
                  <div className="mt-2 flex items-center justify-between gap-3">
                    <p className="min-w-0 text-xs text-muted-foreground">
                      {writing ? t('promptPreset.aiWriting') : t('promptPreset.aiWriteHint')}
                    </p>
                    <Button
                      size="sm"
                      className="h-8 shrink-0 gap-1.5 text-xs"
                      disabled={writing || !aiDescription.trim()}
                      onClick={() => void handleWritePrompt()}
                    >
                      {writing ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Sparkles className="h-3.5 w-3.5" aria-hidden />}
                      {editingPreset.systemPrompt.trim() ? t('promptPreset.aiRewrite') : t('promptPreset.aiWrite')}
                    </Button>
                  </div>
                  {writeError && <Feedback className="mt-2" tone="error" message={writeError} />}
                </>
              ) : (
                <p className="mt-1.5 text-xs text-muted-foreground">{t('promptPreset.aiWriteUnavailable')}</p>
              )}
            </div>
          )}

          {/* 新建时给个起点：从零写 System Prompt 门槛太高，内置模式本身就是好模板 */}
          {isCreating && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-foreground">{t('promptPreset.template')}</label>
              <Select
                value={templateId}
                onChange={applyTemplate}
                options={[
                  { value: '', label: t('promptPreset.noTemplate') },
                  ...presets.map((preset) => ({
                    value: preset.id,
                    label: preset.builtin
                      ? t('promptPreset.builtinSuffix', { name: promptPresetDisplayName(preset) })
                      : preset.name,
                  })),
                ]}
              />
              <p className="mt-1.5 text-xs text-muted-foreground">
                {t('promptPreset.templateHint')}
              </p>
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground">{t('promptPreset.systemPrompt')}</label>
            <p className="mb-2 text-xs text-muted-foreground">
              {t('promptPreset.systemPromptHint')}
            </p>
            <textarea
              value={editingPreset.systemPrompt}
              onChange={(event) => onEditingPresetChange({ ...editingPreset, systemPrompt: event.target.value })}
              placeholder={t('promptPreset.systemPromptPlaceholder')}
              rows={8}
              className="w-full resize-y rounded-md border border-input-border bg-input-bg px-3 py-2 text-xs leading-normal"
            />
          </div>

          <div className="border-t border-border/60 pt-3">
            <ComboShortcutInput
              value={editingShortcut}
              onChange={onEditingShortcutChange}
              validate={validateShortcut}
              label={t('promptPreset.shortcut')}
              description={t(IS_MAC ? 'promptPreset.shortcutHintMac' : 'promptPreset.shortcutHint')}
              comboOnly
            />
          </div>

          <div className="flex items-center justify-end gap-2">
            {/* 保存不可点时说明原因，而不是干灰着 */}
            {(missingName || missingPrompt) && (
              <span className="mr-auto text-xs text-muted-foreground">
                {missingName && missingPrompt
                  ? t('promptPreset.missingBoth')
                  : missingName ? t('promptPreset.missingName') : t('promptPreset.missingPrompt')}
              </span>
            )}

            {editingPreset.builtin && (
              <button
                onClick={() => {
                  const language = editingPreset.builtinPromptLanguage ?? promptLanguage
                  const original = getBuiltinPromptPresets(language)
                    .find((builtin) => builtin.id === editingPreset.id)
                  if (original) onEditingPresetChange({ ...original })
                }}
                className="px-2 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                {t('promptPreset.restoreDefault')}
              </button>
            )}

            <button
              onClick={onCancelEditing}
              className="rounded-md border px-3 py-1 text-xs transition-colors hover:bg-accent"
            >
              {t('promptPreset.cancel')}
            </button>
            <button
              disabled={missingName || missingPrompt}
              onClick={() => onSavePreset(editingPreset)}
              className="rounded-md bg-primary px-3 py-1 text-xs text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
            >
              {t('promptPreset.save')}
            </button>
          </div>
        </div>
      )}

      {/* 两列小卡片（用户 2026-12：单列整行太宽，右边全是空的）。一句说明在两列宽度下基本一行放得下。 */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {presets.map((preset) => {
          const customPresets = presets.filter((item) => !item.builtin)
          const customIndex = customPresets.findIndex((item) => item.id === preset.id)
          const canMove = !preset.builtin && customPresets.length > 1
          const presetName = promptPresetDisplayName(preset)
          const active = activePresetId === preset.id
          return (
            <div
              key={preset.id}
              {...(canMove ? presetSortable.rowProps(customIndex) : {})}
              className={`group relative flex min-h-[4.5rem] cursor-pointer flex-col rounded-xl border px-3.5 py-3 transition-colors ${active
                ? 'border-primary/40 bg-primary/5'
                : 'border-border bg-card hover:border-foreground/20 hover:bg-accent/40'
                } ${canMove ? presetSortable.rowClassName(customIndex) : ''}`}
              onClick={() => onSelectPreset(preset.id)}
            >
              <div className="flex items-center gap-2 pr-14">
                <div
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 ${active ? 'border-primary' : 'border-muted-foreground/40'}`}
                >
                  {active && <div className="h-2 w-2 rounded-full bg-primary" />}
                </div>
                <p className="min-w-0 truncate text-sm font-medium">{presetName}</p>
                {/* 「使用中」比单选圈更好认：卡片一多，圈圈要逐个看过去才知道选的是哪个 */}
                {active && (
                  <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">{t('promptPreset.inUse')}</span>
                )}
              </div>

              {/* 原来显示提示词原文的前 60 个字，看不出几个模式的区别。内置模式是一句说明；自建模式没有说明。
                  「内置」标签去掉了：有这句说明的就是内置的，自建的会显示删除按钮。 */}
              {BUILTIN_PRESET_DESC[preset.id] && (
                <p className="mt-1 line-clamp-2 pl-6 text-xs leading-relaxed text-muted-foreground">{t(BUILTIN_PRESET_DESC[preset.id])}</p>
              )}

              {(preset.builtinPromptModified || presetShortcuts[preset.id]) && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-6">
                  {preset.builtinPromptModified && (
                    <span className="rounded border border-warning/40 bg-warning/10 px-1 text-[11px] text-warning-strong">
                      {preset.builtinPromptUpdateAvailable
                        ? t('promptPreset.updateAvailable')
                        : t('promptPreset.modified')}
                    </span>
                  )}
                  {presetShortcuts[preset.id] && (
                    <span className="rounded border border-border bg-card px-1.5 text-[11px] text-muted-foreground">
                      {displayAccelerator(presetShortcuts[preset.id]).join(' ')}
                    </span>
                  )}
                </div>
              )}

              {/* 编辑 / 删除 / 拖拽叠在右上角，平时淡出，悬停或键盘聚焦时才出来：每张卡常驻两三个图标太吵，
                  但键盘用户 Tab 过来时必须看得见（focus-visible / focus-within） */}
              <div className="absolute right-2 top-2 flex items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                {canMove && (
                  <DragHandle
                    {...presetSortable.handleProps(customIndex, t('promptPreset.drag', { name: presetName }))}
                    onClick={(event) => event.stopPropagation()}
                  />
                )}
                <button
                  onClick={(event) => {
                    event.stopPropagation()
                    onStartEditing({ ...preset })
                  }}
                  className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                  aria-label={t('promptPreset.edit')}
                  title={t('promptPreset.edit')}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                {!preset.builtin && (
                  <button
                    onClick={(event) => {
                      event.stopPropagation()
                      onDeletePreset(preset.id)
                    }}
                    className="rounded-md p-1.5 text-destructive hover:bg-accent"
                    aria-label={t('promptPreset.delete')}
                    title={t('promptPreset.delete')}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          )
        })}
        {/* 「新建」在分组标题右侧（AIInstructionsPage），不再是列表末尾的一张卡（用户 2026-12） */}
      </div>
    </div>
  )
}
