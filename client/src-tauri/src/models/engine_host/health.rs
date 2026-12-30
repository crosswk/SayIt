//! 记住哪种组合加载时把引擎进程带崩过，下次启动直接用降过档的配置。
//!
//! 键里带 SayIt 版本和显卡驱动版本：任何一个升级后自动从正常档重新试。
//! 只记「加载阶段进程死掉或卡死」。识别途中偶发的错误只在本次运行里降档，
//! 不写盘：一次偶然故障不该让用户以后一直用不上显卡。

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use super::supervisor::{Level, Spec};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Entry {
    pub level: Level,
    /// 触发降档的故障描述（英文，给日志和诊断页）。
    pub reason: String,
    pub at: String,
}

pub struct Health {
    path: PathBuf,
    fingerprint: String,
    /// 每次识别都要查一下档位（流式字幕一秒几次），所以只读一次盘。
    cache: Mutex<Option<BTreeMap<String, Entry>>>,
}

impl Health {
    pub fn new(path: PathBuf, fingerprint: String) -> Self {
        Self { path, fingerprint, cache: Mutex::new(None) }
    }

    pub fn at_default_path() -> Self {
        let path = dirs::data_local_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join("com.sayit.app")
            .join("local-asr-gpu-health.json");
        Self::new(path, display_adapters())
    }

    pub fn key(&self, spec: &Spec) -> String {
        format!(
            "{}|{}|{}|{}|{}",
            env!("CARGO_PKG_VERSION"),
            self.fingerprint,
            spec.model_id,
            spec.accelerator,
            spec.gpu_device
        )
    }

    fn read(&self) -> BTreeMap<String, Entry> {
        let mut cache = self.cache.lock().unwrap_or_else(|e| e.into_inner());
        cache
            .get_or_insert_with(|| {
                std::fs::read_to_string(&self.path)
                    .ok()
                    .and_then(|s| serde_json::from_str(&s).ok())
                    .unwrap_or_default()
            })
            .clone()
    }

    fn write(&self, entries: &BTreeMap<String, Entry>) {
        *self.cache.lock().unwrap_or_else(|e| e.into_inner()) = Some(entries.clone());
        let result = self
            .path
            .parent()
            .map(std::fs::create_dir_all)
            .unwrap_or(Ok(()))
            .and_then(|_| {
                std::fs::write(&self.path, serde_json::to_string_pretty(entries).unwrap_or_default())
            });
        if let Err(e) = result {
            // 存不下只是下次启动再试一遍显卡，不会让主程序崩
            log::warn!("[gpu-guard] could not save the GPU health file: {}", e);
        }
    }

    pub fn get(&self, key: &str) -> Option<Entry> {
        let cache = self.cache.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(entries) = cache.as_ref() {
            return entries.get(key).cloned();
        }
        drop(cache);
        self.read().remove(key)
    }

    pub fn set(&self, key: &str, entry: Entry) {
        let mut entries = self.read();
        entries.insert(key.to_string(), entry);
        self.write(&entries);
    }

    pub fn clear(&self) {
        *self.cache.lock().unwrap_or_else(|e| e.into_inner()) = Some(BTreeMap::new());
        if self.path.exists() {
            if let Err(e) = std::fs::remove_file(&self.path) {
                log::warn!("[gpu-guard] could not delete the GPU health file: {}", e);
            }
        }
    }
}

/// 本机显卡和驱动版本，例如 `NVIDIA GeForce RTX 4060 Laptop GPU=32.0.16.2101;…`。
/// 从注册表读，不加载任何显卡驱动代码。读不到返回空串（只是驱动升级后不会自动重试）。
#[cfg(windows)]
pub fn display_adapters() -> String {
    use windows::core::{w, HSTRING, PCWSTR, PWSTR};
    use windows::Win32::Foundation::ERROR_SUCCESS;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegEnumKeyExW, RegGetValueW, RegOpenKeyExW, HKEY, HKEY_LOCAL_MACHINE,
        KEY_READ, RRF_RT_REG_SZ,
    };

    fn value(key: HKEY, subkey: PCWSTR, name: PCWSTR) -> Option<String> {
        let mut buf = [0u16; 256];
        let mut size = std::mem::size_of_val(&buf) as u32;
        let status = unsafe {
            RegGetValueW(
                key,
                subkey,
                name,
                RRF_RT_REG_SZ,
                None,
                Some(buf.as_mut_ptr().cast()),
                Some(&mut size),
            )
        };
        if status != ERROR_SUCCESS {
            return None;
        }
        let len = buf.iter().position(|c| *c == 0).unwrap_or(buf.len());
        Some(String::from_utf16_lossy(&buf[..len]))
    }

    let mut class = HKEY::default();
    let opened = unsafe {
        RegOpenKeyExW(
            HKEY_LOCAL_MACHINE,
            w!("SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}"),
            0,
            KEY_READ,
            &mut class,
        )
    };
    if opened != ERROR_SUCCESS {
        return String::new();
    }
    let mut adapters = Vec::new();
    for index in 0..64u32 {
        let mut name = [0u16; 64];
        let mut len = name.len() as u32;
        let status = unsafe {
            RegEnumKeyExW(class, index, PWSTR(name.as_mut_ptr()), &mut len, None, PWSTR::null(), None, None)
        };
        if status != ERROR_SUCCESS {
            break;
        }
        let subkey = String::from_utf16_lossy(&name[..len as usize]);
        // 显卡实例是 0000、0001…；"Properties" 子键普通用户打不开
        if !subkey.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        let subkey = HSTRING::from(subkey);
        let subkey = PCWSTR(subkey.as_ptr());
        if let (Some(desc), Some(version)) = (
            value(class, subkey, w!("DriverDesc")),
            value(class, subkey, w!("DriverVersion")),
        ) {
            adapters.push(format!("{desc}={version}"));
        }
    }
    unsafe {
        let _ = RegCloseKey(class);
    }
    adapters.sort();
    adapters.dedup();
    adapters.join(";")
}

#[cfg(not(windows))]
pub fn display_adapters() -> String {
    String::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec(model: &str) -> Spec {
        Spec {
            model_id: model.into(),
            accelerator: "auto".into(),
            gpu_device: String::new(),
        }
    }

    #[test]
    fn entries_survive_a_reload_and_keys_follow_the_driver() {
        let path = std::env::temp_dir().join(format!("sayit-gpu-health-{}.json", uuid::Uuid::new_v4()));
        let health = Health::new(path.clone(), "GPU=1.0".into());
        let key = health.key(&spec("m"));
        assert!(health.get(&key).is_none());
        health.set(&key, Entry { level: Level::Cpu, reason: "crashed".into(), at: "now".into() });
        let reloaded = Health::new(path.clone(), "GPU=1.0".into());
        assert_eq!(reloaded.get(&key).map(|e| e.level), Some(Level::Cpu));
        // 驱动升级 → 键变了 → 从正常档重新试
        let upgraded = Health::new(path.clone(), "GPU=2.0".into());
        assert!(upgraded.get(&upgraded.key(&spec("m"))).is_none());
        health.clear();
        assert!(!path.exists());
        assert!(health.get(&key).is_none());
        assert!(Health::new(path, "GPU=1.0".into()).get(&key).is_none());
    }

    #[cfg(windows)]
    #[test]
    fn display_adapters_reads_driver_versions() {
        let adapters = display_adapters();
        eprintln!("[adapters] {adapters}");
        assert!(adapters.contains('='), "读不到显卡驱动版本: {adapters:?}");
    }
}
