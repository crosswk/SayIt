// 本地模型的「边说边出字」（流式实时字幕开着时用）。
//
// 目录里的模型（SenseVoice / Fun-ASR / Qwen3-ASR / Parakeet）都是整段识别的，没有
// 原生流式接口可用，所以这里在录音进行中反复识别「还没定稿的那一段」：
//
//   已定稿 | 未定稿（每隔一会儿整段重识别一次，结果当作临时文字上屏）
//
// - 未定稿的部分超过 STREAM_CHUNK_SEC、而且前面有停顿时，停顿之前的块定稿：识别
//   一次，之后不再重跑。重跑的长度因此有上限，长口述也不会越说越卡。
// - 机器跑不动整块时只切**预览**：上一次识别超过 TENTATIVE_BUDGET，并且未定稿部分已经有
//   SOFT_COMMIT_MIN_SEC，就在最后一个停顿处切一刀，之后每轮只重跑最后一句（见 `Progress`）。
//   SenseVoice 在核显上识别 10 s 要 561 ms、20 s 要 1146 ms，Qwen3-ASR 1.7B 20 s 要 4 s
//   （2026-12 实测），不切的话字幕要隔好几秒才动一下。快的机器不触发，行为不变。
//   预览的切口常落在句中的犹豫处，切口两边会多出句号、个别字认错，所以终稿不用它：
//   终稿始终按 STREAM_CHUNK_SEC 切，用户停顿时补一次整块识别，松键时直接复用。
// - 每次识别完歇这一轮耗时的一半（不少于 MIN_INTERVAL），推理最多占约三分之二的时间：
//   不和用户手上的程序抢满 CPU / 显卡，集显上单个任务也远离 Windows 2 秒看门狗。
//   原来歇满同样长（最多占一半），实测「说出一句到它上屏」平均要两次识别的时间，
//   上面的预算压住单次耗时之后，再歇满一倍就是白白多等。
// - 松键时只需识别最后一块；那一块的音频要是和最后一次临时识别完全相同（说完停了
//   一下才松键，这是常态），直接复用那次的结果，松键后几乎不用等。
//
// 最终结果和整段识别走同一套判据：先 VAD 确认有人声并裁掉首尾静音，再按停顿切块。
// 没定稿过的短口述（< STREAM_CHUNK_SEC）最终就是一整块，与不开实时字幕时结果相同。
// 长口述的块比整段识别的 30 s 短，块与块之间互相看不到上下文，切口两边的标点偶尔
// 会不一样；换来的是临时文字刷新得更勤、松键后等得更短。

use std::ops::Range;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter};
use transcribe_cpp::CancelToken;

use super::gguf_asr;
use super::local_asr::LocalAsrResult;
use super::local_vad;

const SR: usize = 16000;
/// 未定稿部分的最长时长。也是每次临时识别最多重跑的长度。
const STREAM_CHUNK_SEC: usize = 20;
/// 两次临时识别之间至少新到这么多音频，否则不值得重跑。
const MIN_NEW_AUDIO: usize = SR / 4;
/// 两次临时识别之间的最短间隔。
const MIN_INTERVAL: Duration = Duration::from_millis(300);
/// 一次预览识别的耗时预算。超过它说明未定稿部分对这台机器来说太长了，到停顿处就切预览。
/// 加上识别完歇的那一会儿，说出的话大约一秒内上屏。
const TENTATIVE_BUDGET: Duration = Duration::from_millis(500);
/// 未定稿部分短于这个长度时不切预览：短口述的字幕始终是整块识别的结果，
/// 和终稿一致，松键时不会跳一下。
const SOFT_COMMIT_MIN_SEC: usize = 6;
/// 切预览时，切出去的那块至少这么长。
const SOFT_COMMIT_MIN_PREFIX_SEC: usize = 3;

/// 前端监听的事件名。和云端流式的 `asr-partial` 分开，两边的会话互不串台。
pub const PARTIAL_EVENT: &str = "local-asr-partial";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PartialPayload {
    session_id: u64,
    text: String,
}

#[derive(Clone)]
struct EngineArgs {
    model_id: String,
    language: String,
    accelerator: String,
    gpu_device: String,
    /// 预览和终稿用同一份热词，终稿才能直接复用预览识别过的块。
    hotwords: Vec<String>,
}

#[derive(Default)]
struct Input {
    samples: Vec<f32>,
    finishing: bool,
    canceled: bool,
}

struct Shared {
    input: Mutex<Input>,
    wake: Condvar,
    /// 见 `PreviewGate`：松键时置位，剩下的预览识别跳过。
    stop_preview: AtomicBool,
    /// 正在做只为预览的识别。松键时只打断这种，终稿要用的识别让它跑完、直接复用。
    preview_busy: AtomicBool,
}

impl Shared {
    fn new() -> Self {
        Shared {
            input: Mutex::new(Input::default()),
            wake: Condvar::new(),
            stop_preview: AtomicBool::new(false),
            preview_busy: AtomicBool::new(false),
        }
    }
}

struct Active {
    id: u64,
    shared: Arc<Shared>,
    /// 打断正在跑的那次临时识别（松键 / 取消时用）。
    cancel: CancelToken,
    worker: JoinHandle<Result<String, String>>,
}

static ACTIVE: Mutex<Option<Active>> = Mutex::new(None);
static NEXT_ID: AtomicU64 = AtomicU64::new(1);

/// 识别一段音频。抽成 trait 是为了让定稿 / 复用的逻辑能不加载模型地测。
trait Decoder {
    fn decode(&mut self, samples: &[f32], cancel: Option<&CancelToken>) -> Result<String, String>;

    /// 给要进终稿的文字补标点（可能再识别一次），见 `gguf_asr::restore_punctuation`。
    fn finalize(&mut self, _samples: &[f32], text: String, _cancel: Option<&CancelToken>) -> Result<String, String> {
        Ok(text)
    }
}

struct EngineDecoder(EngineArgs);

impl Decoder for EngineDecoder {
    fn decode(&mut self, samples: &[f32], cancel: Option<&CancelToken>) -> Result<String, String> {
        let a = &self.0;
        gguf_asr::transcribe_cancellable(
            &a.model_id,
            &a.language,
            &a.accelerator,
            &a.gpu_device,
            &a.hotwords,
            samples,
            SR,
            cancel,
        )
    }

    fn finalize(&mut self, samples: &[f32], text: String, cancel: Option<&CancelToken>) -> Result<String, String> {
        let a = &self.0;
        gguf_asr::restore_punctuation(
            &a.model_id,
            &a.language,
            &a.accelerator,
            &a.gpu_device,
            &a.hotwords,
            samples,
            SR,
            text,
            cancel,
        )
    }
}

/// 定稿进度。区间都是整段录音里的绝对采样下标。
///
/// 两套切块，各管一件事：
/// - **终稿**按 STREAM_CHUNK_SEC 切（和整段识别同一套），`committed_*` 只记这套。
///   松键后的最终结果只由它决定，所以开不开实时字幕、机器快不快，终稿都一样准。
/// - **预览**只管字幕刷新得勤。机器跑不动整块时（上一次识别超过 TENTATIVE_BUDGET），
///   在未定稿块里的停顿处再切一刀，切出去的部分识别一次就不再重跑（`preview_*`），
///   之后每轮只重跑最后一句。预览的切口可能落在句中的犹豫处，切口两边会多出句号、
///   个别字认错（2026-12 用真实录音对比过），所以它只上屏，不进终稿。
/// - 用户停下来的时候（这一轮没有新的人声），顺手把整个未定稿块按终稿的切法识别一遍
///   （`consolidations`）：字幕换成准的版本，松键时终稿也直接复用，不用再等。
///
/// 每轮只拿到「未定稿那段」的音频（`region`，从 `committed_at` 开始），
/// 不必每次把整段录音复制一遍：五分钟的录音有 1900 万字节。
#[derive(Default)]
struct Progress {
    /// 这之前的音频已经定稿（终稿）。
    committed_at: usize,
    committed_text: String,
    /// 预览切口属于哪一个未定稿块（块的起点）；块变了预览就作废重来。
    preview_base: usize,
    /// 预览已经切到这里：[preview_base, preview_at) 的文字是 `preview_text`。
    preview_at: usize,
    preview_text: String,
    /// 识别过的块和结果。松键时、提前切出去的块、停顿时的整块识别都靠它复用。
    cache: Vec<(Range<usize>, String)>,
    /// 已经补过标点的块（最近一个就够：同一时刻只有一个未定稿块）。它在 `cache` 里的文字就是终稿。
    finalized: Option<Range<usize>>,
    /// 上次推给前端的文字，没变就不再推。
    last_emitted: String,
    /// VAD 累计耗时，只给收尾日志用：一轮里 VAD 和识别各占多少，决定该优化哪边。
    vad_time: Duration,
    /// 真正送进模型的次数（复用缓存的不算）。用来判断这一轮的耗时是不是识别花的。
    decodes: u32,
    /// 上一次预览识别超过了预算：下一轮到停顿处就切预览。
    over_budget: bool,
    /// 预览切了几刀、停顿时补了几次整块识别。收尾日志里看它们有没有生效。
    preview_cuts: u32,
    consolidations: u32,
    /// 测试用：替换 TENTATIVE_BUDGET。
    budget_override: Option<Duration>,
}

/// 缓存最多留这么多块。一轮最多用到四五个（定稿块、预览切口、尾句、整块）。
const CACHE_CAP: usize = 16;

/// 一轮里哪些识别只是为了预览：松键时可以打断，也可以跳过。
struct PreviewGate<'a> {
    /// 松键了：剩下的预览识别不再做。
    stop: &'a AtomicBool,
    /// 正在做预览识别。松键时据此决定要不要打断它。
    busy: &'a AtomicBool,
}

impl Progress {
    /// 识别一块；识别过的块直接复用结果。
    /// `region` 从 `base` 开始，`range` 是绝对下标。
    fn decode_chunk<D: Decoder>(
        &mut self,
        decoder: &mut D,
        base: usize,
        region: &[f32],
        range: Range<usize>,
        cancel: Option<&CancelToken>,
    ) -> Result<String, String> {
        if let Some((_, text)) = self.cache.iter().find(|(r, _)| *r == range) {
            return Ok(text.clone());
        }
        let text = decoder.decode(&region[range.start - base..range.end - base], cancel)?;
        self.decodes += 1;
        let committed_at = self.committed_at;
        self.cache.retain(|(r, _)| r.end > committed_at);
        if self.cache.len() >= CACHE_CAP {
            self.cache.remove(0);
        }
        self.cache.push((range, text.clone()));
        Ok(text)
    }

    /// 要进终稿的识别：识别完再补一次标点，结果写回缓存，同一块不会补第二次。
    fn decode_final<D: Decoder>(
        &mut self,
        decoder: &mut D,
        base: usize,
        region: &[f32],
        range: Range<usize>,
        cancel: Option<&CancelToken>,
    ) -> Result<String, String> {
        let text = self.decode_chunk(decoder, base, region, range.clone(), cancel)?;
        if self.finalized.as_ref() == Some(&range) {
            return Ok(text);
        }
        let text = decoder.finalize(&region[range.start - base..range.end - base], text, cancel)?;
        if let Some(hit) = self.cache.iter_mut().find(|(r, _)| *r == range) {
            hit.1 = text.clone();
        }
        self.finalized = Some(range);
        Ok(text)
    }

    /// 只为预览做的识别：松键了就不做，做的时候挂上 busy 标记。
    fn decode_preview<D: Decoder>(
        &mut self,
        decoder: &mut D,
        base: usize,
        region: &[f32],
        range: Range<usize>,
        cancel: &CancelToken,
        gate: &PreviewGate,
    ) -> Result<String, String> {
        // 先挂 busy 再看 stop，松键那边先置 stop 再看 busy（都用 SeqCst）：
        // 两边至少有一边看得到对方，不会出现「没跳过、也没被打断」的预览识别。
        gate.busy.store(true, Ordering::SeqCst);
        let r = if gate.stop.load(Ordering::SeqCst) {
            Err(gguf_asr::ABORTED.into())
        } else {
            self.decode_chunk(decoder, base, region, range, Some(cancel))
        };
        gate.busy.store(false, Ordering::SeqCst);
        r
    }

    /// 未定稿那段按停顿切块，区间换算成绝对下标。返回（块，人声段）。
    /// 用的是和整段识别同一套 VAD 与切块：先确认有人声，静音绝不送进模型。
    fn plan(
        &mut self,
        base: usize,
        region: &[f32],
    ) -> Result<(Vec<Range<usize>>, Vec<Range<usize>>), String> {
        let t0 = Instant::now();
        let segments = local_vad::detect_speech_segments(region, SR);
        self.vad_time += t0.elapsed();
        let segments = segments?;
        let chunks = local_vad::plan_chunks(region, &segments, STREAM_CHUNK_SEC * SR);
        let abs = |r: Range<usize>| r.start + base..r.end + base;
        Ok((
            chunks.into_iter().map(abs).collect(),
            segments.into_iter().map(abs).collect(),
        ))
    }

    /// 预览的切口：`span` 里最后一个停顿，返回（切出去那块的结尾，剩下那块的开头）。
    ///
    /// 停顿就是相邻两个人声段之间的空当。人声段两头各留了 0.45 s，相邻段的留白重叠时
    /// 已经并成一段，所以剩下来的空当都是一秒左右以上的停顿。取最后一个，剩下的那块
    /// 最短；切出去的那块太短（< SOFT_COMMIT_MIN_PREFIX_SEC）就不切。
    fn soft_cut(span: &Range<usize>, segments: &[Range<usize>]) -> Option<(usize, usize)> {
        let inside: Vec<&Range<usize>> = segments
            .iter()
            .filter(|s| s.end > span.start && s.end <= span.end)
            .collect();
        inside
            .windows(2)
            .rev()
            .map(|pair| (pair[0].end, pair[1].start))
            .find(|(end, next)| {
                end < next && *end > span.start && end - span.start >= SOFT_COMMIT_MIN_PREFIX_SEC * SR
            })
    }

    /// 录音中的一轮：定稿除最后一块以外的块，再更新最后一块的预览。
    /// `region` 必须从 `self.committed_at` 开始。返回要上屏的文字；None = 没有新结果。
    fn tick<D: Decoder>(
        &mut self,
        decoder: &mut D,
        region: &[f32],
        cancel: &CancelToken,
        gate: &PreviewGate,
    ) -> Result<Option<String>, String> {
        let base = self.committed_at;
        let (chunks, segments) = self.plan(base, region)?;
        let Some((open, done)) = chunks.split_last() else {
            return Ok(None);
        };
        for chunk in done {
            let text = self.decode_final(decoder, base, region, chunk.clone(), Some(cancel))?;
            gguf_asr::append_segment_text(&mut self.committed_text, &text);
            self.committed_at = chunk.end;
        }
        // 注意没有把 committed_at 挪到最后一块的开头：VAD 按 512 个采样一窗，起点一变，
        // 窗口对齐跟着变，算出来的边界会差几十个采样。起点不动，短口述的切块就与整段
        // 识别逐采样相同，松键时也才能认出「这一块刚识别过」。
        let open = open.clone();
        if self.preview_base != open.start || self.preview_at < open.start || self.preview_at > open.end {
            self.preview_base = open.start;
            self.preview_at = open.start;
            self.preview_text.clear();
        }

        // 跑不动整块：在停顿处切预览，切出去的部分之后不再重跑
        if self.over_budget && open.end - self.preview_at >= SOFT_COMMIT_MIN_SEC * SR {
            let span = self.preview_at..open.end;
            if let Some((end, next)) = Self::soft_cut(&span, &segments) {
                // 多半刚在停顿时识别过（那时它就是尾句），直接复用
                let text = self.decode_preview(decoder, base, region, span.start..end, cancel, gate)?;
                gguf_asr::append_segment_text(&mut self.preview_text, &text);
                self.preview_at = next;
                self.preview_cuts += 1;
            }
        }

        let tail = self.preview_at..open.end;
        let stitched = self.preview_at > open.start;
        let decodes_before = self.decodes;
        let t0 = Instant::now();
        let tail_text = if tail.is_empty() {
            String::new()
        } else if stitched {
            self.decode_preview(decoder, base, region, tail.clone(), cancel, gate)?
        } else {
            // 没切过：尾句就是整个未定稿块，松键时终稿要的正是它，不算预览
            self.decode_chunk(decoder, base, region, tail.clone(), Some(cancel))?
        };
        let decoded_now = self.decodes != decodes_before;
        if decoded_now {
            let budget = self.budget_override.unwrap_or(TENTATIVE_BUDGET);
            self.over_budget = t0.elapsed() >= budget;
        }

        let mut shown = self.preview_text.clone();
        gguf_asr::append_segment_text(&mut shown, &tail_text);
        // 停下来了（这一轮没有新的人声、这段话后面已经有静音）：补一次整块识别，
        // 字幕换成准的版本，预览从块尾接着切。松键时终稿直接复用这次的结果。
        let speech_closed = open.end < base + region.len();
        // 没切过预览时整块已经识别过，这里只是趁停顿把标点补上（多数模型什么都不做）。
        if !decoded_now && speech_closed {
            let whole = self.decode_final(decoder, base, region, open.clone(), Some(cancel))?;
            if stitched {
                self.preview_text = whole.clone();
                self.preview_at = open.end;
                self.consolidations += 1;
            }
            shown = whole;
        }

        let mut display = self.committed_text.clone();
        gguf_asr::append_segment_text(&mut display, &shown);
        if display == self.last_emitted {
            return Ok(None);
        }
        self.last_emitted = display.clone();
        Ok(Some(display))
    }

    /// 松键后的最终结果：已定稿的文字 + 剩下几块的识别结果（终稿的切法）。
    /// `region` 必须从 `self.committed_at` 开始。
    fn finish<D: Decoder>(&mut self, decoder: &mut D, region: &[f32]) -> Result<String, String> {
        let base = self.committed_at;
        let mut text = std::mem::take(&mut self.committed_text);
        if !region.is_empty() {
            for chunk in self.plan(base, region)?.0 {
                let part = self.decode_final(decoder, base, region, chunk, None)?;
                gguf_asr::append_segment_text(&mut text, &part);
            }
        }
        Ok(text)
    }
}

fn worker_loop(
    id: u64,
    app: Option<AppHandle>,
    shared: Arc<Shared>,
    cancel: CancelToken,
    decoder: impl Decoder,
) -> Result<String, String> {
    worker_loop_with_stats(id, app, shared, cancel, decoder).map(|(text, _)| text)
}

/// 一次会话的节奏统计。收尾日志打印它；真机基准测试直接读它。
#[derive(Debug, Default, Clone)]
struct StreamStats {
    /// 录音期间跑了几轮（含识别结果没变、没推前端的轮次）。
    ticks: u32,
    partials: u32,
    /// 各轮耗时之和与最大值（VAD + 识别）。
    tick_ms_total: u128,
    tick_ms_max: u128,
    /// 其中 VAD 占的部分（含收尾那次）。
    vad_ms: u128,
    /// 字幕滞后：一句话说出来到它出现在屏幕上要多久（不含前端 200 ms 的推流间隔）。
    /// 上一轮取完音频之后到的声音，要等这一轮识别完才上屏，所以
    /// 最坏 = 本轮出结果 − 上一轮取音频；平均按「到达时刻在两次取音频之间均匀分布」算。
    lag_ms_total: u128,
    lag_ms_max: u128,
    lag_samples: u32,
    /// 松键后到拿到最终结果的时间。
    final_ms: u128,
    /// 预览切了几刀（跑不动整块时）、停顿时补了几次整块识别。
    preview_cuts: u32,
    consolidations: u32,
}

impl StreamStats {
    fn avg_tick_ms(&self) -> u128 {
        self.tick_ms_total / u128::from(self.ticks.max(1))
    }
    fn avg_lag_ms(&self) -> u128 {
        self.lag_ms_total / u128::from(self.lag_samples.max(1))
    }
}

fn worker_loop_with_stats(
    id: u64,
    app: Option<AppHandle>,
    shared: Arc<Shared>,
    cancel: CancelToken,
    mut decoder: impl Decoder,
) -> Result<(String, StreamStats), String> {
    use crate::providers::diag;
    let mut progress = Progress::default();
    // 基准测试对照用：还原成「不切预览、歇满同样长」的旧节奏
    #[cfg(test)]
    let legacy = std::env::var("SAYIT_STREAM_LEGACY").is_ok();
    #[cfg(not(test))]
    let legacy = false;
    if legacy {
        progress.budget_override = Some(Duration::MAX);
    }
    let mut decoded_len = 0usize;
    let mut next_allowed = Instant::now();
    let mut stats = StreamStats::default();
    // 上一轮取音频的时刻：它之后到的声音最早也要这一轮才上屏
    let mut last_snap: Option<Instant> = None;

    loop {
        // 等到「新音频够多且到了间隔」或者「收尾 / 取消」
        let region = {
            let mut input = shared.input.lock().map_err(|e| e.to_string())?;
            loop {
                if input.canceled {
                    return Err(gguf_asr::ABORTED.into());
                }
                if input.finishing {
                    break None;
                }
                let now = Instant::now();
                let len = input.samples.len();
                let enough = len >= decoded_len + MIN_NEW_AUDIO;
                if enough && now >= next_allowed {
                    decoded_len = len;
                    break Some(input.samples[progress.committed_at.min(len)..].to_vec());
                }
                let wait = if enough {
                    next_allowed - now
                } else {
                    Duration::from_millis(500)
                };
                input = shared
                    .wake
                    .wait_timeout(input, wait)
                    .map_err(|e| e.to_string())?
                    .0;
            }
        };
        let Some(region) = region else { break };

        let t0 = Instant::now();
        stats.ticks += 1;
        let gate = PreviewGate { stop: &shared.stop_preview, busy: &shared.preview_busy };
        match progress.tick(&mut decoder, &region, &cancel, &gate) {
            Ok(Some(text)) => {
                stats.partials += 1;
                let now = Instant::now();
                if let Some(prev) = last_snap {
                    let worst = (now - prev).as_millis();
                    stats.lag_ms_total += (now - t0).as_millis() + (t0 - prev).as_millis() / 2;
                    stats.lag_ms_max = stats.lag_ms_max.max(worst);
                    stats.lag_samples += 1;
                }
                if stats.partials == 1 {
                    diag::log(
                        "local/stream",
                        "first_partial",
                        &format!(
                            "session={} audio_sec={:.1} decode_ms={}",
                            id,
                            decoded_len as f64 / SR as f64,
                            (now - t0).as_millis()
                        ),
                    );
                }
                if let Some(app) = &app {
                    let _ = app.emit(PARTIAL_EVENT, PartialPayload { session_id: id, text });
                }
            }
            Ok(None) => {}
            // 被松键 / 取消打断：回到上面，按收尾或取消处理
            Err(e) if e == gguf_asr::ABORTED => {}
            // 临时识别失败不中止会话：松键时还会再识别一次，那次的错误才算数
            Err(e) => log::warn!("[local/stream] partial decode failed session={}: {}", id, e),
        }
        last_snap = Some(t0);
        let spent = t0.elapsed();
        stats.tick_ms_total += spent.as_millis();
        stats.tick_ms_max = stats.tick_ms_max.max(spent.as_millis());
        // 歇这一轮耗时的一半：推理最多占约三分之二，给别的程序留出余量（见文件头）
        let rest = if legacy { spent } else { spent / 2 };
        next_allowed = Instant::now() + rest.max(MIN_INTERVAL);
    }

    let (total_len, region) = {
        let input = shared.input.lock().map_err(|e| e.to_string())?;
        if input.canceled {
            return Err(gguf_asr::ABORTED.into());
        }
        let len = input.samples.len();
        (len, input.samples[progress.committed_at.min(len)..].to_vec())
    };
    let t0 = Instant::now();
    let text = progress.finish(&mut decoder, &region)?;
    stats.final_ms = t0.elapsed().as_millis();
    stats.vad_ms = progress.vad_time.as_millis();
    stats.preview_cuts = progress.preview_cuts;
    stats.consolidations = progress.consolidations;
    diag::log(
        "local/stream",
        "finish",
        &format!(
            "session={} audio_sec={:.1} ticks={} partials={} tick_ms_avg={} tick_ms_max={} \
             vad_ms={} lag_ms_avg={} lag_ms_max={} preview_cuts={} consolidations={} final_ms={}",
            id,
            total_len as f64 / SR as f64,
            stats.ticks,
            stats.partials,
            stats.avg_tick_ms(),
            stats.tick_ms_max,
            stats.vad_ms,
            stats.avg_lag_ms(),
            stats.lag_ms_max,
            stats.preview_cuts,
            stats.consolidations,
            stats.final_ms
        ),
    );
    Ok((text, stats))
}

/// 松键：让工作线程收尾。只打断正在跑的预览识别；终稿要用的识别（已定稿的块、
/// 整个未定稿块）让它跑完，收尾时直接复用，打断了反而要从头再识别一遍。
fn request_finish(shared: &Shared, cancel: &CancelToken) {
    if let Ok(mut input) = shared.input.lock() {
        input.finishing = true;
    }
    shared.stop_preview.store(true, Ordering::SeqCst);
    shared.wake.notify_all();
    if shared.preview_busy.load(Ordering::SeqCst) {
        cancel.cancel();
    }
}

/// 叫停一个会话：置取消标志、打断正在跑的推理，线程留在后台自己退出。
fn abandon(active: Active) {
    if let Ok(mut input) = active.shared.input.lock() {
        input.canceled = true;
    }
    active.shared.wake.notify_all();
    active.cancel.cancel();
    // 不 join：正在跑的那次推理如果不支持中途打断，要等它跑完，别让调用方跟着等
    drop(active.worker);
}

fn take_if(id: u64) -> Option<Active> {
    let mut guard = ACTIVE.lock().ok()?;
    if guard.as_ref().is_some_and(|a| a.id == id) {
        guard.take()
    } else {
        None
    }
}

/// 开一个流式会话，返回会话 id。已有会话（上次没收尾的）直接作废。
#[tauri::command]
pub async fn local_stream_open(
    app: AppHandle,
    model_id: String,
    language: Option<String>,
    accelerator: Option<String>,
    gpu_device: Option<String>,
    hotwords: Option<Vec<String>>,
) -> Result<u64, String> {
    // model_id 会拼进路径，开线程前先挡掉非法值
    crate::models::downloader::checked_model_dir(&model_id)?;
    let args = EngineArgs {
        model_id,
        language: language.unwrap_or_else(|| "auto".into()),
        accelerator: accelerator.unwrap_or_else(|| "auto".into()),
        gpu_device: gpu_device.unwrap_or_default(),
        hotwords: hotwords.unwrap_or_default(),
    };
    let hotword_count = args.hotwords.len();
    let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
    let shared = Arc::new(Shared::new());
    let cancel = CancelToken::new();
    let worker = {
        let shared = Arc::clone(&shared);
        let cancel = cancel.clone();
        std::thread::Builder::new()
            .name(format!("local-asr-stream-{id}"))
            .spawn(move || worker_loop(id, Some(app), shared, cancel, EngineDecoder(args)))
            .map_err(|e| format!("Failed to start the local streaming worker: {e}"))?
    };
    let previous = {
        let mut guard = ACTIVE.lock().map_err(|e| e.to_string())?;
        guard.replace(Active { id, shared, cancel, worker })
    };
    if let Some(old) = previous {
        log::info!("[local/stream] session {} replaced by {}", old.id, id);
        abandon(old);
    }
    crate::providers::diag::log("local/stream", "open", &format!("session={id} hotwords={hotword_count}"));
    Ok(id)
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct FeedMeta {
    session_id: u64,
}

/// 追加一段 16 kHz Int16 LE PCM（二进制请求体，见 ipc_body）。
/// 会话已经不在（被新会话顶掉、已收尾）时返回 false，前端据此停止推流。
#[tauri::command]
pub async fn local_stream_feed(request: tauri::ipc::Request<'_>) -> Result<bool, String> {
    let (meta, pcm): (FeedMeta, Vec<u8>) = crate::ipc_body::split_framed(&request)?;
    let guard = ACTIVE.lock().map_err(|e| e.to_string())?;
    let Some(active) = guard.as_ref().filter(|a| a.id == meta.session_id) else {
        return Ok(false);
    };
    {
        let mut input = active.shared.input.lock().map_err(|e| e.to_string())?;
        if input.finishing || input.canceled {
            return Ok(false);
        }
        input.samples.extend(
            pcm.chunks_exact(2)
                .map(|c| i16::from_le_bytes([c[0], c[1]]) as f32 / 32768.0),
        );
    }
    active.shared.wake.notify_all();
    Ok(true)
}

/// 结束录音，等最终结果。`elapsed_ms` 是松键后等待的时间。
#[tauri::command]
pub async fn local_stream_finish(session_id: u64) -> Result<LocalAsrResult, String> {
    let active = take_if(session_id).ok_or_else(|| {
        format!("Local streaming session {session_id} is no longer active")
    })?;
    let start = Instant::now();
    request_finish(&active.shared, &active.cancel);
    let worker = active.worker;
    let text = tokio::task::spawn_blocking(move || worker.join())
        .await
        .map_err(|e| format!("Local streaming task failed: {e}"))?
        .map_err(|_| "Local streaming worker panicked".to_string())?
        .map_err(|e| crate::providers::diag::fail("local/stream", "finish", e))?;
    let elapsed_ms = start.elapsed().as_millis() as u64;
    if text.trim().is_empty() {
        crate::providers::diag::empty_result(
            "local/stream",
            "Streaming session finished without recognized speech",
        );
    } else {
        crate::providers::diag::ok("local/stream", elapsed_ms, text.chars().count());
    }
    Ok(LocalAsrResult { text, elapsed_ms })
}

/// 取消会话，不要结果。会话已经不在时什么都不做。
#[tauri::command]
pub fn local_stream_cancel(session_id: u64) {
    if let Some(active) = take_if(session_id) {
        abandon(active);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 不加载模型的解码器：返回块长度（秒，一位小数），记录调用次数。
    #[derive(Default)]
    struct FakeDecoder {
        calls: Vec<usize>,
    }

    impl Decoder for FakeDecoder {
        fn decode(&mut self, samples: &[f32], _cancel: Option<&CancelToken>) -> Result<String, String> {
            self.calls.push(samples.len());
            Ok(format!("[{}]", samples.len()))
        }
    }

    fn speech() -> Vec<f32> {
        let bytes = include_bytes!("../../resources/test_zh.wav");
        bytes[44..]
            .chunks_exact(2)
            .map(|c| i16::from_le_bytes([c[0], c[1]]) as f32 / 32768.0)
            .collect()
    }

    /// 英文测试音频（约 10.8 s）。文件头比标准 44 字节多一个 2 字节的扩展字段，data 从 46 开始。
    fn speech_en() -> Vec<f32> {
        let bytes = include_bytes!("../../resources/test_en.wav");
        assert_eq!(&bytes[38..42], b"data");
        bytes[46..]
            .chunks_exact(2)
            .map(|c| i16::from_le_bytes([c[0], c[1]]) as f32 / 32768.0)
            .collect()
    }

    /// 测试里按「整段录音的前 n 个采样」调用，换算成 Progress 要的未定稿区域。
    fn tick(p: &mut Progress, d: &mut FakeDecoder, audio: &[f32]) -> Option<String> {
        let region = &audio[p.committed_at.min(audio.len())..];
        let (stop, busy) = (AtomicBool::new(false), AtomicBool::new(false));
        p.tick(d, region, &CancelToken::new(), &PreviewGate { stop: &stop, busy: &busy }).unwrap()
    }

    fn finish(p: &mut Progress, d: &mut FakeDecoder, audio: &[f32]) -> String {
        let region = &audio[p.committed_at.min(audio.len())..];
        p.finish(d, region).unwrap()
    }

    /// 说一句、停 1 秒，重复到至少 `sec` 秒。
    fn speech_with_pauses(sec: usize) -> Vec<f32> {
        let s = speech();
        let mut out = Vec::new();
        while out.len() < sec * SR {
            out.extend_from_slice(&s);
            out.extend(std::iter::repeat(0.0).take(SR));
        }
        out
    }

    /// 补标点会多识别一次，所以只对终稿做：说话中的预览不补，停顿时补一次，松键时直接复用。
    #[test]
    fn punctuation_is_restored_once_at_a_pause_and_reused_on_finish() {
        #[derive(Default)]
        struct Punct(FakeDecoder, usize);
        impl Decoder for Punct {
            fn decode(&mut self, samples: &[f32], cancel: Option<&CancelToken>) -> Result<String, String> {
                self.0.decode(samples, cancel)
            }
            fn finalize(&mut self, _: &[f32], text: String, _: Option<&CancelToken>) -> Result<String, String> {
                self.1 += 1;
                Ok(text + "。")
            }
        }
        let audio = speech_with_pauses(1);
        let (mut d, mut p) = (Punct::default(), Progress::default());
        let (stop, busy) = (AtomicBool::new(false), AtomicBool::new(false));
        let gate = PreviewGate { stop: &stop, busy: &busy };
        let step = |p: &mut Progress, d: &mut Punct| p.tick(d, &audio, &CancelToken::new(), &gate).unwrap();
        assert!(!step(&mut p, &mut d).unwrap().ends_with('。'), "说话中的预览不该补标点");
        assert_eq!(d.1, 0);
        assert!(step(&mut p, &mut d).unwrap().ends_with('。'), "停顿时应该把标点补上屏");
        assert!(step(&mut p, &mut d).is_none(), "补过之后没有新内容，不该再推");
        assert_eq!(d.1, 1);
        let decodes = d.0.calls.len();
        assert!(p.finish(&mut d, &audio).unwrap().ends_with('。'));
        assert_eq!((d.1, d.0.calls.len()), (1, decodes), "松键时应该直接复用");

        // 说完立刻松键、没赶上停顿：收尾时补
        let (mut d, mut p) = (Punct::default(), Progress::default());
        step(&mut p, &mut d);
        assert!(p.finish(&mut d, &audio).unwrap().ends_with('。'));
        assert_eq!(d.1, 1);
    }

    #[test]
    fn short_dictation_reuses_last_partial_on_finish() {
        let audio = speech_with_pauses(1); // 一句话 + 1 s 静音
        let mut d = FakeDecoder::default();
        let mut p = Progress::default();
        let shown = tick(&mut p, &mut d, &audio);
        assert!(shown.is_some());
        assert_eq!(d.calls.len(), 1);
        // 松键时音频没变：最终结果直接复用，不再识别
        let text = finish(&mut p, &mut d, &audio);
        assert_eq!(d.calls.len(), 1, "音频没变时最终结果应复用临时识别");
        assert_eq!(Some(text), shown);
    }

    #[test]
    fn short_dictation_final_equals_single_chunk() {
        // 没定稿过的短口述：最终就是首尾裁掉静音后的一整块，与整段识别相同
        let audio = speech_with_pauses(8);
        let segments = local_vad::detect_speech_segments(&audio, SR).unwrap();
        let batch = local_vad::plan_chunks(&audio, &segments, 30 * SR);
        assert_eq!(batch.len(), 1);

        let mut d = FakeDecoder::default();
        let mut p = Progress::default();
        // 边录边识别几轮
        for end in [SR * 2, SR * 4, SR * 6] {
            tick(&mut p, &mut d, &audio[..end.min(audio.len())]);
        }
        let text = finish(&mut p, &mut d, &audio);
        assert_eq!(text, format!("[{}]", batch[0].end - batch[0].start));
    }

    #[test]
    fn long_dictation_commits_and_bounds_redecode() {
        let audio = speech_with_pauses(70);
        let mut d = FakeDecoder::default();
        let mut p = Progress::default();
        let mut end = SR;
        while end < audio.len() {
            tick(&mut p, &mut d, &audio[..end]);
            end += SR;
        }
        assert!(p.committed_at > 0, "70 s 的口述应该已经定稿过");
        // 每次重跑的长度都不超过上限
        assert!(d.calls.iter().all(|n| *n <= STREAM_CHUNK_SEC * SR));
        let committed = p.committed_text.clone();
        let text = finish(&mut p, &mut d, &audio);
        assert!(text.starts_with(&committed));
        assert!(text.len() > committed.len());
    }

    /// 跑不动的机器（每次识别都超预算）：预览在停顿处切开、少重跑很多，
    /// 但终稿和不切时逐字相同（终稿不用预览的切口）。停下来之后补过整块识别，
    /// 松键时不用再识别。
    #[test]
    fn slow_machine_cuts_preview_but_final_is_unchanged() {
        let audio = speech_with_pauses(30);
        let segments = local_vad::detect_speech_segments(&audio, SR).unwrap();
        let (mut d_slow, mut d_plain) = (FakeDecoder::default(), FakeDecoder::default());
        let mut slow = Progress { budget_override: Some(Duration::ZERO), ..Default::default() };
        let mut plain = Progress::default();
        let mut end = SR;
        while end < audio.len() {
            let shown = tick(&mut slow, &mut d_slow, &audio[..end]);
            tick(&mut plain, &mut d_plain, &audio[..end]);
            if let Some(shown) = shown {
                assert!(shown.starts_with(&slow.committed_text));
            }
            end += SR / 2;
        }
        assert!(slow.preview_cuts > 0, "超预算时应该切过预览");
        assert!(slow.consolidations > 0, "停顿时应该补过整块识别");
        // 预览切口都落在人声段之间的空当里，不切进话里。定稿之后 VAD 从新起点算，
        // 边界会差几十个采样（窗口对齐变了），所以留一个 VAD 窗口（512）的余量。
        assert!(
            !segments.iter().any(|s| s.start + 512 < slow.preview_at && slow.preview_at + 512 < s.end),
            "预览切口 {} 落在人声段里：{segments:?}",
            slow.preview_at
        );
        let total = |d: &FakeDecoder| d.calls.iter().sum::<usize>();
        assert!(
            total(&d_slow) * 10 < total(&d_plain) * 8,
            "切了预览却没少识别：{} vs {}",
            total(&d_slow),
            total(&d_plain)
        );
        // 说完停了一会儿再松键（常态）：再跑两轮，终稿直接复用整块识别
        tick(&mut slow, &mut d_slow, &audio);
        tick(&mut slow, &mut d_slow, &audio);
        tick(&mut plain, &mut d_plain, &audio);
        let before = d_slow.calls.len();
        let text_slow = finish(&mut slow, &mut d_slow, &audio);
        assert_eq!(d_slow.calls.len(), before, "停顿后松键不应再识别");
        let text_plain = finish(&mut plain, &mut d_plain, &audio);
        assert_eq!(text_slow, text_plain, "终稿不该因为切了预览而变化");
    }

    /// 跑不动也不切短口述的预览：未定稿部分不到 SOFT_COMMIT_MIN_SEC，始终整块识别。
    #[test]
    fn slow_machine_keeps_short_dictation_whole() {
        let s = speech();
        let mut audio = s.clone();
        audio.extend(std::iter::repeat(0.0).take(SR));
        audio.extend_from_slice(&s[..s.len() / 2]);
        assert!(audio.len() < SOFT_COMMIT_MIN_SEC * SR);
        let segments = local_vad::detect_speech_segments(&audio, SR).unwrap();
        let batch = local_vad::plan_chunks(&audio, &segments, 30 * SR);
        assert_eq!(batch.len(), 1);

        let mut d = FakeDecoder::default();
        let mut p = Progress { budget_override: Some(Duration::ZERO), ..Default::default() };
        let mut end = SR / 2;
        while end < audio.len() {
            tick(&mut p, &mut d, &audio[..end]);
            end += SR / 2;
        }
        let text = finish(&mut p, &mut d, &audio);
        assert_eq!(p.preview_cuts, 0);
        assert_eq!(text, format!("[{}]", batch[0].end - batch[0].start));
    }

    #[test]
    fn silence_produces_nothing() {
        let audio = vec![0.0; SR * 5];
        let mut d = FakeDecoder::default();
        let mut p = Progress::default();
        assert_eq!(tick(&mut p, &mut d, &audio), None);
        assert_eq!(finish(&mut p, &mut d, &audio), "");
        assert!(d.calls.is_empty(), "静音不应送进模型");
    }

    #[test]
    fn worker_finishes_and_cancels() {
        let shared = Arc::new(Shared::new());
        let cancel = CancelToken::new();
        let h = {
            let (s, c) = (Arc::clone(&shared), cancel.clone());
            std::thread::spawn(move || worker_loop(1, None, s, c, FakeDecoder::default()))
        };
        shared.input.lock().unwrap().samples.extend(speech_with_pauses(1));
        shared.wake.notify_all();
        std::thread::sleep(Duration::from_millis(50));
        shared.input.lock().unwrap().finishing = true;
        shared.wake.notify_all();
        let text = h.join().unwrap().unwrap();
        assert!(text.starts_with('['));

        let shared = Arc::new(Shared::new());
        let h = {
            let s = Arc::clone(&shared);
            std::thread::spawn(move || worker_loop(2, None, s, CancelToken::new(), FakeDecoder::default()))
        };
        shared.input.lock().unwrap().canceled = true;
        shared.wake.notify_all();
        assert_eq!(h.join().unwrap().unwrap_err(), gguf_asr::ABORTED);
    }

    /// 真实模型的节奏基准：各长度整段识别耗时、VAD 耗时，以及 40 s 实时喂入时
    /// 字幕多久动一下、松键后等多久。改节奏参数前后各跑一次对比。
    /// `SAYIT_TEST_MODELS=sensevoice-small-gguf:gpu,funasr-nano-2512-gguf:cpu`
    /// `cargo test --bins local_stream_bench -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn local_stream_bench() {
        if let Ok(dir) = std::env::var("SAYIT_TEST_MODELS_DIR") {
            crate::models::downloader::set_custom_models_dir(Some(dir.into()));
        }
        gguf_asr::init_backends();
        let list = std::env::var("SAYIT_TEST_MODELS")
            .unwrap_or_else(|_| "sensevoice-small-gguf:gpu,funasr-nano-2512-gguf:cpu".into());
        let sim_sec: usize = std::env::var("SAYIT_TEST_AUDIO_SEC").ok().and_then(|v| v.parse().ok()).unwrap_or(40);
        let english = std::env::var("SAYIT_BENCH_LANG").is_ok_and(|v| v == "en");
        let (audio, long_runs) = if english {
            // 英文那段本身 10.8 s、句间有自然停顿，再隔 1 s 重复
            let s = speech_en();
            let mut out = Vec::new();
            while out.len() < sim_sec * SR {
                out.extend_from_slice(&s);
                out.extend(std::iter::repeat(0.0).take(SR));
            }
            (out, Vec::new())
        } else {
            // 另一种说法：一口气说三句（约 9 s）才停 1.2 s，更像连续口述
            let s = speech();
            let mut out = Vec::new();
            while out.len() < sim_sec * SR {
                for _ in 0..3 {
                    out.extend_from_slice(&s);
                }
                out.extend(std::iter::repeat(0.0).take(SR * 6 / 5));
            }
            (speech_with_pauses(sim_sec), out)
        };

        let t = Instant::now();
        let _ = local_vad::detect_speech_segments(&audio[..20 * SR], SR).unwrap();
        eprintln!("[bench] vad 20s: {}ms", t.elapsed().as_millis());

        for item in list.split(',') {
            let (model_id, accel) = item.split_once(':').unwrap_or((item, "auto"));
            gguf_asr::preload(model_id, accel, "").expect("加载模型失败");
            let mut line = format!("[bench] {model_id} accel={accel} backend={:?} decode:", gguf_asr::current_backend());
            let mut texts = Vec::new();
            for sec in [3usize, 6, 9, 12, 20] {
                let pcm = &audio[..sec * SR];
                let first = gguf_asr::transcribe(model_id, "auto", accel, "", &[], pcm, SR).unwrap_or_default();
                texts.push(format!("[bench] {model_id} text {sec}s: {first}"));
                let mut runs: Vec<u128> = (0..3)
                    .map(|_| {
                        let t = Instant::now();
                        gguf_asr::transcribe(model_id, "auto", accel, "", &[], pcm, SR).unwrap();
                        t.elapsed().as_millis()
                    })
                    .collect();
                runs.sort();
                line += &format!(" {sec}s={}ms", runs[1]);
            }
            eprintln!("{line}");
            if std::env::var("SAYIT_BENCH_TEXTS").is_ok() {
                for t in &texts {
                    eprintln!("{t}");
                }
            }
            if std::env::var("SAYIT_BENCH_NO_STREAM").is_ok() {
                gguf_asr::unload();
                continue;
            }

            for (pattern, pcm) in [("short-pauses", &audio), ("long-runs", &long_runs)] {
                if !pcm.is_empty() {
                    let r = bench_stream(model_id, accel, pattern, pcm);
                    eprintln!(
                        "[bench] {model_id} {pattern} diff_chars={} punct stream={} batch={}",
                        char_distance(&r.text, &r.batch),
                        punct_count(&r.text),
                        punct_count(&r.batch)
                    );
                }
            }
            gguf_asr::unload();
        }
    }

    /// 读 16 kHz mono 16-bit WAV（按 data 块定位，兼容带扩展字段的文件头）。
    fn read_wav_file(path: &str) -> Vec<f32> {
        let bytes = std::fs::read(path).unwrap_or_else(|e| panic!("{path}: {e}"));
        let at = bytes.windows(4).position(|w| w == b"data").expect("no data chunk") + 8;
        bytes[at..]
            .chunks_exact(2)
            .map(|c| i16::from_le_bytes([c[0], c[1]]) as f32 / 32768.0)
            .collect()
    }

    /// 去掉标点和空白后的字符编辑距离：只看字有没有认错，标点另算。
    fn char_distance(a: &str, b: &str) -> usize {
        let keep = |s: &str| -> Vec<char> { s.chars().filter(|c| c.is_alphanumeric()).collect() };
        let (a, b) = (keep(a), keep(b));
        let mut prev: Vec<usize> = (0..=b.len()).collect();
        for (i, ca) in a.iter().enumerate() {
            let mut cur = vec![i + 1; b.len() + 1];
            for (j, cb) in b.iter().enumerate() {
                cur[j + 1] = (prev[j] + usize::from(ca != cb)).min(prev[j + 1] + 1).min(cur[j] + 1);
            }
            prev = cur;
        }
        prev[b.len()]
    }

    fn punct_count(s: &str) -> usize {
        s.chars().filter(|c| "，。！？、,.!?；;：:".contains(*c)).count()
    }

    /// 用户自己的录音跑一遍：节奏 + 流式最终结果和整段识别差多少字、标点差多少。
    /// 只在本机跑，录音不出机器；文字写到 SAYIT_BENCH_TEXT_OUT 指定的文件，终端只打数字。
    /// `SAYIT_BENCH_WAVS=a.wav;b.wav SAYIT_TEST_MODELS=... cargo test --bins local_stream_recordings -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn local_stream_recordings() {
        if let Ok(dir) = std::env::var("SAYIT_TEST_MODELS_DIR") {
            crate::models::downloader::set_custom_models_dir(Some(dir.into()));
        }
        gguf_asr::init_backends();
        let wavs = std::env::var("SAYIT_BENCH_WAVS").expect("SAYIT_BENCH_WAVS");
        let list = std::env::var("SAYIT_TEST_MODELS").expect("SAYIT_TEST_MODELS");
        let mut texts = String::new();
        for item in list.split(',') {
            let (model_id, accel) = item.split_once(':').unwrap_or((item, "auto"));
            gguf_asr::preload(model_id, accel, "").expect("加载模型失败");
            let mut tot = (0u128, 0u128, 0usize, 0usize, 0usize, 0usize, 0usize, 0u32);
            for wav in wavs.split(';').filter(|w| !w.is_empty()) {
                let audio = read_wav_file(wav);
                let name = std::path::Path::new(wav).file_stem().unwrap().to_string_lossy().to_string();
                let r = bench_stream(model_id, accel, &name, &audio);
                let dist = char_distance(&r.text, &r.batch);
                let len = r.batch.chars().filter(|c| c.is_alphanumeric()).count();
                eprintln!(
                    "[rec] {model_id} {name} {:.1}s lag_avg={} lag_max={} wait={} soft={} diff_chars={}/{} punct stream={} batch={}",
                    audio.len() as f64 / SR as f64,
                    r.stats.avg_lag_ms(),
                    r.stats.lag_ms_max,
                    r.wait_ms,
                    r.stats.preview_cuts,
                    dist,
                    len,
                    punct_count(&r.text),
                    punct_count(&r.batch)
                );
                texts += &format!("== {model_id} {name}\nbatch : {}\nstream: {}\n", r.batch, r.text);
                tot.0 += r.stats.avg_lag_ms();
                tot.1 = tot.1.max(r.stats.lag_ms_max);
                tot.2 += dist;
                tot.3 += len;
                tot.4 += punct_count(&r.text);
                tot.5 += punct_count(&r.batch);
                tot.6 += 1;
                tot.7 += r.stats.preview_cuts;
            }
            eprintln!(
                "[rec] {model_id} TOTAL files={} lag_avg_mean={} lag_max={} soft={} diff_chars={}/{} punct stream={} batch={}",
                tot.6,
                tot.0 / tot.6.max(1) as u128,
                tot.1,
                tot.7,
                tot.2,
                tot.3,
                tot.4,
                tot.5
            );
            gguf_asr::unload();
        }
        if let Ok(out) = std::env::var("SAYIT_BENCH_TEXT_OUT") {
            std::fs::write(out, texts).unwrap();
        }
    }

    struct BenchResult {
        stats: StreamStats,
        text: String,
        batch: String,
        wait_ms: u128,
    }

    /// 按 200 ms 一帧实时喂给流式会话，打印节奏统计，再和整段识别的文字并排打印。
    fn bench_stream(model_id: &str, accel: &str, pattern: &str, audio: &[f32]) -> BenchResult {
        let args = EngineArgs {
            model_id: model_id.into(),
            language: "auto".into(),
            accelerator: accel.into(),
            gpu_device: String::new(),
            hotwords: Vec::new(),
        };
        let shared = Arc::new(Shared::new());
        let cancel = CancelToken::new();
        let h = {
            let (s, c) = (Arc::clone(&shared), cancel.clone());
            std::thread::spawn(move || worker_loop_with_stats(7, None, s, c, EngineDecoder(args)))
        };
        for frame in audio.chunks(SR / 5) {
            shared.input.lock().unwrap().samples.extend_from_slice(frame);
            shared.wake.notify_all();
            std::thread::sleep(Duration::from_millis(200));
        }
        let t1 = Instant::now();
        request_finish(&shared, &cancel);
        let (text, s) = h.join().unwrap().unwrap();
        let wait_ms = t1.elapsed().as_millis();
        let segments = local_vad::detect_speech_segments(audio, SR).unwrap();
        let mut batch = String::new();
        for c in local_vad::plan_chunks(audio, &segments, 30 * SR) {
            let part = gguf_asr::transcribe(model_id, "auto", accel, "", &[], &audio[c], SR).unwrap();
            gguf_asr::append_segment_text(&mut batch, &part);
        }
        if std::env::var("SAYIT_BENCH_TEXTS").is_ok() {
            eprintln!("[bench] {model_id} {pattern} batch : {batch}\n[bench] {model_id} {pattern} stream: {text}");
        }
        eprintln!(
            "[bench] {model_id} {pattern} {}s: ticks={} partials={} tick_avg={}ms tick_max={}ms vad_total={}ms \
             lag_avg={}ms lag_max={}ms cuts={} consolidations={} final={}ms wait={}ms chars={}",
            audio.len() / SR,
            s.ticks,
            s.partials,
            s.avg_tick_ms(),
            s.tick_ms_max,
            s.vad_ms,
            s.avg_lag_ms(),
            s.lag_ms_max,
            s.preview_cuts,
            s.consolidations,
            s.final_ms,
            wait_ms,
            text.chars().count()
        );
        BenchResult { stats: s, text, batch, wait_ms }
    }

    /// 真实模型走一遍：边喂边出临时文字，最终结果与整段识别一致。
    /// 需要模型：`SAYIT_TEST_MODELS_DIR=<目录> cargo test --bins local_stream_real -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn local_stream_real_model_matches_batch() {
        if let Ok(dir) = std::env::var("SAYIT_TEST_MODELS_DIR") {
            crate::models::downloader::set_custom_models_dir(Some(dir.into()));
        }
        let model_id = std::env::var("SAYIT_TEST_MODEL").unwrap_or_else(|_| "sensevoice-small-gguf".into());
        gguf_asr::init_backends();
        let sec: usize = std::env::var("SAYIT_TEST_AUDIO_SEC").ok().and_then(|v| v.parse().ok()).unwrap_or(12);
        let audio = speech_with_pauses(sec);
        let args = EngineArgs {
            model_id: model_id.clone(),
            language: "auto".into(),
            accelerator: std::env::var("SAYIT_TEST_ACCEL").unwrap_or_else(|_| "auto".into()),
            gpu_device: String::new(),
            hotwords: Vec::new(),
        };
        gguf_asr::preload(&args.model_id, &args.accelerator, "").expect("加载模型失败");

        // 整段识别（与 local_transcribe 同一套 VAD + 切块）
        let t0 = Instant::now();
        let segments = local_vad::detect_speech_segments(&audio, SR).unwrap();
        let chunks = local_vad::plan_chunks(&audio, &segments, 30 * SR);
        let mut batch = String::new();
        for c in &chunks {
            let part = gguf_asr::transcribe(&args.model_id, "auto", &args.accelerator, "", &[], &audio[c.clone()], SR).unwrap();
            gguf_asr::append_segment_text(&mut batch, &part);
        }
        let batch_ms = t0.elapsed().as_millis();

        // 流式：按 200 ms 实时喂
        let shared = Arc::new(Shared::new());
        let cancel = CancelToken::new();
        let h = {
            let (s, c) = (Arc::clone(&shared), cancel.clone());
            std::thread::spawn(move || worker_loop(9, None, s, c, EngineDecoder(args)))
        };
        for frame in audio.chunks(SR / 5) {
            shared.input.lock().unwrap().samples.extend_from_slice(frame);
            shared.wake.notify_all();
            std::thread::sleep(Duration::from_millis(200));
        }
        let t1 = Instant::now();
        request_finish(&shared, &cancel);
        let streamed = h.join().unwrap().unwrap();
        let wait_ms = t1.elapsed().as_millis();
        eprintln!(
            "[stream-vs-batch] model={} backend={:?} threads_env={:?}\n  batch ({}ms): {}\n  stream (wait {}ms after release): {}",
            model_id,
            gguf_asr::current_backend(),
            std::env::var("SAYIT_ASR_THREADS").ok(),
            batch_ms,
            batch,
            wait_ms,
            streamed
        );
        if audio.len() <= STREAM_CHUNK_SEC * SR {
            assert_eq!(streamed, batch, "短口述的流式最终结果应与整段识别一致");
        } else {
            assert!(!streamed.trim().is_empty());
        }
        gguf_asr::unload();
    }
}
