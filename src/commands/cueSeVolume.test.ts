import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import { parseCueSeVolumeArgs } from './cueSeVolume.ts'

describe('[cueSeVolume] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('cueSeVolume')).toBe(true)
  })

  it('parses strictly 3-arg [cueSeVolume <cueName> <durationSec> <volume>] forms and rejects invalid args', () => {
    expect(parseCueSeVolumeArgs(['bac512', '0', '0.4'])).toEqual({
      cueName: 'bac512',
      durationSec: 0,
      volume: 0.4,
    })
    expect(parseCueSeVolumeArgs(['22_ad1219', '1.0', '1.9'])).toEqual({
      cueName: '22_ad1219',
      durationSec: 1.0,
      volume: 1.9,
    })
    expect(parseCueSeVolumeArgs(['21_ad1079', '-0.5', '0.3'])).toEqual({
      cueName: '21_ad1079',
      durationSec: 0,
      volume: 0.3,
    })
    expect(parseCueSeVolumeArgs(['bac512', '0'])).toBeNull()
    expect(parseCueSeVolumeArgs(['bac512', 'bad', '0.5'])).toBeNull()
    expect(parseCueSeVolumeArgs([])).toBeNull()
  })

  it('updates active [cueSe] track gain, restores prior gain on prevStep rollback, and stays idempotent on inactive cue', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const setVolSpy = vi.spyOn(audio, 'setSeTrackVolume')
    const runtime = new ScriptRuntime(audio, loader)

    const script = [
      '[cueSe SE_21 21_ad1079]',
      '[cueSeVolume 21_ad1079 0 0.8]',
      '＠マシュ',
      '音が聞こえます。',
      '[k]',
      '[cueSeVolume 21_ad1079 1.0 0.2]',
      '[cueSeVolume nonexistent 0 0.5]',
      '＠マシュ',
      '少し静かになりました。',
      '[k]',
      '[cueSeStop 21_ad1079 0.5]',
      '＠マシュ',
      '止まりました。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0300120421'))
    const s1 = await runtime.nextStep()
    expect(s1.gaps).toHaveLength(0)
    expect(audio.getSeTrackVolume('21_ad1079')).toBeCloseTo(0.8)

    const s2 = await runtime.nextStep()
    expect(s2.gaps).toHaveLength(0)
    expect(audio.getSeTrackVolume('21_ad1079')).toBeCloseTo(0.2)
    expect(setVolSpy).toHaveBeenCalledWith('21_ad1079', 0.2, 1.0, false)

    // Rollback restores step 1 volume (0.8) cleanly
    await runtime.prevStep()
    expect(audio.getSeTrackVolume('21_ad1079')).toBeCloseTo(0.8)

    runtime.dispose()
    audio.dispose()
  })

  it('handles inline [cueSeVolume] inside dialogue lines and [se] tracks adjusted via [cueSeVolume]', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const script = [
      '[seLoop ad671]',
      '＠マシュ',
      '進みましょう。[cueSeVolume ad671 0 0.7]',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0300021041'))
    const s1 = await runtime.nextStep()
    expect(s1.gaps).toHaveLength(0)
    expect(audio.getSeTrackVolume('ad671')).toBeCloseTo(0.7)

    runtime.dispose()
    audio.dispose()
  })

  it('records non-fatal gaps on missing or non-numeric arguments', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const script = [
      '[cueSeVolume bac512]',
      '[cueSeVolume]',
      '＠マシュ',
      'テスト。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0300010610'))
    const st = await runtime.nextStep()
    expect(st.gaps.filter((g) => g.command === 'cueSeVolume')).toHaveLength(2)

    runtime.dispose()
    audio.dispose()
  })
})
