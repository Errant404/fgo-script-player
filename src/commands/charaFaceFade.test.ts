import { Texture } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import { AudioEngine } from '../core/audio.ts'
import { STAGE_HEIGHT, STAGE_WIDTH_STANDARD } from '../core/constants.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import { CharacterLayer } from '../renderer/layers/Character.ts'
import './charaFace.ts'
import './charaFaceFade.ts'
import { parseCharaFaceFadeArgs } from './charaFaceFade.ts'
import './charaSet.ts'
import './k.ts'

function createRuntimeWithCharacterLayer() {
  const loader = new AssetLoader()
  const audio = new AudioEngine(loader, 'JP')
  const chars = new CharacterLayer(STAGE_WIDTH_STANDARD, () => null)
  const fadeFaceSpy = vi.spyOn(chars, 'fadeCharacterFace')
  const stage: StageController = {
    logicalWidth: STAGE_WIDTH_STANDARD,
    logicalHeight: STAGE_HEIGHT,
    setFullScreen: () => {},
    setBackground: () => ({ promise: Promise.resolve(), settleNow: () => {} }),
    getBackgroundState: () => ({
      bgId: null,
      fullWidth: false,
      transitioning: false,
      progress: 1,
    }),
    startFade: () => ({ promise: Promise.resolve(), settleNow: () => {} }),
    waitFade: async () => {},
    getFadeState: () => ({
      active: false,
      color: 0,
      alpha: 0,
      progress: 1,
      withFrameFade: false,
    }),
    setCharacterFace: (slot, face) => chars.setCharacterFace(slot, face),
    fadeCharacterFace: (slot, face, dur, instant) =>
      chars.fadeCharacterFace(slot, face, dur, instant),
    clearSceneAndOverlays: () => chars.clear(),
  }
  const runtime = new ScriptRuntime(audio, loader, stage)
  return { runtime, audio, chars, fadeFaceSpy }
}

describe('[charaFaceFade] command', () => {
  it('registers charaFaceFade in commandRegistry', () => {
    expect(commandRegistry.has('charaFaceFade')).toBe(true)
  })

  it('parses valid 3-arg forms and rejects malformed arguments', () => {
    expect(parseCharaFaceFadeArgs(['E', '5', '0.5'])).toEqual({
      slot: 'E',
      face: 5,
      durationSec: 0.5,
    })
    expect(parseCharaFaceFadeArgs(['B', '18', '0'])).toEqual({
      slot: 'B',
      face: 18,
      durationSec: 0,
    })
    expect(parseCharaFaceFadeArgs(['E', '5'])).toBeNull()
    expect(parseCharaFaceFadeArgs(['E', '-1', '0.5'])).toBeNull()
    expect(parseCharaFaceFadeArgs(['E', '5', '-0.2'])).toBeNull()
    expect(parseCharaFaceFadeArgs(['E', 'abc', '0.5'])).toBeNull()
  })

  it('updates slot face state, crossfades smoothly on CharacterLayer, and restores on rollback', async () => {
    const raw = [
      '[charaSet A 8001000 1 マシュ]',
      '[charaFace A 0]',
      '＠マシュ',
      '通常表情',
      '[k]',
      '[charaFaceFade A 5 0.4]',
      '＠マシュ',
      '表情フェード',
      '[k]',
    ].join('\n')

    const { runtime, audio, chars, fadeFaceSpy } =
      createRuntimeWithCharacterLayer()
    runtime.loadParsedScript(parseScript(raw, 'JP', '0300030310'))

    const s1 = await runtime.nextStep()
    expect(s1.characters.A.face).toBe(0)

    // Materialize sprite on CharacterLayer to exercise live crossfade tween
    chars.fadeInCharacter({
      slot: 'A',
      charaGraphId: '8001000',
      texture: Texture.WHITE,
      face: 0,
      x: 0,
      y: 0,
      depth: 0,
      scale: 1,
      durationSec: 0,
      instant: true,
    })

    const s2 = await runtime.nextStep()
    expect(s2.characters.A.face).toBe(5)
    expect(fadeFaceSpy).toHaveBeenCalledWith('A', 5, 0.4, false)
    expect(s2.gaps).toEqual([])

    // Advance tween halfway and to completion
    chars.update(0.2)
    chars.update(0.25)
    const sprites = chars.getCharacterSprites()
    expect(sprites.A?.face).toBe(5)
    expect(sprites.A?.alpha).toBe(1)

    const rb = await runtime.prevStep()
    expect(rb.step).toBe(1)
    expect(rb.characters.A.face).toBe(0)

    chars.destroy()
    runtime.dispose()
    audio.dispose()
  })

  it('records non-fatal gaps for unknown slots and malformed args', async () => {
    const raw = [
      '[charaFaceFade Z 2 0.3]',
      '[charaFaceFade A bad 0.3]',
      '＠マシュ',
      '継続',
      '[k]',
    ].join('\n')
    const { runtime, audio, chars } = createRuntimeWithCharacterLayer()
    runtime.loadParsedScript(parseScript(raw, 'JP', '0300030310'))

    const s1 = await runtime.nextStep()
    expect(s1.gaps).toHaveLength(2)
    expect(s1.gaps.every((g) => g.command === 'charaFaceFade')).toBe(true)

    chars.destroy()
    runtime.dispose()
    audio.dispose()
  })
})
