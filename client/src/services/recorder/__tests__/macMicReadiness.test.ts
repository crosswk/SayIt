import { describe, expect, it } from 'vitest'
import { MacMicReadiness } from '../MacMicReadiness'

function quiet(n: number) {
  return Int16Array.from({ length: n }, (_, i) => i % 2 ? -1 : 1)
}

describe('Mac microphone readiness', () => {
  it.each([128, 384, 1024, 231])('works across packet boundaries (%i samples)', (size) => {
    const mic = new MacMicReadiness()
    const samples = new Int16Array(16000 + 1280)
    samples.set(quiet(1280), 16000)
    let offset = 0
    while (offset < samples.length) {
      const end = Math.min(offset + size, samples.length)
      mic.push(samples.subarray(offset, end), end / 16)
      expect(mic.ready(end / 16)).toBe(end === samples.length)
      offset = end
    }
  })

  it('does not signal on empty frames, a DC offset or a short click', () => {
    const mic = new MacMicReadiness()
    mic.push(new Int16Array(), 0)
    mic.push(new Int16Array(16000).fill(5), 1000)
    const click = new Int16Array(1280)
    click[120] = 31000
    mic.push(click, 1080)
    expect(mic.ready(1080)).toBe(false)
    mic.push(quiet(1024), 1144)
    expect(mic.ready(1144)).toBe(false)
    mic.push(new Int16Array(3840), 1384)
    expect(mic.ready(1384)).toBe(false)
  })

  it('rejects stale readiness and rebuilds it after a stall', () => {
    const mic = new MacMicReadiness()
    mic.push(quiet(1280), 80)
    expect(mic.ready(80)).toBe(true)
    expect(mic.ready(580)).toBe(false)
    mic.push(quiet(1024), 644)
    expect(mic.ready(644)).toBe(false)
    mic.push(quiet(256), 660)
    expect(mic.ready(660)).toBe(true)
    expect(mic.maxGapMs).toBe(564)
  })
})
