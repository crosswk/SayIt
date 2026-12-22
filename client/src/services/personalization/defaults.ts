import type { AppPromptRule, UserStats } from './types'
import { IS_MAC } from '@/lib/platform'

// 这里的**数组顺序就是默认优先级**（自上而下先命中先生效，见 promptRouter）。
// 用户可以在界面上拖动调整，调整后的顺序存进 appPromptRules；这份清单只决定
// 「从没动过」时的初始顺序，以及后续版本新增的内置规则追加在哪。
//
// 内置规则一律只靠 processNames 判定（见 promptRouter.matchesAppPromptRule）。
// 这里**不要**再加 windowTitleIncludes：标题是「包含即命中」，一个标题能同时命中
// 多条规则 —— 曾导致在 Outlook 里写标题含「Teams」的邮件被 Teams 规则抢走。
// 标题匹配只保留给「进程名区分不了」的场景（如网页版应用，进程都是浏览器）。

interface BuiltinApp {
  id: string
  name: string
  presetId: string
  promptAppend?: string
  windows: string[]
  /**
   * macOS 上匹配 Bundle ID（promptRouter 拿「进程名」同时比 Bundle ID）。可执行文件名不可靠
   *（VS Code 的叫 Electron），所以核实过的写 Bundle ID，没核实过的按可执行文件名写。
   */
  mac: string[]
  /** mac 上名字或提示词不一样的（记事本对应「文本编辑」） */
  macOverride?: { name: string; promptAppend: string }
  /** 「按软件自动切换」一键打开时要不要包括它，新装的用户也按这个默认打开 */
  recommended?: boolean
}

// presetId 可以直接写模板 id（presetTemplates.ts）：用户没把模板添加成自己的模式也能用。
// 哪些软件进这张表：30 天使用设备数靠前的，加上同类里常见的（2026-12-22 查的生产统计）。
// 浏览器不进：同一个进程里什么都有，按进程切只会切错。
const BUILTIN_APPS: BuiltinApp[] = [
  // 聊天
  { id: 'weixin', name: 'WeChat', presetId: 'lib_chat', windows: ['weixin.exe', 'wechat.exe'], mac: ['com.tencent.xinWeChat'], recommended: true },
  { id: 'qq', name: 'QQ', presetId: 'lib_chat', windows: ['qq.exe'], mac: ['com.tencent.qq'], recommended: true },
  { id: 'wecom', name: 'WeCom', presetId: 'lib_chat', windows: ['wxwork.exe'], mac: ['com.tencent.WeWorkMac'], recommended: true },
  { id: 'dingtalk', name: 'DingTalk', presetId: 'lib_chat', windows: ['dingtalk.exe'], mac: ['com.alibaba.DingTalkMac'], recommended: true },
  { id: 'teams', name: 'Teams', presetId: 'lib_chat', windows: ['teams.exe', 'ms-teams.exe'], mac: ['com.microsoft.teams2', 'com.microsoft.teams'], recommended: true },
  { id: 'telegram', name: 'Telegram', presetId: 'lib_chat', windows: ['telegram.exe'], mac: ['ru.keepcoder.Telegram'], recommended: true },
  { id: 'whatsapp', name: 'WhatsApp', presetId: 'lib_chat', windows: ['whatsapp.exe', 'whatsapp.root.exe'], mac: ['net.whatsapp.WhatsApp'], recommended: true },
  { id: 'discord', name: 'Discord', presetId: 'lib_chat', windows: ['discord.exe'], mac: ['com.hnc.Discord'], recommended: true },
  // AI 工具
  { id: 'chatgpt', name: 'ChatGPT', presetId: 'lib_ai_request', windows: ['chatgpt.exe'], mac: ['com.openai.chat', 'chatgpt'], recommended: true },
  { id: 'claude', name: 'Claude', presetId: 'lib_ai_request', windows: ['claude.exe'], mac: ['com.anthropic.claudefordesktop', 'claude'], recommended: true },
  { id: 'codex', name: 'Codex', presetId: 'lib_ai_request', windows: ['codex.exe'], mac: ['codex'], recommended: true },
  { id: 'deepseek', name: 'DeepSeek', presetId: 'lib_ai_request', windows: ['deepseek.exe', 'deepseek harness.exe'], mac: ['deepseek', 'deepseek harness'], recommended: true },
  { id: 'doubao', name: 'Doubao', presetId: 'lib_ai_request', windows: ['doubao.exe'], mac: ['doubao'], recommended: true },
  { id: 'workbuddy', name: 'WorkBuddy', presetId: 'lib_ai_request', windows: ['workbuddy.exe', 'workbuddy-app.exe'], mac: ['workbuddy'], recommended: true },
  { id: 'gemini', name: 'Gemini', presetId: 'lib_ai_request', windows: ['gemini.exe'], mac: ['gemini'], recommended: true },
  { id: 'cursor', name: 'Cursor', presetId: 'lib_ai_request', windows: ['cursor.exe'], mac: ['com.todesktop.230313mzl4w4u92'], recommended: true },
  { id: 'kiro', name: 'Kiro', presetId: 'lib_ai_request', windows: ['kiro.exe'], mac: ['dev.kiro.desktop'], recommended: true },
  { id: 'antigravity', name: 'Antigravity', presetId: 'lib_ai_request', windows: ['antigravity.exe'], mac: ['antigravity'], recommended: true },
  { id: 'trae', name: 'Trae', presetId: 'lib_ai_request', windows: ['trae.exe', 'trae cn.exe'], mac: ['trae', 'trae cn'], recommended: true },
  { id: 'opencode', name: 'OpenCode', presetId: 'lib_ai_request', windows: ['opencode.exe'], mac: ['opencode'], recommended: true },
  // 文档和笔记
  { id: 'word', name: 'Word', presetId: 'lib_longform', windows: ['winword.exe'], mac: ['com.microsoft.Word'], recommended: true },
  { id: 'wps', name: 'WPS', presetId: 'lib_longform', windows: ['wps.exe'], mac: ['com.kingsoft.wpsoffice.mac'], recommended: true },
  {
    id: 'notepad',
    name: 'Notepad',
    presetId: 'intent',
    promptAppend: '面向 Windows 记事本，适合随手记录的纯文本。输出纯文本，不要使用 Markdown 标记或特殊格式符号。', // i18n-allow: 中文口述整理 Prompt
    windows: ['notepad.exe'],
    mac: ['com.apple.TextEdit'],
    macOverride: {
      name: 'TextEdit',
      promptAppend: '面向「文本编辑」，适合随手记录的纯文本。输出纯文本，不要使用 Markdown 标记或特殊格式符号。', // i18n-allow: 中文口述整理 Prompt
    },
    recommended: true,
  },
  // 下面两个不默认打开：邮件和编辑器里写什么的都有
  {
    id: 'outlook',
    name: 'Outlook',
    presetId: 'intent',
    promptAppend: '适合工作邮件草稿。语气正式、完整，必要时自然分段，但不要编造收件人、称呼或任何事实。', // i18n-allow: 中文口述整理 Prompt
    windows: ['outlook.exe', 'olk.exe'],
    mac: ['com.microsoft.Outlook'],
  },
  {
    id: 'vscode',
    name: 'VSCode',
    presetId: 'faithful',
    promptAppend: '面向 VSCode 编辑区。保留代码、命令、文件名、API、英文术语和 Markdown 结构，不要过度润色技术内容。', // i18n-allow: 中文口述整理 Prompt
    windows: ['code.exe'],
    mac: ['com.microsoft.VSCode'],
  },
]

export const BUILTIN_APP_RULES: AppPromptRule[] = BUILTIN_APPS.map((app) => ({
  id: app.id,
  appId: app.id,
  name: IS_MAC && app.macOverride ? app.macOverride.name : app.name,
  builtin: true,
  enabled: false,
  presetId: app.presetId,
  promptAppend: (IS_MAC && app.macOverride ? app.macOverride.promptAppend : app.promptAppend) ?? '',
  matcher: { processNames: IS_MAC ? app.mac : app.windows },
}))

const RECOMMENDED_IDS = new Set(BUILTIN_APPS.filter((app) => app.recommended).map((app) => app.id))

/** 一键打开「按软件自动切换」：只打开推荐的、现在关着的；已经开着的（用户自己配过）一个字都不改。 */
export function enableRecommendedRules(rules: AppPromptRule[]): AppPromptRule[] {
  return rules.map((rule) => (!rule.enabled && RECOMMENDED_IDS.has(rule.id) ? { ...rule, enabled: true } : rule))
}

/**
 * 0.2.9 及以前这几条内置规则的默认内容。规则列表是整份存下来的，用户只要动过任何一条，其余几条的
 * 旧默认值也跟着进了存档；不认出来的话，他们打开微信规则用的还是老内容，和新装的用户不一样。
 */
const OLD_DEFAULTS: Record<string, { presetId: string; promptAppend: string }> = {
  teams: { presetId: 'intent', promptAppend: '适合即时协作聊天。优先输出可以直接发送的短消息，语气自然、清晰、简洁，避免邮件腔。' }, // i18n-allow: 旧版内置 Prompt
  kiro: { presetId: 'faithful', promptAppend: '面向开发工具输入。保留代码、命令、文件名、路径、英文标识符和 Markdown 结构，不要把技术词改写成普通中文。' }, // i18n-allow: 旧版内置 Prompt
  codex: { presetId: 'faithful', promptAppend: '面向 Codex 编码工具，多为用自然语言下达编程指令。保留代码、命令、文件名、路径和英文标识符，把要做的事说清楚，不要把技术词改写成普通中文。' }, // i18n-allow: 旧版内置 Prompt
  cursor: { presetId: 'faithful', promptAppend: '面向 Cursor 编辑区。保留代码、命令、路径、技术名词和英文标识符，不要擅自解释或补全技术内容。' }, // i18n-allow: 旧版内置 Prompt
  weixin: { presetId: 'casual', promptAppend: '适合微信聊天。输出可直接发送的自然口语短消息，简洁亲切，不要用书面或邮件腔。' }, // i18n-allow: 旧版内置 Prompt
  qq: { presetId: 'casual', promptAppend: '适合 QQ 聊天。输出轻松自然、可直接发送的短消息，口语化、简洁。' }, // i18n-allow: 旧版内置 Prompt
}

/** 没打开过、内容也没改过的旧默认规则，换成现在的默认内容。开着的不动：那是用户正在用的效果。 */
export function upgradeBuiltinRule(rule: AppPromptRule, current: AppPromptRule): AppPromptRule {
  const old = OLD_DEFAULTS[rule.id]
  if (!old || rule.enabled || rule.presetId !== old.presetId || rule.promptAppend !== old.promptAppend) return rule
  return { ...rule, presetId: current.presetId, promptAppend: current.promptAppend }
}

export function createDefaultUserStats(): UserStats {
  return {
    totalWords: 0,
    totalSessions: 0,
    domainWords: {},
    appUsageCount: {},
  }
}
