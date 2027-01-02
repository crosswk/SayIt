<div align="center">

<img src="docs/images/readme/icon.png" width="80" height="80" alt="SayIt">

# SayIt

**Just say it, and write well**

Free, open-source voice typing for Windows and macOS, and an alternative to Wispr Flow and Typeless: no account, no subscription. Press a shortcut and speak—SayIt transcribes, cleans up, and inserts polished text wherever your cursor is.

[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0-blue.svg)](./LICENSE)
[![Platform: Windows | macOS](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS-0078D6)](https://github.com/crosswk/SayIt/releases/latest)
[![Latest release](https://img.shields.io/github/v/release/crosswk/SayIt?label=release)](https://github.com/crosswk/SayIt/releases/latest)

**[Download for Windows or Mac](https://github.com/crosswk/SayIt/releases/latest)** · **[Try the web demo](https://sayitapp.site)** · **[简体中文](README.zh-CN.md)**

</div>

<div align="center">

<img src="docs/images/readme/hero-en.webp" alt="Dictating requests into Claude Code, Codex, Kiro and Amazon Quick: the overlay shows live captions of what was said, then the cleaned-up text appears in the input box">

*Speak into Claude Code, Codex, Kiro or any other app. Filler words and corrections are cleaned up, and the text lands at your cursor.*

</div>

## Why SayIt?

Typing is often the slowest part of working with AI. SayIt turns speech into text you can use immediately, while keeping the important choices in your hands:

- **Voice typing anywhere** — dictate into editors, chat apps, browsers, and other apps on Windows and macOS.
- **Editable AI cleanup** — remove filler words, repair recognition errors, format ideas, or keep a faithful transcript. Every prompt is yours to change, and for a new preset you can describe what you want in a sentence and let AI write the prompt.
- **Context-aware writing** (off by default) — reads the text around your cursor so new dictation matches its tone and terminology. Select text first and your speech becomes an editing instruction—translate, tighten, rewrite, or ask a question—replacing the selection directly. Selection edits use your current AI model by default; choose a separate saved model under AI cleanup → Advanced → Context awareness. Password fields are skipped.
- **Tap or hold, one key** — tap once to start and again to stop, or hold the same key while you talk and let go to stop.
- **Flexible speech recognition** — use a cloud ASR provider, run a local GGUF model on your own GPU, connect to the public trial server, or host your own backend. Cloud providers that accept it can be pinned to one recognition language, and Chinese output can be kept in Simplified or Traditional characters.
- **English and Chinese interface** — the UI follows your system language and can be switched at any time.
- **Hotwords and per-app rules** — improve names and technical terms, then change cleanup behavior automatically for different apps. More than twenty common apps come set up: chat apps read like a chat, Outlook like an email, AI tools get a clear list of requirements. Local Qwen3-ASR and Fun-ASR Nano can use up to 50 hotwords during recognition. With SenseVoice, SayIt restores spellings afterward (for example, `Say It` → `SayIt`).
- **Template market** — add a cleanup preset someone else wrote with one click, and share your own once it passes review.
- **Voice translate** — give it a shortcut, speak, and the translation is typed at your cursor. More than fifty target languages.
- **Ask anything** — ask a question by voice and read the answer in a card at the bottom of the screen, without touching your document. Models such as DeepSeek can search the web.
- **Overlay feedback** — a small waveform overlay shows recording state and elapsed time, with optional live captions while you speak. Captions work with every local model and with the cloud models that support real-time recognition.
- **Transparent data flow** — the app shows which mode is active and where audio and text are processed.
- **Local history and diagnostics** — search past dictations, play recordings, and re-transcribe them. See how much space recordings take and clear them in one go, or download a diagnostics package when something goes wrong.

## See it in action

<div align="center">

<img src="docs/images/readme/race-en.webp" alt="The same request typed key by key on the left and spoken with two presses of Right Alt on the right: 84 seconds against 25">

*The same request: 84 seconds to type, 25 to say, and the spoken version comes out organized.*

<br>

<img src="docs/images/readme/rules-en.webp" alt="One spoken sentence written as a casual chat reply in WhatsApp and as a structured request in Codex, then as a Teams reply and an Outlook email">

*Per-app styles: say it once, and it reads like a chat in WhatsApp, an email in Outlook, and a clear list of requirements in Codex.*

<br>

<img src="docs/images/readme/context-en.webp" alt="Context awareness: selected text is translated or tightened by a spoken instruction, and with nothing selected the next list item is written from the names above">

*Context awareness (off by default): select text and say what to do with it, or continue a list and SayIt picks up the names and numbering.*

<br>

<img src="docs/images/readme/market-en.webp" alt="Template market: a shared preset is added to My presets with one click, then one of your own is shared, reviewed and listed">

*Template market: add a preset with one click, or share your own.*

</div>

## Choose how it runs

| Mode | Best for | Data flow |
| --- | --- | --- |
| **Local mode** | Privacy and offline use | Speech recognition stays on your PC. With AI cleanup off, your audio and text never leave the device. |
| **Cloud API mode** | The best balance for personal use | Your PC talks directly to the ASR and AI providers you configure. No SayIt server is involved. |
| **Server mode** | Teams and managed deployments | Audio is processed by a SayIt backend you control—or by the public trial server for a quick start. |

Local recognition ships seven GGUF models, with GPU acceleration when available: Parakeet Unified EN (fastest and most accurate for English), SenseVoice Small, Fun-ASR Nano, Nemotron 3.5 ASR (32 languages), and three Qwen3-ASR sizes. Cloud recognition supports Doubao, Qwen, OpenAI, Gemini, xAI Grok, OpenRouter, Xiaomi MiMo, DeepSeek, and Groq Whisper, plus any OpenAI-compatible service at an address you supply; AI cleanup works with DeepSeek, Qwen, Doubao, Zhipu GLM, MiMo, Groq, Ollama, and any OpenAI-compatible endpoint.

## A closer look

<div align="center">

<img src="docs/images/readme/home-en.png" alt="SayIt home screen showing dictation stats and a feedback box">

*Home — dictation stats, the active shortcut, and a feedback box that carries your last transcript.*

<br>

<img src="docs/images/readme/voice-engine-en.png" alt="Voice engine in Local mode: the three mode cards above the downloaded recognition models, each with speed and accuracy ratings">

*Voice engine — choose Local, Cloud API, or Server mode. In Local mode, download a model and click its card to use it. A detected GPU is used automatically.*

<br>

<img src="docs/images/readme/ai-cleanup-en.png" alt="AI cleanup settings showing built-in presets and per-app rules">

*AI cleanup — every built-in preset is editable, and per-app rules can switch presets based on the app you are typing into.*

<br>

<img src="docs/images/readme/ai-providers-en.png" alt="AI providers grid with measured response times on each model card">

*AI providers — bring your own keys, add any OpenAI-compatible endpoint, and test round-trip latency on every card.*

<br>

<img src="docs/images/readme/history-en.png" alt="History list with search, raw ASR text, timings, and playback controls">

*History — searchable local records. Expand one to see the raw ASR text, timings, audio playback, and re-transcribe.*

<br>

<img src="docs/images/readme/appearance-en.png" alt="Appearance settings with app themes, waveform themes, overlay width, and a live overlay preview">

*Appearance — three app themes, waveform styles, overlay width, and live captions with a preview of the overlay.*

</div>

## Get started

1. Download the latest release: `SayIt_<version>_x64-setup.exe` for Windows 10 and 11, or `SayIt_<version>_arm64.dmg` for Macs with Apple silicon on macOS 14 or later.
2. Open SayIt and follow the short guide. Speech recognition works right away through the public trial server. For AI cleanup, paste an API key from a provider such as DeepSeek when the guide asks, or skip it and add one later under AI providers.
3. Press the configured shortcut in any app and speak. You press once to start and again to finish; the default is Right Alt. You can also hold the key while you talk and let go to finish.

For regular use, switch to Local mode or add your own cloud provider keys on the Voice engine page. A link to each provider's console sits next to its key field.

### First launch on a Mac

The Mac app is signed but not notarized by Apple, so macOS asks you to confirm it once:

1. Open the dmg and drag SayIt into Applications. Don't run it from the dmg, or updates can't be installed.
2. Open SayIt from Applications. When macOS says it can't verify the developer, click Done, then go to System Settings → Privacy & Security, scroll down, and click Open Anyway next to the message about SayIt.
3. Allow the microphone when asked, and turn SayIt on under System Settings → Privacy & Security → Accessibility. Shortcuts, pasting and reading the text around the cursor all need Accessibility.

On a Mac the default shortcut is Right ⌘: press to start, press again to finish. Later updates install from inside the app.

## Self-hosting

The backend combines FastAPI, WebSocket streaming, Qwen3-ASR, and an optional OpenAI-compatible cleanup model. Docker Compose is the recommended deployment path.

```bash
git clone https://github.com/crosswk/SayIt.git
cd SayIt/server
cp config.example.yaml config.yaml
cp .env.example .env
# Add your provider and deployment settings to .env/config.yaml
docker compose up -d --build
```

GPU speech recognition requires an NVIDIA GPU; 16 GB or more of VRAM is recommended for the default server model. See the [server guide](server/README.md) for configuration, deployment, security, and API details.

## Performance reference

Qwen3-ASR-1.7B with vLLM on an AWS EC2 `g5.xlarge` (NVIDIA A10G 24 GB):

| Audio length | ASR latency | RTF |
| --- | --- | --- |
| 30 seconds | ~0.8 s | 0.025 |
| 1 minute | ~1.6 s | 0.026 |
| 2 minutes | ~2.1 s | 0.017 |
| 3 minutes | ~2.5 s | 0.014 |
| 5 minutes | ~3.0 s | 0.010 |

## Development

### Desktop client

```bash
cd client
npm install
npm run tauri dev
```

Requirements: Node.js 18+, Rust 1.75+, CMake 3.20+, and the Vulkan SDK. The first native build compiles the C++ speech engine and may take around 20 minutes; later builds use the cache.

On non-English Windows installations, set `CL=/utf-8` before building so MSVC reads UTF-8 source files correctly.

On macOS (Apple silicon), install the Xcode Command Line Tools (`xcode-select --install`) instead of the Vulkan SDK; local models run on Metal. Release builds come from `client/scripts/macos/build-release.sh`.

### Server

```bash
cd server
python3 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
cd backend
uvicorn app.main:app --port 8000
```

Requirements: Python 3.10+ and, for GPU inference, an NVIDIA GPU with CUDA.

## Project layout

```text
SayIt/
├── client/       # Tauri + React desktop client
├── server/       # FastAPI backend, gateway, web demo, and deployment files
├── docs/         # User guides and images
└── dev-docs/     # Internal development notes
```

## How it compares to Wispr Flow and Typeless

| | SayIt | Wispr Flow / Typeless |
| --- | --- | --- |
| Price | Free, no account | Subscription |
| Source code | Open source (AGPL-3.0) | Closed |
| Cleanup prompts | Fully editable, can switch per app | Not exposed |
| Offline speech recognition | Yes, seven GGUF models | No |
| Bring your own API keys | Yes, audio goes straight to your provider | No |
| Run inside a company network | Yes, self-host the backend with Docker Compose | No |

## FAQ

**Is it free?**
The app is free and open source, with no account. The default server mode uses the public trial server for speech recognition, also free. The public server does recognition only. For AI cleanup, add your own model under AI providers (DeepSeek, Qwen, OpenAI, Gemini, or a local Ollama); SayIt then uses it automatically. Without one, the raw transcript is inserted.

**Does it replace my keyboard or input method?**
No. SayIt runs on a global shortcut alongside whatever keyboard or IME you already use. Press Right Alt (Right ⌘ on a Mac) once to start and again to finish, or hold it while you talk and let go to finish.

**Does it work in Claude Code, Cursor, or a terminal?**
Yes. Text is typed at the cursor, so IDEs, terminals, browsers, and chat apps all work. Dictating prompts to AI tools is the most common use.

**Can it run offline?**
In local mode speech recognition runs entirely on your computer with one of seven GGUF models, using the GPU when present. With AI cleanup off as well, nothing leaves the device.

**Which systems are supported?**
Windows 10 and 11 (x64), and macOS 14 or later on Apple silicon. There is no Intel Mac, Linux, or mobile version yet.

**Can a company host it internally?**
Yes. Deploy the backend with Docker Compose on an NVIDIA GPU (16 GB+ VRAM recommended) and audio and text stay inside your network. See [Self-hosting](#self-hosting) above.

## Community

Follow the author for SayIt news and videos. These are Chinese-language channels — for English, open a [GitHub issue](https://github.com/crosswk/SayIt/issues).

<div align="center">

<table>
<tr>
<td align="center"><img src="docs/images/readme/qr-wechat.png" width="160" alt="QR code for the WeChat official account"><br><img src="docs/images/readme/brand-wechat.svg" height="18" align="absmiddle" alt=""> WeChat</td>
<td align="center"><a href="https://space.bilibili.com/408773931"><img src="docs/images/readme/qr-bilibili.png" width="160" alt="QR code for the Bilibili channel"></a><br><img src="docs/images/readme/brand-bilibili.svg" height="18" align="absmiddle" alt=""> Bilibili</td>
<td align="center"><a href="http://xhslink.com/m/AKvGPMtRLPZ"><img src="docs/images/readme/qr-xiaohongshu.png" width="160" alt="QR code for the Xiaohongshu (RedNote) account"></a><br><img src="docs/images/readme/brand-xiaohongshu.svg" height="16" align="absmiddle" alt=""> Xiaohongshu</td>
</tr>
</table>

</div>

Scan to join the user group on WeChat (also in Chinese):

<div align="center">

<img src="docs/images/readme/wechat-group.jpg" width="220" alt="QR code for the SayIt user group on WeChat">

</div>

## Contributing

Bug reports, focused pull requests, and feature discussions are welcome. Please open a [GitHub issue](https://github.com/crosswk/SayIt/issues) or read the [contribution guide](CONTRIBUTING.md) before submitting a larger change.

## Contributors

<!-- ALL-CONTRIBUTORS-LIST:START -->
| [<img src="https://github.com/crosswk.png" width="60"><br><sub>crosswk</sub>](https://github.com/crosswk) | [<img src="https://avatars.githubusercontent.com/u/76263028" width="60"><br><sub>Claude (Anthropic)</sub>](https://claude.ai) |
|:---:|:---:|
<!-- ALL-CONTRIBUTORS-LIST:END -->

## License

[GNU Affero General Public License v3.0](./LICENSE)

You may use, modify, and self-host SayIt. If you distribute a modified version or run it as a network service, the corresponding source must remain available under the same license.

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=crosswk/SayIt&type=Date)](https://star-history.com/#crosswk/SayIt&Date)
