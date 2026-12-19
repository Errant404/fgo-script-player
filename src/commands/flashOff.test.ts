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
    startFlash: (opts) => overlays.startFlash(opts),
    stopFlash: (durationSec, instant) => overlays.stopFlash(durationSec, instant),
    getFlashState: () => overlays.getFlashState(),
    getWipeState: () => ({ ...wipeState }),
    clearSceneAndOverlays: () => overlays.clear(),
  }

  return { stage, overlays }
}

describe('[flashOff] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('flashOff')).toBe(true)
  })

  it('immediately clears an active looping [flashin loop] overlay and restores it on rollback', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, overlays } = createOverlayStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = parseScript(
      [
        '[flashin loop 0.5 0.5 FF000080 00000000]',
        '＠警告',
        '警報発生中！',
        '[k]',
        '[flashOff]',
        '＠警告',
        '警報停止。',
        '[k]',
      ].join('\n'),
      'JP',
      '0300000310',
    )
    runtime.loadParsedScript(script)

    // Step 1: looping red flash is active
    const s1 = await runtime.nextStep()
    expect(s1.gaps).toHaveLength(0)
    expect(s1.flash?.active).toBe(true)
    expect(s1.flash?.mode).toBe('loop')

    overlays.update(0.25)
    expect(overlays.getFlashState().alpha).toBeGreaterThan(0.1)

    // Step 2: [flashOff] immediately clears to alpha = 0, active = false, phase = idle
    const s2 = await runtime.nextStep()
    expect(s2.gaps).toHaveLength(0)
    expect(s2.flash?.active).toBe(false)
    expect(s2.flash?.alpha).toBe(0)
    expect(s2.flash?.phase).toBe('idle')

    // Rollback to step 1 restores active looping flash
    const rb1 = await runtime.prevStep()
    expect(rb1.flash?.active).toBe(true)
    expect(rb1.flash?.mode).toBe('loop')

    runtime.dispose()
    audio.dispose()
  })

  it('supports optional 1-arg duration ([flashOff 0.4]) and is idempotent when no flash is active', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, overlays } = createOverlayStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = parseScript(
      [
        '[flashOff]',
        '＠語り',
        'フラッシュ無しでも安全。',
        '[k]',
        '[flashin loop 0.6 0.5 FFFFFFAF FFFFFF00]',
        '＠語り',
        '点滅中。',
        '[k]',
        '[flashOff 0.4]',
        '＠語り',
        '0.4秒でフェードオフ。',
        '[k]',
      ].join('\n'),
      'JP',
      '9405710320',
    )
    runtime.loadParsedScript(script)

    const s1 = await runtime.nextStep()
    expect(s1.gaps).toHaveLength(0)
    expect(s1.flash?.alpha).toBe(0)

    const s2 = await runtime.nextStep()
    expect(s2.flash?.active).toBe(true)
    overlays.update(0.6)
    expect(overlays.getFlashState().alpha).toBeGreaterThan(0.4)

    const s3 = await runtime.nextStep()
    expect(s3.gaps).toHaveLength(0)
    expect(s3.flash?.active).toBe(true)
    overlays.update(0.4)
    expect(overlays.getFlashState().alpha).toBe(0)
    expect(overlays.getFlashState().active).toBe(false)

    runtime.dispose()
    audio.dispose()
  })

  it('records a non-fatal gap on invalid non-numeric argument', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage } = createOverlayStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    runtime.loadParsedScript(
      parseScript(['[flashOff invalid]', '[k]'].join('\n'), 'JP', 'bad'),
    )

    const state = await runtime.nextStep()
    expect(state.gaps).toHaveLength(1)
    expect(state.gaps[0].command).toBe('flashOff')

    runtime.dispose()
    audio.dispose()
  })
})
