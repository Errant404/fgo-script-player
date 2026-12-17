import { Texture } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type {
  CharacterSlotState,
  StageCharacterFadeInOptions,
  StageController,
} from '../core/types.ts'
import { parseCharaFadeinArgs } from './charaFadein.ts'

function createMockStage() {
  const calls: StageCharacterFadeInOptions[] = []
  let settleFn: (() => void) | null = null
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
    fadeInCharacter: vi.fn((opts: StageCharacterFadeInOptions) => {
      calls.push(opts)
      if (opts.instant || opts.durationSec <= 0) {
        return { promise: Promise.resolve(), settleNow: () => {} }
      }
      let resolve!: () => void
      const promise = new Promise<void>((r) => {
        resolve = r
      })
      settleFn = resolve
      return { promise, settleNow: resolve }
    }),
    getCharacterSprites: () => ({}),
    clearSceneAndOverlays: vi.fn(),
  }
  return { stage, calls, settle: () => settleFn?.() }
}

describe('[charaFadein] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('charaFadein')).toBe(true)
  })

  it('parses slot indices, x,y coordinates, omitted position, and corpus typos', () => {
    const baseSlot: CharacterSlotState = {
      slot: 'A',
      charaGraphId: '98001000',
      basePosition: 2,
      baseName: 'マシュ',
      visible: false,
      alpha: 0,
      face: 0,
      depth: 0,
      scale: 1,
    }

    expect(parseCharaFadeinArgs(['A', '0.4', '0'], baseSlot)).toEqual({
      slot: 'A',
      durationSec: 0.4,
      x: -256,
      y: 0,
    })
    expect(parseCharaFadeinArgs(['A', '0.4', '1'], baseSlot)).toEqual({
      slot: 'A',
      durationSec: 0.4,
      x: 0,
      y: 0,
    })
    expect(parseCharaFadeinArgs(['A', '0.4', '2'], baseSlot)).toEqual({
      slot: 'A',
      durationSec: 0.4,
      x: 256,
      y: 0,
    })
    // Extended POSITION_LIST indices 3..6 (-438, -512, +438, +512)
    expect(parseCharaFadeinArgs(['A', '0.4', '3'], baseSlot)).toEqual({
      slot: 'A',
      durationSec: 0.4,
      x: -438,
      y: 0,
    })
    expect(parseCharaFadeinArgs(['A', '0.4', '4'], baseSlot)).toEqual({
      slot: 'A',
      durationSec: 0.4,
      x: -512,
      y: 0,
    })
    expect(parseCharaFadeinArgs(['A', '0.4', '5'], baseSlot)).toEqual({
      slot: 'A',
      durationSec: 0.4,
      x: 438,
      y: 0,
    })
    expect(parseCharaFadeinArgs(['A', '0.4', '6'], baseSlot)).toEqual({
      slot: 'A',
      durationSec: 0.4,
      x: 512,
      y: 0,
    })
    expect(parseCharaFadeinArgs(['A', '0.7', '-200,50'], baseSlot)).toEqual({
      slot: 'A',
      durationSec: 0.7,
      x: -200,
      y: 50,
    })
    // Omitted position uses slot's basePosition (2 -> +256, 0).
    expect(parseCharaFadeinArgs(['A', '0.2'], baseSlot)).toEqual({
      slot: 'A',
      durationSec: 0.2,
      x: 256,
      y: 0,
    })
    // 2-arg omitted duration typo: [charaFadein F -200,100]
    expect(parseCharaFadeinArgs(['F', '-200,100'], baseSlot)).toEqual({
      slot: 'F',
      durationSec: 0,
      x: -200,
      y: 100,
    })
    // Comma-decimal duration typo: [charaFadein L 0,1 500,0]
    expect(parseCharaFadeinArgs(['L', '0,1', '500,0'], baseSlot)).toEqual({
      slot: 'L',
      durationSec: 0.1,
      x: 500,
      y: 0,
    })
  })

  it('preloads texture, updates character state, and registers charaFade wait handle', async () => {
    const loader = new AssetLoader()
    const loadSpy = vi
      .spyOn(loader, 'loadTexture')
      .mockResolvedValue(Texture.WHITE)
    const audio = new AudioEngine(loader, 'JP')
    const { stage, calls } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[charaSet A 98001000 1 マシュ]',
      '[charaFadein A 0.4 -120,30]',
      '＠マシュ',
      '先輩！',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0100000011'))
    const state = await runtime.nextStep()

    expect(loadSpy).toHaveBeenCalledTimes(1)
    expect(loadSpy).toHaveBeenCalledWith(
      'https://static.atlasacademy.io/JP/CharaFigure/98001000/98001000_merged.png',
      expect.any(AbortSignal),
    )
    expect(state.characters.A.visible).toBe(true)
    expect(state.characters.A.alpha).toBe(1)
    expect(state.characters.A.x).toBe(-120)
    expect(state.characters.A.y).toBe(30)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      slot: 'A',
      charaGraphId: '98001000',
      x: -120,
      y: 30,
      durationSec: 0.4,
      instant: false,
    })

    runtime.dispose()
    audio.dispose()
  })

  it('records a non-fatal gap when slot is not registered via [charaSet]', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    runtime.loadParsedScript(
      parseScript('[charaFadein Z 0.2 1]\n[k]\n', 'JP', 'test'),
    )
    const state = await runtime.nextStep()
    expect(state.characters.Z).toBeUndefined()
    expect(state.gaps.some((g) => g.command === 'charaFadein')).toBe(true)

    runtime.dispose()
    audio.dispose()
  })
})
