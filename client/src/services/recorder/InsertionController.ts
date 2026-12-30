import { IS_MAC } from '@/lib/platform'
import { addRuntimeEvent } from '../debugLog'
import { isUnconfirmedPaste } from './helpers'
import type { PasteService, ProbeResult } from './PasteService'

/** 插字的结果。stale = 这一代中途失效了，调用方什么都不用做。 */
export type InsertionOutcome =
  | { kind: 'stale' }
  | { kind: 'inserted' }
  /** process：卡片上「已写入，不再提示」要加进名单的程序。只在 insert_unconfirmed 和「粘贴后没变化」的 paste_unconfirmed 时给 */
  | { kind: 'fallback'; reason: string; process?: string }

const STALE: InsertionOutcome = { kind: 'stale' }

/** 录音开始时被这些结论拦下的，插字前在同一个窗口里再探一次（取值见 inject/mod.rs 的 EditableGate）。 */
const REPROBE_GATES = new Set(['no_signal', 'uia_non_text_control'])

export interface InsertionOptions {
  runId: number
  /** 录音开始时拍的目标窗口快照；没有才现查（现查拿到的可能已经是别的窗口）。 */
  probeResult: ProbeResult | null
  finalReceivedAt: number
  protectClipboard: boolean
  /** 每次 await 之后都要验：这一代还是不是当前代。 */
  isCurrent: () => boolean
  waitForModifierRelease: () => Promise<void>
  /** 真正粘贴之前的最后一步（关掉 Esc 取消）。粘贴一旦发出就撤不回来了。 */
  beforeIrreversiblePaste: () => Promise<void>
}

/**
 * 把识别出的文字送进目标窗口：拿探测结果、判断能不能写、等修饰键松开、粘贴、给结果分类。
 * 从 RecorderOrchestrator.handleTextInsertion 拆出（模块 6），行为不变；
 * 根据结果改状态、弹卡片仍由编排器做。
 */
export class InsertionController {
  constructor(private readonly paste: PasteService) { }

  async insert(text: string, opts: InsertionOptions): Promise<InsertionOutcome> {
    const insertionStartedAt = Date.now()
    const { runId } = opts
    // 始终使用本次 final 携带的 probe 快照，不能读取可能已被下一次录音覆盖的实例字段。
    const capturedProbe = opts.probeResult
    let probe = capturedProbe ?? await this.paste.getProbeResult()
    if (!opts.isCurrent()) return STALE

    // 录音开始时的快照说「四层判据全空」(no_signal) 时，插字前在同一个窗口里再探一次。
    // 实测（PR #105 附的日志，夸克）：同一个 Chromium 窗口按热键那一刻 UIA 只给出一个
    // 不可聚焦的 Pane，十几秒后再按就是 Edit、正常插进去。可能是 Chromium 被 UIA 第一次
    // 询问时还没建好无障碍树，也可能是用户说话时才点进输入框 —— 两种情况再探一次都能救回来。
    // uia_non_text_control（按热键时焦点在按钮、菜单上）同样重探：用户常常是刚点完按钮就按热键，
    // 说话时才点回输入框。这类拒绝以前被进程名白名单放行了，这时候插字能成功，不重探就会变成弹卡片。
    // 只读控件、桌面这类明确拒绝的不重探；窗口变了（hwnd 不同）也不用
    // 新结果，否则文字会插进用户说完话后切过去的另一个窗口。
    let reprobe: Record<string, unknown> | undefined
    if (capturedProbe && !capturedProbe.editable && REPROBE_GATES.has(capturedProbe.gate ?? '')) {
      const fresh = await this.paste.getProbeResult()
      if (!opts.isCurrent()) return STALE
      const sameWindow = fresh.hwnd === capturedProbe.hwnd && fresh.hwnd !== '0'
      const adopted = sameWindow && fresh.editable && !fresh.isCurrentAppProcess
      reprobe = { gate: fresh.gate, editable: fresh.editable, sameWindow, adopted }
      addRuntimeEvent('info', 'recorder', 'Re-probed target after no_signal', {
        runId,
        probeId: capturedProbe.probeId,
        freshProbeId: fresh.probeId,
        ...reprobe,
        detail: fresh.detail,
      })
      if (adopted) probe = fresh
    }

    const usedCapturedProbe = capturedProbe !== null
    const probeAgeMs = typeof probe.completedAt === 'number' ? Date.now() - probe.completedAt : undefined
    const probeDurationMs = (
      typeof probe.completedAt === 'number'
      && typeof probe.startedAt === 'number'
    )
      ? probe.completedAt - probe.startedAt
      : undefined
    addRuntimeEvent('info', 'recorder', 'Paste decision', {
      runId,
      probeId: probe.probeId,
      editable: probe.editable,
      gate: probe.gate,
      hwnd: probe.hwnd,
      focusHwnd: probe.focusHwnd,
      pid: probe.pid,
      process: probe.process,
      verdict: probe.verdict,
      isCurrentAppProcess: probe.isCurrentAppProcess,
      windowClass: probe.windowClass,
      focusClass: probe.focusClass,
      usedCapturedProbe,
      reprobe,
      probeAgeMs,
      probeDurationMs,
      finalToDecisionMs: opts.finalReceivedAt > 0 ? insertionStartedAt - opts.finalReceivedAt : undefined,
      detail: probe.detail,
      textLen: text.length,
    })

    if (probe.isCurrentAppProcess) {
      // SayIt 自身也是 Chromium 窗口，renderer 直插对 React 受控组件无效
      // （DOM value 被设置但 React state 不同步，下次 re-render 会覆盖）。
      // 所以不走 renderer 直插，而是和外部窗口一样走 Rust paste（Ctrl+V）。
      addRuntimeEvent('info', 'recorder', 'Target is SayIt; using native paste instead of renderer insertion', {
        probeId: probe.probeId,
        editable: probe.editable,
        hwnd: probe.hwnd,
        focusHwnd: probe.focusHwnd,
      })
    }

    // 判据什么信号都没拿到（no_signal，重探之后也一样）：照样插，插完再弹复制卡片。
    // 以前这里直接只弹卡片，可这类窗口多数其实能打字（夸克、自绘界面），用户每次都得
    // 手动粘贴。插了再弹卡片，插进去了关掉就行，没插进去文字也还在卡片上。
    // 桌面、只读控件这类明确拒绝的不在此列；macOS 的 no_signal 是「焦点在按钮上」，也不算。
    // 被拒的方案：全局「强制发送」开关（PR #105），把明确拒绝的情况也一起放行了。
    const insertAnyway = !probe.editable
      && probe.gate === 'no_signal'
      && !probe.isCurrentAppProcess
      && probe.hwnd !== '0'
      && !IS_MAC

    if (!probe.editable && !insertAnyway) {
      // 目标不可编辑时只展示主动操作卡片，不提前改写用户剪贴板。
      addRuntimeEvent('info', 'recorder', 'Target is not editable; showing fallback card', {
        probeId: probe.probeId,
        pid: probe.pid,
        process: probe.process,
        verdict: probe.verdict,
        gate: probe.gate,
        isCurrentAppProcess: probe.isCurrentAppProcess,
        detail: probe.detail,
      })
      if (!opts.isCurrent()) return STALE
      return { kind: 'fallback', reason: 'not_editable' }
    }

    await opts.waitForModifierRelease()
    if (!opts.isCurrent()) return STALE

    await opts.beforeIrreversiblePaste()
    if (!opts.isCurrent()) return STALE

    // Target was editable → paste (pass the captured probe so Rust uses the original hwnd)
    const pasteStartedAt = Date.now()
    const result = await this.paste.pasteText(text, probe, opts.protectClipboard)
    if (!opts.isCurrent()) return STALE
    const pasteExecMs = Date.now() - pasteStartedAt

    // Rust 侧拿不准有没有插进去：目标以管理员运行、SayIt 没有，按键多半被 Windows 静默丢了
    // （pitfalls 28）；或者粘贴前后读到的输入框文字一点没变（reason=no_visible_change）。
    if (result.ok && result.uncertain) {
      addRuntimeEvent('warn', 'recorder', 'External text insertion unconfirmed; showing fallback card', {
        strategy: result.strategy,
        reason: result.reason,
        gate: probe.gate,
        // 和 detail 里的 pasteFocus（粘贴那一刻的焦点）对不上，就是录音期间焦点换了地方
        startControlType: probe.controlType,
        detail: result.detail,
        pasteExecMs,
      })
      if (result.reason === 'target_elevated') return { kind: 'fallback', reason: 'target_elevated' }
      // 「读得到、没变化」带上进程名，卡片上就有「已写入，不再提示」：点了以后 Rust 对这个程序
      // 不再核对（inject::user_trusts_process）。远程控制软件就是这样，字进了对面那台电脑，
      // 本机每次都读到没变化（2026-12-30 用户反馈）。管理员目标那种不给：按键是被 Windows 丢的，记住也没用。
      return {
        kind: 'fallback',
        reason: 'paste_unconfirmed',
        process: result.reason === 'no_visible_change' && probe.process ? probe.process : undefined,
      }
    }

    if (result.ok && insertAnyway) {
      addRuntimeEvent('info', 'recorder', 'Inserted without an editability signal; showing fallback card', {
        strategy: result.strategy,
        gate: probe.gate,
        process: probe.process,
        detail: result.detail,
        pasteExecMs,
      })
      return { kind: 'fallback', reason: 'insert_unconfirmed', process: probe.process }
    }

    // 报成功但拿不准的：交给兜底卡片，文字可能已经进去了，也可能没有（判据见 isUnconfirmedPaste）。
    if (result.ok && isUnconfirmedPaste(result.strategy, pasteExecMs)) {
      addRuntimeEvent('warn', 'recorder', 'External text insertion unconfirmed; showing fallback card', {
        strategy: result.strategy,
        gate: probe.gate,
        detail: result.detail,
        finalToPasteDoneMs: opts.finalReceivedAt > 0 ? Date.now() - opts.finalReceivedAt : undefined,
        pasteExecMs,
      })
      return { kind: 'fallback', reason: 'paste_unconfirmed' }
    }

    if (result.ok) {
      addRuntimeEvent('info', 'recorder', 'External text insertion succeeded', {
        strategy: result.strategy,
        // 成功侧也要留 gate：SendInput 返回成功并不代表文本真的落进了输入框
        // （UIPI 拦截是静默的），用户报「显示成功但没插进去」时，这一个字段就能
        // 说明当初是靠哪一层判据放行的，不必再让他复现一次。
        gate: probe.gate,
        startControlType: probe.controlType,
        detail: result.detail,
        attempts: result.attempts,
        finalToPasteDoneMs: opts.finalReceivedAt > 0 ? Date.now() - opts.finalReceivedAt : undefined,
        pasteExecMs,
      })

      return { kind: 'inserted' }
    }

    // Paste command failed (SendInput error, timeout, etc.). The card now lets the user
    // explicitly copy or dismiss; do not overwrite the clipboard automatically here.
    const level = result.reason === 'paste_exception' ? 'error' : 'warn'
    addRuntimeEvent(level, 'recorder', 'External text insertion failed; showing fallback card', {
      strategy: result.strategy,
      reason: result.reason,
      gate: probe.gate,
      detail: result.detail,
      attempts: result.attempts,
      finalToPasteDoneMs: opts.finalReceivedAt > 0 ? Date.now() - opts.finalReceivedAt : undefined,
      pasteExecMs: Date.now() - pasteStartedAt,
    })
    return { kind: 'fallback', reason: result.reason || 'paste_failed' }
  }
}
