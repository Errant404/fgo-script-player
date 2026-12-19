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
import { parseCharaScaleArgs } from './charaScale.ts'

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
    setCharacterScale: (slot, scale) => charLayer.setCharacterScale(slot, scale),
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
  vi.spyOn(real, 'loadSvtScript').mockResolvedValue({
    id: 8001000,
    form: 0,
    faceX: 384,
    faceY: 128,
    faceSize: 256,
    offsetX: 0,
    offsetY: 125,
    scale: 1.0,
  })
  return real
}

describe('parseCharaScaleArgs', () => {
  it('parses valid non-negative float scales without artificial upper clamps', () => {
    expect(parseCharaScaleArgs(['A', '1.2'])).toEqual({ slot: 'A', scale: 1.2 })
    expect(parseCharaScaleArgs(['B', '0.8'])).toEqual({ slot: 'B', scale: 0.8 })
    expect(parseCharaScaleArgs(['C', '0'])).toEqual({ slot: 'C', scale: 0 })
    expect(parseCharaScaleArgs(['D', '20'])).toEqual({ slot: 'D', scale: 20 })
  })

  it('rejects missing, negative, or non-numeric scale arguments', () => {
    expect(parseCharaScaleArgs([])).toBeNull()
    expect(parseCharaScaleArgs(['A'])).toBeNull()
    expect(parseCharaScaleArgs(['A', '-0.5'])).toBeNull()
    expect(parseCharaScaleArgs(['A', 'abc'])).toBeNull()
  })
})

describe('[charaScale] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('charaScale')).toBe(true)
  })

  it('applies pre-fadein and post-fadein scales, resets on [charaSet], and rolls back cleanly', async () => {
    const loader = createMockLoader()
    const { stage, charLayer } = createCharacterStage()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)

    const script = parseScript(
      [
        '[charaSet A 8001000 1 マシュ]',
        '[charaScale A 1.3]',
        '[charaFadein A 0 1]',
        '＠マシュ',
        '拡大1.3倍で登場！',
        '[k]',
        '[charaScale A 0.8]',
        '＠マシュ',
        '縮小0.8倍！',
        '[k]',
        '[charaSet A 98002000 1 フォウ]',
        '[charaFadein A 0 1]',
        '＠フォウ',
        'スロット再割り当てで1.0にリセット！',
        '[k]',
      ].join('\n'),
      'JP',
      '0100060420',
    )
    runtime.loadParsedScript(script)

    const s1 = await runtime.nextStep()
    expect(s1.gaps).toHaveLength(0)
    expect(s1.characters.A.scale).toBeCloseTo(1.3, 5)
    expect(charLayer.getCharacterSprites().A.scale).toBeCloseTo(1.3, 5)

    const s2 = await runtime.nextStep()
    expect(s2.characters.A.scale).toBeCloseTo(0.8, 5)
    expect(charLayer.getCharacterSprites().A.scale).toBeCloseTo(0.8, 5)

    const s3 = await runtime.nextStep()
    expect(s3.characters.A.scale).toBeCloseTo(1.0, 5)
    expect(charLayer.getCharacterSprites().A.scale).toBeCloseTo(1.0, 5)

    // Rollback to step 1 restores 1.3
    const rb1 = await runtime.seekToStep(1)
    expect(rb1.characters.A.scale).toBeCloseTo(1.3, 5)
    expect(charLayer.getCharacterSprites().A.scale).toBeCloseTo(1.3, 5)
  })

  it('executes inline [charaScale] mid-dialogue and records gaps on invalid args', async () => {
    const loader = createMockLoader()
    const { stage, charLayer } = createCharacterStage()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)

    const script = parseScript(
      [
        '[charaSet D 8001000 1 マシュ]',
        '[charaFadein D 0 1]',
        '＠マシュ',
        'ずずい[charaScale D 1.4]！',
        '[k]',
        '[charaScale]',
        '[charaScale D -1]',
        '[k]',
      ].join('\n'),
      'JP',
      '9400660110',
    )
    runtime.loadParsedScript(script)

    const s1 = await runtime.nextStep()
    expect(s1.gaps).toHaveLength(0)
    expect(charLayer.getCharacterSprites().D.scale).toBeCloseTo(1.4, 5)
    expect(s1.dialogue.rawText).not.toContain('charaScale')

    const s2 = await runtime.nextStep()
    expect(s2.gaps).toHaveLength(2)
    expect(s2.gaps.every((g) => g.command === 'charaScale')).toBe(true)
  })
})
