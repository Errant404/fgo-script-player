import { Texture } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import '../commands/index.ts'
import { AudioEngine } from './audio.ts'
import { AssetLoader } from './loader.ts'
import { parseScript } from './parser.ts'
import { ScriptRuntime } from './runtime.ts'
import {
  collectStepPreloadPlan,
  runStepPreloadPlan,
} from './stepPreloader.ts'
import type { StageController } from './types.ts'

describe('stepPreloader', () => {
  it('collects standalone and inline assets via declarative command collectPreload hooks', () => {
    const loader = new AssetLoader()
    const raw = [
      '[enableFullScreen]',
      '[charaSet A 100100 1 Mash]',
      '[charaSet B 98001000 1 UnusedSlot]',
      '[imageSet C cut003_desert 1]',
      '[scene 274008]',
      '[pictureFrameTop cut063_cinema]',
      '＠マシュ',
      '[charaFadein A 0.4 1]ステップ１[charaFadein C 0.4 1]',
      '[k]',
      '[bgm BGM_EVENT_2 0.1]',
      '[scene 10000]',
      '[charaSpecialEffect B appearance 0 1.0]',
      '＠マシュ',
      'ステップ２',
      '[k]',
    ].join('\n')

    const script = parseScript(raw, 'JP', 'test-preload')
    const step1Plan = collectStepPreloadPlan(script, 0, {}, loader, {
      maxSteps: 1,
      fullScreen: false,
      includeBgm: false,
    })

    expect(step1Plan.textureUrls).toContain(loader.getBackgroundUrl('JP', '274008'))
    expect(step1Plan.textureUrls).toContain(loader.getImageUrl('JP', 'cut063_cinema_fs'))
    expect(step1Plan.textureUrls).toContain(loader.getCharaFigureMergedUrl('JP', '100100'))
    expect(step1Plan.textureUrls).toContain(loader.getImageUrl('JP', 'cut003_desert'))
    // Slot B is defined via [charaSet] but not displayed in step 1.
    expect(step1Plan.svtScriptIds).toEqual(['100100'])
    expect(step1Plan.bgmNames).toEqual([])

    const twoStepPlan = collectStepPreloadPlan(script, 0, {}, loader, {
      maxSteps: 2,
      fullScreen: false,
      includeBgm: true,
    })
    expect(twoStepPlan.textureUrls).toContain(loader.getBackgroundUrl('JP', '10000'))
    expect(twoStepPlan.svtScriptIds).toEqual(['100100', '98001000'])
    expect(twoStepPlan.bgmNames).toEqual(['BGM_EVENT_2'])
  })

  it('caps preload concurrency and cancels queued lookahead on runtime reset', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const seenSignals: Array<AbortSignal | undefined> = []
    let active = 0
    let maxActive = 0

    vi.spyOn(loader, 'loadTexture').mockImplementation(async (_url, signal) => {
      seenSignals.push(signal)
      active += 1
      maxActive = Math.max(maxActive, active)
      await Promise.resolve()
      active -= 1
      return Texture.WHITE
    })
    vi.spyOn(loader, 'loadSvtScript').mockResolvedValue(null)

    const controller = new AbortController()
    runStepPreloadPlan(
      {
        textureUrls: ['u1', 'u2', 'u3', 'u4', 'u5'],
        svtScriptIds: [],
        bgmNames: [],
      },
      'JP',
      loader,
      audio,
      controller.signal,
      2,
    )
    await new Promise((r) => setTimeout(r, 10))
    expect(maxActive).toBeLessThanOrEqual(2)
    expect(seenSignals).toHaveLength(5)

    // Verify ScriptRuntime wires lookahead with an AbortSignal that aborts on dispose.
    seenSignals.length = 0
    const prefetchedBgm: string[] = []
    audio.prefetchBgm = (name: string) => {
      prefetchedBgm.push(name)
    }
    const stage: StageController = {
      logicalWidth: 1024,
      logicalHeight: 576,
      setBackground: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
      getBackgroundState: vi.fn(() => ({
        bgId: null,
        fullWidth: false,
        alpha: 1,
        transitioning: false,
        progress: 1,
      })),
      startFade: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
      waitFade: vi.fn(() => Promise.resolve()),
      getFadeState: vi.fn(() => ({
        alpha: 0,
        color: 0,
        active: false,
        progress: 1,
        withFrameFade: false,
      })),
      fadeInCharacter: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
      setFullScreen: vi.fn(),
      setRenderPaused: vi.fn(),
      clearSceneAndOverlays: vi.fn(),
    }

    const raw = [
      '[charaSet A 100100 1 Mash]',
      '[scene 274008]',
      '[charaFadein A 0 1]',
      '＠マシュ',
      'ステップ１',
      '[k]',
      '[bgm BGM_EVENT_2 0.1]',
      '[scene 10000]',
      '＠マシュ',
      'ステップ２',
      '[k]',
    ].join('\n')

    const runtime = new ScriptRuntime(audio, loader, stage)
    runtime.setLookaheadSteps(1)
    runtime.loadParsedScript(parseScript(raw, 'JP', 'test-runtime-preload'))
    await runtime.nextStep({ instant: true })

    expect(prefetchedBgm).toContain('BGM_EVENT_2')
    const lookaheadSignal = seenSignals[seenSignals.length - 1]
    expect(lookaheadSignal).toBeDefined()
    expect(lookaheadSignal?.aborted).toBe(false)

    runtime.dispose()
    expect(lookaheadSignal?.aborted).toBe(true)
    audio.dispose()
  })
})
