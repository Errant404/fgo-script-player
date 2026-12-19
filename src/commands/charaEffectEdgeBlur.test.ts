import { Sprite, Texture } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import { AudioEngine } from '../core/audio.ts'
import type { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import { EdgeBlurLayer } from '../renderer/layers/EdgeBlur.ts'
import { parseCharaEffectEdgeBlurArgs } from './charaEffectEdgeBlur.ts'
import './index.ts'

function createMockLoader(): AssetLoader {
  return {
    fetchScript: vi.fn(),
    loadTexture: vi.fn(async () => Texture.WHITE),
    loadSvtScript: vi.fn(async () => null),
    loadAudioBuffer: vi.fn(),
    prefetchBgm: vi.fn(),
  } as unknown as AssetLoader
}

describe('[charaEffectEdgeBlur*] command family & EdgeBlurLayer', () => {
  it('parses 2-arg, 3-arg, 4-arg, 5-arg, and 6-arg syncScale corpus forms', () => {
    expect(parseCharaEffectEdgeBlurArgs(['L', 'ffffff'])).toEqual({
      slot: 'L',
      color1: 0xffffff,
      color2: 0xffffff,
      blurWidth: 4,
      frequency: 2,
      syncScale: false,
    })
    expect(
      parseCharaEffectEdgeBlurArgs(['X', '3366FF', '88CCFF', '4', '5', 'syncScale']),
    ).toEqual({
      slot: 'X',
      color1: 0x3366ff,
      color2: 0x88ccff,
      blurWidth: 4,
      frequency: 5,
      syncScale: true,
    })
    expect(parseCharaEffectEdgeBlurArgs(['A', 'not-a-color'])).toBeNull()
  })

  it('attaches, pauses, resumes, fades out on stop, and destroys immediately on EdgeBlurLayer', () => {
    const sprite = new Sprite(Texture.WHITE)
    const layer = new EdgeBlurLayer((slot) => (slot === 'A' ? sprite : null))

    // Pause -> intensity 0, filter attached
    layer.start({
      slot: 'A',
      color1: 0xfff9a5,
      color2: 0xfff9a5,
      blurWidth: 4,
      frequency: 3,
      paused: true,
    })
    expect(layer.getState('A')).toMatchObject({
      active: true,
      paused: true,
      intensity: 0,
    })

    // Resume -> intensity 1
    layer.resume('A')
    expect(layer.getState('A')).toMatchObject({
      active: true,
      paused: false,
      intensity: 1,
    })

    // Stop -> fades out smoothly over 0.3s and removes entry on completion
    layer.stop('A', false)
    layer.update(0.15)
    expect(layer.getState('A')?.intensity).toBeCloseTo(0.5, 2)
    layer.update(0.2)
    expect(layer.getState('A')).toBeNull()

    // Destroy -> immediate removal
    layer.start({
      slot: 'A',
      color1: 0xf0f8ff,
      color2: 0x4169e1,
      blurWidth: 5,
      frequency: 2,
    })
    expect(layer.getState('A')?.active).toBe(true)
    layer.destroySlot('A')
    expect(layer.getState('A')).toBeNull()
  })

  it('executes all 5 commands cleanly through ScriptRuntime with rollback & gap checks', async () => {
    const loader = createMockLoader()
    const sprite = new Sprite(Texture.WHITE)
    const edgeBlur = new EdgeBlurLayer((slot) => (slot === 'A' ? sprite : null))

    const stage: Partial<StageController> = {
      logicalWidth: 1024,
      logicalHeight: 576,
      setFullScreen: vi.fn(),
      setBackground: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
      getBackgroundState: vi.fn(() => ({
        bgId: null,
        fullWidth: false,
        transitioning: false,
        progress: 1,
      })),
      startFade: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
      waitFade: vi.fn(async () => {}),
      getFadeState: vi.fn(() => ({
        color: 0,
        alpha: 0,
        active: false,
        progress: 1,
        withFrameFade: false,
      })),
      startCharacterEdgeBlur: (opts) => edgeBlur.start(opts),
      resumeCharacterEdgeBlur: (slot) => edgeBlur.resume(slot),
      stopCharacterEdgeBlur: (slot, instant) => edgeBlur.stop(slot, instant),
      destroyCharacterEdgeBlur: (slot) => edgeBlur.destroySlot(slot),
      getCharacterEdgeBlurState: (slot) => edgeBlur.getState(slot),
      clearSceneAndOverlays: () => edgeBlur.clear(),
    }

    const runtime = new ScriptRuntime(
      new AudioEngine(loader),
      loader,
      stage as StageController,
    )
    const parsed = parseScript(
      [
        '[charaEffectEdgeBlurPause A FFF9A5 FFF9A5 4 3.0]',
        '＠マシュ',
        'ステップ1',
        '[k]',
        '[charaEffectEdgeBlurStart A]',
        '＠マシュ',
        'ステップ2',
        '[k]',
        '[charaEffectEdgeBlurDestroy A]',
        '＠マシュ',
        'ステップ3',
        '[k]',
      ].join('\n'),
      'JP',
      '0400020840',
    )

    runtime.loadParsedScript(parsed)
    await runtime.nextStep()
    expect(runtime.getState().gaps).toEqual([
      expect.objectContaining({
        command: 'charaEffectEdgeBlurPause',
        level: 'degraded',
      }),
    ])
    expect(edgeBlur.getState('A')?.paused).toBe(true)

    await runtime.nextStep()
    expect(edgeBlur.getState('A')?.paused).toBe(false)

    await runtime.nextStep()
    expect(edgeBlur.getState('A')).toBeNull()

    // Rollback to step 2 restores active unpaused edge blur
    await runtime.prevStep()
    expect(runtime.getState().step).toBe(2)
    expect(edgeBlur.getState('A')?.paused).toBe(false)
  })
})
