import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageCharacterSpriteState, StageController } from '../core/types.ts'
import { EffectOverlay } from '../renderer/layers/Effect.ts'
import { parseCharaEffectArgs } from './charaEffect.ts'

function createEffectStage(
  sprites: Record<string, Partial<StageCharacterSpriteState>> = {},
): { stage: StageController; effects: EffectOverlay } {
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
    getCharacterSprites: () => sprites as Record<string, StageCharacterSpriteState>,
    moveCharacter: (opts) => {
      effects.moveSlot(opts.slot, opts.toX, opts.toY)
      return { promise: Promise.resolve(), settleNow: () => {} }
    },
    playEffect: (opts) => effects.play(opts),
    stopEffect: (name) => effects.stop(name),
    destroyEffect: (name) => effects.destroyEffect(name),
    getEffectsState: () => effects.getActiveEffects(),
    clearSceneAndOverlays: () => effects.clear(),
  }
  return { stage, effects }
}

describe('[charaEffect] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('charaEffect')).toBe(true)
    const handler = commandRegistry.get('charaEffect')
    expect(handler?.name).toBe('charaEffect')
  })

  it('parses 2-arg, 3-arg offset, and 4-arg flip forms cleanly', () => {
    expect(parseCharaEffectArgs([])).toBeNull()
    expect(parseCharaEffectArgs(['A'])).toBeNull()
    expect(parseCharaEffectArgs(['A', 'bit_talk_14'])).toEqual({
      slot: 'A',
      name: 'bit_talk_14',
      offsetX: 0,
      offsetY: 0,
      flipX: false,
      flipY: false,
      scale: 1,
    })
    expect(parseCharaEffectArgs(['E', 'bit_talk_GuardMagic', '0,64'])).toEqual({
      slot: 'E',
      name: 'bit_talk_GuardMagic',
      offsetX: 0,
      offsetY: 64,
      flipX: false,
      flipY: false,
      scale: 1,
    })
    expect(parseCharaEffectArgs(['S', 'bit_talk_strike_02', '-64,32', 'H'])).toEqual({
      slot: 'S',
      name: 'bit_talk_strike_02',
      offsetX: -64,
      offsetY: 32,
      flipX: true,
      flipY: false,
      scale: 1,
    })
    expect(parseCharaEffectArgs(['C', 'bit_talk_06', '0,0', 'F'])).toEqual({
      slot: 'C',
      name: 'bit_talk_06',
      offsetX: 0,
      offsetY: 0,
      flipX: true,
      flipY: true,
      scale: 1,
    })
  })

  it('anchors effect at the live character slot position + offset and clears cleanly on rollback', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, effects } = createEffectStage({
      A: { slot: 'A', x: -256, y: 20, alpha: 1, visible: true },
    })
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      '＄01-00-00-08-4-1',
      '[charaSet A 98001000 0 マシュ]',
      'ステップ1',
      '[k]',
      '[charaEffect A bit_talk_06 10,40]',
      'ステップ2',
      '[k]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100000841'))

    const s1 = await runtime.nextStep()
    expect(s1.effects).toHaveLength(0)

    const s2 = await runtime.nextStep()
    expect(s2.effects).toHaveLength(1)
    expect(s2.effects?.[0]).toMatchObject({
      name: 'bit_talk_06',
      slot: 'A',
      x: -246,
      y: 60,
      looping: true,
    })
    expect(s2.gaps.filter((g) => g.command === 'charaEffect')).toEqual([
      expect.objectContaining({ level: 'degraded' }),
    ])

    // Slot-scoped stop clears only slot A
    effects.stop('bit_talk_06', undefined, 'A')
    expect(effects.getActiveEffects()).toHaveLength(0)

    // Rollback to step 1 has zero active effects
    const rb = await runtime.prevStep()
    expect(rb.step).toBe(1)
    expect(rb.effects).toHaveLength(0)

    runtime.dispose()
    audio.dispose()
  })

  it('handles inline [charaEffect] inside dialogue and records a gap when args are missing', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage } = createEffectStage({
      G: { slot: 'G', x: 256, y: 0, alpha: 1, visible: true },
    })
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      'チッ……！[charaEffect G bit_talk_10_LowLevel]通信ノイズ！',
      '[k]',
      '[charaEffect A]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0200011510'))
    const s1 = await runtime.nextStep()
    expect(s1.effects).toHaveLength(1)
    expect(s1.effects?.[0]).toMatchObject({
      name: 'bit_talk_10_LowLevel',
      slot: 'G',
      family: 'noise',
      x: 256,
      y: 0,
      looping: true,
    })

    const s2 = await runtime.nextStep()
    expect(s2.gaps.filter((g) => g.command === 'charaEffect')).toHaveLength(2)
    expect(s2.gaps.some((g) => g.line === 1 && g.level === 'degraded')).toBe(true)
    expect(s2.gaps.some((g) => g.line === 3 && g.level === undefined)).toBe(true)

    runtime.dispose()
    audio.dispose()
  })

  it('toggles communication noise visibility cleanly when [charaPut] moves a carrier slot on/off stage (JP/0300042040)', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, effects } = createEffectStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      '[charaSet J 98115000 1 エフェクト用]',
      '[charaPut J 1200,1200]',
      '[charaEffect J bit_talk_10_LowLevel]',
      '通常会話1',
      '[k]',
      '[charaPut J 1]',
      '通信中',
      '[k]',
      '[charaPut J 1200,1200]',
      '通常会話2',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0300042040'))

    const s1 = await runtime.nextStep()
    expect(s1.effects?.[0]).toMatchObject({ slot: 'J', x: 1200, y: 1200 })
    expect(effects.container.children[0]?.visible).toBe(false)

    const s2 = await runtime.nextStep()
    expect(s2.effects?.[0]).toMatchObject({ slot: 'J', x: 0, y: 0 })
    expect(effects.container.children[0]?.visible).toBe(true)

    const s3 = await runtime.nextStep()
    expect(s3.effects?.[0]).toMatchObject({ slot: 'J', x: 1200, y: 1200 })
    expect(effects.container.children[0]?.visible).toBe(false)

    const rb2 = await runtime.prevStep()
    expect(rb2.step).toBe(2)
    expect(effects.container.children[0]?.visible).toBe(true)

    runtime.dispose()
    audio.dispose()
  })
})
