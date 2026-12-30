// 模型管理 Tauri commands

use super::catalog::{self, LocalModelInfo, ModelInfo};
use super::downloader;
use crate::storage::Storage;
use serde::Serialize;
use std::path::Path;
use tauri::AppHandle;

use crate::error_protocol;

/// 列出所有可用模型
#[tauri::command]
pub fn list_available_models() -> Vec<ModelInfo> {
    catalog::get_available_models()
}

/// 这张热词表送进这个本地模型时，哪些带上、哪些带不上。热词页用它说明当前配置，
/// 和识别走同一份规则（`gguf_asr::plan_vocabulary`）。`hotwords` 要按发送顺序给（前端的 orderForLocalAsr）。
#[tauri::command]
pub fn local_hotword_plan(model_id: String, hotwords: Vec<String>) -> super::gguf_asr::HotwordPlan {
    super::gguf_asr::plan_vocabulary(&hotwords, catalog::hotword_policy(&model_id))
}

/// 列出已下载的本地模型
#[tauri::command]
pub fn list_downloaded_models() -> Vec<LocalModelInfo> {
    let models_root = downloader::models_dir();
    if !models_root.exists() {
        return vec![];
    }

    let catalog = catalog::get_available_models();
    let mut result = vec![];

    for model in &catalog {
        let model_path = downloader::model_dir(&model.id);
        if !model_path.exists() {
            continue;
        }

        // 检查所有文件是否都已下载
        let mut complete = true;
        let mut actual_size: u64 = 0;

        for source in &model.sources {
            for file in &source.files {
                let file_path = model_path.join(&file.name);
                if file_path.exists() {
                    actual_size += std::fs::metadata(&file_path)
                        .map(|m| m.len())
                        .unwrap_or(0);
                } else {
                    complete = false;
                }
            }
            break; // 只检查第一个 source
        }

        if actual_size > 0 {
            result.push(LocalModelInfo {
                id: model.id.clone(),
                name: model.name.clone(),
                model_type: model.model_type.clone(),
                total_size_bytes: actual_size,
                path: model_path.to_string_lossy().to_string(),
                complete,
            });
        }
    }

    result
}

/// 下载模型
#[tauri::command]
pub async fn download_model(
    app: AppHandle,
    model_id: String,
    source: String,
) -> Result<(), String> {
    let catalog = catalog::get_available_models();
    let model = catalog
        .iter()
        .find(|m| m.id == model_id)
        .ok_or_else(|| error_protocol::encode("download_failed", format!("Unknown model: {}", model_id)))?;

    let dest_dir = downloader::model_dir(&model_id);
    let _download_lease = downloader::acquire_model_path(&dest_dir)?;

    let download_source = model
        .sources
        .iter()
        .find(|s| s.source == source)
        .or_else(|| model.sources.first())
        .ok_or_else(|| error_protocol::encode("download_network", format!("Model {} has no available download source", model_id)))?;

    let file_count = download_source.files.len() as u32;
    for (i, file) in download_source.files.iter().enumerate() {
        downloader::download_file(
            app.clone(),
            &model_id,
            &file.name,
            &file.url,
            file.size_bytes,
            file.sha256.as_deref(),
            &dest_dir,
            (i + 1) as u32,
            file_count,
        )
        .await?;
    }

    // 写入 meta.json
    let meta = serde_json::json!({
        "id": model.id,
        "name": model.name,
        "model_type": model.model_type,
        "source": &source,
        "downloaded_at": chrono::Utc::now().to_rfc3339(),
    });
    let meta_path = dest_dir.join("meta.json");
    std::fs::write(&meta_path, serde_json::to_string_pretty(&meta).unwrap_or_default())
        .map_err(|e| error_protocol::encode("download_failed", format!("Failed to write meta.json: {}", e)))?;

    Ok(())
}

/// 删除已下载的模型
#[tauri::command]
pub fn delete_model(model_id: String) -> Result<(), String> {
    let model_path = downloader::checked_model_dir(&model_id)?;
    let _delete_lease = downloader::acquire_model_path(&model_path)?;
    if model_path.exists() {
        std::fs::remove_dir_all(&model_path)
            .map_err(|e| format!("Failed to delete model: {}", e))?;
        log::info!("Deleted model: {}", model_id);
    }
    Ok(())
}

/// 打开模型存储目录
#[tauri::command]
pub fn open_models_folder() -> Result<String, String> {
    let dir = downloader::models_dir();
    std::fs::create_dir_all(&dir).map_err(|e| format!("Failed to create directory: {}", e))?;
    let path = dir.to_string_lossy().to_string();
    #[cfg(target_os = "windows")]
    {
        let _ = std::process::Command::new("explorer").arg(&path).spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open").arg(&path).spawn();
    }
    #[cfg(target_os = "linux")]
    {
        let _ = std::process::Command::new("xdg-open").arg(&path).spawn();
    }
    Ok(path)
}

/// 模型存储位置信息（供设置页展示）
#[derive(Debug, Clone, Serialize)]
pub struct ModelsDirInfo {
    /// 当前生效的模型根目录
    pub current: String,
    /// 默认模型根目录
    pub default_dir: String,
    /// 当前是否为用户自定义（非默认）
    pub is_custom: bool,
}

/// 查询当前模型存储位置
#[tauri::command]
pub fn get_models_dir() -> ModelsDirInfo {
    let current = downloader::models_dir();
    let default_dir = downloader::default_models_dir();
    ModelsDirInfo {
        is_custom: current != default_dir,
        current: current.to_string_lossy().to_string(),
        default_dir: default_dir.to_string_lossy().to_string(),
    }
}

/// 递归复制目录/文件（跨盘 rename 失败时的兜底）。
///
/// 目标落在源里面时直接拒绝：边复制边读会读到刚建的目标，一层套一层直到路径超长
/// （issue #119 就是这样复制出 100 多 GB）。只"先列目录再复制"挡不住，
/// 下一层的源里又有了新建的目标，照样往下套。
fn copy_path_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    let src_real = std::fs::canonicalize(src).unwrap_or_else(|_| src.to_path_buf());
    let dst_parent_real = dst.parent().and_then(|p| std::fs::canonicalize(p).ok());
    if dst.starts_with(src) || dst_parent_real.is_some_and(|p| p.starts_with(&src_real)) {
        return Err(format!("Refusing to copy {} into itself", src.display()));
    }
    copy_tree(src, dst)
}

/// 符号链接/目录联接一律拒绝，免得顺着链接把目录外的东西复制过来。
fn copy_tree(src: &Path, dst: &Path) -> Result<(), String> {
    let meta = std::fs::symlink_metadata(src).map_err(|e| format!("Failed to read {}: {}", src.display(), e))?;
    if meta.file_type().is_symlink() {
        return Err(format!("Refusing to copy a symbolic link: {}", src.display()));
    }
    if meta.is_dir() {
        let entries: Vec<std::fs::DirEntry> = std::fs::read_dir(src)
            .map_err(|e| format!("Failed to read directory: {}", e))?
            .collect::<Result<_, _>>()
            .map_err(|e| format!("Failed to read directory entry: {}", e))?;
        std::fs::create_dir_all(dst).map_err(|e| format!("Failed to create directory: {}", e))?;
        for entry in entries {
            copy_tree(&entry.path(), &dst.join(entry.file_name()))?;
        }
    } else {
        std::fs::copy(src, dst).map_err(|e| format!("Failed to copy file: {}", e))?;
    }
    Ok(())
}

/// 旧根目录里哪些条目是 SayIt 的模型。迁移只动这些。
///
/// 用户可以把模型目录设成 Documents 这类普通文件夹，里面的其他东西不归我们管
/// （issue #119：原实现把整个 Documents 搬进了新目录）。判据：目录名是 catalog 里的 id，
/// 或者目录里有下载时写的 meta.json 且 id 与目录名一致（覆盖已从 catalog 下架的模型）。
fn model_entries_to_migrate(root: &Path) -> Vec<String> {
    let catalog_ids: Vec<String> = catalog::get_available_models().into_iter().map(|m| m.id).collect();
    let Ok(entries) = std::fs::read_dir(root) else {
        return vec![];
    };
    let mut ids: Vec<String> = entries
        .flatten()
        .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
        .filter_map(|e| e.file_name().to_str().map(str::to_string))
        .filter(|name| downloader::is_valid_model_id(name))
        .filter(|name| catalog_ids.contains(name) || downloader::meta_json_id_matches(&root.join(name), name))
        .collect();
    ids.sort();
    ids
}

enum MovedModel {
    /// 同盘 rename，回滚就是 rename 回去。
    Renamed { src: std::path::PathBuf, dst: std::path::PathBuf },
    /// 跨盘复制，源还在；全部成功后才删源，失败时删掉目标。
    Copied { src: std::path::PathBuf, dst: std::path::PathBuf },
}

fn move_one_model(src: &Path, dst: &Path) -> Result<MovedModel, String> {
    if std::fs::rename(src, dst).is_ok() {
        return Ok(MovedModel::Renamed { src: src.to_path_buf(), dst: dst.to_path_buf() });
    }
    // 先复制到临时名再改名：复制到一半失败时，新目录里不会留下一个"看着像模型"的残缺目录
    // （下次迁移见到同名目录会跳过，残缺的那份就永远替掉了完整的那份）。
    let name = dst.file_name().and_then(|n| n.to_str()).unwrap_or("model");
    let staging = dst.with_file_name(format!("{}.sayit-migrating", name));
    let _ = std::fs::remove_dir_all(&staging);
    if let Err(e) = copy_path_recursive(src, &staging) {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(e);
    }
    if let Err(e) = std::fs::rename(&staging, dst) {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(format!("Failed to finalize moved model: {}", e));
    }
    Ok(MovedModel::Copied { src: src.to_path_buf(), dst: dst.to_path_buf() })
}

/// 把旧根目录里的模型移到新根目录，只动 `model_entries_to_migrate` 认出来的条目。
/// 目标已有同名模型则跳过（不覆盖新目录已有内容）。
/// 任何一个失败就把已经移过去的全部撤回，调用方据此不切换生效路径，用户的模型不会散在两处。
fn migrate_models(from: &Path, to: &Path) -> Result<(), String> {
    let from_real = std::fs::canonicalize(from).map_err(|e| format!("Failed to resolve old directory: {}", e))?;
    let to_real = std::fs::canonicalize(to).map_err(|e| format!("Failed to resolve new directory: {}", e))?;
    if from_real == to_real {
        return Ok(());
    }
    let ids = model_entries_to_migrate(&from_real);
    for id in &ids {
        if to_real.starts_with(from_real.join(id)) {
            return Err(format!("The new location is inside the model folder {}; choose another folder", id));
        }
    }

    let mut moved: Vec<MovedModel> = Vec::new();
    for id in &ids {
        let src = from_real.join(id);
        let dst = to_real.join(id);
        if dst.exists() {
            continue;
        }
        match move_one_model(&src, &dst) {
            Ok(m) => moved.push(m),
            Err(e) => {
                for m in moved.into_iter().rev() {
                    match m {
                        MovedModel::Renamed { src, dst } => {
                            if let Err(re) = std::fs::rename(&dst, &src) {
                                log::error!("[models-dir] rollback failed {} -> {}: {}", dst.display(), src.display(), re);
                            }
                        }
                        MovedModel::Copied { dst, .. } => {
                            let _ = std::fs::remove_dir_all(&dst);
                        }
                    }
                }
                log::warn!("[models-dir] migration of {} failed, rolled back: {}", id, e);
                return Err(e);
            }
        }
    }
    for m in moved {
        if let MovedModel::Copied { src, .. } = m {
            if let Err(e) = std::fs::remove_dir_all(&src) {
                log::warn!("[models-dir] copied but could not remove old copy {}: {}", src.display(), e);
            }
        }
    }
    log::info!("[models-dir] migrated {} model(s) {} -> {}", ids.len(), from_real.display(), to_real.display());
    Ok(())
}

/// 设置模型存储位置。
/// - `dir`：新目录（绝对路径）；传 None 或空串 = 恢复默认路径。
/// - `move_existing`：为 true 时把旧目录下已下载的模型一并移动到新目录。
///
/// 会校验新目录可创建且可写；随后更新进程内生效路径并持久化到设置，
/// 使重启后仍生效（main.rs 启动时会读取 `localAsr.modelsDir`）。
#[tauri::command]
pub async fn set_models_dir(
    storage: tauri::State<'_, Storage>,
    dir: Option<String>,
    move_existing: bool,
) -> Result<String, String> {
    let trimmed = dir
        .as_deref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let old_dir = downloader::models_dir();
    let new_dir = match &trimmed {
        Some(d) => std::path::PathBuf::from(d),
        None => downloader::default_models_dir(),
    };
    if !new_dir.is_absolute() {
        return Err(format!("Not an absolute path: {}", new_dir.display()));
    }

    // 迁移、切换生效路径和持久化必须作为一个整体与下载/删除互斥。
    let _storage_lease = if new_dir != old_dir {
        Some(downloader::acquire_model_storage()?)
    } else {
        None
    };

    // 目标与当前一致：仅确保持久化的设置与之同步，不做迁移。
    if new_dir != old_dir {
        let old_for_task = old_dir.clone();
        let new_for_task = new_dir.clone();
        // fs 操作（可能是跨盘大文件复制）放到阻塞线程池，避免占用异步运行时线程。
        tokio::task::spawn_blocking(move || -> Result<(), String> {
            std::fs::create_dir_all(&new_for_task)
                .map_err(|e| format!("Failed to create directory: {}", e))?;
            // 可写性探测
            let probe = new_for_task.join(".sayit_write_test");
            std::fs::write(&probe, b"ok").map_err(|e| format!("Directory is not writable: {}", e))?;
            let _ = std::fs::remove_file(&probe);
            if move_existing && old_for_task.exists() {
                migrate_models(&old_for_task, &new_for_task)?;
            }
            Ok(())
        })
        .await
        .map_err(|e| format!("Model migration task failed: {}", e))??;
    }

    // 更新进程内生效路径：自定义 → Some，恢复默认 → None
    downloader::set_custom_models_dir(trimmed.as_ref().map(|_| new_dir.clone()));

    // 持久化（重启后由 main.rs 读回）。恢复默认时存空串。
    let value = match &trimmed {
        Some(d) => serde_json::json!(d),
        None => serde_json::json!(""),
    };
    storage
        .set("localAsr.modelsDir", &value)
        .map_err(|e| format!("Failed to save setting: {}", e))?;

    Ok(new_dir.to_string_lossy().to_string())
}

#[cfg(test)]
mod migrate_tests {
    use super::*;
    use std::path::PathBuf;

    fn temp_root(label: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("sayit-migrate-{}-{}", label, uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    fn write(path: &Path, body: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, body).unwrap();
    }

    /// issue #119：模型目录原来是整个 Documents，改到 Documents\SayIt。
    /// 只能搬模型；用户的文档留在原处；不能出现 SayIt\SayIt 套娃。
    #[test]
    fn moving_into_a_subfolder_only_moves_models() {
        let docs = temp_root("issue119");
        write(&docs.join("report.docx"), "doc");
        write(&docs.join("Bookmarks").join("a.html"), "bm");
        write(&docs.join("sensevoice-small-gguf").join("m.gguf"), "w");
        let new_dir = docs.join("SayIt");
        std::fs::create_dir_all(&new_dir).unwrap();

        migrate_models(&docs, &new_dir).unwrap();

        assert!(docs.join("report.docx").is_file());
        assert!(docs.join("Bookmarks").join("a.html").is_file());
        assert!(!new_dir.join("report.docx").exists());
        assert!(!new_dir.join("Bookmarks").exists());
        assert!(!new_dir.join("SayIt").exists());
        assert!(new_dir.join("sensevoice-small-gguf").join("m.gguf").is_file());
        assert!(!docs.join("sensevoice-small-gguf").exists());
        let _ = std::fs::remove_dir_all(&docs);
    }

    /// 反方向（把子目录改回父目录）也要正常。
    #[test]
    fn moving_to_the_parent_folder_works() {
        let root = temp_root("parent");
        let old = root.join("SayIt");
        write(&old.join("qwen3-asr-0.6b-gguf").join("m.gguf"), "w");
        write(&root.join("keep.txt"), "x");

        migrate_models(&old, &root).unwrap();

        assert!(root.join("qwen3-asr-0.6b-gguf").join("m.gguf").is_file());
        assert!(!old.join("qwen3-asr-0.6b-gguf").exists());
        assert!(root.join("keep.txt").is_file());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn new_location_inside_a_model_folder_is_rejected_before_touching_anything() {
        let root = temp_root("inside-model");
        let model = root.join("sensevoice-small-gguf");
        write(&model.join("m.gguf"), "w");
        let new_dir = model.join("nested");
        std::fs::create_dir_all(&new_dir).unwrap();

        assert!(migrate_models(&root, &new_dir).is_err());
        assert!(model.join("m.gguf").is_file());
        assert!(!new_dir.join("sensevoice-small-gguf").exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    /// 已从 catalog 下架、但确实是我们下载的模型靠 meta.json 认领；
    /// 名字像模型 id 的普通文件夹不动。
    #[test]
    fn only_catalog_ids_or_matching_meta_json_count_as_models() {
        let root = temp_root("claim");
        write(&root.join("retired-model-gguf").join("meta.json"), r#"{"id":"retired-model-gguf"}"#);
        write(&root.join("photos").join("a.jpg"), "x");
        write(&root.join("lookalike-gguf").join("meta.json"), r#"{"id":"something-else"}"#);
        write(&root.join("parakeet-unified-en-0.6b-gguf").join("m.gguf.part"), "partial");

        let ids = model_entries_to_migrate(&root);
        assert_eq!(ids, vec!["parakeet-unified-en-0.6b-gguf".to_string(), "retired-model-gguf".to_string()]);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// 跨盘兜底的复制：目标在源里面要当场拒绝（原实现边读边写会无限套娃）。
    #[test]
    fn recursive_copy_into_its_own_subfolder_is_refused() {
        let root = temp_root("copy-self");
        write(&root.join("a.txt"), "a");
        write(&root.join("sub").join("b.txt"), "b");

        assert!(copy_path_recursive(&root, &root.join("sub").join("copy")).is_err());
        assert!(!root.join("sub").join("copy").exists());
        // 写法不同（带 ..）也要认出来
        assert!(copy_path_recursive(&root, &root.join("sub").join("..").join("copy2")).is_err());
        assert!(!root.join("copy2").exists());

        let elsewhere = temp_root("copy-ok");
        copy_path_recursive(&root, &elsewhere.join("copy")).unwrap();
        assert!(elsewhere.join("copy").join("sub").join("b.txt").is_file());

        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&elsewhere);
    }

    /// 复制失败时新目录里不能留下残缺的同名模型目录（否则下次迁移会跳过它）。
    #[test]
    fn failed_copy_leaves_no_partial_model_behind() {
        let root = temp_root("partial");
        let dst = root.join("new").join("sensevoice-small-gguf");
        std::fs::create_dir_all(dst.parent().unwrap()).unwrap();

        assert!(move_one_model(&root.join("missing"), &dst).is_err());
        assert!(!dst.exists());
        assert!(!dst.with_file_name("sensevoice-small-gguf.sayit-migrating").exists());
        let _ = std::fs::remove_dir_all(&root);
    }
}

/// 打开指定模型的存储目录（不存在则创建）
#[tauri::command]
pub fn open_model_folder(model_id: String) -> Result<String, String> {
    let dir = downloader::checked_model_dir(&model_id)?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("Failed to create directory: {}", e))?;
    let path = dir.to_string_lossy().to_string();
    #[cfg(target_os = "windows")]
    {
        let _ = std::process::Command::new("explorer").arg(&path).spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open").arg(&path).spawn();
    }
    #[cfg(target_os = "linux")]
    {
        let _ = std::process::Command::new("xdg-open").arg(&path).spawn();
    }
    Ok(path)
}
