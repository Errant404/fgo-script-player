import { describe, expect, it } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import { EffectOverlay } from '../renderer/layers/Effect.ts'
import { parseEffectStopArgs } from './effectStop.ts'

function createEffectStage() {
  const overlay = new EffectOverlay(1024, 576)
  const stage: StageController = {
    logicalWidth: 1024,
    logicalHeight: 576,
    setFullScreen: () => {},
    setBackground: () => ({ promise: Promise.resolve(), settleNow: () => {} }),
    getBackgroundState: () => ({
      bgId: null,
      fullWidth: false,
      transitioning: false,
      progress: 1,
    }),
    startFade: () => ({ promise: Promise.resolve(), settleNow: () => {} }),
    waitFade: () => Promise.resolve(),
    getFadeState: () => ({
      color: 0,
      alpha: 0,
      active: false,
      progress: 1,
      withFrameFade: false,
    }),
    playEffect: (opts) => overlay.play(opts),
    stopEffect: (name) => overlay.stop(name),
    destroyEffect: (name) => overlay.destroyEffect(name),
    getEffectsState: () => overlay.getActiveEffects(),
    clearSceneAndOverlays: () => overlay.clear(),
  }
  return { stage, overlay }
}

describe('[effectStop] command', () => {
  it('registers automatically under effectStop and parses 0/1/2/3-arg forms', () => {
    expect(commandRegistry.get('effectStop')).toBeDefined()
    expect(parseEffectStopArgs([])).toBeUndefined()
    expect(parseEffectStopArgs(['  '])).toBeUndefined()
    expect(parseEffectStopArgs(['bit_talk_06'])).toBe('bit_talk_06')
    expect(parseEffectStopArgs(['bit_talk_41', '0,30'])).toBe('bit_talk_41')
    expect(parseEffectStopArgs(['bit_talk_blood_stay', '0,0', 'H'])).toBe(
      'bit_talk_blood_stay',
    )
  })

  it('stops only the named looping effect while keeping other active effects running', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, overlay } = createEffectStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[effect bit_talk_snowstorm_01]',
      '[effect bit_talk_06]',
      '＠マシュ',
      '吹雪とオーラが出ています。',
      '[k]',
      '[effectStop bit_talk_06]',
      '＠マシュ',
      'オーラだけ止まりました。',
      '[k]',
      '[effectStop]',
      '＠マシュ',
      'すべて止まりました。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0100001111'))

    await runtime.nextStep()
    expect(overlay.getActiveEffects().map((e) => e.name)).toEqual([
      'bit_talk_snowstorm_01',
      'bit_talk_06',
    ])

    await runtime.nextStep()
    expect(overlay.getActiveEffects().map((e) => e.name)).toEqual([
      'bit_talk_snowstorm_01',
    ])

    await runtime.nextStep()
    expect(overlay.getActiveEffects()).toEqual([])
    expect(runtime.getState().gaps).toHaveLength(2)
    expect(runtime.getState().gaps.every((g) => g.level === 'degraded')).toBe(true)

    // Rollback to step 1 restores both active looping effects deterministically.
    await runtime.prevStep()
    expect(overlay.getActiveEffects().map((e) => e.name)).toEqual([
      'bit_talk_snowstorm_01',
    ])
    await runtime.prevStep()
    expect(overlay.getActiveEffects().map((e) => e.name)).toEqual([
      'bit_talk_snowstorm_01',
      'bit_talk_06',
    ])

    overlay.destroy()
    runtime.dispose()
    audio.dispose()
  })

  it('handles 2-arg/3-arg trailing tokens and inline [effectStop] with zero gaps', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, overlay } = createEffectStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[effect bit_talk_41 0,30]',
      '[effect bit_talk_blood_stay 0,0 H]',
      '[effect bit_talk_42]',
      '＠マシュ',
      '開始。[k]',
      '[effectStop bit_talk_41 0,30]',
      '[effectStop bit_talk_blood_stay 0,0 H]',
      '＠マシュ',
      '途中で停止。[effectStop bit_talk_42]完了！[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0300121940'))
    await runtime.nextStep()
    expect(overlay.getActiveEffects()).toHaveLength(3)

    await runtime.nextStep()
    expect(overlay.getActiveEffects()).toEqual([])
    expect(runtime.getState().gaps).toHaveLength(3)
    expect(runtime.getState().gaps.every((g) => g.level === 'degraded')).toBe(true)

    overlay.destroy()
    runtime.dispose()
    audio.dispose()
  })

  it('settles a pending one-shot effect wait handle when stopped early', async () => {
    const { overlay } = createEffectStage()
    const handle = overlay.play({ name: 'bit_talk_14', instant: false })
    let resolved = false
    void handle.promise.then(() => {
      resolved = true
    })

    expect(overlay.getActiveEffects()).toHaveLength(1)
    overlay.stop('bit_talk_14')
    await handle.promise
    expect(resolved).toBe(true)
    expect(overlay.getActiveEffects()).toEqual([])

    overlay.destroy()
  })
})
