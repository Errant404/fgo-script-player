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

  it('pauses on choice blocks, branches exclusively, records history, and supports rollback re-selection', async () => {
    const loader = new AssetLoader()
    vi.spyOn(loader, 'loadTexture').mockResolvedValue(Texture.WHITE)
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const script = [
      '＠マシュ',
      '……怎么样？　能看到我吗？',
      '[k]',
      '？1：看得很清楚哦！',
      '？2：非常漂亮！',
      '？！',
      '＠マシュ',
      '……是嘛，那就好！',
      '[k]',
      '？1,5010：选线A',
      '＠マシュ',
      '分支A回复',
      '[k]',
      '？2,6010：选线B',
      '＠マシュ',
      '分支B回复',
      '[k]',
      '？！',
      '[branchRouteSelect lblRouteB 94060411 6010]',
      '＠マシュ',
      '最终A汇总',
      '[k]',
      '[branch lblDone]',
      '[label lblRouteB]',
      '＠マシュ',
      '最终B汇总',
      '[k]',
      '[label lblDone]',
    ].join('\n')
    runtime.loadParsedScript(parseScript(script, 'CN', '9406041120'))

    // Step 1: pre-choice question
    const s1 = await runtime.nextStep()
    expect(s1.dialogue.rawText).toBe('……怎么样？　能看到我吗？')

    // Step 2: pauses on empty-body choice prompt while keeping question visible
    const s2 = await runtime.nextStep()
    expect(s2.step).toBe(2)
    expect(s2.pauseReason).toBe('choice')
    expect(s2.dialogue.rawText).toBe('……怎么样？　能看到我吗？')
    expect(s2.choices?.options.map((o) => o.rawText)).toEqual([
      '看得很清楚哦！',
      '非常漂亮！',
    ])

    // Select Option 2 -> skips sibling header cleanly to post-choice dialogue (Step 3)
    const s3 = await runtime.selectChoice(1)
    expect(s3.step).toBe(3)
    expect(s3.choices).toBeNull()
    expect(s3.dialogue.rawText).toBe('……是嘛，那就好！')
    expect(s3.history.some((h) => h.isChoice && h.rawText === '非常漂亮！' && h.step === 2)).toBe(true)

    // Step 4: pauses on branched choice prompt
    const s4 = await runtime.nextStep()
    expect(s4.step).toBe(4)
    expect(s4.pauseReason).toBe('choice')

    // Select Option 1 (route 5010) -> Branch A -> skips Branch B -> Final A
    const s5 = await runtime.selectChoice(0)
    expect(s5.dialogue.rawText).toBe('分支A回复')
    const s6 = await runtime.nextStep()
    expect(s6.dialogue.rawText).toBe('最终A汇总')

    // Roll back to Step 4 choice prompt, re-pick Option 2 (route 6010) -> Branch B -> Final B
    const back4 = await runtime.seekToStep(4, { instantTarget: true })
    expect(back4.pauseReason).toBe('choice')
    const s5b = await runtime.selectChoice(1)
    expect(s5b.dialogue.rawText).toBe('分支B回复')
    const s6b = await runtime.nextStep()
    expect(s6b.dialogue.rawText).toBe('最终B汇总')

    // Deterministic replay to Step 6 remembers both choices (Step 2 Option 2, Step 4 Option 2)
    const replay6 = await runtime.seekToStep(6, { instantTarget: true })
    expect(replay6.dialogue.rawText).toBe('最终B汇总')
    expect(replay6.history.filter((h) => h.isChoice).map((h) => h.rawText)).toEqual([
      '非常漂亮！',
      '选线B',
    ])

    runtime.dispose()
    audio.dispose()
  })

  it('wires [selectionCentering] into choices.centered and excludes ？？ timeout fallback options', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const script = [
      '[selectionCentering true]',
      '？1：通常選択肢A',
      '？2：通常選択肢B',
      '？？,5006：選択無し：10.0 SE_23,23_ade891 SE_23,23_ade903',
      '？！',
      '[selectionCentering false]',
      '＠マシュ',
      '選択完了',
      '[k]',
    ].join('\n')
    runtime.loadParsedScript(parseScript(script, 'JP', '9408791260'))

    const s1 = await runtime.nextStep()
    expect(s1.pauseReason).toBe('choice')
    expect(s1.choices?.centered).toBe(true)
    expect(s1.choices?.options.map((o) => o.rawText)).toEqual([
      '通常選択肢A',
      '通常選択肢B',
    ])

    const s2 = await runtime.selectChoice(1)
    expect(s2.dialogue.rawText).toBe('選択完了')
    expect(s2.choices).toBeNull()

    runtime.dispose()
    audio.dispose()
  })

  it('strips ；hideFlag suffixes and hides options whose hideFlag becomes truthy on loop re-entry', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const script = [
      '[label lblLoop]',
      '？1：質問A；hide_a',
      '[flag hide_a 1]',
      '[branch lblAfterA]',
      '？2：質問B；hide_b',
      '[branch lblDone]',
      '？！',
      '[label lblAfterA]',
      '＠ジシュカ',
      '回答A',
      '[k]',
      '[branch lblLoop]',
      '[label lblDone]',
      '＠ジシュカ',
      '完了',
      '[k]',
    ].join('\n')
    runtime.loadParsedScript(parseScript(script, 'JP', '9416091440'))

    const s1 = await runtime.nextStep()
    expect(s1.choices?.options.map((o) => o.rawText)).toEqual(['質問A', '質問B'])

    const s2 = await runtime.selectChoice(0)
    expect(s2.dialogue.rawText).toBe('回答A')

    const s3 = await runtime.nextStep()
    expect(s3.pauseReason).toBe('choice')
    expect(s3.choices?.options.map((o) => o.rawText)).toEqual(['質問B'])

    const s4 = await runtime.selectChoice(0)
    expect(s4.dialogue.rawText).toBe('完了')

    runtime.dispose()
    audio.dispose()
  })

  it('holds audio playback while loading or fast-forwarding seekToStep and releases once loading finishes', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const holdCalls: boolean[] = []
    const origSetHeld = audio.setPlaybackHeld.bind(audio)
    audio.setPlaybackHeld = (held: boolean) => {
      holdCalls.push(held)
      origSetHeld(held)
    }
    const runtime = new ScriptRuntime(audio, loader)

    const script = [
      '[bgm BGM_EVENT_2 0.1]',
      '＠マシュ',
      'ステップ１',
      '[k]',
      '＠マシュ',
      'ステップ２',
      '[k]',
    ].join('\n')

    runtime.setLoading(true, null)
    runtime.loadParsedScript(parseScript(script, 'JP', '0100000010'))

    await runtime.seekToStep(2, { instantTarget: true, silent: true })
    // While loading overlay is still up, BGM is queued but held (not playing yet).
    expect(audio.getBgmState()?.name).toBe('BGM_EVENT_2')
    expect(audio.getBgmState()?.playing).toBe(false)
    expect(holdCalls[0]).toBe(true)

    // Clearing loading releases the hold and starts BGM playback.
    runtime.setLoading(false, null)
    await Promise.resolve()
    expect(audio.getBgmState()?.playing).toBe(true)
    expect(holdCalls[holdCalls.length - 1]).toBe(false)

    runtime.dispose()
    audio.dispose()
  })

  it('swallows AbortError from preempted commands cleanly without rejecting seekToStep', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage } = createSpyStage()
    let callCount = 0
    vi.spyOn(loader, 'loadTexture').mockImplementation(
      (_url: string, signal?: AbortSignal) => {
        callCount += 1
        if (callCount === 1) {
          return new Promise<Texture>((_resolve, reject) => {
            signal?.addEventListener('abort', () => {
              reject(new DOMException('signal is aborted without reason', 'AbortError'))
            })
          })
        }
        return Promise.resolve(Texture.WHITE)
      },
    )

    const runtime = new ScriptRuntime(audio, loader, stage)
    const script = [
      '[scene 10000]',
      '＠マシュ',
      'ステップ１',
      '[k]',
      '＠マシュ',
      'ステップ２',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0100000011'))
    const firstSeek = runtime.seekToStep(1)
    // Wait a microtask so `[scene 10000]` enters `loadTexture`.
    await Promise.resolve()
    const secondSeek = runtime.seekToStep(2, { instantTarget: true })

    await expect(firstSeek).resolves.toBeDefined()
    const finalState = await secondSeek
    expect(finalState.step).toBe(2)
    expect(finalState.error).toBeNull()

    runtime.dispose()
    audio.dispose()
  })
})
