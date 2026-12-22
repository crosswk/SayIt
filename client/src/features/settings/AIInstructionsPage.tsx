import { useEffect, useState, useSyncExternalStore } from 'react'
import { BUILTIN_APP_RULES } from '@/services/personalization/defaults'
import {
  getAppPromptRules,
  saveAppPromptRules,
} from '@/services/personalization/store'
import { moveItem } from '@/components/ui/sortable'
import type { AppPromptRule } from '@/services/personalization/types'
import {
  refreshPreset,
  refreshRecorderSettings,
  setActivePresetCache,
  setPromptPresetsCache,
} from '@/services/recorder'
import * as bridge from '@/services/bridge'
import { voiceActionShortcutConflict } from '@/services/voiceActions/shortcutConflicts'
import { useActivePreset } from '@/hooks/useActivePreset'
import { refreshActivePreset, setActivePresetKnown } from '@/stores/activePreset'
import {
  deletePromptPreset,
  getBuiltinPromptLanguage,
  getPromptPresets,
  moveCustomPromptPreset,
  getPresetShortcuts,
  getSetting,
  savePromptPreset,
  setActivePresetId,
  setPresetShortcuts,
  type BuiltinPromptLanguage,
  type PromptPreset,
} from '@/services/store'
import { Plus, SlidersHorizontal, Sparkles, Wand2 } from 'lucide-react'
import AIProofreadToggle, { AiMinDurationRow, AiModelRow } from './AIProofreadToggle'
import HotwordPromptInjectToggle from './HotwordPromptInjectToggle'
import ContextAwareSection from './ContextAwareSection'
import AppPromptRulesSection from './AppPromptRulesSection'
import PromptPresetSection from './PromptPresetSection'
import { SettingsCollapsibleGroup, SettingsGroup } from './SettingsLayout'
import { useAiEnabled } from '@/hooks/useAiEnabled'
import { useT } from '@/i18n/useT'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/page-header'
import { useDiscardConfirm } from '@/hooks/useDiscardConfirm'
import { clearPresetDraft, getPresetDraft, isPresetDraftDirty, patchPresetDraft, startPresetDraft, subscribePresetDraft } from '@/stores/presetDraft'

export default function AIInstructionsPage() {
  const t = useT()
  const aiEnabled = useAiEnabled()
  const [presets, setPresets] = useState<PromptPreset[]>([])
  const [promptLanguage, setPromptLanguage] = useState<BuiltinPromptLanguage>('zh-CN')
  const activePreset = useActivePreset()
  const activePresetId = activePreset.id
  // 编辑草稿放在 store 里：切到别的页再回来，写到一半的内容还在（stores/presetDraft.ts）
  const presetDraft = useSyncExternalStore(subscribePresetDraft, getPresetDraft)
  const editingPreset = presetDraft?.preset ?? null
  const editingShortcut = presetDraft?.shortcut ?? ''
  const discard = useDiscardConfirm(isPresetDraftDirty(presetDraft))
  const [appPromptRules, setAppPromptRules] = useState<AppPromptRule[]>([])
  const [presetShortcuts, setPresetShortcutsState] = useState<Record<string, string>>({})

  useEffect(() => {
    void getBuiltinPromptLanguage().then(async (language) => {
      const loadedPresets = await getPromptPresets(language)
      setPromptLanguage(language)
      setPresets(loadedPresets)
    })
    getAppPromptRules().then(setAppPromptRules)
    getPresetShortcuts().then(setPresetShortcutsState)
    void refreshActivePreset()
  }, [])

  // 「内置 Prompt 语言」的切换 2026-12 从界面上去掉了（用户定）：输出语言跟着用户说的话走，
  // 内置的整理类 Prompt 都要求保留原话、不翻译（中译英模式除外）。Prompt 本身用中文还是英文写，
  // 用户感知不到，留着只是多一个看不懂的选项。
  // 这个设置仍在（ai.builtinPromptLanguage），首次启动按界面语言定好（stores/language.ts 的 initLocaleDefaults）。

  // 预设切换快捷键不能和录音热键（免提 / 按住说话）相同，否则一次按键触发两个功能。
  // 预设之间的重复不在这里拦：handleSetPresetShortcut 会自动把旧的清掉（后设的赢）。
  const validatePresetShortcut = async (value: string): Promise<string | null> => {
    if (!value) return null
    const ptt = await getSetting('shortcutPTT', '') as string
    const handsFree = await getSetting('shortcutHandsFree', 'Alt+L') as string
    if (value === ptt) return t('aiInstructions.conflictPtt')
    if (value === handsFree) return t('aiInstructions.conflictHandsFree')
    return voiceActionShortcutConflict((existing) => existing === value)
  }

  const handleSetPresetShortcut = async (presetId: string, accel: string) => {
    const next: Record<string, string> = { ...presetShortcuts }
    if (!accel) {
      delete next[presetId]
    } else {
      // 保证组合键唯一：若其它预设已占用同一组合键，先清除，避免注册冲突
      for (const key of Object.keys(next)) {
        if (next[key] === accel) delete next[key]
      }
      next[presetId] = accel
    }
    setPresetShortcutsState(next)
    await setPresetShortcuts(next)
    bridge.notifyShortcutsChanged()
  }

  const handleSelectPreset = (id: string) => {
    // 立即更新 UI 与录音器缓存（无 IPC），持久化写入放到后台，避免快速切换时卡顿
    const target = presets.find((p) => p.id === id)
    setActivePresetKnown(id, target?.name || '')
    setActivePresetCache(id)
    void setActivePresetId(id)
  }

  const handleSavePreset = async (preset: PromptPreset) => {
    await savePromptPreset(preset)
    // 快捷键在这一刻才写入：草稿期间不动库，取消就当没发生过
    if ((presetShortcuts[preset.id] || '') !== editingShortcut) {
      await handleSetPresetShortcut(preset.id, editingShortcut)
    }
    const nextPresets = await getPromptPresets()
    setPresets(nextPresets)
    setPromptPresetsCache(nextPresets)
    clearPresetDraft()
    // 名称可能已修改，刷新当前预设状态（标题栏/高亮）
    await refreshActivePreset()
  }

  const handleDeletePreset = async (id: string) => {
    await deletePromptPreset(id)
    const nextPresets = await getPromptPresets()
    setPresets(nextPresets)
    setPromptPresetsCache(nextPresets)
    // 清除该预设的快捷键映射，避免残留注册
    if (presetShortcuts[id]) {
      const next = { ...presetShortcuts }
      delete next[id]
      setPresetShortcutsState(next)
      await setPresetShortcuts(next)
      bridge.notifyShortcutsChanged()
    }
    if (id === activePresetId) {
      await setActivePresetId('intent')
      await refreshPreset()
      await refreshActivePreset()
    }
  }

  const handleNewPreset = () => {
    startPresetDraft({
      id: Date.now().toString(36),
      name: '',
      systemPrompt: '',
    }, '')
  }

  /** 开始编辑：把该模式已有的快捷键读进草稿。正写着另一份时先问，别悄悄换掉 */
  const handleStartEditing = (preset: PromptPreset) => {
    if (editingPreset?.id === preset.id) return
    discard.guard(() => startPresetDraft(preset, presetShortcuts[preset.id] || ''))
  }

  const handleCancelEditing = () => { clearPresetDraft() }

  const handleMovePreset = async (from: number, to: number) => {
    await moveCustomPromptPreset(from, to)
    const nextPresets = await getPromptPresets()
    setPresets(nextPresets)
    setPromptPresetsCache(nextPresets)
  }

  /**
   * 应用规则的唯一写入口：先更新界面，再落库，最后刷新录音器缓存。
   * 数组顺序就是命中优先级（见 AppPromptRule 的注释），所以这里绝不排序。
   */
  const applyAppRules = async (nextRules: AppPromptRule[]) => {
    setAppPromptRules(nextRules)
    await saveAppPromptRules(nextRules)
    await refreshRecorderSettings()
  }

  const handleSaveAppRule = async (rule: AppPromptRule) => {
    await applyAppRules(appPromptRules.map((item) => (item.id === rule.id ? rule : item)))
  }

  /**
   * 开关即时生效，并且**启用时把规则挪到最前面**。
   *
   * 一是它这就成了优先级最高的规则（刚打开的那条最该说话）；二是内置规则有 9 条、
   * 默认全关，用户启用靠底部的一条（比如 QQ）后，它仍埋在一堆没启用的规则中间，
   * 得翻半页才找得到。置顶后"启用中的规则"自然聚在顶部。
   * 关闭不挪位置：让刚关掉的那条留在原处，方便反悔。
   */
  const handleToggleAppRule = async (ruleId: string, enabled: boolean) => {
    const target = appPromptRules.find((rule) => rule.id === ruleId)
    if (!target) return
    const updated = { ...target, enabled }
    await applyAppRules(enabled
      ? [updated, ...appPromptRules.filter((rule) => rule.id !== ruleId)]
      : appPromptRules.map((rule) => (rule.id === ruleId ? updated : rule)))
  }

  const handleMoveAppRule = async (from: number, to: number) => {
    const nextRules = moveItem(appPromptRules, from, to)
    if (nextRules === appPromptRules) return
    await applyAppRules(nextRules)
  }

  const handleCreateAppRule = async (draft: {
    name: string
    processNames: string[]
    presetId?: string
    promptAppend: string
  }) => {
    const id = `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
    const rule: AppPromptRule = {
      id,
      appId: id,
      name: draft.name,
      builtin: false,
      enabled: true,
      presetId: draft.presetId,
      promptAppend: draft.promptAppend,
      matcher: { processNames: draft.processNames, windowTitleIncludes: [], windowClasses: [], automationIds: [] },
    }
    // 新建即启用，因此放到最前面（与"启用置顶"一致），也免得新规则被内置规则抢先命中
    await applyAppRules([rule, ...appPromptRules])
  }

  const handleDeleteAppRule = async (ruleId: string) => {
    await applyAppRules(appPromptRules.filter((rule) => rule.id !== ruleId))
  }

  const handleResetAppRule = async (ruleId: string) => {
    const fallback = BUILTIN_APP_RULES.find((rule) => rule.id === ruleId)
    if (!fallback) return
    // 只恢复内容，不动它在列表里的位置 —— 用户排好的顺序不该被"恢复默认"顺手打乱
    await applyAppRules(appPromptRules.map((rule) => (
      rule.id === ruleId ? { ...fallback, matcher: { ...fallback.matcher } } : rule
    )))
  }

  // 结构（用户 2026-12 嫌原来五张卡片平铺太复杂）：
  // 最上面是开关和用哪个 AI；关着时下面全部隐藏 —— 那些设置这时都不生效，留着只会让人以为还要配。
  // 润色模式是最常用的，排第二；按应用切换收成一行；不常动的三项收进默认折叠的「高级」。
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title={t('nav.aiInstructions')} info={t('aiInstructions.subtitle')} />
      {discard.dialog}

      <div className="space-y-10">
        {/* 第一组不要标题：页标题就叫「AI 整理」，下面再来一个同名的组标题是重复 */}
        <SettingsGroup>
          <AIProofreadToggle />
          {aiEnabled && <AiModelRow />}
        </SettingsGroup>

        {aiEnabled && (
          <>
            <SettingsGroup
              icon={Wand2}
              title={t('promptPreset.title')}
              bare
              // 「新建」原来是列表末尾的一张卡，用户 2026-12 说应该是标题上的按钮，和「新建服务」一个样
              action={editingPreset ? undefined : (
                <Button variant="outline" size="xs" className="shrink-0" onClick={handleNewPreset}>
                  <Plus className="h-3.5 w-3.5" aria-hidden />
                  {t('promptPreset.newPreset')}
                </Button>
              )}
            >
              <PromptPresetSection
                presets={presets}
                activePresetId={activePresetId}
                editingPreset={editingPreset}
                presetShortcuts={presetShortcuts}
                editingShortcut={editingShortcut}
                promptLanguage={promptLanguage}
                validateShortcut={validatePresetShortcut}
                onSelectPreset={handleSelectPreset}
                onStartEditing={handleStartEditing}
                onEditingPresetChange={(preset) => patchPresetDraft({ preset })}
                onEditingShortcutChange={(shortcut) => patchPresetDraft({ shortcut })}
                onCancelEditing={handleCancelEditing}
                onSavePreset={handleSavePreset}
                onDeletePreset={handleDeletePreset}
                onMovePreset={handleMovePreset}
              />

            </SettingsGroup>

            {/* 「应用规则」原来单独一组「按应用切换」，组里只有它一行，标题和这一行说的是同一件事。
                挪进「高级」的第一行（用户 2026-12-20 同意）。 */}
            <SettingsCollapsibleGroup icon={SlidersHorizontal} title={t('aiPage.advanced')} summary={t('aiPage.advancedSummary')}>
              <AppPromptRulesSection
                presets={presets}
                rules={appPromptRules}
                onSaveRule={handleSaveAppRule}
                onToggleRule={handleToggleAppRule}
                onMoveRule={handleMoveAppRule}
                onResetRule={handleResetAppRule}
                onCreateRule={handleCreateAppRule}
                onDeleteRule={handleDeleteAppRule}
              />
              <ContextAwareSection />
              <HotwordPromptInjectToggle />
              <AiMinDurationRow />
            </SettingsCollapsibleGroup>
          </>
        )}
      </div>
    </div>
  )
}
