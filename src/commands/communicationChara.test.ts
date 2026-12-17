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
  CommunicationCharaState,
  FadeState,
  StageCommunicationCharaOptions,
  StageController,
  WaitHandle,
  WipeState,
} from '../core/types.ts'
import { COMM_POSITION_INDEX_X } from '../renderer/layers/Communication.ts'
import { parseCommunicationCharaArgs } from './communicationChara.ts'

function createMockStage() {
  const calls: StageCommunicationCharaOptions[] = []
  let commState: CommunicationCharaState = {
    active: false,
    charaGraphId: null,
    positionIndex: 1,
    x: 0,
    effectType: 5,
    variant: 0,
    face: 0,
    alpha: 0,
    transitioning: false,
    progress: 1,
  }
  const bgState: BackgroundState = {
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
  const wipeState: WipeState = {
    active: false,
    pattern: null,
    range: 0,
    softness: 0,
  }
  const settleFns: Array<() => void> = []

  const stage: StageController = {
    logicalWidth: 1024,
    logicalHeight: 576,
    setFullScreen: vi.fn(),
    setBackground: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    getBackgroundState: () => ({ ...bgState }),
    startFade: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    waitFade: vi.fn(() => Promise.resolve()),
    getFadeState: () => ({ ...fadeState }),
    getWipeState: () => ({ ...wipeState }),
    showCommunicationChara: vi.fn(
      (options: StageCommunicationCharaOptions): WaitHandle => {
        calls.push(options)
        const isInstant = Boolean(options.instant)
        commState = {
          active: true,
          charaGraphId: options.charaGraphId,
          positionIndex: options.positionIndex,
          x: COMM_POSITION_INDEX_X[options.positionIndex] ?? 0,
          effectType: options.effectType,
          variant: options.variant,
          face: options.face,
          alpha: isInstant ? 0.88 : 0,
          transitioning: !isInstant,
          progress: isInstant ? 1 : 0,
        }
        if (isInstant) {
          return { promise: Promise.resolve(), settleNow: () => {} }
        }
        let resolveFn!: () => void
        const promise = new Promise<void>((resolve) => {
          resolveFn = resolve
        })
        const settleNow = () => {
          commState = {
            ...commState,
            alpha: 0.88,
            transitioning: false,
            progress: 1,
          }
          resolveFn()
        }
        settleFns.push(settleNow)
        return { promise, settleNow }
      },
    ),
    clearCommunicationChara: vi.fn(() => {
      commState = {
        active: false,
        charaGraphId: null,
        positionIndex: 1,
        x: 0,
        effectType: 5,
        variant: 0,
        face: 0,
        alpha: 0,
        transitioning: false,
        progress: 1,
      }
    }),
    getCommunicationCharaState: () => ({ ...commState }),
    clearSceneAndOverlays: vi.fn(() => {
      commState = {
        active: false,
        charaGraphId: null,
        positionIndex: 1,
        x: 0,
        effectType: 5,
        variant: 0,
        face: 0,
        alpha: 0,
        transitioning: false,
        progress: 1,
      }
    }),
  }

  return { stage, calls, settleFns }
}

function createMockLoader(): AssetLoaderController & { loadedUrls: string[] } {
  const base = new AssetLoader()
  const loadedUrls: string[] = []
  return {
    loadedUrls,
    getBackgroundUrl: (region, bgId) => base.getBackgroundUrl(region, bgId),
    getBgmUrl: (region, bgmName) => base.getBgmUrl(region, bgmName),
    getSeUrl: (region, seId) => base.getSeUrl(region, seId),
    getCharaFigureUrl: (region, id) => base.getCharaFigureUrl(region, id),
    getCharaFigureMergedUrl: (region, id) => base.getCharaFigureMergedUrl(region, id),
    loadSvtScript: vi.fn(async () => ({
      id: 98003003,
      form: 0,
      faceX: 384,
      faceY: 160,
      faceSize: 256,
      offsetX: 0,
      offsetY: 0,
      scale: 1,
    })),
    loadScript: (region, scriptId, signal) => base.loadScript(region, scriptId, signal),
    loadTexture: vi.fn(async (url: string) => {
      loadedUrls.push(url)
      return Texture.WHITE
    }),
    clearCache: () => base.clearCache(),
    getCachedCount: () => loadedUrls.length,
  }
}

describe('[communicationChara] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('communicationChara')).toBe(true)
    expect(commandRegistry.get('communicationChara')?.name).toBe('communicationChara')
  })

  it('parses all 5-arg JP corpus forms cleanly', () => {
    expect(parseCommunicationCharaArgs([])).toBeNull()
    expect(parseCommunicationCharaArgs(['98003003', '0', '5', '0', '2'])).toEqual({
      charaGraphId: '98003003',
      positionIndex: 0,
      effectType: 5,
      variant: 0,
      face: 2,
    })
    expect(parseCommunicationCharaArgs(['98111500', '1', '5', '0', '4'])).toEqual({
      charaGraphId: '98111500',
      positionIndex: 1,
      effectType: 5,
      variant: 0,
      face: 4,
    })
    expect(parseCommunicationCharaArgs(['98003003', '2', '0', '1', '7'])).toEqual({
      charaGraphId: '98003003',
      positionIndex: 2,
      effectType: 0,
      variant: 1,
      face: 7,
    })
  })

  it('preloads figure texture + svtScript, projects hologram, and resets on rollback', async () => {
    const loader = createMockLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, calls, settleFns } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      'Before comm',
      '[k]',
      '[communicationChara 98003003 0 5 0 2]',
      '＠Dr.ロマン',
      'もしもし、こちらカルデア管制室だ！',
      '[k]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100000111'))

    const s1 = await runtime.nextStep()
    expect(s1.communicationChara?.active).toBe(false)

    const s2 = await runtime.nextStep()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      charaGraphId: '98003003',
      positionIndex: 0,
      effectType: 5,
      variant: 0,
      face: 2,
      instant: false,
    })
    expect(loader.loadedUrls[0]).toContain('98003003_merged.png')
    expect(s2.communicationChara?.active).toBe(true)
    expect(s2.communicationChara?.x).toBe(-256)
    expect(settleFns).toHaveLength(1)
    settleFns[0]?.()
    expect(runtime.getState().communicationChara?.transitioning).toBe(false)

    const back1 = await runtime.prevStep()
    expect(back1.communicationChara?.active).toBe(false)

    runtime.dispose()
    audio.dispose()
  })

  it('records a gap when arguments are missing', async () => {
    const loader = createMockLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = ['[communicationChara]', 'Next', '[k]', '[end]'].join('\n')
    runtime.loadParsedScript(parseScript(sample, 'JP', '0100000111'))

    const s1 = await runtime.nextStep()
    expect(s1.gaps.some((g) => g.command === 'communicationChara')).toBe(true)
    expect(s1.communicationChara?.active).toBe(false)

    runtime.dispose()
    audio.dispose()
  })
})
