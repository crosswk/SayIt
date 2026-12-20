import { afterEach, expect, it, vi } from 'vitest'
import { startCapture, stopCapture } from '../audio'

const platform = vi.hoisted(() => ({ IS_MAC: true }))
vi.mock('@/lib/platform', () => platform)
vi.mock('../debugLog', () => ({ addRuntimeEvent: vi.fn() }))

afterEach(async () => {
  await stopCapture()
  vi.unstubAllGlobals()
})

it.each([
  { mac: true, id: undefined, suppress: true, audio: true },
  { mac: true, id: 'mic', suppress: true, audio: { deviceId: { exact: 'mic' } } },
  { mac: true, id: undefined, suppress: false, audio: { noiseSuppression: false } },
  { mac: false, id: 'mic', suppress: true, audio: {
    deviceId: { exact: 'mic' }, channelCount: 1, echoCancellation: false,
    autoGainControl: false, noiseSuppression: true,
  } },
])('requests the expected input (macOS=$mac, device=$id, noise suppression=$suppress)', async ({ mac, id, suppress, audio }) => {
  platform.IS_MAC = mac
  const getUserMedia = vi.fn().mockRejectedValue(new Error('no device'))
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
  await expect(startCapture(id, vi.fn(), undefined, undefined, suppress)).rejects.toThrow('no device')
  expect(getUserMedia).toHaveBeenCalledWith({ audio })
})

it('stops a stream returned after cancellation before it can emit audio', async () => {
  platform.IS_MAC = true
  let grant!: (stream: unknown) => void
  const getUserMedia = vi.fn(() => new Promise((resolve) => { grant = resolve }))
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
  const data = vi.fn()
  const started = startCapture(undefined, data)
  await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledOnce())
  await stopCapture()
  const stop = vi.fn()
  grant({ getTracks: () => [{ stop }] })
  await expect(started).rejects.toMatchObject({ name: 'AbortError' })
  expect(stop).toHaveBeenCalledOnce()
  expect(data).not.toHaveBeenCalled()
})
