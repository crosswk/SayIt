// 中文文案。由 ../build.mjs 渲染成 server/web/zh/index.html。
// 卖点和取舍见 .kiro/design/positioning.md：少写字，多给画面；标题短，引导语一句话，说人话。
// 示例里的标记：~~文字~~ 是整理时去掉的部分，{{文字}} 是识别错、整理时会纠正的词。
// 首屏的 said 是「实时字幕」里出现的原始识别文字，不带标记（App 的字幕就是原文）。

export default {
  lang: 'zh-CN',
  locale: 'zh-CN',
  ogLocale: 'zh_CN',
  path: '/zh/',
  meta: {
    title: 'SayIt · 免费开源的 AI 语音输入法，支持 Windows 和 Mac',
    description:
      '按下快捷键说话，SayIt 把口语整理好，直接打进 Claude Code、Codex、Kiro 或任何有光标的地方。提示词完全自定义，不用换输入法，能本地识别，也能部署在公司内网。',
    ogImage: '/img/og-zh.jpg',
    ogImageAlt: 'SayIt：免费开源的语音输入法，支持 Windows 和 Mac',
  },
  skip: '跳到正文',
  nav: {
    label: '主导航',
    home: 'SayIt 首页',
    // 和 App 里的叫法一致（侧边栏「AI 整理」）；「三种模式」「提示词」被认为奇怪（2026-10-16）。
    rules: 'AI 整理',
    selfhost: '私有部署',
    models: '支持模型',
    app: '界面演示',
    faq: '常见问题',
    feedback: '用户反馈',
    github: 'SayIt 的 GitHub 仓库',
    download: '下载',
    // 顶栏按钮里并排放 Windows 和苹果两个标志，一眼看出两个平台都有；读屏念这句。
    downloadLabel: '下载 SayIt，支持 Windows 和 Mac',
    switchTo: { href: '/', hreflang: 'en', label: 'EN', title: 'Switch to English' },
  },
  // App 悬浮窗里的固定文字，与 client/src/i18n/locales/zh-CN.json 一致。
  overlay: { live: '实时识别', listening: '正在聆听…', processing: '处理中' },
  hero: {
    // 一行，不换行：用户要求（2026-10-13）。字号由 CSS 按栏宽算，保证 8 个字放得下。
    title: '随口说，出色写。',
    lead: '按下右 Alt 说出需求，整理好的提示词直接打进 Claude Code、Codex、Kiro 的输入框。聊天、邮件、文档里也一样能用。',
    cta: '下载 Windows 版',
    ctaMac: '下载 Mac 版',
    cta2: '在浏览器里试试',
    macNote: 'Mac 版需要 Apple 芯片和 macOS 14 及以上',
    facts: ['免费开源', '提示词完全自定义', '支持团队本地化部署'],
    stage: {
      label: '示意动画：分别在 Claude Code、Codex 和 Kiro 里口述需求。悬浮窗实时显示识别出的原话，说完后 AI 去掉口头禅、按改口后的说法、纠正术语，再把整理好的提示词粘贴进输入框。',
      switchLabel: '选择 AI 工具',
      // 三个工具的界面文字（英文）在 build.mjs 的 TOOL_UI 里；这里只放对话内容。
      tabs: [
        {
          app: 'claude',
          name: 'Claude Code',
          title: '✳ Claude Code',
          cwd: 'C:\\Users\\me\\shop',
          history: [
            ['user', '登录页的表单校验有问题，帮我看看'],
            ['tool', 'Read(src/pages/Login.tsx)', 'Read 86 lines'],
            ['tool', 'Update(src/pages/Login.tsx)', 'Updated src/pages/Login.tsx with 4 additions and 1 removal'],
            ['text', '已修好表单校验，测试全部通过。接下来做什么？'],
          ],
          said: '嗯，把那个瑞翠逻辑抽成一个哈克，超时改成二十秒，不对，三十秒，然后顺便补上单元测试。',
          typed: '把 retry 逻辑抽成一个 hook，超时改成 30 秒，顺便补上单元测试。',
          secs: 7,
        },
        {
          // Codex 桌面版（图形界面），不是 CLI：用户要求（2026-10-16）。
          app: 'codex',
          name: 'Codex',
          thread: '检查发版脚本',
          threads: [
            ['sayit', [['检查发版脚本', 'now'], ['修复更新死循环', '2d']]],
            ['shop', [['登录页表单校验', '5d']]],
          ],
          history: [
            ['user', '先读一下发版相关的脚本'],
            ['tool', 'Explored 2 files', 'release_preflight.ps1, publish_update.ps1'],
            ['text', '已读完 12 个文件，随时可以开始。'],
          ],
          said: '发版前帮我检查三件事，第一版本号对不对，第二测试有没有全过，第三，嗯，更新日志补上没有。',
          typed: '发版前帮我检查三件事：\n1. 版本号对不对\n2. 测试有没有全过\n3. 更新日志补上没有',
          secs: 6,
        },
        {
          app: 'kiro',
          name: 'Kiro',
          project: 'notes-app',
          file: 'design.md',
          session: '笔记缓存设计',
          doc: ['# 设计文档', '', '## 概述', '笔记读多写少，列表页需要缓存。', '', '## 缓存', '- 方案：待定', '- 失效：保存笔记时清除'],
          history: [
            ['user', '按这个需求写一份设计文档'],
            ['text', '设计文档已生成，缓存方案还没定，你想用哪种？'],
            ['files', ['requirements.md', 'design.md']],
          ],
          said: '设计文档里缓存那块用瑞迪斯，不对，先用内存缓存，以后再换。',
          typed: '设计文档里的缓存先用内存缓存，以后再换成 Redis。',
          secs: 5,
        },
      ],
    },
  },
  cleanup: {
    title: '边想边说，不用打草稿。',
    lead: '嗯啊、口误、说错改口，都替你收拾好。',
    said: '你说的',
    typed: '打出来的',
    examples: [
      {
        said: '~~嗯，那个，~~我觉得这个方案~~吧，就是说，~~还是可以的。',
        typed: '我觉得这个方案还是可以的。',
      },
      {
        said: '明天上午~~十点开会，不对，改到~~十一点开会。',
        typed: '明天上午十一点开会。',
      },
      {
        said: '帮我看一下这个{{破 request}}里面的 merge {{康弗利克特}}。',
        typed: '帮我看一下这个 pull request 里面的 merge conflict。',
      },
    ],
    note: '以上为示意，实际效果取决于识别模型和 AI 模型。',
  },
  rules: {
    // 一节一屏（2026-11-10，对照豆包输入法页面后用户同意）：标题、一句话、三条短事实、一张分叉图。
    // 原来右边那张「润色模式」编辑卡去掉了：下面「界面演示」的 AI 整理页本来就能改提示词，等于讲了两遍。
    // 九个应用图标的「应用规则」并成第三条事实。
    title: '想要什么效果，提示词自己写。',
    lead: '同一句话，换个润色模式，打出来就不一样。',
    facts: ['内置提示词全部公开', '自己新建模式', '按应用自动切换'],
    inputLabel: '你说的',
    input: '嗯，那个登录页的表单校验我修好了，然后单元测试也补上了，帮我跟产品说一声明天可以提测。',
    builtin: '内置',
    custom: '自定义',
    cards: [
      { name: '意图整理', kind: 'builtin', desc: '整理成简洁的书面文字', output: '登录页的表单校验已修复，单元测试也已补上，请告知产品明天可以提测。' },
      { name: '忠实校对', kind: 'builtin', desc: '只改错字，保留原话', output: '登录页的表单校验我修好了，单元测试也补上了，帮我跟产品说一声明天可以提测。' },
      { name: '中翻英忠实校对', kind: 'builtin', desc: '修正后翻译成英文', output: 'I’ve fixed the form validation on the login page and added the unit tests. Please let the product team know it’s ready for testing tomorrow.' },
      { name: '写成提交信息', kind: 'custom', desc: '自己写的提示词', output: 'fix(login): 修复表单校验并补充单元测试', mono: true },
    ],
  },
  selfhost: {
    title: '团队和公司，本地化部署。',
    // 用户说这一节字太多（2026-10-16）：一句引导 + 三个短事实，其余交给示意图。
    lead: '服务端开源，装在公司自己的服务器上。全团队共用一台，语音和文字不出内网。',
    // 第四条是原来那张三行速度表（A10G 上 30 秒 / 1 分钟 / 5 分钟），2026-11-10 缩成一句；完整数字在 README 和 llms.txt。
    facts: [
      ['container', 'Docker 一条命令启动'],
      ['link', '成员填个内网地址就能用'],
      ['gauge', '自带并发限制和用量额度'],
      ['zap', '5 分钟录音，A10G 上约 3 秒出字'],
    ],
    diagram: {
      boundary: '公司内网',
      people: ['研发', '产品', '运营'],
      server: 'SayIt 服务器',
      serverSub: 'GPU · Qwen3-ASR',
      llm: '内网大模型',
      llmSub: '可选',
      outside: '互联网',
      blocked: '不出内网',
    },
    github: '在 GitHub 上查看',
    guide: '服务器部署说明',
  },
  modes: {
    // 用户说「本机、云端、服务器，都能用」「在语音引擎里切换，随时能换」和三张表格卡片都不好（2026-10-18）。
    // 访客要决定的是「录音送去哪」：每张卡先说适合谁，再用一张小图画出录音走到哪，最后一行费用和准备。
    // 2026-11-10 起卡里不再列模型（对照豆包页面，这节有四十多个图标），模型统一放到卡片下面的 strip。
    // strip 每项的第一个值是 server/web/img/logos/ 里的文件名；'plug' 是「OpenAI 兼容」这类没有品牌的协议入口。
    title: '录音在哪识别，你来选。',
    lead: '区别只有两点：录音送到哪里，用的是谁的模型。',
    pc: '你的电脑',
    speak: '你说话',
    items: [
      {
        id: 'local',
        name: '本地模式',
        head: '不联网也能用',
        dest: '本机识别',
        privacy: '录音不出电脑',
        line: '免费，先下载一个模型，240 MB 起',
      },
      {
        id: 'cloud',
        name: '云 API 模式',
        head: '用大厂的识别模型',
        dest: '服务商',
        privacy: '录音直接发给服务商，不经过 SayIt',
        line: '用服务商的 API Key，一个月几块钱',
      },
      {
        id: 'server',
        name: '服务器模式',
        tag: '默认',
        head: '装好就能说',
        dest: '服务器',
        privacy: '录音发到你连的服务器，识别完不保留',
        line: '体验服务器免费，有用量限制',
      },
    ],
    // 识别和 AI 整理合成一排，每家只出现一次。本地模型按出品方留一个名字：千问含本地的 Qwen3-ASR，
    // SenseVoice 代表阿里的 SenseVoice / Fun-ASR，Nemotron 代表 NVIDIA 的 Nemotron / Parakeet。
    strip: {
      title: '支持的模型和服务商',
      sub: '识别和 AI 整理分开选，三种模式都能开 AI 整理。',
      items: [['qwen', '千问'], ['alibaba', 'SenseVoice'], ['nvidia', 'Nemotron'], ['doubao', '豆包'], ['mimo', '小米 MiMo'], ['openai', 'OpenAI'], ['gemini', 'Gemini'], ['deepseek', 'DeepSeek'], ['zhipu', '智谱 GLM'], ['groq', 'Groq'], ['openrouter', 'OpenRouter'], ['ollama', 'Ollama'], ['plug', 'OpenAI 兼容']],
    },
  },

  app: {
    title: '软件界面演示',
    lead: '这就是 SayIt 的主窗口，填的是演示数据，可以随便点。录音、下载模型这些要在电脑上用，这里点了没反应。',
    tryLabel: '试试看',
    tries: [['history', '翻历史记录'], ['engine', '换识别方式'], ['ai', '改润色提示词'], ['settings:appearance', '换悬浮窗样式']],
    frameTitle: 'SayIt 主窗口（演示数据）',
  },
  demo: {
    title: '在浏览器里试试',
    lead: '说几秒钟，录音会发到 SayIt 体验服务器识别。',
    // 5 分钟和 App 的单次上限一致（MAX_RECORDING_SEC = 300），服务器 web_demo.max_duration_sec 默认也是 300。
    points: [['wand2', '说完自动整理成书面文字'], ['clock', '一次最长 5 分钟'], ['user', '不用安装，也不用注册']],
    window: 'SayIt 在线体验',
    start: '开始录音',
    resultLabel: '识别结果',
    placeholder: '点左边的按钮开始说话，识别出的文字会显示在这里。',
    rawLabel: '识别原文',
    copy: '复制文本',
    again: '重新录音',
    play: '播放录音',
    downloadAudio: '下载录音',
    speed: '播放速度',
    noscript: '在线体验需要 JavaScript 和麦克风。桌面客户端不受影响。',
  },
  faq: {
    title: '常见问题',
    // 每条第一句就是答案，再补一个具体细节。用户说原来的回答写得不好（2026-10-18）：绕、长、像说明书。
    items: [
      {
        q: '要钱吗？',
        a: '不要。SayIt 免费开源，不用注册账号。只有用云 API 模式时，识别费用按量付给你选的服务商，个人用一个月大约几块钱。',
      },
      {
        q: '我的录音会被保存吗？',
        a: '历史记录和录音只存在你自己的电脑上。本地模式录音不出电脑；云 API 模式直接发给你选的服务商；服务器模式发到服务器识别，识别完不保留。',
      },
      {
        q: '支持 Mac 和手机吗？',
        a: 'Mac 支持，需要 Apple 芯片（M1 及以后）和 macOS 14 及以上，在 GitHub 下载 dmg 安装。手机版暂时没有。',
      },
      {
        q: '要换掉我现在的输入法吗？',
        a: '不用。SayIt 只占一个快捷键，打字照常用你的输入法，想说话时按一下快捷键就行。',
      },
      {
        q: '在 Claude Code、Codex、Kiro 里能用吗？',
        a: '能。文字会打在当前光标处，终端、IDE、浏览器、聊天软件都行。内置的「口语化整理」就是为给 AI 下指令准备的，也可以按应用自动切换。',
      },
      {
        q: '快捷键怎么用？',
        a: '默认按一下右 Alt 开始说，再按一下结束，整理好的文字直接打出来。想按住说也行：按住超过 0.3 秒，松开就停。快捷键能换成别的键或鼠标侧键。语音翻译和随便问各自设一个组合键就能用。Mac 上默认按一下右 ⌘ 开始和结束。',
      },
      {
        q: '电脑配置要求高吗？',
        a: '不高，不需要显卡。服务器模式和云 API 模式对电脑没有要求；本地模式用 CPU 就能跑，有显卡会自动加速。',
      },
      {
        q: '支持哪些语言？',
        a: '中文、英文和中英混说都没问题。其他语言要看模型：本地的 Nemotron 3.5 支持 32 种，云端的 OpenAI、Gemini 支持得更多。',
      },
      {
        q: '公司内部怎么部署？',
        a: '准备一台 16 GB 显存以上的 NVIDIA 显卡服务器，用 Docker Compose 一条命令启动。成员在「语音引擎 → 服务器模式」里填上服务器地址就能用。',
      },
      {
        q: '和 Typeless、Wispr Flow 比怎么样？',
        a: '做的是同一件事。它们是订阅制的云服务；SayIt 免费开源，提示词能自己写，识别也能放在本机或公司内网。Windows 和 Mac 都能用。',
      },
    ],
  },
  closer: {
    title: '按下右 Alt，开口就行。',
    lead: '免费下载，支持 Windows 10 / 11 和 macOS 14 及以上。',
  },
  footer: {
    tagline: '免费开源的语音输入法，支持 Windows 和 Mac。',
    version: '最新版本 {v}',
    product: '产品',
    docs: '文档',
    community: '社区',
    download: '下载',
    releases: '所有版本',
    changelog: '更新日志',
    demo: '在线体验',
    serverGuide: '服务器部署说明',
    asrGuide: '语音识别配置',
    aiGuide: 'AI 润色配置',
    issues: 'GitHub Issues',
    feedback: '用户反馈',
    contributing: '贡献指南',
    video: 'B 站视频介绍',
    wechat: '关注公众号，第一时间收到更新',
    // 许可证以后要换成 Apache-2.0（用户 2026-10-13），换的时候改这里和 build.mjs 的 LICENSE_URL。
    license: '以 AGPL-3.0 协议开源。',
    credits: '由 crosswk 和贡献者开发。',
  },
  jsonld: {
    category: '语音输入，语音转文字',
    features: [
      '在 Windows 和 Mac 的任何应用里用全局快捷键语音输入，不用换输入法',
      '整理提示词完全自定义，能按应用自动切换',
      '本地 GGUF 模型离线识别，支持显卡加速',
      '云 API 模式，使用自己的识别和 AI 服务商密钥',
      '自带服务端，可用 Docker Compose 部署在公司内网给团队共用',
      '热词、实时字幕和本地历史记录',
    ],
  },
}
