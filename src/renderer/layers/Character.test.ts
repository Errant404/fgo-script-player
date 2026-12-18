import { Rectangle, Texture, TextureSource } from 'pixi.js'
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
  CHARA_TALK_DEPTH_BOOST,
  CHARA_TALK_DIM_TINT,
  CHARA_TALK_HIGHLIGHT_TINT,
  CharacterLayer,
} from './Character.ts'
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

  it('restores full brightness to remaining characters when the active [charaTalk] slot fades out (0100000011)', () => {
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
    layer.fadeInCharacter({
      slot: 'C',
      charaGraphId: '98002000',
      texture: tex,
      x: -256,
      y: 0,
      depth: 0,
      scale: 1,
      durationSec: 0,
      face: 0,
      svtScript: null,
    })

    // While active speaker C is visible, A is dimmed.
    expect(layer.getCharacterSprites().C.tint).toBe(0xffffff)
    expect(layer.getCharacterSprites().A.tint).toBe(0x808080)

    // Once C fades out, no active speaker remains visible -> A becomes full brightness.
    layer.fadeOutCharacter({ slot: 'C', durationSec: 0.1 })
    layer.fadeInCharacter({
      slot: 'A',
      charaGraphId: '98001000',
      texture: tex,
      x: 0,
      y: 0,
      depth: 0,
      scale: 1,
      durationSec: 0,
      face: 0,
      svtScript: null,
    })
    expect(layer.getCharacterSprites().A.tint).toBe(0xffffff)

    // If a newly active slot D fades in alongside A later, A dims again cleanly.
    layer.setCharaTalk({ enabled: true, depthEnabled: true, activeSlots: ['D'] })
    layer.fadeInCharacter({
      slot: 'D',
      charaGraphId: '98004000',
      texture: tex,
      x: -256,
      y: 0,
      depth: 0,
      scale: 1,
      durationSec: 0,
      face: 0,
      svtScript: null,
    })
    expect(layer.getCharacterSprites().D.tint).toBe(0xffffff)
    expect(layer.getCharacterSprites().A.tint).toBe(0x808080)

    layer.clear()
    tex.destroy(true)
  })
})
