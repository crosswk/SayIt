// ASR / AI 供应商的公共类型和 trait 定义

use serde::{Deserialize, Serialize};

/// ASR 识别结果
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AsrResult {
    pub text: String,
    /// 识别耗时（毫秒）
    pub elapsed_ms: u64,
}

/// AI 校对结果
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiResult {
    pub text: String,
    /// 校对耗时（毫秒）
    pub elapsed_ms: u64,
}

/// 连接测试结果
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TestResult {
    pub ok: bool,
    pub message: String,
    pub elapsed_ms: u64,
    /// 测试详情（模型名、发送的 prompt、回复内容等）
    #[serde(default)]
    pub detail: String,
}

/// ASR 供应商配置（前端传入）
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AsrProviderConfig {
    pub provider: String,
    #[serde(default)]
    pub api_key: String,
    #[serde(default)]
    pub app_id: String,
    /// 供应商特定的额外配置
    #[serde(default)]
    pub extra: serde_json::Value,
}

impl AsrProviderConfig {
    /// 用户指定的识别语种（ISO 639-1，如 `ur`）。`None` = 让服务端自动识别。
    ///
    /// 前端只在「云端识别语种」不是自动、且这家支持时才往 `extra.language` 里写（issue #102），
    /// 这里仍把空串和 `auto` 当成没设：Whisper 一类接口会把字面量 "auto" 当成一个不存在的语种。
    pub fn explicit_language(&self) -> Option<String> {
        self.extra
            .get("language")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty() && *s != "auto")
            .map(str::to_string)
    }
}

/// AI 供应商配置（前端传入）
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiProviderConfig {
    pub provider: String,
    #[serde(default)]
    pub api_url: String,
    #[serde(default)]
    pub api_key: String,
    #[serde(default)]
    pub model: String,
    /// 供应商特定的额外配置
    #[serde(default)]
    pub extra: serde_json::Value,
}

/// 云端转写请求（前端传入）
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CloudTranscribeRequest {
    /// base64 编码的 PCM Int16 音频。cloud_transcribe_raw 的参数里没有这一项（音频走二进制），由那边填上。
    #[serde(default)]
    pub audio_b64: String,
    pub sample_rate: u32,
    pub asr_config: AsrProviderConfig,
    /// 热词列表（豆包等供应商通过 request.context 直传）
    #[serde(default)]
    pub hotwords: Vec<String>,
}

/// 云端 AI 校对请求（前端传入）
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CloudPolishRequest {
    pub text: String,
    pub ai_config: AiProviderConfig,
    #[serde(default)]
    pub system_prompt: Option<String>,
    #[serde(default)]
    pub text_context: Option<TextContext>,
    /// 调用方知道输出会比输入长很多时给的字数估计（「让 AI 写提示词」：一句需求写出上千字），
    /// 用来定 max_tokens。不给就按输入长度估（ai_openai_compat::expected_output_chars）。
    #[serde(default)]
    pub output_chars_hint: Option<usize>,
}

/// Ephemeral editor context. It is accepted only for this one AI request and is never persisted.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct TextContext {
    #[serde(default)]
    pub source: String,
    #[serde(default, alias = "textBefore")]
    pub text_before: String,
    #[serde(default, alias = "selectedText")]
    pub selected_text: String,
    #[serde(default, alias = "textAfter")]
    pub text_after: String,
    #[serde(default, alias = "selectionTruncated")]
    pub selection_truncated: bool,
}
