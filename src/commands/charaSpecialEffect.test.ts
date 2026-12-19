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
import {
  classifyCharaSpecialEffectMode,
  parseCharaSpecialEffectArgs,
} from './charaSpecialEffect.ts'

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
    setCharacterFace: (slot, face) => charLayer.setCharacterFace(slot, face),
    playCharacterSpecialEffect: (opts) =>
      charLayer.playCharacterSpecialEffect(opts),
    getCharacterSprites: () => charLayer.getCharacterSprites(),
    getCharacterAlpha: (slot) => charLayer.getCharacterAlpha(slot),
    setCharacterShadow: (slot, shadow) => charLayer.setCharacterShadow(slot, shadow),
    clearSceneAndOverlays: () => charLayer.clear(),
  }
  return { stage, charLayer }
}

describe('[charaSpecialEffect] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('charaSpecialEffect')).toBe(true)
  })

  it('classifies all 11 JP corpus subtypes and parses 2..7-arg forms cleanly', () => {
    expect(classifyCharaSpecialEffectMode('appearance')).toBe('appear')
    expect(classifyCharaSpecialEffectMode('appearanceReverse')).toBe('appear')
    expect(classifyCharaSpecialEffectMode('wipeTimeRe')).toBe('appear')
    expect(classifyCharaSpecialEffectMode('flash')).toBe('flash')
    expect(classifyCharaSpecialEffectMode('enemyErasure')).toBe('erase')
    expect(classifyCharaSpecialEffectMode('darkEnemyErasure')).toBe('erase')
    expect(classifyCharaSpecialEffectMode('flashErasure')).toBe('erase')
    expect(classifyCharaSpecialEffectMode('erasure')).toBe('erase')
    expect(classifyCharaSpecialEffectMode('erasureReverse')).toBe('erase')
    expect(classifyCharaSpecialEffectMode('wipeTime')).toBe('erase')
    expect(classifyCharaSpecialEffectMode('wipe')).toBe('erase')

    expect(parseCharaSpecialEffectArgs(['F', 'darkEnemyErasure', '0', '3'])).toEqual({
      slot: 'F',
      effectType: 'darkEnemyErasure',
      mode: 'erase',
      durationSec: 3,
    })
    expect(parseCharaSpecialEffectArgs(['H', 'flash'])).toEqual({
      slot: 'H',
      effectType: 'flash',
      mode: 'flash',
      durationSec: 1,
    })
    expect(parseCharaSpecialEffectArgs(['D', 'flashErasure', '0', '0', '1'])).toEqual({
      slot: 'D',
      effectType: 'flashErasure',
      mode: 'erase',
      durationSec: 1,
    })
    expect(
      parseCharaSpecialEffectArgs(['C', 'wipeTime', '0', '1.5', '0', '0.2']),
    ).toEqual({
      slot: 'C',
      effectType: 'wipeTime',
      mode: 'erase',
      durationSec: 1.5,
    })
    expect(parseCharaSpecialEffectArgs(['A'])).toBeNull()
  })

  it('hides erased characters on completion, syncs [wait charaSpecialEffect], and restores on prevStep rollback', async () => {
    const loader = new AssetLoader()
    vi.spyOn(loader, 'loadTexture').mockResolvedValue(Texture.WHITE)
    vi.spyOn(loader, 'loadSvtScript').mockResolvedValue(null)
    const audio = new AudioEngine(loader, 'JP')
    const { stage, charLayer } = createRealCharacterStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[charaSet F 6002001 1 呪腕のハサン]',
      '[charaFadein F 0 0]',
      '＠呪腕のハサン',
      'オノレ！',
      '[k]',
      '[charaSpecialEffect F darkEnemyErasure 0 2]',
      '[wait charaSpecialEffect F]',
      '＠マシュ',
      '消えました！',
      '[k]',
      '＠マシュ',
      '進みましょう！',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0100000621'))
    const st1 = await runtime.nextStep()
    expect(st1.characters.F.visible).toBe(true)
    expect(charLayer.getCharacterSprites().F.visible).toBe(true)

    // Step 2 triggers darkEnemyErasure and awaits [wait charaSpecialEffect F]
    let step2Done = false
    const step2Promise = runtime.nextStep().then((s) => {
      step2Done = true
      return s
    })
    await new Promise((r) => setTimeout(r, 10))

    // Mid-effect (t = 1.0s / 2.0s): still dissolving and blocking [wait charaSpecialEffect F]
    charLayer.update(1.0)
    expect(step2Done).toBe(false)
    expect(charLayer.getCharacterSprites().F.visible).toBe(true)
    expect(charLayer.getCharacterSprites().F.alpha).toBeCloseTo(0.5)
    expect(charLayer.getCharacterSprites().F.specialEffect).toBe('darkEnemyErasure')

    // Complete dissolve (t = 2.0s): hidden cleanly & wait resolves
    charLayer.update(1.0)
    const st2 = await step2Promise
    expect(step2Done).toBe(true)
    expect(st2.characters.F.visible).toBe(false)
    expect(st2.characters.F.alpha).toBe(0)
    expect(charLayer.getCharacterSprites().F.visible).toBe(false)
    expect(charLayer.getCharacterSprites().F.alpha).toBe(0)

    // Rollback restores F to visible
    const rb = await runtime.prevStep()
    expect(rb.characters.F.visible).toBe(true)
    expect(charLayer.getCharacterSprites().F.visible).toBe(true)
    expect(charLayer.getCharacterSprites().F.alpha).toBe(1)

    // Instant seek past step 2 (to step 3) hides F immediately without lingering
    const sought = await runtime.seekToStep(3)
    expect(sought.characters.F.visible).toBe(false)
    expect(charLayer.getCharacterSprites().F.visible).toBe(false)
    expect(charLayer.getCharacterSprites().F.alpha).toBe(0)

    runtime.dispose()
    audio.dispose()
  })

  it('mounts unmounted character for appear effects and records non-fatal gaps on invalid/unknown slots', async () => {
    const loader = new AssetLoader()
    vi.spyOn(loader, 'loadTexture').mockResolvedValue(Texture.WHITE)
    vi.spyOn(loader, 'loadSvtScript').mockResolvedValue(null)
    const audio = new AudioEngine(loader, 'JP')
    const { stage, charLayer } = createRealCharacterStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[charaSet D 2003001 0 ロビンフッド]',
      '[charaSpecialEffect D appearance 0 0.5]',
      '[charaSpecialEffect Z enemyErasure 1 1]',
      '[charaSpecialEffect]',
      '＠ロビンフッド',
      'よっ。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0100050910'))
    const st = await runtime.nextStep()
    expect(st.characters.D.visible).toBe(true)
    expect(charLayer.getCharacterSprites().D.visible).toBe(true)
    charLayer.update(0.5)
    expect(charLayer.getCharacterSprites().D.alpha).toBe(1)
    expect(st.gaps.filter((g) => g.command === 'charaSpecialEffect')).toHaveLength(3)
    expect(
      st.gaps.some(
        (g) => g.command === 'charaSpecialEffect' && g.line === 2 && g.level === 'degraded',
      ),
    ).toBe(true)

    runtime.dispose()
    audio.dispose()
  })

  it('forwards isImage, isScene, filter, and overlay when auto-mounting for appear effects', async () => {
    const loader = new AssetLoader()
    vi.spyOn(loader, 'loadTexture').mockResolvedValue(Texture.WHITE)
    vi.spyOn(loader, 'loadSvtScript').mockResolvedValue(null)
    const audio = new AudioEngine(loader, 'JP')
    const { stage, charLayer } = createRealCharacterStage()
    const fadeInSpy = vi.spyOn(stage, 'fadeInCharacter')
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[imageSet E cut123_card 1]',
      '[charaSpecialEffect E appearance 0 0.2]',
      '＠',
      'カットイン表示。[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0400000010'))
    await runtime.nextStep({ instant: true })
    expect(fadeInSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        slot: 'E',
        isImage: true,
        isScene: false,
        overlay: false,
      }),
    )
    expect(charLayer.getCharacterSprites().E.visible).toBe(true)
    runtime.dispose()
    audio.dispose()
  })

  it('preserves pure black charaShadow silhouette tint during darkEnemyErasure', async () => {
    const loader = new AssetLoader()
    vi.spyOn(loader, 'loadTexture').mockResolvedValue(Texture.WHITE)
    vi.spyOn(loader, 'loadSvtScript').mockResolvedValue(null)
    const audio = new AudioEngine(loader, 'CN')
    const { stage, charLayer } = createRealCharacterStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[charaSet H 2001001 1 弓兵]',
      '[charaShadow H true]',
      '[charaFadein H 0 1]',
      '＠弓兵',
      '……[k]',
      '[charaSpecialEffect H darkEnemyErasure 1 3]',
      '＠',
      '消散中[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'CN', '0100000931'))
    await runtime.nextStep({ instant: true })
    await runtime.nextStep()
    charLayer.update(1.5)

    const spriteH = charLayer.container.children[0]
    expect(spriteH?.tint).toBe(0x000000)
    expect(charLayer.getCharacterSprites().H.alpha).toBeCloseTo(0.5, 2)

    runtime.dispose()
    audio.dispose()
  })
})
