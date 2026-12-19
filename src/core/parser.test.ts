import { describe, expect, it } from 'vitest'
import { parseFadeColor } from './color.ts'
import {
  extractInlineCommands,
  findInlineGapTags,
  parseScript,
} from './parser.ts'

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

  it('parses all JP choice-line forms into structured choice nodes while preserving bare ？ dialogue', () => {
    const raw = [
      '？1：……何かの鳴き声……？',
      '？1,5010：クリストファー君！',
      '？2,6010：別の選択肢',
      '？1,1000,saveMaterial：それはどういう……？',
      '？1,7000,none,trueRoute：頭突き！',
      '？？,5006：選択無し：10.0 SE_23,23_ade891 SE_23,23_ade903',
      '？1：ジシュカは味方なの？；hide_sel1',
      '？！',
      '？',
      '？？？',
    ].join('\n')

    const parsed = parseScript(raw, 'JP', '9406041120')
    expect(parsed.nodes.map((n) => n.kind)).toEqual([
      'choice',
      'choice',
      'choice',
      'choice',
      'choice',
      'choice',
      'choice',
      'choiceEnd',
      'text',
      'text',
    ])
    expect(parsed.nodes[0]).toEqual({
      kind: 'choice',
      index: 1,
      rawText: '……何かの鳴き声……？',
      params: [],
      isTimeoutFallback: false,
      line: 1,
    })
    expect(parsed.nodes[3]).toEqual({
      kind: 'choice',
      index: 1,
      rawText: 'それはどういう……？',
      routeId: '1000',
      params: ['1000', 'saveMaterial'],
      isTimeoutFallback: false,
      line: 4,
    })
    expect(parsed.nodes[5]).toEqual({
      kind: 'choice',
      index: null,
      rawText: '選択無し：10.0 SE_23,23_ade891 SE_23,23_ade903',
      routeId: '5006',
      params: ['5006'],
      isTimeoutFallback: true,
      line: 6,
    })
    expect(parsed.nodes[6]).toEqual({
      kind: 'choice',
      index: 1,
      rawText: 'ジシュカは味方なの？',
      hideFlag: 'hide_sel1',
      params: [],
      isTimeoutFallback: false,
      line: 7,
    })
  })

  it('detects degraded and unimplemented inline bracket tags via findInlineGapTags', () => {
    const gaps = findInlineGapTags(
      'マスター名[%5]、イベント[tRaidShortName]開始[scrollStop][unknownInline foo]',
      42,
      (name) => name === 'bgm',
    )
    expect(gaps).toEqual([
      expect.objectContaining({ name: '%5', level: 'degraded', line: 42 }),
      expect.objectContaining({ name: 'tRaidShortName', level: 'degraded', line: 42 }),
      expect.objectContaining({ name: 'scrollStop', level: 'unimplemented', line: 42 }),
      expect.objectContaining({ name: 'unknownInline', level: 'unimplemented', line: 42 }),
    ])
  })
})
