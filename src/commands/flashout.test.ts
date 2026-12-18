import { describe, expect, it } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import { PixiStage } from '../renderer/PixiStage.ts'
import { parseFlashOutArgs } from './flashout.ts'

describe('[flashout] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('flashout')).toBe(true)
    expect(commandRegistry.get('flashout')?.name).toBe('flashout')
  })

  it('parses 0-arg, 1-arg durations including 0 and 4.0, and rejects non-numeric args', () => {
    expect(parseFlashOutArgs([])).toEqual({ durationSec: 0 })
    expect(parseFlashOutArgs(['0'])).toEqual({ durationSec: 0 })
    expect(parseFlashOutArgs(['0.7'])).toEqual({ durationSec: 0.7 })
    expect(parseFlashOutArgs(['1'])).toEqual({ durationSec: 1 })
    expect(parseFlashOutArgs(['4.0'])).toEqual({ durationSec: 4.0 })
    expect(parseFlashOutArgs(['invalid'])).toBeNull()
  })

  it('smoothly fades persistent [flashin] alpha to 0 without initial-frame blink and settles wait handle', async () => {
    const stage = new PixiStage()
    // Start zero-duration persistent red flash (settled at alpha = 0xAA/255 ≈ 0.667)
    stage.startFlash({
      mode: 'once',
      inSec: 0,
      outSec: 0,
      peakColor: 0xff0000,
      peakAlpha: 0x50 / 255,
      endColor: 0xff0000,
      endAlpha: 0xaa / 255,
      instant: true,
    })
    const startAlpha = stage.getFlashState().alpha
    expect(startAlpha).toBeCloseTo(0xaa / 255, 3)

    const handle = stage.stopFlash(1.0, false)
    // Frame 0 MUST preserve startAlpha (no 1-frame blink to 0)
    expect(stage.getFlashState().active).toBe(true)
    expect(stage.getFlashState().alpha).toBeCloseTo(startAlpha, 3)

    const tick = (stage as unknown as { updateFlashTween: (dt: number) => void })
      .updateFlashTween.bind(stage)
    tick(0.5)
    expect(stage.getFlashState().alpha).toBeCloseTo(startAlpha * 0.5, 2)

    tick(0.55)
    await handle.promise
    expect(stage.getFlashState().active).toBe(false)
    expect(stage.getFlashState().alpha).toBe(0)

    stage.destroy()
  })

  it('stops looping [flashin loop] cleanly and snaps to alpha=0 on instant seek', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const stage = new PixiStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      '[flashin loop 0.6 0.6 fffacd80 fffacd00]',
      '＠マシュ',
      '点滅中',
      '[k]',
      '[flashout 1.0]',
      '＠マシュ',
      '停止',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0400042350'))

    const s1 = await runtime.nextStep()
    expect(s1.flash?.active).toBe(true)
    expect(s1.flash?.mode).toBe('loop')

    // Instant seek to step 2 snaps [flashout 1.0] cleanly to alpha=0
    const s2 = await runtime.seekToStep(2)
    expect(s2.flash?.active).toBe(false)
    expect(s2.flash?.alpha).toBe(0)

    runtime.dispose()
    stage.destroy()
    audio.dispose()
  })

  it('executes inline dialogue [flashout 0.1] and strips tag from rendered text', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const stage = new PixiStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      '[flashin once 0.1 0.1 FF0000FF FF0000FF]',
      '＠テスト',
      'うっとりしてるの私！？[flashout 0.1]ハッ！',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '9404190721'))
    const s1 = await runtime.nextStep()
    expect(s1.dialogue.rawText).toBe('うっとりしてるの私！？ハッ！')

    runtime.dispose()
    stage.destroy()
    audio.dispose()
  })
})
