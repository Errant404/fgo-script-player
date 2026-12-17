import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import { parseSeVolumeArgs } from './seVolume.ts'

describe('[seVolume] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('seVolume')).toBe(true)
  })

  it('parses strictly 3-arg [seVolume <seId> <durationSec> <volume>] forms and rejects invalid args', () => {
    expect(parseSeVolumeArgs(['ad2', '0', '0.05'])).toEqual({
      seId: 'ad2',
      durationSec: 0,
      volume: 0.05,
    })
    expect(parseSeVolumeArgs(['ad555', '1.0', '0.7'])).toEqual({
      seId: 'ad555',
      durationSec: 1.0,
      volume: 0.7,
    })
    expect(parseSeVolumeArgs(['ad17', '-0.5', '1.5'])).toEqual({
      seId: 'ad17',
      durationSec: 0,
      volume: 1.5,
    })
    expect(parseSeVolumeArgs(['ad2', '0'])).toBeNull()
    expect(parseSeVolumeArgs(['ad2', 'bad', '0.5'])).toBeNull()
    expect(parseSeVolumeArgs([])).toBeNull()
  })

  it('updates active SE track gain, restores prior gain on prevStep rollback, and stays idempotent on inactive SE', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const setVolSpy = vi.spyOn(audio, 'setSeTrackVolume')
    const runtime = new ScriptRuntime(audio, loader)

    const script = [
      '[seLoop ad555]',
      '[seVolume ad555 0 0.8]',
      '＠マシュ',
      '吹雪が強い。',
      '[k]',
      '[seVolume ad555 1.0 0.2]',
      '[seVolume nonexistent 0 0.5]',
      '＠マシュ',
      '少し弱まりました。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0300010210'))
    const s1 = await runtime.nextStep()
    expect(s1.gaps).toHaveLength(0)
    expect(audio.getSeTrackVolume('ad555')).toBeCloseTo(0.8)

    const s2 = await runtime.nextStep()
    expect(s2.gaps).toHaveLength(0)
    expect(audio.getSeTrackVolume('ad555')).toBeCloseTo(0.2)
    expect(setVolSpy).toHaveBeenCalledWith('ad555', 0.2, 1.0, false)

    // Rollback restores step 1 volume (0.8) cleanly
    await runtime.prevStep()
    expect(audio.getSeTrackVolume('ad555')).toBeCloseTo(0.8)

    runtime.dispose()
    audio.dispose()
  })

  it('records non-fatal gaps on missing or non-numeric arguments', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const script = [
      '[seVolume ad2]',
      '[seVolume]',
      '＠マシュ',
      'テスト。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0100070110'))
    const st = await runtime.nextStep()
    expect(st.gaps.filter((g) => g.command === 'seVolume')).toHaveLength(2)

    runtime.dispose()
    audio.dispose()
  })
})
