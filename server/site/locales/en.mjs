// English copy for the public site. Rendered by ../build.mjs into server/web/index.html.
// Positioning and the reasoning behind it: .kiro/design/positioning.md. Fewer words, more pictures.
//
// Markup inside example strings:
//   ~~text~~   a part the AI cleanup removes (filler, abandoned wording)
//   {{text}}   a misrecognized word that cleanup corrects
// The hero's `said` is what the overlay's live caption shows: the raw transcript, no markup.

export default {
  lang: 'en',
  locale: 'en',
  ogLocale: 'en_US',
  path: '/',
  meta: {
    title: 'SayIt · Free, open-source voice typing for Windows and Mac',
    description:
      'Press a shortcut, speak, and SayIt types a clean prompt into Claude Code, Codex, Kiro or anywhere you can type. Write your own cleanup prompts, keep your keyboard, run it locally or on your company’s server.',
    ogImage: '/img/og-en.jpg',
    ogImageAlt: 'SayIt: free, open-source voice typing for Windows and Mac',
  },
  skip: 'Skip to content',
  nav: {
    label: 'Main',
    home: 'SayIt home',
    rules: 'AI cleanup',
    selfhost: 'Self-hosting',
    models: 'Models',
    app: 'Tour',
    faq: 'FAQ',
    feedback: 'Feedback',
    github: 'SayIt on GitHub',
    download: 'Download',
    // The top-bar button shows the Windows and Apple marks side by side; screen readers get this.
    downloadLabel: 'Download SayIt for Windows or Mac',
    switchTo: { href: '/zh/', hreflang: 'zh-CN', label: '中文', title: '切换到中文' },
  },
  // Fixed overlay strings, as in client/src/i18n/locales/en.json.
  overlay: { live: 'Live', listening: 'Listening…', processing: 'Processing' },
  hero: {
    title: 'Just say it,<br>and write well.',
    lead: 'Press Right Alt and say what you want. A clean prompt lands in Claude Code, Codex, Kiro, or anywhere else you can type.',
    cta: 'Download for Windows',
    ctaMac: 'Download for Mac',
    cta2: 'Try it in your browser',
    macNote: 'The Mac version needs Apple silicon and macOS 14 or later',
    facts: ['Free and open source', 'Fully custom prompts', 'Self-host it for your team'],
    stage: {
      label:
        'Illustration: dictating to Claude Code, Codex and Kiro. The overlay shows the raw words live; once you stop, AI drops the fillers, follows the self-correction, fixes the terms and pastes the clean prompt in.',
      switchLabel: 'Choose an AI tool',
      // The tools' own interface text lives in build.mjs (TOOL_UI); only the conversation is here.
      tabs: [
        {
          app: 'claude',
          name: 'Claude Code',
          title: '✳ Claude Code',
          cwd: 'C:\\Users\\me\\shop',
          history: [
            ['user', 'The login form validation is broken, take a look'],
            ['tool', 'Read(src/pages/Login.tsx)', 'Read 86 lines'],
            ['tool', 'Update(src/pages/Login.tsx)', 'Updated src/pages/Login.tsx with 4 additions and 1 removal'],
            ['text', 'Fixed the form validation. All tests pass. What next?'],
          ],
          said: 'Um, so pull the retry logic into a hook, set the timeout to twenty, no wait, thirty seconds, and add unit tests.',
          typed: 'Pull the retry logic into a hook, set the timeout to 30 seconds, and add unit tests.',
          secs: 7,
        },
        {
          // The Codex desktop app (GUI), not the CLI (owner, 2026-10-16).
          app: 'codex',
          name: 'Codex',
          thread: 'Check the release scripts',
          threads: [
            ['sayit', [['Check the release scripts', 'now'], ['Fix the update loop', '2d']]],
            ['shop', [['Login form validation', '5d']]],
          ],
          history: [
            ['user', 'Read the release scripts first'],
            ['tool', 'Explored 2 files', 'release_preflight.ps1, publish_update.ps1'],
            ['text', 'Read 12 files. Ready when you are.'],
          ],
          said: 'Before the release check three things, first the version number, second that all tests pass, and, uh, third the changelog.',
          typed: 'Before the release, check three things:\n1. The version number\n2. That all tests pass\n3. The changelog',
          secs: 6,
        },
        {
          app: 'kiro',
          name: 'Kiro',
          project: 'notes-app',
          file: 'design.md',
          session: 'Notes cache design',
          doc: ['# Design', '', '## Overview', 'Notes are read far more than written,', 'so the list page needs a cache.', '', '## Cache', '- Approach: TBD', '- Invalidate on save'],
          history: [
            ['user', 'Write a design doc for this feature'],
            ['text', 'The design doc is ready. The cache approach is still open. Which one do you want?'],
            ['files', ['requirements.md', 'design.md']],
          ],
          said: 'For the cache in the design doc use read is, no actually, start with an in-memory cache and switch later.',
          typed: 'For the cache in the design doc, start with an in-memory cache and switch to Redis later.',
          secs: 5,
        },
      ],
    },
  },
  cleanup: {
    title: 'Think out loud. No draft needed.',
    lead: 'Ums, slips and changes of mind get cleaned up for you.',
    said: 'What you said',
    typed: 'What gets typed',
    examples: [
      {
        said: '~~So, um,~~ I think ~~the, uh,~~ the new build is ready for testing~~, you know~~.',
        typed: 'I think the new build is ready for testing.',
      },
      {
        said: 'Let’s meet at ~~ten, no, actually make it~~ eleven tomorrow.',
        typed: 'Let’s meet at 11 tomorrow.',
      },
      {
        said: 'Check the {{cooper netties}} config before we deploy.',
        typed: 'Check the Kubernetes config before we deploy.',
      },
    ],
    note: 'Illustrative. Real results depend on the speech model and the AI model you choose.',
  },
  rules: {
    // One screen (owner, 2026-11-10, after comparing with the Doubao IME page): heading, one line,
    // three short facts, the fan-out picture. The preset editor card is gone (the clickable app below
    // edits the same prompts), and the per-app rules became the third fact.
    title: 'Write the prompt, get the text you want.',
    lead: 'Say it once, and each preset types it its own way.',
    facts: ['Every built-in prompt is open', 'Write your own presets', 'Switches per app'],
    inputLabel: 'What you said',
    input: 'Um, so I fixed the form validation on the login page, and uh, added the unit tests too, can you tell the product team it’s ready for testing tomorrow.',
    builtin: 'Built in',
    custom: 'Custom',
    cards: [
      { name: 'Intent cleanup', kind: 'builtin', desc: 'Clear, concise writing', output: 'Fixed the login page form validation and added unit tests. Please tell the product team it’s ready for testing tomorrow.' },
      { name: 'Faithful cleanup', kind: 'builtin', desc: 'Your wording, errors fixed', output: 'I fixed the form validation on the login page and added the unit tests too. Can you tell the product team it’s ready for testing tomorrow?' },
      { name: 'Commit message', kind: 'custom', desc: 'Your own prompt', output: 'fix(login): repair form validation and add unit tests', mono: true },
      { name: 'Into Chinese', kind: 'custom', desc: 'Your own prompt', output: '登录页的表单校验已修复，单元测试也补上了。请告诉产品团队明天可以提测。' },
    ],
  },
  selfhost: {
    title: 'Self-host it for your team or company.',
    lead: 'The server is open source and runs on your own machine. The whole team shares one, and audio and text never leave your network.',
    // The fourth fact is what is left of the three-row speed table (2026-11-10); the full numbers
    // are in the README and llms.txt.
    facts: [
      ['container', 'One Docker Compose command'],
      ['link', 'Teammates just enter its address'],
      ['gauge', 'Concurrency limits and quotas built in'],
      ['zap', '5 minutes of audio in about 3 s on an A10G'],
    ],
    diagram: {
      boundary: 'Company network',
      people: ['Engineering', 'Product', 'Support'],
      server: 'SayIt server',
      serverSub: 'GPU · Qwen3-ASR',
      llm: 'In-house LLM',
      llmSub: 'Optional',
      outside: 'Internet',
      blocked: 'Stays inside',
    },
    github: 'View on GitHub',
    guide: 'Server guide',
  },
  // Where speech is recognized (owner, 2026-10-18: the old title, lead and table cards were weak).
  // Since 2026-11-10 the cards carry one line of cost and setup and no model lists; the models are
  // one strip under the cards. The first field of a strip item is a file in server/web/img/logos/;
  // 'plug' marks a protocol entry with no brand.
  modes: {
    title: 'You choose where your speech is recognized.',
    lead: 'Only two things differ: where the audio goes, and whose model hears it.',
    pc: 'Your PC',
    speak: 'You talk',
    items: [
      {
        id: 'local',
        name: 'Local mode',
        head: 'Works offline',
        dest: 'On your PC',
        privacy: 'Audio never leaves your PC',
        line: 'Free. Download one model first, from 240 MB.',
      },
      {
        id: 'cloud',
        name: 'Cloud API mode',
        head: 'The big providers’ models',
        dest: 'Provider',
        privacy: 'Audio goes straight to the provider, not through SayIt',
        line: 'Your own API key. Pay the provider for usage.',
      },
      {
        id: 'server',
        name: 'Server mode',
        tag: 'Default',
        head: 'Talk right after install',
        dest: 'Server',
        privacy: 'Audio goes to the server you connect to and is not kept',
        line: 'The trial server is free, with limits.',
      },
    ],
    // Recognition and AI cleanup in one row, each brand once. Local models go under their maker:
    // Qwen includes the local Qwen3-ASR, SenseVoice stands for Alibaba's SenseVoice / Fun-ASR,
    // Nemotron for NVIDIA's Nemotron / Parakeet.
    strip: {
      title: 'Models and providers',
      sub: 'Pick recognition and AI cleanup separately. AI cleanup works in every mode.',
      items: [['qwen', 'Qwen'], ['alibaba', 'SenseVoice'], ['nvidia', 'Nemotron'], ['doubao', 'Doubao'], ['mimo', 'Xiaomi MiMo'], ['openai', 'OpenAI'], ['gemini', 'Gemini'], ['deepseek', 'DeepSeek'], ['zhipu', 'Zhipu GLM'], ['groq', 'Groq'], ['openrouter', 'OpenRouter'], ['ollama', 'Ollama'], ['plug', 'OpenAI-compatible']],
    },
  },
  app: {
    title: 'App walkthrough',
    lead: 'This is the real SayIt main window, filled with sample data. Click around. Recording and model downloads need the desktop app, so they do nothing here.',
    tryLabel: 'Try',
    tries: [['history', 'Browse history'], ['engine', 'Switch recognition'], ['ai', 'Edit a prompt'], ['settings:appearance', 'Restyle the overlay']],
    frameTitle: 'SayIt main window (sample data)',
  },
  demo: {
    title: 'Try it in your browser',
    lead: 'Talk for a few seconds. The recording is sent to the SayIt trial server.',
    // 5 minutes, the app's own limit per take (MAX_RECORDING_SEC = 300); the server's default too.
    points: [['wand2', 'Cleaned up into written text as you stop'], ['clock', 'Up to 5 minutes per take'], ['user', 'Nothing to install, no sign-up']],
    window: 'SayIt web demo',
    start: 'Start recording',
    resultLabel: 'Result',
    placeholder: 'Press the button on the left and talk. Your text will appear here.',
    rawLabel: 'Raw transcript',
    copy: 'Copy text',
    again: 'Record again',
    play: 'Play recording',
    downloadAudio: 'Download recording',
    speed: 'Playback speed',
    noscript: 'The online demo needs JavaScript and a microphone. The desktop app works without it.',
  },
  faq: {
    title: 'Questions, answered.',
    // Each answer starts with the answer, then one concrete detail (owner, 2026-10-18: the old ones
    // were long and read like a manual).
    items: [
      {
        q: 'Is it free?',
        a: 'Yes. SayIt is free and open source, with no account to create. Only in Cloud API mode do you pay, and then you pay your provider directly for what you use.',
      },
      {
        q: 'Are my recordings kept?',
        a: 'Your history and recordings stay on your own PC. In Local mode the audio never leaves it; in Cloud API mode it goes straight to your provider; in Server mode the server recognizes it and does not keep it.',
      },
      {
        q: 'Is there a Mac or phone version?',
        a: 'Mac, yes: it needs Apple silicon (M1 or later) and macOS 14 or later, and the dmg is on GitHub. There is no phone version yet.',
      },
      {
        q: 'Do I have to replace my keyboard or input method?',
        a: 'No. SayIt only takes a shortcut. Keep typing as you do now, and press the shortcut when you want to talk.',
      },
      {
        q: 'Does it work in Claude Code, Codex and Kiro?',
        a: 'Yes. Text lands at the cursor, so terminals, IDEs, browsers and chat apps all work. The built-in conversational preset is made for instructing AI tools, and presets can switch per app.',
      },
      {
        q: 'How does the shortcut work?',
        a: 'Press Right Alt once to start and again to finish, and the cleaned-up text is typed for you. To talk while holding the key instead, hold it for more than 0.3 seconds and let go to finish. The shortcut can be another key or a mouse side button. Voice translate and Ask anything each work once you give them a key combination. On a Mac the default is Right ⌘ to start and finish.',
      },
      {
        q: 'Do I need a powerful PC?',
        a: 'No, and no GPU either. Server mode and Cloud API mode ask nothing of your PC. Local mode runs on the CPU and uses a GPU when there is one.',
      },
      {
        q: 'Which languages does it understand?',
        a: 'English, Chinese and a mix of the two all work well. For other languages it depends on the model: Nemotron 3.5 on your PC covers 32, and cloud providers such as OpenAI and Gemini cover more.',
      },
      {
        q: 'How do we run it inside our company?',
        a: 'Set up one NVIDIA GPU server with 16 GB of VRAM or more and start it with one Docker Compose command. Teammates enter its address under Voice engine → Server mode.',
      },
      {
        q: 'How does it compare with Typeless or Wispr Flow?',
        a: 'It does the same job. They are subscription cloud services; SayIt is free and open source, lets you write your own prompts, and can recognize speech on your computer or your company’s network. It runs on Windows and Mac.',
      },
    ],
  },
  closer: {
    title: 'Press Right Alt. Say it.',
    lead: 'Free for Windows 10 and 11, and macOS 14 or later.',
  },
  footer: {
    tagline: 'Free, open-source voice typing for Windows and Mac.',
    version: 'Latest version {v}',
    product: 'Product',
    docs: 'Docs',
    community: 'Community',
    download: 'Download',
    releases: 'All releases',
    changelog: 'Changelog',
    demo: 'Web demo',
    serverGuide: 'Server guide',
    asrGuide: 'Speech recognition setup (Chinese)',
    aiGuide: 'AI cleanup setup (Chinese)',
    issues: 'GitHub Issues',
    feedback: 'Feedback board',
    contributing: 'Contributing',
    video: '',
    wechat: '',
    // The license is moving to Apache-2.0 later (owner, 2026-10-13): change this and LICENSE_URL in build.mjs then.
    license: 'Open source under AGPL-3.0.',
    credits: 'Made by crosswk and contributors.',
  },
  jsonld: {
    category: 'Voice typing, speech to text',
    features: [
      'Voice typing in any Windows or Mac app with a global shortcut, alongside your existing keyboard',
      'Fully customizable cleanup prompts that switch per app',
      'Local speech recognition with GGUF models and GPU acceleration',
      'Cloud API mode with your own speech and AI provider keys',
      'Built-in team server, deployable inside a company network with Docker Compose',
      'Hotwords, live captions and local history',
    ],
  },
}
