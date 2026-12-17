import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController, StageMaskOptions } from '../core/types.ts'
import { parseMaskoutArgs } from './maskout.ts'

function createMockStage() {
  const calls: StageMaskOptions[] = []
  let settleFn: (() => void) | null = null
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
    startMask: vi.fn((opts: StageMaskOptions) => {
      calls.push(opts)
      if (opts.instant || opts.durationSec <= 0) {
        return { promise: Promise.resolve(), settleNow: () => {} }
      }
      let resolve!: () => void
      const promise = new Promise<void>((r) => {
        resolve = r
      })
      settleFn = resolve
      return { promise, settleNow: resolve }
    }),
    getMaskState: () => ({
      color: 0,
      alpha: 0,
      active: false,
      progress: 1,
    }),
    clearSceneAndOverlays: vi.fn(),
  }
  return { stage, calls, settle: () => settleFn?.() }
}

describe('[maskout] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('maskout')).toBe(true)
  })

  it('parses black, white, hex colors, and durations without clamping', () => {
    expect(parseMaskoutArgs(['black', '2.0'])).toEqual({
      color: 0x000000,
      toAlpha: 1,
      durationSec: 2,
      valid: true,
    })
    expect(parseMaskoutArgs(['white', '0.5'])).toEqual({
      color: 0xffffff,
      toAlpha: 1,
      durationSec: 0.5,
      valid: true,
    })
    expect(parseMaskoutArgs(['black', '4.0'])).toEqual({
      color: 0x000000,
      toAlpha: 1,
      durationSec: 4,
      valid: true,
    })
    expect(parseMaskoutArgs(['black', '0'])).toEqual({
      color: 0x000000,
      toAlpha: 1,
      durationSec: 0,
      valid: true,
    })
    expect(parseMaskoutArgs(['invalid', '1']).valid).toBe(false)
    expect(parseMaskoutArgs(['black', 'notanumber']).valid).toBe(false)
  })

  it('starts PixiStage mask tween from 0 to opaque and syncs with [wait mask]', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, calls, settle } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[maskout white 1.5]',
      '[wait mask]',
      '＠マシュ',
      '視界が真っ白に……！',
      '[k]',
    ].join('\n')
    runtime.loadParsedScript(parseScript(script, 'JP', '0100062711'))

    const stepPromise = runtime.nextStep()
    await Promise.resolve()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toEqual({
      color: 0xffffff,
      fromAlpha: 0,
      toAlpha: 1,
      durationSec: 1.5,
      instant: false,
    })

    settle()
    const state = await stepPromise
    expect(state.step).toBe(1)
    expect(state.dialogue.visible).toBe(true)

    runtime.dispose()
    audio.dispose()
  })

  it('snaps instantly during seekToStep and records gap on invalid args', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, calls } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[maskout black 2.0]',
      '[wait mask]',
      'A',
      '[k]',
      '[maskout bogus 1.0]',
      'B',
      '[k]',
    ].join('\n')
    runtime.loadParsedScript(parseScript(script, 'JP', 'test'))

    const state = await runtime.seekToStep(2)
    expect(calls[0].instant).toBe(true)
    expect(calls[0].toAlpha).toBe(1)
    expect(state.gaps.some((g) => g.command === 'maskout')).toBe(true)

    runtime.dispose()
    audio.dispose()
  })
})
