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
    // 只留三项（2026-12-22，对照豆包输入法）：其余小节往下滚就看到，用户反馈在页脚。
    features: '功能',
    selfhost: '私有部署',
    faq: '常见问题',
    feedback: '用户反馈',
    github: 'SayIt 的 GitHub 仓库',
    download: '下载',
    // 顶栏按钮里并排放 Windows 和苹果两个标志，一眼看出两个平台都有；读屏念这句。
    downloadLabel: '下载 SayIt，支持 Windows 和 Mac',
    switchTo: { href: '/', hreflang: 'en', label: 'EN', title: 'Switch to English' },
  },
  // App 悬浮窗里的固定文字，与 client/src/i18n/locales/zh-CN.json 一致。
  overlay: { listening: '正在聆听…', processing: 'AI 整理中' },
  hero: {
    // 口号固定是「随口说，出色写。」，不要改（用户 2026-12-22）。
    // 一行，不换行：用户要求（2026-10-13）。字号由 CSS 按栏宽算，保证 8 个字放得下。
    title: '随口说，出色写。',
    lead: '按一下右 Alt，想到什么就说什么，整理好的文字落在光标处。免费，开源。',
    cta: '下载 Windows 版',
    ctaMac: '下载 Mac 版',
    macNote: 'Mac 版需要 Apple 芯片和 macOS 14 及以上',
    stage: {
      label: '示意动画：分别在 Claude Code、Codex、Kiro 和 Amazon Quick 里口述需求。悬浮窗实时显示识别出的原话，说完后 AI 去掉口头禅、按改口后的说法整理成清楚的条目，再放进输入框。',
      switchLabel: '选择 AI 工具',
      // 三个工具的界面文字（英文）在 build.mjs 的 TOOL_UI 里；这里只放对话内容。
      tabs: [
        {
          app: 'claude',
          name: 'Claude Code',
          title: '✳ Claude Code',
          cwd: 'C:\\Users\\me\\countdown',
          history: [
            ['user', '我想做一个倒数日的小网页'],
            ['text', '好的。想要哪些功能？随便说说。'],
          ],
          said: '嗯，写上名字和日期，就能看到还剩几天，早加的，不对，快到的排前面，然后生日要每年自动重新算。',
          typed: '1. 写上名字和日期，就能看到还剩几天\n2. 快到的排在前面\n3. 生日每年自动重新算',
          secs: 7,
        },
        {
          // Codex 桌面版（图形界面），不是 CLI：用户要求（2026-10-16）。
          app: 'codex',
          name: 'Codex',
          thread: '整理下载文件夹',
          threads: [
            ['我的文件', [['整理下载文件夹', 'now'], ['合并三张报销表', '2d']]],
          ],
          history: [
            ['text', '下载文件夹里有 214 个文件，想怎么整理？'],
          ],
          said: '图片放一起，文档放一起，嗯，重复的都删了，不对，先别删，列个清单给我看看。',
          typed: '这样整理：\n1. 图片放一起\n2. 文档放一起\n3. 重复的先别删，列个清单给我看',
          secs: 6,
        },
        {
          app: 'kiro',
          name: 'Kiro',
          project: 'notes-app',
          file: 'design.md',
          session: '笔记应用设计',
          doc: ['# 设计文档', '', '## 概述', '一个简单的笔记应用，打开就能写。', '', '## 第一版的功能', '- 新建、修改、删除笔记', '- 搜索：待定'],
          history: [
            ['text', '设计文档写好了。搜索要不要放进第一版？'],
          ],
          said: '第一版先不做搜索，嗯，先把分类做了，不对，先做标签，搜索下一版再加。',
          typed: '第一版先做标签，搜索下一版再加。',
          secs: 5,
        },
        {
          app: 'quick',
          name: 'Amazon Quick',
          recent: ['本周客户反馈', '差旅报销整理'],
          history: [
            ['user', '汇总一下本周的客户反馈'],
            ['text', '汇总好了，一共 46 条，退款和物流提得最多。接下来要做什么？'],
          ],
          said: '整理成一份周报，重点写退款，呃，退款和物流，再做成两页，不对，三页 PPT，周五之前发我。',
          typed: '整理成一份周报：\n1. 重点写退款和物流\n2. 再做成 3 页 PPT\n3. 周五之前发我',
          secs: 6,
        },
      ],
    },
  },
  // 打字和说话的对比（2026-12-22）。keys 是这段话用全拼真要敲的键：每个词的拼音加一个空格选词，
  // 数字由 build.mjs 数出来，不手写。时间按打字每分钟 60 字、说话每分钟 200 字估。改文字要连 keys 一起改。
  race: {
    // 以时间为主，敲键次数是旁边的小字（用户 2026-12-23）。{typing} {talking} 是下面的 secs，{saved} 是差值。
    title: '打字 {typing} 秒，说话 {talking} 秒。',
    unit: '秒',
    saved: '省下 {saved} 秒',
    lead: '同一段话，左边是打字，右边是说话。',
    typing: { count: '敲 {n} 下键盘', secs: 75, label: '打出来的' },
    talking: { count: '按 {n} 下快捷键', secs: 22, label: 'SayIt 写出来的', key: '右 Alt', start: '开始说', stop: '说完了' },
    // 例子：普通人用大白话说想做个什么应用（用户 2026-12-23）。clean 是「AI 沟通」模板真实跑出来的结果。
    keys: 'woxiang zuoyige jiali yongde caipu yingyong .jia caipu yao fangbian ,paizhangzhao ,zaixie jiju zuofa jiuxing .ranhou neng bangwo paihao zheyizhou chishenme ,bielaoshi chongfu .haiyou maicaide qingdan ,zidong liechulai ,maiwan neng dagegou .',
    // 每段对应 keys 里的一串字母（或一个标点），播放时先出带下划线的拼音，再变成字。拼起来就是整段原文。
    words: '我想/做一个/家里/用的/菜谱/应用/。/加/菜谱/要/方便/，/拍张照/，/再写/几句/做法/就行/。/然后/能/帮我/排好/这一周/吃什么/，/别老是/重复/。/还有/买菜的/清单/，/自动/列出来/，/买完/能/打个勾/。',
    clean: ['做一个家庭用的菜谱应用。', '要求：', [
      ['添加菜谱', ['操作方便', '拍张照，再写几句做法就行']],
      ['安排每周菜单', ['排好这一周吃什么', '不要总是重复']],
      ['生成买菜清单', ['自动列出', '买完能打个勾']],
    ]],
    note: '按全拼输入、打字每分钟 60 字、说话每分钟 200 字估算，识别和整理另需一两秒。',
  },
  rules: {
    title: '怎么写，你说了算。',
    lead: '发微信像聊天，写邮件像邮件。\n常用软件已经配好，写法随你改。',
    note: '示意，实际效果取决于所用的模型。',
    youSaid: '你说的',
    apps: { wechat: '微信', outlook: 'Outlook', codex: 'Codex' },
    // 同一句话落进两个软件（2026-12-23），和客户端「新功能」卡片里的演示是同一组句子
    // （client/src/features/whatsNew/demoText.ts），改一边要改另一边。结果是用对应的模板真跑出来的（2026-12-23，gpt-6-luna），别凭感觉改。
    takes: [
      {
        said: '嗯，字有点小，我妈看不清，按钮也弄大一点。颜色太花了，背景就用白的吧。然后首页那张图换成风景，不对，换成全家福，下面写上拍照的日期。',
        secs: 18,
        results: [
          { app: 'wechat', mode: '聊天回复', ask: '网页做好了，你看看哪里要改？', text: '字有点小，我妈看不清，按钮也弄大一点，颜色太花了，背景就用白的吧，然后首页那张图换成全家福，下面写上拍照的日期' },
          { app: 'codex', mode: 'AI 沟通', ask: '网页做好了，看看哪里要改？', text: '把首页那张图换成全家福，并在下面写上拍照日期。\n要求：\n- 字体调大，方便我妈看清\n- 按钮调大\n- 背景用白色，颜色不要太花' },
        ],
      },
      {
        said: '嗯，合同我看过了没什么问题，就是付款能不能分两次付啊，这周内给我个回复，谢谢。',
        secs: 8,
        results: [
          { app: 'wechat', mode: '聊天回复', ask: '合同看过了吗？', text: '合同我看过了，没什么问题，就是付款能不能分 2 次付啊，这周内给我个回复，谢谢' },
          { app: 'outlook', mode: '邮件', ask: '主题：回复：合同', text: '合同我看过了，没什么问题。付款能不能分两次付？\n\n麻烦您本周内回复。\n\n谢谢！' },
        ],
      },
    ],
  },
  // 上下文感知（用户 2026-12-23 提的：划线后按意思翻译、精简，接着上文的名字和序号写）。
  // was / now 是同一份文件说之前和说之后；**…** 是选中的那段、以及换上去的结果，| 是光标。
  // now 是用客户端真实提示词跑出来的（2026-12-23，gpt-6-luna），别凭感觉改。功能默认关闭，且不是每个软件都读得到，note 不能删。
  context: {
    title: '上下文感知。',
    lead: '选中文字，你说的话就是指令。\n翻译、精简、改语气，说一句就行。\n没选中，就参考上文的名字和序号接着写。',
    note: '默认关闭，在「AI 整理」页打开。部分软件不支持。',
    takes: [
      {
        file: '入住须知.txt', does: '翻译', secs: 2,
        said: '翻译成英文。',
        was: '民宿入住须知\n**门锁密码是 0628，进门右手边有拖鞋。\n垃圾请放到门口的桶里，晚上十点后小声一点。**',
        now: '民宿入住须知\n**The door lock code is 0628. There are slippers just inside the door on the right.\nPlease put the trash in the bin by the door, and keep the noise down after 10 p.m.**',
      },
      {
        file: '聚餐通知.txt', does: '精简', secs: 3,
        said: '嗯，太啰嗦了，精简一下。',
        was: '周六聚餐\n**大家好，关于这个周六的聚餐，因为天气预报说当天可能会下雨，所以我们商量了一下，决定把地点从公园改到林予安家里，时间还是不变，还是上午十一点。**',
        now: '周六聚餐\n**大家好，因周六可能下雨，聚餐地点改到林予安家，时间仍为上午十一点。**',
      },
      {
        file: '聚餐分工.txt', does: '接着写', secs: 5,
        said: '许木辰负责带饮料，还有，呃，纸杯。',
        was: '周六聚餐分工\n参加的人：林予安、陈知夏、许沐晨\n\n1. 林予安：准备场地和桌椅\n2. 陈知夏：买蛋糕和水果\n3. |',
        now: '周六聚餐分工\n参加的人：林予安、陈知夏、许沐晨\n\n1. 林予安：准备场地和桌椅\n2. 陈知夏：买蛋糕和水果\n3. **许沐晨：带饮料和纸杯。**',
      },
    ],
  },
  market: {
    title: '模板丰富，自由分享。',
    lead: '别人写好的，点一下就能用。\n你写的，也能分享。',
    note: '示意，以软件里实际的模板为准。',
    heads: ['模板市场', '我的润色模式'],
    // [图标, 名字, 来源]。图标见 build.mjs 的 PRESET_ICON。名字别和官方模板重复，这里演示的是用户分享的。
    shared: [['star', '朋友圈文案', '来自 小鹿'], ['service', '客服回复', '来自 阿凯'], ['book', '读书笔记', '来自 林间']],
    builtin: ['proofread', '忠实校对'],
    own: ['chart', '我的周报'],
    byYou: '来自 你',
    pending: '审核中',
    approved: '已上架',
  },
  selfhost: {
    title: '本地化部署，数据不出内网。',
    lead: '服务端开源，一条命令装好，全团队共用。',
    diagram: {
      boundary: '公司内网',
      people: [['研发', '在终端里写需求'], ['产品', '在文档里写评审'], ['运营', '在群里回消息']],
      server: 'SayIt 服务器',
      specs: [['语音识别', 'Qwen3-ASR'], ['AI 整理', '可接内网大模型'], ['录音', '识别完不保留']],
      outside: '互联网',
    },
    guide: '看服务器部署说明',
  },
  modes: {
    // 访客要决定的是「录音送去哪」。2026-12-22 起三张卡片并成一张图：白的是你的电脑，
    // 线停在里面就是录音没出去，线出去了就看它到哪。
    title: '声音去哪，你来定。',
    lead: '留在本机，或交给信得过的服务商，随时能换。',
    // 三样东西并排，不用点就都看得到。
    items: [
      { id: 'local', name: '本机', facts: ['录音不出电脑', '免费，不用联网'] },
      { id: 'cloud', name: '云 API', facts: ['直接发给服务商', '一个月几块钱'] },
      { id: 'server', name: '服务器', facts: ['识别完不保留', '体验服务器免费'] },
    ],
    // 识别和 AI 整理合成一排，每家只出现一次。本地模型按出品方留一个名字：千问含本地的 Qwen3-ASR，
    // SenseVoice 代表阿里的 SenseVoice / Fun-ASR，Nemotron 代表 NVIDIA 的 Nemotron / Parakeet。
    // 每项的第一个值是 server/web/img/logos/ 里的文件名；'plug' 是「OpenAI 兼容」这类没有品牌的协议入口。
    strip: {
      title: '识别和 AI 整理支持这些模型和服务商',
      items: [['qwen', '千问'], ['alibaba', 'SenseVoice'], ['nvidia', 'Nemotron'], ['doubao', '豆包'], ['mimo', '小米 MiMo'], ['openai', 'OpenAI'], ['gemini', 'Gemini'], ['deepseek', 'DeepSeek'], ['zhipu', '智谱 GLM'], ['groq', 'Groq'], ['openrouter', 'OpenRouter'], ['ollama', 'Ollama'], ['plug', 'OpenAI 兼容']],
    },
  },

  app: {
    title: '界面简洁，一看就会。',
    lead: '这就是真实的软件，随手点点看。',
    frameTitle: 'SayIt 主窗口（演示数据）',
  },
  faq: {
    title: '常见问题',
    // 每条第一句就是答案，再补一个具体细节（2026-10-18）。只留决定装不装的六条（2026-12-22）。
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
        q: '要换掉我现在的输入法吗？',
        a: '不用。SayIt 只占一个快捷键，打字照常用你的输入法，想说话时按一下快捷键就行。',
      },
      {
        q: '快捷键怎么用？',
        a: '默认按一下右 Alt 开始说，再按一下结束，整理好的文字直接打出来。想按住说也行：按住超过 0.3 秒，松开就停。快捷键能换成别的键或鼠标侧键。Mac 上默认是右 ⌘。',
      },
      {
        q: '支持哪些系统，配置要求高吗？',
        a: 'Windows 10 / 11，以及 Apple 芯片（M1 及以后）、macOS 14 及以上的 Mac，手机版暂时没有。配置要求不高，不需要显卡：本地模式用 CPU 就能跑，另外两种模式对电脑没有要求。',
      },
      {
        q: '和 Typeless、Wispr Flow 比怎么样？',
        a: '做的是同一件事。它们是订阅制的云服务；SayIt 免费开源，提示词能自己写，识别也能放在本机或公司内网。Windows 和 Mac 都能用。',
        guide: 'faqTypeless',
      },
    ],
  },
  closer: {
    title: '下一句，用说的。',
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
    serverGuide: '服务器部署说明',
    asrGuide: '语音识别配置',
    aiGuide: 'AI 润色配置',
    issues: 'GitHub Issues',
    feedback: '用户反馈',
    contributing: '贡献指南',
    video: 'B 站视频介绍',
    // 二维码图由 ../make-qr.py 生成。顺序：公众号、B 站、小红书。
    follow: {
      title: '扫码关注',
      items: [
        ['wechat', '公众号', '自刘地'],
        ['bilibili', 'B 站', '自刘地', 'https://space.bilibili.com/408773931'],
        ['xiaohongshu', '小红书', '自刘地', 'http://xhslink.com/m/AKvGPMtRLPZ'],
      ],
    },
    // 继续用 AGPL-3.0（用户 2026-12-23）。以后要换，改这里和 build.mjs 的 LICENSE_URL。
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
      '选中文字后用说话来翻译、精简或改写，也能接着上文的人名、术语和序号往下写',
      '热词、实时字幕和本地历史记录',
    ],
  },
}
