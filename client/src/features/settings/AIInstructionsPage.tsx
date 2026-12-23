import { useEffect, useState, useSyncExternalStore } from 'react'
import { useLocation } from 'react-router-dom'
import { assignRule, BUILTIN_APP_RULES } from '@/services/personalization/defaults'
import {
  APP_RULES_ENABLED_KEY,
  getAppPromptRules,
  saveAppPromptRules,
} from '@/services/personalization/store'
import type { AppPromptRule } from '@/services/personalization/types'
import { isOptionalBuiltin, marketTemplateToPreset, noteTemplateAdded, type MarketTemplate } from '@/services/templateMarket'
import { getLocale } from '@/i18n'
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
  setSetting,
  type BuiltinPromptLanguage,
  type PromptPreset,
} from '@/services/store'
import { LayoutGrid, Plus, SlidersHorizontal, Wand2 } from 'lucide-react'
import AIProofreadToggle, { AiMinDurationRow, AiModelRow } from './AIProofreadToggle'
import HotwordPromptInjectToggle from './HotwordPromptInjectToggle'
import ContextAwareSection from './ContextAwareSection'
import AppPromptRulesSection, { type AppRuleDraft } from './AppPromptRulesSection'
import PromptPresetSection from './PromptPresetSection'
import ShareTemplateDialog from './ShareTemplateDialog'
import TemplateMarketDialog from './TemplateMarketDialog'
import { SettingsCollapsibleGroup, SettingsGroup, SettingsPanel } from './SettingsLayout'
import { useAiEnabled } from '@/hooks/useAiEnabled'
import { useT } from '@/i18n/useT'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/page-header'
import { useDiscardConfirm } from '@/hooks/useDiscardConfirm'
import { clearPresetDraft, getPresetDraft, isPresetDraftDirty, patchPresetDraft, startPresetDraft, subscribePresetDraft } from '@/stores/presetDraft'

const OPTIONAL_BUILTINS_KEY = 'promptPresets.optionalBuiltins'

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
  const [appRulesEnabled, setAppRulesEnabled] = useState(true)
  /** 收进市场的内置模式：true = 用户加回来了，false = 用户移走了，没有 = 看是不是在用 */
  const [optionalBuiltins, setOptionalBuiltins] = useState<Record<string, boolean>>({})
  const [market, setMarket] = useState<'all' | 'mine' | null>(null)
  const [sharing, setSharing] = useState<PromptPreset | null>(null)
  // 「新功能」卡片可以直接跳到模板市场；依赖 key，人已经在这一页时也能打开
  const location = useLocation()
  useEffect(() => {
    if ((location.state as { openMarket?: boolean } | null)?.openMarket) setMarket('all')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key])

  useEffect(() => {
    void getBuiltinPromptLanguage().then(async (language) => {
      const loadedPresets = await getPromptPresets(language)
      setPromptLanguage(language)
      setPresets(loadedPresets)
    })
    getAppPromptRules().then(setAppPromptRules)
    void getSetting(APP_RULES_ENABLED_KEY, true).then((value) => setAppRulesEnabled(Boolean(value)))
    void getSetting<Record<string, boolean>>(OPTIONAL_BUILTINS_KEY, {}).then((value) => setOptionalBuiltins(value ?? {}))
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
    // 内置模式删不掉，只是从页面上收起来，市场里随时能再加
    if (isOptionalBuiltin(id)) await setOptionalBuiltin(id, false)
    else await deletePromptPreset(id)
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

  const handleAddTemplate = async (item: MarketTemplate) => {
    if (isOptionalBuiltin(item.id)) return setOptionalBuiltin(item.id, true)
    await savePromptPreset(marketTemplateToPreset(item, getLocale()))
    const nextPresets = await getPromptPresets()
    setPresets(nextPresets)
    setPromptPresetsCache(nextPresets)
    noteTemplateAdded(item)
  }

  const handleAppRulesEnabled = async (enabled: boolean) => {
    setAppRulesEnabled(enabled)
    await setSetting(APP_RULES_ENABLED_KEY, enabled)
    await refreshRecorderSettings()
  }

  const handleCreateAppRule = async (draft: AppRuleDraft) => {
    // 填的进程已经有一条规则管着（比如手动填了 weixin.exe）：把那条挪过来，不另建一条重复的
    const names = draft.processNames.map((name) => name.toLowerCase())
    const existing = appPromptRules.find((rule) => rule.matcher.processNames.some((name) => names.includes(name.toLowerCase())))
    if (existing) {
      await applyAppRules(assignRule(appPromptRules, { ...existing, presetId: draft.presetId, promptAppend: draft.promptAppend || existing.promptAppend }))
      return
    }
    const id = `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
    await applyAppRules(assignRule(appPromptRules, {
      id,
      appId: id,
      name: draft.name,
      builtin: false,
      enabled: true,
      presetId: draft.presetId,
      promptAppend: draft.promptAppend,
      matcher: { processNames: draft.processNames, windowTitleIncludes: [], windowClasses: [], automationIds: [] },
    }))
  }

  const handleDeleteAppRule = async (ruleId: string) => {
    await applyAppRules(appPromptRules.filter((rule) => rule.id !== ruleId))
  }

  const handleResetAppRule = async (ruleId: string) => {
    const fallback = BUILTIN_APP_RULES.find((rule) => rule.id === ruleId)
    if (!fallback) return
    const rule = { ...fallback, matcher: { ...fallback.matcher } }
    // 没有默认归属的软件（飞书、终端……），恢复默认就是回到「还没用上」
    await applyAppRules(fallback.presetId ? assignRule(appPromptRules, rule) : appPromptRules.map((item) => (item.id === ruleId ? rule : item)))
  }

  /**
   * 页面上默认只摆三个内置模式（用户 2026-12-23）。「中翻英」有单独的翻译快捷键可用，收进模板市场；
   * 正在用它、给它设过快捷键、改过提示词或有软件归它管的人照样看得到，不能一升级就找不着了。
   */
  const optionalInUse = (preset: PromptPreset) => activePresetId === preset.id || preset.builtinPromptModified === true
    || Boolean(presetShortcuts[preset.id]) || appPromptRules.some((rule) => rule.enabled && rule.presetId === preset.id)
  const visiblePresets = presets.filter((preset) => !isOptionalBuiltin(preset.id)
    || (optionalBuiltins[preset.id] ?? optionalInUse(preset)) || activePresetId === preset.id)
  const setOptionalBuiltin = async (id: string, shown: boolean) => {
    const next = { ...optionalBuiltins, [id]: shown }
    setOptionalBuiltins(next)
    await setSetting(OPTIONAL_BUILTINS_KEY, next)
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
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" size="xs" className="shrink-0" onClick={() => setMarket('all')}>
                    <LayoutGrid className="h-3.5 w-3.5" aria-hidden />
                    {t('templateMarket.title')}
                  </Button>
                  <Button variant="outline" size="xs" className="shrink-0" onClick={handleNewPreset}>
                    <Plus className="h-3.5 w-3.5" aria-hidden />
                    {t('promptPreset.newPreset')}
                  </Button>
                </div>
              )}
            >
              <PromptPresetSection
                presets={visiblePresets}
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
                onSharePreset={setSharing}
                onMovePreset={handleMovePreset}
              />

              {market && (
                <TemplateMarketDialog
                  presets={visiblePresets}
                  initialTab={market}
                  onAdd={(item) => void handleAddTemplate(item)}
                  onClose={() => setMarket(null)}
                />
              )}
              {sharing && (
                <ShareTemplateDialog
                  preset={sharing}
                  // 提交完直接带到「我的分享」，看得到「审核中」就知道成了
                  onSubmitted={() => { setSharing(null); setMarket('mine') }}
                  onClose={() => setSharing(null)}
                />
              )}
            </SettingsGroup>

            {/* 「应用规则」原来单独一组「按应用切换」，组里只有它一行，标题和这一行说的是同一件事。
                挪进「高级」的第一行（用户 2026-12-20 同意）。 */}
            <SettingsCollapsibleGroup icon={SlidersHorizontal} title={t('aiPage.advanced')} summary={t('aiPage.advancedSummary')} bare>
              {/* 三件不相干的事各装一个框：原来全在一个框里，应用规则一长就和下面的上下文感知连成一片（用户 2026-12-22） */}
              <SettingsPanel><AppPromptRulesSection
                presets={presets}
                rules={appPromptRules}
                enabled={appRulesEnabled}
                onEnabledChange={(on) => void handleAppRulesEnabled(on)}
                onAssign={(rule, presetId) => void applyAppRules(assignRule(appPromptRules, { ...rule, presetId }))}
                onRemove={(rule) => void applyAppRules(appPromptRules.map((item) => (item.id === rule.id ? { ...item, enabled: false } : item)))}
                onSaveRule={(rule) => applyAppRules(assignRule(appPromptRules, rule))}
                onResetRule={handleResetAppRule}
                onCreateRule={handleCreateAppRule}
                onDeleteRule={handleDeleteAppRule}
              /></SettingsPanel>
              <SettingsPanel><ContextAwareSection /></SettingsPanel>
              <SettingsPanel>
                <HotwordPromptInjectToggle />
                <AiMinDurationRow />
              </SettingsPanel>
            </SettingsCollapsibleGroup>
          </>
        )}
      </div>
    </div>
  )
}
