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
import { parseCameraFilterArgs } from './cameraFilter.ts'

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
    setCameraFilter: (filter) => camera.setFilter(filter),
    startShake: (opts) => camera.startShake(opts),
    stopShake: () => camera.stopShake(),
    getShakeState: () => camera.getShakeState(),
    clearSceneAndOverlays: () => camera.clear(),
  }
  return { stage, camera, bg, chara }
}

describe('[cameraFilter] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('cameraFilter')).toBe(true)
  })

  it('parses all corpus-observed filter types (gray, normal, 0-arg, inversion, darkred, 7-arg aberration) and rejects unknown', () => {
    expect(parseCameraFilterArgs([])).toEqual({ ok: true, value: { type: 'normal' } })
    expect(parseCameraFilterArgs(['normal'])).toEqual({ ok: true, value: { type: 'normal' } })
    expect(parseCameraFilterArgs(['gray'])).toEqual({ ok: true, value: { type: 'gray' } })
    expect(parseCameraFilterArgs(['inversion'])).toEqual({
      ok: true,
      value: { type: 'inversion' },
    })
    expect(parseCameraFilterArgs(['darkred'])).toEqual({ ok: true, value: { type: 'darkred' } })
    expect(parseCameraFilterArgs(['sepia'])).toEqual({ ok: true, value: { type: 'sepia' } })
    expect(
      parseCameraFilterArgs(['aberration', '1', '2', '1', '-2', '-1', '2']),
    ).toEqual({
      ok: true,
      value: { type: 'aberration', offsets: [1, 2, 1, -2, -1, 2] },
    })
    expect(parseCameraFilterArgs(['unknownFilter']).ok).toBe(false)
  })

  it('applies and clears camera filter state across steps and restores cleanly on rollback', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, camera } = createCameraStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '＠マシュ',
      '通常画面。',
      '[k]',
      '[cameraFilter gray]',
      '＠マシュ',
      '回想モノクロ画面。',
      '[k]',
      '[cameraFilter darkred]',
      '＠マシュ',
      '深紅フィルター。',
      '[k]',
      '[cameraFilter normal]',
      '＠マシュ',
      '元に戻りました。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0200021410'))

    await runtime.nextStep()
    expect(camera.getCameraState().filter).toBeNull()

    await runtime.nextStep()
    expect(camera.getCameraState().filter).toEqual({ type: 'gray' })

    await runtime.nextStep()
    expect(camera.getCameraState().filter).toEqual({ type: 'darkred' })

    await runtime.nextStep()
    expect(camera.getCameraState().filter).toBeNull()

    // Rollback to step 2 restores gray filter cleanly
    await runtime.prevStep()
    await runtime.prevStep()
    expect(camera.getCameraState().filter).toEqual({ type: 'gray' })

    runtime.dispose()
    audio.dispose()
  })

  it('supports 0-arg clear, 7-arg aberration, and records non-fatal gap on unknown filter', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, camera } = createCameraStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[cameraFilter aberration 0 5.0 0 0 0 -5.0]',
      '[k]',
      '[cameraFilter]',
      '[k]',
      '[cameraFilter bogus]',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '9415801030'))

    await runtime.nextStep()
    expect(camera.getCameraState().filter).toEqual({
      type: 'aberration',
      offsets: [0, 5, 0, 0, 0, -5],
    })

    await runtime.nextStep()
    expect(camera.getCameraState().filter).toBeNull()

    const s3 = await runtime.nextStep()
    expect(s3.gaps).toEqual([
      expect.objectContaining({
        command: 'cameraFilter',
        line: 1,
        level: 'degraded',
      }),
      expect.objectContaining({
        command: 'cameraFilter',
        line: 5,
      }),
    ])

    runtime.dispose()
    audio.dispose()
  })
})
