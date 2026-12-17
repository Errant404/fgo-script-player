import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { ShakeState, StageController } from '../core/types.ts'

function createShakeMockStage() {
  let shakeState: ShakeState = {
    active: false,
    cycleSec: 0,
    xAmp: 0,
    yAmp: 0,
    durationSec: 0,
    offsetX: 0,
    offsetY: 0,
  }
  let activeResolve: (() => void) | null = null
  const stopSpy = vi.fn(() => {
    if (activeResolve) {
      const r = activeResolve
      activeResolve = null
      r()
    }
    shakeState = {
      active: false,
      cycleSec: 0,
      xAmp: 0,
      yAmp: 0,
      durationSec: 0,
      offsetX: 0,
      offsetY: 0,
    }
  })

  const stage: StageController = {
    logicalWidth: 1024,
    logicalHeight: 576,
    setFullScreen: vi.fn(),
    setBackground: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    getBackgroundState: () => ({
      bgId: null,
      fullWidth: false,
      transitioning: false,
      progress: 1,
    }),
    startFade: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    waitFade: vi.fn(() => Promise.resolve()),
    getFadeState: () => ({
      color: 0,
      alpha: 0,
      active: false,
      progress: 1,
      withFrameFade: false,
    }),
    startShake(opts) {
      shakeState = {
        active: true,
        cycleSec: opts.cycleSec,
        xAmp: opts.xAmp,
        yAmp: opts.yAmp,
        durationSec: opts.durationSec,
        offsetX: opts.xAmp,
        offsetY: opts.yAmp,
      }
      if (opts.durationSec <= 0) {
        return { promise: Promise.resolve(), settleNow: stopSpy }
      }
      const promise = new Promise<void>((r) => {
        activeResolve = r
      })
      return { promise, settleNow: stopSpy }
    },
    stopShake: stopSpy,
    getShakeState: () => ({ ...shakeState }),
    clearSceneAndOverlays: vi.fn(() => {
      stopSpy()
    }),
  }

  return { stage, stopSpy, getShakeState: () => shakeState }
}

describe('[shakeStop] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('shakeStop')).toBe(true)
  })

  it('stops an active indefinite [shake ... 0] and restores (0, 0) cleanly', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, stopSpy, getShakeState } = createShakeMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[shake 0.05 0 5 0]',
      '＠マシュ',
      '揺れています！',
      '[k]',
      '[shakeStop]',
      '＠マシュ',
      '収まりました。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0100030421'))

    await runtime.nextStep()
    expect(getShakeState().active).toBe(true)
    expect(getShakeState().offsetY).toBe(5)

    await runtime.nextStep()
    expect(stopSpy).toHaveBeenCalled()
    expect(getShakeState().active).toBe(false)
    expect(getShakeState().offsetX).toBe(0)
    expect(getShakeState().offsetY).toBe(0)

    // Rollback to step 1 restores active continuous shake.
    await runtime.prevStep()
    expect(getShakeState().active).toBe(true)

    runtime.dispose()
    audio.dispose()
  })

  it('handles inline [shakeStop] and rare trailing-arg typos without gaps', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, getShakeState } = createShakeMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[shake 0.05 1 1 0]',
      'テスト[shakeStop]完了',
      '[k]',
      '[shake 0.05 1 1 0]',
      '[shakeStop 0.05 1 1 0]',
      '次の行',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0300012210'))

    const s1 = await runtime.nextStep()
    expect(getShakeState().active).toBe(false)
    expect(s1.dialogue.rawText).toBe('テスト完了')

    const s2 = await runtime.nextStep()
    expect(getShakeState().active).toBe(false)
    expect(s2.gaps.filter((g) => g.command === 'shakeStop')).toEqual([])

    runtime.dispose()
    audio.dispose()
  })
})
