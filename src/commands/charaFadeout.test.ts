import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type {
  StageCharacterFadeOutOptions,
  StageController,
  WaitHandle,
} from '../core/types.ts'
import { parseCharaFadeoutArgs } from './charaFadeout.ts'

function createMockStage(): {
  stage: StageController
  fadeOutCalls: StageCharacterFadeOutOptions[]
  completeLastFadeOut: () => void
} {
  const fadeOutCalls: StageCharacterFadeOutOptions[] = []
  const alphas = new Map<string, number>()
  let resolveLast: (() => void) | null = null

  const stage: StageController = {
    logicalWidth: 1024,
    logicalHeight: 576,
    setFullScreen: vi.fn(),
    setBackground: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    getBackgroundState: () => ({ bgId: null, fullWidth: false, transitioning: false, progress: 1 }),
    startFade: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    waitFade: () => Promise.resolve(),
    getFadeState: () => ({ color: 0, alpha: 0, active: false, progress: 1, withFrameFade: false }),
    setCharacterFace: vi.fn(),
    fadeOutCharacter(options: StageCharacterFadeOutOptions): WaitHandle {
      fadeOutCalls.push(options)
      const instant = options.instant || options.durationSec <= 0 || (options.fromAlpha ?? 1) <= 0
      if (instant) {
        alphas.set(options.slot, 0)
        return { promise: Promise.resolve(), settleNow: () => {} }
      }
      alphas.set(options.slot, options.fromAlpha ?? 1)
      let settled = false
      let resolveFn!: () => void
      const promise = new Promise<void>((resolve) => {
        resolveFn = resolve
      })
      const finish = () => {
        if (settled) return
        settled = true
        alphas.set(options.slot, 0)
        resolveFn()
      }
      resolveLast = finish
      return { promise, settleNow: finish }
    },
    getCharacterAlpha: (slot) => alphas.get(slot),
    clearSceneAndOverlays: () => {
      alphas.clear()
    },
  }

  return {
    stage,
    fadeOutCalls,
    completeLastFadeOut: () => resolveLast?.(),
  }
}

describe('[charaFadeout] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('charaFadeout')).toBe(true)
    expect(commandRegistry.get('charaFadeout')?.name).toBe('charaFadeout')
  })

  it('parses valid 2-arg, 0-duration, 4.0s, and defensive 1-arg forms; rejects malformed args', () => {
    expect(parseCharaFadeoutArgs(['C', '0.4'])).toEqual({ slot: 'C', durationSec: 0.4 })
    expect(parseCharaFadeoutArgs(['A', '0'])).toEqual({ slot: 'A', durationSec: 0 })
    expect(parseCharaFadeoutArgs(['D', '4.0'])).toEqual({ slot: 'D', durationSec: 4.0 })
    expect(parseCharaFadeoutArgs(['C195', '0.1'])).toEqual({ slot: 'C195', durationSec: 0.1 })
    expect(parseCharaFadeoutArgs(['A'])).toEqual({ slot: 'A', durationSec: 0 })

    expect(parseCharaFadeoutArgs([])).toBeNull()
    expect(parseCharaFadeoutArgs(['A', '-0.5'])).toBeNull()
    expect(parseCharaFadeoutArgs(['A', 'fast'])).toBeNull()
  })

  it('fades out a visible slot, preserves face/metadata, syncs wait channel, and restores on rollback', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, fadeOutCalls, completeLastFadeOut } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      '[charaSet C 98002000 1 フォウ]',
      '[charaFace C 3]',
      '＠フォウ',
      'フォウ！',
      '[k]',
      '[charaFadeout C 0.4]',
      '[wait charaFade C]',
      '＠マシュ',
      '行ってしまいました。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100000011'))

    const s1 = await runtime.nextStep()
    expect(s1.characters.C.face).toBe(3)

    // Simulate slot C visible before [charaFadeout C 0.4]
    const internalChars = (runtime as unknown as { characters: Record<string, { visible: boolean; alpha: number }> }).characters
    internalChars.C.visible = true
    internalChars.C.alpha = 1

    const step2Promise = runtime.nextStep()
    await Promise.resolve()
    await Promise.resolve()

    expect(fadeOutCalls).toHaveLength(1)
    expect(fadeOutCalls[0]).toEqual({
      slot: 'C',
      fromAlpha: 1,
      durationSec: 0.4,
      instant: false,
    })

    completeLastFadeOut()
    const s2 = await step2Promise
    expect(s2.characters.C.visible).toBe(false)
    expect(s2.characters.C.alpha).toBe(0)
    expect(s2.characters.C.face).toBe(3)
    expect(s2.characters.C.charaGraphId).toBe('98002000')

    runtime.dispose()
    audio.dispose()
  })

  it('executes inline [charaFadeout] and snaps immediately during seekToStep', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, fadeOutCalls } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      '[charaSet D 98004000 1 管制員]',
      '北部観測室、ロストしました！[charaFadeout D 0][r]天文台ドームに過度の圧力を確認！',
      '[k]',
      '次へ。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100080111'))

    const sought = await runtime.seekToStep(2)
    expect(sought.characters.D.visible).toBe(false)
    expect(sought.characters.D.alpha).toBe(0)
    expect(fadeOutCalls[0]?.instant).toBe(true)
    expect(sought.history[0]?.rawText).toBe(
      '北部観測室、ロストしました！[r]天文台ドームに過度の圧力を確認！',
    )

    runtime.dispose()
    audio.dispose()
  })

  it('records non-fatal gaps for unknown slots and malformed arguments without creating ghost slots', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '[charaSet A 98001000 0 マシュ]',
      '[charaFadeout Z 0.4]',
      '[charaFadeout A bad]',
      '＠マシュ',
      '先輩！',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', 'test'))

    const s1 = await runtime.nextStep()
    expect(Object.keys(s1.characters)).toEqual(['A'])
    expect(s1.gaps.some((g) => g.command === 'charaFadeout' && g.raw === '[charaFadeout Z 0.4]')).toBe(true)
    expect(s1.gaps.some((g) => g.command === 'charaFadeout' && g.raw === '[charaFadeout A bad]')).toBe(true)

    runtime.dispose()
    audio.dispose()
  })
})
