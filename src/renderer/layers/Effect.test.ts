import { describe, expect, it } from 'vitest'
import { EffectOverlay, OFFSTAGE_EFFECT_PARK_THRESHOLD } from './Effect.ts'

describe('EffectOverlay', () => {
  it('hides fullscreen-family slot effects when parked off-stage and reveals them when moved on-stage', () => {
    const overlay = new EffectOverlay(1344, 576)
    overlay.play({
      name: 'bit_talk_10_LowLevel',
      slot: 'J',
      x: 1200,
      y: 1200,
      instant: true,
    })

    const graphics = overlay.container.children[0]
    expect(graphics).toBeDefined()
    expect(graphics.visible).toBe(false)

    // Move carrier slot on-stage via `[charaPut J 1]` (0, 0)
    overlay.moveSlot('J', 0, 0)
    expect(graphics.visible).toBe(true)
    expect(graphics.x).toBe(1344 / 2)
    expect(graphics.y).toBe(576 / 2)

    // Move carrier slot back off-stage via `[charaPut J 1200,1200]`
    overlay.moveSlot('J', 1200, 1200)
    expect(graphics.visible).toBe(false)
    expect(Math.abs(1200)).toBeGreaterThanOrEqual(OFFSTAGE_EFFECT_PARK_THRESHOLD)
  })

  it('keeps on-stage offsets visible for fullscreen-family effects and preserves resume visibility rules', () => {
    const overlay = new EffectOverlay(1024, 576)
    overlay.play({
      name: 'bit_talk_10_LowLevel',
      slot: 'G',
      x: 256,
      y: -350,
      paused: true,
    })
    const graphics = overlay.container.children[0]
    expect(graphics.visible).toBe(false)

    overlay.resumeEffect('bit_talk_10_LowLevel', false, 'G')
    expect(graphics.visible).toBe(true)
    expect(graphics.x).toBe(512)
    expect(graphics.y).toBe(288)

    // Park far off-stage while paused, resume must remain hidden off-stage.
    overlay.pauseEffect('bit_talk_10_LowLevel', false, 'G')
    overlay.moveSlot('G', 0, -10000)
    overlay.resumeEffect('bit_talk_10_LowLevel', false, 'G')
    expect(graphics.visible).toBe(false)
  })

  it('tracks live character sprite positions with relative offsets for localized slot effects', () => {
    const overlay = new EffectOverlay(1024, 576)
    overlay.play({
      name: 'bit_talk_sparks_black',
      slot: 'S',
      x: 100,
      y: 50,
      offsetX: 20,
      offsetY: -30,
    })

    const graphics = overlay.container.children[0]
    expect(graphics.visible).toBe(true)
    expect(graphics.x).toBe(512 + 100)
    expect(graphics.y).toBe(288 - 50)

    overlay.syncSlotPositions({
      S: {
        slot: 'S',
        charaGraphId: '98115000',
        x: -200,
        y: 100,
        depth: 0,
        zIndex: 0,
        alpha: 1,
        visible: true,
        transitioning: false,
        progress: 1,
      },
    })

    expect(graphics.x).toBe(512 + (-200 + 20))
    expect(graphics.y).toBe(288 - (100 - 30))
  })
})
