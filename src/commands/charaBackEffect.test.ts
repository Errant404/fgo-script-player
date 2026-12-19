import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController, StageEffectOptions } from '../core/types.ts'
import { EffectOverlay } from '../renderer/layers/Effect.ts'

function createRealEffectStage(playSpy?: (opts: StageEffectOptions) => void) {
  const overlay = new EffectOverlay(1024, 576)
  const stage: StageController = {
    logicalWidth: 1024,
    logicalHeight: 576,
    setFullScreen: vi.fn(),
    setBackground: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    getBackgroundState: () => ({
      bgId: null,
      fullWidth: false,
      transitioning: false,
      progress: 1,
    }),
    startFade: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    waitFade: vi.fn(() => Promise.resolve()),
    getFadeState: () => ({
      color: 0,
      alpha: 0,
      active: false,
      progress: 1,
      withFrameFade: false,
    }),
    playEffect: (opts) => {
      playSpy?.(opts)
      return overlay.play(opts)
    },
    stopEffect: (name, foreground, slot, background) =>
      overlay.stop(name, foreground, slot, background),
    destroyEffect: (name, foreground, slot, background) =>
      overlay.destroyEffect(name, foreground, slot, background),
    getEffectsState: () => overlay.getActiveEffects(),
    clearSceneAndOverlays: () => overlay.clear(),
  }
  return { stage, overlay }
}

describe('[charaBackEffect]', () => {
  it('auto-registers in the command registry', () => {
    expect(commandRegistry.has('charaBackEffect')).toBe(true)
  })

  it('anchors 2-arg, 3-arg x,y offset, and 4-arg flip effects on the background plane behind characters', async () => {
    const calls: StageEffectOptions[] = []
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, overlay } = createRealEffectStage((opts) => calls.push(opts))
    const runtime = new ScriptRuntime(audio, loader, stage)

    const raw = [
      '[charaSet A 100100 0 アルトリア]',
      '[charaSet C 200100 2 エミヤ]',
      '＠アルトリア',
      'ステップ1。[k]',
      '[charaBackEffect A bit_talk_blood_aura_back_fs]',
      '[charaBackEffect C bit_talk_charge_aura_set 0,-250 V]',
      '＠アルトリア',
      'ステップ2。[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(raw, 'JP', '0400050720'))
    await runtime.nextStep()
    expect(overlay.getActiveEffects().filter((e) => e.background)).toHaveLength(0)

    await runtime.nextStep()
    expect(calls).toHaveLength(2)
    // Slot A basePosition 0 -> x=-256, y=0
    expect(calls[0]).toMatchObject({
      name: 'bit_talk_blood_aura_back_fs',
      slot: 'A',
      x: -256,
      y: 0,
      flipX: false,
      flipY: false,
      background: true,
    })
    // Slot C basePosition 2 -> x=+256, y=0 + offset (0, -250) + V flip
    expect(calls[1]).toMatchObject({
      name: 'bit_talk_charge_aura_set',
      slot: 'C',
      x: 256,
      y: -250,
      flipX: false,
      flipY: true,
      background: true,
    })

    const activeBg = overlay.getActiveEffects().filter((e) => e.background)
    expect(activeBg.map((e) => e.name).sort()).toEqual([
      'bit_talk_blood_aura_back_fs',
      'bit_talk_charge_aura_set',
    ])
    expect(activeBg.every((e) => !e.foreground)).toBe(true)

    // Rollback to step 1 clears background effects deterministically
    await runtime.prevStep()
    expect(runtime.getState().step).toBe(1)
    expect(overlay.getActiveEffects().filter((e) => e.background)).toHaveLength(0)
    expect(runtime.getState().gaps).toHaveLength(0)

    audio.stopAll()
    overlay.destroy()
  })

  it('records a non-fatal gap when slot or effectName is missing', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, overlay } = createRealEffectStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const raw = [
      '[charaBackEffect]',
      '[charaBackEffect A]',
      '＠マシュ',
      'テスト。[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(raw, 'JP', 'test'))
    await runtime.nextStep()

    const gaps = runtime.getState().gaps.filter((g) => g.command === 'charaBackEffect')
    expect(gaps).toHaveLength(2)

    audio.stopAll()
    overlay.destroy()
  })
})
