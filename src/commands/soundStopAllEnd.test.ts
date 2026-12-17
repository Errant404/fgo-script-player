import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'

describe('[soundStopAllEnd]', () => {
  it('auto-registers in the command registry', () => {
    expect(commandRegistry.has('soundStopAllEnd')).toBe(true)
  })

  it('silences active BGM, SE, and voice at script end and restores them on prevStep() rollback', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const raw = [
      '[bgm BGM_EVENT_2 0.1]',
      '[seLoop ad135]',
      '[voice NP_502300_1]',
      '＠マシュ',
      '最後のセリフです！[k]',
      '[soundStopAllEnd]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(raw, 'JP', '0400020111'))

    // Step 1: BGM, looping SE, and voice are all active
    await runtime.nextStep()
    const tel1 = audio.getTelemetry()
    expect(tel1.bgm?.name).toBe('BGM_EVENT_2')
    expect(tel1.activeSeIds).toContain('ad135')
    expect(tel1.voiceId).toBe('NP_502300_1')

    // Step 2: [soundStopAllEnd] + [end] silences every channel cleanly
    await runtime.nextStep()
    const tel2 = audio.getTelemetry()
    expect(tel2.bgm).toBeNull()
    expect(tel2.activeSeIds).toHaveLength(0)
    expect(tel2.voiceId).toBeNull()
    expect(runtime.getState().gaps).toHaveLength(0)

    // Rollback to step 1 restores BGM and looping SE cleanly
    await runtime.prevStep()
    expect(runtime.getState().step).toBe(1)
    expect(audio.getTelemetry().bgm?.name).toBe('BGM_EVENT_2')
    expect(audio.getTelemetry().activeSeIds).toContain('ad135')

    audio.stopAll()
  })

  it('supports optional positive fadeSec via stopAllFade and records a non-fatal gap on invalid arg', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const fadeSpy = vi.spyOn(audio, 'stopAllFade')
    const runtime = new ScriptRuntime(audio, loader)

    const raw = [
      '[soundStopAllEnd 0.5]',
      '[soundStopAllEnd invalid]',
      '＠マシュ',
      'テスト。[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(raw, 'JP', 'test'))
    await runtime.nextStep()

    expect(fadeSpy).toHaveBeenCalledTimes(1)
    expect(fadeSpy).toHaveBeenCalledWith(0.5)

    const gaps = runtime.getState().gaps.filter((g) => g.command === 'soundStopAllEnd')
    expect(gaps).toHaveLength(1)
    expect(gaps[0].raw).toBe('[soundStopAllEnd invalid]')

    audio.stopAll()
  })
})
