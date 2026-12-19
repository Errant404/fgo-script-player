import { Texture } from 'pixi.js'
import { describe, expect, it } from 'vitest'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { CharacterLayer } from '../renderer/layers/Character.ts'
import { PixiStage } from '../renderer/PixiStage.ts'
import './index.ts'
import { parseCharaMoveScaleArgs } from './charaMoveScale.ts'

function createMockLoader(): AssetLoader {
  const loader = new AssetLoader()
  loader.loadTexture = async () => Texture.WHITE
  loader.loadSvtScript = async () => null
  return loader
}

function getCharacterLayer(stage: PixiStage): CharacterLayer {
  return (stage as unknown as { characters: CharacterLayer }).characters
}

describe('[charaMoveScale]', () => {
  it('registers charaMoveScale and parses valid/invalid arguments', () => {
    expect(commandRegistry.has('charaMoveScale')).toBe(true)

    expect(parseCharaMoveScaleArgs(['D', '1.2', '0.4'])).toEqual({
      slot: 'D',
      targetScale: 1.2,
      durationSec: 0.4,
    })
    expect(parseCharaMoveScaleArgs(['G', '1.0', '0'])).toEqual({
      slot: 'G',
      targetScale: 1,
      durationSec: 0,
    })
    expect(parseCharaMoveScaleArgs(['B', '10', '100'])).toEqual({
      slot: 'B',
      targetScale: 10,
      durationSec: 100,
    })

    expect(parseCharaMoveScaleArgs([])).toBeNull()
    expect(parseCharaMoveScaleArgs(['A', '1.2'])).toBeNull()
    expect(parseCharaMoveScaleArgs(['A', '-1', '0.4'])).toBeNull()
    expect(parseCharaMoveScaleArgs(['A', '1.2', '-0.1'])).toBeNull()
    expect(parseCharaMoveScaleArgs(['A', 'big', '0.4'])).toBeNull()
  })

  it('smoothly tweens sprite scale over durationSec, composes with [charaMove], and rolls back cleanly', async () => {
    const raw = [
      '[charaSet A 1098123400 1 アストルフォ]',
      '[charaFadein A 0 1]',
      '＠アストルフォ',
      '通常サイズ。',
      '[k]',
      '[charaMove A 100,0 0.4]',
      '[charaMoveScale A 1.4 0.4]',
      '＠アストルフォ',
      '近づきながら拡大！',
      '[k]',
    ].join('\n')

    const loader = createMockLoader()
    const stage = new PixiStage()
    const charLayer = getCharacterLayer(stage)
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)
    runtime.loadParsedScript(parseScript(raw, 'JP', '0200021120'))

    await runtime.nextStep()
    expect(stage.getCharacterSprites().A.scale).toBeCloseTo(1, 5)

    await runtime.nextStep()
    expect(runtime.getState().characters.A.scale).toBeCloseTo(1.4, 5)

    // Mid-tween check: both position and scale advance concurrently
    charLayer.update(0.2)
    const mid = stage.getCharacterSprites().A
    expect(mid.scale).toBeCloseTo(1.2, 3)
    expect(mid.x).toBeCloseTo(50, 2)
    expect(mid.transitioning).toBe(true)

    charLayer.update(0.25)
    const end = stage.getCharacterSprites().A
    expect(end.scale).toBeCloseTo(1.4, 5)
    expect(end.x).toBeCloseTo(100, 2)
    expect(end.transitioning).toBe(false)

    // Rollback to step 1 restores scale 1.0 cleanly
    await runtime.prevStep()
    const rb = stage.getCharacterSprites().A
    expect(rb.scale).toBeCloseTo(1, 5)
    expect(rb.x).toBeCloseTo(0, 2)
  })

  it('syncs with [wait charaMoveScale] and records non-fatal gaps on invalid/unknown calls', async () => {
    const raw = [
      '[charaSet B 1098123400 1 ネロ]',
      '[charaFadein B 0 1]',
      '[charaMoveScale B 1.6 0.5]',
      '[wait charaMoveScale]',
      '[charaMoveScale B 1.2]',
      '[charaMoveScale Z 1.2 0.4]',
      '＠ネロ',
      '完了！',
      '[k]',
    ].join('\n')

    const loader = createMockLoader()
    const stage = new PixiStage()
    const charLayer = getCharacterLayer(stage)
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)
    runtime.loadParsedScript(parseScript(raw, 'JP', 'test-wait-scale'))

    const stepPromise = runtime.nextStep()
    await new Promise((r) => setTimeout(r, 20))
    charLayer.update(0.25)
    expect(stage.getCharacterSprites().B.scale).toBeCloseTo(1.3, 3)

    charLayer.update(0.3)
    await stepPromise

    expect(stage.getCharacterSprites().B.scale).toBeCloseTo(1.6, 5)
    const gaps = runtime.getState().gaps.filter((g) => g.command === 'charaMoveScale')
    expect(gaps).toHaveLength(1)
  })
})
