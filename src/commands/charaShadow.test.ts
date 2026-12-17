import { Texture } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type {
  AssetLoaderController,
  BackgroundState,
  FadeState,
  StageController,
  WipeState,
} from '../core/types.ts'
import {
  CHARA_SHADOW_TINT,
  CHARA_TALK_DIM_TINT,
  CHARA_TALK_HIGHLIGHT_TINT,
  CharacterLayer,
} from '../renderer/layers/Character.ts'
import { parseCharaShadowArgs } from './charaShadow.ts'

function createCharacterStage() {
  const charLayer = new CharacterLayer(1024, () => null)
  const bgState: BackgroundState = {
    bgId: null,
    fullWidth: false,
    transitioning: false,
    progress: 1,
  }
  const fadeState: FadeState = {
    color: 0x000000,
    alpha: 0,
    active: false,
    progress: 1,
    withFrameFade: false,
  }
  const wipeState: WipeState = {
    active: false,
    pattern: null,
    range: 0,
    softness: 0,
  }

  const stage: StageController = {
    logicalWidth: 1024,
    logicalHeight: 576,
    setFullScreen: vi.fn(),
    setBackground: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    getBackgroundState: () => ({ ...bgState }),
    startFade: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    waitFade: vi.fn(() => Promise.resolve()),
    getFadeState: () => ({ ...fadeState }),
    getWipeState: () => ({ ...wipeState }),
    fadeInCharacter: (opts) => charLayer.fadeInCharacter(opts),
    fadeOutCharacter: (opts) => charLayer.fadeOutCharacter(opts),
    setCharacterFace: (slot, face) => charLayer.setCharacterFace(slot, face),
    setCharacterDepth: (slot, depth) => charLayer.setCharacterDepth(slot, depth),
    setCharacterShadow: (slot, shadow) => charLayer.setCharacterShadow(slot, shadow),
    setCharaTalk: (state) => charLayer.setCharaTalk(state),
    getCharaTalkState: () => charLayer.getCharaTalkState(),
    getCharacterSprites: () => charLayer.getCharacterSprites(),
    clearSceneAndOverlays: () => charLayer.clear(),
  }

  return { stage, charLayer }
}

function createMockLoader(): AssetLoaderController {
  const real = new AssetLoader()
  vi.spyOn(real, 'loadTexture').mockResolvedValue(Texture.WHITE)
  vi.spyOn(real, 'loadSvtScript').mockResolvedValue(null)
  return real
}

describe('parseCharaShadowArgs', () => {
  it('parses valid slot and boolean arguments', () => {
    expect(parseCharaShadowArgs(['F', 'true'])).toEqual({ slot: 'F', shadow: true })
    expect(parseCharaShadowArgs(['F', 'false'])).toEqual({ slot: 'F', shadow: false })
    expect(parseCharaShadowArgs(['H', 'TRUE'])).toEqual({ slot: 'H', shadow: true })
  })

  it('rejects missing or non-boolean arguments', () => {
    expect(parseCharaShadowArgs([])).toBeNull()
    expect(parseCharaShadowArgs(['F'])).toBeNull()
    expect(parseCharaShadowArgs(['F', '1'])).toBeNull()
    expect(parseCharaShadowArgs(['F', 'yes'])).toBeNull()
    expect(parseCharaShadowArgs(['', 'true'])).toBeNull()
  })
})

describe('[charaShadow] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('charaShadow')).toBe(true)
  })

  it('applies silhouette tint when set before [charaFadein], overrides [charaTalk], restores tint when false, and rolls back cleanly', async () => {
    const loader = createMockLoader()
    const { stage, charLayer } = createCharacterStage()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)

    const script = parseScript(
      [
        '[charaSet A 8001000 1 マシュ]',
        '[charaSet F 5004001 1 ？？？]',
        '[charaShadow F true]',
        '[charaTalk F]',
        '[charaFadein F 0 1]',
        '＠？？？',
        'シルエット状態で登場。',
        '[k]',
        '[charaFadein A 0 0]',
        '[charaTalk A]',
        '＠マシュ',
        'まだシルエットのままです！',
        '[k]',
        '[charaShadow F false]',
        '＠マシュ',
        '正体が現れました！（非アクティブなので暗転ティント）',
        '[k]',
        '[charaTalk F]',
        '＠？？？',
        'ハイライトに戻った！',
        '[k]',
      ].join('\n'),
      'JP',
      '0100000520',
    )
    runtime.loadParsedScript(script)

    // Step 1: F is shadowed (0x000000) even though [charaTalk F] is active
    const s1 = await runtime.nextStep()
    expect(s1.characters.F.shadow).toBe(true)
    expect(charLayer.getCharacterSprites().F.shadow).toBe(true)
    expect(charLayer.getCharacterSprites().F.tint).toBe(CHARA_SHADOW_TINT)
    expect(s1.gaps).toHaveLength(0)

    // Step 2: [charaTalk A] highlights A, while F stays pure black silhouette
    const s2 = await runtime.nextStep()
    expect(s2.characters.F.shadow).toBe(true)
    expect(charLayer.getCharacterSprites().A.tint).toBe(CHARA_TALK_HIGHLIGHT_TINT)
    expect(charLayer.getCharacterSprites().F.tint).toBe(CHARA_SHADOW_TINT)

    // Step 3: [charaShadow F false] while A is talking -> F restores dim tint (0x808080)
    const s3 = await runtime.nextStep()
    expect(s3.characters.F.shadow).toBe(false)
    expect(charLayer.getCharacterSprites().F.shadow).toBe(false)
    expect(charLayer.getCharacterSprites().F.tint).toBe(CHARA_TALK_DIM_TINT)

    // Step 4: [charaTalk F] -> F switches to full highlight (0xffffff)
    const s4 = await runtime.nextStep()
    expect(s4.characters.F.shadow).toBe(false)
    expect(charLayer.getCharacterSprites().F.tint).toBe(CHARA_TALK_HIGHLIGHT_TINT)
    expect(charLayer.getCharacterSprites().A.tint).toBe(CHARA_TALK_DIM_TINT)

    // Rollback to step 2 restores F back to silhouette (0x000000)
    const rb2 = await runtime.seekToStep(2)
    expect(rb2.characters.F.shadow).toBe(true)
    expect(charLayer.getCharacterSprites().F.shadow).toBe(true)
    expect(charLayer.getCharacterSprites().F.tint).toBe(CHARA_SHADOW_TINT)
  })

  it('records non-fatal gaps on invalid arguments or unregistered slots without creating ghost slots', async () => {
    const loader = createMockLoader()
    const { stage } = createCharacterStage()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)

    const script = parseScript(
      [
        '[charaShadow F true]',
        '[charaShadow F invalid]',
        '[charaShadow]',
        '[k]',
      ].join('\n'),
      'JP',
      'test_invalid',
    )
    runtime.loadParsedScript(script)

    const state = await runtime.nextStep()
    expect(state.characters.F).toBeUndefined()
    expect(state.gaps).toHaveLength(3)
    expect(state.gaps.every((g) => g.command === 'charaShadow')).toBe(true)
  })
})
