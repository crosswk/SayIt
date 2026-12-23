# 贡献指南

感谢你对 SayIt 的关注！

## 关于 PR

**欢迎提 PR。每一个我都会认真看，但不保证合并。**

现在很多 PR 是用 AI 写的，SayIt 自己也是用 AI 开发的，所以用 AI 写没有问题。我更看重你想解决的问题和思路，代码会另外仔细审核。看完之后，一般有三种结果：

- **直接合并**：改动清楚，和项目现有的写法一致。
- **采纳想法，由我重新实现**：方向是对的，但实现有问题，或者和现有代码不统一。这时我会关掉 PR，换成项目统一的方式来做，并注明想法来自你。
- **不采纳**：比如会让软件变复杂，或者偏离了语音输入这件事。我会说明原因。

想让 PR 更容易合并，可以这样做：

- 改动比较大的，先开一个 Issue 聊聊，免得白写。
- 一个 PR 只做一件事，不要顺手改无关的代码。
- 写清楚解决什么问题、怎么复现、你怎么测试的。用 AI 写的，提交前请自己跑一遍。

> **In English:** Pull requests are welcome, including ones written with AI. I read every one, but I can't promise to merge it. If the idea is good and the implementation doesn't fit the project, I may close the PR, implement it my own way and credit you. For larger changes, please open an issue first.

## 欢迎提交 Issue

我非常欢迎以下类型的 Issue：

- 🐛 **Bug 报告** — 描述问题、复现步骤、期望行为
- 💡 **功能建议** — 你希望 SayIt 增加什么功能
- 📝 **使用反馈** — 哪里体验不好、哪里不够直观

提交 Issue 时请尽量包含：
- 操作系统版本
- SayIt 版本号（在「关于」页面查看）
- 使用的模式（服务器 / 云 API / 本地）
- 问题的具体描述和复现步骤

## 本地开发

如果你想在本地跑起来看看：

### 客户端

```bash
cd client
npm install
npm run tauri dev
```

前置要求：Node.js 18+、Rust 1.75+、CMake 3.20+、Vulkan SDK
（本地识别引擎要用 CMake 编原生库、Vulkan SDK 编 SPIR-V 着色器；装完请新开终端，
非英文 Windows 还需设 `CL=/utf-8`。macOS 上不需要 Vulkan SDK，装 Xcode Command Line Tools 即可。
详见 README 的「开发 / 客户端」一节。）

### 服务端

```bash
cd server
python3 -m venv .venv && source .venv/bin/activate
pip install -r backend/requirements.txt
cd backend && uvicorn app.main:app --port 8000
```

前置要求：Python 3.10+、NVIDIA GPU + CUDA

## 代码规范

- TypeScript strict 模式
- ESLint + Prettier 自动格式化
- UI 文本使用中文

## 提交规范

使用语义化提交信息：

- `feat:` 新功能
- `fix:` 修复 bug
- `refactor:` 重构
- `chore:` 构建/工具/依赖变更
- `docs:` 文档更新
- `perf:` 性能优化

