import { describe, expect, it } from 'vitest'
import './index.ts'
import { Container } from 'pixi.js'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import { CameraController } from '../renderer/CameraController.ts'
import { parseBlurArgs, parseBlurOffArgs } from './blur.ts'

function createCameraStage() {
  const camera = new CameraController([new Container(), new Container()])
  const stage = {
    logicalWidth: 1024,
    logicalHeight: 576,
    setFullScreen: () => {},
    setBackground: () => ({ promise: Promise.resolve(), settleNow: () => {} }),
    getBackgroundState: () => ({
      bgId: null,
      fullWidth: false,
      transitioning: false,
      progress: 1,
    }),
    startFade: () => ({ promise: Promise.resolve(), settleNow: () => {} }),
    waitFade: () => Promise.resolve(),
    getFadeState: () => ({
      color: 0,
      alpha: 0,
      active: false,
      progress: 1,
      withFrameFade: false,
    }),
    setBlur: (opts: Parameters<CameraController['setBlur']>[0]) =>
      camera.setBlur(opts),
    clearBlur: (dur?: number, instant?: boolean) =>
      camera.clearBlur(dur, instant),
    getBlurState: () => camera.getBlurState(),
    clearSceneAndOverlays: () => camera.clear(),
  } as unknown as StageController
  return { camera, stage }
}

describe('[blur] and [blurOff] commands', () => {
  it('auto-registers blur and blurOff and parses all JP-corpus forms', () => {
    expect(commandRegistry.has('blur')).toBe(true)
    expect(commandRegistry.has('blurOff')).toBe(true)

    expect(parseBlurArgs(['lens', '1', '3', '20'])).toEqual({
      type: 'lens',
      durationSec: 1,
      strength: 3,
      maxDepth: 20,
    })
    expect(
      parseBlurArgs(['motion', '0.3', '4', '10', '0.5', '0.6', '0.05', '100']),
    ).toEqual({
      type: 'motion',
      durationSec: 0.3,
      strength: 4,
      maxDepth: 10,
    })
    expect(
      parseBlurArgs(['glass', '0.1', '4', '50', 'frosted_glass', '1.5', '20']),
    ).toEqual({
      type: 'glass',
      durationSec: 0.1,
      strength: 4,
      maxDepth: 50,
    })
    expect(parseBlurArgs(['unknown', '1', '3'])).toBeNull()
    expect(parseBlurArgs(['lens', 'bad', '3'])).toBeNull()

    expect(parseBlurOffArgs([])).toEqual({ type: null, durationSec: 0 })
    expect(parseBlurOffArgs(['1.0'])).toEqual({ type: null, durationSec: 1.0 })
    expect(parseBlurOffArgs(['lens', '0.1'])).toEqual({
      type: 'lens',
      durationSec: 0.1,
    })
    expect(parseBlurOffArgs(['lens', '0.4', '2', '1'])).toEqual({
      type: 'lens',
      durationSec: 0.4,
    })
    expect(parseBlurOffArgs(['invalid'])).toBeNull()
  })

  it('tweens blur strength smoothly, clears on [blurOff], and restores prior blur state on prevStep rollback', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { camera, stage } = createCameraStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[blur lens 1.0 4 20]',
      '＠マシュ',
      '視界がぼやけます……！',
      '[k]',
      '[blurOff lens 0.5]',
      '＠マシュ',
      'はっきり見えました。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0300050610'))
    const s1 = await runtime.nextStep()
    expect(s1.gaps).toEqual([
      expect.objectContaining({ command: 'blur', level: 'degraded' }),
    ])
    expect(camera.getBlurState().active).toBe(true)
    expect(camera.getBlurState().type).toBe('lens')

    // Mid-tween step (0.5s of 1.0s -> strength = 2)
    camera.update(0.5)
    expect(camera.getBlurState().strength).toBeCloseTo(2)
    camera.update(0.5)
    expect(camera.getBlurState().strength).toBeCloseTo(4)
    expect(camera.getBlurState().transitioning).toBe(false)

    // Step 2: [blurOff lens 0.5] fades down to 0 and clears
    const s2 = await runtime.nextStep()
    expect(s2.gaps).toEqual([
      expect.objectContaining({ command: 'blur', level: 'degraded' }),
    ])
    camera.update(0.25)
    expect(camera.getBlurState().strength).toBeCloseTo(2)
    camera.update(0.25)
    expect(camera.getBlurState().active).toBe(false)
    expect(camera.getBlurState().strength).toBe(0)
    expect(camera.getBlurState().type).toBeNull()

    // Rollback to step 1 restarts step 1 blur cleanly
    await runtime.prevStep()
    expect(camera.getBlurState().active).toBe(true)
    expect(camera.getBlurState().type).toBe('lens')
    camera.update(1.0)
    expect(camera.getBlurState().strength).toBeCloseTo(4)

    runtime.dispose()
    audio.dispose()
  })

  it('records non-fatal gaps on invalid arguments', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage } = createCameraStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[blur]',
      '[blurOff nope]',
      '＠マシュ',
      'テスト。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0300050610'))
    const st = await runtime.nextStep()
    expect(st.gaps.filter((g) => g.command === 'blur')).toHaveLength(1)
    expect(st.gaps.filter((g) => g.command === 'blurOff')).toHaveLength(1)

    runtime.dispose()
    audio.dispose()
  })
})
