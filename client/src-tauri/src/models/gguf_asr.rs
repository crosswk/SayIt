// 本地 ASR 推理（GGUF / ggml）— 走 transcribe.cpp 的 Rust 绑定 transcribe-cpp。
//
// 与旧的 sherpa-onnx 路径（local_asr.rs）相比：
//   - 模型是 GGUF 块量化（Q8_0 等），kernel 直接吃量化权重，不像 ORT 的 INT8
//     动态量化每步都要 quantize/dequantize —— 自回归模型（Qwen3-ASR）差一个量级。
//   - 计算后端是运行时注册的：有 GPU 模块就能用 GPU，没有就自动 CPU。
//   - families 自报 max_audio_ms（Qwen3 约 87 分钟），但「吃得下」不等于「该一次喂」：
//     整段长录音一次推理会让集成显卡单个任务超过 Windows 看门狗的 2 秒而被重置。
//     所以 local_asr 先按停顿切成 ≤30 s 的块再调这里（见 MAX_CHUNK_SEC）；
//     这里的超限分段只是兜底。
//
// 线程模型：Session 是 Send 但不是 Sync，run 要 &mut self；同一个 Model 同时
// 只允许一个 run 在飞（库内部用 per-model 锁保证）。所以这里用一个全局
// Mutex<Option<Loaded>> 常驻，推理时拿 &mut。
//
// 进程模型：加载和推理（`ensure_loaded` / `transcribe_with_cache`）只在引擎子进程里跑，
// 显卡驱动崩了带不走主程序（见 engine_host）。文件末尾「对外接口」那一组函数在主进程里
// 调用，经调度器转发给子进程。

use std::ops::Range;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Instant;

use transcribe_cpp::{
    Backend, CancelToken, Device, DeviceType, Error as EngineError, Feature, Itn, Model,
    ModelOptions, Pnc, RunOptions, Session, SessionOptions,
};
#[cfg(test)]
use transcribe_cpp::TimestampKind;

use super::engine_host::{self, protocol::LoadedInfo, supervisor::Spec};

// 生产路径一律走 checked_model_dir（先校验 id 再拼路径），未校验的版本只留给测试。
#[cfg(test)]
use super::downloader::model_dir;

/// 已加载的引擎。Session 内部持有 Model 的 Arc，所以重复推理不会重新加载权重。
///
/// 缓存 key 是 (model_id, accelerator, gpu_device)：这三个变了才需要真的重建模型。
/// language 不在 key 里 —— 它只是 RunOptions 的运行时参数，每次转写传入即可，
/// 切换识别语言不应该付一次"重载 + 预热"（1.7B 约 9 s）的钱。
pub(crate) struct Loaded {
    model_id: String,
    accelerator: String,
    /// 用户选的显卡标识（`GgufDevice::id`，空 = 自动）。
    ///
    /// key 里存的是**设置值**而不是解析出来的 registry 索引：索引会随驱动更新
    /// 变（上游明确说明），拿它当 key 会让同一份设置在枚举抖动时反复重载模型。
    gpu_device: String,
    /// 实际绑定的后端字符串（"cpu" / "vulkan" / …），用于诊断页显示。
    backend: String,
    /// 实际绑定的设备描述（如 "NVIDIA GeForce RTX 4060"）。
    ///
    /// 必须如实回报，不能拿"用户选了哪张"顶替：选中的卡不在了会回落到自动，
    /// 那时界面必须显示真实结果，否则用户永远查不出"我设了却没生效"。
    device: Option<String>,
    /// 本 session 能接受的最长音频（毫秒）。0 = 无实际上限。
    max_audio_ms: i64,
    /// 这个模型族是否支持 ITN / PNC 的运行时开关。加载时探一次，之后按结果决定
    /// 要不要在 RunOptions 里请求 —— 对不支持的族请求会让库每次都打一条 WARN。
    supports_itn: bool,
    supports_pnc: bool,
    /// 模型自报的语种码。加载时抄一份，因为**各族的码粒度不一样**，界面上的
    /// `localAsr.language`（只有 auto/zh/en/ja/ko）不能直接透传，得按这份清单
    /// 解析成模型真正认识的那个串。详见 `resolve_language`。
    languages: Vec<String>,
    /// 一个标点都没给时要不要重试。只有 Fun-ASR Nano 需要，原因见 `restore_punctuation`。
    punct_retry: bool,
    /// 识别时怎么带热词；limit 为 0 = 这个模型不带。见 `catalog::hotword_policy`。
    hotword_policy: super::catalog::HotwordPolicy,
    session: Session,
}

static CACHE: Mutex<Option<Loaded>> = Mutex::new(None);

/// 引擎状态的轻量镜像：只放"诊断 / 状态查询要读的那几个字段"，与 CACHE 分成两把锁。
///
/// 为什么必须分开：`ensure_loaded` 在**整个"卸旧 + 加载 + 预热"期间**都持着 CACHE
/// 锁（1.7B 约 9 s，冷盘 / 弱 GPU / 首次编译 Vulkan pipeline 会更久）。
/// 而 `gguf_asr_diagnostics` 曾经是同步 `#[tauri::command]` —— Tauri 把同步命令放在
/// 主线程执行，主线程又是 UI 事件循环，于是"进设置页选个模型"会让整个窗口假死到
/// 加载结束，用户只能强杀进程（0.1.4 的用户反馈就是这个）。
///
/// 所以规矩是：**任何"只是想知道当前状态"的读取都走这把小锁，绝不排在 CACHE 后面。**
/// 这把锁只在赋值/克隆的瞬间持有，不会跨任何耗时操作。
static STATUS: Mutex<EngineStatus> = Mutex::new(EngineStatus {
    loading_model: None,
    backend: None,
    device: None,
    engine_pid: None,
    fallback: None,
});

struct EngineStatus {
    /// 正在加载中的模型 id；None = 当前没有加载在进行。
    loading_model: Option<String>,
    /// 已加载引擎实际绑定的后端字符串（"cpu" / "vulkan" / …）；None = 未加载。
    backend: Option<String>,
    /// 实际绑定的设备描述；None = 未加载或库没报。见 `Loaded::device`。
    device: Option<String>,
    /// 引擎子进程，算内存占用用。
    engine_pid: Option<u32>,
    /// 显卡出过错、现在用的是降过档的配置。见 engine_host。
    fallback: Option<GpuFallback>,
}

/// 降过档时给界面看的说明。
#[derive(Debug, Clone, serde::Serialize)]
pub struct GpuFallback {
    /// "gpu_compat" 或 "cpu"。
    pub level: String,
    pub reason: String,
    pub at: String,
}

fn mark_loading(model_id: &str) {
    if let Ok(mut status) = STATUS.lock() {
        status.loading_model = Some(model_id.to_string());
        // 旧引擎马上就要被丢弃，先把 backend 清空：否则重载期间诊断页会报一个
        // 已经不存在的后端。
        status.backend = None;
        status.device = None;
        status.engine_pid = None;
    }
}

pub(crate) fn mark_loaded(backend: &str, device: Option<&str>, engine_pid: Option<u32>) {
    if let Ok(mut status) = STATUS.lock() {
        status.backend = Some(backend.to_string());
        status.device = device.map(|d| d.to_string());
        status.engine_pid = engine_pid;
    }
}

pub(crate) fn mark_unloaded() {
    if let Ok(mut status) = STATUS.lock() {
        status.backend = None;
        status.device = None;
        status.engine_pid = None;
    }
}

pub(crate) fn set_gpu_fallback(fallback: Option<GpuFallback>) {
    if let Ok(mut status) = STATUS.lock() {
        status.fallback = fallback;
    }
}

/// 调度器在整个「起进程 + 加载（可能换几档）」期间持有它。
pub(crate) fn begin_loading(model_id: &str) -> LoadingGuard {
    mark_loading(model_id);
    LoadingGuard
}

/// 离开 `ensure_loaded` 时一定清掉"加载中"标记。中途任何一个 `?` 提前返回
/// （没下载 / 加载失败 / 建 session 失败）都不能让界面永远停在"正在加载"。
pub(crate) struct LoadingGuard;

impl Drop for LoadingGuard {
    fn drop(&mut self) {
        if let Ok(mut status) = STATUS.lock() {
            status.loading_model = None;
        }
    }
}

/// 后端只需注册一次。dynamic-backends 构建下，不先注册就加载模型会直接报
/// TRANSCRIBE_ERR_BACKEND，所以这一步是硬前置。
static INIT: std::sync::Once = std::sync::Once::new();

/// 注册计算后端 + 把 ggml/native 的日志接到 log facade。
///
/// **懒调用，绝不放回启动路径。** 这一步会 dlopen exe 旁边所有 ggml 模块，其中
/// `ggml-vulkan.dll`（70 MB）一被载入就立刻 `vk::createInstance()` 建出真实的 Vulkan
/// 上下文：实测白占约 36 MB 共享显存、让进程带着 `engtype_compute` 出现在任务管理器的
/// GPU 进程列表里，本身还要 80~520 ms。云 API / 服务器模式一个模型都不加载，付这笔钱
/// 收益为零（0.1.8 前的实际情况，用户反馈"即便使用云 API 模式也持续占用 GPU"）。
/// 而且上游标注 idempotent 但 NOT retryable，进程内没有反注册路径 —— 注册了就撤不回来。
///
/// 生产调用点只有两个，都在引擎子进程里、都在真正需要本地引擎的那一刻：
/// - `ensure_loaded()` —— 所有模型加载的必经之路（`preload` / `transcribe` 都走它）
/// - `engine_devices()` —— 本地模式的设置页与用户主动打开的诊断页要设备列表
/// 主进程不调它，所以显卡驱动不会进主进程。
///
/// 目前只扫 exe 旁边的模块目录（build.rs 会把 transcribe.dll + ggml-*.dll 放那儿）。
/// 注意 `init_backends(dir)` 只扫**一个**目录，不是"追加一个目录"：所以将来做
/// GPU 加速包时，不能只把 ggml-vulkan.dll 单独放到另一个目录再指过去（那样 CPU
/// 模块就不在扫描范围内了）。届时的做法是：首次运行把 exe 旁的 CPU 模块拷到
/// 用户可写目录，加速包也下到同一个目录，然后统一 init_backends(那个目录)。
pub fn init_backends() {
    INIT.call_once(|| {
        transcribe_cpp::init_logging();
        match transcribe_cpp::init_backends_default() {
            Ok(()) => log::info!("transcribe backends registered"),
            Err(e) => log::error!("transcribe backends init failed: {}", e),
        }

        let devices = transcribe_cpp::devices();
        log::info!(
            "transcribe compute devices ({}): [{}]",
            devices.len(),
            devices
                .iter()
                .map(|d| format!("{}:{}", d.kind, d.name))
                .collect::<Vec<_>>()
                .join(", ")
        );
    });
}

/// 该模型的权重是否已经下载好（目录里能找到 .gguf）。
/// 只给测试用：生产路径上"没下载"是由 `ensure_loaded` 报错表达的，不需要预检。
#[cfg(test)]
pub fn model_is_downloaded(model_id: &str) -> bool {
    find_gguf(&model_dir(model_id)).is_ok()
}

/// 一个已注册的计算设备，给前端（诊断页 / 设置页）展示用。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct GgufDevice {
    /// "cpu" / "vulkan" / …
    pub kind: String,
    pub name: String,
    /// 设备可用内存（MB）。CPU 报的是系统内存，GPU 报的是显存。
    pub memory_mb: u64,
    /// 设置里用来记住"选了哪张卡"的稳定标识。
    ///
    /// 优先用后端报的 `device_id`（PCI 设备对应的总线 id），拿不到就回落到
    /// `kind:name`。**绝不能存 registry 索引** —— 上游明确说索引会随驱动更新
    /// 或换机器变动，存索引等于让用户的选择在某次驱动更新后静默指向另一张卡。
    pub id: String,
    /// ggml registry 索引。带给前端只为排序与调试展示，不作为持久化标识。
    pub index: usize,
    /// 是不是 GPU/IGPU。设置页只让选这两类。
    pub is_gpu: bool,
    /// 集显。只有集显时「自动」会先实测它和 CPU 谁快，见 `load_fastest_with_igpu`。
    pub integrated: bool,
}

/// 把设置里存的显卡标识解析成 `ModelOptions::device`。None = 交给库自动挑
/// （独显优先，各档内按注册顺序）。
///
/// 指定了设备就只用它，加载不了直接报错、不会悄悄换一张，所以选中的卡有任何
/// 问题（不在了、不是 GPU、后端设成了 CPU）都在这里回落到自动。
///
/// 加载完成后一律用 `Model::device()` 把**实际**绑定的设备回报给界面，见 `Loaded::device`。
fn resolve_gpu_device(selected: &str, accelerator: &str) -> Option<Device> {
    if selected.is_empty() || selected == "auto" {
        return None;
    }
    let index = pick_gpu_device_index(&engine_devices(), selected, accelerator)?;
    transcribe_cpp::devices()
        .into_iter()
        .enumerate()
        .find(|(i, d)| d.index.unwrap_or(*i) == index)
        .map(|(_, d)| d)
}

/// `resolve_gpu_device` 的决策部分，抽出来是为了能不碰真实硬件地测。
/// 所有的回落分支都在这里，枚举设备那一步留在调用方。
fn pick_gpu_device_index(devices: &[GgufDevice], selected: &str, accelerator: &str) -> Option<usize> {
    if selected.is_empty() || selected == "auto" {
        return None;
    }
    if accelerator == "cpu" {
        log::warn!(
            "A specific GPU ({}) is selected but the compute backend is set to CPU; ignoring the GPU selection",
            selected
        );
        return None;
    }
    let Some(dev) = devices.iter().find(|d| d.id == selected) else {
        // 换了显卡、拔了外置 GPU、驱动没起来都会走到这里。回落到自动而不是报错：
        // 用户的本意是"用本地识别"，不是"用这张卡，否则别识别"。
        log::warn!(
            "The selected GPU ({}) is not among the registered compute devices; falling back to automatic selection",
            selected
        );
        return None;
    };
    if !dev.is_gpu {
        log::warn!(
            "The selected compute device ({}) is not a GPU; falling back to automatic selection",
            dev.name
        );
        return None;
    }
    log::info!("Requesting GPU device {} ({})", dev.index, dev.name);
    Some(dev.index)
}

/// 诊断信息：已注册的计算设备 + 当前绑定的后端。
/// 用来确认到底跑在 cpu 还是 vulkan 上，避免"以为开了 GPU 其实回落了"。
#[derive(Debug, Clone, serde::Serialize)]
pub struct GgufDiagnostics {
    pub devices: Vec<GgufDevice>,
    pub current_backend: Option<String>,
    /// 实际绑定的设备描述。多显卡机器上"选了哪张"和"真的用了哪张"可能不同
    /// （见 `resolve_gpu_device`），界面显示的必须是这个。
    pub current_device: Option<String>,
    /// 正在加载中的模型 id。非 None 时 `current_backend` 一定是 None ——
    /// 界面这时该说"正在加载"，而不是"模型未加载"。
    pub loading_model: Option<String>,
    pub native_version: String,
    /// 主进程加引擎进程的工作集（MB）。核显机器上模型权重也算在这里面，所以这个数
    /// 就是用户在任务管理器看到的那个数（两个 sayit.exe 加起来）。
    pub process_memory_mb: u64,
    /// 显卡出过错、现在用的是降过档的配置。
    pub gpu_fallback: Option<GpuFallback>,
}

/// **必须是 async。** Tauri 把同步命令放在主线程执行，而主线程就是 UI 事件循环；
/// 这里要做 native FFI（`devices()` 枚举计算设备、`version()`），在主线程上跑一旦
/// 慢下来窗口就"无响应"。改成 async + spawn_blocking 后，即使底层卡住也只卡这一个
/// 后台任务。状态字段读的是 STATUS 小锁，不会等模型加载。
#[tauri::command]
pub async fn gguf_asr_diagnostics() -> Result<GgufDiagnostics, String> {
    tokio::task::spawn_blocking(|| GgufDiagnostics {
        devices: describe_devices(),
        current_backend: current_backend(),
        current_device: current_device(),
        loading_model: loading_model(),
        native_version: transcribe_cpp::version(),
        process_memory_mb: process_memory_mb() + engine_memory_mb(),
        gpu_fallback: STATUS.lock().ok().and_then(|s| s.fallback.clone()),
    })
    .await
    .map_err(|e| format!("Failed to read local engine state: {}", e))
}

/// 忘掉记下的显卡故障。前端随后调 `preload_local_model` 重新加载。
#[tauri::command]
pub async fn retry_local_gpu() -> Result<(), String> {
    tokio::task::spawn_blocking(|| engine_host::supervisor::supervisor().retry_gpu())
        .await
        .map_err(|e| format!("Failed to reset the GPU state: {}", e))
}

/// 引擎子进程的工作集，MB；没有引擎进程时是 0。
fn engine_memory_mb() -> u64 {
    let Some(pid) = STATUS.lock().ok().and_then(|s| s.engine_pid) else {
        return 0;
    };
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::CloseHandle;
        use windows::Win32::System::ProcessStatus::{
            GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS,
        };
        use windows::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
        let Ok(handle) = (unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) })
        else {
            return 0;
        };
        let mut counters = PROCESS_MEMORY_COUNTERS {
            cb: std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
            ..Default::default()
        };
        let ok = unsafe {
            GetProcessMemoryInfo(
                handle,
                &mut counters,
                std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
            )
        };
        let _ = unsafe { CloseHandle(handle) };
        if ok.is_ok() {
            return (counters.WorkingSetSize / (1024 * 1024)) as u64;
        }
        0
    }
    #[cfg(target_os = "macos")]
    {
        crate::platform::macos::sysinfo::other_process_memory_mb(pid)
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = pid;
        0
    }
}

/// 当前进程的工作集，MB。用来回答"这个模型到底吃多少内存"——权重体积不等于
/// 内存占用（还有 KV cache、计算缓冲、mel 缓冲），实测比估算靠谱。
pub fn process_memory_mb() -> u64 {
    #[cfg(windows)]
    {
        use windows::Win32::System::ProcessStatus::{
            GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS,
        };
        use windows::Win32::System::Threading::GetCurrentProcess;
        let mut counters = PROCESS_MEMORY_COUNTERS {
            cb: std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
            ..Default::default()
        };
        let ok = unsafe {
            GetProcessMemoryInfo(
                GetCurrentProcess(),
                &mut counters,
                std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
            )
        };
        if ok.is_ok() {
            return (counters.WorkingSetSize / (1024 * 1024)) as u64;
        }
        0
    }
    // macOS：phys_footprint（与「活动监视器」的「内存」列一致）
    #[cfg(target_os = "macos")]
    {
        crate::platform::macos::sysinfo::process_memory_mb()
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        0
    }
}

/// 列出计算设备，给诊断页 / 设置页用。由引擎子进程枚举，有缓存。
///
/// 这不会让云 / 服务器模式的用户白付 Vulkan 初始化：本函数只有两个调用点，
/// `LocalModeSection` 的 GPU 摘要（`VoiceEnginePage` 里由 `workMode === 'local'`
/// 门住，只在本地模式渲染）和用户主动打开的诊断页。两者都意味着用户正在查看
/// 本地引擎的硬件信息，这时枚举设备就是他要的结果。
pub fn describe_devices() -> Vec<GgufDevice> {
    engine_host::supervisor::list_devices()
}

/// 引擎进程里枚举已注册的计算设备。自己负责注册后端，否则拿到的永远是空列表。
pub(crate) fn engine_devices() -> Vec<GgufDevice> {
    init_backends();
    transcribe_cpp::devices()
        .into_iter()
        .enumerate()
        .map(|(i, d)| {
            let name = if d.description.is_empty() {
                d.name.clone()
            } else {
                d.description.clone()
            };
            GgufDevice {
                kind: d.kind.to_string(),
                // index 由库给（枚举时填的就是 registry 索引）；它是 Option，只有
                // `Model::device()` 取回的设备才会是 None，而这里一定是枚举来的。
                // 回落到 enumerate 的序号只是防御，两者本来就相等。
                index: d.index.unwrap_or(i),
                is_gpu: matches!(d.device_type, DeviceType::Gpu | DeviceType::Igpu),
                integrated: matches!(d.device_type, DeviceType::Igpu),
                id: d
                    .device_id
                    .clone()
                    .unwrap_or_else(|| format!("{}:{}", d.kind, name)),
                name,
                memory_mb: d.memory_total / (1024 * 1024),
            }
        })
        .collect()
}

/// 在模型目录里找唯一的 .gguf 文件。catalog 里每个 GGUF 模型只下一个权重文件，
/// 所以不需要用户/前端记住文件名，避免换量化档时两头都要改。
fn find_gguf(dir: &Path) -> Result<PathBuf, String> {
    if !dir.exists() {
        return Err("The model has not been downloaded".into());
    }
    let mut hits: Vec<PathBuf> = std::fs::read_dir(dir)
        .map_err(|e| format!("Failed to read model directory: {}", e))?
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.extension()
                .and_then(|s| s.to_str())
                .is_some_and(|s| s.eq_ignore_ascii_case("gguf"))
        })
        .collect();
    match hits.len() {
        0 => Err("The model directory contains no .gguf file".into()),
        1 => Ok(hits.remove(0)),
        _ => {
            // 多个量化档共存时取最大的（通常是精度最高的那个），并留日志。
            hits.sort_by_key(|p| std::fs::metadata(p).map(|m| m.len()).unwrap_or(0));
            let pick = hits.pop().unwrap();
            log::warn!(
                "The model directory contains multiple .gguf files; selected the largest: {}",
                pick.file_name().unwrap_or_default().to_string_lossy()
            );
            Ok(pick)
        }
    }
}

/// 选择后端。Auto = 库自己挑最好的已注册设备，挑不到 GPU 就用 CPU。
fn resolve_backend(pref: &str) -> Backend {
    match pref {
        "cpu" => Backend::Cpu,
        "gpu" => {
            // 只有真的注册了 GPU 设备才请求它，否则退回 Auto，避免加载直接失败。
            // macOS 上是 Metal（Windows 构建没有编入 Metal，backend_available 恒为 false）
            for b in [Backend::Cuda, Backend::Vulkan, Backend::Metal] {
                if transcribe_cpp::backend_available(b) {
                    return b;
                }
            }
            log::warn!("GPU was requested but no GPU backend is available; falling back to Auto");
            Backend::Auto
        }
        _ => Backend::Auto,
    }
}

/// 加载模型（若 key 未变则复用）。`accelerator` 取 "auto" | "cpu" | "gpu"，
/// `gpu_device` 是 `GgufDevice::id`（空 = 自动挑）。
/// 换加速器或换显卡都要重建：设备是 Model::load_with 时绑定的，之后改不了。
pub(crate) fn ensure_loaded(model_id: &str, accelerator: &str, gpu_device: &str) -> Result<(), String> {
    // 后端注册的**唯一生产入口之一**（另一个是 engine_devices）。启动路径上不再注册，
    // 所以这里必须自己保证前置条件：dynamic-backends 构建下不先注册就 Model::load_with
    // 会直接报 TRANSCRIBE_ERR_BACKEND，而下面 resolve_backend 里的 backend_available()
    // 也要靠它才能看到 GPU。
    //
    // 放在 CACHE.lock() **之前**：首次注册要 80~520 ms，而 CACHE 锁会被整个
    // "卸旧 + 加载 + 预热"过程持有（见 STATUS 的说明），不该再往里塞耗时操作。
    // init_backends 内部是 Once，重复调用无代价，并发调用由 Once 自己串行。
    init_backends();

    let mut cache = CACHE.lock().map_err(|e| format!("Failed to acquire model cache lock: {}", e))?;

    if let Some(ref c) = *cache {
        if c.model_id == model_id && c.accelerator == accelerator && c.gpu_device == gpu_device {
            // 与空闲卸载共用同一把锁更新时间，保证守护线程拿到锁后不会
            // 把刚被复用、即将开始推理的模型当成过期模型卸载。
            touch_activity();
            return Ok(());
        }
    }

    // 从这里开始就算"加载中"了：卸旧引擎本身也要时间，而这段时间里状态查询
    // 应该说"正在加载"，不是"未加载"。
    mark_loading(model_id);
    let _loading_guard = LoadingGuard;

    // 先释放旧引擎再建新的，避免同时驻留两份权重（GGUF 动辄几百 MB ~ 数 GB）。
    *cache = None;

    // model_id 来自前端（设置里的 localAsr.modelId），先校验再拼路径。
    let path = find_gguf(&crate::models::downloader::checked_model_dir(model_id)?)?;
    log::info!("Loading GGUF ASR model: {} ({})", model_id, path.display());
    let start = Instant::now();

    // 「自动」+ 只有集显：集显不一定比 CPU 快（Vulkan 在不少集显上反而更慢），
    // 实测一次再定，见 load_fastest_with_igpu。有独显、或用户明确选了 GPU/CPU/某张卡时照旧。
    let auto_igpu = if accelerator == "auto" && (gpu_device.is_empty() || gpu_device == "auto") {
        only_integrated_gpu(&engine_devices()).map(|d| d.id.clone())
    } else {
        None
    };

    let (entry, arch, load_ms, warmup_ms) = match auto_igpu {
        Some(igpu_id) => load_fastest_with_igpu(model_id, &path, accelerator, gpu_device, &igpu_id)?,
        None => {
            let options = model_options(resolve_backend(accelerator), resolve_gpu_device(gpu_device, accelerator));
            let (mut entry, arch) = load_entry(model_id, &path, accelerator, gpu_device, &options)?;
            let load_ms = start.elapsed().as_millis();
            // 预热：见 warmup() 的说明。必须在放进缓存之前做完，否则并发的第一次转写会
            // 抢在预热之前跑，白付一次 pipeline 编译。
            let warmup_ms = warmup(&mut entry)?;
            (entry, arch, load_ms, warmup_ms)
        }
    };

    log::info!(
        "GGUF ASR ready in {}ms (load {}ms + warmup {}ms): {} arch={} backend={} device={} langs={} max_audio_ms={} itn={} pnc={} hotword_limit={} hotword_ascii_only={}",
        start.elapsed().as_millis(),
        load_ms,
        warmup_ms,
        model_id,
        arch,
        entry.backend,
        entry.device.as_deref().unwrap_or("unknown"),
        entry.languages.len(),
        entry.max_audio_ms,
        entry.supports_itn,
        entry.supports_pnc,
        entry.hotword_policy.limit,
        entry.hotword_policy.ascii_only
    );

    mark_loaded(&entry.backend, entry.device.as_deref(), None);
    *cache = Some(entry);
    // 必须在释放 CACHE 锁之前刷新；否则空闲守护线程可能在这里插入并卸载
    // 刚加载完成、马上要用于推理的模型。
    touch_activity();
    Ok(())
}

/// 按给定选项建一份引擎（模型 + session），不预热。返回值第二项是模型架构名，只用于日志。
///
/// `accelerator` / `gpu_device` 只是抄进缓存 key 的**设置值**，真正决定后端的是 `options`
/// —— 「自动」在集显机器上可能实际跑在 CPU 上，key 仍然得是 "auto"，否则每次都对不上、反复重载。
fn load_entry(
    model_id: &str,
    path: &Path,
    accelerator: &str,
    gpu_device: &str,
    options: &ModelOptions,
) -> Result<(Loaded, String), String> {
    let model = Model::load_with(path, options)
        .map_err(|e| format!("Failed to load model ({}): {}", model_id, e))?;

    let backend = model.backend();
    // 实际绑定到哪个设备。失败不影响功能，只是诊断少一条信息 —— 但多显卡机器上
    // 这是回答"我指定的那张卡到底用上了没有"的唯一依据，所以失败也要留日志。
    let device = match model.device() {
        Ok(d) => Some(if d.description.is_empty() {
            d.name
        } else {
            d.description
        }),
        Err(e) => {
            log::warn!("Could not read the bound compute device: {}", e);
            None
        }
    };
    let caps = model
        .capabilities()
        .map_err(|e| format!("Failed to load model ({}): {}", model_id, e))?;
    let arch = model.arch();
    let languages = caps.languages.clone();
    let supports_itn = model.supports(Feature::Itn);
    let supports_pnc = model.supports(Feature::Pnc);
    let hotword_policy = if model.supports(Feature::Vocabulary) {
        super::catalog::hotword_policy(model_id)
    } else {
        super::catalog::HotwordPolicy::default()
    };
    let session = model
        .session_with(&session_options())
        .map_err(|e| format!("Failed to create session ({}): {}", model_id, e))?;

    let max_audio_ms = session
        .limits()
        .map(|l| l.effective_max_audio_ms)
        .unwrap_or(caps.max_audio_ms);

    let entry = Loaded {
        model_id: model_id.to_string(),
        accelerator: accelerator.to_string(),
        gpu_device: gpu_device.to_string(),
        backend,
        device,
        max_audio_ms,
        supports_itn,
        supports_pnc,
        languages,
        punct_retry: arch == "funasr_nano",
        hotword_policy,
        session,
    };
    Ok((entry, arch))
}

/// 加载参数。
///
/// `no_mmap`：库默认把权重文件映射进内存，Windows 上被映射的文件删不掉、挪不走，
/// 而设置页可以删模型、搬模型目录。整个读进内存，和升级引擎之前一样。
fn model_options(backend: Backend, device: Option<Device>) -> ModelOptions {
    ModelOptions {
        backend,
        device,
        no_mmap: true,
        ..Default::default()
    }
}

/// 建 session 的参数。只改 CPU 线程数，其余用库默认。
fn session_options() -> SessionOptions {
    SessionOptions {
        n_threads: cpu_threads(),
        ..Default::default()
    }
}

/// 跑在 CPU 上的那部分算子用几个线程。
///
/// 库默认是「进程能用的逻辑核数，最多 8」。这在两类常见机器上不划算：
/// - Apple Silicon（M2 是 4 性能核 + 4 能效核）：默认 8 线程会把一半活分给能效核，
///   ggml 每个算子结束都要等所有线程到齐，慢的能效核拖住整步。
/// - Windows 上的混合架构（Intel 12 代以后、Core Ultra）和带超线程的 CPU：逻辑核里
///   混着能效核和同一物理核的第二个线程，同样是拖后腿的那一批。
///
/// 所以取「性能核的物理核数」，上限 8，这也是 llama.cpp 默认线程数的取法。
/// 查不到拓扑时返回 0，交回库默认。
/// `SAYIT_ASR_THREADS` 环境变量可以覆盖，只给实测对比用。
fn cpu_threads() -> i32 {
    static THREADS: std::sync::OnceLock<i32> = std::sync::OnceLock::new();
    *THREADS.get_or_init(|| {
        if let Some(n) = std::env::var("SAYIT_ASR_THREADS")
            .ok()
            .and_then(|v| v.trim().parse::<i32>().ok())
            .filter(|n| *n >= 0)
        {
            log::info!("Local ASR CPU threads overridden by SAYIT_ASR_THREADS={}", n);
            return n;
        }
        let n = performance_core_count().map(|n| n.clamp(1, 8) as i32).unwrap_or(0);
        log::info!("Local ASR CPU threads: {} (0 = library default)", n);
        n
    })
}

#[cfg(target_os = "macos")]
fn performance_core_count() -> Option<u32> {
    crate::platform::macos::sysinfo::performance_core_count()
}

/// 只数效率等级最高的那一档物理核（性能核）。非混合架构的 CPU 所有核同一档，
/// 结果就是物理核数（超线程不算）。
#[cfg(windows)]
fn performance_core_count() -> Option<u32> {
    use windows::Win32::System::SystemInformation::{
        GetLogicalProcessorInformationEx, RelationProcessorCore,
        SYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX,
    };
    let mut len: u32 = 0;
    // 第一次只问要多大的缓冲区，按约定会返回 ERROR_INSUFFICIENT_BUFFER
    let _ = unsafe { GetLogicalProcessorInformationEx(RelationProcessorCore, None, &mut len) };
    if len == 0 {
        return None;
    }
    // 记录是变长的，用 u64 数组保证对齐
    let mut buf = vec![0u64; (len as usize).div_ceil(8)];
    unsafe {
        GetLogicalProcessorInformationEx(
            RelationProcessorCore,
            Some(buf.as_mut_ptr() as *mut SYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX),
            &mut len,
        )
    }
    .ok()?;
    let base = buf.as_ptr() as *const u8;
    let mut classes: Vec<u8> = Vec::new();
    let mut offset = 0usize;
    while offset + std::mem::size_of::<SYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX>() <= len as usize {
        let info = unsafe { &*(base.add(offset) as *const SYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX) };
        if info.Relationship == RelationProcessorCore {
            classes.push(unsafe { info.Anonymous.Processor.EfficiencyClass });
        }
        if info.Size == 0 {
            break;
        }
        offset += info.Size as usize;
    }
    count_top_class(&classes)
}

#[cfg(not(any(windows, target_os = "macos")))]
fn performance_core_count() -> Option<u32> {
    None
}

/// 每个物理核一个效率等级（越大越快），返回最高那一档的核数。
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
fn count_top_class(classes: &[u8]) -> Option<u32> {
    let top = *classes.iter().max()?;
    Some(classes.iter().filter(|c| **c == top).count() as u32)
}

/// 机器上的 GPU 是不是**全是集显**；是就返回第一张（也就是「自动」会挑中的那张）。
/// 有任何一张独显就返回 None：独显比 CPU 快是常态，不值得每台机器都测一遍。
fn only_integrated_gpu(devices: &[GgufDevice]) -> Option<&GgufDevice> {
    let mut gpus = devices.iter().filter(|d| d.is_gpu).peekable();
    gpus.peek()?;
    let mut first = None;
    for d in gpus {
        if !d.integrated {
            return None;
        }
        first.get_or_insert(d);
    }
    first
}

/// 两边都测出来时谁快用谁，打平算集显（省下 CPU 给用户手上的活）。
/// CPU 那次没测出来就用集显（等于原来的行为）；集显没测出来就用 CPU。
fn igpu_wins(cpu_ms: Option<u128>, gpu_ms: Option<u128>) -> bool {
    match (cpu_ms, gpu_ms) {
        (Some(cpu), Some(gpu)) => gpu <= cpu,
        (None, _) => true,
        (Some(_), None) => false,
    }
}

/// 「自动」在集显机器上的实测结果。按 (模型, 集显, 引擎版本) 记一次，之后直接用：
/// 测一次要把模型在 CPU 和集显上各加载一遍，1.7B 约多花十几秒，不能每次启动都付。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
struct SpeedPick {
    use_gpu: bool,
    cpu_ms: Option<u64>,
    gpu_ms: Option<u64>,
}

fn speed_pick_path() -> PathBuf {
    dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("com.sayit.app")
        .join("local-asr-speed.json")
}

fn speed_pick_key(model_id: &str, igpu_id: &str) -> String {
    let key = format!("{}|{}|{}", model_id, igpu_id, transcribe_cpp::version());
    // 兼容档关掉了一批显卡特性，测出来的快慢不能给正常档用
    if std::env::var(engine_host::worker::LEVEL_ENV).is_ok_and(|l| l == "gpu_compat") {
        return format!("{key}|compat");
    }
    key
}

fn read_speed_picks() -> std::collections::HashMap<String, SpeedPick> {
    std::fs::read_to_string(speed_pick_path())
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_speed_pick(key: &str, pick: &SpeedPick) {
    let mut picks = read_speed_picks();
    picks.insert(key.to_string(), pick.clone());
    let path = speed_pick_path();
    let result = path
        .parent()
        .map(std::fs::create_dir_all)
        .unwrap_or(Ok(()))
        .and_then(|_| {
            std::fs::write(&path, serde_json::to_string_pretty(&picks).unwrap_or_default())
        });
    if let Err(e) = result {
        // 存不下只是下次再测一遍，不影响识别
        log::warn!("Could not save the local ASR speed pick: {}", e);
    }
}

/// 「自动」+ 只有集显：用记住的结果，没有就把 CPU 和集显各跑一遍同一段音频，谁快用谁。
///
/// 先测 CPU 再测集显：集显赢的话手里那份已经预热好，直接用；CPU 赢才需要再加载一次
/// （CPU 没有 pipeline 编译，重载便宜）。两份不同时驻留，集显和 CPU 共用内存。
/// 返回 (引擎, 架构名, 加载耗时, 预热耗时)，含义与 ensure_loaded 的日志一致。
fn load_fastest_with_igpu(
    model_id: &str,
    path: &Path,
    accelerator: &str,
    gpu_device: &str,
    igpu_id: &str,
) -> Result<(Loaded, String, u128, u128), String> {
    let cpu_options = model_options(Backend::Cpu, None);
    let gpu_options = model_options(Backend::Auto, None);
    let load_warm = |options: &ModelOptions| -> Result<(Loaded, String, u128, u128), String> {
        let t0 = Instant::now();
        let (mut entry, arch) = load_entry(model_id, path, accelerator, gpu_device, options)?;
        let load_ms = t0.elapsed().as_millis();
        let warmup_ms = warmup(&mut entry)?;
        Ok((entry, arch, load_ms, warmup_ms))
    };

    let key = speed_pick_key(model_id, igpu_id);
    if let Some(pick) = read_speed_picks().get(&key) {
        log::info!(
            "[asr-speed] auto backend uses the remembered pick use_gpu={} cpu_ms={:?} gpu_ms={:?} model={}",
            pick.use_gpu,
            pick.cpu_ms,
            pick.gpu_ms,
            model_id
        );
        return load_warm(if pick.use_gpu { &gpu_options } else { &cpu_options });
    }

    log::info!("[asr-speed] only an integrated GPU is present; timing CPU vs GPU once model={}", model_id);
    let cpu_ms = match load_warm(&cpu_options) {
        Ok((mut cpu, ..)) => timed_run(&mut cpu),
        Err(e) => {
            log::warn!("[asr-speed] loading on the CPU failed: {}", e);
            None
        }
    };
    let mut gpu = load_warm(&gpu_options);
    let gpu_ms = match gpu {
        // 「自动」没绑上 GPU（驱动问题等）：这份其实就是 CPU，没得比
        Ok((ref entry, ..)) if entry.backend.to_lowercase().contains("cpu") => None,
        Ok((ref mut entry, ..)) => timed_run(entry),
        Err(ref e) => {
            log::warn!("[asr-speed] loading on the integrated GPU failed: {}", e);
            None
        }
    };
    let use_gpu = igpu_wins(cpu_ms, gpu_ms) && gpu.is_ok();
    log::info!(
        "[asr-speed] measured cpu_ms={:?} gpu_ms={:?} -> {} model={}",
        cpu_ms,
        gpu_ms,
        if use_gpu { "gpu" } else { "cpu" },
        model_id
    );
    // 两边都失败就别记，下次再测
    if cpu_ms.is_some() || gpu_ms.is_some() {
        save_speed_pick(
            &key,
            &SpeedPick {
                use_gpu,
                cpu_ms: cpu_ms.map(|v| v as u64),
                gpu_ms: gpu_ms.map(|v| v as u64),
            },
        );
    }
    match gpu {
        Ok(loaded) if use_gpu => Ok(loaded),
        other => {
            drop(other);
            load_warm(&cpu_options)
        }
    }
}

/// 把整段内嵌音频跑一遍计时，给「集显 vs CPU」用。失败返回 None。
/// 必须在 warmup 之后调：Vulkan 首次推理含 pipeline 编译，不预热就是在比编译速度。
fn timed_run(entry: &mut Loaded) -> Option<u128> {
    let pcm = warmup_pcm(usize::MAX);
    if pcm.is_empty() {
        return None;
    }
    let opts = run_options("auto", &entry.languages, entry.supports_itn, entry.supports_pnc);
    let t0 = Instant::now();
    match entry.session.run(&pcm, &opts) {
        Ok(_) => Some(t0.elapsed().as_millis()),
        Err(e) => {
            log::warn!("[asr-speed] timing run failed backend={}: {}", entry.backend, e);
            None
        }
    }
}

/// 一小段真实中文语音，编进二进制里专门用于预热（97 KB，就是 benchmark 用的那条）。
/// 用真实语音而不是静音：Qwen3 这类自回归模型在静音上可能一个 token 都不生成，
/// 那样 decoder 侧的 pipeline 就建不起来，预热等于没做。
const WARMUP_WAV: &[u8] = include_bytes!("../../resources/test_zh.wav");
/// 预热只用前这么多秒，够把 kernel 都摸一遍就行，不必跑完整段。
const WARMUP_SEC: usize = 2;

/// 加载完权重后跑一次推理，把计算后端的 compute pipeline 建起来。
///
/// 为什么必须做：ggml 的 Vulkan pipeline 是**首次推理时才惰性编译**的，不在模型
/// 加载阶段。不预热的话这笔一次性开销会落在用户的第一次口述上 —— 实测 1.7B 在
/// Vulkan 上第一次解码 8.7 s、第二次同样长度只要 2.6 s。
///
/// 返回耗时（毫秒）。一般的失败不算错误：预热只是优化，失败了顶多第一次慢一点。
/// 后端错误例外：说明这张卡现在算不了，交给调度器换一档。
fn warmup(entry: &mut Loaded) -> Result<u128, String> {
    let t0 = Instant::now();
    let pcm = warmup_pcm(WARMUP_SEC);
    if pcm.is_empty() {
        return Ok(0);
    }
    // 预热只为建 pipeline，语言无所谓，用自动检测即可
    let opts = run_options(
        "auto",
        &entry.languages,
        entry.supports_itn,
        entry.supports_pnc,
    );
    if let Err(e) = entry.session.run(&pcm, &opts) {
        let e = format!("Warm-up inference failed: {}", e);
        if is_backend_error(&e) && !entry.backend.to_lowercase().contains("cpu") {
            return Err(e);
        }
        log::warn!("{}; functionality is unaffected, but the first run will be slower", e);
    }
    Ok(t0.elapsed().as_millis())
}

/// 内嵌音频的前 `max_sec` 秒（16 kHz mono f32）。
fn warmup_pcm(max_sec: usize) -> Vec<f32> {
    WARMUP_WAV
        .get(44..) // 跳过 WAV header
        .unwrap_or(&[])
        .chunks_exact(2)
        .take(max_sec.saturating_mul(16000))
        .map(|c| i16::from_le_bytes([c[0], c[1]]) as f32 / 32768.0)
        .collect()
}

/// 把界面上的语种设置解析成**当前模型真正接受的那个串**。
///
/// 为什么不能直接透传：各族自报的语种码粒度不一样。SenseVoice / Fun-ASR /
/// Qwen3-ASR 报的是裸码（`zh` / `en` / `ja`），而 parakeet 族的 nemotron-3.5 报的
/// 是带地区的 locale（`en-US` / `en-GB` / `zh-CN` / `ja-JP` …）并且**只认带地区的
/// 形式** —— 把 `en` 传给它会直接 `unsupported language (status 10)`，整次转写失败。
/// 而 `localAsr.language` 的取值只有 `auto|zh|en|ja|ko`，永远给不出 `en-US`。
///
/// 三级降解：精确命中 → 同语言的第一个 locale → 放弃。
///
/// 最后一级刻意回落到 `None`（自动检测）而不是把原串硬塞过去：模型压根没广告
/// 这个语种时（比如给纯英文的 parakeet 选中文），让它自己判最多是结果不理想，
/// 硬塞则是稳定报错。这一条也顺手修掉了老行为里的一个坑 —— Fun-ASR 只支持
/// zh/en/ja，之前选「韩语」会把 `ko` 塞给它。
fn resolve_language(requested: &str, supported: &[String]) -> Option<String> {
    if matches!(requested, "" | "auto") {
        return None;
    }
    // 语种无关的模型（caps.languages 为空）没有清单可比，按原样传。
    if supported.is_empty() {
        return Some(requested.to_string());
    }
    if let Some(hit) = supported.iter().find(|l| l.eq_ignore_ascii_case(requested)) {
        return Some(hit.clone());
    }
    let prefix = format!("{}-", requested.to_ascii_lowercase());
    if let Some(hit) = supported
        .iter()
        .find(|l| l.to_ascii_lowercase().starts_with(&prefix))
    {
        return Some(hit.clone());
    }
    None
}

/// 构造运行参数。
///
/// ITN 只在模型族真支持时才请求：SenseVoice 的标点就挂在 ITN 上（不开会走
/// `<|woitn|>` 分支、输出没有标点），而 Qwen3-ASR 不支持这个开关、标点是模型
/// 固有行为。对不支持的族请求 On 不会出错，但库每次转写都会打一条
/// "does not support itn control" 的 WARN —— 按加载时探到的能力来决定，
/// 日志才干净。PNC 同理（parakeet 族两个也都不支持，标点是固有行为）。
fn run_options(
    language: &str,
    supported_languages: &[String],
    supports_itn: bool,
    supports_pnc: bool,
) -> RunOptions {
    RunOptions {
        language: resolve_language(language, supported_languages),
        itn: if supports_itn { Itn::On } else { Itn::Default },
        pnc: if supports_pnc { Pnc::On } else { Pnc::Default },
        ..Default::default()
    }
}

/// 用常驻 session 转写。超过 session 上限的音频按上限切段顺序解码。
/// `language` / `hotwords` 是每次转写传入的运行时参数，不影响模型缓存。
pub(crate) fn transcribe_with_cache(
    samples: &[f32],
    sample_rate: usize,
    language: &str,
    hotwords: &[String],
    cancel: Option<&CancelToken>,
) -> Result<String, String> {
    let mut cache = CACHE.lock().map_err(|e| format!("Failed to acquire model cache lock: {}", e))?;
    let entry = cache.as_mut().ok_or("Model is not loaded")?;
    // 守卫会在所有成功/错误返回路径上、释放 CACHE 锁之前刷新最后活动时间。
    let _activity_guard = ActivityGuard;
    touch_activity();
    if let Some(token) = cancel {
        if token.is_cancelled() {
            return Err(ABORTED.into());
        }
        entry.session.set_cancel_token(token);
    }
    let result = run_cached(entry, samples, sample_rate, language, hotwords);
    if cancel.is_some() {
        entry.session.clear_cancel_token();
        if cancel.is_some_and(|t| t.is_cancelled()) {
            return Err(ABORTED.into());
        }
    }
    result
}

/// 被 CancelToken 打断时的错误串。调用方按它判断「是被叫停的」，不当作识别失败。
pub(crate) const ABORTED: &str = "Inference aborted";

/// 这段音频里人声的范围，首尾只留 0.1 s。VAD 失败或没找到人声时原样返回整段。
fn tight_speech_range(samples: &[f32], sample_rate: usize) -> Range<usize> {
    match super::local_vad::detect_speech_for_cuts(samples, sample_rate) {
        Ok(segments) => match (segments.first(), segments.last()) {
            (Some(first), Some(last)) => first.start..last.end,
            _ => 0..samples.len(),
        },
        Err(e) => {
            log::warn!("Could not tighten the silence around speech: {}", e);
            0..samples.len()
        }
    }
}

fn run_cached(
    entry: &mut Loaded,
    samples: &[f32],
    sample_rate: usize,
    language: &str,
    hotwords: &[String],
) -> Result<String, String> {
    let opts = RunOptions {
        vocabulary: vocabulary_terms(hotwords, entry.hotword_policy),
        ..run_options(
            language,
            &entry.languages,
            entry.supports_itn,
            entry.supports_pnc,
        )
    };

    let limit = if entry.max_audio_ms > 0 {
        (entry.max_audio_ms as usize / 1000) * sample_rate
    } else {
        usize::MAX
    };

    if samples.len() <= limit {
        return decode(&mut entry.session, samples, &opts).map(|t| t.trim().to_string());
    }

    // 极长音频（超过模型上下文）才走分段。日常口述不会走到这里。
    log::warn!(
        "Audio length {:.1}s exceeds the model limit {:.1}s; decoding in segments",
        samples.len() as f64 / sample_rate as f64,
        limit as f64 / sample_rate as f64
    );
    let mut out = String::new();
    for chunk in samples.chunks(limit) {
        let text = decode(&mut entry.session, chunk, &opts)?;
        append_segment_text(&mut out, &text);
    }
    Ok(out)
}

/// 单个热词最长这么多字。整段话被贴成一个「词」时丢掉它，别让它占掉提示词。
const MAX_HOTWORD_CHARS: usize = 40;

/// 一张热词表实际怎么送进某个本地模型。识别和热词页用的是同一份（`plan_vocabulary`），
/// 页面上说「这几个带不上」才不会和实际发送的对不上。
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HotwordPlan {
    pub limit: usize,
    /// 这次带上的，顺序就是优先级
    pub sent: Vec<String>,
    /// 这个模型写不出来的（Parakeet 只认英文），不占名额
    pub unsupported: Vec<String>,
    /// 排在名额之后、这次带不上的
    pub overflow: Vec<String>,
}

/// 界面发来的热词整理成给库的词表：去空、去重、按顺序取前 `limit` 个。
///
/// 带 `<|` / `|>` 的一律丢掉：库把它当控制标记，整次识别会直接报 INVALID_ARG。
/// 这类词和超长的词是坏数据，直接丢、不报给界面。
pub fn plan_vocabulary(hotwords: &[String], policy: super::catalog::HotwordPolicy) -> HotwordPlan {
    let mut plan = HotwordPlan { limit: policy.limit, ..HotwordPlan::default() };
    if policy.limit == 0 {
        return plan;
    }
    let mut seen = std::collections::HashSet::new();
    let usable = hotwords
        .iter()
        .map(|w| w.trim())
        .filter(|w| !w.is_empty() && w.chars().count() <= MAX_HOTWORD_CHARS)
        .filter(|w| !w.contains('\0') && !w.contains("<|") && !w.contains("|>"))
        .filter(|w| seen.insert(w.to_string()));
    for w in usable {
        if policy.ascii_only && !w.is_ascii() {
            plan.unsupported.push(w.to_string());
        } else if plan.sent.len() < policy.limit {
            plan.sent.push(w.to_string());
        } else {
            plan.overflow.push(w.to_string());
        }
    }
    plan
}

fn vocabulary_terms(hotwords: &[String], policy: super::catalog::HotwordPolicy) -> Vec<String> {
    plan_vocabulary(hotwords, policy).sent
}

/// 结果是不是把热词表念了出来：命中 3 个以上、而且占了全部文字的四分之三以上。
///
/// 模型把热词当提示词，遇到噪声或含糊的几个字时会照着词表输出（实测 Qwen3-ASR 0.6B
/// 最多，回显可能从词表中间开始、到一半被截断，所以不要求顺序、也不要求一字不剩）。
/// 思路来自 Handy 的 `echoes_vocabulary`。真的只说了几个热词时也会命中，代价只是
/// 不带热词再识别一次。
fn is_vocabulary_echo(text: &str, vocabulary: &[String]) -> bool {
    let joined = |s: &str| spoken_chars(s).into_iter().collect::<String>();
    let mut rest = joined(text);
    let total = rest.chars().count();
    let mut terms: Vec<String> = vocabulary.iter().map(|t| joined(t)).filter(|t| !t.is_empty()).collect();
    // 长的先匹配：「Claude Code」不能被「Claude」吃掉一半
    terms.sort_by(|a, b| b.len().cmp(&a.len()).then_with(|| a.cmp(b)));
    terms.dedup();
    let mut found = 0;
    for term in &terms {
        if rest.contains(term.as_str()) {
            found += 1;
            rest = rest.replace(term.as_str(), "\0");
        }
    }
    let left = rest.chars().filter(|c| *c != '\0').count();
    found >= 3 && left * 4 <= total
}

/// 跑一段。带了热词而结果是词表本身时，不带热词重新识别。
fn decode(session: &mut Session, samples: &[f32], opts: &RunOptions) -> Result<String, String> {
    let text = run_once(session, samples, opts)?;
    if opts.vocabulary.is_empty() || !is_vocabulary_echo(&text, &opts.vocabulary) {
        return Ok(text);
    }
    // 只记数量，不记文字
    log::warn!(
        "[local/asr] the model returned the hotword list; recognizing again without it chars={} hotwords={}",
        text.chars().count(),
        opts.vocabulary.len()
    );
    run_once(session, samples, &RunOptions { vocabulary: Vec::new(), ..opts.clone() })
}

fn run_once(session: &mut Session, samples: &[f32], opts: &RunOptions) -> Result<String, String> {
    match session.run(samples, opts) {
        Ok(t) => Ok(t.text),
        // 输出开始复读时库会停下来报错，partial 是去掉重复后的那份。当结果用，别让整次录音失败
        // （2026-12-28 实测只有 Fun-ASR 喂纯噪声时出现过）。
        Err(EngineError::OutputRepetition { partial: Some(partial), .. }) => {
            log::warn!(
                "[local/asr] output began repeating; keeping the text before it chars={}",
                partial.text.chars().count()
            );
            Ok(partial.text)
        }
        Err(e) => Err(format!("Inference failed: {}", e)),
    }
}

/// 把分段识别出的一段文字接到结果后面。超上限分段、local_asr 按停顿切块、
/// 流式字幕的定稿块共用这一份。
///
/// 切口两边都是用空格分词的文字（英文等）才补空格，免得两段英文粘成一个词；
/// 有一边是汉字、假名或全角标点就直接接上。以前按「前一段有没有以标点收尾」判断，
/// 中文块没以句号收尾时会在两个汉字之间插空格，英文句号后面反而不补空格。
/// 判据和 DeepSeek 切段拼接（asr_deepseek::join_chunk_texts）是同一个。
pub(crate) fn append_segment_text(out: &mut String, text: &str) {
    let t = text.trim();
    if t.is_empty() {
        return;
    }
    if let (Some(prev), Some(next)) = (out.chars().last(), t.chars().next()) {
        use crate::providers::asr_deepseek::is_unspaced_script;
        if !is_unspaced_script(prev) && !is_unspaced_script(next) {
            out.push(' ');
        }
    }
    out.push_str(t);
}

// ── 对外接口（被 local_asr.rs 的命令层分派调用）──

/// 库把显卡层面的失败统一报成 `backend error`（status 8）。错误串里看不到
/// DeviceLost 本身（那句只出现在库自己的日志里），所以按这个类别判。
///
/// 典型来源是 Windows 显卡看门狗把显卡重置了（LiveKernelEvent 141）。重置之后那个
/// 进程拿到的 Vulkan 设备就废了（2026-10-19 实测：之后加载和推理都立刻报这个错），
/// 换一个新的引擎进程才能接着用显卡。
pub(crate) fn is_backend_error(error: &str) -> bool {
    error.contains("backend error")
}

/// 引擎进程里当前装着的模型。
pub(crate) fn loaded_info() -> Option<LoadedInfo> {
    let cache = CACHE.lock().ok()?;
    cache.as_ref().map(|e| LoadedInfo {
        backend: e.backend.clone(),
        device: e.device.clone(),
        punct_retry: e.punct_retry,
    })
}

/// 引擎进程里丢掉模型（进程内测试用；子进程靠退出释放）。
pub(crate) fn engine_unload() {
    if let Ok(mut cache) = CACHE.lock() {
        cache.take();
    }
}

fn engine_spec(model_id: &str, accelerator: &str, gpu_device: &str) -> Spec {
    Spec {
        model_id: model_id.to_string(),
        accelerator: accelerator.to_string(),
        gpu_device: gpu_device.to_string(),
    }
}

/// 预加载模型。显卡出问题时调度器自己换档，见 engine_host。
pub fn preload(model_id: &str, accelerator: &str, gpu_device: &str) -> Result<(), String> {
    // model_id 来自前端（设置里的 localAsr.modelId），起进程之前就挡掉非法值
    crate::models::downloader::checked_model_dir(model_id)?;
    engine_host::supervisor::supervisor().ensure(&engine_spec(model_id, accelerator, gpu_device))
}

/// 释放常驻引擎，交还几百 MB ~ 数 GB 内存（引擎进程直接退出，显存也一起还回去）。
pub fn unload() {
    engine_host::supervisor::supervisor().unload();
}

/// 当前绑定的后端字符串，None = 未加载。
/// 读 STATUS 那把小锁，**不碰 CACHE** —— 见 STATUS 的说明。
pub fn current_backend() -> Option<String> {
    STATUS.lock().ok().and_then(|s| s.backend.clone())
}

/// 当前**实际**绑定的计算设备描述，None = 未加载或库没报。
/// 多显卡机器上这才是"用的哪张卡"的答案，别用用户的选择代替。
pub fn current_device() -> Option<String> {
    STATUS.lock().ok().and_then(|s| s.device.clone())
}

/// 正在加载中的模型 id，None = 没有加载在进行。
/// 与 `current_backend` 互斥：加载中时后端一定是 None，界面该显示"正在加载"
/// 而不是"模型未加载"。
pub fn loading_model() -> Option<String> {
    STATUS.lock().ok().and_then(|s| s.loading_model.clone())
}

/// 转写一段 16 kHz mono f32 PCM。
pub fn transcribe(
    model_id: &str,
    language: &str,
    accelerator: &str,
    gpu_device: &str,
    hotwords: &[String],
    samples: &[f32],
    sample_rate: usize,
) -> Result<String, String> {
    let text = transcribe_cancellable(
        model_id, language, accelerator, gpu_device, hotwords, samples, sample_rate, None,
    )?;
    restore_punctuation(
        model_id, language, accelerator, gpu_device, hotwords, samples, sample_rate, text, None,
    )
}

/// 少于这么多个字的话没标点很正常，不重试。
const PUNCT_RETRY_MIN_CHARS: usize = 12;

/// 只留文字本身：去掉标点和空格、统一小写，用来比较两次识别的内容。
fn spoken_chars(text: &str) -> Vec<char> {
    text.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

fn has_punctuation(text: &str) -> bool {
    text.chars().any(|c| "，。！？、；：,.!?;:".contains(c))
}

/// 重试的结果能不能用：有标点，而且说的还是同一段话。
///
/// 必须比内容：收紧静音之后标点回来了，但模型偶尔给出第一个句号就收工，后半段整个丢掉
/// （实测一条 41 个字只剩 10 个）。丢字比没标点严重得多。
fn accept_punctuated(original: &str, retry: &str) -> bool {
    if !has_punctuation(retry) {
        return false;
    }
    let (a, b) = (spoken_chars(original), spoken_chars(retry));
    if b.len() * 10 < a.len() * 9 {
        return false;
    }
    let mut row: Vec<usize> = (0..=b.len()).collect();
    for (i, x) in a.iter().enumerate() {
        let mut diagonal = row[0];
        row[0] = i + 1;
        for (j, y) in b.iter().enumerate() {
            let replaced = diagonal + usize::from(x != y);
            diagonal = row[j + 1];
            row[j + 1] = replaced.min(row[j] + 1).min(diagonal + 1);
        }
    }
    row[b.len()] * 5 <= a.len()
}

/// 一段定稿的文字一个标点都没有时，收紧首尾静音再识别一次；内容对得上才换成新结果。
///
/// Fun-ASR Nano 的标点要么全有、要么全没有，而且对首尾静音很敏感。2026-12-22 用 17 条真实
/// 录音对比：首尾各留 0.45 s（`local_vad` 的留白）9 条没标点，各留 0.1 s 剩 1 条，前面再垫
/// 0.3 s 静音是 13 条。没有一律收紧：那样会有个别录音丢掉后半段（见 `accept_punctuated`），
/// 所以原来的结果是底，重试只用来补标点。别的模型直接原样返回。
#[allow(clippy::too_many_arguments)]
pub(crate) fn restore_punctuation(
    model_id: &str,
    language: &str,
    accelerator: &str,
    gpu_device: &str,
    hotwords: &[String],
    samples: &[f32],
    sample_rate: usize,
    text: String,
    cancel: Option<&CancelToken>,
) -> Result<String, String> {
    if has_punctuation(&text) || spoken_chars(&text).len() < PUNCT_RETRY_MIN_CHARS {
        return Ok(text);
    }
    if !engine_host::supervisor::supervisor().punct_retry(model_id) {
        return Ok(text);
    }
    let t0 = Instant::now();
    let range = tight_speech_range(samples, sample_rate);
    match transcribe_cancellable(
        model_id, language, accelerator, gpu_device, hotwords, &samples[range], sample_rate, cancel,
    ) {
        Ok(retry) => {
            let adopted = accept_punctuated(&text, &retry);
            // 只记字数，不记文字
            log::info!(
                "[punct-retry] adopted={} chars={} retry_chars={} elapsed={}ms",
                adopted,
                spoken_chars(&text).len(),
                spoken_chars(&retry).len(),
                t0.elapsed().as_millis()
            );
            Ok(if adopted { retry } else { text })
        }
        Err(e) if e == ABORTED => Err(e),
        // 已经有一份能用的结果，重试失败不能把它也弄丢
        Err(e) => {
            log::warn!("[punct-retry] failed, keeping the first result: {}", e);
            Ok(text)
        }
    }
}

/// 同 `transcribe`，但可以用 `cancel` 从别的线程打断正在跑的这一次。
/// 打断后返回 `Err(ABORTED)`。只有支持 abort 回调的模型族会在中途停下，
/// 其余的跑完这一次才返回，结果同样按 `ABORTED` 丢弃。
#[allow(clippy::too_many_arguments)]
pub fn transcribe_cancellable(
    model_id: &str,
    language: &str,
    accelerator: &str,
    gpu_device: &str,
    hotwords: &[String],
    samples: &[f32],
    sample_rate: usize,
    cancel: Option<&CancelToken>,
) -> Result<String, String> {
    crate::models::downloader::checked_model_dir(model_id)?;
    engine_host::supervisor::supervisor().run(
        &engine_spec(model_id, accelerator, gpu_device),
        language,
        hotwords,
        sample_rate,
        samples,
        cancel,
    )
}

// ── 空闲卸载 ──

/// 最近一次用到引擎的时刻（Unix 毫秒）。加载和转写都会刷新。
static LAST_USE_MS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub(crate) fn touch_activity() {
    LAST_USE_MS.store(now_ms(), std::sync::atomic::Ordering::Relaxed);
}

/// 推理持有 CACHE 锁期间的活动守卫。声明在锁变量之后，因此离开函数时会先
/// 更新时间、再释放锁；空闲线程拿到锁时看到的一定是本次推理完成后的时间。
struct ActivityGuard;

impl Drop for ActivityGuard {
    fn drop(&mut self) {
        touch_activity();
    }
}

/// 当前空闲卸载配置。0 = 永不自动卸载；设置页可动态改为 10 / 30 / 60。
static IDLE_UNLOAD_MINUTES: std::sync::atomic::AtomicU64 =
    std::sync::atomic::AtomicU64::new(0);
static IDLE_UNLOADER_STARTED: std::sync::Once = std::sync::Once::new();

pub fn set_idle_unload_minutes(idle_minutes: u64) {
    IDLE_UNLOAD_MINUTES.store(idle_minutes, std::sync::atomic::Ordering::SeqCst);
    if idle_minutes == 0 {
        log::info!("Local model idle unload is disabled; the model will remain in memory");
    } else {
        log::info!("Local model idle unload interval set to {} minutes", idle_minutes);
    }
}

/// 启动唯一的空闲守护线程。线程每轮读取最新配置，因此设置页修改后立即生效，
/// 无需重复创建线程。到期判断与 cache.take 在同一次加锁内完成；若推理正在运行，
/// 守护线程会等待推理释放锁，再看到 ActivityGuard 刷新的时间，不会误卸载。
///
/// 卸载后的第一次转写需要重新加载和预热（大模型约数秒）；默认值 0 让模型常驻，
/// 内存紧张的用户可主动选择空闲 10 / 30 / 60 分钟后释放。
pub fn spawn_idle_unloader(initial_idle_minutes: u64) {
    set_idle_unload_minutes(initial_idle_minutes);
    IDLE_UNLOADER_STARTED.call_once(|| {
        std::thread::spawn(|| loop {
            std::thread::sleep(std::time::Duration::from_secs(60));
            // 配置为 0 时避免无意义地争用推理锁；拿到锁后还会再读一次，防止
            // 用户恰在这段间隙切换为“不自动卸载”却仍按旧配置卸载一次。
            if IDLE_UNLOAD_MINUTES.load(std::sync::atomic::Ordering::SeqCst) == 0 {
                continue;
            }

            // 拿着调度器的锁判断和卸载：正在识别时会等它跑完，看到的是刷新过的时间
            let mut supervisor = engine_host::supervisor::supervisor();
            let idle_minutes =
                IDLE_UNLOAD_MINUTES.load(std::sync::atomic::Ordering::SeqCst);
            if idle_minutes == 0 {
                continue;
            }
            let idle_ms = idle_minutes.saturating_mul(60).saturating_mul(1000);
            if !supervisor.is_loaded() {
                continue;
            }

            let last = LAST_USE_MS.load(std::sync::atomic::Ordering::Relaxed);
            if last == 0 || now_ms().saturating_sub(last) < idle_ms {
                continue;
            }

            log::info!("Local model was idle for {} minutes; unloading to free memory", idle_minutes);
            supervisor.unload();
        });
    });
}

// 注：曾有个 `is_gguf_model()` 用于在 sherpa / GGUF 之间分派。1c 之后本地只剩
// 这一个引擎，分派没有意义，已删除。catalog 里的 id 仍保留 `-gguf` 后缀 ——
// 它现在的作用是让新权重目录和上一代 ONNX 目录不撞名，从而让旧模型回收能靠
// 目录名白名单精确定位（见 local_asr::LEGACY_MODEL_IDS）。

#[cfg(test)]
mod tests {
    use super::*;

    const SR_U: usize = 16000;

    /// 读 16 kHz / mono / 16-bit WAV 为 f32（只够读我们自己的测试音频）。
    fn read_wav(name: &str) -> Vec<f32> {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join(name);
        let bytes = std::fs::read(&path).unwrap_or_else(|e| panic!("resources/{name}: {e}"));
        assert_eq!(&bytes[0..4], b"RIFF");
        bytes[44..]
            .chunks_exact(2)
            .map(|c| i16::from_le_bytes([c[0], c[1]]) as f32 / 32768.0)
            .collect()
    }

    fn read_test_wav() -> Vec<f32> {
        read_wav("test_zh.wav")
    }

    #[test]
    fn segment_texts_join_without_spaces_between_chinese() {
        let join = |parts: &[&str]| {
            let mut out = String::new();
            for p in parts {
                append_segment_text(&mut out, p);
            }
            out
        };
        // 中文块没以标点收尾：直接接上，不在汉字之间插空格
        assert_eq!(join(&["语音输入法测试成功", "语音输入法"]), "语音输入法测试成功语音输入法");
        assert_eq!(join(&["测试成功。", "下一句"]), "测试成功。下一句");
        // 英文：两边都是用空格分词的文字才补空格，句号后面也补
        assert_eq!(join(&["hello", "world"]), "hello world");
        assert_eq!(join(&["First one.", "Second one."]), "First one. Second one.");
        // 中英混排的切口：有一边是汉字就不补
        assert_eq!(join(&["打开 SayIt", "然后说话"]), "打开 SayIt然后说话");
        assert_eq!(join(&["", "  ", "单独一段 "]), "单独一段");
    }

    #[test]
    fn punctuation_retry_is_adopted_only_for_the_same_words() {
        let plain = "目前的更新日志上面还是有英文我看之前的都是没有英文的";
        assert!(accept_punctuated(plain, "目前的更新日志上面还是有英文，我看之前的都是没有英文的。"));
        // 个别字认得不一样可以接受
        assert!(accept_punctuated(plain, "目前的更新日志上还是有英文，我看之前都是没有英文的。"));
        // 给出第一个句号就收工、后半段丢了：不能用
        assert!(!accept_punctuated(plain, "目前的更新日志上面还是有英文。"));
        // 还是没标点，或者内容完全变了
        assert!(!accept_punctuated(plain, plain));
        assert!(!accept_punctuated(plain, "今天下午三点在会议室开会，请大家带上电脑和上周的那份报表。"));
        assert!(!accept_punctuated(plain, ""));
    }

    #[test]
    fn tight_speech_range_drops_long_silence_but_keeps_speech() {
        let speech = read_test_wav();
        let own = tight_speech_range(&speech, SR_U);
        // 前后各垫 1 s 静音：收紧后的长度和原音频收紧后差不多，垫的静音没留下
        let mut padded = vec![0.0f32; SR_U];
        padded.extend_from_slice(&speech);
        padded.extend(std::iter::repeat(0.0).take(SR_U));
        let range = tight_speech_range(&padded, SR_U);
        assert!(range.start + SR_U / 5 >= SR_U + own.start, "开头还留着长静音: {range:?}");
        assert!(range.start <= SR_U + own.start + SR_U / 10, "切进了人声: {range:?}");
        assert!(range.end <= SR_U + speech.len() + SR_U / 5, "结尾还留着长静音: {range:?}");
        // 没有人声：原样返回，不能变成空音频
        assert_eq!(tight_speech_range(&vec![0.0; SR_U], SR_U), 0..SR_U);
        assert_eq!(tight_speech_range(&[], SR_U), 0..0);
    }

    /// 英文测试音频。纯英文模型（parakeet-unified-en）在中文音频上输出**空字符串**，
    /// 拿 test_zh.wav 测它只会得到一条看不出原因的"输出为空"。
    /// 由 dev-scripts/make-test-en-wav.ps1 生成，可重现。
    fn read_test_en_wav() -> Vec<f32> {
        read_wav("test_en.wav")
    }

    /// 模型没下载就跳过（CI / 干净机器上不该因为缺几百 MB 权重而红）。
    fn model_present(model_id: &str) -> bool {
        find_gguf(&model_dir(model_id)).is_ok()
    }

    fn run(model_id: &str, repeats: usize) -> String {
        run_with(model_id, repeats, read_test_wav(), "auto")
    }

    /// `language` 走的是真实的 `transcribe()` 入口，所以这些测试也在过
    /// `resolve_language`（例如把 `en` 解析成 nemotron 要的 `en-US`）。
    fn run_with(model_id: &str, repeats: usize, base: Vec<f32>, language: &str) -> String {
        init_backends();
        assert!(
            !transcribe_cpp::devices().is_empty(),
            "没有注册到任何计算设备：DLL 没放到 exe 旁边？"
        );
        let mut pcm = Vec::with_capacity(base.len() * repeats);
        for _ in 0..repeats {
            pcm.extend_from_slice(&base);
        }
        transcribe(model_id, language, "auto", "", &[], &pcm, SR_U).expect("转写失败")
    }

    /// SenseVoice：转写要出中文，且**必须有标点**。
    /// 标点靠 RunOptions 的 itn=on 打开（默认走 <|woitn|> 分支、没有标点），
    /// 这条断言就是防止哪天有人把 itn 改回 Default 而没人发现。
    #[test]
    fn sensevoice_gguf_has_punctuation() {
        let id = "sensevoice-small-gguf";
        if !model_present(id) {
            eprintln!("skip: {id} 未下载");
            return;
        }
        let text = run(id, 3);
        assert!(!text.trim().is_empty(), "输出为空");
        assert!(
            text.chars().any(|c| "，。！？、".contains(c)),
            "SenseVoice 输出没有标点，itn 开关可能失效了: {text:?}"
        );
        // 特殊标签不该漏到最终文本里
        assert!(!text.contains("<|"), "输出残留特殊标签: {text:?}");
        unload();
    }

    /// Qwen3-ASR：自带标点，且输出不该带 `<asr_text>` 这类模板前缀
    /// （sherpa 的 ONNX 导出会带，需要额外清洗；ggml 这条路不需要）。
    fn assert_qwen3_output(id: &str) {
        if !model_present(id) {
            eprintln!("skip: {id} 未下载");
            return;
        }
        let text = run(id, 3);
        // 打出来便于人眼比对不同量化档的输出质量（Q4_K_M 这种激进量化最容易
        // 在这里露出马脚：错字、漏字、标点乱）
        eprintln!("[text] {id}: {text}");
        assert!(!text.trim().is_empty(), "{id} 输出为空");
        assert!(
            !text.contains("<asr_text>") && !text.contains("<|"),
            "{id} 输出带模板前缀/特殊标签: {text:?}"
        );
        assert!(
            text.chars().any(|c| "，。！？、".contains(c)),
            "{id} 输出没有标点: {text:?}"
        );
        unload();
    }

    /// 带热词走生产路径：引擎认这个模型能带热词，结果照常是那句话。
    #[test]
    fn qwen3_gguf_takes_hotwords() {
        let id = "qwen3-asr-1.7b-gguf";
        if !model_present(id) {
            eprintln!("skip: {id} 未下载");
            return;
        }
        let hotwords = vec!["SayIt".to_string(), "豆包".to_string()];
        let text = transcribe(id, "auto", "auto", "", &hotwords, &read_test_wav(), SR_U).expect("转写失败");
        eprintln!("[text] {id} (hotwords): {text}");
        assert!(!text.trim().is_empty(), "带热词后输出为空");
        assert!(!text.contains("豆包"), "测试音频里没有这个词: {text:?}");
        assert_eq!(CACHE.lock().unwrap().as_ref().map(|e| e.hotword_policy.limit), Some(50));
        unload();
    }

    #[test]
    fn qwen3_06b_gguf_is_clean_and_punctuated() {
        assert_qwen3_output("qwen3-asr-0.6b-gguf");
    }

    /// 1.7B 与 0.6B 同族同契约，只是更大更准更慢，行为断言完全一样。
    #[test]
    fn qwen3_17b_gguf_is_clean_and_punctuated() {
        assert_qwen3_output("qwen3-asr-1.7b-gguf");
    }

    /// 1.7B 的 Q4_K_M 档。量化更狠，但契约不变 —— 这条守的是"换量化档不该改变
    /// 输出形态"（比如更低的量化位宽让模型开始吐特殊标签或丢标点）。
    #[test]
    fn qwen3_17b_q4_gguf_is_clean_and_punctuated() {
        assert_qwen3_output("qwen3-asr-1.7b-q4-gguf");
    }

    /// Parakeet Unified EN：英文专用。标点、大小写、数字规范化都是模型固有行为
    /// （ITN/PNC 开关它都报 unsupported），所以这里断言的是"默认就该有"。
    ///
    /// 同时钉住 `language="en"` 这条路：parakeet 自报的语种码是裸 `en`，
    /// `resolve_language` 应当精确命中、原样传过去。
    #[test]
    fn parakeet_en_gguf_is_punctuated_and_capitalized() {
        let id = "parakeet-unified-en-0.6b-gguf";
        if !model_present(id) {
            eprintln!("skip: {id} 未下载");
            return;
        }
        let text = run_with(id, 1, read_test_en_wav(), "en");
        eprintln!("[text] {id}: {text}");
        assert!(!text.trim().is_empty(), "{id} 输出为空");
        assert!(!text.contains("<|") && !text.contains('<'), "残留特殊标签: {text:?}");
        assert!(
            text.contains('.') || text.contains(','),
            "{id} 英文输出没有标点: {text:?}"
        );
        assert!(
            text.chars().any(|c| c.is_ascii_uppercase()),
            "{id} 输出没有大写字母，capitalization 失效？: {text:?}"
        );
        unload();
    }

    /// Nemotron 3.5：本目录里第一个只认**带地区 locale** 的模型。
    ///
    /// 这条测试的重点不是转写质量，而是 `language="en"` 不会炸 —— 界面上的
    /// `localAsr.language` 只有 auto/zh/en/ja/ko，不经 `resolve_language` 映射成
    /// `en-US` 就会得到 `unsupported language (status 10)`，用户选「英语」后
    /// 每次口述都失败。断言"有输出"就足以证明映射生效了。
    #[test]
    fn nemotron_gguf_accepts_a_bare_language_code() {
        let id = "nemotron-asr-streaming-0.6b-gguf";
        if !model_present(id) {
            eprintln!("skip: {id} 未下载");
            return;
        }
        let text = run_with(id, 1, read_test_en_wav(), "en");
        eprintln!("[text] {id} (language=en): {text}");
        assert!(
            !text.trim().is_empty(),
            "{id} 在 language=en 下输出为空 —— locale 映射可能失效了"
        );
        // auto 检测模式会在原始 token 流里插 <en-US> 这类标签，库默认会清掉。
        // 漏到最终文本里就会被当成用户说的话插进目标程序。
        assert!(!text.contains('<') && !text.contains('>'), "残留语种标签: {text:?}");
        unload();
    }

    /// 多语种模型选到它不支持的语种时不该报错。nemotron 支持 zh-CN，
    /// 所以这里顺便验证中文也能走通（它是目录里唯一同时覆盖中英的新模型）。
    #[test]
    fn nemotron_gguf_handles_chinese_via_locale_mapping() {
        let id = "nemotron-asr-streaming-0.6b-gguf";
        if !model_present(id) {
            eprintln!("skip: {id} 未下载");
            return;
        }
        let text = run_with(id, 3, read_test_wav(), "zh");
        eprintln!("[text] {id} (language=zh): {text}");
        assert!(!text.trim().is_empty(), "{id} 在 language=zh 下输出为空");
        assert!(!text.contains('<') && !text.contains('>'), "残留语种标签: {text:?}");
        unload();
    }

    /// Fun-ASR Nano：和 SenseVoice 一样，标点挂在 ITN 开关上（探针里用
    /// `RunOptions::default()` 跑出来是**没有标点**的）。这条走生产路径，
    /// 断言 `run_options()` 的 itn 门控确实把标点开出来了。
    /// 它还是个 audio-LLM（带 chat template），所以顺带守住"别把模板前缀吐出来"。
    #[test]
    fn funasr_nano_gguf_is_clean_and_punctuated() {
        let id = "funasr-nano-2512-gguf";
        if !model_present(id) {
            eprintln!("skip: {id} 未下载");
            return;
        }
        let text = run(id, 3);
        eprintln!("[text] {id}: {text}");
        assert!(!text.trim().is_empty(), "输出为空");
        assert!(
            text.chars().any(|c| "，。！？、".contains(c)),
            "Fun-ASR Nano 输出没有标点，itn 门控失效了？: {text:?}"
        );
        assert!(
            !text.contains("<|") && !text.contains("<asr_text>") && !text.contains("im_start"),
            "输出残留模板/特殊标签: {text:?}"
        );
        unload();
    }

    /// Fun-ASR Nano 和 Parakeet 带热词走生产路径：引擎认它们能带热词，结果照常是那句话。
    /// Parakeet 的词表里混着中文词，被我们滤掉，不会让识别报错。
    #[test]
    fn funasr_and_parakeet_take_hotwords() {
        let hotwords = vec!["SayIt".to_string(), "豆包".to_string(), "Kiro".to_string()];
        for (id, wav, ascii_only) in [
            ("funasr-nano-2512-gguf", read_test_wav(), false),
            ("parakeet-unified-en-0.6b-gguf", read_test_en_wav(), true),
        ] {
            if !model_present(id) {
                eprintln!("skip: {id} 未下载");
                continue;
            }
            let text = transcribe(id, "auto", "auto", "", &hotwords, &wav, SR_U).expect("转写失败");
            eprintln!("[text] {id} (hotwords): {text}");
            assert!(!text.trim().is_empty(), "{id} 带热词后输出为空");
            assert!(!text.contains("豆包") && !text.contains("SayIt"), "测试音频里没有这些词: {text:?}");
            let policy = CACHE.lock().unwrap().as_ref().map(|e| e.hotword_policy);
            assert_eq!(policy, Some(super::super::catalog::HotwordPolicy { limit: 50, ascii_only }), "{id}");
            unload();
        }
    }

    /// 不支持 ITN 的模型族不该被请求 ITN —— 否则库每次转写都打一条
    /// "does not support itn control" 的 WARN，把日志刷脏。
    #[test]
    fn itn_is_only_requested_when_the_family_supports_it() {
        let supported = run_options("auto", &[], true, false);
        assert_eq!(supported.itn, Itn::On);
        assert_eq!(supported.pnc, Pnc::Default);

        let unsupported = run_options("auto", &[], false, false);
        assert_eq!(unsupported.itn, Itn::Default);
        assert_eq!(unsupported.pnc, Pnc::Default);
    }

    /// 裸码族（SenseVoice / Fun-ASR / Qwen3-ASR）的清单，用于下面几条断言。
    fn bare_codes() -> Vec<String> {
        ["zh", "yue", "en", "ja", "ko"]
            .iter()
            .map(|s| s.to_string())
            .collect()
    }

    /// nemotron-3.5 的真实清单（截取，保留顺序 —— `en` 要解析成 `en-US` 而不是
    /// `en-GB`，靠的就是顺序）。
    fn nemotron_locales() -> Vec<String> {
        ["en-US", "en-GB", "de-DE", "ja-JP", "ko-KR", "zh-CN"]
            .iter()
            .map(|s| s.to_string())
            .collect()
    }

    #[test]
    fn auto_language_means_autodetect() {
        let langs = bare_codes();
        assert!(run_options("auto", &langs, false, false).language.is_none());
        assert!(run_options("", &langs, false, false).language.is_none());
        assert_eq!(
            run_options("zh", &langs, false, false).language.as_deref(),
            Some("zh")
        );
    }

    /// 裸码族的行为必须和加 `resolve_language` 之前完全一样，否则这个改动就把
    /// 已发布的三个模型搞坏了。
    #[test]
    fn bare_language_codes_pass_through_unchanged() {
        let langs = bare_codes();
        for code in ["zh", "en", "ja", "ko", "yue"] {
            assert_eq!(
                resolve_language(code, &langs).as_deref(),
                Some(code),
                "{code} 在裸码族上不该被改写"
            );
        }
    }

    /// nemotron-3.5 只认带地区的 locale，`en` 必须被解析成 `en-US`。
    /// 不做这层映射的话，用户在设置里选「英语」会得到
    /// `unsupported language (status 10)`，整次转写失败。
    #[test]
    fn bare_code_maps_to_the_models_regional_locale() {
        let langs = nemotron_locales();
        assert_eq!(resolve_language("en", &langs).as_deref(), Some("en-US"));
        assert_eq!(resolve_language("zh", &langs).as_deref(), Some("zh-CN"));
        assert_eq!(resolve_language("ja", &langs).as_deref(), Some("ja-JP"));
        assert_eq!(resolve_language("ko", &langs).as_deref(), Some("ko-KR"));
        // 大小写不该影响匹配
        assert_eq!(resolve_language("EN", &langs).as_deref(), Some("en-US"));
    }

    /// 模型没广告的语种回落到自动检测，而不是把原串硬塞过去让它报错。
    /// 例：给只有 `["en"]` 的 parakeet-unified-en 选中文。
    #[test]
    fn unsupported_language_falls_back_to_autodetect() {
        let english_only = vec!["en".to_string()];
        assert_eq!(resolve_language("en", &english_only).as_deref(), Some("en"));
        assert!(resolve_language("zh", &english_only).is_none());
        assert!(resolve_language("ko", &english_only).is_none());
    }

    /// 语种无关的模型（清单为空）没有可比对象，保持原样透传。
    #[test]
    fn empty_language_list_passes_the_request_through() {
        assert_eq!(resolve_language("zh", &[]).as_deref(), Some("zh"));
        assert!(resolve_language("auto", &[]).is_none());
    }

    // ── 后端注册必须保持懒加载（源码约束）──
    //
    // 为什么用源码扫描而不是行为测试：`init_backends` 是进程级 `Once`，同一个测试
    // 进程里别的测试可能已经注册过，所以运行时没法观测"启动路径有没有注册"。
    // 而这条约束一旦破了，症状是"云 API 用户又开始白占显存"——用户能看见，
    // 测试却全绿。仿照 main.rs 里 `configured_windows_do_not_override_webview2_browser_args`
    // 的同一套做法。

    /// 去掉行注释，避免注释里出现的函数名被当成真实调用。
    fn strip_line_comments(source: &str) -> String {
        source
            .lines()
            .filter(|line| !line.trim_start().starts_with("//"))
            .collect::<Vec<_>>()
            .join("\n")
    }

    /// 启动路径绝不能注册计算后端。加回去等于让云 API / 服务器模式的用户重新白付
    /// 一个 Vulkan 上下文（约 36 MB 共享显存 + 80~520 ms 启动阻塞），而他们一个
    /// 模型都不会加载。详见 `init_backends` 的文档注释。
    #[test]
    fn startup_path_does_not_register_compute_backends() {
        let main_rs = strip_line_comments(include_str!("../main.rs"));
        assert!(
            !main_rs.contains("init_backends"),
            "main.rs 又在启动路径上注册计算后端了。这会 dlopen ggml-vulkan.dll 并建出\n\
             Vulkan 上下文，云 API / 服务器模式的用户白付显存与启动时间。\n\
             注册应当只发生在引擎进程的懒路径（ensure_loaded / engine_devices）。"
        );
    }

    /// 反向约束：懒路径必须真的自己注册。少了这一步，本地模式会在
    /// `Model::load_with` 直接报 TRANSCRIBE_ERR_BACKEND，诊断页的设备列表会空白。
    #[test]
    fn lazy_entry_points_register_compute_backends() {
        let source = strip_line_comments(include_str!("gguf_asr.rs"));
        for (entry, signature) in [
            (
                "ensure_loaded",
                "fn ensure_loaded(model_id: &str, accelerator: &str, gpu_device: &str)",
            ),
            ("engine_devices", "pub(crate) fn engine_devices()"),
        ] {
            let body_start = source
                .find(signature)
                .unwrap_or_else(|| panic!("{entry} 的签名变了，请同步更新这条测试"));
            // 只看函数开头这一小段：注册是前置动作，必须在任何实际工作之前发生。
            let head = &source[body_start..(body_start + 700).min(source.len())];
            assert!(
                head.contains("init_backends()"),
                "{entry} 没有先调用 init_backends()。启动路径上已经不注册了，\n\
                 这里少一步就会让本地模式报 TRANSCRIBE_ERR_BACKEND / 设备列表空白。"
            );
        }
    }

    /// 一台"集显 + 独显 + CPU"机器的设备清单，顺序照 ggml 的 registry
    /// （GPU 在前、CPU 最后，与本机实测 `[vulkan:Vulkan0, cpu:CPU]` 一致）。
    fn fake_devices() -> Vec<GgufDevice> {
        vec![
            GgufDevice {
                kind: "vulkan".into(),
                name: "Integrated Graphics".into(),
                memory_mb: 2048,
                id: "PCI:0000:00:02.0".into(),
                index: 0,
                is_gpu: true,
                integrated: true,
            },
            GgufDevice {
                kind: "vulkan".into(),
                name: "Discrete GPU".into(),
                memory_mb: 8192,
                id: "PCI:0000:01:00.0".into(),
                index: 1,
                is_gpu: true,
                integrated: false,
            },
            GgufDevice {
                kind: "cpu".into(),
                name: "CPU".into(),
                memory_mb: 32768,
                id: "cpu:CPU".into(),
                index: 2,
                is_gpu: false,
                integrated: false,
            },
        ]
    }

    /// 只有集显才实测；有独显、或者根本没有 GPU 时不测（独显照旧直接用，没 GPU 本来就是 CPU）。
    #[test]
    fn speed_test_only_runs_when_every_gpu_is_integrated() {
        let all = fake_devices();
        assert!(only_integrated_gpu(&all).is_none(), "有独显就不该测");

        let igpu_only: Vec<GgufDevice> = all.iter().filter(|d| d.integrated || !d.is_gpu).cloned().collect();
        assert_eq!(only_integrated_gpu(&igpu_only).map(|d| d.id.as_str()), Some("PCI:0000:00:02.0"));

        let cpu_only: Vec<GgufDevice> = all.iter().filter(|d| !d.is_gpu).cloned().collect();
        assert!(only_integrated_gpu(&cpu_only).is_none());
    }

    #[test]
    fn faster_side_wins_and_failures_fall_back() {
        assert!(igpu_wins(Some(900), Some(600)));
        assert!(!igpu_wins(Some(600), Some(900)), "集显更慢就用 CPU（用户 2026-12 反馈 Arc 140T）");
        assert!(igpu_wins(Some(700), Some(700)), "打平用集显，省 CPU");
        assert!(!igpu_wins(Some(700), None), "集显没跑通就用 CPU");
        assert!(igpu_wins(None, Some(700)));
    }

    /// 选第二张卡是这个功能的主用例（反馈里的原话：显卡 0 已经被别的模型占满，
    /// 想让 SayIt 用显卡 1）。必须解析成那张卡的 registry 索引。
    #[test]
    fn selecting_a_secondary_gpu_yields_its_registry_index() {
        assert_eq!(
            pick_gpu_device_index(&fake_devices(), "PCI:0000:01:00.0", "auto"),
            Some(1)
        );
        // 显式请求 GPU 后端时同样成立
        assert_eq!(
            pick_gpu_device_index(&fake_devices(), "PCI:0000:01:00.0", "gpu"),
            Some(1)
        );
        // 排在索引 0 的集显也能指定（0.1.x 的库把 0 当「自动」，指定不了）
        assert_eq!(
            pick_gpu_device_index(&fake_devices(), "PCI:0000:00:02.0", "auto"),
            Some(0)
        );
    }

    /// 四条回落，每一条都必须落到自动：指定了设备库就只用它，用不了整次加载失败，
    /// 不会悄悄换一张。用户换了张显卡就打不开本地识别是不可接受的。
    #[test]
    fn invalid_or_unavailable_selections_fall_back_to_automatic() {
        let devs = fake_devices();
        // 没设置 / 显式自动
        assert_eq!(pick_gpu_device_index(&devs, "", "auto"), None);
        assert_eq!(pick_gpu_device_index(&devs, "auto", "auto"), None);
        // 设置里记着一张已经不在机器上的卡（换卡、拔了 eGPU、驱动没起来）
        assert_eq!(pick_gpu_device_index(&devs, "PCI:0000:09:00.0", "auto"), None);
        // 指向了 CPU
        assert_eq!(pick_gpu_device_index(&devs, "cpu:CPU", "auto"), None);
        // 后端选了 CPU 时不能再指定显卡
        assert_eq!(pick_gpu_device_index(&devs, "PCI:0000:01:00.0", "cpu"), None);
    }

    fn words(list: &[&str]) -> Vec<String> {
        list.iter().map(|w| w.to_string()).collect()
    }

    fn policy(limit: usize, ascii_only: bool) -> super::super::catalog::HotwordPolicy {
        super::super::catalog::HotwordPolicy { limit, ascii_only }
    }

    #[test]
    fn hotwords_are_cleaned_and_capped_in_order() {
        let long = "长".repeat(MAX_HOTWORD_CHARS + 1);
        let input = words(&[" SayIt ", "", "豆包", "SayIt", "<|endoftext|>", "a\0b", &long, "Kiro"]);
        assert_eq!(vocabulary_terms(&input, policy(50, false)), words(&["SayIt", "豆包", "Kiro"]));
        // 超出上限时留前面的，后面的记进 overflow，页面据此说明哪些带不上
        let plan = plan_vocabulary(&input, policy(2, false));
        assert_eq!(plan.sent, words(&["SayIt", "豆包"]));
        assert_eq!(plan.overflow, words(&["Kiro"]));
        assert!(vocabulary_terms(&input, policy(0, false)).is_empty());
    }

    /// Parakeet 只认英文：中文词不送、不占名额，否则名额被写不出来的词占掉。
    #[test]
    fn ascii_only_models_skip_chinese_hotwords_without_spending_the_cap() {
        let input = words(&["豆包", "SayIt", "千问", "Kiro", "Café"]);
        let plan = plan_vocabulary(&input, policy(2, true));
        assert_eq!(plan.sent, words(&["SayIt", "Kiro"]));
        assert_eq!(plan.unsupported, words(&["豆包", "千问", "Café"]));
        assert!(plan.overflow.is_empty());
    }

    /// 回显的三种实测样子：整张表、从中间开始、到一半被截断。
    #[test]
    fn reading_the_hotword_list_back_is_an_echo() {
        let list = words(&["ChatGPT", "Claude", "豆包", "Gemini", "Claude Code", "SayIt", "Codex"]);
        assert!(is_vocabulary_echo("ChatGPT Claude 豆包 Gemini Claude Code SayIt Codex", &list));
        assert!(is_vocabulary_echo("豆包 Gemini Claude Code SayIt Codex", &list));
        assert!(is_vocabulary_echo("嗯，豆包、Gemini、Claude Code、Say", &list));
    }

    #[test]
    fn sentences_that_use_hotwords_are_speech() {
        let list = words(&["ChatGPT", "Claude", "豆包", "Gemini", "Claude Code", "SayIt", "Codex"]);
        assert!(!is_vocabulary_echo("帮我用 Claude Code 看一下 SayIt 和豆包的区别", &list));
        // 只说了两个热词
        assert!(!is_vocabulary_echo("Claude Code, Codex", &list));
        assert!(!is_vocabulary_echo("", &list));
        assert!(!is_vocabulary_echo("今天天气不错", &list));
    }

    /// 显卡被重置后库返回的两种错误（2026-10-19 sayit.log 原样）都要被认成后端错误，
    /// 否则不会回落到 CPU；模型没下载、语种不支持这类错误不能触发回落。
    #[test]
    fn device_lost_errors_trigger_cpu_fallback_and_others_do_not() {
        assert!(is_backend_error("Inference failed: backend error: run: backend error (status 8)"));
        assert!(is_backend_error(
            "Failed to load model (sensevoice-small-gguf): backend error: load C:\\x\\SenseVoiceSmall-Q8_0.gguf: backend error (status 8)"
        ));
        assert!(!is_backend_error("No .gguf file found in model directory"));
        assert!(!is_backend_error("Inference failed: unsupported language (status 10)"));
    }

    /// 内嵌的预热音频必须能解析出足够的样本。这条防的是 include_bytes! 的路径
    /// 写错或资源文件被换掉 —— 那样预热会静默变成空操作，第一次口述又会慢回去。
    #[test]
    fn warmup_wav_yields_usable_pcm() {
        let n = WARMUP_WAV
            .get(44..)
            .unwrap_or(&[])
            .chunks_exact(2)
            .take(WARMUP_SEC * 16000)
            .count();
        assert!(
            n >= 16000,
            "预热音频只解析出 {n} 个样本（不足 1 秒），include_bytes! 路径或资源文件有问题"
        );
    }

    /// 加载完成后引擎必须已经预热过：紧接着的第一次转写不该再有 pipeline 编译
    /// 那种量级的额外开销。用"第一次 ≈ 第二次"来验证，比断言绝对耗时稳。
    #[test]
    fn first_transcribe_after_load_is_not_slower_than_the_second() {
        let id = "sensevoice-small-gguf";
        if !model_present(id) {
            eprintln!("skip: {id} 未下载");
            return;
        }
        unload();
        let base = read_test_wav();

        // 这一次含加载 + 预热
        let t_load = std::time::Instant::now();
        let _ = transcribe(id, "auto", "auto", "", &[], &base, SR_U).expect("转写失败");
        let load_and_first = t_load.elapsed().as_secs_f64();

        let t1 = std::time::Instant::now();
        let _ = transcribe(id, "auto", "auto", "", &[], &base, SR_U).expect("转写失败");
        let first = t1.elapsed().as_secs_f64();

        let t2 = std::time::Instant::now();
        let _ = transcribe(id, "auto", "auto", "", &[], &base, SR_U).expect("转写失败");
        let second = t2.elapsed().as_secs_f64();

        eprintln!(
            "[perf] {id}: load+warmup+run={load_and_first:.3}s then {first:.3}s / {second:.3}s"
        );
        // 预热到位时两次稳定态解码应该接近；给 3 倍余量吸收调度噪声
        assert!(
            first < second * 3.0 + 0.3,
            "加载后的第一次解码 {first:.3}s 远慢于第二次 {second:.3}s，预热没生效？"
        );
        unload();
    }

    /// 走生产路径（accelerator="auto"）跑一遍，打印实际绑定的后端和 RTF。
    ///
    /// 不断言"必须是 vulkan" —— 没 GPU 的机器也得能过。断言的是一个宽松的 RTF
    /// 上限：正常情况下最慢的 1.7B 纯 CPU 也在 0.4 左右，超过 2.0 说明有东西
    /// 严重不对（回落到了病态路径、或者 n_threads 没生效之类）。
    #[test]
    fn report_backend_and_rtf() {
        let ids = ALL_MODELS;
        let base = read_test_wav();
        let repeats = 3;
        let audio_sec = (base.len() * repeats) as f64 / SR_U as f64;

        for id in ids {
            if !model_present(id) {
                eprintln!("skip: {id} 未下载");
                continue;
            }
            // 预热一次（首次含图构建/显存分配），再计时
            let _ = run(id, repeats);
            let t0 = std::time::Instant::now();
            let text = run(id, repeats);
            let secs = t0.elapsed().as_secs_f64();
            let rtf = secs / audio_sec;
            eprintln!(
                "[perf] {id}: backend={} {:.3}s rtf={:.3} audio={:.2}s text_len={}",
                current_backend().unwrap_or_else(|| "?".into()),
                secs,
                rtf,
                audio_sec,
                text.chars().count()
            );
            assert!(
                rtf < 2.0,
                "{id} 的 RTF {rtf:.3} 异常高（backend={:?}）",
                current_backend()
            );
            unload();
        }
    }

    /// `accelerator="cpu"` 必须真的绑到 CPU 上。
    ///
    /// 这是用户遇到 GPU 驱动问题时的逃生口：机器上有可用 Vulkan 设备、但设置里
    /// 选了 CPU，就不能悄悄还跑在 GPU 上。没 GPU 的机器上这条自然也成立。
    #[test]
    fn forcing_cpu_binds_cpu_even_when_a_gpu_exists() {
        let id = "sensevoice-small-gguf";
        if !model_present(id) {
            eprintln!("skip: {id} 未下载");
            return;
        }
        init_backends();
        let has_gpu = transcribe_cpp::devices().iter().any(|d| d.kind != "cpu");
        eprintln!("[info] GPU 设备存在: {has_gpu}");

        let base = read_test_wav();
        let text = transcribe(id, "auto", "cpu", "", &[], &base, SR_U).expect("转写失败");
        assert!(!text.trim().is_empty(), "强制 CPU 后输出为空");
        let backend = current_backend().unwrap_or_default();
        assert!(
            backend.to_lowercase().contains("cpu"),
            "设置要求 CPU，实际绑定到了 {backend:?}"
        );
        unload();
    }

    // ── 调优探针（默认 #[ignore]，手动跑）──
    //
    // 这两条不是回归测试，是"把库暴露的旋钮实测一遍"的实验台，结论记在
    // dev-docs/local-asr-ggml-migration.md。留在仓库里是因为下次换模型/换
    // transcribe.cpp 版本时还要再跑一遍，重写比留着贵。
    //
    //   cargo test --release footprint_report -- --ignored --nocapture --test-threads=1
    //   cargo test --release decode_knobs_report -- --ignored --nocapture --test-threads=1

    const ALL_MODELS: [&str; 5] = [
        "sensevoice-small-gguf",
        "funasr-nano-2512-gguf",
        "qwen3-asr-0.6b-gguf",
        "qwen3-asr-1.7b-q4-gguf",
        "qwen3-asr-1.7b-gguf",
    ];

    /// 每个模型加载后的真实内存占用。权重体积 ≠ 内存占用，catalog 里写给用户看的
    /// "内存占用 X" 应该照这里的实测值写。
    #[test]
    #[ignore]
    fn footprint_report() {
        init_backends();
        let base = read_test_wav();
        for id in ALL_MODELS {
            if !model_present(id) {
                eprintln!("skip: {id} 未下载");
                continue;
            }
            unload();
            std::thread::sleep(std::time::Duration::from_secs(2)); // 等工作集回落
            let before = process_memory_mb();
            transcribe(id, "auto", "auto", "", &[], &base, SR_U).expect("转写失败");
            let after = process_memory_mb();
            let limits = CACHE
                .lock()
                .unwrap()
                .as_ref()
                .and_then(|e| e.session.limits().ok());
            eprintln!(
                "[mem] {id}: {before} MB -> {after} MB (delta {} MB) limits={:?}",
                after.saturating_sub(before),
                limits
            );
        }
        unload();
    }

    /// 候选新模型族的落地探针：能力、输出形态、语言参数、速度。
    ///
    /// 加一个**新架构**（不只是新量化档）之前必须先过这一关 —— 尤其 audio-LLM
    /// 类的族带 chat template，很可能把模板前缀吐进文本里（上一代 ONNX 的
    /// funasr-nano 就需要额外清洗）。权重放到
    /// `%LOCALAPPDATA%\com.sayit.app\models\<dir>\` 下即可，不必先进 catalog。
    #[test]
    #[ignore]
    fn new_family_probe() {
        init_backends();
        let base = read_test_wav();
        let mut pcm = Vec::new();
        for _ in 0..3 {
            pcm.extend_from_slice(&base);
        }
        let audio_sec = pcm.len() as f64 / SR_U as f64;

        for dir in ["funasr-nano-2512-gguf"] {
            let path = match find_gguf(&model_dir(dir)) {
                Ok(p) => p,
                Err(e) => {
                    eprintln!("skip: {dir} ({e})");
                    continue;
                }
            };
            let t_load = std::time::Instant::now();
            let model = Model::load_with(&path, &model_options(Backend::Auto, None)).expect("加载失败");
            let load_ms = t_load.elapsed().as_millis();
            let caps = model.capabilities().expect("读能力失败");
            eprintln!(
                "[probe] {dir}: arch={} variant={} backend={} load={load_ms}ms itn={} pnc={} \
                 lang_detect={} n_langs={} max_ts={:?} max_audio={:.1}min",
                model.arch(),
                model.variant(),
                model.backend(),
                model.supports(Feature::Itn),
                model.supports(Feature::Pnc),
                caps.supports_language_detect,
                caps.languages.len(),
                caps.max_timestamp_kind,
                caps.max_audio_ms as f64 / 60_000.0,
            );

            let mut s = model.session().expect("session 失败");
            // lang_detect=false 的族传 None（自动）会怎样？和显式 "zh" 对照。
            for lang in [None, Some("zh")] {
                let opts = RunOptions {
                    language: lang.map(str::to_string),
                    ..Default::default()
                };
                let _ = s.run(&pcm, &opts); // 预热
                let mem = process_memory_mb();
                let t = std::time::Instant::now();
                match s.run(&pcm, &opts) {
                    Ok(tr) => eprintln!(
                        "[probe] {dir} lang={lang:?}: rtf={:.3} mem={mem}MB detected={:?} text={}",
                        t.elapsed().as_secs_f64() / audio_sec,
                        tr.language,
                        tr.text.trim()
                    ),
                    Err(e) => eprintln!("[probe] {dir} lang={lang:?}: 失败 {e}"),
                }
            }
        }
    }

    /// 语言自动检测的稳定性探针：qwen3 在**短音频 + auto** 下会不会误判语种
    /// （用户报告：识别测试里 1.7B 把 3 秒普通话测试音频判成了粤语）。
    /// 三组对照：冷启动直跑 / 预热后跑（复刻生产路径）/ 显式 zh。
    #[test]
    #[ignore]
    fn language_detect_report() {
        init_backends();
        // 单遍、不重复 —— 和识别测试 run_asr_benchmark 用的时长一致
        let base = read_test_wav();
        eprintln!("[lang] clip = {:.2}s", base.len() as f64 / SR_U as f64);
        for id in ["qwen3-asr-0.6b-gguf", "qwen3-asr-1.7b-q4-gguf", "qwen3-asr-1.7b-gguf"] {
            if !model_present(id) {
                eprintln!("skip: {id} 未下载");
                continue;
            }
            let path = find_gguf(&model_dir(id)).unwrap();
            let model = Model::load_with(&path, &model_options(Backend::Auto, None)).expect("加载失败");
            let mut s = model.session().expect("session 失败");
            for i in 0..3 {
                let tr = s.run(&base, &RunOptions::default()).expect("推理失败");
                eprintln!(
                    "[lang] {id} auto#{i}: detected={:?} text={}",
                    tr.language,
                    tr.text.trim()
                );
            }
            // 复刻生产路径：先用前 2 秒预热，再跑整段
            let warm: Vec<f32> = base.iter().copied().take(2 * SR_U).collect();
            let _ = s.run(&warm, &RunOptions::default());
            let tr = s.run(&base, &RunOptions::default()).expect("推理失败");
            eprintln!(
                "[lang] {id} after-warmup: detected={:?} text={}",
                tr.language,
                tr.text.trim()
            );
            let tr = s
                .run(
                    &base,
                    &RunOptions {
                        language: Some("zh".into()),
                        ..Default::default()
                    },
                )
                .expect("推理失败");
            eprintln!(
                "[lang] {id} lang=zh: detected={:?} text={}",
                tr.language,
                tr.text.trim()
            );
        }
    }

    /// 解码旋钮扫描：投机解码的 draft 长度、解码上下文上限、时间戳粒度。
    /// 只扫最慢的两个自回归模型 —— 它们才有可观的解码开销可省。
    #[test]
    #[ignore]
    fn decode_knobs_report() {
        init_backends();
        let base = read_test_wav();
        let mut pcm = Vec::new();
        for _ in 0..3 {
            pcm.extend_from_slice(&base);
        }
        let audio_sec = pcm.len() as f64 / SR_U as f64;

        for id in ["qwen3-asr-0.6b-gguf", "qwen3-asr-1.7b-gguf"] {
            if !model_present(id) {
                eprintln!("skip: {id} 未下载");
                continue;
            }
            let path = find_gguf(&model_dir(id)).unwrap();
            let model = Model::load_with(&path, &model_options(Backend::Auto, None)).expect("加载失败");
            let caps = model.capabilities().expect("读能力失败");
            eprintln!(
                "[caps] {id}: backend={} spec_decode={} streaming={} max_ts={:?} max_audio_ms={}",
                model.backend(),
                caps.supports_spec_decode,
                caps.supports_streaming,
                caps.max_timestamp_kind,
                caps.max_audio_ms
            );

            // (1) n_ctx：0 = 模型上限。关心三件事：max_kv_bytes、实际内存、以及
            // **能吃多长音频**（n_ctx 同时决定 effective_max_audio_ms，砍太小会让
            // 长口述被迫分段）。顺序故意来回走，用来排除"先跑的那个偏慢"这种
            // 升频/缓存导致的假象。
            for n_ctx in [0, 8192, 2048, 8192, 0] {
                let mut s = model
                    .session_with(&SessionOptions {
                        n_ctx,
                        ..Default::default()
                    })
                    .expect("session 失败");
                let limits = s.limits().unwrap();
                let opts = RunOptions::default();
                let _ = s.run(&pcm, &opts); // 预热
                let mem = process_memory_mb();
                let t = std::time::Instant::now();
                let _ = s.run(&pcm, &opts).expect("推理失败");
                eprintln!(
                    "[n_ctx] {id} n_ctx={n_ctx}: eff={} max_audio={:.1}min max_kv={:.0}MB mem={mem}MB rtf={:.3}",
                    limits.effective_n_ctx,
                    limits.effective_max_audio_ms as f64 / 60_000.0,
                    limits.max_kv_bytes as f64 / (1024.0 * 1024.0),
                    t.elapsed().as_secs_f64() / audio_sec
                );
            }

            // (2) spec_k_drafts：-1 = 族默认，0 = 关，正数 = 每步猜几个 token。
            let mut s = model.session().expect("session 失败");
            for k in [-1, 0, 2, 4, 8] {
                let opts = RunOptions {
                    spec_k_drafts: k,
                    ..Default::default()
                };
                let _ = s.run(&pcm, &opts); // 预热该配置
                let t = std::time::Instant::now();
                let out = s.run(&pcm, &opts);
                match out {
                    Ok(tr) => eprintln!(
                        "[spec] {id} k={k}: rtf={:.3} text_len={}",
                        t.elapsed().as_secs_f64() / audio_sec,
                        tr.text.chars().count()
                    ),
                    Err(e) => eprintln!("[spec] {id} k={k}: 失败 {e}"),
                }
            }

            // (3) 时间戳粒度：我们从不用时间戳，Auto 会让库产出"模型支持的最细"。
            for ts in [TimestampKind::Auto, TimestampKind::None] {
                let opts = RunOptions {
                    timestamps: ts,
                    ..Default::default()
                };
                let _ = s.run(&pcm, &opts);
                let t = std::time::Instant::now();
                let _ = s.run(&pcm, &opts).expect("推理失败");
                eprintln!(
                    "[ts] {id} {:?}: rtf={:.3}",
                    ts,
                    t.elapsed().as_secs_f64() / audio_sec
                );
            }
        }
    }

    /// 超过模型音频上限时要能自动分段，而不是报错或截断。
    /// SenseVoice 的上限只有 30 s，拿它做这条最省时间。
    #[test]
    fn audio_over_model_limit_is_chunked() {
        let id = "sensevoice-small-gguf";
        if !model_present(id) {
            eprintln!("skip: {id} 未下载");
            return;
        }
        // test_zh.wav 约 3.05 s，重复 12 遍 ≈ 36.6 s > 30 s 上限
        let text = run(id, 12);
        assert!(!text.trim().is_empty(), "长音频输出为空");
        // 12 段内容相同，至少应该比单段长得多，说明后面的段没被丢掉
        let single = run(id, 1);
        assert!(
            text.chars().count() > single.chars().count() * 3,
            "长音频疑似被截断: len={} single={}",
            text.chars().count(),
            single.chars().count()
        );
        unload();
    }

    /// CPU 线程数实测：同一进程里按不同 n_threads 建 session，各跑 7 次取中位数。
    /// 用来核对 `cpu_threads()` 的取法在这台机器上是不是真的更快。
    /// `SAYIT_TEST_MODELS_DIR=<目录> cargo test --release --bins bench_cpu_threads -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn bench_cpu_threads() {
        if let Ok(dir) = std::env::var("SAYIT_TEST_MODELS_DIR") {
            crate::models::downloader::set_custom_models_dir(Some(dir.into()));
        }
        let id = std::env::var("SAYIT_TEST_MODEL").unwrap_or_else(|_| "sensevoice-small-gguf".into());
        if !model_present(&id) {
            eprintln!("skip: {id} 未下载");
            return;
        }
        init_backends();
        let base = read_test_wav();
        let pcm: Vec<f32> = std::iter::repeat(base).take(3).flatten().collect();
        let audio_sec = pcm.len() as f64 / SR_U as f64;
        let model = Model::load_with(
            &find_gguf(&model_dir(&id)).unwrap(),
            &model_options(Backend::Cpu, None),
        )
        .expect("加载失败");
        let chosen = cpu_threads();
        let mut counts = vec![0, chosen, 2, 4, 6, 8];
        counts.dedup();
        for n in counts {
            let mut s = model
                .session_with(&SessionOptions { n_threads: n, ..Default::default() })
                .expect("session 失败");
            let opts = RunOptions { itn: Itn::On, ..Default::default() };
            let _ = s.run(&pcm, &opts);
            let mut ms: Vec<u128> = (0..7)
                .map(|_| {
                    let t = Instant::now();
                    s.run(&pcm, &opts).expect("推理失败");
                    t.elapsed().as_millis()
                })
                .collect();
            ms.sort();
            eprintln!(
                "[threads] {id} n_threads={n}{} median={}ms rtf={:.3} min={} max={}",
                if n == chosen { " (chosen)" } else { "" },
                ms[3],
                ms[3] as f64 / 1000.0 / audio_sec,
                ms[0],
                ms[6]
            );
        }
    }

    #[test]
    fn top_efficiency_class_counts_performance_cores() {
        // 混合架构：6 个性能核（等级 1）+ 8 个能效核（等级 0）
        let hybrid: Vec<u8> = [1u8; 6].into_iter().chain([0u8; 8]).collect();
        assert_eq!(count_top_class(&hybrid), Some(6));
        // 非混合：所有核同一档
        assert_eq!(count_top_class(&[0u8; 8]), Some(8));
        assert_eq!(count_top_class(&[]), None);
    }
}
