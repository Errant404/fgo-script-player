import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import { EffectOverlay } from '../renderer/layers/Effect.ts'
import { parseCharaEffectStopArgs } from './charaEffectStop.ts'

function createEffectStage(): { stage: StageController; effects: EffectOverlay } {
  const effects = new EffectOverlay(1024, 576)
  const stage: StageController = {
    logicalWidth: 1024,
    logicalHeight: 576,
    setFullScreen: vi.fn(),
    setBackground: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    getBackgroundState: () => ({
      bgId: null,
      fullWidth: false,
      alpha: 1,
      transitioning: false,
      progress: 1,
    }),
    startFade: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    waitFade: vi.fn(async () => {}),
    getFadeState: () => ({
      color: 0,
      alpha: 0,
      active: false,
      progress: 1,
      withFrameFade: false,
    }),
    playEffect: (opts) => effects.play(opts),
    stopEffect: (name, foreground, slot) => effects.stop(name, foreground, slot),
    destroyEffect: (name, foreground, slot) => effects.destroyEffect(name, foreground, slot),
    getEffectsState: () => effects.getActiveEffects(),
    clearSceneAndOverlays: () => effects.clear(),
  }
  return { stage, effects }
}

describe('[charaEffectStop] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('charaEffectStop')).toBe(true)
    const handler = commandRegistry.get('charaEffectStop')
    expect(handler?.name).toBe('charaEffectStop')
  })

  it('parses 1-arg, 2-arg, and trailing 3/4-arg forms and rejects 0-arg', () => {
    expect(parseCharaEffectStopArgs([])).toBeNull()
    expect(parseCharaEffectStopArgs(['F'])).toEqual({ slot: 'F' })
    expect(parseCharaEffectStopArgs(['F', 'bit_talk_06'])).toEqual({
      slot: 'F',
      name: 'bit_talk_06',
    })
    expect(parseCharaEffectStopArgs(['A', 'bit_talk_36', '0,0', 'H'])).toEqual({
      slot: 'A',
      name: 'bit_talk_36',
    })
  })

  it('stops only the target slot effect while preserving other slots, stage [effect], and [fowardEffect], and supports rollback', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage } = createEffectStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      '＄02-00-01-02-1-1',
      '[effect bit_sepia01]',
      '[fowardEffect bit_talk_41]',
      '[charaEffect A bit_talk_06]',
      '[charaEffect B bit_talk_06]',
      '[charaEffect B bit_talk_10_LowLevel]',
      'ステップ1',
      '[k]',
      '[charaEffectStop B bit_talk_10_LowLevel]',
      'ステップ2',
      '[k]',
      '[charaEffectStop B]',
      'ステップ3',
      '[k]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0200010211'))

    const s1 = await runtime.nextStep()
    expect(s1.effects).toHaveLength(5)

    // Step 2: 2-arg stops only bit_talk_10_LowLevel on slot B
    const s2 = await runtime.nextStep()
    expect(s2.effects).toHaveLength(4)
    expect(s2.effects?.some((e) => e.slot === 'B' && e.name === 'bit_talk_10_LowLevel')).toBe(false)
    expect(s2.effects?.some((e) => e.slot === 'B' && e.name === 'bit_talk_06')).toBe(true)
    expect(s2.effects?.some((e) => e.slot === 'A' && e.name === 'bit_talk_06')).toBe(true)
    expect(s2.effects?.some((e) => e.slot === undefined && e.name === 'bit_sepia01')).toBe(true)
    expect(s2.effects?.some((e) => e.foreground === true && e.name === 'bit_talk_41')).toBe(true)
    expect(s2.gaps.filter((g) => g.command === 'charaEffectStop')).toHaveLength(0)

    // Step 3: 1-arg stops all remaining effects on slot B, preserving slot A + stage + foreground
    const s3 = await runtime.nextStep()
    expect(s3.effects).toHaveLength(3)
    expect(s3.effects?.some((e) => e.slot === 'B')).toBe(false)
    expect(s3.effects?.some((e) => e.slot === 'A' && e.name === 'bit_talk_06')).toBe(true)
    expect(s3.effects?.some((e) => e.slot === undefined && e.name === 'bit_sepia01')).toBe(true)
    expect(s3.effects?.some((e) => e.foreground === true && e.name === 'bit_talk_41')).toBe(true)

    // Rollback to step 1 restores all 5 effects
    const rb1 = await runtime.seekToStep(1)
    expect(rb1.effects).toHaveLength(5)

    runtime.dispose()
    audio.dispose()
  })

  it('handles inline [charaEffectStop] inside dialogue and records a gap on missing slot', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage } = createEffectStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      '[charaEffect D bit_talk_10]',
      '通信が……[charaEffectStop D bit_talk_10]切れた！',
      '[k]',
      '[charaEffectStop]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0200010921'))
    const s1 = await runtime.nextStep()
    expect(s1.effects).toHaveLength(0)
    expect(s1.gaps.filter((g) => g.command === 'charaEffectStop')).toHaveLength(0)

    const s2 = await runtime.nextStep()
    expect(s2.gaps.filter((g) => g.command === 'charaEffectStop')).toHaveLength(1)

    runtime.dispose()
    audio.dispose()
  })
})
