import { describe, expect, it } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import { parseSkipArg } from './skip.ts'

describe('[skip] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('skip')).toBe(true)
    expect(commandRegistry.get('skip')?.name).toBe('skip')
  })

  it('parses true, false, ture typo, allFalse, and rejects invalid arguments', () => {
    expect(parseSkipArg(['true'])).toEqual({ ok: true, enabled: true })
    expect(parseSkipArg(['false'])).toEqual({ ok: true, enabled: false })
    expect(parseSkipArg(['ture'])).toEqual({ ok: true, enabled: true })
    expect(parseSkipArg(['allFalse'])).toEqual({ ok: true, enabled: false })

    expect(parseSkipArg([]).ok).toBe(false)
    expect(parseSkipArg(['maybe']).ok).toBe(false)
  })

  it('toggles state.skipEnabled cleanly across steps and restores on rollback', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '＠マシュ',
      'ステップ1。',
      '[k]',
      '[skip false]',
      '＠マシュ',
      'スキップ不可。',
      '[k]',
      '[skip true]',
      '＠マシュ',
      'スキップ復帰。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100082211'))
    expect(runtime.getState().skipEnabled).toBe(true)

    const s1 = await runtime.nextStep()
    expect(s1.skipEnabled).toBe(true)

    const s2 = await runtime.nextStep()
    expect(s2.skipEnabled).toBe(false)

    const s3 = await runtime.nextStep()
    expect(s3.skipEnabled).toBe(true)

    const rb2 = await runtime.prevStep()
    expect(rb2.step).toBe(2)
    expect(rb2.skipEnabled).toBe(false)

    const rb1 = await runtime.prevStep()
    expect(rb1.step).toBe(1)
    expect(rb1.skipEnabled).toBe(true)

    runtime.dispose()
    audio.dispose()
  })

  it('records a non-fatal gap for missing or invalid [skip] arguments', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '[skip]',
      '[skip unknown]',
      '＠マシュ',
      '続行。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', 'test-skip'))
    const s1 = await runtime.nextStep()
    expect(s1.skipEnabled).toBe(true)
    expect(s1.gaps.filter((g) => g.command === 'skip')).toHaveLength(2)

    runtime.dispose()
    audio.dispose()
  })
})
