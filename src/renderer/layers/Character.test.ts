import { type Filter, Rectangle, Texture, TextureSource } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import '../../commands/index.ts'
import { AudioEngine } from '../../core/audio.ts'
import { AssetLoader } from '../../core/loader.ts'
import { parseScript } from '../../core/parser.ts'
import { ScriptRuntime } from '../../core/runtime.ts'
import type {
  StageCharacterFadeInOptions,
  StageController,
  SvtScriptMeta,
} from '../../core/types.ts'
import {
  CHARA_SHADOW_TINT,
  CHARA_TALK_DEPTH_BOOST,
  CHARA_TALK_DIM_TINT,
  CHARA_TALK_HIGHLIGHT_TINT,
  CharacterLayer,
} from './Character.ts'
import { attachFilter, detachFilter } from '../utils/stageFilter.ts'
import { resolveMaskLogicalSize } from '../utils/subCameraShader.ts'
import { CommunicationLayer } from './Communication.ts'

function createTrackingStage() {
  const fadeCalls: StageCharacterFadeInOptions[] = []
  const faceCalls: Array<{ slot: string; face: number }> = []
  const stage: StageController = {
    logicalWidth: 1024,
    logicalHeight: 576,
    setFullScreen: vi.fn(),
    setBackground: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    getBackgroundState: () => ({
      bgId: null,
      fullWidth: false,
      transitioning: false,
      progress: 1,
    }),
    startFade: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    waitFade: vi.fn(() => Promise.resolve()),
    getFadeState: () => ({
      color: 0,
      alpha: 0,
      active: false,
      progress: 1,
      withFrameFade: false,
    }),
    setCharacterFace(slot, face) {
      faceCalls.push({ slot, face })
    },
    fadeInCharacter(opts) {
      fadeCalls.push(opts)
      return { promise: Promise.resolve(), settleNow: () => {} }
    },
    getCharacterSprites: () => ({}),
    clearSceneAndOverlays: vi.fn(),
  }
  return { stage, fadeCalls, faceCalls }
}

describe('CharacterLayer', () => {
  it('manages fadeIn, move, depth, charaTalk, resize, fadeOut, and clear', () => {
    const layer = new CharacterLayer(1024, () => null)

    layer.fadeInCharacter({
      slot: 'A',
      charaGraphId: '98001000',
      texture: Texture.WHITE,
      x: -256,
      y: 0,
      depth: 2,
      scale: 1,
      durationSec: 0,
      face: 3,
    })
    layer.fadeInCharacter({
      slot: 'B',
      charaGraphId: '98002000',
      texture: Texture.WHITE,
      x: 256,
      y: 0,
      depth: 5,
      scale: 1,
      durationSec: 0,
      face: 1,
    })

    layer.setCharaTalk({ enabled: true, depthEnabled: true, activeSlots: ['A'] })
    const visualA = layer.computeCharaTalkVisual('A', 2)
    const visualB = layer.computeCharaTalkVisual('B', 5)
    expect(visualA).toEqual({
      highlighted: true,
      tint: CHARA_TALK_HIGHLIGHT_TINT,
      zIndex: 2 + CHARA_TALK_DEPTH_BOOST,
    })
    expect(visualB).toEqual({
      highlighted: false,
      tint: CHARA_TALK_DIM_TINT,
      zIndex: 5,
    })

    layer.setCharacterDepth('A', 7)
    expect(layer.getCharacterSprites().A.depth).toBe(7)
    expect(layer.getCharacterSprites().A.zIndex).toBe(7 + CHARA_TALK_DEPTH_BOOST)

    layer.resize(1344)
    expect(layer.getCharacterSprites().A.zIndex).toBe(7 + CHARA_TALK_DEPTH_BOOST)

    layer.moveCharacter({
      slot: 'A',
      toX: 0,
      toY: 20,
      durationSec: 0.5,
      easing: 'easeOutQuad',
    })
    layer.update(0.25)
    expect(layer.getCharacterSprites().A.transitioning).toBe(true)
    layer.update(0.25)
    expect(layer.getCharacterSprites().A.x).toBe(0)
    expect(layer.getCharacterSprites().A.y).toBe(20)

    layer.fadeOutCharacter({ slot: 'B', durationSec: 0 })
    expect(layer.getCharacterAlpha('B')).toBe(0)

    layer.clear()
    expect(layer.getCharacterSprites()).toEqual({})
    expect(layer.getCharacterFace('A')).toBeUndefined()
  })

  it('always crops 1024-wide and 2048-wide _merged.png sheets to top 768px body even without svtScript or WebGL renderer', () => {
    const layer = new CharacterLayer(1024, () => null)

    // Wide 2048x1536 _merged.png (e.g. Azrael 6053001_merged.png: 2048x768 body + 3 rows of 256x256 faces)
    const wideSource = new TextureSource({ width: 2048, height: 1536 })
    const wideTex = new Texture({ source: wideSource, frame: new Rectangle(0, 0, 2048, 1536) })

    layer.fadeInCharacter({
      slot: 'A',
      charaGraphId: '6053001',
      texture: wideTex,
      x: 0,
      y: 0,
      depth: 1,
      scale: 1,
      durationSec: 0,
      face: 0,
      svtScript: null,
    })

    const spriteA = layer.container.children[0] as import('pixi.js').Sprite
    expect(spriteA.texture.width).toBe(2048)
    expect(spriteA.texture.height).toBe(768)
    expect(spriteA.scale.x).toBe(1)

    // Standard 1024x2560 _merged.png (e.g. Mash 98001000_merged.png)
    const stdSource = new TextureSource({ width: 1024, height: 2560 })
    const stdTex = new Texture({ source: stdSource, frame: new Rectangle(0, 0, 1024, 2560) })

    layer.fadeInCharacter({
      slot: 'B',
      charaGraphId: '98001000',
      texture: stdTex,
      x: 0,
      y: 0,
      depth: 1,
      scale: 1,
      durationSec: 0,
      face: 1,
      svtScript: null,
    })

    const spriteB = layer.container.children[1] as import('pixi.js').Sprite
    expect(spriteB.texture.width).toBe(1024)
    expect(spriteB.texture.height).toBe(768)
    expect(spriteB.scale.x).toBe(1)

    layer.clear()
    wideTex.destroy(true)
    stdTex.destroy(true)
  })

  it('applies svtScript offsetX, offsetY, scale (with <=0 fallback to 1), and dynamic faceSizeRect body crop', () => {
    const layer = new CharacterLayer(1024, () => null)

    // Non-square faceSizeRect [256, 192] => bodyH = 1024 - 192 = 832
    const rectSource = new TextureSource({ width: 1024, height: 1408 })
    const rectTex = new Texture({
      source: rectSource,
      frame: new Rectangle(0, 0, 1024, 1408),
    })

    layer.fadeInCharacter({
      slot: 'A',
      charaGraphId: '98002000',
      texture: rectTex,
      x: -256,
      y: 0,
      depth: 1,
      scale: 1,
      durationSec: 0,
      face: 1,
      svtScript: {
        id: 98002000,
        form: 0,
        faceX: 384,
        faceY: 140,
        faceSize: 256,
        faceWidth: 256,
        faceHeight: 192,
        offsetX: 25,
        offsetY: 118,
        scale: 0,
      },
    })

    const spriteA = layer.container.children[0] as import('pixi.js').Sprite
    expect(spriteA.texture.height).toBe(832)
    expect(spriteA.anchor.x).toBe(0)
    expect(spriteA.anchor.y).toBe(0)
    expect(spriteA.pivot.x).toBe(1024 / 2 - 25)
    expect(spriteA.pivot.y).toBe(118)
    expect(spriteA.scale.x).toBe(1)
    expect(spriteA.x).toBe(512 - 256)
    expect(spriteA.y).toBe(0)

    // Explicit svtScript.scale > 0 multiplies sprite scale
    layer.fadeInCharacter({
      slot: 'B',
      charaGraphId: '98001000',
      texture: rectTex,
      x: 0,
      y: 10,
      depth: 1,
      scale: 0.5,
      durationSec: 0,
      face: 0,
      svtScript: {
        id: 98001000,
        form: 0,
        faceSize: 256,
        offsetX: -12,
        offsetY: 125,
        scale: 1.2,
      },
    })

    const spriteB = layer.container.children[1] as import('pixi.js').Sprite
    expect(spriteB.pivot.x).toBe(1024 / 2 - -12)
    expect(spriteB.pivot.y).toBe(125)
    expect(spriteB.scale.x).toBeCloseTo(0.6)
    expect(spriteB.y).toBe(-10)

    // CommunicationLayer shares exact same body crop and svtScript offsetX/offsetY/scale layout
    const comm = new CommunicationLayer(1024, () => null)
    const wideSource = new TextureSource({ width: 2048, height: 1536 })
    const wideTex = new Texture({
      source: wideSource,
      frame: new Rectangle(0, 0, 2048, 1536),
    })
    comm.show({
      charaGraphId: '6053001',
      texture: wideTex,
      svtScript: {
        id: 6053001,
        form: 0,
        faceX: 896,
        faceY: 141,
        faceSize: 256,
        offsetX: 1,
        offsetY: 145,
        scale: 1,
      },
      positionIndex: 4,
      effectType: 5,
      variant: 0,
      face: 1,
      instant: true,
    })
    const commRoot = comm.container.children[0] as import('pixi.js').Container
    const commPortrait = commRoot.children[0] as import('pixi.js').Sprite
    expect(comm.getState().x).toBe(-512)
    expect(commPortrait.texture.width).toBe(2048)
    expect(commPortrait.texture.height).toBe(768)
    expect(commPortrait.anchor.x).toBe(0)
    expect(commPortrait.anchor.y).toBe(0)
    expect(commPortrait.pivot.x).toBe(2048 / 2 - 1)
    expect(commPortrait.pivot.y).toBe(0)
    expect(commPortrait.scale.x).toBe(1)

    comm.destroy()
    layer.clear()
    rectTex.destroy(true)
    wideTex.destroy(true)
  })
})

describe('CharaFigure body+face compositing integration', () => {
  it('loads _merged.png + svtScript metadata and passes active face into fadeInCharacter', async () => {
    const loader = new AssetLoader()
    const meta: SvtScriptMeta = {
      id: 98001000,
      form: 0,
      faceX: 384,
      faceY: 149,
      faceSize: 256,
      offsetX: 0,
      offsetY: 125,
      scale: 1,
    }
    const texSpy = vi
      .spyOn(loader, 'loadTexture')
      .mockResolvedValue(Texture.WHITE)
    const metaSpy = vi
      .spyOn(loader, 'loadSvtScript')
      .mockResolvedValue(meta)

    const audio = new AudioEngine(loader, 'JP')
    const { stage, fadeCalls, faceCalls } = createTrackingStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[charaSet A 98001000 1 マシュ]',
      '[charaFace A 12]',
      '[charaFadein A 0.1 1]',
      '＠マシュ',
      '先輩！',
      '[k]',
      '[charaFace A 4]',
      '＠マシュ',
      '大丈夫ですか？',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0100000011'))
    await runtime.nextStep()

    expect(texSpy).toHaveBeenCalledWith(
      'https://static.atlasacademy.io/JP/CharaFigure/98001000/98001000_merged.png',
      expect.any(AbortSignal),
    )
    expect(metaSpy).toHaveBeenCalledWith('JP', '98001000', expect.any(AbortSignal))
    expect(fadeCalls).toHaveLength(1)
    expect(fadeCalls[0].face).toBe(12)
    expect(fadeCalls[0].svtScript).toEqual(meta)

    // Next step calls [charaFace A 4] while A is already visible on stage.
    await runtime.nextStep()
    expect(faceCalls).toEqual([
      { slot: 'A', face: 12 },
      { slot: 'A', face: 4 },
    ])

    runtime.dispose()
    audio.dispose()
  })

  it('falls back to single-figure .png when _merged.png fails', async () => {
    const loader = new AssetLoader()
    const texSpy = vi
      .spyOn(loader, 'loadTexture')
      .mockRejectedValueOnce(new Error('HTTP 404'))
      .mockResolvedValueOnce(Texture.WHITE)
    vi.spyOn(loader, 'loadSvtScript').mockResolvedValue(null)

    const audio = new AudioEngine(loader, 'JP')
    const { stage, fadeCalls } = createTrackingStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[charaSet A 99502600 1 マシュ]',
      '[charaFadein A 0 1]',
      '＠マシュ',
      'テスト',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0200010110'))
    await runtime.nextStep()

    expect(texSpy).toHaveBeenNthCalledWith(
      1,
      'https://static.atlasacademy.io/JP/CharaFigure/99502600/99502600_merged.png',
      expect.any(AbortSignal),
    )
    expect(texSpy).toHaveBeenNthCalledWith(
      2,
      'https://static.atlasacademy.io/JP/CharaFigure/99502600/99502600.png',
      expect.any(AbortSignal),
    )
    expect(fadeCalls).toHaveLength(1)

    runtime.dispose()
    audio.dispose()
  })

  it('applies charaTalk dimming uniformly including explicit off-stage speaker cues (0100030520)', () => {
    const layer = new CharacterLayer(1024, () => null)
    const texSource = new TextureSource({ width: 1024, height: 1408 })
    const tex = new Texture({
      source: texSource,
      frame: new Rectangle(0, 0, 1024, 1408),
    })

    layer.setCharaTalk({ enabled: true, depthEnabled: true, activeSlots: ['C'] })
    layer.fadeInCharacter({
      slot: 'A',
      charaGraphId: '98001000',
      texture: tex,
      x: 256,
      y: 0,
      depth: 0,
      scale: 1,
      durationSec: 0,
      face: 0,
      svtScript: null,
    })

    // Explicit off-stage activeSlot (`C`) dims on-stage listener (`A`).
    expect(layer.getCharacterSprites().A.tint).toBe(0x808080)

    // Clearing activeSlots restores full brightness (`0xffffff`) immediately.
    layer.setCharaTalk({ enabled: true, depthEnabled: true, activeSlots: [] })
    expect(layer.getCharacterSprites().A.tint).toBe(0xffffff)

    layer.clear()
    tex.destroy(true)
  })

  it('composes charaTalk dim + charaSpecialEffect + mid-effect move/scale/talk without clobbering', () => {
    const layer = new CharacterLayer(1024, () => null)
    layer.fadeInCharacter({
      slot: 'A',
      charaGraphId: '98001000',
      texture: Texture.WHITE,
      x: 0,
      y: 0,
      depth: 1,
      scale: 1,
      durationSec: 0,
      face: 0,
    })
    layer.setCharaTalk({ enabled: true, depthEnabled: true, activeSlots: ['B'] })
    expect(layer.getCharacterSprites().A.tint).toBe(CHARA_TALK_DIM_TINT)

    layer.playCharacterSpecialEffect({
      slot: 'A',
      effectType: 'enemyErasure',
      mode: 'erase',
      durationSec: 2,
    })
    layer.update(0.5)
    const midTint = layer.getCharacterSprites().A.tint ?? 0
    // Dimmed (0x808080) * enemyErasure (0xff8866) must stay strictly darker than both
    expect(midTint).not.toBe(CHARA_TALK_DIM_TINT)
    expect(midTint).not.toBe(0xff8866)
    expect((midTint >> 16) & 0xff).toBe(0x80)

    // Mid-effect move, scale, and charaTalk refresh must NOT clobber effectTint or effectAlpha
    layer.moveCharacter({ slot: 'A', toX: 50, toY: 10, durationSec: 0 })
    layer.setCharacterScale('A', 1.2)
    layer.setCharaTalk({ enabled: true, depthEnabled: true, activeSlots: ['B'] })
    expect(layer.getCharacterSprites().A.tint).toBe(midTint)
    expect(layer.getCharacterSprites().A.alpha).toBeCloseTo(0.75, 2)

    // Completing erase restores base tint and hides cleanly
    layer.update(1.5)
    expect(layer.getCharacterSprites().A.alpha).toBe(0)
    expect(layer.getCharacterSprites().A.visible).toBe(false)
    expect(layer.getCharacterSprites().A.tint).toBe(CHARA_TALK_DIM_TINT)

    layer.clear()
  })

  it('preserves pure black charaShadow across erase, flash, and appear special effects even with charaTalk', () => {
    const layer = new CharacterLayer(1024, () => null)
    layer.fadeInCharacter({
      slot: 'H',
      charaGraphId: '2001001',
      texture: Texture.WHITE,
      x: 0,
      y: 0,
      depth: 1,
      scale: 1,
      durationSec: 0,
      face: 0,
      shadow: true,
    })
    layer.setCharaTalk({ enabled: true, depthEnabled: true, activeSlots: ['H'] })

    for (const [effectType, mode] of [
      ['flash', 'flash'],
      ['appearance', 'appear'],
      ['darkEnemyErasure', 'erase'],
    ] as const) {
      layer.playCharacterSpecialEffect({
        slot: 'H',
        effectType,
        mode,
        durationSec: 1,
      })
      layer.update(0.5)
      layer.moveCharacter({ slot: 'H', toX: 10, toY: 0, durationSec: 0 })
      expect(layer.getCharacterSprites().H.tint).toBe(CHARA_SHADOW_TINT)
      layer.update(0.5)
    }

    layer.clear()
  })

  it('multiplies baseAlpha with effectAlpha during specialEffect erase and charaChange fade/blink', () => {
    const layer = new CharacterLayer(1024, () => null)
    layer.fadeInCharacter({
      slot: 'A',
      charaGraphId: '98001000',
      texture: Texture.WHITE,
      x: 0,
      y: 0,
      depth: 1,
      scale: 1,
      durationSec: 0,
      toAlpha: 0.5,
      face: 0,
    })
    expect(layer.getCharacterAlpha('A')).toBeCloseTo(0.5, 4)

    // charaChange fade preserves baseAlpha=0.5 (midpoint 0.25, completion 0.5)
    layer.changeCharacter({
      slot: 'A',
      charaGraphId: '98001000',
      texture: Texture.WHITE,
      face: 1,
      transition: 'fade',
      durationSec: 1,
    })
    layer.update(0.5)
    expect(layer.getCharacterAlpha('A')).toBeCloseTo(0.25, 2)
    layer.update(0.5)
    expect(layer.getCharacterAlpha('A')).toBeCloseTo(0.5, 4)

    // specialEffect erase fades smoothly from 0.5 -> 0 (midpoint 0.25), never jumping to 1.0
    layer.playCharacterSpecialEffect({
      slot: 'A',
      effectType: 'darkEnemyErasure',
      mode: 'erase',
      durationSec: 2,
    })
    expect(layer.getCharacterAlpha('A')).toBeCloseTo(0.5, 4)
    layer.update(1.0)
    expect(layer.getCharacterAlpha('A')).toBeCloseTo(0.25, 2)
    layer.update(1.0)
    expect(layer.getCharacterAlpha('A')).toBe(0)
    expect(layer.getCharacterSprites().A.visible).toBe(false)

    layer.clear()
  })

  it('preserves sibling filters on a character sprite via attachFilter/detachFilter', () => {
    const layer = new CharacterLayer(1024, () => null)
    layer.fadeInCharacter({
      slot: 'A',
      charaGraphId: '98001000',
      texture: Texture.WHITE,
      x: 0,
      y: 0,
      depth: 1,
      scale: 1,
      durationSec: 0,
      face: 0,
    })
    const sprite = layer.getSlotSprite('A')!
    const filterA = { label: 'filterA' } as unknown as Filter
    const filterB = { label: 'filterB' } as unknown as Filter

    attachFilter(sprite, filterA)
    attachFilter(sprite, filterB)
    expect(sprite.filters).toEqual([filterA, filterB])

    detachFilter(sprite, filterB)
    expect(sprite.filters).toEqual([filterA])

    detachFilter(sprite, filterA)
    expect(sprite.filters).toBeNull()

    layer.clear()
  })

  it('composes 4-arg [imageSet ... 1] fullScreenScale orthogonally with [charaScale]', () => {
    const layer = new CharacterLayer(1344, () => null)
    const texSource = new TextureSource({ width: 1024, height: 1024 })
    const tex = new Texture({
      source: texSource,
      frame: new Rectangle(0, 0, 1024, 1024),
    })

    layer.fadeInCharacter({
      slot: 'Y',
      charaGraphId: 'back10000',
      texture: tex,
      x: 0,
      y: 757,
      depth: 25,
      scale: 1.05,
      durationSec: 0,
      face: 0,
      isImage: true,
      fullScreenScale: true,
    })

    const spriteY = layer.getSlotSprite('Y')!
    expect(spriteY.scale.x).toBeCloseTo((1344 / 1024) * 1.05, 5)
    expect(spriteY.scale.y).toBeCloseTo(1.05, 5)

    layer.clear()
    tex.destroy(true)
  })

  it('preserves full 2048x2048 body and native 1x scale for tall-canvas CharaFigures (1098312520)', () => {
    const layer = new CharacterLayer(1024, () => null)
    const tallSource = new TextureSource({ width: 2048, height: 2560 })
    const tallTex = new Texture({
      source: tallSource,
      frame: new Rectangle(0, 0, 2048, 2560),
    })

    layer.fadeInCharacter({
      slot: 'I',
      charaGraphId: '1098312520',
      texture: tallTex,
      x: 0,
      y: 0,
      depth: 0,
      scale: 1,
      durationSec: 0,
      face: 1,
      svtScript: {
        id: 1098312520,
        form: 0,
        faceX: 908,
        faceY: 740,
        faceSize: 256,
        faceWidth: 256,
        faceHeight: 256,
        offsetX: -3,
        offsetY: 562,
        scale: 1,
      },
    })

    const spriteI = layer.getSlotSprite('I')!
    expect(spriteI.texture.width).toBe(2048)
    expect(spriteI.texture.height).toBe(2048)
    expect(spriteI.scale.x).toBe(1)
    expect(spriteI.scale.y).toBe(1)
    expect(spriteI.pivot.x).toBe(2048 / 2 - -3)
    expect(spriteI.pivot.y).toBe(562)

    layer.clear()
    tallTex.destroy(true)
  })

  it('normalizes HD 2048x2048 SubCamera mask textures onto the 1024x1024 logical quad', () => {
    const hdSource = new TextureSource({ width: 2048, height: 2048 })
    const hdTex = new Texture({
      source: hdSource,
      frame: new Rectangle(0, 0, 2048, 2048),
    })
    const sdSource = new TextureSource({ width: 1024, height: 1024 })
    const sdTex = new Texture({
      source: sdSource,
      frame: new Rectangle(0, 0, 1024, 1024),
    })

    expect(resolveMaskLogicalSize(hdTex, 1024)).toEqual({ w: 1024, h: 1024 })
    expect(resolveMaskLogicalSize(hdTex, 1344)).toEqual({ w: 1344, h: 1344 })
    expect(resolveMaskLogicalSize(sdTex, 1344)).toEqual({ w: 1024, h: 1024 })

    hdTex.destroy(true)
    sdTex.destroy(true)
  })

  it('preserves full 1024px body for oversized faceSizeRect sheets (Bastet 1098311000)', () => {
    const layer = new CharacterLayer(1024, () => null)
    const bastetSource = new TextureSource({ width: 1024, height: 4496 })
    const bastetTex = new Texture({
      source: bastetSource,
      frame: new Rectangle(0, 0, 1024, 4496),
    })

    layer.fadeInCharacter({
      slot: 'L',
      charaGraphId: '1098311000',
      texture: bastetTex,
      x: 0,
      y: 0,
      depth: 0,
      scale: 1,
      durationSec: 0,
      face: 4,
      svtScript: {
        id: 1098311000,
        form: 0,
        faceX: 284,
        faceY: 130,
        faceSize: 256,
        faceWidth: 466,
        faceHeight: 397,
        offsetX: -1,
        offsetY: 137,
        scale: 1,
      },
    })

    const spriteL = layer.getSlotSprite('L')!
    expect(spriteL.texture.width).toBe(1024)
    expect(spriteL.texture.height).toBe(1024)

    layer.clear()
    bastetTex.destroy(true)
  })

  it('keeps 1024px bodyH for 1024-wide faceH=1024 sheets (1098249200) and preserves bottom-trimmed 2048x1120 tall bodies (1098312530)', () => {
    const layer = new CharacterLayer(1024, () => null)

    // 1098249200: 1024x2816 with faceW=1024, faceH=1024 -> bodyH must be 1024 (NOT 2048!)
    const fullFaceSrc = new TextureSource({ width: 1024, height: 2816 })
    const fullFaceTex = new Texture({
      source: fullFaceSrc,
      frame: new Rectangle(0, 0, 1024, 2816),
    })
    layer.fadeInCharacter({
      slot: 'A',
      charaGraphId: '1098249200',
      texture: fullFaceTex,
      x: 0,
      y: 0,
      depth: 0,
      scale: 1,
      durationSec: 0,
      face: 1,
      svtScript: {
        id: 1098249200,
        form: 0,
        faceX: 0,
        faceY: 0,
        faceSize: 1024,
        faceWidth: 1024,
        faceHeight: 1024,
        offsetX: 0,
        offsetY: 99,
        scale: 1,
      },
    })
    expect(layer.getSlotSprite('A')!.texture.height).toBe(1024)

    // 1098312530: 2048x1120 bottom-trimmed tall body with offsetY=562 -> keep full 1120px height
    const trimmedTallSrc = new TextureSource({ width: 2048, height: 1120 })
    const trimmedTallTex = new Texture({
      source: trimmedTallSrc,
      frame: new Rectangle(0, 0, 2048, 1120),
    })
    layer.fadeInCharacter({
      slot: 'B',
      charaGraphId: '1098312530',
      texture: trimmedTallTex,
      x: 0,
      y: 0,
      depth: 0,
      scale: 1,
      durationSec: 0,
      face: 0,
      svtScript: {
        id: 1098312530,
        form: 0,
        faceX: 0,
        faceY: 0,
        faceSize: 256,
        faceWidth: 256,
        faceHeight: 256,
        offsetX: 0,
        offsetY: 562,
        scale: 1,
      },
    })
    expect(layer.getSlotSprite('B')!.texture.height).toBe(1120)
    expect(layer.getSlotSprite('B')!.scale.x).toBe(1)

    layer.clear()
    fullFaceTex.destroy(true)
    trimmedTallTex.destroy(true)
  })
})
