import { Container } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import { CameraController } from '../renderer/CameraController.ts'
import { parseCameraHomeArgs } from './cameraHome.ts'

function createCameraStage() {
  const bg = new Container()
  const chara = new Container()
  const camera = new CameraController([bg, chara], 1024, 576)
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
    moveCamera: (opts) => camera.moveCamera(opts),
    getCameraState: () => camera.getCameraState(),
    startShake: (opts) => camera.startShake(opts),
    stopShake: () => camera.stopShake(),
    getShakeState: () => camera.getShakeState(),
    clearSceneAndOverlays: () => camera.clear(),
  }
  return { stage, camera, bg, chara }
}

describe('[cameraHome] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('cameraHome')).toBe(true)
  })

  it('parses 0-arg, 1-arg durations without upper cap, and rejects non-numeric input', () => {
    expect(parseCameraHomeArgs([])).toEqual({ durationSec: 0 })
    expect(parseCameraHomeArgs(['0'])).toEqual({ durationSec: 0 })
    expect(parseCameraHomeArgs(['1.0'])).toEqual({ durationSec: 1 })
    expect(parseCameraHomeArgs(['60.0'])).toEqual({ durationSec: 60 })
    expect(parseCameraHomeArgs(['-2'])).toEqual({ durationSec: 0 })
    expect(parseCameraHomeArgs(['abc'])).toBeNull()
  })

  it('smoothly returns zoomed/panned camera to (0, 0, scale=1), syncs [wait camera], and restores on rollback', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, camera, bg, chara } = createCameraStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[cameraMove 0 120,-60 1.6]',
      '＠マシュ',
      'ズーム中。',
      '[k]',
      '[cameraHome 1.0]',
      '[wait camera]',
      '＠マシュ',
      '元のカメラに戻りました。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0100060210'))

    await runtime.nextStep()
    expect(camera.getCameraState()).toMatchObject({ x: 120, y: -60, scale: 1.6 })

    let step2Done = false
    const step2Promise = runtime.nextStep().then((s) => {
      step2Done = true
      return s
    })
    await new Promise((r) => setTimeout(r, 10))

    // Mid-tween (t = 0.5s / 1.0s)
    camera.update(0.5)
    expect(step2Done).toBe(false)
    expect(camera.getCameraState().x).toBeCloseTo(60)
    expect(camera.getCameraState().y).toBeCloseTo(-30)
    expect(camera.getCameraState().scale).toBeCloseTo(1.3)

    // Complete tween (t = 1.0s)
    camera.update(0.5)
    await step2Promise
    expect(step2Done).toBe(true)
    expect(camera.getCameraState()).toMatchObject({
      x: 0,
      y: 0,
      scale: 1,
      transitioning: false,
    })
    expect(bg.scale.x).toBe(1)
    expect(chara.scale.x).toBe(1)

    // Rollback to step 1 restores the zoomed/panned camera state
    await runtime.prevStep()
    expect(camera.getCameraState()).toMatchObject({ x: 120, y: -60, scale: 1.6 })

    runtime.dispose()
    audio.dispose()
  })

  it('supports 0-arg immediate snap and records non-fatal gap on invalid duration', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, camera } = createCameraStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[cameraMove 0 -80,40 1.5]',
      '[k]',
      '[cameraHome]',
      '[k]',
      '[cameraHome bogus]',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0100062331'))
    await runtime.nextStep()
    expect(camera.getCameraState()).toMatchObject({ x: -80, y: 40, scale: 1.5 })

    await runtime.nextStep()
    expect(camera.getCameraState()).toMatchObject({ x: 0, y: 0, scale: 1, transitioning: false })

    const s3 = await runtime.nextStep()
    expect(s3.gaps.filter((g) => g.command === 'cameraHome')).toHaveLength(1)

    runtime.dispose()
    audio.dispose()
  })
})
