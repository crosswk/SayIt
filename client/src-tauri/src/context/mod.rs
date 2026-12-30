//! Window context detection — captures information about the foreground window
//! and focused element to determine text injection strategy.
//! Also runs a WinEvent hook to push context updates when the foreground window changes.

#[cfg(target_os = "macos")]
mod macos;

use serde::Serialize;
use std::sync::atomic::AtomicBool;
#[cfg(windows)]
use std::sync::atomic::Ordering;
#[cfg(windows)]
use std::thread;
use tauri::AppHandle;
#[cfg(windows)]
use tauri::Manager;

#[cfg(windows)]
use windows::Win32::Foundation::HWND;
#[cfg(windows)]
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromPoint, MonitorFromWindow, HMONITOR, MONITORINFO,
    MONITOR_DEFAULTTONEAREST,
};
#[cfg(windows)]
use windows::Win32::UI::WindowsAndMessaging::{
    GetClassNameW, GetForegroundWindow, GetGUIThreadInfo, GetWindowTextW, GetWindowThreadProcessId,
    GUITHREADINFO,
};

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TextContext {
    /// UI Automation pattern used to obtain the text. Useful for diagnostics only.
    pub source: String,
    /// Text immediately before the caret/selection. Capped locally before serialization.
    pub text_before: String,
    /// Selected text. Empty means this is ordinary dictation rather than an edit command.
    pub selected_text: String,
    /// Text immediately after the caret/selection. Capped locally before serialization.
    pub text_after: String,
    /// A large selection is deliberately not sent to AI, because replacing a partial selection
    /// would risk data loss.
    pub selection_truncated: bool,
}

/// 读正文这一步的诊断：读到没有、没读到卡在哪一步、花了多久。
/// 只有原因码和计数，**绝不含正文**——它会原样进 sayit.log。
///
/// `result` 取值（稳定，日志按它 grep，别改字面量）：
/// - `captured`：读到了（是否真被采用还要过前端的 usableTextContext）
/// - `no_foreground`：没有前台窗口 / 前台应用
/// - `no_permission`：macOS 没给辅助功能授权
/// - `uia_unavailable`：UI Automation / AX 本身起不来
/// - `no_focused_element`：拿不到焦点元素（焦点在桌面、任务栏，或应用没暴露）
/// - `password`：密码框，按设计不读
/// - `element_disabled`：焦点元素报告为禁用（或读不到启用状态）
/// - `no_text_pattern`：焦点元素和往外 4 层都没有可读文字的接口（终端、自绘 UI 常见）
/// - `no_caret`：有接口，但拿不到光标或选区位置
/// - `empty`：读到了，但光标前后和选区都是空的（空文档）
#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TextContextDiag {
    pub result: String,
    /// 在焦点元素往外第几层读到的（0 = 焦点元素本身；Chromium、Office 常在外层的 Document 上）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub depth: Option<u8>,
    /// 读正文花的毫秒数。UIA 在部分应用里很慢，开录变慢时看这个数就知道是不是它。
    pub elapsed_ms: u64,
}

#[cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code))]
fn text_diag(result: &str, depth: Option<u8>, started: std::time::Instant) -> TextContextDiag {
    TextContextDiag {
        result: result.to_string(),
        depth,
        elapsed_ms: started.elapsed().as_millis() as u64,
    }
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct AppContext {
    pub reason: String,
    pub timestamp: i64,
    pub hwnd: String,
    pub pid: u32,
    pub tid: u32,
    #[serde(rename = "processName")]
    pub process_name: String,
    #[serde(rename = "exePath")]
    pub exe_path: String,
    #[serde(rename = "windowTitle")]
    pub window_title: String,
    #[serde(rename = "windowClass")]
    pub window_class: String,
    #[serde(rename = "focusHwnd")]
    pub focus_hwnd: String,
    #[serde(rename = "focusClass")]
    pub focus_class: String,
    #[serde(rename = "hasCaret")]
    pub has_caret: bool,
    #[serde(rename = "controlType")]
    pub control_type: String,
    #[serde(rename = "automationId")]
    pub automation_id: String,
    #[serde(rename = "isValuePatternAvailable")]
    pub is_value_pattern_available: bool,
    #[serde(rename = "isTextPatternAvailable")]
    pub is_text_pattern_available: bool,
    #[serde(rename = "isTextPattern2Available")]
    pub is_text_pattern2_available: bool,
    #[serde(rename = "isKeyboardFocusable")]
    pub is_keyboard_focusable: bool,
    #[serde(rename = "isEnabled")]
    pub is_enabled: bool,
    #[serde(rename = "isReadOnly")]
    pub is_read_only: Option<bool>,
    #[serde(rename = "isPassword")]
    pub is_password: bool,
    /// macOS 的 Bundle ID（如 `com.tencent.xinWeChat`）。Windows 上为空，不进载荷。
    #[serde(rename = "bundleId", skip_serializing_if = "String::is_empty")]
    pub bundle_id: String,
    /// Present only when the user explicitly enabled context-aware writing. Ordinary foreground
    /// tracking and diagnostics never read or retain editor text.
    #[serde(rename = "textContext", skip_serializing_if = "Option::is_none")]
    pub text_context: Option<TextContext>,
    /// 只在这次请求了正文时有值，读到或没读到都有。见 TextContextDiag。
    #[serde(rename = "textContextDiag", skip_serializing_if = "Option::is_none")]
    pub text_context_diag: Option<TextContextDiag>,
}

/// 前台窗口所在显示器的物理工作区，已排除任务栏。
#[derive(Debug, Clone)]
pub struct MonitorBounds {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
    pub source: String,
}

pub struct ContextDetector {
    #[cfg_attr(not(windows), allow(dead_code))]
    winevent_running: AtomicBool,
}

impl ContextDetector {
    pub fn new() -> Self {
        Self {
            winevent_running: AtomicBool::new(false),
        }
    }

    /// Capture the current foreground window context
    pub fn capture(&self, reason: &str) -> AppContext {
        capture_context_with_text(reason, false)
    }

    /// Capture the recording target, optionally including a bounded slice of editor text.
    /// This separate entry point is intentional: WinEvent hooks must never start reading text
    /// merely because the feature exists.
    pub fn capture_recording(&self, reason: &str, include_text_context: bool) -> AppContext {
        capture_context_with_text(reason, include_text_context)
    }

    /// 监听前台窗口切换：切换后若悬浮窗正显示，把它重新顶回最上层
    /// （用户切到 PotPlayer 这类置顶程序时，悬浮窗会被压下去）。
    ///
    /// 只做这一件事。原来这里还挂了 EVENT_OBJECT_FOCUS，并且每次切换都完整采集一遍
    /// 前台上下文（进程路径 + UI Automation）再广播给全部 webview —— 可前端没有任何
    /// 地方订阅那个事件，录音和插字时都会重新采集。代价却不小：方向键在列表里移动都会触发，
    /// 而 UIA 查询会让 Chrome / VS Code / 微信这类程序打开自己的无障碍树，跟着多耗 CPU 和内存。
    #[cfg(windows)]
    pub fn start_winevent_hook(&self, app: &AppHandle) {
        if self.winevent_running.swap(true, Ordering::SeqCst) {
            return; // already running
        }

        let app_handle = app.clone();

        thread::spawn(move || {
            use windows::Win32::UI::Accessibility::{SetWinEventHook, HWINEVENTHOOK};
            use windows::Win32::UI::WindowsAndMessaging::{
                DispatchMessageW, GetMessageW, TranslateMessage, MSG,
            };

            const EVENT_SYSTEM_FOREGROUND: u32 = 0x0003;
            const WINEVENT_OUTOFCONTEXT: u32 = 0x0000;

            thread_local! {
                static APP: std::cell::RefCell<Option<AppHandle>> = std::cell::RefCell::new(None);
            }
            APP.with(|a| *a.borrow_mut() = Some(app_handle));

            unsafe extern "system" fn winevent_proc(
                _hook: HWINEVENTHOOK,
                _event: u32,
                _hwnd: HWND,
                _id_object: i32,
                _id_child: i32,
                _event_thread: u32,
                _event_time: u32,
            ) {
                APP.with(|a| {
                    let Some(app) = a.borrow().as_ref().cloned() else { return };
                    let state = app.state::<crate::window::WindowState>();
                    if !state.overlay_visible() {
                        return;
                    }
                    // 等新前台窗口自己完成置顶再顶回来，否则会被它随后的 SetWindowPos 压回去。
                    // 这 50ms 是原来就有的节奏，只在悬浮窗显示时才等。
                    std::thread::sleep(std::time::Duration::from_millis(50));
                    state.reassert_overlay_topmost_if_visible(&app);
                });
            }

            unsafe {
                let _fg_hook = SetWinEventHook(
                    EVENT_SYSTEM_FOREGROUND,
                    EVENT_SYSTEM_FOREGROUND,
                    None,
                    Some(winevent_proc),
                    0,
                    0,
                    WINEVENT_OUTOFCONTEXT,
                );

                // Message loop required for WinEvent hooks
                let mut msg = MSG::default();
                while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            }
        });
    }

    #[cfg(not(windows))]
    pub fn start_winevent_hook(&self, _app: &AppHandle) {}
}

/// Standalone capture function (no &self needed, usable from callbacks)
#[cfg(windows)]
pub fn capture_context(reason: &str) -> AppContext {
    capture_context_with_text(reason, false)
}

#[cfg(windows)]
fn capture_context_with_text(reason: &str, include_text_context: bool) -> AppContext {
    let mut ctx = AppContext {
        reason: reason.to_string(),
        timestamp: chrono::Utc::now().timestamp_millis(),
        ..Default::default()
    };

    unsafe {
        let foreground = GetForegroundWindow();
        if foreground.0 == std::ptr::null_mut() {
            if include_text_context {
                ctx.text_context_diag = Some(text_diag("no_foreground", None, std::time::Instant::now()));
            }
            return ctx;
        }
        ctx.hwnd = format!("{}", foreground.0 as isize);

        let mut pid: u32 = 0;
        let tid = GetWindowThreadProcessId(foreground, Some(&mut pid));
        ctx.pid = pid;
        ctx.tid = tid;
        ctx.window_title = read_window_text(foreground);
        ctx.window_class = read_class_name(foreground);
        ctx.process_name = get_process_name(pid);
        ctx.exe_path = get_process_path(pid);

        let mut gui_info = GUITHREADINFO {
            cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
            ..Default::default()
        };
        if GetGUIThreadInfo(tid, &mut gui_info).is_ok() {
            let focus = gui_info.hwndFocus;
            if focus.0 != std::ptr::null_mut() {
                ctx.focus_hwnd = format!("{}", focus.0 as isize);
                ctx.focus_class = read_class_name(focus);
            }
            let caret = gui_info.hwndCaret;
            if caret.0 != std::ptr::null_mut() {
                let rc = gui_info.rcCaret;
                ctx.has_caret = (rc.right - rc.left) > 0 || (rc.bottom - rc.top) > 0;
            }
        }

        // UI Automation: get focused element's ControlType, ValuePattern, etc.
        // This is critical for Chromium-class windows where GetGUIThreadInfo
        // doesn't report caret/focus reliably.
        populate_uia_fields(&mut ctx, include_text_context);
    }
    ctx
}

/// 单次 UIA 调用最多等多久。系统默认是 20 秒：前台程序卡死时，按下快捷键会跟着卡住。
/// 正常情况下整段读完只要几毫秒（2026-12 日志 416 次：中位 6ms，最长 48ms）。
#[cfg(windows)]
const UIA_CALL_TIMEOUT_MS: u32 = 500;

/// 建 UIA 对象并设好超时。能设超时的是 IUIAutomation2，要用 CUIAutomation8 建；
/// 建不出来就退回旧的，照样能用，只是没有超时。
#[cfg(windows)]
unsafe fn create_uia() -> windows::core::Result<windows::Win32::UI::Accessibility::IUIAutomation> {
    use windows::core::Interface;
    use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};
    use windows::Win32::UI::Accessibility::{CUIAutomation, CUIAutomation8, IUIAutomation, IUIAutomation2};

    if let Ok(uia) = CoCreateInstance::<_, IUIAutomation2>(&CUIAutomation8, None, CLSCTX_INPROC_SERVER) {
        let _ = uia.SetConnectionTimeout(UIA_CALL_TIMEOUT_MS);
        let _ = uia.SetTransactionTimeout(UIA_CALL_TIMEOUT_MS);
        return uia.cast::<IUIAutomation>();
    }
    CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)
}

/// 捕获当前前台窗口所在显示器的物理工作区。
#[cfg(windows)]
pub fn capture_foreground_monitor() -> Option<MonitorBounds> {
    unsafe {
        let foreground = GetForegroundWindow();
        if foreground.0 == std::ptr::null_mut() {
            return None;
        }

        let monitor = MonitorFromWindow(foreground, MONITOR_DEFAULTTONEAREST);
        monitor_work_bounds(monitor, "foreground_window")
    }
}

/// 鼠标指针所在显示器的物理工作区。
///
/// 悬浮窗跟着指针走（用户 2026-11-18 的要求）：多屏时人看哪块屏、指针就在哪块，
/// 前台窗口反而可能留在另一块屏上。取不到指针时调用方退回前台窗口。
#[cfg(windows)]
pub fn capture_cursor_monitor() -> Option<MonitorBounds> {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;
    unsafe {
        let mut point = POINT::default();
        if GetCursorPos(&mut point).is_err() {
            return None;
        }
        let monitor = MonitorFromPoint(point, MONITOR_DEFAULTTONEAREST);
        monitor_work_bounds(monitor, "cursor")
    }
}

#[cfg(windows)]
unsafe fn monitor_work_bounds(monitor: HMONITOR, source: &str) -> Option<MonitorBounds> {
    let mut info = MONITORINFO {
        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    if !GetMonitorInfoW(monitor, &mut info).as_bool() {
        return None;
    }

    let work = info.rcWork;
    if work.right <= work.left || work.bottom <= work.top {
        return None;
    }

    Some(MonitorBounds {
        left: work.left,
        top: work.top,
        right: work.right,
        bottom: work.bottom,
        source: source.to_string(),
    })
}

/// Use Windows UI Automation to query the focused element's properties.
/// Populates control_type, automation_id, is_value_pattern_available,
/// is_keyboard_focusable, is_enabled, is_read_only in AppContext.
#[cfg(windows)]
unsafe fn populate_uia_fields(ctx: &mut AppContext, include_text_context: bool) {
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
    use windows::Win32::UI::Accessibility::{
        UIA_AutomationIdPropertyId, UIA_ControlTypePropertyId,
        UIA_IsEnabledPropertyId, UIA_IsKeyboardFocusablePropertyId, UIA_IsPasswordPropertyId,
        UIA_IsTextPattern2AvailablePropertyId, UIA_IsTextPatternAvailablePropertyId,
        UIA_IsValuePatternAvailablePropertyId, UIA_ValueIsReadOnlyPropertyId,
    };
    // CoInitialize for this thread (may already be initialized — that's ok)
    let co_init_result = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
    let need_co_uninit = co_init_result.is_ok();

    let started = std::time::Instant::now();
    let result = (|| -> Result<(), String> {
        let uia = match create_uia() {
            Ok(uia) => uia,
            Err(e) => {
                if include_text_context {
                    ctx.text_context_diag = Some(text_diag("uia_unavailable", None, started));
                }
                return Err(format!("CoCreateInstance CUIAutomation: {}", e));
            }
        };

        let focused = match uia.GetFocusedElement() {
            Ok(focused) => focused,
            Err(e) => {
                if include_text_context {
                    ctx.text_context_diag = Some(text_diag("no_focused_element", None, started));
                }
                return Err(format!("GetFocusedElement: {}", e));
            }
        };

        // ControlType (int → string name)
        let ct_val = focused.GetCurrentPropertyValue(UIA_ControlTypePropertyId);
        if let Ok(v) = ct_val {
            if let Ok(ct_id) = i32::try_from(&v) {
                ctx.control_type = uia_control_type_name(ct_id);
            }
        }

        // AutomationId
        let aid_val = focused.GetCurrentPropertyValue(UIA_AutomationIdPropertyId);
        if let Ok(v) = aid_val {
            if let Ok(bstr) = windows::core::BSTR::try_from(&v) {
                ctx.automation_id = bstr.to_string();
            }
        }

        // IsValuePatternAvailable
        let vp_val = focused.GetCurrentPropertyValue(UIA_IsValuePatternAvailablePropertyId);
        if let Ok(v) = vp_val {
            if let Ok(b) = bool::try_from(&v) {
                ctx.is_value_pattern_available = b;
            }
        }

        let tp_val = focused.GetCurrentPropertyValue(UIA_IsTextPatternAvailablePropertyId);
        if let Ok(v) = tp_val {
            if let Ok(b) = bool::try_from(&v) {
                ctx.is_text_pattern_available = b;
            }
        }

        let tp2_val = focused.GetCurrentPropertyValue(UIA_IsTextPattern2AvailablePropertyId);
        if let Ok(v) = tp2_val {
            if let Ok(b) = bool::try_from(&v) {
                ctx.is_text_pattern2_available = b;
            }
        }

        // Password controls are a hard boundary. Never ask a pattern for their value or text,
        // even when the user enabled context-aware writing globally.
        // 查不到是不是密码框时按「是」处理（只影响读正文）：控件不支持这个属性时系统会回 false，
        // 查询本身失败说明对方没在响应，宁可这次不读。
        let mut password_known = false;
        let password_val = focused.GetCurrentPropertyValue(UIA_IsPasswordPropertyId);
        if let Ok(v) = password_val {
            if let Ok(b) = bool::try_from(&v) {
                ctx.is_password = b;
                password_known = true;
            }
        }

        // IsKeyboardFocusable
        let kf_val = focused.GetCurrentPropertyValue(UIA_IsKeyboardFocusablePropertyId);
        if let Ok(v) = kf_val {
            if let Ok(b) = bool::try_from(&v) {
                ctx.is_keyboard_focusable = b;
            }
        }

        // IsEnabled
        let en_val = focused.GetCurrentPropertyValue(UIA_IsEnabledPropertyId);
        if let Ok(v) = en_val {
            if let Ok(b) = bool::try_from(&v) {
                ctx.is_enabled = b;
            }
        }

        // Value.IsReadOnly (only meaningful if ValuePattern is available)
        if ctx.is_value_pattern_available {
            let ro_val = focused.GetCurrentPropertyValue(UIA_ValueIsReadOnlyPropertyId);
            if let Ok(v) = ro_val {
                if let Ok(b) = bool::try_from(&v) {
                    ctx.is_read_only = Some(b);
                }
            }
        }

        if include_text_context {
            if ctx.is_password {
                ctx.text_context_diag = Some(text_diag("password", None, started));
            } else if !password_known {
                ctx.text_context_diag = Some(text_diag("password_unknown", None, started));
            } else if !ctx.is_enabled {
                ctx.text_context_diag = Some(text_diag("element_disabled", None, started));
            } else {
                // 计时只算读正文这一段，前面那些属性查询无论开不开上下文感知都要做
                let text_started = std::time::Instant::now();
                let (text, result, depth) = capture_uia_text_context(&uia, &focused);
                ctx.text_context = text;
                ctx.text_context_diag = Some(text_diag(result, depth, text_started));
            }
        }

        Ok(())
    })();

    if let Err(e) = result {
        log::debug!("UIA populate failed (non-fatal): {}", e);
    }

    if need_co_uninit {
        CoUninitialize();
    }
}

#[cfg(windows)]
const TEXT_BEFORE_LIMIT: i32 = 500;
#[cfg(windows)]
const TEXT_AFTER_LIMIT: i32 = 300;
#[cfg(windows)]
const SELECTED_TEXT_LIMIT: i32 = 6000;

/// Read a small, caret-relative slice rather than the whole document. TextPattern is attempted on
/// the focused element and a few ancestors because Chromium/Office often put it on the enclosing
/// Document element. ValuePattern is a conservative fallback for simple inputs and is treated as
/// text-before-caret only (most such controls expose no selection/caret API through UIA).
///
/// 返回 (正文, TextContextDiag 的 result 码, 在第几层读到)。
#[cfg(windows)]
unsafe fn capture_uia_text_context(
    uia: &windows::Win32::UI::Accessibility::IUIAutomation,
    focused: &windows::Win32::UI::Accessibility::IUIAutomationElement,
) -> (Option<TextContext>, &'static str, Option<u8>) {
    use windows::core::Interface;
    use windows::Win32::UI::Accessibility::{
        IUIAutomationElement, IUIAutomationTextPattern, IUIAutomationTextPattern2,
        IUIAutomationValuePattern, UIA_TextPattern2Id, UIA_TextPatternId, UIA_ValuePatternId,
    };

    let mut element: IUIAutomationElement = focused.clone();
    let walker = uia.RawViewWalker().ok();
    let value_pattern = focused
        .GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
        .ok();
    let value_pattern_present = value_pattern.is_some();
    let value_fallback = value_pattern
        .and_then(|pattern| pattern.CurrentValue().ok())
        .map(|value| sanitize_uia_text(&value.to_string()))
        .filter(|value| !value.is_empty());

    // 各层都没读到时报哪个原因：只要有一层是「空」，文档就是空的，比「没光标」更接近真相
    let mut pattern_failure: Option<&'static str> = None;
    let mut note = |reason: &'static str| {
        if pattern_failure != Some("empty") {
            pattern_failure = Some(reason);
        }
    };

    for depth in 0..=4u8 {
        if let Ok(pattern2) =
            element.GetCurrentPatternAs::<IUIAutomationTextPattern2>(UIA_TextPattern2Id)
        {
            let mut active = windows::Win32::Foundation::BOOL::default();
            let caret = pattern2
                .GetCaretRange(&mut active)
                .ok()
                .filter(|_| active.as_bool());
            // 以前这里转换失败会直接 `?` 返回整个函数，外层和 ValuePattern 兜底都不再尝试
            if let Ok(base) = pattern2.cast::<IUIAutomationTextPattern>() {
                match text_context_from_pattern(&base, caret, "text_pattern2") {
                    Ok(context) => return (Some(context), "captured", Some(depth)),
                    Err(reason) => note(reason),
                }
            }
        }

        if let Ok(pattern) =
            element.GetCurrentPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId)
        {
            match text_context_from_pattern(&pattern, None, "text_pattern") {
                Ok(context) => return (Some(context), "captured", Some(depth)),
                Err(reason) => note(reason),
            }
        }

        let Some(ref tree_walker) = walker else { break };
        let Ok(parent) = tree_walker.GetParentElement(&element) else {
            break;
        };
        element = parent;
    }

    if let Some(value) = value_fallback {
        let context = TextContext {
            source: "value_pattern_tail".to_string(),
            text_before: tail_chars(&value, TEXT_BEFORE_LIMIT as usize),
            ..Default::default()
        };
        return (Some(context), "captured", Some(0));
    }
    let reason = pattern_failure.unwrap_or(if value_pattern_present { "empty" } else { "no_text_pattern" });
    (None, reason, None)
}

#[cfg(windows)]
unsafe fn text_context_from_pattern(
    pattern: &windows::Win32::UI::Accessibility::IUIAutomationTextPattern,
    caret: Option<windows::Win32::UI::Accessibility::IUIAutomationTextRange>,
    source: &str,
) -> Result<TextContext, &'static str> {
    use windows::Win32::UI::Accessibility::IUIAutomationTextRange;

    let ranges = pattern.GetSelection().ok();
    let range_count = ranges.as_ref().and_then(|ranges| ranges.Length().ok()).unwrap_or(0);
    let selection_range = ranges
        .filter(|_| range_count > 0)
        .and_then(|ranges| ranges.GetElement(0).ok());

    let mut selected_text = String::new();
    // true = 有选区但没有完整读到。结果会替换整个选区，前端见到它就不动原文。
    let mut selection_truncated = false;
    if let Some(ref range) = selection_range {
        let text = range.GetText(SELECTED_TEXT_LIMIT + 1);
        // 同时选中好几处（表格里跳着选、按列选），或者读文字这一步失败了
        if (range_count > 1 || text.is_err()) && !range_is_empty(range) {
            selection_truncated = true;
        } else if let Ok(text) = text {
            let raw = sanitize_uia_text(&text.to_string());
            if raw.chars().count() > SELECTED_TEXT_LIMIT as usize {
                // Do not send a partial selection to AI: its output would replace the complete
                // selection and could silently discard content it never saw.
                selection_truncated = true;
            } else if !raw.trim().is_empty() {
                selected_text = raw;
            }
        }
    }

    let anchor: IUIAutomationTextRange = if !selected_text.is_empty() {
        selection_range.clone().ok_or("no_caret")?
    } else {
        caret.or(selection_range).ok_or("no_caret")?
    };

    let text_before = text_before_range(&anchor).unwrap_or_default();
    let text_after = text_after_range(&anchor).unwrap_or_default();
    if text_before.is_empty()
        && selected_text.is_empty()
        && text_after.is_empty()
        && !selection_truncated
    {
        return Err("empty");
    }

    Ok(TextContext {
        source: source.to_string(),
        text_before,
        selected_text,
        text_after,
        selection_truncated,
    })
}

/// 区间是不是只有一个光标、没选中东西。判断不了时当成空的：没选中的情况远比选中的多。
#[cfg(windows)]
unsafe fn range_is_empty(range: &windows::Win32::UI::Accessibility::IUIAutomationTextRange) -> bool {
    use windows::Win32::UI::Accessibility::{TextPatternRangeEndpoint_End, TextPatternRangeEndpoint_Start};
    range
        .CompareEndpoints(TextPatternRangeEndpoint_Start, range, TextPatternRangeEndpoint_End)
        .map(|difference| difference == 0)
        .unwrap_or(true)
}

#[cfg(windows)]
unsafe fn text_before_range(
    anchor: &windows::Win32::UI::Accessibility::IUIAutomationTextRange,
) -> Option<String> {
    use windows::Win32::UI::Accessibility::{
        TextPatternRangeEndpoint_End, TextPatternRangeEndpoint_Start, TextUnit_Character,
    };
    let range = anchor.Clone().ok()?;
    range
        .MoveEndpointByRange(
            TextPatternRangeEndpoint_End,
            anchor,
            TextPatternRangeEndpoint_Start,
        )
        .ok()?;
    range
        .MoveEndpointByRange(
            TextPatternRangeEndpoint_Start,
            anchor,
            TextPatternRangeEndpoint_Start,
        )
        .ok()?;
    let _ = range.MoveEndpointByUnit(
        TextPatternRangeEndpoint_Start,
        TextUnit_Character,
        -TEXT_BEFORE_LIMIT,
    );
    range
        .GetText(TEXT_BEFORE_LIMIT)
        .ok()
        .map(|v| sanitize_uia_text(&v.to_string()))
}

#[cfg(windows)]
unsafe fn text_after_range(
    anchor: &windows::Win32::UI::Accessibility::IUIAutomationTextRange,
) -> Option<String> {
    use windows::Win32::UI::Accessibility::{
        TextPatternRangeEndpoint_End, TextPatternRangeEndpoint_Start, TextUnit_Character,
    };
    let range = anchor.Clone().ok()?;
    range
        .MoveEndpointByRange(
            TextPatternRangeEndpoint_Start,
            anchor,
            TextPatternRangeEndpoint_End,
        )
        .ok()?;
    range
        .MoveEndpointByRange(
            TextPatternRangeEndpoint_End,
            anchor,
            TextPatternRangeEndpoint_End,
        )
        .ok()?;
    let _ = range.MoveEndpointByUnit(
        TextPatternRangeEndpoint_End,
        TextUnit_Character,
        TEXT_AFTER_LIMIT,
    );
    range
        .GetText(TEXT_AFTER_LIMIT)
        .ok()
        .map(|v| sanitize_uia_text(&v.to_string()))
}

fn sanitize_uia_text(value: &str) -> String {
    value
        .replace('\0', "")
        .replace("\r\n", "\n")
        .replace('\r', "\n")
}

fn tail_chars(value: &str, limit: usize) -> String {
    let count = value.chars().count();
    value.chars().skip(count.saturating_sub(limit)).collect()
}

/// 焦点控件里文字的指纹，用来判断模拟 Ctrl+V 之后文字变没变。
///
/// 只存哈希和字数：正文只在这个进程的内存里停留一瞬，不进日志、不发出去。
/// 所以它不受「上下文感知」开关管——那个开关管的是把正文交给 AI。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(not(windows), allow(dead_code))]
pub struct FocusTextFingerprint {
    hash: u64,
    /// 参与计算的字数，只给日志用
    pub chars: usize,
}

/// 两路都读不到就返回 None：调用方据此跳过核实，按原来的方式报成功。
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn fingerprint_of(value: Option<&str>, context: Option<&TextContext>) -> Option<FocusTextFingerprint> {
    use std::hash::{Hash, Hasher};
    if value.is_none() && context.is_none() {
        return None;
    }
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    let mut chars = 0usize;
    // 带上标记位，免得「只有 value」和「只有正文且内容相同」算出同一个值
    value.is_some().hash(&mut hasher);
    if let Some(value) = value {
        value.hash(&mut hasher);
        chars += value.chars().count();
    }
    context.is_some().hash(&mut hasher);
    if let Some(ctx) = context {
        for part in [&ctx.text_before, &ctx.selected_text, &ctx.text_after] {
            part.hash(&mut hasher);
            chars += part.chars().count();
        }
    }
    Some(FocusTextFingerprint { hash: hasher.finish(), chars })
}

/// 插字核实用的 UIA 读取器：一次插字里先读一次、粘贴后再读几次，共用一个 UIA 对象。
///
/// 为什么需要：模拟 Ctrl+V 只是把按键塞进队列，SendInput 返回 4 说明不了文字进去了没有
/// （pitfalls 28）。2026-12-24 在 Chrome 的 Gemini 侧栏里，同一个输入框四次插字有一次
/// 什么都没进去，日志照样是 `sent=4 err=0`、前端报成功、不弹卡片，用户只能去历史记录里找。
/// 而那个输入框的文字 UIA 读得到，粘贴前后比一下就知道。
#[cfg(windows)]
pub struct FocusTextProbe {
    /// Option 是为了在 Drop 里先释放它、再 CoUninitialize；反过来会在 COM 已卸载后 Release。
    uia: Option<windows::Win32::UI::Accessibility::IUIAutomation>,
    need_co_uninit: bool,
}

#[cfg(windows)]
impl FocusTextProbe {
    pub unsafe fn new() -> Option<Self> {
        use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
        let need_co_uninit = CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok();
        match create_uia() {
            Ok(uia) => Some(Self { uia: Some(uia), need_co_uninit }),
            Err(_) => {
                if need_co_uninit {
                    CoUninitialize();
                }
                None
            }
        }
    }

    /// 读焦点控件的 value 与光标附近的文字（和上下文感知是同一套读法）。
    /// 密码框、或判断不了是不是密码框时一律不读。
    pub unsafe fn fingerprint(&self) -> Option<FocusTextFingerprint> {
        use windows::Win32::UI::Accessibility::{
            IUIAutomationValuePattern, UIA_IsPasswordPropertyId, UIA_ValuePatternId,
        };
        let uia = self.uia.as_ref()?;
        let focused = uia.GetFocusedElement().ok()?;
        let is_password = focused
            .GetCurrentPropertyValue(UIA_IsPasswordPropertyId)
            .ok()
            .and_then(|v| bool::try_from(&v).ok());
        if is_password != Some(false) {
            return None;
        }
        let value = focused
            .GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
            .ok()
            .and_then(|pattern| pattern.CurrentValue().ok())
            .map(|value| value.to_string());
        let (context, _, _) = capture_uia_text_context(uia, &focused);
        fingerprint_of(value.as_deref(), context.as_ref())
    }

    /// 此刻焦点在什么控件上，写成 `控件类型/类名`，只给日志用。
    ///
    /// 为什么要记：录音开始时记过一次焦点，但粘贴前那两三秒里用户可能点了别处。
    /// 2026-12-24 Gemini 侧栏那次没插进去，就因为没记粘贴那一刻的焦点，分不清是焦点跑了
    /// 还是 Chrome 没接住。不记名称：名称可能是聊天对象、文件名；类名只是控件或网页的样式类。
    pub unsafe fn describe_focus(&self) -> String {
        use windows::Win32::UI::Accessibility::{UIA_ClassNamePropertyId, UIA_ControlTypePropertyId};
        let Some(focused) = self.uia.as_ref().and_then(|uia| uia.GetFocusedElement().ok()) else {
            return "none".to_string();
        };
        let control_type = focused
            .GetCurrentPropertyValue(UIA_ControlTypePropertyId)
            .ok()
            .and_then(|v| i32::try_from(&v).ok())
            .map(uia_control_type_name)
            .unwrap_or_else(|| "-".to_string());
        let class_name = focused
            .GetCurrentPropertyValue(UIA_ClassNamePropertyId)
            .ok()
            .and_then(|v| windows::core::BSTR::try_from(&v).ok())
            .map(|v| v.to_string())
            .unwrap_or_default();
        format!("{}/{}", control_type, compact_class_name(&class_name))
    }

    /// 焦点控件的文字核实不了粘贴结果（见 is_unverifiable_focus_class）。
    /// 读不到焦点时返回 false，交给 fingerprint 自己判断。
    pub unsafe fn focus_is_unverifiable(&self) -> bool {
        use windows::Win32::UI::Accessibility::UIA_ClassNamePropertyId;
        self.uia
            .as_ref()
            .and_then(|uia| uia.GetFocusedElement().ok())
            .and_then(|focused| focused.GetCurrentPropertyValue(UIA_ClassNamePropertyId).ok())
            .and_then(|v| windows::core::BSTR::try_from(&v).ok())
            .is_some_and(|class_name| is_unverifiable_focus_class(&class_name.to_string()))
    }
}

/// 网页元素的类名是一串 CSS class，空格换成点、截到 48 个字，日志一行里放得下。
#[cfg_attr(not(windows), allow(dead_code))]
fn compact_class_name(class_name: &str) -> String {
    let joined = class_name.split_whitespace().collect::<Vec<_>>().join(".");
    if joined.is_empty() {
        return "-".to_string();
    }
    joined.chars().take(48).collect()
}

/// 读得到文字、但文字反映不了粘贴结果的输入控件，按 UIA 类名里的一项认。
///
/// xterm.js 的键盘输入是一个隐藏的 textarea：值每次输入后它自己清空，TextPattern 读到的是一段
/// 固定的无障碍标签（Kiro 终端里实测 14 和 160 个字）。粘贴进终端之后这两样都不变，核实只会
/// 判成「没粘上」，每次都弹卡片（0.3.0 有用户在 pi 里报过）。VS Code、Cursor、Kiro 这类编辑器的
/// 终端，以及 Tabby、Hyper、网页里的终端都是它。
#[cfg_attr(not(windows), allow(dead_code))]
const UNVERIFIABLE_FOCUS_CLASSES: &[&str] = &["xterm-helper-textarea"];

#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn is_unverifiable_focus_class(class_name: &str) -> bool {
    class_name
        .split_whitespace()
        .any(|token| UNVERIFIABLE_FOCUS_CLASSES.contains(&token))
}

#[cfg(windows)]
impl Drop for FocusTextProbe {
    fn drop(&mut self) {
        self.uia.take();
        if self.need_co_uninit {
            unsafe { windows::Win32::System::Com::CoUninitialize() };
        }
    }
}

/// Map UIA ControlType ID to a human-readable name.
#[cfg(windows)]
fn uia_control_type_name(id: i32) -> String {
    match id {
        50000 => "Button".to_string(),
        50001 => "Calendar".to_string(),
        50002 => "CheckBox".to_string(),
        50003 => "ComboBox".to_string(),
        50004 => "Edit".to_string(),
        50005 => "Hyperlink".to_string(),
        50006 => "Image".to_string(),
        50007 => "ListItem".to_string(),
        50008 => "List".to_string(),
        50009 => "Menu".to_string(),
        50010 => "MenuBar".to_string(),
        50011 => "MenuItem".to_string(),
        50012 => "ProgressBar".to_string(),
        50013 => "RadioButton".to_string(),
        50014 => "ScrollBar".to_string(),
        50015 => "Slider".to_string(),
        50016 => "Spinner".to_string(),
        50017 => "StatusBar".to_string(),
        50018 => "Tab".to_string(),
        50019 => "TabItem".to_string(),
        50020 => "Text".to_string(),
        50021 => "ToolBar".to_string(),
        50022 => "ToolTip".to_string(),
        50023 => "Tree".to_string(),
        50024 => "TreeItem".to_string(),
        50025 => "Custom".to_string(),
        50026 => "Group".to_string(),
        50027 => "Thumb".to_string(),
        50028 => "DataGrid".to_string(),
        50029 => "DataItem".to_string(),
        50030 => "Document".to_string(),
        50031 => "SplitButton".to_string(),
        50032 => "Window".to_string(),
        50033 => "Pane".to_string(),
        50034 => "Header".to_string(),
        50035 => "HeaderItem".to_string(),
        50036 => "Table".to_string(),
        50037 => "TitleBar".to_string(),
        50038 => "Separator".to_string(),
        _ => format!("Unknown({})", id),
    }
}

#[cfg(target_os = "macos")]
#[allow(dead_code)]
pub fn capture_context(reason: &str) -> AppContext {
    macos::capture_context_with_text(reason, false)
}

#[cfg(target_os = "macos")]
fn capture_context_with_text(reason: &str, include_text_context: bool) -> AppContext {
    macos::capture_context_with_text(reason, include_text_context)
}

/// macOS 返回的是前台窗口矩形（逻辑点），不是显示器工作区，见 context/macos.rs。
#[cfg(target_os = "macos")]
pub fn capture_foreground_monitor() -> Option<MonitorBounds> {
    macos::capture_foreground_monitor()
}

/// mac 暂未实现跟随指针，悬浮窗仍按前台窗口所在显示器放置。
#[cfg(not(windows))]
pub fn capture_cursor_monitor() -> Option<MonitorBounds> {
    None
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn capture_context(reason: &str) -> AppContext {
    capture_context_with_text(reason, false)
}

#[cfg(not(any(windows, target_os = "macos")))]
fn capture_context_with_text(reason: &str, _include_text_context: bool) -> AppContext {
    AppContext {
        reason: reason.to_string(),
        timestamp: chrono::Utc::now().timestamp_millis(),
        ..Default::default()
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn capture_foreground_monitor() -> Option<MonitorBounds> {
    None
}

// ─── Win32 helpers ───

#[cfg(windows)]
pub unsafe fn read_window_text(hwnd: HWND) -> String {
    let mut buf = [0u16; 512];
    let len = GetWindowTextW(hwnd, &mut buf);
    if len > 0 {
        String::from_utf16_lossy(&buf[..len as usize])
    } else {
        String::new()
    }
}

#[cfg(windows)]
pub unsafe fn read_class_name(hwnd: HWND) -> String {
    let mut buf = [0u16; 256];
    let len = GetClassNameW(hwnd, &mut buf);
    if len > 0 {
        String::from_utf16_lossy(&buf[..len as usize])
    } else {
        String::new()
    }
}

/// pid → 可执行文件名（不含路径）。inject 模块用它指认「是谁占着剪贴板」。
#[cfg(windows)]
pub(crate) fn get_process_name(pid: u32) -> String {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
    unsafe {
        match OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
            Ok(h) => {
                let name = get_process_image_name(h);
                let _ = CloseHandle(h);
                name.rsplit('\\').next().unwrap_or("").to_string()
            }
            Err(_) => String::new(),
        }
    }
}

#[cfg(windows)]
pub(crate) fn get_process_path(pid: u32) -> String {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
    unsafe {
        match OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
            Ok(h) => {
                let path = get_process_image_name(h);
                let _ = CloseHandle(h);
                path
            }
            Err(_) => String::new(),
        }
    }
}

#[cfg(windows)]
unsafe fn get_process_image_name(handle: windows::Win32::Foundation::HANDLE) -> String {
    use windows::Win32::System::Threading::{QueryFullProcessImageNameW, PROCESS_NAME_FORMAT};
    let mut buf = [0u16; 1024];
    let mut size = buf.len() as u32;
    let ok = QueryFullProcessImageNameW(
        handle,
        PROCESS_NAME_FORMAT(0),
        windows::core::PWSTR(buf.as_mut_ptr()),
        &mut size,
    );
    if ok.is_ok() && size > 0 {
        String::from_utf16_lossy(&buf[..size as usize])
    } else {
        String::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 插字核实靠指纹前后不同。光标前多了字、焦点换到另一类读法，都必须算不同；什么都读不到返回 None。
    #[test]
    fn focus_text_fingerprint_tracks_inserted_text() {
        let ctx = |before: &str| TextContext {
            source: "text_pattern".to_string(),
            text_before: before.to_string(),
            text_after: "尾巴".to_string(),
            ..Default::default()
        };
        let empty = fingerprint_of(Some(""), Some(&ctx("问："))).unwrap();
        let pasted = fingerprint_of(Some(""), Some(&ctx("问：你好"))).unwrap();
        assert_ne!(empty, pasted);
        assert_eq!(empty, fingerprint_of(Some(""), Some(&ctx("问："))).unwrap());
        assert_eq!(pasted.chars, 6);
        assert_ne!(fingerprint_of(Some("ab"), None), fingerprint_of(None, Some(&ctx("ab"))));
        assert_eq!(fingerprint_of(None, None), None);
    }

    #[test]
    fn class_name_is_compacted_for_the_log() {
        assert_eq!(compact_class_name("textarea new-input-ui  placeholder"), "textarea.new-input-ui.placeholder");
        assert_eq!(compact_class_name("  "), "-");
        assert_eq!(compact_class_name(&"a".repeat(100)).len(), 48);
    }

    /// 跳过核实的只有 xterm.js 的输入框，按类名里完整的一项认；别的 textarea 照常核实。
    #[test]
    fn only_terminal_input_skips_paste_verify() {
        assert!(is_unverifiable_focus_class("xterm-helper-textarea"));
        assert!(is_unverifiable_focus_class("foo  xterm-helper-textarea"));
        assert!(!is_unverifiable_focus_class("xterm-helper-textarea-like"));
        assert!(!is_unverifiable_focus_class("textarea new-input-ui"));
        assert!(!is_unverifiable_focus_class(""));
    }

    /// 超时设不上时程序照样能用、也不报错，只有前台程序卡死那天才会发现，所以在这里钉住。
    #[cfg(windows)]
    #[test]
    fn uia_calls_have_a_timeout() {
        use windows::core::Interface;
        use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};
        use windows::Win32::UI::Accessibility::IUIAutomation2;
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let uia = super::create_uia().expect("UI Automation is part of Windows");
            let uia2 = uia.cast::<IUIAutomation2>().expect("Windows 8 and later");
            assert_eq!(uia2.TransactionTimeout().unwrap(), super::UIA_CALL_TIMEOUT_MS);
            assert_eq!(uia2.ConnectionTimeout().unwrap(), super::UIA_CALL_TIMEOUT_MS);
        }
    }

    #[test]
    fn text_context_diag_serializes_codes_only() {
        // 这份诊断会原样进 sayit.log：键名固定、没读到时不带 depth，且结构上没有放正文的字段
        let diag = text_diag("no_text_pattern", None, std::time::Instant::now());
        let json = serde_json::to_value(&diag).unwrap();
        let obj = json.as_object().unwrap();
        assert_eq!(obj.get("result").and_then(|v| v.as_str()), Some("no_text_pattern"));
        assert!(obj.contains_key("elapsedMs"));
        assert!(!obj.contains_key("depth"));
        assert_eq!(obj.len(), 2);

        let captured = serde_json::to_value(text_diag("captured", Some(2), std::time::Instant::now())).unwrap();
        assert_eq!(captured.get("depth").and_then(|v| v.as_u64()), Some(2));
    }

    #[test]
    fn app_context_omits_diag_unless_text_was_requested() {
        let json = serde_json::to_value(AppContext::default()).unwrap();
        assert!(json.get("textContextDiag").is_none());
    }
}
