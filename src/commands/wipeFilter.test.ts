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
  WipeState,
} from '../core/types.ts'
import { resolveWipePatternId } from '../renderer/WipeOverlay.ts'
import { parseWipeFilterArgs, WIPE_FILTER_PATTERNS } from './wipeFilter.ts'

function createMockStage() {
  let wipeState: WipeState = {
    active: false,
    pattern: null,
    range: 0,
    softness: 0,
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

  const stage: StageController = {
    logicalWidth: 1024,
    logicalHeight: 576,
    setFullScreen: vi.fn(),
    setBackground: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    getBackgroundState: () => ({ ...bgState }),
    startFade: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    waitFade: vi.fn(() => Promise.resolve()),
    getFadeState: () => ({ ...fadeState }),
    setWipeFilter: vi.fn((pattern: string, range: number, softness: number) => {
      const clampedRange = Math.max(0, Math.min(1, range))
      const clampedSoftness = Math.max(0, softness)
      const active = clampedRange > 0
      wipeState = {
        active,
        pattern: active ? pattern : null,
        range: clampedRange,
        softness: clampedSoftness,
      }
    }),
    clearWipe: vi.fn(() => {
      wipeState = { active: false, pattern: null, range: 0, softness: 0 }
    }),
    getWipeState: () => ({ ...wipeState }),
    clearSceneAndOverlays: vi.fn(() => {
      wipeState = { active: false, pattern: null, range: 0, softness: 0 }
    }),
  }

  return { stage }
}

describe('[wipeFilter] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('wipeFilter')).toBe(true)
    expect(commandRegistry.get('wipeFilter')?.name).toBe('wipeFilter')
  })

  it('parses all JP-corpus wipeFilter argument forms and rejects malformed inputs', () => {
    expect(parseWipeFilterArgs([])).toBeNull()
    expect(parseWipeFilterArgs(['cinema', '0.5'])).toBeNull()
    expect(parseWipeFilterArgs(['cinema', 'abc', '0'])).toBeNull()

    expect(parseWipeFilterArgs(['cinema', '0.5', '0'])).toEqual({
      pattern: 'cinema',
      range: 0.5,
      softness: 0,
    })
    expect(parseWipeFilterArgs(['circleIn', '0.6', '1'])).toEqual({
      pattern: 'circleIn',
      range: 0.6,
      softness: 1,
    })
    expect(parseWipeFilterArgs(['openEye', '0.2', '1.0'])).toEqual({
      pattern: 'openEye',
      range: 0.2,
      softness: 1,
    })
    expect(parseWipeFilterArgs(['rightToLeft', '0.28', '0.4'])).toEqual({
      pattern: 'rightToLeft',
      range: 0.28,
      softness: 0.4,
    })
    expect(parseWipeFilterArgs(['moza', '0.3', '2.0'])).toEqual({
      pattern: 'moza',
      range: 0.3,
      softness: 2,
    })
  })

  it('maps every JP-corpus wipe pattern name to a distinct shader ID', () => {
    const ids = new Set(WIPE_FILTER_PATTERNS.map((p) => resolveWipePatternId(p)))
    expect(ids.size).toBe(WIPE_FILTER_PATTERNS.length)
  })

  it('applies persistent wipe state, supports replacement, and resets cleanly on rollback', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      'Before wipe',
      '[k]',
      '[wipeFilter circleIn 0.6 1]',
      'During circleIn',
      '[k]',
      '[wipeFilter cinema 0.5 0]',
      'During cinema',
      '[k]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100000011'))

    const s1 = await runtime.nextStep()
    expect(s1.wipe).toEqual({ active: false, pattern: null, range: 0, softness: 0 })

    const s2 = await runtime.nextStep()
    expect(s2.wipe).toEqual({
      active: true,
      pattern: 'circleIn',
      range: 0.6,
      softness: 1,
    })

    const s3 = await runtime.nextStep()
    expect(s3.wipe).toEqual({
      active: true,
      pattern: 'cinema',
      range: 0.5,
      softness: 0,
    })

    // Rolling back to step 2 restores circleIn; step 1 clears wipe completely.
    const back2 = await runtime.prevStep()
    expect(back2.wipe).toEqual({
      active: true,
      pattern: 'circleIn',
      range: 0.6,
      softness: 1,
    })

    const back1 = await runtime.prevStep()
    expect(back1.wipe).toEqual({ active: false, pattern: null, range: 0, softness: 0 })

    runtime.dispose()
    audio.dispose()
  })

  it('records a gap for malformed [wipeFilter] arguments without throwing', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = ['[wipeFilter cinema]', 'Next', '[k]', '[end]'].join('\n')
    runtime.loadParsedScript(parseScript(sample, 'JP', '0100060620'))

    const s1 = await runtime.nextStep()
    expect(s1.gaps.some((g) => g.command === 'wipeFilter')).toBe(true)
    expect(s1.wipe.active).toBe(false)

    runtime.dispose()
    audio.dispose()
  })
})
