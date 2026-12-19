import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type {
  BackgroundState,
  FadeState,
  FlashState,
  StageController,
  StageFlashOptions,
  WaitHandle,
  WipeState,
} from '../core/types.ts'
import { parseFlashHexColor, parseFlashInArgs } from './flashin.ts'

function createMockStage(): {
  stage: StageController
  flashCalls: StageFlashOptions[]
  settleLatestFlash: () => void
} {
  const flashCalls: StageFlashOptions[] = []
  let flashState: FlashState = {
    active: false,
    mode: null,
    color: 0x000000,
    alpha: 0,
    phase: 'idle',
    progress: 1,
  }
  let resolveLatest: (() => void) | null = null

  const bgState: BackgroundState = {
    bgId: null,
    fullWidth: false,
    transitioning: false,
    progress: 1,
  }
  const fadeState: FadeState = {
    color: 0x000000,
    alpha: 0,
    active: false,
    progress: 1,
    withFrameFade: false,
  }
  const wipeState: WipeState = {
    active: false,
    pattern: null,
    range: 0,
    softness: 0,
  }

  const stage: StageController = {
    logicalWidth: 1024,
    logicalHeight: 576,
    setFullScreen: vi.fn(),
    setBackground: () => ({ promise: Promise.resolve(), settleNow: () => {} }),
    getBackgroundState: () => ({ ...bgState }),
    startFade: () => ({ promise: Promise.resolve(), settleNow: () => {} }),
    waitFade: () => Promise.resolve(),
    getFadeState: () => ({ ...fadeState }),
    setWipeFilter: vi.fn(),
    clearWipe: vi.fn(),
    getWipeState: () => ({ ...wipeState }),
    startFlash(options: StageFlashOptions): WaitHandle {
      flashCalls.push(options)
      if (options.mode === 'loop') {
        flashState = {
          active: true,
          mode: 'loop',
          color: options.endColor,
          alpha: options.endAlpha,
          phase: 'in',
          progress: 0,
        }
        return { promise: Promise.resolve(), settleNow: () => {} }
      }
      if (options.instant || options.inSec + options.outSec <= 0) {
        flashState = {
          active: false,
          mode: 'once',
          color: options.endColor,
          alpha: options.endAlpha,
          phase: 'settled',
          progress: 1,
        }
        return { promise: Promise.resolve(), settleNow: () => {} }
      }
      flashState = {
        active: true,
        mode: 'once',
        color: options.peakColor,
        alpha: 0,
        phase: 'in',
        progress: 0,
      }
      let settled = false
      let resolveFn!: () => void
      const promise = new Promise<void>((resolve) => {
        resolveFn = resolve
      })
      const finish = () => {
        if (settled) return
        settled = true
        flashState = {
          active: false,
          mode: 'once',
          color: options.endColor,
          alpha: options.endAlpha,
          phase: 'settled',
          progress: 1,
        }
        resolveFn()
      }
      resolveLatest = finish
      return { promise, settleNow: finish }
    },
    stopFlash: () => {
      flashState = {
        active: false,
        mode: null,
        color: 0x000000,
        alpha: 0,
        phase: 'idle',
        progress: 1,
      }
      resolveLatest = null
    },
    getFlashState: () => ({ ...flashState }),
    clearSceneAndOverlays: () => {
      flashState = {
        active: false,
        mode: null,
        color: 0x000000,
        alpha: 0,
        phase: 'idle',
        progress: 1,
      }
      resolveLatest = null
    },
  }

  return {
    stage,
    flashCalls,
    settleLatestFlash: () => resolveLatest?.(),
  }
}

describe('[flashin] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('flashin')).toBe(true)
    expect(commandRegistry.get('flashin')?.name).toBe('flashin')
  })

  it('parses 8-digit RGBA, 6-digit RGB, and 7-digit JP corpus typo hex tokens', () => {
    expect(parseFlashHexColor('FFFFFFFF')).toEqual({ rgb: 0xffffff, alpha: 1 })
    expect(parseFlashHexColor('FF000080')?.rgb).toBe(0xff0000)
    expect(parseFlashHexColor('FF000080')?.alpha).toBeCloseTo(0x80 / 255, 5)
    expect(parseFlashHexColor('BE0032')).toEqual({ rgb: 0xbe0032, alpha: 1 })
    // 7-digit typos right-padded with '0'
    expect(parseFlashHexColor('0000000')).toEqual({ rgb: 0x000000, alpha: 0 })
    expect(parseFlashHexColor('FFFFFF0')).toEqual({ rgb: 0xffffff, alpha: 0 })
    expect(parseFlashHexColor('FFFFFFA')?.alpha).toBeCloseTo(0xa0 / 255, 5)
    expect(parseFlashHexColor('invalid')).toBeNull()
  })

  it('parses once/loop modes and unclamped durations cleanly', () => {
    const parsed = parseFlashInArgs(['once', '1.0', '100000000000', 'FFFFFFAF', 'FFFFFF00'])
    expect(parsed).not.toBeNull()
    expect(parsed?.mode).toBe('once')
    expect(parsed?.inSec).toBe(1.0)
    expect(parsed?.outSec).toBe(100000000000)
    expect(parsed?.peakColor.rgb).toBe(0xffffff)
    expect(parsed?.peakColor.alpha).toBeCloseTo(0xaf / 255, 5)
    expect(parsed?.endColor).toEqual({ rgb: 0xffffff, alpha: 0 })

    expect(parseFlashInArgs(['bogus', '1', '1', 'FFFFFFFF', '00000000'])).toBeNull()
    expect(parseFlashInArgs(['once', '1', '1', 'FFFFFFFF'])).toBeNull()
  })

  it('executes standalone & inline [flashin], registers flash wait, and snaps on instant seek', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, flashCalls, settleLatestFlash } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      '[flashin once 1 0.4 FFFFFFFF 00000000]',
      '[wait flash]',
      '＠マシュ',
      '眩しい！[flashin once 0.1 0.1 D2D2D2FF 2D2D2D80]',
      '[k]',
      '[flashin loop 1 1 FF000080 EE000040]',
      '＠マシュ',
      '警報です！',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100000011'))

    // Live step 1: blocks on [wait flash] until settleLatestFlash() resolves
    const step1Promise = runtime.nextStep()
    await Promise.resolve()
    expect(flashCalls).toHaveLength(1)
    expect(flashCalls[0]).toMatchObject({ mode: 'once', inSec: 1, outSec: 0.4, instant: false })
    settleLatestFlash()
    const s1 = await step1Promise
    expect(s1.step).toBe(1)
    // Inline [flashin] inside dialogue also executed
    expect(flashCalls).toHaveLength(2)
    expect(flashCalls[1].endAlpha).toBeCloseTo(0x80 / 255, 5)

    // Live step 2: loop mode does not block
    const s2 = await runtime.nextStep()
    expect(s2.step).toBe(2)
    expect(flashCalls[2]).toMatchObject({ mode: 'loop', inSec: 1, outSec: 1, instant: false })

    // Seek directly to step 2: step 1 flashes snap with instant=true
    flashCalls.length = 0
    const seeked = await runtime.seekToStep(2)
    expect(seeked.step).toBe(2)
    expect(flashCalls[0].instant).toBe(true)
    expect(flashCalls[1].instant).toBe(true)
    expect(flashCalls[2].instant).toBe(false)

    runtime.dispose()
    audio.dispose()
  })

  it('records a gap without throwing on malformed [flashin] arguments', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, flashCalls } = createMockStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    runtime.loadParsedScript(parseScript('[flashin bad 1 1 FFFFFFFF 00000000]\n[k]\n', 'JP', '0100000011'))
    const s1 = await runtime.nextStep()
    expect(flashCalls).toHaveLength(0)
    expect(s1.gaps).toHaveLength(1)
    expect(s1.gaps[0].command).toBe('flashin')

    runtime.dispose()
    audio.dispose()
  })

  it('clears timed [flashin once] with non-zero endAlpha completely on completion and instant seek', async () => {
    const { OverlayLayer } = await import('../renderer/layers/Overlay.ts')
    const overlays = new OverlayLayer()

    overlays.startFlash({
      mode: 'once',
      inSec: 0.1,
      outSec: 1.0,
      peakColor: 0xffffff,
      peakAlpha: 0xfa / 255,
      endColor: 0xffffff,
      endAlpha: 0x50 / 255,
      instant: false,
    })
    overlays.updateFlashTween(0.5)
    expect(overlays.getFlashState().alpha).toBeGreaterThan(0.3)

    overlays.updateFlashTween(1.0)
    expect(overlays.getFlashState()).toEqual({
      active: false,
      mode: null,
      color: 0x000000,
      alpha: 0,
      phase: 'idle',
      progress: 1,
    })

    // Instant seek also clears timed once flash instead of leaving a white wash.
    overlays.startFlash({
      mode: 'once',
      inSec: 0.1,
      outSec: 1.0,
      peakColor: 0xffffff,
      peakAlpha: 0xfa / 255,
      endColor: 0xffffff,
      endAlpha: 0x50 / 255,
      instant: true,
    })
    expect(overlays.getFlashState().alpha).toBe(0)
    expect(overlays.getFlashState().phase).toBe('idle')

    // Zero-duration [flashin once 0 0 ...] (e.g. JP/9404011411 opening pre-warm) also clears to idle.
    overlays.startFlash({
      mode: 'once',
      inSec: 0,
      outSec: 0,
      peakColor: 0x191919,
      peakAlpha: 1,
      endColor: 0x191919,
      endAlpha: 1,
      instant: false,
    })
    expect(overlays.getFlashState()).toEqual({
      active: false,
      mode: null,
      color: 0x000000,
      alpha: 0,
      phase: 'idle',
      progress: 1,
    })
    overlays.destroy()
  })
})
