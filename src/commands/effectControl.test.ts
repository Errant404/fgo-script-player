import { describe, expect, it } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { STAGE_HEIGHT, STAGE_WIDTH_STANDARD } from '../core/constants.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import { EffectOverlay } from '../renderer/layers/Effect.ts'

function createEffectStage(effects: EffectOverlay): StageController {
  return {
    logicalWidth: STAGE_WIDTH_STANDARD,
    logicalHeight: STAGE_HEIGHT,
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
    playEffect: (opts) => effects.play(opts),
    stopEffect: (name, fg, slot, bg) => effects.stop(name, fg, slot, bg),
    destroyEffect: (name, fg, slot, bg) =>
      effects.destroyEffect(name, fg, slot, bg),
    pauseEffect: (name, fg, slot, bg) =>
      effects.pauseEffect(name, fg, slot, bg),
    resumeEffect: (name, fg, slot, bg, instant) =>
      effects.resumeEffect(name, fg, slot, bg, instant),
    getEffectsState: () => effects.getActiveEffects(),
    clearSceneAndOverlays: () => effects.clear(),
  }
}

describe('effectControl commands ([charaBackEffectStop], [effectForceStop], *EffectPause/*EffectStart)', () => {
  it('pauses and resumes normal, foreground, character, and background effects with strict plane isolation', async () => {
    const effects = new EffectOverlay(STAGE_WIDTH_STANDARD, STAGE_HEIGHT)
    const stage = createEffectStage(effects)
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader, stage)

    const raw = [
      '[charaSet G 1001000 1 テスト]',
      '[effectPause bit_talk_42]',
      '[fowardEffectPause bit_talk_execution1]',
      '[charaEffectPause G bit_talk_CommandMantra_01 0,64]',
      '[backEffectPause bit_talk_bbchannel02]',
      '＠マシュ',
      '一時停止中。[k]',
      '[effectStart]',
      '[fowardEffectStart]',
      '[charaEffectStart G]',
      '[backEffectStart]',
      '＠マシュ',
      '再生開始。[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(raw, 'JP', '0200021420'))
    await runtime.nextStep()

    const paused = effects.getActiveEffects()
    expect(paused).toHaveLength(4)
    expect(paused.every((fx) => fx.paused === true)).toBe(true)
    // Advancing ticker while paused does NOT advance one-shot progress
    effects.update(0.5)
    expect(effects.getActiveEffects()).toHaveLength(4)
    expect(runtime.getState().gaps).toHaveLength(4)
    expect(runtime.getState().gaps.every((g) => g.level === 'degraded')).toBe(true)

    await runtime.nextStep()
    const resumed = effects.getActiveEffects()
    expect(resumed).toHaveLength(4)
    expect(resumed.every((fx) => fx.paused === undefined)).toBe(true)

    // One-shot effects finish after advancing their duration, looping bit_talk_42 persists
    for (let i = 0; i < 10; i += 1) {
      effects.update(0.1)
    }
    const remaining = effects.getActiveEffects()
    expect(remaining.map((fx) => fx.name)).toEqual(['bit_talk_42'])

    // Rollback to step 1 restores all 4 paused effects cleanly
    await runtime.prevStep()
    expect(runtime.getState().step).toBe(1)
    expect(effects.getActiveEffects()).toHaveLength(4)
    expect(effects.getActiveEffects().every((fx) => fx.paused === true)).toBe(
      true,
    )

    audio.stopAll()
  })

  it('handles [charaBackEffectStop] with strict background+slot isolation and [effectForceStop]', async () => {
    const effects = new EffectOverlay(STAGE_WIDTH_STANDARD, STAGE_HEIGHT)
    const stage = createEffectStage(effects)
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader, stage)

    const raw = [
      '[charaSet E 1001000 1 テストE]',
      '[charaSet F 1001000 1 テストF]',
      '[charaBackEffect E bit_talk_11]',
      '[charaBackEffect F bit_talk_11]',
      '[effect bit_talk_red_string01]',
      '[effect bit_talk_41]',
      '＠マシュ',
      'エフェクト中。[k]',
      '[charaBackEffectStop E bit_talk_11]',
      '[effectForceStop bit_talk_41]',
      '＠マシュ',
      '停止後。[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(raw, 'JP', '0100061811'))
    await runtime.nextStep()
    expect(effects.getActiveEffects().map((fx) => `${fx.slot ?? ''}:${fx.name}`)).toEqual([
      'E:bit_talk_11',
      'F:bit_talk_11',
      ':bit_talk_red_string01',
      ':bit_talk_41',
    ])

    await runtime.nextStep()
    const afterStop = effects.getActiveEffects()
    expect(afterStop.some((fx) => fx.slot === 'E')).toBe(false)
    expect(afterStop.some((fx) => fx.slot === 'F' && fx.background)).toBe(true)
    expect(afterStop.some((fx) => fx.name === 'bit_talk_41')).toBe(false)
    expect(runtime.getState().gaps).toHaveLength(4)
    expect(runtime.getState().gaps.every((g) => g.level === 'degraded')).toBe(true)

    await runtime.prevStep()
    expect(runtime.getState().step).toBe(1)
    expect(effects.getActiveEffects().some((fx) => fx.slot === 'E')).toBe(true)
    expect(effects.getActiveEffects().some((fx) => fx.name === 'bit_talk_41')).toBe(true)

    audio.stopAll()
  })
})
