import { describe, expect, it } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import { parseWtDuration } from './wt.ts'

describe('[wt] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('wt')).toBe(true)
    expect(commandRegistry.get('wt')?.name).toBe('wt')
  })

  it('parses standard floats, trailing-dot floats, comma-decimal typos, zero, and rejects invalid args', () => {
    expect(parseWtDuration(['0.4'])).toEqual({ ok: true, durationSec: 0.4 })
    expect(parseWtDuration(['1'])).toEqual({ ok: true, durationSec: 1 })
    expect(parseWtDuration(['131.0'])).toEqual({ ok: true, durationSec: 131 })
    expect(parseWtDuration(['1.'])).toEqual({ ok: true, durationSec: 1 })
    expect(parseWtDuration(['0.'])).toEqual({ ok: true, durationSec: 0 })
    expect(parseWtDuration(['0,3'])).toEqual({ ok: true, durationSec: 0.3 })
    expect(parseWtDuration(['1,5'])).toEqual({ ok: true, durationSec: 1.5 })
    expect(parseWtDuration(['-0.5'])).toEqual({ ok: true, durationSec: 0 })

    expect(parseWtDuration([]).ok).toBe(false)
    expect(parseWtDuration(['abc']).ok).toBe(false)
  })

  it('waits real wall-clock duration in live playback and skips instantly on seekToStep', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '＠マシュ',
      '一行目。',
      '[k]',
      '[wt 0.15]',
      '＠マシュ',
      '二行目。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100000011'))
    await runtime.nextStep()

    const liveStart = performance.now()
    const s2 = await runtime.nextStep()
    const liveElapsed = performance.now() - liveStart
    expect(liveElapsed).toBeGreaterThanOrEqual(120)
    expect(s2.dialogue.rawText).toBe('二行目。')

    // Fast-forward seek past [wt 0.15] (and a much longer [wt 10.0]) completes immediately
    const longSample = [
      '[wt 10.0]',
      '＠マシュ',
      'スキップ前。',
      '[k]',
      '＠マシュ',
      'スキップ後。',
      '[k]',
    ].join('\n')
    runtime.loadParsedScript(parseScript(longSample, 'JP', '0400000110'))

    const seekStart = performance.now()
    const sought = await runtime.seekToStep(2)
    const seekElapsed = performance.now() - seekStart
    expect(seekElapsed).toBeLessThan(100)
    expect(sought.dialogue.rawText).toBe('スキップ後。')

    runtime.dispose()
    audio.dispose()
  })

  it('settles immediately when user advances (skip) or rolls back mid-wait', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '＠マシュ',
      '前。',
      '[k]',
      '[wt 5.0]',
      '＠マシュ',
      '後。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0300000110'))
    await runtime.nextStep()

    // Start step 2 (blocked on 5s [wt]), then call nextStep() again to skip it immediately
    const start = performance.now()
    const pending = runtime.nextStep()
    await new Promise((r) => setTimeout(r, 30))
    expect(runtime.getWaitStatus().activeChannels).toEqual([{ channel: 'wt' }])
    const skipped = await runtime.nextStep()
    await pending
    const elapsed = performance.now() - start

    expect(elapsed).toBeLessThan(500)
    expect(skipped.dialogue.rawText).toBe('後。')
    expect(runtime.getWaitStatus().activeChannels).toEqual([])

    // Rollback via prevStep() restores step 1 cleanly
    const rolled = await runtime.prevStep()
    expect(rolled.step).toBe(1)
    expect(rolled.dialogue.rawText).toBe('前。')

    runtime.dispose()
    audio.dispose()
  })

  it('executes inline [wt] embedded inside dialogue lines and strips tags from dialogue text', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '＠Dr.ロマン',
      '接触まであと３、[wt 0.05]２、[wt 0.05]１！',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100070620'))
    const start = performance.now()
    const s1 = await runtime.nextStep()
    const elapsed = performance.now() - start

    expect(elapsed).toBeGreaterThanOrEqual(80)
    expect(s1.dialogue.rawText).toBe('接触まであと３、２、１！')

    runtime.dispose()
    audio.dispose()
  })
})
