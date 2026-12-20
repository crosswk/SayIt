// README 配图用的演示数据（?showcase）：比默认假数据更像一个真实用了一阵子的用户。
// 由 readme-shots.mjs 生成 docs/images/readme/*.png 时使用；界面改版后重跑那个脚本即可，不用手工截图。
// 文案按 ?lang 给中文或英文两套，免得英文截图里满屏中文。

const DAY = 24 * 3600e3

function at(daysAgo: number, hh: number, mm: number): number {
  const d = new Date(Date.now() - daysAgo * DAY)
  d.setHours(hh, mm, 0, 0)
  return d.getTime()
}

type Row = [daysAgo: number, hh: number, mm: number, asr: string, llm: string, app: string, extra?: Record<string, unknown>]

const ZH: Row[] = [
  [0, 16, 42, '嗯那个明天下午三点开会然后记得带上上周的报表', '明天下午三点开会，记得带上上周的报表。', '微信', { favorite: true }],
  [0, 16, 20, '帮我回一下客户就说合同我们周四之前发过去', '好的，合同我们会在周四之前发给您。', '企业微信'],
  [0, 15, 58, '这个函数在列表为空的时候会直接崩掉要先判断一下长度', '这个函数在列表为空时会直接崩溃，需要先判断长度。', 'Visual Studio Code'],
  [0, 15, 31, '有三件事第一修复登录的bug第二推到github第三告诉我结果', '有三件事：\n1. 修复登录的 Bug；\n2. 推送到 GitHub；\n3. 告诉我结果。', 'Cursor'],
  [0, 14, 47, '周报这周主要做了界面改版还有自动更新的测试', '本周主要完成了界面改版和自动更新的测试。', '飞书'],
  [0, 11, 12, 'okay let me check the deployment logs first', 'Okay, let me check the deployment logs first.', 'Slack'],
  [0, 10, 5, '把这段话改得正式一点发给客户', '请将这段内容调整得更正式一些，再发送给客户。', 'Outlook'],
  [1, 21, 36, '晚上记得买牛奶和鸡蛋', '晚上记得买牛奶和鸡蛋。', '备忘录'],
  [1, 18, 3, '会议纪要今天确定了下个版本的范围主要是快捷键合并和繁简统一', '会议纪要：今天确定了下个版本的范围，主要是快捷键合并和繁简统一。', 'Notion', { favorite: true }],
  [1, 17, 25, '我觉得这个方案可以但是要先跟设计确认一下', '我觉得这个方案可行，但需要先和设计确认一下。', '钉钉'],
  [1, 15, 9, '', '', '', { isEmpty: true, failReasonCode: 'no_transcript' }],
  [1, 14, 40, '搜索一下上周的销售数据然后做成表格', '搜索上周的销售数据，并整理成表格。', 'Chrome'],
]

const EN: Row[] = [
  [0, 16, 42, 'um so the meeting is tomorrow at three and bring last weeks report', 'The meeting is tomorrow at 3 PM. Please bring last week\'s report.', 'Slack', { favorite: true }],
  [0, 16, 20, 'tell the client we will send the contract before thursday', 'We will send the contract before Thursday.', 'Outlook'],
  [0, 15, 58, 'this function crashes when the list is empty we need to check the length first', 'This function crashes when the list is empty; we need to check the length first.', 'Visual Studio Code'],
  [0, 15, 31, 'three things first fix the login bug second push to github third tell me the result', 'Three things:\n1. Fix the login bug.\n2. Push to GitHub.\n3. Tell me the result.', 'Cursor'],
  [0, 14, 47, 'this week i mostly worked on the ui redesign and testing auto update', 'This week I mostly worked on the UI redesign and testing auto-update.', 'Notion'],
  [0, 11, 12, 'okay let me check the deployment logs first', 'Okay, let me check the deployment logs first.', 'Slack'],
  [0, 10, 5, 'can you make this sound more formal before i send it to the customer', 'Could you make this sound more formal before I send it to the customer?', 'Gmail'],
  [1, 21, 36, 'remember to buy milk and eggs tonight', 'Remember to buy milk and eggs tonight.', 'Notes'],
  [1, 18, 3, 'meeting notes we agreed on the scope for the next release mainly the shortcut merge', 'Meeting notes: we agreed on the scope for the next release, mainly the shortcut merge.', 'Notion', { favorite: true }],
  [1, 17, 25, 'i think the plan works but lets check with design first', 'I think the plan works, but let\'s check with design first.', 'Teams'],
  [1, 15, 9, '', '', '', { isEmpty: true, failReasonCode: 'no_transcript' }],
  [1, 14, 40, 'look up last weeks sales numbers and put them in a table', 'Look up last week\'s sales numbers and put them in a table.', 'Chrome'],
]

function history(lang: string) {
  const rows = lang === 'en' ? EN : ZH
  return rows.map(([d, hh, mm, asr, llm, app, extra = {}], i) => ({
    id: `s${i}`,
    timestamp: at(d, hh, mm),
    asrText: asr,
    llmText: llm,
    asrMs: 300 + ((i * 97) % 400),
    llmMs: 450 + ((i * 131) % 500),
    durationSec: 2 + ((i * 1.7) % 9),
    charCount: llm.length,
    appName: app,
    workMode: 'cloud_api',
    asrProvider: 'doubao',
    aiProvider: 'deepseek',
    aiModel: 'deepseek-flash',
    aiSource: 'custom',
    aiStatus: llm ? 'applied' : undefined,
    ...extra,
  }))
}

const checked = (latencyMs: number, audioSec?: number) => ({ ok: true, at: Date.now() - 3600e3, latencyMs, audioSec })

const asr = (id: string, provider: string, model: string, latencyMs: number) => ({
  id, provider, name: '', apiUrl: '', protocol: 'auto', model, apiKey: 'x', appId: '', console: 'new', otherKey: '',
  workspaceId: '', omniPrompt: '', check: checked(latencyMs, 5.2),
})

const ai = (id: string, provider: string, apiUrl: string, model: string, latencyMs: number) => ({
  id, provider, apiUrl, apiKey: 'x', model, check: checked(latencyMs),
})

// 与 src-tauri/src/models/catalog.rs 的 get_available_models 同序同值（体积、评级、内存），
// 本地模式页显示的就是这份清单；那边增删模型时这里跟着改。
const localModel = (id: string, name: string, description: string, size: number, speed: number, accuracy: number, memory_mb: number, languages_label: string, extra: Record<string, unknown> = {}) => ({
  id, name, description, model_type: 'gguf', total_size_bytes: size, languages: ['zh', 'en'], languages_label,
  sources: [{ source: 'HuggingFace Mirror', files: [] }, { source: 'HuggingFace', files: [] }],
  speed, accuracy, memory_mb, recommended: false, featured: false, quant: '', ...extra,
})
const LOCAL_MODELS = [
  localModel('parakeet-unified-en-0.6b-gguf', 'Parakeet Unified EN', '英文最快也最准，仅支持英文', 477_274_496, 9, 9, 900, '英语'),
  localModel('sensevoice-small-gguf', 'SenseVoice Small', '速度极快，日常首选', 252_684_608, 8.5, 7, 350, '中英日韩粤', { recommended: true, featured: true }),
  localModel('nemotron-asr-streaming-0.6b-gguf', 'Nemotron 3.5 ASR', '语种最全，适合多语言混用', 495_831_520, 8, 7.5, 1050, '32 语种'),
  localModel('funasr-nano-2512-gguf', 'Fun-ASR Nano', '又快又准，中文口述的性价比之选', 891_270_912, 7.5, 8.8, 1400, '中英日', { featured: true }),
  localModel('qwen3-asr-0.6b-gguf', 'Qwen3-ASR 0.6B', '较快，多语种的轻量之选', 850_423_456, 7, 8.5, 1500, '30+ 语种'),
  localModel('qwen3-asr-1.7b-q4-gguf', 'Qwen3-ASR 1.7B', '很准，高精度档的提速版', 1_319_830_496, 4.5, 8.8, 2300, '30+ 语种'),
  localModel('qwen3-asr-1.7b-gguf', 'Qwen3-ASR 1.7B 高精度', '最准，但明显更慢', 1_517_290_464, 4, 9, 2600, '30+ 语种', { featured: true }),
]
const downloaded = (id: string) => {
  const m = LOCAL_MODELS.find((x) => x.id === id)!
  return { id, name: m.name, model_type: m.model_type, total_size_bytes: m.total_size_bytes, path: `C:/models/${id}`, complete: true }
}

/** mode：地址里显式给了 ?mode= 就用它（README 的语音引擎那张图要本地模式），否则云 API 模式。 */
export function applyShowcase(store: Record<string, unknown>, mock: Record<string, unknown>, lang: string, mode?: string | null): void {
  const h = history(lang)
  mock.history_list = h
  mock.history_count = h.length
  mock.list_available_models = LOCAL_MODELS
  mock.list_downloaded_models = ['sensevoice-small-gguf', 'funasr-nano-2512-gguf', 'qwen3-asr-1.7b-gguf'].map(downloaded)
  store['localAsr.modelId'] = 'funasr-nano-2512-gguf'
  // 反馈、诊断这些会先读一次运行环境，拿到 null 就直接报「网络错误」，官网演示里很难看
  mock.get_client_runtime_info = {
    userId: 'demo', userName: 'demo', deviceId: 'demo', hostname: 'demo-pc', clientVersion: '0.2.8',
    platform: 'windows', arch: 'x86_64', osVersion: 'Windows 11', localIp: '127.0.0.1', systemLocale: lang, cpuCores: 8, memoryMb: 16384,
  }
  store.workMode = mode || 'cloud_api'
  store.stats = { totalDurationSec: 14 * 3600 + 53 * 60, totalChars: 196_000 }
  store['cloudAsr.profiles'] = [
    asr('a1', 'doubao', 'Doubao-Seed-ASR-2.0', 620),
    asr('a2', 'qwen', 'qwen-audio-3.1-asr-flash-streaming', 512),
    asr('a3', 'qwen', 'qwen3-asr-flash', 526),
    asr('a4', 'openai', 'gpt-transcribe', 1040),
    asr('a5', 'google', 'gemini-3.5-transcribe', 1310),
  ]
  store['cloudAsr.activeProfileId'] = 'a1'
  store['cloudAi.profiles'] = [
    ai('p1', 'deepseek', 'https://api.deepseek.com/v1', 'deepseek-flash', 385),
    ai('p2', 'qwen', 'https://dashscope.aliyuncs.com/compatible-mode/v1', 'qwen3.6-flash', 423),
    ai('p3', 'doubao', 'https://ark.cn-beijing.volces.com/api/v3', 'doubao-seed-2-0-lite-260215', 1120),
    ai('p4', 'mimo', 'https://api.xiaomimimo.com/v1', 'mimo-v2.5', 942),
    ai('p5', 'zhipu', 'https://open.bigmodel.cn/api/paas/v4', 'glm-4.7-flash', 610),
    ai('p6', 'groq', 'https://api.groq.com/openai/v1', 'openai/gpt-oss-20b', 1210),
  ]
  store['cloudAi.activeProfileId'] = 'p1'
}
