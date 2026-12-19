import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import { parseCharaFaceArgs } from './charaFace.ts'

describe('[charaFace] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('charaFace')).toBe(true)
    expect(commandRegistry.get('charaFace')?.name).toBe('charaFace')
  })

  it('parses valid 0-indexed integer face IDs and rejects malformed arguments', () => {
    expect(parseCharaFaceArgs(['C', '0'])).toEqual({ slot: 'C', face: 0 })
    expect(parseCharaFaceArgs(['B', '70'])).toEqual({ slot: 'B', face: 70 })
    expect(parseCharaFaceArgs(['C195', '12'])).toEqual({ slot: 'C195', face: 12 })
    expect(parseCharaFaceArgs(['?', '4'])).toEqual({ slot: '?', face: 4 })

    expect(parseCharaFaceArgs([])).toBeNull()
    expect(parseCharaFaceArgs(['A'])).toBeNull()
    expect(parseCharaFaceArgs(['A', '-1'])).toBeNull()
    expect(parseCharaFaceArgs(['A', 'happy'])).toBeNull()
    expect(parseCharaFaceArgs(['A', '1.5'])).toBeNull()
  })

  it('updates slot face independently, preserves other slot fields, and restores on rollback', async () => {
    const loader = new AssetLoader()
    const loadTextureSpy = vi.spyOn(loader, 'loadTexture')
    const audio = new AudioEngine(loader, 'JP')
    const setCharacterFace = vi.fn()
    const mockStage = {
      logicalWidth: 1024,
      logicalHeight: 576,
      setFullScreen: vi.fn(),
      setBackground: vi.fn(),
      getBackgroundState: () => ({ bgId: null, fullWidth: false, transitioning: false, progress: 1 }),
      startFade: vi.fn(),
      waitFade: () => Promise.resolve(),
      getFadeState: () => ({ color: 0, alpha: 0, active: false, progress: 1, withFrameFade: false }),
      setCharacterFace,
      clearSceneAndOverlays: vi.fn(),
    } satisfies StageController

    const runtime = new ScriptRuntime(audio, loader, mockStage)

    const sample = [
      '[charaSet A 98001000 0 マシュ]',
      '[charaSet C 98002000 1 フォウ]',
      '[charaFace C 0]',
      '[charaFace A 1]',
      '＠マシュ',
      '先輩！',
      '[k]',
      '[charaFace A 7]',
      '＠マシュ',
      '大変です！',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100000011'))

    const s1 = await runtime.nextStep()
    expect(s1.characters.A.face).toBe(1)
    expect(s1.characters.A.basePosition).toBe(0)
    expect(s1.characters.A.charaGraphId).toBe('98001000')
    expect(s1.characters.A.visible).toBe(false)
    expect(s1.characters.C.face).toBe(0)
    expect(setCharacterFace).toHaveBeenCalledWith('C', 0)
    expect(setCharacterFace).toHaveBeenCalledWith('A', 1)

    const s2 = await runtime.nextStep()
    expect(s2.characters.A.face).toBe(7)
    expect(s2.characters.C.face).toBe(0)
    expect(setCharacterFace).toHaveBeenCalledWith('A', 7)

    // Rollback to step 1 restores slot A face back to 1
    const rolledBack = await runtime.prevStep()
    expect(rolledBack.step).toBe(1)
    expect(rolledBack.characters.A.face).toBe(1)
    expect(rolledBack.characters.C.face).toBe(0)
    expect(loadTextureSpy).not.toHaveBeenCalled()

    runtime.dispose()
    audio.dispose()
  })

  it('executes inline [charaFace] mid-dialogue and strips tag from rendered text (JP/9406050120:L298)', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '[charaSet B 5035001 1 アナスタシア]',
      '＠アナスタシア',
      '知識と経験は違うものね。[charaFace B 70][r]さあ、次の酒場よ！',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '9406050120'))

    const s1 = await runtime.nextStep()
    expect(s1.characters.B.face).toBe(70)
    expect(s1.dialogue.rawText).toBe('知識と経験は違うものね。[r]さあ、次の酒場よ！')

    runtime.dispose()
    audio.dispose()
  })

  it('records a non-fatal gap for unknown slot typos without creating ghost slots (JP/0100040850:L60)', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '[charaSet D 5007001 1 シェイクスピア]',
      '[charaFace 2 0]',
      '[charaFace D bad]',
      '＠シェイクスピア',
      '多勢に無勢！',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100040850'))

    const s1 = await runtime.nextStep()
    expect(Object.keys(s1.characters)).toEqual(['D'])
    expect(s1.characters.D.face).toBe(0)
    expect(s1.gaps.some((g) => g.command === 'charaFace' && g.raw === '[charaFace 2 0]')).toBe(true)
    expect(s1.gaps.some((g) => g.command === 'charaFace' && g.raw === '[charaFace D bad]')).toBe(true)

    runtime.dispose()
    audio.dispose()
  })

  it('resets face to 0 when [charaSet] reassigns the same slot', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '[charaSet A 98001000 1 ？？？]',
      '[charaFace A 7]',
      '＠？？？',
      '……',
      '[k]',
      '[charaSet A 8001000 0 マシュ]',
      '＠マシュ',
      'マシュです。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100000011'))

    const s1 = await runtime.nextStep()
    expect(s1.characters.A.face).toBe(7)

    const s2 = await runtime.nextStep()
    expect(s2.characters.A.face).toBe(0)
    expect(s2.characters.A.charaGraphId).toBe('8001000')

    runtime.dispose()
    audio.dispose()
  })
})
