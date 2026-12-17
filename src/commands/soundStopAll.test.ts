import { describe, expect, it } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'

describe('[soundStopAll] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('soundStopAll')).toBe(true)
    const handler = commandRegistry.get('soundStopAll')
    expect(handler?.name).toBe('soundStopAll')
  })

  it('stops active BGM, SE, and voice channels and increments stopAllCount', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    await audio.playBgm('BGM_EVENT_2', 0, 1.0, { instant: true })
    await audio.playSe('ad1', 'https://static.atlasacademy.io/JP/Audio/SE/ad1.mp3', {
      loop: true,
    })
    await audio.playVoice('v1', 'https://static.atlasacademy.io/JP/Audio/Voice/v1.mp3')

    expect(audio.getBgmState()?.name).toBe('BGM_EVENT_2')
    expect(audio.getTelemetry().seCount).toBe(1)
    expect(audio.getTelemetry().voicePlaying).toBe(true)

    const parsed = parseScript('[soundStopAll]\n', 'JP', '0100000010')
    runtime.loadParsedScript(parsed)
    const countBeforeStep = audio.getTelemetry().stopAllCount

    // Re-start audio after loadParsedScript's reset, then execute step 1 ([soundStopAll])
    await audio.playBgm('BGM_EVENT_2', 0, 1.0, { instant: true })
    await audio.playSe('ad1', 'https://static.atlasacademy.io/JP/Audio/SE/ad1.mp3')
    await audio.playVoice('v1', 'https://static.atlasacademy.io/JP/Audio/Voice/v1.mp3')

    const state = await runtime.nextStep()
    expect(state.step).toBe(1)
    expect(state.pauseReason).toBe('cmd:soundStopAll')
    expect(state.audio.bgm).toBeNull()
    expect(state.audio.seCount).toBe(0)
    expect(state.audio.voicePlaying).toBe(false)
    expect(state.audio.masterRms).toBe(0)
    expect(state.audio.masterPeak).toBe(0)
    expect(state.audio.stopAllCount).toBe(countBeforeStep + 1)

    runtime.dispose()
    audio.dispose()
  })

  it('handles opening and closing [soundStopAll] in a real JP script structure', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '＄01-00-00-00-1-0',
      '',
      '[soundStopAll]',
      '[bgm BGM_EVENT_2 0.1]',
      '＠[51d4ff]アナウンス[-]',
      '[51d4ff]ようこそ[-]',
      '[k]',
      '[soundStopAll]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100000010'))
    const initialStopAllCount = audio.getTelemetry().stopAllCount

    const states = []
    let current = await runtime.nextStep()
    states.push(current)
    while (current.pauseReason !== 'end' && states.length < 10) {
      current = await runtime.nextStep()
      states.push(current)
    }

    expect(states.some((s) => s.dialogue.visible)).toBe(true)
    expect(current.audio.bgm).toBeNull()
    expect(current.audio.stopAllCount).toBe(initialStopAllCount + 2)

    runtime.dispose()
    audio.dispose()
  })
})
