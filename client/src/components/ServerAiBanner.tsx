// 首页横幅：服务器不提供 AI 整理时，告诉受影响的人现在是什么情况、下一步去哪。
//
// 只给真正受影响的人看：服务器模式、AI 整理开着、来源是「SayIt 服务器」、服务端报了 llm=false。
// 已经自动改用自己 AI 服务的，显示一条说明（不打扰，可关掉）。
// 和服务器公告的分工：公告留给不认识这个信号的旧版本（≤0.2.6），新版本靠这里，见 serverAiAvailability.ts。

import { useSyncExternalStore } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, Info, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n/useT'
import { useAiEnabled } from '@/hooks/useAiEnabled'
import { setAiEnabled } from '@/stores/aiEnabled'
import { getWorkMode } from '@/services/transcription'
import { getRuntimeServerAiSource } from '@/services/transcription/serverAiSource'
import {
  dismissServerAiBanner,
  getServerAiAvailability,
  subscribeServerAiAvailability,
} from '@/services/transcription/serverAiAvailability'

export default function ServerAiBanner() {
  const t = useT()
  const navigate = useNavigate()
  const aiEnabled = useAiEnabled()
  const availability = useSyncExternalStore(subscribeServerAiAvailability, getServerAiAvailability)

  if (availability.bannerDismissed || availability.serverLlm !== false || getWorkMode() !== 'server') return null

  const dismiss = (
    <button
      type="button"
      onClick={dismissServerAiBanner}
      className="shrink-0 rounded-full p-1 text-muted-foreground/60 transition-colors hover:bg-foreground/10 hover:text-foreground"
      aria-label={t('notice.dismiss')}
    >
      <X className="h-4 w-4" />
    </button>
  )

  if (availability.switchedTo !== null) {
    return (
      <div className="mb-6 flex items-start gap-3 rounded-xl border border-blue-500/40 bg-blue-500/10 px-4 py-3.5">
        <Info className="mt-0.5 h-5 w-5 shrink-0 text-blue-500" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-foreground">{t('serverAi.switchedTitle')}</p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {t('serverAi.switchedBody', { model: availability.switchedTo || t('serverAi.yourModel') })}
          </p>
        </div>
        {dismiss}
      </div>
    )
  }

  // 关着 AI 整理、或已经改用自己的 AI 服务的人不受影响
  if (!aiEnabled || getRuntimeServerAiSource() !== 'managed') return null

  return (
    <div className="mb-6 flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3.5">
      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-foreground">{t('serverAi.unavailableTitle')}</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{t('serverAi.unavailableBody')}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" className="h-7 px-3 text-xs" onClick={() => navigate('/ai-service')}>
            {t('serverAi.configure')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-3 text-xs"
            // 关掉 AI 整理：开关就和实际效果一致了，横幅也随之消失
            onClick={() => void setAiEnabled(false)}
          >
            {t('serverAi.rawOnly')}
          </Button>
        </div>
      </div>
      {dismiss}
    </div>
  )
}
