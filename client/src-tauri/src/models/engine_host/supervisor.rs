//! 父进程这头的调度：同一时刻最多一个装着模型的引擎进程；出错时换一档重来。
//!
//! 降级阶梯（见 [`Level`]）：显卡正常档 → 显卡兼容档 → CPU。
//! - 加载阶段进程死掉或卡死：换下一档，并记到盘上，下次启动直接用那一档（见 `health`）。
//! - 识别途中进程死掉或卡死：换下一档重识别同一段音频，只记在内存里。
//! - 识别途中后端报错（多半是 Windows 重置了显卡）：先同一档换个新进程再试一次。
//! - 普通错误（模型没下载、语种不支持……）原样返回，不换档。

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use transcribe_cpp::CancelToken;

use super::health::{Entry, Health};
use super::process::ProcessSpawner;
use super::protocol::{LoadedInfo, Request, Response};
use super::worker;
use crate::models::gguf_asr::{self, GgufDevice, GpuFallback};

/// 引擎进程跑在哪一档。顺序就是降级顺序。
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Level {
    /// 显卡，库的默认设置。
    Gpu,
    /// 显卡，关掉可选的加速特性和第三方 Vulkan 层（叠加层、录屏之类），最常见的崩溃来源。
    GpuCompat,
    /// 只用 CPU，不让任何显卡驱动进这个进程。
    Cpu,
}

impl Level {
    pub fn name(self) -> &'static str {
        match self {
            Level::Gpu => "gpu",
            Level::GpuCompat => "gpu_compat",
            Level::Cpu => "cpu",
        }
    }

    /// 出错后换哪一档。兼容档的开关都是 Vulkan 的，别的平台没有这一档。
    pub fn next(self) -> Option<Level> {
        match self {
            Level::Gpu if cfg!(windows) => Some(Level::GpuCompat),
            Level::Gpu | Level::GpuCompat => Some(Level::Cpu),
            Level::Cpu => None,
        }
    }

    /// 起进程时加的环境变量。ggml 和 Vulkan 加载器在初始化时读它们。
    pub fn env(self) -> &'static [(&'static str, &'static str)] {
        match self {
            Level::Gpu => &[],
            Level::GpuCompat => &[
                ("GGML_VK_DISABLE_COOPMAT", "1"),
                ("GGML_VK_DISABLE_COOPMAT2", "1"),
                ("GGML_VK_DISABLE_INTEGER_DOT_PRODUCT", "1"),
                ("GGML_VK_DISABLE_BFLOAT16", "1"),
                ("GGML_VK_DISABLE_F16", "1"),
                ("GGML_VK_DISABLE_ASYNC", "1"),
                ("GGML_VK_DISABLE_FUSION", "1"),
                ("GGML_VK_DISABLE_GRAPH_OPTIMIZE", "1"),
                ("VK_LOADER_LAYERS_DISABLE", "~implicit~"),
            ],
            Level::Cpu => &[
                ("VK_LOADER_DRIVERS_DISABLE", "*"),
                ("VK_LOADER_LAYERS_DISABLE", "~all~"),
            ],
        }
    }

    /// 尝试修复时（刚因为故障换到这一档）额外加的，把加载器和库的细节记进日志。
    /// 只在那一次加：长期停在兼容档的机器不该每次启动都刷几百行。
    pub fn diagnostic_env() -> &'static [(&'static str, &'static str)] {
        &[
            ("VK_LOADER_DEBUG", "error,warn,layer,driver"),
            (worker::LOG_LEVEL_ENV, "debug"),
        ]
    }
}

/// 要装哪个模型、按什么设置装。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Spec {
    pub model_id: String,
    pub accelerator: String,
    pub gpu_device: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Failure {
    /// 进程起不来。
    Spawn(String),
    /// 库返回的普通错误，进程还好好的。
    Remote(String),
    /// 计算后端层面的错误，进程的后端不能再用。
    Backend(String),
    /// 进程崩了。带退出码和崩溃位置。
    Crashed(String),
    /// 超时没回，已经杀掉。
    Hung(Duration),
}

impl Failure {
    /// 进程没了或者不能再信。
    pub fn engine_lost(&self) -> bool {
        matches!(self, Failure::Backend(_) | Failure::Crashed(_) | Failure::Hung(_))
    }
}

impl std::fmt::Display for Failure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Failure::Spawn(e) | Failure::Remote(e) | Failure::Backend(e) => f.write_str(e),
            Failure::Crashed(detail) => write!(f, "the recognition engine crashed ({detail})"),
            Failure::Hung(t) => write!(f, "the recognition engine did not respond within {t:?}"),
        }
    }
}

pub(super) fn into_result(response: Response) -> Result<Response, Failure> {
    match response {
        Response::Error(e) => Err(Failure::Remote(e)),
        Response::BackendError(e) => Err(Failure::Backend(e)),
        other => Ok(other),
    }
}

/// 一个引擎进程（测试里是进程内的替身）。
pub trait Link: Send {
    fn call(
        &mut self,
        request: &Request,
        pcm: &[f32],
        timeout: Duration,
        cancel: Option<&CancelToken>,
    ) -> Result<Response, Failure>;

    fn pid(&self) -> Option<u32> {
        None
    }

    /// 进程在两次请求之间自己没了的话，返回它是怎么没的。
    fn exited(&mut self) -> Option<Exited> {
        None
    }
}

/// 空闲时退出的引擎进程。
#[derive(Debug, Clone)]
pub struct Exited {
    /// 崩溃（访问违例、abort 等），而不是被任务管理器之类结束掉的。
    pub crashed: bool,
    pub detail: String,
}

pub trait Spawner: Send + Sync {
    /// `diagnose`：这次是在尝试修复，多记日志。
    fn spawn(&self, level: Level, diagnose: bool) -> Result<Box<dyn Link>, Failure>;
}

/// 引擎直接跑在本进程里。测试用；子进程起不来时（被安全软件拦了）也退回到它，
/// 这时显卡崩溃会带走整个程序，和改造前一样。
#[derive(Default)]
struct InProcess {
    /// 只有装过模型的那个链接在丢弃时卸载：列设备用的临时链接不能把正在用的模型卸掉。
    loaded: bool,
}

impl Link for InProcess {
    fn call(
        &mut self,
        request: &Request,
        pcm: &[f32],
        _timeout: Duration,
        cancel: Option<&CancelToken>,
    ) -> Result<Response, Failure> {
        let result = into_result(worker::handle(request.clone(), pcm, cancel));
        if matches!(result, Ok(Response::Loaded(_))) {
            self.loaded = true;
        }
        result
    }
}

impl Drop for InProcess {
    fn drop(&mut self) {
        if self.loaded {
            gguf_asr::engine_unload();
        }
    }
}

struct InProcessSpawner;

impl Spawner for InProcessSpawner {
    fn spawn(&self, _level: Level, _diagnose: bool) -> Result<Box<dyn Link>, Failure> {
        Ok(Box::<InProcess>::default())
    }
}

/// 生产用当前可执行文件起子进程。测试里当前可执行文件是测试框架本身，
/// 默认进程内跑；设 `SAYIT_ASR_WORKER_EXE` 指向构建好的 sayit.exe 才起真进程。
fn default_spawner() -> Arc<dyn Spawner> {
    if cfg!(test) {
        match std::env::var_os("SAYIT_ASR_WORKER_EXE") {
            Some(exe) => Arc::new(ProcessSpawner::new(exe.into())),
            None => Arc::new(InProcessSpawner),
        }
    } else {
        match std::env::current_exe() {
            Ok(exe) => Arc::new(ProcessSpawner::new(exe)),
            Err(e) => {
                log::warn!("[asr-engine] cannot locate the executable ({}); running the engine inside SayIt", e);
                Arc::new(InProcessSpawner)
            }
        }
    }
}

const HELLO_TIMEOUT: Duration = Duration::from_secs(60);
/// 加载要给足：首次编译 shader、集显上的 CPU/GPU 对比测速都算在里面。
const LOAD_TIMEOUT: Duration = Duration::from_secs(180);

/// 识别超时。显卡上卡死可以换档恢复，所以早点认：一次最多喂 30 s 音频，实测最慢的组合
/// （1.7B + 集显）约 0.2 倍时长。CPU 上没有退路，慢机器不能被当成卡死。
fn run_timeout(on_gpu: bool, samples: usize) -> Duration {
    let audio = samples as f64 / 16000.0;
    let (floor, factor) = if on_gpu { (45.0, 2.0) } else { (300.0, 20.0) };
    Duration::from_secs_f64((audio * factor).max(floor))
}

struct Engine {
    link: Box<dyn Link>,
    spec: Spec,
    level: Level,
    info: LoadedInfo,
}

pub struct Supervisor {
    spawner: Arc<dyn Spawner>,
    /// 子进程起不来时改用它。
    fallback: Arc<dyn Spawner>,
    health: Health,
    engine: Option<Engine>,
    /// 识别途中故障降到的档，只在本次运行里有效。键同 `health`。
    session_floor: HashMap<String, Entry>,
    /// 显卡上已经出过一次后端错误、还没有成功识别过。
    backend_strike: bool,
    /// 刚换了档，下一次起进程多记日志。
    diagnose: bool,
    devices: Arc<Devices>,
}

/// 设备列表单独一把锁：设置页查它时不能排在正在进行的模型加载后面。
#[derive(Default)]
pub struct Devices {
    list: Mutex<Option<Vec<GgufDevice>>>,
    probing: Mutex<()>,
    /// 用户把计算后端设成了 CPU。设位期间设备探测不得起 GPU 档进程：
    /// 那种进程一应答 Hello 就 dlopen ggml-vulkan、建真实 Vulkan 上下文，
    /// 选 CPU 的用户付这笔钱收益为零（见 `probe_devices`）。
    cpu_only: AtomicBool,
}

static NEXT_RUN: AtomicU64 = AtomicU64::new(1);

impl Supervisor {
    pub fn new(spawner: Arc<dyn Spawner>, health: Health, devices: Arc<Devices>) -> Self {
        Self {
            spawner,
            fallback: Arc::new(InProcessSpawner),
            health,
            engine: None,
            session_floor: HashMap::new(),
            backend_strike: false,
            diagnose: false,
            devices,
        }
    }

    fn floor(&self, spec: &Spec) -> Option<Entry> {
        let key = self.health.key(spec);
        match (self.health.get(&key), self.session_floor.get(&key)) {
            (Some(saved), Some(session)) if session.level > saved.level => Some(session.clone()),
            (Some(saved), _) => Some(saved),
            (None, session) => session.cloned(),
        }
    }

    fn start_level(&self, spec: &Spec) -> Level {
        if spec.accelerator == "cpu" {
            return Level::Cpu;
        }
        self.floor(spec).map(|e| e.level).unwrap_or(Level::Gpu)
    }

    pub fn is_loaded(&self) -> bool {
        self.engine.is_some()
    }

    #[cfg(test)]
    pub fn engine_pid(&self) -> Option<u32> {
        self.engine.as_ref().and_then(|e| e.link.pid())
    }

    pub fn punct_retry(&self, model_id: &str) -> bool {
        self.engine
            .as_ref()
            .is_some_and(|e| e.spec.model_id == model_id && e.info.punct_retry)
    }

    pub fn unload(&mut self) {
        if let Some(engine) = self.engine.take() {
            log::info!("Unloading GGUF ASR model: {}", engine.spec.model_id);
        }
        gguf_asr::mark_unloaded();
    }

    /// 忘掉记下的显卡故障，下次加载重新从正常档试。
    pub fn retry_gpu(&mut self) {
        self.health.clear();
        self.session_floor.clear();
        self.backend_strike = false;
        if let Ok(mut list) = self.devices.list.lock() {
            *list = None;
        }
        gguf_asr::set_gpu_fallback(None);
        // 已经降了档的进程要换掉；用户主动选 CPU 的不算
        if self
            .engine
            .as_ref()
            .is_some_and(|e| e.level != Level::Gpu && e.spec.accelerator != "cpu")
        {
            self.unload();
        }
        log::info!("[gpu-guard] GPU retry requested; recorded failures cleared");
    }

    /// 引擎进程在空闲时没了就丢掉。自己崩的按故障降一档（只记在内存里）；
    /// 被别人结束的不算，原档重起。
    fn discard_dead_engine(&mut self) {
        let Some(engine) = self.engine.as_mut() else {
            return;
        };
        let Some(exited) = engine.link.exited() else {
            return;
        };
        let (spec, level, on_gpu) = (engine.spec.clone(), engine.level, engine.info.on_gpu());
        self.engine = None;
        gguf_asr::mark_unloaded();
        log::warn!("[asr-engine] the engine process exited while idle ({})", exited.detail);
        if exited.crashed && on_gpu && spec.accelerator != "cpu" {
            if let Some(next) = level.next() {
                let failure = Failure::Crashed(exited.detail);
                self.step_down(&spec, "idle", level, next, &failure);
            }
        }
    }

    /// 装好 `spec` 指定的模型。已经装着同一个就什么都不做。
    pub fn ensure(&mut self, spec: &Spec) -> Result<(), String> {
        self.discard_dead_engine();
        // 用户选了 CPU，之后的设备探测也必须避开显卡
        self.devices
            .cpu_only
            .store(spec.accelerator == "cpu", Ordering::Relaxed);
        let wanted = self.start_level(spec);
        if self
            .engine
            .as_ref()
            .is_some_and(|e| e.spec == *spec && e.level >= wanted)
        {
            gguf_asr::touch_activity();
            return Ok(());
        }
        // 先关旧进程，显存和内存整个还回去，再起新的
        self.engine = None;
        let _loading = gguf_asr::begin_loading(&spec.model_id);
        let mut level = wanted;
        // 兼容档没崩但装不上时，试探性地退到 CPU；CPU 装得上才说明问题在兼容档
        let mut compat_failure = None;
        loop {
            match self.start(spec, level) {
                Ok(engine) => {
                    self.diagnose = false;
                    if let Some(failure) = compat_failure.take() {
                        self.step_down(spec, "load", Level::GpuCompat, Level::Cpu, &failure);
                        self.diagnose = false;
                    }
                    gguf_asr::mark_loaded(
                        &engine.info.backend,
                        engine.info.device.as_deref(),
                        engine.link.pid(),
                    );
                    self.publish_fallback(spec, engine.level);
                    self.engine = Some(engine);
                    gguf_asr::touch_activity();
                    return Ok(());
                }
                Err(Failure::Spawn(e)) => {
                    // 子进程被拦：宁可在本进程里跑（和改造前一样），也别让本地识别整个不能用
                    log::warn!("[asr-engine] {}; running the engine inside SayIt", e);
                    self.spawner = Arc::clone(&self.fallback);
                    // 兼容档的开关在本进程里设不了；记着显卡有问题就别在本进程里再碰它
                    if level == Level::GpuCompat {
                        level = Level::Cpu;
                    }
                }
                Err(failure) if failure.engine_lost() => match level.next() {
                    Some(next) if spec.accelerator != "cpu" => {
                        self.step_down(spec, "load", level, next, &failure);
                        level = next;
                    }
                    _ => {
                        gguf_asr::mark_unloaded();
                        return Err(format!("Failed to load model ({}): {}", spec.model_id, failure));
                    }
                },
                Err(failure) if level == Level::GpuCompat && spec.accelerator != "cpu" => {
                    log::warn!(
                        "[gpu-guard] stage=load model={} level=gpu_compat failed: {}; trying the CPU",
                        spec.model_id,
                        failure
                    );
                    compat_failure = Some(failure);
                    level = Level::Cpu;
                }
                Err(failure) => {
                    gguf_asr::mark_unloaded();
                    return Err(failure.to_string());
                }
            }
        }
    }

    fn start(&mut self, spec: &Spec, level: Level) -> Result<Engine, Failure> {
        let mut link = self.spawner.spawn(level, self.diagnose)?;
        match link.call(&Request::Hello, &[], HELLO_TIMEOUT, None)? {
            Response::Hello { devices } => {
                // CPU 档看不到显卡，不能拿它的清单覆盖掉完整的那份
                if level != Level::Cpu {
                    if let Ok(mut list) = self.devices.list.lock() {
                        *list = Some(devices);
                    }
                }
            }
            other => return Err(unexpected(&other)),
        }
        let (accelerator, gpu_device) = if level == Level::Cpu {
            ("cpu".to_string(), String::new())
        } else {
            (spec.accelerator.clone(), spec.gpu_device.clone())
        };
        let request = Request::Load {
            model_id: spec.model_id.clone(),
            models_dir: crate::models::downloader::models_dir(),
            accelerator,
            gpu_device,
        };
        match link.call(&request, &[], LOAD_TIMEOUT, None)? {
            Response::Loaded(info) => {
                log::info!(
                    "[asr-engine] loaded model={} level={} backend={} device={}",
                    spec.model_id,
                    level.name(),
                    info.backend,
                    info.device.as_deref().unwrap_or("unknown")
                );
                Ok(Engine { link, spec: spec.clone(), level, info })
            }
            other => Err(unexpected(&other)),
        }
    }

    /// 记下「这一档不行」。加载阶段进程死掉或卡死才写盘。
    fn step_down(&mut self, spec: &Spec, stage: &str, from: Level, to: Level, failure: &Failure) {
        let key = self.health.key(spec);
        let persist = stage == "load" && !matches!(failure, Failure::Backend(_));
        log::error!(
            "[gpu-guard] stage={} model={} level={} failed: {}; retrying level={} persisted={} adapters={}",
            stage,
            spec.model_id,
            from.name(),
            failure,
            to.name(),
            persist,
            super::health::display_adapters()
        );
        let entry = Entry {
            level: to,
            reason: failure.to_string(),
            at: chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string(),
        };
        if persist {
            self.health.set(&key, entry);
        } else {
            self.session_floor.insert(key, entry);
        }
        self.diagnose = true;
    }

    fn publish_fallback(&self, spec: &Spec, level: Level) {
        let fallback = (spec.accelerator != "cpu" && level != Level::Gpu)
            .then(|| self.floor(spec))
            .flatten()
            .map(|e| GpuFallback { level: level.name().to_string(), reason: e.reason, at: e.at });
        gguf_asr::set_gpu_fallback(fallback);
    }

    /// 识别一段音频。引擎进程中途挂掉时换档重来，调用方只看到结果。
    pub fn run(
        &mut self,
        spec: &Spec,
        language: &str,
        hotwords: &[String],
        sample_rate: usize,
        pcm: &[f32],
        cancel: Option<&CancelToken>,
    ) -> Result<String, String> {
        let cancelled = || cancel.is_some_and(|c| c.is_cancelled());
        // 兼容档算不了、正在用 CPU 试探；值是试探之前本次运行里记着的档位
        let mut compat_probe: Option<Option<Entry>> = None;
        loop {
            if cancelled() {
                return Err(gguf_asr::ABORTED.into());
            }
            self.ensure(spec)?;
            let Some(engine) = self.engine.as_mut() else {
                return Err("Model is not loaded".into());
            };
            let request = Request::Run {
                id: NEXT_RUN.fetch_add(1, Ordering::Relaxed),
                language: language.to_string(),
                hotwords: hotwords.to_vec(),
                sample_rate,
            };
            let timeout = run_timeout(engine.info.on_gpu(), pcm.len());
            let outcome = engine.link.call(&request, pcm, timeout, cancel);
            gguf_asr::touch_activity();
            match outcome {
                _ if cancelled() => {
                    // 打断时进程要是已经死了，丢掉它，下次重起
                    if outcome.is_err_and(|f| f.engine_lost()) {
                        self.engine = None;
                    }
                    return Err(gguf_asr::ABORTED.into());
                }
                Ok(Response::Text(text)) => {
                    self.backend_strike = false;
                    return Ok(text);
                }
                Ok(Response::Aborted) => return Err(gguf_asr::ABORTED.into()),
                Ok(other) => return Err(unexpected(&other).to_string()),
                Err(failure) if failure.engine_lost() => {
                    let level = engine.level;
                    let on_gpu = engine.info.on_gpu();
                    self.engine = None;
                    gguf_asr::mark_unloaded();
                    // CPU 上卡死或报错换个进程也一样
                    if !on_gpu && !matches!(failure, Failure::Crashed(_)) {
                        return Err(format!("Inference failed: {failure}"));
                    }
                    if on_gpu && matches!(failure, Failure::Backend(_)) && !self.backend_strike {
                        self.backend_strike = true;
                        log::warn!(
                            "[gpu-guard] backend error on the GPU; retrying in a fresh engine: {}",
                            failure
                        );
                        continue;
                    }
                    match level.next() {
                        Some(next) if spec.accelerator != "cpu" => {
                            self.step_down(spec, "run", level, next, &failure)
                        }
                        _ => return Err(format!("Inference failed: {failure}")),
                    }
                }
                Err(failure) if engine.level == Level::GpuCompat && spec.accelerator != "cpu" => {
                    self.engine = None;
                    gguf_asr::mark_unloaded();
                    compat_probe = Some(self.session_floor.get(&self.health.key(spec)).cloned());
                    self.step_down(spec, "run", Level::GpuCompat, Level::Cpu, &failure);
                }
                Err(failure) => {
                    if let Some(before) = compat_probe.take() {
                        // CPU 上也一样，和显卡无关：撤掉刚记的降档
                        let key = self.health.key(spec);
                        match before {
                            Some(entry) => self.session_floor.insert(key, entry),
                            None => self.session_floor.remove(&key),
                        };
                        self.engine = None;
                        gguf_asr::mark_unloaded();
                        gguf_asr::set_gpu_fallback(None);
                    }
                    return Err(failure.to_string());
                }
            }
        }
    }
}

fn unexpected(response: &Response) -> Failure {
    // 只记种类：Text 里是用户说的话
    let kind = match response {
        Response::Hello { .. } => "hello",
        Response::Loaded(_) => "loaded",
        Response::Text(_) => "text",
        Response::Aborted => "aborted",
        Response::Error(_) => "error",
        Response::BackendError(_) => "backend_error",
    };
    Failure::Remote(format!("unexpected response from the recognition engine: {kind}"))
}

/// 设备列表。没有就起一个不装模型的短命进程去问，不占用主引擎。
fn probe_devices(spawner: &dyn Spawner, devices: &Devices) -> Vec<GgufDevice> {
    let _probing = devices.probing.lock();
    if let Some(list) = devices.list.lock().ok().and_then(|l| l.clone()) {
        return list;
    }
    // 后端设成 CPU 时起 GPU 探测进程，等于把 70 MB 的 ggml-vulkan 和一次
    // vk::createInstance 塞进一个永远不会用显卡的场景：白占共享显存，还要和
    // 正占着 GPU 的前台程序（全屏游戏之类）抢驱动。CPU 档列出的设备只有 CPU，
    // 而选了 CPU 时设置页本来就不给挑显卡，这份清单够用。
    let levels: &[Level] = if devices.cpu_only.load(Ordering::Relaxed) {
        &[Level::Cpu]
    } else {
        &[Level::Gpu, Level::Cpu]
    };
    for &level in levels {
        let listed = spawner.spawn(level, false).and_then(|mut link| {
            match link.call(&Request::Hello, &[], HELLO_TIMEOUT, None)? {
                Response::Hello { devices } => Ok(devices),
                other => Err(unexpected(&other)),
            }
        });
        match listed {
            Ok(list) => {
                // CPU 档进程看不见显卡，这份清单不完整，不能当缓存——
                // 否则换回 GPU 后端后，设置页还会一直只显示 CPU。
                if !devices.cpu_only.load(Ordering::Relaxed) {
                    if let Ok(mut cached) = devices.list.lock() {
                        *cached = Some(list.clone());
                    }
                }
                return list;
            }
            Err(failure) => log::warn!(
                "[asr-engine] listing devices failed at level={}: {}",
                level.name(),
                failure
            ),
        }
    }
    Vec::new()
}

struct Global {
    supervisor: Mutex<Supervisor>,
    spawner: Arc<dyn Spawner>,
    devices: Arc<Devices>,
}

fn global() -> &'static Global {
    static GLOBAL: OnceLock<Global> = OnceLock::new();
    GLOBAL.get_or_init(|| {
        let spawner = default_spawner();
        let devices = Arc::new(Devices::default());
        // 测试不能读写用户真实的记录
        let health = if cfg!(test) {
            Health::new(
                std::env::temp_dir().join(format!("sayit-test-gpu-health-{}.json", std::process::id())),
                "test".into(),
            )
        } else {
            Health::at_default_path()
        };
        Global {
            supervisor: Mutex::new(Supervisor::new(Arc::clone(&spawner), health, Arc::clone(&devices))),
            spawner,
            devices,
        }
    })
}

/// 唯一的主引擎。一次识别出错不该让之后的全部失败，所以锁中毒照常用。
pub fn supervisor() -> std::sync::MutexGuard<'static, Supervisor> {
    global().supervisor.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn list_devices() -> Vec<GgufDevice> {
    let global = global();
    probe_devices(global.spawner.as_ref(), &global.devices)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::VecDeque;

    /// 按脚本回应的假引擎。每个进程依次取一个：`(期望的档, 加载结果, 各次识别结果)`。
    struct Script {
        level: Level,
        load: Result<(), Failure>,
        runs: Vec<Result<&'static str, Failure>>,
        /// 识别完这么多次之后进程在空闲时没了。
        dies_after: Option<usize>,
        dies_by_crashing: bool,
    }

    #[derive(Default)]
    struct Fake {
        scripts: Mutex<VecDeque<Script>>,
        spawned: Mutex<Vec<Level>>,
        diagnosed: Mutex<Vec<bool>>,
    }

    struct FakeLink {
        level: Level,
        load: Result<(), Failure>,
        runs: VecDeque<Result<&'static str, Failure>>,
        dies_after: Option<usize>,
        dies_by_crashing: bool,
        ran: usize,
    }

    impl Spawner for Fake {
        fn spawn(&self, level: Level, diagnose: bool) -> Result<Box<dyn Link>, Failure> {
            self.spawned.lock().unwrap().push(level);
            self.diagnosed.lock().unwrap().push(diagnose);
            let script = self.scripts.lock().unwrap().pop_front().expect("多起了一个进程");
            assert_eq!(script.level, level, "起错了档");
            Ok(Box::new(FakeLink {
                level,
                load: script.load,
                runs: script.runs.into(),
                dies_after: script.dies_after,
                dies_by_crashing: script.dies_by_crashing,
                ran: 0,
            }))
        }
    }

    /// 模拟子进程起不来（被安全软件拦了）。
    struct Blocked;

    impl Spawner for Blocked {
        fn spawn(&self, _level: Level, _diagnose: bool) -> Result<Box<dyn Link>, Failure> {
            Err(Failure::Spawn("blocked".into()))
        }
    }

    impl Link for FakeLink {
        fn call(
            &mut self,
            request: &Request,
            _pcm: &[f32],
            _timeout: Duration,
            _cancel: Option<&CancelToken>,
        ) -> Result<Response, Failure> {
            match request {
                Request::Hello => Ok(Response::Hello { devices: Vec::new() }),
                Request::Load { accelerator, .. } => {
                    assert_eq!(accelerator == "cpu", self.level == Level::Cpu);
                    self.load.clone().map(|()| {
                        Response::Loaded(LoadedInfo {
                            backend: if self.level == Level::Cpu { "cpu" } else { "Vulkan" }.into(),
                            device: None,
                            punct_retry: false,
                        })
                    })
                }
                Request::Run { .. } => {
                    assert!(self.dies_after.is_none_or(|n| self.ran < n), "给已经死掉的进程发了请求");
                    self.ran += 1;
                    self.runs
                        .pop_front()
                        .expect("多识别了一次")
                        .map(|t| Response::Text(t.into()))
                }
                Request::Cancel { .. } => unreachable!(),
            }
        }

        fn exited(&mut self) -> Option<Exited> {
            (self.dies_after == Some(self.ran)).then(|| Exited {
                crashed: self.dies_by_crashing,
                detail: "exit code".into(),
            })
        }
    }

    fn crash() -> Failure {
        Failure::Crashed("exit code 0xC0000005".into())
    }

    fn ok(level: Level, runs: Vec<Result<&'static str, Failure>>) -> Script {
        Script { level, load: Ok(()), runs, dies_after: None, dies_by_crashing: false }
    }

    fn fails(level: Level, failure: Failure) -> Script {
        Script { level, load: Err(failure), runs: Vec::new(), dies_after: None, dies_by_crashing: false }
    }

    fn spec(accelerator: &str) -> Spec {
        Spec { model_id: "m".into(), accelerator: accelerator.into(), gpu_device: String::new() }
    }

    fn health_file() -> std::path::PathBuf {
        std::env::temp_dir().join(format!("sayit-sup-{}.json", uuid::Uuid::new_v4()))
    }

    fn supervisor_with(path: &std::path::Path, scripts: Vec<Script>) -> (Supervisor, Arc<Fake>) {
        let fake = Arc::new(Fake { scripts: Mutex::new(scripts.into()), ..Default::default() });
        let health = Health::new(path.to_path_buf(), "gpu=1".into());
        let supervisor = Supervisor::new(fake.clone(), health, Arc::new(Devices::default()));
        (supervisor, fake)
    }

    fn run(s: &mut Supervisor, accelerator: &str) -> Result<String, String> {
        s.run(&spec(accelerator), "auto", &[], 16000, &[0.0; 160], None)
    }

    /// issue #123 的情形：显卡上一加载就崩。兼容档能用就留在兼容档，
    /// 重启后直接用它，不再崩第二次。
    #[cfg(windows)]
    #[test]
    fn load_crash_moves_to_compat_and_is_remembered() {
        let path = health_file();
        let (mut s, fake) = supervisor_with(
            &path,
            vec![fails(Level::Gpu, crash()), ok(Level::GpuCompat, vec![Ok("好")])],
        );
        assert_eq!(run(&mut s, "auto").as_deref(), Ok("好"));
        // 只有尝试修复的那一次多记日志
        assert_eq!(*fake.diagnosed.lock().unwrap(), [false, true]);

        let (mut restarted, fake) = supervisor_with(&path, vec![ok(Level::GpuCompat, vec![Ok("好")])]);
        assert_eq!(run(&mut restarted, "auto").as_deref(), Ok("好"));
        assert_eq!(*fake.spawned.lock().unwrap(), [Level::GpuCompat]);
        assert_eq!(*fake.diagnosed.lock().unwrap(), [false]);

        // 「重试显卡」从正常档重新来
        let (mut retried, _) = supervisor_with(&path, vec![ok(Level::Gpu, vec![Ok("好")])]);
        retried.retry_gpu();
        assert_eq!(run(&mut retried, "auto").as_deref(), Ok("好"));
        std::fs::remove_file(path).ok();
    }

    #[cfg(windows)]
    #[test]
    fn both_gpu_levels_crashing_ends_on_cpu() {
        let path = health_file();
        let (mut s, fake) = supervisor_with(
            &path,
            vec![
                fails(Level::Gpu, crash()),
                fails(Level::GpuCompat, Failure::Hung(Duration::from_secs(1))),
                ok(Level::Cpu, vec![Ok("好")]),
            ],
        );
        assert_eq!(run(&mut s, "auto").as_deref(), Ok("好"));
        assert_eq!(*fake.spawned.lock().unwrap(), [Level::Gpu, Level::GpuCompat, Level::Cpu]);
        assert_eq!(s.start_level(&spec("auto")), Level::Cpu);
        // 换了设置（用户明确选 GPU）是另一个键，重新试
        assert_eq!(s.start_level(&spec("gpu")), Level::Gpu);
        std::fs::remove_file(path).ok();
    }

    /// 显卡被系统重置：先在同一档换个新进程；第二次还错才降档，而且不写盘。
    #[cfg(windows)]
    #[test]
    fn backend_error_during_run_gets_a_fresh_gpu_engine_first() {
        let path = health_file();
        let lost = || Err(Failure::Backend("backend error (status 8)".into()));
        let (mut s, fake) = supervisor_with(
            &path,
            vec![
                ok(Level::Gpu, vec![lost()]),
                ok(Level::Gpu, vec![Ok("一"), lost()]),
                ok(Level::Gpu, vec![lost()]),
                ok(Level::GpuCompat, vec![Ok("二")]),
            ],
        );
        assert_eq!(run(&mut s, "auto").as_deref(), Ok("一"));
        assert_eq!(run(&mut s, "auto").as_deref(), Ok("二"));
        assert_eq!(fake.spawned.lock().unwrap().len(), 4);
        let (restarted, _) = supervisor_with(&path, Vec::new());
        assert_eq!(restarted.start_level(&spec("auto")), Level::Gpu);
    }

    #[cfg(windows)]
    #[test]
    fn run_crash_reruns_the_same_audio_and_is_not_persisted() {
        let path = health_file();
        let (mut s, _) = supervisor_with(
            &path,
            vec![ok(Level::Gpu, vec![Err(crash())]), ok(Level::GpuCompat, vec![Ok("好")])],
        );
        assert_eq!(run(&mut s, "auto").as_deref(), Ok("好"));
        assert!(!path.exists());
    }

    #[test]
    fn crash_on_cpu_is_reported_instead_of_looping() {
        let path = health_file();
        let (mut s, fake) = supervisor_with(&path, vec![fails(Level::Cpu, crash())]);
        let error = run(&mut s, "cpu").unwrap_err();
        assert!(error.contains("crashed"), "{error}");
        assert_eq!(*fake.spawned.lock().unwrap(), [Level::Cpu]);
        assert!(!path.exists(), "用户自己选的 CPU 出错，不该记成显卡故障");
    }

    #[test]
    fn ordinary_errors_keep_the_level_and_the_engine() {
        let path = health_file();
        let (mut s, fake) = supervisor_with(
            &path,
            vec![ok(Level::Gpu, vec![Err(Failure::Remote("unsupported language".into())), Ok("好")])],
        );
        assert_eq!(run(&mut s, "auto").unwrap_err(), "unsupported language");
        assert_eq!(run(&mut s, "auto").as_deref(), Ok("好"));
        assert_eq!(fake.spawned.lock().unwrap().len(), 1);
    }

    /// 兼容档不崩、只是装不上或算不了（比如关掉 f16 后显存不够）：也要退到 CPU。
    /// CPU 装得上才说明问题在兼容档，这时记下来。
    #[cfg(windows)]
    #[test]
    fn compat_errors_fall_back_to_cpu() {
        let path = health_file();
        let oom = || Failure::Remote("Failed to load model: out of memory".into());
        let (mut s, _) = supervisor_with(
            &path,
            vec![fails(Level::Gpu, crash()), fails(Level::GpuCompat, oom()), ok(Level::Cpu, vec![Ok("好")])],
        );
        assert_eq!(run(&mut s, "auto").as_deref(), Ok("好"));
        let (restarted, _) = supervisor_with(&path, Vec::new());
        assert_eq!(restarted.start_level(&spec("auto")), Level::Cpu);
        std::fs::remove_file(&path).ok();

        // 识别时报错同理，但只记在内存里
        let failed = || Err(Failure::Remote("Inference failed: failed to allocate".into()));
        let (mut s, _) = supervisor_with(
            &path,
            vec![fails(Level::Gpu, crash()), ok(Level::GpuCompat, vec![failed()]), ok(Level::Cpu, vec![Ok("好")])],
        );
        assert_eq!(run(&mut s, "auto").as_deref(), Ok("好"));
        std::fs::remove_file(&path).ok();
    }

    /// CPU 也报同样的错，说明和显卡无关：不记，也不让这次运行一直停在 CPU。
    #[cfg(windows)]
    #[test]
    fn error_that_also_happens_on_cpu_does_not_pin_the_session_to_cpu() {
        let path = health_file();
        let bad = || Err(Failure::Remote("Inference failed: unsupported language".into()));
        let (mut s, _) = supervisor_with(
            &path,
            vec![fails(Level::Gpu, crash()), ok(Level::GpuCompat, vec![bad()]), ok(Level::Cpu, vec![bad()])],
        );
        assert!(run(&mut s, "auto").unwrap_err().contains("unsupported language"));
        assert_eq!(s.start_level(&spec("auto")), Level::GpuCompat);
        std::fs::remove_file(&path).ok();

        let missing = || Failure::Remote("The model has not been downloaded".into());
        let (mut s, _) = supervisor_with(
            &path,
            vec![fails(Level::Gpu, crash()), fails(Level::GpuCompat, missing()), fails(Level::Cpu, missing())],
        );
        assert!(run(&mut s, "auto").is_err());
        assert_eq!(s.start_level(&spec("auto")), Level::GpuCompat);
        std::fs::remove_file(path).ok();
    }

    fn dies_after_one_run(crashing: bool) -> Script {
        Script { dies_after: Some(1), dies_by_crashing: crashing, ..ok(Level::Gpu, vec![Ok("一")]) }
    }

    /// 进程在空闲时没了（任务管理器里结束、被别的软件杀掉）不算显卡故障。
    #[test]
    fn engine_killed_while_idle_is_replaced_at_the_same_level() {
        let path = health_file();
        let (mut s, fake) =
            supervisor_with(&path, vec![dies_after_one_run(false), ok(Level::Gpu, vec![Ok("二")])]);
        assert_eq!(run(&mut s, "auto").as_deref(), Ok("一"));
        assert_eq!(run(&mut s, "auto").as_deref(), Ok("二"));
        assert_eq!(*fake.spawned.lock().unwrap(), [Level::Gpu, Level::Gpu]);
        assert!(!path.exists());
    }

    /// 自己崩的（驱动后台线程）则降一档，只记在内存里。
    #[cfg(windows)]
    #[test]
    fn engine_that_crashed_while_idle_steps_down() {
        let path = health_file();
        let (mut s, _) = supervisor_with(
            &path,
            vec![dies_after_one_run(true), ok(Level::GpuCompat, vec![Ok("二")])],
        );
        assert_eq!(run(&mut s, "auto").as_deref(), Ok("一"));
        assert_eq!(run(&mut s, "auto").as_deref(), Ok("二"));
        assert!(!path.exists());
    }

    /// 子进程起不来时退回进程内跑。进程内设不了兼容档的开关，记着显卡有问题的机器要用 CPU。
    #[cfg(windows)]
    #[test]
    fn blocked_engine_process_does_not_retry_a_known_bad_gpu_in_process() {
        let path = health_file();
        let (mut remember, _) = supervisor_with(
            &path,
            vec![fails(Level::Gpu, crash()), ok(Level::GpuCompat, vec![Ok("好")])],
        );
        run(&mut remember, "auto").unwrap();

        let fallback = Arc::new(Fake {
            scripts: Mutex::new(vec![ok(Level::Cpu, vec![Ok("一"), Ok("二")])].into()),
            ..Default::default()
        });
        let health = Health::new(path.clone(), "gpu=1".into());
        let mut s = Supervisor::new(Arc::new(Blocked), health, Arc::new(Devices::default()));
        s.fallback = fallback.clone();
        assert_eq!(run(&mut s, "auto").as_deref(), Ok("一"));
        assert_eq!(run(&mut s, "auto").as_deref(), Ok("二"));
        assert_eq!(*fallback.spawned.lock().unwrap(), [Level::Cpu]);
        std::fs::remove_file(path).ok();
    }

    /// 用户把后端设成 CPU：枚举设备不许起 GPU 档进程（哪怕短命），
    /// CPU 档那份看不全显卡的清单也不许缓存成全局设备列表。
    #[test]
    fn cpu_preference_skips_the_gpu_probe() {
        let devices = Arc::new(Devices::default());
        devices.cpu_only.store(true, Ordering::Relaxed);
        let fake = Arc::new(Fake {
            scripts: Mutex::new(vec![ok(Level::Cpu, Vec::new())].into()),
            ..Default::default()
        });
        let listed = probe_devices(fake.as_ref(), &devices);
        assert!(listed.is_empty());
        assert_eq!(*fake.spawned.lock().unwrap(), [Level::Cpu]);
        assert!(devices.list.lock().unwrap().is_none());
    }

    #[test]
    fn cancelled_run_reports_aborted() {
        let path = health_file();
        let (mut s, fake) = supervisor_with(&path, Vec::new());
        let token = CancelToken::new();
        token.cancel();
        let result = s.run(&spec("auto"), "auto", &[], 16000, &[0.0; 160], Some(&token));
        assert_eq!(result.unwrap_err(), gguf_asr::ABORTED);
        assert!(fake.spawned.lock().unwrap().is_empty());
    }

    #[test]
    fn cpu_runs_get_a_longer_deadline() {
        assert_eq!(run_timeout(true, 16000), Duration::from_secs(45));
        assert_eq!(run_timeout(true, 16000 * 30), Duration::from_secs(60));
        assert_eq!(run_timeout(false, 16000), Duration::from_secs(300));
    }
}
