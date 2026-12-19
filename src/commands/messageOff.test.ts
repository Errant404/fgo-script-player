import { describe, expect, it } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController, WaitHandle } from '../core/types.ts'

function createDeferredStage(): {
  stage: StageController
  resolveFade: () => void
} {
  let resolveFn: (() => void) | null = null
  const stage: StageController = {
    logicalWidth: 1024,
    logicalHeight: 576,
    setFullScreen() {},
    setBackground() {
      return { promise: Promise.resolve(), settleNow() {} }
    },
    getBackgroundState() {
      return { bgId: null, fullWidth: false, transitioning: false, progress: 1 }
    },
    startFade(opts): WaitHandle {
      if (opts.instant || opts.durationSec <= 0) {
        return { promise: Promise.resolve(), settleNow() {} }
      }
      const promise = new Promise<void>((resolve) => {
        resolveFn = resolve
      })
      return {
        promise,
        settleNow() {
          resolveFn?.()
          resolveFn = null
        },
      }
    },
    waitFade: () => Promise.resolve(),
    getFadeState() {
      return {
        color: 0,
        alpha: 0,
        active: false,
        progress: 1,
        withFrameFade: false,
      }
    },
    clearSceneAndOverlays() {},
  }
  return {
    stage,
    resolveFade: () => {
      resolveFn?.()
      resolveFn = null
    },
  }
}

describe('[messageOff] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('messageOff')).toBe(true)
    expect(commandRegistry.get('messageOff')?.name).toBe('messageOff')
  })

  it('hides the dialogue box at script end and restores cleanly on prevStep rollback', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '＠アナウンス',
      'これより、仮想世界の構築を終了します。',
      '[k]',
      '[messageOff]',
      '[soundStopAll]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100000010'))

    const s1 = await runtime.nextStep()
    expect(s1.dialogue.visible).toBe(true)
    expect(s1.dialogue.speaker).toBe('アナウンス')
    expect(s1.pauseReason).toBe('k')

    const s2 = await runtime.nextStep()
    expect(s2.dialogue.visible).toBe(false)
    expect(s2.pauseReason).toBe('end')
    expect(s2.history).toHaveLength(1)

    const back = await runtime.prevStep()
    expect(back.step).toBe(1)
    expect(back.dialogue.visible).toBe(true)
    expect(back.dialogue.speaker).toBe('アナウンス')
    expect(back.dialogue.instantReveal).toBe(true)

    runtime.dispose()
    audio.dispose()
  })

  it('emits dialogue.visible=false immediately before an async [fadeout]+[wait fade] and reopens on next [k]', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, resolveFade } = createDeferredStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      '＠マシュ',
      '最初の台詞です。',
      '[k]',
      '[messageOff]',
      '[fadeout black 1.0]',
      '[wait fade]',
      '＠ダ・ヴィンチ',
      '次の台詞です。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0300000110'))

    const s1 = await runtime.nextStep()
    expect(s1.dialogue.visible).toBe(true)
    expect(s1.dialogue.speaker).toBe('マシュ')
    const firstCommitId = s1.dialogue.commitId

    const observedVisibilities: boolean[] = []
    const unsub = runtime.subscribe((st) => {
      observedVisibilities.push(st.dialogue.visible)
    })

    // Start step 2; it will execute [messageOff] -> [fadeout] -> suspend at [wait fade].
    const step2Promise = runtime.nextStep()
    await Promise.resolve()
    await Promise.resolve()

    // While [wait fade] is still pending, dialogue MUST already be hidden.
    expect(runtime.getState().dialogue.visible).toBe(false)
    expect(observedVisibilities).toContain(false)

    // Complete fade -> runtime advances to next [k] and reopens dialogue box.
    resolveFade()
    const s2 = await step2Promise
    expect(s2.dialogue.visible).toBe(true)
    expect(s2.dialogue.speaker).toBe('ダ・ヴィンチ')
    expect(s2.dialogue.rawText).toBe('次の台詞です。')
    expect(s2.dialogue.commitId).toBe(firstCommitId + 1)

    unsub()
    runtime.dispose()
    audio.dispose()
  })

  it('clears uncommitted pending speaker/text buffer when [messageOff] executes', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '＠途中スピーカー',
      'コミット前のテキスト',
      '[messageOff]',
      '＠本命',
      '本命テキスト',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', 'test'))
    const s1 = await runtime.nextStep()
    expect(s1.dialogue.visible).toBe(true)
    expect(s1.dialogue.speaker).toBe('本命')
    expect(s1.dialogue.rawText).toBe('本命テキスト')

    runtime.dispose()
    audio.dispose()
  })
})
