import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type {
  BackgroundState,
  StageController,
  WipeState,
} from '../core/types.ts'
import { OverlayLayer } from '../renderer/layers/Overlay.ts'
import { parseFadeMoveArgs } from './fadeMove.ts'

function createOverlayStage() {
  const overlays = new OverlayLayer()
  const bgState: BackgroundState = {
    bgId: null,
    fullWidth: false,
    transitioning: false,
    progress: 1,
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
    startFade: (opts) => overlays.startFade(opts),
    waitFade: () => overlays.waitFade(),
    getFadeState: () => overlays.getFadeState(),
    getWipeState: () => ({ ...wipeState }),
    clearSceneAndOverlays: () => overlays.clear(),
  }

  return { stage, overlays }
}

describe('parseFadeMoveArgs', () => {
  it('parses named colors, hex colors, durations, and clamped target alphas', () => {
    expect(parseFadeMoveArgs(['white', '1.5', '0.9'])).toEqual({
      ok: true,
      value: { color: 0xffffff, durationSec: 1.5, targetAlpha: 0.9 },
    })
    expect(parseFadeMoveArgs(['8b008b', '0.4', '0.5'])).toEqual({
      ok: true,
      value: { color: 0x8b008b, durationSec: 0.4, targetAlpha: 0.5 },
    })
    expect(parseFadeMoveArgs(['black', '0', '1.5'])).toEqual({
      ok: true,
      value: { color: 0x000000, durationSec: 0, targetAlpha: 1 },
    })
    expect(parseFadeMoveArgs(['black', '0.2', '-0.3'])).toEqual({
      ok: true,
      value: { color: 0x000000, durationSec: 0.2, targetAlpha: 0 },
    })
  })

  it('rejects missing or invalid color, duration, or targetAlpha', () => {
    expect(parseFadeMoveArgs([]).ok).toBe(false)
    expect(parseFadeMoveArgs(['notacolor', '1.0', '0.5']).ok).toBe(false)
    expect(parseFadeMoveArgs(['black']).ok).toBe(false)
    expect(parseFadeMoveArgs(['black', 'abc', '0.5']).ok).toBe(false)
    expect(parseFadeMoveArgs(['black', '1.0', 'xyz']).ok).toBe(false)
  })
})

describe('[fadeMove] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('fadeMove')).toBe(true)
  })

  it('ramps linearly from current alpha to targetAlpha, supports [wait fade], and rolls back cleanly', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, overlays } = createOverlayStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = parseScript(
      [
        '[fadein black 0]',
        '[fadeMove white 1.0 0.8]',
        '＠語り',
        'フェード開始。',
        '[k]',
        '[fadeMove white 1.0 0.2]',
        '＠語り',
        '0.8から0.2へ。',
        '[k]',
        '[fadeMove 8b008b 0 0.5]',
        '＠語り',
        '即時0.5。',
        '[k]',
      ].join('\n'),
      'JP',
      '0100031430',
    )
    runtime.loadParsedScript(script)
    expect(overlays.getFadeState().alpha).toBe(1)

    // Step 1: opens curtain then ramps from 0 -> 0.8
    const s1 = await runtime.nextStep()
    expect(s1.gaps).toHaveLength(0)
    expect(s1.fade.color).toBe(0xffffff)
    expect(s1.fade.active).toBe(true)
    expect(s1.fade.alpha).toBeCloseTo(0, 5)

    // Advance ticker halfway (0.5s -> alpha = 0.4) and to completion (1.0s -> alpha = 0.8)
    overlays.update(0.5)
    expect(overlays.getFadeState().alpha).toBeCloseTo(0.4, 5)
    overlays.update(0.5)
    expect(overlays.getFadeState().alpha).toBeCloseTo(0.8, 5)
    expect(overlays.getFadeState().active).toBe(false)

    // Step 2: starts from current alpha (0.8) -> 0.2
    const s2 = await runtime.nextStep()
    expect(s2.fade.active).toBe(true)
    expect(s2.fade.alpha).toBeCloseTo(0.8, 5)
    overlays.update(0.5)
    expect(overlays.getFadeState().alpha).toBeCloseTo(0.5, 5)
    overlays.update(0.5)
    expect(overlays.getFadeState().alpha).toBeCloseTo(0.2, 5)

    // Step 3: duration 0 snaps immediately to 8b008b @ 0.5
    const s3 = await runtime.nextStep()
    expect(s3.fade.color).toBe(0x8b008b)
    expect(s3.fade.alpha).toBeCloseTo(0.5, 5)
    expect(s3.fade.active).toBe(false)

    // Rollback to step 1 snaps cleanly to 0.8 white
    const rb1 = await runtime.seekToStep(1)
    expect(rb1.fade.color).toBe(0xffffff)
    overlays.update(1.0)
    expect(overlays.getFadeState().alpha).toBeCloseTo(0.8, 5)

    runtime.dispose()
    audio.dispose()
  })

  it('records non-fatal gaps on invalid arguments', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage } = createOverlayStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    runtime.loadParsedScript(
      parseScript(['[fadeMove]', '[fadeMove black 1.0 bad]', '[k]'].join('\n'), 'JP', 'bad'),
    )

    const state = await runtime.nextStep()
    expect(state.gaps).toHaveLength(2)
    expect(state.gaps.every((g) => g.command === 'fadeMove')).toBe(true)

    runtime.dispose()
    audio.dispose()
  })
})
