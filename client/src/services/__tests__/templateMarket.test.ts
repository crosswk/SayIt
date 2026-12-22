import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ base: 'https://sayitapp.site' }))
vi.mock('../runtimeConfig', () => ({ getBackendBaseUrl: () => mocks.base, getOfficialUpdateBaseUrl: () => 'https://sayitapp.site' }))
vi.mock('../bridge', () => ({ getClientRuntimeInfo: async () => ({ deviceId: 'sayit-test', clientVersion: '0.2.9' }) }))
vi.mock('../debugLog', () => ({ addRuntimeEvent: vi.fn() }))

import {
  fetchMyTemplates,
  fetchSharedTemplates,
  isFromMarket,
  marketTemplateToPreset,
  noteTemplateAdded,
  officialTemplates,
  submitTemplate,
  templateMarketBaseUrl,
  withdrawTemplate,
} from '../templateMarket'

const row = { template_id: 'abc', name: '周报', description: '整理成周报', said: '嗯', written: '好', system_prompt: 'P', author: '', icon: 'chart' }

describe('template market client', () => {
  const fetchMock = vi.fn()
  const respond = (body: unknown, status = 200) => fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }))
  beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock); mocks.base = 'https://sayitapp.site' })
  afterEach(() => vi.unstubAllGlobals())

  it('always talks to the official server, except on its test site', () => {
    mocks.base = 'http://192.168.1.5:8000'
    expect(templateMarketBaseUrl()).toBe('https://sayitapp.site')
    mocks.base = 'https://dev.sayitapp.site'
    expect(templateMarketBaseUrl()).toBe('https://dev.sayitapp.site')
    mocks.base = 'https://sayitapp.site.evil.com'
    expect(templateMarketBaseUrl()).toBe('https://sayitapp.site')
  })

  it('turns a shared template into a preset that is recognised as added', async () => {
    respond({ items: [row] })
    const [item] = await fetchSharedTemplates('zh-CN')
    expect(marketTemplateToPreset(item, 'zh-CN')).toEqual({ id: 'mkt_abc', name: '周报', description: '整理成周报', icon: 'chart', systemPrompt: 'P' })
    expect(isFromMarket(item.id)).toBe(true)
    expect(isFromMarket(officialTemplates('zh-CN')[0].id)).toBe(true)
    expect(isFromMarket('mxytm5q2')).toBe(false)
  })

  it('reports an old server or an error page as a failure, not an empty market', async () => {
    respond({ detail: 'Not Found' }, 404)
    await expect(fetchSharedTemplates('en')).rejects.toMatchObject({ code: 'http_404' })
    fetchMock.mockResolvedValueOnce(new Response('<html></html>'))
    await expect(fetchSharedTemplates('en')).rejects.toMatchObject({ code: 'bad_response' })
  })

  it('submits, lists and withdraws with the device id', async () => {
    respond({ template_id: 'abc', status: 'pending' })
    await submitTemplate({ name: ' 周报 ', description: 'd', said: 's', written: 'w', systemPrompt: 'P', author: '', icon: 'chart' }, 'zh-CN')
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ machine_id: 'sayit-test', name: '周报', system_prompt: 'P', locale: 'zh-CN', icon: 'chart' })
    respond({ items: [{ ...row, status: 'rejected', review_note: '太短' }] })
    expect(await fetchMyTemplates()).toMatchObject([{ id: 'mkt_abc', status: 'rejected', reviewNote: '太短' }])
    respond({})
    await withdrawTemplate('mkt_abc')
    expect(fetchMock.mock.calls[2][0]).toBe('https://sayitapp.site/api/preset-templates/abc/withdraw')
  })

  it('passes the server reason through and ignores failures when counting', async () => {
    respond({ error: 'rate_limited' }, 429)
    await expect(withdrawTemplate('mkt_abc')).rejects.toMatchObject({ code: 'rate_limited' })
    noteTemplateAdded(officialTemplates('en')[0])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
