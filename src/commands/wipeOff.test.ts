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
      const active = clampedRange > 0
      wipeState = {
        active,
        pattern: active ? pattern : null,
        range: clampedRange,
        softness: Math.max(0, softness),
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

describe('[wipeOff] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('wipeOff')).toBe(true)
    expect(commandRegistry.get('wipeOff')?.name).toBe('wipeOff')
  })

  it('clears an active [wipeFilter] overlay and restores it cleanly on rollback', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      '[wipeFilter cinema 0.5 0]',
      'Line inside cinema bars',
      '[k]',
      '[wipeOff]',
      'Line after wipeOff',
      '[k]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0300000610'))

    const s1 = await runtime.nextStep()
    expect(s1.wipe).toEqual({
      active: true,
      pattern: 'cinema',
      range: 0.5,
      softness: 0,
    })

    const s2 = await runtime.nextStep()
    expect(s2.wipe).toEqual({
      active: false,
      pattern: null,
      range: 0,
      softness: 0,
    })
    expect(stage.clearWipe).toHaveBeenCalled()

    const back1 = await runtime.prevStep()
    expect(back1.wipe).toEqual({
      active: true,
      pattern: 'cinema',
      range: 0.5,
      softness: 0,
    })

    runtime.dispose()
    audio.dispose()
  })

  it('is an idempotent no-op when no wipe overlay is active', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = ['[wipeOff]', 'Plain scene', '[k]', '[end]'].join('\n')
    runtime.loadParsedScript(parseScript(sample, 'JP', '0100000011'))

    const s1 = await runtime.nextStep()
    expect(s1.wipe).toEqual({
      active: false,
      pattern: null,
      range: 0,
      softness: 0,
    })
    expect(s1.gaps).toHaveLength(0)

    runtime.dispose()
    audio.dispose()
  })
})
