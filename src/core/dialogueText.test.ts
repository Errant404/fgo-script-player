import { describe, expect, it } from 'vitest'
import '../commands/index.ts'
import { AudioEngine } from './audio.ts'
import {
  parseDialogueTokens,
  parseLineCount,
  tokensToPlainText,
} from './dialogueText.ts'
import { AssetLoader } from './loader.ts'
import { parseScript } from './parser.ts'
import { ScriptRuntime } from './runtime.ts'

describe('[line] dialogue tag', () => {
  it('parses integer, fractional, zero, negative, omitted, and large N without artificial clamps', () => {
    expect(parseLineCount(undefined)).toBe(1)
    expect(parseLineCount('')).toBe(1)
    expect(parseLineCount('3')).toBe(3)
    expect(parseLineCount('16')).toBe(16)
    expect(parseLineCount('28')).toBe(28)
    expect(parseLineCount('80')).toBe(80)
    expect(parseLineCount('3.9')).toBe(3)
    expect(parseLineCount('0')).toBe(0)
    expect(parseLineCount('-4')).toBe(0)
    expect(parseLineCount('abc')).toBe(1)
  })

  it('expands inline [line N] and preserves active color and font size', () => {
    const tokens = parseDialogueTokens('[51d4ff][line 3]塩基配列[-][f large][line 2][f -]')
    expect(tokensToPlainText(tokens)).toBe('───塩基配列──')
    expect(tokens[0]).toMatchObject({ kind: 'char', text: '─', color: '#51d4ff', fontSize: 'normal' })
    expect(tokens[2]).toMatchObject({ kind: 'char', text: '─', color: '#51d4ff', fontSize: 'normal' })
    expect(tokens[7]).toMatchObject({ kind: 'char', text: '─', color: undefined, fontSize: 'large' })
  })

  it('handles zero-length [line 0] cleanly by emitting zero dashes', () => {
    const tokens = parseDialogueTokens('前[line 0]後')
    expect(tokensToPlainText(tokens)).toBe('前後')
  })

  it('treats standalone [line N] lines as dialogue text with zero gaps and preserves history', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '＠ジャンヌ',
      '[line 4]',
      '[k]',
      '＠？？？',
      '[line 16]',
      '[k]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100010510'))

    const s1 = await runtime.nextStep()
    expect(s1.gaps).toHaveLength(0)
    expect(tokensToPlainText(parseDialogueTokens(s1.dialogue.rawText))).toBe('────')
    expect(s1.history).toHaveLength(1)
    expect(tokensToPlainText(parseDialogueTokens(s1.history[0].rawText))).toBe('────')

    const s2 = await runtime.nextStep()
    expect(s2.gaps).toHaveLength(0)
    expect(tokensToPlainText(parseDialogueTokens(s2.dialogue.rawText))).toBe('─'.repeat(16))
    expect(s2.history).toHaveLength(2)

    runtime.dispose()
    audio.dispose()
  })
})
