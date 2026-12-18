import { Container, Texture } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader, getImageUrl } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import { OverlayLayer } from '../renderer/layers/Overlay.ts'
import { parsePictureFrameArgs } from './pictureFrame.ts'

function createOverlayStage() {
  const effectLayer = new Container()
  const fadeLayer = new Container()
  const overlays = new OverlayLayer()
  overlays.mount(effectLayer, fadeLayer, 1024, 576)

  const stage: StageController = {
    logicalWidth: 1024,
    logicalHeight: 576,
    setFullScreen: vi.fn(),
    setBackground: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    getBackgroundState: () => ({
      bgId: null,
      fullWidth: false,
      transitioning: false,
      progress: 1,
    }),
    startFade: (opts) => overlays.startFade(opts),
    waitFade: () => overlays.waitFade(),
    getFadeState: () => overlays.getFadeState(),
    setPictureFrame: (opts) => overlays.setPictureFrame(opts),
    getPictureFrameState: () => overlays.getPictureFrameState(),
    clearSceneAndOverlays: () => overlays.clear(),
  }
  return { stage, overlays }
}

describe('[pictureFrame] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('pictureFrame')).toBe(true)
  })

  it('parses 0-arg clear, 1-arg frame, 2-arg forceFullScreenSize, and resolves Atlas Academy Image CDN URLs', () => {
    expect(parsePictureFrameArgs([])).toEqual({
      imageName: null,
      forceFullScreenSize: false,
    })
    expect(parsePictureFrameArgs(['cut063_cinema'])).toEqual({
      imageName: 'cut063_cinema',
      forceFullScreenSize: false,
    })
    expect(parsePictureFrameArgs(['cut297_frame17', 'forceFullScreenSize'])).toEqual({
      imageName: 'cut297_frame17',
      forceFullScreenSize: true,
    })
    expect(getImageUrl('JP', 'cut063_cinema')).toBe(
      'https://static.atlasacademy.io/JP/Image/cut063_cinema/cut063_cinema.png',
    )
    expect(getImageUrl('NA', 'cut049_frame01')).toBe(
      'https://static.atlasacademy.io/NA/Image/cut049_frame01/cut049_frame01.png',
    )
  })

  it('mounts and clears pictureFrame on OverlayLayer and restores cleanly on prevStep() rollback', async () => {
    const loader = new AssetLoader()
    vi.spyOn(loader, 'loadTexture').mockResolvedValue(Texture.WHITE)
    const audio = new AudioEngine(loader, 'JP')
    const { stage, overlays } = createOverlayStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '＠マシュ',
      'フレーム前。',
      '[k]',
      '[pictureFrame cut063_cinema]',
      '＠マシュ',
      'シネマフレーム表示中。',
      '[k]',
      '[pictureFrame cut297_frame17 forceFullScreenSize]',
      '＠マシュ',
      '全画面フレーム表示中。',
      '[k]',
      '[pictureFrame]',
      '＠マシュ',
      'フレーム解除。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0300040510'))

    await runtime.nextStep()
    expect(overlays.getPictureFrameState()).toEqual({
      active: false,
      imageName: null,
      forceFullScreenSize: false,
    })

    await runtime.nextStep()
    expect(overlays.getPictureFrameState()).toEqual({
      active: true,
      imageName: 'cut063_cinema',
      forceFullScreenSize: false,
    })

    await runtime.nextStep()
    expect(overlays.getPictureFrameState()).toEqual({
      active: true,
      imageName: 'cut297_frame17',
      forceFullScreenSize: true,
    })

    await runtime.nextStep()
    expect(overlays.getPictureFrameState()).toEqual({
      active: false,
      imageName: null,
      forceFullScreenSize: false,
    })

    // Rollback to step 2 restores cut063_cinema cleanly
    await runtime.prevStep()
    await runtime.prevStep()
    expect(overlays.getPictureFrameState()).toEqual({
      active: true,
      imageName: 'cut063_cinema',
      forceFullScreenSize: false,
    })

    runtime.dispose()
    audio.dispose()
  })

  it('fetches cut063_cinema_fs on 1344px fullscreen stage and preserves symmetric bleed offset & scale', async () => {
    const loader = new AssetLoader()
    const loadSpy = vi.spyOn(loader, 'loadTexture').mockResolvedValue(Texture.WHITE)
    const audio = new AudioEngine(loader, 'JP')
    const effectLayer = new Container()
    const fadeLayer = new Container()
    const overlays = new OverlayLayer()
    overlays.mount(effectLayer, fadeLayer, 1344, 576)

    const stage: StageController = {
      logicalWidth: 1344,
      logicalHeight: 576,
      setFullScreen: vi.fn(),
      setBackground: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
      getBackgroundState: () => ({
        bgId: null,
        fullWidth: false,
        transitioning: false,
        progress: 1,
      }),
      startFade: (opts) => overlays.startFade(opts),
      waitFade: () => overlays.waitFade(),
      getFadeState: () => overlays.getFadeState(),
      setPictureFrame: (opts) => overlays.setPictureFrame(opts),
      getPictureFrameState: () => overlays.getPictureFrameState(),
      clearSceneAndOverlays: () => overlays.clear(),
    }
    const runtime = new ScriptRuntime(audio, loader, stage)

    runtime.loadParsedScript(
      parseScript(
        '[pictureFrame cut063_cinema]\n＠テペウ\nシネマ。\n[k]\n[pictureFrame cut297_frame17 forceFullScreenSize]\n＠マシュ\n全画面。\n[k]\n',
        'JP',
        '0300130270',
      ),
    )

    await runtime.nextStep()
    expect(loadSpy).toHaveBeenCalledWith(
      'https://static.atlasacademy.io/JP/Image/cut063_cinema_fs/cut063_cinema_fs.png',
      expect.any(AbortSignal),
    )
    const sprite = effectLayer.children.find((c) => c.label === 'pictureFrameOverlay')
    expect(sprite?.position.y).toBe(-25)
    expect(sprite?.scale.x).toBe(1344 / Texture.WHITE.width)
    expect(sprite?.scale.y).toBe(1344 / Texture.WHITE.width)

    await runtime.nextStep()
    expect(loadSpy).toHaveBeenCalledWith(
      'https://static.atlasacademy.io/JP/Image/cut297_frame17/cut297_frame17.png',
      expect.any(AbortSignal),
    )
    expect(sprite?.position.y).toBe(-25)
    expect(sprite?.scale.x).toBe(1344 / Texture.WHITE.width)
    expect(sprite?.scale.y).toBe(1344 / Texture.WHITE.width)

    runtime.dispose()
    audio.dispose()
  })

  it('records a non-fatal gap when texture loading fails', async () => {
    const loader = new AssetLoader()
    vi.spyOn(loader, 'loadTexture').mockRejectedValue(new Error('HTTP 404'))
    const audio = new AudioEngine(loader, 'JP')
    const { stage, overlays } = createOverlayStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    runtime.loadParsedScript(
      parseScript('[pictureFrame nonexistent_frame]\n＠マシュ\n継続。\n[k]\n', 'JP', 'test'),
    )
    const st = await runtime.nextStep()
    expect(overlays.getPictureFrameState().active).toBe(false)
    expect(st.gaps.filter((g) => g.command === 'pictureFrame')).toHaveLength(1)

    runtime.dispose()
    audio.dispose()
  })
})
