import { Texture } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import { AudioEngine } from '../core/audio.ts'
import type { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageCharacterFadeInOptions, StageController } from '../core/types.ts'
import { CharacterLayer } from '../renderer/layers/Character.ts'
import { PixiStage } from '../renderer/PixiStage.ts'
import './index.ts'

function createMockLoader(): AssetLoader {
  return {
    fetchScript: vi.fn(),
    loadTexture: vi.fn(async () => Texture.WHITE),
    loadSvtScript: vi.fn(async () => null),
    loadAudioBuffer: vi.fn(),
    prefetchBgm: vi.fn(),
    getImageUrl: (_region: string, name: string) =>
      `https://static.atlasacademy.io/JP/Image/${name}/${name}.png`,
    getImageFallbackUrl: () => null,
    getCharaFigureMergedUrl: (_region: string, id: string) =>
      `https://static.atlasacademy.io/JP/CharaFigure/${id}/${id}_merged.png`,
    getCharaFigureUrl: (_region: string, id: string) =>
      `https://static.atlasacademy.io/JP/CharaFigure/${id}/${id}.png`,
  } as unknown as AssetLoader
}

describe('[overlayFadein] command & CharacterLayer overlayContainer', () => {
  it('fades in an [imageSet] letterbox pair onto the overlay plane and updates runtime state', async () => {
    const loader = createMockLoader()
    const calls: StageCharacterFadeInOptions[] = []
    const stage: Partial<StageController> = {
      logicalWidth: 1024,
      logicalHeight: 576,
      setFullScreen: vi.fn(),
      setBackground: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
      getBackgroundState: vi.fn(() => ({
        bgId: null,
        fullWidth: false,
        transitioning: false,
        progress: 1,
      })),
      startFade: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
      waitFade: vi.fn(async () => {}),
      getFadeState: vi.fn(() => ({
        color: 0,
        alpha: 0,
        active: false,
        progress: 1,
        withFrameFade: false,
      })),
      fadeInCharacter: vi.fn((opts) => {
        calls.push(opts)
        return { promise: Promise.resolve(), settleNow: () => {} }
      }),
      fadeOutCharacter: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
      clearSceneAndOverlays: vi.fn(),
    }

    const runtime = new ScriptRuntime(
      new AudioEngine(loader),
      loader,
      stage as StageController,
    )
    const parsed = parseScript(
      [
        '[imageSet J back10000 1 1]',
        '[imageSet K back10000 1 1]',
        '[overlayFadein J 0 0,-738]',
        '[overlayFadein K 0.5 0,738]',
        '＠マシュ',
        '先輩！',
        '[k]',
      ].join('\n'),
      'JP',
      '9110380110',
    )

    runtime.loadParsedScript(parsed)
    await runtime.nextStep()

    const state = runtime.getState()
    expect(state.gaps).toHaveLength(0)
    expect(state.characters.J).toMatchObject({
      visible: true,
      alpha: 1,
      x: 0,
      y: -738,
      isImage: true,
      overlay: true,
    })
    expect(state.characters.K).toMatchObject({
      visible: true,
      alpha: 1,
      x: 0,
      y: 738,
      isImage: true,
      overlay: true,
    })
    expect(calls).toHaveLength(2)
    expect(calls[0]).toMatchObject({
      slot: 'J',
      x: 0,
      y: -738,
      durationSec: 0,
      isImage: true,
      overlay: true,
    })
    expect(calls[1]).toMatchObject({
      slot: 'K',
      x: 0,
      y: 738,
      durationSec: 0.5,
      isImage: true,
      overlay: true,
    })
  })

  it('supports 2-arg omitted position and [charaSet] slots', async () => {
    const loader = createMockLoader()
    const calls: StageCharacterFadeInOptions[] = []
    const stage: Partial<StageController> = {
      logicalWidth: 1024,
      logicalHeight: 576,
      setFullScreen: vi.fn(),
      setBackground: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
      getBackgroundState: vi.fn(() => ({
        bgId: null,
        fullWidth: false,
        transitioning: false,
        progress: 1,
      })),
      startFade: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
      waitFade: vi.fn(async () => {}),
      getFadeState: vi.fn(() => ({
        color: 0,
        alpha: 0,
        active: false,
        progress: 1,
        withFrameFade: false,
      })),
      fadeInCharacter: vi.fn((opts) => {
        calls.push(opts)
        return { promise: Promise.resolve(), settleNow: () => {} }
      }),
      clearSceneAndOverlays: vi.fn(),
    }

    const runtime = new ScriptRuntime(
      new AudioEngine(loader),
      loader,
      stage as StageController,
    )
    const parsed = parseScript(
      [
        '[charaSet A 8001000 1 マシュ]',
        '[overlayFadein A 0.4 0,-200]',
        '[overlayFadein A 1.2]',
        '＠マシュ',
        'テスト',
        '[k]',
      ].join('\n'),
      'JP',
      '0300060710',
    )

    runtime.loadParsedScript(parsed)
    await runtime.nextStep()

    expect(calls).toHaveLength(2)
    expect(calls[0]).toMatchObject({
      slot: 'A',
      x: 0,
      y: -200,
      durationSec: 0.4,
      isImage: false,
      overlay: true,
    })
    // Second call omits position -> reuses slot's current (0, -200)
    expect(calls[1]).toMatchObject({
      slot: 'A',
      x: 0,
      y: -200,
      durationSec: 1.2,
      overlay: true,
    })
  })

  it('records gaps on missing slot argument or unregistered slot', async () => {
    const loader = createMockLoader()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader)
    const parsed = parseScript(
      [
        '[overlayFadein]',
        '[overlayFadein Z 0.5 0,-200]',
        '＠',
        'end',
        '[k]',
      ].join('\n'),
      'JP',
      'test_gaps',
    )

    runtime.loadParsedScript(parsed)
    await runtime.nextStep()

    const gaps = runtime.getState().gaps
    expect(gaps).toHaveLength(2)
    expect(gaps[0].command).toBe('overlayFadein')
    expect(gaps[1].command).toBe('overlayFadein')
  })

  it('mounts overlay sprites into overlayContainer, supports timed tween, charaMove/charaFadeout/charaDepth, and reparents cleanly', () => {
    const layer = new CharacterLayer(1024, () => null)

    const handle = layer.fadeInCharacter({
      slot: 'J',
      charaGraphId: 'back10000',
      texture: Texture.WHITE,
      x: 0,
      y: -738,
      depth: 4,
      scale: 1.01,
      durationSec: 1.0,
      isImage: true,
      overlay: true,
    })

    expect(layer.overlayContainer.children).toHaveLength(1)
    expect(layer.container.children).toHaveLength(0)

    let sprites = layer.getCharacterSprites()
    expect(sprites.J.overlay).toBe(true)
    expect(sprites.J.alpha).toBe(0)
    expect(sprites.J.transitioning).toBe(true)

    layer.update(0.5)
    sprites = layer.getCharacterSprites()
    expect(sprites.J.alpha).toBeCloseTo(0.5, 4)

    handle.settleNow()
    sprites = layer.getCharacterSprites()
    expect(sprites.J.alpha).toBe(1)
    expect(sprites.J.transitioning).toBe(false)

    // Interop: charaDepth + charaMove + charaFadeout all work seamlessly on overlay slot
    layer.setCharacterDepth('J', 9)
    expect(layer.getCharacterSprites().J.depth).toBe(9)

    layer.moveCharacter({ slot: 'J', toX: 0, toY: -800, durationSec: 0, instant: true })
    expect(layer.getCharacterSprites().J.y).toBe(-800)

    layer.fadeOutCharacter({ slot: 'J', durationSec: 0, instant: true })
    expect(layer.getCharacterSprites().J.visible).toBe(false)
    expect(layer.getCharacterSprites().J.alpha).toBe(0)

    // Reparenting: subsequent normal [charaFadein] moves slot back to characterLayer
    layer.fadeInCharacter({
      slot: 'J',
      charaGraphId: 'back10000',
      texture: Texture.WHITE,
      x: 0,
      y: 0,
      depth: 1,
      scale: 1,
      durationSec: 0,
      isImage: true,
      overlay: false,
    })
    expect(layer.overlayContainer.children).toHaveLength(0)
    expect(layer.container.children).toHaveLength(1)
    expect(layer.getCharacterSprites().J.overlay).toBe(false)

    // Clean reset clears both containers
    layer.fadeInCharacter({
      slot: 'K',
      charaGraphId: 'back10000',
      texture: Texture.WHITE,
      x: 0,
      y: 738,
      depth: 4,
      scale: 1,
      durationSec: 0,
      isImage: true,
      overlay: true,
    })
    expect(layer.overlayContainer.children).toHaveLength(1)
    layer.clear()
    expect(layer.overlayContainer.children).toHaveLength(0)
    expect(layer.container.children).toHaveLength(0)
  })

  it('keeps characterOverlayLayer outside CameraController so [cameraMove] does not transform overlay sprites', () => {
    const stage = new PixiStage()
    stage.fadeInCharacter({
      slot: 'A',
      charaGraphId: '8001000',
      texture: Texture.WHITE,
      x: 0,
      y: 0,
      depth: 1,
      scale: 1,
      durationSec: 0,
      overlay: false,
    })
    stage.fadeInCharacter({
      slot: 'H',
      charaGraphId: 'back10000',
      texture: Texture.WHITE,
      x: 0,
      y: -736,
      depth: 4,
      scale: 1.01,
      durationSec: 0,
      isImage: true,
      overlay: true,
    })

    stage.moveCamera({ x: 120, y: -40, scale: 1.25, durationSec: 0, instant: true })

    // characterLayer moves/scales with CameraController
    expect(stage.characterLayer.scale.x).toBeCloseTo(1.25, 4)
    expect(stage.characterLayer.x).not.toBe(0)

    // characterOverlayLayer remains untransformed by CameraController
    expect(stage.characterOverlayLayer.scale.x).toBe(1)
    expect(stage.characterOverlayLayer.scale.y).toBe(1)
    expect(stage.characterOverlayLayer.x).toBe(0)
    expect(stage.characterOverlayLayer.y).toBe(0)

    stage.destroy()
  })
})
