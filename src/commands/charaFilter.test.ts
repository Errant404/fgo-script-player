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
import { parseCharaFilterArgs } from './charaFilter.ts'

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
    setCharacterFilter: (slot, filter) => charLayer.setCharacterFilter(slot, filter),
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

describe('parseCharaFilterArgs', () => {
  it('parses silhouette hex colors, normal/NORMAL/nnormal resets, and standard filter types', () => {
    expect(parseCharaFilterArgs(['F', 'silhouette', '00000080'])).toEqual({
      ok: true,
      value: { slot: 'F', filter: { type: 'silhouette', color: 0x000000 } },
    })
    expect(parseCharaFilterArgs(['F', 'silhouette', 'FFFFFF80'])).toEqual({
      ok: true,
      value: { slot: 'F', filter: { type: 'silhouette', color: 0xffffff } },
    })
    expect(parseCharaFilterArgs(['F', 'silhouette', 'FF000080'])).toEqual({
      ok: true,
      value: { slot: 'F', filter: { type: 'silhouette', color: 0xff0000 } },
    })
    expect(parseCharaFilterArgs(['F', 'normal', '00000080'])).toEqual({
      ok: true,
      value: { slot: 'F', filter: { type: 'normal' } },
    })
    expect(parseCharaFilterArgs(['B', 'NORMAL', 'FFFFFF00'])).toEqual({
      ok: true,
      value: { slot: 'B', filter: { type: 'normal' } },
    })
    expect(parseCharaFilterArgs(['G', 'nnormal'])).toEqual({
      ok: true,
      value: { slot: 'G', filter: { type: 'normal' } },
    })
    expect(parseCharaFilterArgs(['A', 'sepia'])).toEqual({
      ok: true,
      value: { slot: 'A', filter: { type: 'sepia' } },
    })
    expect(parseCharaFilterArgs(['A', 'gray'])).toEqual({
      ok: true,
      value: { slot: 'A', filter: { type: 'gray' } },
    })
    expect(parseCharaFilterArgs(['A', 'inversion'])).toEqual({
      ok: true,
      value: { slot: 'A', filter: { type: 'inversion' } },
    })
  })

  it('rejects missing args, unknown filter types, or invalid silhouette colors', () => {
    expect(parseCharaFilterArgs([]).ok).toBe(false)
    expect(parseCharaFilterArgs(['F']).ok).toBe(false)
    expect(parseCharaFilterArgs(['F', 'unknownType']).ok).toBe(false)
    expect(parseCharaFilterArgs(['F', 'silhouette', 'nothex']).ok).toBe(false)
  })
})

describe('[charaFilter] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('charaFilter')).toBe(true)
  })

  it('applies pre-fadein silhouette, swaps colors, clears on normal, and rolls back cleanly', async () => {
    const loader = createMockLoader()
    const { stage, charLayer } = createCharacterStage()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)

    const script = parseScript(
      [
        '[charaSet F 5004001 1 ？？？]',
        '[charaFilter F silhouette 00000080]',
        '[charaFadein F 0 1]',
        '＠？？？',
        '黒シルエット登場。',
        '[k]',
        '[charaFilter F silhouette FFFFFF80]',
        '＠？？？',
        '白シルエットへ変化。',
        '[k]',
        '[charaFilter F normal 00000080]',
        '＠？？？',
        '通常表示に復帰。',
        '[k]',
      ].join('\n'),
      'JP',
      '0100040250',
    )
    runtime.loadParsedScript(script)

    const s1 = await runtime.nextStep()
    expect(s1.gaps).toHaveLength(0)
    expect(s1.characters.F.filter).toEqual({ type: 'silhouette', color: 0x000000 })
    expect(charLayer.getCharacterSprites().F.filter).toEqual({
      type: 'silhouette',
      color: 0x000000,
    })

    const s2 = await runtime.nextStep()
    expect(s2.characters.F.filter).toEqual({ type: 'silhouette', color: 0xffffff })
    expect(charLayer.getCharacterSprites().F.filter).toEqual({
      type: 'silhouette',
      color: 0xffffff,
    })

    const s3 = await runtime.nextStep()
    expect(s3.characters.F.filter).toBeNull()
    expect(charLayer.getCharacterSprites().F.filter).toBeNull()

    // Rollback to step 1 restores black silhouette
    const rb1 = await runtime.seekToStep(1)
    expect(rb1.characters.F.filter).toEqual({ type: 'silhouette', color: 0x000000 })
    expect(charLayer.getCharacterSprites().F.filter).toEqual({
      type: 'silhouette',
      color: 0x000000,
    })
  })

  it('executes inline [charaFilter] mid-dialogue and strips the tag from visible text', async () => {
    const loader = createMockLoader()
    const { stage, charLayer } = createCharacterStage()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)

    const script = parseScript(
      [
        '[charaSet F 5004001 1 ？？？]',
        '＠語り',
        'あ[charaFilter F silhouette 00000080][charaFadein F 0 32,0]ん？',
        '[k]',
      ].join('\n'),
      'JP',
      '9404011711',
    )
    runtime.loadParsedScript(script)

    const state = await runtime.nextStep()
    expect(state.gaps).toHaveLength(0)
    expect(charLayer.getCharacterSprites().F.filter).toEqual({
      type: 'silhouette',
      color: 0x000000,
    })
    expect(state.dialogue.rawText).not.toContain('charaFilter')
  })

  it('records non-fatal gaps on invalid arguments', async () => {
    const loader = createMockLoader()
    const { stage } = createCharacterStage()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)

    runtime.loadParsedScript(
      parseScript(
        ['[charaFilter]', '[charaFilter F bogus]', '[k]'].join('\n'),
        'JP',
        'bad',
      ),
    )

    const state = await runtime.nextStep()
    expect(state.gaps).toHaveLength(2)
    expect(state.gaps.every((g) => g.command === 'charaFilter')).toBe(true)
  })

  it('clears stale filter state when [charaSet] reassigns the slot to a new character', async () => {
    const loader = createMockLoader()
    const { stage, charLayer } = createCharacterStage()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)

    const script = parseScript(
      [
        '[charaSet A 1098125200 1 マシュ]',
        '[charaFilter A silhouette FFFFFF80]',
        '[charaFadein A 0 1]',
        '＠マシュ',
        '白シルエット。',
        '[k]',
        '[charaFadeout A 0]',
        '[charaSet A 98002000 1 フォウ]',
        '[charaFadein A 0 1]',
        '＠フォウ',
        '通常カラーで登場！',
        '[k]',
      ].join('\n'),
      'JP',
      '0300000411',
    )
    runtime.loadParsedScript(script)

    const s1 = await runtime.nextStep()
    expect(s1.characters.A.filter).toEqual({ type: 'silhouette', color: 0xffffff })
    expect(charLayer.getCharacterSprites().A.filter).toEqual({
      type: 'silhouette',
      color: 0xffffff,
    })

    const s2 = await runtime.nextStep()
    expect(s2.characters.A.charaGraphId).toBe('98002000')
    expect(s2.characters.A.filter).toBeUndefined()
    expect(charLayer.getCharacterSprites().A.filter).toBeNull()
  })
})
