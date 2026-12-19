import { describe, expect, it } from 'vitest'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import { SubCameraLayer } from '../renderer/layers/SubCamera.ts'
import './enableFullScreen.ts'
import './k.ts'
import './subCameraCore.ts'
import './subRenderMotion.ts'
import { normalizeSubRenderEasing } from './subRenderMotion.ts'
import './wait.ts'

function createSubCameraTestStage(subCamera: SubCameraLayer): StageController {
  return {
    logicalWidth: 1344,
    logicalHeight: 576,
    setFullScreen: () => {},
    clearSceneAndOverlays: () => subCamera.clear(),
    setSubCameraOn: subCamera.setSubCameraOn.bind(subCamera),
    setSubCameraOff: subCamera.setSubCameraOff.bind(subCamera),
    setCharaLayer: subCamera.setCharaLayer.bind(subCamera),
    fadeInSubRender: subCamera.fadeInSubRender.bind(subCamera),
    fadeOutSubRender: subCamera.fadeOutSubRender.bind(subCamera),
    setSubRenderDepth: subCamera.setSubRenderDepth.bind(subCamera),
    moveSubRender: subCamera.moveSubRender.bind(subCamera),
    setSubRenderScale: subCamera.setSubRenderScale.bind(subCamera),
    moveSubRenderScale: subCamera.moveSubRenderScale.bind(subCamera),
    startSubRenderShake: subCamera.startSubRenderShake.bind(subCamera),
    stopSubRenderShake: subCamera.stopSubRenderShake.bind(subCamera),
    getSubCameraState: subCamera.getSubCameraState.bind(subCamera),
    getBackgroundState: () => ({
      bgId: null,
      fullWidth: false,
      transitioning: false,
      progress: 1,
    }),
    getFadeState: () => ({
      color: 0,
      alpha: 0,
      active: false,
      progress: 1,
      withFrameFade: false,
    }),
  } as unknown as StageController
}

describe('cmd/subRenderMotion', () => {
  it('normalizes corpus easing typos cleanly', () => {
    expect(normalizeSubRenderEasing('easeOutCibic')).toBe('easeOutCubic')
    expect(normalizeSubRenderEasing('easeinCibic')).toBe('easeInCubic')
    expect(normalizeSubRenderEasing('easeOutQubic')).toBe('easeOutCubic')
    expect(normalizeSubRenderEasing('easeOutSine')).toBe('easeOutSine')
  })

  it('handles optional #channel, FS offsets, easing, scale, and 0-arg [wait subRender*]', async () => {
    const subCamera = new SubCameraLayer(1344, 576)
    const stage = createSubCameraTestStage(subCamera)
    const loader = new AssetLoader()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)

    const script = parseScript(
      [
        '[enableFullScreen]',
        '[subCameraOn 2]',
        '[subRenderScale 1.2]',
        '[subRenderMove 0,-350 0.4]',
        '[wait subRenderMove]',
        '[subRenderMoveFSSideR #A 230,-200 0.3]',
        '[wait subRenderMoveFSSideR]',
        '[subRenderMoveEaseFSL #B -305,-250 0.4 easeOutCibic]',
        '[subRenderMoveScaleEase #B 1.5 0.5 easeOutSine]',
        '[wait subRenderMoveScale]',
        '＠',
        'motion done',
        '[k]',
      ].join('\n'),
      'JP',
      '0300130010',
    )

    runtime.loadParsedScript(script)
    const state = await runtime.nextStep({ instant: true })
    expect(state.gaps).toHaveLength(0)

    const subState = subCamera.getSubCameraState()
    expect(subState.channels['#A']).toMatchObject({
      x: 390, // 230 + 160 FS right offset
      y: -200,
      scale: 1.2,
    })
    expect(subState.channels['#B']).toMatchObject({
      x: -465, // -305 - 160 FS left offset
      y: -250,
      scale: 1.5,
    })
    subCamera.destroy()
  })

  it('animates move, scale, and shake/stop lifecycle in SubCameraLayer and resets cleanly on [subCameraOff]', async () => {
    const subCamera = new SubCameraLayer(1024, 576)
    subCamera.setSubCameraOn(2)
    subCamera.fadeInSubRender({ channel: '#A', durationSec: 0, x: 0, y: 0, instant: true })

    const moveHandle = subCamera.moveSubRender({
      channel: '#A',
      x: 200,
      y: -100,
      durationSec: 0.4,
      easing: 'easeOutCubic',
    })
    const scaleHandle = subCamera.moveSubRenderScale({
      channel: '#A',
      scale: 1.4,
      durationSec: 0.4,
      easing: 'easeOutSine',
    })
    const shakeHandle = subCamera.startSubRenderShake({
      channel: '#A',
      cycleSec: 0.1,
      xAmp: 20,
      yAmp: 10,
      durationSec: 0,
    })

    subCamera.update(0.2)
    const mid = subCamera.getSubCameraState().channels['#A']
    expect(mid.x).toBeGreaterThan(0)
    expect(mid.scale).toBeGreaterThan(1)
    expect(mid.shaking).toBe(true)

    subCamera.update(0.3)
    await Promise.all([moveHandle.promise, scaleHandle.promise])
    expect(subCamera.getSubCameraState().channels['#A']).toMatchObject({
      x: 200,
      y: -100,
      scale: 1.4,
      shaking: true,
    })

    subCamera.stopSubRenderShake('#A')
    await shakeHandle.promise
    expect(subCamera.getSubCameraState().channels['#A'].shaking).toBe(false)

    subCamera.setSubCameraOff()
    expect(subCamera.getSubCameraState().channels['#A']).toMatchObject({
      x: 0,
      y: 0,
      scale: 1,
      shaking: false,
    })
    subCamera.destroy()
  })
})
