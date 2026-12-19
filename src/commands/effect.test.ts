import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type {
  ActiveEffectState,
  BackgroundState,
  FadeState,
  StageController,
  StageEffectOptions,
  WaitHandle,
  WipeState,
} from '../core/types.ts'
import { classifyEffectFamily } from '../renderer/layers/Effect.ts'
import { parseEffectArgs } from './effect.ts'

function createMockStage() {
  const calls: StageEffectOptions[] = []
  let activeEffects: ActiveEffectState[] = []
  const bgState: BackgroundState = {
    bgId: null,
    fullWidth: false,
    transitioning: false,
    progress: 1,
  }
  const fadeState: FadeState = {
    color: 0x000000,
    alpha: 0,
    active: false,
    progress: 1,
    withFrameFade: false,
  }
  const wipeState: WipeState = {
    active: false,
    pattern: null,
    range: 0,
    softness: 0,
  }

  const stage: StageController = {
    logicalWidth: 1024,
    logicalHeight: 576,
    setFullScreen: vi.fn(),
    setBackground: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    getBackgroundState: () => ({ ...bgState }),
    startFade: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    waitFade: vi.fn(() => Promise.resolve()),
    getFadeState: () => ({ ...fadeState }),
    getWipeState: () => ({ ...wipeState }),
    playEffect: vi.fn((options: StageEffectOptions): WaitHandle => {
      calls.push(options)
      const { family, looping } = classifyEffectFamily(options.name)
      if (!options.instant || looping) {
        activeEffects = [
          ...activeEffects.filter((e) => !(looping && e.name === options.name)),
          {
            name: options.name,
            family,
            x: options.x ?? 0,
            y: options.y ?? 0,
            flipX: options.flipX ?? false,
            flipY: options.flipY ?? false,
            scale: options.scale ?? 1,
            looping,
            progress: looping ? 1 : 0,
          },
        ]
      }
      return { promise: Promise.resolve(), settleNow: () => {} }
    }),
    stopEffect: vi.fn((name?: string) => {
      activeEffects = name ? activeEffects.filter((e) => e.name !== name) : []
    }),
    getEffectsState: () => activeEffects.map((e) => ({ ...e })),
    clearSceneAndOverlays: vi.fn(() => {
      activeEffects = []
    }),
  }

  return { stage, calls }
}

describe('[effect] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('effect')).toBe(true)
    expect(commandRegistry.get('effect')?.name).toBe('effect')
  })

  it('parses 1-arg, x,y, posIndex, H/V/F flip, and numeric scale forms', () => {
    expect(parseEffectArgs([])).toBeNull()
    expect(parseEffectArgs(['bit_talk_06'])).toEqual({
      name: 'bit_talk_06',
      x: 0,
      y: 0,
      flipX: false,
      flipY: false,
      scale: 1,
    })
    expect(parseEffectArgs(['bit_talk_13', '0'])).toEqual({
      name: 'bit_talk_13',
      x: -256,
      y: 0,
      flipX: false,
      flipY: false,
      scale: 1,
    })
    expect(parseEffectArgs(['bit_talk_13', '2'])).toEqual({
      name: 'bit_talk_13',
      x: 256,
      y: 0,
      flipX: false,
      flipY: false,
      scale: 1,
    })
    expect(parseEffectArgs(['bit_talk_42', '100,-50', 'H'])).toEqual({
      name: 'bit_talk_42',
      x: 100,
      y: -50,
      flipX: true,
      flipY: false,
      scale: 1,
    })
    expect(parseEffectArgs(['bit_talk_v_slash01', '0,20', 'F'])).toEqual({
      name: 'bit_talk_v_slash01',
      x: 0,
      y: 20,
      flipX: true,
      flipY: true,
      scale: 1,
    })
    expect(parseEffectArgs(['bit_talk_14', '0,0', '0.7'])).toEqual({
      name: 'bit_talk_14',
      x: 0,
      y: 0,
      flipX: false,
      flipY: false,
      scale: 0.7,
    })
  })

  it('classifies looping atmospheric and one-shot combat effect families accurately', () => {
    expect(classifyEffectFamily('bit_sepia01_depth_fs')).toMatchObject({
      family: 'sepia',
      looping: true,
    })
    expect(classifyEffectFamily('bit_talk_41_fs')).toMatchObject({
      family: 'speedlines',
      looping: true,
    })
    expect(classifyEffectFamily('bit_talk_snowstorm_01')).toMatchObject({
      family: 'snow',
      looping: true,
    })
    expect(classifyEffectFamily('bit_talk_06')).toMatchObject({
      family: 'aura',
      looping: true,
    })
    expect(classifyEffectFamily('bit_talk_v_slash01')).toMatchObject({
      family: 'slash',
      looping: false,
    })
    expect(classifyEffectFamily('bit_talk_14')).toMatchObject({
      family: 'impact',
      looping: false,
    })
    expect(classifyEffectFamily('bit_talk_explosion_triple02')).toMatchObject({
      family: 'explosion',
      looping: false,
    })
    expect(classifyEffectFamily('bit_talk_quickmove')).toMatchObject({
      family: 'speedlines',
      looping: false,
    })
    expect(classifyEffectFamily('bit_talk_43h_fs')).toMatchObject({
      family: 'speedlines',
      looping: true,
    })
    expect(classifyEffectFamily('bit_talk_charge_red')).toMatchObject({
      family: 'aura',
      looping: true,
    })
    expect(classifyEffectFamily('bit_talk_white_fog01')).toMatchObject({
      family: 'smoke',
      looping: true,
    })
    expect(classifyEffectFamily('bit_talk_radiallight01')).toMatchObject({
      family: 'light',
      looping: true,
    })
    expect(classifyEffectFamily('bit_talk_atomization')).toMatchObject({
      family: 'impact',
      looping: false,
    })
  })

  it('tracks active effects through runtime, supports inline [effect], and resets on rollback', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, calls } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      'Before effect',
      '[k]',
      '[effect bit_sepia01_depth_fs]',
      'Inside sepia[effect bit_talk_13 50,0]',
      '[k]',
      '[effect]',
      'After gap',
      '[k]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100081310'))

    const s1 = await runtime.nextStep()
    expect(s1.effects).toEqual([])

    const s2 = await runtime.nextStep()
    expect(calls).toHaveLength(2)
    expect(calls[0]?.name).toBe('bit_sepia01_depth_fs')
    expect(calls[1]).toMatchObject({ name: 'bit_talk_13', x: 50, y: 0 })
    expect(s2.effects?.some((e) => e.name === 'bit_sepia01_depth_fs')).toBe(true)

    const back1 = await runtime.prevStep()
    expect(back1.effects).toEqual([])

    const s3 = await runtime.seekToStep(3)
    expect(s3.gaps.some((g) => g.command === 'effect')).toBe(true)

    runtime.dispose()
    audio.dispose()
  })
})
