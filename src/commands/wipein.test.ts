import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type {
  BackgroundState,
  FadeState,
  StageController,
  StageWipeOptions,
  WaitHandle,
  WipeState,
} from '../core/types.ts'
import { hasWipePattern, resolveWipePatternId } from '../renderer/layers/Wipe.ts'
import { parseWipeInArgs } from './wipein.ts'

function createMockStage() {
  const calls: StageWipeOptions[] = []
  let wipeState: WipeState = {
    active: false,
    pattern: null,
    range: 0,
    softness: 0,
    direction: null,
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
    startWipe: vi.fn((options: StageWipeOptions): WaitHandle => {
      calls.push(options)
      const isOut = options.direction === 'out'
      const isInstant = Boolean(options.instant) || options.durationSec <= 0
      if (isInstant) {
        wipeState = {
          active: isOut,
          pattern: isOut ? options.pattern : null,
          range: isOut ? 1 : 0,
          softness: options.softness ?? 1,
          direction: options.direction,
          transitioning: false,
          progress: 1,
        }
        return { promise: Promise.resolve(), settleNow: () => {} }
      }
      wipeState = {
        active: true,
        pattern: options.pattern,
        range: isOut ? 0 : 1,
        softness: options.softness ?? 1,
        direction: options.direction,
        transitioning: true,
        progress: 0,
      }
      let resolveFn!: () => void
      const promise = new Promise<void>((resolve) => {
        resolveFn = resolve
      })
      const settleNow = () => {
        wipeState = {
          active: isOut,
          pattern: isOut ? options.pattern : null,
          range: isOut ? 1 : 0,
          softness: options.softness ?? 1,
          direction: options.direction,
          transitioning: false,
          progress: 1,
        }
        resolveFn()
      }
      settleFns.push(settleNow)
      return { promise, settleNow }
    }),
    getWipeState: () => ({ ...wipeState }),
    clearWipe: vi.fn(() => {
      wipeState = {
        active: false,
        pattern: null,
        range: 0,
        softness: 0,
        direction: null,
        transitioning: false,
        progress: 1,
      }
    }),
    clearSceneAndOverlays: vi.fn(() => {
      wipeState = {
        active: false,
        pattern: null,
        range: 0,
        softness: 0,
        direction: null,
        transitioning: false,
        progress: 1,
      }
    }),
  }

  return { stage, calls, settleFns }
}

describe('[wipein] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('wipein')).toBe(true)
    expect(commandRegistry.get('wipein')?.name).toBe('wipein')
  })

  it('parses 2-arg, 3-arg, 4-arg, and zero-duration forms without artificial caps', () => {
    expect(parseWipeInArgs([])).toBeNull()
    expect(parseWipeInArgs(['circleIn', '1.5', '2'])).toEqual({
      pattern: 'circleIn',
      durationSec: 1.5,
      softness: 2,
    })
    expect(parseWipeInArgs(['circleIn', '1.5'])).toEqual({
      pattern: 'circleIn',
      durationSec: 1.5,
      softness: 1,
    })
    expect(parseWipeInArgs(['leftToRight', '0', '1'])).toEqual({
      pattern: 'leftToRight',
      durationSec: 0,
      softness: 1,
    })
    expect(parseWipeInArgs(['circleIn', '7.0', '1'])).toEqual({
      pattern: 'circleIn',
      durationSec: 7,
      softness: 1,
    })
    expect(parseWipeInArgs(['rectangleStripRightToLeft', '0.5', '1', '1.0'])).toEqual({
      pattern: 'rectangleStripRightToLeft',
      durationSec: 0.5,
      softness: 1,
    })
  })

  it('recognizes all 83 JP/NA asset_storage.json Wipe/ names without unknown fallback', () => {
    const assetStorageWipes = [
      'V', 'animal', 'animalCross', 'blackFire', 'checkLeft', 'checkLeftSmall',
      'checkRight', 'checkRightSmall', 'cinema', 'circleIn', 'circleOut', 'clash',
      'crossStripe', 'cutAcross', 'cutSide', 'cutVer', 'damage', 'diaOut',
      'downToUp', 'fire', 'gunya', 'gunyaTuyo', 'guruguru', 'heartOut',
      'heartOutBig', 'heartOutSmall', 'leftDownToRightUp', 'leftToRight',
      'leftUpToRightDown', 'lineAcross', 'lineAcrossBig', 'loveHeartIn',
      'loveHeartOut', 'magic', 'mezo', 'moya', 'moza', 'mozaFade', 'noise',
      'noiseUzumaki', 'openEye', 'paper', 'polka01', 'polka02', 'polka03',
      'polka04', 'polka05', 'polka06', 'rectangleStripDownToUp',
      'rectangleStripLeftToRight', 'rectangleStripRightToLeft',
      'rectangleStripUpToDown', 'rightDownToLeftUp', 'rightToLeft',
      'rightUpToLeftDown', 'rollFlashRight', 'rollLeft', 'rollRight',
      'sazanami', 'sideBlind', 'sideStripe', 'simpleHeartIn', 'simpleHeartOut',
      'square', 'squareDia', 'testCut', 'unCheckLeft', 'unCheckLeftSmall',
      'unCheckRight', 'unCheckRightSmall', 'unGuruguru', 'unSquare',
      'unSquareDia', 'unV', 'upToDown', 'uzumaki', 'uzumakiBig', 'verBlind',
      'verStripe', 'windLeft', 'windRight', 'windmill', 'wormEaten',
    ]
    for (const name of assetStorageWipes) {
      expect(hasWipePattern(name)).toBe(true)
    }
    expect(resolveWipePatternId('wormEaten')).toBe(43)
    expect(resolveWipePatternId('checkLeft')).toBe(30)
    expect(resolveWipePatternId('sideStripe')).toBe(34)
    expect(resolveWipePatternId('V')).toBe(28)
  })

  it('resolves wipein-only pattern aliases on WipeOverlay', () => {
    expect(resolveWipePatternId('rectangleRightToLeft')).toBe(5)
    expect(resolveWipePatternId('windRight')).toBe(5)
    expect(resolveWipePatternId('polka02')).toBe(11)
  })

  it('drives direction=in on PixiStage, syncs with [wait wipe], and snaps on instant seek', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, calls, settleFns } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      '[wipeout circleIn 1.0 2]',
      '[k]',
      '[wipein circleIn 1.5 2]',
      'Revealed scene',
      '[k]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100000011'))

    // seekToStep(2) snaps step 1 (wipeout) instantly and runs step 2 (wipein) live.
    const s2 = await runtime.seekToStep(2)
    expect(calls).toHaveLength(2)
    expect(calls[0]?.direction).toBe('out')
    expect(calls[0]?.instant).toBe(true)
    expect(calls[1]?.direction).toBe('in')
    expect(calls[1]?.instant).toBe(false)
    expect(calls[1]?.durationSec).toBe(1.5)
    expect(calls[1]?.softness).toBe(2)
    expect(s2.wipe.active).toBe(true)
    expect(s2.wipe.transitioning).toBe(true)
    expect(settleFns).toHaveLength(1)
    settleFns[0]?.()
    expect(runtime.getState().wipe.active).toBe(false)
    expect(runtime.getState().wipe.range).toBe(0)

    runtime.dispose()
    audio.dispose()
  })

  it('supports inline [wipein] inside dialogue and records gap on missing pattern', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, calls } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      'マスター。[wipein openEye 1.0 1.0]',
      '[k]',
      '[wipein]',
      'After gap',
      '[k]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '9190010210'))

    await runtime.nextStep({ instant: true })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.pattern).toBe('openEye')
    expect(calls[0]?.direction).toBe('in')

    const s2 = await runtime.nextStep({ instant: true })
    expect(s2.gaps.some((g) => g.command === 'wipein')).toBe(true)

    runtime.dispose()
    audio.dispose()
  })
})
