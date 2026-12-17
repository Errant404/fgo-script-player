import { Texture } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import { CharacterLayer } from '../renderer/layers/Character.ts'
import { parseCharaSpecialEffectStopArgs } from './charaSpecialEffectStop.ts'

function createStubStage(
  stopSpy: (slot: string, effectType?: string) => void,
): StageController {
  return {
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
    stopCharacterSpecialEffect: stopSpy,
    clearSceneAndOverlays: vi.fn(),
  }
}

describe('[charaSpecialEffectStop]', () => {
  it('auto-registers in the command registry', () => {
    expect(commandRegistry.has('charaSpecialEffectStop')).toBe(true)
  })

  it('parses 1-arg, 2-arg, wildcard 0, 4-arg trailing tokens, and rejects 0-arg', () => {
    expect(parseCharaSpecialEffectStopArgs(['C'])).toEqual({ slot: 'C' })
    expect(parseCharaSpecialEffectStopArgs(['G', 'flash'])).toEqual({
      slot: 'G',
      effectType: 'flash',
    })
    expect(parseCharaSpecialEffectStopArgs(['E', '0'])).toEqual({ slot: 'E' })
    expect(parseCharaSpecialEffectStopArgs(['P', 'enemyErasure', '1', '1.5'])).toEqual({
      slot: 'P',
      effectType: 'enemyErasure',
    })
    expect(parseCharaSpecialEffectStopArgs([])).toBeNull()
    expect(parseCharaSpecialEffectStopArgs(['   '])).toBeNull()
  })

  it('stops active flash, darkEnemyErasure, and wipeTimeRe tweens cleanly and settles waits', async () => {
    const layer = new CharacterLayer(1024, () => null)
    const mountSlot = (slot: string) => {
      layer.fadeInCharacter({
        slot,
        charaGraphId: '100100',
        texture: Texture.WHITE,
        x: 0,
        y: 0,
        depth: 0,
        scale: 1,
        durationSec: 0,
        instant: true,
      })
    }

    mountSlot('G')
    mountSlot('C')
    mountSlot('A')

    // 1) Flash on G: stopped mid-tween preserves visibility and settles wait handle
    const flashHandle = layer.playCharacterSpecialEffect({
      slot: 'G',
      effectType: 'flash',
      mode: 'flash',
      durationSec: 2,
    })
    let flashResolved = false
    void flashHandle.promise.then(() => {
      flashResolved = true
    })
    layer.update(0.5)
    expect(layer.getCharacterSprites().G.specialEffect).toBe('flash')

    // Non-matching effectType must NOT stop G's flash
    layer.stopCharacterSpecialEffect('G', 'darkEnemyErasure')
    expect(layer.getCharacterSprites().G.specialEffect).toBe('flash')

    // Matching effectType stops G's flash cleanly
    layer.stopCharacterSpecialEffect('G', 'flash')
    await Promise.resolve()
    expect(layer.getCharacterSprites().G.specialEffect).toBeNull()
    expect(layer.getCharacterSprites().G.visible).toBe(true)
    expect(flashResolved).toBe(true)

    // 2) darkEnemyErasure on C: stopped mid-tween via wildcard '0' hides slot and settles wait
    const eraseHandle = layer.playCharacterSpecialEffect({
      slot: 'C',
      effectType: 'darkEnemyErasure',
      mode: 'erase',
      durationSec: 3,
    })
    let eraseResolved = false
    void eraseHandle.promise.then(() => {
      eraseResolved = true
    })
    layer.update(1.0)
    expect(layer.getCharacterSprites().C.specialEffect).toBe('darkEnemyErasure')
    layer.stopCharacterSpecialEffect('C', '0')
    await Promise.resolve()
    expect(layer.getCharacterSprites().C.specialEffect).toBeNull()
    expect(layer.getCharacterSprites().C.visible).toBe(false)
    expect(layer.getCharacterSprites().C.alpha).toBe(0)
    expect(eraseResolved).toBe(true)

    // 3) wipeTimeRe (appear) on A: stopped mid-tween via 1-arg omits type, settles to visible alpha=1
    const appearHandle = layer.playCharacterSpecialEffect({
      slot: 'A',
      effectType: 'wipeTimeRe',
      mode: 'appear',
      durationSec: 3,
    })
    let appearResolved = false
    void appearHandle.promise.then(() => {
      appearResolved = true
    })
    layer.update(0.4)
    expect(layer.getCharacterSprites().A.specialEffect).toBe('wipeTimeRe')
    layer.stopCharacterSpecialEffect('A')
    await Promise.resolve()
    expect(layer.getCharacterSprites().A.specialEffect).toBeNull()
    expect(layer.getCharacterSprites().A.visible).toBe(true)
    expect(layer.getCharacterSprites().A.alpha).toBe(1)
    expect(appearResolved).toBe(true)

    // Idempotent on inactive/unknown slot
    expect(() => layer.stopCharacterSpecialEffect('Z', 'flash')).not.toThrow()
    layer.destroy()
  })

  it('delegates to stage.stopCharacterSpecialEffect, records gap on 0-arg, and rolls back cleanly', async () => {
    const stopSpy = vi.fn<(slot: string, effectType?: string) => void>()
    const stage = createStubStage(stopSpy)
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')

    const raw = [
      '[charaSet G 1098123000 1 ジャンヌ]',
      '＠ジャンヌ',
      'ステップ1。[k]',
      '[charaSpecialEffectStop G flash]',
      '[charaSpecialEffectStop E 0]',
      '[charaSpecialEffectStop P enemyErasure 1 1.5]',
      '[charaSpecialEffectStop]',
      '＠ジャンヌ',
      'ステップ2。[k]',
    ].join('\n')

    const runtime = new ScriptRuntime(audio, loader, stage)
    runtime.loadParsedScript(parseScript(raw, 'JP', 'test'))
    await runtime.nextStep()
    expect(stopSpy).toHaveBeenCalledTimes(0)

    await runtime.nextStep()
    expect(stopSpy).toHaveBeenNthCalledWith(1, 'G', 'flash')
    expect(stopSpy).toHaveBeenNthCalledWith(2, 'E', undefined)
    expect(stopSpy).toHaveBeenNthCalledWith(3, 'P', 'enemyErasure')
    expect(stopSpy).toHaveBeenCalledTimes(3)

    const gaps = runtime.getState().gaps.filter((g) => g.command === 'charaSpecialEffectStop')
    expect(gaps).toHaveLength(1)
    expect(gaps[0].raw).toBe('[charaSpecialEffectStop]')

    // Rollback to step 1 clears gaps deterministically
    await runtime.prevStep()
    expect(runtime.getState().step).toBe(1)
    expect(runtime.getState().gaps).toHaveLength(0)

    audio.stopAll()
  })
})
