// 服务器模式下「服务器那边还能不能做 AI 整理」。
//
// 2026-11-30 公共服务器关掉了 AI 整理，自建服务器也可能根本没配 LLM。服务端在每次连接的
// ready 消息里报 `llm`，这是唯一确凿的信号；以前客户端只在调试卡片里显示它，于是 AI 整理开关
// 照样亮着、插进去的却是识别原文，用户只会觉得「整理变差了」。
//
// 这里只存状态和「提示过没有」，不碰界面：
//   · ServerProvider 收到 ready 时写入，并在条件满足时自动改用用户自己配好的 AI 服务；
//   · 录音器在插字之后取一次提示（每次运行最多一次），用悬浮窗告诉用户；
//   · 首页横幅订阅它，给出「配置 AI 服务 / 只用识别原文」两个出口。
// 为什么不靠首页公告：公告对所有版本、所有模式都弹，配好了自己 AI 的人也天天看见；
// 应用内提示只给真正受影响的人（服务器模式 + AI 开着 + 来源是 SayIt 服务器）。

import { addRuntimeEvent, SERVER_AI_LOG_SOURCE } from '../debugLog'
import { setSetting } from '../store'
import { SERVER_AI_SOURCE_KEY, setRuntimeServerAiSource } from './serverAiSource'

export interface ServerAiAvailability {
  /** 服务端最近一次 ready 报的 llm。null = 还没连上过，不知道。 */
  serverLlm: boolean | null
  /** 本次运行里自动改用了用户自己的 AI 服务（值是模型名），没改过为 null */
  switchedTo: string | null
  /** 首页横幅本次运行里被关掉了 */
  bannerDismissed: boolean
}

type Listener = () => void

let state: ServerAiAvailability = { serverLlm: null, switchedTo: null, bannerDismissed: false }
const listeners = new Set<Listener>()
/** 「已改用你的 AI」那条提示还没给用户看过 */
let switchToastPending = false
/** 「服务器不提供 AI 整理」这条提示本次运行已经出过了 */
let unavailableToastShown = false

function update(patch: Partial<ServerAiAvailability>) {
  state = { ...state, ...patch }
  for (const listener of listeners) listener()
}

export function getServerAiAvailability(): ServerAiAvailability {
  return state
}

export function subscribeServerAiAvailability(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function noteServerLlm(llm: boolean) {
  if (state.serverLlm === llm) return
  addRuntimeEvent('info', SERVER_AI_LOG_SOURCE, 'Server AI cleanup availability', { llm })
  update({ serverLlm: llm })
}

export function dismissServerAiBanner() {
  update({ bannerDismissed: true })
}

/**
 * 服务器不提供 AI 整理、用户又已经配好了自己的 AI 服务时，直接改用它。
 *
 * 会改用户的设置，所以条件卡得很死：服务端明确报了 llm=false（不是没连上），而且本机那份
 * AI 配置是完整的。这种情况下继续用「SayIt 服务器」只会得到原文，改过去只有好处；
 * 改完在下一次录音后提示一次，用户想改回去在「AI 整理」页的下拉框里选。
 */
export async function switchToCustomAi(model: string): Promise<boolean> {
  try {
    await setSetting(SERVER_AI_SOURCE_KEY, 'custom')
  } catch (error) {
    addRuntimeEvent('warn', SERVER_AI_LOG_SOURCE, 'Could not switch AI cleanup to the custom provider', { error: String(error) })
    return false
  }
  setRuntimeServerAiSource('custom')
  switchToastPending = true
  addRuntimeEvent('info', SERVER_AI_LOG_SOURCE, 'Server has no AI cleanup; switched to the custom AI provider', { model })
  update({ switchedTo: model || '' })
  return true
}

/**
 * 用户刚在设置里存了 AI 服务时补判一次要不要改用它。
 *
 * ServerProvider 只在连上服务器时判（onReady），而连接一直开着：不在这里补，服务器模式下照首页横幅
 * 填完 API Key，要重启才生效。原来「AI 服务」页上有开关可以手动打开，开关删掉后这条路必须自己通。
 */
export async function switchToOwnAiIfServerCannot(input: {
  serverMode: boolean
  source: 'managed' | 'custom'
  aiEnabled: boolean
  /** 当前启用的那份服务填齐了 */
  ready: boolean
  model: string
}): Promise<boolean> {
  if (!input.serverMode || input.source !== 'managed' || !input.aiEnabled || !input.ready) return false
  // null（还没连上过）不算「服务器不能整理」
  if (state.serverLlm !== false) return false
  return switchToCustomAi(input.model)
}

export type ServerAiToast =
  | { kind: 'switched'; model: string }
  | { kind: 'unavailable' }

/**
 * 插字之后取一条要给用户看的提示，取过就没了。
 * `unavailableThisRun` 由录音器判断：这次是服务器内置 AI 路线、AI 开着、却因为服务器没 LLM 没整理。
 */
export function takeServerAiToast(unavailableThisRun: boolean): ServerAiToast | null {
  if (switchToastPending) {
    switchToastPending = false
    return { kind: 'switched', model: state.switchedTo ?? '' }
  }
  if (unavailableThisRun && !unavailableToastShown) {
    unavailableToastShown = true
    return { kind: 'unavailable' }
  }
  return null
}

/** 测试用：每个用例从干净的状态开始 */
export function resetServerAiAvailabilityForTests() {
  state = { serverLlm: null, switchedTo: null, bannerDismissed: false }
  switchToastPending = false
  unavailableToastShown = false
  listeners.clear()
}
