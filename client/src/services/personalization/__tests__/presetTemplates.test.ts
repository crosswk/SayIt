import { beforeEach, describe, expect, it, vi } from 'vitest'

const settings = vi.hoisted(() => new Map<string, unknown>())
vi.mock('@/services/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/store')>()),
  getSetting: async (key: string, fallback: unknown) => settings.get(key) ?? fallback,
  setSetting: async (key: string, value: unknown) => { settings.set(key, value) },
}))

import { PRESET_DESCRIPTION_MAX_CHARS } from '@/services/promptWriter'
import type { PromptPreset } from '@/services/store'
import { BUILTIN_APP_RULES, createDefaultUserStats, enableRecommendedRules } from '../defaults'
import { PRESET_TEMPLATES, presetTemplateById } from '../presetTemplates'
import { resolvePromptRouting } from '../promptRouter'
import { enableRecommendedRulesForNewUser, getAppPromptRules, saveAppPromptRules } from '../store'
import type { AppPromptRule } from '../types'

const intent: PromptPreset = { id: 'intent', name: 'Intent', systemPrompt: 'INTENT', builtin: true }

const route = (processName: string, appRules: AppPromptRule[], presets = [intent]) => resolvePromptRouting({
  appContext: { processName }, presets, activePresetId: 'intent', appRules, userStats: createDefaultUserStats(),
})

describe('official templates', () => {
  it('are complete in both languages, and the prompt repeats the example shown in the market', () => {
    expect(new Set(PRESET_TEMPLATES.map((item) => item.id)).size).toBe(PRESET_TEMPLATES.length)
    for (const item of PRESET_TEMPLATES) {
      for (const text of Object.values(item.text)) {
        for (const value of Object.values(text)) expect(value.trim(), item.id).not.toBe('')
        expect(text.systemPrompt, item.id).not.toContain('undefined')
        expect(text.description.length, item.id).toBeLessThanOrEqual(PRESET_DESCRIPTION_MAX_CHARS)
      }
      // 市场里的示例必须是提示词真的会给出的结果，不能各写各的
      expect(item.text['zh-CN'].systemPrompt, item.id).toContain(item.text['zh-CN'].written)
      expect(item.text['zh-CN'].systemPrompt, item.id).toContain(item.text['zh-CN'].said)
    }
  })
})

describe('switching by app', () => {
  const on = enableRecommendedRules(BUILTIN_APP_RULES)

  it('never lists one process under two apps', () => {
    const names = BUILTIN_APP_RULES.flatMap((rule) => rule.matcher.processNames.map((name) => name.toLowerCase()))
    expect(new Set(names).size).toBe(names.length)
  })

  it('points every built-in rule at a preset that exists', () => {
    for (const rule of BUILTIN_APP_RULES) {
      expect(['intent', 'faithful'].includes(rule.presetId!) || presetTemplateById(rule.presetId), rule.id).toBeTruthy()
    }
  })

  it('uses the template although the user never added it, and records the real app', () => {
    for (const [process, app, preset] of [['Weixin.exe', 'weixin', 'lib_chat'], ['workbuddy.exe', 'workbuddy', 'lib_ai_request'], ['DeepSeek Harness.exe', 'deepseek', 'lib_ai_request'], ['winword.exe', 'word', 'lib_longform']]) {
      const resolved = route(process, on)
      expect([resolved.appId, resolved.preset.id]).toEqual([app, preset])
      expect(resolved.systemPrompt).toContain(presetTemplateById(preset)!.text['zh-CN'].systemPrompt)
    }
    expect(route('chrome.exe', on).preset.id).toBe('intent')
  })

  it('prefers the copy the user added and edited', () => {
    const mine: PromptPreset = { id: 'lib_chat', name: 'mine', systemPrompt: 'MINE' }
    expect(route('weixin.exe', on, [intent, mine]).systemPrompt).toContain('MINE')
  })

  it('turning it on leaves rules the user already uses untouched', () => {
    const custom = BUILTIN_APP_RULES.map((rule) => (rule.id === 'weixin' ? { ...rule, enabled: true, presetId: 'casual', promptAppend: 'x' } : rule))
    const next = enableRecommendedRules(custom)
    expect(next.find((rule) => rule.id === 'weixin')).toBe(custom.find((rule) => rule.id === 'weixin'))
    expect(next.find((rule) => rule.id === 'qq')?.enabled).toBe(true)
    expect(next.find((rule) => rule.id === 'outlook')?.enabled).toBe(false)
  })
})

describe('stored rules', () => {
  beforeEach(() => settings.clear())
  const oldWeixin: AppPromptRule = {
    ...BUILTIN_APP_RULES.find((rule) => rule.id === 'weixin')!,
    presetId: 'casual',
    promptAppend: '适合微信聊天。输出可直接发送的自然口语短消息，简洁亲切，不要用书面或邮件腔。',
  }
  const weixin = async () => (await getAppPromptRules()).find((rule) => rule.id === 'weixin')!

  it('moves an untouched old default to the new one', async () => {
    await saveAppPromptRules([oldWeixin])
    expect((await weixin()).presetId).toBe('lib_chat')
  })

  it('keeps an old rule that is on or was edited', async () => {
    await saveAppPromptRules([{ ...oldWeixin, enabled: true }])
    expect((await weixin()).presetId).toBe('casual')
    await saveAppPromptRules([{ ...oldWeixin, promptAppend: 'mine' }])
    expect(await weixin()).toMatchObject({ presetId: 'casual', promptAppend: 'mine' })
  })

  it('is on by default for a new install', async () => {
    expect((await weixin()).enabled).toBe(false)
    await enableRecommendedRulesForNewUser()
    expect((await weixin()).enabled).toBe(true)
  })
})
