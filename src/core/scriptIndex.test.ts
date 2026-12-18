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

  it('indexes looping SE stop lookahead across standalone and inline stops', () => {
    const script = parseScript(
      [
        '[se ad59]',
        'セリフ[seStop ad59 0.5]',
        '[se ad1]',
        '[soundStopAll]',
        '[seStop ad1 0.1]',
      ].join('\n'),
      'JP',
      'test',
    )
    const index = buildScriptIndex(script.nodes)

    expect(hasLaterSeStopFromIndex(index, 1, 'ad59', 1)).toBe(true)
    expect(hasLaterSeStopFromIndex(index, 3, 'ad1', 3)).toBe(false)
  })
})
