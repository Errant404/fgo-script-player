import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import { parseBgmStopArgs } from './bgmStop.ts'

describe('[bgmStop] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('bgmStop')).toBe(true)
    expect(commandRegistry.get('bgmStop')?.name).toBe('bgmStop')
  })

  it('parses 0-arg, 1-arg, 2-arg, zero-duration, and long-duration forms', () => {
    expect(parseBgmStopArgs([])).toEqual({ name: null, fadeSec: 0 })
    expect(parseBgmStopArgs(['BGM_EVENT_2'])).toEqual({
      name: 'BGM_EVENT_2',
      fadeSec: 0,
    })
    expect(parseBgmStopArgs(['BGM_EVENT_3', '1.5'])).toEqual({
      name: 'BGM_EVENT_3',
      fadeSec: 1.5,
    })
    expect(parseBgmStopArgs(['BGM_EVENT_251', '0'])).toEqual({
      name: 'BGM_EVENT_251',
      fadeSec: 0,
    })
    expect(parseBgmStopArgs(['BGM_EVENT_2', '10.0'])).toEqual({
      name: 'BGM_EVENT_2',
      fadeSec: 10.0,
    })
    expect(parseBgmStopArgs(['BGM_EVENT_2', 'abc'])).toBeNull()
  })

  it('stops active BGM even when bgmId does not match active track (JP/0100000010:L68)', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const stopSpy = vi.spyOn(audio, 'stopBgm')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '[bgm BGM_EVENT_2 0.1]',
      '＠アナウンス',
      'ようこそ。',
      '[k]',
      '[bgmStop BGM_EVENT_3 0.4]',
      '＠アナウンス',
      '完了。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100000010'))

    const s1 = await runtime.nextStep()
    expect(s1.audio.bgm?.name).toBe('BGM_EVENT_2')

    const s2 = await runtime.nextStep()
    expect(stopSpy).toHaveBeenCalledWith(0.4)
    expect(s2.audio.bgm).toBeNull()

    runtime.dispose()
    audio.dispose()
  })

  it('supports inline [bgmStop] in dialogue and snaps fadeSec to 0 during instant seek', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const stopSpy = vi.spyOn(audio, 'stopBgm')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '[bgm BGM_EVENT_11 0.1]',
      '＠ダ・ヴィンチ',
      'あそこまで行けば[bgmStop BGM_EVENT_11 0.7]とりあえず落ち着[line 3]',
      '[k]',
      '[bgm BGM_EVENT_2 0.1]',
      '＠マシュ',
      '先輩！',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100060210'))

    // Seek directly to step 2: step 1's inline [bgmStop] runs with instant=true -> fadeSec=0
    const s2 = await runtime.seekToStep(2)
    expect(s2.step).toBe(2)
    expect(stopSpy).toHaveBeenCalledWith(0)
    expect(s2.audio.bgm?.name).toBe('BGM_EVENT_2')

    runtime.dispose()
    audio.dispose()
  })

  it('records a gap without throwing when duration is non-numeric', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = ['[bgmStop BGM_EVENT_2 nope]', '[k]'].join('\n')
    runtime.loadParsedScript(parseScript(sample, 'JP', '0100000010'))

    const state = await runtime.nextStep()
    expect(state.gaps).toHaveLength(1)
    expect(state.gaps[0].command).toBe('bgmStop')

    runtime.dispose()
    audio.dispose()
  })
})
