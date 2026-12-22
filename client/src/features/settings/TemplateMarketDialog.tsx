// 模板市场弹窗：小卡片只放名称和摘要，点开看示例和提示词（用户 2026-12-22：卡片太大，只看摘要就行）。
// 官方模板跟着应用走，别人分享的从服务器读；连不上时官方那几个照样能用。

import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, Loader2, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SelectedCheck } from '@/components/ui/choice-card'
import { Feedback } from '@/components/ui/feedback'
import { IconButton } from '@/components/ui/icon-button'
import { Modal } from '@/components/ui/modal'
import { PresetIcon, presetIconId } from '@/components/ui/preset-icon'
import { Segmented } from '@/components/ui/segmented'
import type { TranslationKey } from '@/i18n'
import { useLocale, useT } from '@/i18n/useT'
import type { PromptPreset } from '@/services/store'
import {
  fetchMyTemplates,
  fetchSharedTemplates,
  officialTemplates,
  withdrawTemplate,
  type MarketTemplate,
  type MyTemplate,
  type TemplateStatus,
} from '@/services/templateMarket'

type Tab = 'all' | 'mine'
type Remote<T> = { state: 'loading' } | { state: 'error' } | { state: 'ready'; items: T[] }

const STATUS_LABEL: Record<TemplateStatus, TranslationKey> = {
  pending: 'templateMarket.statusPending',
  approved: 'templateMarket.statusApproved',
  rejected: 'templateMarket.statusRejected',
}
const STATUS_CLASS: Record<TemplateStatus, string> = {
  pending: 'text-muted-foreground',
  approved: 'text-success-strong',
  rejected: 'text-warning-strong',
}

export default function TemplateMarketDialog({
  presets,
  initialTab = 'all',
  onAdd,
  onClose,
}: {
  presets: PromptPreset[]
  initialTab?: Tab
  onAdd: (item: MarketTemplate) => void
  onClose: () => void
}) {
  const t = useT()
  const locale = useLocale()
  const [tab, setTab] = useState<Tab>(initialTab)
  const [opened, setOpened] = useState<MarketTemplate | null>(null)
  const [shared, setShared] = useState<Remote<MarketTemplate>>({ state: 'loading' })
  const [mine, setMine] = useState<Remote<MyTemplate>>({ state: 'loading' })
  const [withdrawing, setWithdrawing] = useState('')
  const [withdrawFailed, setWithdrawFailed] = useState(false)

  const loadShared = useCallback(() => {
    setShared({ state: 'loading' })
    fetchSharedTemplates(locale)
      .then((items) => setShared({ state: 'ready', items }))
      .catch(() => setShared({ state: 'error' }))
  }, [locale])
  const loadMine = useCallback(() => {
    setMine({ state: 'loading' })
    fetchMyTemplates()
      .then((items) => setMine({ state: 'ready', items }))
      .catch(() => setMine({ state: 'error' }))
  }, [])
  useEffect(loadShared, [loadShared])
  useEffect(() => { if (tab === 'mine') loadMine() }, [tab, loadMine])

  const isAdded = (item: MarketTemplate) => presets.some((preset) => preset.id === item.id)

  const addButton = (item: MarketTemplate) => (isAdded(item) ? (
    <span className="inline-flex h-7 shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
      <SelectedCheck />
      {t('templateMarket.added')}
    </span>
  ) : (
    <Button size="xs" className="shrink-0" onClick={() => onAdd(item)}>
      <Plus className="h-3.5 w-3.5" aria-hidden />
      {t('templateMarket.add')}
    </Button>
  ))

  const handleWithdraw = async (item: MyTemplate) => {
    setWithdrawing(item.id)
    setWithdrawFailed(false)
    try {
      await withdrawTemplate(item.id)
      loadMine()
      loadShared()
    } catch {
      setWithdrawFailed(true)
    } finally {
      setWithdrawing('')
    }
  }

  const all = [...officialTemplates(locale), ...(shared.state === 'ready' ? shared.items : [])]

  return (
    <Modal title={t('templateMarket.title')} onClose={onClose} showCloseButton panelClassName="w-[1040px]">
      {opened ? (
        <TemplateDetail item={opened} action={addButton(opened)} onBack={() => setOpened(null)} />
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">{t(tab === 'all' ? 'templateMarket.desc' : 'templateMarket.mineDesc')}</p>
            <Segmented<Tab>
              label={t('templateMarket.title')}
              variant="track"
              size="xs"
              value={tab}
              onChange={setTab}
              options={[
                { value: 'all', label: t('templateMarket.tabAll') },
                { value: 'mine', label: t('templateMarket.tabMine') },
              ]}
            />
          </div>

          {/* 固定最小高度：切标签、内容从加载变成列表时弹窗不跳 */}
          <div className="mt-4 min-h-[22rem]">
            {tab === 'all' ? (
              <>
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
                  {all.map((item) => (
                    <div
                      key={item.id}
                      className="group relative flex min-h-[5.5rem] items-start gap-3 rounded-xl border border-border bg-card p-4 transition-colors hover:border-foreground/20 hover:bg-accent/40"
                    >
                      {/* 铺满整卡的按钮，和润色模式的卡片同一种做法：卡上还有「添加」，不能把整张卡做成按钮 */}
                      <button
                        type="button"
                        aria-label={item.name}
                        onClick={() => setOpened(item)}
                        className="absolute inset-0 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      />
                      <PresetIcon icon={presetIconId(item)} className="h-10 w-10" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate pr-7 text-sm font-medium">{item.name}</p>
                        <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{item.description}</p>
                        {!item.official && (
                          <p className="mt-1.5 truncate text-2xs text-muted-foreground">
                            {t('templateMarket.by', { author: item.author || t('templateMarket.anonymous') })}
                          </p>
                        )}
                      </div>
                      {/* 每张卡都摆一个「添加」太吵（用户 2026-12-22）：平时只有加过的显示对勾，悬停或键盘聚焦时才出加号 */}
                      <div className="absolute right-3 top-3">
                        {isAdded(item) ? (
                          <span className="flex h-7 w-7 items-center justify-center"><SelectedCheck label={t('templateMarket.added')} /></span>
                        ) : (
                          <IconButton
                            size="sm"
                            label={t('templateMarket.addNamed', { name: item.name })}
                            onClick={() => onAdd(item)}
                            className="opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
                          >
                            <Plus className="h-4 w-4" aria-hidden />
                          </IconButton>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                {shared.state === 'error' && (
                  <Feedback
                    tone="info"
                    className="mt-3"
                    message={t('templateMarket.loadFailed')}
                    actions={[{ label: t('templateMarket.retry'), onClick: loadShared }]}
                  />
                )}
              </>
            ) : mine.state === 'loading' ? (
              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                {t('templateMarket.loading')}
              </p>
            ) : mine.state === 'error' ? (
              <Feedback
                tone="error"
                message={t('templateMarket.err.network')}
                actions={[{ label: t('templateMarket.retry'), onClick: loadMine }]}
              />
            ) : mine.items.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t('templateMarket.mineEmpty')}</p>
            ) : (
              <div className="divide-y divide-divider">
                {withdrawFailed && <Feedback tone="error" message={t('templateMarket.err.network')} className="mb-3" />}
                {mine.items.map((item) => (
                  <div key={item.id} className="flex items-start gap-3 py-3">
                    <PresetIcon icon={presetIconId(item)} />
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-2 text-sm">
                        <span className="min-w-0 truncate">{item.name}</span>
                        <span className={`shrink-0 text-xs ${STATUS_CLASS[item.status]}`}>{t(STATUS_LABEL[item.status])}</span>
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {item.status === 'rejected' && item.reviewNote
                          ? t('templateMarket.rejectReason', { reason: item.reviewNote })
                          : item.description}
                      </p>
                    </div>
                    <Button variant="outline" size="xs" className="shrink-0" disabled={withdrawing !== ''} onClick={() => void handleWithdraw(item)}>
                      {withdrawing === item.id && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
                      {t(item.status === 'approved' ? 'templateMarket.takeDown' : 'templateMarket.withdraw')}
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </Modal>
  )
}

function TemplateDetail({ item, action, onBack }: { item: MarketTemplate; action: React.ReactNode; onBack: () => void }) {
  const t = useT()
  return (
    <div className="mt-3">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
        {t('templateMarket.back')}
      </button>
      <div className="mt-3 flex items-start gap-4">
        <PresetIcon icon={presetIconId(item)} size="lg" />
        <div className="min-w-0 flex-1">
          <p className="text-base font-semibold">{item.name}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {item.description}
            {' · '}
            {item.official ? t('templateMarket.official') : t('templateMarket.by', { author: item.author || t('templateMarket.anonymous') })}
          </p>
        </div>
        {action}
      </div>
      <dl className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg bg-panel p-3">
          <dt className="text-2xs text-muted-foreground">{t('templateMarket.said')}</dt>
          <dd className="mt-1 whitespace-pre-line break-words text-xs">{item.said}</dd>
        </div>
        <div className="rounded-lg bg-panel p-3">
          <dt className="text-2xs text-muted-foreground">{t('templateMarket.written')}</dt>
          <dd className="mt-1 select-text whitespace-pre-line break-words text-xs">{item.written}</dd>
        </div>
      </dl>
      <p className="mt-4 text-xs font-medium">{t('templateMarket.prompt')}</p>
      <div className="mt-1.5 custom-scrollbar max-h-60 select-text overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-border p-3 text-xs text-muted-foreground">
        {item.systemPrompt}
      </div>
    </div>
  )
}
