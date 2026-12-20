import type { ReactNode } from 'react'
import { Info } from 'lucide-react'
import { Tooltip } from '@/components/ui/tooltip'
import { t } from '@/i18n'

/**
 * 标题旁的 ⓘ：说明文字平时收起，鼠标移上去才显示。
 *
 * 界面上大段灰字压缩以后，原来那些解释不能直接删（用户遇到不懂的地方要有地方查），
 * 统一挪到这里。提示框是 pointer-events-none 的，里面放不了可点的链接 —— 链接要留在正文里。
 */
export function InfoTip({ content, label }: { content: ReactNode; label: string }) {
  return (
    <Tooltip variant="light" content={content}>
      <Info
        aria-label={t('settings.helpAria', { label })}
        className="h-3.5 w-3.5 shrink-0 cursor-help text-faint transition-colors hover:text-muted-foreground"
      />
    </Tooltip>
  )
}
