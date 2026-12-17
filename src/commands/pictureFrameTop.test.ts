import { Container, Texture } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { STAGE_HEIGHT, STAGE_WIDTH_STANDARD } from '../core/constants.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController, StagePictureFrameOptions } from '../core/types.ts'
import { OverlayLayer } from '../renderer/layers/Overlay.ts'

function createMockStage(overlays: OverlayLayer): StageController {
  return {
    logicalWidth: STAGE_WIDTH_STANDARD,
    logicalHeight: STAGE_HEIGHT,
    setFullScreen: () => {},
    setBackground: () => ({ promise: Promise.resolve(), settleNow: () => {} }),
    getBackgroundState: () => ({ bgId: null, fullWidth: false, transitioning: false, progress: 1 }),
    startFade: (opts) => overlays.startFade(opts),
    waitFade: () => overlays.waitFade(),
    getFadeState: () => overlays.getFadeState(),
    setPictureFrame: (opts: StagePictureFrameOptions | null) =>
      overlays.setPictureFrame(opts),
    getPictureFrameState: () => overlays.getPictureFrameState(),
    clearSceneAndOverlays: () => overlays.clear(),
  }
}

describe('[pictureFrameTop] command', () => {
  it('mounts on fadeLayer above fadeOverlay and reparents cleanly vs [pictureFrame]', () => {
    const effectLayer = new Container()
    const fadeLayer = new Container()
    const overlays = new OverlayLayer()
    overlays.mount(effectLayer, fadeLayer, STAGE_WIDTH_STANDARD, STAGE_HEIGHT)

    overlays.setPictureFrame({
      imageName: 'cut063_cinema',
      texture: Texture.WHITE,
      top: true,
    })

    expect(overlays.getPictureFrameState()).toEqual({
      active: true,
      imageName: 'cut063_cinema',
      forceFullScreenSize: false,
      top: true,
    })
    const topChild = fadeLayer.children.find(
      (c) => c.label === 'pictureFrameOverlay',
    )
    const fadeChild = fadeLayer.children.find((c) => c.label === 'fadeOverlay')
    expect(topChild).toBeDefined()
    expect(fadeChild).toBeDefined()
    expect(fadeLayer.getChildIndex(topChild!)).toBeGreaterThan(
      fadeLayer.getChildIndex(fadeChild!),
    )

    // Switching back to normal [pictureFrame] reparents onto effectLayer below flashOverlay
    overlays.setPictureFrame({
      imageName: 'cut170_gameframe_bright',
      texture: Texture.WHITE,
      top: false,
    })
    expect(overlays.getPictureFrameState().top).toBeUndefined()
    const normalChild = effectLayer.children.find(
      (c) => c.label === 'pictureFrameOverlay',
    )
    const flashChild = effectLayer.children.find(
      (c) => c.label === 'flashOverlay',
    )
    expect(normalChild).toBeDefined()
    expect(flashChild).toBeDefined()
    expect(effectLayer.getChildIndex(normalChild!)).toBeLessThan(
      effectLayer.getChildIndex(flashChild!),
    )

    overlays.clear()
    expect(overlays.getPictureFrameState()).toEqual({
      active: false,
      imageName: null,
      forceFullScreenSize: false,
    })
  })

  it('handles 1-arg, 2-arg forceFullScreenSize, 0-arg clear, cross-clear by [pictureFrame], and rollback', async () => {
    const effectLayer = new Container()
    const fadeLayer = new Container()
    const overlays = new OverlayLayer()
    overlays.mount(effectLayer, fadeLayer, STAGE_WIDTH_STANDARD, STAGE_HEIGHT)

    const loader = new AssetLoader()
    vi.spyOn(loader, 'loadTexture').mockResolvedValue(Texture.WHITE)
    const audio = new AudioEngine(loader, 'JP')
    const stage = createMockStage(overlays)
    const runtime = new ScriptRuntime(audio, loader, stage)

    const raw = [
      '[pictureFrameTop cut063_cinema]',
      '＠マシュ',
      'シネマ開始。[k]',
      '[pictureFrameTop cut297_frame15 forceFullScreenSize]',
      '＠マシュ',
      'フルスクリーン。[k]',
      '[pictureFrameTop]',
      '＠マシュ',
      'クリア後。[k]',
      '[pictureFrameTop cut063_cinema]',
      '[pictureFrame]',
      '＠マシュ',
      '相互クリア後。[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(raw, 'JP', '0300100220'))

    await runtime.nextStep()
    expect(overlays.getPictureFrameState()).toEqual({
      active: true,
      imageName: 'cut063_cinema',
      forceFullScreenSize: false,
      top: true,
    })
    expect(runtime.getState().gaps).toHaveLength(0)

    await runtime.nextStep()
    expect(overlays.getPictureFrameState()).toEqual({
      active: true,
      imageName: 'cut297_frame15',
      forceFullScreenSize: true,
      top: true,
    })

    await runtime.nextStep()
    expect(overlays.getPictureFrameState().active).toBe(false)

    await runtime.nextStep()
    expect(overlays.getPictureFrameState().active).toBe(false)

    // Rollback from step 4 -> step 3 -> step 2 restores cut297_frame15 with top=true
    await runtime.prevStep()
    await runtime.prevStep()
    expect(runtime.getState().step).toBe(2)
    expect(overlays.getPictureFrameState()).toEqual({
      active: true,
      imageName: 'cut297_frame15',
      forceFullScreenSize: true,
      top: true,
    })

    audio.stopAll()
  })

  it('records a non-fatal gap when texture loading fails', async () => {
    const effectLayer = new Container()
    const fadeLayer = new Container()
    const overlays = new OverlayLayer()
    overlays.mount(effectLayer, fadeLayer, STAGE_WIDTH_STANDARD, STAGE_HEIGHT)

    const loader = new AssetLoader()
    vi.spyOn(loader, 'loadTexture').mockRejectedValue(new Error('HTTP 404'))
    const audio = new AudioEngine(loader, 'JP')
    const stage = createMockStage(overlays)
    const runtime = new ScriptRuntime(audio, loader, stage)

    const raw = [
      '[pictureFrameTop cut_missing_999]',
      '＠マシュ',
      '続行。[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(raw, 'JP', '0300100220'))
    await runtime.nextStep()

    expect(runtime.getState().step).toBe(1)
    expect(runtime.getState().gaps).toHaveLength(1)
    expect(runtime.getState().gaps[0]?.command).toBe('pictureFrameTop')

    audio.stopAll()
  })
})
