import { describe, expect, it, vi } from 'vitest'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type {
  AssetLoaderController,
  AudioController,
  AudioTelemetry,
  StageController,
  StageWipeOptions,
  WipeState,
} from '../core/types.ts'
import './k.ts'
import './wait.ts'
import './wipeout.ts'

function createMockAudio(): AudioController {
  const telemetry: AudioTelemetry = {
    bgm: null,
    seCount: 0,
    activeSeIds: [],
    seRms: 0,
    sePeak: 0,
    voicePlaying: false,
    muted: false,
    masterVolume: 1,
    bgmVolume: 1,
    seVolume: 1,
    voiceVolume: 1,
    masterRms: 0,
    masterPeak: 0,
    audioContextState: 'suspended',
    stopAllCount: 0,
    prefetchedBgmNames: [],
  }
  return {
    playBgm: vi.fn(async () => {}),
    stopBgm: vi.fn(),
    prefetchBgm: vi.fn(),
    playSe: vi.fn(async () => ({ promise: Promise.resolve(), settleNow: () => {} })),
    stopSe: vi.fn(),
    playVoice: vi.fn(async () => {}),
    stopVoice: vi.fn(),
    stopAll: vi.fn(),
    getBgmState: () => null,
    getTelemetry: () => telemetry,
    setMuted: vi.fn(),
    setMasterVolume: vi.fn(),
    setBgmVolume: vi.fn(),
    setSeVolume: vi.fn(),
    setVoiceVolume: vi.fn(),
    resumeOnUserGesture: vi.fn(async () => {}),
    dispose: vi.fn(),
  }
}

function createMockLoader(): AssetLoaderController {
  return {
    getBackgroundUrl: () => '',
    getBgmUrl: () => '',
    getSeUrl: () => '',
    loadScript: vi.fn(async () => ''),
    loadTexture: vi.fn(),
    clearCache: vi.fn(async () => {}),
    getCachedCount: () => 0,
  }
}

function createMockStage(): {
  stage: StageController
  startWipeSpy: ReturnType<typeof vi.fn>
  finishWipe: () => void
  getWipeState: () => WipeState
} {
  let resolveWipe: (() => void) | null = null
  let wipeState: WipeState = {
    active: false,
    pattern: null,
    range: 0,
    softness: 1,
    direction: null,
    transitioning: false,
    progress: 1,
  }

  const startWipeSpy = vi.fn((opts: StageWipeOptions) => {
    if (opts.instant || opts.durationSec <= 0) {
      const finalRange = opts.direction === 'out' ? 1 : 0
      wipeState = {
        active: finalRange > 0,
        pattern: finalRange > 0 ? opts.pattern : null,
        range: finalRange,
        softness: opts.softness ?? 1,
        direction: opts.direction,
        transitioning: false,
        progress: 1,
      }
      return { promise: Promise.resolve(), settleNow: () => {} }
    }
    wipeState = {
      active: true,
      pattern: opts.pattern,
      range: opts.direction === 'out' ? 0 : 1,
      softness: opts.softness ?? 1,
      direction: opts.direction,
      transitioning: true,
      progress: 0,
    }
    const promise = new Promise<void>((resolve) => {
      resolveWipe = resolve
    })
    return {
      promise,
      settleNow: () => {
        const finalRange = opts.direction === 'out' ? 1 : 0
        wipeState = {
          ...wipeState,
          active: finalRange > 0,
          range: finalRange,
          transitioning: false,
          progress: 1,
        }
        resolveWipe?.()
        resolveWipe = null
      },
    }
  })

  const stage: StageController = {
    logicalWidth: 1024,
    logicalHeight: 576,
    setFullScreen: vi.fn(),
    setBackground: vi.fn(() => ({
      promise: Promise.resolve(),
      settleNow: () => {},
    })),
    getBackgroundState: () => ({
      bgId: null,
      fullWidth: false,
      transitioning: false,
      progress: 1,
    }),
    startFade: vi.fn(() => ({
      promise: Promise.resolve(),
      settleNow: () => {},
    })),
    waitFade: () => Promise.resolve(),
    getFadeState: () => ({
      color: 0x000000,
      alpha: 0,
      active: false,
      progress: 1,
      withFrameFade: false,
    }),
    startWipe: startWipeSpy,
    getWipeState: () => ({ ...wipeState }),
    clearSceneAndOverlays: vi.fn(),
  }

  return {
    stage,
    startWipeSpy,
    finishWipe: () => {
      wipeState = { ...wipeState, active: true, range: 1, transitioning: false, progress: 1 }
      resolveWipe?.()
      resolveWipe = null
    },
    getWipeState: () => ({ ...wipeState }),
  }
}

describe('[wipeout] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('wipeout')).toBe(true)
  })

  it('starts GPU wipeout, registers wipe wait handle, and syncs with [wait wipe]', async () => {
    const { stage, startWipeSpy, finishWipe, getWipeState } = createMockStage()
    const runtime = new ScriptRuntime(createMockAudio(), createMockLoader(), stage)
    runtime.loadParsedScript(
      parseScript(
        '[wipeout circleIn 2 2]\n[wait wipe]\n＠マシュ\nテスト\n[k]\n',
        'JP',
        '0100000011',
      ),
    )

    let done = false
    const stepPromise = runtime.nextStep().then(() => {
      done = true
    })

    await Promise.resolve()
    expect(startWipeSpy).toHaveBeenCalledWith({
      pattern: 'circleIn',
      direction: 'out',
      durationSec: 2,
      softness: 2,
      instant: false,
    })
    expect(done).toBe(false)
    expect(getWipeState().transitioning).toBe(true)

    finishWipe()
    await stepPromise
    expect(done).toBe(true)
    expect(getWipeState().range).toBe(1)
    expect(getWipeState().transitioning).toBe(false)
  })

  it('supports 2-arg form (default softness=1), unclamped durations, and instant seek snap', async () => {
    const { stage, startWipeSpy, getWipeState } = createMockStage()
    const runtime = new ScriptRuntime(createMockAudio(), createMockLoader(), stage)
    runtime.loadParsedScript(
      parseScript(
        '[wipeout LeftToright 45.0]\n[wait wipe]\n＠\nA\n[k]\n＠\nB\n[k]\n',
        'JP',
        '9140140120',
      ),
    )

    // Seek past step 1 with instant=true: must snap immediately without blocking 45s.
    const state = await runtime.seekToStep(2)
    expect(state.step).toBe(2)
    expect(startWipeSpy).toHaveBeenCalledWith({
      pattern: 'LeftToright',
      direction: 'out',
      durationSec: 45,
      softness: 1,
      instant: true,
    })
    expect(getWipeState().range).toBe(1)
    expect(getWipeState().transitioning).toBe(false)
  })

  it('executes inline [wipeout] inside dialogue lines and records gap on missing pattern', async () => {
    const { stage, startWipeSpy } = createMockStage()
    const runtime = new ScriptRuntime(createMockAudio(), createMockLoader(), stage)
    runtime.loadParsedScript(
      parseScript(
        '[wipeout]\n＠\n一番細か[wipeout sideBlind 0.02 1][wait wipe]く\n[k]\n',
        'JP',
        '0100070730',
      ),
    )

    const state = await runtime.nextStep({ instant: true })
    expect(state.gaps.some((g) => g.command === 'wipeout')).toBe(true)
    expect(startWipeSpy).toHaveBeenCalledWith({
      pattern: 'sideBlind',
      direction: 'out',
      durationSec: 0.02,
      softness: 1,
      instant: true,
    })
    expect(state.dialogue.rawText).not.toContain('[wipeout')
  })
})
