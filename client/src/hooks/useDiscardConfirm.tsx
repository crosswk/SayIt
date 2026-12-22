// 表单里有没保存的内容时，关闭之前先问一句。
//
// 为什么需要：弹窗点一下遮罩或按 Esc 就关，刚粘进去的密钥、写了半天的提示词跟着没了。
// 没改过东西就直接关，不多问。

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { useT } from '@/i18n/useT'

/**
 * `guard(action)`：没改过就直接执行，改过就先弹确认，用户选「放弃」才执行。
 * `dialog` 放进 JSX；`confirming` 传给外层 Modal 的 `locked`，否则一次 Esc 会同时作用在两个弹窗上。
 */
export function useDiscardConfirm(dirty: boolean) {
  const t = useT()
  const [pending, setPending] = useState<(() => void) | null>(null)

  const guard = (action: () => void) => {
    // 存函数要包一层：直接 setPending(action) 会被 React 当成 updater 执行掉
    if (dirty) setPending(() => action)
    else action()
  }

  const dialog = pending && (
    <Modal title={t('discard.title')} onClose={() => setPending(null)} panelClassName="w-[380px]">
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{t('discard.body')}</p>
      <div className="mt-5 flex items-center justify-end gap-2">
        <Button variant="outline" onClick={() => { setPending(null); pending() }}>{t('discard.discard')}</Button>
        <Button data-modal-autofocus onClick={() => setPending(null)}>{t('discard.keep')}</Button>
      </div>
    </Modal>
  )

  return { guard, confirming: pending !== null, dialog }
}
