import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import { parseTVoiceArgs } from './tVoice.ts'

describe('[tVoice] command', () => {
  it('parses 2-arg and 3-arg volume forms and rejects invalid arguments', () => {
    expect(parseTVoiceArgs(['ChrVoice_1100200', '0_T010'])).toEqual({
      cueSheet: 'ChrVoice_1100200',
      cueName: '0_T010',
    })
    expect(parseTVoiceArgs(['ChrVoice_7100100', '0_T010', '0.4'])).toEqual({
      cueSheet: 'ChrVoice_7100100',
      cueName: '0_T010',
      volume: 0.4,
    })
    expect(parseTVoiceArgs([])).toBeNull()
    expect(parseTVoiceArgs(['ChrVoice_1100200'])).toBeNull()
    expect(parseTVoiceArgs(['ChrVoice_7100100', '0_T010', '-0.5'])).toBeNull()
    expect(parseTVoiceArgs(['ChrVoice_7100100', '0_T010', 'loud'])).toBeNull()
  })

  it('plays standalone and inline [tVoice] via AudioEngine.playVoice and supports [wait tVoice]', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const playSpy = vi.spyOn(audio, 'playVoice')
    const runtime = new ScriptRuntime(audio, loader)

    const raw = [
      '[tVoice ChrVoice_1100200 0_T010]',
      '＠エドモン',
      '俺の名を呼べ。[k]',
      '[tVoice ChrVoice_7100100 0_T010 0.4]',
      '＠ジャンヌ・オルタ',
      '[line 6][tVoice ChrVoice_1100300 0_T010]負けんじゃないわよ。[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(raw, 'JP', '0400032540'))
    await runtime.nextStep()

    expect(playSpy).toHaveBeenCalledWith(
      'ChrVoice_1100200/0_T010',
      'https://static.atlasacademy.io/JP/Audio/ChrVoice_1100200/0_T010.mp3',
      { instant: false },
    )
    expect(audio.getTelemetry().voiceId).toBe('ChrVoice_1100200/0_T010')
    expect(runtime.getState().gaps).toHaveLength(0)

    await runtime.nextStep()
    expect(playSpy).toHaveBeenCalledWith(
      'ChrVoice_7100100/0_T010',
      'https://static.atlasacademy.io/JP/Audio/ChrVoice_7100100/0_T010.mp3',
      { volume: 0.4, instant: false },
    )
    expect(playSpy).toHaveBeenCalledWith(
      'ChrVoice_1100300/0_T010',
      'https://static.atlasacademy.io/JP/Audio/ChrVoice_1100300/0_T010.mp3',
      { instant: false },
    )
    expect(audio.getTelemetry().voiceId).toBe('ChrVoice_1100300/0_T010')
    expect(runtime.getState().dialogue.rawText).toBe('[line 6]負けんじゃないわよ。')
    expect(runtime.getState().gaps).toHaveLength(0)

    // Rollback via prevStep() from step 2 -> step 1 replays step 1's voice cleanly
    playSpy.mockClear()
    await runtime.prevStep()
    expect(runtime.getState().step).toBe(1)
    expect(audio.getTelemetry().voiceId).toBe('ChrVoice_1100200/0_T010')
    expect(playSpy).toHaveBeenCalledWith(
      'ChrVoice_1100200/0_T010',
      'https://static.atlasacademy.io/JP/Audio/ChrVoice_1100200/0_T010.mp3',
      { instant: false },
    )

    // Fast-forward seekToStep(2) skips step 1 with instant: true
    playSpy.mockClear()
    await runtime.seekToStep(2)
    expect(playSpy).toHaveBeenCalledWith(
      'ChrVoice_1100200/0_T010',
      'https://static.atlasacademy.io/JP/Audio/ChrVoice_1100200/0_T010.mp3',
      { instant: true },
    )

    audio.stopAll()
  })

  it('registers wait handle on tVoice channel so [wait tVoice] awaits and settles cleanly', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const raw = [
      '[tVoice ChrVoice_9800300 0_T010]',
      '[wait tVoice]',
      '[tVoice ChrVoice_7100100 0_T030]',
      '[wait voice 7100100_0_T030]',
      '＠マシュ',
      '完了。[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(raw, 'JP', '0500010010'))
    const stepPromise = runtime.nextStep()
    await Promise.resolve()
    await Promise.resolve()

    // While waiting on [wait tVoice], first voice is active
    expect(audio.getTelemetry().voiceId).toBe('ChrVoice_9800300/0_T010')
    audio.stopVoice(0)
    await new Promise((resolve) => setTimeout(resolve, 0))

    // Now waiting on [wait voice 7100100_0_T030] for second voice
    expect(audio.getTelemetry().voiceId).toBe('ChrVoice_7100100/0_T030')
    audio.stopVoice(0)
    await stepPromise

    expect(runtime.getState().step).toBe(1)
    expect(runtime.getState().dialogue.rawText).toBe('完了。')
    expect(runtime.getState().gaps).toHaveLength(0)

    audio.stopAll()
  })

  it('records a non-fatal gap when arguments are missing or malformed', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const raw = [
      '[tVoice ChrVoice_1100200]',
      '[tVoice ChrVoice_1100200 0_T010 -1]',
      '＠マシュ',
      '続行。[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(raw, 'JP', '0400032540'))
    await runtime.nextStep()

    expect(runtime.getState().step).toBe(1)
    expect(runtime.getState().gaps).toHaveLength(2)
    expect(runtime.getState().gaps[0]?.command).toBe('tVoice')
    expect(runtime.getState().gaps[1]?.command).toBe('tVoice')

    audio.stopAll()
  })
})
