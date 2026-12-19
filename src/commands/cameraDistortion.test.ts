import { Container } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import { CameraController } from '../renderer/CameraController.ts'
import {
  parseDistortionStartArgs,
  parseStretchArgs,
} from './cameraDistortion.ts'

describe('[distortionstart], [distortionstop], [stretchin], [stretchout]', () => {
  it('parses all corpus parameter forms and rejects malformed arguments', () => {
    expect(
      parseDistortionStartArgs(['3.5', '0.5', '0.5', '0.4', '0.4', '10.0']),
    ).toEqual({
      durationSec: 3.5,
      centerX: 0.5,
      centerY: 0.5,
      strength: 0.4,
      scale: 0.4,
      angleDeg: 10,
    })
    expect(
      parseDistortionStartArgs(['0.0', '0.5', '0.5', '0.0', '0.0', '100.0']),
    ).toEqual({
      durationSec: 0,
      centerX: 0.5,
      centerY: 0.5,
      strength: 0,
      scale: 0,
      angleDeg: 100,
    })
    expect(parseDistortionStartArgs(['3.5', '0.5'])).toBeNull()
    expect(
      parseDistortionStartArgs(['3.5', '0.5', '0.5', '0.4', '-1', '10.0']),
    ).toBeNull()

    expect(parseStretchArgs(['full', '0.5', '5.0'])).toEqual({
      target: 'full',
      durationSec: 0.5,
      scale: 5,
    })
    expect(parseStretchArgs(['full', '0.5'])).toBeNull()
    expect(parseStretchArgs(['full', '0.5', '0'])).toBeNull()
  })

  it('tweens distortion progress and stretch scale in CameraController and resets cleanly on clear()', () => {
    const target = new Container()
    const camera = new CameraController([target])

    camera.startDistortion({
      durationSec: 1.0,
      centerX: 0.5,
      centerY: 0.5,
      strength: 1.0,
      scale: 1.0,
      angleDeg: 100,
    })
    camera.update(0.5)
    expect(camera.getDistortionState().active).toBe(true)
    expect(camera.getDistortionState().progress).toBeCloseTo(0.5, 4)
    camera.update(0.5)
    expect(camera.getDistortionState().progress).toBe(1)

    camera.stopDistortion(0.5)
    camera.update(0.25)
    expect(camera.getDistortionState().progress).toBeCloseTo(0.5, 4)
    camera.update(0.25)
    expect(camera.getDistortionState().active).toBe(false)
    expect(camera.getDistortionState().progress).toBe(0)

    camera.setStretch({ durationSec: 0.5, scale: 3.0 })
    camera.update(0.25)
    expect(camera.getStretchState().scale).toBeCloseTo(2.0, 4)
    expect(target.scale.x).toBeCloseTo(2.0, 4)
    camera.update(0.25)
    expect(camera.getStretchState().scale).toBe(3)
    expect(target.scale.x).toBe(3)

    camera.clear()
    expect(camera.getDistortionState().active).toBe(false)
    expect(camera.getStretchState().active).toBe(false)
    expect(camera.getStretchState().scale).toBe(1)
    expect(target.scale.x).toBe(1)
  })

  it('executes distortion/stretch commands via ScriptRuntime with wait channels and prevStep() rollback', async () => {
    const scriptText = [
      'Before[k]',
      '[distortionstart 1.0 0.5 0.5 1.0 1.0 100.0]',
      '[wait distortion]',
      '[stretchout full 0.5 2.0]',
      '[wait stretch]',
      'Active[k]',
      '[distortionstop 0.1]',
      '[stretchin full 0.1 1.0]',
      'Cleared[k]',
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
      startDistortion: vi.fn((opts) =>
        camera.startDistortion({ ...opts, instant: true }),
      ),
      stopDistortion: vi.fn((dur) => camera.stopDistortion(dur, true)),
      setStretch: vi.fn((opts) =>
        camera.setStretch({ ...opts, instant: true }),
      ),
      clearSceneAndOverlays: () => camera.clear(),
    }

    const loader = new AssetLoader()
    const audio = new AudioEngine(loader)
    const runtime = new ScriptRuntime(audio, loader, stage as StageController)
    runtime.loadParsedScript(parseScript(scriptText))

    await runtime.nextStep() // step 1: Before
    expect(camera.getDistortionState().active).toBe(false)
    expect(camera.getStretchState().scale).toBe(1)

    await runtime.nextStep() // step 2: Active
    expect(camera.getDistortionState().active).toBe(true)
    expect(camera.getStretchState().scale).toBe(2)
    expect(runtime.getState().gaps.map((g) => [g.command, g.level])).toEqual([
      ['distortionstart', 'degraded'],
      ['stretchout', 'degraded'],
    ])

    await runtime.nextStep() // step 3: Cleared
    expect(camera.getDistortionState().active).toBe(false)
    expect(camera.getStretchState().scale).toBe(1)

    // Rollback to step 2 restores distortion & stretch
    await runtime.prevStep()
    expect(camera.getDistortionState().active).toBe(true)
    expect(camera.getStretchState().scale).toBe(2)

    audio.dispose()
  })
})
