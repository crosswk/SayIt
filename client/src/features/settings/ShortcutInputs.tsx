import * as bridge from '@/services/bridge'
import { setShortcutCaptureActive } from '@/services/webviewKeyboardFallback'
import { Children, type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { t } from '@/i18n'
import { SettingsRow } from './SettingsLayout'
import { iconButtonClass } from '@/components/ui/icon-button'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import {
  displayAccelerator,
  getSingleKeyDisplay,
  isCtrlWinShortcut,
  keyEventToShortcutCandidate,
  resolveSingleKeyShortcut,
} from './utils'
import {
  canonicalizePTTShortcut,
  displayPTTShortcut,
  getAcceleratorShortcutValidationError,
  getPTTShortcutWarning,
  getPTTShortcutValidationError,
} from '@/lib/shortcutKeys'

/** 提交前校验：返回错误文案则拒绝保存（用于应用内部快捷键互斥等），返回 null 放行。 */
export type ShortcutValidate = (value: string) => Promise<string | null>

/** 冲突提示的存活时间：读完就该消失。 */
const ERROR_VISIBLE_MS = 6000

/**
 * 一次性的错误提示：显示一段时间后自动消失。
 *
 * 这类提示只说明"刚才那次按键为什么没被采纳"，一旦用户改动了冲突的另一个键（比如把
 * 「按住说话」换成别的），它就成了没人再管的陈述——挂在页面上不走，看着像设置一直有错。
 */
function useTransientMessage() {
  const [message, setMessage] = useState('')
  const timerRef = useRef<number | undefined>(undefined)
  const show = useCallback((next: string) => {
    window.clearTimeout(timerRef.current)
    setMessage(next)
    if (next) timerRef.current = window.setTimeout(() => setMessage(''), ERROR_VISIBLE_MS)
  }, [])
  useEffect(() => () => window.clearTimeout(timerRef.current), [])
  return [message, show] as const
}

let suspendCount = 0
let activeCaptureCancel: (() => void) | null = null

function isShortcutCaptureOwner(cancel: () => void) {
  return activeCaptureCancel === cancel
}

/**
 * 录制期间挂起本应用自己的全部热键，结束后恢复。
 *
 * 不挂起的话，按到已绑定的键（如免提的右 Alt）会先被热键链路吃掉：webview 回退监听
 * 直接 emit toggle-hands-free 弹出悬浮窗开始录音，组合键则被 RegisterHotKey 抢走、
 * 根本送不到 webview——两种情况都录不进新设置。
 *
 * `cancel` 必须是稳定引用（useCallback），否则每次渲染都会重挂一遍挂起/恢复。
 */
function useSuspendHotkeys(active: boolean, cancel: () => void) {
  useEffect(() => {
    if (!active) return
    // 全页面只允许一个录制 owner。打开新框时先取消旧框，避免两个 window 监听器
    // 同时保存同一次按键，并绕过双方基于旧设置快照做的互斥校验。
    if (activeCaptureCancel && activeCaptureCancel !== cancel) {
      activeCaptureCancel()
    }
    activeCaptureCancel = cancel

    // 计数保护 effect 清理的短暂交叠：旧 owner 的 cleanup 不能提前恢复热键。
    suspendCount += 1
    if (suspendCount === 1) {
      setShortcutCaptureActive(true)
      bridge.beginShortcutCapture()
    }
    // 切走到别的程序就取消录制：录制态一直挂着的话，热键会一直处于挂起状态，
    // 用户回头只会觉得"热键突然不管用了"。
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener('blur', cancel)
      if (activeCaptureCancel === cancel) activeCaptureCancel = null
      suspendCount -= 1
      if (suspendCount === 0) {
        setShortcutCaptureActive(false)
        bridge.endShortcutCapture()
      }
    }
  }, [active, cancel])
}

/**
 * 快捷键按钮的外框。固定一个最小宽度、内容居中：设置页里几行快捷键上下排着，
 * 按内容撑开的话「右 Alt」和「Ctrl + Alt + Q」宽度不同，左边框参差不齐。
 * 10rem 装得下「Ctrl + Shift + T」这类三键组合和「请按下按键」；更长的组合会撑宽，但很少见。
 * 试过 12.125rem（为了和下拉框 w-56 左对齐），用户嫌太宽。
 */
const SHORTCUT_BOX_CLASS = 'flex min-w-[10rem] items-center justify-center gap-1 whitespace-nowrap rounded-md border px-2 py-1.5 text-sm transition-colors'

/**
 * 清空按钮。没有值、正在录制时也**占着位置**（只是看不见），
 * 否则设了键的行多出一个按钮，快捷键框就比没设的行往左缩一截，上下对不齐。
 * 隐藏用内联 style，不用 Tailwind 的 invisible 类（pitfalls 11：类要扫源码才产出）。
 */
function ClearShortcutButton({ visible, onClear }: { visible: boolean; onClear: () => void }) {
  return (
    <button
      type="button"
      onClick={onClear}
      className={iconButtonClass('xs')}
      title={t('shortcutInput.clear')}
      aria-label={t('shortcutInput.clear')}
      aria-hidden={!visible}
      tabIndex={visible ? 0 : -1}
      disabled={!visible}
      style={visible ? undefined : { visibility: 'hidden' }}
    >
      <X className="h-3.5 w-3.5 text-muted-foreground" />
    </button>
  )
}

export function PTTShortcutInput({
  value,
  onChange,
  label,
  description,
  validate,
}: {
  value: string
  onChange: (value: string) => void
  label: ReactNode
  description: string
  validate?: ShortcutValidate
}) {
  const [recording, setRecording] = useState(false)
  const [tempValue, setTempValue] = useState('')
  const [validateError, showValidateError] = useTransientMessage()
  // 仅在“本次刚绑定中键”后提示一次；重进页面（组件重挂载）不再显示。
  const [showMiddleHint, setShowMiddleHint] = useState(false)
  const pressedRef = useRef(new Set<string>())
  const peakRef = useRef(new Set<string>())
  const committingRef = useRef(false)

  const resetCapture = useCallback(() => {
    pressedRef.current.clear()
    peakRef.current.clear()
    committingRef.current = false
    setTempValue('')
  }, [])

  const cancelRecording = useCallback(() => {
    setRecording(false)
    resetCapture()
  }, [resetCapture])
  useSuspendHotkeys(recording, cancelRecording)

  const commit = useCallback(async (mapped: string) => {
    const canonical = canonicalizePTTShortcut(mapped)
    const formatError = getPTTShortcutValidationError(canonical)
    if (formatError) {
      showValidateError(formatError)
      return false
    }
    const error = validate ? await validate(canonical) : null
    if (error) {
      showValidateError(error)
      return false
    }
    showValidateError('')
    onChange(canonical)
    return true
  }, [onChange, validate, showValidateError])

  const handleKeyDown = useCallback((event: KeyboardEvent) => {
    if (!isShortcutCaptureOwner(cancelRecording)) return
    event.preventDefault()
    event.stopPropagation()
    if (event.repeat || committingRef.current || pressedRef.current.has(event.code)) return

    pressedRef.current.add(event.code)
    peakRef.current.add(event.code)
    setTempValue(canonicalizePTTShortcut(peakRef.current))
  }, [cancelRecording])

  const handleKeyUp = useCallback((event: KeyboardEvent) => {
    if (!isShortcutCaptureOwner(cancelRecording)) return
    event.preventDefault()
    event.stopPropagation()
    if (!pressedRef.current.delete(event.code) || committingRef.current) return

    // 第一次松开时保存本次同时按下过的峰值；之后的 keyup 不会重复提交。
    committingRef.current = true
    const candidate = canonicalizePTTShortcut(peakRef.current)
    setRecording(false)
    void commit(candidate).finally(resetCapture)
  }, [cancelRecording, commit, resetCapture])

  useEffect(() => {
    if (!recording) return
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('keyup', handleKeyUp)
    // 鼠标侧键无法靠 webview 事件可靠捕获（会被当成“后退”导航），改由 Rust 底层鼠标钩子
    // 在 OS 层捕获并吞掉，再通过事件回报要绑定的侧键（捕获模式由 useSuspendHotkeys 开启）。
    const off = bridge.onMouseShortcutCaptured(({ setting }) => {
      if (!isShortcutCaptureOwner(cancelRecording)) return
      if (!setting || committingRef.current) return
      committingRef.current = true
      setRecording(false)
      pressedRef.current.clear()
      peakRef.current.clear()
      setTempValue('')
      // 侧键：延迟提交（延迟触发钩子重配），让本次物理“松开”先被当前钩子吞掉。
      // 否则重配钩子的空档期会把这次“抬起”漏给 webview——后退键会导致页面返回。
      window.setTimeout(() => {
        void commit(setting).then((ok) => setShowMiddleHint(ok && setting === 'MButton'))
          .finally(() => { committingRef.current = false })
      }, 400)
    })
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('keyup', handleKeyUp)
      off()
    }
  }, [recording, handleKeyDown, handleKeyUp, cancelRecording, commit])

  const displayValue = tempValue || value
  const keys = displayValue ? displayPTTShortcut(displayValue) : [t('shortcut.notSet')]
  const shortcutWarning = !recording ? getPTTShortcutWarning(value) : null

  return (
    <div>
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{label}</p>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{description}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            onClick={() => {
              showValidateError('')
              if (recording) {
                cancelRecording()
              } else {
                resetCapture()
                setRecording(true)
              }
            }}
            className={`${SHORTCUT_BOX_CLASS} ${recording
              ? 'border-primary bg-primary/5 ring-2 ring-primary/20'
              : 'border-input-border bg-muted hover:bg-accent'
              }`}
          >
            {recording && !tempValue ? (
              <span className="animate-pulse text-muted-foreground">{t('shortcutInput.pressKeys')}</span>
            ) : (
              keys.map((key, index) => (
                <span key={`${key}-${index}`}>
                  {index > 0 && <span className="mx-0.5 text-muted-foreground">+</span>}
                  <span className={`rounded border bg-card px-1.5 py-0.5 text-xs shadow-sm ${!displayValue ? 'text-muted-foreground' : ''}`}>
                    {key}
                  </span>
                </span>
              ))
            )}
          </button>

          <ClearShortcutButton visible={!recording && Boolean(value)} onClear={() => onChange('')} />
        </div>
      </div>
      {validateError && (
        <p className="mt-1.5 text-xs text-destructive">{validateError}</p>
      )}
      {shortcutWarning && (
        <p className="mt-1.5 text-xs text-warning-strong">{shortcutWarning}</p>
      )}
      {showMiddleHint && value === 'MButton' && (
        <p className="mt-1.5 text-xs text-warning-strong">
          {t('shortcutInput.middleMouseWarning')}
        </p>
      )}
    </div>
  )
}

/**
 * 快捷键框的三种状态，一眼分得清（用户 2026-12 嫌原来的「未设置」看着像已经设了一个叫「未设置」的键）：
 * - 已设置：框里是一颗颗按键；悬停或键盘聚焦时右侧出现清除按钮，点框重新录制。
 * - 未设置：白底、灰字「添加快捷键」。不用虚线和「+」（用户 2026-12 嫌多余），靠没有按键块来区分。
 * - 录制中：主色描边，提示按下按键；按到一半时显示已按下的键。
 *
 * 清除按钮叠在框里而不是排在框外：排在外面时，没设键的行少一个按钮，框就左右错开。
 */
function ShortcutField({
  keys,
  recording,
  pending,
  clearable,
  onToggle,
  onClear,
  className,
}: {
  /** 要显示的按键；空数组 = 未设置 */
  keys: string[]
  recording: boolean
  /** 录制中、已经按下了部分按键 */
  pending: boolean
  clearable: boolean
  onToggle: () => void
  onClear: () => void
  className?: string
}) {
  const empty = keys.length === 0
  const showClear = clearable && !recording && !empty
  const stateClass = recording
    ? 'border-primary bg-primary/5 ring-2 ring-primary/15'
    : empty
      ? 'border-input-border bg-card text-muted-foreground hover:border-foreground/30 hover:text-foreground'
      : 'border-input-border bg-panel hover:border-foreground/30'
  return (
    <div className={`group relative flex h-8 items-center rounded-md border text-xs transition-colors ${stateClass} ${className ?? ''}`}>
      <button
        type="button"
        onClick={onToggle}
        title={!recording && !empty ? t('shortcutInput.change') : undefined}
        className={`flex h-full min-w-0 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-md px-2.5 outline-none focus-visible:ring-2 focus-visible:ring-ring ${showClear ? 'pr-7' : ''}`}
      >
        {recording && !pending ? (
          <span className="animate-pulse text-muted-foreground">{t('shortcutInput.pressKeys')}</span>
        ) : empty ? (
          <span>{t('shortcutInput.add')}</span>
        ) : (
          keys.map((key, index) => (
            // 快捷键框本身是灰底，键帽用白底黑字才分得开
            <Kbd key={`${key}-${index}`} className="bg-card text-foreground">{key}</Kbd>
          ))
        )}
      </button>
      {showClear && (
        <button
          type="button"
          onClick={onClear}
          title={t('shortcutInput.clear')}
          aria-label={t('shortcutInput.clear')}
          className="absolute right-1 rounded p-1 text-muted-foreground opacity-0 outline-none transition-opacity hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring group-hover:opacity-100"
        >
          <X className="h-3.5 w-3.5" aria-hidden />
        </button>
      )}
    </div>
  )
}

/**
 * 提交一个「免提 / 预设切换」类快捷键前要过的全部关卡。返回错误文案，null = 可保存。
 *
 * 抽出来是为了让**向导和设置页走同一条校验路径**。向导原先一条都没走，于是它能存进
 * 设置页会当场拒掉的值（系统保留组合、已被别的程序占用的组合）。
 *
 * 只有组合键需要 testShortcut：单键走我们自己的 OS 键盘钩子，不占系统热键槽位，
 * 拿去试注册反而会得到无意义的结论。
 */
export async function checkShortcutBeforeCommit(
  value: string,
  validate?: ShortcutValidate,
): Promise<string | null> {
  const systemError = getAcceleratorShortcutValidationError(value)
  if (systemError) return systemError
  const error = validate ? await validate(value) : null
  if (error) return error
  // 单键和 Ctrl + Win 都由底层钩子处理，不占系统快捷键，没有「被别的程序占用」这回事
  const viaHook = resolveSingleKeyShortcut(value) !== undefined || isCtrlWinShortcut(value)
  if (!viaHook && !(await bridge.testShortcut(value))) {
    return t('shortcutInput.conflictOther')
  }
  return null
}

/** 设成 Ctrl + Win 后的提醒：能用，但推荐右 Alt（用户 2026-12-23 定：不拦，提醒加推荐就行）。 */
export function CtrlWinNote({ onUseRightAlt, recommendRightAlt = true }: {
  onUseRightAlt?: () => void
  /** 只有语音输入推荐右 Alt；翻译和随便问不推荐，那个键通常已经给语音输入用了 */
  recommendRightAlt?: boolean
}) {
  return (
    <p className="text-xs leading-relaxed text-muted-foreground">
      {t('shortcutInput.ctrlWinNote')}
      {recommendRightAlt && ` ${t('shortcutInput.ctrlWinPreferRightAlt')}`}
      {onUseRightAlt && (
        <Button type="button" variant="link" size="xs" className="ml-1 h-auto p-0 underline" onClick={onUseRightAlt}>
          {t('shortcutInput.useRightAlt')}
        </Button>
      )}
    </p>
  )
}

export function ComboShortcutInput({
  value,
  onChange,
  label,
  description,
  comboOnly = false,
  allowMouseShortcut = false,
  allowCtrlWin = false,
  allowClear = true,
  validate,
  layout = 'inline',
  children,
}: {
  value: string
  onChange: (value: string) => void
  label: ReactNode
  description: ReactNode
  /** 仅接受"修饰键+主键"的组合键，拒绝单键/单修饰键（用于预设切换快捷键）。 */
  comboOnly?: boolean
  /** 组合键为主的设置也可额外允许鼠标侧键/中键（AI 整理开关）。 */
  allowMouseShortcut?: boolean
  /** 允许设成 Ctrl + Win，设好后下面会出现提醒。`recommend` 再加上推荐右 Alt 和「改用右 Alt」（语音输入键用）。 */
  allowCtrlWin?: boolean | 'recommend'
  /**
   * 是否给出「清空」按钮。
   *
   * 向导里传 false：那一步的目的是让新用户拿到一个**能用的**键，
   * 一个把免提功能清成"未设置"的按钮在这里只会制造问题。设置页保持可清空。
   */
  allowClear?: boolean
  validate?: ShortcutValidate
  /**
   * `row`：设置页分组面板里的一行（SettingsRow），快捷键框占统一的控件列宽。
   * `inline`（默认）：向导、润色模式编辑表单这类自带容器的地方。
   */
  layout?: 'inline' | 'row'
  /** row 布局下这一行下面的附加内容（如语音翻译展开的设置） */
  children?: ReactNode
}) {
  const [recording, setRecording] = useState(false)
  const [tempValue, setTempValue] = useState('')
  const [conflict, showConflict] = useTransientMessage()
  // 仅在"本次刚绑定中键"后提示一次；重进页面（组件重挂载）不再显示。
  const [showMiddleHint, setShowMiddleHint] = useState(false)
  // Ctrl + Win 的提醒同理：刚设上时说一次，以后打开设置不再一直挂着（用户 2026-12-23）
  const [showCtrlWinHint, setShowCtrlWinHint] = useState(false)
  // 一次录制只提交/探测一次：松开组合键会产生多个 keyup，
  // 若不加守卫会对同一组合键重复调用 test_shortcut，第二次因“自己刚注册”而误报冲突。
  const committingRef = useRef(false)
  /** 按住过两个修饰键、但没按主键：松手时要说明为什么没录上，否则看着像没反应 */
  const modifiersOnlyRef = useRef(false)

  const cancelRecording = useCallback(() => { setRecording(false); setTempValue('') }, [])
  useSuspendHotkeys(recording, cancelRecording)

  const handleKeyDown = useCallback((event: KeyboardEvent) => {
    if (!isShortcutCaptureOwner(cancelRecording)) return
    event.preventDefault()
    event.stopPropagation()

    // 单键（免提的右 Alt）与组合键（Ctrl+D）的判定收敛在 keyEventToShortcutCandidate。
    // null = 这次按键还没凑成东西（单按 Ctrl、或 comboOnly 下的单键），
    // 此时**保留上一个候选**：提交发生在 keyup，中途覆盖成空会把已录到的组合键抹掉。
    // 空串 = 按住了两个修饰键、还没有主键，先前那个单键候选要丢掉（原因见该函数的说明）。
    const candidate = keyEventToShortcutCandidate(event, { comboOnly, allowCtrlWin: Boolean(allowCtrlWin) })
    if (candidate === null) return
    modifiersOnlyRef.current = candidate === ''
    setTempValue(candidate)
  }, [cancelRecording, comboOnly, allowCtrlWin])

  const handleKeyUp = useCallback((event: KeyboardEvent) => {
    if (!isShortcutCaptureOwner(cancelRecording)) return
    event.preventDefault()
    event.stopPropagation()
    if (modifiersOnlyRef.current) {
      modifiersOnlyRef.current = false
      showConflict(t('shortcut.error.modifiersOnly'))
      return
    }
    if (!tempValue || committingRef.current) return

    // comboOnly 下录到单键：不提交也不结束录制，继续等一个真正的组合键
    if (comboOnly && resolveSingleKeyShortcut(tempValue) !== undefined) return

    // 守卫避免多次 keyup 重复提交（组合键松手会产生多个 keyup，
    // 第二次会因为"自己刚注册"而误报冲突）
    committingRef.current = true
    void (async () => {
      const error = await checkShortcutBeforeCommit(tempValue, validate)
      if (error) {
        showConflict(error)
      } else {
        showConflict('')
        setShowCtrlWinHint(isCtrlWinShortcut(tempValue))
        onChange(tempValue)
      }
      setRecording(false)
      setTempValue('')
    })()
  }, [cancelRecording, tempValue, onChange, comboOnly, validate, showConflict])

  useEffect(() => {
    if (!recording) return

    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('keyup', handleKeyUp)
    // 鼠标侧键由 Rust 底层鼠标钩子捕获后回报。少数以组合键为主的设置（AI 整理开关）
    // 也可显式放行鼠标单键。
    // （捕获模式由 useSuspendHotkeys 开启）。
    let off: (() => void) | undefined
    if (!comboOnly || allowMouseShortcut) {
      off = bridge.onMouseShortcutCaptured(({ setting }) => {
        if (!isShortcutCaptureOwner(cancelRecording)) return
        if (!setting || committingRef.current) return
        committingRef.current = true
        setRecording(false)
        setTempValue('')
        // 见 PTT 处说明：延迟提交，避免重配钩子的空档期把侧键“抬起”漏给 webview。
        window.setTimeout(() => {
          void (async () => {
            const error = await checkShortcutBeforeCommit(setting, validate)
            if (error) {
              showConflict(error)
              return
            }
            showConflict('')
            setShowMiddleHint(setting === 'MButton')
            onChange(setting)
          })()
        }, 400)
      })
    }
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('keyup', handleKeyUp)
      off?.()
    }
  }, [recording, handleKeyDown, handleKeyUp, comboOnly, allowMouseShortcut, cancelRecording, onChange, validate, showConflict])

  // 显示：单键用 getSingleKeyDisplay，组合键用 displayAccelerator
  const isSingleKey = resolveSingleKeyShortcut(tempValue || value) !== undefined
  const displayValue = tempValue || value || ''
  const keys = !displayValue
    ? []
    : isSingleKey
      ? [getSingleKeyDisplay(displayValue)]
      : displayAccelerator(displayValue)

  const field = (
    <ShortcutField
      keys={keys}
      recording={recording}
      pending={Boolean(tempValue)}
      clearable={allowClear}
      onToggle={() => {
        committingRef.current = false
        setRecording(!recording)
        setTempValue('')
        showConflict('')
      }}
      onClear={() => onChange('')}
      className={layout === 'row' ? 'w-full' : 'min-w-[10rem]'}
    />
  )
  const showCtrlWinNote = Boolean(allowCtrlWin) && showCtrlWinHint && isCtrlWinShortcut(value)
  const useRightAlt = () => {
    void (async () => {
      const error = await checkShortcutBeforeCommit('AltRight', validate)
      showConflict(error ?? '')
      if (!error) onChange('AltRight')
    })()
  }
  const messages = (conflict || showCtrlWinNote || (showMiddleHint && value === 'MButton')) ? (
    <>
      {conflict && <p className="text-xs text-destructive">{conflict}</p>}
      {showMiddleHint && value === 'MButton' && (
        <p className="text-xs text-warning-strong">{t('shortcutInput.middleMouseWarning')}</p>
      )}
      {showCtrlWinNote && (allowCtrlWin === 'recommend'
        ? <CtrlWinNote onUseRightAlt={useRightAlt} />
        : <CtrlWinNote recommendRightAlt={false} />)}
    </>
  ) : null

  if (layout === 'row') {
    // `{cond && <X/>}` 全不成立时不该多出一段空白。Children.toArray 会丢掉 false/null，
    // 但留着空串 —— `{shortcut && <X/>}` 在快捷键为空时就是 ''（2026-12 截图里多出一截空白）
    const extra = Children.toArray(children).filter((child) => child !== '')
    return (
      <SettingsRow title={label} description={description} control={field} wideControl>
        {(messages || extra.length > 0) ? <div className="space-y-3">{messages}{extra}</div> : null}
      </SettingsRow>
    )
  }

  return (
    <div>
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{label}</p>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{description}</p>
        </div>
        <div className="flex shrink-0 items-center">{field}</div>
      </div>
      {messages && <div className="mt-1.5 space-y-1.5">{messages}</div>}
    </div>
  )
}
