import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import { parseCharaDepthArgs } from './charaDepth.ts'

describe('[charaDepth] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('charaDepth')).toBe(true)
    expect(commandRegistry.get('charaDepth')?.name).toBe('charaDepth')
  })

  it('parses negative, zero, and positive depths and rejects invalid arguments', () => {
    expect(parseCharaDepthArgs(['B', '0'])).toEqual({ ok: true, slot: 'B', depth: 0 })
    expect(parseCharaDepthArgs(['A', '12'])).toEqual({ ok: true, slot: 'A', depth: 12 })
    expect(parseCharaDepthArgs(['E', '-1'])).toEqual({ ok: true, slot: 'E', depth: -1 })
    expect(parseCharaDepthArgs(['B', '50'])).toEqual({ ok: true, slot: 'B', depth: 50 })

    expect(parseCharaDepthArgs(['A']).ok).toBe(false)
    expect(parseCharaDepthArgs(['A', 'notanumber']).ok).toBe(false)
  })

  it('updates character slot depth, syncs stage hook, and restores cleanly on rollback', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const setCharacterDepth = vi.fn()
    const stageStub = {
      logicalWidth: 1024,
      logicalHeight: 576,
      setFullScreen: vi.fn(),
      setBackground: vi.fn(),
      getBackgroundState: () => ({
        bgId: null,
        fullWidth: false,
        transitioning: false,
        progress: 1,
      }),
      startFade: vi.fn(),
      waitFade: vi.fn(async () => {}),
      getFadeState: () => ({
        color: 0,
        alpha: 0,
        active: false,
        progress: 1,
        withFrameFade: false,
      }),
      setCharacterDepth,
      clearSceneAndOverlays: vi.fn(),
    } as unknown as StageController

    const runtime = new ScriptRuntime(audio, loader, stageStub)
    const sample = [
      '[charaSet A 98001000 1 マシュ]',
      '[charaSet B 98003000 1 Dr.ロマン]',
      '[charaDepth A 2]',
      '[charaDepth B 5]',
      '＠マシュ',
      'ステップ1。',
      '[k]',
      '[charaDepth A 10]',
      '[charaDepth B -1]',
      '＠マシュ',
      'ステップ2。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100000011'))

    const s1 = await runtime.nextStep()
    expect(s1.characters.A.depth).toBe(2)
    expect(s1.characters.B.depth).toBe(5)
    expect(setCharacterDepth).toHaveBeenCalledWith('A', 2)
    expect(setCharacterDepth).toHaveBeenCalledWith('B', 5)

    const s2 = await runtime.nextStep()
    expect(s2.characters.A.depth).toBe(10)
    expect(s2.characters.B.depth).toBe(-1)
    expect(setCharacterDepth).toHaveBeenCalledWith('A', 10)
    expect(setCharacterDepth).toHaveBeenCalledWith('B', -1)

    const rolled = await runtime.prevStep()
    expect(rolled.step).toBe(1)
    expect(rolled.characters.A.depth).toBe(2)
    expect(rolled.characters.B.depth).toBe(5)

    runtime.dispose()
    audio.dispose()
  })

  it('records a non-fatal gap when targeting an unregistered slot and supports inline execution', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '[charaDepth Z 5]',
      '[charaSet A 98001000 1 マシュ]',
      '＠マシュ',
      '夏にする！[charaDepth A 7]完璧な夏に！',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '9414721910'))
    const s1 = await runtime.nextStep()

    expect(s1.characters.A.depth).toBe(7)
    expect(s1.dialogue.rawText).toBe('夏にする！完璧な夏に！')
    expect(s1.gaps.some((g) => g.command === 'charaDepth' && g.reason.includes('"Z"'))).toBe(true)

    runtime.dispose()
    audio.dispose()
  })
})
