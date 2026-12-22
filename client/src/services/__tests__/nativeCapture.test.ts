import { beforeEach, describe, expect, it, vi } from 'vitest'

const platform = vi.hoisted(() => ({ isMac: true }))
vi.mock('@/lib/platform', () => ({ get IS_MAC() { return platform.isMac } }))
const tauri = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: tauri.invoke, Channel: class { onmessage = () => { } } }))
const store = vi.hoisted(() => ({ values: {} as Record<string, unknown>, setSetting: vi.fn() }))
vi.mock('../store', () => ({
  getSetting: vi.fn(async (key: string, fallback: unknown) => (key in store.values ? store.values[key] : fallback)),
  setSetting: store.setSetting,
}))

import { matchRealEndpoint, realInputEndpoints } from '../audio'
import { migrateSelectedMicToNative, nativeInputsAsMediaDevices, toCaptureError } from '../nativeCapture'

const WEBKIT_ID = 'a3f1c0e29b7d4c55a3f1c0e29b7d4c55a3f1c0e29b7d4c55a3f1c0e29b7d4c55'
const natives = [
  { uid: 'BuiltInMicrophoneDevice', name: 'MacBook Pro麦克风', isDefault: false, isVirtual: false },
  { uid: 'AppleUSBAudioEngine:Jabra:1', name: 'Jabra Evolve 40', isDefault: true, isVirtual: false },
]

function stubWebDevices(list: Array<{ deviceId: string; label: string }>) {
  vi.stubGlobal('navigator', {
    mediaDevices: { enumerateDevices: vi.fn(async () => list.map((d) => ({ ...d, kind: 'audioinput', groupId: '' }))) },
  })
}

beforeEach(() => {
  platform.isMac = true
  store.values = {}
  store.setSetting.mockReset()
  store.setSetting.mockResolvedValue(undefined)
  tauri.invoke.mockReset()
  tauri.invoke.mockImplementation(async (cmd: string) => (cmd === 'native_capture_list_devices' ? natives : null))
  vi.unstubAllGlobals()
})

describe('原生设备列表做成 enumerateDevices 的格式', () => {
  it('第一项是指向当前默认设备的伪设备，设置页能写出「系统默认（Jabra）」', () => {
    const list = nativeInputsAsMediaDevices(natives)
    expect(list.map((d) => d.deviceId)).toEqual(['default', 'BuiltInMicrophoneDevice', 'AppleUSBAudioEngine:Jabra:1'])
    expect(realInputEndpoints(list).map((d) => d.label)).toEqual(['MacBook Pro麦克风', 'Jabra Evolve 40'])
    expect(matchRealEndpoint(list[0], list)?.label).toBe('Jabra Evolve 40')
  })
})

describe('Rust 报错转成带 getUserMedia 错误名的 Error', () => {
  it('认得 NotFoundError / NotAllowedError，其他归为 NativeCaptureError', () => {
    expect(toCaptureError('NotFoundError: microphone X is not available').name).toBe('NotFoundError')
    expect(toCaptureError('NotAllowedError: microphone access is denied').name).toBe('NotAllowedError')
    expect(toCaptureError('microphone Y: failed to open input stream').name).toBe('NativeCaptureError')
  })
})

describe('老版本存的 WebKit deviceId 换成 CoreAudio UID', () => {
  it('按当时的设备名找到唯一同名的原生设备，写回设置', async () => {
    store.values.selectedMic = WEBKIT_ID
    stubWebDevices([{ deviceId: WEBKIT_ID, label: 'Jabra Evolve 40 (0b0e:0305)' }])
    expect(await migrateSelectedMicToNative()).toBe('AppleUSBAudioEngine:Jabra:1')
    expect(store.setSetting).toHaveBeenCalledWith('selectedMic', 'AppleUSBAudioEngine:Jabra:1')
  })

  it('拿不到设备名（没有持久权限）时先不动，下次再试', async () => {
    store.values.selectedMic = WEBKIT_ID
    stubWebDevices([{ deviceId: WEBKIT_ID, label: '' }])
    expect(await migrateSelectedMicToNative()).toBe(WEBKIT_ID)
    expect(store.setSetting).not.toHaveBeenCalled()
  })

  it('名字有了、原生设备里却对不上：改回跟随系统默认', async () => {
    store.values.selectedMic = WEBKIT_ID
    stubWebDevices([{ deviceId: WEBKIT_ID, label: 'Some Gone Device' }])
    expect(await migrateSelectedMicToNative()).toBe('')
    expect(store.setSetting).toHaveBeenCalledWith('selectedMic', '')
  })

  it('已经是 UID、空值、或者不在 macOS 上：原样返回，不查设备', async () => {
    store.values.selectedMic = 'BuiltInMicrophoneDevice'
    expect(await migrateSelectedMicToNative()).toBe('BuiltInMicrophoneDevice')
    store.values.selectedMic = ''
    expect(await migrateSelectedMicToNative()).toBe('')
    platform.isMac = false
    store.values.selectedMic = WEBKIT_ID
    expect(await migrateSelectedMicToNative()).toBe(WEBKIT_ID)
    expect(tauri.invoke).not.toHaveBeenCalled()
    expect(store.setSetting).not.toHaveBeenCalled()
  })
})
