import { Texture } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import '../commands/index.ts'
import { AudioEngine } from './audio.ts'
import { AssetLoader } from './loader.ts'
import { parseScript } from './parser.ts'
import { ScriptRuntime } from './runtime.ts'
import type { StageController } from './types.ts'

function createSpyStage() {
  const setBackground = vi.fn(() => ({
    promise: Promise.resolve(),
    settleNow: () => {},
  }))
  const setFullScreen = vi.fn()
  const setRenderPaused = vi.fn()
  const clearSceneAndOverlays = vi.fn()
  const stage: StageController = {
    logicalWidth: 1024,
    logicalHeight: 576,
    setFullScreen,
    setRenderPaused,
    setBackground,
    getBackgroundState: () => ({
      bgId: null,
      fullWidth: false,
      transitioning: false,
      progress: 1,
    }),
    startFade: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    waitFade: vi.fn(() => Promise.resolve()),
    getFadeState: () => ({
      color: 0x000000,
      alpha: 0,
      active: false,
      progress: 1,
      withFrameFade: false,
    }),
    clearSceneAndOverlays,
  }
  return { stage, setBackground, setFullScreen, setRenderPaused, clearSceneAndOverlays }
}

describe('ScriptRuntime seek, cancellation & live inspector tracking', () => {
  it('emits fullScreen immediately during live execution so CSS and canvas never mismatch', async () => {
    const loader = new AssetLoader()
    let resolveBg!: (tex: Texture) => void
    vi.spyOn(loader, 'loadTexture').mockImplementation(
      () =>
        new Promise<Texture>((res) => {
          resolveBg = res
        }),
    )
    const audio = new AudioEngine(loader, 'JP')
    const { stage, setFullScreen } = createSpyStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[enableFullScreen]',
      '[scene 213100]',
      '＠マシュ',
      'テスト',
      '[k]',
    ].join('\n')
    runtime.loadParsedScript(parseScript(script, 'JP', '0400031141'))

    const emissions: Array<{ fullScreen: boolean; pc: number }> = []
    const unsub = runtime.subscribe((st) => {
      emissions.push({ fullScreen: st.fullScreen, pc: st.pc })
    })

    const stepPromise = runtime.nextStep()
    await vi.waitFor(() => {
      expect(typeof resolveBg).toBe('function')
    })

    expect(setFullScreen).toHaveBeenCalledWith(true)
    expect(emissions.some((e) => e.fullScreen === true)).toBe(true)

    resolveBg(Texture.WHITE)
    const s1 = await stepPromise
    expect(s1.fullScreen).toBe(true)
    expect(s1.step).toBe(1)

    unsub()
    runtime.dispose()
    audio.dispose()
  })

  it('suppresses intermediate emissions during silent direct seek (URL ?step=N jump)', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage } = createSpyStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[enableFullScreen]',
      '＠A',
      'step1',
      '[k]',
      '＠B',
      'step2',
      '[k]',
      '＠C',
      'step3',
      '[k]',
    ].join('\n')
    runtime.loadParsedScript(parseScript(script, 'JP', '0400031141'))

    const emittedSteps: number[] = []
    const unsub = runtime.subscribe((st) => {
      emittedSteps.push(st.step)
    })
    emittedSteps.length = 0

    const s3 = await runtime.seekToStep(3, { instantTarget: true, silent: true })
    expect(s3.step).toBe(3)
    expect(s3.fullScreen).toBe(true)
    expect(s3.dialogue.rawText).toBe('step3')
    expect(s3.dialogue.instantReveal).toBe(true)
    expect(emittedSteps).toEqual([3])

    unsub()
    runtime.dispose()
    audio.dispose()
  })

  it('isolates cancelled in-flight seekToStep from seekToLine even when an old asset fetch finishes late', async () => {
    const loader = new AssetLoader()
    let bgCalls = 0
    let resolveSlowStep2Bg!: (tex: Texture) => void
    vi.spyOn(loader, 'loadTexture').mockImplementation(() => {
      bgCalls += 1
      if (bgCalls === 2) {
        return new Promise<Texture>((res) => {
          resolveSlowStep2Bg = res
        })
      }
      return Promise.resolve(Texture.WHITE)
    })
    const audio = new AudioEngine(loader, 'JP')
    const { stage, setBackground } = createSpyStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    // Step 1 instant (scene 10001), Step 2 triggers slow load (scene 213100).
    const scriptWithTwoBgs = [
      '[scene 10001]',
      '＠A',
      'line1',
      '[k]',
      '[scene 213100]',
      '＠B',
      'line2',
      '[k]',
      '＠C',
      'line3',
      '[k]',
    ].join('\n')
    runtime.loadParsedScript(parseScript(scriptWithTwoBgs, 'JP', '0400031141'))
    bgCalls = 0
    setBackground.mockClear()

    // Start slow seek to step 3; it blocks on bgCalls===2 at step 2
    const slowSeek = runtime.seekToStep(3, { instantTarget: true, silent: true })
    await vi.waitFor(() => {
      expect(bgCalls).toBe(2)
    })

    // User clicks line 2 (step 1) while seekToStep(3) is still suspended
    const jumped = await runtime.seekToLine(2)
    expect(jumped.step).toBe(1)
    expect(jumped.dialogue.rawText).toBe('line1')
    const callsAtJump = setBackground.mock.calls.length

    // Late resolution of old step 2 asset load must NOT advance or mutate stage/runtime
    resolveSlowStep2Bg(Texture.WHITE)
    await slowSeek
    await Promise.resolve()

    const current = runtime.getState()
    expect(current.step).toBe(1)
    expect(current.dialogue.rawText).toBe('line1')
    expect(setBackground.mock.calls.length).toBe(callsAtJump)

    runtime.dispose()
    audio.dispose()
  })

  it('emits live sourceRange updates during multi-command animations in a step', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage } = createSpyStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[wt 0.04]',
      '＠サリエリ',
      '途中経過。',
      '[wt 0.04]',
      '終了。',
      '[k]',
    ].join('\n')
    runtime.loadParsedScript(parseScript(script, 'JP', '0400031141'))

    const ranges: Array<[number, number] | null> = []
    const unsub = runtime.subscribe((st) => {
      ranges.push(st.sourceRange ? [...st.sourceRange] : null)
    })
    ranges.length = 0

    const finalState = await runtime.nextStep()
    expect(finalState.step).toBe(1)
    expect(finalState.sourceRange).toEqual([1, 6])
    // Mid-animation yields should update sourceRange progressively (line 1, then line 4, then end line 6)
    expect(ranges.some((r) => r?.[1] === 1)).toBe(true)
    expect(ranges.some((r) => r?.[1] === 4)).toBe(true)

    unsub()
    runtime.dispose()
    audio.dispose()
  })

  it('continues forward cleanly without resetting stage on forward seekToLine, and brackets backward seek with setRenderPaused', async () => {
    const loader = new AssetLoader()
    vi.spyOn(loader, 'loadTexture').mockResolvedValue(Texture.WHITE)
    const audio = new AudioEngine(loader, 'JP')
    const { stage, clearSceneAndOverlays, setRenderPaused } = createSpyStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const script = [
      '[scene 75802]',
      '＠カルナ',
      '台詞1',
      '[k]',
      '＠カルナ',
      '台詞2',
      '[k]',
      '＠カルナ',
      '台詞3',
      '[k]',
    ].join('\n')
    runtime.loadParsedScript(parseScript(script, 'JP', '0300042040'))

    const s1 = await runtime.nextStep()
    expect(s1.step).toBe(1)
    clearSceneAndOverlays.mockClear()
    setRenderPaused.mockClear()

    // Forward click from step 1 -> step 2 (line 7) must advance directly without clearing stage
    const s2 = await runtime.seekToLine(7)
    expect(s2.step).toBe(2)
    expect(s2.dialogue.rawText).toBe('台詞2')
    expect(clearSceneAndOverlays).not.toHaveBeenCalled()
    expect(setRenderPaused.mock.calls.map((c) => c[0])).toEqual([true, false])

    // Backward click from step 2 -> step 1 (line 4) resets stage but freezes canvas redraws during replay
    setRenderPaused.mockClear()
    const back1 = await runtime.seekToLine(4)
    expect(back1.step).toBe(1)
    expect(back1.dialogue.rawText).toBe('台詞1')
    expect(clearSceneAndOverlays).toHaveBeenCalledTimes(1)
    expect(setRenderPaused.mock.calls.map((c) => c[0])).toEqual([true, false])

    runtime.dispose()
    audio.dispose()
  })
})
