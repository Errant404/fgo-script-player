import { describe, expect, it, vi } from 'vitest'
import { AudioEngine } from '../core/audio.ts'
import type { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController, StageEffectOptions } from '../core/types.ts'
import { parseEffectMessageArgs } from './effectMessage.ts'
import './index.ts'

function createMockLoader(): AssetLoader {
  return {
    fetchScript: vi.fn(),
    loadTexture: vi.fn(),
    loadSvtScript: vi.fn(),
    loadAudioBuffer: vi.fn(),
    prefetchBgm: vi.fn(),
  } as unknown as AssetLoader
}

function createMockStage() {
  const playCalls: StageEffectOptions[] = []
  const stopCalls: Array<{ name?: string; foreground?: boolean }> = []
  const stage: Partial<StageController> = {
    logicalWidth: 1024,
    logicalHeight: 576,
    setFullScreen: vi.fn(),
    setBackground: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    getBackgroundState: vi.fn(() => ({
      bgId: null,
      fullWidth: false,
      transitioning: false,
      progress: 1,
    })),
    startFade: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    waitFade: vi.fn(async () => {}),
    getFadeState: vi.fn(() => ({
      color: 0,
      alpha: 0,
      active: false,
      progress: 1,
      withFrameFade: false,
    })),
    playEffect: vi.fn((opts) => {
      playCalls.push(opts)
      return { promise: Promise.resolve(), settleNow: () => {} }
    }),
    stopEffect: vi.fn((name?: string, foreground?: boolean) => {
      stopCalls.push({ name, foreground })
    }),
    clearSceneAndOverlays: vi.fn(),
  }
  return { stage: stage as StageController, playCalls, stopCalls }
}

describe('[effectmessage] and [effectmessageStop]', () => {
  it('parses 4-arg corpus form [effectmessage <name> <x,y> <dur> <endFrame>]', () => {
    expect(
      parseEffectMessageArgs(['bit_talk_hknf_text', '440,179', '1.5', '48']),
    ).toEqual({
      name: 'bit_talk_hknf_text',
      x: 440,
      y: 179,
      durationSec: 1.5,
      endFrame: 48,
    })
    expect(parseEffectMessageArgs([])).toBeNull()
  })

  it('plays foreground effect, registers effectmessage wait handle, and stops cleanly', async () => {
    const loader = createMockLoader()
    const { stage, playCalls, stopCalls } = createMockStage()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)

    const parsed = parseScript(
      [
        '＠白い礼服の少女',
        '[effectmessage bit_talk_hknf_text 440,179 1.5 48]',
        'テスト台詞。',
        '[k]',
        '[effectmessageStop bit_talk_hknf_text]',
        '[wait effectmessage bit_talk_hknf_text]',
        '＠ＢＢドバイ',
        '次の台詞。',
        '[k]',
      ].join('\n'),
      'JP',
      '0400042110',
    )

    runtime.loadParsedScript(parsed)
    await runtime.nextStep()
    expect(runtime.getState().gaps).toEqual([
      expect.objectContaining({ command: 'effectmessage', level: 'degraded' }),
    ])
    expect(playCalls).toHaveLength(1)
    expect(playCalls[0]).toMatchObject({
      name: 'bit_talk_hknf_text',
      x: 440,
      y: 179,
      foreground: true,
    })

    await runtime.nextStep()
    expect(runtime.getState().gaps).toHaveLength(1)
    expect(stopCalls).toEqual([{ name: 'bit_talk_hknf_text', foreground: true }])

    // Rollback to step 1 replays effectmessage cleanly
    await runtime.prevStep()
    expect(runtime.getState().step).toBe(1)
    expect(runtime.getState().gaps).toHaveLength(1)
  })

  it('records a non-fatal gap when [effectmessage] is called with no arguments', async () => {
    const loader = createMockLoader()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader)

    runtime.loadParsedScript(
      parseScript(['[effectmessage]', '＠', 'end', '[k]'].join('\n'), 'JP', 'em_gap'),
    )
    await runtime.nextStep()

    expect(runtime.getState().gaps).toHaveLength(1)
    expect(runtime.getState().gaps[0].command).toBe('effectmessage')
  })
})
