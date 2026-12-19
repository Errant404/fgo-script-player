import { describe, expect, it } from 'vitest'
import { Texture } from 'pixi.js'
import { STAGE_HEIGHT, STAGE_WIDTH_STANDARD } from '../core/constants.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type {
  AssetLoaderController,
  AudioController,
  AudioTelemetry,
  StageController,
  WaitHandle,
} from '../core/types.ts'
import { CharacterLayer } from '../renderer/layers/Character.ts'
import {
  parseCharaAttackArgs,
  parseCharaFadeTimeLoopArgs,
  parseCharaRelativeLoopMoveArgs,
} from './charaLoops.ts'
import './charaFadein.ts'
import './charaSet.ts'
import './k.ts'

const RESOLVED_WAIT: WaitHandle = {
  promise: Promise.resolve(),
  settleNow: () => {},
}

function createMockAudio(): AudioController {
  const telemetry: AudioTelemetry = {
    bgm: null,
    seCount: 0,
    activeSeIds: [],
    seRms: 0,
    sePeak: 0,
    voicePlaying: false,
    muted: false,
    masterVolume: 1,
    bgmVolume: 1,
    seVolume: 1,
    voiceVolume: 1,
    masterRms: 0,
    masterPeak: 0,
    audioContextState: 'running',
    stopAllCount: 0,
    prefetchedBgmNames: [],
  }
  return {
    playBgm: async () => {},
    stopBgm: () => {},
    prefetchBgm: () => {},
    playSe: async () => RESOLVED_WAIT,
    stopSe: () => {},
    playVoice: async () => RESOLVED_WAIT,
    stopVoice: () => {},
    stopAll: () => {},
    getBgmState: () => null,
    getTelemetry: () => telemetry,
    setMuted: () => {},
    setMasterVolume: () => {},
    setBgmVolume: () => {},
    setSeVolume: () => {},
    setVoiceVolume: () => {},
    resumeOnUserGesture: async () => {},
    dispose: () => {},
  }
}

function createMockLoader(): AssetLoaderController {
  return {
    getBackgroundUrl: () => '',
    getBgmUrl: () => '',
    getSeUrl: () => '',
    getCharaFigureUrl: () => 'mock://chara',
    loadScript: async () => '',
    loadTexture: async () => Texture.WHITE,
    clearCache: async () => {},
    getCachedCount: () => 0,
  }
}

function createStageWithCharacterLayer() {
  const chars = new CharacterLayer(STAGE_WIDTH_STANDARD, () => null)
  const stage: StageController = {
    logicalWidth: STAGE_WIDTH_STANDARD,
    logicalHeight: STAGE_HEIGHT,
    setFullScreen: () => {},
    setBackground: () => RESOLVED_WAIT,
    getBackgroundState: () => ({
      bgId: null,
      fullWidth: false,
      transitioning: false,
      progress: 1,
    }),
    startFade: () => RESOLVED_WAIT,
    waitFade: async () => {},
    getFadeState: () => ({
      color: 0,
      alpha: 0,
      active: false,
      progress: 1,
      withFrameFade: false,
    }),
    fadeInCharacter: (opts) => chars.fadeInCharacter(opts),
    fadeOutCharacter: (opts) => chars.fadeOutCharacter(opts),
    moveCharacter: (opts) => chars.moveCharacter(opts),
    startCharacterRelativeLoopMove: (opts) =>
      chars.startCharacterRelativeLoopMove(opts),
    stopCharacterRelativeLoopMove: (slot) =>
      chars.stopCharacterRelativeLoopMove(slot),
    startCharacterFadeTimeLoop: (opts) => chars.startCharacterFadeTimeLoop(opts),
    stopCharacterFadeTimeLoop: (slot) => chars.stopCharacterFadeTimeLoop(slot),
    getCharacterSprites: () => chars.getCharacterSprites(),
    clearSceneAndOverlays: () => chars.clear(),
  }
  return { stage, chars }
}

describe('charaLoops command family (6 commands)', () => {
  it('registers all 6 commands', () => {
    for (const name of [
      'charaAttack',
      'charaRelativeLoopMove',
      'charaRelativeLoopMoveStop',
      'charaRelativeLoopMoveEase',
      'charaFadeTimeLoop',
      'charaFadeTimeLoopStop',
    ]) {
      expect(commandRegistry.has(name)).toBe(true)
    }
  })

  it('parses [charaAttack], [charaRelativeLoopMove*], and [charaFadeTimeLoop]', () => {
    expect(parseCharaAttackArgs(['D', 'NORMAL', '250,0', '0.25'])).toEqual({
      slot: 'D',
      attackType: 'normal',
      dx: 250,
      dy: 0,
      durationSec: 0.25,
    })

    expect(
      parseCharaRelativeLoopMoveArgs(
        ['D', '2', '0,-4', '0,0', '0.6', '0.6', '0'],
        false,
      ),
    ).toEqual({
      slot: 'D',
      keyframes: [
        { dx: 0, dy: -4, durationSec: 0.6 },
        { dx: 0, dy: 0, durationSec: 0.6 },
      ],
      loopCount: 0,
    })

    expect(
      parseCharaRelativeLoopMoveArgs(
        ['H', '2', '0,6', '0,-6', '0.4', '0.4', '4', 'easeOutSine'],
        true,
      ),
    ).toEqual({
      slot: 'H',
      keyframes: [
        { dx: 0, dy: 6, durationSec: 0.4 },
        { dx: 0, dy: -6, durationSec: 0.4 },
      ],
      loopCount: 4,
      easing: 'easeOutSine',
    })

    expect(
      parseCharaFadeTimeLoopArgs(['O', '2', '0.5', '0', '0.5', '1.0', '2']),
    ).toEqual({
      slot: 'O',
      steps: [
        { durationSec: 0.5, alpha: 0 },
        { durationSec: 0.5, alpha: 1 },
      ],
      loopCount: 2,
    })
  })

  it('animates [charaAttack], infinite/finite [charaRelativeLoopMove*] + Stop, and [charaFadeTimeLoop] + Stop', async () => {
    const { stage, chars } = createStageWithCharacterLayer()
    const runtime = new ScriptRuntime(
      createMockAudio(),
      createMockLoader(),
      stage,
    )
    const script = parseScript(
      [
        '[charaSet A 1098259460 1 マシュ]',
        '[charaFadein A 0 1]',
        '[charaAttack A normal 100,0 0.4]',
        'ステップ1',
        '[k]',
        '[charaRelativeLoopMove A 2 0,-10 0,0 0.5 0.5 0]',
        'ステップ2',
        '[k]',
        '[charaRelativeLoopMoveStop A]',
        'ステップ3',
        '[k]',
        '[charaRelativeLoopMoveEase A 2 20,0 0,0 0.5 0.5 1 easeOutSine]',
        'ステップ4',
        '[k]',
        '[charaFadeTimeLoop A 2 0.5 0 0.5 1.0 0]',
        'ステップ5',
        '[k]',
        '[charaFadeTimeLoopStop A]',
        'ステップ6',
        '[k]',
      ].join('\n'),
      'JP',
      '9416090130',
    )
    runtime.loadParsedScript(script)

    // Step 1: [charaAttack] lunges to +100 at midpoint (0.2s) and returns to 0 at 0.4s
    const s1 = await runtime.nextStep({ instant: false })
    expect(s1.gaps).toEqual([])
    chars.update(0.2)
    expect(chars.getCharacterSprites().A?.x).toBeCloseTo(100, 2)
    chars.update(0.2)
    expect(chars.getCharacterSprites().A?.x).toBeCloseTo(0, 2)

    // Step 2: infinite [charaRelativeLoopMove] oscillates y from 0 -> -10 -> 0
    await runtime.nextStep({ instant: false })
    expect(chars.getCharacterSprites().A?.relativeLoopMoving).toBe(true)
    chars.update(0.25)
    expect(chars.getCharacterSprites().A?.y).toBeCloseTo(-5, 2)
    chars.update(0.25)
    expect(chars.getCharacterSprites().A?.y).toBeCloseTo(-10, 2)

    // Step 3: [charaRelativeLoopMoveStop] stops and restores rest anchor (0, 0)
    await runtime.nextStep({ instant: false })
    expect(chars.getCharacterSprites().A?.relativeLoopMoving).toBe(false)
    expect(chars.getCharacterSprites().A?.y).toBeCloseTo(0, 2)

    // Step 4: finite 1-cycle [charaRelativeLoopMoveEase] finishes cleanly
    await runtime.nextStep({ instant: false })
    expect(chars.getCharacterSprites().A?.relativeLoopMoving).toBe(true)
    chars.update(0.5)
    expect(chars.getCharacterSprites().A?.x).toBeCloseTo(20, 2)
    chars.update(0.5)
    expect(chars.getCharacterSprites().A?.x).toBeCloseTo(0, 2)
    expect(chars.getCharacterSprites().A?.relativeLoopMoving).toBe(false)

    // Step 5: infinite [charaFadeTimeLoop] oscillates alpha 1 -> 0 -> 1
    await runtime.nextStep({ instant: false })
    expect(chars.getCharacterSprites().A?.fadeTimeLooping).toBe(true)
    chars.update(0.25)
    expect(chars.getCharacterSprites().A?.alpha).toBeCloseTo(0.5, 2)
    chars.update(0.25)
    expect(chars.getCharacterSprites().A?.alpha).toBeCloseTo(0, 2)

    // Step 6: [charaFadeTimeLoopStop] stops loop
    await runtime.nextStep({ instant: false })
    expect(chars.getCharacterSprites().A?.fadeTimeLooping).toBe(false)

    // Rollback to step 1 restores clean rest state
    const rb1 = await runtime.seekToStep(1)
    expect(rb1.step).toBe(1)
    expect(chars.getCharacterSprites().A?.relativeLoopMoving).toBe(false)
    expect(chars.getCharacterSprites().A?.fadeTimeLooping).toBe(false)

    chars.destroy()
  })

  it('records non-fatal gaps on malformed arguments', async () => {
    const { stage, chars } = createStageWithCharacterLayer()
    const runtime = new ScriptRuntime(
      createMockAudio(),
      createMockLoader(),
      stage,
    )
    const script = parseScript(
      [
        '[charaAttack A normal]',
        '[charaRelativeLoopMove A 2 0,0]',
        '[charaRelativeLoopMoveEase A 1 0,5 0.3 1]',
        '[charaRelativeLoopMoveStop]',
        '[charaFadeTimeLoop A 2 0.5 0]',
        '[charaFadeTimeLoopStop]',
        '台詞',
        '[k]',
      ].join('\n'),
      'JP',
      'test',
    )
    runtime.loadParsedScript(script)

    const state = await runtime.nextStep({ instant: true })
    expect(state.gaps).toHaveLength(6)
    expect(state.gaps.map((g) => g.command)).toEqual([
      'charaAttack',
      'charaRelativeLoopMove',
      'charaRelativeLoopMoveEase',
      'charaRelativeLoopMoveStop',
      'charaFadeTimeLoop',
      'charaFadeTimeLoopStop',
    ])
    chars.destroy()
  })
})
