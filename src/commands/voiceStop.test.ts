import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import { parseVoiceStopArgs } from './voiceStop.ts'

describe('[voiceStop]', () => {
  it('auto-registers in the command registry', () => {
    expect(commandRegistry.has('voiceStop')).toBe(true)
  })

  it('parses 0-arg, 1-arg, 2-arg fadeOutSec, and rejects invalid fadeOutSec', () => {
    expect(parseVoiceStopArgs([])).toEqual({ fadeOutSec: 0 })
    expect(parseVoiceStopArgs(['NP_502300_1'])).toEqual({
      voiceId: 'NP_502300_1',
      fadeOutSec: 0,
    })
    expect(parseVoiceStopArgs(['NP_100100_1', '0'])).toEqual({
      voiceId: 'NP_100100_1',
      fadeOutSec: 0,
    })
    expect(parseVoiceStopArgs(['NP_100100_1', '0.5'])).toEqual({
      voiceId: 'NP_100100_1',
      fadeOutSec: 0.5,
    })
    expect(parseVoiceStopArgs(['NP_100100_1', '-1'])).toEqual({
      voiceId: 'NP_100100_1',
      fadeOutSec: 0,
    })
    expect(parseVoiceStopArgs(['NP_100100_1', 'notanumber'])).toBeNull()
  })

  it('stops matching active voice immediately, preserves non-matching voice, and settles waits', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const raw = [
      '[voice NP_502300_1]',
      '＠マーリン',
      'ステップ1。[k]',
      '[voiceStop NP_100100_1]',
      '＠マーリン',
      'ステップ2（別IDなので継続）。[k]',
      '[voiceStop NP_502300_1 0]',
      '＠マーリン',
      'ステップ3（停止）。[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(raw, 'JP', '0100071240'))

    await runtime.nextStep()
    expect(audio.getTelemetry().voiceId).toBe('NP_502300_1')

    // Non-matching voiceId leaves NP_502300_1 active
    await runtime.nextStep()
    expect(audio.getTelemetry().voiceId).toBe('NP_502300_1')

    // Matching voiceId stops NP_502300_1 cleanly
    await runtime.nextStep()
    expect(audio.getTelemetry().voiceId).toBeNull()
    expect(runtime.getState().gaps).toHaveLength(0)

    // Rollback to step 1 stays clean with zero gaps
    await runtime.prevStep()
    expect(runtime.getState().step).toBe(2)
    expect(runtime.getState().gaps).toHaveLength(0)

    audio.stopAll()
  })

  it('forwards positive fadeOutSec, records non-fatal gap on invalid fade, and is idempotent when idle', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const stopSpy = vi.spyOn(audio, 'stopVoice')
    const runtime = new ScriptRuntime(audio, loader)

    const raw = [
      '[voiceStop NP_100100_1 0.5]',
      '[voiceStop NP_100100_1 bogus]',
      '＠マシュ',
      'テスト。[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(raw, 'JP', '0100071420'))
    stopSpy.mockClear()
    await runtime.nextStep()

    expect(stopSpy).toHaveBeenCalledTimes(1)
    expect(stopSpy).toHaveBeenCalledWith(0.5)

    const gaps = runtime.getState().gaps.filter((g) => g.command === 'voiceStop')
    expect(gaps).toHaveLength(1)
    expect(gaps[0].raw).toBe('[voiceStop NP_100100_1 bogus]')

    audio.stopAll()
  })
})
