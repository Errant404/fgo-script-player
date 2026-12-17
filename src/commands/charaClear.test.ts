import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import { parseCharaReturnArgs } from './charaClear.ts'

describe('[charaClear] and [charaReturn]', () => {
  it('parses 2-arg and 3-arg [charaReturn] forms and rejects invalid args', () => {
    expect(parseCharaReturnArgs(['B', '0.1'])).toEqual({
      slot: 'B',
      durationSec: 0.1,
      isMoveReturn: false,
    })
    expect(parseCharaReturnArgs(['A', '0,-5', '0.5'])).toEqual({
      slot: 'A',
      durationSec: 0.5,
      isMoveReturn: true,
    })
    expect(parseCharaReturnArgs(['B'])).toBeNull()
    expect(parseCharaReturnArgs(['B', 'abc'])).toBeNull()
  })

  it('hides target slot (or all slots) and stops attached effects on [charaClear]', async () => {
    const scriptText = [
      '[charaSet B 1001000 1 Mash]',
      '[charaSet F 1002000 2 Fou]',
      '[charaFadein B 0 1]',
      '[charaFadein F 0 2]',
      'Visible[k]',
      '[charaClear F]',
      'F cleared[k]',
      '[charaClear]',
      'All cleared[k]',
    ].join('\n')

    const fadeOutCharacter = vi.fn(() => ({
      promise: Promise.resolve(),
      settleNow: () => {},
    }))
    const stopEffect = vi.fn()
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
      fadeOutCharacter,
      stopEffect,
      clearSceneAndOverlays: vi.fn(),
    }

    const loader = new AssetLoader()
    const audio = new AudioEngine(loader)
    const runtime = new ScriptRuntime(audio, loader, stage as StageController)
    runtime.loadParsedScript(parseScript(scriptText))

    let st = await runtime.nextStep() // step 1
    expect(st.characters.B?.visible).toBe(true)
    expect(st.characters.F?.visible).toBe(true)

    st = await runtime.nextStep() // step 2: [charaClear F]
    expect(st.characters.B?.visible).toBe(true)
    expect(st.characters.F?.visible).toBe(false)
    expect(stopEffect).toHaveBeenCalledWith(undefined, false, 'F', false)
    expect(stopEffect).toHaveBeenCalledWith(undefined, false, 'F', true)
    expect(st.gaps).toHaveLength(0)

    st = await runtime.nextStep() // step 3: 0-arg [charaClear]
    expect(st.characters.B?.visible).toBe(false)
    expect(st.characters.F?.visible).toBe(false)

    // Rollback to step 1 restores both visible
    await runtime.prevStep()
    st = await runtime.prevStep()
    expect(st.characters.B?.visible).toBe(true)
    expect(st.characters.F?.visible).toBe(true)

    audio.dispose()
  })

  it('returns slot to basePosition on 2-arg [charaReturn] and delegates 3-arg to [charaMoveReturn]', async () => {
    const scriptText = [
      '[charaSet D 1001000 2 Bunyan]',
      '[charaFadein D 0 2]',
      '[charaMove D 255,5 0.1]',
      '[wait charaMove D]',
      'Moved[k]',
      '[charaReturn D 0.1]',
      '[wait charaMove D]',
      'Returned[k]',
      'Inline[charaReturn D 0,-5 0.5]done[k]',
    ].join('\n')

    const moveCharacter = vi.fn(() => ({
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
      moveCharacter,
      clearSceneAndOverlays: vi.fn(),
    }

    const loader = new AssetLoader()
    const audio = new AudioEngine(loader)
    const runtime = new ScriptRuntime(audio, loader, stage as StageController)
    runtime.loadParsedScript(parseScript(scriptText))

    let st = await runtime.nextStep() // step 1: moved to (255, 5)
    expect(st.characters.D?.x).toBe(255)
    expect(st.characters.D?.y).toBe(5)

    st = await runtime.nextStep() // step 2: [charaReturn D 0.1] -> back to pos 2 (256, 0)
    expect(st.characters.D?.x).toBe(256)
    expect(st.characters.D?.y).toBe(0)
    expect(st.gaps).toHaveLength(0)

    st = await runtime.nextStep() // step 3: 3-arg inline [charaReturn D 0,-5 0.5]
    expect(st.gaps).toHaveLength(0)
    expect(moveCharacter).toHaveBeenCalledWith(
      expect.objectContaining({ slot: 'D', toX: 0, toY: -5, returnToStart: true }),
    )

    audio.dispose()
  })
})
