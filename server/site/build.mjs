#!/usr/bin/env node
// Builds the public site from one source of copy:
//   locales/en.mjs     -> server/web/index.html
//   locales/zh-CN.mjs  -> server/web/zh/index.html
// plus robots.txt, sitemap.xml and llms.txt.
//
// Why static pages instead of the old runtime i18n: crawlers and AI assistants read the HTML as
// served. The old page shipped English markup and swapped in Chinese with JavaScript, so the
// Chinese page did not exist for search engines, and the share card was always English.
//
// Usage: node server/site/build.mjs   (no dependencies; output is committed, the server has no build step)

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import en from './locales/en.mjs'
import zh from './locales/zh-CN.mjs'
import lucide from './lucide.mjs'
import { guides, guidePaths, guideMenu } from './guides.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const WEB = path.resolve(HERE, '../web')
const ORIGIN = 'https://sayitapp.site'
const REPO = 'https://github.com/crosswk/SayIt'
const RELEASES = `${REPO}/releases/latest`
const LICENSE_URL = 'https://www.gnu.org/licenses/agpl-3.0.html'
// Bump when the page content changes meaningfully; feeds sitemap <lastmod>.
// A build date would change on every run and make the output non-reproducible.
const UPDATED = '2026-12-22'
const LOCALES = [en, zh]

// The public feedback board only exists on the deployed site (it needs a backend the public
// repository does not ship). Link to it only when the page is actually here, so self-hosters
// never get a dead link.
const HAS_FEEDBACK = fs.existsSync(path.join(WEB, 'feedback.html'))

const DOCS = {
  readme: `${REPO}#readme`,
  readmeZh: `${REPO}/blob/main/README.zh-CN.md`,
  server: `${REPO}/blob/main/server/README.md`,
  changelog: `${REPO}/blob/main/CHANGELOG.md`,
  contributing: `${REPO}/blob/main/CONTRIBUTING.md`,
  issues: `${REPO}/issues`,
  releases: `${REPO}/releases`,
  asr: `${REPO}/blob/main/docs/${encodeURIComponent('SayIt 语音识别配置.md')}`,
  ai: `${REPO}/blob/main/docs/${encodeURIComponent('SayIt AI 润色供应商配置.md')}`,
  video: 'https://www.bilibili.com/video/BV1JLTs6REPU/',
}

/* ── helpers ─────────────────────────────────────────────────────────────── */

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

/* Line endings: a paragraph must never end on a line holding two or three characters
   (owner, 2026-10-13). CSS text-wrap: pretty only protects the last *word*, and in Chinese every
   character is a word, so it cannot stop "的。" from wrapping alone. Gluing the tail into one
   unbreakable run can: the last line then always carries at least that run.
   Chinese: the last clause (4–12 characters) or else the last 6 characters. English: the last two
   words, three when the last one is short. */
const CJK = /[\u3400-\u9fff\uf900-\ufaff]/
const CLAUSE_END = '，、；：。！？'

const LATIN = /[A-Za-z0-9.\-+ \u00a0]/

function splitTail(raw) {
  const s = String(raw ?? '')
  if (CJK.test(s)) {
    const ch = Array.from(s)
    if (ch.length <= 3) return [s, '']
    // Short copy needs it too: a 10-character hint in a narrow card can still drop "束" alone
    // (seen in the settings mock, 2026-10-18). Keep the last four together.
    let cut = ch.length - (ch.length <= 12 ? 4 : 6)
    // Whole clauses read better than six arbitrary characters: take the last clause, or the
    // last two when the last is very short ("……另设一个键，按住说话。" keeps "一个键" together).
    for (let i = ch.length - 2; ch.length > 12 && i >= Math.max(1, ch.length - 20); i--) {
      if (!CLAUSE_END.includes(ch[i])) continue
      const len = ch.length - 1 - i
      if (len >= 6 && len <= 18) {
        cut = i + 1
        break
      }
      if (len > 18) break
    }
    // Never start the tail inside a Latin word or a number with its unit ("16 GB").
    while (cut > 0 && LATIN.test(ch[cut - 1]) && LATIN.test(ch[cut])) cut--
    if (ch[cut] === ' ') cut++
    // A line may not start with a comma or full stop; leave it on the line above.
    if (CLAUSE_END.includes(ch[cut])) cut++
    return [ch.slice(0, cut).join(''), ch.slice(cut).join('')]
  }
  const words = s.split(' ')
  if (words.length < 4) return [s, '']
  const keep = words[words.length - 1].replace(/[^\w]/g, '').length <= 4 ? 3 : 2
  return [words.slice(0, -keep).join(' ') + ' ', words.slice(-keep).join('\u00a0')]
}

const glued = (tail) => (tail ? (CJK.test(tail) ? `<span class="nb">${esc(tail)}</span>` : esc(tail)) : '')
// A number never wraps away from its unit: "16 GB", "0.8 s".
// Product names are not split either ("Claude / Code").
const units = (s) =>
  String(s ?? '')
    .replace(/(\d) (GB|MB|KB|TB|ms|s)\b/g, '$1\u00a0$2')
    .replace(/\b(Claude|Docker|Wispr) (Code|Compose|Flow)\b/g, '$1\u00a0$2')
const para = (raw) => {
  const [head, tail] = splitTail(units(raw))
  return esc(head) + glued(tail)
}
// A line break in the copy is a line break on the page.
const lines = (raw) => raw.split('\n').map(para).join('<br>')

/* Headings never leave one or two characters on a line (owner, 2026-10-18: "在浏览器里试试" broke
   as "…试" / "试" in a narrow column). Chinese headings break only between clauses: each clause is
   one unbreakable run, and --hl (the longest clause, in em) lets the CSS cap the font size so that
   run always fits its column (style.css, "Headings"). English keeps its last two words together. */
const CJK_WIDE = /[\u3000-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/
function heading(raw) {
  const s = units(raw)
  if (!CJK.test(s)) {
    const [head, tail] = splitTail(s)
    return { html: esc(head) + esc(tail), attr: '' }
  }
  const clauses = s.match(new RegExp(`[^${CLAUSE_END}]+[${CLAUSE_END}]*|[${CLAUSE_END}]+`, 'g')) || [s]
  const em = (c) => Array.from(c).reduce((n, x) => n + (CJK_WIDE.test(x) ? 1 : 0.56), 0)
  const longest = Math.max(...clauses.map(em))
  return {
    html: clauses.map((c) => `<span class="hc">${esc(c)}</span>`).join(''),
    attr: ` style="--hl:${longest.toFixed(2)}"`,
  }
}
// <h2 id="x">…</h2> with the heading treatment.
const hx = (tag, raw, attrs = '') => {
  const h = heading(raw)
  return `<${tag}${attrs}${h.attr}>${h.html}</${tag}>`
}

// ~~removed~~ and {{misheard}} markers -> <del> / <del class="misheard">
function speech(s) {
  const parts = String(s).split(/(~~[^~]+~~|\{\{[^}]+\}\})/).filter(Boolean)
  const html = parts.map((part, i) => {
    if (part.startsWith('~~')) return `<del>${esc(part.slice(2, -2))}</del>`
    if (part.startsWith('{{')) return `<del class="misheard">${esc(part.slice(2, -2))}</del>`
    // Glue the end of the sentence so a struck-through phrase never leaves "的。" alone below it.
    if (i === parts.length - 1) {
      const ch = Array.from(part)
      if (CJK.test(part) && ch.length > 6) return esc(ch.slice(0, -6).join('')) + glued(ch.slice(-6).join(''))
      if (CJK.test(part)) return glued(part)
      return para(part)
    }
    return esc(part)
  })
  // A sentence ending in a struck phrase ("…, ~~you know~~.") must not leave "know." alone on the
  // last line: keep that phrase and its full stop together.
  const n = parts.length
  if (n >= 2 && Array.from(parts[n - 1]).length <= 2 && /^(~~|\{\{)/.test(parts[n - 2])) {
    html.splice(n - 2, 2, `<span class="nb">${html[n - 2]}${esc(parts[n - 1])}</span>`)
  }
  return html.join('')
}

/* The overlay's default waveform theme, "black-rainbow" (client/src/overlay/Overlay.tsx,
   getListeningBarColor): hue 140 -> 30 across the bars, a little lighter in the middle.
   The site draws the same bars so the page and the app share one colour signature. */
// The brand name as outlines (Nunito 800), so no web font is needed. Same path as client/src/components/ui/brand-wordmark.tsx.
const WORDMARK = '<svg viewBox="40 -899 2445 1094" aria-hidden="true" fill="currentColor" style="height:1.2em;width:2.68em;flex:none"><path d="M323 11Q281 11 237 4Q194 -2 154 -14Q115 -26 84 -44Q62 -56 53 -75Q44 -95 47 -115Q49 -135 62 -150Q74 -166 93 -171Q113 -175 137 -163Q178 -140 226 -129Q275 -118 323 -118Q396 -118 427 -141Q458 -163 458 -197Q458 -226 436 -243Q414 -260 359 -272L246 -296Q150 -316 104 -364Q57 -413 57 -492Q57 -542 78 -583Q99 -624 137 -654Q175 -684 227 -700Q280 -716 343 -716Q399 -716 453 -702Q507 -689 548 -663Q568 -651 575 -633Q583 -614 580 -595Q578 -577 566 -563Q553 -549 534 -545Q515 -541 488 -554Q455 -571 418 -579Q381 -587 342 -587Q300 -587 271 -576Q241 -565 226 -545Q210 -525 210 -499Q210 -470 231 -452Q252 -434 304 -423L417 -399Q515 -378 563 -331Q611 -285 611 -209Q611 -159 591 -119Q571 -78 533 -49Q495 -20 442 -5Q389 11 323 11ZM875 11Q821 11 778 -10Q735 -31 711 -67Q687 -103 687 -148Q687 -202 715 -233Q743 -265 806 -278Q869 -292 973 -292H1026V-214H974Q923 -214 892 -208Q860 -203 847 -190Q833 -177 833 -154Q833 -126 853 -108Q872 -90 909 -90Q938 -90 960 -103Q983 -117 996 -140Q1009 -164 1009 -194V-309Q1009 -353 989 -371Q969 -390 921 -390Q894 -390 862 -383Q831 -377 793 -362Q771 -352 754 -358Q737 -363 728 -378Q719 -392 719 -410Q719 -427 729 -444Q739 -460 762 -468Q809 -487 850 -494Q892 -501 927 -501Q1004 -501 1053 -478Q1103 -456 1128 -409Q1153 -363 1153 -290V-68Q1153 -31 1135 -11Q1117 9 1083 9Q1049 9 1030 -11Q1012 -31 1012 -68V-105L1019 -99Q1013 -65 993 -41Q974 -16 944 -3Q914 11 875 11ZM1410 189Q1384 189 1367 175Q1350 161 1347 139Q1344 116 1355 91L1422 -57V5L1245 -401Q1235 -427 1238 -450Q1242 -472 1261 -486Q1279 -499 1312 -499Q1339 -499 1356 -487Q1372 -474 1386 -439L1504 -139H1472L1594 -440Q1608 -474 1625 -486Q1643 -499 1673 -499Q1699 -499 1714 -486Q1730 -472 1733 -450Q1737 -428 1725 -402L1490 131Q1475 165 1456 177Q1438 189 1410 189ZM1910 9Q1872 9 1852 -12Q1832 -33 1832 -71V-634Q1832 -672 1852 -693Q1872 -714 1910 -714Q1947 -714 1967 -693Q1987 -672 1987 -634V-71Q1987 -33 1968 -12Q1948 9 1910 9ZM2367 11Q2298 11 2251 -12Q2205 -35 2183 -79Q2160 -123 2160 -190V-378H2118Q2090 -378 2074 -393Q2059 -408 2059 -434Q2059 -462 2074 -476Q2090 -491 2118 -491H2160V-567Q2160 -605 2180 -624Q2200 -644 2236 -644Q2273 -644 2292 -624Q2311 -605 2311 -567V-491H2406Q2434 -491 2449 -476Q2464 -462 2464 -434Q2464 -408 2449 -393Q2434 -378 2406 -378H2311V-196Q2311 -154 2331 -133Q2350 -112 2393 -112Q2408 -112 2421 -115Q2434 -118 2445 -119Q2459 -120 2468 -110Q2477 -101 2477 -69Q2477 -45 2469 -27Q2461 -9 2441 -1Q2428 4 2405 7Q2383 11 2367 11Z"/></svg>'
const barColor = (i, n) => {
  const t = i / Math.max(1, n - 1)
  return `hsl(${140 - Math.round(t * 110)} 95% ${64 - Math.round(Math.abs(t - 0.5) * 12)}%)`
}
// A spoken phrase, not a sine: uneven peaks, quieter at both ends.
const SPEECH_ENV = [0.22, 0.38, 0.6, 0.45, 0.78, 0.92, 0.6, 1, 0.82, 0.55, 0.7, 0.96, 0.66, 0.86, 0.5, 0.72, 0.9, 0.62, 0.42, 0.56, 0.36, 0.48, 0.3, 0.2]

/* The overlay exactly as the app draws it (client/src/overlay/Overlay.tsx + index.css), at 1:1 px:
   #0b0b0c surface with a 10% white hairline and no shadow; the "short" length (12 bars, the owner's
   choice for the site) of 2.5px, 2px apart, 3-18px tall, opacity 0.7 + h/18*0.3; the timer is "7s"
   in #fef08a. The owner asked for every overlay on the site to match the real one (2026-10-13),
   so do not restyle these: change the app first, then copy the change here. */
const OVERLAY_BARS = 12
// One frame of real speech as the app draws it (services/waveform.ts): every bar is the RMS of a
// slice of the same audio frame, so they sit around one level with uneven tops, centre a touch
// taller. Not a designed curve with quiet ends.
const FRAME = [0.62, 0.86, 0.55, 0.95, 0.74, 0.9, 1, 0.7, 0.88, 0.58, 0.8, 0.6]
function ovBars(n = OVERLAY_BARS, quiet = false) {
  return Array.from({ length: n }, (_, i) => {
    const centre = Math.max(0.7, 1 - (Math.abs(i - (n - 1) / 2) / Math.max(1, (n - 1) / 2)) * 0.15)
    const h = quiet ? 3 : Math.max(3, Math.round(FRAME[i % FRAME.length] * 18 * centre))
    return `<i style="height:${h}px;opacity:${(0.7 + (h / 18) * 0.3).toFixed(2)};background:${barColor(i, n)}"></i>`
  }).join('')
}
function ovPill(t, { secs = 0, quiet = false, attrs = '', barsId = '', timerId = '', think = true } = {}) {
  return `<div class="ov-pill"${attrs}><span class="ov-surface"></span><span class="ov-stage"><span class="ov-dots"><i></i><i></i><i></i></span><span class="ov-rec"><span class="ov-bars"${barsId ? ` id="${barsId}"` : ''}>${ovBars(OVERLAY_BARS, quiet)}</span><span class="ov-time"${timerId ? ` id="${timerId}"` : ' data-timer'}>${secs}s</span></span>${think ? `<span class="ov-think"><span class="ov-track"><i></i></span><span class="ov-ai">${L('sparkles', 14)}${esc(t.overlay.processing)}</span></span>` : ''}</span></div>`
}
/* The live-caption bubble, as client/src/overlay/CaptionBubble.tsx draws it since 0.2.9: no label,
   the text and the bubble's right edge advance together, three lines at most, a 7px tail. The hidden
   .ov-cap-measure span holds the same text unwrapped; app.js measures the characters in it. */
function ovCaption(t, text) {
  return `<div class="ov-cap"><div class="ov-cap-body"><span class="ov-cap-measure" data-cap-measure></span><div class="ov-cap-content"><span data-cap-text>${esc(text)}</span><i class="ov-caret"></i></div></div></div>`
}

function fileHash(rel) {
  const p = path.join(WEB, rel)
  if (!fs.existsSync(p)) return '0'
  return crypto.createHash('sha1').update(fs.readFileSync(p)).digest('hex').slice(0, 8)
}

const jsonLd = (obj) => JSON.stringify(obj).replace(/</g, '\\u003c')

/* ── icons (24px grid, 1.6 stroke, round joins: one family) ──────────────── */

const svg = (body, { size = 20, fill = false, cls = '' } = {}) =>
  `<svg class="ico${cls ? ' ' + cls : ''}" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"${fill ? ' fill="currentColor"' : ' fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"'
  }>${body}</svg>`

const I = {
  windows: (o) => svg('<path d="M3 5.2 10.4 4.2v7.1H3zM11.6 4 21 2.7v8.6h-9.4zM3 12.7h7.4v7.1L3 18.8zM11.6 12.7H21v8.6l-9.4-1.3z"/>', { fill: true, ...o }),
  // Simple Icons "apple" (CC0), filled like the Windows mark beside it.
  apple: (o) =>
    svg(
      '<path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701"/>',
      { fill: true, ...o },
    ),
  github: (o) =>
    svg(
      '<path d="M12 1.8a10.2 10.2 0 0 0-3.2 19.9c.5.1.7-.2.7-.5v-1.8c-2.8.6-3.4-1.2-3.4-1.2-.5-1.2-1.1-1.5-1.1-1.5-.9-.6.1-.6.1-.6 1 .1 1.6 1.1 1.6 1.1.9 1.6 2.4 1.1 3 .8.1-.7.4-1.1.7-1.4-2.3-.3-4.6-1.1-4.6-5a3.9 3.9 0 0 1 1-2.7c-.1-.3-.5-1.3.1-2.7 0 0 .9-.3 2.8 1a9.6 9.6 0 0 1 5.1 0c1.9-1.3 2.8-1 2.8-1 .6 1.4.2 2.4.1 2.7a3.9 3.9 0 0 1 1 2.7c0 3.9-2.3 4.8-4.6 5 .4.3.7.9.7 1.9v2.8c0 .3.2.6.7.5A10.2 10.2 0 0 0 12 1.8z"/>',
      { fill: true, ...o },
    ),
  download: (o) => svg('<path d="M12 3.5v11"/><path d="m7.5 10 4.5 4.5 4.5-4.5"/><path d="M4.5 19.5h15"/>', o),
  mic: (o) => svg('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0"/><path d="M12 17.5V21"/>', o),
  stop: (o) => svg('<rect x="6.5" y="6.5" width="11" height="11" rx="2.2"/>', { fill: true, ...o }),
  play: (o) => svg('<path d="M8 5.6v12.8a.8.8 0 0 0 1.2.7l10-6.4a.8.8 0 0 0 0-1.4l-10-6.4A.8.8 0 0 0 8 5.6z"/>', { fill: true, ...o }),
  pause: (o) => svg('<rect x="6.5" y="5" width="3.6" height="14" rx="1.2"/><rect x="13.9" y="5" width="3.6" height="14" rx="1.2"/>', { fill: true, ...o }),
  copy: (o) => svg('<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/>', o),
  check: (o) => svg('<path d="m5 12.5 4.5 4.5L19 7.5"/>', o),
  replay: (o) => svg('<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4.5 4.5v3.7h3.7"/>', o),
  chevron: (o) => svg('<path d="m7 9.5 5 5 5-5"/>', o),
  arrow: (o) => svg('<path d="M4.5 12h15"/><path d="m14 6.5 5.5 5.5-5.5 5.5"/>', o),
  pc: (o) => svg('<rect x="3" y="4" width="18" height="12" rx="1.8"/><path d="M9 20h6"/><path d="M12 16v4"/>', o),
  cloud: (o) => svg('<path d="M7.5 18.5h9.8a4.2 4.2 0 0 0 .6-8.4 6 6 0 0 0-11.6 1.3 3.6 3.6 0 0 0 1.2 7.1z"/>', o),
  server: (o) => svg('<rect x="4" y="3.5" width="16" height="7" rx="1.6"/><rect x="4" y="13.5" width="16" height="7" rx="1.6"/><path d="M8 7h.01M8 17h.01"/>', o),
  cursor: (o) => svg('<path d="M9 4h2a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H9"/><path d="M15 4h-2a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h2"/><path d="M10 12h4"/>', o),
  wave: (o) => svg('<path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2"/>', o),
  sparkle: (o) => svg('<path d="M12 3.5 13.7 9a1.5 1.5 0 0 0 1 1l5.3 1.7-5.3 1.7a1.5 1.5 0 0 0-1 1L12 20l-1.7-5.6a1.5 1.5 0 0 0-1-1L4 11.7 9.3 10a1.5 1.5 0 0 0 1-1z"/>', o),
  plug: (o) => svg('<path d="M9 3.5v4M15 3.5v4"/><path d="M6.5 7.5h11v3a5.5 5.5 0 0 1-11 0z"/><path d="M12 16v4.5"/>', o),
  clock: (o) => svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>', o),
  brush: (o) => svg('<path d="M14.5 4.5 19.5 9.5 11 18l-5-5z"/><path d="M6 13c-2 .5-2.5 2.5-2.5 6.5 4 0 6-.5 6.5-2.5"/>', o),
  terminal: (o) => svg('<path d="m6 8.5 4 3.5-4 3.5"/><path d="M12.5 16h5.5"/>', o),
  // The app's own sidebar and toolbar icons (lucide), redrawn on the same grid.
  home: (o) => svg('<path d="M4 10.5 12 4l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z"/>', o),
  book: (o) => svg('<path d="M12 6.5C10.5 5 8.3 4.5 4 4.5v13c4.3 0 6.5.5 8 2 1.5-1.5 3.7-2 8-2v-13c-4.3 0-6.5.5-8 2z"/><path d="M12 6.5v13"/>', o),
  wand: (o) => svg('<path d="m4 20 11-11"/><path d="m13.5 7.5 3 3"/><path d="M18 3v3M16.5 4.5h3M20 9v2M19 10h2M9 3v2M8 4h2"/>', o),
  gear: (o) => svg('<circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/>', o),
  info: (o) => svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.01"/>', o),
  wifi: (o) => svg('<path d="M2.5 9a14 14 0 0 1 19 0"/><path d="M5.5 12.5a9.5 9.5 0 0 1 13 0"/><path d="M8.7 16a5 5 0 0 1 6.6 0"/><path d="M12 19.5h.01"/>', o),
  search: (o) => svg('<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/>', o),
  star: (o) => svg('<path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>', o),
  chevronUp: (o) => svg('<path d="m7 14.5 5-5 5 5"/>', o),
  trash: (o) => svg('<path d="M4.5 7h15"/><path d="M9.5 7V4.5h5V7"/><path d="M6.5 7l1 12.5h9l1-12.5"/>', o),
  edit: (o) => svg('<path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17z"/>', o),
  checkCircle: (o) => svg('<circle cx="12" cy="12" r="8.5"/><path d="m8.5 12.2 2.4 2.4 4.6-4.8"/>', o),
  x: (o) => svg('<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>', o),
  cpu: (o) => svg('<rect x="6.5" y="6.5" width="11" height="11" rx="1.5"/><path d="M9.5 3v3.5M14.5 3v3.5M9.5 17.5V21M14.5 17.5V21M3 9.5h3.5M3 14.5h3.5M17.5 9.5H21M17.5 14.5H21"/>', o),
  zap: (o) => svg('<path d="M13 3 5 13.5h6L10.5 21 19 10h-6z"/>', o),
  type: (o) => svg('<path d="M5 7V5h14v2"/><path d="M12 5v14"/><path d="M9 19h6"/>', o),
  plus: (o) => svg('<path d="M12 6v12M6 12h12"/>', o),
}

// The app's own icons, copied from the lucide-react it ships (lucide.mjs, generated). Use these for
// anything that depicts the app, so it matches 1:1 (owner, 2026-10-13: a hand-drawn gear read as a sun).
function L(name, size = 16, cls = '') {
  if (!lucide[name]) throw new Error(`lucide icon missing: ${name} (add it to the generator)`)
  return `<svg class="ico${cls ? ' ' + cls : ''}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${lucide[name]}</svg>`
}

// Fluent caption buttons are drawn at 10px. The site never pretends they work.
const caps = `<span class="win-caps" aria-hidden="true"><i class="cap-min"></i><i class="cap-max"></i><i class="cap-close"></i></span>`

/* ── sections ────────────────────────────────────────────────────────────── */

/* Three plain links (owner, 2026-12-22, after comparing with the Doubao IME page): six items in a
   pill outweighed the brand and the download button. app.js marks the section in view. */
function header(t) {
  const n = t.nav
  const links = [
    ['#features', n.features],
    ['#self-host', n.selfhost],
    ['#faq', n.faq],
    // Only where the page exists. It went missing when the bar was cut to three (owner, 2026-12-23).
    ...(HAS_FEEDBACK ? [['/feedback.html', n.feedback]] : []),
  ]
    .map(([href, label]) => `<a href="${href}"${href[0] === '#' ? ` data-spy="${href.slice(1)}"` : ''}>${esc(label)}</a>`)
    .join('')
  return `<header class="topbar">
  <div class="topbar-inner wrap">
    <a class="brand" href="${t.path}" aria-label="${esc(n.home)}"><img src="/logo-bar.svg" width="36" height="36" alt="">${WORDMARK}</a>
    <nav class="topnav" aria-label="${esc(n.label)}">${links}</nav>
    <div class="topbar-actions">
      <a class="ime" href="${n.switchTo.href}" hreflang="${n.switchTo.hreflang}" lang="${n.switchTo.hreflang}" title="${esc(n.switchTo.title)}">${esc(n.switchTo.label)}</a>
      <a class="icon-btn topbar-gh" href="${REPO}" rel="noopener" aria-label="${esc(n.github)}">${I.github({ size: 20 })}</a>
      <a class="topbar-dl" href="${RELEASES}" data-download aria-label="${esc(n.downloadLabel)}">${esc(n.download)}</a>
    </div>
  </div>
</header>`
}

/* First viewport: dictating to AI coding tools, the case most SayIt users bought it for
   (.kiro/design/positioning.md). Each tool drawn the way it really looks: Claude Code and Codex as
   TUIs in a dark Windows Terminal, Kiro as its IDE with the chat panel. The app's overlay at 1:1
   sits below the window, as it does at the bottom of a real screen.
   No frame, no wallpaper, no keycap, no glow: the owner rejected each of those.
   The caption shows the raw transcript (the app's live caption is the raw text); the clean prompt
   appears in the input box all at once, because the app pastes, it does not type.
   Since 2026-12-22 the page is centred and each window is short: one message and the input box.
   The old terminal was the biggest, darkest thing on the screen and the overlay, which is the
   product, the smallest.
   The HTML is the finished frame of tab 1 (crawlers, no JS, reduced motion); app.js replays it. */
/* The tools' own interface text. It is English in their real UIs, so it is not localized here;
   only the conversation inside comes from the locale. Drawn after the real apps (Claude Code 2.x
   in Windows Terminal, the Codex desktop app, Kiro IDE) without their logos.
   Codex is its desktop app, not the CLI (owner, 2026-10-16): projects and threads on the left, the
   thread in the middle, the composer with model and reasoning pickers, Local / branch underneath.
   The models are the owner's choice (2026-12-22): Fable 5.2 in Claude Code, GPT-6.3 Astra in Codex, Claude
   Opus 5.6 in Kiro. Update them together, an old name makes the mock look old.
   Amazon Quick is drawn after its desktop app (sidebar names read from version 1.2) and Amazon's own
   pictures of it: warm grey, square corners, an orange sparkle. */
const TOOL_UI = {
  claude: { model: 'Fable 5.2', footer: '? for shortcuts', mode: '⏵⏵ accept edits on (shift+tab to cycle)' },
  codex: { app: 'Codex', newThread: 'New thread', automations: 'Automations', threads: 'Threads', settings: 'Settings', open: 'Open', commit: 'Commit', placeholder: 'Ask Codex anything, @ to add files, / for commands', model: 'GPT-6.3 Astra', effort: 'Medium', local: 'Local', branch: 'main' },
  quick: { name: 'Quick', nav: [['squarePen', 'New chat'], ['activity', 'Feed'], ['library', 'Library'], ['layers', 'Spaces'], ['repeat', 'Routines']], recent: 'Recents', approvals: 'Smart approvals', mode: 'Auto' },
  kiro: { placeholder: 'Ask a question or describe a task...', autopilot: 'Autopilot', model: 'Claude Opus 5.6', vibe: 'Vibe', spec: 'Spec' },
}

// Windows Terminal (dark, Campbell) around a TUI.
const wtWindow = (title, body) => `<div class="wt">
          <div class="wt-bar"><span class="wt-tab">${I.terminal({ size: 13 })}<span>${esc(title)}</span><i class="wt-tab-x"></i></span><span class="wt-new" aria-hidden="true">${I.plus({ size: 13 })}</span><span class="wt-drop" aria-hidden="true">${I.chevron({ size: 12 })}</span>${caps}</div>
          <div class="wt-body">${body}</div>
        </div>`

function claudePane(tab) {
  const u = TOOL_UI.claude
  const hist = tab.history
    .map(([kind, a, b]) =>
      kind === 'user'
        ? `<p class="cc-user"><span class="cc-gt">&gt;</span> ${esc(a)}</p>`
        : kind === 'tool'
          ? `<p class="cc-msg"><span class="cc-dot is-ok">●</span><span><b>${esc(a.split('(')[0])}</b>(${esc(a.slice(a.indexOf('(') + 1, -1))})</span></p><p class="cc-out"><span class="cc-elbow">⎿</span>  ${esc(b)}</p>`
          : `<p class="cc-msg"><span class="cc-dot">●</span><span>${para(a)}</span></p>`,
    )
    .join('')
  return wtWindow(
    tab.title,
    `<div class="cc">
            <p class="cc-model"><span class="cc-star">✻</span> ${esc(u.model)} · ${esc(tab.cwd)}</p>
            ${hist}
            <div class="cc-input"><span class="cc-gt">&gt;</span><p class="t-typed" data-typed>${esc(tab.typed)}</p></div>
            <p class="cc-foot"><span>${esc(u.footer)}</span><span class="cc-mode">${esc(u.mode)}</span></p>
          </div>`,
  )
}

// The Codex desktop app, light theme: sidebar of projects and threads, the open thread, the composer.
function codexPane(tab) {
  const u = TOOL_UI.codex
  const side = tab.threads
    .map(
      ([project, threads]) =>
        `<p class="cxa-proj">${L('folder', 14)}<span>${esc(project)}</span></p>${threads
          .map(([title, when]) => `<p class="cxa-thr${title === tab.thread ? ' is-on' : ''}"><span>${esc(title)}</span><small>${esc(when)}</small></p>`)
          .join('')}`,
    )
    .join('')
  const hist = tab.history
    .map(([kind, a, b]) =>
      kind === 'user'
        ? `<p class="cxa-user">${esc(a)}</p>`
        : kind === 'tool'
          ? `<p class="cxa-work">${L('chevronRight', 13)}<b>${esc(a)}</b><span>${esc(b)}</span></p>`
          : `<p class="cxa-msg">${esc(a)}</p>`,
    )
    .join('')
  return `<div class="cxa">
          <div class="cxa-bar"><span class="cxa-title">${esc(u.app)}</span>${caps}</div>
          <div class="cxa-body">
            <aside class="cxa-side" aria-hidden="true">
              <p class="cxa-nav">${L('squarePen', 14)}<span>${esc(u.newThread)}</span></p>
              <p class="cxa-nav">${L('clock', 14)}<span>${esc(u.automations)}</span></p>
              <p class="cxa-h">${esc(u.threads)}</p>
              ${side}
              <p class="cxa-nav cxa-side-foot">${L('settings', 14)}<span>${esc(u.settings)}</span></p>
            </aside>
            <div class="cxa-main">
              <p class="cxa-head"><b>${esc(tab.thread)}</b><span class="cxa-btn">${esc(u.open)}${L('chevronDown', 12)}</span><span class="cxa-btn is-dark">${esc(u.commit)}</span></p>
              <div class="cxa-thread">${hist}</div>
              <div class="cxa-composer">
                <p class="t-typed" data-typed data-placeholder="${esc(u.placeholder)}">${esc(tab.typed)}</p>
                <p class="cxa-tools">${L('plus', 15)}<span class="cxa-pick">${esc(u.model)}${L('chevronDown', 12)}</span><span class="cxa-pick">${esc(u.effort)}${L('chevronDown', 12)}</span><span class="cxa-mic">${L('mic', 15)}</span><span class="cxa-send">${L('arrowUp', 14)}</span></p>
              </div>
              <p class="cxa-under"><span>${L('laptop', 13)}${esc(u.local)}${L('chevronDown', 11)}</span><span>${L('gitBranch', 13)}${esc(u.branch)}${L('chevronDown', 11)}</span></p>
            </div>
          </div>
        </div>`
}

// Kiro is an IDE, not a terminal: editor on the left, the chat panel on the right.
function kiroPane(tab) {
  const u = TOOL_UI.kiro
  const doc = tab.doc
    .map((line, i) => `<p><span class="kr-ln">${i + 1}</span><span class="${line.startsWith('#') ? 'kr-h' : line.startsWith('-') ? 'kr-li' : ''}">${esc(line)}</span></p>`)
    .join('')
  const chat = tab.history
    .map(([kind, a]) =>
      kind === 'user'
        ? `<p class="kr-user">${esc(a)}</p>`
        : kind === 'files'
          ? `<p class="kr-files">${a.map((f) => `<span>${esc(f)}</span>`).join('')}</p>`
          : `<p class="kr-msg">${esc(a)}</p>`,
    )
    .join('')
  return `<div class="kr">
          <div class="kr-bar"><span class="kr-menu">File  Edit  Selection  View</span><span class="kr-title">${esc(tab.project)} - Kiro</span>${caps}</div>
          <div class="kr-body">
            <div class="kr-act" aria-hidden="true">${['files', 'search', 'gitBranch', 'blocks'].map((n, i) => `<span${i === 0 ? ' class="is-on"' : ''}>${L(n, 20)}</span>`).join('')}</div>
            <div class="kr-editor"><p class="kr-tab">${esc(tab.file)}</p><div class="kr-doc">${doc}</div></div>
            <div class="kr-chat">
              <p class="kr-chat-head"><span>${esc(tab.session)}</span><span class="kr-modes"><b>${esc(u.vibe)}</b><span>${esc(u.spec)}</span></span></p>
              <div class="kr-thread">${chat}</div>
              <div class="kr-input">
                <p class="t-typed" data-typed data-placeholder="${esc(u.placeholder)}">${esc(tab.typed)}</p>
                <p class="kr-input-foot"><span class="kr-auto"><i></i>${esc(u.autopilot)}</span><span class="kr-model">${esc(u.model)} ${I.chevron({ size: 11 })}</span><span class="kr-send">${I.arrow({ size: 13 })}</span></p>
              </div>
            </div>
          </div>
        </div>`
}

// Amazon Quick, the desktop app: sidebar, the conversation, a square composer.
/* Amazon Quick's desktop app, light theme. Taken from the installed app (2026-12-22): its own colours
   (#4200db, #e8e6ff, #faf9fc), its mark, its words, and the layout of the little picture of itself it
   shows in the theme settings: sidebar, bar with back and forward, your bubble right, a round send. */
const quickMark = `<svg class="aq-mark" width="20" height="22" viewBox="0 0 43 48" aria-hidden="true" focusable="false"><defs><linearGradient id="aq-g" x1="0" y1="48" x2="47.7" y2="5.26" gradientUnits="userSpaceOnUse"><stop stop-color="#7300E5"/><stop offset=".36" stop-color="#A000B8"/><stop offset=".69" stop-color="#D600BA"/><stop offset="1" stop-color="#FF4B14"/></linearGradient></defs><path fill="url(#aq-g)" d="M40.19 9.94 24.31.75a5.6 5.6 0 0 0-5.62 0L2.81 9.94A5.63 5.63 0 0 0 0 14.81v18.38c0 2 1.07 3.87 2.81 4.87l15.88 9.19a5.6 5.6 0 0 0 5.62 0l15.88-9.19A5.63 5.63 0 0 0 43 33.19V14.81c0-2-1.07-3.87-2.81-4.87Zm-.94 23.25c0 .67-.35 1.29-.93 1.62L22.43 44c-.57.34-1.29.34-1.87 0L4.67 34.81a1.87 1.87 0 0 1-.93-1.62v-2.43l15.89-9.19v8.1c0 .68.35 1.3.93 1.63.58.33 1.29.33 1.87 0l16.82-9.73v11.62Zm0-15.95L23.37 26.43v-8.1c0-.68-.36-1.3-.94-1.63a1.87 1.87 0 0 0-1.87 0L3.74 26.43V14.81c0-.67.36-1.29.93-1.62L20.56 4a1.87 1.87 0 0 1 1.88 0l15.88 9.19c.58.33.94.95.94 1.62v2.43Z"/></svg>`

function quickPane(tab) {
  const u = TOOL_UI.quick
  const nav = u.nav.map(([icon, name]) => `<p class="aq-nav">${L(icon, 16)}<span>${esc(name)}</span></p>`).join('')
  const recent = tab.recent.map((name, i) => `<p class="aq-rec${i ? '' : ' is-on'}">${esc(name)}</p>`).join('')
  const hist = tab.history
    .map(([kind, a]) => (kind === 'user' ? `<p class="aq-user">${esc(a)}</p>` : `<p class="aq-msg">${para(a)}</p>`))
    .join('')
  return `<div class="aq">
          <aside class="aq-side" aria-hidden="true"><p class="aq-brand">${quickMark}<b>${esc(u.name)}</b></p>${nav}<p class="aq-h">${esc(u.recent)}</p>${recent}</aside>
          <div class="aq-main">
            <div class="aq-bar"><span class="aq-go" aria-hidden="true">${L('arrowLeft', 15)}${L('arrowRight', 15)}</span><b>${esc(tab.recent[0])}</b>${caps}</div>
            <div class="aq-thread">${hist}</div>
            <div class="aq-composer"><p class="t-typed" data-typed>${esc(tab.typed)}</p><p class="aq-tools">${L('plus', 16)}<span>${L('shieldCheck', 14)}${esc(u.approvals)}</span><span class="aq-mode">${esc(u.mode)}${L('chevronDown', 13)}</span><span class="aq-send">${L('arrowUp', 15)}</span></p></div>
          </div>
        </div>`
}

const toolPane = (tab) => (tab.app === 'quick' ? quickPane(tab) : tab.app === 'kiro' ? kiroPane(tab) : tab.app === 'codex' ? codexPane(tab) : claudePane(tab))

function hero(t) {
  const h = t.hero
  const s = h.stage
  const tabs = s.tabs
    .map(
      (tab, i) =>
        `<button type="button" role="tab" id="hero-tab-${i}" aria-controls="hero-pane-${i}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}" data-secs="${tab.secs}" data-said="${esc(tab.said)}"><span>${esc(tab.name)}</span></button>`,
    )
    .join('')
  const panes = s.tabs
    .map((tab, i) => `<div class="tool-pane tool-${tab.app}" role="tabpanel" id="hero-pane-${i}" aria-labelledby="hero-tab-${i}"${i ? ' hidden' : ''}>
        ${toolPane(tab)}
      </div>`)
    .join('\n      ')
  return `<section class="hero" aria-labelledby="hero-title">
  <div class="hero-inner wrap">
    <div class="hero-copy">
      <h1 id="hero-title">${esc(h.title)}</h1>
      <p class="hero-lead">${para(h.lead)}</p>
      <div class="hero-actions">
        ${download(t)}
      </div>
      <p class="hero-note">${esc(h.macNote)}</p>
    </div>
    <figure class="stage"${artStyle('hero')} data-replay data-state="summary" aria-labelledby="stage-label">
      <figcaption id="stage-label" class="sr-only">${esc(s.label)}</figcaption>
      <div class="switcher" role="tablist" aria-label="${esc(s.switchLabel)}">${tabs}</div>
      <div class="tool-panes">
      ${panes}
      </div>
      <div class="ov" aria-hidden="true">
        ${ovCaption(t, s.tabs[0].said)}
        ${ovPill(t, { secs: s.tabs[0].secs })}
      </div>
    </figure>
  </div>
</section>`
}

/* Typing against talking. Every key the sentence takes is drawn as a key, all of them, next to the two
   you press to say it. The numbers are counted from the text, never written by hand. Colour is on the
   talking side only. The markup is the finished picture; app.js runs both sides against one clock
   (initRace). `words` cuts the typed text into what each stretch of keys turns into: with an IME the
   letters stand underlined until the word is chosen. English has no such step and leaves it out. */
// The figures in the heading in the same digits as the big counts under it.
const raceTitle = (raw) => {
  const h = heading(raw)
  return `<h2 id="race-title"${h.attr}>${h.html.replace(/\d+/g, '<span class="num">$&</span>')}</h2>`
}
function race(t) {
  const r = t.race
  const typed = r.words ? r.words.replaceAll('/', '') : r.keys
  const n = Array.from(r.keys).length
  const words = r.words ? r.words.split('/') : null
  if (words && words.length !== r.keys.match(/[a-z]+ ?|[^a-z]/g).length) throw new Error('race: words and keys do not line up')
  const keys = Array.from(r.keys).map((k) => (k === ' ' ? '<i class="sp"></i>' : `<i>${esc(k.toLowerCase())}</i>`)).join('')
  const [head, sub, items] = r.clean
  // Time first, keystrokes beside it (owner, 2026-12-23: time is what people measure this by).
  const saved = r.typing.secs - r.talking.secs
  const count = (side, num, more = '') =>
    `<p class="side-n"><b data-clock>${side.secs}</b><span>${esc(r.unit)}<small>${esc(side.count).replace('{n}', `<var data-count>${num}</var>`)}</small></span>${more}</p>`
  return `<section class="section race" id="race" aria-labelledby="race-title">
  <div class="wrap">
    <header class="section-head is-center">
      ${raceTitle(r.title.replace('{typing}', r.typing.secs).replace('{talking}', r.talking.secs))}
      <p>${para(r.lead)}</p>
    </header>
    <div class="race-sides" data-race data-typing-secs="${r.typing.secs}" data-talking-secs="${r.talking.secs}">
      <div class="side is-typing">
        ${count(r.typing, n)}
        <div class="keys" aria-hidden="true" data-keys="${esc(r.keys)}"${words ? ` data-words="${esc(r.words)}"` : ''}>${keys}</div>
        <div class="side-out"><p class="said-as">${esc(r.typing.label)}</p><div class="live"><p>${para(typed)}</p></div></div>
      </div>
      <div class="side is-talking"${artStyle('race')}>
        ${count(r.talking, 2, `<em>${esc(r.saved).replace('{saved}', `<var data-saved>${saved}</var>`)}</em>`)}
        <div class="two" aria-hidden="true"><p><kbd>${esc(r.talking.key)}</kbd>${esc(r.talking.start)}</p>${ovPill(t, { secs: r.talking.secs, think: false })}<p><kbd>${esc(r.talking.key)}</kbd>${esc(r.talking.stop)}</p></div>
        <div class="side-out"><p class="said-as">${esc(r.talking.label)}</p><div class="live"><div><p>${esc(head)}</p><p>${esc(sub)}</p><ol>${items.map(([x, more]) => `<li>${esc(x)}<ul>${more.map((y) => `<li>${esc(y)}</li>`).join('')}</ul></li>`).join('')}</ol></div></div></div>
      </div>
    </div>
    <p class="race-note">${para(r.note)}</p>
  </div>
</section>`
}

/* Every feature section is the same: a heading, one line and one picture
   beside it, the sides alternating. The picture is a real window or the overlay lying on a rendered
   ground (.art). No tabs, nothing that moves, no second box inside the first. */
// The rendered ground behind a picture (make-art.py).
const artStyle = (name) => ` style="--art:url(/img/art/${name}.webp?v=${fileHash(`img/art/${name}.webp`)})"`

function feature({ id, title, lead, extra = '', art, flip = false, after = '' }) {
  return `<section class="section" id="${id}" aria-labelledby="${id}-title">
  <div class="wrap feature${flip ? ' is-flip' : ''}">
    <div class="feature-copy">
      ${hx('h2', title, ` id="${id}-title"`)}
      <p>${lines(lead)}</p>
      ${extra}
    </div>
    ${art}
  </div>${after}
</section>`
}

// 小林 -> 林, 阿哲 -> 哲, everything else its first character.
const initial = (name) => Array.from(name)[/^[小阿老]/.test(name) ? 1 : 0]
const face = (name, i) => `<span class="face face-${i % 3}" aria-hidden="true">${esc(initial(name))}</span>`

/* The template market, both ways (owner, 2026-12-23; it took the place of "think out loud", which said again
   what the hero shows). app.js: someone else's preset is added and becomes yours, then one of yours is
   shared, waits for review and is listed. The markup is the end of that. Icons as the app draws them
   (client/src/components/ui/preset-icon.tsx). */
const PRESET_ICON = {
  star: ['amber', '<path d="M11 3.6a1.1 1.1 0 0 1 2 0l2.2 4.5 4.9.7c.9.1 1.3 1.2.6 1.9l-3.6 3.5.9 4.9c.1.9-.8 1.6-1.6 1.2L12 18l-4.4 2.3c-.8.4-1.7-.3-1.6-1.2l.9-4.9-3.6-3.5c-.7-.7-.3-1.8.6-1.9l4.9-.7z" fill="currentColor"/>'],
  service: ['teal', '<path d="M4.8 13v-1.5a7.2 7.2 0 0 1 14.4 0V13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><rect x="3" y="12.2" width="4.4" height="6.8" rx="2.2" fill="currentColor"/><rect x="16.6" y="12.2" width="4.4" height="6.8" rx="2.2" fill="currentColor"/><path d="M18.9 19c-.3 1.5-1.7 2.2-4.4 2.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" opacity=".45"/><circle cx="12.9" cy="21.1" r="1.3" fill="currentColor"/>'],
  book: ['teal', '<path d="M12 5.6c2.3-1.5 5-2.1 7.9-1.9.6 0 1.1.5 1.1 1.1v12.5c0 .6-.5 1.1-1.1 1.1-3-.1-5.6.4-7.9 2z" fill="currentColor" opacity=".3"/><path d="M12 5.6C9.7 4.1 7 3.5 4.1 3.7 3.5 3.7 3 4.2 3 4.8v12.5c0 .6.5 1.1 1.1 1.1 3-.1 5.6.4 7.9 2z" fill="currentColor"/>'],
  chart: ['teal', '<rect x="3" y="3" width="18" height="18" rx="4.2" fill="currentColor" opacity=".3"/><rect x="6.3" y="12" width="2.9" height="5.5" rx="1.3" fill="currentColor"/><rect x="10.55" y="7.5" width="2.9" height="10" rx="1.3" fill="currentColor"/><rect x="14.8" y="10" width="2.9" height="7.5" rx="1.3" fill="currentColor"/>'],
  proofread: ['teal', '<rect x="4" y="3" width="13" height="17" rx="3" fill="currentColor" opacity=".3"/><path d="M7.5 7.8h6M7.5 11.6h3.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="16.3" cy="16" r="5.2" fill="currentColor"/><path d="M14 16.2l1.7 1.7 3-3.5" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>'],
}
const presetIcon = (id) => `<span class="pi pi-${PRESET_ICON[id][0]}" aria-hidden="true"><svg viewBox="0 0 24 24">${PRESET_ICON[id][1]}</svg></span>`

function market(t) {
  const m = t.market
  const row = ([icon, name, by], mark = '', attr = '') =>
    `<li${attr}>${presetIcon(icon)}<span><b>${esc(name)}</b>${by ? `<small>${esc(by)}</small>` : ''}</span>${mark}</li>`
  const plus = `<i class="mk-plus">${L('plus', 16)}</i>`
  const [pick, ...others] = m.shared
  return feature({
    id: 'market',
    title: m.title,
    lead: m.lead,
    extra: `<p class="note">${para(m.note)}</p>`,
    art: `<div class="art scene" ${artStyle('cleanup').trim()}>
      <div class="pane market" data-market data-pending="${esc(m.pending)}" data-approved="${esc(m.approved)}">
        <div><p class="mk-head">${esc(m.heads[0])}</p>
          <ul>
            ${row(pick, `<i class="mk-plus" data-pick>${L('plus', 16)}</i><i class="mk-check" data-picked>${L('checkCircle2', 16)}</i>`)}
            ${others.map((x) => row(x, plus)).join('\n            ')}
            ${row(m.own.concat(m.byYou), `<em data-status>${esc(m.approved)}</em>`, ' data-listed')}
          </ul>
        </div>
        <div><p class="mk-head">${esc(m.heads[1])}</p>
          <ul>
            ${row(m.builtin)}
            ${row(m.own, `<i data-share>${L('share2', 16)}</i>`)}
            ${row(pick.slice(0, 2), '', ' data-added')}
          </ul>
        </div>
        <span class="mk-pointer" aria-hidden="true">${L('pointer', 22)}</span>
      </div>
    </div>`,
  })
}

const logoImg = (id, size = 24) =>
  id === 'plug' ? L('plug', size) : `<img src="/img/logos/${id}.svg" width="${size}" height="${size}" alt="" loading="lazy" decoding="async">`

/* One sentence, said once, lands in two apps and reads differently in each (owner, 2026-12-23; it was a
   table of prompts and results before, and nothing in it moved). app.js plays it: the sentence is spoken,
   both windows fill in at the same moment, then the next pair. The markup is the first pair, finished. */
const APP_WIN = { wechat: ['wechat', true], teams: ['teams', true], outlook: ['outlook', false], codex: ['codex', false], whatsapp: ['whatsapp', true] }
function rules(t) {
  const r = t.rules
  const win = ({ app, mode, ask, text }) => {
    const [logo, chat] = APP_WIN[app]
    return `<div class="pane app-win">
            <p class="app-bar">${logoImg(logo, 18)}<b>${esc(r.apps[app])}</b><small>${esc(mode)}</small></p>
            <p class="app-ask${chat ? ' is-chat' : ''}">${esc(ask)}</p>
            <p class="app-out${chat ? ` is-chat is-${app}` : ''}" data-out>${esc(text)}</p>
          </div>`
  }
  const takes = r.takes
    .map((k, i) => `<div class="take${i ? '' : ' is-on'}" data-take${i ? ' aria-hidden="true"' : ''}>
        <div class="ov">
          <div class="ov-cap"><p class="said-by">${esc(r.youSaid)}</p><p class="said">${para(k.said)}</p></div>
          <div aria-hidden="true">${ovPill(t, { secs: k.secs, think: false })}</div>
        </div>
        <div class="two-apps">
          ${k.results.map(win).join('\n          ')}
        </div>
      </div>`)
    .join('\n      ')
  return feature({
    id: 'rules',
    title: r.title,
    lead: r.lead,
    extra: `<p class="note">${para(r.note)}</p>${guideLine(t, 'cleanup')}`,
    art: `<div class="art scene takes" data-spoken${artStyle('rules')}>
      ${takes}
    </div>`,
  })
}

/* Context-aware writing (owner, 2026-12-23): one document, three things said to it. Text is selected and what
   is said about it replaces it; nothing is selected and what is said carries on from the line before.
   `was` and `now` are the same document before and after, laid over each other; **…** marks the selection and
   then what came of it, | is the caret. app.js plays it with the same code as the section above. */
function context(t) {
  const c = t.context
  const doc = (s, state) => {
    const body = s.split('**').map((x, i) => (i % 2 ? `<mark>${esc(x)}</mark>` : esc(x))).join('').replace('|', '<i class="note-caret"></i>')
    return `<div class="note-doc" data-${state}${state === 'was' ? ' aria-hidden="true"' : ''}>${body}</div>`
  }
  const takes = c.takes
    .map((k, i) => `<div class="take${i ? '' : ' is-on'}" data-take${i ? ' aria-hidden="true"' : ''}>
        <div class="pane note-win">
          <p class="app-bar">${L('notepadText', 17)}<b>${esc(k.file)}</b><small>${esc(k.does)}</small></p>
          <div class="note-page">${doc(k.was, 'was')}${doc(k.now, 'now')}</div>
        </div>
        <div class="ov">
          <div class="ov-cap"><p class="said-by">${esc(t.rules.youSaid)}</p><p class="said">${para(k.said)}</p></div>
          <div aria-hidden="true">${ovPill(t, { secs: k.secs, think: false })}</div>
        </div>
      </div>`)
    .join('\n      ')
  return feature({
    id: 'context',
    title: c.title,
    lead: c.lead,
    extra: `<p class="note">${para(c.note)}</p>`,
    flip: true,
    art: `<div class="art scene takes" data-spoken${artStyle('context')}>
      ${takes}
    </div>`,
  })
}

// The question pages exist in Chinese only (guides.mjs), so only the Chinese page links to them.
const guideLink = (t, where) => {
  if (t.lang === 'en') return ''
  const [slug, label] = guideMenu.home[where]
  return `<a class="link" href="/zh/${slug}/">${esc(label)}${I.arrow({ size: 16 })}</a>`
}
const guideLine = (t, where) => (t.lang === 'en' ? '' : `<p class="feature-link">${guideLink(t, where)}</p>`)

const logoRow = (t) => `<ul class="logo-row">${t.modes.strip.items.map(([logo, name]) => `<li>${logoImg(logo, 26)}<span>${esc(name)}</span></li>`).join('')}</ul>`

/* Where speech is recognized: the three places it can go, as three small icons side by side, each with
   what happens to the audio and what it costs. (Drawn hardware looked overdone.) The models are one row of brand marks underneath. */
function modes(t) {
  const m = t.modes
  const icon = { local: 'laptop', cloud: 'cloud', server: 'server' }
  const items = m.items
    .map((it) => `<li>${L(icon[it.id], 28)}<h3>${esc(it.name)}</h3>${it.facts.map((f) => `<p>${esc(f)}</p>`).join('')}</li>`)
    .join('\n      ')
  const st = m.strip
  return feature({
    id: 'models',
    title: m.title,
    lead: m.lead,
    extra: guideLine(t, 'models'),
    flip: true,
    art: `<div class="art"${artStyle('models')}>
      <ol class="pane places">
      ${items}
      </ol>
    </div>`,
    after: `
  <div class="wrap model-strip">
    <p>${para(st.title)}</p>
    ${logoRow(t)}
  </div>`,
  })
}

/* The app itself, not a copy: client/dev-preview (the real front end on fake IPC and sample data) is
   built into /app-demo/ by client/dev-preview/build-site-demo.mjs and framed here. The hand-built copy
   that used to live here fell a whole redesign behind in 0.2.8 (owner, 2026-12-20: "已经不对啊").
   app.js scales the frame from a real window size down to the column. */
function appMock(t) {
  const a = t.app
  const src = `/app-demo/index.html?lang=${t.lang === 'en' ? 'en' : 'zh-CN'}&theme=light&showcase&captions`
  return `<section class="section" id="app" aria-labelledby="app-title">
  <div class="wrap">
    <header class="section-head is-center">
      ${hx('h2', a.title, ' id="app-title"')}
      <p>${para(a.lead)}</p>
      ${t.lang === 'en' ? '' : `<p>${guideLink(t, 'app')}</p>`}
    </header>
    <div class="am-frame">
      <div class="am-embed" data-am-embed>
        <iframe src="${src}#/" title="${esc(a.frameTitle)}" loading="lazy"></iframe>
      </div>
    </div>
  </div>
</section>`
}

/* A company at work: three people talking in three different apps, their voices running down into one
   machine, all of it inside one drawn boundary. The light is inside too. (Until 2026-12-22 it was a
   flow chart: three identical pills, three grey lines, a box.) */
function selfhost(t) {
  const s = t.selfhost
  const d = s.diagram
  const people = d.people
    .map(([role, where], i) => `<li>${face(role, i)}<span><b>${esc(role)}</b><small>${esc(where)}</small></span>${ovPill(t, { secs: 3, think: false })}</li>`)
    .join('')
  const specs = d.specs.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')
  return feature({
    id: 'self-host',
    title: s.title,
    lead: s.lead,
    flip: true,
    extra: `<p class="feature-link"><a class="link" href="${DOCS.server}" rel="noopener">${esc(s.guide)}${I.arrow({ size: 16 })}</a></p>`,
    art: `<div class="art office"${artStyle('self-host')}>
      <div class="pane lan">
        <p class="lan-name">${L('shieldCheck', 17)}${esc(d.boundary)}</p>
        <ul class="lan-people">${people}</ul>
        <svg class="lan-wires" viewBox="0 0 60 210" preserveAspectRatio="none" aria-hidden="true"><path d="M0 35 C 34 35 26 105 60 105"/><path d="M0 105 L 60 105"/><path d="M0 175 C 34 175 26 105 60 105"/></svg>
        <div class="lan-server"><p>${L('server', 18)}<b>${esc(d.server)}</b></p><dl>${specs}</dl></div>
      </div>
      <p class="lan-out" aria-hidden="true"><i>${L('x', 13)}</i><span>${L('globe', 16)}${esc(d.outside)}</span></p>
    </div>`,
  })
}

function faq(t) {
  const items = t.faq.items
    .map(
      (it) => `<details class="faq-item">
        <summary><span>${para(it.q)}</span>${I.chevron({ size: 16 })}</summary>
        <div class="faq-a"><p>${para(it.a)}</p>${it.guide ? `<p>${guideLink(t, it.guide)}</p>` : ''}</div>
      </details>`,
    )
    .join('\n      ')
  return `<section class="section" id="faq" aria-labelledby="faq-title">
  <div class="wrap faq-grid">
    <header class="section-head">${hx('h2', t.faq.title, ' id="faq-title"')}</header>
    <div class="faq">
      ${items}
    </div>
  </div>
</section>`
}

// Words and the two actions only. A keycap beside a big pill read as decoration (owner, 2026-10-13).
function closer(t) {
  return `<section class="closer"${artStyle('closer')} data-silk="/silk.js?v=${fileHash('silk.js')}" data-voice="/voice.js?v=${fileHash('voice.js')}" aria-labelledby="closer-title">
  <div class="closer-inner wrap">
    ${hx('h2', t.closer.title, ' id="closer-title"')}
    <p>${para(t.closer.lead)}</p>
    <div class="closer-actions">
      ${download(t)}
    </div>
  </div>
</section>`
}

/* Windows and Mac side by side, same size, same style, always in this order: they are equals (owner,
   2026-12-22). Every version that ranked them (a black and a white one, a big and a small one, a
   button and a line of text) was sent back. These are the only buttons on the page.
   The Windows button takes the server's download endpoint when it has one ([data-download-win]); the
   Mac one always points at the GitHub release, where the dmg is. */
function download(t) {
  const h = t.hero
  return `<a class="btn" href="${RELEASES}" data-download-win>${I.windows({ size: 18 })}<span>${esc(h.cta)}</span></a>
        <a class="btn" href="${RELEASES}" rel="noopener">${I.apple({ size: 18 })}<span>${esc(h.ctaMac)}</span></a>`
}

// Platform marks for the follow row: simple-icons@13 (CC0), in each brand's colour. Xiaohongshu's is a
// word, so it is drawn wide.
const PLATFORM = {
  wechat: ['#07c160', 'M8.691 2.188C3.891 2.188 0 5.476 0 9.53c0 2.212 1.17 4.203 3.002 5.55a.59.59 0 0 1 .213.665l-.39 1.48c-.019.07-.048.141-.048.213 0 .163.13.295.29.295a.326.326 0 0 0 .167-.054l1.903-1.114a.864.864 0 0 1 .717-.098 10.16 10.16 0 0 0 2.837.403c.276 0 .543-.027.811-.05-.857-2.578.157-4.972 1.932-6.446 1.703-1.415 3.882-1.98 5.853-1.838-.576-3.583-4.196-6.348-8.596-6.348zM5.785 5.991c.642 0 1.162.529 1.162 1.18a1.17 1.17 0 0 1-1.162 1.178A1.17 1.17 0 0 1 4.623 7.17c0-.651.52-1.18 1.162-1.18zm5.813 0c.642 0 1.162.529 1.162 1.18a1.17 1.17 0 0 1-1.162 1.178 1.17 1.17 0 0 1-1.162-1.178c0-.651.52-1.18 1.162-1.18zm5.34 2.867c-1.797-.052-3.746.512-5.28 1.786-1.72 1.428-2.687 3.72-1.78 6.22.942 2.453 3.666 4.229 6.884 4.229.826 0 1.622-.12 2.361-.336a.722.722 0 0 1 .598.082l1.584.926a.272.272 0 0 0 .14.047c.134 0 .24-.111.24-.247 0-.06-.023-.12-.038-.177l-.327-1.233a.582.582 0 0 1-.023-.156.49.49 0 0 1 .201-.398C23.024 18.48 24 16.82 24 14.98c0-3.21-2.931-5.837-6.656-6.088V8.89c-.135-.01-.27-.027-.407-.03zm-2.53 3.274c.535 0 .969.44.969.982a.976.976 0 0 1-.969.983.976.976 0 0 1-.969-.983c0-.542.434-.982.97-.982zm4.844 0c.535 0 .969.44.969.982a.976.976 0 0 1-.969.983.976.976 0 0 1-.969-.983c0-.542.434-.982.969-.982z'],
  bilibili: ['#00a1d6', 'M17.813 4.653h.854c1.51.054 2.769.578 3.773 1.574 1.004.995 1.524 2.249 1.56 3.76v7.36c-.036 1.51-.556 2.769-1.56 3.773s-2.262 1.524-3.773 1.56H5.333c-1.51-.036-2.769-.556-3.773-1.56S.036 18.858 0 17.347v-7.36c.036-1.511.556-2.765 1.56-3.76 1.004-.996 2.262-1.52 3.773-1.574h.774l-1.174-1.12a1.234 1.234 0 0 1-.373-.906c0-.356.124-.658.373-.907l.027-.027c.267-.249.573-.373.92-.373.347 0 .653.124.92.373L9.653 4.44c.071.071.134.142.187.213h4.267a.836.836 0 0 1 .16-.213l2.853-2.747c.267-.249.573-.373.92-.373.347 0 .662.151.929.4.267.249.391.551.391.907 0 .355-.124.657-.373.906zM5.333 7.24c-.746.018-1.373.276-1.88.773-.506.498-.769 1.13-.786 1.894v7.52c.017.764.28 1.395.786 1.893.507.498 1.134.756 1.88.773h13.334c.746-.017 1.373-.275 1.88-.773.506-.498.769-1.129.786-1.893v-7.52c-.017-.765-.28-1.396-.786-1.894-.507-.497-1.134-.755-1.88-.773zM8 11.107c.373 0 .684.124.933.373.25.249.383.569.4.96v1.173c-.017.391-.15.711-.4.96-.249.25-.56.374-.933.374s-.684-.125-.933-.374c-.25-.249-.383-.569-.4-.96V12.44c0-.373.129-.689.386-.947.258-.257.574-.386.947-.386zm8 0c.373 0 .684.124.933.373.25.249.383.569.4.96v1.173c-.017.391-.15.711-.4.96-.249.25-.56.374-.933.374s-.684-.125-.933-.374c-.25-.249-.383-.569-.4-.96V12.44c.017-.391.15-.711.4-.96.249-.249.56-.373.933-.373Z'],
  xiaohongshu: ['#ff2442', 'M22.405 9.879c.002.016.01.02.07.019h.725a.797.797 0 0 0 .78-.972.794.794 0 0 0-.884-.618.795.795 0 0 0-.692.794c0 .101-.002.666.001.777zm-11.509 4.808c-.203.001-1.353.004-1.685.003a2.528 2.528 0 0 1-.766-.126.025.025 0 0 0-.03.014L7.7 16.127a.025.025 0 0 0 .01.032c.111.06.336.124.495.124.66.01 1.32.002 1.981 0 .01 0 .02-.006.023-.015l.712-1.545a.025.025 0 0 0-.024-.036zM.477 9.91c-.071 0-.076.002-.076.01a.834.834 0 0 0-.01.08c-.027.397-.038.495-.234 3.06-.012.24-.034.389-.135.607-.026.057-.033.042.003.112.046.092.681 1.523.787 1.74.008.015.011.02.017.02.008 0 .033-.026.047-.044.147-.187.268-.391.371-.606.306-.635.44-1.325.486-1.706.014-.11.021-.22.03-.33l.204-2.616.022-.293c.003-.029 0-.033-.03-.034zm7.203 3.757a1.427 1.427 0 0 1-.135-.607c-.004-.084-.031-.39-.235-3.06a.443.443 0 0 0-.01-.082c-.004-.011-.052-.008-.076-.008h-1.48c-.03.001-.034.005-.03.034l.021.293c.076.982.153 1.964.233 2.946.05.4.186 1.085.487 1.706.103.215.223.419.37.606.015.018.037.051.048.049.02-.003.742-1.642.804-1.765.036-.07.03-.055.003-.112zm3.861-.913h-.872a.126.126 0 0 1-.116-.178l1.178-2.625a.025.025 0 0 0-.023-.035l-1.318-.003a.148.148 0 0 1-.135-.21l.876-1.954a.025.025 0 0 0-.023-.035h-1.56c-.01 0-.02.006-.024.015l-.926 2.068c-.085.169-.314.634-.399.938a.534.534 0 0 0-.02.191.46.46 0 0 0 .23.378.981.981 0 0 0 .46.119h.59c.041 0-.688 1.482-.834 1.972a.53.53 0 0 0-.023.172.465.465 0 0 0 .23.398c.15.092.342.12.475.12l1.66-.001c.01 0 .02-.006.023-.015l.575-1.28a.025.025 0 0 0-.024-.035zm-6.93-4.937H3.1a.032.032 0 0 0-.034.033c0 1.048-.01 2.795-.01 6.829 0 .288-.269.262-.28.262h-.74c-.04.001-.044.004-.04.047.001.037.465 1.064.555 1.263.01.02.03.033.051.033.157.003.767.009.938-.014.153-.02.3-.06.438-.132.3-.156.49-.419.595-.765.052-.172.075-.353.075-.533.002-2.33 0-4.66-.007-6.991a.032.032 0 0 0-.032-.032zm11.784 6.896c0-.014-.01-.021-.024-.022h-1.465c-.048-.001-.049-.002-.05-.049v-4.66c0-.072-.005-.07.07-.07h.863c.08 0 .075.004.075-.074V8.393c0-.082.006-.076-.08-.076h-3.5c-.064 0-.075-.006-.075.073v1.445c0 .083-.006.077.08.077h.854c.075 0 .07-.004.07.07v4.624c0 .095.008.084-.085.084-.37 0-1.11-.002-1.304 0-.048.001-.06.03-.06.03l-.697 1.519s-.014.025-.008.036c.006.01.013.008.058.008 1.748.003 3.495.002 5.243.002.03-.001.034-.006.035-.033v-1.539zm4.177-3.43c0 .013-.007.023-.02.024-.346.006-.692.004-1.037.004-.014-.002-.022-.01-.022-.024-.005-.434-.007-.869-.01-1.303 0-.072-.006-.071.07-.07l.733-.003c.041 0 .081.002.12.015.093.025.16.107.165.204.006.431.002 1.153.001 1.153zm2.67.244a1.953 1.953 0 0 0-.883-.222h-.18c-.04-.001-.04-.003-.042-.04V10.21c0-.132-.007-.263-.025-.394a1.823 1.823 0 0 0-.153-.53 1.533 1.533 0 0 0-.677-.71 2.167 2.167 0 0 0-1-.258c-.153-.003-.567 0-.72 0-.07 0-.068.004-.068-.065V7.76c0-.031-.01-.041-.046-.039H17.93s-.016 0-.023.007c-.006.006-.008.012-.008.023v.546c-.008.036-.057.015-.082.022h-.95c-.022.002-.028.008-.03.032v1.481c0 .09-.004.082.082.082h.913c.082 0 .072.128.072.128V11.19s.003.117-.06.117h-1.482c-.068 0-.06.082-.06.082v1.445s-.01.068.064.068h1.457c.082 0 .076-.006.076.079v3.225c0 .088-.007.081.082.081h1.43c.09 0 .082.007.082-.08v-3.27c0-.029.006-.035.033-.035l2.323-.003c.098 0 .191.02.28.061a.46.46 0 0 1 .274.407c.008.395.003.79.003 1.185 0 .259-.107.367-.33.367h-1.218c-.023.002-.029.008-.028.033.184.437.374.871.57 1.303a.045.045 0 0 0 .04.026c.17.005.34.002.51.003.15-.002.517.004.666-.01a2.03 2.03 0 0 0 .408-.075c.59-.18.975-.698.976-1.313v-1.981c0-.128-.01-.254-.034-.38 0 .078-.029-.641-.724-.998z'],
}

/* Where to follow the author: three codes of one size and style (make-qr.py), each with its platform.
   On a phone you cannot scan your own screen, so Bilibili and Xiaohongshu are links as well; the
   WeChat one is long-pressed inside WeChat. Chinese page only.
   Xiaohongshu's logo is its name written out, so the name is not repeated beside it. */
function follow(t) {
  const f = t.footer.follow
  if (!f) return ''
  const items = f.items
    .map(([id, name, note, href]) => {
      const [color, d] = PLATFORM[id]
      const inner = `<img src="/img/qr/${id}.png?v=${fileHash(`img/qr/${id}.png`)}" width="96" height="96" loading="lazy" alt="${esc(name)}二维码"><span><b><svg ${id === 'xiaohongshu' ? 'width="44" height="17" viewBox="0 7.4 24 9.2"' : 'width="18" height="18" viewBox="0 0 24 24"'} fill="${color}" aria-hidden="true"><path d="${d}"/></svg>${id === 'xiaohongshu' ? '' : esc(name)}</b><small>${esc(note)}</small></span>`
      return `<li>${href ? `<a href="${href}" rel="noopener">${inner}</a>` : `<div>${inner}</div>`}</li>`
    })
    .join('')
  return `<div class="wrap follow"><p class="footer-h">${esc(f.title)}</p><ul>${items}</ul></div>`
}

function footer(t) {
  const f = t.footer
  const li = (href, label, ext = true) => (label ? `<li><a href="${href}"${ext ? ' rel="noopener"' : ''}>${esc(label)}</a></li>` : '')
  return `<footer class="footer">
  <div class="wrap footer-grid${t.lang === 'en' ? '' : ' has-guides'}">
    <div class="footer-brand">
      <a class="brand" href="${t.path}" aria-label="${esc(t.nav.home)}"><img src="/logo-bar.svg" width="36" height="36" alt="">${WORDMARK}</a>
      <p>${para(f.tagline)}</p>
    </div>
    <nav class="footer-col" aria-label="${esc(f.product)}">
      <p class="footer-h">${esc(f.product)}</p>
      <ul>${li(RELEASES, f.download)}${li(DOCS.releases, f.releases)}${li(DOCS.changelog, f.changelog)}</ul>
    </nav>
    ${t.lang === 'en' ? '' : `<nav class="footer-col" aria-label="${esc(guideMenu.title)}">
      <p class="footer-h">${esc(guideMenu.title)}</p>
      <ul>${guideMenu.items.map(([href, label]) => li(href, label, false)).join('')}</ul>
    </nav>`}
    <nav class="footer-col" aria-label="${esc(f.docs)}">
      <p class="footer-h">${esc(f.docs)}</p>
      <ul>${li(DOCS.asr, f.asrGuide)}${li(DOCS.ai, f.aiGuide)}${li(DOCS.server, f.serverGuide)}</ul>
    </nav>
    <nav class="footer-col" aria-label="${esc(f.community)}">
      <p class="footer-h">${esc(f.community)}</p>
      <ul>${li(DOCS.issues, f.issues)}${HAS_FEEDBACK ? li('/feedback.html', f.feedback, false) : ''}${li(DOCS.video, f.video)}${li(DOCS.contributing, f.contributing)}</ul>
    </nav>
  </div>
  ${follow(t)}
  <div class="wrap footer-bottom">
    <p>${esc(f.license)} ${esc(f.credits)} <span data-version data-template="${esc(f.version)}" hidden></span></p>
    <p class="footer-lang"><a href="/" hreflang="en" lang="en"${t.lang === 'en' ? ' aria-current="page"' : ''}>English</a><a href="/zh/" hreflang="zh-CN" lang="zh-CN"${t.lang !== 'en' ? ' aria-current="page"' : ''}>简体中文</a></p>
  </div>
</footer>`
}

function structuredData(t) {
  const url = ORIGIN + t.path
  return {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebSite', '@id': `${ORIGIN}/#website`, url: `${ORIGIN}/`, name: 'SayIt', inLanguage: ['en', 'zh-CN'] },
      {
        '@type': 'SoftwareApplication',
        '@id': `${ORIGIN}/#app`,
        name: 'SayIt',
        url,
        description: t.meta.description,
        inLanguage: t.lang,
        applicationCategory: 'UtilitiesApplication',
        applicationSubCategory: t.jsonld.category,
        operatingSystem: 'Windows 10, Windows 11, macOS 14',
        isAccessibleForFree: true,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
        license: LICENSE_URL,
        downloadUrl: RELEASES,
        image: ORIGIN + t.meta.ogImage,
        screenshot: `${ORIGIN}/img/app/voice-engine-${t.lang === 'en' ? 'en' : 'zh'}.jpg`,
        featureList: t.jsonld.features,
        author: { '@type': 'Person', name: 'crosswk', url: 'https://github.com/crosswk' },
        sameAs: [REPO],
      },
      {
        '@type': 'SoftwareSourceCode',
        '@id': `${ORIGIN}/#source`,
        name: 'SayIt',
        codeRepository: REPO,
        programmingLanguage: ['Rust', 'TypeScript', 'Python'],
        license: LICENSE_URL,
        targetProduct: { '@id': `${ORIGIN}/#app` },
      },
      {
        '@type': 'FAQPage',
        '@id': `${url}#faq`,
        inLanguage: t.lang,
        mainEntity: t.faq.items.map((it) => ({ '@type': 'Question', name: it.q, acceptedAnswer: { '@type': 'Answer', text: it.a } })),
      },
    ],
  }
}

/* Design brief for the page. Kept here as a JS comment on purpose: it used to sit in an HTML
   comment inside the template, so every visitor got it in the page source, along with a pointer
   to a private notes file. Anything written inside the template literal below ships to the web.

   THESIS: SayIt is how people talk to their AI tools on Windows. The first viewport shows exactly
   that: a spoken, messy request becoming a clean prompt in Claude Code, Codex and Kiro.
   Positioning: .kiro/design/positioning.md.
   OWN-WORLD: black and white, in bands with a hairline between them, and one source of colour: rendered
   folds of silk in the overlay waveform's hues (make-art.py), behind the hero's window and behind each
   picture. White windows and the black overlay lie on top. The only buttons are the two downloads,
   Windows and Mac, equal. The hero replay is the only thing that moves by itself. Segoe UI Variable
   with Noto Sans SC (ships with Windows 11), then Microsoft YaHei UI.
   STORY: messy speech in, clean text out -> your prompts -> where recognition runs -> your
   company's server -> the app itself -> download. Each feature is heading, one line,
   three tags, one picture (feature()).
   FIRST VIEWPORT: centred. One-line tagline, one sentence, one download button. Below it Claude
   Code (TUI in Windows Terminal), the Codex desktop app and Kiro IDE behind a switcher, each drawn
   as it really looks but short; the app's overlay sits below the window, on the page's axis. */
function page(t) {
  const other = LOCALES.find((x) => x !== t)
  const url = ORIGIN + t.path
  const v = { css: fileHash('style.css'), js: fileHash('app.js') }
  const img = ORIGIN + t.meta.ogImage
  return `<!DOCTYPE html>
<!-- Generated by server/site/build.mjs from server/site/locales/${t.locale}.mjs. Edit those, then run: node server/site/build.mjs -->
<html lang="${t.lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(t.meta.title)}</title>
  <meta name="description" content="${esc(t.meta.description)}">
  <link rel="canonical" href="${url}">
  <link rel="alternate" hreflang="en" href="${ORIGIN}/">
  <link rel="alternate" hreflang="zh-CN" href="${ORIGIN}/zh/">
  <link rel="alternate" hreflang="x-default" href="${ORIGIN}/">
  <meta name="robots" content="index, follow, max-image-preview:large">
  <!-- 百度搜索资源平台的站点所有权验证，验证通过后也不能删，百度会定期复查。 -->
  <meta name="baidu-site-verification" content="codeva-YmETaPjjFm">
  <meta name="theme-color" content="#f5f5f5">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="SayIt">
  <meta property="og:title" content="${esc(t.meta.title)}">
  <meta property="og:description" content="${esc(t.meta.description)}">
  <meta property="og:url" content="${url}">
  <meta property="og:image" content="${img}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="${esc(t.meta.ogImageAlt)}">
  <meta property="og:locale" content="${t.ogLocale}">
  <meta property="og:locale:alternate" content="${other.ogLocale}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(t.meta.title)}">
  <meta name="twitter:description" content="${esc(t.meta.description)}">
  <meta name="twitter:image" content="${img}">
  <meta name="twitter:image:alt" content="${esc(t.meta.ogImageAlt)}">
  <link rel="icon" type="image/x-icon" href="/favicon.ico">
  <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">
  <link rel="icon" type="image/png" sizes="192x192" href="/favicon-192.png">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png">
  <link rel="stylesheet" href="/style.css?v=${v.css}">
  <script type="application/ld+json">${jsonLd(structuredData(t))}</script>
</head>
<body class="page-home has-glow">
<a class="skip-link" href="#main">${esc(t.skip)}</a>
<div class="page-glow" style="--art:url(/img/art/hero.webp?v=${fileHash('img/art/hero.webp')})" aria-hidden="true"></div>
${header(t)}
<main id="main">
${hero(t)}
${race(t)}
<div id="features">
${rules(t)}
${context(t)}
${market(t)}
${modes(t)}
</div>
${selfhost(t)}
${appMock(t)}
${faq(t)}
${closer(t)}
</main>
${footer(t)}
<script src="/app.js?v=${v.js}" defer></script>
</body>
</html>
`
}

/* ── side files ──────────────────────────────────────────────────────────── */

function robots() {
  const ai = [
    'GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'Claude-User',
    'PerplexityBot', 'Perplexity-User', 'Google-Extended', 'Applebot-Extended', 'Bytespider',
    'CCBot', 'Amazonbot', 'DuckAssistBot', 'meta-externalagent', 'MistralAI-User',
  ]
  const rules = 'Allow: /\nDisallow: /api/\nDisallow: /ws/\n'
  return `# SayIt public site. Search engines and AI assistants are welcome to read and cite it.
# Machine-readable summary: ${ORIGIN}/llms.txt

User-agent: *
${rules}
# AI search and assistant crawlers, allowed explicitly so a blanket policy elsewhere never shuts them out.
${ai.map((a) => `User-agent: ${a}`).join('\n')}
${rules}
Sitemap: ${ORIGIN}/sitemap.xml
`
}

function sitemap() {
  const alt = `<xhtml:link rel="alternate" hreflang="en" href="${ORIGIN}/"/><xhtml:link rel="alternate" hreflang="zh-CN" href="${ORIGIN}/zh/"/><xhtml:link rel="alternate" hreflang="x-default" href="${ORIGIN}/"/>`
  const url = (loc) => `  <url><loc>${loc}</loc><lastmod>${UPDATED}</lastmod>${alt}</url>`
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${url(`${ORIGIN}/`)}
${url(`${ORIGIN}/zh/`)}
${guidePaths().map((g) => `  <url><loc>${ORIGIN}${g.loc}</loc><lastmod>${g.updated}</lastmod></url>\n`).join('')}</urlset>
`
}

function llms() {
  const faqEn = [...en.faq.items, ...en.faq.more].map((it) => `### ${it.q}\n\n${it.a}`).join('\n\n')
  return `# SayIt

> SayIt is a free, open-source (AGPL-3.0) voice typing app for Windows 10 and 11 and for macOS 14 or later on Apple silicon. Press a shortcut in any app, speak, and SayIt transcribes, cleans up and types polished text at the cursor. Speech recognition runs locally on your computer, through your own cloud API keys, or on a SayIt server (the public trial server or one you host).

SayIt 是一款免费开源的语音输入法，支持 Windows 和 Mac：在任何应用里按快捷键说话，整理好的文字直接输入到光标处。中文介绍：${ORIGIN}/zh/

## Key facts

- Platforms: Windows 10 and 11 (x64), and macOS 14 or later on Apple silicon (M1 or later). No Intel Mac, Linux or mobile version.
- Price: free, no account, no subscription. Licensed under AGPL-3.0: commercial use and changes are allowed; if you distribute a changed version or offer it as a network service, its source must be public too.
- What it is: an AI voice input tool (AI 语音输入法). It works alongside your existing keyboard or IME through a global shortcut, so there is nothing to replace.
- Default shortcut: press Right Alt (Right ⌘ on a Mac) once to start and again to finish. Since 0.2.8 the same key also works as push-to-talk: hold it for more than 0.3 seconds and recording stops when you let go. There is no separate push-to-talk shortcut any more. Since 0.2.9 voice typing, voice translate or ask anything can also be set to Ctrl + Win on Windows (one of them at a time, tap or hold).
- Common use: dictating prompts to AI coding tools such as Claude Code, Codex, Kiro and Cursor. It types at the cursor, so terminals, IDEs, browsers and chat apps all work.
- AI cleanup removes filler words, follows self-corrections, formats spoken lists and fixes names and terms. Every prompt is editable, prompts can switch per app, and cleanup can be turned off.
- Local mode: seven GGUF models (Parakeet Unified EN, SenseVoice Small, Fun-ASR Nano, Nemotron 3.5 ASR with 32 languages, three Qwen3-ASR sizes). About 9 s of speech is transcribed in under a second on a CPU; a GPU is used when present. Since 0.2.9 every local model supports live captions.
- Cloud API mode: speech recognition with your own keys for Doubao, Qwen, OpenAI, Gemini, xAI Grok, OpenRouter, Xiaomi MiMo, DeepSeek, Groq Whisper or any OpenAI-compatible endpoint; audio goes straight to the provider. Since 0.2.7 the recognition language can be fixed instead of auto-detected for OpenAI, Groq, xAI, OpenRouter, Gemini file transcription and OpenAI-compatible endpoints.
- Cleanup prompts are fully editable: built-in styles (intent cleanup, faithful proofread, Chinese to English, conversational) can be changed, new ones written from scratch or by AI from a one-sentence description, and a different one picked automatically per app.
- Per-app styles (0.2.9): more than twenty common apps come set up and work as soon as AI cleanup is on. Chat apps such as WeChat, QQ, WhatsApp and Teams read like normal chat, Outlook gets an email, and AI tools such as Codex, Cursor and ChatGPT get the request laid out as clear points. Any of them can be removed or switched to another style under AI cleanup → Advanced → Per-app rules.
- Template market (0.2.9): opened from the AI cleanup page. It holds ready-made cleanup presets with examples and their prompts; adding one gives you your own editable copy. Your own presets can be shared, are listed after review, and can be withdrawn at any time.
- Server mode is the default and connects to the public trial server for free speech recognition. The public server does recognition only; AI cleanup uses a model you add yourself (DeepSeek, Qwen, OpenAI, Gemini, a local Ollama and others), and the onboarding guide has an optional step for pasting an API key. Teams can host their own with Docker Compose (FastAPI, WebSocket, Qwen3-ASR with vLLM, NVIDIA GPU with 16 GB+ VRAM recommended) so audio and text stay inside the company network.
- Voice translate (0.2.6): a separate shortcut; speak and the translation, in any of 50+ target languages, is typed at the cursor.
- Ask anything (0.2.6): a separate shortcut; ask by voice and the answer appears in a card at the bottom of the screen instead of in the document. DeepSeek and similar models can search the web.
- Other features: context-aware writing (off by default: turn it on under AI cleanup; select text and say "translate this" or "make it shorter" to edit it in place, or carry on writing with the names, terms and list numbering already in the document; some apps, including most web pages, do not expose their text), hotwords, live captions in the overlay, searchable local history with re-transcribe, and one-click clearing of recordings or history.
- Alternatives it is often compared with: Wispr Flow, Typeless and Superwhisper (all closed source and paid).
- App interface languages: English and Simplified Chinese.
- Server benchmark (Qwen3-ASR-1.7B + vLLM, NVIDIA A10G 24 GB): 30 s audio ~0.8 s, 1 min ~1.6 s, 5 min ~3.0 s.

## Links

- [Download the latest release](${RELEASES}): Windows installer and Mac dmg
- [Source code on GitHub](${REPO})
- [README](${DOCS.readme}): overview, modes, models and self-hosting
- [README in Chinese](${DOCS.readmeZh})
- [Server guide](${DOCS.server}): configuration, deployment, security and API
- [Changelog](${DOCS.changelog})
- [Speech recognition setup, in Chinese](${DOCS.asr})
- [AI cleanup provider setup, in Chinese](${DOCS.ai})

## Questions answered, in Chinese

${guidePaths().map((g) => `- [${g.title}](${ORIGIN}${g.loc})`).join('\n')}

## FAQ

${faqEn}
`
}

/* ── write ───────────────────────────────────────────────────────────────── */

function write(rel, content) {
  const p = path.join(WEB, rel)
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, content, 'utf8')
  console.log(`wrote server/web/${rel.replace(/\\/g, '/')} (${Buffer.byteLength(content)} bytes)`)
}

// No wallpaper any more: the owner found the radial bloom unrelated to the product (2026-10-13).
write('index.html', page(en))
write('zh/index.html', page(zh))
// The question pages (guides.mjs), Chinese only for now.
for (const g of guides({ t: zh, esc, para, hx, speech, jsonLd, fileHash, artStyle, ovPill, barColor, I, L, header, footer, closer, hero, feature, faq, logos: logoRow(zh), HAS_FEEDBACK, ORIGIN, REPO, DOCS })) write(g.rel, g.html)
write('robots.txt', robots())
write('sitemap.xml', sitemap())
write('llms.txt', llms())
console.log(`feedback link: ${HAS_FEEDBACK ? 'on (feedback.html present)' : 'off'}`)
// app-demo/ is a build output (not in git): without it the "App walkthrough" frame is a 404.
if (!fs.existsSync(path.join(WEB, 'app-demo', 'index.html'))) {
  console.log('WARNING: server/web/app-demo/ is missing. Run `node dev-preview/build-site-demo.mjs` in client/ before deploying.')
}
