import { describe, expect, it } from 'vitest'
import { countRevealed, followStep } from '../smoothCaption'

/** 按 60 帧跑到终点，返回每帧的位置。 */
function run(from: number, target: number, velocity = 0, frames = 600): { xs: number[]; velocity: number } {
  const xs = [from]
  let x = from
  let v = velocity
  while (x < target && xs.length <= frames) {
    const next = followStep(x, v, target, 1000 / 60)
    x = next.x
    v = next.velocity
    xs.push(x)
  }
  return { xs, velocity: v }
}

describe('followStep', () => {
  it('moves forward every frame and lands exactly on the target', () => {
    const { xs } = run(0, 98)
    for (let i = 1; i < xs.length; i++) expect(xs[i]).toBeGreaterThan(xs[i - 1])
    expect(xs[xs.length - 1]).toBe(98)
  })

  it('finishes a typical batch within about half a second, so captions do not lag behind', () => {
    // 一批 3 / 7 / 15 个汉字（14px 一个）
    for (const px of [42, 98, 210]) expect((run(0, px).xs.length - 1) * (1000 / 60)).toBeLessThanOrEqual(550)
  })

  it('reveals a single character quickly', () => {
    expect((run(0, 14).xs.length - 1) * (1000 / 60)).toBeLessThanOrEqual(180)
  })

  it('keeps its speed when the next batch arrives halfway', () => {
    // 换目标那一帧的步长不能掉下来：掉下来就是「停一下再起步」
    let x = 0
    let v = 0
    let before = 0
    for (let i = 0; i < 10; i++) {
      const next = followStep(x, v, 98, 1000 / 60)
      before = next.x - x
      x = next.x
      v = next.velocity
    }
    const after = followStep(x, v, 196, 1000 / 60).x - x
    expect(after).toBeGreaterThanOrEqual(before)
    expect(after).toBeLessThan(before * 2)
  })

  it('never overshoots, even after a long stall or with leftover speed', () => {
    expect(followStep(0, 0, 100, 5000)).toEqual({ x: 100, velocity: 0 })
    expect(followStep(95, 4000, 100, 16)).toEqual({ x: 100, velocity: 0 })
    expect(followStep(120, 50, 100, 16)).toEqual({ x: 100, velocity: 0 })
  })
})

describe('countRevealed', () => {
  const edgeOf = (n: number) => n * 14

  it('only shows characters that fit entirely before the leading edge', () => {
    expect(countRevealed(10, 0, edgeOf)).toBe(0)
    expect(countRevealed(10, 13, edgeOf)).toBe(0)
    expect(countRevealed(10, 14, edgeOf)).toBe(1)
    expect(countRevealed(10, 40, edgeOf)).toBe(2)
  })

  it('shows everything at the end despite fractional measurements', () => {
    expect(countRevealed(10, 139.7, edgeOf)).toBe(10)
    expect(countRevealed(0, 50, edgeOf)).toBe(0)
  })
})
