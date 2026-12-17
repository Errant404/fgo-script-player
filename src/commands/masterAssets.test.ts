import { Texture } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import { AudioEngine } from '../core/audio.ts'
import type { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageBackgroundOptions, StageController } from '../core/types.ts'
import './index.ts'

function createMockLoader(): AssetLoader {
  return {
    fetchScript: vi.fn(),
    loadTexture: vi.fn(async () => Texture.WHITE),
    loadSvtScript: vi.fn(async () => null),
    loadAudioBuffer: vi.fn(),
    prefetchBgm: vi.fn(),
    getBackgroundUrl: (_region: string, bgId: string) =>
      `https://static.atlasacademy.io/JP/Back/back${bgId}.png`,
    getImageUrl: (_region: string, name: string) =>
      `https://static.atlasacademy.io/JP/Image/${name}/${name}.png`,
    getImageFallbackUrl: () => null,
    getCharaFigureMergedUrl: (_region: string, id: string) =>
      `https://static.atlasacademy.io/JP/CharaFigure/${id}/${id}_merged.png`,
    getCharaFigureUrl: (_region: string, id: string) =>
      `https://static.atlasacademy.io/JP/CharaFigure/${id}/${id}.png`,
  } as unknown as AssetLoader
}

function createMockStage() {
  const bgCalls: StageBackgroundOptions[] = []
  let currentBgId: string | null = null
  const stage: Partial<StageController> = {
    logicalWidth: 1024,
    logicalHeight: 576,
    setFullScreen: vi.fn(),
    setBackground: vi.fn((opts) => {
      bgCalls.push(opts)
      currentBgId = opts.bgId
      return { promise: Promise.resolve(), settleNow: () => {} }
    }),
    getBackgroundState: vi.fn(() => ({
      bgId: currentBgId,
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
    fadeInCharacter: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    clearSceneAndOverlays: vi.fn(() => {
      currentBgId = null
    }),
  }
  return { stage: stage as StageController, bgCalls }
}

describe('[masterSet], [masterScene], and [masterImageSet] commands', () => {
  const sampleScript = [
    '[masterSet E 1098128700 1098128710 0]',
    '[masterImageSet X cut349_emperor_m cut349_emperor_w 1]',
    '[masterScene 37103 37113 2.0]',
    '＠マシュ',
    '先輩！',
    '[k]',
  ].join('\n')

  it('selects male asset IDs by default (masterGender = male)', async () => {
    const loader = createMockLoader()
    const { stage, bgCalls } = createMockStage()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)

    runtime.loadParsedScript(parseScript(sampleScript, 'JP', 'master_male'))
    await runtime.nextStep()

    const state = runtime.getState()
    expect(state.gaps).toHaveLength(0)
    expect(state.characters.E).toMatchObject({
      slot: 'E',
      charaGraphId: '1098128700',
      basePosition: 0,
    })
    expect(state.characters.X).toMatchObject({
      slot: 'X',
      charaGraphId: 'cut349_emperor_m',
      basePosition: 1,
      isImage: true,
    })
    expect(bgCalls).toHaveLength(1)
    expect(bgCalls[0]).toMatchObject({
      bgId: '37103',
      durationSec: 2.0,
    })
  })

  it('selects female asset IDs when masterGender = female and preserves across rollback', async () => {
    const loader = createMockLoader()
    const { stage, bgCalls } = createMockStage()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)
    runtime.setMasterGender('female')

    const multiStep = [
      '[masterSet E 1098128700 1098128710 0]',
      '[masterImageSet X cut349_emperor_m cut349_emperor_w 1]',
      '[masterScene 246806 246804]',
      '＠マシュ',
      'ステップ1',
      '[k]',
      '＠マシュ',
      'ステップ2',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(multiStep, 'JP', 'master_female'))
    await runtime.nextStep()
    await runtime.nextStep()
    await runtime.prevStep()

    const state = runtime.getState()
    expect(state.step).toBe(1)
    expect(state.masterGender).toBe('female')
    expect(state.gaps).toHaveLength(0)
    expect(state.characters.E.charaGraphId).toBe('1098128710')
    expect(state.characters.X.charaGraphId).toBe('cut349_emperor_w')
    expect(bgCalls[bgCalls.length - 1]).toMatchObject({
      bgId: '246804',
      durationSec: 0,
    })
  })

  it('records non-fatal gaps on missing arguments for all 3 commands', async () => {
    const loader = createMockLoader()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader)

    runtime.loadParsedScript(
      parseScript(
        [
          '[masterSet E 1098128700 1098128710]',
          '[masterScene 37103]',
          '[masterImageSet X cut349_emperor_m]',
          '＠',
          'end',
          '[k]',
        ].join('\n'),
        'JP',
        'master_gaps',
      ),
    )
    await runtime.nextStep()

    expect(runtime.getState().gaps.map((g) => g.command)).toEqual([
      'masterSet',
      'masterScene',
      'masterImageSet',
    ])
  })
})
