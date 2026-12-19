import { describe, expect, it, vi } from 'vitest'
import { AudioEngine } from '../core/audio.ts'
import { STAGE_HEIGHT, STAGE_WIDTH_STANDARD } from '../core/constants.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import { EffectOverlay } from '../renderer/layers/Effect.ts'
import './backEffect.ts'
import './charaEffect.ts'
import './effect.ts'
import './effectDestroy.ts'
import { parseCharaEffectDestroyArgs } from './effectDestroy.ts'
import './fowardEffect.ts'
import './k.ts'

function createRuntimeWithEffectOverlay() {
  const loader = new AssetLoader()
  const audio = new AudioEngine(loader, 'JP')
  const overlay = new EffectOverlay(STAGE_WIDTH_STANDARD, STAGE_HEIGHT)
  const destroySpy = vi.spyOn(overlay, 'destroyEffect')
  const stage: StageController = {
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
    waitFade: async () => {},
    getFadeState: () => ({
      active: false,
      color: 0,
      alpha: 0,
      progress: 1,
      withFrameFade: false,
    }),
    playEffect: (opts) => overlay.play(opts),
    stopEffect: (name, fg, slot, bg) => overlay.stop(name, fg, slot, bg),
    destroyEffect: (name, fg, slot, bg) =>
      overlay.destroyEffect(name, fg, slot, bg),
    getEffectsState: () => overlay.getActiveEffects(),
    clearSceneAndOverlays: () => overlay.clear(),
  }
  const runtime = new ScriptRuntime(audio, loader, stage)
  return { runtime, audio, overlay, destroySpy }
}

describe('*EffectDestroy command family', () => {
  it('registers all 5 *EffectDestroy commands in commandRegistry', () => {
    expect(commandRegistry.has('effectDestroy')).toBe(true)
    expect(commandRegistry.has('charaEffectDestroy')).toBe(true)
    expect(commandRegistry.has('fowardEffectDestroy')).toBe(true)
    expect(commandRegistry.has('backEffectDestroy')).toBe(true)
    expect(commandRegistry.has('charaBackEffectDestroy')).toBe(true)
  })

  it('parses charaEffectDestroy / charaBackEffectDestroy arguments across all corpus arities', () => {
    expect(parseCharaEffectDestroyArgs([])).toBeNull()
    expect(parseCharaEffectDestroyArgs(['I'])).toEqual({ slot: 'I' })
    expect(parseCharaEffectDestroyArgs(['J', 'bit_talk_10_LowLevel'])).toEqual({
      slot: 'J',
      name: 'bit_talk_10_LowLevel',
    })
    expect(
      parseCharaEffectDestroyArgs(['S', 'bit_talk_impactlanding', '0,-150']),
    ).toEqual({
      slot: 'S',
      name: 'bit_talk_impactlanding',
    })
    // Corpus typo JP/0400021020:L1072 `[charaEffectDestroy X 0 bit_talk_magical_pon]`
    expect(
      parseCharaEffectDestroyArgs(['X', '0', 'bit_talk_magical_pon']),
    ).toEqual({
      slot: 'X',
      name: 'bit_talk_magical_pon',
    })
  })

  it('destroys effects with strict plane and slot isolation across normal, foreground, background, and character slots', async () => {
    const raw = [
      '[effect bit_talk_snowstorm_02]',
      '[fowardEffect bit_talk_41]',
      '[backEffect bit_talk_sparks]',
      '[charaEffect A bit_talk_06]',
      '[charaEffect B bit_talk_06]',
      '＠マシュ',
      '全エフェクト再生中',
      '[k]',
      '[charaEffectDestroy A bit_talk_06]',
      '＠マシュ',
      'Aのみ破棄',
      '[k]',
      '[fowardEffectDestroy bit_talk_41]',
      '＠マシュ',
      '前景のみ破棄',
      '[k]',
      '[backEffectDestroy bit_talk_sparks]',
      '＠マシュ',
      '背景のみ破棄',
      '[k]',
      '[effectDestroy]',
      '＠マシュ',
      '全破棄',
      '[k]',
    ].join('\n')

    const { runtime, audio, overlay, destroySpy } =
      createRuntimeWithEffectOverlay()
    runtime.loadParsedScript(parseScript(raw, 'JP', '0300060720'))

    const s1 = await runtime.nextStep()
    expect(s1.effects).toHaveLength(5)

    const s2 = await runtime.nextStep()
    expect(destroySpy).toHaveBeenCalledWith('bit_talk_06', false, 'A', false)
    expect(s2.effects).toHaveLength(4)
    expect(s2.effects?.some((e) => e.slot === 'A')).toBe(false)
    expect(s2.effects?.some((e) => e.slot === 'B')).toBe(true)

    const s3 = await runtime.nextStep()
    expect(destroySpy).toHaveBeenCalledWith('bit_talk_41', true, undefined, undefined)
    expect(s3.effects).toHaveLength(3)
    expect(s3.effects?.some((e) => e.foreground)).toBe(false)
    expect(s3.effects?.some((e) => e.background)).toBe(true)

    const s4 = await runtime.nextStep()
    expect(destroySpy).toHaveBeenCalledWith(
      'bit_talk_sparks',
      false,
      undefined,
      true,
    )
    expect(s4.effects).toHaveLength(2)
    expect(s4.effects?.some((e) => e.background)).toBe(false)

    const s5 = await runtime.nextStep()
    expect(s5.effects).toHaveLength(0)
    expect(s5.gaps).toHaveLength(5)
    expect(s5.gaps.every((g) => g.level === 'degraded')).toBe(true)

    // Rollback restores effects cleanly
    const rb = await runtime.prevStep()
    expect(rb.step).toBe(4)
    expect(rb.effects).toHaveLength(2)

    overlay.destroy()
    runtime.dispose()
    audio.dispose()
  })

  it('destroys background-plane character effects via [charaBackEffectDestroy] without disturbing normal-plane slot effects', async () => {
    const { runtime, audio, overlay } = createRuntimeWithEffectOverlay()
    overlay.play({ name: 'bit_talk_06', slot: 'A', background: false })
    overlay.play({ name: 'bit_talk_charge_aura_04', slot: 'A', background: true })
    overlay.play({ name: 'bit_talk_charge_aura_04', slot: 'B', background: true })

    const raw = [
      '[charaBackEffectDestroy A bit_talk_charge_aura_04]',
      '＠マシュ',
      'A背景のみ破棄',
      '[k]',
      '[charaBackEffectDestroy B]',
      '＠マシュ',
      'B背景すべて破棄',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(raw, 'JP', '0400030820'))
    // Re-add after loadParsedScript clears stage
    overlay.play({ name: 'bit_talk_06', slot: 'A', background: false })
    overlay.play({ name: 'bit_talk_charge_aura_04', slot: 'A', background: true })
    overlay.play({ name: 'bit_talk_charge_aura_04', slot: 'B', background: true })

    const s1 = await runtime.nextStep()
    expect(s1.effects).toHaveLength(2)
    expect(s1.effects?.some((e) => e.slot === 'A' && !e.background)).toBe(true)
    expect(s1.effects?.some((e) => e.slot === 'A' && e.background)).toBe(false)
    expect(s1.effects?.some((e) => e.slot === 'B' && e.background)).toBe(true)

    const s2 = await runtime.nextStep()
    expect(s2.effects).toHaveLength(1)
    expect(s2.effects?.[0]).toMatchObject({
      name: 'bit_talk_06',
      slot: 'A',
      background: false,
    })
    expect(s2.gaps).toEqual([])

    overlay.destroy()
    runtime.dispose()
    audio.dispose()
  })
})
