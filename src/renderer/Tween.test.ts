import { describe, expect, it } from 'vitest'
import { evaluateEasing, lerp, resolvedWaitHandle, Tween } from './Tween.ts'

describe('renderer tween utility', () => {
  it('lerps linearly and evaluates easing endpoints cleanly', () => {
    expect(lerp(10, 20, 0)).toBe(10)
    expect(lerp(10, 20, 0.5)).toBe(15)
    expect(lerp(10, 20, 1)).toBe(20)

    const easings = [
      undefined,
      'linear',
      'easeInSine',
      'easeOutSine',
      'easeInOutSine',
      'easeInQuad',
      'easeOutQuad',
      'easeInOutQuad',
      'easeInCubic',
      'easeOutCubic',
      'easeInOutCubic',
      'easeInQuart',
      'easeOutQuart',
      'easeInOutQuart',
    ]
    for (const easing of easings) {
      expect(evaluateEasing(easing, 0)).toBe(0)
      expect(evaluateEasing(easing, 1)).toBe(1)
    }
    expect(evaluateEasing('easeInQuad', 0.5)).toBeCloseTo(0.25, 5)
    expect(evaluateEasing('easeOutQuad', 0.5)).toBeCloseTo(0.75, 5)
  })

  it('steps progress, completes once, and resolves its WaitHandle', async () => {
    let latest = 0
    let completed = 0
    const tween = new Tween({
      durationSec: 1,
      onUpdate: (p) => {
        latest = p
      },
      onComplete: () => {
        completed += 1
      },
    })

    expect(tween.isActive).toBe(true)
    expect(tween.progress).toBe(0)
    expect(tween.step(0.4)).toBe(false)
    expect(latest).toBeCloseTo(0.4, 5)
    expect(tween.progress).toBeCloseTo(0.4, 5)

    expect(tween.step(0.7)).toBe(true)
    expect(latest).toBe(1)
    expect(completed).toBe(1)
    expect(tween.isActive).toBe(false)
    await tween.toWaitHandle().promise

    // Idempotent second finish
    tween.finish()
    expect(completed).toBe(1)
  })

  it('cancels without invoking onComplete and settles WaitHandle', async () => {
    let completed = 0
    const tween = new Tween({
      durationSec: 2,
      onUpdate: () => {},
      onComplete: () => {
        completed += 1
      },
    })

    tween.cancel()
    expect(tween.isActive).toBe(false)
    expect(completed).toBe(0)
    await tween.promise

    const handle = resolvedWaitHandle()
    handle.settleNow()
    await handle.promise
  })
})
