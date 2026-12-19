import { describe, expect, it } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import { PixiStage } from '../renderer/PixiStage.ts'
import { parseShakeArgs } from './shake.ts'

describe('[shake] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('shake')).toBe(true)
    expect(commandRegistry.get('shake')?.name).toBe('shake')
  })

  it('parses finite, indefinite (duration=0), zero-cycle, comma-decimal typo, and invalid args', () => {
    expect(parseShakeArgs([])).toBeNull()
    expect(parseShakeArgs(['0.05', '0', '10'])).toBeNull()
    expect(parseShakeArgs(['0.05', '0', '10', '0.5'])).toEqual({
      cycleSec: 0.05,
      xAmp: 0,
      yAmp: 10,
      durationSec: 0.5,
    })
    expect(parseShakeArgs(['0.05', '0', '2', '0'])).toEqual({
      cycleSec: 0.05,
      xAmp: 0,
      yAmp: 2,
      durationSec: 0,
    })
    expect(parseShakeArgs(['0.03', '3', '2', '2,0'])).toEqual({
      cycleSec: 0.03,
      xAmp: 3,
      yAmp: 2,
      durationSec: 2,
    })
    expect(parseShakeArgs(['0.05', '-1', '4', '0.5'])).toBeNull()
  })

  it('oscillates backgroundLayer & characterLayer and restores (0, 0) on completion or settle', async () => {
    const stage = new PixiStage()
    const handle = stage.startShake({
      cycleSec: 0.05,
      xAmp: 7,
      yAmp: 10,
      durationSec: 0.5,
      instant: false,
    })

    expect(stage.getShakeState().active).toBe(true)
    expect(stage.backgroundLayer.position.x).toBe(7)
    expect(stage.backgroundLayer.position.y).toBe(10)
    expect(stage.characterLayer.position.x).toBe(7)
    expect(stage.characterLayer.position.y).toBe(10)

    // Advance internal ticker callback to verify sign flip and eventual completion
    const tick = (stage as unknown as { updateShakeTween: (dt: number) => void })
      .updateShakeTween.bind(stage)
    tick(0.06)
    expect(stage.backgroundLayer.position.x).toBe(-7)
    expect(stage.backgroundLayer.position.y).toBe(10)

    tick(0.06)
    expect(stage.backgroundLayer.position.x).toBe(7)
    expect(stage.backgroundLayer.position.y).toBe(-10)

    tick(0.5)
    await handle.promise
    expect(stage.getShakeState().active).toBe(false)
    expect(stage.backgroundLayer.position.x).toBe(0)
    expect(stage.backgroundLayer.position.y).toBe(0)
    expect(stage.characterLayer.position.x).toBe(0)
    expect(stage.characterLayer.position.y).toBe(0)

    stage.destroy()
  })

  it('supports indefinite shake (durationSec = 0) and restores (0, 0) on stopShake / clearSceneAndOverlays', async () => {
    const stage = new PixiStage()
    const handle = stage.startShake({
      cycleSec: 0.05,
      xAmp: 0,
      yAmp: 4,
      durationSec: 0,
      instant: false,
    })
    // Wait handle resolves immediately so indefinite shakes never deadlock [wait shake]
    await handle.promise
    expect(stage.getShakeState().active).toBe(true)
    expect(stage.backgroundLayer.position.y).toBe(4)

    stage.clearSceneAndOverlays()
    expect(stage.getShakeState().active).toBe(false)
    expect(stage.backgroundLayer.position.x).toBe(0)
    expect(stage.backgroundLayer.position.y).toBe(0)

    stage.destroy()
  })

  it('executes inline dialogue [shake ...], strips tag, and snaps finite shake on instant seek', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const stage = new PixiStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      '＠オルタ',
      'だま[shake 0.05 2 4 0.4]らっしゃい！',
      '[k]',
      '＠オルタ',
      '次へ',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100061010'))

    const s1 = await runtime.nextStep()
    expect(s1.dialogue.rawText).toBe('だまらっしゃい！')
    expect(s1.shake.active).toBe(true)
    expect(s1.shake.xAmp).toBe(2)
    expect(s1.shake.yAmp).toBe(4)

    // Seeking to step 2 runs step 1 with instant=true -> finite shake snapped to (0, 0)
    const s2 = await runtime.seekToStep(2)
    expect(s2.shake.active).toBe(false)
    expect(stage.backgroundLayer.position.x).toBe(0)
    expect(stage.backgroundLayer.position.y).toBe(0)

    runtime.dispose()
    stage.destroy()
    audio.dispose()
  })

  it('records a gap when [shake] arguments are malformed', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    runtime.loadParsedScript(parseScript('[shake 0.05]\n＠\nhi\n[k]', 'JP', 'test'))
    const s1 = await runtime.nextStep()
    expect(s1.gaps.some((g) => g.command === 'shake')).toBe(true)

    runtime.dispose()
    audio.dispose()
  })
})
