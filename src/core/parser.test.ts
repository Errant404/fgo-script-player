import { describe, expect, it } from 'vitest'
import { parseFadeColor } from './color.ts'
import { extractInlineCommands, parseScript } from './parser.ts'

describe('parser & color utilities', () => {
  it('parses standalone commands, speakers, dialogue, and inline [k]', () => {
    const raw = [
      '＄01-00-00-00-1-0',
      '[soundStopAll]',
      '[fadein black 1][wait fade]',
      '＠[51d4ff]アナウンス[-]',
      '前半[k]後半',
    ].join('\n')

    const parsed = parseScript(raw, 'JP', 'test')
    expect(parsed.nodes.map((n) => n.kind)).toEqual([
      'comment',
      'command',
      'command',
      'command',
      'speaker',
      'text',
      'command',
      'text',
    ])

    const cmdNodes = parsed.nodes.filter((n) => n.kind === 'command')
    expect(cmdNodes.map((n) => n.command.name)).toEqual([
      'soundStopAll',
      'fadein',
      'wait',
      'k',
    ])
  })

  it('extracts registered inline commands while preserving formatting tags', () => {
    const { commands, cleanedText } = extractInlineCommands(
      '[51d4ff]テスト[-][bgm BGM_EVENT_79 0.1 0.8][r]続き',
      31,
      (name) => name === 'bgm',
    )
    expect(commands).toHaveLength(1)
    expect(commands[0].name).toBe('bgm')
    expect(commands[0].args).toEqual(['BGM_EVENT_79', '0.1', '0.8'])
    expect(cleanedText).toBe('[51d4ff]テスト[-][r]続き')
  })

  it('parses named, 6-digit hex, and 8-digit RGBA fade colors', () => {
    expect(parseFadeColor('black')).toEqual({ rgb: 0x000000, alpha: 1, valid: true })
    expect(parseFadeColor('white')).toEqual({ rgb: 0xffffff, alpha: 1, valid: true })
    expect(parseFadeColor('dc143c')).toEqual({ rgb: 0xdc143c, alpha: 1, valid: true })
    const hex8 = parseFadeColor('FF000080')
    expect(hex8.valid).toBe(true)
    expect(hex8.rgb).toBe(0xff0000)
    expect(hex8.alpha).toBeCloseTo(0x80 / 255, 5)
    expect(parseFadeColor('D').valid).toBe(false)
  })

  it('classifies all JP choice-line forms as non-dialogue while preserving bare ？ dialogue', () => {
    const raw = [
      '？1：……何かの鳴き声……？',
      '？1,5010：クリストファー君！',
      '？2,6010：別の選択肢',
      '？1,1000,saveMaterial：それはどういう……？',
      '？1,7000,none,trueRoute：頭突き！',
      '？？,5006：選択無し：10.0 SE_23,23_ade891 SE_23,23_ade903',
      '？！',
      '？',
      '？？？',
    ].join('\n')

    const parsed = parseScript(raw, 'JP', '9406041120')
    expect(parsed.nodes.map((n) => n.kind)).toEqual([
      'comment',
      'comment',
      'comment',
      'comment',
      'comment',
      'comment',
      'comment',
      'text',
      'text',
    ])
  })
})
