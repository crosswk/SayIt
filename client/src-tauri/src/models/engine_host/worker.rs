//! 引擎进程：唯一运行 transcribe.cpp native 代码的地方。模型和 session 都在这里，
//! 处理父进程发来的请求，直到父进程关掉 stdin。
//!
//! 单独一个线程读 stdin：打断请求能在推理进行中送达，父进程没了本进程也立刻退出
//! （哪怕正卡在驱动里）。

use std::fs::File;
use std::io::{self, BufReader, Write};
use std::sync::{mpsc, Arc, Mutex};

use transcribe_cpp::CancelToken;

use super::protocol::{read_message, write_message, Request, Response};
use crate::models::gguf_asr;

/// 父进程用它区分结构化日志行和 native 库直接打印的内容（`GGML_ASSERT` 之类）。
pub(super) const LOG_PREFIX: &str = "\u{1}";
/// 本进程的日志级别。降档重试时父进程设成 debug。
pub(super) const LOG_LEVEL_ENV: &str = "SAYIT_ASR_WORKER_LOG";
/// 本进程跑在哪一档，只给日志和故障注入看。
pub(crate) const LEVEL_ENV: &str = "SAYIT_ASR_WORKER_LEVEL";

/// 崩溃记录器写的那一行以它开头，父进程据此在错误描述里带上崩溃位置。
pub(super) const CRASH_MARK: &str = "asr engine crashed:";

pub fn run() -> i32 {
    install_crash_reporting();
    refuse_power_throttling();
    // 协议独占原来的 stdout；native 代码有些直接往 stdout 打印，让它们去 stderr
    let mut output = match take_stdout_for_protocol() {
        Ok(file) => file,
        Err(e) => {
            eprintln!("asr engine: failed to claim stdout: {e}");
            return 2;
        }
    };
    init_logger();

    let (tx, rx) = mpsc::channel();
    let current: Arc<Mutex<Option<(u64, CancelToken)>>> = Arc::default();
    let reader = std::thread::Builder::new()
        .name("asr-engine-stdin".into())
        .spawn(move || read_requests(tx, current));
    if let Err(e) = reader {
        log::error!("Failed to start the request reader: {}", e);
        return 2;
    }

    while let Ok((request, pcm, cancel)) = rx.recv() {
        let loading = matches!(request, Request::Load { .. });
        let response = handle(request, &pcm, cancel.as_ref());
        if let Err(e) = write_message(&mut output, &response, &[]) {
            log::error!("Protocol write failed: {}", e);
            return 1;
        }
        // 只在加载阶段收 debug 日志。之后处理的是用户的录音，debug 级别下库会打什么
        // 不受我们控制，回到 info。
        if loading {
            log::set_max_level(log::LevelFilter::Info);
        }
    }
    0
}

type Incoming = (Request, Vec<f32>, Option<CancelToken>);

fn read_requests(tx: mpsc::Sender<Incoming>, current: Arc<Mutex<Option<(u64, CancelToken)>>>) -> ! {
    let mut input = BufReader::new(io::stdin().lock());
    loop {
        match read_message::<Request>(&mut input) {
            Ok(Some((Request::Cancel { id }, _))) => {
                if let Ok(slot) = current.lock() {
                    if let Some((running, token)) = slot.as_ref() {
                        if *running == id {
                            token.cancel();
                        }
                    }
                }
            }
            Ok(Some((request, pcm))) => {
                // 在这里建 token 而不是在处理线程：紧跟着的 Cancel 也能找到它
                let token = match &request {
                    Request::Run { id, .. } => {
                        let token = CancelToken::new();
                        if let Ok(mut slot) = current.lock() {
                            *slot = Some((*id, token.clone()));
                        }
                        Some(token)
                    }
                    _ => None,
                };
                if tx.send((request, pcm, token)).is_err() {
                    exit_now(1);
                }
            }
            Ok(None) => exit_now(0),
            Err(e) => {
                log::error!("Protocol read failed: {}", e);
                exit_now(1);
            }
        }
    }
}

/// 不跑 C++ 静态析构和 DLL 卸载：驱动卡着的时候走正常退出会一起卡住。
/// 显存和内存由系统回收。
fn exit_now(code: i32) -> ! {
    let _ = io::stderr().flush();
    // SAFETY: `_exit` 只结束进程，之后不执行任何代码。
    unsafe { libc::_exit(code) }
}

/// 处理一个请求。测试里不起子进程时也直接调它。
pub(crate) fn handle(request: Request, pcm: &[f32], cancel: Option<&CancelToken>) -> Response {
    match request {
        Request::Hello => {
            inject_fault("hello");
            let mut devices = gguf_asr::engine_devices();
            // Level::Cpu 的承诺是「不让任何显卡驱动进这个进程」。VK_LOADER_DRIVERS_DISABLE
            // 在多数机器上能挡住 Vulkan loader 的枚举，但实测有例外：CPU 档进程照样报出
            // vulkan 设备（见 issue 反馈日志）。按档位再兜一道，清单里就不该出现显卡。
            if std::env::var(LEVEL_ENV).ok().as_deref() == Some("cpu") {
                devices.retain(|d| !d.is_gpu);
            }
            Response::Hello { devices }
        }
        Request::Load { model_id, models_dir, accelerator, gpu_device } => {
            if models_dir != crate::models::downloader::models_dir() {
                crate::models::downloader::set_custom_models_dir(Some(models_dir));
            }
            if inject_fault("load") {
                return Response::BackendError("injected backend error".into());
            }
            match gguf_asr::ensure_loaded(&model_id, &accelerator, &gpu_device) {
                Ok(()) => match gguf_asr::loaded_info() {
                    Some(info) => Response::Loaded(info),
                    None => Response::Error("Model is not loaded".into()),
                },
                Err(e) => error_response(e),
            }
        }
        Request::Run { language, hotwords, sample_rate, .. } => {
            if inject_fault("run") {
                return Response::BackendError("injected backend error".into());
            }
            match gguf_asr::transcribe_with_cache(pcm, sample_rate, &language, &hotwords, cancel) {
                Ok(text) => Response::Text(text),
                Err(e) if e == gguf_asr::ABORTED => Response::Aborted,
                Err(e) => error_response(e),
            }
        }
        Request::Cancel { .. } => Response::Error("unexpected cancel".into()),
    }
}

fn error_response(error: String) -> Response {
    if gguf_asr::is_backend_error(&error) {
        Response::BackendError(error)
    } else {
        Response::Error(error)
    }
}

/// 调试版的故障注入，用来在没有坏显卡的机器上走通恢复流程：
/// `SAYIT_ASR_WORKER_FAULT=<segv|abort|hang|backend>@<hello|load|run>`。
/// 默认只在用显卡的两档生效（`SAYIT_ASR_WORKER_FAULT_LEVELS` 可改，逗号分隔）。
/// 设了 `SAYIT_ASR_WORKER_FAULT_ONCE=<标记文件>` 时只有第一个走到那一步的进程触发。
/// 返回 true 表示调用方应当回一个后端错误。
#[cfg(debug_assertions)]
fn inject_fault(stage: &str) -> bool {
    let Ok(spec) = std::env::var("SAYIT_ASR_WORKER_FAULT") else {
        return false;
    };
    let Some((kind, at)) = spec.split_once('@') else {
        return false;
    };
    if at != stage {
        return false;
    }
    let level = std::env::var(LEVEL_ENV).unwrap_or_default();
    let levels = std::env::var("SAYIT_ASR_WORKER_FAULT_LEVELS")
        .unwrap_or_else(|_| "gpu,gpu_compat".into());
    if !levels.split(',').any(|l| l.trim() == level) {
        return false;
    }
    if let Some(marker) = std::env::var_os("SAYIT_ASR_WORKER_FAULT_ONCE") {
        let first = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(marker)
            .is_ok();
        if !first {
            return false;
        }
    }
    eprintln!("injected fault: {kind} at {stage}");
    match kind {
        // 真的写一个非法地址，和驱动出错时一样是访问违例
        // SAFETY: 故意崩掉本进程。
        "segv" => unsafe {
            std::ptr::write_volatile(std::ptr::null_mut::<u32>(), 1);
            false
        },
        "abort" => std::process::abort(),
        "hang" => loop {
            std::thread::sleep(std::time::Duration::from_secs(3600));
        },
        "backend" => true,
        _ => false,
    }
}

#[cfg(not(debug_assertions))]
fn inject_fault(_stage: &str) -> bool {
    false
}

/// 日志写到 stderr，一行一条 `\x01级别\t目标\t内容`，由父进程写进 sayit.log。
/// 两个进程不直接写同一个文件。
struct StderrLogger;

impl log::Log for StderrLogger {
    fn enabled(&self, metadata: &log::Metadata) -> bool {
        metadata.level() <= log::max_level()
    }

    fn log(&self, record: &log::Record) {
        if !self.enabled(record.metadata()) {
            return;
        }
        let message = record.args().to_string();
        let mut stderr = io::stderr().lock();
        for line in message.lines() {
            let _ = writeln!(stderr, "{LOG_PREFIX}{}\t{}\t{}", record.level(), record.target(), line);
        }
    }

    fn flush(&self) {
        let _ = io::stderr().flush();
    }
}

fn init_logger() {
    static LOGGER: StderrLogger = StderrLogger;
    let level = std::env::var(LOG_LEVEL_ENV)
        .ok()
        .and_then(|v| v.parse::<log::LevelFilter>().ok())
        .unwrap_or(log::LevelFilter::Info);
    if log::set_logger(&LOGGER).is_ok() {
        log::set_max_level(level);
    }
    std::panic::set_hook(Box::new(|info| {
        log::error!("[PANIC] {info}");
    }));
}

/// 本进程没有窗口，Windows 11 可能按后台任务降频、只排到能效核上，识别会变慢。
/// 这是用户正在等的活，明确声明不接受降频。预防性的设置，失败也不影响功能。
#[cfg(windows)]
fn refuse_power_throttling() {
    use windows::Win32::System::Threading::{
        GetCurrentProcess, ProcessPowerThrottling, SetProcessInformation,
        PROCESS_POWER_THROTTLING_CURRENT_VERSION, PROCESS_POWER_THROTTLING_EXECUTION_SPEED,
        PROCESS_POWER_THROTTLING_STATE,
    };
    let state = PROCESS_POWER_THROTTLING_STATE {
        Version: PROCESS_POWER_THROTTLING_CURRENT_VERSION,
        ControlMask: PROCESS_POWER_THROTTLING_EXECUTION_SPEED,
        StateMask: 0,
    };
    // SAFETY: 结构体按声明的大小传给本进程的句柄。
    let _ = unsafe {
        SetProcessInformation(
            GetCurrentProcess(),
            ProcessPowerThrottling,
            std::ptr::from_ref(&state).cast(),
            std::mem::size_of::<PROCESS_POWER_THROTTLING_STATE>() as u32,
        )
    };
}

#[cfg(not(windows))]
fn refuse_power_throttling() {}

/// 关掉系统的崩溃弹窗（引擎进程崩了是预期内会处理的事），并在访问违例时记下
/// 崩在哪个模块的什么偏移 —— 排查驱动问题就靠这一行。
#[cfg(windows)]
fn install_crash_reporting() {
    use windows::Win32::System::Diagnostics::Debug::{
        SetErrorMode, SetUnhandledExceptionFilter, SEM_FAILCRITICALERRORS, SEM_NOGPFAULTERRORBOX,
    };
    // SAFETY: 进程启动时设置一次。
    unsafe {
        SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX);
        SetUnhandledExceptionFilter(Some(report_crash));
    }
}

#[cfg(windows)]
unsafe extern "system" fn report_crash(
    info: *const windows::Win32::System::Diagnostics::Debug::EXCEPTION_POINTERS,
) -> i32 {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::HMODULE;
    use windows::Win32::System::LibraryLoader::{
        GetModuleFileNameW, GetModuleHandleExW, GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS,
        GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
    };
    /// EXCEPTION_EXECUTE_HANDLER：结束进程，不弹窗、不拉起调试器。
    const EXECUTE_HANDLER: i32 = 1;

    let Some(record) = info.as_ref().and_then(|i| i.ExceptionRecord.as_ref()) else {
        return EXECUTE_HANDLER;
    };
    let address = record.ExceptionAddress as usize;
    let mut module = HMODULE::default();
    let mut location = format!("address 0x{address:x}");
    if GetModuleHandleExW(
        GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
        PCWSTR(address as *const u16),
        &mut module,
    )
    .is_ok()
    {
        let mut path = [0u16; 512];
        let len = GetModuleFileNameW(module, &mut path) as usize;
        if len > 0 {
            let path = String::from_utf16_lossy(&path[..len]);
            let name = path.rsplit(['\\', '/']).next().unwrap_or(&path);
            location = format!("{name}+0x{:x} ({path})", address - module.0 as usize);
        }
    }
    // 不用 eprintln!：写失败时它会 panic，异常处理里不能再出错
    let _ = writeln!(
        io::stderr(),
        "{CRASH_MARK} code=0x{:08X} in {location}",
        record.ExceptionCode.0 as u32
    );
    EXECUTE_HANDLER
}

#[cfg(not(windows))]
fn install_crash_reporting() {}

#[cfg(unix)]
fn take_stdout_for_protocol() -> io::Result<File> {
    use std::os::fd::FromRawFd;
    // SAFETY: 复制 fd，新的归返回的 File 所有。
    unsafe {
        let fd = libc::dup(1);
        if fd < 0 || libc::dup2(2, 1) < 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(File::from_raw_fd(fd))
    }
}

#[cfg(windows)]
fn take_stdout_for_protocol() -> io::Result<File> {
    use std::os::windows::io::FromRawHandle;
    // native 代码经 CRT 的 fd 1 打印，所以重定向的是它。
    // SAFETY: CRT fd 复制；复制出来的句柄归返回的 File 所有，活到进程结束。
    unsafe {
        let fd = libc::dup(1);
        if fd < 0 || libc::dup2(2, 1) < 0 {
            return Err(io::Error::last_os_error());
        }
        let handle = libc::get_osfhandle(fd);
        if handle == -1 {
            return Err(io::Error::last_os_error());
        }
        Ok(File::from_raw_handle(handle as _))
    }
}
