/* SayIt public site: download link, hero replay, the framed app.
   All copy that crawlers should see lives in the HTML (server/site/build.mjs).
   There is no web demo any more (owner, 2026-12-22); the server's /ws/transcribe?client=web_demo is
   still there but nothing on the page uses it. */

const LOCALE = (document.documentElement.lang || 'en').toLowerCase().startsWith('zh') ? 'zh-CN' : 'en'

// iPads also say "Macintosh" in their UA; touch points tell them apart. SayIt doesn't run on an iPad,
// so it keeps the static Windows-first look rather than pushing a dmg it can't open.
const onMac = /Macintosh/.test(navigator.userAgent) && !(navigator.maxTouchPoints > 1)

// The one string the script writes into the page: the live caption before the first words arrive.
const LISTENING = LOCALE === 'zh-CN' ? '正在聆听…' : 'Listening…'
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)')

/* ── Overlay waveform: client/src/services/waveform.ts computeBarsFromPCM, ported ──
   Every bar is the RMS of one slice of the same audio frame, through an adaptive gain, a tanh
   soft clip and a slight centre bias, then smoothed: fast attack (0.45), slow decay (0.12).
   That is why the real bars rise together with the voice and sink gently; independent random
   heights (the previous version) flicker instead. Keep the constants identical to the app. */
const WAVE = { minHeight: 3, maxHeight: 18, attack: 0.45, decay: 0.12, centerShape: 0.15, gainTarget: 0.7, softClip: 1.5 }
const makeWave = (n) => ({ prev: Array(n).fill(WAVE.minHeight), peak: 0.05 })
const resetWave = (s) => {
  s.prev.fill(WAVE.minHeight)
  s.peak = 0.05
}
function stepWave(s, sliceRms, frameRms) {
  if (frameRms > s.peak) s.peak += (frameRms - s.peak) * 0.3
  else s.peak += (frameRms - s.peak) * 0.005
  s.peak = Math.max(0.02, Math.min(0.5, s.peak))
  const gain = WAVE.gainTarget / s.peak
  const n = s.prev.length
  const center = (n - 1) / 2
  for (let i = 0; i < n; i++) {
    const normalized = Math.tanh(sliceRms[i] * gain * WAVE.softClip)
    const shape = Math.max(0.7, 1 - (Math.abs(i - center) / Math.max(1, center)) * WAVE.centerShape)
    const target = Math.max(WAVE.minHeight, normalized * WAVE.maxHeight * shape)
    const prev = s.prev[i]
    s.prev[i] = target > prev ? prev + (target - prev) * WAVE.attack : prev + (target - prev) * WAVE.decay
  }
  return s.prev
}
// Slices of one speech frame differ a lot (pitch periods fall across them); silence is flat noise.
const synthSlices = (frame, n) => Array.from({ length: n }, () => frame * (0.45 + Math.random() * 1.1))
// How loud a voice is right now: phrases of uneven length with a breath between them, syllables of uneven
// stress. A plain sine is flattened by the adaptive gain and the bars just tremble at one height.
// Same formula as spokenLevel in client/src/features/whatsNew/demos.tsx.
function spokenLevel(t) {
  const stress = (k) => { const x = Math.sin(k * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x) }
  const phrase = Math.floor(t / 1.5)
  const within = t / 1.5 - phrase
  const breath = 0.68 + 0.14 * stress(phrase)
  if (within > breath) return 0.002
  const beat = t * 4.6
  const syllable = Math.sin((beat - Math.floor(beat)) * Math.PI) ** 1.3
  return 0.09 * (0.3 + 0.7 * stress(Math.floor(beat) + 50)) * (0.12 + 0.88 * syllable) * Math.min(1, (breath - within) * 8) * (0.85 + Math.random() * 0.3)
}
function paintBars(els, heights) {
  for (let i = 0; i < els.length; i++) {
    const h = Math.round(heights[i] ?? WAVE.minHeight)
    els[i].style.height = `${h}px`
    els[i].style.opacity = (0.7 + (Math.min(18, h) / 18) * 0.3).toFixed(2)
  }
}

/* ── One thing moves at a time ───────────────────────────────────────────── */

// With a tall window or the page zoomed out, the hero, the keyboard and the closing are all in view, and all
// of them moving left nothing to look at (owner, 2026-12-23). So they take turns: the one you are at plays,
// the others stand as finished pictures. Whoever is playing keeps the turn while most of it is in view;
// after that it is the first one down the page that is. Pointing at one gives it the turn.
const turns = (() => {
  const parts = []
  let mine = null
  let pointed = null
  let queued = false
  let settle = 0
  const share = (p) => {
    const r = p.el.getBoundingClientRect()
    const seen = Math.min(r.bottom, innerHeight) - Math.max(r.top, 64) // 64: the top bar
    return Math.max(0, seen) / Math.min(r.height, innerHeight - 64)
  }
  const choose = () => {
    if (document.hidden) return null
    if (pointed && share(pointed) > 0.3) return pointed
    if (mine && share(mine) > 0.6) return mine
    const seen = parts.map((p) => [share(p), p])
    const first = seen.find(([s]) => s > 0.6)
    if (first) return first[1]
    const [most, p] = seen.reduce((a, b) => (b[0] > a[0] ? b : a), [0, null])
    return most > 0.3 ? p : null
  }
  const update = () => {
    queued = false
    const next = choose()
    if (next === mine) return
    mine?.stop()
    mine = next
    // Not for something that is only passing by.
    clearTimeout(settle)
    if (next) settle = setTimeout(() => next.start(), 200)
  }
  const ask = () => {
    if (queued) return
    queued = true
    requestAnimationFrame(update)
  }
  addEventListener('scroll', ask, { passive: true })
  addEventListener('resize', ask)
  document.addEventListener('visibilitychange', update)
  return {
    // stop() has to leave the part as a finished picture. It can come before start() has been called.
    add(el, start, stop) {
      const p = { el, start, stop }
      parts.push(p)
      parts.sort((a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
      el.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') { pointed = p; ask() } })
      el.addEventListener('pointerleave', () => { if (pointed === p) pointed = null })
      ask()
    },
  }
})()

// How long a written result stays: long enough to read it, no longer. Everything before it, the speaking and
// the waiting, runs faster than life (owner, 2026-12-23: quicker overall, slow only where there is reading).
function readingMs(text) {
  const cjk = (text.match(/[\u3400-\u9fff]/g) || []).length
  return Math.min(3800, Math.max(1900, 1200 + cjk * 28 + (text.length - cjk) * 10))
}

/* ── The live caption ────────────────────────────────────────────────────── */

/* A port of client/src/overlay/smoothCaption.ts + CaptionBubble.tsx. Change the app first, then here.
   One thing moves: the front x, how far along the unwrapped text has been shown. The characters it
   has passed are visible and the bubble's right edge sits on it, so text and bubble cannot drift
   apart. The front chases the end of the text with a critically damped spring, so batches of words
   arriving from the recognizer join into one steady flow. At full width the text wraps instead;
   height grows to three lines, then the text slides up. */
const CAP = { maxWidth: 440, chrome: 34, caret: 4, maxHeight: 72, rate: 12, minSpeed: 90 }

function followStep(x, velocity, target, dtMs) {
  if (x >= target) return { x: target, velocity: 0 }
  const dt = Math.max(0, dtMs) / 1000
  const offset = x - target
  const drift = (velocity + CAP.rate * offset) * dt
  const decay = Math.exp(-CAP.rate * dt)
  const next = Math.max(target + (offset + drift) * decay, x + CAP.minSpeed * dt)
  if (next >= target) return { x: target, velocity: 0 }
  return { x: next, velocity: (velocity - CAP.rate * drift) * decay }
}

function makeCaption(cap, room) {
  const body = cap.querySelector('.ov-cap-body')
  const measure = cap.querySelector('[data-cap-measure]')
  const content = cap.querySelector('.ov-cap-content')
  const text = cap.querySelector('[data-cap-text]')
  let x = 0
  let velocity = 0
  let widest = 0
  let raf = 0
  const stop = () => cancelAnimationFrame(raf)

  const set = (target, { placeholder = false, instant = false } = {}) => {
    stop()
    const inner = Math.min(CAP.maxWidth, room()) - CAP.chrome
    cap.classList.toggle('is-empty', placeholder)
    content.style.width = `${inner}px`
    measure.textContent = target
    const node = measure.firstChild
    if (!node) return
    const ends = [0]
    for (const ch of target) ends.push(ends[ends.length - 1] + ch.length)
    const range = document.createRange()
    range.setStart(node, 0)
    const edgeOf = (n) => {
      if (n <= 0) return 0
      range.setEnd(node, ends[n])
      return range.getBoundingClientRect().width
    }
    const revealed = () => {
      let lo = 0
      let hi = ends.length - 1
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1
        if (edgeOf(mid) <= x + 0.5) lo = mid
        else hi = mid - 1
      }
      return lo
    }
    const end = edgeOf(ends.length - 1)
    const paint = () => {
      widest = Math.min(inner, Math.max(widest, x + (placeholder ? 0 : CAP.caret)))
      cap.style.width = `${widest + CAP.chrome}px`
      text.textContent = target.slice(0, ends[revealed()])
      const full = content.offsetHeight
      const shown = Math.min(full, CAP.maxHeight)
      body.style.height = `${shown}px`
      body.classList.toggle('is-over', full > shown)
      content.style.transform = `translateY(${shown - full}px)`
    }
    if (placeholder || instant) {
      x = end
      velocity = 0
      paint()
      if (placeholder) x = 0
      return
    }
    x = Math.min(x, end)
    paint()
    let last = null
    const step = (ts) => {
      const next = followStep(x, velocity, end, last === null ? 16 : ts - last)
      last = ts
      x = next.x
      velocity = next.velocity
      paint()
      if (x < end) raf = requestAnimationFrame(step)
    }
    if (x < end) raf = requestAnimationFrame(step)
  }
  const reset = () => {
    stop()
    x = 0
    velocity = 0
    widest = 0
  }
  return { set, reset }
}

/* The pill between recording and processing (client/src/overlay/pillMorph.ts and index.css): the last
   frame of bars flattens and gathers into the progress track, and the width springs to its new size. */
const SPRING = 'linear(0, 0.03, 0.106, 0.207, 0.32, 0.434, 0.543, 0.642, 0.728, 0.802, 0.862, 0.91, 0.948, 0.976, 0.996, 1.01, 1.019, 1.023, 1.025, 1.025, 1.024, 1.021, 1.018, 1.015, 1.013, 1.01, 1.008, 1.006, 1.004, 1.003, 1)'

function morphPill(pill, bars, change) {
  // Under CSS zoom, getBoundingClientRect is in zoomed px while an animated width is in CSS px: writing
  // the measured values back made the pill twice too wide for half a second. That is how the README and
  // email GIFs are recorded (html { zoom: 2 }), so it showed up there and nowhere else.
  const zoom = pill.currentCSSZoom || 1
  const from = pill.getBoundingClientRect().width / zoom
  const ghost = document.createElement('span')
  ghost.className = 'ov-collapse'
  ghost.style.setProperty('--collapse-scale', String(48 / (bars.length * 2.5 + (bars.length - 1) * 2)))
  bars.forEach((b) => {
    const g = b.cloneNode()
    g.style.setProperty('--from-h', b.style.height)
    ghost.append(g)
  })
  change()
  pill.append(ghost)
  setTimeout(() => ghost.remove(), 400)
  const to = pill.getBoundingClientRect().width / zoom
  const keys = [{ width: `${from}px` }, { width: `${to}px` }]
  try {
    pill.animate(keys, { duration: 500, easing: SPRING })
  } catch (_) {
    pill.animate(keys, { duration: 360, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' })
  }
}

/* ── Hero replay ─────────────────────────────────────────────────────────── */

/* The stage replays what the app does, phase for phase (client/src/overlay/Overlay.tsx):
   preparing (three dots in a 48px pill) -> listening (bars follow the voice; the live caption
   flows out as makeCaption describes) -> processing (the bars gather into the progress track, the
   caption fades) -> the overlay hides and the clean text is pasted in one go.
   The old version typed character by character into a growing, re-centring bubble with
   strike-throughs; the owner found it jittery and unlike the app (2026-10-13).
   Clicking a tab stops the replay and shows that tab's finished frame. */
function initReplay() {
  const fig = document.querySelector('[data-replay]')
  if (!fig) return
  const tabs = Array.from(fig.querySelectorAll('.switcher [role="tab"]'))
  const panes = tabs.map((t) => document.getElementById(t.getAttribute('aria-controls')))
  const pill = fig.querySelector('.ov-pill')
  const capEl = fig.querySelector('.ov-cap')
  const bars = Array.from(fig.querySelectorAll('.ov-bars i'))
  const timer = fig.querySelector('[data-timer]')
  if (!tabs.length || panes.some((p) => !p) || !capEl || !pill || !timer) return
  const cap = makeCaption(capEl, () => fig.clientWidth - 16)

  const scripts = tabs.map((tab, i) => {
    const typed = panes[i].querySelector('[data-typed]')
    return { typedEl: typed, typed: typed.textContent || '', said: tab.dataset.said || '', secs: Number(tab.dataset.secs) || 0 }
  })
  const rest = bars.map((b) => [b.style.height, b.style.opacity])
  const byChar = LOCALE === 'zh-CN'
  const sim = makeWave(bars.length)
  let run = 0
  let tick = 0
  let wave = 0
  let level = 0
  let speaking = false

  // Partial results arrive in small batches, as in the app's own preview (AppearancePage.tsx).
  const chunks = (text) => {
    const out = []
    if (byChar) {
      const ch = Array.from(text)
      for (let i = 0; i < ch.length;) {
        const n = 4 + Math.floor(Math.random() * 4)
        out.push(ch.slice(i, i + n).join(''))
        i += n
      }
    } else {
      const words = text.split(/(?<=\s)/)
      for (let i = 0; i < words.length;) {
        const n = 2 + Math.floor(Math.random() * 2)
        out.push(words.slice(i, i + n).join(''))
        i += n
      }
    }
    return out
  }
  // A synthetic voice fed through the app's own bar algorithm every 33ms (the app's frame rate):
  // syllables at ~4 per second while speaking, near-silence in the pauses.
  const startWave = () => {
    clearInterval(wave)
    resetWave(sim)
    const t0 = performance.now()
    wave = setInterval(() => {
      const t = (performance.now() - t0) / 1000
      const syllable = 0.35 + 0.65 * Math.abs(Math.sin(t * Math.PI * 4.2 + Math.sin(t * 1.7)))
      const frame = speaking ? level * syllable * (0.85 + Math.random() * 0.3) : 0.002 + Math.random() * 0.002
      paintBars(bars, stepWave(sim, synthSlices(frame, bars.length), frame))
    }, 33)
  }
  const stopWave = (atRest) => {
    clearInterval(wave)
    bars.forEach((b, i) => {
      b.style.height = atRest ? rest[i][0] : '3px'
      b.style.opacity = atRest ? rest[i][1] : '0.75'
    })
  }
  const show = (i) =>
    tabs.forEach((t, j) => {
      const on = j === i
      t.setAttribute('aria-selected', String(on))
      t.tabIndex = on ? 0 : -1
      panes[j].hidden = !on
    })
  const finish = (i) => {
    const s = scripts[i]
    show(i)
    cap.reset()
    cap.set(s.said, { instant: true })
    s.typedEl.textContent = s.typed
    timer.textContent = `${s.secs}s`
    stopWave(true)
  }

  const wait = (ms, id) =>
    new Promise((resolve, reject) => setTimeout(() => (id === run ? resolve() : reject(new Error('cancelled'))), ms))

  async function playTab(i, id) {
    const s = scripts[i]
    show(i)
    fig.dataset.state = 'idle'
    s.typedEl.textContent = ''
    s.typedEl.classList.remove('is-pasted')
    cap.reset()
    cap.set(LISTENING, { placeholder: true })
    timer.textContent = '0s'
    stopWave(false)
    await wait(450, id)
    fig.dataset.state = 'preparing'
    await wait(280, id)
    fig.dataset.state = 'listening'
    speaking = false
    startWave()
    const started = performance.now()
    clearInterval(tick)
    tick = setInterval(() => {
      timer.textContent = `${Math.floor((performance.now() - started) / 1000)}s`
    }, 250)
    await wait(300, id)
    let shown = ''
    for (const c of chunks(s.said)) {
      speaking = true
      level = 0.05 + Math.random() * 0.04
      await wait(230 + Math.random() * 110, id)
      shown += c
      cap.set(shown)
      // A breath after each clause: the bars sink (slowly, as the app's decay does) before the next words.
      if (/[，。、,.]\s*$/.test(c)) {
        speaking = false
        await wait(160, id)
      }
    }
    speaking = false
    await wait(400, id)
    clearInterval(tick)
    clearInterval(wave)
    morphPill(pill, bars, () => { fig.dataset.state = 'thinking' })
    await wait(850, id)
    fig.dataset.state = 'done'
    await wait(180, id)
    s.typedEl.textContent = s.typed
    s.typedEl.classList.add('is-pasted')
    await wait(readingMs(s.typed), id)
  }

  /* Plays Claude Code -> Codex -> Kiro -> Amazon Quick and starts over, for as long as it has the turn
     (owner, 2026-10-18: no replay button, keep cycling). Without it the finished picture of the tool it was
     at stands still; the next turn begins with that tool. */
  let on = false
  let current = 0
  const still = (i) => {
    run++
    current = i
    clearInterval(tick)
    clearInterval(wave)
    finish(i)
    fig.dataset.state = 'summary'
  }

  async function play(from = 0) {
    const id = ++run
    try {
      for (let i = from; ; i = (i + 1) % scripts.length) {
        current = i
        await playTab(i, id)
      }
    } catch (_) {
      /* a newer run took over: a tab was clicked */
    } finally {
      if (id === run) {
        clearInterval(tick)
        clearInterval(wave)
      }
    }
  }

  // Picking a tool plays it now, then the loop carries on from there.
  const pick = (i, focus) => {
    clearInterval(tick)
    if (focus) tabs[i].focus({ preventScroll: true })
    if (reduceMotion.matches) {
      still(i)
      return
    }
    if (on) void play(i)
    else still(i)
  }
  tabs.forEach((t, i) => t.addEventListener('click', () => pick(i, false)))
  fig.querySelector('.switcher').addEventListener('keydown', (e) => {
    const i = tabs.indexOf(document.activeElement)
    if (i < 0) return
    const j = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i - 1 + tabs.length) % tabs.length : -1
    if (j < 0) return
    e.preventDefault()
    pick(j, true)
  })

  // The static frame, in the caption's real geometry.
  finish(0)
  if (reduceMotion.matches) return
  turns.add(fig, () => { on = true; void play(current) }, () => { on = false; still(current) })
}

/* ── Typing against talking ──────────────────────────────────────────────── */

// Both sides run against one clock in seconds, the big number, sped up almost eight times, over and over while it has
// the turn (owner, 2026-12-22: it should be moving; playing once looked like a still). Left, the keys go
// down one by one, the seconds climb and the text comes out word by word. Right, the shortcut goes down
// twice and the text is there, at the point it would be in real time, and stays while the left goes on.
// The markup is the finished picture, which is what you get with reduced motion or without scripts.
function initRace() {
  const root = document.querySelector('[data-race]')
  if (!root || reduceMotion.matches) return
  const $ = (sel) => root.querySelector(sel)
  const PLAY = 9500
  const REST = 3000
  const typingSecs = Number(root.dataset.typingSecs)
  const talkingSecs = Number(root.dataset.talkingSecs)
  const scale = PLAY / typingSecs // ms on screen per second in the story
  const DOWN = 200 // how long the shortcut stays down
  // Right, one thing at a time: the key is there, goes down, and is gone; the voice; the key again; the text.
  const KEY = 300
  const VOICE = 700
  const TEXT = 750 // after the talking stops

  const wall = $('.keys')
  const keys = Array.from(wall.children)
  const chars = Array.from(wall.dataset.keys)
  const left = { n: $('.is-typing [data-count]'), clock: $('.is-typing [data-clock]'), live: $('.is-typing .live') }
  const right = { n: $('.is-talking [data-count]'), clock: $('.is-talking [data-clock]'), live: $('.is-talking .live') }
  const saved = $('[data-saved]')
  const caps = root.querySelectorAll('.two kbd')
  const bars = Array.from(root.querySelectorAll('.ov-bars i'))
  const timer = $('[data-timer]')
  const sim = makeWave(bars.length)
  const final = [left, right].map((s) => s.clock.textContent)

  // When each key goes down. People do not type like a metronome: uneven keys, a stop after a comma.
  let sum = 0
  const at = chars.map((c, i) => (sum += (0.5 + ((i * 7919) % 97) / 97) + (/[,.]/.test(chars[i - 1] || '') ? 7 : 0)))
  at.forEach((v, i) => { at[i] = (v / sum) * PLAY })

  // What the box says after k keys: the words chosen so far, and the letters still waiting for one.
  const words = wall.dataset.words?.split('/')
  const shown = []
  if (words) {
    let done = ''
    wall.dataset.keys.match(/[a-z]+ ?|[^a-z]/g).forEach((stretch, w) => {
      for (let i = 1; i < stretch.length; i++) shown.push([done, stretch.slice(0, i).trim()])
      done += words[w]
      shown.push([done, ''])
    })
  } else chars.forEach((_, i) => shown.push([wall.dataset.keys.slice(0, i + 1), '']))

  // The finished text keeps its place, unseen, so nothing jumps; the live text lies on top of it.
  const typed = document.createElement('p')
  const text = document.createTextNode('')
  const pending = document.createElement('u')
  typed.append(text, pending)
  typed.className = 'live-text'
  typed.setAttribute('aria-hidden', 'true')
  left.live.append(typed)

  const stopAt = talkingSecs * scale
  let pos = 0
  let pressed = -1
  let phase = ''
  let waveAt = 0

  const enter = (next) => {
    if (next === phase) return
    phase = next
    root.dataset.phase = next
    if (next === 'talk') resetWave(sim)
    else bars.forEach((b) => { b.style.height = '3px'; b.style.opacity = '0.75' })
  }
  const draw = (now) => {
    let k = pressed
    while (k + 1 < at.length && at[k + 1] <= pos) keys[++k].classList.add('is-down')
    for (let i = Math.max(0, pressed); i < k; i++) keys[i].classList.remove('is-now')
    if (k !== pressed) {
      pressed = k
      keys[k].classList.add('is-now')
      left.n.textContent = k + 1
      text.data = shown[k][0]
      pending.textContent = shown[k][1]
    }
    const over = pos >= PLAY
    if (over && k >= 0) keys[k].classList.remove('is-now')
    left.clock.textContent = over ? final[0] : Math.floor(pos / scale)

    const talked = Math.min(talkingSecs, pos / scale)
    const said = pos >= stopAt
    caps[0].classList.toggle('is-down', pos >= KEY && pos < KEY + DOWN)
    caps[1].classList.toggle('is-down', pos >= stopAt + KEY && pos < stopAt + KEY + DOWN)
    right.n.textContent = pos >= stopAt + KEY ? 2 : pos >= KEY ? 1 : 0
    const step = pos >= stopAt + TEXT ? 4 : said ? 3 : pos >= VOICE ? 2 : pos > 30 ? 1 : 0
    if (root.dataset.step !== String(step)) root.dataset.step = step
    right.clock.textContent = said ? final[1] : Math.floor(talked)
    timer.textContent = `${Math.floor(talked)}s`
    // Starts when the talking is done and climbs for as long as the typing goes on.
    saved.textContent = Math.max(0, Math.floor(Math.min(typingSecs, pos / scale) - talkingSecs))
    enter(over ? 'rest' : said ? 'said' : 'talk')
    if (!said && now - waveAt > 33) {
      waveAt = now
      const loud = pos < VOICE ? 0 : spokenLevel(now / 1000)
      paintBars(bars, stepWave(sim, synthSlices(loud, bars.length), loud))
    }
  }
  const restart = () => {
    pos = 0
    pressed = -1
    keys.forEach((k) => k.classList.remove('is-down', 'is-now'))
    left.n.textContent = 0
    text.data = ''
    pending.textContent = ''
  }

  let raf = 0
  let last = 0
  const frame = (now) => {
    pos += Math.min(100, now - last)
    last = now
    if (pos >= PLAY + REST) restart()
    draw(now)
    raf = requestAnimationFrame(frame)
  }
  // The finished picture: all the keys, both texts.
  const rest = () => {
    cancelAnimationFrame(raf)
    pos = PLAY
    draw(0)
    root.dataset.phase = phase = 'still'
  }
  root.classList.add('is-live')
  restart()
  rest()
  turns.add(root, () => { restart(); last = performance.now(); raf = requestAnimationFrame(frame) }, rest)
}

/* ── The template market ─────────────────────────────────────────────────── */

// A pointer adds someone else's preset, which flies over into your list; then it shares one of yours, which
// flies the other way, waits for review and is listed. At rest it is the markup: both already done.
function initMarket() {
  const root = document.querySelector('[data-market]')
  if (!root || reduceMotion.matches) return
  const $ = (sel) => root.querySelector(sel)
  const pointer = $('.mk-pointer')
  const added = $('[data-added]')
  const listed = $('[data-listed]')
  const status = $('[data-status]')
  const by = listed.querySelector('small')
  const pickRow = $('[data-picked]').closest('li')
  const ownRow = $('[data-share]').closest('li')
  // What happens, and when (ms).
  const END = 7800
  const script = [
    [400, () => point($('[data-pick]'))],
    [1100, () => {
      tap()
      root.classList.remove('is-before')
      fly(added, pickRow)
    }],
    [2700, () => point($('[data-share]'))],
    [3500, () => {
      tap()
      root.classList.remove('is-unlisted')
      status.textContent = root.dataset.pending
      status.classList.add('is-pending')
      by.style.visibility = 'hidden'
      fly(listed, ownRow)
    }],
    [5200, listedNow],
  ]
  function listedNow() {
    status.textContent = root.dataset.approved
    status.classList.remove('is-pending')
    by.style.visibility = ''
  }
  let running = []
  let at = null // where the pointer is, within the pane
  const spot = (el) => {
    const p = root.getBoundingClientRect()
    const q = el.getBoundingClientRect()
    return { x: q.left - p.left + q.width / 2 - 3, y: q.top - p.top + q.height / 2 - 2 }
  }
  const place = (from, to, ms) => {
    at = to
    pointer.style.transform = `translate(${to.x}px, ${to.y}px)`
    if (ms) running.push(pointer.animate([{ transform: `translate(${from.x}px, ${from.y}px)` }, { transform: pointer.style.transform }], { duration: ms, easing: 'cubic-bezier(.4, 0, .2, 1)' }))
  }
  const point = (el) => place(at, spot(el), 600)
  const tap = () => running.push(pointer.firstElementChild.animate([{ scale: 1 }, { scale: 0.78 }, { scale: 1 }], { duration: 260 }))
  const fly = (el, source) => {
    const a = source.getBoundingClientRect()
    const b = el.getBoundingClientRect()
    running.push(el.animate([{ transform: `translate(${a.left - b.left}px, ${a.top - b.top}px)` }, { transform: 'none' }], { duration: 550, easing: 'cubic-bezier(.3, 0, .1, 1)' }))
  }
  let pos = 0
  let next = 0
  let last = 0
  let raf = 0
  const begin = () => {
    pos = 0
    next = 0
    root.classList.add('is-playing', 'is-before', 'is-unlisted')
    place(null, { x: root.clientWidth * 0.47, y: root.clientHeight * 0.86 }, 0)
  }
  const frame = (now) => {
    pos += Math.min(100, now - last)
    last = now
    while (next < script.length && pos >= script[next][0]) script[next++][1]()
    if (pos > END) begin()
    raf = requestAnimationFrame(frame)
  }
  const rest = () => {
    cancelAnimationFrame(raf)
    running.forEach((x) => x.cancel())
    running = []
    root.classList.remove('is-playing', 'is-before', 'is-unlisted')
    listedNow()
  }
  turns.add(root.closest('.art'), () => { begin(); last = performance.now(); raf = requestAnimationFrame(frame) }, rest)
}

// Wraps the text in spans, one Chinese character or one word each. Punctuation stays with what it follows.
function cutUp(el) {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  const texts = []
  while (walk.nextNode()) texts.push(walk.currentNode)
  return texts.flatMap((node) => {
    const parts = node.data.match(/[\u3400-\u9fff][^\u3400-\u9fffA-Za-z0-9]*|[^\s\u3400-\u9fff]+\s*|\s+/g) || []
    const spans = parts.map((text) => {
      const u = document.createElement('span')
      u.className = 'u'
      u.textContent = text
      return u
    })
    node.replaceWith(...spans)
    return spans
  })
}

/* ── Said once, written down ─────────────────────────────────────────────── */

// One sentence in two apps: it is spoken word by word with the overlay's waveform going, then what gets
// written appears in both, all at once, as in the app.
// Several takes follow one another. At rest it is the markup: everything said and everything written.
function initSpoken() {
  if (reduceMotion.matches) return
  document.querySelectorAll('[data-spoken]').forEach((root) => {
    const THINK = 450
    const found = Array.from(root.querySelectorAll('[data-take]'))
    const takes = (found.length ? found : [root]).map((el) => {
      const units = cutUp(el.querySelector('.said'))
      const bars = Array.from(el.querySelectorAll('.ov-bars i'))
      const timer = el.querySelector('[data-timer]')
      const cjk = /[\u3400-\u9fff]/.test(el.querySelector('.said').textContent)
      const was = el.querySelector('[data-was]')
      const written = Array.from(el.querySelectorAll('[data-out], [data-now] mark'), (x) => x.textContent).join('')
      return {
        el, units, bars, timer,
        still: bars.map((b) => b.style.cssText),
        secs: parseInt(timer.textContent, 10),
        // A moment with the text as it was, before anything is said about it.
        look: was ? Math.min(1400, 600 + was.textContent.length * 8) : 0,
        talk: Math.min(3000, Math.max(1100, units.length * (cjk ? 60 : 110))),
        read: readingMs(written),
        sim: makeWave(bars.length),
      }
    })
    let now = 0 // which take
    let pos = 0
    let last = 0
    let waveAt = 0
    let raf = 0
    const show = (i) => takes.forEach((k, n) => {
      if (takes.length < 2) return
      k.el.classList.toggle('is-on', n === i)
      if (n === i) k.el.removeAttribute('aria-hidden')
      else k.el.setAttribute('aria-hidden', 'true')
    })
    const begin = (i) => {
      now = i
      pos = 0
      const k = takes[i]
      root.dataset.phase = k.look ? 'look' : 'talk'
      k.units.forEach((u) => u.classList.add('is-off'))
      resetWave(k.sim)
      show(i)
    }
    const frame = (t) => {
      const k = takes[now]
      pos += Math.min(100, t - last)
      last = t
      const said = pos - k.look
      const talking = said < k.talk
      const heard = Math.ceil(Math.min(1, said / (k.talk - 300)) * k.units.length)
      for (let i = 0; i < heard; i++) k.units[i].classList.remove('is-off')
      k.timer.textContent = `${Math.min(k.secs, Math.max(0, Math.floor((said / k.talk) * k.secs)))}s`
      const phase = said < 0 ? 'look' : talking ? 'talk' : said < k.talk + THINK ? 'think' : 'done'
      if (root.dataset.phase !== phase) root.dataset.phase = phase
      if (t - waveAt > 33) {
        waveAt = t
        const loud = talking && said > 0 ? spokenLevel(t / 1000) : 0
        paintBars(k.bars, stepWave(k.sim, synthSlices(loud, k.bars.length), loud))
      }
      if (said > k.talk + THINK + k.read) begin((now + 1) % takes.length)
      raf = requestAnimationFrame(frame)
    }
    const rest = () => {
      cancelAnimationFrame(raf)
      root.dataset.phase = 'still'
      takes.forEach((k) => {
        k.units.forEach((u) => u.classList.remove('is-off'))
        k.bars.forEach((b, i) => { b.style.cssText = k.still[i] })
        k.timer.textContent = `${k.secs}s`
      })
    }
    turns.add(root, () => { begin(now); last = performance.now(); raf = requestAnimationFrame(frame) }, rest)
  })
}

/* ── The closing ─────────────────────────────────────────────────────────── */

// The picture and the heading are already there; silk.js sets the one moving and voice.js speaks the other.
// Fetched three screens ahead: with one, a brisk scroll got there first and missed the beginning.
function initClosing() {
  const box = document.querySelector('[data-silk]')
  if (!box || reduceMotion.matches || !('IntersectionObserver' in window)) return
  const io = new IntersectionObserver(
    (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return
      io.disconnect()
      Promise.all([import(box.dataset.silk), import(box.dataset.voice)])
        .then(([{ link, silk }, { voice }]) => {
          // Where the voice is and how loud, for the silk; and whether they may move at all.
          const heard = { x: 0, level: 0, on: false }
          turns.add(box, () => { heard.on = true }, () => { heard.on = false })
          return Promise.all([voice(box, link, heard), silk(box, heard)])
        })
        .catch((e) => console.warn('closing:', e.message))
    },
    { rootMargin: '300% 0px' },
  )
  io.observe(box)
}

/* ── Config: direct download link and version ────────────────────────────── */

async function loadConfig() {
  const res = await fetch('/api/public/config', { cache: 'no-store', headers: { Accept: 'application/json' } })
  if (!res.ok) throw new Error(`config ${res.status}`)
  const cfg = await res.json()
  // Static HTML points at the GitHub release so crawlers and offline copies still work.
  // The server's own download endpoint is faster for most visitors, so prefer it when offered.
  // That endpoint only serves the Windows installer: the Windows buttons always take it, the generic
  // top-bar "Download" only for non-Mac visitors (on a Mac it stays on the GitHub release, where the dmg is).
  if (cfg.download_url) {
    document.querySelectorAll('[data-download-win]').forEach((a) => { a.href = cfg.download_url })
    if (!onMac) document.querySelectorAll('[data-download]').forEach((a) => { a.href = cfg.download_url })
  }
  if (cfg.download_version) {
    document.querySelectorAll('[data-version]').forEach((el) => {
      el.textContent = el.dataset.template.replace('{v}', `v${cfg.download_version}`)
      el.hidden = false
    })
  }
}

/* ── The top bar's download ──────────────────────────────────────────────── */

// Plain text while the two big buttons are in view, a button once they are gone: never two sets at once.
function initTopbar() {
  const bar = document.querySelector('.topbar')
  const buttons = document.querySelector('.hero-actions')
  if (!bar || !buttons || !('IntersectionObserver' in window)) return
  new IntersectionObserver(
    ([e]) => bar.classList.toggle('is-past', !e.isIntersecting && e.boundingClientRect.top < 64),
    { rootMargin: '-64px 0px 0px' },
  ).observe(buttons)
}

/* ── The app, framed (build.mjs appMock) ─────────────────────────────────── */

// The frame holds the real front end at the size of a real window and is scaled to the column, so
// the layout is the app's own instead of a reflow of it. Under 640px the window is the app's
// minimum width (800), so a phone gets a bigger picture of the same thing.

function initAppEmbed() {
  const box = document.querySelector('[data-am-embed]')
  const frame = box?.querySelector('iframe')
  if (!frame) return
  const fit = () => {
    const w = box.clientWidth
    if (!w) return
    const small = w < 640
    const winW = small ? 800 : 1120
    const winH = small ? 640 : 720
    const s = w / winW
    frame.style.width = `${winW}px`
    frame.style.height = `${winH}px`
    frame.style.transform = `scale(${s})`
    box.style.height = `${Math.round(winH * s)}px`
  }
  new ResizeObserver(fit).observe(box)
  fit()
}

/* ── Top nav: mark the section in view ────────────────────────────────────── */

function initScrollSpy() {
  const links = Array.from(document.querySelectorAll('.topnav [data-spy]'))
  const targets = links.map((a) => document.getElementById(a.dataset.spy)).filter(Boolean)
  if (!targets.length) return
  let queued = false
  const update = () => {
    queued = false
    // A section counts once its top has passed just under the bar and its bottom has not.
    const line = 96
    const active = targets.filter((el) => {
      const r = el.getBoundingClientRect()
      return r.top <= line && r.bottom > line
    }).pop()
    links.forEach((a) => {
      if (active && a.dataset.spy === active.id) a.setAttribute('aria-current', 'true')
      else a.removeAttribute('aria-current')
    })
  }
  window.addEventListener(
    'scroll',
    () => {
      if (queued) return
      queued = true
      requestAnimationFrame(update)
    },
    { passive: true },
  )
  update()
}

initScrollSpy()
initTopbar()
initReplay()
initRace()
initSpoken()
initMarket()
initAppEmbed()
initClosing()
// Without a backend the links stay on the GitHub release, which is what the HTML already says.
loadConfig().catch((e) => console.warn('config unavailable:', e.message))
