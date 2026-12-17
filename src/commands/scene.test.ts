import { Texture } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type {
  AssetLoaderController,
  BackgroundState,
  FadeState,
  StageBackgroundOptions,
  StageController,
  WaitHandle,
} from '../core/types.ts'
import { FULLSCREEN_IMAGE_DEVICE_WIDTH_FLAG, parseSceneArgs } from './scene.ts'

function createMockStage() {
  const calls: StageBackgroundOptions[] = []
  let bgState: BackgroundState = {
    bgId: null,
    fullWidth: false,
    transitioning: false,
    progress: 1,
  }
  const fadeState: FadeState = {
    color: 0x000000,
    alpha: 0,
    active: false,
    progress: 1,
    withFrameFade: false,
  }
  const settleFns: Array<() => void> = []

  const stage: StageController = {
    logicalWidth: 1024,
    logicalHeight: 576,
    setFullScreen: vi.fn(),
    setBackground: vi.fn((options: StageBackgroundOptions): WaitHandle => {
      calls.push(options)
      const isCrossfade = !options.instant && options.durationSec > 0
      bgState = {
        bgId: options.bgId,
        fullWidth: options.fullWidth ?? false,
        transitioning: isCrossfade,
        progress: isCrossfade ? 0 : 1,
      }
      if (!isCrossfade) {
        return { promise: Promise.resolve(), settleNow: () => {} }
      }
      let resolveFn!: () => void
      const promise = new Promise<void>((resolve) => {
        resolveFn = resolve
      })
      const settleNow = () => {
        bgState = { ...bgState, transitioning: false, progress: 1 }
        resolveFn()
      }
      settleFns.push(settleNow)
      return { promise, settleNow }
    }),
    getBackgroundState: () => ({ ...bgState }),
    startFade: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    waitFade: vi.fn(() => Promise.resolve()),
    getFadeState: () => ({ ...fadeState }),
    clearSceneAndOverlays: vi.fn(() => {
      bgState = { bgId: null, fullWidth: false, transitioning: false, progress: 1 }
    }),
  }

  return { stage, calls, settleFns }
}

function createMockLoader(): AssetLoaderController & { loadedUrls: string[] } {
  const base = new AssetLoader()
  const loadedUrls: string[] = []
  return {
    loadedUrls,
    getScriptUrl: (region, scriptId) => base.getScriptUrl(region, scriptId),
    getBackgroundUrl: (region, bgId) => base.getBackgroundUrl(region, bgId),
    getBgmUrl: (region, bgmName) => base.getBgmUrl(region, bgmName),
    getSeUrl: (region, seId) => base.getSeUrl(region, seId),
    loadScript: (region, scriptId, signal) => base.loadScript(region, scriptId, signal),
    loadTexture: vi.fn(async (url: string) => {
      loadedUrls.push(url)
      return Texture.WHITE
    }),
    clearCache: () => base.clearCache(),
    getCachedCount: () => loadedUrls.length,
  }
}

describe('[scene] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('scene')).toBe(true)
    expect(commandRegistry.get('scene')?.name).toBe('scene')
  })

  it('parses all JP-corpus parameter forms accurately', () => {
    expect(parseSceneArgs([])).toBeNull()
    expect(parseSceneArgs(['10110'])).toEqual({
      bgId: '10110',
      durationSec: 0,
      fullWidth: false,
    })
    expect(parseSceneArgs(['10210', '1.5'])).toEqual({
      bgId: '10210',
      durationSec: 1.5,
      fullWidth: false,
    })
    expect(parseSceneArgs(['20300', '0'])).toEqual({
      bgId: '20300',
      durationSec: 0,
      fullWidth: false,
    })
    expect(parseSceneArgs(['10001', '10.0'])).toEqual({
      bgId: '10001',
      durationSec: 10,
      fullWidth: false,
    })
    expect(parseSceneArgs(['124404', FULLSCREEN_IMAGE_DEVICE_WIDTH_FLAG])).toEqual({
      bgId: '124404',
      durationSec: 0,
      fullWidth: true,
    })
    expect(
      parseSceneArgs(['124400', '0.5', FULLSCREEN_IMAGE_DEVICE_WIDTH_FLAG]),
    ).toEqual({
      bgId: '124400',
      durationSec: 0.5,
      fullWidth: true,
    })
    expect(parseSceneArgs(['20170401', '0.5'])).toEqual({
      bgId: '20170401',
      durationSec: 0.5,
      fullWidth: false,
    })
  })

  it('loads textures strictly and drives PixiStage crossfade and fullWidth options', async () => {
    const loader = createMockLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, calls, settleFns } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      '[scene 10110]',
      '[k]',
      '[scene 10210 1.5]',
      '[k]',
      '[scene 124400 0.5 FULLSCREEN_IMAGE_DEVICE_WIDTH]',
      '[k]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100000311'))

    const s1 = await runtime.nextStep()
    expect(s1.pauseReason).toBe('k')
    expect(s1.background).toEqual({
      bgId: '10110',
      fullWidth: false,
      transitioning: false,
      progress: 1,
    })
    expect(loader.loadedUrls[0]).toBe('https://static.atlasacademy.io/JP/Back/back10110.png')

    const s2 = await runtime.nextStep()
    expect(s2.background).toEqual({
      bgId: '10210',
      fullWidth: false,
      transitioning: true,
      progress: 0,
    })
    expect(calls[1]?.durationSec).toBe(1.5)
    expect(calls[1]?.instant).toBe(false)
    expect(settleFns).toHaveLength(1)
    settleFns[0]?.()

    const s3 = await runtime.nextStep()
    expect(s3.background).toEqual({
      bgId: '124400',
      fullWidth: true,
      transitioning: true,
      progress: 0,
    })
    expect(calls[2]?.durationSec).toBe(0.5)
    expect(calls[2]?.fullWidth).toBe(true)

    runtime.dispose()
    audio.dispose()
  })

  it('snaps historical scenes during seekToStep and animates only the target step', async () => {
    const loader = createMockLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, calls } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = ['[scene 46101]', '[k]', '[scene 46100 2.0]', '[k]', '[end]'].join('\n')
    runtime.loadParsedScript(parseScript(sample, 'JP', '0200030111'))

    const s2 = await runtime.seekToStep(2)
    expect(calls).toHaveLength(2)
    expect(calls[0]?.instant).toBe(true)
    expect(calls[1]?.instant).toBe(false)
    expect(calls[1]?.durationSec).toBe(2)
    expect(s2.background.bgId).toBe('46100')
    expect(s2.background.transitioning).toBe(true)

    runtime.dispose()
    audio.dispose()
  })

  it('supports inline [scene] inside dialogue lines and records a gap on missing args', async () => {
    const loader = createMockLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, calls } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      'こんなのもありますよぉ？[scene 20170401 0.5]',
      '[k]',
      '[scene]',
      '[end]',
    ].join('\n')
    runtime.loadParsedScript(parseScript(sample, 'JP', '9140250120'))

    const s1 = await runtime.nextStep()
    expect(calls).toHaveLength(1)
    expect(calls[0]?.bgId).toBe('20170401')
    expect(calls[0]?.durationSec).toBe(0.5)
    expect(s1.background.bgId).toBe('20170401')

    const s2 = await runtime.nextStep()
    expect(s2.gaps.some((g) => g.command === 'scene')).toBe(true)

    runtime.dispose()
    audio.dispose()
  })
})
