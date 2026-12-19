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
  parseCharaRollArgs,
  parseCharaRollAxisArgs,
  parseCharaRollMoveArgs,
} from './charaRoll.ts'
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
    rollCharacter: (opts) => chars.rollCharacter(opts),
    rollCharacterAxis: (opts) => chars.rollCharacterAxis(opts),
    stopCharacterRollAxisLoop: (slot) => chars.stopCharacterRollAxisLoop(slot),
    getCharacterSprites: () => chars.getCharacterSprites(),
    clearSceneAndOverlays: () => chars.clear(),
  }
  return { stage, chars }
}

describe('charaRoll command family (5 commands)', () => {
  it('registers all 5 charaRoll commands', () => {
    for (const name of [
      'charaRoll',
      'charaRollMove',
      'charaRollMoveEx',
      'charaRollAxis',
      'charaRollAxisLoopStop',
    ]) {
      expect(commandRegistry.has(name)).toBe(true)
    }
  })

  it('parses all corpus arities for [charaRoll], [charaRollMove*], and [charaRollAxis]', () => {
    expect(parseCharaRollArgs(['J', '115'])).toEqual({
      slot: 'J',
      angleDeg: 115,
      pivotX: 0,
      pivotY: 0,
    })
    expect(parseCharaRollArgs(['I', '-45', '512,120'])).toEqual({
      slot: 'I',
      angleDeg: -45,
      pivotX: 512,
      pivotY: 120,
    })
    expect(parseCharaRollArgs(['A', '0', 'center'])).toEqual({
      slot: 'A',
      angleDeg: 0,
      pivotX: 0,
      pivotY: 0,
    })
    expect(parseCharaRollArgs(['M', '20', '0', '0'])).toEqual({
      slot: 'M',
      angleDeg: 20,
      pivotX: 0,
      pivotY: 0,
    })

    expect(parseCharaRollMoveArgs(['O', '6.5', '1440', '0,-200'])).toEqual({
      slot: 'O',
      durationSec: 6.5,
      angleDeg: 1440,
      pivotX: 0,
      pivotY: -200,
    })

    expect(parseCharaRollAxisArgs(['U', 'y', '180', '0.1'])).toEqual({
      slot: 'U',
      axis: 'y',
      angleDeg: 180,
      durationSec: 0.1,
      loop: false,
    })
    expect(parseCharaRollAxisArgs(['D', 'z', '360', '0.5', '1', '1'])).toEqual({
      slot: 'D',
      axis: 'z',
      angleDeg: 360,
      durationSec: 0.5,
      loop: true,
    })
  })

  it('applies pre-fadein [charaRoll], timed [charaRollMoveEx], Y-axis flip, and looping [charaRollAxis] + stop', async () => {
    const { stage, chars } = createStageWithCharacterLayer()
    const runtime = new ScriptRuntime(
      createMockAudio(),
      createMockLoader(),
      stage,
    )
    const script = parseScript(
      [
        '[charaSet A 1098259460 1 マシュ]',
        '[charaRoll A 90]',
        '[charaFadein A 0 1]',
        'ステップ1',
        '[k]',
        '[charaRollMoveEx A 1.0 -270 0,-100]',
        'ステップ2',
        '[k]',
        '[charaRollAxis A y 180 0.2]',
        'ステップ3',
        '[k]',
        '[charaRollAxis A z 360 0.5 1 1]',
        'ステップ4',
        '[k]',
        '[charaRollAxisLoopStop A]',
        'ステップ5',
        '[k]',
      ].join('\n'),
      'JP',
      '9415000910',
    )
    runtime.loadParsedScript(script)

    // Step 1: pre-fadein [charaRoll A 90] applied on fadein
    const s1 = await runtime.nextStep({ instant: false })
    expect(s1.gaps).toEqual([])
    expect(chars.getCharacterSprites().A?.rollDeg).toBe(90)

    // Step 2: timed [charaRollMoveEx A 1.0 -270 0,-100]
    const s2 = await runtime.nextStep({ instant: false })
    expect(s2.gaps).toEqual([])
    chars.update(0.5)
    expect(chars.getCharacterSprites().A?.rollDeg).toBeCloseTo(-90, 2)
    chars.update(0.5)
    expect(chars.getCharacterSprites().A?.rollDeg).toBeCloseTo(-270, 2)

    // Step 3: [charaRollAxis A y 180 0.2] mirrors horizontally
    await runtime.nextStep({ instant: false })
    chars.update(0.2)
    expect(chars.getCharacterSprites().A?.rollAxisYDeg).toBeCloseTo(180, 2)

    // Step 4: looping [charaRollAxis A z 360 0.5 1 1] spins continuously at 720 deg/s
    await runtime.nextStep({ instant: false })
    expect(chars.getCharacterSprites().A?.rollLooping).toBe(true)
    const degBefore = chars.getCharacterSprites().A?.rollDeg ?? 0
    chars.update(0.25)
    expect(chars.getCharacterSprites().A?.rollDeg).toBeCloseTo(degBefore + 180, 2)

    // Step 5: [charaRollAxisLoopStop A] stops the loop
    await runtime.nextStep({ instant: false })
    expect(chars.getCharacterSprites().A?.rollLooping).toBe(false)

    // Rollback to step 1 restores rollDeg=90, rollAxisYDeg=0, rollLooping=false
    const rb1 = await runtime.seekToStep(1)
    expect(rb1.step).toBe(1)
    expect(chars.getCharacterSprites().A?.rollDeg).toBe(90)
    expect(chars.getCharacterSprites().A?.rollAxisYDeg).toBe(0)
    expect(chars.getCharacterSprites().A?.rollLooping).toBe(false)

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
        '[charaRoll A]',
        '[charaRollMove A -1 90]',
        '[charaRollMoveEx A]',
        '[charaRollAxis A w 180 0.1]',
        '[charaRollAxisLoopStop]',
        '台詞',
        '[k]',
      ].join('\n'),
      'JP',
      'test',
    )
    runtime.loadParsedScript(script)

    const state = await runtime.nextStep({ instant: true })
    expect(state.gaps).toHaveLength(5)
    expect(state.gaps.map((g) => g.command)).toEqual([
      'charaRoll',
      'charaRollMove',
      'charaRollMoveEx',
      'charaRollAxis',
      'charaRollAxisLoopStop',
    ])
    chars.destroy()
  })
})
