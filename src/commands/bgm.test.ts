import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import { parseBgmArgs } from './bgm.ts'

describe('[bgm] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('bgm')).toBe(true)
    const handler = commandRegistry.get('bgm')
    expect(handler?.name).toBe('bgm')
  })

  it('parses 1-arg, 2-arg, 3-arg, trailing-dot, zero, and boosted volume forms', () => {
    expect(parseBgmArgs([])).toBeNull()
    expect(parseBgmArgs(['BGM_EVENT_24'])).toEqual({
      name: 'BGM_EVENT_24',
      fadeSec: 0,
      volume: 1.0,
    })
    expect(parseBgmArgs(['BGM_EVENT_2', '0.1'])).toEqual({
      name: 'BGM_EVENT_2',
      fadeSec: 0.1,
      volume: 1.0,
    })
    expect(parseBgmArgs(['BGM_EVENT_3', '0.'])).toEqual({
      name: 'BGM_EVENT_3',
      fadeSec: 0,
      volume: 1.0,
    })
    expect(parseBgmArgs(['BGM_EVENT_81', '3.0', '0.'])).toEqual({
      name: 'BGM_EVENT_81',
      fadeSec: 3.0,
      volume: 0,
    })
    expect(parseBgmArgs(['BGM_EVENT_98', '6.5'])).toEqual({
      name: 'BGM_EVENT_98',
      fadeSec: 6.5,
      volume: 1.0,
    })
    expect(parseBgmArgs(['BGM_BATTLE_174', '0.7', '2.0'])).toEqual({
      name: 'BGM_BATTLE_174',
      fadeSec: 0.7,
      volume: 2.0,
    })
  })

  it('plays 1-arg, 2-arg, and 3-arg [bgm] and handles same-BGM volume ramp without stopping', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const playSpy = vi.spyOn(audio, 'playBgm')
    const stopSpy = vi.spyOn(audio, 'stopBgm')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '[bgm BGM_EVENT_24]',
      '[k]',
      '[bgm BGM_EVENT_11 1.0 0.5]',
      '[k]',
      '[bgm BGM_EVENT_11 1.0 1.0]',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0400030310'))
    stopSpy.mockClear()

    // Step 1: 1-arg immediate start
    const s1 = await runtime.nextStep()
    expect(s1.audio.bgm?.name).toBe('BGM_EVENT_24')
    expect(s1.audio.bgm?.targetGain).toBe(1.0)
    expect(playSpy).toHaveBeenNthCalledWith(1, 'BGM_EVENT_24', 0, 1.0, {
      instant: false,
      region: 'JP',
    })

    // Step 2: switch to different track with 3-arg ducked volume
    stopSpy.mockClear()
    const s2 = await runtime.nextStep()
    expect(s2.audio.bgm?.name).toBe('BGM_EVENT_11')
    expect(s2.audio.bgm?.targetGain).toBe(0.5)
    expect(stopSpy).toHaveBeenCalledTimes(1)

    // Step 3: same-BGM re-trigger ramps volume without stopping track
    const s3 = await runtime.nextStep()
    expect(s3.audio.bgm?.name).toBe('BGM_EVENT_11')
    expect(s3.audio.bgm?.targetGain).toBe(1.0)
    expect(stopSpy).toHaveBeenCalledTimes(1)

    runtime.dispose()
    audio.dispose()
  })

  it('executes inline dialogue [bgm ...] and strips tag from rendered text', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '＠キリシュタリア',
      'そうだね、前の私はあまりＡチームには関わって[bgm BGM_EVENT_79 0.1 0.8][r]いなかったけど……',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0300030620'))

    const state = await runtime.nextStep()
    expect(state.audio.bgm?.name).toBe('BGM_EVENT_79')
    expect(state.audio.bgm?.targetGain).toBe(0.8)
    expect(state.dialogue.rawText).toBe(
      'そうだね、前の私はあまりＡチームには関わって[r]いなかったけど……',
    )

    runtime.dispose()
    audio.dispose()
  })

  it('passes instant=true during seekToStep fast-forward and instant=false on final step', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const playSpy = vi.spyOn(audio, 'playBgm')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '[bgm BGM_EVENT_11 1.0 0.5]',
      '[k]',
      '[bgm BGM_EVENT_11 1.0 1.0]',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0400030310'))
    playSpy.mockClear()

    await runtime.seekToStep(2)
    expect(playSpy).toHaveBeenNthCalledWith(1, 'BGM_EVENT_11', 1.0, 0.5, {
      instant: true,
      region: 'JP',
    })
    expect(playSpy).toHaveBeenNthCalledWith(2, 'BGM_EVENT_11', 1.0, 1.0, {
      instant: false,
      region: 'JP',
    })

    runtime.dispose()
    audio.dispose()
  })

  it('records a gap defensively when track name is missing', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    runtime.loadParsedScript(parseScript('[bgm]\n', 'JP', 'test'))
    const state = await runtime.nextStep()
    expect(state.audio.bgm).toBeNull()
    expect(state.gaps).toHaveLength(1)
    expect(state.gaps[0].command).toBe('bgm')

    runtime.dispose()
    audio.dispose()
  })
})
