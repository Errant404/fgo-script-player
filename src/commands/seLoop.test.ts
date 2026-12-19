import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'

describe('[seLoop] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('seLoop')).toBe(true)
    expect(commandRegistry.get('seLoop')?.name).toBe('seLoop')
  })

  it('starts a looping SE that persists across steps until [seStop] or [soundStopAll]', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const playSpy = vi.spyOn(audio, 'playSe')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '[seLoop ad84]',
      '＠マシュ',
      '轟音が鳴り続けています！',
      '[k]',
      '＠Dr.ロマン',
      'まだ止まらないぞ！',
      '[k]',
      '[seStop ad84 0.5]',
      '＠マシュ',
      '止まりました。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100051630'))

    const s1 = await runtime.nextStep()
    expect(playSpy).toHaveBeenCalledWith(
      'ad84',
      'https://static.atlasacademy.io/JP/Audio/SE/ad84.mp3',
      { fadeSec: 0, volume: 1.0, loop: true, instant: false },
    )
    expect(s1.audio.seCount).toBe(1)
    expect(s1.audio.activeSeIds).toEqual(['ad84'])

    // Persists across the next step
    const s2 = await runtime.nextStep()
    expect(s2.audio.seCount).toBe(1)
    expect(s2.audio.activeSeIds).toEqual(['ad84'])

    // Stopped cleanly by [seStop ad84 0.5]
    const s3 = await runtime.nextStep()
    expect(s3.audio.seCount).toBe(0)
    expect(s3.audio.activeSeIds).toEqual([])

    // Rolling back to step 2 restores the looping SE deterministically
    const rb2 = await runtime.prevStep()
    expect(rb2.audio.seCount).toBe(1)
    expect(rb2.audio.activeSeIds).toEqual(['ad84'])

    runtime.dispose()
    audio.dispose()
  })

  it('deduplicates repeated [seLoop] for the same ID while allowing concurrent distinct loops', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '[seLoop bac8]',
      '[seLoop bac9]',
      '[k]',
      '[seLoop bac8]',
      '[k]',
      '[soundStopAll]',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100052231'))

    const s1 = await runtime.nextStep()
    expect(s1.audio.seCount).toBe(2)
    expect(s1.audio.activeSeIds).toEqual(['bac8', 'bac9'])

    // Re-issuing [seLoop bac8] replaces existing bac8 without stacking a 3rd track
    const s2 = await runtime.nextStep()
    expect(s2.audio.seCount).toBe(2)
    expect(s2.audio.activeSeIds).toEqual(['bac9', 'bac8'])

    const s3 = await runtime.nextStep()
    expect(s3.audio.seCount).toBe(0)
    expect(s3.audio.activeSeIds).toEqual([])

    runtime.dispose()
    audio.dispose()
  })

  it('supports inline [seLoop], optional fade/volume args, and records invalid args as non-fatal gaps', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const playSpy = vi.spyOn(audio, 'playSe')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '＠フォウ',
      '……[seLoop ad14]フォウ！？',
      '[k]',
      '[seLoop ad311 0.5 0.6]',
      '[k]',
      '[seLoop]',
      '[seLoop 1.0]',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '9190020120'))

    const s1 = await runtime.nextStep()
    expect(s1.dialogue.rawText).toBe('……フォウ！？')
    expect(s1.audio.activeSeIds).toEqual(['ad14'])

    const s2 = await runtime.nextStep()
    expect(playSpy).toHaveBeenLastCalledWith(
      'ad311',
      'https://static.atlasacademy.io/JP/Audio/SE/ad311.mp3',
      { fadeSec: 0.5, volume: 0.6, loop: true, instant: false },
    )
    expect(s2.audio.activeSeIds).toEqual(['ad14', 'ad311'])

    const s3 = await runtime.nextStep()
    expect(s3.gaps.filter((g) => g.command === 'seLoop')).toHaveLength(2)

    runtime.dispose()
    audio.dispose()
  })
})
