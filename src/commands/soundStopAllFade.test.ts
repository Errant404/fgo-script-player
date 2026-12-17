import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import { parseSoundStopAllFadeArgs } from './soundStopAllFade.ts'

describe('[soundStopAllFade] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('soundStopAllFade')).toBe(true)
    const handler = commandRegistry.get('soundStopAllFade')
    expect(handler?.name).toBe('soundStopAllFade')
  })

  it('parses valid 0-arg and 1-arg durations and rejects invalid values', () => {
    expect(parseSoundStopAllFadeArgs([])).toEqual({ fadeSec: 0 })
    expect(parseSoundStopAllFadeArgs(['0'])).toEqual({ fadeSec: 0 })
    expect(parseSoundStopAllFadeArgs(['0.4'])).toEqual({ fadeSec: 0.4 })
    expect(parseSoundStopAllFadeArgs(['0,7'])).toEqual({ fadeSec: 0.7 })
    expect(parseSoundStopAllFadeArgs(['3.0'])).toEqual({ fadeSec: 3 })
    expect(parseSoundStopAllFadeArgs(['12.5'])).toEqual({ fadeSec: 12.5 })
    expect(parseSoundStopAllFadeArgs(['-1'])).toBeNull()
    expect(parseSoundStopAllFadeArgs(['abc'])).toBeNull()
    expect(parseSoundStopAllFadeArgs(['0.4sec'])).toBeNull()
  })

  it('fades out active BGM, SE, and voice channels and increments stopAllCount', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const stopAllFadeSpy = vi.spyOn(audio, 'stopAllFade')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '＄03-00-09-07-2-0',
      '[bgm BGM_EVENT_80 0.1]',
      '[se ad5]',
      '＠ダ・ヴィンチ',
      'テスト',
      '[k]',
      '[soundStopAllFade 0.7]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0300090720'))
    const s1 = await runtime.nextStep()
    expect(s1.pauseReason).toBe('k')
    expect(s1.audio.bgm?.name).toBe('BGM_EVENT_80')
    expect(s1.audio.seCount).toBe(1)

    await audio.playVoice('v1', 'https://static.atlasacademy.io/JP/Audio/Voice/v1.mp3')
    expect(audio.getTelemetry().voicePlaying).toBe(true)
    const countBefore = audio.getTelemetry().stopAllCount

    const s2 = await runtime.nextStep()
    expect(s2.pauseReason).toBe('end')
    expect(stopAllFadeSpy).toHaveBeenCalledWith(0.7)
    expect(s2.audio.bgm).toBeNull()
    expect(s2.audio.seCount).toBe(0)
    expect(s2.audio.voicePlaying).toBe(false)
    expect(s2.audio.stopAllCount).toBe(countBefore + 1)
    expect(s2.gaps.filter((g) => g.command === 'soundStopAllFade')).toHaveLength(0)

    runtime.dispose()
    audio.dispose()
  })

  it('snaps fadeSec to 0 during instant seek and supports deterministic prevStep rollback', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const stopAllFadeSpy = vi.spyOn(audio, 'stopAllFade')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '＄04-00-03-01-1-0',
      '[bgm BGM_EVENT_156 0.1]',
      '[se ad5]',
      'Step 1',
      '[k]',
      '[soundStopAllFade 2.0]',
      'Step 2',
      '[k]',
      'Step 3',
      '[k]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0400030110'))

    const s3 = await runtime.seekToStep(3)
    expect(s3.step).toBe(3)
    expect(stopAllFadeSpy).toHaveBeenCalledWith(0)
    expect(s3.audio.bgm).toBeNull()
    expect(s3.audio.seCount).toBe(0)

    const s1 = await runtime.seekToStep(1)
    expect(s1.step).toBe(1)
    expect(s1.audio.bgm?.name).toBe('BGM_EVENT_156')

    runtime.dispose()
    audio.dispose()
  })

  it('records a non-fatal gap on invalid duration without throwing', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = ['[soundStopAllFade invalid]', '[end]'].join('\n')
    runtime.loadParsedScript(parseScript(sample, 'JP', 'test'))

    const state = await runtime.nextStep()
    expect(state.pauseReason).toBe('end')
    const gaps = state.gaps.filter((g) => g.command === 'soundStopAllFade')
    expect(gaps).toHaveLength(1)

    runtime.dispose()
    audio.dispose()
  })
})
