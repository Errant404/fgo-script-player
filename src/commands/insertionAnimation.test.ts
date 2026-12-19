import type { Texture } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import {
  InsertionAnimationLayer,
  resolveInsertionAnimationKind,
} from '../renderer/layers/InsertionAnimation.ts'
import './enableFullScreen.ts'
import './insertionAnimation.ts'
import './k.ts'
import './wait.ts'

describe('cmd/insertionAnimation', () => {
  it('applies fullscreen FSSideL / FSSideR offsets and awaits start/end handles', async () => {
    const loader = new AssetLoader()
    const fakeTexture = { width: 1024, height: 1024 } as unknown as Texture
    const loadTextureSpy = vi
      .spyOn(loader, 'loadTexture')
      .mockResolvedValue(fakeTexture)

    const setInsertionAnimation = vi.fn()
    const startInsertionAnimation = vi.fn(() => ({
      promise: Promise.resolve(),
      settleNow: () => {},
    }))
    const endInsertionAnimation = vi.fn(() => ({
      promise: Promise.resolve(),
      settleNow: () => {},
    }))

    const stage = {
      logicalWidth: 1344,
      logicalHeight: 576,
      setFullScreen: vi.fn(),
      clearSceneAndOverlays: vi.fn(),
      setInsertionAnimation,
      startInsertionAnimation,
      endInsertionAnimation,
      getBackgroundState: () => ({
        bgId: null,
        fullWidth: false,
        transitioning: false,
        progress: 1,
      }),
      getFadeState: () => ({
        color: 0,
        alpha: 0,
        active: false,
        progress: 1,
        withFrameFade: false,
      }),
    } as unknown as StageController

    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)
    const script = parseScript(
      [
        '[enableFullScreen]',
        '[insertionAnimationSetFSSideR ac_fude_triangle_slide_R 0,70]',
        '[insertionAnimationSetFSSideL ac_fude_triangle_slide_L 0,70]',
        '[insertionAnimationStart ac_fude_triangle_slide_R cut530_ior_06]',
        '[wait insertionAnimationStart ac_fude_triangle_slide_R]',
        '＠宮本伊織',
        '参る！',
        '[k]',
        '[insertionAnimationEnd ac_fude_triangle_slide_R]',
        '[wait insertionAnimationEnd ac_fude_triangle_slide_R]',
        '＠',
        'done',
        '[k]',
      ].join('\n'),
      'JP',
      '0400074810',
    )

    runtime.loadParsedScript(script)
    const s1 = await runtime.nextStep({ instant: true })
    expect(s1.gaps).toEqual([
      expect.objectContaining({ command: 'insertionAnimationStart', level: 'degraded' }),
    ])
    expect(setInsertionAnimation).toHaveBeenCalledWith(
      'ac_fude_triangle_slide_R',
      160,
      70,
    )
    expect(setInsertionAnimation).toHaveBeenCalledWith(
      'ac_fude_triangle_slide_L',
      -160,
      70,
    )
    expect(loadTextureSpy).toHaveBeenCalledWith(
      'https://static.atlasacademy.io/JP/Image/cut530_ior_06/cut530_ior_06.png',
      expect.any(AbortSignal),
    )
    expect(startInsertionAnimation).toHaveBeenCalledTimes(1)

    const s2 = await runtime.nextStep({ instant: true })
    expect(s2.gaps).toHaveLength(1)
    expect(endInsertionAnimation).toHaveBeenCalledWith({
      name: 'ac_fude_triangle_slide_R',
      instant: true,
    })
  })

  it('animates start -> active -> end lifecycle cleanly in InsertionAnimationLayer', async () => {
    const layer = new InsertionAnimationLayer(1344, 576)
    const fakeTexture = {
      width: 2048,
      height: 2048,
      destroy: vi.fn(),
    } as unknown as Texture

    layer.setInsertionAnimation('ac_fude_h_open_close_LtoR', 0, 50)
    const startHandle = layer.startInsertionAnimation({
      name: 'ac_fude_h_open_close_LtoR',
      imageName: 'cut536_ugz2_03',
      texture: fakeTexture,
      instant: false,
    })

    expect(layer.getState()[0]?.phase).toBe('starting')
    const holder = layer.container.children[0]
    const sprite = holder?.children[0] as { anchor?: { y: number }; scale?: { x: number } } | undefined
    expect(sprite?.anchor?.y).toBeCloseTo(288 / 1344, 5)
    expect(sprite?.scale?.x).toBeCloseTo(1344 / 2048, 5)
    layer.update(0.2)
    expect(layer.getState()[0]?.progress).toBeGreaterThan(0)
    layer.update(0.3)
    await startHandle.promise
    expect(layer.getState()[0]?.phase).toBe('active')
    expect(layer.getState()[0]?.progress).toBe(1)

    const endHandle = layer.endInsertionAnimation({
      name: 'ac_fude_h_open_close_LtoR',
      instant: false,
    })
    expect(layer.getState()[0]?.phase).toBe('ending')
    layer.update(0.5)
    await endHandle.promise
    expect(layer.getState()[0]?.phase).toBe('idle')
    expect(layer.getState()[0]?.progress).toBe(0)

    layer.destroy()
  })

  it('maps all 7 asset_storage.json InsertionAnimations names accurately', () => {
    expect(resolveInsertionAnimationKind('ac_fude_triangle_slide_L')).toBe('slideL')
    expect(resolveInsertionAnimationKind('ac_fude_triangle_slide_R')).toBe('slideR')
    expect(resolveInsertionAnimationKind('ac_fude_h_open_close_LtoR')).toBe('wipeLtoR')
    expect(resolveInsertionAnimationKind('ac_fude_h_open_close_RtoL')).toBe('wipeRtoL')
    expect(resolveInsertionAnimationKind('ac_fude_v_open_close_UtoD')).toBe('wipeUtoD')
    expect(resolveInsertionAnimationKind('ac_fude_v_open_close_DtoU')).toBe('wipeDtoU')
    expect(resolveInsertionAnimationKind('ac_h_open_close')).toBe('wipeHOpenClose')
  })

  it('constrains vertical wipe masks to logical stage height on square POT textures', () => {
    const layer = new InsertionAnimationLayer(1344, 576)
    const fakeTexture = {
      width: 2048,
      height: 2048,
      destroy: vi.fn(),
    } as unknown as Texture

    layer.setInsertionAnimation('ac_fude_v_open_close_DtoU', 0, 0)
    layer.startInsertionAnimation({
      name: 'ac_fude_v_open_close_DtoU',
      imageName: 'cut536_ugz2_03',
      texture: fakeTexture,
      instant: false,
    })

    const holder = layer.container.children[0]
    const mask = holder?.children[1] as unknown as
      | { rect: (...args: number[]) => unknown }
      | undefined
    expect(mask).toBeDefined()
    const rectSpy = vi.spyOn(mask!, 'rect')

    layer.update(0.175)
    expect(rectSpy).toHaveBeenCalled()
    const [, y, , rectH] = rectSpy.mock.calls[rectSpy.mock.calls.length - 1]
    // Top of visible 576px band is -288, bottom is +288 (never +1056 POT padding).
    expect(y + rectH).toBeCloseTo(288, 3)
    expect(rectH).toBeLessThanOrEqual(576)

    layer.destroy()
  })
})
