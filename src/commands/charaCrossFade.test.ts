import { Texture } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import { parseCharaCrossFadeArgs } from './charaCrossFade.ts'

describe('[charaCrossFade]', () => {
  it('parses 4-arg and 5-arg continueSilhouette forms and rejects invalid args', () => {
    expect(parseCharaCrossFadeArgs(['A', '1098204400', '4', '0.1'])).toEqual({
      slot: 'A',
      charaGraphId: '1098204400',
      face: 4,
      durationSec: 0.1,
      continueSilhouette: false,
    })
    expect(
      parseCharaCrossFadeArgs([
        'F',
        '7054001',
        '0',
        '0.5',
        'continueSilhouette',
      ]),
    ).toEqual({
      slot: 'F',
      charaGraphId: '7054001',
      face: 0,
      durationSec: 0.5,
      continueSilhouette: true,
    })
    expect(parseCharaCrossFadeArgs(['A', '1098204400', '4'])).toBeNull()
    expect(parseCharaCrossFadeArgs(['A', '1098204400', '-1', '0.4'])).toBeNull()
  })

  it('crossfades visible slot via stage.changeCharacter, awaits [wait charaCrossFade], and rolls back cleanly', async () => {
    const scriptText = [
      '[charaSet A 1098204400 1 Kintoki]',
      '[charaFadein A 0 1]',
      'Before[k]',
      '[charaCrossFade A 6030000 2 0.4]',
      '[wait charaCrossFade A]',
      'After[k]',
    ].join('\n')

    const changeCharacter = vi.fn(() => ({
      promise: Promise.resolve(),
      settleNow: () => {},
    }))
    const fadeInCharacter = vi.fn(() => ({
      promise: Promise.resolve(),
      settleNow: () => {},
    }))
    const stage: Partial<StageController> = {
      logicalWidth: 1024,
      logicalHeight: 576,
      getBackgroundState: () => ({
        bgId: null,
        fullWidth: false,
        transitioning: false,
        progress: 1,
      }),
      getFadeState: () => ({
        active: false,
        color: 0x000000,
        alpha: 0,
        withFrameFade: false,
        transitioning: false,
        progress: 1,
      }),
      fadeInCharacter,
      changeCharacter,
      clearSceneAndOverlays: vi.fn(),
    }

    const loader = new AssetLoader()
    vi.spyOn(loader, 'loadTexture').mockResolvedValue(Texture.WHITE)
    vi.spyOn(loader, 'loadSvtScript').mockResolvedValue(null)
    const audio = new AudioEngine(loader)
    const runtime = new ScriptRuntime(audio, loader, stage as StageController)
    runtime.loadParsedScript(parseScript(scriptText))

    let st = await runtime.nextStep() // step 1
    expect(st.characters.A?.charaGraphId).toBe('1098204400')

    st = await runtime.nextStep() // step 2
    expect(st.characters.A?.charaGraphId).toBe('6030000')
    expect(st.characters.A?.face).toBe(2)
    expect(st.gaps).toHaveLength(0)
    expect(changeCharacter).toHaveBeenCalledWith(
      expect.objectContaining({
        slot: 'A',
        charaGraphId: '6030000',
        face: 2,
        transition: 'fade',
        durationSec: 0.4,
        continueSilhouette: false,
      }),
    )

    // Rollback restores original charaGraphId
    st = await runtime.prevStep()
    expect(st.characters.A?.charaGraphId).toBe('1098204400')

    audio.dispose()
  })

  it('forwards continueSilhouette: true through stage.changeCharacter', async () => {
    const scriptText = [
      '[charaSet F 7054000 1 Silhouette]',
      '[charaFadein F 0 1]',
      '[charaCrossFade F 7054001 0 0.5 continueSilhouette]',
      '[wait charaCrossFade F]',
      'After[k]',
    ].join('\n')

    const changeCharacter = vi.fn(() => ({
      promise: Promise.resolve(),
      settleNow: () => {},
    }))
    const stage: Partial<StageController> = {
      logicalWidth: 1024,
      logicalHeight: 576,
      getBackgroundState: () => ({
        bgId: null,
        fullWidth: false,
        transitioning: false,
        progress: 1,
      }),
      getFadeState: () => ({
        active: false,
        color: 0x000000,
        alpha: 0,
        withFrameFade: false,
        transitioning: false,
        progress: 1,
      }),
      fadeInCharacter: vi.fn(() => ({
        promise: Promise.resolve(),
        settleNow: () => {},
      })),
      changeCharacter,
      clearSceneAndOverlays: vi.fn(),
    }

    const loader = new AssetLoader()
    vi.spyOn(loader, 'loadTexture').mockResolvedValue(Texture.WHITE)
    vi.spyOn(loader, 'loadSvtScript').mockResolvedValue(null)
    const audio = new AudioEngine(loader)
    const runtime = new ScriptRuntime(audio, loader, stage as StageController)
    runtime.loadParsedScript(parseScript(scriptText))

    await runtime.nextStep()
    expect(changeCharacter).toHaveBeenCalledWith(
      expect.objectContaining({
        slot: 'F',
        charaGraphId: '7054001',
        continueSilhouette: true,
      }),
    )

    audio.dispose()
  })
})
