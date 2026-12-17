import { describe, expect, it, vi } from 'vitest'
import { AudioEngine } from '../core/audio.ts'
import type { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import { CaptureLayer } from '../renderer/layers/Capture.ts'
import './index.ts'

function createMockLoader(): AssetLoader {
  return {
    fetchScript: vi.fn(),
    loadTexture: vi.fn(),
    loadSvtScript: vi.fn(),
    loadAudioBuffer: vi.fn(),
    prefetchBgm: vi.fn(),
  } as unknown as AssetLoader
}

describe('[capture], [captureRelease], and [specialEffect] + CaptureLayer', () => {
  it('captures, animates cutting split halves on CaptureLayer, and releases cleanly', () => {
    const layer = new CaptureLayer(1024, 576)
    expect(layer.getState()).toEqual({
      hasCapture: false,
      activeSpecialEffect: null,
      progress: 1,
    })

    layer.capture()
    expect(layer.getState().hasCapture).toBe(true)

    const handle = layer.playSpecialEffect('cutting', false)
    expect(layer.getState().activeSpecialEffect).toBe('cutting')
    expect(layer.container.children.length).toBeGreaterThan(0)

    layer.update(0.5)
    expect(layer.getState().progress).toBeCloseTo(0.5, 2)

    handle.settleNow()
    expect(layer.getState().activeSpecialEffect).toBeNull()
    expect(layer.container.children).toHaveLength(0)

    layer.release()
    expect(layer.getState().hasCapture).toBe(false)
  })

  it('executes [capture] + [specialEffect cutting] + [wait specialEffect] + [captureRelease] cleanly in ScriptRuntime', async () => {
    const loader = createMockLoader()
    const captureLayer = new CaptureLayer(1024, 576)

    const stage: Partial<StageController> = {
      logicalWidth: 1024,
      logicalHeight: 576,
      setFullScreen: vi.fn(),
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
      captureStage: () => captureLayer.capture(),
      releaseCapture: () => captureLayer.release(),
      playStageSpecialEffect: (type, instant) => {
        const h = captureLayer.playSpecialEffect(type, instant)
        h.settleNow()
        return h
      },
      getCaptureState: () => captureLayer.getState(),
      clearSceneAndOverlays: () => captureLayer.clear(),
    }

    const runtime = new ScriptRuntime(
      new AudioEngine(loader),
      loader,
      stage as StageController,
    )
    const parsed = parseScript(
      [
        '[capture]',
        '[specialEffect cutting]',
        '[wait specialEffect]',
        '＠ガウェイン',
        'ステップ1',
        '[k]',
        '[captureRelease]',
        '＠ガウェイン',
        'ステップ2',
        '[k]',
      ].join('\n'),
      'JP',
      '0100062811',
    )

    runtime.loadParsedScript(parsed)
    await runtime.nextStep()
    expect(runtime.getState().gaps).toHaveLength(0)
    expect(captureLayer.getState().hasCapture).toBe(true)

    await runtime.nextStep()
    expect(runtime.getState().gaps).toHaveLength(0)
    expect(captureLayer.getState().hasCapture).toBe(false)

    // Rollback to step 1 replays [capture] cleanly
    await runtime.prevStep()
    expect(runtime.getState().step).toBe(1)
    expect(captureLayer.getState().hasCapture).toBe(true)
  })

  it('records a non-fatal gap when [specialEffect] omits effectType', async () => {
    const loader = createMockLoader()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader)

    runtime.loadParsedScript(
      parseScript(['[specialEffect]', '＠', 'end', '[k]'].join('\n'), 'JP', 'se_gap'),
    )
    await runtime.nextStep()
    expect(runtime.getState().gaps).toHaveLength(1)
    expect(runtime.getState().gaps[0].command).toBe('specialEffect')
  })
})
