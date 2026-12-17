import { describe, expect, it } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import { parseLabelArgs } from './label.ts'

describe('[label] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('label')).toBe(true)
    expect(commandRegistry.get('label')?.name).toBe('label')
  })

  it('parses label names and rejects missing argument', () => {
    expect(parseLabelArgs(['inputName'])).toEqual({ name: 'inputName' })
    expect(parseLabelArgs(['selectBranch'])).toEqual({ name: 'selectBranch' })
    expect(parseLabelArgs(['_Male'])).toEqual({ name: '_Male' })
    expect(parseLabelArgs([])).toBeNull()
    expect(parseLabelArgs(['   '])).toBeNull()
  })

  it('passes through sequentially with zero gaps, preserving state and supporting duplicate labels and rollback', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '＠マシュ',
      '一行目。',
      '[k]',
      '[label selectBranch]',
      '＠マシュ',
      '二行目。',
      '[k]',
      '[label selectBranch]',
      '＠マシュ',
      '三行目。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0400030110'))

    const s1 = await runtime.nextStep()
    expect(s1.dialogue.rawText).toBe('一行目。')

    const s2 = await runtime.nextStep()
    expect(s2.dialogue.rawText).toBe('二行目。')
    expect(s2.gaps.filter((g) => g.command === 'label')).toHaveLength(0)

    const s3 = await runtime.nextStep()
    expect(s3.dialogue.rawText).toBe('三行目。')
    expect(s3.gaps.filter((g) => g.command === 'label')).toHaveLength(0)

    const rolledBack = await runtime.prevStep()
    expect(rolledBack.step).toBe(2)
    expect(rolledBack.dialogue.rawText).toBe('二行目。')
    expect(rolledBack.gaps.filter((g) => g.command === 'label')).toHaveLength(0)

    runtime.dispose()
    audio.dispose()
  })

  it('records a gap defensively when label name is missing', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    runtime.loadParsedScript(parseScript('[label]\n＠マシュ\nテスト\n[k]\n', 'JP', 'test'))
    const s1 = await runtime.nextStep()
    expect(s1.gaps.some((g) => g.command === 'label' && g.raw === '[label]')).toBe(true)

    runtime.dispose()
    audio.dispose()
  })
})
