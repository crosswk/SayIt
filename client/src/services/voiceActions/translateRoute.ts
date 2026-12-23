// 语音翻译由谁调用 AI：服务器，还是本机用「AI 服务」里的配置。
//
// 以前一律本机调用（selectionAiOverride），理由是公共服务器只做识别、不做 AI。可用户在服务器模式下
// 把「AI 来源」留在「由服务器整理」时，自然以为翻译也是服务器做的；设置里翻译的下拉框只列本机的
// AI 服务，选不到服务器，本机的服务一欠费，翻译就怎么都失败（用户 2026-12-23 报）。
// 现在「跟随当前」= 跟随 AI 整理的来源：服务器明确说自己有 AI（ready 里 llm=true）时交给服务器，
// 其余情况照旧本机调用。单独给翻译选了服务的，总是用那一个。

export interface TranslateRouteInput {
  workMode: string
  /** 服务器模式下 AI 整理的来源 */
  serverAiSource: 'managed' | 'custom'
  /** 给翻译单独选了 AI 服务（读出了配置） */
  ownProfile: boolean
  /** 服务端最近一次 ready 报的 llm；null = 还不知道 */
  serverLlm: boolean | null
}

/** true = 交给服务器翻译；false = 本机调用自己的 AI 服务 */
export function translateUsesServerAi(input: TranslateRouteInput): boolean {
  if (input.workMode !== 'server') return false
  if (input.ownProfile) return false
  if (input.serverAiSource !== 'managed') return false
  // 不知道服务器有没有 AI 时按没有算：交给一个不做 AI 的服务器，拿回来的只会是原文
  return input.serverLlm === true
}
