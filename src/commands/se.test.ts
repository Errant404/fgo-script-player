import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import { parseSeArgs } from './se.ts'

describe('[se] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('se')).toBe(true)
    expect(commandRegistry.get('se')?.name).toBe('se')
  })

  it('parses 1-arg, 2-arg, 3-arg, and rejects missing or numeric-only typos', () => {
    expect(parseSeArgs([])).toBeNull()
    expect(parseSeArgs(['1.0'])).toBeNull()
    expect(parseSeArgs(['0.4'])).toBeNull()
    expect(parseSeArgs(['ad1'])).toEqual({ seId: 'ad1', fadeSec: 0, volume: 1.0 })
    expect(parseSeArgs(['ad54', '0.5'])).toEqual({
      seId: 'ad54',
      fadeSec: 0.5,
      volume: 1.0,
    })
    expect(parseSeArgs(['ad702', '0', '0.3'])).toEqual({
      seId: 'ad702',
      fadeSec: 0,
      volume: 0.3,
    })
    expect(parseSeArgs(['ad889', '0', '0'])).toEqual({
      seId: 'ad889',
      fadeSec: 0,
      volume: 0,
    })
    expect(parseSeArgs(['ade393', '1.0', '1.5'])).toEqual({
      seId: 'ade393',
      fadeSec: 1.0,
      volume: 1.5,
    })
  })

  it('routes Atlas Academy SE URLs across SE, Battle, ResidentSE, and year folders', () => {
    const loader = new AssetLoader()
    expect(loader.getSeUrl('JP', 'ad1')).toBe(
      'https://static.atlasacademy.io/JP/Audio/SE/ad1.mp3',
    )
    expect(loader.getSeUrl('JP', 'ade25')).toBe(
      'https://static.atlasacademy.io/JP/Audio/SE/ade25.mp3',
    )
    expect(loader.getSeUrl('JP', 'adm14')).toBe(
      'https://static.atlasacademy.io/JP/Audio/SE/adm14.mp3',
    )
    expect(loader.getSeUrl('JP', 'bac8')).toBe(
      'https://static.atlasacademy.io/JP/Audio/Battle/bac8.mp3',
    )
    expect(loader.getSeUrl('JP', 'bas2')).toBe(
      'https://static.atlasacademy.io/JP/Audio/Battle/bas2.mp3',
    )
    expect(loader.getSeUrl('JP', 'ba5')).toBe(
      'https://static.atlasacademy.io/JP/Audio/Battle/ba5.mp3',
    )
    expect(loader.getSeUrl('JP', 'ar48')).toBe(
      'https://static.atlasacademy.io/JP/Audio/ResidentSE/ar48.mp3',
    )
    expect(loader.getSeUrl('JP', 'co9')).toBe(
      'https://static.atlasacademy.io/JP/Audio/ResidentSE/co9.mp3',
    )
    expect(loader.getSeUrl('JP', 'su2')).toBe(
      'https://static.atlasacademy.io/JP/Audio/ResidentSE/su2.mp3',
    )
    expect(loader.getSeUrl('JP', 'wo1')).toBe(
      'https://static.atlasacademy.io/JP/Audio/ResidentSE/wo1.mp3',
    )
    expect(loader.getSeUrl('JP', '21_ad1074')).toBe(
      'https://static.atlasacademy.io/JP/Audio/SE_21/21_ad1074.mp3',
    )
    expect(loader.getSeUrl('JP', '23_ad1304')).toBe(
      'https://static.atlasacademy.io/JP/Audio/SE_23/23_ad1304.mp3',
    )
    expect(loader.getSeUrl('JP', '24_ad1418')).toBe(
      'https://static.atlasacademy.io/JP/Audio/SE_24/24_ad1418.mp3',
    )
  })

  it('plays overlapping SE instances and stops all on [soundStopAll]', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const playSpy = vi.spyOn(audio, 'playSe')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '[se ad702]',
      '[k]',
      '[se ad702 0 0.3]',
      '[k]',
      '[se bac8]',
      '[k]',
      '[soundStopAll]',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0300021640'))

    const s1 = await runtime.nextStep()
    expect(s1.audio.seCount).toBe(1)
    expect(s1.audio.activeSeIds).toEqual(['ad702'])

    const s2 = await runtime.nextStep()
    expect(s2.audio.seCount).toBe(2)
    expect(s2.audio.activeSeIds).toEqual(['ad702', 'ad702'])
    expect(playSpy).toHaveBeenNthCalledWith(
      2,
      'ad702',
      'https://static.atlasacademy.io/JP/Audio/SE/ad702.mp3',
      { fadeSec: 0, volume: 0.3, instant: false },
    )

    const s3 = await runtime.nextStep()
    expect(s3.audio.seCount).toBe(3)
    expect(s3.audio.activeSeIds).toEqual(['ad702', 'ad702', 'bac8'])

    const s4 = await runtime.nextStep()
    expect(s4.audio.seCount).toBe(0)
    expect(s4.audio.activeSeIds).toEqual([])

    runtime.dispose()
    audio.dispose()
  })

  it('executes inline [se] inside dialogue, skips one-shot SE during seek, and records typos as gaps', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const playSpy = vi.spyOn(audio, 'playSe')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '[se ad1]',
      '[k]',
      '＠ジャンヌ・オルタ',
      'えいっ。[se ade25]',
      '[k]',
      '[se 1.0]',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0200011811'))

    // Seek to step 2: step 1 ([se ad1]) runs with instant=true (skipped), step 2 runs live
    const s2 = await runtime.seekToStep(2)
    expect(playSpy).toHaveBeenCalledTimes(1)
    expect(playSpy).toHaveBeenCalledWith(
      'ade25',
      'https://static.atlasacademy.io/JP/Audio/SE/ade25.mp3',
      { fadeSec: 0, volume: 1.0, instant: false },
    )
    expect(s2.dialogue.rawText).toBe('えいっ。')

    const s3 = await runtime.nextStep()
    expect(s3.gaps.some((g) => g.command === 'se' && g.raw === '[se 1.0]')).toBe(true)

    runtime.dispose()
    audio.dispose()
  })
})
