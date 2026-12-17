import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type {
  BackgroundState,
  CharacterSlotState,
  FadeState,
  StageCharacterMoveOptions,
  StageController,
  WaitHandle,
} from '../core/types.ts'
import { parseCharaMoveArgs } from './charaMove.ts'

function createMockStage(): {
  stage: StageController
  moveCalls: StageCharacterMoveOptions[]
  completeLastMove: () => void
} {
  const moveCalls: StageCharacterMoveOptions[] = []
  let resolveLast: (() => void) | null = null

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

  const stage: StageController = {
    logicalWidth: 1024,
    logicalHeight: 576,
    setFullScreen: vi.fn(),
    setBackground: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    getBackgroundState: () => ({ ...bgState }),
    startFade: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    waitFade: () => Promise.resolve(),
    getFadeState: () => ({ ...fadeState }),
    moveCharacter(options: StageCharacterMoveOptions): WaitHandle {
      moveCalls.push(options)
      if (options.instant || options.durationSec <= 0) {
        return { promise: Promise.resolve(), settleNow: () => {} }
      }
      let settled = false
      let resolveFn!: () => void
      const promise = new Promise<void>((resolve) => {
        resolveFn = resolve
      })
      const finish = () => {
        if (settled) return
        settled = true
        resolveFn()
      }
      resolveLast = finish
      return { promise, settleNow: finish }
    },
    clearSceneAndOverlays: vi.fn(),
  }

  return {
    stage,
    moveCalls,
    completeLastMove: () => resolveLast?.(),
  }
}

describe('[charaMove] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('charaMove')).toBe(true)
    expect(commandRegistry.get('charaMove')?.name).toBe('charaMove')
  })

  it('parses x,y, posIndex, comma-decimal duration, 4-arg easing, and shifted typo forms', () => {
    const baseSlot: CharacterSlotState = {
      slot: 'A',
      charaGraphId: '98001000',
      basePosition: 1,
      baseName: 'マシュ',
      visible: true,
      alpha: 1,
      face: 0,
      depth: 0,
      scale: 1,
      x: 0,
      y: 0,
    }

    expect(parseCharaMoveArgs(['A', '2', '1'], baseSlot)).toEqual({
      slot: 'A',
      x: 256,
      y: 0,
      durationSec: 1,
      easing: undefined,
    })
    // Extended POSITION_LIST indices 3..6 (-438, -512, +438, +512)
    expect(parseCharaMoveArgs(['B', '3', '0.4'], baseSlot)).toEqual({
      slot: 'B',
      x: -438,
      y: 0,
      durationSec: 0.4,
      easing: undefined,
    })
    expect(parseCharaMoveArgs(['B', '4', '0.4'], baseSlot)).toEqual({
      slot: 'B',
      x: -512,
      y: 0,
      durationSec: 0.4,
      easing: undefined,
    })
    expect(parseCharaMoveArgs(['B', '5', '0.4'], baseSlot)).toEqual({
      slot: 'B',
      x: 438,
      y: 0,
      durationSec: 0.4,
      easing: undefined,
    })
    expect(parseCharaMoveArgs(['B', '6', '0.4'], baseSlot)).toEqual({
      slot: 'B',
      x: 512,
      y: 0,
      durationSec: 0.4,
      easing: undefined,
    })
    expect(parseCharaMoveArgs(['A', '-200,50', '0.5'], baseSlot)).toEqual({
      slot: 'A',
      x: -200,
      y: 50,
      durationSec: 0.5,
      easing: undefined,
    })
    expect(parseCharaMoveArgs(['C', '0,-50', '0,4'], baseSlot)).toEqual({
      slot: 'C',
      x: 0,
      y: -50,
      durationSec: 0.4,
      easing: undefined,
    })
    expect(parseCharaMoveArgs(['R', '-10,-230', '0.6', 'easeInOutSine'], baseSlot)).toEqual({
      slot: 'R',
      x: -10,
      y: -230,
      durationSec: 0.6,
      easing: 'easeInOutSine',
    })
    expect(parseCharaMoveArgs(['D', '0', '256,50', '0.5'], baseSlot)).toEqual({
      slot: 'D',
      x: 256,
      y: 50,
      durationSec: 0.5,
    })
    expect(parseCharaMoveArgs(['K', '200,120', '240.0'], baseSlot)).toEqual({
      slot: 'K',
      x: 200,
      y: 120,
      durationSec: 240,
      easing: undefined,
    })
  })

  it('updates slot coordinates, delegates moveCharacter tween, and registers charaMove wait channel', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, moveCalls, completeLastMove } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      '[charaSet A 98001000 1 マシュ]',
      '[charaMove A 2 1]',
      '[wait charaMove A]',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100000011'))

    let finished = false
    const stepPromise = runtime.nextStep().then((st) => {
      finished = true
      return st
    })

    await new Promise((r) => setTimeout(r, 20))
    expect(finished).toBe(false)
    expect(moveCalls).toHaveLength(1)
    expect(moveCalls[0]).toEqual({
      slot: 'A',
      toX: 256,
      toY: 0,
      durationSec: 1,
      easing: undefined,
      instant: false,
    })

    completeLastMove()
    const state = await stepPromise
    expect(finished).toBe(true)
    expect(state.characters.A.x).toBe(256)
    expect(state.characters.A.y).toBe(0)

    runtime.dispose()
    audio.dispose()
  })

  it('executes inline [charaMove], snaps on seek, and records unknown slot as gap', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, moveCalls } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      '[charaSet A 98001000 1 マシュ]',
      '[charaMove A -256,0 1.0]',
      '[k]',
      '＠マシュ',
      '先輩！[charaMove A 120,30 0.4]こちらです！',
      '[k]',
      '[charaMove Z 0,0 0.5]',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100070931'))

    const s2 = await runtime.seekToStep(2)
    expect(moveCalls[0]?.instant).toBe(true)
    expect(moveCalls[1]).toMatchObject({
      slot: 'A',
      toX: 120,
      toY: 30,
      durationSec: 0.4,
      instant: false,
    })
    expect(s2.dialogue.rawText).toBe('先輩！こちらです！')
    expect(s2.characters.A.x).toBe(120)
    expect(s2.characters.A.y).toBe(30)

    const s3 = await runtime.nextStep()
    expect(s3.gaps.some((g) => g.command === 'charaMove' && g.raw === '[charaMove Z 0,0 0.5]')).toBe(
      true,
    )
    expect(s3.characters.Z).toBeUndefined()

    runtime.dispose()
    audio.dispose()
  })
})
