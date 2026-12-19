import { describe, expect, it } from 'vitest'
import { parseScript } from './parser.ts'
import {
  buildScriptIndex,
  findLabelTargetPc,
  hasLaterSeStopFromIndex,
} from './scriptIndex.ts'

describe('scriptIndex', () => {
  it('indexes labels, choice blocks, selectionUse skips, and ifClear/else pairs', () => {
    const script = parseScript(
      [
        '[ifClear 100]',
        '[label loop]',
        '[else]',
        '[endIf]',
        '[selectionUse masterMale]',
        '？1：男',
        '？2：女',
        '？！',
        '[branch loop]',
      ].join('\n'),
      'JP',
      'test',
    )
    const index = buildScriptIndex(script.nodes)

    expect(findLabelTargetPc(index, 'loop', 0)).toBe(2)
    expect(findLabelTargetPc(index, 'loop', 5)).toBe(2)
    expect(findLabelTargetPc(index, 'missing', 0)).toBeNull()

    expect(index.ifClearSkipByPc.get(1)).toBe(2)
    expect(index.elseSkipByPc.get(3)).toBe(3)

    expect(index.selectionSkipByPc.get(5)).toBe(8)
    const choiceBlock = index.choiceBlocksByPc.get(5)
    expect(choiceBlock?.options.map((o) => o.rawText)).toEqual(['男', '女'])
    expect(choiceBlock?.endPc).toBe(8)
  })

  it('indexes looping SE stop lookahead and ignores stops after re-trigger or soundStopAllFade', () => {
    const script = parseScript(
      [
        '[se ad59]',
        'セリフ[seStop ad59 0.5]',
        '[se ad1]',
        '[soundStopAll]',
        '[seStop ad1 0.1]',
        '[cueSe SE_25 25_ade1287]',
        '[cueSe SE_25 25_ade1287]',
        '[cueSeStop 25_ade1287 1.0]',
        '[se ad2]',
        '[soundStopAllFade 1.0]',
        '[seStop ad2 0.2]',
      ].join('\n'),
      'JP',
      'test',
    )
    const index = buildScriptIndex(script.nodes)

    expect(hasLaterSeStopFromIndex(index, 1, 'ad59', 1)).toBe(true)
    expect(hasLaterSeStopFromIndex(index, 3, 'ad1', 3)).toBe(false)
    // Early cueSe at line 6 must not pair with stop after line 7 re-trigger
    expect(hasLaterSeStopFromIndex(index, 6, '25_ade1287', 6)).toBe(false)
    // Re-triggered cueSe at line 7 still pairs with line 8 stop
    expect(hasLaterSeStopFromIndex(index, 7, '25_ade1287', 7)).toBe(true)
    expect(hasLaterSeStopFromIndex(index, 9, 'ad2', 9)).toBe(false)
  })
})
