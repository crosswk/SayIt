// The closing's silk, moving. The same surface as img/art/closer.webp (site/make-art.py silk()), drawn on
// the GPU with one thing added: time. It starts as that picture, so taking over from it cannot be seen,
// and from there the folds rise a few pixels a second and change shape as they go. The colours stay where
// they are, green left to orange right, so the black text on top reads the same all the way through.
// Where the heading is being spoken (web/voice.js) it lights up and flows faster.
// app.js loads this only when the closing is near. No WebGL 2, a software renderer, or reduced motion:
// it never draws, and the picture underneath is what you see.

const VERT = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0, 1); }`

const FRAG = `#version 300 es
precision highp float;
uniform vec2 size;
uniform float time;
uniform vec2 voice; // where across, how loud
out vec4 color;

// python server/site/make-art.py --constants closer
const float ASPECT = 2.4000, ANGLE = -0.27925, FOLDS = 1.15, SHIFT = -0.07, SPREAD = 0.84, DEPTH = 0.5, GLOSS = 0.08;
const vec3 W[9] = vec3[9](
  vec3(0.6514, 0.0138, 4.7790),
  vec3(1.5539, -0.1479, 0.2874),
  vec3(2.2593, -0.1493, 3.7196),
  vec3(0.5655, 0.1541, 2.3666),
  vec3(1.4255, 0.0810, 5.7180),
  vec3(2.1338, 0.0224, 5.8034),
  vec3(0.6619, -0.1702, 2.1516),
  vec3(1.3810, 0.0938, 2.5582),
  vec3(2.4356, 0.0153, 2.0428));
const vec3 P = vec3(4.8776, 5.9557, 3.1734);
const vec4 SHADE[7] = vec4[7](
  vec4(0.4786, -0.0734, -0.0328, 0.0000),
  vec4(0.5881, -0.1123, 0.0185, 0.2000),
  vec4(0.7146, -0.1435, 0.1123, 0.4000),
  vec4(0.8007, -0.0810, 0.1497, 0.4800),
  vec4(0.8139, 0.0455, 0.1521, 0.5600),
  vec4(0.6891, 0.1467, 0.1139, 0.7500),
  vec4(0.5938, 0.1798, 0.0502, 1.0000));
const vec4 BODY[6] = vec4[6](
  vec4(0.6368, -0.1233, 0.0266, 0.0000),
  vec4(0.7582, -0.1540, 0.0802, 0.2000),
  vec4(0.8620, -0.1066, 0.1463, 0.4000),
  vec4(0.8914, -0.0089, 0.1584, 0.5600),
  vec4(0.7796, 0.0790, 0.1355, 0.7500),
  vec4(0.7057, 0.1577, 0.1017, 1.0000));
const vec4 LIT[6] = vec4[6](
  vec4(0.8606, -0.1047, 0.0065, 0.0000),
  vec4(0.9039, -0.0987, 0.0609, 0.2000),
  vec4(0.9654, -0.0512, 0.1041, 0.4000),
  vec4(0.9566, -0.0168, 0.0933, 0.5600),
  vec4(0.8993, 0.0190, 0.0873, 0.7500),
  vec4(0.8447, 0.0675, 0.0575, 1.0000));

const float TAU = 6.2831853;
// How fast each wave goes, radians a second. Unequal and both ways, so the shape never comes back.
const float SPEED[9] = float[9](.055, -.07, .09, -.05, .065, -.08, .06, -.075, .085);
const float RISE = .14;

float warp(int n, float p, float q, float amp) {
  float s = 0.;
  for (int k = 0; k < 3; k++) {
    vec3 w = W[n + k];
    s += amp / (float(k) + 1.4) * sin(TAU * (w.x * p * .55 + w.y * q) + w.z + SPEED[n + k] * time);
  }
  return s;
}

// The folded surface: its two warped coordinates and its height.
vec3 surface(vec2 p) {
  float c = cos(ANGLE), s = sin(ANGLE);
  float u = p.x * c + p.y * s, v = -p.x * s + p.y * c;
  float vv = v + warp(0, u, v, .20);
  float uu = u + warp(3, vv, u, .12);
  vv += warp(6, uu, vv, .07);
  float phase = TAU * FOLDS * vv + P.x + 1.1 * sin(TAU * .45 * uu + P.y) + RISE * time;
  float h = pow(.5 + .5 * sin(phase), 1.6) + .3 * (.5 + .5 * sin(phase * .5 + 1.3 * uu + P.z));
  return vec3(uu, vv, h);
}

#define RAMP(name, count) vec3 name(vec4 stops[count], float t) { \\
  vec3 c = stops[0].rgb; \\
  for (int i = 1; i < count; i++) c = mix(c, stops[i].rgb, clamp((t - stops[i - 1].a) / (stops[i].a - stops[i - 1].a), 0., 1.)); \\
  return c; }
RAMP(ramp6, 6)
RAMP(ramp7, 7)

vec3 srgb(vec3 lab) {
  vec3 m = mat3(1, 1, 1, .3963377774, -.1055613458, -.0894841775, .2158037573, -.0638541728, -1.291485548) * lab;
  return max(mat3(4.0767416621, -1.2684380046, -.0041960863, -3.3077115913, 2.6097574011, -.7034186147, .2309699292, -.3413193965, 1.7076147010) * (m * m * m), 0.);
}

void main() {
  // The picture's place in the box, as background-size: cover puts it.
  vec2 at = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y) - size * .5;
  vec2 p = at / max(size.x / ASPECT, size.y) + vec2(ASPECT, 1) * .5;

  const float E = .002;
  vec3 s = surface(p);
  vec2 slope = vec2(surface(p + vec2(E, 0)).z - surface(p - vec2(E, 0)).z, surface(p + vec2(0, E)).z - surface(p - vec2(0, E)).z) / (2. * E);
  vec3 n = normalize(vec3(-slope * .16 * DEPTH, 1));
  vec3 sun = normalize(vec3(-.45, -.75, .62));
  float shine = pow(max(dot(n, normalize(sun + vec3(0, 0, 1))), 0.), 42.);
  float t = clamp(.5 + SHIFT + SPREAD * (.42 * (s.x - ASPECT * .5 * cos(ANGLE)) / ASPECT + .30 * (s.y - .4) + .08 * (s.z - .6)), 0., 1.);
  float k = (max(dot(n, sun), 0.) - sun.z) / .42;
  float shade = smoothstep(0., 1., -k), lit = smoothstep(0., 1., k);
  float near = voice.y * exp(-pow((gl_FragCoord.x / size.x - voice.x) / .13, 2.)) * exp(-pow((gl_FragCoord.y / size.y - .62) / .42, 2.));
  lit = max(lit, near * .78);
  shade *= 1. - near * .8;
  vec3 lab = ramp6(BODY, t) * (1. - shade) * (1. - lit) + ramp7(SHADE, t) * shade * (1. - lit) + ramp6(LIT, t) * lit * (1. - shade);
  lab /= 1. - shade * lit; // the weights add up to one again, or it goes grey where both are at work
  vec3 c = min(srgb(lab) + shine * GLOSS * vec3(1, .98, .92), 1.);
  c = mix(12.92 * c, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c));
  // A trace of noise, or the slow gradients show steps.
  color = vec4(c + (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5) * .012, 1);
}`

// Compiles in the background and puts the program in use; false if it does not work. Asking for the result
// at once makes the page stand still until the driver is done: 0.3s for the two of them, in mid-scroll.
export async function link(gl, vert, frag) {
  const program = gl.createProgram()
  for (const [type, source] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]]) {
    const shader = gl.createShader(type)
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  const parallel = gl.getExtension('KHR_parallel_shader_compile')
  do await new Promise((done) => setTimeout(done, 30))
  while (parallel && !gl.isContextLost() && !gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR))
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn('closing:', gl.getProgramInfoLog(program))
    return false
  }
  gl.useProgram(program)
  return true
}

export async function silk(box, heard) {
  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true })
  if (!gl) return
  if (!(await link(gl, VERT, FRAG))) return
  const program = gl.getParameter(gl.CURRENT_PROGRAM)
  const size = gl.getUniformLocation(program, 'size')
  const time = gl.getUniformLocation(program, 'time')
  const voice = gl.getUniformLocation(program, 'voice')

  let t = 0
  let x = 0
  const draw = () => {
    x = heard.x < x - 0.3 ? heard.x : x + (heard.x - x) * 0.25
    gl.uniform1f(time, t)
    gl.uniform2f(voice, x, heard.level)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
  // There is nothing sharp in it, so a small canvas stretched over the box looks the same and costs little.
  const fit = () => {
    const scale = Math.min(1, 960 / box.clientWidth)
    const w = Math.max(1, Math.round(box.clientWidth * scale))
    const h = Math.max(1, Math.round(box.clientHeight * scale))
    if (w === canvas.width && h === canvas.height) return
    canvas.width = w
    canvas.height = h
    gl.viewport(0, 0, w, h)
    gl.uniform2f(size, w, h)
    draw()
  }

  canvas.className = 'silk'
  canvas.setAttribute('aria-hidden', 'true')
  box.prepend(canvas)
  new ResizeObserver(fit).observe(box)
  fit()

  // 30 frames a second is plenty at this speed. It sets off slowly instead of starting with a jerk.
  let raf = 0
  let last = 0
  let pace = 0
  const frame = (now) => {
    raf = requestAnimationFrame(frame)
    const dt = (now - last) / 1000
    if (dt < 0.03) return
    last = now
    if (!heard.on) return // somebody else's turn (app.js turns)
    pace = Math.min(1, pace + dt / 2.5)
    t += Math.min(dt, 0.1) * pace * (1.2 + 3 * heard.level)
    draw()
  }
  new IntersectionObserver((entries) => {
    cancelAnimationFrame(raf)
    if (!entries[entries.length - 1].isIntersecting) return
    last = performance.now()
    raf = requestAnimationFrame(frame)
  }).observe(box)
  canvas.addEventListener('webglcontextlost', () => { cancelAnimationFrame(raf); canvas.remove() })
}
