import { describe, expect, it, vi } from 'vitest'

vi.mock('../../debugLog', () => ({ addRuntimeEvent: vi.fn() }))

import { InsertionController, type InsertionOptions } from '../InsertionController'
import type { PasteResult, PasteService, ProbeResult } from '../PasteService'

const probe: ProbeResult = { editable: true, hwnd: '42', process: 'GameViewer.exe', detail: '', gate: 'uia_rich_editor', probeId: 1 }

function controllerReturning(result: PasteResult) {
  const paste = {
    getProbeResult: vi.fn(async () => probe),
    pasteText: vi.fn(async () => result),
  } as unknown as PasteService
  return new InsertionController(paste)
}

const options: InsertionOptions = {
  runId: 1,
  probeResult: probe,
  finalReceivedAt: 0,
  protectClipboard: true,
  isCurrent: () => true,
  waitForModifierRelease: async () => undefined,
  beforeIrreversiblePaste: async () => undefined,
}

describe('InsertionController: cards that can be silenced per app', () => {
  it('offers "don\'t show again" when the paste left the box unchanged', async () => {
    // 远程控制软件就是这样：字进了对面那台电脑，本机读到的输入框一点没变
    const outcome = await controllerReturning({ ok: true, strategy: 'send_input', reason: 'no_visible_change', uncertain: true }).insert('你好', options)
    expect(outcome).toEqual({ kind: 'fallback', reason: 'paste_unconfirmed', process: 'GameViewer.exe' })
  })

  it('does not offer it when Windows dropped the keys of an elevated target', async () => {
    const outcome = await controllerReturning({ ok: true, strategy: 'send_input', reason: 'target_elevated', uncertain: true }).insert('你好', options)
    expect(outcome).toEqual({ kind: 'fallback', reason: 'target_elevated' })
  })
})
