import { useEffect, useState } from 'react'
import { getWorkMode } from '@/services/transcription'
import { loadServerAiSource } from '@/services/transcription/serverAiSource'
import { getServerAiAvailability, subscribeServerAiAvailability } from '@/services/transcription/serverAiAvailability'
import { translateUsesServerAi } from '@/services/voiceActions/translateRoute'

/**
 * 下拉框里「跟随当前」那一项此刻是不是交给服务器：服务器模式、AI 来源是「由服务器整理」、
 * 服务器报告带 AI。语音翻译和选区编辑共用，两处默认项的文字跟 AI 整理一致（用户 2026-12-23：
 * 写成「沿用当前 AI 服务」会让人以为是「AI 服务」页里启用的那个，其实是服务器）。
 * 和录音器用同一个判断（translateUsesServerAi）；单独选了服务时下拉框显示那个服务，用不到这里。
 */
export function useAiFollowsServer(): boolean {
  const [source, setSource] = useState<'managed' | 'custom' | null>(null)
  const [serverLlm, setServerLlm] = useState(() => getServerAiAvailability().serverLlm)
  useEffect(() => {
    let cancelled = false
    void loadServerAiSource().then((value) => { if (!cancelled) setSource(value) }).catch(() => { })
    const unsubscribe = subscribeServerAiAvailability(() => setServerLlm(getServerAiAvailability().serverLlm))
    return () => { cancelled = true; unsubscribe() }
  }, [])
  return source !== null && translateUsesServerAi({ workMode: getWorkMode(), serverAiSource: source, ownProfile: false, serverLlm })
}
