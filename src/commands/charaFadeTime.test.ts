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
import { parseCharaFadeTimeArgs } from './charaFadeTime.ts'

function createMockLoader(): AssetLoader {
  const loader = new AssetLoader()
  loader.loadTexture = async () => Texture.WHITE
  loader.loadSvtScript = async () => null
  return loader
}

function getCharacterLayer(stage: PixiStage): CharacterLayer {
  return (stage as unknown as { characters: CharacterLayer }).characters
}

describe('[charaFadeTime]', () => {
  it('registers charaFadeTime and parses valid/invalid arguments', () => {
    expect(commandRegistry.has('charaFadeTime')).toBe(true)

    expect(parseCharaFadeTimeArgs(['E', '0.4', '0.6'])).toEqual({
      slot: 'E',
      durationSec: 0.4,
      targetAlpha: 0.6,
    })
    expect(parseCharaFadeTimeArgs(['C', '0', '0.5'])).toEqual({
      slot: 'C',
      durationSec: 0,
      targetAlpha: 0.5,
    })
    expect(parseCharaFadeTimeArgs(['E', '0.4', '0'])).toEqual({
      slot: 'E',
      durationSec: 0.4,
      targetAlpha: 0,
    })
    // Clamp outlier alphas > 1 (`JP/9414720610:L2280`, `JP/9414470630:L478`)
    expect(parseCharaFadeTimeArgs(['Z', '0.3', '1.2'])).toEqual({
      slot: 'Z',
      durationSec: 0.3,
      targetAlpha: 1,
    })
    expect(parseCharaFadeTimeArgs(['L', '0', '10'])).toEqual({
      slot: 'L',
      durationSec: 0,
      targetAlpha: 1,
    })

    expect(parseCharaFadeTimeArgs([])).toBeNull()
    expect(parseCharaFadeTimeArgs(['A', '0.5'])).toBeNull()
    expect(parseCharaFadeTimeArgs(['A', '-0.1', '0.5'])).toBeNull()
    expect(parseCharaFadeTimeArgs(['A', '0.5', '-0.2'])).toBeNull()
    expect(parseCharaFadeTimeArgs(['A', 'fast', '0.5'])).toBeNull()
    expect(parseCharaFadeTimeArgs(['A', '0.5', 'half'])).toBeNull()
  })

  it('fades in a [charaPut] slot to translucent alpha, ramps to 0, and rolls back cleanly', async () => {
    const raw = [
      '[charaSet E 1098123400 1 霊体]',
      '[charaPut E 0,0]',
      '[charaFadeTime E 0.4 0.6]',
      '＠霊体',
      '半透明で現れた。',
      '[k]',
      '[charaFadeTime E 0.4 0]',
      '＠霊体',
      '消えた。',
      '[k]',
    ].join('\n')

    const loader = createMockLoader()
    const stage = new PixiStage()
    const charLayer = getCharacterLayer(stage)
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)
    runtime.loadParsedScript(parseScript(raw, 'JP', '0100070240'))

    await runtime.nextStep()
    const state1 = runtime.getState()
    expect(state1.characters.E.visible).toBe(true)
    expect(state1.characters.E.alpha).toBeCloseTo(0.6, 5)

    // Mid-tween check: alpha progresses linearly from 0 -> 0.6
    charLayer.update(0.2)
    const midSprite = stage.getCharacterSprites().E
    expect(midSprite.visible).toBe(true)
    expect(midSprite.alpha).toBeCloseTo(0.3, 3)
    expect(midSprite.transitioning).toBe(true)

    charLayer.update(0.25)
    const endSprite = stage.getCharacterSprites().E
    expect(endSprite.visible).toBe(true)
    expect(endSprite.alpha).toBeCloseTo(0.6, 5)
    expect(endSprite.transitioning).toBe(false)

    // Step 2: fade from 0.6 -> 0
    await runtime.nextStep()
    const state2 = runtime.getState()
    expect(state2.characters.E.visible).toBe(false)
    expect(state2.characters.E.alpha).toBe(0)

    charLayer.update(0.2)
    const midOut = stage.getCharacterSprites().E
    expect(midOut.visible).toBe(true)
    expect(midOut.alpha).toBeCloseTo(0.3, 3)

    charLayer.update(0.25)
    const endOut = stage.getCharacterSprites().E
    expect(endOut.visible).toBe(false)
    expect(endOut.alpha).toBe(0)

    // Rollback to step 1 restores state immediately and finishes alpha tween cleanly
    const rbState = await runtime.prevStep()
    expect(rbState.characters.E.visible).toBe(true)
    expect(rbState.characters.E.alpha).toBeCloseTo(0.6, 5)
    charLayer.update(0.45)
    const rbSprite = stage.getCharacterSprites().E
    expect(rbSprite.visible).toBe(true)
    expect(rbSprite.alpha).toBeCloseTo(0.6, 5)
    expect(rbSprite.transitioning).toBe(false)
  })

  it('ramps an already-visible sprite down to translucent alpha and syncs with [wait charaFade]', async () => {
    const raw = [
      '[charaSet H 1098123400 1 エレシュキガル]',
      '[charaFadein H 0 1]',
      '[charaFadeTime H 0.5 0.4]',
      '[wait charaFade H]',
      '＠エレシュキガル',
      '少し薄くなった。',
      '[k]',
    ].join('\n')

    const loader = createMockLoader()
    const stage = new PixiStage()
    const charLayer = getCharacterLayer(stage)
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)
    runtime.loadParsedScript(parseScript(raw, 'JP', '0100071910'))

    const stepPromise = runtime.nextStep()
    await new Promise((r) => setTimeout(r, 20))
    charLayer.update(0.25)
    expect(stage.getCharacterSprites().H.alpha).toBeCloseTo(0.7, 3)

    charLayer.update(0.3)
    await stepPromise

    const finalSprite = stage.getCharacterSprites().H
    expect(finalSprite.visible).toBe(true)
    expect(finalSprite.alpha).toBeCloseTo(0.4, 5)
    expect(finalSprite.transitioning).toBe(false)
    expect(runtime.getState().gaps).toHaveLength(0)
  })

  it('records non-fatal gaps on invalid arguments or unknown slots', async () => {
    const raw = [
      '[charaFadeTime A 0.5]',
      '[charaFadeTime Z 0.4 0.5]',
      '＠テスト',
      '完了。',
      '[k]',
    ].join('\n')

    const loader = createMockLoader()
    const stage = new PixiStage()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)
    runtime.loadParsedScript(parseScript(raw, 'JP', 'test-gap'))

    await runtime.nextStep()
    const gaps = runtime.getState().gaps.filter((g) => g.command === 'charaFadeTime')
    expect(gaps).toHaveLength(2)
  })
})
