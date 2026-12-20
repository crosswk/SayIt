// AI 服务配置页面

import AIProviderSection from './AIProviderSection'
import { useT } from '@/i18n/useT'
import { PageHeader } from '@/components/ui/page-header'

export default function AIServicePage() {
  const t = useT()
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title={t('nav.aiService')} info={t('aiService.subtitle')} />
      <div className="space-y-6">
        <AIProviderSection />
      </div>
    </div>
  )
}
