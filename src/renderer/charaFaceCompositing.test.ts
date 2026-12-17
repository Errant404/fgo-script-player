import { Texture } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import '../commands/index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageCharacterFadeInOptions, StageController, SvtScriptMeta } from '../core/types.ts'

function createTrackingStage() {
  const fadeCalls: StageCharacterFadeInOptions[] = []
  const faceCalls: Array<{ slot: string; face: number }> = []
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
    startFade: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    waitFade: vi.fn(() => Promise.resolve()),
    getFadeState: () => ({
      color: 0,
      alpha: 0,
      active: false,
      progress: 1,
      withFrameFade: false,
    }),
    setCharacterFace(slot, face) {
      faceCalls.push({ slot, face })
    },
    fadeInCharacter(opts) {
      fadeCalls.push(opts)
      return { promise: Promise.resolve(), settleNow: () => {} }
    },
    getCharacterSprites: () => ({}),
    clearSceneAndOverlays: vi.fn(),
  }
  return { stage, fadeCalls, faceCalls }
}

describe('CharaFigure body+face compositing integration', () => {
  it('loads _merged.png + svtScript metadata and passes active face into fadeInCharacter', async () => {
    const loader = new AssetLoader()
    const meta: SvtScriptMeta = {
      id: 98001000,
      form: 0,
      faceX: 384,
      faceY: 149,
      faceSize: 256,
      offsetX: 0,
      offsetY: 125,
      scale: 1,
    }
    const texSpy = vi
      .spyOn(loader, 'loadTexture')
      .mockResolvedValue(Texture.WHITE)
    const metaSpy = vi
      .spyOn(loader, 'loadSvtScript')
      .mockResolvedValue(meta)

    const audio = new AudioEngine(loader, 'JP')
    const { stage, fadeCalls, faceCalls } = createTrackingStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[charaSet A 98001000 1 マシュ]',
      '[charaFace A 12]',
      '[charaFadein A 0.1 1]',
      '＠マシュ',
      '先輩！',
      '[k]',
      '[charaFace A 4]',
      '＠マシュ',
      '大丈夫ですか？',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0100000011'))
    await runtime.nextStep()

    expect(texSpy).toHaveBeenCalledWith(
      'https://static.atlasacademy.io/JP/CharaFigure/98001000/98001000_merged.png',
      expect.any(AbortSignal),
    )
    expect(metaSpy).toHaveBeenCalledWith('JP', '98001000', expect.any(AbortSignal))
    expect(fadeCalls).toHaveLength(1)
    expect(fadeCalls[0].face).toBe(12)
    expect(fadeCalls[0].svtScript).toEqual(meta)

    // Next step calls [charaFace A 4] while A is already visible on stage.
    await runtime.nextStep()
    expect(faceCalls).toEqual([
      { slot: 'A', face: 12 },
      { slot: 'A', face: 4 },
    ])

    runtime.dispose()
    audio.dispose()
  })

  it('falls back to single-figure .png when _merged.png fails', async () => {
    const loader = new AssetLoader()
    const texSpy = vi
      .spyOn(loader, 'loadTexture')
      .mockRejectedValueOnce(new Error('HTTP 404'))
      .mockResolvedValueOnce(Texture.WHITE)
    vi.spyOn(loader, 'loadSvtScript').mockResolvedValue(null)

    const audio = new AudioEngine(loader, 'JP')
    const { stage, fadeCalls } = createTrackingStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[charaSet A 99502600 1 マシュ]',
      '[charaFadein A 0 1]',
      '＠マシュ',
      'テスト',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0200010110'))
    await runtime.nextStep()

    expect(texSpy).toHaveBeenNthCalledWith(
      1,
      'https://static.atlasacademy.io/JP/CharaFigure/99502600/99502600_merged.png',
      expect.any(AbortSignal),
    )
    expect(texSpy).toHaveBeenNthCalledWith(
      2,
      'https://static.atlasacademy.io/JP/CharaFigure/99502600/99502600.png',
      expect.any(AbortSignal),
    )
    expect(fadeCalls).toHaveLength(1)

    runtime.dispose()
    audio.dispose()
  })
})
