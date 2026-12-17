import { describe, expect, it, vi } from 'vitest'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type {
  AssetLoaderController,
  AudioController,
  AudioTelemetry,
  FadeState,
  StageController,
} from '../core/types.ts'
import './wait.ts'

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
    getScriptUrl: () => '',
    getBackgroundUrl: () => '',
    getBgmUrl: () => '',
    getSeUrl: () => '',
    loadScript: vi.fn(async () => ''),
    loadTexture: vi.fn(),
    clearCache: vi.fn(async () => {}),
    getCachedCount: () => 0,
  }
}

function createMockStage(fadeState?: Partial<FadeState>): {
  stage: StageController
  finishFade: () => void
} {
  let resolveFade!: () => void
  const fadePromise = new Promise<void>((resolve) => {
    resolveFade = resolve
  })
  let state: FadeState = {
    color: 0x000000,
    alpha: 0.5,
    active: false,
    progress: 1,
    withFrameFade: false,
    ...fadeState,
  }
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
      promise: fadePromise,
      settleNow: () => {
        state = { ...state, active: false, progress: 1, alpha: 0 }
        resolveFade()
      },
    })),
    waitFade: () => (state.active ? fadePromise : Promise.resolve()),
    getFadeState: () => ({ ...state }),
    clearSceneAndOverlays: vi.fn(),
  }
  return {
    stage,
    finishFade: () => {
      state = { ...state, active: false, progress: 1, alpha: 0 }
      resolveFade()
    },
  }
}

describe('[wait] command', () => {
  it('blocks on registered fade wait channel and releases when settled', async () => {
    const runtime = new ScriptRuntime(createMockAudio(), createMockLoader())
    runtime.loadParsedScript(parseScript('[wait fade]\n', 'JP', '0100000010'))

    let releaseFade!: () => void
    let settled = false
    runtime.registerWait('fade', {
      promise: new Promise<void>((r) => {
        releaseFade = r
      }),
      settleNow: () => {
        settled = true
        releaseFade()
      },
    })

    let done = false
    const stepPromise = runtime.nextStep().then(() => {
      done = true
    })

    await Promise.resolve()
    expect(done).toBe(false)
    expect(runtime.getWaitStatus().activeChannels).toEqual([{ channel: 'fade' }])

    releaseFade()
    await stepPromise
    expect(done).toBe(true)
    expect(settled).toBe(false)
    expect(runtime.getWaitStatus().activeChannels).toEqual([])
  })

  it('falls back to stage.waitFade() when fade is active directly on stage', async () => {
    const { stage, finishFade } = createMockStage({ active: true, progress: 0.3 })
    const runtime = new ScriptRuntime(createMockAudio(), createMockLoader(), stage)
    runtime.loadParsedScript(parseScript('[wait fade]\n', 'JP', '0100000010'))

    let done = false
    const stepPromise = runtime.nextStep().then(() => {
      done = true
    })

    await Promise.resolve()
    expect(done).toBe(false)

    finishFade()
    await stepPromise
    expect(done).toBe(true)
  })

  it('blocks on [wait time <sec>] for exact duration and skips instantly during seek', async () => {
    const runtime = new ScriptRuntime(createMockAudio(), createMockLoader())
    runtime.loadParsedScript(
      parseScript('[wait time 0.08]\n[wait time 0.08]\n', 'JP', '9140030130'),
    )

    const t0 = performance.now()
    await runtime.nextStep()
    const elapsed = performance.now() - t0
    expect(elapsed).toBeGreaterThanOrEqual(55)

    // Instant seek skips the first step without waiting 80ms.
    const tSeek = performance.now()
    await runtime.nextStep({ instant: true })
    const seekElapsed = performance.now() - tSeek
    expect(seekElapsed).toBeLessThan(40)
  })

  it('blocks on [wait touch] until nextStep() is invoked again without double-stepping', async () => {
    const runtime = new ScriptRuntime(createMockAudio(), createMockLoader())
    runtime.loadParsedScript(
      parseScript('[wait touch]\n[wait touch]\n', 'JP', '0300080110'),
    )

    let firstDone = false
    const firstStep = runtime.nextStep().then((s) => {
      firstDone = true
      return s
    })

    await Promise.resolve()
    expect(firstDone).toBe(false)
    expect(runtime.getWaitStatus().waitingForTouch).toBe(true)
    expect(runtime.getState().pauseReason).toBe('wait:touch')

    // Second nextStep() releases touch wait and resolves the in-flight step cleanly.
    const state = await runtime.nextStep()
    await firstStep
    expect(firstDone).toBe(true)
    expect(state.step).toBe(1)
    expect(runtime.getWaitStatus().waitingForTouch).toBe(false)
  })

  it('awaits 2-arg and 3-arg scoped channels and handles [wait fastPlayDraw 1.0]', async () => {
    const runtime = new ScriptRuntime(createMockAudio(), createMockLoader())
    runtime.loadParsedScript(
      parseScript(
        '[wait se ad1]\n[wait charaEffect C bit_talk_21]\n[wait fastPlayDraw 0.06]\n',
        'JP',
        '0400020240',
      ),
    )

    let releaseSe!: () => void
    runtime.registerWait(
      'se',
      new Promise<void>((r) => {
        releaseSe = r
      }),
      'ad1',
    )
    let seDone = false
    const seStep = runtime.nextStep().then(() => {
      seDone = true
    })
    await Promise.resolve()
    expect(seDone).toBe(false)
    releaseSe()
    await seStep
    expect(seDone).toBe(true)

    let releaseFx!: () => void
    runtime.registerWait(
      'charaEffect',
      new Promise<void>((r) => {
        releaseFx = r
      }),
      'C',
      'bit_talk_21',
    )
    let fxDone = false
    const fxStep = runtime.nextStep().then(() => {
      fxDone = true
    })
    await Promise.resolve()
    expect(fxDone).toBe(false)
    releaseFx()
    await fxStep
    expect(fxDone).toBe(true)

    const t0 = performance.now()
    await runtime.nextStep()
    expect(performance.now() - t0).toBeGreaterThanOrEqual(40)
  })

  it('executes inline [wait ...] inside dialogue lines without deadlocking on idle channels', async () => {
    const runtime = new ScriptRuntime(createMockAudio(), createMockLoader())
    runtime.loadParsedScript(
      parseScript(
        '＠ホームズ\nふむ、準備完了だ。[wait charaMove F][r]よしよし。\n[k]\n',
        'JP',
        '0200011410',
      ),
    )

    let releaseMove!: () => void
    runtime.registerWait(
      'charaMove',
      new Promise<void>((r) => {
        releaseMove = r
      }),
      'F',
    )

    let done = false
    const stepPromise = runtime.nextStep().then(() => {
      done = true
    })
    await Promise.resolve()
    expect(done).toBe(false)

    releaseMove()
    await stepPromise
    expect(done).toBe(true)
    expect(runtime.getState().dialogue.rawText).toContain('ふむ、準備完了だ。')
    expect(runtime.getState().dialogue.rawText).not.toContain('[wait charaMove F]')
  })
})
