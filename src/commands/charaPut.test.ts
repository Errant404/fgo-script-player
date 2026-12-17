import { Texture } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { CharacterSlotState, StageController } from '../core/types.ts'
import { CharacterLayer } from '../renderer/layers/Character.ts'
import { parseCharaPutArgs } from './charaPut.ts'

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
    moveCharacter: (opts) => charLayer.moveCharacter(opts),
    getCharacterSprites: () => charLayer.getCharacterSprites(),
    clearSceneAndOverlays: () => charLayer.clear(),
  }
  return { stage, charLayer }
}

describe('[charaPut] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('charaPut')).toBe(true)
  })

  it('parses POSITION_LIST indices, x,y off-stage coords, and 3-arg corpus typos', () => {
    const baseSlot: CharacterSlotState = {
      slot: 'A',
      charaGraphId: '98001000',
      basePosition: 1,
      baseName: 'マシュ',
      visible: false,
      alpha: 0,
      face: 0,
      depth: 0,
      scale: 1,
    }

    expect(parseCharaPutArgs(['A', '0'], baseSlot)).toEqual({ slot: 'A', x: -256, y: 0 })
    expect(parseCharaPutArgs(['A', '1'], baseSlot)).toEqual({ slot: 'A', x: 0, y: 0 })
    expect(parseCharaPutArgs(['A', '2'], baseSlot)).toEqual({ slot: 'A', x: 256, y: 0 })
    expect(parseCharaPutArgs(['A', '4'], baseSlot)).toEqual({ slot: 'A', x: -512, y: 0 })
    expect(parseCharaPutArgs(['A', '6'], baseSlot)).toEqual({ slot: 'A', x: 512, y: 0 })
    expect(parseCharaPutArgs(['R', '2500,2500'], baseSlot)).toEqual({
      slot: 'R',
      x: 2500,
      y: 2500,
    })
    // 3-arg space-after-comma typo: [charaPut H 1200, 1200]
    expect(parseCharaPutArgs(['H', '1200,', '1200'], baseSlot)).toEqual({
      slot: 'H',
      x: 1200,
      y: 1200,
    })
    // 3-arg space-separated coords typo: [charaPut V 2000 2500]
    expect(parseCharaPutArgs(['V', '2000', '2500'], baseSlot)).toEqual({
      slot: 'V',
      x: 2000,
      y: 2500,
    })
    // 3-arg stray trailing token: [charaPut H 2 0.4]
    expect(parseCharaPutArgs(['H', '2', '0.4'], baseSlot)).toEqual({
      slot: 'H',
      x: 256,
      y: 0,
    })
    expect(parseCharaPutArgs(['A'], baseSlot)).toBeNull()
  })

  it('positions hidden slots without mounting or fetching textures and teleports visible slots cleanly with rollback', async () => {
    const loader = new AssetLoader()
    const loadSpy = vi
      .spyOn(loader, 'loadTexture')
      .mockResolvedValue(Texture.WHITE)
    vi.spyOn(loader, 'loadSvtScript').mockResolvedValue(null)
    const audio = new AudioEngine(loader, 'JP')
    const { stage, charLayer } = createRealCharacterStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[charaSet A 98001000 1 マシュ]',
      '[charaSet R 98115000 1 エフェクト用]',
      '[charaPut R 1200,1200]',
      '[charaFadein A 0 0]',
      '＠マシュ',
      '左にいます。',
      '[k]',
      '[charaPut A 2]',
      '[charaPut R 0,-200]',
      '＠マシュ',
      '右に移動しました。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0100041241'))
    const s1 = await runtime.nextStep()

    // Hidden slot R placed off-stage at (1200, 1200) without becoming visible or triggering texture fetch
    expect(s1.characters.R.visible).toBe(false)
    expect(s1.characters.R.x).toBe(1200)
    expect(s1.characters.R.y).toBe(1200)
    expect(charLayer.getCharacterSprites().R).toBeUndefined()
    expect(loadSpy).toHaveBeenCalledTimes(1)

    // Visible slot A starts at left (-256, 0)
    expect(s1.characters.A.x).toBe(-256)
    expect(charLayer.getCharacterSprites().A.x).toBe(-256)

    // Step 2 teleports visible A to right (+256, 0) and repositions hidden R to (0, -200)
    const s2 = await runtime.nextStep()
    expect(s2.characters.A.visible).toBe(true)
    expect(s2.characters.A.x).toBe(256)
    expect(charLayer.getCharacterSprites().A.x).toBe(256)
    expect(s2.characters.R.visible).toBe(false)
    expect(s2.characters.R.x).toBe(0)
    expect(s2.characters.R.y).toBe(-200)

    // Rollback restores A to -256 and R to (1200, 1200)
    const rb = await runtime.prevStep()
    expect(rb.characters.A.x).toBe(-256)
    expect(charLayer.getCharacterSprites().A.x).toBe(-256)
    expect(rb.characters.R.x).toBe(1200)
    expect(rb.characters.R.y).toBe(1200)

    runtime.dispose()
    audio.dispose()
  })

  it('records non-fatal gaps on missing arguments or unregistered slots', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage } = createRealCharacterStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[charaPut Z 1]',
      '[charaPut A]',
      '＠マシュ',
      'テスト。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0100041241'))
    const st = await runtime.nextStep()
    expect(st.gaps.filter((g) => g.command === 'charaPut')).toHaveLength(2)

    runtime.dispose()
    audio.dispose()
  })
})
