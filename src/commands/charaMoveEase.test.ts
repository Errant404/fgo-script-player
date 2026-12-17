import { describe, expect, it, vi } from 'vitest'
import { Texture } from 'pixi.js'
import {
  STAGE_HEIGHT,
  STAGE_WIDTH_FULLSCREEN,
  STAGE_WIDTH_STANDARD,
} from '../core/constants.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type {
  AssetLoaderController,
  AudioController,
  AudioTelemetry,
  StageCharacterMoveOptions,
  StageCharacterMoveScaleOptions,
  StageController,
  WaitHandle,
} from '../core/types.ts'
import { CharacterLayer } from '../renderer/layers/Character.ts'
import { evaluateEasing } from '../renderer/Tween.ts'
import { normalizeCharaMoveEaseArgs } from './charaMoveEase.ts'
import './charaSet.ts'
import './enableFullScreen.ts'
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
    loadScript: async () => '',
    loadTexture: async () => Texture.WHITE,
    clearCache: async () => {},
    getCachedCount: () => 0,
  }
}

function createMockStage() {
  let fullScreen = false
  const moveCalls: StageCharacterMoveOptions[] = []
  const scaleCalls: StageCharacterMoveScaleOptions[] = []

  const stage: StageController = {
    get logicalWidth() {
      return fullScreen ? STAGE_WIDTH_FULLSCREEN : STAGE_WIDTH_STANDARD
    },
    logicalHeight: STAGE_HEIGHT,
    setFullScreen(enabled) {
      fullScreen = enabled
    },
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
    moveCharacter: vi.fn((opts: StageCharacterMoveOptions) => {
      moveCalls.push(opts)
      return RESOLVED_WAIT
    }),
    moveCharacterScale: vi.fn((opts: StageCharacterMoveScaleOptions) => {
      scaleCalls.push(opts)
      return RESOLVED_WAIT
    }),
    clearSceneAndOverlays: () => {},
  }

  return { stage, moveCalls, scaleCalls }
}

describe('charaMoveEase command family (11 commands)', () => {
  it('registers all 11 eased character motion and scale commands', () => {
    const names = [
      'charaMoveEase',
      'charaMoveScaleEase',
      'charaMoveEaseFSL',
      'charaMoveEaseFSR',
      'charaMoveEaseFSSideL',
      'charaMoveEaseFSSideR',
      'charaMoveReturnEase',
      'charaMoveReturnEaseFSL',
      'charaMoveReturnEaseFSR',
      'charaMoveReturnEaseFSSideL',
      'charaMoveReturnEaseFSSideR',
    ]
    for (const name of names) {
      expect(commandRegistry.has(name)).toBe(true)
    }
  })

  it('normalizes the 5-arg corpus typo [charaMoveEase Z 0,0 0 1.0 easeOutExpo]', () => {
    expect(
      normalizeCharaMoveEaseArgs(['Z', '0,0', '0', '1.0', 'easeOutExpo']),
    ).toEqual(['Z', '0,0', '1.0', 'easeOutExpo'])
    expect(
      normalizeCharaMoveEaseArgs(['U', '-330,0', '1.0', 'easeOutSine']),
    ).toEqual(['U', '-330,0', '1.0', 'easeOutSine'])
  })

  it('forwards easing on [charaMoveEase], [charaMoveScaleEase], and FS edge offsets (±160px)', async () => {
    const { stage, moveCalls, scaleCalls } = createMockStage()
    const runtime = new ScriptRuntime(
      createMockAudio(),
      createMockLoader(),
      stage,
    )
    const script = parseScript(
      [
        '[enableFullScreen]',
        '[charaSet A 1098259460 1 マシュ]',
        '[charaMoveEase A -100,20 1.0 easeOutSine]',
        '[charaMoveScaleEase A 1.5 0.3 easeOutQuint]',
        '[charaMoveEaseFSL A -200,40 0.8 easeOutQuart]',
        '[charaMoveEaseFSR A 200,40 0.8 easeOutQuad]',
        '[charaMoveEaseFSSideL A -350,0 1.5 easeOutCirc]',
        '[charaMoveEaseFSSideR A 350,0 1.5 easeOutExpo]',
        '[charaMoveEase A 0,0 0 1.0 easeOutExpo]',
        '台詞',
        '[k]',
      ].join('\n'),
      'JP',
      '0400030520',
    )
    runtime.loadParsedScript(script)

    const state = await runtime.nextStep({ instant: false })
    expect(state.gaps).toEqual([])
    expect(state.characters.A?.scale).toBe(1.5)

    expect(moveCalls).toHaveLength(6)
    expect(moveCalls[0]).toMatchObject({
      slot: 'A',
      toX: -100,
      toY: 20,
      durationSec: 1.0,
      easing: 'easeOutSine',
    })
    expect(moveCalls[1]).toMatchObject({
      slot: 'A',
      toX: -360,
      toY: 40,
      durationSec: 0.8,
      easing: 'easeOutQuart',
    })
    expect(moveCalls[2]).toMatchObject({
      slot: 'A',
      toX: 360,
      toY: 40,
      durationSec: 0.8,
      easing: 'easeOutQuad',
    })
    expect(moveCalls[3]).toMatchObject({
      slot: 'A',
      toX: -510,
      toY: 0,
      durationSec: 1.5,
      easing: 'easeOutCirc',
    })
    expect(moveCalls[4]).toMatchObject({
      slot: 'A',
      toX: 510,
      toY: 0,
      durationSec: 1.5,
      easing: 'easeOutExpo',
    })
    expect(moveCalls[5]).toMatchObject({
      slot: 'A',
      toX: 0,
      toY: 0,
      durationSec: 1.0,
      easing: 'easeOutExpo',
    })

    expect(scaleCalls).toHaveLength(1)
    expect(scaleCalls[0]).toMatchObject({
      slot: 'A',
      toScale: 1.5,
      durationSec: 0.3,
      easing: 'easeOutQuint',
    })
  })

  it('forwards distinct outEasing + returnEasing and FS offsets on all 5 [charaMoveReturnEase*] commands', async () => {
    const { stage, moveCalls } = createMockStage()
    const runtime = new ScriptRuntime(
      createMockAudio(),
      createMockLoader(),
      stage,
    )
    const script = parseScript(
      [
        '[enableFullScreen]',
        '[charaSet H 1098259460 1 キャラ]',
        '[charaMoveReturnEase H 0,10 1.0 easeInSine easeOutSine]',
        '[charaMoveReturnEaseFSL H -120,-125 0.5 easeOutSine easeInSine]',
        '[charaMoveReturnEaseFSR H 80,-70 0.5 easeOutSine easeInSine]',
        '[charaMoveReturnEaseFSSideL H -320,-70 0.5 easeOutSine easeInSine]',
        '[charaMoveReturnEaseFSSideR H 310,-25 0.5 easeOutSine easeInSine]',
        '台詞',
        '[k]',
      ].join('\n'),
      'JP',
      '9110530140',
    )
    runtime.loadParsedScript(script)

    const state = await runtime.nextStep({ instant: false })
    expect(state.gaps).toEqual([])
    expect(moveCalls).toHaveLength(5)
    expect(moveCalls[0]).toMatchObject({
      slot: 'H',
      toX: 0,
      toY: 10,
      durationSec: 1.0,
      easing: 'easeInSine',
      returnEasing: 'easeOutSine',
      returnToStart: true,
    })
    expect(moveCalls[1]).toMatchObject({
      toX: -280,
      toY: -125,
      easing: 'easeOutSine',
      returnEasing: 'easeInSine',
      returnToStart: true,
    })
    expect(moveCalls[2]).toMatchObject({
      toX: 240,
      toY: -70,
      returnToStart: true,
    })
    expect(moveCalls[3]).toMatchObject({
      toX: -480,
      toY: -70,
      returnToStart: true,
    })
    expect(moveCalls[4]).toMatchObject({
      toX: 470,
      toY: -25,
      returnToStart: true,
    })
  })

  it('evaluates distinct outbound and return easing curves accurately in CharacterLayer', () => {
    const layer = new CharacterLayer(STAGE_WIDTH_STANDARD, () => null)
    layer.fadeInCharacter({
      slot: 'A',
      charaGraphId: '100',
      texture: Texture.WHITE,
      x: 0,
      y: 0,
      depth: 0,
      scale: 1,
      durationSec: 0,
      instant: true,
    })

    layer.moveCharacter({
      slot: 'A',
      toX: 100,
      toY: 0,
      durationSec: 1.0,
      easing: 'easeInCubic',
      returnEasing: 'easeOutCubic',
      returnToStart: true,
      instant: false,
    })

    // Quarter way (t=0.25 -> outbound progress 0.5): easeInCubic(0.5) = 0.125 -> x = 12.5
    layer.update(0.25)
    expect(layer.getCharacterSprites().A?.x).toBeCloseTo(
      100 * evaluateEasing('easeInCubic', 0.5),
      4,
    )

    // Half way (t=0.50 -> peak): x = 100
    layer.update(0.25)
    expect(layer.getCharacterSprites().A?.x).toBeCloseTo(100, 4)

    // Three-quarters way (t=0.75 -> return progress 0.5): 1 - easeOutCubic(0.5) = 0.125 -> x = 12.5
    layer.update(0.25)
    expect(layer.getCharacterSprites().A?.x).toBeCloseTo(
      100 * (1 - evaluateEasing('easeOutCubic', 0.5)),
      4,
    )

    // End (t=1.0 -> back to rest): x = 0
    layer.update(0.25)
    expect(layer.getCharacterSprites().A?.x).toBeCloseTo(0, 4)
    layer.destroy()
  })

  it('records non-fatal gaps on missing arguments or unknown slots', async () => {
    const { stage } = createMockStage()
    const runtime = new ScriptRuntime(
      createMockAudio(),
      createMockLoader(),
      stage,
    )
    const script = parseScript(
      [
        '[charaMoveEase A 0,0 1.0]',
        '[charaMoveScaleEase A 1.5 0.3]',
        '[charaMoveReturnEase Z 0,0 1.0 easeInSine easeOutSine]',
        '台詞',
        '[k]',
      ].join('\n'),
      'JP',
      'test',
    )
    runtime.loadParsedScript(script)

    const state = await runtime.nextStep({ instant: true })
    expect(state.gaps).toHaveLength(3)
    expect(state.gaps.map((g) => g.command)).toEqual([
      'charaMoveEase',
      'charaMoveScaleEase',
      'charaMoveReturnEase',
    ])
  })
})
