import { describe, expect, it } from 'vitest'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import './backlog.ts'
import './k.ts'
import './messageOff.ts'

function createRuntime(): { runtime: ScriptRuntime; audio: AudioEngine } {
  const loader = new AssetLoader()
  const audio = new AudioEngine(loader, 'JP')
  const runtime = new ScriptRuntime(audio, loader)
  return { runtime, audio }
}

describe('[backlogStart] and [backlogEnd] commands', () => {
  it('registers both commands in commandRegistry', () => {
    expect(commandRegistry.has('backlogStart')).toBe(true)
    expect(commandRegistry.has('backlogEnd')).toBe(true)
  })

  it('silently appends dialogue blocks inside [backlogStart]..[backlogEnd] to history without pausing or showing dialogue', async () => {
    const raw = [
      '[messageOff]',
      '[backlogStart]',
      '＠ＸＸ・オルタ',
      '遙かな過去。原始宇宙において、[r]『魂の行き場』として配置された天体がありました。',
      '[k]',
      '＠ＸＸ・オルタ',
      '複数の恒星の重力変動によって生まれた[r]多重ブラックホール、ネスター。',
      '[k]',
      '[backlogEnd]',
      '＠マシュ',
      '通常の会話です。',
      '[k]',
    ].join('\n')

    const { runtime, audio } = createRuntime()
    runtime.loadParsedScript(parseScript(raw, 'JP', '0400041630'))

    const s1 = await runtime.nextStep()
    expect(s1.step).toBe(1)
    expect(s1.backlogOnly).toBe(false)
    expect(s1.dialogue.visible).toBe(true)
    expect(s1.dialogue.speaker).toBe('マシュ')
    expect(s1.dialogue.rawText).toBe('通常の会話です。')
    expect(s1.history).toHaveLength(3)
    expect(s1.history[0]).toMatchObject({
      step: 1,
      speaker: 'ＸＸ・オルタ',
      rawText:
        '遙かな過去。原始宇宙において、[r]『魂の行き場』として配置された天体がありました。',
    })
    expect(s1.history[1]).toMatchObject({
      step: 1,
      speaker: 'ＸＸ・オルタ',
      rawText:
        '複数の恒星の重力変動によって生まれた[r]多重ブラックホール、ネスター。',
    })
    expect(s1.history[2]).toMatchObject({
      step: 1,
      speaker: 'マシュ',
      rawText: '通常の会話です。',
    })
    expect(s1.gaps).toEqual([])

    runtime.dispose()
    audio.dispose()
  })

  it('reconstructs exact history on prevStep() rollback without leaking future backlog entries', async () => {
    const raw = [
      '＠マシュ',
      'ステップ1',
      '[k]',
      '[messageOff]',
      '[backlogStart]',
      '＠白い礼服の少年',
      '“わたしたちは　なんのために”',
      '[k]',
      '[backlogEnd]',
      '＠白い礼服の少年',
      '回答すべきオーダーはそれだけになった。',
      '[k]',
    ].join('\n')

    const { runtime, audio } = createRuntime()
    runtime.loadParsedScript(parseScript(raw, 'JP', '0400042510'))

    const s1 = await runtime.nextStep()
    expect(s1.step).toBe(1)
    expect(s1.history).toHaveLength(1)

    const s2 = await runtime.nextStep()
    expect(s2.step).toBe(2)
    expect(s2.dialogue.rawText).toBe('回答すべきオーダーはそれだけになった。')
    expect(s2.history).toHaveLength(3)
    expect(s2.history[1].rawText).toBe('“わたしたちは　なんのために”')

    const rb = await runtime.prevStep()
    expect(rb.step).toBe(1)
    expect(rb.backlogOnly).toBe(false)
    expect(rb.history).toHaveLength(1)
    expect(rb.history[0].rawText).toBe('ステップ1')

    runtime.dispose()
    audio.dispose()
  })

  it('keeps dialogue hidden if [backlogStart]..[backlogEnd] ends at script end without further visible dialogue', async () => {
    const raw = [
      '[messageOff]',
      '[backlogStart]',
      '＠',
      '履歴専用のテキスト',
      '[k]',
      '[backlogEnd]',
    ].join('\n')

    const { runtime, audio } = createRuntime()
    runtime.loadParsedScript(parseScript(raw, 'JP', '9410120110'))

    const s1 = await runtime.nextStep()
    expect(s1.dialogue.visible).toBe(false)
    expect(s1.backlogOnly).toBe(false)
    expect(s1.history).toHaveLength(1)
    expect(s1.history[0].rawText).toBe('履歴専用のテキスト')

    runtime.dispose()
    audio.dispose()
  })
})
