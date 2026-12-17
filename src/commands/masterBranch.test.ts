import { describe, expect, it } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import { parseMasterBranchArgs } from './masterBranch.ts'

describe('[masterBranch] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('masterBranch')).toBe(true)
  })

  it('parses 2-arg male/female label pairs and rejects missing arguments', () => {
    expect(parseMasterBranchArgs(['_Male', '_Female'])).toEqual({
      maleLabel: '_Male',
      femaleLabel: '_Female',
    })
    expect(parseMasterBranchArgs(['lblBoy', 'lblGirl'])).toEqual({
      maleLabel: 'lblBoy',
      femaleLabel: 'lblGirl',
    })
    expect(parseMasterBranchArgs(['_Male'])).toBeNull()
    expect(parseMasterBranchArgs([])).toBeNull()
  })

  it('branches deterministically to male or female label and preserves masterGender across rollback', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const script = [
      '＠マシュ',
      '性別分岐前。',
      '[k]',
      '[masterBranch _Male _Female]',
      '[label _Male]',
      '＠マシュ',
      '男性マスター向けルート。',
      '[k]',
      '[branch _branchEnd]',
      '[label _Female]',
      '＠マシュ',
      '女性マスター向けルート。',
      '[k]',
      '[label _branchEnd]',
      '＠マシュ',
      '合流しました。',
      '[k]',
      '[end]',
    ].join('\n')

    const parsed = parseScript(script, 'JP', '0300050620')

    // Male path (default)
    runtime.loadParsedScript(parsed)
    await runtime.nextStep()
    const m2 = await runtime.nextStep()
    expect(m2.masterGender).toBe('male')
    expect(m2.dialogue.rawText).toBe('男性マスター向けルート。')
    expect(m2.gaps).toHaveLength(0)

    const m3 = await runtime.nextStep()
    expect(m3.dialogue.rawText).toBe('合流しました。')

    // Female path + rollback determinism
    runtime.setMasterGender('female')
    runtime.loadParsedScript(parsed)
    await runtime.nextStep()
    const f2 = await runtime.nextStep()
    expect(f2.masterGender).toBe('female')
    expect(f2.dialogue.rawText).toBe('女性マスター向けルート。')
    expect(f2.gaps).toHaveLength(0)

    const f3 = await runtime.nextStep()
    expect(f3.dialogue.rawText).toBe('合流しました。')

    // Rollback to step 2 preserves female masterGender and replays female branch
    const rb2 = await runtime.prevStep()
    expect(rb2.masterGender).toBe('female')
    expect(rb2.dialogue.rawText).toBe('女性マスター向けルート。')

    runtime.dispose()
    audio.dispose()
  })

  it('records non-fatal gaps on missing arguments or missing target label', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const script = [
      '[masterBranch _OnlyOne]',
      '[masterBranch _MissingMale _MissingFemale]',
      '＠マシュ',
      '継続。',
      '[k]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', 'test'))
    const st = await runtime.nextStep()
    expect(st.dialogue.rawText).toBe('継続。')
    expect(st.gaps.filter((g) => g.command === 'masterBranch')).toHaveLength(2)

    runtime.dispose()
    audio.dispose()
  })
})
