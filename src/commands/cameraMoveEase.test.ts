import { Container } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import { CameraController } from '../renderer/CameraController.ts'
import { evaluateEasing } from '../renderer/tween.ts'
import {
  parseCameraMoveEaseArgs,
  parseCameraRollArgs,
  parseCameraRollMoveArgs,
} from './cameraMoveEase.ts'

describe('[cameraMoveEase], [cameraRoll], [cameraRollMove]', () => {
  it('parses all corpus parameter forms and rejects malformed arguments', () => {
    expect(
      parseCameraMoveEaseArgs(['-100,0', '1.5', 'easeOutSine', '1.2']),
    ).toEqual({
      x: -100,
      y: 0,
      durationSec: 1.5,
      easing: 'easeOutSine',
      scale: 1.2,
    })
    expect(parseCameraMoveEaseArgs(['0,-60', '1.2', 'easeInCubic'])).toEqual({
      x: 0,
      y: -60,
      durationSec: 1.2,
      easing: 'easeInCubic',
    })
    expect(parseCameraMoveEaseArgs(['bad', '1.0', 'easeOutSine'])).toBeNull()
    expect(parseCameraMoveEaseArgs(['0,0', '1.0', 'easeOutSine', '0'])).toBeNull()

    expect(parseCameraRollArgs(['0'])).toEqual({ angleDeg: 0 })
    expect(parseCameraRollArgs(['10', '0,0'])).toEqual({
      angleDeg: 10,
      x: 0,
      y: 0,
    })
    expect(parseCameraRollArgs([])).toBeNull()
    expect(parseCameraRollArgs(['10', 'bad'])).toBeNull()

    expect(parseCameraRollMoveArgs(['0.3', '-359'])).toEqual({
      durationSec: 0.3,
      angleDeg: -359,
    })
    expect(parseCameraRollMoveArgs(['0.3'])).toBeNull()
    expect(parseCameraRollMoveArgs(['abc', '10'])).toBeNull()
  })

  it('evaluates all corpus Robert Penner easing curves accurately at endpoints and midpoint', () => {
    const corpusCurves = [
      'easeInSine',
      'easeOutSine',
      'easeInOutSine',
      'easeInQuad',
      'easeOutQuad',
      'easeInOutQuad',
      'easeInCubic',
      'easeOutCubic',
      'easeInOutCubic',
      'easeInQuart',
      'easeOutQuart',
      'easeInOutQuart',
      'easeInQuint',
      'easeOutQuint',
      'easeInOutQuint',
      'easeInExpo',
      'easeOutExpo',
      'easeInOutExpo',
      'easeInCirc',
      'easeOutCirc',
      'easeInOutCirc',
      'easeInBack',
      'easeOutBack',
      'easeInOutBack',
      'easeInElastic',
      'easeOutElastic',
      'easeInOutElastic',
      'easeInBounce',
      'easeOutBounce',
      'easeInOutBounce',
    ]
    for (const name of corpusCurves) {
      expect(evaluateEasing(name, 0)).toBe(0)
      expect(evaluateEasing(name, 1)).toBe(1)
      expect(Number.isFinite(evaluateEasing(name, 0.5))).toBe(true)
    }
    // easeOutExpo accelerates sharply at start; easeInBack dips negative initially
    expect(evaluateEasing('easeOutExpo', 0.5)).toBeGreaterThan(0.95)
    expect(evaluateEasing('easeInBack', 0.2)).toBeLessThan(0)
    expect(evaluateEasing('easeOutBack', 0.7)).toBeGreaterThan(1)
  })

  it('tweens eased camera moves and non-wrapping camera roll spins in CameraController', () => {
    const target = new Container()
    const camera = new CameraController([target])

    // Eased cameraMoveEase with easeOutExpo reaches >95% at t=0.5
    camera.moveCamera({
      x: 100,
      y: -50,
      scale: 1.5,
      durationSec: 1.0,
      easing: 'easeOutExpo',
    })
    camera.update(0.5)
    expect(camera.getCameraState().x).toBeGreaterThan(95)
    expect(camera.getCameraState().scale).toBeGreaterThan(1.45)
    camera.update(0.5)
    expect(camera.getCameraState().x).toBe(100)
    expect(camera.getCameraState().scale).toBe(1.5)

    // Linear -359 deg spin without angle-wrapping
    camera.rollCamera({ angleDeg: -359, durationSec: 0.4 })
    camera.update(0.2)
    expect(camera.getCameraState().rollDeg).toBeCloseTo(-179.5, 4)
    expect(camera.getCameraState().rollTransitioning).toBe(true)
    expect(target.rotation).toBeCloseTo((179.5 * Math.PI) / 180, 4)
    camera.update(0.2)
    expect(camera.getCameraState().rollDeg).toBe(-359)
    expect(camera.getCameraState().rollTransitioning).toBe(false)

    // Immediate [cameraRoll 10 0,0]
    camera.rollCamera({ angleDeg: 10, x: 0, y: 0, durationSec: 0, instant: true })
    expect(camera.getCameraState().rollDeg).toBe(10)
    expect(camera.getCameraState().x).toBe(0)
    expect(target.rotation).toBeCloseTo((-10 * Math.PI) / 180, 4)

    // clear() resets rollDeg & rotation to 0
    camera.clear()
    expect(camera.getCameraState().rollDeg).toBe(0)
    expect(target.rotation).toBe(0)
  })

  it('executes commands via ScriptRuntime, registers wait channels, and rolls back cleanly', async () => {
    const scriptText = [
      'Before[k]',
      '[cameraMoveEase -100,0 1.5 easeOutSine 1.2]',
      '[wait camera]',
      '[cameraRollMove 0.2 15]',
      '[wait cameraRoll]',
      'Mid[k]',
      '[cameraRoll 0]',
      'After[k]',
    ].join('\n')

    const target = new Container()
    const camera = new CameraController([target])
    const stage: Partial<StageController> = {
      logicalWidth: 1024,
      logicalHeight: 576,
      getBackgroundState: () => ({
        bgId: null,
        fullWidth: false,
        transitioning: false,
        progress: 1,
      }),
      getFadeState: () => ({
        active: false,
        color: 0x000000,
        alpha: 0,
        withFrameFade: false,
        transitioning: false,
        progress: 1,
      }),
      moveCamera: vi.fn((opts) =>
        camera.moveCamera({ ...opts, instant: true }),
      ),
      rollCamera: vi.fn((opts) =>
        camera.rollCamera({ ...opts, instant: true }),
      ),
      getCameraState: () => camera.getCameraState(),
      clearSceneAndOverlays: () => camera.clear(),
    }

    const loader = new AssetLoader()
    const audio = new AudioEngine(loader)
    const runtime = new ScriptRuntime(
      audio,
      loader,
      stage as StageController,
    )

    runtime.loadParsedScript(parseScript(scriptText))
    await runtime.nextStep() // step 1: Before
    expect(camera.getCameraState().x).toBe(0)
    expect(camera.getCameraState().rollDeg).toBe(0)

    await runtime.nextStep() // step 2: Mid
    expect(camera.getCameraState().x).toBe(-100)
    expect(camera.getCameraState().scale).toBe(1.2)
    expect(camera.getCameraState().rollDeg).toBe(15)
    expect(runtime.getState().gaps).toHaveLength(0)

    await runtime.nextStep() // step 3: After
    expect(camera.getCameraState().rollDeg).toBe(0)

    // Rollback to step 2 restores rollDeg = 15
    await runtime.prevStep()
    expect(camera.getCameraState().rollDeg).toBe(15)
    expect(camera.getCameraState().x).toBe(-100)

    // Rollback to step 1 restores neutral camera
    await runtime.prevStep()
    expect(camera.getCameraState().rollDeg).toBe(0)
    expect(camera.getCameraState().x).toBe(0)

    audio.dispose()
  })
})
