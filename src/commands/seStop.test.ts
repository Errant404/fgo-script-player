import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import { parseSeStopArgs } from './seStop.ts'

describe('[seStop] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('seStop')).toBe(true)
    expect(commandRegistry.get('seStop')?.name).toBe('seStop')
  })

  it('parses 0-arg, 1-arg, 2-arg, cue-style 3-arg, numeric 3-arg, and invalid args', () => {
    expect(parseSeStopArgs([])).toEqual({ seId: undefined, fadeSec: 0 })
    expect(parseSeStopArgs(['ad60'])).toEqual({ seId: 'ad60', fadeSec: 0 })
    expect(parseSeStopArgs(['ad14', '1.0'])).toEqual({ seId: 'ad14', fadeSec: 1.0 })
    expect(parseSeStopArgs(['21_ade614', '10.0'])).toEqual({ seId: '21_ade614', fadeSec: 10.0 })
    expect(parseSeStopArgs(['SE_24', '24_ade1024', '1.5'])).toEqual({
      seId: '24_ade1024',
      fadeSec: 1.5,
    })
    expect(parseSeStopArgs(['se', 'ad39', '3.5'])).toEqual({
      seId: 'ad39',
      fadeSec: 3.5,
    })
    expect(parseSeStopArgs(['ad555', '0', '1.5'])).toEqual({ seId: 'ad555', fadeSec: 0 })
    expect(parseSeStopArgs(['ad14', 'notANumber'])).toBeNull()
  })

  it('stops only the targeted SE while other overlapping SEs and BGM keep playing', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '[bgm BGM_EVENT_2 0.1]',
      '[se ad5]',
      '[se ad14]',
      '＠マシュ',
      '両方のSEが再生中',
      '[k]',
      '[seStop ad5 0.5]',
      '＠マシュ',
      'ad5だけ停止',
      '[k]',
      '[seStop nonExistent 0.5]',
      '[seStop]',
      '＠マシュ',
      'すべて停止',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100020310'))

    const s1 = await runtime.nextStep()
    expect(s1.audio.bgm?.name).toBe('BGM_EVENT_2')
    expect(s1.audio.activeSeIds).toEqual(expect.arrayContaining(['ad5', 'ad14']))
    expect(s1.audio.seCount).toBe(2)

    const s2 = await runtime.nextStep()
    expect(s2.audio.bgm?.name).toBe('BGM_EVENT_2')
    expect(s2.audio.activeSeIds).toEqual(['ad14'])
    expect(s2.audio.seCount).toBe(1)

    const s3 = await runtime.nextStep()
    expect(s3.audio.bgm?.name).toBe('BGM_EVENT_2')
    expect(s3.audio.activeSeIds).toEqual([])
    expect(s3.audio.seCount).toBe(0)

    runtime.dispose()
    audio.dispose()
  })

  it('resolves pending [wait se <seId>] handle when [seStop <seId>] fires', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const handle = await audio.playSe('ad31', loader.getSeUrl('JP', 'ad31'))

    let resolved = false
    void handle.promise.then(() => {
      resolved = true
    })

    audio.stopSe('ad31', 0)
    await handle.promise
    expect(resolved).toBe(true)
    expect(audio.getTelemetry().activeSeIds).toEqual([])

    audio.dispose()
  })

  it('executes inline dialogue [seStop], strips tag, and snaps fadeSec=0 on instant seek', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const stopSpy = vi.spyOn(audio, 'stopSe')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '＠テスト',
      '待たれよ[seStop ad60 0.4]。',
      '[k]',
      '＠テスト',
      '次へ',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100070461'))
    stopSpy.mockClear()

    const s1 = await runtime.nextStep()
    expect(s1.dialogue.rawText).toBe('待たれよ。')
    expect(stopSpy).toHaveBeenCalledWith('ad60', 0.4)

    stopSpy.mockClear()
    await runtime.seekToStep(2)
    expect(stopSpy).toHaveBeenCalledWith('ad60', 0)

    runtime.dispose()
    audio.dispose()
  })
})
