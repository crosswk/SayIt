// 「应用规则」：在不同软件里自动换用润色模式。
//
// 2026-12-22 重做：内置软件从 9 个加到 25 个以后，原来一条一行、每行一个开关的列表划不到头。
// 改成按模式分组，软件是小标签，点一下就开 / 关；整组还有一个开关。
// 改用哪个模式、附加提示词、进程名这些很少动，收进编辑弹窗（标签悬停时的铅笔）。
// 拖动排序去掉了：内置软件的进程名互不重叠，顺序不影响结果；自己建的规则启用时排最前（见 AIInstructionsPage）。

import { useState } from 'react'
import { Check, Crosshair, Pencil, Plus, Trash2 } from 'lucide-react'
import * as bridge from '@/services/bridge'
import { Button } from '@/components/ui/button'
import { InfoTip } from '@/components/ui/info-tip'
import { inputClass, textareaClass } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'
import { PresetIcon, presetIconId, type PresetIconId } from '@/components/ui/preset-icon'
import { Select, type SelectOption } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useDiscardConfirm } from '@/hooks/useDiscardConfirm'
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
  onToggleRules,
  onSaveRule,
  onResetRule,
  onCreateRule,
  onDeleteRule,
}: {
  presets: PromptPreset[]
  rules: AppPromptRule[]
  /** 按下即落库，见 AIInstructionsPage.handleToggleAppRules */
  onToggleRules: (ruleIds: string[], enabled: boolean) => void
  onSaveRule: (rule: AppPromptRule) => Promise<void>
  onResetRule: (ruleId: string) => Promise<void>
  onCreateRule: (draft: AppRuleDraft) => Promise<void>
  onDeleteRule: (ruleId: string) => Promise<void>
}) {
  const t = useT()
  const locale = useLocale()
  /** 正在编辑哪条；'new' = 添加软件 */
  const [editing, setEditing] = useState<AppPromptRule | 'new' | null>(null)

  // 模板不用先添加就能选：内置规则默认指向的就是它们
  const templates = PRESET_TEMPLATES.filter((item) => !presets.some((preset) => preset.id === item.id))
  const choices: PresetChoice[] = [
    ...presets.map((preset) => ({ id: preset.id, label: promptPresetDisplayName(preset), icon: presetIconId(preset) })),
    ...templates.map((item) => ({ id: item.id, label: item.text[locale].name, icon: item.icon })),
  ]
  const options: SelectOption[] = [
    { value: '', label: t('appPrompt.inheritGlobal'), group: t('appSwitch.presetGroup') },
    ...choices.map((choice, index) => ({
      value: choice.id,
      label: choice.label,
      group: t(index < presets.length ? 'appSwitch.presetGroup' : 'appSwitch.templateGroup'),
    })),
  ]

  // 组和标签的顺序固定，不跟着启用顺序变：点一下标签它自己跳到别处去，会以为点错了
  const position = (rule: AppPromptRule) => BUILTIN_ORDER.get(rule.id) ?? BUILTIN_ORDER.size
  const groups = new Map<string, AppPromptRule[]>()
  for (const rule of [...rules].sort((a, b) => position(a) - position(b) || a.id.localeCompare(b.id))) {
    // 指向的模式已经被删掉的，实际用的是当前模式，和「跟随当前模式」归到一组
    const key = choices.some((choice) => choice.id === rule.presetId) ? rule.presetId! : ''
    groups.set(key, [...(groups.get(key) ?? []), rule])
  }

  return (
    <>
      <SettingsRow
        title={(
          <span className="inline-flex items-center gap-1.5">
            {t('appPrompt.title')}
            <InfoTip content={<p>{t(IS_MAC ? 'appPrompt.descMac' : 'appPrompt.desc')}</p>} label={t('appPrompt.title')} />
          </span>
        )}
        description={t('appPrompt.shortDesc')}
        control={(
          <Button variant="outline" size="xs" onClick={() => setEditing('new')}>
            <Plus className="h-3.5 w-3.5" aria-hidden />
            {t('appPrompt.newRule')}
          </Button>
        )}
      >
        <div className="space-y-4">
          {[...groups].map(([presetId, group]) => {
            const choice = choices.find((item) => item.id === presetId)
            const label = choice?.label ?? t('appPrompt.inheritGlobal')
            const allOn = group.every((rule) => rule.enabled)
            return (
              <div key={presetId} role="group" aria-label={label} className="flex items-start gap-3">
                <PresetIcon icon={choice?.icon ?? 'sparkle'} size="sm" className="mt-0.5" />
                <p className="w-24 shrink-0 truncate text-sm leading-7">{label}</p>
                <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                  {group.map((rule) => (
                    <AppChip
                      key={rule.id}
                      name={appPromptRuleDisplayName(rule)}
                      on={rule.enabled}
                      onToggle={() => onToggleRules([rule.id], !rule.enabled)}
                      onEdit={() => setEditing(rule)}
                    />
                  ))}
                </div>
                <span id={`app-group-${presetId}`} className="sr-only">{t('appPrompt.groupSwitch', { name: label })}</span>
                <Switch
                  size="sm"
                  className="mt-1.5"
                  checked={allOn}
                  labelledBy={`app-group-${presetId}`}
                  onChange={() => onToggleRules(group.map((rule) => rule.id), !allOn)}
                />
              </div>
            )
          })}
        </div>
      </SettingsRow>

      {editing && (
        <RuleDialog
          rule={editing === 'new' ? null : editing}
          options={options}
          onClose={() => setEditing(null)}
          onSubmit={async (draft) => {
            if (editing === 'new') await onCreateRule(draft)
            else {
              await onSaveRule({
                ...editing,
                name: draft.name,
                presetId: draft.presetId,
                promptAppend: draft.promptAppend,
                matcher: { ...editing.matcher, processNames: draft.processNames },
              })
            }
            setEditing(null)
          }}
          onReset={async () => { if (editing !== 'new') await onResetRule(editing.id); setEditing(null) }}
          onDelete={async () => { if (editing !== 'new') await onDeleteRule(editing.id); setEditing(null) }}
        />
      )}
    </>
  )
}

/** 一个软件：点名字开 / 关；右边那一格平时是开关状态，悬停或键盘聚焦时变成编辑。 */
function AppChip({ name, on, onToggle, onEdit }: { name: string; on: boolean; onToggle: () => void; onEdit: () => void }) {
  const t = useT()
  const Mark = on ? Check : Plus
  return (
    <span
      className={cn(
        'group/chip relative inline-flex h-7 items-center rounded-full border text-xs transition-colors',
        on ? 'border-border bg-card' : 'border-transparent bg-muted text-muted-foreground',
      )}
    >
      <button
        type="button"
        aria-pressed={on}
        onClick={onToggle}
        className="flex h-full items-center gap-1.5 rounded-full pl-3 pr-2.5 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        {name}
        <Mark className={cn('h-3 w-3 transition-opacity group-focus-within/chip:opacity-0 group-hover/chip:opacity-0', on ? 'text-success-strong' : 'text-faint')} aria-hidden />
      </button>
      <button
        type="button"
        aria-label={t('appPrompt.editRule', { name })}
        onClick={onEdit}
        className="absolute right-1 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground opacity-0 outline-none transition-opacity hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring group-focus-within/chip:opacity-100 group-hover/chip:opacity-100"
      >
        <Pencil className="h-3 w-3" aria-hidden />
      </button>
    </span>
  )
}

type DetectHint =
  | { kind: 'missing' | 'sayit' | 'failed' }
  | { kind: 'found'; process: string; title: string }
  | null

/** 添加软件，或者改一条规则。内置软件的名字和进程名不能改。 */
function RuleDialog({
  rule,
  options,
  onSubmit,
  onReset,
  onDelete,
  onClose,
}: {
  rule: AppPromptRule | null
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
    presetId: rule?.presetId ?? '',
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
