import type { ReactNode } from 'react'
import { Info } from 'lucide-react'
import { Tooltip } from '@/components/ui/tooltip'
import { t } from '@/i18n'

/**
 * 标题旁的 ⓘ：说明文字平时收起，鼠标移上去才显示。
 *
 * 界面上大段灰字压缩以后，原来那些解释不能直接删（用户遇到不懂的地方要有地方查），
 * 统一挪到这里。提示框是 pointer-events-none 的，里面放不了可点的链接 —— 链接要留在正文里。
 *
 * 宽度固定在 320px：浅色提示框本身最宽 600px，一句长说明会摊成一整行，读起来要来回扫（用户 2026-12-30 指出）。
 * 反馈区、热词推荐原来各自包了一层 320px，现在所有 ⓘ 都是这个宽度。
 */
export function InfoTip({ content, label }: { content: ReactNode; label: string }) {
  return (
    <Tooltip variant="light" content={<span className="block max-w-[320px]">{content}</span>}>
      <Info
        aria-label={t('settings.helpAria', { label })}
        className="h-3.5 w-3.5 shrink-0 cursor-help text-faint transition-colors hover:text-muted-foreground"
      />
    </Tooltip>
  )
}
