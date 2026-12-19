import { describe, expect, it } from 'vitest'
import './k.ts'
import './messageOff.ts'
import './messageShake.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { AssetLoaderController, AudioController } from '../core/types.ts'
import {
  computeMessageShakeOffset,
  parseMessageShakeArgs,
} from './messageShake.ts'

function createMockAudio(): AudioController {
  return {
    playBgm: async () => {},
    stopBgm: () => {},
    prefetchBgm: () => {},
    playSe: async () => ({ promise: Promise.resolve(), settleNow: () => {} }),
    stopSe: () => {},
    playVoice: async () => {},
    stopVoice: () => {},
    stopAll: () => {},
    getBgmState: () => null,
    getTelemetry: () => ({
      bgm: null,
      seCount: 0,
      activeSeIds: [],
      seRms: 0,
      sePeak: 0,
      voicePlaying: false,
      muted: false,
      masterVolume: 1,
      bgmVolume: 1,
      seVolume: 1,
      voiceVolume: 1,
      masterRms: 0,
      masterPeak: 0,
      audioContextState: 'running',
      stopAllCount: 0,
      prefetchedBgmNames: [],
    }),
    setMuted: () => {},
    setMasterVolume: () => {},
    setBgmVolume: () => {},
    setSeVolume: () => {},
    setVoiceVolume: () => {},
    resumeOnUserGesture: async () => {},
    dispose: () => {},
  }
}

function createMockLoader(): AssetLoaderController {
  return {
    getBackgroundUrl: () => '',
    getBgmUrl: () => '',
    getSeUrl: () => '',
    loadScript: async () => '',
    loadTexture: async () => ({}) as never,
    clearCache: async () => {},
    getCachedCount: () => 0,
  }
}

describe('[messageShake] command', () => {
  it('registers messageShake in commandRegistry', () => {
    expect(commandRegistry.has('messageShake')).toBe(true)
  })

  it('parses valid 4-arg forms and rejects malformed arguments', () => {
    expect(parseMessageShakeArgs(['0.05', '5', '5', '0.4'])).toEqual({
      cycleSec: 0.05,
      xAmp: 5,
      yAmp: 5,
      durationSec: 0.4,
    })
    expect(parseMessageShakeArgs(['0.01', '3', '3', '0'])).toEqual({
      cycleSec: 0.01,
      xAmp: 3,
      yAmp: 3,
      durationSec: 0,
    })
    expect(parseMessageShakeArgs(['0.05', '5', '5'])).toBeNull()
    expect(parseMessageShakeArgs(['0.05', '-2', '5', '0.4'])).toBeNull()
    expect(parseMessageShakeArgs(['abc', '5', '5', '0.4'])).toBeNull()
  })

  it('arms standalone and inline messageShake on dialogue state, clears on next step and rollback', async () => {
    const raw = [
      '＠Dr.ロマン',
      '落ち着け。',
      '[k]',
      '[messageShake 0.05 4 4 0.7]',
      '＠C：魔獣',
      'fushaaaaaaaaaaaaaaaaaaaaa！',
      '[k]',
      '＠Dr.ロマン',
      'な[messageShake 0.05 5 5 0.4]んだって！？',
      '[k]',
      '＠マシュ',
      '通常に戻りました。',
      '[k]',
    ].join('\n')

    const runtime = new ScriptRuntime(createMockAudio(), createMockLoader())
    runtime.loadParsedScript(parseScript(raw, 'JP', 'test-messageShake'))

    const s1 = await runtime.nextStep()
    expect(s1.dialogue.shake).toBeNull()

    // Standalone [messageShake] before dialogue block
    const s2 = await runtime.nextStep()
    expect(s2.dialogue.visible).toBe(true)
    expect(s2.dialogue.shake).toMatchObject({
      active: true,
      cycleSec: 0.05,
      xAmp: 4,
      yAmp: 4,
      durationSec: 0.7,
    })
    const firstTriggerId = s2.dialogue.shake?.triggerId ?? 0
    expect(firstTriggerId).toBeGreaterThan(0)

    // Inline [messageShake] inside dialogue line increments triggerId
    const s3 = await runtime.nextStep()
    expect(s3.dialogue.rawText).toBe('なんだって！？')
    expect(s3.dialogue.shake).toMatchObject({
      active: true,
      cycleSec: 0.05,
      xAmp: 5,
      yAmp: 5,
      durationSec: 0.4,
    })
    expect((s3.dialogue.shake?.triggerId ?? 0) > firstTriggerId).toBe(true)

    // Next step without [messageShake] clears shake cleanly
    const s4 = await runtime.nextStep()
    expect(s4.dialogue.shake).toBeNull()

    // Rollback to step 1 restores clean non-shaking state
    const rb1 = await runtime.seekToStep(1)
    expect(rb1.dialogue.shake).toBeNull()
    expect(rb1.gaps).toHaveLength(0)
  })

  it('clears active messageShake on [messageOff] and records gap on invalid args', async () => {
    const raw = [
      '＠坂田金時',
      '[messageShake 0.05 3 3 0]天下無双だ！！',
      '[k]',
      '[messageOff]',
      '[messageShake bad]',
      '＠マシュ',
      '終了。',
      '[k]',
    ].join('\n')

    const runtime = new ScriptRuntime(createMockAudio(), createMockLoader())
    runtime.loadParsedScript(parseScript(raw, 'JP', 'test-messageShake-off'))

    const s1 = await runtime.nextStep()
    expect(s1.dialogue.shake).toMatchObject({
      active: true,
      cycleSec: 0.05,
      xAmp: 3,
      yAmp: 3,
      durationSec: 0,
    })

    const s2 = await runtime.nextStep()
    expect(s2.dialogue.shake).toBeNull()
    expect(s2.gaps.some((g) => g.command === 'messageShake')).toBe(true)
  })

  it('computes deterministic 4-corner oscillation offsets', () => {
    expect(computeMessageShakeOffset(0.01, 0.05, 5, 4)).toEqual({ x: 5, y: 4 })
    expect(computeMessageShakeOffset(0.06, 0.05, 5, 4)).toEqual({ x: -5, y: 4 })
    expect(computeMessageShakeOffset(0.11, 0.05, 5, 4)).toEqual({ x: 5, y: -4 })
    expect(computeMessageShakeOffset(0.16, 0.05, 5, 4)).toEqual({
      x: -5,
      y: -4,
    })
    expect(computeMessageShakeOffset(0.01, 0.05, 0, 6)).toEqual({ x: 0, y: 6 })
    expect(computeMessageShakeOffset(0.06, 0.05, 0, 6)).toEqual({ x: 0, y: -6 })
  })
})
