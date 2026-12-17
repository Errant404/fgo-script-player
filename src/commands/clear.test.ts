import { describe, expect, it } from 'vitest'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import './index.ts'

describe('[clear]', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('clear')).toBe(true)
    expect(commandRegistry.get('clear')?.name).toBe('clear')
  })

  it('clears displayed speaker and text without hiding the dialogue box, and preserves history/rollback', async () => {
    const raw = [
      '＠？？？',
      'ようやく来たみたいね。',
      '[k]',
      '[clear]',
      '[wt 0.05]',
      '＠？？？',
      '良かった。',
      '[k]',
    ].join('\n')

    const loader = new AssetLoader()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader)
    runtime.loadParsedScript(parseScript(raw, 'JP', '9404650410'))

    const s1 = await runtime.nextStep()
    expect(s1.dialogue.visible).toBe(true)
    expect(s1.dialogue.speaker).toBe('？？？')
    expect(s1.dialogue.rawText).toBe('ようやく来たみたいね。')
    expect(s1.history).toHaveLength(1)

    // Step 2 crosses [clear] + [wt 0.05]: capture mid-step cleared state via listener
    let sawClearedVisible = false
    const unsub = runtime.subscribe((st) => {
      if (st.dialogue.visible && st.dialogue.speaker === '' && st.dialogue.rawText === '') {
        sawClearedVisible = true
      }
    })
    const s2 = await runtime.nextStep()
    unsub()
    expect(sawClearedVisible).toBe(true)
    expect(s2.dialogue.visible).toBe(true)
    expect(s2.dialogue.rawText).toBe('良かった。')
    expect(s2.history).toHaveLength(2)
    expect(s2.gaps.filter((g) => g.command === 'clear')).toHaveLength(0)

    // Rollback to step 1 restores original dialogue text cleanly
    const rb1 = await runtime.prevStep()
    expect(rb1.dialogue.visible).toBe(true)
    expect(rb1.dialogue.speaker).toBe('？？？')
    expect(rb1.dialogue.rawText).toBe('ようやく来たみたいね。')
  })

  it('clears uncommitted pending dialogue lines before [clear]', async () => {
    const raw = [
      '＠仮話者',
      '表示されない行',
      '[clear]',
      '＠本話者',
      '表示される行',
      '[k]',
    ].join('\n')

    const loader = new AssetLoader()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader)
    runtime.loadParsedScript(parseScript(raw, 'JP', 'test-clear-pending'))

    const s1 = await runtime.nextStep()
    expect(s1.dialogue.speaker).toBe('本話者')
    expect(s1.dialogue.rawText).toBe('表示される行')
    expect(s1.gaps.filter((g) => g.command === 'clear')).toHaveLength(0)
  })
})
