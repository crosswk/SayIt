export interface TextContext {
  source: string
  textBefore: string
  selectedText: string
  textAfter: string
  selectionTruncated: boolean
  /** 选区里有图片、表格这类文字之外的东西（前端按 U+FFFC 判出来的）：结果不能直接替换，会把它们删掉 */
  selectionHasObjects?: boolean
}

/** 原生层读正文的诊断，只有原因码和计数（原因码见 context/mod.rs 的 TextContextDiag）。 */
export interface TextContextDiag {
  result: string
  depth?: number
  elapsedMs: number
}

export interface ActiveAppContext {
  reason?: string
  timestamp?: number
  hwnd?: string
  pid?: number
  tid?: number
  processName?: string
  exePath?: string
  /** macOS 的 Bundle ID（如 com.tencent.xinWeChat）；Windows 上没有 */
  bundleId?: string
  windowTitle?: string
  windowClass?: string
  focusHwnd?: string
  caretHwnd?: string
  hasCaret?: boolean
  focusClass?: string
  controlType?: string
  automationId?: string
  focusedName?: string
  automationProcessId?: number
  isValuePatternAvailable?: boolean
  isTextPatternAvailable?: boolean
  isTextPattern2Available?: boolean
  isTextEditPatternAvailable?: boolean
  isKeyboardFocusable?: boolean
  hasKeyboardFocus?: boolean
  isEnabled?: boolean
  isOffscreen?: boolean
  isReadOnly?: boolean
  isPassword?: boolean
  isCurrentAppProcess?: boolean
  /** Only populated for a recording when context-aware writing is explicitly enabled. */
  textContext?: TextContext
  /** 请求了正文时才有，读到或没读到都有。 */
  textContextDiag?: TextContextDiag
  /** 有选区，但太长或没法完整读到：说的话不能直接写进去，那会盖掉整段原文 */
  selectionUnreadable?: boolean
}
