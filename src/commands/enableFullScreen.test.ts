import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'

function createMockStage() {
  const setFullScreen = vi.fn<(enabled: boolean) => void>()
  const stage: StageController = {
    logicalWidth: 1024,
    logicalHeight: 576,
    setFullScreen,
    setBackground: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    getBackgroundState: vi.fn(() => ({
      bgId: null,
      fullWidth: false,
      transitioning: false,
      progress: 1,
    })),
    fadeInCharacter: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    fadeOutCharacter: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    changeCharacter: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    setCharacterFace: vi.fn(),
    setCharacterDepth: vi.fn(),
    setCharacterScale: vi.fn(),
    setCharacterShadow: vi.fn(),
    setCharacterFilter: vi.fn(),
    moveCharacter: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    setCharaTalk: vi.fn(),
    startFade: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    waitFade: vi.fn(() => Promise.resolve()),
    getFadeState: vi.fn(() => ({
      color: 0,
      alpha: 0,
      active: false,
      progress: 1,
      withFrameFade: false,
    })),
    startFlash: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    stopFlash: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    startShake: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    stopShake: vi.fn(),
    startWipe: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    clearWipe: vi.fn(),
    clearSceneAndOverlays: vi.fn(),
  }
  return { stage, setFullScreen }
}

describe('[enableFullScreen] command', () => {
  it('auto-registers enableFullScreen in the command registry', () => {
    expect(commandRegistry.has('enableFullScreen')).toBe(true)
  })

  it('enables fullScreen (1344x576) on runtime and stage, preserves across rollback, and resets on standard script load', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, setFullScreen } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const widescreenScript = [
      '[soundStopAll]',
      '[enableFullScreen]',
      '＠マシュ',
      'ワイド画面です！',
      '[k]',
      '＠マシュ',
      '2ステップ目です。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(widescreenScript, 'JP', '0300070010'))
    const s1 = await runtime.nextStep()
    expect(s1.gaps).toHaveLength(0)
    expect(s1.fullScreen).toBe(true)
    expect(setFullScreen).toHaveBeenCalledWith(true)

    await runtime.nextStep()
    const rb = await runtime.prevStep()
    expect(rb.step).toBe(1)
    expect(rb.fullScreen).toBe(true)

    // Loading a standard 16:9 script resets fullScreen back to false on both runtime & stage
    setFullScreen.mockClear()
    const standardScript = ['＠マシュ', '通常画面です。', '[k]'].join('\n')
    runtime.loadParsedScript(parseScript(standardScript, 'JP', '0100000010'))
    const sStd = await runtime.nextStep()
    expect(sStd.fullScreen).toBe(false)
    expect(setFullScreen).toHaveBeenCalledWith(false)

    runtime.dispose()
    audio.dispose()
  })
})
