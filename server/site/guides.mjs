// The question pages: /zh/why/, /zh/typeless-alternative/, /zh/offline-voice-typing/, /zh/voice-coding/.
// One page answers one question people really ask, answer first, so a person, a search engine and an AI
// assistant all get it from the first screen. Copy: locales/guides-zh.mjs. Styles: web/guide.css.
// They stand on the homepage's own parts (kit), so a change to the header, footer or overlay reaches them.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import zh, { RELEASE_DATES } from './locales/guides-zh.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const guidePaths = () => zh.pages.map((p) => ({ loc: `/zh/${p.slug}/`, title: p.title, updated: zh.updated }))
// What the homepage needs to link here (build.mjs). Chinese only for now.
export const guideMenu = { title: zh.menu, items: zh.pages.map((p) => [`/zh/${p.slug}/`, p.link]), home: zh.home }

export function guides(kit) {
  const { t, HAS_FEEDBACK, logos, esc, para, hx, speech, jsonLd, fileHash, artStyle, ovPill, I, L, header, footer, closer, hero, ORIGIN, REPO, DOCS } = kit
  const base = t.path
  const url = (p) => `${ORIGIN}${base}${p.slug}/`

  /* ── parts ── */

  // No download buttons up here: nobody downloads from the first line of an article. They are in the top bar
  // and at the end (owner, 2026-12-23).
  const intro = (p, picture, after = '') => `<section class="hero g-hero" aria-labelledby="g-title">
  <div class="hero-inner wrap">
    <div class="hero-copy">
      ${hx('h1', p.h1, ' id="g-title"')}
      <p class="hero-lead">${p.lead.map((x) => `<span>${para(x)}</span>`).join('')}</p>
    </div>
    ${picture}
    ${after}
  </div>
</section>`
// What people wrote, as they wrote it. GitHub names link to the comment; feedback sent from the app has no name.
  const by = ([name, when, , src], i = 0) => {
    const mark = name ? `<span class="g-who g-who-${i % 3}" aria-hidden="true">${esc(name[0].toUpperCase())}</span>` : `<span class="g-who" aria-hidden="true">${L('user', 15)}</span>`
    return `<p class="g-from">${mark}${name ? `<a href="${src}" rel="noopener">${esc(name)}</a><small>GitHub，${esc(when)}</small>` : `<b>${esc(zh.inApp)}</b><small>${esc(when)}</small>`}</p>`
  }
  const review = (r, i) => `<li><blockquote>${esc(r[2])}</blockquote>${by(r, i)}</li>`
  // One voice loud, two or three behind it, the rest a murmur: the eye has to know where to go first.
  const reviews = (d) => `<section class="section g-reviews" id="reviews" aria-labelledby="reviews-title">
  <div class="wrap">
    <h2 id="reviews-title">${esc(d.title)}</h2>
    <div class="g-voices">
      <figure class="g-loud"><blockquote>${hx('p', d.lead[2])}<p class="g-after">${esc(d.lead[4])}</p></blockquote>${by(d.lead)}</figure>
      <ul class="g-mid">${d.side.map((r, i) => review(r, i + 1)).join('')}</ul>
    </div>
    ${d.more.length ? `<ul class="g-low">${d.more.map((r) => `<li>${esc(r[2])}${r[0] ? `<a href="${r[3]}" rel="noopener">${esc(r[0])}</a>` : `<span>${esc(zh.inApp)}</span>`}</li>`).join('')}</ul>` : ''}
    <p class="g-note">${esc(d.note)}</p>
  </div>
</section>`

  const band = (id, tint, d, body, center = false) => `<section class="section g-${tint}" id="${id}" aria-labelledby="${id}-title">
  <div class="wrap">
    <header class="section-head${center ? ' is-center' : ''}">
      ${hx('h2', d.title, ` id="${id}-title"`)}
      <p>${para(d.lead)}</p>
    </header>
    ${body}
  </div>
</section>`

  const note = (s) => (s ? `<p class="g-note">${para(s)}</p>` : '')

  // The wait, played at its measured length (web/guide.js): nothing, nothing, then the whole text at once.
  // The markup is the finished picture.
  const speed = (d) => {
    const digits = Number.isInteger(d.secs * 10) ? 1 : 2
    return `<div class="g-land" data-land="${d.secs}" data-digits="${digits}">
      <p class="g-land-n"><b data-land-n>${d.secs.toFixed(digits)}</b> ${esc(d.unit)}</p>
      <div class="art"${artStyle(d.art)}>
        <div class="pane g-land-doc"><p>${para(d.text)}</p></div>
        <div class="g-land-ov" aria-hidden="true">${ovPill({ ...t, overlay: { ...t.overlay, processing: d.doing } }, { secs: d.said })}</div>
      </div>
    </div>
    <dl class="g-facts">${d.facts.map(([n, what]) => `<div><dt>${esc(n)}</dt><dd>${para(what)}</dd></div>`).join('')}</dl>
    ${note(d.note)}`
  }
  // lucide "keyboard", the one icon lucide.mjs does not carry.
  const KEYBOARD = '<path d="M10 8h.01"/><path d="M12 12h.01"/><path d="M14 8h.01"/><path d="M16 12h.01"/><path d="M18 8h.01"/><path d="M6 8h.01"/><path d="M7 16h10"/><path d="M8 12h.01"/><rect width="20" height="16" x="2" y="4" rx="2"/>'
  const icon = (name) => (name === 'keyboard' ? L('wifi', 19).replace(/>[\s\S]*<\/svg>/, `>${KEYBOARD}</svg>`) : L(name, 19))
  const knobs = (rows, extra = '') => `<dl class="pane g-knobs">${rows.map(([k, v, ic]) => `<div><dt>${icon(ic)}${esc(k)}</dt><dd>${para(v)}</dd></div>`).join('')}${extra}</dl>`
  const strip = (title) => `
  <div class="wrap model-strip">
    <p>${para(title)}</p>
    ${logos}
  </div>`
  // The overlay in the app's own colour themes (client/src/lib/overlayWaveColors.ts).
  const mix = (a, b, x) => `rgb(${[0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * x)).join(' ')})`
  const themes = [null, [[34, 211, 238], [99, 102, 241]], [[167, 139, 250], [244, 114, 182]]]
  const pills = () => themes.map((c) => {
    let i = 0
    const pill = ovPill(t, { secs: 7, think: false })
    return c ? pill.replace(/background:hsl\([^)]*\)/g, () => `background:${mix(c[0], c[1], i++ / 11)}`) : pill
  }).join('')

  // Two plain lists side by side.
  const sides = (d) => `<div class="g-sides">${d.sides.map(([h, items]) => `<div><h3>${esc(h)}</h3><ul>${items.map((x) => `<li>${para(x)}</li>`).join('')}</ul></div>`).join('')}</div>`

  const faq = (items) => kit
    .faq({ faq: { title: t.faq.title, items } })
    .replace('id="faq"', 'id="g-faq"')
    .replaceAll('faq-title', 'g-faq-title')
    .replace('class="section"', 'class="section g-white"')

  const more = (p) => `<nav class="section g-more" aria-label="${esc(zh.more)}">
  <div class="wrap">
    <h2>${esc(zh.more)}</h2>
    <ul>${zh.pages.filter((x) => x !== p).map((x) => `<li><a href="${base}${x.slug}/"><b>${esc(x.link)}</b><span>${esc(x.linkNote)}</span>${I.arrow({ size: 18 })}</a></li>`).join('')}</ul>
    <p class="g-updated">${esc(zh.updatedLabel)} <time datetime="${zh.updated}">${zh.updated}</time></p>
  </div>
</nav>`

  /* ── the release history, drawn as a waveform ── */

  // Entries per version, counted from the changelog. 0.0.8 has two sections there; both count.
  const releases = () => {
    const log = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8')
    const count = {}
    let v = ''
    for (const line of log.split(/\r?\n/)) {
      const m = line.match(/^## \[([\d.]+)\]/)
      if (m) v = m[1]
      else if (v && /^- /.test(line)) count[v] = (count[v] || 0) + 1
    }
    return RELEASE_DATES.map(([ver, date]) => ({ ver, date, n: count[ver] || 1 }))
  }
  // Speed, accuracy and memory as the app itself shows them, so the page cannot drift from it.
  const catalog = () => {
    const rs = fs.readFileSync(path.join(ROOT, 'client/src-tauri/src/models/catalog.rs'), 'utf8')
    const out = {}
    for (const m of rs.matchAll(/name: "([^"]+)"\.into\(\),[\s\S]*?speed: ([\d.]+),\s*accuracy: ([\d.]+),[\s\S]*?memory_mb: (\d+),/g)) out[m[1]] = { speed: +m[2], accuracy: +m[3], memory: +m[4] }
    for (const p of zh.pages) for (const [name] of p.models?.rows || []) if (!out[name]) throw new Error(`guides: no such local model in catalog.rs: ${name}`)
    return out
  }
  const day = (s) => Date.parse(`${s}T00:00:00Z`) / 864e5

  function timeline(d) {
    const rel = releases()
    const from = day('2026-05-01')
    const span = day('2027-01-01') - from
    const top = Math.max(...rel.map((r) => r.n))
    const x = (date) => (((day(date) - from) / span) * 100).toFixed(2)
    const bars = rel.map((r, i) => `<i style="left:${x(r.date)}%;height:${Math.max(5, Math.round((r.n / top) * 100))}%;background:${kit.barColor(i, rel.length)}"></i>`).join('')
    const months = d.months.map((m, i) => `<span style="left:${x(`2026-${String(i + 5).padStart(2, '0')}-01`)}%">${esc(m)}</span>`).join('')
    return `<div class="g-wave" role="img" aria-label="${esc(d.alt.replace('{n}', rel.length))}">
      <div class="g-wave-bars">${bars}</div>
      <div class="g-wave-months" aria-hidden="true">${months}</div>
    </div>
    <ul class="g-marks">${d.marks.map(([when, what]) => `<li><b>${esc(when)}</b><span>${para(what)}</span></li>`).join('')}</ul>
    <p class="g-link"><a class="link" href="${DOCS.changelog}" rel="noopener">${esc(d.link)}${I.arrow({ size: 16 })}</a></p>`
  }

  /* ── pages ── */

  const render = {
    why(p) {
      const src = `/app-demo/index.html?lang=zh-CN&theme=light&showcase&captions`
      const picture = `<figure class="art g-app"${artStyle('hero')}>
      <div class="am-embed" data-am-embed><iframe src="${src}#/" title="${esc(p.app.frameTitle)}"></iframe></div>
      <figcaption>${esc(p.app.note)}</figcaption>
    </figure>`
      const y = p.yours
      const L2 = p.listen
      const who = (from, when, issue) => `<small>${issue ? `<a href="${REPO}/issues/${issue}" rel="noopener">${esc(from)}</a>` : esc(from)}，${esc(when)}</small>`
      const talks = `<ul class="g-talks">${L2.talks.map(([from, when, ask, answer, then, issue]) => `<li>
        ${who(from, when, issue)}
        <h3>${esc(ask)}</h3>
        <div class="g-answer"><b><img src="/logo-72.png" width="22" height="22" alt="" loading="lazy">${esc(L2.author)}</b>${answer.map((x) => `<p>${esc(x)}</p>`).join('')}</div>
        ${then ? `<p class="g-then">${L('check', 17)}<span>${esc(then)}</span></p>` : ''}
      </li>`).join('')}</ul>
    ${note(L2.note)}
    <p class="g-link">${HAS_FEEDBACK ? `<a class="link" href="/feedback.html">${esc(zh.readAll)}${I.arrow({ size: 16 })}</a>` : ''}<a class="link" href="${DOCS.issues}" rel="noopener">${esc(L2.link)}${I.arrow({ size: 16 })}</a></p>`
      return [
        intro(p, picture),
        reviews(p.reviews),
        band('speed', 'green', p.speed, speed(p.speed)),
        kit.feature({ id: 'yours', title: y.title, lead: y.lead, flip: true, art: `<div class="art"${artStyle('rules')}>${knobs(y.rows, `<div class="g-knob-ov"><dt>${icon('audioLines')}${esc(y.overlay)}</dt><dd aria-hidden="true">${pills()}</dd></div>`)}</div>`, after: strip(y.strip) }).replace('class="section"', 'class="section g-lime"'),
        band('steady', 'white', { ...p.steady, title: p.steady.title.replace('{n}', RELEASE_DATES.length) }, timeline(p.steady)),
        band('listen', 'amber', L2, talks),
      ]
    },

    'typeless-alternative'(p) {
      const c = p.compare
      const table = `<figure class="art g-compare"${artStyle('race')}><div class="pane"><table>
        <caption class="sr-only">${esc(c.title)}</caption>
        <thead><tr>${c.head.map((h, i) => (i ? `<th scope="col">${esc(h)}</th>` : '<td></td>')).join('')}</tr></thead>
        <tbody>${c.rows.map(([k, a, b, best]) => `<tr><th scope="row">${esc(k)}</th><td${best === 'a' ? ' class="is-better"' : ''}>${para(a)}</td><td${best === 'b' ? ' class="is-better"' : ''} data-who="${esc(c.head[2])}">${para(b)}</td></tr>`).join('')}</tbody>
      </table></div></figure>`
      const src = `<p class="g-fig-note">${para(c.note)} ${c.links.map(([n, h]) => `<a href="${h}" rel="noopener nofollow">${esc(n)}</a>`).join(' ')}</p>`
      const steps = `<ol class="g-steps">${p.steps.items.map(([h, b]) => `<li><h3>${esc(h)}</h3><p>${para(b)}</p></li>`).join('')}</ol>`
      const f = p.free
      return [
        intro(p, table + src),
        reviews(p.reviews),
        kit.feature({ id: 'free', title: f.title, lead: f.lead, art: `<div class="art"${artStyle('models')}>${knobs(f.rows)}</div>`, after: strip(f.strip) }).replace('class="section"', 'class="section g-amber"'),
        band('choose', 'white', p.choose, sides(p.choose)),
        band('steps', 'green', p.steps, steps),
      ]
    },

    'offline-voice-typing'(p) {
      const f = p.flow
      const picture = `<figure class="art office g-flow"${artStyle('self-host')} aria-label="${esc(f.label)}">
      <div class="pane">
        <p class="lan-name">${L('laptop', 18)}${esc(f.place)}</p>
        <ol>${f.steps.map(([ic, a, b]) => `<li>${I[ic]({ size: 26 })}<b>${esc(a)}</b><small>${esc(b)}</small></li>`).join('')}</ol>
      </div>
      <p class="lan-out" aria-hidden="true"><i>${L('x', 13)}</i><span>${L('globe', 16)}${esc(f.outside)}</span></p>
    </figure>`
      const m = p.models
      const cat = catalog()
      const score = (n, i) => `<i class="g-score" aria-hidden="true"><i style="width:${n * 10}%;background:${kit.barColor(i, 2)}"></i></i><span>${n.toFixed(1)}</span>`
      const table = `<table class="g-models">
      <thead><tr>${m.head.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead>
      <tbody>${m.rows.map(([name, fit, lang]) => {
        const c = cat[name]
        const mb = c.memory < 1000 ? `${c.memory} MB` : `${(c.memory / 1000).toFixed(1)} GB`
        return `<tr><th scope="row">${esc(name)}<small>${esc(fit)}</small></th><td data-k="${esc(m.head[1])}">${score(c.speed, 0)}</td><td data-k="${esc(m.head[2])}">${score(c.accuracy, 1)}</td><td data-k="${esc(m.head[3])}">${esc(mb)}</td><td data-k="${esc(m.head[4])}">${esc(lang)}</td></tr>`
      }).join('')}</tbody>
    </table>
    ${note(m.note)}`
      return [
        intro(p, picture),
        band('speed', 'green', p.speed, speed(p.speed)),
        band('pick', 'white', p.pick, `${sides(p.pick)}<ul class="g-one">${review(p.review, 0)}</ul>`),
        band('models-list', 'lime', m, table),
        band('choose', 'amber', p.choose, sides(p.choose)),
      ]
    },

    'voice-coding'(p) {
      // The homepage's own demo, tabs and replay included.
      const stage = hero(t).match(/<figure class="stage"[\s\S]*?<\/figure>/)[0]
      const e = p.examples
      const ledger = `<div class="g-ledger">
      <p class="g-ledger-head" aria-hidden="true"><span></span><span>${esc(e.head[0])}</span><span>${esc(e.head[1])}</span></p>
      ${e.rows.map(([k, said, typed]) => `<div class="g-ledger-row"><h3>${esc(k)}</h3><p class="said-raw"><span class="sr-only">${esc(e.head[0])}：</span>${speech(said)}</p><p class="wrote"><span class="sr-only">${esc(e.head[1])}：</span>${typed.split('\n').map(para).join('<br>')}</p></div>`).join('\n      ')}
    </div>
    ${note(e.note)}`
      const tips = knobs(p.tips.rows)
      return [
        intro(p, stage),
        band('examples', 'white', e, ledger),
        kit.feature({ id: 'tips', title: p.tips.title, lead: p.tips.lead, art: `<div class="art"${artStyle('models')}>${tips}</div>` }).replace('class="section"', 'class="section g-amber"'),
      ]
    },
  }

  const data = (p) => ({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        '@id': `${url(p)}#page`,
        url: url(p),
        name: p.title,
        description: p.description,
        inLanguage: t.lang,
        dateModified: zh.updated,
        isPartOf: { '@id': `${ORIGIN}/#website` },
        about: { '@type': 'SoftwareApplication', '@id': `${ORIGIN}/#app`, name: 'SayIt', url: ORIGIN + base, applicationCategory: 'UtilitiesApplication', operatingSystem: 'Windows 10, Windows 11, macOS 14', offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }, sameAs: [REPO] },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'SayIt', item: ORIGIN + base },
          { '@type': 'ListItem', position: 2, name: p.link, item: url(p) },
        ],
      },
      { '@type': 'FAQPage', '@id': `${url(p)}#faq`, inLanguage: t.lang, mainEntity: p.faq.map((it) => ({ '@type': 'Question', name: it.q, acceptedAnswer: { '@type': 'Answer', text: it.a } })) },
    ],
  })

  const page = (p) => `<!DOCTYPE html>
<!-- Generated by server/site/build.mjs from server/site/locales/guides-zh.mjs. Edit that, then run: node server/site/build.mjs -->
<html lang="${t.lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(p.title)}</title>
  <meta name="description" content="${esc(p.description)}">
  <link rel="canonical" href="${url(p)}">
  <meta name="robots" content="index, follow, max-image-preview:large">
  <meta name="theme-color" content="#f5f5f5">
  <meta property="og:type" content="article">
  <meta property="og:site_name" content="SayIt">
  <meta property="og:title" content="${esc(p.title)}">
  <meta property="og:description" content="${esc(p.description)}">
  <meta property="og:url" content="${url(p)}">
  <meta property="og:image" content="${ORIGIN + t.meta.ogImage}">
  <meta property="og:locale" content="${t.ogLocale}">
  <meta name="twitter:card" content="summary_large_image">
  <link rel="icon" type="image/x-icon" href="/favicon.ico">
  <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">
  <link rel="icon" type="image/png" sizes="192x192" href="/favicon-192.png">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png">
  <link rel="stylesheet" href="/style.css?v=${fileHash('style.css')}">
  <link rel="stylesheet" href="/guide.css?v=${fileHash('guide.css')}">
  <script type="application/ld+json">${jsonLd(data(p))}</script>
</head>
<body class="page-guide">
<a class="skip-link" href="#main">${esc(t.skip)}</a>
${header(t).replaceAll('href="#', `href="${base}#`).replace('class="topbar"', 'class="topbar is-past"')}
<main id="main">
${render[p.slug](p).join('\n')}
${faq(p.faq)}
${more(p)}
${closer(t)}
</main>
${footer(t)}
<script src="/app.js?v=${fileHash('app.js')}" defer></script>
<script src="/guide.js?v=${fileHash('guide.js')}" defer></script>
</body>
</html>
`

  return zh.pages.map((p) => ({ rel: `zh/${p.slug}/index.html`, html: page(p) }))
}
