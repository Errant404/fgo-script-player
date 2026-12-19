import { Texture } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import { AudioEngine } from '../core/audio.ts'
import type { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageBackgroundOptions, StageController } from '../core/types.ts'
import { parseBranchSceneEntries } from './bScene.ts'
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
  } as unknown as AssetLoader
}

function createMockStage() {
  const bgCalls: StageBackgroundOptions[] = []
  let bgId: string | null = null
  const stage: Partial<StageController> = {
    logicalWidth: 1024,
    logicalHeight: 576,
    setFullScreen: vi.fn(),
    setBackground: vi.fn((opts) => {
      bgCalls.push(opts)
      bgId = opts.bgId
      return { promise: Promise.resolve(), settleNow: () => {} }
    }),
    getBackgroundState: vi.fn(() => ({
      bgId,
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
    clearSceneAndOverlays: vi.fn(() => {
      bgId = null
    }),
  }
  return { stage: stage as StageController, bgCalls }
}

describe('[bScene] and [useSimpleMeshFigure]', () => {
  it('parses fullwidth-colon branch entries and trailing fallback', () => {
    expect(
      parseBranchSceneEntries(
        '158100：94064915,158100：3001101,105900：3000303,105600',
      ),
    ).toEqual([
      { bgId: '158100', questId: '94064915' },
      { bgId: '158100', questId: '3001101' },
      { bgId: '105900', questId: '3000303' },
      { bgId: '105600', questId: null },
    ])
  })

  it('selects cleared-quest BG vs fallback BG and preserves overrides across rollback', async () => {
    const loader = createMockLoader()
    const { stage, bgCalls } = createMockStage()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)

    const script = [
      '[useSimpleMeshFigure 1009000,1098321800]',
      '[bScene 158100：94064915,158100：3001101,105900：3000303,105600]',
      '＠マシュ',
      'ステップ1',
      '[k]',
      '＠マシュ',
      'ステップ2',
      '[k]',
    ].join('\n')

    // Default (defaultQuestCleared = true) -> first entry 158100
    runtime.loadParsedScript(parseScript(script, 'JP', '9409330810'))
    await runtime.nextStep()
    expect(runtime.getState().gaps).toHaveLength(0)
    expect(bgCalls[bgCalls.length - 1].bgId).toBe('158100')

    // Set defaultQuestCleared = false -> trailing fallback 105600
    runtime.setDefaultQuestCleared(false)
    await runtime.seekToStep(2)
    await runtime.prevStep()
    expect(runtime.getState().step).toBe(1)
    expect(bgCalls[bgCalls.length - 1].bgId).toBe('105600')

    // Override specific quest 3000303 -> 105900
    runtime.setQuestCleared('3000303', true)
    await runtime.seekToStep(1)
    expect(bgCalls[bgCalls.length - 1].bgId).toBe('105900')
  })

  it('records a non-fatal gap when [bScene] has no arguments', async () => {
    const loader = createMockLoader()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader)
    runtime.loadParsedScript(
      parseScript(['[bScene]', '＠', 'end', '[k]'].join('\n'), 'JP', 'bs_gap'),
    )
    await runtime.nextStep()
    expect(runtime.getState().gaps).toHaveLength(1)
    expect(runtime.getState().gaps[0].command).toBe('bScene')
  })
})
