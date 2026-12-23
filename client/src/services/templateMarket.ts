// 模板市场：看别人分享的润色模式、分享自己的、撤回。服务端见 server/backend/app/preset_templates.py。
//
// 分享的内容要管理员审核通过才会出现在市场里。没有点赞、收藏和排行（用户 2026-12-22 定：人不够，会是一排 0），
// 添加次数只在服务端记着。
//
// 市场只有官方服务器上有一份：自己部署服务器的用户也要看得到，所以不跟着「服务地址」走；
// 只有填的是官方测试地址（dev.sayitapp.site）时才用它，方便上线前试。

import { presetTemplateById, PRESET_TEMPLATES, toPromptPreset } from './personalization/presetTemplates'
import * as bridge from './bridge'
import { addRuntimeEvent } from './debugLog'
import { getBackendBaseUrl, getOfficialUpdateBaseUrl } from './runtimeConfig'
import { getBuiltinPromptPresets, type PromptPreset } from './store'
import type { PresetIconId } from '@/components/ui/preset-icon'
import { t, type Locale } from '@/i18n'

const TIMEOUT_MS = 15_000
const MARKET_ID_PREFIX = 'mkt_'

export const TEMPLATE_LIMITS = { name: 24, example: 1000, author: 24, prompt: 10_000 } as const

export interface MarketTemplate {
  /** 添加后那份润色模式的 id，靠它判断「已添加」 */
  id: string
  name: string
  description: string
  /** 可能是更新版本才有的图标，画之前过一遍 presetIconId */
  icon?: string
  said: string
  written: string
  systemPrompt: string
  /** 投稿人的署名；官方模板没有 */
  author?: string
  official: boolean
}

export type TemplateStatus = 'pending' | 'approved' | 'rejected'

export interface MyTemplate extends MarketTemplate {
  status: TemplateStatus
  /** 没通过时管理员写的原因 */
  reviewNote: string
}

export interface TemplateDraft {
  name: string
  description: string
  said: string
  written: string
  systemPrompt: string
  author: string
  icon: PresetIconId
}

interface TemplateRow {
  template_id: string
  name: string
  description: string
  said: string
  written: string
  system_prompt: string
  author?: string
  icon?: string
  status?: TemplateStatus
  review_note?: string
}

export class TemplateMarketError extends Error {
  constructor(readonly code: string) {
    super(code)
  }
}

export function templateMarketBaseUrl(): string {
  const base = getBackendBaseUrl()
  try {
    const host = new URL(base).hostname
    if (host === 'sayitapp.site' || host.endsWith('.sayitapp.site')) return base
  } catch { /* 地址写坏了就用官方的 */ }
  return getOfficialUpdateBaseUrl()
}

async function request<T>(path: string, body?: unknown): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${templateMarketBaseUrl()}/api/preset-templates${path}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      ...(body !== undefined && {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    })
  } catch {
    throw new TemplateMarketError('network')
  }
  const data = await response.json().catch(() => null) as { error?: string } | null
  if (!response.ok) throw new TemplateMarketError(data?.error || `http_${response.status}`)
  // 旧版服务器没有这个接口时，静态站点可能回一个 200 的网页
  if (!data) throw new TemplateMarketError('bad_response')
  return data as T
}

async function deviceId(): Promise<string> {
  const info = await bridge.getClientRuntimeInfo().catch(() => null)
  if (!info?.deviceId) throw new TemplateMarketError('no_device')
  return info.deviceId
}

function fromRow(row: TemplateRow): MarketTemplate {
  return {
    id: `${MARKET_ID_PREFIX}${row.template_id}`,
    name: row.name,
    description: row.description,
    said: row.said,
    written: row.written,
    systemPrompt: row.system_prompt,
    author: row.author || undefined,
    icon: row.icon || undefined,
    official: false,
  }
}

const remoteId = (id: string) => id.slice(MARKET_ID_PREFIX.length)

/** 这份润色模式是不是从市场添加来的（官方的或别人分享的）。这些不给「分享」入口。 */
export function isFromMarket(presetId: string): boolean {
  return presetId.startsWith(MARKET_ID_PREFIX) || presetTemplateById(presetId) !== undefined
}

/** 不默认摆在页面上的内置润色模式：在市场里列出来，添加 = 放回页面（见 AIInstructionsPage）。 */
export function isOptionalBuiltin(presetId: string): boolean {
  return presetId === 'zh2en'
}

/** 官方模板跟着应用走，断网也看得到。 */
export function officialTemplates(locale: Locale): MarketTemplate[] {
  const templates = PRESET_TEMPLATES.map((item) => ({ id: item.id, icon: item.icon as string, ...item.text[locale], official: true }))
  const zh2en: MarketTemplate = {
    id: 'zh2en',
    icon: 'translate',
    name: t('builtinPreset.zh2en'),
    description: t('promptPreset.builtinDesc.zh2en'),
    // i18n-allow-start: 示例取自这个模式提示词里的例子，说中文、出英文，两种界面语言一样
    said: '那个，明天下午两点半的部门例会，我们改到五层的一号会议室吧，大家记得准时参加。',
    written: "Let's move tomorrow afternoon's 2:30 department regular meeting to Meeting Room 1 on the 5th floor. Everyone please remember to attend on time.",
    // i18n-allow-end
    systemPrompt: getBuiltinPromptPresets(locale === 'en' ? 'en' : 'zh-CN').find((preset) => preset.id === 'zh2en')?.systemPrompt ?? '',
    official: true,
  }
  const at = templates.findIndex((item) => item.id === 'lib_no_punctuation')
  return [...templates.slice(0, at), zh2en, ...templates.slice(at)]
}

export function marketTemplateToPreset(item: MarketTemplate, locale: Locale): PromptPreset {
  const official = item.official ? presetTemplateById(item.id) : undefined
  if (official) return toPromptPreset(official, locale)
  return { id: item.id, name: item.name, description: item.description, ...(item.icon && { icon: item.icon }), systemPrompt: item.systemPrompt }
}

/** 审核通过的投稿，新的在前。 */
export async function fetchSharedTemplates(locale: Locale): Promise<MarketTemplate[]> {
  const { items } = await request<{ items: TemplateRow[] }>(`?locale=${encodeURIComponent(locale)}`)
  if (!Array.isArray(items)) throw new TemplateMarketError('bad_response')
  return items.map(fromRow)
}

/** 自己投过的稿和审核结果。撤回的不返回。 */
export async function fetchMyTemplates(): Promise<MyTemplate[]> {
  const { items } = await request<{ items: TemplateRow[] }>('/mine', { machine_id: await deviceId() })
  if (!Array.isArray(items)) throw new TemplateMarketError('bad_response')
  return items.map((row) => ({ ...fromRow(row), status: row.status ?? 'pending', reviewNote: row.review_note ?? '' }))
}

export async function submitTemplate(draft: TemplateDraft, locale: Locale): Promise<void> {
  const info = await bridge.getClientRuntimeInfo().catch(() => null)
  await request('', {
    machine_id: await deviceId(),
    app_version: info?.clientVersion ?? '',
    locale,
    name: draft.name.trim(),
    description: draft.description.trim(),
    said: draft.said.trim(),
    written: draft.written.trim(),
    system_prompt: draft.systemPrompt.trim(),
    author: draft.author.trim(),
    icon: draft.icon,
  })
  addRuntimeEvent('info', 'template-market', 'Template submitted', { promptChars: draft.systemPrompt.length })
}

export async function withdrawTemplate(id: string): Promise<void> {
  await request(`/${remoteId(id)}/withdraw`, { machine_id: await deviceId() })
}

/** 记一次添加。只为以后知道哪些有人用，失败了不影响任何事。 */
export function noteTemplateAdded(item: MarketTemplate): void {
  if (!item.official) void request(`/${remoteId(item.id)}/added`, {}).catch(() => { })
}
