**简体中文** · [English](README.md)

<div align="center">

<img src="docs/images/readme/icon.png" width="80" height="80" alt="SayIt">

# SayIt

**免费开源的 AI 语音输入法，支持 Windows 和 Mac**

随口说，出色写。Typeless、Wispr Flow 的开源替代，免注册、不订阅。

按一下快捷键开始说话，再按一下结束；或者按住说，松开就停。整理好的文字自动输入到光标位置。

[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0-blue.svg)](./LICENSE)
[![Platform: Windows | macOS](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS-0078D6)](https://github.com/crosswk/SayIt/releases)

**[下载客户端](https://github.com/crosswk/SayIt/releases/latest)** · **[网页版体验](https://sayitapp.site)** · **[配置文档](docs/)**

**视频介绍：[我做了一个开源 AI 语音输入法——SayIt](https://www.bilibili.com/video/BV1JLTs6REPU/)**（B 站）

</div>

---

<div align="center">

<img src="docs/images/readme/hero-zh.webp" alt="SayIt 演示：在 Claude Code、Codex、Kiro 和 Amazon Quick 里口述需求，悬浮窗实时显示原话，说完后整理好的文字放进输入框">

*在 Claude Code、Codex、Kiro 这些软件里直接说。口头禅和改口自动整理掉，文字落在光标位置，不用切窗口、不用复制粘贴。*

</div>

---

## 动态演示

<div align="center">

<img src="docs/images/readme/race-zh.webp" alt="同一段话，左边一个键一个键打字，右边按两下右 Alt 说出来：75 秒对 22 秒">

*同一段话，打字 75 秒，说话 22 秒，而且说完已经分好了条目。*

<br>

<img src="docs/images/readme/rules-zh.webp" alt="同一句话，在微信里写成聊天回复，在 Codex 里整理成条理清楚的需求；再换成微信和 Outlook 邮件">

*不同软件不同写法：说一遍，微信里像聊天，Outlook 里是邮件，Codex 里把要求列清楚。*

<br>

<img src="docs/images/readme/context-zh.webp" alt="上下文感知：选中的文字按口述指令翻译、精简；没选中时参考上文的名字和序号接着写">

*上下文感知（默认关闭）：选中文字说一句指令就能翻译、精简、改语气；没选中就参考上文的名字和序号接着写。*

<br>

<img src="docs/images/readme/market-zh.webp" alt="模板市场：别人分享的润色模式点一下加进「我的润色模式」，自己的模式分享出去，审核后上架">

*模板市场：别人写好的点一下就能用，自己写的也能分享。*

</div>

---

## 界面预览

<div align="center">

<img src="docs/images/readme/home-zh.png" alt="SayIt 首页：口述统计与反馈入口">

*首页 — 口述时长、字数、节省的时间，以及带上最后一条转录的反馈入口*

<br>

<img src="docs/images/readme/voice-engine-zh.png" alt="语音引擎：本地 / 云 API / 服务器三种工作模式，下面是本地模式已下载的识别模型">

*语音引擎 — 在本地、云 API、服务器三种模式间切换。本地模式下载好模型，点卡片就能换用，有显卡会自动加速*

<br>

<img src="docs/images/readme/ai-cleanup-zh.png" alt="AI 整理：内置润色模式与按应用的提示词规则">

*AI 整理 — 内置润色模式全部可以改，还能按当前应用自动切换提示词*

<br>

<img src="docs/images/readme/ai-providers-zh.png" alt="AI 服务：模型卡片上带实测响应耗时">

*AI 服务 — 用你自己的密钥，支持任意 OpenAI 兼容接口，可以一次测完所有卡片的延迟*

<br>

<img src="docs/images/readme/history-zh.png" alt="历史记录：可搜索，展开后可见 ASR 原文、耗时与回放">

*历史记录 — 全部存在本地、可搜索。展开一条能看到 ASR 原文、各段耗时、音频回放和重新识别*

<br>

<img src="docs/images/readme/appearance-zh.png" alt="外观设置：应用主题、波形主题、悬浮窗长度与流式字幕预览">

*外观 — 三套应用主题、波形样式、悬浮窗长度，以及边说边出字的流式实时字幕*

</div>

---

## 为什么做 SayIt

在 AI 时代，模型的输出 Token 速度越来越快，人却受限于打字速度。特别是和 AI 对话时，说话是非常自然和高效的方式。

我最开始用的是 Typeless，体验确实很好，Typeless 也开启了全民 VibeCoding 语音输入法的时代😁。但用了一段时间发现：价格太贵，AI 润色的 Prompt 不能自定义，有时候我并不想要那么格式化的整理，Typeless 的 AI 整理功能相对激进。

看了一下市面上其他 VibeCoding 出来的语音输入工具，大部分都是个人使用为主，很少有面向团队和企业内部使用的。所以我想做一个既适合个人使用，又可以给团队和企业内部部署的语音输入工具——Prompt 完全可控，部署方式灵活，数据流向透明。

语音输入的核心就两个技术：**语音识别（ASR）** 和 **AI 文本润色**。我基本上测试了市面上开源和闭源的各大语音识别模型，个人大体排名是：

> **豆包 > Typeless ≈ Qwen3-ASR > FunASR-Nano2512 >= FireRedASR2 > Whisper**

中文语音识别，豆包实际测试效果非常好，用手机上的豆包输入法就能很好地感受出来。豆包悄悄话的识别是断层领先的——我很多场景都是小声说话，毕竟工位上也不太好和 AI 大声聊天。

SayIt 后端部署使用的是 Qwen3-ASR，效果仅次于豆包，开源模型里算是最好的选择。如果是自己部署后端在公司内部使用，我使用 vLLM 为 Qwen-ASR 的推理速度做了优化，能够更快的进行推理识别。

> 我大大低估了 VibeCoding 想要产品化的难度。这个软件最初的形态大概 2~3 天就弄出来了，但想要公开给大家使用，耗费了 x50 倍的时间和精力。软件叫什么名字、Logo 怎么设计、前端样式是否好看、用户如何提交反馈、如何捕获报错信息、服务器端多用户多并发、如何加快识别速度……每一个场景都是可以持续优化。

这是一个开源项目，我没有准备用它盈利。做这个纯粹是我个人对语音输入的需求很强，而且现在 AI 极大地放大了个人的能力。如果你觉得这个产品好用，可以点一个 ⭐ Star，这会激励我继续维护这个项目，或者在软件主页给我反馈。

## 下载使用

**下载客户端就能用语音输入，不用配置。想要 AI 整理，再填一个自己的 API Key。**

[下载最新版](https://github.com/crosswk/SayIt/releases/latest)：Windows 10 / 11 下载 `SayIt_<版本>_x64-setup.exe`；Mac 下载 `SayIt_<版本>_arm64.dmg`，需要 Apple 芯片和 macOS 14 及以上。

安装后默认连接我提供的公共服务器，只做语音识别，免费。要用 AI 整理，在新手引导里选一家服务商（比如 DeepSeek）、粘贴 API Key 就行，也可以跳过，以后在「AI 服务」里添加。没有配置时，插入的是识别原文。

也可以先通过 [网页版 Demo](https://sayitapp.site) 快速体验 ASR 的识别速度和效果，无需安装任何东西。

### Mac 第一次打开

Mac 版有签名，但没有经过苹果公证，第一次打开要手动放行一次：

1. 打开 dmg，把 SayIt 拖进「应用程序」。别直接在 dmg 里运行，否则自动更新装不上。
2. 在「应用程序」里打开 SayIt，系统提示无法验证开发者时点「完成」。然后打开「系统设置 → 隐私与安全性」，拉到最下面，在 SayIt 那一条旁边点「仍要打开」。
3. 按提示允许麦克风，再到「系统设置 → 隐私与安全性 → 辅助功能」里打开 SayIt。快捷键、自动粘贴、读取光标前后的文字都要这个权限。

Mac 上默认按一下右 ⌘ 开始、再按一下结束。以后的更新在应用内完成。

## 使用模式

| 模式 | 适合谁 | 需要什么 |
|------|--------|---------|
| **服务器模式**（默认） | 快速体验 | 无需配置，连接公共服务器 |
| **云 API 模式** | 个人用户长期使用 | 自己的 ASR + AI API Key |
| **本地模式** | 在意隐私、需要离线使用 | 下载一个识别模型，有显卡更快 |
| **自部署服务器** | 团队 / 企业内部 | 一台带 GPU 的服务器 |

### 服务器模式（默认）

下载即用。客户端默认连接公共体验服务器，适合快速感受效果。

### 云 API 模式（推荐个人用户）

不需要服务器，客户端直接调用云端服务。对于个人用户来说：

- **语音识别**：申请一个豆包 ASR API 就能获得最好的中文识别效果
- **AI 润色**：推荐 DeepSeek deepseek-flash，速度快价格便宜

每月成本约几元钱。详见配置文档：
- [语音识别配置](docs/SayIt%20语音识别配置.md)
- [AI 润色供应商配置](docs/SayIt%20AI%20润色供应商配置.md)

### 本地模式（离线）

语音识别完全在自己电脑上进行，音频不离开本机。在「语音引擎」里选本地模式，下载一个模型，点卡片就能用。日常中文可以选 SenseVoice Small（速度最快）或 Fun-ASR Nano，只说英文选 Parakeet Unified EN，追求准确率选 Qwen3-ASR 1.7B。检测到显卡会自动加速，没有显卡用 CPU 也能跑。

打开「设置 → 外观 → 流式实时字幕」，本地模型也能边说边出字。AI 整理是另外一步：开着时，识别出的文字会发给你配置的 AI 服务。

### 自部署服务器（团队 / 企业）

适合对数据隐私有要求、或需要内网部署的场景。使用 Qwen3-ASR 1.7B 模型在 GPU 服务器上进行本地推理：

```bash
git clone https://github.com/crosswk/SayIt.git
cd SayIt/server
cp config.example.yaml config.yaml
cp .env.example .env
# 编辑 .env 填入配置

# Docker 部署（推荐）
docker compose up -d --build

# 或直接运行
pip install -r backend/requirements.txt
cd backend && uvicorn app.main:app --host 0.0.0.0 --port 8000
```

需要 NVIDIA GPU（≥16GB 显存）。

#### ASR 性能参考

测试环境：AWS EC2 g5.xlarge（NVIDIA A10G 24GB, 4 vCPU, 16GB RAM），模型 Qwen3-ASR-1.7B + vLLM 推理。

| 音频时长 | ASR 延迟 | RTF |
|---------|---------|-----|
| 30s | ~0.8s | 0.025 |
| 1 min | ~1.6s | 0.026 |
| 2 min | ~2.1s | 0.017 |
| 3 min | ~2.5s | 0.014 |
| 5 min | ~3.0s | 0.010 |

## 功能特性

- **全局语音输入** — 在任何应用中按下快捷键即可口述，文字自动插入光标位置
- **一个键，按一下或按住都行** — 按一次开始、再按一次结束，或者按住说、松开就停
- **AI 智能润色** — 口语自动转书面语，去口癖、纠错、分段，Prompt 完全可自定义；新建润色模式时说一句想要的效果，AI 帮你把名称和提示词写好
- **上下文感知**（默认关闭）— 开启后会读取光标附近的文本，让新说的话在语气、术语和格式上与前后文衔接；先选中一段文字再开口，说出的话会被当成对它的编辑指令（翻译、精简、改写或提问），处理完直接替换选中内容。选区编辑默认沿用当前 AI 模型，也可在「AI 整理 → 高级 → 上下文感知」中选择单独的已保存模型。密码框会自动跳过
- **多种语音识别** — 云端可选豆包、千问、OpenAI、Gemini、xAI Grok、OpenRouter、小米 MiMo、DeepSeek、Groq Whisper，也可以填自己的地址接入任意 OpenAI 兼容服务；本地离线识别有 7 档 GGUF 模型（Parakeet Unified EN、SenseVoice、Fun-ASR Nano、Nemotron 3.5、Qwen3-ASR 三档），可用显卡加速；OpenAI、Groq、xAI 等云端服务可以指定识别语言；中文结果可以统一成简体或繁体
- **中英双语界面** — 默认跟随系统语言，也可以在设置里随时切换
- **不同软件不同写法** — 二十多款常用软件已经配好：微信、QQ 像平时聊天，Outlook 写成邮件，Codex、Cursor 这类 AI 工具把要求列清楚；在「应用规则」里随时改
- **模板市场** — 别人写好的润色模式点一下就能添加，自己写的也能分享，审核通过后大家都能用
- **热词增强** — 豆包、千问、服务器模式和本地 Qwen3-ASR、Fun-ASR Nano 都能在识别时用上热词。本地这两个模型每次最多接收 50 个词，Parakeet 只接收英文热词。使用 SenseVoice 时，SayIt 会在识别后还原写法，例如把 `Say It` 改成 `SayIt`。热词页会显示当前模式是否发送热词。
- **语音翻译** — 给它设一个快捷键，说完直接把译文写进光标处，目标语言可选五十多种
- **随便问** — 用语音提问，答案显示在屏幕下方的卡片里，不写进文档；DeepSeek 等模型可以联网搜索
- **悬浮窗反馈** — 录音状态、波形动画、录音时长实时可见；打开实时字幕后还能边说边出字，所有本地模型都支持，云端支持豆包、千问、OpenAI、Gemini 和 xAI Grok 的实时模型
- **历史记录** — 所有转录结果本地保存，支持搜索、收藏、回放和重新识别；能看到录音占用的空间，也可以一次清空
- **隐私可控** — 支持完全自部署，数据流向透明

## 项目结构

```
SayIt/
├── client/                   # 桌面客户端（Tauri + React + Rust）
│   ├── src/
│   │   ├── components/       # 通用 UI 组件
│   │   ├── features/        # 功能模块（设置、自动更新）
│   │   ├── overlay/          # 悬浮窗（独立窗口，波形动画）
│   │   ├── pages/            # 页面（首页、历史、设置）
│   │   ├── services/         # 核心服务（录音、转写、存储）
│   │   └── types/            # TypeScript 类型定义
│   └── src-tauri/
│       └── src/              # Rust 后端（键盘钩子、系统集成、SQLite）
├── server/                   # 后端服务（FastAPI + GPU 推理）
│   ├── backend/app/          # FastAPI 应用（ASR、LLM、WebSocket）
│   ├── gateway/              # HTTPS 反向代理（Node.js）
│   ├── web/                  # 网页版（落地页、Demo）
│   ├── prompts/              # LLM 提示词 + 热词
│   ├── releases/             # 客户端安装包 + 自动更新配置
│   ├── docker-compose.yml    # 一键部署
│   └── config.example.yaml   # 配置模板
└── docs/                     # 用户文档
```

## 技术栈

| 层　　　　　　 | 技术　　　　　　　　　　　　　　　　　　　　　　　　 |
| ----------------| ------------------------------------------------------|
| 桌面客户端　　 | Tauri v2、React、TypeScript、Tailwind CSS　　　　　　|
| 客户端系统集成 | Rust（全局键盘钩子、剪贴板、SQLite）　　　　　　　　 |
| 后端服务　　　 | Python、FastAPI、WebSocket　　　　　　　　　　　　　 |
| 语音识别　　　 | Qwen3-ASR + vLLM / 豆包 / 千问 / OpenAI / Gemini / xAI Grok / OpenRouter / MiMo / DeepSeek / Groq / ggml (GGUF) |
| AI 润色　　　　| DeepSeek / 通义千问 / 豆包 / 智谱 GLM / 小米 MiMo / Groq / Ollama / OpenAI 兼容 |
| 部署　　　　　 | Docker Compose、NVIDIA Container Toolkit　　　　　　 |
| 开发　　　　　 | 整个项目使用 Claude Opus 开发　　　　　　　　　　　　|

## 开发

### 客户端

```bash
cd client
npm install
npm run tauri dev
```

前置要求：Node.js 18+、Rust 1.75+、CMake 3.20+、Vulkan SDK

本地离线识别基于 transcribe.cpp（GGUF/ggml）：构建时要用 CMake 编译原生库，并用
Vulkan SDK 的 `glslc` 编译 SPIR-V 着色器，缺任一项都会中断构建。首次构建会从源码
编译整棵 C++ 树（约 20 分钟），之后走缓存。

两个容易卡住的点：

- 装完 CMake / Vulkan SDK 请**新开一个终端**。PATH 和 `VULKAN_SDK` 的改动不会进入
  已经在运行的 shell（包括编辑器内置终端），否则会报 `is cmake not installed?` 或
  `Could NOT find Vulkan`，而环境变量看起来明明是对的。
- 中文等非英文 Windows 需设 `CL=/utf-8`。否则 MSVC 按系统代码页读取 UTF-8 源文件，
  会在只是注释里有非 ASCII 字符的地方报出一串看不懂的语法错误。

macOS（Apple 芯片）上不需要 Vulkan SDK，装 Xcode Command Line Tools（`xcode-select --install`）即可，本地模型走 Metal。正式安装包用 `client/scripts/macos/build-release.sh` 打。

### 服务端

```bash
cd server
python3 -m venv .venv && source .venv/bin/activate
pip install -r backend/requirements.txt
cd backend && uvicorn app.main:app --port 8000
```

前置要求：Python 3.10+、NVIDIA GPU + CUDA

## 和 Typeless、Wispr Flow 有什么不同

| | SayIt | Typeless / Wispr Flow |
| --- | --- | --- |
| 价格 | 免费，免注册 | 订阅制 |
| 源代码 | 开源（AGPL-3.0） | 闭源 |
| AI 整理的提示词 | 完全自己写，可以按应用自动切换 | 不开放 |
| 本地离线识别 | 有，7 个 GGUF 模型 | 没有 |
| 用自己的 API Key | 可以，音频直接发给你选的服务商 | 不行 |
| 公司内网部署 | 可以，Docker Compose 自部署后端 | 不行 |

## 常见问题

**免费吗？**
客户端免费开源，不用注册。默认的服务器模式连接公共试用服务器做语音识别，也是免费的。AI 整理用你自己的 API Key，在「AI 服务」里添加模型（DeepSeek、千问、豆包等，或本地 Ollama），添加后会自动改用它。不加也能用，插入的是识别原文。

**要换掉现在的输入法吗？**
不用。SayIt 靠全局快捷键工作，和你现在用的键盘、输入法同时存在。默认按一次右 Alt（Mac 是右 ⌘）开始说话，再按一次结束；也可以按住它说，松开就停。

**能在 Claude Code、Cursor、终端里用吗？**
能。文字直接打到光标所在的位置，IDE、终端、浏览器、聊天软件都行。给 AI 写提示词是最常见的用法。

**能离线用吗？**
本地模式下语音识别完全在你电脑上跑，有 7 个 GGUF 模型可选，有显卡会自动加速。AI 整理也关掉时，什么都不会离开你的电脑。

**支持哪些系统？**
Windows 10、11（x64），以及 macOS 14 及以上的 Apple 芯片 Mac。暂时没有 Intel Mac、Linux 和手机版。

**公司能部署在内网吗？**
能。后端用 Docker Compose 部署，推荐 16 GB 以上显存的 NVIDIA 显卡，音频和文字都不出公司网络。见上面「自部署服务器」和 [服务端文档](server/README.md)。

## 交流反馈

关注作者「自刘地」，看 SayIt 的更新动态和使用视频：

<div align="center">

<table>
<tr>
<td align="center"><img src="docs/images/readme/qr-wechat.png" width="160" alt="微信公众号「自刘地」二维码"><br><img src="docs/images/readme/brand-wechat.svg" height="18" align="absmiddle" alt=""> 公众号</td>
<td align="center"><a href="https://space.bilibili.com/408773931"><img src="docs/images/readme/qr-bilibili.png" width="160" alt="B 站「自刘地」二维码"></a><br><img src="docs/images/readme/brand-bilibili.svg" height="18" align="absmiddle" alt=""> B 站</td>
<td align="center"><a href="http://xhslink.com/m/AKvGPMtRLPZ"><img src="docs/images/readme/qr-xiaohongshu.png" width="160" alt="小红书「自刘地」二维码"></a><br><img src="docs/images/readme/brand-xiaohongshu.svg" height="16" align="absmiddle" alt=""> 小红书</td>
</tr>
</table>

</div>

扫码加入微信用户反馈群，一起交流：

<div align="center">

<img src="docs/images/readme/wechat-group.jpg" width="220" alt="SayIt 用户反馈微信群二维码">

</div>

## 贡献

欢迎反馈 Bug、提功能建议，也欢迎提 PR。每个 PR 作者都会认真看，但不保证合并，详见 [贡献指南](./CONTRIBUTING.md)。

## Contributors

<!-- ALL-CONTRIBUTORS-LIST:START -->
| [<img src="https://github.com/crosswk.png" width="60"><br><sub>crosswk</sub>](https://github.com/crosswk) | [<img src="https://avatars.githubusercontent.com/u/76263028" width="60"><br><sub>Claude (Anthropic)</sub>](https://claude.ai) |
|:---:|:---:|
<!-- ALL-CONTRIBUTORS-LIST:END -->

## 许可证

[GNU Affero General Public License v3.0](./LICENSE)

你可以自由使用、修改和自部署 SayIt。如果你分发修改版本或将其作为网络服务运行，需要以相同许可证公开源代码。

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=crosswk/SayIt&type=Date)](https://star-history.com/#crosswk/SayIt&Date)
