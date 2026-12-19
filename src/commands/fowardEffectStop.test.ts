import { describe, expect, it } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import { EffectOverlay } from '../renderer/layers/Effect.ts'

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
    stopEffect: (name, foreground) => overlay.stop(name, foreground),
    destroyEffect: (name, foreground) => overlay.destroyEffect(name, foreground),
    getEffectsState: () => overlay.getActiveEffects(),
    clearSceneAndOverlays: () => overlay.clear(),
  }
  return { stage, overlay }
}

describe('[fowardEffectStop] command', () => {
  it('registers automatically under exact FGO spelling fowardEffectStop', () => {
    expect(commandRegistry.get('fowardEffectStop')).toBeDefined()
  })

  it('stops only targeted foreground effects while preserving normal [effect] layer and supporting rollback', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, overlay } = createEffectStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[effect bit_sepia01]',
      '[fowardEffect bit_talk_36 1]',
      '[fowardEffect bit_talk_41]',
      '＠マシュ',
      '前面エフェクト2種と背面セピア。[k]',
      '[fowardEffectStop bit_talk_36]',
      '＠マシュ',
      'オーラだけ停止。[k]',
      '[fowardEffectStop]',
      '＠マシュ',
      '前面を全停止、背面セピアは維持。[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0100000841'))

    await runtime.nextStep()
    expect(overlay.getActiveEffects().map((e) => `${e.name}:${e.foreground}`)).toEqual([
      'bit_sepia01:false',
      'bit_talk_36:true',
      'bit_talk_41:true',
    ])

    await runtime.nextStep()
    expect(overlay.getActiveEffects().map((e) => `${e.name}:${e.foreground}`)).toEqual([
      'bit_sepia01:false',
      'bit_talk_41:true',
    ])

    await runtime.nextStep()
    expect(overlay.getActiveEffects().map((e) => `${e.name}:${e.foreground}`)).toEqual([
      'bit_sepia01:false',
    ])
    expect(runtime.getState().gaps).toHaveLength(3)
    expect(runtime.getState().gaps.every((g) => g.level === 'degraded')).toBe(true)

    // Rollback restores foreground effects deterministically.
    await runtime.prevStep()
    expect(overlay.getActiveEffects().map((e) => `${e.name}:${e.foreground}`)).toEqual([
      'bit_sepia01:false',
      'bit_talk_41:true',
    ])
    await runtime.prevStep()
    expect(overlay.getActiveEffects().map((e) => `${e.name}:${e.foreground}`)).toEqual([
      'bit_sepia01:false',
      'bit_talk_36:true',
      'bit_talk_41:true',
    ])

    overlay.destroy()
    runtime.dispose()
    audio.dispose()
  })

  it('handles 2-arg/3-arg trailing tokens and inline [fowardEffectStop] with zero gaps', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, overlay } = createEffectStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[fowardEffect bit_talk_noise_gr 0,0]',
      '[fowardEffect bit_talk_42 0,0 H]',
      '＠マシュ',
      '開始。[k]',
      '[fowardEffectStop bit_talk_noise_gr 0,0]',
      '＠マシュ',
      '停止。[fowardEffectStop bit_talk_42 0,0 H]完了！[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0300052630'))
    await runtime.nextStep()
    expect(overlay.foregroundContainer.children).toHaveLength(2)

    await runtime.nextStep()
    expect(overlay.foregroundContainer.children).toHaveLength(0)
    expect(runtime.getState().gaps).toHaveLength(2)
    expect(runtime.getState().gaps.every((g) => g.level === 'degraded')).toBe(true)

    overlay.destroy()
    runtime.dispose()
    audio.dispose()
  })

  it('settles a pending one-shot fowardEffect wait handle when stopped early', async () => {
    const { overlay } = createEffectStage()
    const handle = overlay.play({
      name: 'bit_talk_14',
      foreground: true,
      instant: false,
    })
    let resolved = false
    void handle.promise.then(() => {
      resolved = true
    })

    expect(overlay.foregroundContainer.children).toHaveLength(1)
    overlay.stop('bit_talk_14', true)
    await handle.promise
    expect(resolved).toBe(true)
    expect(overlay.foregroundContainer.children).toHaveLength(0)

    overlay.destroy()
  })
})
