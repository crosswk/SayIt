//! 父进程和引擎进程之间的协议。
//!
//! 一问一答：除了 `Cancel`，每个请求对应一个响应。每条消息是一帧
//! `[u32 json 长度][json][u32 pcm 字节数][pcm]`（小端；pcm 是 f32）。

use std::io::{self, Read, Write};
use std::path::PathBuf;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use crate::models::gguf_asr::GgufDevice;

/// 单段上限。坏掉的长度字段不能变成几个 G 的内存分配；1 小时 16 kHz f32 约 230 MB。
const MAX_SECTION_BYTES: usize = 512 << 20;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum Request {
    /// 注册计算后端并列出设备。显卡驱动初始化就崩的话，崩在这一步。
    Hello,
    Load {
        model_id: String,
        /// 模型根目录。用户可以改过，引擎进程不读设置，所以每次带上。
        models_dir: PathBuf,
        accelerator: String,
        gpu_device: String,
    },
    /// 后面跟着要识别的 PCM。
    Run {
        id: u64,
        language: String,
        hotwords: Vec<String>,
        sample_rate: usize,
    },
    /// 打断正在跑的那次 `Run`。没有响应。
    Cancel { id: u64 },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LoadedInfo {
    /// 实际绑定的后端（"cpu" / "Vulkan" / …）。
    pub backend: String,
    pub device: Option<String>,
    /// 这个模型要不要做补标点重试（见 `gguf_asr::restore_punctuation`）。
    pub punct_retry: bool,
}

impl LoadedInfo {
    pub fn on_gpu(&self) -> bool {
        !self.backend.to_lowercase().contains("cpu")
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum Response {
    Hello { devices: Vec<GgufDevice> },
    Loaded(LoadedInfo),
    Text(String),
    /// `Run` 被 `Cancel` 打断。
    Aborted,
    /// 普通错误（模型文件没有、语种不支持……），进程还能接着用。
    Error(String),
    /// 计算后端层面的错误（显卡设备丢失等），这个进程的后端不能再信。
    BackendError(String),
}

pub fn encode_message<T: Serialize>(message: &T, pcm: &[f32]) -> io::Result<Vec<u8>> {
    let json = serde_json::to_vec(message).map_err(io::Error::other)?;
    check_len(json.len())?;
    check_len(pcm.len() * 4)?;
    let mut frame = Vec::with_capacity(8 + json.len() + pcm.len() * 4);
    frame.extend_from_slice(&(json.len() as u32).to_le_bytes());
    frame.extend_from_slice(&json);
    frame.extend_from_slice(&((pcm.len() * 4) as u32).to_le_bytes());
    for sample in pcm {
        frame.extend_from_slice(&sample.to_le_bytes());
    }
    Ok(frame)
}

pub fn write_message<T: Serialize>(w: &mut impl Write, message: &T, pcm: &[f32]) -> io::Result<()> {
    w.write_all(&encode_message(message, pcm)?)?;
    w.flush()
}

/// 读一帧。帧开头之前就 EOF 返回 `Ok(None)`；读到一半断掉是错误。
pub fn read_message<T: DeserializeOwned>(r: &mut impl Read) -> io::Result<Option<(T, Vec<f32>)>> {
    let mut len = [0u8; 4];
    let mut filled = 0;
    while filled < len.len() {
        match r.read(&mut len[filled..]) {
            Ok(0) if filled == 0 => return Ok(None),
            Ok(0) => return Err(io::ErrorKind::UnexpectedEof.into()),
            Ok(n) => filled += n,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
            Err(e) => return Err(e),
        }
    }
    let json = read_body(r, len)?;
    let message = serde_json::from_slice(&json).map_err(io::Error::other)?;
    r.read_exact(&mut len)?;
    let bytes = read_body(r, len)?;
    if bytes.len() % 4 != 0 {
        return Err(io::Error::other("PCM section is not a whole number of f32 samples"));
    }
    let pcm = bytes
        .chunks_exact(4)
        .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
        .collect();
    Ok(Some((message, pcm)))
}

fn read_body(r: &mut impl Read, len: [u8; 4]) -> io::Result<Vec<u8>> {
    let len = u32::from_le_bytes(len) as usize;
    check_len(len)?;
    let mut buf = vec![0u8; len];
    r.read_exact(&mut buf)?;
    Ok(buf)
}

fn check_len(len: usize) -> io::Result<()> {
    if len > MAX_SECTION_BYTES {
        return Err(io::Error::other(format!("frame section too large: {len} bytes")));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn message_with_pcm_round_trips_and_clean_eof_is_none() {
        let pcm = [0.0f32, -1.0, 0.5, f32::MIN_POSITIVE];
        let mut buf = Vec::new();
        write_message(
            &mut buf,
            &Request::Run { id: 7, language: "zh".into(), hotwords: vec!["豆包".into()], sample_rate: 16000 },
            &pcm,
        )
        .unwrap();
        let mut reader = buf.as_slice();
        let (request, got): (Request, Vec<f32>) = read_message(&mut reader).unwrap().unwrap();
        assert!(matches!(request, Request::Run { id: 7, sample_rate: 16000, ref hotwords, .. } if hotwords == &["豆包"]));
        assert_eq!(got, pcm);
        assert!(read_message::<Request>(&mut reader).unwrap().is_none());
    }

    #[test]
    fn truncated_frame_is_an_error() {
        let mut buf = Vec::new();
        write_message(&mut buf, &Request::Hello, &[0.5; 4]).unwrap();
        for cut in [1, 3, 6, buf.len() - 1] {
            let mut reader = &buf[..cut];
            assert!(read_message::<Request>(&mut reader).is_err(), "cut at {cut}");
        }
    }

    #[test]
    fn oversized_length_is_rejected_before_allocating() {
        let mut reader: &[u8] = &u32::MAX.to_le_bytes();
        assert!(read_message::<Request>(&mut reader).is_err());
    }
}
