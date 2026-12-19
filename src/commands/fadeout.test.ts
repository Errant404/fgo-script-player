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
  settleLatestFade: () => void
} {
  const calls: StageFadeOptions[] = []
  let fadeState: FadeState = {
    color: 0x000000,
    alpha: 0,
    active: false,
    progress: 1,
    withFrameFade: false,
  }
  let resolveLatest: (() => void) | null = null

  const bgState: BackgroundState = {
    bgId: null,
    fullWidth: false,
    transitioning: false,
    progress: 1,
  }

  const stage: StageController = {
    logicalWidth: 1024,
    logicalHeight: 576,
    setFullScreen: vi.fn(),
    setBackground: () => ({ promise: Promise.resolve(), settleNow: () => {} }),
    getBackgroundState: () => ({ ...bgState }),
    startFade(options: StageFadeOptions): WaitHandle {
      calls.push(options)
      const isInstant = Boolean(options.instant) || options.durationSec <= 0
      if (isInstant) {
        fadeState = {
          color: options.color,
          alpha: options.toAlpha,
          active: false,
          progress: 1,
          withFrameFade: Boolean(options.withFrameFade),
        }
        return { promise: Promise.resolve(), settleNow: () => {} }
      }

      fadeState = {
        color: options.color,
        alpha: options.fromAlpha ?? 0,
        active: true,
        progress: 0,
        withFrameFade: Boolean(options.withFrameFade),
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
          withFrameFade: Boolean(options.withFrameFade),
        }
        resolveFn()
      }
      resolveLatest = finish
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
      resolveLatest = null
    },
  }

  return {
    stage,
    calls,
    settleLatestFade: () => resolveLatest?.(),
  }
}

describe('[fadeout] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('fadeout')).toBe(true)
    expect(commandRegistry.get('fadeout')?.name).toBe('fadeout')
  })

  it('handles standard named colors (black, white) and 6-digit hex colors', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, calls } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      '[fadeout black 1]',
      '[fadeout white 1.0]',
      '[fadeout dc143c 1.2]',
      '[fadeout black 7.0]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100000010'))

    await runtime.nextStep()
    await runtime.nextStep()
    await runtime.nextStep()
    await runtime.nextStep()

    expect(calls).toEqual([
      { color: 0x000000, fromAlpha: 0, toAlpha: 1, durationSec: 1, instant: false, withFrameFade: false },
      { color: 0xffffff, fromAlpha: 0, toAlpha: 1, durationSec: 1, instant: false, withFrameFade: false },
      { color: 0xdc143c, fromAlpha: 0, toAlpha: 1, durationSec: 1.2, instant: false, withFrameFade: false },
      { color: 0x000000, fromAlpha: 0, toAlpha: 1, durationSec: 7.0, instant: false, withFrameFade: false },
    ])

    runtime.dispose()
    audio.dispose()
  })

  it('parses 8-digit RGBA hex (FF000080), 3-arg target alpha, and withFrameFadeout', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, calls } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      '[fadeout FF000080 0.2]',
      '[fadeout black 0.1 1.0]',
      '[fadeout white 1.0 withFrameFadeout]',
      '[fadeout black 0]',
      '[fadeout white]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0500010220'))

    for (let i = 0; i < 5; i++) {
      await runtime.nextStep()
    }

    expect(calls[0].color).toBe(0xff0000)
    expect(calls[0].toAlpha).toBeCloseTo(0x80 / 255, 5)
    expect(calls[0].durationSec).toBe(0.2)
    expect(calls[0].withFrameFade).toBe(false)

    expect(calls[1]).toEqual({
      color: 0x000000,
      fromAlpha: 0,
      toAlpha: 1.0,
      durationSec: 0.1,
      instant: false,
      withFrameFade: false,
    })

    expect(calls[2]).toEqual({
      color: 0xffffff,
      fromAlpha: 0,
      toAlpha: 1,
      durationSec: 1.0,
      instant: false,
      withFrameFade: true,
    })

    expect(calls[3]).toEqual({
      color: 0x000000,
      fromAlpha: 0,
      toAlpha: 1,
      durationSec: 0,
      instant: false,
      withFrameFade: false,
    })

    expect(calls[4]).toEqual({
      color: 0xffffff,
      fromAlpha: 0,
      toAlpha: 1,
      durationSec: 0,
      instant: false,
      withFrameFade: false,
    })

    runtime.dispose()
    audio.dispose()
  })

  it('executes inline [fadeout] inside dialogue and snaps during instant seek', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, calls } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      '＠牙の氏族たち',
      'ここにいたら潰され、[fadeout black 0.2]ぎゃっ！？',
      '[k]',
      '[fadeout white 1.0]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0300091810'))

    // Seek directly to step 2: step 1 (inline fadeout) runs with instant=true, step 2 runs live
    const state = await runtime.seekToStep(2)
    expect(state.step).toBe(2)
    expect(calls.length).toBe(2)
    expect(calls[0]).toMatchObject({ color: 0x000000, durationSec: 0.2, instant: true })
    expect(calls[1]).toMatchObject({ color: 0xffffff, durationSec: 1.0, instant: false })

    runtime.dispose()
    audio.dispose()
  })

  it('records a gap without throwing on invalid color or duration', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, calls } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = ['[fadeout notacolor 1.0]', '[fadeout black abc]'].join('\n')
    runtime.loadParsedScript(parseScript(sample, 'JP', '0100000010'))

    await runtime.nextStep()
    const state = await runtime.nextStep()
    expect(calls).toHaveLength(0)
    expect(state.gaps).toHaveLength(2)

    runtime.dispose()
    audio.dispose()
  })
})
