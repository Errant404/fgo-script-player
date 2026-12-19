import { Texture } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import { AudioEngine } from '../core/audio.ts'
import {
  STAGE_WIDTH_FULLSCREEN,
  STAGE_WIDTH_STANDARD,
} from '../core/constants.ts'
import type { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type {
  StageCharacterFadeInOptions,
  StageCharacterMoveOptions,
  StageController,
} from '../core/types.ts'
import './index.ts'

function createMockLoader(): AssetLoader {
  return {
    fetchScript: vi.fn(),
    loadTexture: vi.fn(async () => Texture.WHITE),
    loadSvtScript: vi.fn(async () => null),
    loadAudioBuffer: vi.fn(),
    prefetchBgm: vi.fn(),
    getImageUrl: (_region: string, name: string) =>
      `https://static.atlasacademy.io/JP/Image/${name}/${name}.png`,
    getImageFallbackUrl: () => null,
    getCharaFigureMergedUrl: (_region: string, id: string) =>
      `https://static.atlasacademy.io/JP/CharaFigure/${id}/${id}_merged.png`,
    getCharaFigureUrl: (_region: string, id: string) =>
      `https://static.atlasacademy.io/JP/CharaFigure/${id}/${id}.png`,
  } as unknown as AssetLoader
}

function createMockStage() {
  let width = STAGE_WIDTH_STANDARD
  const fadeInCalls: StageCharacterFadeInOptions[] = []
  const moveCalls: StageCharacterMoveOptions[] = []
  const stage: Partial<StageController> = {
    get logicalWidth() {
      return width
    },
    logicalHeight: 576,
    setFullScreen: vi.fn((enabled: boolean) => {
      width = enabled ? STAGE_WIDTH_FULLSCREEN : STAGE_WIDTH_STANDARD
    }),
    setBackground: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    getBackgroundState: vi.fn(() => ({
      bgId: null,
      fullWidth: false,
      transitioning: false,
      progress: 1,
    })),
    startFade: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    waitFade: vi.fn(async () => {}),
    getFadeState: vi.fn(() => ({
      color: 0,
      alpha: 0,
      active: false,
      progress: 1,
      withFrameFade: false,
    })),
    fadeInCharacter: vi.fn((opts) => {
      fadeInCalls.push(opts)
      return { promise: Promise.resolve(), settleNow: () => {} }
    }),
    moveCharacter: vi.fn((opts) => {
      moveCalls.push(opts)
      return { promise: Promise.resolve(), settleNow: () => {} }
    }),
    clearSceneAndOverlays: vi.fn(),
  }
  return { stage: stage as StageController, fadeInCalls, moveCalls }
}

describe('[chara*FS*] fullscreen-edge-relative positioning wrappers', () => {
  const fsDelta = (STAGE_WIDTH_FULLSCREEN - STAGE_WIDTH_STANDARD) / 2 // 160

  it('applies ±fsDelta (±160) in fullscreen mode for Fadein FSL/FSR/FSSide/NotNotch', async () => {
    const loader = createMockLoader()
    const { stage, fadeInCalls } = createMockStage()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)

    const parsed = parseScript(
      [
        '[enableFullScreen]',
        '[charaSet A 8001000 1 マシュ]',
        '[charaSet B 8001000 1 マシュ]',
        '[charaSet C 8001000 1 マシュ]',
        '[charaSet D 8001000 1 マシュ]',
        '[charaSet E 8001000 1 マシュ]',
        '[charaSet F 8001000 1 マシュ]',
        '[charaFadeinFSL A 0.4 -256,0]',
        '[charaFadeinFSR B 0.4 100,0]',
        '[charaFadeinFSSideL C 0.1 0]',
        '[charaFadeinFSSideR D 0.4 550,0]',
        '[charaFadeinFSLNotNotch E 0.2 -110,-105]',
        '[charaFadeinFSRNotNotch F 0.2 270,-105]',
        '＠マシュ',
        'フルスクリーン！',
        '[k]',
      ].join('\n'),
      'JP',
      '0300070010',
    )

    runtime.loadParsedScript(parsed)
    await runtime.nextStep()

    expect(runtime.getState().gaps).toHaveLength(0)
    expect(fadeInCalls.map((c) => [c.slot, c.x, c.y])).toEqual([
      ['A', -256 - fsDelta, 0],
      ['B', 100 + fsDelta, 0],
      ['C', -256 - fsDelta, 0], // posIndex 0 = -256
      ['D', 550 + fsDelta, 0], // 710 (just outside right edge 672)
      ['E', -110 - fsDelta, -105],
      ['F', 270 + fsDelta, -105],
    ])
  })

  it('applies 0 offset when [enableFullScreen] is NOT active (1024x576 standard)', async () => {
    const loader = createMockLoader()
    const { stage, fadeInCalls } = createMockStage()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)

    const parsed = parseScript(
      [
        '[charaSet A 8001000 1 マシュ]',
        '[charaSet B 8001000 1 マシュ]',
        '[charaFadeinFSL A 0.4 -256,0]',
        '[charaFadeinFSR B 0.4 256,0]',
        '＠マシュ',
        'スタンダード',
        '[k]',
      ].join('\n'),
      'JP',
      'standard_test',
    )

    runtime.loadParsedScript(parsed)
    await runtime.nextStep()

    expect(fadeInCalls.map((c) => [c.slot, c.x, c.y])).toEqual([
      ['A', -256, 0],
      ['B', 256, 0],
    ])
  })

  it('applies ±fsDelta for charaMove*, charaMoveReturn*, and charaPut* FS variants', async () => {
    const loader = createMockLoader()
    const { stage, moveCalls } = createMockStage()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)

    const parsed = parseScript(
      [
        '[enableFullScreen]',
        '[charaSet A 8001000 1 マシュ]',
        '[charaSet B 8001000 1 マシュ]',
        '[charaSet C 8001000 1 マシュ]',
        '[charaSet D 8001000 1 マシュ]',
        '[charaPutFSL A -256,0]',
        '[charaPutFSR B 256,0]',
        '[charaPutFSSideL C -400,100]',
        '[charaPutFSSideR D 400,120]',
        '[charaPutFSLNotNotch A -250,0]',
        '[charaPutFSRNotNotch B 250,0]',
        '[charaMoveFSL A -100,0 1.8]',
        '[charaMoveFSR B 206,0 0.4]',
        '[charaMoveFSSideL C -306,0 0.4]',
        '[charaMoveFSSideR D 500,0 0.4]',
        '[charaMoveReturnFSL A -256,-5 0.4]',
        '[charaMoveReturnFSR B 256,-5 0.4]',
        '[charaMoveReturnFSSideL C -350,10 0.25]',
        '[charaMoveReturnFSSideR D 350,10 0.2]',
        '＠マシュ',
        '移動テスト',
        '[k]',
      ].join('\n'),
      'JP',
      '0300070341',
    )

    runtime.loadParsedScript(parsed)
    await runtime.nextStep()

    const state = runtime.getState()
    expect(state.gaps).toHaveLength(0)

    // Verify final rest state after Put + Move (MoveReturn preserves rest anchor)
    expect(state.characters.A.x).toBe(-100 - fsDelta)
    expect(state.characters.B.x).toBe(206 + fsDelta)
    expect(state.characters.C.x).toBe(-306 - fsDelta)
    expect(state.characters.D.x).toBe(500 + fsDelta)

    // Verify exact MoveReturn calls have returnToStart: true and ±fsDelta applied
    const returnCalls = moveCalls.filter((c) => c.returnToStart)
    expect(returnCalls.map((c) => [c.slot, c.toX, c.toY])).toEqual([
      ['A', -256 - fsDelta, -5],
      ['B', 256 + fsDelta, -5],
      ['C', -350 - fsDelta, 10],
      ['D', 350 + fsDelta, 10],
    ])
  })

  it('records gaps cleanly for missing or unregistered slots', async () => {
    const loader = createMockLoader()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader)

    const parsed = parseScript(
      [
        '[charaFadeinFSL]',
        '[charaMoveFSR Z 100,0 0.4]',
        '[charaPutFSL Z]',
        '＠',
        'done',
        '[k]',
      ].join('\n'),
      'JP',
      'fs_gaps',
    )

    runtime.loadParsedScript(parsed)
    await runtime.nextStep()

    expect(runtime.getState().gaps.map((g) => g.command)).toEqual([
      'charaFadeinFSL',
      'charaMoveFSR',
      'charaPutFSL',
    ])
  })
})
