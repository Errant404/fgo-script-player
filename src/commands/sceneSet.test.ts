import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { Rectangle, Texture } from 'pixi.js'
import { AudioEngine } from '../core/audio.ts'
import { STAGE_WIDTH_FULLSCREEN, STAGE_WIDTH_STANDARD } from '../core/constants.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import { CharacterLayer } from '../renderer/layers/Character.ts'
import { parseSceneSetArgs } from './sceneSet.ts'

function createMockStage() {
  const fadeInCharacter = vi.fn(() => ({
    promise: Promise.resolve(),
    settleNow: () => {},
  }))
  const stage = {
    logicalWidth: 1024,
    logicalHeight: 576,
    setFullScreen: vi.fn(),
    setBackground: vi.fn(() => ({
      promise: Promise.resolve(),
      settleNow: () => {},
    })),
    getBackgroundState: vi.fn(() => ({
      bgId: null,
      fullWidth: false,
      transitioning: false,
      progress: 1,
    })),
    fadeInCharacter,
    fadeOutCharacter: vi.fn(() => ({
      promise: Promise.resolve(),
      settleNow: () => {},
    })),
    startFade: vi.fn(() => ({
      promise: Promise.resolve(),
      settleNow: () => {},
    })),
    waitFade: vi.fn(() => Promise.resolve()),
    getFadeState: vi.fn(() => ({
      color: 0,
      alpha: 0,
      active: false,
      progress: 1,
      withFrameFade: false,
    })),
    clearSceneAndOverlays: vi.fn(),
  } as unknown as StageController
  return { stage, fadeInCharacter }
}

describe('[sceneSet] command', () => {
  it('auto-registers sceneSet and parses 3-arg and 4-arg JP-corpus forms', () => {
    expect(commandRegistry.has('sceneSet')).toBe(true)
    expect(parseSceneSetArgs(['I', '67200', '1'])).toEqual({
      slot: 'I',
      bgId: '67200',
      basePosition: 1,
    })
    expect(parseSceneSetArgs(['G', '120901', '1', '1'])).toEqual({
      slot: 'G',
      bgId: '120901',
      basePosition: 1,
    })
    expect(parseSceneSetArgs(['G'])).toBeNull()
    expect(parseSceneSetArgs([])).toBeNull()
  })

  it('defers texture load until [charaFadein], fetches directly from Back/ URL without Image/ 404, and supports rollback', async () => {
    const loader = new AssetLoader()
    const loadTexSpy = vi
      .spyOn(loader, 'loadTexture')
      .mockResolvedValue(Texture.WHITE)
    const audio = new AudioEngine(loader, 'JP')
    const { stage, fadeInCharacter } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[sceneSet I 67200 1]',
      '＠マシュ',
      'まだ表示されません。',
      '[k]',
      '[charaDepth I 5]',
      '[charaScale I 1.2]',
      '[charaFadein I 0.2 0,-200]',
      '＠マシュ',
      '背景パネルが表示されました！',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0300030711'))

    // Step 1: registered hidden with zero eager fetches
    const s1 = await runtime.nextStep()
    expect(s1.gaps).toHaveLength(0)
    expect(s1.characters.I?.isImage).toBe(true)
    expect(s1.characters.I?.isScene).toBe(true)
    expect(s1.characters.I?.visible).toBe(false)
    expect(loadTexSpy).not.toHaveBeenCalled()

    // Step 2: [charaFadein] loads directly from Back/back67200.png
    const s2 = await runtime.nextStep()
    expect(s2.gaps).toHaveLength(0)
    expect(s2.characters.I?.visible).toBe(true)
    expect(loadTexSpy).toHaveBeenCalledTimes(1)
    expect(loadTexSpy.mock.calls[0][0]).toContain('/Back/back67200.png')
    expect(fadeInCharacter).toHaveBeenCalledWith(
      expect.objectContaining({
        slot: 'I',
        charaGraphId: '67200',
        isImage: true,
        depth: 5,
        scale: 1.2,
      }),
    )

    // Rollback to step 1 hides slot I cleanly
    const rb = await runtime.prevStep()
    expect(rb.step).toBe(1)
    expect(rb.characters.I?.visible).toBe(false)

    runtime.dispose()
    audio.dispose()
  })

  it('records a non-fatal gap when required arguments are missing', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const script = ['[sceneSet I]', '[sceneSet]', '＠マシュ', 'テスト。', '[k]'].join(
      '\n',
    )
    runtime.loadParsedScript(parseScript(script, 'JP', '0300030711'))
    const st = await runtime.nextStep()
    expect(st.gaps.filter((g) => g.command === 'sceneSet')).toHaveLength(2)

    runtime.dispose()
    audio.dispose()
  })

  it('lays out isScene sprites with coverScale and scaled SCENE_SET_CENTER_Y offset', () => {
    const texStandard = new Texture({
      source: Texture.WHITE.source,
      frame: new Rectangle(0, 0, 1024, 626),
    })
    const texWide = new Texture({
      source: Texture.WHITE.source,
      frame: new Rectangle(0, 0, 1344, 626),
    })

    const layer = new CharacterLayer(STAGE_WIDTH_STANDARD, () => null)
    layer.fadeInCharacter({
      slot: 'B',
      charaGraphId: '157900',
      texture: texStandard,
      x: 0,
      y: -200,
      depth: 2,
      scale: 1,
      durationSec: 0,
      instant: true,
      isImage: true,
      isScene: true,
    })
    const spriteB = layer.container.children[0]
    expect(spriteB.x).toBe(512)
    expect(spriteB.y).toBe(288)
    expect(spriteB.scale.x).toBeCloseTo(1, 5)

    // Resize to 1344x576 widescreen: 1024x626 covers widescreen, 1344x626 stays 1.0x base
    layer.resize(STAGE_WIDTH_FULLSCREEN)
    layer.setCharacterScale('B', 1.2)
    layer.moveCharacter({
      slot: 'B',
      toX: 0,
      toY: -250,
      durationSec: 0,
      instant: true,
    })
    expect(spriteB.x).toBe(672)
    expect(spriteB.y).toBeCloseTo(298, 5)
    expect(spriteB.scale.x).toBeCloseTo((1344 / 1024) * 1.2, 5)

    layer.fadeInCharacter({
      slot: 'C',
      charaGraphId: '110100',
      texture: texWide,
      x: 0,
      y: -450,
      depth: 2,
      scale: 1.6,
      durationSec: 0,
      instant: true,
      isImage: true,
      isScene: true,
    })
    const spriteC = layer.container.children[1]
    expect(spriteC.x).toBe(672)
    expect(spriteC.y).toBeCloseTo(418, 5)
    expect(spriteC.scale.x).toBeCloseTo(1.6, 5)
    expect(spriteC.scale.y).toBeCloseTo(1.6, 5)

    // Solid black/white sceneSet curtains (`10000`/`10001`) expand vertically to
    // square coverage so `[charaPut P 1]` / `[charaPut K 0,0]` (`y = 0`) covers
    // the full 576px stage without a 77px bottom gap.
    layer.fadeInCharacter({
      slot: 'P',
      charaGraphId: '10000',
      texture: texStandard,
      x: 0,
      y: 0,
      depth: 1,
      scale: 1,
      durationSec: 0,
      instant: true,
      isImage: true,
      isScene: true,
    })
    const spriteP = layer.container.children[2]
    expect(spriteP.scale.x).toBeCloseTo(1344 / 1024, 5)
    expect(spriteP.scale.y).toBeCloseTo(1344 / 626, 5)
    expect(spriteP.y + (626 * spriteP.scale.y) / 2).toBeGreaterThanOrEqual(576)

    layer.clear()
    texStandard.destroy(false)
    texWide.destroy(false)
  })
})
