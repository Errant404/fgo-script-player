import { describe, expect, it } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import { parseBranchArgs } from './branch.ts'
import { normalizeFlagValue, parseFlagArgs } from './flag.ts'

describe('[flag] and [branch] commands', () => {
  it('are auto-registered in the command registry', () => {
    expect(commandRegistry.has('flag')).toBe(true)
    expect(commandRegistry.has('branch')).toBe(true)
  })

  it('parses [flag], [branch] (1/2/3-arg), and normalizes boolean/numeric flag values', () => {
    expect(parseFlagArgs(['SEL01', 'true'])).toEqual({ key: 'SEL01', value: 'true' })
    expect(parseFlagArgs(['route1', '2'])).toEqual({ key: 'route1', value: '2' })
    expect(parseFlagArgs(['SEL01'])).toBeNull()
    expect(parseFlagArgs([])).toBeNull()

    expect(parseBranchArgs(['lblConf'])).toEqual({ label: 'lblConf' })
    expect(parseBranchArgs(['_sel01a', 'SEL01'])).toEqual({ label: '_sel01a', key: 'SEL01' })
    expect(parseBranchArgs(['sel01', 'SEL01', '1'])).toEqual({
      label: 'sel01',
      key: 'SEL01',
      expectedValue: '1',
    })
    expect(parseBranchArgs([])).toBeNull()

    expect(normalizeFlagValue('true')).toBe('1')
    expect(normalizeFlagValue('1')).toBe('1')
    expect(normalizeFlagValue('false')).toBe('0')
    expect(normalizeFlagValue('0')).toBe('0')
    expect(normalizeFlagValue(undefined)).toBe('0')
    expect(normalizeFlagValue('2')).toBe('2')
  })

  it('evaluates 3-arg boolean/numeric match, 2-arg truthy, 1-arg unconditional jumps, and rollback', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const script = [
      '[flag SEL01 false]',
      '[flag SEL02 true]',
      '＠マシュ',
      '分岐前。',
      '[k]',
      '[branch sel01 SEL01 1]',
      '[branch sel02 SEL02 1]',
      '[label sel01]',
      '＠マシュ',
      'ルート1（スキップされるべき）。',
      '[k]',
      '[branch lblEnd]',
      '[label sel02]',
      '＠マシュ',
      'ルート2に到達！',
      '[k]',
      '[branch lblEnd]',
      '[label lblEnd]',
      '[branch truthyHit SEL02]',
      '＠マシュ',
      'スキップされるべき。',
      '[k]',
      '[label truthyHit]',
      '＠マシュ',
      '2引数truthy分岐も成功！',
      '[k]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0100071240'))

    const s1 = await runtime.nextStep()
    expect(s1.dialogue.rawText).toBe('分岐前。')
    expect(s1.flags).toEqual({ SEL01: 'false', SEL02: 'true' })
    expect(s1.gaps).toHaveLength(0)

    // Should jump over sel01 directly to sel02
    const s2 = await runtime.nextStep()
    expect(s2.dialogue.rawText).toBe('ルート2に到達！')
    expect(s2.gaps).toHaveLength(0)

    // Should jump unconditionally to lblEnd, then take 2-arg truthy branch to truthyHit
    const s3 = await runtime.nextStep()
    expect(s3.dialogue.rawText).toBe('2引数truthy分岐も成功！')
    expect(s3.gaps).toHaveLength(0)

    // Rollback to step 2 restores exact route and flags
    const rb2 = await runtime.prevStep()
    expect(rb2.dialogue.rawText).toBe('ルート2に到達！')
    expect(rb2.flags).toEqual({ SEL01: 'false', SEL02: 'true' })

    runtime.dispose()
    audio.dispose()
  })

  it('supports backward shared-label jump and records non-fatal gaps on missing labels or invalid args', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const script = [
      '[flag route1 2]',
      '[branch secondRoute route1 2]',
      '[label sharedBlock]',
      '＠ダ・ヴィンチ',
      '共有ブロックを実行！',
      '[k]',
      '[branch done]',
      '[label secondRoute]',
      '[branch sharedBlock]',
      '[label done]',
      '[flag onlyKey]',
      '[branch]',
      '[branch missingLabel]',
      '＠ダ・ヴィンチ',
      '完了。',
      '[k]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '0300120210'))

    // Jumps forward to secondRoute, then backward to sharedBlock
    const s1 = await runtime.nextStep()
    expect(s1.dialogue.rawText).toBe('共有ブロックを実行！')
    expect(s1.gaps).toHaveLength(0)

    // Jumps forward to done, records 3 non-fatal gaps, continues cleanly to final line
    const s2 = await runtime.nextStep()
    expect(s2.dialogue.rawText).toBe('完了。')
    expect(s2.gaps.filter((g) => g.command === 'flag')).toHaveLength(1)
    expect(s2.gaps.filter((g) => g.command === 'branch')).toHaveLength(2)

    runtime.dispose()
    audio.dispose()
  })
})
