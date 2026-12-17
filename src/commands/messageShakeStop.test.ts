import { describe, expect, it } from 'vitest'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import './index.ts'

describe('[messageShakeStop]', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('messageShakeStop')).toBe(true)
    expect(commandRegistry.get('messageShakeStop')?.name).toBe('messageShakeStop')
  })

  it('stops an active indefinite [messageShake], is idempotent when idle, and restores cleanly on rollback', async () => {
    const raw = [
      '＠坂田金時',
      '[messageShake 0.05 3 3 0]天下無双、ゴールデンスパークだ！！',
      '[k]',
      '[messageShakeStop]',
      '＠坂田金時',
      '静まったぜ。',
      '[k]',
      '[messageShakeStop]',
      '＠坂田金時',
      '念のためもう一度止めても問題ない。',
      '[k]',
    ].join('\n')

    const loader = new AssetLoader()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader)
    runtime.loadParsedScript(parseScript(raw, 'JP', '0100080710'))

    const s1 = await runtime.nextStep()
    expect(s1.dialogue.shake).toMatchObject({
      active: true,
      cycleSec: 0.05,
      xAmp: 3,
      yAmp: 3,
      durationSec: 0,
    })

    const s2 = await runtime.nextStep()
    expect(s2.dialogue.shake).toBeNull()
    expect(s2.gaps.filter((g) => g.command === 'messageShakeStop')).toHaveLength(0)

    // Idempotent when already stopped
    const s3 = await runtime.nextStep()
    expect(s3.dialogue.shake).toBeNull()

    // Rollback to step 1 restores active indefinite shake
    const rb1 = await runtime.seekToStep(1)
    expect(rb1.dialogue.shake).toMatchObject({
      active: true,
      cycleSec: 0.05,
      xAmp: 3,
      yAmp: 3,
      durationSec: 0,
    })
  })

  it('handles inline [messageShakeStop] mid-dialogue without recording gaps', async () => {
    const raw = [
      '＠イヴァン雷帝',
      'お[messageShake 0.05 5 5 0]、おお。[r]おおおおおお。[messageShakeStop]',
      '[k]',
    ].join('\n')

    const loader = new AssetLoader()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader)
    runtime.loadParsedScript(parseScript(raw, 'JP', '0300012210'))

    const s1 = await runtime.nextStep()
    expect(s1.dialogue.shake).toBeNull()
    expect(s1.dialogue.rawText).toContain('おおおおおお。')
    expect(s1.gaps.filter((g) => g.command === 'messageShakeStop')).toHaveLength(0)
  })
})
