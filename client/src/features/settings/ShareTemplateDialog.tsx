// 把自己的润色模式分享到模板市场。提交后要管理员通过才会公开（services/templateMarket.ts）。

import { useEffect, useState } from 'react'
import { Loader2, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Feedback } from '@/components/ui/feedback'
import { inputClass, textareaClass } from '@/components/ui/input'
import { Modal } from '@/components/ui/modal'
import { presetIconId } from '@/components/ui/preset-icon'
import { PresetIconPicker } from '@/components/ui/preset-icon-picker'
import { useDiscardConfirm } from '@/hooks/useDiscardConfirm'
import type { TranslationKey } from '@/i18n'
import { useLocale, useT } from '@/i18n/useT'
import {
  describePromptWriterError,
  PRESET_DESCRIPTION_MAX_CHARS,
  resolvePromptWriter,
  writePresetExample,
} from '@/services/promptWriter'
import { getSetting, setSetting, type PromptPreset } from '@/services/store'
import { submitTemplate, TEMPLATE_LIMITS, TemplateMarketError } from '@/services/templateMarket'

const AUTHOR_SETTING_KEY = 'templateMarket.author'

const ERROR_KEYS: Record<string, TranslationKey> = {
  rate_limited: 'templateMarket.err.rateLimited',
  already_submitted: 'templateMarket.err.alreadySubmitted',
}

export default function ShareTemplateDialog({
  preset,
  onSubmitted,
  onClose,
}: {
  preset: PromptPreset
  onSubmitted: () => void
  onClose: () => void
}) {
  const t = useT()
  const locale = useLocale()
  const [icon, setIcon] = useState(presetIconId(preset))
  const [name, setName] = useState(preset.name)
  const [description, setDescription] = useState(preset.description ?? '')
  const [said, setSaid] = useState('')
  const [written, setWritten] = useState('')
  const [author, setAuthor] = useState('')
  const [writerAvailable, setWriterAvailable] = useState(false)
  const [busy, setBusy] = useState<'' | 'example' | 'submit'>('')
  const [error, setError] = useState('')
  const discard = useDiscardConfirm(
    name !== preset.name || description !== (preset.description ?? '') || said !== '' || written !== '',
  )

  useEffect(() => {
    let disposed = false
    void getSetting(AUTHOR_SETTING_KEY, '').then((saved) => { if (!disposed) setAuthor(String(saved || '')) })
    void resolvePromptWriter().then((source) => { if (!disposed) setWriterAvailable(source !== null) })
    return () => { disposed = true }
  }, [])

  const handleExample = async () => {
    setBusy('example')
    setError('')
    try {
      const example = await writePresetExample(preset.systemPrompt, said)
      setSaid(example.said)
      setWritten(example.written)
    } catch (cause) {
      setError(describePromptWriterError(cause))
    } finally {
      setBusy('')
    }
  }

  const missing = [name, description, said, written].some((value) => !value.trim())
  const tooLong = preset.systemPrompt.length > TEMPLATE_LIMITS.prompt

  const handleSubmit = async () => {
    setBusy('submit')
    setError('')
    try {
      await submitTemplate({ name, description, said, written, author, icon, systemPrompt: preset.systemPrompt }, locale)
      void setSetting(AUTHOR_SETTING_KEY, author.trim())
      onSubmitted()
    } catch (cause) {
      const code = cause instanceof TemplateMarketError ? cause.code : ''
      setError(t(ERROR_KEYS[code] ?? 'templateMarket.err.network'))
      setBusy('')
    }
  }

  const label = (id: string, key: TranslationKey) => (
    <label htmlFor={id} className="mb-1.5 block text-xs font-medium text-foreground">{t(key)}</label>
  )

  return (
    <Modal title={t('templateMarket.shareTitle')} onClose={() => discard.guard(onClose)} locked={busy === 'submit' || discard.confirming} panelClassName="w-[600px]">
      {discard.dialog}
      <p className="mt-1 text-xs text-muted-foreground">{t('templateMarket.shareDesc')}</p>
      <div className="mt-4 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            {label('share-name', 'promptPreset.name')}
            <div className="flex gap-2">
              <PresetIconPicker value={icon} onChange={setIcon} />
              <input id="share-name" value={name} maxLength={TEMPLATE_LIMITS.name} onChange={(event) => setName(event.target.value)} className={inputClass('min-w-0 flex-1')} />
            </div>
          </div>
          <div>
            {label('share-author', 'templateMarket.author')}
            <input
              id="share-author"
              value={author}
              maxLength={TEMPLATE_LIMITS.author}
              placeholder={t('templateMarket.authorPlaceholder')}
              onChange={(event) => setAuthor(event.target.value)}
              className={inputClass()}
            />
          </div>
        </div>
        <div>
          {label('share-description', 'templateMarket.description')}
          <input
            id="share-description"
            value={description}
            maxLength={PRESET_DESCRIPTION_MAX_CHARS}
            placeholder={t('promptPreset.descriptionPlaceholder')}
            onChange={(event) => setDescription(event.target.value)}
            className={inputClass()}
          />
        </div>
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-3">
            <p className="text-xs font-medium">{t('templateMarket.example')}</p>
            {writerAvailable && (
              <button
                type="button"
                onClick={() => void handleExample()}
                disabled={busy !== ''}
                className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
              >
                {busy === 'example' ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <Sparkles className="h-3 w-3" aria-hidden />}
                {t(said.trim() ? 'templateMarket.exampleRun' : 'templateMarket.exampleWrite')}
              </button>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <textarea
              aria-label={t('templateMarket.said')}
              value={said}
              rows={5}
              maxLength={TEMPLATE_LIMITS.example}
              placeholder={t('templateMarket.saidPlaceholder')}
              onChange={(event) => setSaid(event.target.value)}
              className={textareaClass()}
            />
            <textarea
              aria-label={t('templateMarket.written')}
              value={written}
              rows={5}
              maxLength={TEMPLATE_LIMITS.example}
              placeholder={t('templateMarket.writtenPlaceholder')}
              onChange={(event) => setWritten(event.target.value)}
              className={textareaClass()}
            />
          </div>
        </div>
        <div>
          <p className="mb-1.5 text-xs font-medium">{t('templateMarket.prompt')}</p>
          <div className="custom-scrollbar max-h-32 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-panel p-3 text-xs text-muted-foreground">
            {preset.systemPrompt}
          </div>
        </div>
        <p className="text-xs text-muted-foreground">{t('templateMarket.publicNote')}</p>
        {(error || tooLong) && <Feedback tone="error" message={error || t('templateMarket.err.tooLong', { max: String(TEMPLATE_LIMITS.prompt) })} />}
        <div className="flex items-center justify-end gap-2">
          {missing && <span className="mr-auto text-xs text-muted-foreground">{t('templateMarket.missing')}</span>}
          <Button variant="outline" size="xs" disabled={busy === 'submit'} onClick={() => discard.guard(onClose)}>{t('promptPreset.cancel')}</Button>
          <Button size="xs" disabled={missing || tooLong || busy !== ''} onClick={() => void handleSubmit()}>
            {busy === 'submit' && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
            {t('templateMarket.submit')}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
