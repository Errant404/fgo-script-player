import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import { parseCueSeArgs } from './cueSe.ts'

describe('[cueSe]', () => {
  it('auto-registers in the command registry', () => {
    expect(commandRegistry.has('cueSe')).toBe(true)
  })

  it('parses 2-arg, 3-arg volume, 4-arg fadeSec+volume, and rejects missing args', () => {
    expect(parseCueSeArgs(['SE_21', '21_ad1063'])).toEqual({
      cueSheet: 'SE_21',
      cueName: '21_ad1063',
      fadeSec: 0,
      volume: 1.0,
    })
    expect(parseCueSeArgs(['SE_21', '21_ad1134', '0.7'])).toEqual({
      cueSheet: 'SE_21',
      cueName: '21_ad1134',
      fadeSec: 0,
      volume: 0.7,
    })
    expect(parseCueSeArgs(['SE_21', '21_ad1079', '0'])).toEqual({
      cueSheet: 'SE_21',
      cueName: '21_ad1079',
      fadeSec: 0,
      volume: 0,
    })
    expect(parseCueSeArgs(['SE_21', '21_ad1079', '1.5', '0.3'])).toEqual({
      cueSheet: 'SE_21',
      cueName: '21_ad1079',
      fadeSec: 1.5,
      volume: 0.3,
    })
    expect(parseCueSeArgs(['Battle'])).toBeNull()
    expect(parseCueSeArgs([])).toBeNull()
  })

  it('builds Atlas Academy Audio/<cueSheet>/<cueName>.mp3 URL and integrates with [seVolume], [seStop], and rollback', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const playSpy = vi.spyOn(audio, 'playSe')
    const runtime = new ScriptRuntime(audio, loader)

    const raw = [
      '＠マシュ',
      'ステップ1。[k]',
      '[cueSe SE_21 21_ad1079 0]',
      '[seVolume 21_ad1079 1.0 0.5]',
      '＠マシュ',
      'ステップ2。[k]',
      '[seStop 21_ad1079 0.2]',
      '＠マシュ',
      'ステップ3。[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(raw, 'JP', '0300120421'))
    await runtime.nextStep()
    expect(playSpy).not.toHaveBeenCalled()

    await runtime.nextStep()
    expect(playSpy).toHaveBeenCalledTimes(1)
    expect(playSpy).toHaveBeenCalledWith(
      '21_ad1079',
      'https://static.atlasacademy.io/JP/Audio/SE_21/21_ad1079.mp3',
      expect.objectContaining({ fadeSec: 0, volume: 0, loop: true }),
    )
    expect(audio.getSeTrackVolume('21_ad1079')).toBe(0.5)
    expect(audio.getTelemetry().activeSeIds).toContain('21_ad1079')

    await runtime.nextStep()
    expect(runtime.getState().gaps).toHaveLength(0)

    // Rollback to step 1 clears active SE deterministically
    await runtime.prevStep()
    await runtime.prevStep()
    expect(runtime.getState().step).toBe(1)
    expect(audio.getTelemetry().activeSeIds).toHaveLength(0)

    audio.stopAll()
  })

  it('records a non-fatal gap when cueSheet or cueName is missing', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const raw = [
      '[cueSe]',
      '[cueSe SE_21]',
      '＠マシュ',
      'テスト。[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(raw, 'JP', 'test'))
    await runtime.nextStep()

    const gaps = runtime.getState().gaps.filter((g) => g.command === 'cueSe')
    expect(gaps).toHaveLength(2)

    audio.stopAll()
  })
})
