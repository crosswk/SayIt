// 「上下文感知」卡片：读光标附近的文字让 AI 衔接语气，选中文字时按口述要求改写选区。
// 原来在设置弹窗的通用页里；它只在 AI 整理开着时生效，所以放在 AI 整理页、跟着那个开关变灰。

import { useEffect, useState } from 'react'
import { Info, RotateCcw } from 'lucide-react'
import { IS_MAC } from '@/lib/platform'
import { Modal } from '@/components/ui/modal'
import { Switch } from '@/components/ui/switch'
import { Tooltip } from '@/components/ui/tooltip'
import { useAiEnabled } from '@/hooks/useAiEnabled'
import { refreshRecorderSettings } from '@/services/recorder'
import { getSetting, setSetting } from '@/services/store'
import {
  CONTEXT_SELECTION_EDIT_PROMPT,
  CONTEXT_SELECTION_EDIT_PROMPT_SETTING_KEY,
  normalizeContextSelectionEditPrompt,
  notifyContextAwareChange,
} from '@/services/contextAware'
import { useT } from '@/i18n/useT'
import ContextSelectionModelSetting from './ContextSelectionModelSetting'
import { textareaClass } from '@/components/ui/input'
import { Button, buttonVariants } from '@/components/ui/button'
import { SettingsRow } from './SettingsLayout'
import { useDiscardConfirm } from '@/hooks/useDiscardConfirm'

export default function ContextAwareSection() {
  const t = useT()
  const aiEnabled = useAiEnabled()
  const [enabled, setEnabled] = useState(false)
  const [promptOpen, setPromptOpen] = useState(false)
  const [savedPrompt, setSavedPrompt] = useState(CONTEXT_SELECTION_EDIT_PROMPT)
  const [promptDraft, setPromptDraft] = useState(CONTEXT_SELECTION_EDIT_PROMPT)
  const [promptSaving, setPromptSaving] = useState(false)
  // 读回已保存值前先隐藏开关、不放动画，避免「默认值→已保存值」闪一下（pitfalls 11）
  const [ready, setReady] = useState(false)
  const [animate, setAnimate] = useState(false)

  useEffect(() => {
    let cancelled = false
    getSetting('contextAwareWritingEnabled', false)
      .then((value) => { if (!cancelled) setEnabled(Boolean(value)) })
      .catch(() => { })
      .finally(() => {
        if (cancelled) return
        setReady(true)
        requestAnimationFrame(() => requestAnimationFrame(() => { if (!cancelled) setAnimate(true) }))
      })
    getSetting(CONTEXT_SELECTION_EDIT_PROMPT_SETTING_KEY, CONTEXT_SELECTION_EDIT_PROMPT)
      .then((value) => {
        if (cancelled) return
        const prompt = normalizeContextSelectionEditPrompt(value)
        setSavedPrompt(prompt)
        setPromptDraft(prompt)
      })
      .catch(() => { })
    return () => { cancelled = true }
  }, [])

  const toggle = async () => {
    const next = !enabled
    setEnabled(next)
    await setSetting('contextAwareWritingEnabled', next)
    notifyContextAwareChange(next)
    await refreshRecorderSettings()
  }
  const discard = useDiscardConfirm(promptOpen && promptDraft !== savedPrompt)

  const openPrompt = () => {
    setPromptDraft(savedPrompt)
    setPromptOpen(true)
  }
  const savePrompt = async () => {
    const prompt = promptDraft.trim()
    if (!prompt || promptSaving) return
    setPromptSaving(true)
    try {
      await setSetting(CONTEXT_SELECTION_EDIT_PROMPT_SETTING_KEY, prompt)
      setSavedPrompt(prompt)
      await refreshRecorderSettings()
      setPromptOpen(false)
    } finally {
      setPromptSaving(false)
    }
  }
  const resetPrompt = async () => {
    if (promptSaving) return
    setPromptSaving(true)
    try {
      await setSetting(CONTEXT_SELECTION_EDIT_PROMPT_SETTING_KEY, CONTEXT_SELECTION_EDIT_PROMPT)
      setSavedPrompt(CONTEXT_SELECTION_EDIT_PROMPT)
      setPromptDraft(CONTEXT_SELECTION_EDIT_PROMPT)
      await refreshRecorderSettings()
    } finally {
      setPromptSaving(false)
    }
  }

  return (
    <>
      <SettingsRow
        titleId="context-aware-title"
        muted={!aiEnabled}
        title={(
          <span className="inline-flex items-center gap-1.5">
            {t('settings.contextAware.title')}
            <Tooltip
              variant="light"
              content={(
                <div className="w-[32rem] max-w-[calc(100vw-3rem)] space-y-2">
                  <p>{t(IS_MAC ? 'settings.contextAware.infoFunctionMac' : 'settings.contextAware.infoFunction')}</p>
                  <p>{t('settings.contextAware.infoUsage')}</p>
                  <p>{t('settings.contextAware.infoPrinciple')}</p>
                </div>
              )}
            >
              <Info
                aria-label={t('settings.contextAware.infoAria')}
                className="h-3.5 w-3.5 shrink-0 cursor-help text-faint transition-colors hover:text-muted-foreground"
              />
            </Tooltip>
          </span>
        )}
        description={t(aiEnabled ? 'settings.contextAware.desc' : 'aiInstructions.requiresAiCleanup')}
        control={(
          // AI 整理关着时录音器根本不读文本框（见 RecorderOrchestrator 的 includeTextContext），
          // 所以开关画成关闭 + 禁用，不显示一个"开着却不生效"的状态；保存的值不动，AI 整理打开后照旧。
          <Switch
            checked={enabled && aiEnabled}
            labelledBy="context-aware-title"
            onChange={() => void toggle()}
            disabled={!aiEnabled}
            noAnimation={!animate}
            hidden={!ready}
          />
        )}
      >
        {/* 模型和提示词只在开关真正生效时才给：关着时录音器不读选区，这两样都不会被用到。
            ready 之前也不渲染，免得读回已保存值前先闪出来再消失。 */}
        {ready && enabled && aiEnabled && (
          <div className="rounded-lg bg-panel px-4">
            <ContextSelectionModelSetting />
            <div className="flex items-center justify-between gap-6 pb-3.5">
              <div className="min-w-0">
                <p className="text-sm">{t('settings.contextAware.promptRow')}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{t('settings.contextAware.promptRowDesc')}</p>
              </div>
              <Button variant="outline" size="xs" className="shrink-0" onClick={openPrompt}>{t('settings.contextAware.editPrompt')}</Button>
            </div>
          </div>
        )}
      </SettingsRow>

      {discard.dialog}
      {promptOpen && (
        <Modal
          title={t('settings.contextAware.promptTitle')}
          onClose={() => discard.guard(() => setPromptOpen(false))}
          locked={promptSaving || discard.confirming}
          showCloseButton
          panelClassName="w-[720px]"
        >
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            {t('settings.contextAware.promptDesc')}
          </p>
          <textarea
            value={promptDraft}
            onChange={(event) => setPromptDraft(event.target.value)}
            aria-label={t('settings.contextAware.promptEditorAria')}
            spellCheck={false}
            rows={14}
            className={textareaClass('default', 'mt-4')}
          />
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => void resetPrompt()}
              disabled={promptSaving || promptDraft === CONTEXT_SELECTION_EDIT_PROMPT}
              className="inline-flex items-center gap-1.5 px-2 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden />
              {t('settings.contextAware.resetPrompt')}
            </button>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPromptOpen(false)}
                disabled={promptSaving}
                className={buttonVariants({ variant: 'outline', size: 'xs' })}
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={() => void savePrompt()}
                disabled={promptSaving || !promptDraft.trim()}
                className={buttonVariants({ size: 'xs' })}
              >
                {promptSaving ? t('settings.contextAware.savingPrompt') : t('common.save')}
              </button>
            </div>
          </div>
        </Modal>
      )
      }
    </>
  )
}
