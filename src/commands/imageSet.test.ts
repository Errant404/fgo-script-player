import { describe, expect, it, vi } from 'vitest'
import './charaFadein.ts'
import './charaSet.ts'
import './enableFullScreen.ts'
import './imageSet.ts'
import './k.ts'
import './wait.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type {
  AssetLoaderController,
  AudioController,
  StageCharacterFadeInOptions,
  StageController,
} from '../core/types.ts'
import { parseImageSetArgs } from './imageSet.ts'

function createMockAudio(): AudioController {
  return {
    playBgm: async () => {},
    stopBgm: () => {},
    prefetchBgm: () => {},
    playSe: async () => ({ promise: Promise.resolve(), settleNow: () => {} }),
    stopSe: () => {},
    playVoice: async () => {},
    stopVoice: () => {},
    stopAll: () => {},
    getBgmState: () => null,
    getTelemetry: () => ({
      bgm: null,
      seCount: 0,
      activeSeIds: [],
      seRms: 0,
      sePeak: 0,
      voicePlaying: false,
      muted: false,
      masterVolume: 1,
      bgmVolume: 1,
      seVolume: 1,
      voiceVolume: 1,
      masterRms: 0,
      masterPeak: 0,
      audioContextState: 'running',
      stopAllCount: 0,
      prefetchedBgmNames: [],
    }),
    setMuted: () => {},
    setMasterVolume: () => {},
    setBgmVolume: () => {},
    setSeVolume: () => {},
    setVoiceVolume: () => {},
    resumeOnUserGesture: async () => {},
    dispose: () => {},
  }
}

describe('[imageSet] command', () => {
  it('registers imageSet in commandRegistry', () => {
    expect(commandRegistry.has('imageSet')).toBe(true)
  })

  it('parses 3-arg, 4-arg, and x,y displayMode forms cleanly', () => {
    expect(parseImageSetArgs(['G', 'cut003_desert', '1'])).toEqual({
      slot: 'G',
      imageName: 'cut003_desert',
      basePosition: 1,
      fullScreenScale: false,
      x: undefined,
      y: undefined,
    })
    expect(parseImageSetArgs(['M', 'cut225_adm1', '1', '1'])).toEqual({
      slot: 'M',
      imageName: 'cut225_adm1',
      basePosition: 1,
      fullScreenScale: true,
      x: undefined,
      y: undefined,
    })
    expect(parseImageSetArgs(['D', '38100', '0,0'])).toEqual({
      slot: 'D',
      imageName: '38100',
      basePosition: 1,
      fullScreenScale: false,
      x: 0,
      y: 0,
    })
    expect(parseImageSetArgs(['A'])).toBeNull()
  })

  it('applies fullscreen 1344/1024 default scale only for 4-arg [imageSet ... 1] when fullScreen is enabled', async () => {
    const loader: AssetLoaderController = {
      getBackgroundUrl: () => '',
      getBgmUrl: () => '',
      getSeUrl: () => '',
      loadScript: async () => '',
      loadTexture: async () => ({ width: 2048, height: 2048 }) as never,
      clearCache: async () => {},
      getCachedCount: () => 0,
    }
    const raw = [
      '[enableFullScreen]',
      '[imageSet D back234901_layer1 1 1]',
      '[imageSet E cut003_desert 1]',
      '[k]',
    ].join('\n')
    const runtime = new ScriptRuntime(createMockAudio(), loader)
    runtime.loadParsedScript(parseScript(raw, 'JP', 'test-imageSet-fs'))
    const s1 = await runtime.nextStep()
    expect(s1.characters.D.fullScreenScale).toBe(true)
    expect(s1.characters.D.scale).toBe(1)
    expect(s1.characters.E.fullScreenScale).toBeUndefined()
    expect(s1.characters.E.scale).toBe(1)
  })

  it('registers hidden image slot with zero eager fetches, loads Image/ URL on [charaFadein], and supports rollback', async () => {
    const loadTexture = vi.fn(async (url: string) => {
      if (url.includes('/Image/38000/')) {
        throw new Error('404')
      }
      return { width: 1024, height: 1024 } as never
    })
    const loadSvtScript = vi.fn(async () => null)
    const loader: AssetLoaderController = {
      getBackgroundUrl: (r, id) => `https://static.atlasacademy.io/${r}/Back/back${id}.png`,
      getBgmUrl: () => '',
      getSeUrl: () => '',
      getImageUrl: (r, name) =>
        `https://static.atlasacademy.io/${r}/Image/${name}/${name}.png`,
      getImageFallbackUrl: (r, name) =>
        /^\d+$/.test(name)
          ? `https://static.atlasacademy.io/${r}/Back/back${name}.png`
          : null,
      loadSvtScript,
      loadScript: async () => '',
      loadTexture,
      clearCache: async () => {},
      getCachedCount: () => 0,
    }

    const fadeCalls: StageCharacterFadeInOptions[] = []
    const stage = {
      fadeInCharacter: (opts: StageCharacterFadeInOptions) => {
        fadeCalls.push(opts)
        return { promise: Promise.resolve(), settleNow: () => {} }
      },
      clearSceneAndOverlays: () => {},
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

    const raw = [
      '[imageSet H cut005_data 1]',
      '[wait imageSet H]',
      '＠Dr.ロマン',
      '登録のみ。',
      '[k]',
      '[charaFadein H 0.1 1]',
      '＠Dr.ロマン',
      '表示！',
      '[k]',
      '[imageSet F 38000 1]',
      '[charaFadein F 0.1 1]',
      '＠Dr.ロマン',
      'フォールバック！',
      '[k]',
    ].join('\n')

    const runtime = new ScriptRuntime(createMockAudio(), loader, stage)
    runtime.loadParsedScript(parseScript(raw, 'JP', 'test-imageSet'))

    // Step 1: registered hidden, zero eager texture fetches
    const s1 = await runtime.nextStep()
    expect(s1.characters.H).toMatchObject({
      slot: 'H',
      charaGraphId: 'cut005_data',
      visible: false,
      isImage: true,
    })
    expect(loadTexture).not.toHaveBeenCalled()
    expect(loadSvtScript).not.toHaveBeenCalled()

    // Step 2: [charaFadein H] fetches Image/cut005_data/cut005_data.png (no svtScript)
    const s2 = await runtime.nextStep()
    expect(s2.characters.H.visible).toBe(true)
    expect(loadTexture).toHaveBeenCalledWith(
      'https://static.atlasacademy.io/JP/Image/cut005_data/cut005_data.png',
      expect.anything(),
    )
    expect(loadSvtScript).not.toHaveBeenCalled()
    expect(fadeCalls[0]?.isImage).toBe(true)

    // Step 3: numeric ID 38000 falls back to Back/back38000.png
    const s3 = await runtime.nextStep()
    expect(s3.characters.F.visible).toBe(true)
    expect(loadTexture).toHaveBeenCalledWith(
      'https://static.atlasacademy.io/JP/Back/back38000.png',
      expect.anything(),
    )
    expect(s3.gaps).toHaveLength(0)

    // Rollback to step 1 removes F and hides H
    const rb1 = await runtime.seekToStep(1)
    expect(rb1.characters.H.visible).toBe(false)
    expect(rb1.characters.F).toBeUndefined()
  })

  it('records a non-fatal gap when required arguments are missing', async () => {
    const loader: AssetLoaderController = {
      getBackgroundUrl: () => '',
      getBgmUrl: () => '',
      getSeUrl: () => '',
      loadScript: async () => '',
      loadTexture: async () => ({}) as never,
      clearCache: async () => {},
      getCachedCount: () => 0,
    }
    const raw = ['[imageSet A]', '＠マシュ', 'テスト', '[k]'].join('\n')
    const runtime = new ScriptRuntime(createMockAudio(), loader)
    runtime.loadParsedScript(parseScript(raw, 'JP', 'test-imageSet-gap'))

    const s1 = await runtime.nextStep()
    expect(s1.gaps.some((g) => g.command === 'imageSet')).toBe(true)
  })
})
