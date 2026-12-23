import { beforeEach, describe, expect, it, vi } from 'vitest'

const settings = vi.hoisted(() => new Map<string, unknown>())
vi.mock('@/services/store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/store')>()),
  getSetting: async (key: string, fallback: unknown) => settings.get(key) ?? fallback,
  setSetting: async (key: string, value: unknown) => { settings.set(key, value) },
}))

import { PRESET_DESCRIPTION_MAX_CHARS } from '@/services/promptWriter'
import type { PromptPreset } from '@/services/store'
import { applyRecommendedRules, assignRule, BUILTIN_APP_RULES, createDefaultUserStats } from '../defaults'
import { PRESET_TEMPLATES, presetTemplateById } from '../presetTemplates'
import { resolvePromptRouting } from '../promptRouter'
import { APP_RULES_ENABLED_KEY, applyDefaultAppRules, getActiveAppPromptRules, getAppPromptRules, saveAppPromptRules } from '../store'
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
  const on = applyRecommendedRules(BUILTIN_APP_RULES)

  it('never lists one process under two apps', () => {
    const names = BUILTIN_APP_RULES.flatMap((rule) => rule.matcher.processNames.map((name) => name.toLowerCase()))
    expect(new Set(names).size).toBe(names.length)
  })

  it('points every built-in rule at a preset that exists', () => {
    for (const rule of BUILTIN_APP_RULES) {
      expect(!rule.presetId || rule.presetId === 'intent' || presetTemplateById(rule.presetId), rule.id).toBeTruthy()
    }
  })

  it('uses the template although the user never added it, and records the real app', () => {
    for (const [process, app, preset] of [['Weixin.exe', 'weixin', 'lib_chat'], ['workbuddy.exe', 'workbuddy', 'lib_ai_request'], ['DeepSeek Harness.exe', 'deepseek', 'lib_ai_request'], ['codex.exe', 'codex', 'lib_ai_request'], ['kiro.exe', 'kiro', 'lib_ai_request'], ['outlook.exe', 'outlook', 'lib_email'], ['winword.exe', 'word', 'lib_longform']]) {
      const resolved = route(process, on)
      expect([resolved.appId, resolved.preset.id]).toEqual([app, preset])
      expect(resolved.systemPrompt).toContain(presetTemplateById(preset)!.text['zh-CN'].systemPrompt)
    }
    expect(route('chrome.exe', on).preset.id).toBe('intent')
    // 只在清单里、没替用户决定放哪的，默认不启用
    expect(on.find((rule) => rule.id === 'terminal')?.enabled).toBe(false)
  })

  it('prefers the copy the user added and edited', () => {
    const mine: PromptPreset = { id: 'lib_chat', name: 'mine', systemPrompt: 'MINE' }
    expect(route('weixin.exe', on, [intent, mine]).systemPrompt).toContain('MINE')
  })

  it('leaves apps alone that the user already covered with a rule of their own', () => {
    const own: AppPromptRule = { ...BUILTIN_APP_RULES[0], id: 'custom_1', builtin: false, enabled: true, presetId: 'casual', matcher: { processNames: ['Doubao.exe'] } }
    const next = applyRecommendedRules([own, ...BUILTIN_APP_RULES])
    expect(next.find((rule) => rule.id === 'doubao')?.enabled).toBe(false)
    expect(next.find((rule) => rule.id === 'qq')?.enabled).toBe(true)
    expect(route('doubao.exe', next).matchedRule?.id).toBe('custom_1')
  })

  it('keeps an app in one preset only', () => {
    const weixin = on.find((rule) => rule.id === 'weixin')!
    const moved = assignRule(on, { ...weixin, presetId: 'lib_work' })
    expect(moved.filter((rule) => rule.id === 'weixin')).toHaveLength(1)
    expect(route('weixin.exe', moved).preset.id).toBe('lib_work')
    // 自己建的规则管了同一个进程：内置那条要让位
    const custom = assignRule(moved, { ...weixin, id: 'custom_2', builtin: false, presetId: 'lib_tactful', matcher: { processNames: ['WEIXIN.EXE'] } })
    expect(custom.filter((rule) => rule.enabled && rule.matcher.processNames.some((name) => name.toLowerCase() === 'weixin.exe'))).toHaveLength(1)
    expect(route('weixin.exe', custom).preset.id).toBe('lib_tactful')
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

  it('moves an old default that is on as well, but never one the user edited', async () => {
    await saveAppPromptRules([{ ...oldWeixin, enabled: true }])
    expect(await weixin()).toMatchObject({ enabled: true, presetId: 'lib_chat', promptAppend: '' })
    await saveAppPromptRules([{ ...oldWeixin, enabled: true, promptAppend: 'mine' }])
    expect(await weixin()).toMatchObject({ presetId: 'casual', promptAppend: 'mine' })
  })

  it('turns the common apps on once, and does not bring back what the user removed', async () => {
    expect((await weixin()).enabled).toBe(false)
    expect(await applyDefaultAppRules()).toBe(true)
    expect((await weixin()).enabled).toBe(true)
    await saveAppPromptRules((await getAppPromptRules()).map((rule) => (rule.id === 'weixin' ? { ...rule, enabled: false } : rule)))
    expect(await applyDefaultAppRules()).toBe(false)
    expect((await weixin()).enabled).toBe(false)
  })

  it('ignores every rule while the master switch is off', async () => {
    await applyDefaultAppRules()
    expect((await getActiveAppPromptRules()).some((rule) => rule.enabled)).toBe(true)
    settings.set(APP_RULES_ENABLED_KEY, false)
    expect(await getActiveAppPromptRules()).toEqual([])
    expect((await weixin()).enabled).toBe(true)
  })
})
