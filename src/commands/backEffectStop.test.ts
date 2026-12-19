import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import { EffectOverlay } from '../renderer/layers/Effect.ts'

function createRealEffectStage() {
  const overlay = new EffectOverlay(1024, 576)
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
    playEffect: (opts) => overlay.play(opts),
    stopEffect: (name, foreground, slot, background) =>
      overlay.stop(name, foreground, slot, background),
    destroyEffect: (name, foreground, slot, background) =>
      overlay.destroyEffect(name, foreground, slot, background),
    getEffectsState: () => overlay.getActiveEffects(),
    clearSceneAndOverlays: () => overlay.clear(),
  }
  return { stage, overlay }
}

describe('[backEffectStop]', () => {
  it('auto-registers in the command registry', () => {
    expect(commandRegistry.has('backEffectStop')).toBe(true)
  })

  it('stops only the named background-plane effect while preserving normal, foreground, and other background effects', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, overlay } = createRealEffectStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const raw = [
      '[backEffect bit_talk_sakura01]',
      '[backEffect bit_talk_lightning_01t]',
      '[effect bit_talk_sakura01]',
      '[fowardEffect bit_talk_sakura01]',
      '＠マシュ',
      'ステップ1。[k]',
      '[backEffectStop bit_talk_sakura01 0.3]',
      '＠マシュ',
      'ステップ2。[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(raw, 'JP', '9400370120'))
    await runtime.nextStep()

    const step1Fx = overlay.getActiveEffects()
    expect(step1Fx.filter((e) => e.background).map((e) => e.name).sort()).toEqual([
      'bit_talk_lightning_01t',
      'bit_talk_sakura01',
    ])
    expect(step1Fx.filter((e) => !e.background && !e.foreground)).toHaveLength(1)
    expect(step1Fx.filter((e) => e.foreground)).toHaveLength(1)

    // Step 2: 2-arg `[backEffectStop bit_talk_sakura01 0.3]` stops ONLY background sakura01
    await runtime.nextStep()
    const step2Fx = overlay.getActiveEffects()
    expect(step2Fx.filter((e) => e.background).map((e) => e.name)).toEqual([
      'bit_talk_lightning_01t',
    ])
    expect(step2Fx.filter((e) => !e.background && !e.foreground)).toHaveLength(1)
    expect(step2Fx.filter((e) => e.foreground)).toHaveLength(1)
    expect(
      runtime
        .getState()
        .gaps.every((g) => g.level === 'degraded'),
    ).toBe(true)
    expect(runtime.getState().gaps).toHaveLength(4)

    // Rollback to step 1 restores both background effects deterministically
    await runtime.prevStep()
    expect(runtime.getState().step).toBe(1)
    expect(
      overlay
        .getActiveEffects()
        .filter((e) => e.background)
        .map((e) => e.name)
        .sort(),
    ).toEqual(['bit_talk_lightning_01t', 'bit_talk_sakura01'])

    audio.stopAll()
    overlay.destroy()
  })

  it('0-arg [backEffectStop] stops all background effects without affecting normal or foreground planes', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, overlay } = createRealEffectStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const raw = [
      '[backEffect bit_talk_sakura01]',
      '[backEffect bit_talk_snowstorm_02]',
      '[effect bit_talk_snowstorm_02]',
      '[fowardEffect bit_talk_sakura01]',
      '＠マシュ',
      'ステップ1。[k]',
      '[backEffectStop]',
      '＠マシュ',
      'ステップ2。[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(raw, 'JP', '0100062110'))
    await runtime.nextStep()
    expect(overlay.getActiveEffects().filter((e) => e.background)).toHaveLength(2)

    await runtime.nextStep()
    expect(overlay.getActiveEffects().filter((e) => e.background)).toHaveLength(0)
    expect(overlay.getActiveEffects().filter((e) => !e.background && !e.foreground)).toHaveLength(1)
    expect(overlay.getActiveEffects().filter((e) => e.foreground)).toHaveLength(1)

    // Idempotent when called again with no active background effects
    overlay.stop(undefined, false, undefined, true)
    expect(overlay.getActiveEffects().filter((e) => e.background)).toHaveLength(0)

    audio.stopAll()
    overlay.destroy()
  })
})
