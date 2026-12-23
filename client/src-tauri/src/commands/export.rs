use serde::Deserialize;
use std::fs;
use std::io::Write;
use tauri::Emitter;

#[derive(Deserialize)]
pub struct TextExportPayload {
    #[serde(rename = "defaultPath")]
    pub default_path: String,
    pub content: String,
    #[allow(dead_code)]
    pub filters: Option<Vec<ExportFilter>>,
}

#[derive(Deserialize)]
#[allow(dead_code)]
pub struct ExportFilter {
    pub name: String,
    pub extensions: Vec<String>,
}

#[derive(Deserialize)]
pub struct ExportBundlePayload {
    #[serde(rename = "defaultPath")]
    pub default_path: String,
    pub files: Vec<ExportFile>,
}

#[derive(Deserialize)]
pub struct ExportFile {
    pub name: String,
    pub content: String,
}

/// 导出命令会把前端给的内容写到前端给的路径上。内容和位置都由前端决定，
/// 这里至少把扩展名钉死，免得被拿来往开机启动目录之类的地方写 .bat / .exe。
fn check_export_extension(path: &std::path::Path, allowed: &[&str]) -> Result<(), String> {
    if crate::path_guard::has_extension(path, allowed) {
        Ok(())
    } else {
        Err(format!("Export file must end with .{}", allowed.join(" / .")))
    }
}

#[tauri::command]
pub fn save_text_export(payload: TextExportPayload) -> Result<Option<String>, String> {
    let path = std::path::PathBuf::from(&payload.default_path);
    check_export_extension(&path, &["json", "csv", "txt", "md"])?;
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    fs::write(&path, &payload.content).map_err(|e| e.to_string())?;
    let abs = fs::canonicalize(&path).unwrap_or(path);
    let abs_str = abs.to_string_lossy().to_string();
    let clean = abs_str.strip_prefix(r"\\?\").unwrap_or(&abs_str).to_string();
    Ok(Some(clean))
}

/// 把应用自带的分享图存到用户在保存对话框里选的位置。
#[tauri::command]
pub fn save_image_export(path: String, image_base64: String) -> Result<(), String> {
    use base64::{engine::general_purpose::STANDARD, Engine};
    let path = std::path::PathBuf::from(path);
    check_export_extension(&path, &["jpg", "jpeg"])?;
    let bytes = STANDARD.decode(&image_base64).map_err(|e| e.to_string())?;
    // 扩展名是图片还不够：内容也得真是 JPEG，免得这个命令能写任意文件
    if !bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Err("Not a JPEG image".into());
    }
    fs::write(&path, bytes).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn save_export_bundle(payload: ExportBundlePayload) -> Result<Option<String>, String> {
    let path = std::path::PathBuf::from(&payload.default_path);
    check_export_extension(&path, &["zip"])?;
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }

    let file = fs::File::create(&path).map_err(|e| e.to_string())?;
    let mut zip = zip::ZipWriter::new(file);
    let options = zip::write::FileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);

    for item in &payload.files {
        zip.start_file(&item.name, options).map_err(|e| e.to_string())?;
        zip.write_all(item.content.as_bytes()).map_err(|e| e.to_string())?;
    }

    zip.finish().map_err(|e| e.to_string())?;
    let abs = fs::canonicalize(&path).unwrap_or(path);
    let abs_str = abs.to_string_lossy().to_string();
    let clean = abs_str.strip_prefix(r"\\?\").unwrap_or(&abs_str).to_string();
    Ok(Some(clean))
}

/// 完整导出：JSON 文件 + 音频目录，带进度事件
#[derive(Deserialize)]
pub struct FullExportPayload {
    #[serde(rename = "defaultPath")]
    pub default_path: String,
    pub files: Vec<ExportFile>,
}

#[derive(serde::Serialize, Clone)]
struct ExportProgress {
    current: usize,
    total: usize,
    filename: String,
}

#[tauri::command]
pub async fn save_full_export(
    app: tauri::AppHandle,
    payload: FullExportPayload,
) -> Result<Option<String>, String> {
    let out_path = std::path::PathBuf::from(&payload.default_path);
    check_export_extension(&out_path, &["zip"])?;
    if let Some(parent) = out_path.parent() {
        let _ = fs::create_dir_all(parent);
    }

    // 收集音频文件列表
    let audio_dir = dirs::data_local_dir()
        .unwrap_or_else(|| std::path::PathBuf::from("."))
        .join("com.sayit.app")
        .join("audio");

    let mut audio_files: Vec<std::path::PathBuf> = Vec::new();
    if audio_dir.exists() {
        if let Ok(entries) = fs::read_dir(&audio_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_file() {
                    audio_files.push(p);
                }
            }
        }
    }

    let total = payload.files.len() + audio_files.len();
    let json_files = payload.files;
    let app_handle = app.clone();

    // 在阻塞线程中执行 zip 打包
    tokio::task::spawn_blocking(move || {
        let file = fs::File::create(&out_path).map_err(|e| e.to_string())?;
        let mut zip = zip::ZipWriter::new(file);
        let text_opts = zip::write::FileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        let audio_opts = zip::write::FileOptions::default()
            .compression_method(zip::CompressionMethod::Stored); // 音频不压缩，速度快

        let mut current = 0usize;

        // 写入 JSON 文件
        for item in &json_files {
            current += 1;
            let _ = app_handle.emit("export-progress", ExportProgress {
                current, total, filename: item.name.clone(),
            });
            zip.start_file(&item.name, text_opts).map_err(|e| e.to_string())?;
            zip.write_all(item.content.as_bytes()).map_err(|e| e.to_string())?;
        }

        // 写入音频文件
        for audio_path in &audio_files {
            current += 1;
            let fname = audio_path.file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "unknown".into());
            let _ = app_handle.emit("export-progress", ExportProgress {
                current, total, filename: fname.clone(),
            });
            let zip_name = format!("audio/{}", fname);
            zip.start_file(&zip_name, audio_opts).map_err(|e| e.to_string())?;
            let bytes = fs::read(audio_path).map_err(|e| format!("Failed to read audio file {}: {}", fname, e))?;
            zip.write_all(&bytes).map_err(|e| e.to_string())?;
        }

        zip.finish().map_err(|e| e.to_string())?;
        let abs = fs::canonicalize(&out_path).unwrap_or(out_path);
        let abs_str = abs.to_string_lossy().to_string();
        let clean = abs_str.strip_prefix(r"\\?\").unwrap_or(&abs_str).to_string();
        Ok(Some(clean))
    })
    .await
    .map_err(|e| format!("Export task failed: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::{engine::general_purpose::STANDARD, Engine};

    #[test]
    fn save_image_export_only_writes_jpeg() {
        let dir = std::env::temp_dir().join(format!("sayit-share-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = |name: &str| dir.join(name).to_string_lossy().to_string();
        let jpeg = STANDARD.encode([0xFF, 0xD8, 0xFF, 0xE0, 1, 2]);

        assert!(save_image_export(path("a.jpg"), jpeg.clone()).is_ok());
        assert_eq!(fs::read(dir.join("a.jpg")).unwrap().len(), 6);
        assert!(save_image_export(path("a.bat"), jpeg).is_err());
        assert!(save_image_export(path("b.jpg"), STANDARD.encode(b"@echo off")).is_err());
        assert!(!dir.join("b.jpg").exists());
        let _ = fs::remove_dir_all(&dir);
    }
}
