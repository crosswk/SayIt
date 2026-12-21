// 语音引擎设置页面 — 工作模式 + ASR 识别服务配置 + 识别测试

import { useEffect, useState } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { SettingsCollapsibleGroup, SettingsPanel } from './SettingsLayout'
import { getSetting, setSetting } from '@/services/store'
import { switchProvider, getWorkMode, type WorkMode } from '@/services/transcription'
import { refreshRecorderSettings, reconnectProvider } from '@/services/recorder'
import { refreshModeStatus } from '@/stores/modeStatus'
import { setEngineDraftDirty } from '@/stores/engineDraft'
import WorkModeSection from './WorkModeSection'
import CloudAPISection from './CloudAPISection'
import CloudAsrLanguageSection from './CloudAsrLanguageSection'
import LocalModeSection, { LocalModeAdvancedSection } from './LocalModeSection'
import ServerSection from './ServerSection'
import AsrTestSection from './AsrTestSection'
import { useT } from '@/i18n/useT'
import { PageHeader } from '@/components/ui/page-header'

export default function VoiceEnginePage() {
  const t = useT()
  const [workMode, setWorkMode] = useState<WorkMode>(getWorkMode)

  useEffect(() => {
    getSetting('workMode', 'server').then((value) => {
      const v = value as WorkMode
      if (v === 'server' || v === 'cloud_api' || v === 'local') setWorkMode(v)
    })
  }, [])

  const handleWorkModeChange = async (mode: WorkMode) => {
    // 换模式会整体替换下方的配置卡，上一套里没保存的输入随之消失——脏标记要跟着清，
    // 否则「识别测试」会一直以为有未保存的改动
    setEngineDraftDirty(false)
    setWorkMode(mode)
    await setSetting('workMode', mode)
    await switchProvider(mode)
    await refreshRecorderSettings()
    reconnectProvider()
    void refreshModeStatus() // 同步左下角的引擎指示与右上角的就绪徽标
  }

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title={t('nav.voiceEngine')} info={t('voiceEngine.subtitle')} />

      {/* 宽度、分组间距和设置页 / AI 整理页一致（SettingsLayout） */}
      <div className="space-y-10">
        <WorkModeSection value={workMode} onChange={(m) => void handleWorkModeChange(m)} />

        {/* id 供「工作模式」右上角的「待配置」徽标点击后滚动定位 */}
        <div id="engine-config" className="space-y-6">
          {workMode === 'local' && <LocalModeSection />}
          {/* 服务器模式只有地址、语言两行，「识别测试」并进同一组，不再单独悬在下面 */}
          {workMode === 'server' && <ServerSection><AsrTestSection workMode={workMode} /></ServerSection>}
          {workMode === 'cloud_api' && <CloudAPISection />}
          {/* 云 API 模式同理：「识别测试」跟「识别语言」排在一起。原来它单独悬在下面，和上面隔 40px、又没有线，间距看着怪 */}
          {workMode === 'cloud_api' && <CloudAsrLanguageSection><AsrTestSection workMode={workMode} /></CloudAsrLanguageSection>}
        </div>

        {/* 本地模式下「识别测试」单独一行，也装进框里，和别的分组一样（服务器、云 API 模式里它跟在识别语言下面，已经在框里） */}
        {workMode === 'local' && <SettingsPanel><AsrTestSection workMode={workMode} /></SettingsPanel>}

        {/* 本地模式的次级设置默认收起。原来展开后是四张并排的卡片，现在是一个面板里的四行 */}
        {workMode === 'local' && (
          <SettingsCollapsibleGroup icon={SlidersHorizontal} title={t('voiceEngine.advanced')} summary={t('voiceEngine.advancedDesc')}>
            <LocalModeAdvancedSection />
          </SettingsCollapsibleGroup>
        )}
      </div>
    </div>
  )
}
