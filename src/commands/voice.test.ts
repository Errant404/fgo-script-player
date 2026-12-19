import { describe, expect, it } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import { parseVoiceArgs } from './voice.ts'

describe('[voice] command', () => {
  it('registers automatically under voice and parses 1-arg / missing forms', () => {
    expect(commandRegistry.get('voice')).toBeDefined()
    expect(parseVoiceArgs(['701100_0_B100'])).toBe('701100_0_B100')
    expect(parseVoiceArgs(['NP_700900_1'])).toBe('NP_700900_1')
    expect(parseVoiceArgs([])).toBeNull()
    expect(parseVoiceArgs(['  '])).toBeNull()
  })

  it('routes NoblePhantasm, Servants (battle), and ChrVoice (M/X/S) URLs accurately', () => {
    const loader = new AssetLoader()
    expect(loader.getVoiceUrl('JP', 'NP_700900_1')).toBe(
      'https://static.atlasacademy.io/JP/Audio/NoblePhantasm_700900/NP_700900_1.mp3',
    )
    expect(loader.getVoiceFallbackUrl('JP', 'NP_700900_1')).toBeNull()

    expect(loader.getVoiceUrl('JP', '701100_0_B100')).toBe(
      'https://static.atlasacademy.io/JP/Audio/Servants_701100/0_B100.mp3',
    )
    expect(loader.getVoiceFallbackUrl('JP', '701100_0_B100')).toBe(
      'https://static.atlasacademy.io/JP/Audio/ChrVoice_701100/0_B100.mp3',
    )

    expect(loader.getVoiceUrl('JP', '9010011_0_M610')).toBe(
      'https://static.atlasacademy.io/JP/Audio/ChrVoice_9010011/0_M610.mp3',
    )
    expect(loader.getVoiceFallbackUrl('JP', '9010011_0_M610')).toBe(
      'https://static.atlasacademy.io/JP/Audio/Servants_9010011/0_M610.mp3',
    )

    expect(loader.getVoiceUrl('JP', '700900_0_S010')).toBe(
      'https://static.atlasacademy.io/JP/Audio/ChrVoice_700900/0_S010.mp3',
    )
    expect(loader.getVoiceUrl('JP', '304300_0_X030')).toBe(
      'https://static.atlasacademy.io/JP/Audio/ChrVoice_304300/0_X030.mp3',
    )
  })

  it('plays voice, exposes voiceId telemetry, stops on [soundStopAll], and skips on instant seek', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const script = [
      '[voice 701100_0_B100]',
      '＠ダレイオス三世',
      'オオオオオオ！[k]',
      '[soundStopAll]',
      '＠マシュ',
      '静かになりました。[k]',
      'ノ[voice 9938890_0_B010]ブッ！[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0100021140'))

    await runtime.nextStep()
    expect(audio.getTelemetry().voicePlaying).toBe(true)
    expect(audio.getTelemetry().voiceId).toBe('701100_0_B100')
    expect(runtime.getState().gaps).toEqual([])

    await runtime.nextStep()
    expect(audio.getTelemetry().voicePlaying).toBe(false)
    expect(audio.getTelemetry().voiceId).toBeNull()

    // Inline [voice] inside dialogue executes cleanly with zero gaps
    await runtime.nextStep()
    expect(audio.getTelemetry().voicePlaying).toBe(true)
    expect(audio.getTelemetry().voiceId).toBe('9938890_0_B010')
    expect(runtime.getState().gaps).toEqual([])

    // Fast-forwarding past step 1 via seekToStep(2) skips step 1's voice cleanly
    await runtime.seekToStep(2)
    expect(audio.getTelemetry().voicePlaying).toBe(false)
    expect(audio.getTelemetry().voiceId).toBeNull()

    // Direct instant playVoice skips playback and returns a settled handle
    const instantHandle = await audio.playVoice(
      '701100_0_B100',
      loader.getVoiceUrl('JP', '701100_0_B100'),
      { instant: true },
    )
    await instantHandle.promise
    expect(audio.getTelemetry().voicePlaying).toBe(false)

    runtime.dispose()
    audio.dispose()
  })

  it('settles [wait voice] handle when stopVoice is called and records gap on missing ID', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const script = [
      '[voice 1100500_0_B040]',
      '[wait voice 1100500_0_B040]',
      '＠新宿のアヴェンジャー',
      '……！[k]',
      '[voice]',
      '＠マシュ',
      '欠損テスト。[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0200010210'))
    const stepPromise = runtime.nextStep()
    await Promise.resolve()
    expect(audio.getTelemetry().voiceId).toBe('1100500_0_B040')

    // Stopping voice settles [wait voice] without deadlocking
    audio.stopVoice(0)
    await stepPromise
    expect(audio.getTelemetry().voicePlaying).toBe(false)

    await runtime.nextStep()
    expect(runtime.getState().gaps.some((g) => g.command === 'voice')).toBe(true)

    runtime.dispose()
    audio.dispose()
  })
})
