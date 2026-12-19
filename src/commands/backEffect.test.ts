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
    stopEffect: (name, foreground, slot, background) =>
      overlay.stop(name, foreground, slot, background),
    destroyEffect: (name, foreground, slot, background) =>
      overlay.destroyEffect(name, foreground, slot, background),
    getEffectsState: () => overlay.getActiveEffects(),
    clearSceneAndOverlays: () => overlay.clear(),
  }
  return { stage, overlay }
}

describe('[backEffect] command', () => {
  it('registers automatically under backEffect', () => {
    expect(commandRegistry.get('backEffect')).toBeDefined()
  })

  it('mounts background effects on backgroundContainer isolated from normal and foreground planes', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, overlay } = createEffectStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[backEffect bit_talk_rain01 0,0 H]',
      '[effect bit_talk_41]',
      '[fowardEffect bit_talk_06]',
      '＠マシュ',
      '背面・通常・前面の3層テスト。[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '9406961530'))
    await runtime.nextStep()

    expect(overlay.backgroundContainer.children).toHaveLength(1)
    expect(overlay.container.children).toHaveLength(1)
    expect(overlay.foregroundContainer.children).toHaveLength(1)
    expect(overlay.getActiveEffects()).toEqual([
      expect.objectContaining({
        name: 'bit_talk_rain01',
        background: true,
        foreground: false,
        flipX: true,
        looping: true,
      }),
      expect.objectContaining({
        name: 'bit_talk_41',
        background: false,
        foreground: false,
        looping: true,
      }),
      expect.objectContaining({
        name: 'bit_talk_06',
        background: false,
        foreground: true,
        looping: true,
      }),
    ])

    // Stopping only background-plane effects preserves normal & foreground effects.
    overlay.stop(undefined, undefined, undefined, true)
    expect(overlay.backgroundContainer.children).toHaveLength(0)
    expect(overlay.container.children).toHaveLength(1)
    expect(overlay.foregroundContainer.children).toHaveLength(1)

    overlay.destroy()
    runtime.dispose()
    audio.dispose()
  })

  it('registers backEffect wait handle for [wait backEffect] and auto-cleans one-shot', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, overlay } = createEffectStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[backEffect bit_talk_lightning_01t 30,-100]',
      '[wait backEffect bit_talk_lightning_01t]',
      '＠マシュ',
      '落雷終了！[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0100041141'))
    const stepPromise = runtime.nextStep()

    await Promise.resolve()
    expect(overlay.backgroundContainer.children).toHaveLength(1)
    expect(overlay.getActiveEffects()[0]).toMatchObject({
      name: 'bit_talk_lightning_01t',
      x: 30,
      y: -100,
      background: true,
      looping: false,
    })

    for (let i = 0; i < 10; i += 1) {
      overlay.update(0.1)
    }
    await stepPromise

    expect(overlay.getActiveEffects()).toEqual([])
    expect(runtime.getState().gaps).toEqual([
      expect.objectContaining({ command: 'backEffect', level: 'degraded' }),
    ])

    overlay.destroy()
    runtime.dispose()
    audio.dispose()
  })

  it('supports rollback restoration for looping backEffect and records gap on missing name', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, overlay } = createEffectStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '＠マシュ',
      '開始前。[k]',
      '[backEffect bit_talk_fire_fs]',
      '＠マシュ',
      '背面の炎！[k]',
      '[backEffect]',
      '＠マシュ',
      '欠損テスト。[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0300060651'))
    await runtime.nextStep()
    expect(overlay.getActiveEffects()).toEqual([])

    await runtime.nextStep()
    expect(overlay.getActiveEffects()).toEqual([
      expect.objectContaining({
        name: 'bit_talk_fire_fs',
        background: true,
        looping: true,
      }),
    ])

    await runtime.prevStep()
    expect(overlay.getActiveEffects()).toEqual([])

    await runtime.nextStep()
    await runtime.nextStep()
    expect(
      runtime.getState().gaps.some((g) => g.command === 'backEffect'),
    ).toBe(true)

    overlay.destroy()
    runtime.dispose()
    audio.dispose()
  })
})
