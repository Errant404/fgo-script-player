import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'

describe('[bgmStopEnd] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('bgmStopEnd')).toBe(true)
    expect(commandRegistry.get('bgmStopEnd')?.name).toBe('bgmStopEnd')
  })

  it('fades out active BGM at script end and restores it cleanly on prevStep rollback', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const stopSpy = vi.spyOn(audio, 'stopBgm')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '[bgm BGM_EVENT_80 0.1]',
      '＠マシュ',
      'これで任務完了です。',
      '[k]',
      '[fadeout black 0.4]',
      '[bgmStopEnd BGM_EVENT_80 0.4]',
      '[wait fade]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0400020110'))

    const s1 = await runtime.nextStep()
    expect(s1.gaps).toHaveLength(0)
    expect(s1.audio.bgm?.name).toBe('BGM_EVENT_80')

    const s2 = await runtime.nextStep()
    expect(s2.gaps).toHaveLength(0)
    expect(stopSpy).toHaveBeenCalledWith(0.4)
    expect(s2.audio.bgm).toBeNull()

    // Rollback restores BGM_EVENT_80 cleanly
    const rb = await runtime.prevStep()
    expect(rb.step).toBe(1)
    expect(rb.audio.bgm?.name).toBe('BGM_EVENT_80')

    runtime.dispose()
    audio.dispose()
  })

  it('stops active BGM even when bgmId differs and snaps fadeSec to 0 during instant seek', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const stopSpy = vi.spyOn(audio, 'stopBgm')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '[bgm BGM_BATTLE_107 0.1]',
      '＠マシュ',
      '行きます！',
      '[k]',
      '[bgmStopEnd BGM_EVENT_80 2.0]',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0400031610'))

    const s2 = await runtime.seekToStep(2)
    expect(s2.gaps).toHaveLength(0)
    expect(stopSpy).toHaveBeenCalledWith(0)
    expect(s2.audio.bgm).toBeNull()

    runtime.dispose()
    audio.dispose()
  })

  it('records a non-fatal gap when duration is non-numeric', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = ['[bgmStopEnd BGM_EVENT_80 bad]', '[k]'].join('\n')
    runtime.loadParsedScript(parseScript(sample, 'JP', '0400020110'))

    const st = await runtime.nextStep()
    expect(st.gaps.filter((g) => g.command === 'bgmStopEnd')).toHaveLength(1)

    runtime.dispose()
    audio.dispose()
  })
})
