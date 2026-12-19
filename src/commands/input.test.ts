import { describe, expect, it } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import { parseInputArgs } from './input.ts'

describe('[input] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('input')).toBe(true)
    expect(commandRegistry.get('input')?.name).toBe('input')
  })

  it('parses all JP corpus [input] forms and rejects unknown modes', () => {
    expect(parseInputArgs(['name'])).toEqual({
      mode: 'name',
      targetLabel: 'inputName',
      skipStop: false,
      condition: null,
    })
    expect(parseInputArgs(['selectBranch'])).toEqual({
      mode: 'selectBranch',
      targetLabel: 'selectBranch',
      skipStop: false,
      condition: null,
    })
    expect(parseInputArgs(['selectBranchSkipTrueColor'])).toEqual({
      mode: 'selectBranchSkipTrueColor',
      targetLabel: 'selectBranch',
      skipStop: false,
      condition: null,
    })
    expect(
      parseInputArgs([
        'selectBranch',
        'skipStop',
        '"branchRouteSelect',
        '94060411',
        '6000"',
      ]),
    ).toEqual({
      mode: 'selectBranch',
      targetLabel: 'selectBranch',
      skipStop: true,
      condition: 'branchRouteSelect 94060411 6000',
    })
    expect(parseInputArgs([])).toBeNull()
    expect(parseInputArgs(['unknownMode'])).toBeNull()
  })

  it('jumps past [label selectBranch], skipping the skip-recovery restoration block', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '[charaSet A 98001000 1 マシュ]',
      '＠マシュ',
      '選択前です。',
      '[k]',
      '[input selectBranch]',
      '[charaSet Z 99999999 1 スキップ復元用]',
      '[label selectBranch]',
      '＠マシュ',
      '選択後です。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0300010910'))

    const s1 = await runtime.nextStep()
    expect(s1.dialogue.rawText).toBe('選択前です。')
    expect(s1.characters.A?.baseName).toBe('マシュ')

    const s2 = await runtime.nextStep()
    expect(s2.dialogue.rawText).toBe('選択後です。')
    // Slot Z inside the skip-recovery block MUST have been skipped
    expect(s2.characters.Z).toBeUndefined()
    expect(s2.gaps).toHaveLength(0)

    // Rollback to step 1 and advance again deterministically
    const back = await runtime.prevStep()
    expect(back.step).toBe(1)
    expect(back.dialogue.rawText).toBe('選択前です。')

    runtime.dispose()
    audio.dispose()
  })

  it('handles multiple sequential [input selectBranch] pairs without looping backward', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '[input selectBranch]',
      '[charaSet X 11111111 1 スキップ1]',
      '[label selectBranch]',
      '＠A',
      'ブロック1',
      '[k]',
      '[input selectBranch]',
      '[charaSet Y 22222222 1 スキップ2]',
      '[label selectBranch]',
      '＠A',
      'ブロック2',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0400030110'))

    const s1 = await runtime.nextStep()
    expect(s1.dialogue.rawText).toBe('ブロック1')
    expect(s1.characters.X).toBeUndefined()

    const s2 = await runtime.nextStep()
    expect(s2.dialogue.rawText).toBe('ブロック2')
    expect(s2.characters.Y).toBeUndefined()

    runtime.dispose()
    audio.dispose()
  })

  it('handles [input name] cleanly as a non-blocking continuation and records gap on invalid mode', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '＠レフ',
      '君の名前は……？',
      '[k]',
      '[input name]',
      '[charaSet A 98001000 0 マシュ]',
      '＠マシュ',
      'はじめまして。',
      '[k]',
      '[input bogus]',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100000011'))

    const s1 = await runtime.nextStep()
    expect(s1.dialogue.rawText).toBe('君の名前は……？')

    const s2 = await runtime.nextStep()
    expect(s2.dialogue.rawText).toBe('はじめまして。')
    expect(s2.characters.A?.baseName).toBe('マシュ')
    expect(s2.gaps).toEqual([
      expect.objectContaining({ command: 'input', level: 'unimplemented' }),
    ])

    const s3 = await runtime.nextStep()
    expect(s3.gaps).toHaveLength(2)
    expect(s3.gaps[0]).toMatchObject({ command: 'input', level: 'unimplemented' })
    expect(s3.gaps[1]).toMatchObject({ command: 'input' })

    runtime.dispose()
    audio.dispose()
  })
})
