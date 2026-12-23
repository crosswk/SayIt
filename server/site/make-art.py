"""Renders the coloured grounds behind the pictures on the public site: server/web/img/art/*.webp.

Folds of silk in the overlay waveform's own colours (green -> lime -> yellow -> orange). Run it only to
change the art; the output is committed.   python server/site/make-art.py   (needs numpy and Pillow)

Why a render and not CSS gradients (owner, 2026-12-22): two or three radial gradients have no form and
no light, and every version of them read as cheap. Here the colours follow a folded surface that is lit
from the upper left. Shade is not "darker": green goes to teal, yellow to orange, orange to red. Plain
darkening turned yellow into olive and brown, which is what spoiled the earlier attempts.

web/silk.js draws the closing's silk again on the GPU, moving. Its first frame is closer.webp, so if you
change silk() or that picture, change it too: python server/site/make-art.py --constants closer
"""
import os
import sys
import numpy as np
from PIL import Image

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'web', 'img', 'art')

SHADE = [(0, '#056a72'), (.2, '#0a9273'), (.4, '#55be4b'), (.48, '#b4cc34'), (.56, '#ffb032'), (.75, '#f7683a'), (1, '#d63f58')]
BODY = [(0, '#12a37c'), (.2, '#3fcf78'), (.4, '#b4e653'), (.56, '#ffd84a'), (.75, '#ff9c3f'), (1, '#ff6a4d')]
LIT = [(0, '#7fe8cf'), (.2, '#a9f5b4'), (.4, '#effea2'), (.56, '#fff3a8'), (.75, '#ffd79a'), (1, '#ffb9a0')]

# name: width, height, seed, angle, folds, shift, spread. shift/spread pick a stretch of the spectrum:
# the hero and the closing have all of it (the closing flatter, it carries black text), each card its own part.
ART = {
    'hero': (2400, 1080, 57, -20, 1.5, -.07, .84),
    'closer': (2400, 1000, 71, -16, 1.15, -.07, .84, .5, .08),
    'race': (1240, 1300, 31, -18, 1.5, -.12, .72),
    'cleanup': (1380, 960, 8, -24, 1.35, -.30, .62),
    'rules': (1380, 960, 57, -22, 1.45, -.10, .60),
    'context': (1380, 960, 33, -20, 1.35, .04, .58),
    'models': (1380, 960, 44, -26, 1.25, .12, .60),
    'self-host': (1380, 960, 21, -30, 1.3, -.38, .62),
}


def oklab(hexa):
    c = np.array([int(hexa[i:i + 2], 16) / 255 for i in (1, 3, 5)])
    c = np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)
    m1 = np.array([[.4122214708, .5363325363, .0514459929], [.2119034982, .6806995451, .1073969566], [.0883024619, .2817188376, .6299787005]])
    m2 = np.array([[.2104542553, .793617785, -.0040720468], [1.9779984951, -2.428592205, .4505937099], [.0259040371, .7826174662, -.808675766]])
    return m2 @ np.cbrt(m1 @ c)


def linear(lab):
    m1 = np.array([[1, .3963377774, .2158037573], [1, -.1055613458, -.0638541728], [1, -.0894841775, -1.291485548]])
    m2 = np.array([[4.0767416621, -3.3077115913, .2309699292], [-1.2684380046, 2.6097574011, -.3413193965], [-.0041960863, -.7034186147, 1.7076147010]])
    return ((lab @ m1.T) ** 3) @ m2.T


def srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= .0031308, 12.92 * c, 1.055 * c ** (1 / 2.4) - .055)


def ramp(stops, t):
    xs = np.array([s[0] for s in stops])
    cs = np.array([oklab(s[1]) for s in stops])
    return np.stack([np.interp(np.clip(t, 0, 1), xs, cs[:, k]) for k in range(3)], -1)


def smooth(t):
    return t * t * (3 - 2 * t)


def silk(w, h, seed, angle, folds, shift, spread, depth=.85, gloss=.16, grain=.008):
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:h, 0:w].astype(np.float64)
    aspect = w / h
    x, y = x / w * aspect, y / h
    a = np.radians(angle)
    u, v = x * np.cos(a) + y * np.sin(a), -x * np.sin(a) + y * np.cos(a)

    def warp(p, q, amp):
        out = 0
        for k in range(3):
            f = (k + 1) * .75 + rng.uniform(-.2, .2)
            out = out + amp / (k + 1.4) * np.sin(2 * np.pi * (f * p * .55 + rng.uniform(-.25, .25) * q) + rng.uniform(0, 6.28))
        return out

    vv = v + warp(u, v, .20)
    uu = u + warp(vv, u, .12)
    vv = vv + warp(uu, vv, .07)
    phase = 2 * np.pi * folds * vv + rng.uniform(0, 6.28) + 1.1 * np.sin(2 * np.pi * .45 * uu + rng.uniform(0, 6.28))
    height = (.5 + .5 * np.sin(phase)) ** 1.6 + .3 * (.5 + .5 * np.sin(phase * .5 + 1.3 * uu + rng.uniform(0, 6.28)))
    gy, gx = np.gradient(height, 1 / h, aspect / w)
    n = np.stack([-gx * .16 * depth, -gy * .16 * depth, np.ones_like(height)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    sun = np.array([-.45, -.75, .62])
    sun /= np.linalg.norm(sun)
    half = sun + np.array([0, 0, 1])
    half /= np.linalg.norm(half)
    diffuse = np.clip(n @ sun, 0, 1)
    shine = np.clip(n @ half, 0, 1) ** 42
    t = .5 + shift + spread * (.42 * (uu - aspect * .5 * np.cos(a)) / aspect + .30 * (vv - .4) + .08 * (height - .6))
    k = (diffuse - sun[2]) / .42  # -1 in full shade, 1 fully lit
    d, b = smooth(np.clip(-k, 0, 1))[..., None], smooth(np.clip(k, 0, 1))[..., None]
    lab = ramp(BODY, t) * (1 - d) * (1 - b) + ramp(SHADE, t) * d * (1 - b) + ramp(LIT, t) * b * (1 - d)
    out = srgb(np.clip(linear(lab), 0, None) + (shine * gloss)[..., None] * np.array([1, .98, .92]))
    out += (rng.normal(0, 1, (h, w)) * grain)[..., None]
    return Image.fromarray((np.clip(out, 0, 1) * 255).astype(np.uint8))


def constants(name):
    """The numbers behind one picture, as GLSL, for web/silk.js. The draws are in the order silk() makes them."""
    w, h, seed, angle, folds, shift, spread, depth, gloss = ART[name]
    rng = np.random.default_rng(seed)
    f = lambda v: ', '.join(f'{x:.4f}' for x in v)
    waves = [((k + 1) * .75 + rng.uniform(-.2, .2), rng.uniform(-.25, .25), rng.uniform(0, 6.28)) for _ in range(3) for k in range(3)]
    print(f'const float ASPECT = {w / h:.4f}, ANGLE = {np.radians(angle):.5f}, FOLDS = {folds}, SHIFT = {shift}, SPREAD = {spread}, DEPTH = {depth}, GLOSS = {gloss};')
    print('const vec3 W[9] = vec3[9](' + ', '.join(f'vec3({f(x)})' for x in waves) + ');')
    print(f'const vec3 P = vec3({f([rng.uniform(0, 6.28) for _ in range(3)])});')
    for label, stops in (('SHADE', SHADE), ('BODY', BODY), ('LIT', LIT)):
        print(f'const vec4 {label}[{len(stops)}] = vec4[{len(stops)}](' + ', '.join(f'vec4({f([*oklab(c), x])})' for x, c in stops) + ');')


if __name__ == '__main__':
    if sys.argv[1:2] == ['--constants']:
        sys.exit(constants(sys.argv[2]))
    os.makedirs(OUT, exist_ok=True)
    for name, args in ART.items():
        path = os.path.join(OUT, name + '.webp')
        silk(*args).save(path, quality=84, method=6)
        print(name, os.path.getsize(path), 'bytes')
