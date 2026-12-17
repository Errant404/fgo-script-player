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
import { parseCameraMoveArgs } from './cameraMove.ts'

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

describe('[cameraMove] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('cameraMove')).toBe(true)
  })

  it('parses standard 3-arg, 2-arg comma-joined typo, 2-arg omitted scale, and invalid forms', () => {
    expect(parseCameraMoveArgs(['0', '0,-100', '1.5'])).toEqual({
      durationSec: 0,
      x: 0,
      y: -100,
      scale: 1.5,
    })
    expect(parseCameraMoveArgs(['0.1', '0,30,1.4'])).toEqual({
      durationSec: 0.1,
      x: 0,
      y: 30,
      scale: 1.4,
    })
    expect(parseCameraMoveArgs(['0.4', '0,10'])).toEqual({
      durationSec: 0.4,
      x: 0,
      y: 10,
    })
    expect(parseCameraMoveArgs(['1.0'])).toBeNull()
    expect(parseCameraMoveArgs(['bad', '0,0', '1.0'])).toBeNull()
  })

  it('interpolates camera pan/zoom, syncs [wait camera], composes with shake, and restores on rollback', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, camera, bg, chara } = createCameraStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '＠マシュ',
      '通常カメラ。',
      '[k]',
      '[cameraMove 1.0 100,-80 1.4]',
      '[wait camera]',
      '＠マシュ',
      'ズームイン完了。',
      '[k]',
      '[cameraMove 0 0,0 1.0]',
      '＠マシュ',
      'リセット。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0100060110'))
    await runtime.nextStep()
    expect(camera.getCameraState()).toMatchObject({ x: 0, y: 0, scale: 1, transitioning: false })

    let step2Done = false
    const step2Promise = runtime.nextStep().then((s) => {
      step2Done = true
      return s
    })
    await new Promise((r) => setTimeout(r, 10))

    // Mid-tween (t = 0.5s / 1.0s)
    camera.update(0.5)
    expect(step2Done).toBe(false)
    expect(camera.getCameraState().x).toBeCloseTo(50)
    expect(camera.getCameraState().y).toBeCloseTo(-40)
    expect(camera.getCameraState().scale).toBeCloseTo(1.2)
    expect(bg.scale.x).toBeCloseTo(1.2)
    expect(chara.scale.x).toBeCloseTo(1.2)

    // Complete tween (t = 1.0s)
    camera.update(0.5)
    await step2Promise
    expect(step2Done).toBe(true)
    expect(camera.getCameraState()).toMatchObject({
      x: 100,
      y: -80,
      scale: 1.4,
      transitioning: false,
    })

    // Rollback to step 1 restores identity camera
    await runtime.prevStep()
    expect(camera.getCameraState()).toMatchObject({ x: 0, y: 0, scale: 1 })
    expect(bg.scale.x).toBe(1)
    expect(bg.pivot.x).toBe(0)

    // Instant seek to step 3 resets camera cleanly
    await runtime.seekToStep(3)
    expect(camera.getCameraState()).toMatchObject({ x: 0, y: 0, scale: 1 })

    runtime.dispose()
    audio.dispose()
  })

  it('records non-fatal gaps on invalid arguments', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage } = createCameraStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    runtime.loadParsedScript(parseScript('[cameraMove]\n＠マシュ\nテスト。\n[k]\n', 'JP', '0100060110'))
    const st = await runtime.nextStep()
    expect(st.gaps.filter((g) => g.command === 'cameraMove')).toHaveLength(1)

    runtime.dispose()
    audio.dispose()
  })
})
