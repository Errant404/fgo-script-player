import { describe, expect, it } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import {
  countRevealUnits,
  parseDialogueTokens,
  parseSpeakerTokens,
  tokensToPlainText,
} from '../core/dialogueText.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'

describe('[k] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('k')).toBe(true)
    expect(commandRegistry.get('k')?.name).toBe('k')
  })

  it('commits speaker + multi-line dialogue and pauses on [k]', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '＠[51d4ff]アナウンス[-]',
      '[51d4ff][line 3]塩基配列　　ヒトゲノムと確認[-][r][51d4ff][line 3]霊器属性　　善性・中立と確認[-]',
      '[k]',
      '',
      '＠[51d4ff]アナウンス[-]',
      '[51d4ff]ようこそ、人類の未来を語る資料館へ。[-][r][51d4ff]ここは[#人理継続保障機関:じんりけいぞくほしょうきかん]　カルデア。[-]',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100000010'))

    const s1 = await runtime.nextStep()
    expect(s1.step).toBe(1)
    expect(s1.paused).toBe(true)
    expect(s1.pauseReason).toBe('k')
    expect(s1.dialogue.visible).toBe(true)
    expect(s1.dialogue.speaker).toBe('[51d4ff]アナウンス[-]')
    expect(s1.dialogue.commitId).toBe(1)
    expect(s1.dialogue.instantReveal).toBe(false)
    expect(s1.dialogue.sourceRange).toEqual([1, 3])
    expect(s1.history).toHaveLength(1)

    const s2 = await runtime.nextStep()
    expect(s2.step).toBe(2)
    expect(s2.pauseReason).toBe('k')
    expect(s2.dialogue.commitId).toBe(2)
    expect(s2.dialogue.instantReveal).toBe(false)
    expect(s2.dialogue.rawText).toContain('[#人理継続保障機関:じんりけいぞくほしょうきかん]')
    expect(s2.history).toHaveLength(2)

    runtime.dispose()
    audio.dispose()
  })

  it('handles inline mid-line [k] and preserves speaker for trailing text (JP/9408880220:L455)', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '＠メアリー',
      'アンは前向きだなぁ。[k][charaFace P 4]……ところでボクの首、本ッ当にちゃんとついてる？',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '9408880220'))

    const s1 = await runtime.nextStep()
    expect(s1.pauseReason).toBe('k')
    expect(s1.dialogue.speaker).toBe('メアリー')
    expect(s1.dialogue.rawText).toBe('アンは前向きだなぁ。')

    const s2 = await runtime.nextStep()
    expect(s2.pauseReason).toBe('k')
    expect(s2.dialogue.speaker).toBe('メアリー')
    expect(s2.dialogue.rawText).toContain('……ところでボクの首')

    runtime.dispose()
    audio.dispose()
  })

  it('handles empty dialogue pause and consecutive [k] pauses', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '＠',
      '',
      '[k]',
      '＠グレイ＆ペルセポネ',
      '[f large]いけえええええええ！',
      '[k]',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '9130080210'))

    const s1 = await runtime.nextStep()
    expect(s1.pauseReason).toBe('k')
    expect(s1.dialogue.visible).toBe(true)
    expect(s1.dialogue.speaker).toBe('')
    expect(s1.dialogue.rawText).toBe('')

    const s2 = await runtime.nextStep()
    expect(s2.pauseReason).toBe('k')
    expect(s2.dialogue.speaker).toBe('グレイ＆ペルセポネ')
    expect(s2.dialogue.rawText).toBe('[f large]いけえええええええ！')

    const s3 = await runtime.nextStep()
    expect(s3.pauseReason).toBe('k')
    expect(s3.dialogue.commitId).toBe(3)
    expect(s3.dialogue.rawText).toBe('')

    runtime.dispose()
    audio.dispose()
  })

  it('snaps typewriter on seekToStep and prevStep rollback while preserving history', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '＠ネモ',
      '一行目。[r]二行目。',
      '[k]',
      '＠ネモ',
      '三行目。',
      '[k]',
      '＠ネモ',
      '四行目。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0400000110'))

    const sought = await runtime.seekToStep(3)
    expect(sought.step).toBe(3)
    expect(sought.dialogue.instantReveal).toBe(true)
    expect(sought.dialogue.rawText).toBe('四行目。')
    expect(sought.history).toHaveLength(3)

    const rolledBack = await runtime.prevStep()
    expect(rolledBack.step).toBe(2)
    expect(rolledBack.dialogue.instantReveal).toBe(true)
    expect(rolledBack.dialogue.rawText).toBe('三行目。')
    expect(rolledBack.history).toHaveLength(2)

    runtime.dispose()
    audio.dispose()
  })

  it('restart() replays step 1 live with typewriter instead of snapping like seekToStep', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '＠ネモ',
      '一行目。',
      '[k]',
      '＠ネモ',
      '二行目。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0400000110'))
    await runtime.seekToStep(2)

    const restarted = await runtime.restart()
    expect(restarted.step).toBe(1)
    expect(restarted.pauseReason).toBe('k')
    expect(restarted.dialogue.rawText).toBe('一行目。')
    expect(restarted.dialogue.instantReveal).toBe(false)
    expect(restarted.history).toHaveLength(1)

    runtime.dispose()
    audio.dispose()
  })
})

describe('dialogueText parser', () => {
  it('parses [r], [#kanji:ruby], hex colors, [line N], [%1], [&m:f], [f ...], and [speed N]', () => {
    const tokens = parseDialogueTokens(
      '[51d4ff][line 3]ここは[#人理継続保障機関:じんりけいぞくほしょうきかん][-][r][%1]と[&彼:彼女][speed 32][f large]！[speed -][f -]',
    )
    expect(tokensToPlainText(tokens)).toBe('───ここは人理継続保障機関\n藤丸と彼！')
    expect(tokens.some((t) => t.kind === 'ruby' && t.base === '人理継続保障機関' && t.ruby === 'じんりけいぞくほしょうきかん')).toBe(true)
    expect(tokens.some((t) => t.kind === 'br')).toBe(true)
    const bang = tokens.find((t) => t.kind === 'char' && t.text === '！')
    expect(bang && bang.kind === 'char' && bang.fontSize).toBe('large')
    expect(bang && bang.kind === 'char' && bang.speedCps).toBe(32)
    expect(countRevealUnits(tokens)).toBe(12)
  })

  it('strips slot prefix from speaker names (＠A：？？？ -> ？？？) and strips unknown inline commands', () => {
    const speaker = parseSpeakerTokens('A：？？？')
    expect(tokensToPlainText(speaker)).toBe('？？？')

    const body = parseDialogueTokens('[charaFace P 4]……ところでボクの首')
    expect(tokensToPlainText(body)).toBe('……ところでボクの首')
  })
})
