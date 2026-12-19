import { describe, expect, it, vi } from 'vitest'
import { AudioEngine } from '../core/audio.ts'
import type { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import { SubCameraLayer } from '../renderer/layers/SubCamera.ts'
import {
  parseSubCameraMoveArgs,
  parseSubCameraMoveEaseArgs,
  parseSubCameraRollArgs,
  parseSubStretchoutArgs,
} from './subCameraEffects.ts'
import './index.ts'

function createMockLoader(): AssetLoader {
  return {
    fetchScript: vi.fn(),
    loadTexture: vi.fn(),
    loadSvtScript: vi.fn(async () => null),
    loadAudioBuffer: vi.fn(),
    prefetchBgm: vi.fn(),
  } as unknown as AssetLoader
}

function createStageWithSubCamera(): {
  stage: StageController
  subCamera: SubCameraLayer
} {
  const subCamera = new SubCameraLayer()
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
      color: 0,
      alpha: 0,
      active: false,
      progress: 1,
      withFrameFade: false,
    }),
    setSubCameraOn: (c) => subCamera.setSubCameraOn(c),
    setSubCameraOff: () => subCamera.setSubCameraOff(),
    setCharaLayer: (slot, plane, ch) => subCamera.setCharaLayer(slot, plane, ch),
    fadeInSubRender: (opts) => subCamera.fadeInSubRender(opts),
    fadeOutSubRender: (opts) => subCamera.fadeOutSubRender(opts),
    setSubRenderDepth: (ch, d) => subCamera.setSubRenderDepth(ch, d),
    moveSubCamera: (opts) => subCamera.moveSubCamera(opts),
    homeSubCamera: (ch, dur, inst) => subCamera.homeSubCamera(ch, dur, inst),
    rollSubCamera: (opts) => subCamera.rollSubCamera(opts),
    rollMoveSubCamera: (opts) => subCamera.rollMoveSubCamera(opts),
    setSubBlur: (opts) => subCamera.setSubBlur(opts),
    clearSubBlur: (ch, dur, inst) => subCamera.clearSubBlur(ch, dur, inst),
    setSubStretch: (en) => subCamera.setSubStretch(en),
    setSubStretchout: (opts) => subCamera.setSubStretchout(opts),
    getSubCameraState: () => subCamera.getSubCameraState(),
    clearSceneAndOverlays: () => subCamera.clear(),
  }
  return { stage: stage as StageController, subCamera }
}

describe('[subCameraEffects] command family (11 commands)', () => {
  it('parses move, moveEase, 2-arg/3-arg roll, and stretchout arguments', () => {
    expect(parseSubCameraMoveArgs(['#A', '1.0', '55,-20', '1.1'])).toEqual({
      channel: '#A',
      durationSec: 1.0,
      x: 55,
      y: -20,
      scale: 1.1,
    })
    expect(
      parseSubCameraMoveEaseArgs(['#C', '50,0', '0.5', 'easeOutQuart', '1.2']),
    ).toEqual({
      channel: '#C',
      x: 50,
      y: 0,
      durationSec: 0.5,
      easing: 'easeOutQuart',
      scale: 1.2,
    })
    expect(parseSubCameraRollArgs(['#A', '30'])).toEqual({
      channel: '#A',
      angleDeg: 30,
      pivotX: 0,
      pivotY: 0,
    })
    expect(parseSubCameraRollArgs(['#B', '340', '10,-20'])).toEqual({
      channel: '#B',
      angleDeg: 340,
      pivotX: 10,
      pivotY: -20,
    })
    expect(parseSubStretchoutArgs(['#A', 'full', '0.8', '1.1'])).toEqual({
      channel: '#A',
      target: 'full',
      durationSec: 0.8,
      scale: 1.1,
    })
  })

  it('executes move, moveEase, home, roll, rollMove, blur/blur2, stretch/stretchout and cleans up on rollback', async () => {
    const loader = createMockLoader()
    const { stage, subCamera } = createStageWithSubCamera()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)

    const script = [
      '＠マシュ',
      'step1',
      '[k]',
      '[subCameraOn 3]',
      '[subCameraMove #A 0 55,-20 1.2]',
      '[subCameraMoveEase #C 50,0 0 easeOutQuart 1.3]',
      '[subCameraRoll #A 22 0,0]',
      '[subCameraRollMove #B 0 -60]',
      '[subBlur #A lens 0 2 10 1.0 subBlur]',
      '[subBlur2 #C motion 0 4 10 0.5 0.5 0.05 100 1.0 subBlur]',
      '[subStretch on]',
      '[subStretchout #A full 0 1.4]',
      '[wait subStretch #A]',
      '[wait subCamera]',
      '＠マシュ',
      'step2',
      '[k]',
      '[subCameraHome #A 0]',
      '[subBlurOff #A lens 0 normal]',
      '[subBlur2Off #C lens 0 normal]',
      '[subStretch off]',
      '＠マシュ',
      'step3',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', 'sub_cam_fx'))
    await runtime.nextStep()
    expect(runtime.getState().step).toBe(1)

    await runtime.nextStep()
    expect(runtime.getState().step).toBe(2)
    expect(runtime.getState().gaps.map((g) => [g.command, g.level])).toEqual([
      ['subBlur', 'degraded'],
      ['subBlur2', 'degraded'],
      ['subStretch', 'degraded'],
      ['subStretchout', 'degraded'],
    ])

    const st2 = subCamera.getSubCameraState()
    expect(st2.subStretchEnabled).toBe(true)
    expect(st2.channels['#A'].camX).toBe(55)
    expect(st2.channels['#A'].camY).toBe(-20)
    expect(st2.channels['#A'].camScale).toBe(1.2)
    expect(st2.channels['#A'].camRollDeg).toBe(22)
    expect(st2.channels['#A'].blurType).toBe('lens')
    expect(st2.channels['#A'].blurStrength).toBe(2)
    expect(st2.channels['#A'].stretchScale).toBe(1.4)
    expect(st2.channels['#B'].camRollDeg).toBe(-60)
    expect(st2.channels['#C'].camX).toBe(50)
    expect(st2.channels['#C'].camScale).toBe(1.3)
    expect(st2.channels['#C'].blurType).toBe('motion')
    expect(st2.channels['#C'].blurStrength).toBe(4)

    await runtime.nextStep()
    expect(runtime.getState().step).toBe(3)
    const st3 = subCamera.getSubCameraState()
    expect(st3.subStretchEnabled).toBe(false)
    expect(st3.channels['#A'].camX).toBe(0)
    expect(st3.channels['#A'].camScale).toBe(1)
    expect(st3.channels['#A'].camRollDeg).toBe(0)
    expect(st3.channels['#A'].blurStrength).toBe(0)
    expect(st3.channels['#A'].stretchScale).toBe(1)
    expect(st3.channels['#C'].blurStrength).toBe(0)

    // Roll back to step 1 clears everything cleanly
    await runtime.seekToStep(1)
    expect(subCamera.getSubCameraState().enabled).toBe(false)
    expect(subCamera.getSubCameraState().subStretchEnabled).toBe(false)
  })

  it('tweens subCameraMove, rollMove, blur, and stretchout smoothly via update(dtSec)', () => {
    const subCamera = new SubCameraLayer()
    subCamera.setSubCameraOn(1)
    subCamera.moveSubCamera({ channel: '#A', durationSec: 1.0, x: 100, y: -50, scale: 2.0 })
    subCamera.rollMoveSubCamera({ channel: '#A', durationSec: 1.0, angleDeg: 90 })
    subCamera.setSubBlur({ channel: '#A', type: 'lens', durationSec: 1.0, strength: 4 })
    subCamera.setSubStretchout({ channel: '#A', durationSec: 1.0, scale: 1.5 })

    subCamera.update(0.5)
    const mid = subCamera.getSubCameraState().channels['#A']
    expect(mid.camX).toBeCloseTo(50, 3)
    expect(mid.camY).toBeCloseTo(-25, 3)
    expect(mid.camScale).toBeCloseTo(1.5, 3)
    expect(mid.camRollDeg).toBeCloseTo(45, 3)
    expect(mid.blurStrength).toBeCloseTo(2, 3)
    expect(mid.stretchScale).toBeCloseTo(1.25, 3)

    subCamera.update(0.5)
    const end = subCamera.getSubCameraState().channels['#A']
    expect(end.camX).toBeCloseTo(100, 3)
    expect(end.camRollDeg).toBeCloseTo(90, 3)
    expect(end.blurStrength).toBeCloseTo(4, 3)
    expect(end.stretchScale).toBeCloseTo(1.5, 3)
  })
})
