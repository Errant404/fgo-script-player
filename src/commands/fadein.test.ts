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
  StageFadeOptions,
  WaitHandle,
} from '../core/types.ts'

function createMockStage(): {
  stage: StageController
  calls: StageFadeOptions[]
  completeLastFade: () => void
} {
  const calls: StageFadeOptions[] = []
  let fadeState: FadeState = {
    color: 0x000000,
    alpha: 0,
    active: false,
    progress: 1,
    withFrameFade: false,
  }
  const bgState: BackgroundState = {
    bgId: null,
    fullWidth: false,
    transitioning: false,
    progress: 1,
  }
  let resolveCurrent: (() => void) | null = null

  const stage: StageController = {
    logicalWidth: 1024,
    logicalHeight: 576,
    setFullScreen: vi.fn(),
    setBackground: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    getBackgroundState: () => ({ ...bgState }),
    startFade(options: StageFadeOptions): WaitHandle {
      calls.push(options)
      const instant = options.instant || options.durationSec <= 0
      if (instant) {
        fadeState = {
          color: options.color,
          alpha: options.toAlpha,
          active: false,
          progress: 1,
          withFrameFade: options.withFrameFade ?? false,
        }
        resolveCurrent = null
        return { promise: Promise.resolve(), settleNow: () => {} }
      }

      fadeState = {
        color: options.color,
        alpha: options.fromAlpha ?? fadeState.alpha,
        active: true,
        progress: 0,
        withFrameFade: options.withFrameFade ?? false,
      }
      let settled = false
      let resolveFn!: () => void
      const promise = new Promise<void>((resolve) => {
        resolveFn = resolve
      })
      const finish = () => {
        if (settled) return
        settled = true
        fadeState = {
          color: options.color,
          alpha: options.toAlpha,
          active: false,
          progress: 1,
          withFrameFade: options.withFrameFade ?? false,
        }
        resolveFn()
      }
      resolveCurrent = finish
      return { promise, settleNow: finish }
    },
    waitFade: () => Promise.resolve(),
    getFadeState: () => ({ ...fadeState }),
    clearSceneAndOverlays: () => {
      fadeState = {
        color: 0x000000,
        alpha: 0,
        active: false,
        progress: 1,
        withFrameFade: false,
      }
    },
  }

  return {
    stage,
    calls,
    completeLastFade: () => resolveCurrent?.(),
  }
}

describe('[fadein] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('fadein')).toBe(true)
    expect(commandRegistry.get('fadein')?.name).toBe('fadein')
  })

  it('handles named colors (black, white) and 2-arg durations', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, calls, completeLastFade } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = ['[fadein black 1]', '[k]', '[fadein white 2.0]', '[k]'].join('\n')
    runtime.loadParsedScript(parseScript(sample, 'JP', '0100000010'))

    const s1 = await runtime.nextStep()
    expect(s1.pauseReason).toBe('k')
    expect(calls[0]).toEqual({
      color: 0x000000,
      fromAlpha: 1,
      toAlpha: 0,
      durationSec: 1,
      instant: false,
      withFrameFade: false,
    })
    expect(s1.fade.active).toBe(true)
    expect(s1.fade.alpha).toBe(1)

    completeLastFade()
    expect(runtime.getState().fade.alpha).toBe(0)
    expect(runtime.getState().fade.active).toBe(false)

    const s2 = await runtime.nextStep()
    expect(s2.pauseReason).toBe('k')
    expect(calls[1]).toEqual({
      color: 0xffffff,
      fromAlpha: 1,
      toAlpha: 0,
      durationSec: 2,
      instant: false,
      withFrameFade: false,
    })

    runtime.dispose()
    audio.dispose()
  })

  it('handles 6-digit hex, 8-digit RGBA hex, 3-arg forms, and withFrameFadein', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, calls } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      '[fadein 800000 1.0]',
      '[fadein FF000080 0.2]',
      '[fadein black 0.5 1.0]',
      '[fadein white 1.0 withFrameFadein]',
    ].join('\n')
    runtime.loadParsedScript(parseScript(sample, 'JP', '0500010220'))

    await runtime.nextStep()
    expect(calls[0]).toMatchObject({
      color: 0x800000,
      fromAlpha: 1,
      toAlpha: 0,
      durationSec: 1,
      withFrameFade: false,
    })

    await runtime.nextStep()
    expect(calls[1].color).toBe(0xff0000)
    expect(calls[1].fromAlpha).toBeCloseTo(0x80 / 255, 5)
    expect(calls[1].toAlpha).toBe(0)
    expect(calls[1].durationSec).toBe(0.2)

    await runtime.nextStep()
    expect(calls[2]).toMatchObject({
      color: 0x000000,
      fromAlpha: 1,
      toAlpha: 0,
      durationSec: 0.5,
      withFrameFade: false,
    })

    await runtime.nextStep()
    expect(calls[3]).toMatchObject({
      color: 0xffffff,
      fromAlpha: 1,
      toAlpha: 0,
      durationSec: 1,
      withFrameFade: true,
    })

    runtime.dispose()
    audio.dispose()
  })

  it('handles 1-arg immediate reveal, 0-duration, and invalid color typo gracefully', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, calls } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      '[fadein black]',
      '[fadein white 0]',
      '[fadein D]',
    ].join('\n')
    runtime.loadParsedScript(parseScript(sample, 'JP', '9120010220'))

    const s1 = await runtime.nextStep()
    expect(calls[0]).toMatchObject({
      color: 0x000000,
      fromAlpha: 1,
      toAlpha: 0,
      durationSec: 0,
    })
    expect(s1.fade.alpha).toBe(0)
    expect(s1.fade.active).toBe(false)

    await runtime.nextStep()
    expect(calls[1]).toMatchObject({
      color: 0xffffff,
      fromAlpha: 1,
      toAlpha: 0,
      durationSec: 0,
    })

    const s3 = await runtime.nextStep()
    expect(calls).toHaveLength(2)
    expect(s3.gaps.some((g) => g.command === 'fadein' && g.raw === '[fadein D]')).toBe(
      true,
    )

    runtime.dispose()
    audio.dispose()
  })

  it('executes inline [fadein] inside dialogue lines and snaps during seek', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, calls } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      '[fadein black 1.0]',
      '[k]',
      'そうだ。[fadein black 0.5]いっそオルタになるのはどうかな？',
      '[k]',
    ].join('\n')
    runtime.loadParsedScript(parseScript(sample, 'JP', '0400070810'))

    const state = await runtime.seekToStep(2)
    // Step 1 ran with instant=true (seek fast-forward), Step 2 ran live (instant=false)
    expect(calls[0]?.instant).toBe(true)
    expect(calls[1]).toMatchObject({
      color: 0x000000,
      fromAlpha: 1,
      toAlpha: 0,
      durationSec: 0.5,
      instant: false,
    })
    expect(state.dialogue.visible).toBe(true)

    runtime.dispose()
    audio.dispose()
  })
})
