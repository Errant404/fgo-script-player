import { describe, expect, it } from 'vitest'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import './branch.ts'
import './branchMisc.ts'
import {
  parseBranchNotHaveSvtEquipArgs,
  parseBranchSetGrandSvtCountArgs,
  parseSelectionUseArgs,
} from './branchMisc.ts'
import './flag.ts'
import './k.ts'
import './label.ts'

function createRuntime() {
  const loader = new AssetLoader()
  const audio = new AudioEngine(loader, 'JP')
  const runtime = new ScriptRuntime(audio, loader)
  return { runtime, audio }
}

describe('[selectionUse], [branchNotHaveSvtEquip], and [branchSetGrandSvtCount]', () => {
  it('registers all three commands in commandRegistry and parses all corpus forms', () => {
    expect(commandRegistry.has('selectionUse')).toBe(true)
    expect(commandRegistry.has('branchNotHaveSvtEquip')).toBe(true)
    expect(commandRegistry.has('branchSetGrandSvtCount')).toBe(true)

    expect(parseSelectionUseArgs(['masterMale'])).toEqual({
      condition: 'masterMale',
    })
    expect(parseSelectionUseArgs(['masterFemale'])).toEqual({
      condition: 'masterFemale',
    })
    expect(parseSelectionUseArgs(['other'])).toBeNull()

    expect(
      parseBranchNotHaveSvtEquipArgs(['lblNotHave', '9807080']),
    ).toEqual({ label: 'lblNotHave', svtEquipId: '9807080' })
    expect(parseBranchNotHaveSvtEquipArgs(['lblNotHave'])).toBeNull()

    expect(
      parseBranchSetGrandSvtCountArgs(['lblSetGrandSvt', '1', 'ABOVE']),
    ).toEqual({ label: 'lblSetGrandSvt', count: 1, comparison: 'ABOVE' })
    expect(
      parseBranchSetGrandSvtCountArgs(['lblSetGrandSvt', '-1', 'ABOVE']),
    ).toBeNull()
  })

  it('skips opposite-gender selection blocks via [selectionUse] and preserves gender on rollback', async () => {
    const raw = [
      '[flag MALE false]',
      '[flag FEMALE false]',
      '[selectionUse masterMale]',
      '？1：男性選択肢',
      '[flag MALE true]',
      '？！',
      '[selectionUse masterFemale]',
      '？1：女性選択肢',
      '[flag FEMALE true]',
      '？！',
      '＠マシュ',
      '選択後',
      '[k]',
    ].join('\n')

    const { runtime, audio } = createRuntime()
    runtime.loadParsedScript(parseScript(raw, 'JP', '0100072051'))

    runtime.setMasterGender('male')
    const sPromptMale = await runtime.nextStep()
    expect(sPromptMale.pauseReason).toBe('choice')
    expect(sPromptMale.choices?.options.map((o) => o.rawText)).toEqual(['男性選択肢'])
    const sMale = await runtime.selectChoice(0)
    expect(sMale.flags).toEqual({ MALE: 'true', FEMALE: 'false' })
    expect(sMale.dialogue.rawText).toBe('選択後')
    expect(sMale.gaps).toEqual([])

    runtime.setMasterGender('female')
    const sPromptFemale = await runtime.seekToStep(1)
    expect(sPromptFemale.pauseReason).toBe('choice')
    expect(sPromptFemale.choices?.options.map((o) => o.rawText)).toEqual(['女性選択肢'])
    const sFemale = await runtime.selectChoice(0)
    expect(sFemale.flags).toEqual({ MALE: 'false', FEMALE: 'true' })
    expect(sFemale.dialogue.rawText).toBe('選択後')

    runtime.dispose()
    audio.dispose()
  })

  it('branches cleanly on [branchNotHaveSvtEquip] for owned vs unowned CE and preserves overrides across rollback', async () => {
    const raw = [
      '＠マシュ',
      '分岐前',
      '[k]',
      '[branchNotHaveSvtEquip lblNotHave 9807720]',
      '＠カイニス',
      '所持ルート',
      '[k]',
      '[branch lblEnd]',
      '[label lblNotHave]',
      '＠カイニス',
      '未所持ルート',
      '[k]',
      '[label lblEnd]',
    ].join('\n')

    const { runtime, audio } = createRuntime()
    runtime.loadParsedScript(parseScript(raw, 'JP', '9130410110'))

    // Default owned = true -> falls through
    await runtime.nextStep()
    const sOwned = await runtime.nextStep()
    expect(sOwned.dialogue.rawText).toBe('所持ルート')

    // Mark CE unowned -> jumps to lblNotHave
    runtime.setOwnedSvtEquip('9807720', false)
    const sNotOwned = await runtime.seekToStep(2)
    expect(sNotOwned.dialogue.rawText).toBe('未所持ルート')

    const rb = await runtime.prevStep()
    expect(rb.step).toBe(1)
    expect(runtime.hasSvtEquip('9807720')).toBe(false)

    runtime.dispose()
    audio.dispose()
  })

  it('branches cleanly on [branchSetGrandSvtCount] for count >= 1 vs 0 and preserves count across rollback', async () => {
    const raw = [
      '＠マシュ',
      '分岐前',
      '[k]',
      '[branchSetGrandSvtCount lblSetGrandSvt 1 ABOVE]',
      '[branch lblNotSetGrandSvt]',
      '[label lblSetGrandSvt]',
      '＠ソロモン',
      '冠位ありルート',
      '[k]',
      '[branch lblEnd]',
      '[label lblNotSetGrandSvt]',
      '＠ソロモン',
      '冠位なしルート',
      '[k]',
      '[label lblEnd]',
    ].join('\n')

    const { runtime, audio } = createRuntime()
    runtime.loadParsedScript(parseScript(raw, 'JP', '0400070620'))

    // Default grandSvtCount = 1 -> jumps to lblSetGrandSvt
    await runtime.nextStep()
    const sGrand = await runtime.nextStep()
    expect(sGrand.dialogue.rawText).toBe('冠位ありルート')

    // Set grandSvtCount = 0 -> falls through to [branch lblNotSetGrandSvt]
    runtime.setGrandSvtCount(0)
    const sNoGrand = await runtime.seekToStep(2)
    expect(sNoGrand.dialogue.rawText).toBe('冠位なしルート')

    const rb = await runtime.prevStep()
    expect(rb.step).toBe(1)
    expect(runtime.getGrandSvtCount()).toBe(0)

    runtime.dispose()
    audio.dispose()
  })
})
