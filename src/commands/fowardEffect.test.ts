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

describe('[fowardEffect] command', () => {
  it('registers automatically under exact FGO spelling fowardEffect', () => {
    expect(commandRegistry.get('fowardEffect')).toBeDefined()
  })

  it('mounts foreground effects on foregroundContainer isolated from normal [effect]', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, overlay } = createEffectStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[effect bit_talk_41]',
      '[fowardEffect bit_talk_42 0,0 H]',
      '＠マシュ',
      '前面エフェクトテスト。[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0300021031'))
    await runtime.nextStep()

    expect(overlay.container.children).toHaveLength(1)
    expect(overlay.foregroundContainer.children).toHaveLength(1)
    expect(overlay.getActiveEffects()).toEqual([
      expect.objectContaining({
        name: 'bit_talk_41',
        foreground: false,
        looping: true,
      }),
      expect.objectContaining({
        name: 'bit_talk_42',
        foreground: true,
        flipX: true,
        looping: true,
      }),
    ])

    // Stopping only foreground effects preserves normal [effect] instances.
    overlay.stop(undefined, true)
    expect(overlay.foregroundContainer.children).toHaveLength(0)
    expect(overlay.container.children).toHaveLength(1)
    expect(overlay.getActiveEffects().map((e) => e.name)).toEqual(['bit_talk_41'])

    overlay.destroy()
    runtime.dispose()
    audio.dispose()
  })

  it('registers fowardEffect wait handle for [wait fowardEffect] and auto-cleans one-shot', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, overlay } = createEffectStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[fowardEffect bit_talk_14 -120,40]',
      '[wait fowardEffect bit_talk_14]',
      '＠マシュ',
      '衝撃終了！[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0100010810'))
    const stepPromise = runtime.nextStep()

    // Wait microtask for [fowardEffect] to mount before advancing ticker
    await Promise.resolve()
    expect(overlay.foregroundContainer.children).toHaveLength(1)
    expect(overlay.getActiveEffects()[0]).toMatchObject({
      name: 'bit_talk_14',
      x: -120,
      y: 40,
      foreground: true,
      looping: false,
    })

    // Advance EffectOverlay past the one-shot duration (0.5s)
    for (let i = 0; i < 8; i += 1) {
      overlay.update(0.1)
    }
    await stepPromise

    expect(overlay.getActiveEffects()).toEqual([])
    expect(runtime.getState().gaps).toEqual([
      expect.objectContaining({ command: 'fowardEffect', level: 'degraded' }),
    ])

    overlay.destroy()
    runtime.dispose()
    audio.dispose()
  })

  it('supports rollback restoration for looping foreground effects and records gap when name is missing', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, overlay } = createEffectStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '＠マシュ',
      '開始前。[k]',
      '[fowardEffect bit_talk_noise_gr]',
      '＠マシュ',
      'ノイズ発生！[k]',
      '[fowardEffect]',
      '＠マシュ',
      '引数なし。[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0400020121'))
    await runtime.nextStep()
    expect(overlay.getActiveEffects()).toEqual([])

    await runtime.nextStep()
    expect(overlay.getActiveEffects()).toEqual([
      expect.objectContaining({
        name: 'bit_talk_noise_gr',
        foreground: true,
        looping: true,
      }),
    ])

    await runtime.prevStep()
    expect(overlay.getActiveEffects()).toEqual([])

    await runtime.nextStep()
    await runtime.nextStep()
    expect(
      runtime.getState().gaps.some((g) => g.command === 'fowardEffect'),
    ).toBe(true)

    overlay.destroy()
    runtime.dispose()
    audio.dispose()
  })
})
