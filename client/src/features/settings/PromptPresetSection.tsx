import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useNavigate } from 'react-router-dom'
import { Loader2, Pencil, Share2, Sparkles, Trash2 } from 'lucide-react'
import { Button, buttonVariants } from '@/components/ui/button'
import { Feedback } from '@/components/ui/feedback'
import {
  describePromptWriterError,
  PRESET_DESCRIPTION_MAX_CHARS,
  resolvePromptWriter,
  writePreset,
  writePresetDescription,
} from '@/services/promptWriter'
import { useSortable, DragHandle } from '@/components/ui/sortable'
import { Select } from '@/components/ui/select'
import {
  getBuiltinPromptPresets,
  type BuiltinPromptLanguage,
  type PromptPreset,
} from '@/services/store'
import { isFromMarket, isOptionalBuiltin } from '@/services/templateMarket'
import { ComboShortcutInput, type ShortcutValidate } from './ShortcutInputs'
import { displayAccelerator } from './utils'
import { useT } from '@/i18n/useT'
import { promptPresetDisplayName } from '@/i18n/displayNames'
import { IS_MAC } from '@/lib/platform'
import type { TranslationKey } from '@/i18n'
import { inputClass, textareaClass } from '@/components/ui/input'
import { choiceCardClass, SelectedCheck } from '@/components/ui/choice-card'
import { cn } from '@/lib/utils'
import { iconButtonClass } from '@/components/ui/icon-button'
import { PresetIcon, presetIconId } from '@/components/ui/preset-icon'
import { PresetIconPicker } from '@/components/ui/preset-icon-picker'
import { getPresetDraft, patchPresetDraft, subscribePresetDraft } from '@/stores/presetDraft'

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
  onSharePreset,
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
  onSharePreset: (preset: PromptPreset) => void
  /** 拖拽调整自定义模式的顺序（下标是在"自定义"这一段里的下标；内置顺序固定） */
  onMovePreset: (from: number, to: number) => void
  validateShortcut?: ShortcutValidate
}) {
  const t = useT()
  const navigate = useNavigate()
  const presetSortable = useSortable({ onMove: onMovePreset })
  const nameInputRef = useRef<HTMLInputElement>(null)
  // 表单里的所有输入都在 stores/presetDraft.ts 里，切页不丢；这里只取出来用
  const draft = useSyncExternalStore(subscribePresetDraft, getPresetDraft)
  const templateId = draft?.templateId ?? ''
  const editingPresetName = editingPreset ? promptPresetDisplayName(editingPreset) : ''

  // 是否在"新建"（草稿的 id 还不在已有列表里）
  const isCreating = !!editingPreset && !presets.some((preset) => preset.id === editingPreset.id)

  // 打开表单时把焦点放到名称框。
  // 依赖**只能**是 id / builtin 这类原始值：editingPreset 每次输入都是新对象，
  // 把它列进依赖会导致每敲一个字都重新聚焦，光标从提示词框被拽回名称框。
  const editingId = editingPreset?.id ?? null
  const editingBuiltin = !!editingPreset?.builtin
  const descriptionRef = useRef<HTMLTextAreaElement>(null)

  // 「让 AI 写」：服务器自带的 AI 能写就用它，否则用「AI 服务」页启用的那份（见 promptWriter.ts）。
  // null = 还没问到结果，这时既不给入口也不说「没有 AI」，免得先闪一下引导又变掉。
  const [writerAvailable, setWriterAvailable] = useState<boolean | null>(null)
  const aiDescription = draft?.aiDescription ?? ''
  const [writing, setWriting] = useState(false)
  const [writingDescription, setWritingDescription] = useState(false)
  const [writeError, setWriteError] = useState('')
  // 新建时默认整份交给 AI 写（用户 2026-12-21）：先说想要什么、选一个模式当底稿，名称和提示词都由 AI 写好，
  // 再到下面的表单里改。manual = 用户点了「自己写」；generated = AI 已经写过一次，表单里是它的结果。
  const manual = draft?.manual ?? false
  const generated = draft?.generated ?? false
  const baseId = draft?.baseId ?? ''
  const describing = isCreating && writerAvailable === true && !manual && !generated

  // 新建且让 AI 写时焦点放到「想要什么效果」，否则放到名称框（describing 变了也重来一次：
  // 点「自己写」之后名称框才出现）
  useEffect(() => {
    if (!editingId) return
    if (describing) descriptionRef.current?.focus()
    else if (!editingBuiltin) nameInputRef.current?.focus()
  }, [editingId, editingBuiltin, describing])

  useEffect(() => {
    let disposed = false
    const load = () => { void resolvePromptWriter().then((source) => { if (!disposed) setWriterAvailable(source !== null) }) }
    load()
    window.addEventListener('ai-profiles-changed', load)
    return () => {
      disposed = true
      window.removeEventListener('ai-profiles-changed', load)
    }
  }, [])
  // 换了一份在编辑，上一份的报错不再适用
  useEffect(() => { setWriteError('') }, [editingId])

  const handleWritePrompt = async () => {
    const description = aiDescription.trim()
    if (!description || writing) return
    setWriting(true)
    setWriteError('')
    try {
      const base = presets.find((preset) => preset.id === baseId)
      const written = await writePreset(description, base?.systemPrompt)
      // 写的过程中用户可能关掉了表单或换了一个在编辑：只填回同一份草稿
      // （从 store 读：写的时候切到别的页，结果照样落进草稿，回来就能看到）
      const current = getPresetDraft()
      if (current && current.preset.id === editingId) {
        // 名称只在模型给了的时候覆盖：重新生成时用户可能已经改过名字
        patchPresetDraft({
          preset: {
            ...current.preset,
            name: written.name || current.preset.name,
            description: written.description || current.preset.description,
            icon: written.icon ?? current.preset.icon,
            systemPrompt: written.prompt,
          },
          generated: true,
        })
      }
    } catch (error) {
      setWriteError(describePromptWriterError(error))
    } finally {
      setWriting(false)
    }
  }

  /** 只补摘要：自己写的提示词，或者以前建的、还没有摘要的模式。 */
  const handleWriteDescription = async () => {
    const prompt = editingPreset?.systemPrompt.trim()
    if (!prompt || writingDescription) return
    setWritingDescription(true)
    setWriteError('')
    try {
      const description = await writePresetDescription(prompt)
      const current = getPresetDraft()
      if (current && current.preset.id === editingId) patchPresetDraft({ preset: { ...current.preset, description } })
    } catch (error) {
      setWriteError(describePromptWriterError(error))
    } finally {
      setWritingDescription(false)
    }
  }

  const goToAiService = () => {
    // 已经动手写了的，配好 AI 回来还停在这张表单上，不要换成「想要什么效果」把写的东西盖住
    if (editingPreset?.name.trim() || editingPreset?.systemPrompt.trim()) patchPresetDraft({ manual: true })
    navigate('/ai-service')
  }

  const baseOptions = [
    { value: '', label: t('promptPreset.baseNone') },
    ...presets.map((preset) => ({
      value: preset.id,
      label: preset.builtin
        ? t('promptPreset.builtinSuffix', { name: promptPresetDisplayName(preset) })
        : preset.name,
    })),
  ]

  const applyTemplate = (id: string) => {
    patchPresetDraft({ templateId: id })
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
        // 白底卡片，和页面上别的卡片同一种（原来是灰底 + 主色描边，里面再套一个白框，用户 2026-12-21 嫌不好看）。
        <div className="mb-4 space-y-4 rounded-xl border border-border bg-card p-5">
          <p className="text-base font-semibold">{isCreating ? t('promptPreset.createTitle') : t('promptPreset.editTitle', { name: editingPresetName })}</p>

          {describing ? (
            // 第一步：说想要什么效果、选一个模式当底稿，AI 把名称和提示词一起写好，再进下面的表单里改。
            <>
              <div>
                <label htmlFor="preset-ai-goal" className="mb-1.5 block text-xs font-medium text-foreground">{t('promptPreset.aiWriteTitle')}</label>
                <textarea
                  id="preset-ai-goal"
                  ref={descriptionRef}
                  value={aiDescription}
                  onChange={(event) => patchPresetDraft({ aiDescription: event.target.value })}
                  onKeyDown={(event) => {
                    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); void handleWritePrompt() }
                  }}
                  placeholder={t('promptPreset.aiWritePlaceholder')}
                  rows={3}
                  disabled={writing}
                  className={textareaClass()}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-foreground">{t('promptPreset.base')}</label>
                <Select value={baseId} onChange={(id) => patchPresetDraft({ baseId: id })} options={baseOptions} className="w-72 max-w-full" />
                <p className="mt-1.5 text-xs text-muted-foreground">
                  {writing ? t('promptPreset.aiWriting') : t('promptPreset.aiWriteHint')}
                </p>
              </div>
              {writeError && <Feedback tone="error" message={writeError} />}
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => { setWriteError(''); patchPresetDraft({ manual: true }) }}
                  disabled={writing}
                  className="mr-auto text-xs text-muted-foreground underline decoration-dotted underline-offset-2 transition-colors hover:text-foreground disabled:opacity-50"
                >
                  {t('promptPreset.writeManually')}
                </button>
                <Button variant="outline" size="xs" onClick={onCancelEditing}>{t('promptPreset.cancel')}</Button>
                <Button size="xs" disabled={writing || !aiDescription.trim()} onClick={() => void handleWritePrompt()}>
                  {writing ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Sparkles className="h-3.5 w-3.5" aria-hidden />}
                  {t('promptPreset.aiWrite')}
                </Button>
              </div>
            </>
          ) : (<>

            {/* 没有可用的 AI：自己从头写很费劲，先劝去配一个（用户 2026-12-22 定）。不拦着，下面照样能自己写。
                写到一半去配也不丢，草稿在 store 里。 */}
            {isCreating && writerAvailable === false && (
              <Feedback
                tone="info"
                message={t('promptPreset.aiWriteUnavailable')}
                actions={[{ label: t('promptPreset.aiWriteSetup'), onClick: goToAiService }]}
              />
            )}

            <div>
              <label htmlFor="preset-name" className="mb-1.5 block text-xs font-medium text-foreground">{t('promptPreset.name')}</label>
              <div className="flex items-center gap-2">
                {!editingPreset.builtin && (
                  <PresetIconPicker value={presetIconId(editingPreset)} onChange={(icon) => onEditingPresetChange({ ...editingPreset, icon })} />
                )}
                <input
                  id="preset-name"
                  ref={nameInputRef}
                  value={editingPreset.builtin ? editingPresetName : editingPreset.name}
                  onChange={(event) => onEditingPresetChange({ ...editingPreset, name: event.target.value })}
                  placeholder={t('promptPreset.namePlaceholder')}
                  className={inputClass('min-w-0 flex-1')}
                  disabled={editingPreset.builtin}
                />
              </div>
            </div>

            {/* 内置模式的摘要跟着界面语言走，不给改 */}
            {!editingPreset.builtin && (
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-3">
                  <label htmlFor="preset-description" className="block text-xs font-medium text-foreground">{t('promptPreset.description')}</label>
                  {writerAvailable && !!editingPreset.systemPrompt.trim() && (
                    <button
                      type="button"
                      onClick={() => void handleWriteDescription()}
                      disabled={writingDescription}
                      className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
                    >
                      {writingDescription
                        ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
                        : <Sparkles className="h-3 w-3" aria-hidden />}
                      {t('promptPreset.aiWriteDescription')}
                    </button>
                  )}
                </div>
                <input
                  id="preset-description"
                  value={editingPreset.description ?? ''}
                  onChange={(event) => onEditingPresetChange({ ...editingPreset, description: event.target.value || undefined })}
                  placeholder={t('promptPreset.descriptionPlaceholder')}
                  maxLength={PRESET_DESCRIPTION_MAX_CHARS}
                  disabled={writingDescription}
                  className={inputClass()}
                />
              </div>
            )}
            {writeError && <Feedback tone="error" message={writeError} />}

            {/* 自己写时给个起点：从零写 System Prompt 门槛太高，内置模式本身就是好模板。
                AI 写过之后不再显示：选一个模板会把 AI 写的提示词整份换掉。 */}
            {isCreating && !generated && (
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
              <div className="mb-1.5 flex items-center justify-between gap-3">
                <label className="block text-xs font-medium text-foreground">{t('promptPreset.systemPrompt')}</label>
                {/* 回到第一步：描述和底稿都还在，改一句再生成 */}
                {isCreating && writerAvailable && (
                  <button
                    type="button"
                    onClick={() => patchPresetDraft({ manual: false, generated: false })}
                    className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <Sparkles className="h-3 w-3" aria-hidden />
                    {generated ? t('promptPreset.aiRewrite') : t('promptPreset.useAi')}
                  </button>
                )}
              </div>
              <p className="mb-2 text-xs text-muted-foreground">
                {t('promptPreset.systemPromptHint')}
              </p>
              <textarea
                value={editingPreset.systemPrompt}
                onChange={(event) => onEditingPresetChange({ ...editingPreset, systemPrompt: event.target.value })}
                placeholder={t('promptPreset.systemPromptPlaceholder')}
                rows={12}
                className={textareaClass()}
              />
            </div>

            <div className="border-t border-divider pt-3">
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
                className={buttonVariants({ variant: 'outline', size: 'xs' })}
              >
                {t('promptPreset.cancel')}
              </button>
              <button
                disabled={missingName || missingPrompt}
                onClick={() => onSavePreset(editingPreset)}
                className={buttonVariants({ size: 'xs' })}
              >
                {t('promptPreset.save')}
              </button>
            </div>
          </>)}
        </div>
      )}

      {/* 两列小卡片（用户 2026-12：单列整行太宽，右边全是空的）。一句说明在两列宽度下基本一行放得下。 */}
      <div role="radiogroup" aria-label={t('promptPreset.title')} className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {presets.map((preset) => {
          const customPresets = presets.filter((item) => !item.builtin)
          const customIndex = customPresets.findIndex((item) => item.id === preset.id)
          const canMove = !preset.builtin && customPresets.length > 1
          const presetName = promptPresetDisplayName(preset)
          const active = activePresetId === preset.id
          const builtinDescription = BUILTIN_PRESET_DESC[preset.id]
          // 没写摘要的自建模式也占一行：只有标题的卡片排在一起显得空（用户 2026-12-22）
          const presetDescription = builtinDescription
            ? t(builtinDescription)
            : preset.description || t('promptPreset.customDesc')
          return (
            <div
              key={preset.id}
              {...(canMove ? presetSortable.rowProps(customIndex) : {})}
              className={choiceCardClass(active, cn('group relative flex min-h-[4.75rem] items-start gap-3 p-3.5', canMove && presetSortable.rowClassName(customIndex)))}
            >
              {/* 铺满整卡的单选按钮，和识别服务的卡片同一种做法：卡上还有编辑、删除，不能把整张卡做成按钮。
                  原来点击挂在外层 div 上，键盘 Tab 不到，没法用键盘换模式。 */}
              <button
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={presetName}
                onClick={() => onSelectPreset(preset.id)}
                className="absolute inset-0 rounded-xl"
              />
              <PresetIcon icon={presetIconId(preset)} className="mt-0.5" />
              <div className="min-w-0 flex-1">
                {/* 右上角的操作按钮悬停才出来，那时标题让出位置 */}
                <div className={cn('flex items-center gap-1.5', preset.builtin ? 'group-hover:pr-14' : 'group-hover:pr-24')}>
                  {/* 选中标记和别的卡片一样：标题前一个绿色对勾。这里先后用过单选圈、「使用中」胶囊，都换掉了 */}
                  {active && <SelectedCheck label={t('promptPreset.inUse')} />}
                  <p className="min-w-0 truncate text-sm font-medium">{presetName}</p>
                </div>
                {/* 只放一句摘要。写过「在微信里自动使用」，用户要卡片保持简洁，去掉了：哪些软件用它在「应用规则」里看 */}
                <p className="mt-0.5 line-clamp-2 text-xs leading-normal text-muted-foreground">{presetDescription}</p>
                {(preset.builtinPromptModified || presetShortcuts[preset.id]) && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {preset.builtinPromptModified && (
                      <span className="rounded border border-warning/40 bg-warning/10 px-1 text-2xs text-warning-strong">
                        {preset.builtinPromptUpdateAvailable
                          ? t('promptPreset.updateAvailable')
                          : t('promptPreset.modified')}
                      </span>
                    )}
                    {presetShortcuts[preset.id] && (
                      <span className="rounded border border-border bg-card px-1.5 text-2xs text-muted-foreground">
                        {displayAccelerator(presetShortcuts[preset.id]).join(' ')}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* 编辑 / 删除 / 拖拽叠在右上角，平时淡出，悬停或键盘聚焦时才出来：每张卡常驻两三个图标太吵，
                  但键盘用户 Tab 过来时必须看得见（focus-visible / focus-within） */}
              <div className="absolute right-2 top-2 z-10 flex items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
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
                  className={iconButtonClass('sm')}
                  aria-label={t('promptPreset.edit')}
                  title={t('promptPreset.edit')}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                {/* 从市场添加来的不给分享，免得同一份来回传 */}
                {!preset.builtin && !isFromMarket(preset.id) && (
                  <button
                    onClick={(event) => {
                      event.stopPropagation()
                      onSharePreset(preset)
                    }}
                    className={iconButtonClass('sm')}
                    aria-label={t('templateMarket.share')}
                    title={t('templateMarket.share')}
                  >
                    <Share2 className="h-3.5 w-3.5" />
                  </button>
                )}
                {(!preset.builtin || isOptionalBuiltin(preset.id)) && (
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
