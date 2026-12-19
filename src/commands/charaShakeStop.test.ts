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
import { parseCharaShakeStopArgs } from './charaShakeStop.ts'

function createRealCharacterStage() {
  const charLayer = new CharacterLayer(1024, () => null)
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
    fadeInCharacter: (opts) => charLayer.fadeInCharacter(opts),
    fadeOutCharacter: (opts) => charLayer.fadeOutCharacter(opts),
    shakeCharacter: (opts) => charLayer.shakeCharacter(opts),
    stopCharacterShake: (slot) => charLayer.stopCharacterShake(slot),
    getCharacterSprites: () => charLayer.getCharacterSprites(),
    getCharacterAlpha: (slot) => charLayer.getCharacterAlpha(slot),
    clearSceneAndOverlays: () => charLayer.clear(),
  }
  return { stage, charLayer }
}

describe('[charaShakeStop]', () => {
  it('auto-registers in the command registry', () => {
    expect(commandRegistry.has('charaShakeStop')).toBe(true)
  })

  it('parses 1-arg slot and rejects 0-arg', () => {
    expect(parseCharaShakeStopArgs(['H'])).toEqual({ slot: 'H' })
    expect(parseCharaShakeStopArgs(['  A  '])).toEqual({ slot: 'A' })
    expect(parseCharaShakeStopArgs([])).toBeNull()
    expect(parseCharaShakeStopArgs(['   '])).toBeNull()
  })

  it('stops only the targeted slot shake, restores rest position, settles wait, and preserves other slots', async () => {
    const loader = new AssetLoader()
    vi.spyOn(loader, 'loadTexture').mockResolvedValue(Texture.WHITE)
    vi.spyOn(loader, 'loadSvtScript').mockResolvedValue(null)
    const audio = new AudioEngine(loader, 'JP')
    const { stage, charLayer } = createRealCharacterStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const raw = [
      '[charaSet A 100100 1 アルトリア]',
      '[charaSet B 200100 1 エミヤ]',
      '[charaFadein A 0 0]',
      '[charaFadein B 0 2]',
      '[charaShake A 0.05 10 6 0]',
      '[charaShake B 0.05 8 4 0]',
      '＠アルトリア',
      '揺れています！[k]',
      '[charaShakeStop A]',
      '＠アルトリア',
      '止まりました！[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(raw, 'JP', '0100052231'))
    await runtime.nextStep()

    // Both A and B are actively shaking on step 1
    charLayer.update(0.06)
    expect(charLayer.getCharacterSprites().A.shakeActive).toBe(true)
    expect(charLayer.getCharacterSprites().B.shakeActive).toBe(true)

    // Step 2 stops ONLY A; B keeps shaking
    await runtime.nextStep()
    expect(charLayer.getCharacterSprites().A.shakeActive).toBe(false)
    expect(charLayer.getCharacterSprites().A.shakeOffsetX).toBe(0)
    expect(charLayer.getCharacterSprites().A.shakeOffsetY).toBe(0)
    expect(charLayer.getCharacterSprites().B.shakeActive).toBe(true)

    // Rollback to step 1 cleanly restores state with zero gaps
    await runtime.prevStep()
    expect(runtime.getState().step).toBe(1)
    expect(runtime.getState().gaps).toHaveLength(0)

    audio.stopAll()
    charLayer.destroy()
  })

  it('records a non-fatal gap on 0-arg and is idempotent on non-shaking/unmounted slots', async () => {
    const stopSpy = vi.fn<(slot?: string) => void>()
    const { stage, charLayer } = createRealCharacterStage()
    stage.stopCharacterShake = stopSpy
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')

    const raw = [
      '[charaShakeStop Z]',
      '[charaShakeStop]',
      '＠マシュ',
      'テスト。[k]',
    ].join('\n')

    const runtime = new ScriptRuntime(audio, loader, stage)
    runtime.loadParsedScript(parseScript(raw, 'JP', 'test'))
    await runtime.nextStep()

    expect(stopSpy).toHaveBeenCalledTimes(1)
    expect(stopSpy).toHaveBeenCalledWith('Z')

    const gaps = runtime.getState().gaps.filter((g) => g.command === 'charaShakeStop')
    expect(gaps).toHaveLength(1)
    expect(gaps[0].raw).toBe('[charaShakeStop]')

    audio.stopAll()
    charLayer.destroy()
  })
})
