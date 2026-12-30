// AI 服务配置页面

import AIProviderSection from './AIProviderSection'
import { useT } from '@/i18n/useT'
import { PageHeader } from '@/components/ui/page-header'

export default function AIServicePage() {
  const t = useT()
  return (
    <div className="mx-auto max-w-4xl">
      {/* 选哪家的建议原来是「测试全部」前面另一个 ⓘ，和标题旁这个分开放，用户 2026-12-30 说一个就够 */}
      <PageHeader title={t('nav.aiService')} info={`${t('aiService.subtitle')}\n\n${t('ai.pickAdvice')}`} />
      <div className="space-y-6">
        <AIProviderSection />
      </div>
    </div>
  )
}
