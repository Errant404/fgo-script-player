import { describe, expect, it } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import {
  parseBranchRouteSelectArgs,
  parseBranchRouteSelectCountArgs,
  parseRevivalBranchArgs,
} from './branchRouteSelect.ts'

describe('[branchRouteSelect], [branchNotRouteSelect], [branchRouteSelectCount], [revivalBranch]', () => {
  it('parses all corpus parameter forms and rejects malformed arguments', () => {
    expect(
      parseBranchRouteSelectArgs(['select_answer_01', '3000810', '5000']),
    ).toEqual({
      label: 'select_answer_01',
      questId: '3000810',
      routeId: '5000',
    })
    expect(parseBranchRouteSelectArgs(['only_one'])).toBeNull()

    expect(
      parseBranchRouteSelectCountArgs([
        'truthflag1',
        '2',
        'EQUAL',
        '3000910,3000919',
        '2030,2060',
      ]),
    ).toEqual({
      label: 'truthflag1',
      count: 2,
      operator: 'EQUAL',
      questIds: ['3000910', '3000919'],
      routeIds: ['2030', '2060'],
    })
    expect(
      parseBranchRouteSelectCountArgs(['lbl', '2', 'BOGUS', '1', '2']),
    ).toBeNull()

    expect(parseRevivalBranchArgs(['lblNormal', 'lblRevival'])).toEqual({
      normalLabel: 'lblNormal',
      revivalLabel: 'lblRevival',
    })
    expect(parseRevivalBranchArgs(['lblNormal'])).toBeNull()
  })

  it('branches via [branchRouteSelect] / [branchNotRouteSelect] with leading-zero normalization and rollback', async () => {
    const scriptText = [
      'Start[k]',
      '[branchRouteSelect lblYes 03001311 1000]',
      '[branchNotRouteSelect lblNo 03001311 1000]',
      '[label lblYes]',
      'Selected route![k]',
      '[branch lblEnd]',
      '[label lblNo]',
      'Not selected route![k]',
      '[label lblEnd]',
      'Done[k]',
    ].join('\n')

    const loader = new AssetLoader()
    const audio = new AudioEngine(loader)
    const runtime = new ScriptRuntime(audio, loader, null)
    runtime.loadParsedScript(parseScript(scriptText))

    // Default (route not selected) -> takes branchNotRouteSelect
    await runtime.nextStep()
    let st = await runtime.nextStep()
    expect(st.dialogue.rawText).toBe('Not selected route!')
    expect(st.gaps).toHaveLength(0)

    // Enable route using unpadded questId '3001311' (matches '03001311') and replay from step 1
    runtime.setRouteSelected('3001311', '1000', true)
    await runtime.prevStep()
    st = await runtime.nextStep()
    expect(st.dialogue.rawText).toBe('Selected route!')
    expect(runtime.isRouteSelected('03001311', '1000')).toBe(true)

    audio.dispose()
  })

  it('evaluates EQUAL and ABOVE in [branchRouteSelectCount] including single-questId multi-routeId broadcast', async () => {
    const scriptText = [
      '[branchRouteSelectCount lblTruth 2 EQUAL 3000910,3000919 2030,2060]',
      '[branchRouteSelectCount lblSingleQ 1 EQUAL 05000102 1000,2000,3000]',
      '[branchRouteSelectCount lblAbove 1 ABOVE 3000910,3000919 2030,2060]',
      'None[k]',
      '[branch lblEnd]',
      '[label lblTruth]',
      'Truth[k]',
      '[branch lblEnd]',
      '[label lblSingleQ]',
      'SingleQuestMultiRoute[k]',
      '[branch lblEnd]',
      '[label lblAbove]',
      'Above[k]',
      '[label lblEnd]',
      'End[k]',
    ].join('\n')

    const loader = new AssetLoader()
    const audio = new AudioEngine(loader)
    const runtime = new ScriptRuntime(audio, loader, null)
    runtime.loadParsedScript(parseScript(scriptText))

    // 0 selected -> falls through to None
    let st = await runtime.nextStep()
    expect(st.dialogue.rawText).toBe('None')

    // Broadcast single questId '05000102' across 3 routeIds (selecting 3rd routeId '3000')
    runtime.setRouteSelected('05000102', '3000', true)
    st = await runtime.seekToStep(1)
    expect(st.dialogue.rawText).toBe('SingleQuestMultiRoute')
    runtime.setRouteSelected('05000102', '3000', null)

    // 1 selected -> matches 1 ABOVE
    runtime.setRouteSelected('3000910', '2030', true)
    st = await runtime.seekToStep(1)
    expect(st.dialogue.rawText).toBe('Above')

    // 2 selected -> matches 2 EQUAL
    runtime.setRouteSelected('3000919', '2060', true)
    st = await runtime.seekToStep(1)
    expect(st.dialogue.rawText).toBe('Truth')

    audio.dispose()
  })

  it('branches via [revivalBranch] for normal vs revival mode and preserves setting across prevStep()', async () => {
    const scriptText = [
      'Intro[k]',
      '[revivalBranch lblNormal lblRevival]',
      '[label lblNormal]',
      'Normal Event[k]',
      '[branch lblEnd]',
      '[label lblRevival]',
      'Revival Rerun[k]',
      '[label lblEnd]',
      'End[k]',
    ].join('\n')

    const loader = new AssetLoader()
    const audio = new AudioEngine(loader)
    const runtime = new ScriptRuntime(audio, loader, null)
    runtime.loadParsedScript(parseScript(scriptText))

    await runtime.nextStep()
    let st = await runtime.nextStep()
    expect(st.dialogue.rawText).toBe('Normal Event')

    runtime.setRevivalEvent(true)
    await runtime.prevStep()
    st = await runtime.nextStep()
    expect(st.dialogue.rawText).toBe('Revival Rerun')
    expect(runtime.getRevivalEvent()).toBe(true)

    audio.dispose()
  })
})
