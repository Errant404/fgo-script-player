import { describe, expect, it, vi } from 'vitest'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type {
  AssetLoaderController,
  AudioController,
  AudioTelemetry,
  FadeState,
  StageController,
  StageFadeOptions,
} from '../core/types.ts'
import './end.ts'
import './k.ts'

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
    stopAll: vi.fn(() => {
      telemetry.stopAllCount += 1
    }),
    getBgmState: () => null,
    getTelemetry: () => ({ ...telemetry }),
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

function createMockStage(): {
  stage: StageController
  startFadeSpy: ReturnType<typeof vi.fn>
} {
  let fadeState: FadeState = {
    color: 0x000000,
    alpha: 0,
    active: false,
    progress: 1,
    withFrameFade: false,
  }
  const startFadeSpy = vi.fn((opts: StageFadeOptions) => {
    fadeState = {
      color: opts.color,
      alpha: opts.toAlpha,
      active: false,
      progress: 1,
      withFrameFade: opts.withFrameFade ?? false,
    }
    return { promise: Promise.resolve(), settleNow: () => {} }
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
    startFade: startFadeSpy,
    waitFade: () => Promise.resolve(),
    getFadeState: () => ({ ...fadeState }),
    clearSceneAndOverlays: vi.fn(() => {
      fadeState = {
        color: 0x000000,
        alpha: 0,
        active: false,
        progress: 1,
        withFrameFade: false,
      }
    }),
  }
  return { stage, startFadeSpy }
}

describe('[end] command', () => {
  it('terminates playback, hides dialogue, settles waits, and prevents advancing past [end]', async () => {
    const audio = createMockAudio()
    const { stage } = createMockStage()
    const runtime = new ScriptRuntime(audio, createMockLoader(), stage)

    runtime.loadParsedScript(
      parseScript(
        [
          '＠マシュ',
          'お疲れさまでした、先輩。',
          '[k]',
          '[end]',
          '＠オルガマリー',
          'これは別の分岐の台詞です。',
          '[k]',
          '[end]',
        ].join('\n'),
        'JP',
        '0100071240',
      ),
    )

    const s1 = await runtime.nextStep()
    expect(s1.step).toBe(1)
    expect(s1.dialogue.visible).toBe(true)
    expect(s1.pauseReason).toBe('k')

    // Register a lingering wait handle to verify [end] settles it.
    let waitSettled = false
    runtime.registerWait('effect', {
      promise: new Promise<void>(() => {}),
      settleNow: () => {
        waitSettled = true
      },
    })

    const s2 = await runtime.nextStep()
    expect(s2.step).toBe(2)
    expect(s2.paused).toBe(true)
    expect(s2.pauseReason).toBe('end')
    expect(s2.dialogue.visible).toBe(false)
    expect(waitSettled).toBe(true)

    // Subsequent nextStep() calls must not fall through to trailing branch lines.
    const s3 = await runtime.nextStep()
    expect(s3.step).toBe(2)
    expect(s3.pc).toBe(s2.pc)
    expect(s3.pauseReason).toBe('end')
    expect(s3.dialogue.visible).toBe(false)

    // Seeking beyond the end terminates cleanly at step 2 without looping.
    const sOver = await runtime.seekToStep(99)
    expect(sOver.step).toBe(2)
    expect(sOver.pauseReason).toBe('end')

    // Rollback (prevStep) and replay (seekToStep(1)) cleanly recover from ended state.
    const sPrev = await runtime.prevStep()
    expect(sPrev.step).toBe(1)
    expect(sPrev.pauseReason).toBe('k')
    expect(sPrev.dialogue.visible).toBe(true)
    expect(sPrev.dialogue.rawText).toContain('お疲れさまでした')
  })

  it('applies optional curtain color for [end white] and [end black]', async () => {
    const { stage, startFadeSpy } = createMockStage()
    const runtime = new ScriptRuntime(createMockAudio(), createMockLoader(), stage)

    runtime.loadParsedScript(parseScript('[end white]\n', 'JP', '0300053041'))
    const sWhite = await runtime.nextStep()
    expect(sWhite.pauseReason).toBe('end')
    expect(startFadeSpy).toHaveBeenCalledWith({
      color: 0xffffff,
      toAlpha: 1,
      durationSec: 0,
      instant: true,
    })
    expect(sWhite.fade.color).toBe(0xffffff)
    expect(sWhite.fade.alpha).toBe(1)

    runtime.loadParsedScript(parseScript('[end black]\n', 'JP', '0400030110'))
    const sBlack = await runtime.nextStep()
    expect(sBlack.pauseReason).toBe('end')
    expect(sBlack.fade.color).toBe(0x000000)
    expect(sBlack.fade.alpha).toBe(1)
  })
})
