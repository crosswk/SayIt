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
    features: 'Features',
    selfhost: 'Self-hosting',
    faq: 'FAQ',
    feedback: 'Feedback',
    github: 'SayIt on GitHub',
    download: 'Download',
    // The top-bar button shows the Windows and Apple marks side by side; screen readers get this.
    downloadLabel: 'Download SayIt for Windows or Mac',
    switchTo: { href: '/zh/', hreflang: 'zh-CN', label: '中文', title: '切换到中文' },
  },
  // Fixed overlay strings, as in client/src/i18n/locales/en.json.
  overlay: { listening: 'Listening…', processing: 'AI cleanup' },
  hero: {
    title: 'Just say it, and write well.',
    lead: 'Press Right Alt and say what comes to mind. Finished text lands at your cursor. Free and open source.',
    cta: 'Download for Windows',
    ctaMac: 'Download for Mac',
    macNote: 'The Mac version needs Apple silicon and macOS 14 or later',
    stage: {
      label:
        'Illustration: dictating to Claude Code, Codex, Kiro and Amazon Quick. The overlay shows the raw words live; once you stop, AI drops the fillers, follows the self-correction, fixes the terms and pastes the clean prompt in.',
      switchLabel: 'Choose an AI tool',
      // The tools' own interface text lives in build.mjs (TOOL_UI); only the conversation is here.
      tabs: [
        {
          app: 'claude',
          name: 'Claude Code',
          title: '✳ Claude Code',
          cwd: 'C:\\Users\\me\\countdown',
          history: [
            ['user', 'I want a small web page that counts down to dates'],
            ['text', 'Sure. What should it do? Just tell me.'],
          ],
          said: 'Um, I put in a name and a date and it shows how many days are left, newest, no, soonest first, and birthdays start over every year.',
          typed: '1. Enter a name and a date, and see how many days are left\n2. Soonest first\n3. Birthdays start over every year',
          secs: 8,
        },
        {
          // The Codex desktop app (GUI), not the CLI (owner, 2026-10-16).
          app: 'codex',
          name: 'Codex',
          thread: 'Tidy up Downloads',
          threads: [
            ['My files', [['Tidy up Downloads', 'now'], ['Merge three expense sheets', '2d']]],
          ],
          history: [
            ['text', 'There are 214 files in Downloads. How would you like them sorted?'],
          ],
          said: 'Put the pictures together, the documents together, uh, delete the duplicates, no, don’t delete them yet, make me a list first.',
          typed: 'Sort them like this:\n1. Pictures together\n2. Documents together\n3. Don’t delete duplicates yet; list them for me first',
          secs: 7,
        },
        {
          app: 'kiro',
          name: 'Kiro',
          project: 'notes-app',
          file: 'design.md',
          session: 'Notes app design',
          doc: ['# Design', '', '## Overview', 'A simple notes app. Open it and write.', '', '## First version', '- Create, edit, delete notes', '- Search: TBD'],
          history: [
            ['text', 'The design doc is ready. Should search be in the first version?'],
          ],
          said: 'Leave search out of the first version, um, do folders first, no, tags first, and add search in the next one.',
          typed: 'Do tags in the first version, and add search in the next one.',
          secs: 6,
        },
        {
          app: 'quick',
          name: 'Amazon Quick',
          recent: ['Customer feedback', 'Travel expenses'],
          history: [
            ['user', 'Collect this week’s feedback'],
            ['text', 'Done. 46 in all, mostly refunds and shipping. What next?'],
          ],
          said: 'Make it a weekly report, focus on refunds, uh, refunds and shipping, then two, no, three slides, and send it to me by Friday.',
          typed: 'Make it a weekly report:\n1. Focus on refunds and shipping\n2. Then make 3 slides\n3. Send it to me by Friday',
          secs: 6,
        },
      ],
    },
  },
  // Typing against talking (2026-12-22). keys is every key this sentence takes; build.mjs counts them.
  // Times assume 45 words a minute typing and 150 talking.
  race: {
    title: '{typing} seconds to type, {talking} to say.',
    unit: 'seconds',
    saved: '{saved} s saved',
    lead: 'The same request, typed on the left and spoken on the right.',
    typing: { count: '{n} keystrokes', secs: 84, label: 'What you typed' },
    talking: { count: '{n} key presses', secs: 25, label: 'What SayIt wrote', key: 'Right Alt', start: 'start', stop: 'done' },
    // Someone who does not write software, asking for an app in plain words (owner, 2026-12-23). `clean` is what
    // the "Talking to AI" template really returned.
    keys: 'I want to make a recipe app for my family. Adding a recipe should be easy, take a photo and write a few lines about how to make it. Then it should plan what we eat this week and not keep repeating the same thing. And a shopping list, make it automatically, and let me tick things off when I have bought them.',
    clean: ['Make a recipe app for my family.', 'Requirements:', [
      ['Add recipes', ['Make it easy to add a recipe', 'Take a photo and write a few lines about how to make it']],
      ['Plan meals for the week', ['Automatically plan what we eat this week', 'Don’t keep repeating the same meals']],
      ['Create a shopping list automatically', ['Let me tick off items when I’ve bought them']],
    ]],
    note: 'Assumes 45 words a minute typing and 150 talking. Recognition and cleanup take another second or two.',
  },
  rules: {
    title: 'You decide how it writes.',
    lead: 'Chat in WhatsApp, a proper email in Outlook.\nThe usual apps are set up. Change any style.',
    note: 'Illustrative. Results depend on the models you use.',
    youSaid: 'You said',
    apps: { teams: 'Teams', outlook: 'Outlook', whatsapp: 'WhatsApp', codex: 'Codex' },
    // The same sentences as the what's-new card in the app (client/src/features/whatsNew/demoText.ts).
    // Change both together. The results are what the templates really returned (2026-12-23, gpt-6-luna).
    takes: [
      {
        said: 'Um, the text is a bit small, my mom can’t read it, and make the buttons bigger too. The colors are a bit much, just use a white background. Then swap the picture on the home page for the beach one, no, the family photo, and put the date it was taken under it.',
        secs: 20,
        results: [
          { app: 'whatsapp', mode: 'Chat reply', ask: 'The page is ready. Anything to change?', text: 'The text is a bit small, my mom can’t read it, and make the buttons bigger too. The colors are a bit much, just use a white background. Then swap the picture on the home page for the family photo, and put the date it was taken under it' },
          { app: 'codex', mode: 'Talking to AI', ask: 'The page is ready. What should I change?', text: 'Make the text larger so my mom can read it, and make the buttons bigger. Use a white background instead of the current colors.\n\nRequirements:\n- Replace the picture on the home page with the family photo.\n- Put the date it was taken under the photo.' },
        ],
      },
      {
        said: 'Um, I read the contract and it’s fine, just the payment, could we split it into two, and get back to me this week, thanks.',
        secs: 8,
        results: [
          { app: 'teams', mode: 'Chat reply', ask: 'Have you read the contract?', text: 'I read the contract and it’s fine. Could we split the payment into 2? Get back to me this week, thanks' },
          { app: 'outlook', mode: 'Email', ask: 'Subject: Re: Contract', text: 'I read the contract, and it’s fine except for the payment. Could we split it into two payments?\n\nCould you get back to me this week?\n\nThanks,' },
        ],
      },
    ],
  },
  // Context-aware writing. was / now: the same document before and after; **…** is the selection and then
  // what replaced it, | is the caret. `now` is what the app's own prompts really returned (2026-12-23,
  // gpt-6-luna). It is off by default and cannot read every app, so the note stays.
  context: {
    title: 'Context awareness.',
    lead: 'Select text, and what you say is the instruction.\nTranslate it, shorten it, change the tone.\nWith nothing selected, it carries on from the names and numbering above.',
    note: 'Off by default: turn it on under AI cleanup. Some apps are not supported.',
    takes: [
      {
        file: 'House notes.txt', does: 'Translate', secs: 3,
        said: 'Translate this into Spanish.',
        was: 'House notes\n**The door code is 0628. Slippers are on your right as you come in.\nPlease put trash in the bin by the door, and keep it down after 10 pm.**',
        now: 'House notes\n**El código de la puerta es 0628. Las pantuflas están a tu derecha al entrar.\nPor favor, tira la basura en el cubo que está junto a la puerta y no hagas ruido después de las 10 p. m.**',
      },
      {
        file: 'Lunch.txt', does: 'Tighten', secs: 4,
        said: 'Um, this is too long, tighten it up.',
        was: 'Saturday lunch\n**Hi everyone, about lunch this Saturday, since the forecast says it might rain that day, we talked it over and decided to move it from the park to Maya’s place. The time is not changing, so it is still 11 am.**',
        now: 'Saturday lunch\n**Hi everyone, due to possible rain, we’re moving Saturday’s lunch from the park to Maya’s place. Same time: 11 am.**',
      },
      {
        file: 'Who does what.txt', does: 'Carry on', secs: 5,
        said: 'Um, Shivon brings drinks and, uh, paper cups.',
        was: 'Saturday lunch: who does what\nComing: Maya, Siobhan, Kaito\n\n1. Maya: tables and chairs\n2. Kaito: cake and fruit\n3. |',
        now: 'Saturday lunch: who does what\nComing: Maya, Siobhan, Kaito\n\n1. Maya: tables and chairs\n2. Kaito: cake and fruit\n3. **Siobhan: drinks and paper cups.**',
      },
    ],
  },
  market: {
    title: 'Plenty of templates, free to share.',
    lead: 'Add a ready-made one with a click.\nShare your own.',
    note: 'Illustrative. See the app for what is in the market today.',
    heads: ['Template market', 'My presets'],
    shared: [['star', 'Social posts', 'by Maya'], ['service', 'Support reply', 'by Ken'], ['book', 'Reading notes', 'by Lin']],
    builtin: ['proofread', 'Faithful proofread'],
    own: ['chart', 'Weekly report'],
    byYou: 'by you',
    pending: 'In review',
    approved: 'Listed',
  },
  selfhost: {
    title: 'Host it yourself. Data stays in.',
    lead: 'An open-source server, one command to install, shared by the whole team.',
    diagram: {
      boundary: 'Company network',
      people: [['Engineering', 'in the terminal'], ['Product', 'in a document'], ['Support', 'in a chat']],
      server: 'SayIt server',
      specs: [['Speech', 'Qwen3-ASR'], ['AI cleanup', 'Your in-house LLM'], ['Audio', 'Not kept']],
      outside: 'Internet',
    },
    guide: 'Read the server guide',
  },
  // Where speech is recognized (owner, 2026-10-18: the old title, lead and table cards were weak).
  // Since 2026-11-10 the cards carry one line of cost and setup and no model lists; the models are
  // one strip under the cards. The first field of a strip item is a file in server/web/img/logos/;
  // 'plug' marks a protocol entry with no brand.
  modes: {
    // The visitor decides where the audio goes. One picture since 2026-12-22 (three cards before):
    // the white area is your computer, and a line either stays inside it or leaves.
    title: 'Your voice goes where you say.',
    lead: 'Keep it on your computer, or hand it to a provider you trust. Switch any time.',
    // Three things side by side, all visible without a click.
    items: [
      { id: 'local', name: 'Your computer', facts: ['Audio never leaves', 'Free, works offline'] },
      { id: 'cloud', name: 'Cloud API', facts: ['Straight to the provider', 'Pay for usage'] },
      { id: 'server', name: 'A server', facts: ['Audio is not kept', 'The trial one is free'] },
    ],
    // Recognition and AI cleanup in one row, each brand once. Local models go under their maker:
    // Qwen includes the local Qwen3-ASR, SenseVoice stands for Alibaba's SenseVoice / Fun-ASR,
    // Nemotron for NVIDIA's Nemotron / Parakeet. The first field of an item is a file in
    // server/web/img/logos/; 'plug' marks a protocol entry with no brand.
    strip: {
      title: 'Models and providers for recognition and AI cleanup',
      items: [['qwen', 'Qwen'], ['alibaba', 'SenseVoice'], ['nvidia', 'Nemotron'], ['doubao', 'Doubao'], ['mimo', 'Xiaomi MiMo'], ['openai', 'OpenAI'], ['gemini', 'Gemini'], ['deepseek', 'DeepSeek'], ['zhipu', 'Zhipu GLM'], ['groq', 'Groq'], ['openrouter', 'OpenRouter'], ['ollama', 'Ollama'], ['plug', 'OpenAI-compatible']],
    },
  },
  app: {
    title: 'Simple from the first look.',
    lead: 'This is the real app. Click around.',
    frameTitle: 'SayIt main window (sample data)',
  },
  faq: {
    title: 'Questions, answered.',
    // Each answer starts with the answer, then one concrete detail (owner, 2026-10-18). Six on the
    // page (2026-12-22): the ones that decide whether to install. `more` only goes into llms.txt.
    items: [
      {
        q: 'Is it free?',
        a: 'Yes. SayIt is free and open source, with no account to create. Only in Cloud API mode do you pay, and then you pay your provider directly for what you use.',
      },
      {
        q: 'Are my recordings kept?',
        a: 'Your history and recordings stay on your own computer. In Local mode the audio never leaves it; in Cloud API mode it goes straight to your provider; in Server mode the server recognizes it and does not keep it.',
      },
      {
        q: 'Do I have to replace my keyboard or input method?',
        a: 'No. SayIt only takes a shortcut. Keep typing as you do now, and press the shortcut when you want to talk.',
      },
      {
        q: 'How does the shortcut work?',
        a: 'Press Right Alt once to start and again to finish, and the cleaned-up text is typed for you. To talk while holding the key instead, hold it for more than 0.3 seconds and let go to finish. The shortcut can be another key or a mouse side button. On a Mac the default is Right ⌘.',
      },
      {
        q: 'What does it run on?',
        a: 'Windows 10 and 11, and Macs with Apple silicon (M1 or later) on macOS 14 or later. There is no phone version yet. You do not need a powerful computer or a GPU: Local mode runs on the CPU, and the other two modes ask nothing of your computer.',
      },
      {
        q: 'How does it compare with Typeless or Wispr Flow?',
        a: 'It does the same job. They are subscription cloud services; SayIt is free and open source, lets you write your own prompts, and can recognize speech on your computer or your company’s network. It runs on Windows and Mac.',
      },
    ],
    more: [
      {
        q: 'Does it work in Claude Code, Codex and Kiro?',
        a: 'Yes. Text lands at the cursor, so terminals, IDEs, browsers and chat apps all work. The built-in conversational preset is made for instructing AI tools, and presets can switch per app.',
      },
      {
        q: 'Which languages does it understand?',
        a: 'English, Chinese and a mix of the two all work well. For other languages it depends on the model: Nemotron 3.5 on your PC covers 32, and cloud providers such as OpenAI and Gemini cover more.',
      },
      {
        q: 'How do we run it inside our company?',
        a: 'Set up one NVIDIA GPU server with 16 GB of VRAM or more and start it with one Docker Compose command. Teammates enter its address under Voice engine → Server mode.',
      },
    ],
  },
  closer: {
    title: 'Say the next one.',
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
    serverGuide: 'Server guide',
    asrGuide: 'Speech recognition setup (Chinese)',
    aiGuide: 'AI cleanup setup (Chinese)',
    issues: 'GitHub Issues',
    feedback: 'Feedback board',
    contributing: 'Contributing',
    video: '',
    follow: null,
    // Staying on AGPL-3.0 (owner, 2026-12-23). If that ever changes, change this and LICENSE_URL in build.mjs.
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
      'Select text and say how to translate, shorten or rewrite it, or carry on with the names and numbering already there',
      'Hotwords, live captions and local history',
    ],
  },
}
