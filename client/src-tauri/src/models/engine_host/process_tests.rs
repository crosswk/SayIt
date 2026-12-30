//! 用真正的引擎子进程走一遍恢复流程。需要构建好的调试版（故障注入只编在调试版里）和
//! SenseVoice 模型，平时不跑：
//!
//! ```text
//! cargo build
//! $env:SAYIT_ASR_WORKER_EXE="<target>\debug\sayit.exe"
//! cargo test --bins engine_process -- --ignored --nocapture --test-threads=1
//! ```
//! `SAYIT_TEST_MODEL` 换模型。

use std::sync::Arc;

use super::health::{Entry, Health};
use super::process::ProcessSpawner;
use super::supervisor::{Devices, Level, Spec, Supervisor};
use crate::models::gguf_asr;


/// 把父进程这头的日志打到终端，能看到子进程转过来的输出和崩溃报告。
struct PrintLogger;

impl log::Log for PrintLogger {
    fn enabled(&self, metadata: &log::Metadata) -> bool {
        metadata.level() <= log::Level::Info
    }
    fn log(&self, record: &log::Record) {
        if self.enabled(record.metadata()) {
            eprintln!("  | {} {}", record.level(), record.args());
        }
    }
    fn flush(&self) {}
}

fn init_logger() {
    static LOGGER: PrintLogger = PrintLogger;
    if log::set_logger(&LOGGER).is_ok() {
        log::set_max_level(log::LevelFilter::Info);
    }
}

fn test_model() -> String {
    std::env::var("SAYIT_TEST_MODEL").unwrap_or_else(|_| "sensevoice-small-gguf".into())
}

fn spec(accelerator: &str) -> Spec {
    Spec { model_id: test_model(), accelerator: accelerator.into(), gpu_device: String::new() }
}

fn audio() -> Vec<f32> {
    include_bytes!("../../../resources/test_zh.wav")[44..]
        .chunks_exact(2)
        .map(|c| i16::from_le_bytes([c[0], c[1]]) as f32 / 32768.0)
        .collect()
}

fn supervisor(health: &std::path::Path) -> Supervisor {
    let exe = std::env::var_os("SAYIT_ASR_WORKER_EXE").expect("set SAYIT_ASR_WORKER_EXE");
    Supervisor::new(
        Arc::new(ProcessSpawner::new(exe.into())),
        Health::new(health.to_path_buf(), "test".into()),
        Arc::new(Devices::default()),
    )
}

fn set_fault(fault: Option<&str>, levels: Option<&str>) {
    let set = |name: &str, value: Option<&str>| match value {
        Some(v) => std::env::set_var(name, v),
        None => std::env::remove_var(name),
    };
    set("SAYIT_ASR_WORKER_FAULT", fault);
    set("SAYIT_ASR_WORKER_FAULT_LEVELS", levels);
    set("SAYIT_ASR_WORKER_FAULT_ONCE", None);
}

fn run(s: &mut Supervisor, accelerator: &str) -> String {
    let text = s
        .run(&spec(accelerator), "auto", &[], 16000, &audio(), None)
        .expect("识别失败");
    assert!(!text.trim().is_empty(), "输出为空");
    text
}

fn health_file() -> std::path::PathBuf {
    std::env::temp_dir().join(format!("sayit-proc-{}.json", uuid::Uuid::new_v4()))
}

fn backend() -> String {
    gguf_asr::current_backend().unwrap_or_default()
}

#[test]
#[ignore]
fn engine_process_recovers_from_gpu_crashes() {
    init_logger();
    set_fault(None, None);
    if crate::models::downloader::checked_model_dir(&test_model()).map(|d| !d.exists()).unwrap_or(true) {
        eprintln!("skip: {} 未下载", test_model());
        return;
    }

    eprintln!("== 1. 正常路径");
    let normal = {
        let health = health_file();
        let mut s = supervisor(&health);
        run(&mut s, "auto");
        eprintln!("auto backend={}", backend());
        // 下面的故障步骤用「GPU」：只有集显的机器上「自动」可能实测后选 CPU
        let text = run(&mut s, "gpu");
        eprintln!("gpu backend={} text={text}", backend());
        assert!(!backend().to_lowercase().contains("cpu"), "这台机器上要有可用的显卡");
        assert!(!health.exists());
        text
    };

    eprintln!("== 2. 兼容档真的能算，结果和正常档对得上（记住的兼容档不开详细日志）");
    {
        let health = health_file();
        let saved = Health::new(health.clone(), "test".into());
        saved.set(
            &saved.key(&spec("gpu")),
            Entry { level: Level::GpuCompat, reason: "test".into(), at: "now".into() },
        );
        let mut s = supervisor(&health);
        let text = run(&mut s, "gpu");
        eprintln!("backend={} text={text}", backend());
        assert!(!backend().to_lowercase().contains("cpu"), "兼容档应该仍在显卡上");
        assert_eq!(text, normal, "兼容档的结果和正常档不一致");
        std::fs::remove_file(&health).ok();
    }

    eprintln!("== 3. 正常档加载时访问违例 → 兼容档接手，下次直接用兼容档");
    {
        let health = health_file();
        set_fault(Some("segv@load"), Some("gpu"));
        let mut s = supervisor(&health);
        assert_eq!(run(&mut s, "gpu"), normal);
        assert!(!backend().to_lowercase().contains("cpu"));
        let saved = std::fs::read_to_string(&health).expect("应该写了盘");
        eprintln!("{saved}");
        assert!(saved.contains("gpu_compat"));
        assert!(saved.contains("0xC0000005"), "原因里应该带异常码: {saved}");
        drop(s);
        // 重启后直接走兼容档：故障还开着也碰不到
        let mut restarted = supervisor(&health);
        assert_eq!(run(&mut restarted, "gpu"), normal);
        std::fs::remove_file(&health).ok();
    }

    eprintln!("== 4. 两档显卡都崩 → CPU");
    {
        let health = health_file();
        set_fault(Some("segv@load"), Some("gpu,gpu_compat"));
        let mut s = supervisor(&health);
        let text = run(&mut s, "gpu");
        eprintln!("backend={} text={text}", backend());
        assert!(backend().to_lowercase().contains("cpu"));
        std::fs::remove_file(&health).ok();
    }

    eprintln!("== 5. 注册后端那一步就崩（驱动初始化）→ 一路降到 CPU");
    {
        let health = health_file();
        set_fault(Some("abort@hello"), Some("gpu,gpu_compat"));
        let mut s = supervisor(&health);
        run(&mut s, "gpu");
        assert!(backend().to_lowercase().contains("cpu"));
        std::fs::remove_file(&health).ok();
    }

    eprintln!("== 6. 识别途中崩 → 同一段音频换一档重识别，不写盘");
    {
        let health = health_file();
        set_fault(Some("segv@run"), Some("gpu"));
        let mut s = supervisor(&health);
        assert_eq!(run(&mut s, "gpu"), normal);
        assert!(!health.exists());
    }

    eprintln!("== 7. 显卡后端错误 → 先换一个新的显卡进程");
    {
        let health = health_file();
        let marker = std::env::temp_dir().join(format!("sayit-fault-{}", uuid::Uuid::new_v4()));
        set_fault(Some("backend@run"), Some("gpu"));
        std::env::set_var("SAYIT_ASR_WORKER_FAULT_ONCE", &marker);
        let mut s = supervisor(&health);
        assert_eq!(run(&mut s, "gpu"), normal);
        assert!(!backend().to_lowercase().contains("cpu"));
        assert!(marker.exists(), "故障没触发");
        std::fs::remove_file(&marker).ok();
    }

    eprintln!("== 8. 用户选 CPU 时不进显卡驱动");
    {
        let health = health_file();
        set_fault(Some("segv@load"), Some("gpu,gpu_compat"));
        let mut s = supervisor(&health);
        run(&mut s, "cpu");
        assert!(backend().to_lowercase().contains("cpu"));
        assert!(!health.exists());
    }

    set_fault(None, None);

    eprintln!("== 9. 打断");
    {
        let health = health_file();
        let mut s = supervisor(&health);
        s.ensure(&spec("gpu")).unwrap();
        let token = transcribe_cpp::CancelToken::new();
        let canceller = {
            let token = token.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(30));
                token.cancel();
            })
        };
        let long: Vec<f32> = std::iter::repeat(audio()).take(9).flatten().collect();
        let result = s.run(&spec("gpu"), "auto", &[], 16000, &long, Some(&token));
        canceller.join().unwrap();
        assert_eq!(result.unwrap_err(), gguf_asr::ABORTED);
        // 打断后引擎照常可用
        assert_eq!(run(&mut s, "gpu"), normal);
        s.unload();
    }

    eprintln!("== 10. 空闲时引擎进程被结束（任务管理器）→ 原档重起，不算显卡故障");
    {
        let health = health_file();
        let mut s = supervisor(&health);
        assert_eq!(run(&mut s, "gpu"), normal);
        let first = s.engine_pid().expect("应该有引擎进程");
        assert!(std::process::Command::new("taskkill")
            .args(["/F", "/PID", &first.to_string()])
            .status()
            .is_ok_and(|s| s.success()));
        std::thread::sleep(std::time::Duration::from_millis(500));
        assert_eq!(run(&mut s, "gpu"), normal);
        assert_ne!(s.engine_pid(), Some(first));
        assert!(!backend().to_lowercase().contains("cpu"));
        assert!(!health.exists());
    }
}

/// 主进程一路不加载任何显卡驱动：这是「驱动崩了带不走 SayIt」的前提。
/// 走生产用的全局入口，需要 `SAYIT_ASR_WORKER_EXE`。
#[cfg(windows)]
#[test]
#[ignore]
fn engine_process_keeps_the_gpu_driver_out_of_the_parent() {
    use windows::core::{w, PCWSTR};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;

    init_logger();
    set_fault(None, None);
    assert!(std::env::var_os("SAYIT_ASR_WORKER_EXE").is_some(), "set SAYIT_ASR_WORKER_EXE");
    let devices = gguf_asr::describe_devices();
    assert!(devices.iter().any(|d| d.is_gpu), "这台机器上要有显卡: {devices:?}");
    gguf_asr::preload(&test_model(), "gpu", "").expect("加载失败");
    let text = gguf_asr::transcribe(&test_model(), "auto", "gpu", "", &[], &audio(), 16000).expect("识别失败");
    assert!(!text.trim().is_empty());
    assert!(!backend().to_lowercase().contains("cpu"));

    // ggml 的 Vulkan 后端、Vulkan 加载器、各家显卡驱动的 Vulkan 部分
    let loaded = |name: PCWSTR| unsafe { GetModuleHandleW(name) }.is_ok();
    for (name, module) in [
        ("ggml-vulkan.dll", w!("ggml-vulkan.dll")),
        ("vulkan-1.dll", w!("vulkan-1.dll")),
        ("igvk64.dll", w!("igvk64.dll")),
        ("nvoglv64.dll", w!("nvoglv64.dll")),
        ("amdvlk64.dll", w!("amdvlk64.dll")),
    ] {
        assert!(!loaded(module), "主进程加载了 {name}");
    }
    gguf_asr::unload();
}

/// 子进程卡在加载里：超时要能认出来；父进程没了（stdin 断开）它要自己退出。
#[test]
#[ignore]
fn engine_process_hang_and_orphan() {
    use super::protocol::{write_message, Request};
    use super::supervisor::{Failure, Spawner};
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    init_logger();
    let exe = std::env::var_os("SAYIT_ASR_WORKER_EXE").expect("set SAYIT_ASR_WORKER_EXE");
    set_fault(Some("hang@load"), Some("gpu"));
    let load = Request::Load {
        model_id: test_model(),
        models_dir: crate::models::downloader::models_dir(),
        accelerator: "gpu".into(),
        gpu_device: String::new(),
    };

    eprintln!("== 超时");
    let mut link = ProcessSpawner::new(exe.clone().into()).spawn(Level::Gpu, false).unwrap();
    link.call(&Request::Hello, &[], Duration::from_secs(60), None).unwrap();
    let t0 = Instant::now();
    let result = link.call(&load, &[], Duration::from_secs(3), None);
    assert!(matches!(result, Err(Failure::Hung(_))), "{result:?}");
    assert!(t0.elapsed() < Duration::from_secs(8));
    drop(link);

    eprintln!("== 父进程没了");
    let mut child = Command::new(&exe)
        .arg(super::WORKER_ARG)
        .env("SAYIT_ASR_WORKER_LEVEL", "gpu")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut stdin = child.stdin.take().unwrap();
    write_message(&mut stdin, &Request::Hello, &[]).unwrap();
    write_message(&mut stdin, &load, &[]).unwrap();
    std::thread::sleep(Duration::from_secs(2));
    assert!(child.try_wait().unwrap().is_none(), "应该还卡在加载里");
    drop(stdin);
    let t0 = Instant::now();
    while child.try_wait().unwrap().is_none() {
        if t0.elapsed() > Duration::from_secs(5) {
            let _ = child.kill();
            panic!("stdin 断开 5 秒后子进程还在");
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    eprintln!("orphan exited after {:?}", t0.elapsed());
    set_fault(None, None);
}

/// 打断的对照组：同样的音频在本进程里直接跑，看库本身能提前多少停下来。
#[test]
#[ignore]
fn engine_in_process_cancel_baseline() {
    for id in ["sensevoice-small-gguf", "funasr-nano-2512-gguf", "qwen3-asr-1.7b-gguf"] {
        if !crate::models::downloader::model_dir(id).exists() {
            continue;
        }
        gguf_asr::ensure_loaded(id, "gpu", "").expect("加载失败");
        let long: Vec<f32> = std::iter::repeat(audio()).take(10).flatten().take(28 * 16000).collect();
        let t0 = std::time::Instant::now();
        let _ = gguf_asr::transcribe_with_cache(&long, 16000, "auto", &[], None).expect("识别失败");
        let full_ms = t0.elapsed().as_millis();
        let token = transcribe_cpp::CancelToken::new();
        let canceller = {
            let token = token.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(50));
                token.cancel();
            })
        };
        let t1 = std::time::Instant::now();
        let result = gguf_asr::transcribe_with_cache(&long, 16000, "auto", &[], Some(&token));
        let cancel_ms = t1.elapsed().as_millis();
        canceller.join().unwrap();
        eprintln!("[cancel] {id} in-process long_ms={full_ms} cancel_ms={cancel_ms} aborted={}", result.is_err());
    }
    gguf_asr::engine_unload();
}

/// 本机下过的每个模型：兼容档能不能装、结果和正常档对不对得上；打断是不是真的提前停。
#[test]
#[ignore]
fn engine_process_compat_matrix() {
    init_logger();
    set_fault(None, None);
    let en: Vec<f32> = include_bytes!("../../../resources/test_en.wav")[46..]
        .chunks_exact(2)
        .map(|c| i16::from_le_bytes([c[0], c[1]]) as f32 / 32768.0)
        .collect();
    let mut failures = Vec::new();
    for id in [
        "sensevoice-small-gguf",
        "funasr-nano-2512-gguf",
        "qwen3-asr-0.6b-gguf",
        "qwen3-asr-1.7b-gguf",
        "parakeet-unified-en-0.6b-gguf",
        "nemotron-asr-streaming-0.6b-gguf",
    ] {
        if !crate::models::downloader::model_dir(id).exists() {
            eprintln!("skip: {id} 未下载");
            continue;
        }
        let one = if id.starts_with("parakeet") || id.starts_with("nemotron") { en.clone() } else { audio() };
        let long: Vec<f32> = std::iter::repeat(one.clone()).take(8).flatten().take(28 * 16000).collect();
        let spec = Spec { model_id: id.into(), accelerator: "gpu".into(), gpu_device: String::new() };
        let mut texts = Vec::new();
        for level in [Level::Gpu, Level::GpuCompat] {
            let health = health_file();
            let saved = Health::new(health.clone(), "test".into());
            if level != Level::Gpu {
                saved.set(&saved.key(&spec), Entry { level, reason: "test".into(), at: "now".into() });
            }
            let mut s = supervisor(&health);
            let short = s.run(&spec, "auto", &[], 16000, &one, None);
            let t0 = std::time::Instant::now();
            let full = s.run(&spec, "auto", &[], 16000, &long, None);
            let full_ms = t0.elapsed().as_millis();
            let token = transcribe_cpp::CancelToken::new();
            let canceller = {
                let token = token.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(50));
                    token.cancel();
                })
            };
            let t1 = std::time::Instant::now();
            let cancelled = s.run(&spec, "auto", &[], 16000, &long, Some(&token));
            let cancel_ms = t1.elapsed().as_millis();
            canceller.join().unwrap();
            let stayed_on_gpu = !backend().to_lowercase().contains("cpu");
            eprintln!(
                "[matrix] {id} level={} on_gpu={stayed_on_gpu} short={short:?} long_chars={:?} long_ms={full_ms} cancel_ms={cancel_ms} cancelled={}",
                level.name(),
                full.as_ref().map(|t| t.chars().count()),
                cancelled.is_err()
            );
            if !stayed_on_gpu || short.is_err() || full.is_err() {
                failures.push(format!("{id} {}: short={short:?} full_err={:?} on_gpu={stayed_on_gpu}", level.name(), full.as_ref().err()));
            }
            texts.push((short.unwrap_or_default(), full.unwrap_or_default()));
            s.unload();
            std::fs::remove_file(&health).ok();
        }
        if texts[0] != texts[1] {
            eprintln!("[matrix] {id} 两档结果不同:\n  gpu   : {}\n  compat: {}", texts[0].1, texts[1].1);
        }
    }
    assert!(failures.is_empty(), "{failures:#?}");
}
