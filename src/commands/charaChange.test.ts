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
import { CharacterLayer } from '../renderer/layers/Character.ts'
import { parseCharaChangeArgs } from './charaChange.ts'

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
    changeCharacter: (opts) => charLayer.changeCharacter(opts),
    setCharacterFace: (slot, face) => charLayer.setCharacterFace(slot, face),
    setCharacterDepth: (slot, depth) => charLayer.setCharacterDepth(slot, depth),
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

describe('parseCharaChangeArgs', () => {
  it('parses fade, Fade, normal, nomal typo, and blink forms with durations', () => {
    expect(parseCharaChangeArgs(['F', '98017000', '1', 'fade', '3'])).toEqual({
      ok: true,
      value: {
        slot: 'F',
        charaGraphId: '98017000',
        face: 1,
        transition: 'fade',
        durationSec: 3,
      },
    })
    expect(parseCharaChangeArgs(['A', '1098267100', '2', 'Fade', '0.5'])).toEqual({
      ok: true,
      value: {
        slot: 'A',
        charaGraphId: '1098267100',
        face: 2,
        transition: 'fade',
        durationSec: 0.5,
      },
    })
    expect(parseCharaChangeArgs(['C', '1098267100', '0', 'nomal', '0.1'])).toEqual({
      ok: true,
      value: {
        slot: 'C',
        charaGraphId: '1098267100',
        face: 0,
        transition: 'normal',
        durationSec: 0.1,
      },
    })
    expect(parseCharaChangeArgs(['E', '98006200', '0', 'blink', '1.3'])).toEqual({
      ok: true,
      value: {
        slot: 'E',
        charaGraphId: '98006200',
        face: 0,
        transition: 'blink',
        durationSec: 1.3,
      },
    })
  })

  it('rejects missing slot/id or unknown transition types', () => {
    expect(parseCharaChangeArgs([]).ok).toBe(false)
    expect(parseCharaChangeArgs(['F']).ok).toBe(false)
    expect(parseCharaChangeArgs(['F', '98017000', '0', 'bogus', '1']).ok).toBe(false)
  })
})

describe('[charaChange] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('charaChange')).toBe(true)
  })

  it('crossfades a visible character to a new figure + face, updates progress via ticker, and rolls back cleanly', async () => {
    const loader = createMockLoader()
    const { stage, charLayer } = createCharacterStage()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)

    const script = parseScript(
      [
        '[charaSet F 5004001 1 レフ]',
        '[charaFadein F 0 1]',
        '＠レフ',
        '変身前だ。',
        '[k]',
        '[charaChange F 98017000 1 fade 1.0]',
        '＠魔神フラウロス',
        '変身中だ！',
        '[k]',
      ].join('\n'),
      'JP',
      '0100021430',
    )
    runtime.loadParsedScript(script)

    const s1 = await runtime.nextStep()
    expect(s1.gaps).toHaveLength(0)
    expect(s1.characters.F.charaGraphId).toBe('5004001')
    expect(charLayer.getCharacterSprites().F.charaGraphId).toBe('5004001')

    const s2 = await runtime.nextStep()
    expect(s2.gaps).toHaveLength(0)
    expect(s2.characters.F.charaGraphId).toBe('98017000')
    expect(s2.characters.F.face).toBe(1)
    expect(charLayer.getCharacterSprites().F.transitioning).toBe(true)
    expect(charLayer.getCharacterSprites().F.alpha).toBeCloseTo(0, 5)

    // Mid-crossfade at 0.5s -> incoming alpha = 0.5
    charLayer.update(0.5)
    expect(charLayer.getCharacterSprites().F.alpha).toBeCloseTo(0.5, 5)
    expect(charLayer.getCharacterSprites().F.transitioning).toBe(true)

    // Settle at 1.0s -> incoming alpha = 1.0, outgoing cleaned up
    charLayer.update(0.5)
    expect(charLayer.getCharacterSprites().F.alpha).toBeCloseTo(1, 5)
    expect(charLayer.getCharacterSprites().F.transitioning).toBe(false)

    // Rollback to step 1 restores original figure 5004001
    const rb1 = await runtime.prevStep()
    expect(rb1.characters.F.charaGraphId).toBe('5004001')
    expect(charLayer.getCharacterSprites().F.charaGraphId).toBe('5004001')
  })

  it('updates hidden slots without eagerly loading textures or making them visible', async () => {
    const loader = createMockLoader()
    const { stage } = createCharacterStage()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)

    const script = parseScript(
      [
        '[charaSet C 1098267100 1 ビーマ]',
        '[charaChange C 1098267120 16 normal 0.1]',
        '＠語り',
        '非表示スロット更新。',
        '[k]',
      ].join('\n'),
      'JP',
      '0400020830',
    )
    runtime.loadParsedScript(script)

    const s1 = await runtime.nextStep()
    expect(s1.gaps).toHaveLength(0)
    expect(s1.characters.C.charaGraphId).toBe('1098267120')
    expect(s1.characters.C.face).toBe(16)
    expect(s1.characters.C.visible).toBe(false)
    expect(loader.loadTexture).not.toHaveBeenCalled()
  })

  it('records non-fatal gaps on invalid arguments or unregistered slots', async () => {
    const loader = createMockLoader()
    const { stage } = createCharacterStage()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)

    runtime.loadParsedScript(
      parseScript(
        ['[charaChange]', '[charaChange Z 98017000 0 fade 1]', '[k]'].join('\n'),
        'JP',
        'bad',
      ),
    )

    const state = await runtime.nextStep()
    expect(state.gaps).toHaveLength(2)
    expect(state.gaps.every((g) => g.command === 'charaChange')).toBe(true)
  })
})
