import type { Texture } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader, getEquipGraphUrl } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import './charaFadein.ts'
import './imageSet.ts'
import './imageVariants.ts'
import './k.ts'
import './wait.ts'

describe('cmd/imageVariants', () => {
  it('registers [verticalImageSet] and [horizontalImageSet] as deferred image slots with zero eager fetch', async () => {
    const loader = new AssetLoader()
    const loadTextureSpy = vi.spyOn(loader, 'loadTexture')
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader)
    const script = parseScript(
      [
        '[verticalImageSet E cut041_mrm 1]',
        '[horizontalImageSet H cut056_met3 2]',
        '＠',
        'test',
        '[k]',
      ].join('\n'),
      'JP',
      '0300000810',
    )

    runtime.loadParsedScript(script)
    const state = await runtime.nextStep({ instant: true })

    expect(state.gaps).toHaveLength(0)
    expect(loadTextureSpy).not.toHaveBeenCalled()
    expect(state.characters.E).toMatchObject({
      slot: 'E',
      charaGraphId: 'cut041_mrm',
      basePosition: 1,
      isImage: true,
      visible: false,
    })
    expect(state.characters.H).toMatchObject({
      slot: 'H',
      charaGraphId: 'cut056_met3',
      basePosition: 2,
      isImage: true,
      visible: false,
    })
  })

  it('registers [equipSet] with isEquip=true, resolves CharaGraph/<id>/<id>a.png, and settles [wait equipSet]', async () => {
    expect(getEquipGraphUrl('JP', '9402180')).toBe(
      'https://static.atlasacademy.io/JP/CharaGraph/9402180/9402180a.png',
    )

    const loader = new AssetLoader()
    const fakeTexture = { width: 512, height: 875 } as unknown as Texture
    const loadTextureSpy = vi
      .spyOn(loader, 'loadTexture')
      .mockResolvedValue(fakeTexture)
    const fadeInCharacter = vi.fn(() => ({
      promise: Promise.resolve(),
      settleNow: () => {},
    }))
    const stage = {
      clearSceneAndOverlays: vi.fn(),
      fadeInCharacter,
      getBackgroundState: () => ({
        bgId: null,
        fullWidth: false,
        transitioning: false,
        progress: 1,
      }),
      getFadeState: () => ({
        color: 0,
        alpha: 0,
        active: false,
        progress: 1,
        withFrameFade: false,
      }),
    } as unknown as StageController

    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)
    const script = parseScript(
      [
        '[equipSet L 9402180 2 若返りの霊薬]',
        '[wait equipSet L]',
        '[charaFadein L 0.1 1]',
        '＠',
        'CE displayed',
        '[k]',
      ].join('\n'),
      'JP',
      '0300130940',
    )

    runtime.loadParsedScript(script)
    const state = await runtime.nextStep({ instant: true })

    expect(state.gaps).toHaveLength(0)
    expect(state.characters.L).toMatchObject({
      slot: 'L',
      charaGraphId: '9402180',
      basePosition: 2,
      baseName: '若返りの霊薬',
      isImage: true,
      isEquip: true,
      visible: true,
    })
    expect(loadTextureSpy).toHaveBeenCalledWith(
      'https://static.atlasacademy.io/JP/CharaGraph/9402180/9402180a.png',
      expect.any(AbortSignal),
    )
    expect(fadeInCharacter).toHaveBeenCalledTimes(1)
  })

  it('swaps visible and hidden image slots via [imageChange] and registers wait handle', async () => {
    const loader = new AssetLoader()
    const fakeTexture = { width: 1024, height: 1024 } as unknown as Texture
    const loadTextureSpy = vi
      .spyOn(loader, 'loadTexture')
      .mockResolvedValue(fakeTexture)
    const changeCharacter = vi.fn(() => ({
      promise: Promise.resolve(),
      settleNow: () => {},
    }))
    const fadeInCharacter = vi.fn(() => ({
      promise: Promise.resolve(),
      settleNow: () => {},
    }))
    const stage = {
      clearSceneAndOverlays: vi.fn(),
      fadeInCharacter,
      changeCharacter,
      getBackgroundState: () => ({
        bgId: null,
        fullWidth: false,
        transitioning: false,
        progress: 1,
      }),
      getFadeState: () => ({
        color: 0,
        alpha: 0,
        active: false,
        progress: 1,
        withFrameFade: false,
      }),
    } as unknown as StageController

    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)
    const script = parseScript(
      [
        '[imageSet D cut034_nro01 1]',
        '[imageChange D cut034_ntc06 normal 0.1]',
        '[charaFadein D 0.1 1]',
        '[imageChange D cut543_ntco02 fade 0.4]',
        '[wait imageChange D]',
        '＠',
        'swapped',
        '[k]',
      ].join('\n'),
      'JP',
      '9401500830',
    )

    runtime.loadParsedScript(script)
    const state = await runtime.nextStep({ instant: true })

    expect(state.gaps).toHaveLength(0)
    expect(state.characters.D.charaGraphId).toBe('cut543_ntco02')
    // Hidden imageChange did not eagerly load; fadein loaded cut034_ntc06 and visible imageChange loaded cut543_ntco02
    expect(loadTextureSpy).toHaveBeenCalledTimes(2)
    expect(loadTextureSpy).toHaveBeenLastCalledWith(
      'https://static.atlasacademy.io/JP/Image/cut543_ntco02/cut543_ntco02.png',
      expect.any(AbortSignal),
    )
    expect(changeCharacter).toHaveBeenCalledWith(
      expect.objectContaining({
        slot: 'D',
        charaGraphId: 'cut543_ntco02',
        transition: 'fade',
        durationSec: 0.4,
      }),
    )
  })
})
