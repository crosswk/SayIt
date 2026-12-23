// 「应用规则」：在不同软件里自动换用润色模式。
//
// 按模式分组，每组列出归它管的软件，后面一个加号往里加。
// 一个软件只能归一个模式：加进来就从原来那组挪走（services/personalization/defaults.ts 的 assignRule）。
// 走过的弯路（2026-12-22~23，都被用户否了）：25 个软件一条一行带开关，划不到头；
// 改成标签后开着的打勾、关着的画加号，一排全是勾，加号也看不懂。现在「在这里就是开着」。

import { useRef, useState, type ReactNode } from 'react'
import { Crosshair, Plus, Trash2, X } from 'lucide-react'
import * as bridge from '@/services/bridge'
import { Button } from '@/components/ui/button'
import { InfoTip } from '@/components/ui/info-tip'
import { inputClass, textareaClass } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'
import { PresetIcon, presetIconId, type PresetIconId } from '@/components/ui/preset-icon'
import { Select, type SelectOption } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useDiscardConfirm } from '@/hooks/useDiscardConfirm'
import { usePopoverDismiss } from '@/hooks/usePopoverDismiss'
import { appPromptRuleDisplayName, promptPresetDisplayName } from '@/i18n/displayNames'
import { useLocale, useT } from '@/i18n/useT'
import { IS_MAC } from '@/lib/platform'
import { cn } from '@/lib/utils'
import { BUILTIN_APP_RULES } from '@/services/personalization/defaults'
import { PRESET_TEMPLATES } from '@/services/personalization/presetTemplates'
import { parseProcessNameList } from '@/services/personalization/promptRouter'
import type { AppPromptRule } from '@/services/personalization/types'
import type { PromptPreset } from '@/services/store'
import { SettingsRow } from './SettingsLayout'

/**
 * 「检测当前应用」的倒计时秒数。
 *
 * 这段时间是留给用户切窗口的：点完按钮得 Alt+Tab 或用鼠标找到目标程序并点进去，
 * 3 秒对着一堆窗口翻找根本不够，超时后读到的还是 SayIt 自己，白跑一轮。
 * 界面上的按钮文字与提示都从这个值推导，改这里一处即可。
 */
const DETECT_COUNTDOWN_SEC = 5

/** 这几组就算空了也留着，用户才有地方往里加 */
const DEFAULT_GROUPS = ['lib_chat', 'lib_ai_request', 'lib_longform']

const BUILTIN_ORDER = new Map(BUILTIN_APP_RULES.map((rule, index) => [rule.id, index]))

export interface AppRuleDraft {
  name: string
  processNames: string[]
  presetId?: string
  promptAppend: string
}

interface PresetChoice {
  id: string
  label: string
  icon: PresetIconId
}

export default function AppPromptRulesSection({
  presets,
  rules,
  enabled,
  onEnabledChange,
  onAssign,
  onRemove,
  onSaveRule,
  onResetRule,
  onCreateRule,
  onDeleteRule,
}: {
  presets: PromptPreset[]
  rules: AppPromptRule[]
  /** 总开关 */
  enabled: boolean
  onEnabledChange: (enabled: boolean) => void
  /** 把软件放进某个模式；原来在别的模式里的会挪过来 */
  onAssign: (rule: AppPromptRule, presetId: string) => void
  onRemove: (rule: AppPromptRule) => void
  onSaveRule: (rule: AppPromptRule) => Promise<void>
  onResetRule: (ruleId: string) => Promise<void>
  onCreateRule: (draft: AppRuleDraft) => Promise<void>
  onDeleteRule: (ruleId: string) => Promise<void>
}) {
  const t = useT()
  const locale = useLocale()
  /** 正在编辑哪条；create = 给某个模式加一个清单里没有的软件 */
  const [dialog, setDialog] = useState<{ edit: AppPromptRule } | { create: string } | null>(null)
  /** 刚点「给其他模式指定软件」加出来、还没放软件的那几行 */
  const [extraGroups, setExtraGroups] = useState<string[]>([])

  // 模板不用先添加就能选：内置规则默认指向的就是它们
  const templates = PRESET_TEMPLATES.filter((item) => !presets.some((preset) => preset.id === item.id))
  const choices: PresetChoice[] = [
    ...presets.map((preset) => ({ id: preset.id, label: promptPresetDisplayName(preset), icon: presetIconId(preset) })),
    ...templates.map((item) => ({ id: item.id, label: item.text[locale].name, icon: item.icon })),
  ]
  const choiceById = new Map(choices.map((choice) => [choice.id, choice]))
  const currentPreset: PresetChoice = { id: '', label: t('appPrompt.currentPreset'), icon: 'sparkle' }
  const options: SelectOption[] = choices.map((choice, index) => ({
    value: choice.id,
    label: choice.label,
    group: t(index < presets.length ? 'appSwitch.presetGroup' : 'appSwitch.templateGroup'),
  }))

  // 软件的顺序固定，不跟着启用先后变
  const position = (rule: AppPromptRule) => BUILTIN_ORDER.get(rule.id) ?? BUILTIN_ORDER.size
  const ordered = [...rules].sort((a, b) => position(a) - position(b) || a.id.localeCompare(b.id))
  /**
   * 归在哪个模式里；没开着就是 null。没指定模式的（以前可以只写附加提示词）、模式已经被删掉的，
   * 实际用的都是当前模式，归到 ''。不能漏掉它们：在生效却看不见，用户没法关。
   */
  const presetOf = (rule: AppPromptRule) => (rule.enabled ? (choiceById.has(rule.presetId ?? '') ? rule.presetId! : '') : null)
  const groupIds = [...new Set([
    ...DEFAULT_GROUPS.filter((id) => choiceById.has(id)),
    ...ordered.map(presetOf).filter((id): id is string => id !== null),
    ...extraGroups.filter((id) => choiceById.has(id)),
  ])]

  return (
    <>
      <SettingsRow
        titleId="app-rules-title"
        title={(
          <span className="inline-flex items-center gap-1.5">
            {t('appPrompt.title')}
            <InfoTip content={<p>{t(IS_MAC ? 'appPrompt.descMac' : 'appPrompt.desc')}</p>} label={t('appPrompt.title')} />
          </span>
        )}
        description={t('appPrompt.shortDesc')}
        control={<Switch checked={enabled} labelledBy="app-rules-title" onChange={() => onEnabledChange(!enabled)} />}
      >
        {enabled && (
          <div className="space-y-3">
            {groupIds.map((presetId) => {
              const choice = choiceById.get(presetId) ?? currentPreset
              return (
                <div key={presetId} role="group" aria-label={choice.label} className="flex items-start gap-3">
                  <PresetIcon icon={choice.icon} size="sm" className="mt-0.5" />
                  <p className="w-28 shrink-0 truncate text-sm leading-7">{choice.label}</p>
                  <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                    {ordered.filter((rule) => presetOf(rule) === presetId).map((rule) => (
                      <AppChip key={rule.id} name={appPromptRuleDisplayName(rule)} onEdit={() => setDialog({ edit: rule })} onRemove={() => onRemove(rule)} />
                    ))}
                    <AddPopover label={t('appPrompt.addTo', { name: choice.label })}>
                      {(close) => (
                        <>
                          {/* 没用上的在前；已经归了别的模式的按组列，点了就挪过来 */}
                          <div className="custom-scrollbar max-h-72 space-y-3 overflow-y-auto">
                            {[null, ...groupIds.filter((id) => id !== presetId)].map((from) => {
                              const items = ordered.filter((rule) => presetOf(rule) === from)
                              if (items.length === 0) return null
                              return (
                                <div key={from ?? 'unused'}>
                                  <p className="mb-1.5 text-2xs text-muted-foreground">
                                    {from === null ? t('appPrompt.unused') : t('appPrompt.moveFrom', { name: (choiceById.get(from) ?? currentPreset).label })}
                                  </p>
                                  <div className="flex flex-wrap gap-1.5">
                                    {items.map((rule) => (
                                      <button
                                        key={rule.id}
                                        type="button"
                                        onClick={() => { onAssign(rule, presetId); close() }}
                                        className="h-7 rounded-full border border-border px-3 text-xs outline-none transition-colors hover:border-foreground/20 hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                                      >
                                        {appPromptRuleDisplayName(rule)}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              )
                            })}
                          </div>
                          <button
                            type="button"
                            onClick={() => { close(); setDialog({ create: presetId }) }}
                            className="mt-3 flex w-full items-center gap-1.5 border-t border-divider pt-3 text-xs text-muted-foreground transition-colors hover:text-foreground"
                          >
                            <Plus className="h-3.5 w-3.5" aria-hidden />
                            {t('appPrompt.otherApp')}
                          </button>
                        </>
                      )}
                    </AddPopover>
                  </div>
                </div>
              )
            })}
            <AddPopover label={t('appPrompt.addPreset')} text>
              {(close) => (
                <div className="grid grid-cols-2 gap-1">
                  {choices.filter((choice) => !groupIds.includes(choice.id)).map((choice) => (
                    <button
                      key={choice.id}
                      type="button"
                      onClick={() => { setExtraGroups((current) => [...current, choice.id]); close() }}
                      className="flex items-center gap-2 rounded-lg p-1.5 text-left text-xs outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <PresetIcon icon={choice.icon} size="sm" />
                      <span className="min-w-0 truncate">{choice.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </AddPopover>
          </div>
        )}
      </SettingsRow>

      {dialog && (
        <RuleDialog
          rule={'edit' in dialog ? dialog.edit : null}
          presetId={'edit' in dialog ? dialog.edit.presetId ?? '' : dialog.create}
          options={'edit' in dialog && !choiceById.has(dialog.edit.presetId ?? '') ? [{ value: dialog.edit.presetId ?? '', label: currentPreset.label }, ...options] : options}
          onClose={() => setDialog(null)}
          onSubmit={async (draft) => {
            if ('create' in dialog) await onCreateRule(draft)
            else {
              await onSaveRule({
                ...dialog.edit,
                name: draft.name,
                presetId: draft.presetId,
                promptAppend: draft.promptAppend,
                matcher: { ...dialog.edit.matcher, processNames: draft.processNames },
              })
            }
            setDialog(null)
          }}
          onReset={async () => { if ('edit' in dialog) await onResetRule(dialog.edit.id); setDialog(null) }}
          onDelete={async () => { if ('edit' in dialog) await onDeleteRule(dialog.edit.id); setDialog(null) }}
        />
      )}
    </>
  )
}

/**
 * 归在某个模式里的一个软件。在这里就是开着的，所以不画勾也不画加号
 *（用户 2026-12-23：一排全是勾很奇怪）。点名字改细节，悬停时右上角出移除。
 */
function AppChip({ name, onEdit, onRemove }: { name: string; onEdit: () => void; onRemove: () => void }) {
  const t = useT()
  return (
    <span className="group/chip relative inline-flex">
      <button
        type="button"
        aria-label={t('appPrompt.editRule', { name })}
        onClick={onEdit}
        className="h-7 rounded-full border border-border bg-card px-3 text-xs outline-none transition-colors hover:border-foreground/20 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
      >
        {name}
      </button>
      <button
        type="button"
        aria-label={t('appPrompt.removeApp', { name })}
        onClick={onRemove}
        className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-foreground text-background opacity-0 outline-none transition-opacity focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring group-hover/chip:opacity-100"
      >
        <X className="h-2.5 w-2.5" aria-hidden />
      </button>
    </span>
  )
}

/** 加号按钮，点开一个小面板。text = 按钮上直接写字，而不是只有加号。 */
function AddPopover({ label, text = false, children }: { label: string; text?: boolean; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const close = () => setOpen(false)
  usePopoverDismiss(rootRef, open, close)
  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={cn(
          'inline-flex h-7 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
          text ? 'gap-1.5 text-xs' : 'w-7 bg-muted',
          text && !open && 'hover:bg-transparent',
        )}
      >
        <Plus className="h-3.5 w-3.5" aria-hidden />
        {text && label}
      </button>
      {open && (
        <div role="dialog" aria-label={label} className="absolute left-0 top-full z-20 mt-1.5 w-[22rem] max-w-[calc(100vw-4rem)] rounded-lg border border-border bg-card p-3 shadow-lg">
          {children(close)}
        </div>
      )}
    </div>
  )
}

type DetectHint =
  | { kind: 'missing' | 'sayit' | 'failed' }
  | { kind: 'found'; process: string; title: string }
  | null

/** 添加软件，或者改一条规则。内置软件的名字和进程名不能改。 */
function RuleDialog({
  rule,
  presetId,
  options,
  onSubmit,
  onReset,
  onDelete,
  onClose,
}: {
  rule: AppPromptRule | null
  presetId: string
  options: SelectOption[]
  onSubmit: (draft: AppRuleDraft) => Promise<void>
  onReset: () => Promise<void>
  onDelete: () => Promise<void>
  onClose: () => void
}) {
  const t = useT()
  const builtin = rule?.builtin === true
  const initial = {
    name: rule?.name ?? '',
    // 输入框存原文，不存解析后的列表：那样刚敲下的逗号会被立刻吃掉，第二个进程名输不进去
    process: rule?.matcher.processNames.join(', ') ?? '',
    presetId,
    append: rule?.promptAppend ?? '',
  }
  const [form, setForm] = useState(initial)
  const [busy, setBusy] = useState(false)
  // 「检测当前应用」倒计时：给用户时间切到目标程序，否则测到的就是 SayIt 自己
  const [countdown, setCountdown] = useState(0)
  const [hint, setHint] = useState<DetectHint>(null)
  const discard = useDiscardConfirm(JSON.stringify(form) !== JSON.stringify(initial))
  const patch = (next: Partial<typeof form>) => setForm((current) => ({ ...current, ...next }))

  const detect = async () => {
    setHint(null)
    for (let s = DETECT_COUNTDOWN_SEC; s > 0; s -= 1) {
      setCountdown(s)
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
    setCountdown(0)
    try {
      const ctx = await bridge.getActiveAppContext()
      // mac 上可执行文件名不可靠（VS Code 叫 Electron），优先用 Bundle ID
      const raw = String(((IS_MAC ? ctx?.bundleId || ctx?.processName : ctx?.processName) as string) || '').trim()
      if (!raw) return setHint({ kind: 'missing' })
      if (['sayit.exe', 'com.sayit.app'].includes(raw.toLowerCase())) return setHint({ kind: 'sayit' })
      patch({ process: raw })
      setHint({ kind: 'found', process: raw, title: String((ctx?.windowTitle as string) || '').trim() })
    } catch {
      setHint({ kind: 'failed' })
    }
  }

  const hintText = countdown > 0
    ? t('appPrompt.switchHint')
    : hint?.kind === 'found'
      ? t('appPrompt.detectFound', { process: hint.process, title: hint.title ? t('appPrompt.detectTitle', { title: hint.title }) : '' })
      : hint?.kind === 'sayit'
        ? t('appPrompt.detectSayIt')
        : hint?.kind === 'missing'
          ? t(IS_MAC ? 'appPrompt.detectMissingMac' : 'appPrompt.detectMissing')
          : hint?.kind === 'failed'
            ? t(IS_MAC ? 'appPrompt.detectFailedMac' : 'appPrompt.detectFailed')
            : t(IS_MAC ? 'appPrompt.detectHintMac' : 'appPrompt.detectHint', { seconds: DETECT_COUNTDOWN_SEC })

  const processNames = parseProcessNameList(form.process)
  // 按窗口标题匹配的老规则没有进程名，改别的字段时不能因此存不了
  const needsProcess = !rule || rule.matcher.processNames.length > 0
  const incomplete = !form.name.trim() || (needsProcess && processNames.length === 0)
  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    try { await action() } finally { setBusy(false) }
  }
  const labelClass = 'mb-1.5 block text-xs font-medium text-foreground'

  return (
    <Modal
      title={rule ? appPromptRuleDisplayName(rule) : t('appPrompt.newRule')}
      onClose={() => discard.guard(onClose)}
      locked={busy || discard.confirming}
      showCloseButton
      panelClassName="w-[480px]"
    >
      {discard.dialog}
      <div className="mt-4 space-y-4">
        {!builtin && (
          <>
            <div>
              <label htmlFor="rule-name" className={labelClass}>{t('appPrompt.appName')}</label>
              <input id="rule-name" value={form.name} onChange={(event) => patch({ name: event.target.value })} placeholder={t('appPrompt.appNamePlaceholder')} className={inputClass()} />
            </div>
            <div>
              <label htmlFor="rule-process" className={labelClass}>{t(IS_MAC ? 'appPrompt.processNameMac' : 'appPrompt.processName')}</label>
              <div className="flex gap-2">
                <input
                  id="rule-process"
                  value={form.process}
                  onChange={(event) => patch({ process: event.target.value })}
                  placeholder={t(IS_MAC ? 'appPrompt.processPlaceholderMac' : 'appPrompt.processPlaceholder')}
                  className={inputClass('w-0 flex-1')}
                />
                <Button variant="outline" className="shrink-0" disabled={countdown > 0} onClick={() => void detect()}>
                  <Crosshair className="h-3.5 w-3.5" aria-hidden />
                  {countdown > 0 ? t('appPrompt.detectCountdown', { seconds: countdown }) : t('appPrompt.detectCurrent')}
                </Button>
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">{hintText}</p>
            </div>
          </>
        )}
        <div>
          <p id="rule-preset-label" className={labelClass}>{t('appPrompt.basePreset')}</p>
          <Select labelledBy="rule-preset-label" value={form.presetId} onChange={(presetId) => patch({ presetId })} options={options} />
        </div>
        <div>
          <label htmlFor="rule-append" className={labelClass}>{t('appPrompt.appendPrompt')}</label>
          <textarea id="rule-append" value={form.append} onChange={(event) => patch({ append: event.target.value })} rows={3} placeholder={t('appPrompt.appendPlaceholder')} className={textareaClass()} />
        </div>
        {builtin && (
          <p className="text-xs text-muted-foreground">
            {t(IS_MAC ? 'appPrompt.matcherProcessMac' : 'appPrompt.matcherProcess', { value: rule.matcher.processNames.join(', ') })}
          </p>
        )}
        <div className="flex items-center justify-end gap-2">
          {builtin && <Button variant="ghost" size="xs" className="mr-auto" disabled={busy} onClick={() => void run(onReset)}>{t('appPrompt.restoreDefault')}</Button>}
          {rule && !builtin && (
            <Button variant="ghost" size="xs" className="mr-auto text-destructive" disabled={busy} onClick={() => void run(onDelete)}>
              <Trash2 className="h-3.5 w-3.5" aria-hidden />
              {t('appPrompt.delete')}
            </Button>
          )}
          <Button variant="outline" size="xs" disabled={busy} onClick={() => discard.guard(onClose)}>{t('appPrompt.cancel')}</Button>
          <Button
            size="xs"
            disabled={busy || incomplete}
            onClick={() => void run(() => onSubmit({ name: form.name.trim(), processNames, presetId: form.presetId || undefined, promptAppend: form.append.trim() }))}
          >
            {t(rule ? 'common.save' : 'appPrompt.add')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
