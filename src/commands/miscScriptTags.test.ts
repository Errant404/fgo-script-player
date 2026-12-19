import { describe, expect, it } from 'vitest'
import { AudioEngine } from '../core/audio.ts'
import {
  joinDialogueLines,
  parseDialogueTokens,
  parseSpeakerTokens,
  tokensToPlainText,
} from '../core/dialogueText.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import './end.ts'
import './k.ts'
import './label.ts'
import './miscScriptTags.ts'
import { estimateMasterNameWidthPx } from './miscScriptTags.ts'

function createRuntime(): ScriptRuntime {
  const loader = new AssetLoader()
  return new ScriptRuntime(new AudioEngine(loader), loader)
}

describe('cmd/miscScriptTags', () => {
  it('commits standalone and inline [q] dialogue without pausing', async () => {
    const script = parseScript(
      [
        '＠ナイチンゲール・サンタ',
        '関係あるのかはわかりませ[line 3]',
        '[q]',
        '＠マシュ',
        'それはそれとしておまえの血の[q]',
        '＠ダ・ヴィンチ',
        '割り込み成功！',
        '[k]',
      ].join('\n'),
      'JP',
      '9404300611',
    )

    const runtime = createRuntime()
    runtime.loadParsedScript(script)
    const state = await runtime.nextStep({ instant: true })

    expect(state.gaps).toHaveLength(0)
    expect(state.pauseReason).toBe('k')
    expect(state.dialogue.speaker).toBe('ダ・ヴィンチ')
    expect(state.dialogue.rawText).toBe('割り込み成功！')
    expect(state.history).toHaveLength(3)
    expect(state.history[0]?.rawText).toBe('関係あるのかはわかりませ[line 3]')
    expect(state.history[1]?.rawText).toBe('それはそれとしておまえの血の')
    expect(state.history[2]?.rawText).toBe('割り込み成功！')
  })

  it('branches [masterNameWidth] to lessLabel or overLabel based on estimated width', async () => {
    expect(estimateMasterNameWidthPx('藤丸', 'large')).toBe(72)

    const lessScript = parseScript(
      [
        '[masterNameWidth large 339 _Name339Less _Name339Over]',
        '[label _Name339Less]',
        '＠Ｕ－オルガマリー',
        '短い名前ね！',
        '[k]',
        '[label _Name339Over]',
        '＠Ｕ－オルガマリー',
        '長い名前ね！',
        '[k]',
      ].join('\n'),
      'JP',
      '0300131040',
    )
    const runtimeLess = createRuntime()
    runtimeLess.loadParsedScript(lessScript)
    const stateLess = await runtimeLess.nextStep({ instant: true })
    expect(stateLess.gaps).toEqual([
      expect.objectContaining({ command: 'masterNameWidth', level: 'degraded' }),
    ])
    expect(stateLess.dialogue.rawText).toBe('短い名前ね！')

    const overScript = parseScript(
      [
        '[masterNameWidth large 40 _NameLess _NameOver]',
        '[label _NameLess]',
        '＠Ｕ－オルガマリー',
        '短い名前ね！',
        '[k]',
        '[label _NameOver]',
        '＠Ｕ－オルガマリー',
        '長い名前ね！',
        '[k]',
      ].join('\n'),
      'JP',
      '0300131040',
    )
    const runtimeOver = createRuntime()
    runtimeOver.loadParsedScript(overScript)
    const stateOver = await runtimeOver.nextStep({ instant: true })
    expect(stateOver.gaps).toEqual([
      expect.objectContaining({ command: 'masterNameWidth', level: 'degraded' }),
    ])
    expect(stateOver.dialogue.rawText).toBe('長い名前ね！')
  })

  it('handles [interruption] as early script termination and [questMessageOverwrite] as clean no-op', async () => {
    const script = parseScript(
      [
        '[questMessageOverwrite 80278]',
        '[interruption]',
        '＠マシュ',
        '到達しないセリフ',
        '[k]',
      ].join('\n'),
      'JP',
      '0400070720',
    )
    const runtime = createRuntime()
    runtime.loadParsedScript(script)
    const state = await runtime.nextStep({ instant: true })
    expect(state.gaps).toEqual([
      expect.objectContaining({ command: 'questMessageOverwrite', level: 'unimplemented' }),
    ])
    expect(state.pauseReason).toBe('end')
    expect(state.dialogue.visible).toBe(false)
  })

  it('renders [line3], [line2], and standalone/inline/speaker [servantName ...] with zero gaps', async () => {
    const script = parseScript(
      [
        '＠',
        '[line3]',
        '霊基が衝撃を受けた[line2]',
        '[k]',
        '＠C：[servantName 202100:アーチャー・インフェルノ:巴御前]',
        '[servantName 602900:パライソ:千代女]',
        'さん！',
        '[k]',
      ].join('\n'),
      'JP',
      '9160260131',
    )
    const runtime = createRuntime()
    runtime.loadParsedScript(script)

    const s1 = await runtime.nextStep({ instant: true })
    expect(s1.gaps).toHaveLength(0)
    expect(tokensToPlainText(parseDialogueTokens(s1.dialogue.rawText))).toBe(
      '───\n霊基が衝撃を受けた──',
    )

    const s2 = await runtime.nextStep({ instant: true })
    expect(s2.gaps).toHaveLength(0)
    expect(tokensToPlainText(parseSpeakerTokens(s2.dialogue.speaker))).toBe('巴御前')
    expect(tokensToPlainText(parseDialogueTokens(s2.dialogue.rawText))).toBe('千代女さん！')
    expect(
      joinDialogueLines(['[servantName 602900:パライソ:千代女]', 'さん！']),
    ).toBe('[servantName 602900:パライソ:千代女]さん！')
  })
})
