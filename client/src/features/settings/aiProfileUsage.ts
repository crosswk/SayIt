// 「AI 服务」页每张卡下面的「用在哪」：这份服务此刻被哪些功能调用。
//
// 2026-12-29 起「选哪个」不在 AI 服务页做了（用户在对比页上选的方案 C）：AI 整理在 AI 整理页的下拉框里选，
// 语音翻译、随便问、选区编辑各自在自己的设置里选，AI 服务页只管增删改测。于是卡片上原来那个「选中」对勾
// 没了，换成这一行——它也回答了删一张卡之前最想知道的事：删了会影响什么。
//
// 判断规则必须和真正发请求的那几处一致，否则这一行就是在说谎：
//   - AI 整理：服务器模式且来源是「SayIt 服务器」时交给服务器，否则用启用的那份（aiProfileStore 的 activeId）。
//   - 选区编辑：单独选了就用那份；没选（或选的已删）跟着 AI 整理走（selectionAi.ts 返回 null 时走整理那条路）。
//   - 语音翻译：单独选了就用那份；没选时服务器有 AI 就交给服务器（translateRoute.ts），否则用启用的那份。
//   - 随便问：单独选了就用那份；没选时优先能联网的 DeepSeek（pickAskAutoProfile），再回落到启用的那份。
// 没填齐的服务（缺地址、密钥、模型）调不通，不算「在用」——和 AI 整理页下拉框只列填齐的服务同一个口径。

import { pickAskAutoProfile } from '@/services/voiceActions/settings'
import { isProfileComplete, type AiProfile } from './aiProviderCatalog'

export type AiUsage = 'cleanup' | 'selection' | 'translate' | 'ask'

export interface AiUsageInput {
  profiles: AiProfile[]
  /** AI 整理启用的那份（cloudAi.activeProfileId） */
  activeId: string
  aiEnabled: boolean
  /** AI 整理交给服务器：服务器模式且来源是 managed */
  cleanupUsesServer: boolean
  /** 语音翻译没单独选服务时交给服务器（translateUsesServerAi，ownProfile=false） */
  translateFollowsServer: boolean
  /** 选区编辑：上下文感知开着才会发生 */
  selection: { enabled: boolean; profileId: string }
  /** 设了快捷键 = 开着 */
  translate: { enabled: boolean; profileId: string }
  ask: { enabled: boolean; profileId: string }
}

/**
 * 交给 SayIt 服务器的那些用途（服务器模式下 AI 服务页最前面那张「SayIt 服务器」卡用）。
 * 和 aiProfileUsages 是同一套判断的另一半：一个功能要么落到某份服务上，要么落到服务器上，要么谁都不用。
 * 随便问不交给服务器（ask.ts 只在本机调用）。
 */
export function serverAiUsages(input: AiUsageInput): AiUsage[] {
  const exists = (id: string) => id !== '' && input.profiles.some((p) => p.id === id)
  const out: AiUsage[] = []
  if (input.aiEnabled && input.cleanupUsesServer) {
    out.push('cleanup')
    if (input.selection.enabled && !exists(input.selection.profileId)) out.push('selection')
  }
  if (input.translate.enabled && !exists(input.translate.profileId) && input.translateFollowsServer) out.push('translate')
  return out
}

/** 每份服务的用途，按 AI 整理 → 选区编辑 → 语音翻译 → 随便问排。没被用到的 id 不出现在结果里 */
export function aiProfileUsages(input: AiUsageInput): Record<string, AiUsage[]> {
  const usable = input.profiles.filter(isProfileComplete)
  const has = (id: string) => id !== '' && usable.some((p) => p.id === id)
  const exists = (id: string) => id !== '' && input.profiles.some((p) => p.id === id)
  const current = has(input.activeId) ? input.activeId : ''
  const result: Record<string, AiUsage[]> = {}
  const add = (id: string, usage: AiUsage) => {
    if (!has(id)) return
    const list = (result[id] ??= [])
    if (!list.includes(usage)) list.push(usage)
  }

  const cleanupTarget = input.cleanupUsesServer ? '' : current
  if (input.aiEnabled) add(cleanupTarget, 'cleanup')

  if (input.aiEnabled && input.selection.enabled) {
    add(exists(input.selection.profileId) ? input.selection.profileId : cleanupTarget, 'selection')
  }

  if (input.translate.enabled) {
    const own = input.translate.profileId
    add(exists(own) ? own : input.translateFollowsServer ? '' : current, 'translate')
  }

  if (input.ask.enabled) {
    const own = input.ask.profileId
    add(exists(own) ? own : pickAskAutoProfile(input.profiles, current)?.id ?? current, 'ask')
  }

  return result
}
