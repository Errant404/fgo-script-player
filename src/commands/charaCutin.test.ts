import { Sprite, Texture } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { STAGE_HEIGHT, STAGE_WIDTH_STANDARD } from '../core/constants.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import { CutinLayer } from '../renderer/layers/Cutin.ts'
import { parseCharaCutinArgs, parseCharaCutoutArgs } from './charaCutin.ts'

describe('[charaCutin], [charaCutout], and [charaCutStop]', () => {
  it('parses valid 4-arg cutin and 2-arg cutout arguments and rejects malformed inputs', () => {
    expect(parseCharaCutinArgs(['G', 'leftToRight', '1.0', '0.0'])).toEqual({
      slot: 'G',
      pattern: 'leftToRight',
      durationSec: 1.0,
      range: 0,
    })
    expect(parseCharaCutinArgs(['F', 'circleIn', '0.4', '1.0'])).toEqual({
      slot: 'F',
      pattern: 'circleIn',
      durationSec: 0.4,
      range: 1.0,
    })
    expect(parseCharaCutinArgs(['G'])).toBeNull()
    expect(parseCharaCutinArgs(['G', 'leftToRight', '-1', '0'])).toBeNull()

    expect(parseCharaCutoutArgs(['G', '1.0'])).toEqual({
      slot: 'G',
      durationSec: 1.0,
    })
    expect(parseCharaCutoutArgs([])).toBeNull()
    expect(parseCharaCutoutArgs(['G', 'bad'])).toBeNull()
  })

  it('tweens CutinLayer progress 0->1 on cutin, 1->0 on cutout, and settles cleanly on stop/clear', async () => {
    const sprite = new Sprite(Texture.WHITE)
    sprite.visible = false
    sprite.alpha = 0

    const cutin = new CutinLayer(
      (slot) => (slot === 'G' ? sprite : null),
      (slot) => {
        if (slot === 'G') {
          sprite.alpha = 0
          sprite.visible = false
        }
      },
    )

    const inHandle = cutin.startCutin({
      slot: 'G',
      pattern: 'leftToRight',
      durationSec: 1.0,
      range: 0.5,
      instant: false,
    })
    expect(sprite.visible).toBe(true)
    expect(cutin.getState('G')).toMatchObject({
      active: true,
      mode: 'in',
      pattern: 'leftToRight',
      progress: 0,
      range: 0.5,
    })

    cutin.update(0.5)
    expect(cutin.getState('G')?.progress).toBeCloseTo(0.5, 4)

    cutin.update(0.5)
    await inHandle.promise
    expect(cutin.getState('G')).toMatchObject({
      active: false,
      mode: null,
      progress: 1,
    })

    // Cutout reverses 1 -> 0 and hides sprite on completion
    const outHandle = cutin.startCutout({
      slot: 'G',
      durationSec: 1.0,
      instant: false,
    })
    expect(cutin.getState('G')).toMatchObject({
      active: true,
      mode: 'out',
      pattern: 'leftToRight',
      progress: 1,
    })

    cutin.update(0.4)
    expect(cutin.getState('G')?.progress).toBeCloseTo(0.6, 4)

    // Stop immediately settles cutout and hides sprite
    cutin.stop('G')
    await outHandle.promise
    expect(cutin.getState('G')).toMatchObject({
      active: false,
      mode: null,
      progress: 0,
    })
    expect(sprite.visible).toBe(false)

    cutin.clear()
    expect(cutin.getState('G')).toBeNull()
  })

  it('executes [charaCutin] + [wait charaCut] + [charaCutout] + [charaCutStop] in ScriptRuntime and rolls back cleanly', async () => {
    const sprites = new Map<string, Sprite>()
    const cutin = new CutinLayer(
      (slot) => sprites.get(slot) ?? null,
      (slot) => {
        const sp = sprites.get(slot)
        if (sp) {
          sp.visible = false
          sp.alpha = 0
        }
      },
    )

    const stage: StageController = {
      logicalWidth: STAGE_WIDTH_STANDARD,
      logicalHeight: STAGE_HEIGHT,
      setFullScreen: () => {},
      setBackground: () => ({ promise: Promise.resolve(), settleNow: () => {} }),
      getBackgroundState: () => ({
        bgId: null,
        fullWidth: false,
        transitioning: false,
        progress: 1,
      }),
      startFade: () => ({ promise: Promise.resolve(), settleNow: () => {} }),
      waitFade: () => Promise.resolve(),
      getFadeState: () => ({
        color: 0,
        alpha: 0,
        active: false,
        progress: 1,
        withFrameFade: false,
      }),
      fadeInCharacter: (opts) => {
        const sp = sprites.get(opts.slot) ?? new Sprite(Texture.WHITE)
        sp.visible = true
        sp.alpha = 1
        sprites.set(opts.slot, sp)
        return { promise: Promise.resolve(), settleNow: () => {} }
      },
      startCharacterCutin: (opts) => cutin.startCutin(opts),
      startCharacterCutout: (opts) => cutin.startCutout(opts),
      stopCharacterCut: (slot) => cutin.stop(slot),
      getCharacterCutState: (slot) => cutin.getState(slot),
      clearSceneAndOverlays: () => {
        cutin.clear()
        sprites.clear()
      },
    }

    const loader = new AssetLoader()
    vi.spyOn(loader, 'loadTexture').mockResolvedValue(Texture.WHITE)
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader, stage)

    const raw = [
      '[imageSet G cut003_desert 1]',
      '[charaCutin G leftToRight 1.0 0.0]',
      '[wait charaCut G]',
      '＠フォウ',
      'バギー登場！[k]',
      '[charaCutout G 0.5]',
      '[charaCutStop G]',
      '＠マシュ',
      '退場。[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(raw, 'JP', '0100060420'))
    const step1 = runtime.nextStep()
    await new Promise((r) => setTimeout(r, 0))
    cutin.update(1.0)
    await step1

    expect(runtime.getState().step).toBe(1)
    expect(runtime.getState().characters.G?.visible).toBe(true)
    expect(cutin.getState('G')).toMatchObject({ active: false, progress: 1 })
    expect(runtime.getState().gaps).toEqual([
      expect.objectContaining({ command: 'charaCutin', level: 'degraded' }),
    ])

    await runtime.nextStep()
    expect(runtime.getState().step).toBe(2)
    expect(runtime.getState().characters.G?.visible).toBe(false)
    expect(cutin.getState('G')).toMatchObject({ active: false, progress: 0 })
    expect(runtime.getState().gaps).toEqual([
      expect.objectContaining({ command: 'charaCutin', level: 'degraded' }),
    ])

    // Rollback to step 1 restores G visible via cutin
    const rbPromise = runtime.prevStep()
    await new Promise((r) => setTimeout(r, 0))
    cutin.update(1.0)
    await rbPromise
    expect(runtime.getState().step).toBe(1)
    expect(runtime.getState().characters.G?.visible).toBe(true)
    expect(cutin.getState('G')).toMatchObject({ active: false, progress: 1 })

    audio.stopAll()
  })
})
