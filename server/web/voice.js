// The closing's heading, spoken. A caret stands where the first word goes; it moves on as the sentence is
// said, the sound comes up behind it as the overlay's bars, and every bar splits into the strokes that
// stand where it stood. The caret stops after the full stop. That is what the app does: the words land
// where the caret is. From the second time on it runs through the words that are already there, so the
// heading is never gone (owner, 2026-12-22; the versions before this one are in .kiro/decisions.md).
//
// It is drawn over the real <h2>, from that element's own font and position, and the <h2> only turns
// transparent once this is running. No WebGL 2, a software renderer, or reduced motion: it never starts,
// and the heading is simply the heading. app.js loads this together with silk.js.

const N = 64 // places across the line at which loudness and time are kept
const WAIT = 1.25 // the caret alone, before the first word
const HOLD = 5.4 // the finished sentence, before it is said again

const VERT = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0, 1); }`

// Everything is a distance to an outline (px, negative inside), so shapes can split and melt cleanly.
// The first version cut the letters into slices and stretched them, and looked torn.
const FRAG = `#version 300 es
precision highp float;
uniform vec2 size;           // css px; y is measured from the middle line
uniform float dpr, now, clock, em, pitch, again, left, right, caret, lit;
uniform vec2 voice[${N}];    // at each place: how loud, and the second the voice gets there
uniform vec3 ink;
uniform sampler2D dist, mask, strokes;
out vec4 color;

vec2 heard(float x) {
  float f = clamp(x / size.x * ${N}. - .5, 0., ${N - 1}.);
  int i = int(f);
  return mix(voice[i], voice[min(i + 1, ${N - 1})], fract(f));
}
float rnd(float n) { return fract(sin(n * 127.1 + 11.7) * 43758.5453); }
float pill(vec2 p, float a, float b, float r) {
  a += r; b -= r;
  if (a > b) a = b = (a + b) * .5;
  return length(vec2(p.x, p.y - clamp(p.y, a, b))) - r;
}
float edge(float d) { return smoothstep(.6 / dpr, -.6 / dpr, d); }

void main() {
  vec2 p = vec2(gl_FragCoord.x, size.y * dpr - gl_FragCoord.y) / dpr;
  vec2 at = p / size;
  p.y -= size.y * .5;
  float d = 1e3, first = floor(p.x / pitch);
  for (float j = -1.; j < 1.5; j++) {
    float b = first + j, x = (b + .5) * pitch;
    vec2 v = heard(x);
    float q = now - v.y; // seconds since the voice was here: it drives all of this
    // Nothing ahead of the caret, and no bars beyond the ends of the sentence.
    float on = smoothstep(-.005, .05, q) * smoothstep(left - em * .12, left, x) * (1. - smoothstep(right, right + em * .25, x));
    float live = .80 + .20 * sin(clock * 9. + b * 2.4) * sin(clock * 5.3 + b * 1.1);
    float r = pitch * .30 * on;
    float h = r + v.x * em * 1.02 * (.55 + .45 * rnd(b)) * live * smoothstep(0., .20, q) * on;
    // k: 0 a bar, 1 the strokes. e goes a touch past the mark and back.
    float k = clamp((q - .33 - .12 * rnd(b + 3.)) / .50, 0., 1.);
    k = k * k * (3. - 2. * k);
    float before = again * (1. - smoothstep(0., .20, q));
    float e = max(k + .13 * sin(k * 3.1416) * k, before);
    k = max(k, before);
    if (k < .001 && on < .02) continue;
    vec4 A = texelFetch(strokes, ivec2(int(b), 0), 0), B = texelFetch(strokes, ivec2(int(b), 1), 0);
    int n = A.x > 1e5 ? 0 : A.z > 1e5 ? 1 : B.x > 1e5 ? 2 : B.z > 1e5 ? 3 : 4;
    r = mix(r, pitch * .37, k);
    vec2 u = vec2(p.x - x, p.y);
    if (n == 0) {
      // No ink here: the bar shrinks away.
      if (k < .98 && on > .02) d = min(d, pill(u, -h * (1. - k), h * (1. - k), r * (1. - k)) + k * k * 2.);
      continue;
    }
    for (int i = 0; i < n; i++) {
      vec2 s = i == 0 ? A.xy : i == 1 ? A.zw : i == 2 ? B.xy : B.zw;
      float part = 2. * h / float(n), over = r * (1. - smoothstep(0., .35, k));
      float a = -h + part * float(i) - (i > 0 ? over : 0.);
      float z = -h + part * float(i + 1) + (i < n - 1 ? over : 0.);
      d = min(d, pill(u, mix(a, s.x, e), mix(z, s.y, e), r));
    }
  }
  // The strokes swell until they meet, but the letter's own outline cuts them, so its edges stay clean.
  float q = now - heard(p.x).y;
  float done = max(smoothstep(.83, 1.47, q), again * (1. - smoothstep(-.02, .10, q)));
  float grown = max(d - done * pitch * 1.1, texture(dist, at).r);
  d = mix(d, grown, smoothstep(0., .22, done));
  float a = mix(edge(d), texture(mask, at).a, smoothstep(.90, 1., done));
  // The caret leans on the voice while it moves.
  float lean = heard(caret).x * step(0., now) * step(caret, right);
  float up = em * (.52 + .16 * lean * sin(clock * 21.));
  a = max(a, lit * edge(pill(vec2(p.x - caret, p.y), -up, up, max(1.5, em * .026))));
  color = vec4(ink * a, a);
}`

/* ── reading the heading ─────────────────────────────────────────────────── */

const noise = (n) => { const x = Math.sin(n * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x) }
const clamp = (v, a, b) => Math.min(b, Math.max(a, v))

// Every visible character with the box the browser gave it, so nothing here lays out text itself.
function glyphs(h2, origin) {
  const out = []
  const walk = document.createTreeWalker(h2, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    let i = 0
    for (const ch of node.data) {
      range.setStart(node, i)
      range.setEnd(node, (i += ch.length))
      const r = range.getBoundingClientRect()
      if (r.width) out.push({ ch, x: r.left - origin.left, w: r.width })
    }
  }
  return out
}

function baseline(h2, origin) {
  const mark = document.createElement('span')
  mark.style.cssText = 'display:inline-block;width:0;height:0'
  h2.append(mark)
  const y = mark.getBoundingClientRect().bottom - origin.top
  mark.remove()
  return y
}

// When each character is said and how loud. A Chinese character is a syllable; Latin letters go by faster,
// loud on the vowels. A comma is a breath.
function pace(list) {
  let t = 0
  return list.map(({ ch }, i) => {
    const at = t
    if (/[，、,;；]/.test(ch)) { t += 0.52; return [at, 0.1] }
    if (/[。.!?！？]/.test(ch)) { t += 0.28; return [at, 0.1] }
    if (/\s/.test(ch)) { t += 0.1; return [at, 0.12] }
    if (/[a-z]/i.test(ch)) { t += 0.115; return [at, /[aeiouy]/i.test(ch) ? 0.8 + 0.2 * noise(i) : 0.42 + 0.3 * noise(i)] }
    t += 0.29
    return [at, 0.64 + 0.36 * noise(i + 2)]
  })
}

// Distance to the nearest edge of the letters, px (Felzenszwalb and Huttenlocher), from their coverage.
function distances(alpha, w, h) {
  const pass = (f) => {
    const longest = Math.max(w, h)
    const v = new Int32Array(longest)
    const z = new Float64Array(longest + 1)
    const g = new Float64Array(longest)
    const line = (n, start, step) => {
      for (let i = 0; i < n; i++) g[i] = f[start + i * step]
      let k = 0
      v[0] = 0; z[0] = -1e20; z[1] = 1e20
      for (let i = 1; i < n; i++) {
        let s
        do { const r = v[k]; s = (g[i] - g[r] + i * i - r * r) / (i - r) / 2 } while (s <= z[k] && --k > -1)
        k++
        v[k] = i; z[k] = s; z[k + 1] = 1e20
      }
      for (let i = 0, j = 0; i < n; i++) { while (z[j + 1] < i) j++; f[start + i * step] = g[v[j]] + (i - v[j]) ** 2 }
    }
    for (let x = 0; x < w; x++) line(h, x, w)
    for (let y = 0; y < h; y++) line(w, y * w, 1)
  }
  const out = new Float32Array(w * h)
  const inside = new Float32Array(w * h)
  for (let i = 0; i < w * h; i++) {
    const a = alpha[i * 4 + 3] / 255
    out[i] = a >= 1 ? 0 : a <= 0 ? 1e10 : Math.max(0, 0.5 - a) ** 2
    inside[i] = a <= 0 ? 0 : a >= 1 ? 1e10 : Math.max(0, a - 0.5) ** 2
  }
  pass(out)
  pass(inside)
  for (let i = 0; i < w * h; i++) out[i] = Math.sqrt(out[i]) - Math.sqrt(inside[i])
  return out
}

/* ── running it ──────────────────────────────────────────────────────────── */

// Keeps `heard` up to date for silk(): where the voice is, 0 to 1 across the box, and how loud. heard.on is
// app.js's: a sentence once begun is finished, but a new one waits for its turn. link() is silk.js's.
export async function voice(box, link, heard) {
  const h2 = box.querySelector('h2')
  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl2', { antialias: false, depth: false, failIfMajorPerformanceCaveat: true })
  if (!h2 || !gl) return
  if (!(await link(gl, VERT, FRAG))) return
  const program = gl.getParameter(gl.CURRENT_PROGRAM)
  const spots = {}
  const spot = (name) => (spots[name] ??= gl.getUniformLocation(program, name))
  const set = (name, value) => gl.uniform1f(spot(name), value)
  ;['dist', 'mask', 'strokes'].forEach((name, unit) => {
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
    const filter = name === 'strokes' ? gl.NEAREST : gl.LINEAR
    for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, key, filter)
    for (const key of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, key, gl.CLAMP_TO_EDGE)
    gl.uniform1i(spot(name), unit)
  })
  const upload = (unit, format, w, h, layout, type, data) => {
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.texImage2D(gl.TEXTURE_2D, 0, format, w, h, 0, layout, type, data)
  }
  canvas.className = 'voice'
  canvas.setAttribute('aria-hidden', 'true')
  box.append(canvas)

  const line = new Float32Array(N * 2) // loudness, time
  let m = null // what was measured
  let shape = ''
  let ink

  const fit = () => {
    const origin = box.getBoundingClientRect()
    const style = getComputedStyle(h2)
    const em = parseFloat(style.fontSize)
    const w = Math.round(origin.width)
    const base = baseline(h2, origin)
    const key = [w, em, Math.round(base), devicePixelRatio].join()
    if (key === shape) return
    shape = key
    const list = glyphs(h2, origin)
    if (!list.length) return
    const dpr = Math.min(2, devicePixelRatio || 1)
    const h = Math.round(em * 2.6)
    const top = base - em * 0.37 - h / 2 // the line runs through the middle of the letters
    canvas.style.top = `${top}px`
    canvas.style.height = `${h}px`

    const print = (scale) => {
      const c = document.createElement('canvas')
      c.width = Math.round(w * scale)
      c.height = Math.round(h * scale)
      const x = c.getContext('2d', { willReadFrequently: true })
      x.scale(scale, scale)
      x.font = `${style.fontWeight} ${em}px ${style.fontFamily}`
      list.forEach((g) => x.fillText(g.ch, g.x, base - top))
      return { c, x, data: x.getImageData(0, 0, c.width, c.height).data }
    }
    const fine = print(dpr)
    // Distances are smooth, so big letters get by with half the pixels. At full size this held up scrolling
    // for 0.4s.
    const rough = em > 80 ? 0.5 : 1
    const plain = print(rough)
    canvas.width = fine.c.width
    canvas.height = fine.c.height
    gl.viewport(0, 0, canvas.width, canvas.height)
    const far = distances(plain.data, plain.c.width, plain.c.height)
    for (let i = 0; i < far.length; i++) far[i] /= rough
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    upload(0, gl.R16F, plain.c.width, plain.c.height, gl.RED, gl.FLOAT, far)
    gl.activeTexture(gl.TEXTURE1)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, fine.c)

    // Up to four stretches of ink in the middle of each bar's place, px from the middle line.
    const pitch = em * (w < 640 ? 0.096 : 0.066)
    const count = Math.ceil(w / pitch) + 1
    const strokes = new Float32Array(count * 8).fill(1e6)
    for (let b = 0; b < count; b++) {
      const x = Math.round((b + 0.5) * pitch * dpr)
      const ends = []
      for (let y = 0, on = false; y < fine.c.height && x < fine.c.width; y++) {
        const inked = fine.data[(y * fine.c.width + x) * 4 + 3] > 127
        if (inked !== on) { ends.push(y / dpr - h / 2); on = inked }
      }
      for (let k = 0; k < Math.min(4, ends.length >> 1); k++) {
        const i = ((k >> 1) * count + b) * 4 + (k & 1) * 2
        strokes[i] = ends[k * 2]
        strokes[i + 1] = ends[k * 2 + 1]
      }
    }
    upload(2, gl.RGBA32F, count, 2, gl.RGBA, gl.FLOAT, strokes)

    const said = pace(list)
    const mids = list.map((g) => g.x + g.w / 2)
    const speed = em * 5 // px a second outside the sentence
    const last = mids.length - 1
    for (let i = 0; i < N; i++) {
      const x = (i + 0.5) / N * w
      let loud = 0
      mids.forEach((mid, k) => { loud = Math.max(loud, said[k][1] * Math.exp(-(((x - mid) / Math.max(list[k].w * 0.45, em * 0.2)) ** 2))) })
      const k = mids.findIndex((mid) => x <= mid)
      line[i * 2] = loud
      line[i * 2 + 1] = k === 0
        ? (x - mids[0]) / speed
        : k < 0
          ? said[last][0] + (x - mids[last]) / speed
          : said[k - 1][0] + (said[k][0] - said[k - 1][0]) * (x - mids[k - 1]) / (mids[k] - mids[k - 1])
    }
    const inkEnds = (g) => { const t = fine.x.measureText(g.ch); return [g.x - t.actualBoundingBoxLeft, g.x + t.actualBoundingBoxRight] }
    const left = inkEnds(list[0])[0]
    const right = inkEnds(list[last])[1]
    m = { w, left, right, home: left - em * 0.1, stop: right + em * 0.14, end: said[last][0] }

    // The heading's own colour, read before is-voiced makes it transparent.
    ink ??= style.color.match(/[\d.]+/g).slice(0, 3).map((v) => v / 255)
    gl.uniform3fv(spot('ink'), ink)
    gl.uniform2f(spot('size'), w, h)
    gl.uniform2fv(spot('voice'), line)
    for (const [name, value] of Object.entries({ dpr, em, pitch, left, right })) set(name, value)
  }

  let now = -WAIT
  let clock = 0
  let blink = 0 // since the caret last moved
  let caret = 0
  let again = 0
  let whole = false // the whole heading has been on screen: before that somebody would miss the beginning
  let waiting = true
  const begin = () => { now = -WAIT; blink = 0; caret = m.home }

  // Where the voice has got to: the place whose time is now.
  const reached = () => {
    if (now < line[1]) return 0
    for (let i = 1; i < N; i++) {
      const t0 = line[i * 2 - 1]
      const t1 = line[i * 2 + 1]
      if (now < t1) return (i - 0.5 + (now - t0) / (t1 - t0)) / N * m.w
    }
    return m.w
  }

  const draw = () => {
    set('now', now)
    set('clock', clock)
    set('again', again)
    set('caret', caret)
    set('lit', blink > 0.45 && (blink - 0.45) % 1.06 < 0.5 ? 0 : 1)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  let raf = 0
  let last = 0
  const frame = (stamp) => {
    raf = requestAnimationFrame(frame)
    const dt = Math.min(0.05, (stamp - last) / 1000)
    last = stamp
    clock += dt
    blink += dt
    if (waiting && whole && heard.on) { waiting = false; blink = 0 }
    if (!waiting) now += dt
    if (now > m.end + HOLD) { again = 1; begin(); waiting = true }
    if (waiting && !heard.on && again) blink = 0 // the caret stands still too
    const x = reached()
    if (now > -0.6) {
      const goal = clamp(x, m.home, m.stop)
      if (goal > caret + 0.3) blink = 0
      caret = Math.max(caret, goal)
    }
    const speaking = x > m.left && x < m.right
    const loud = speaking ? line[Math.min(N - 1, Math.floor(x / m.w * N)) * 2] : 0
    heard.x = x / m.w
    heard.level += (loud - heard.level) * (1 - Math.exp(-dt * (loud > heard.level ? 12 : 3.5)))
    draw()
  }

  fit()
  if (!m) { canvas.remove(); return }
  // Somebody who jumped straight here is already reading the heading: do not take it away from them.
  const r = h2.getBoundingClientRect()
  if (r.bottom > 0 && r.top < innerHeight) again = 1
  begin()
  draw()
  box.classList.add('is-voiced')

  let settle = 0
  new ResizeObserver(() => { clearTimeout(settle); settle = setTimeout(() => { fit(); caret = clamp(reached(), m.home, m.stop) }, 120) }).observe(box)
  const inView = new IntersectionObserver((entries) => {
    cancelAnimationFrame(raf)
    if (!entries[entries.length - 1].isIntersecting) return
    last = performance.now()
    raf = requestAnimationFrame(frame)
  })
  inView.observe(canvas)
  const arrival = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return
    arrival.disconnect()
    whole = true
  }, { threshold: 0.95 })
  arrival.observe(h2)
  canvas.addEventListener('webglcontextlost', () => {
    cancelAnimationFrame(raf)
    inView.disconnect()
    box.classList.remove('is-voiced')
    heard.level = 0
    canvas.remove()
  })
}
