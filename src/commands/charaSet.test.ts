import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import { parseCharaSetArgs } from './charaSet.ts'

describe('[charaSet] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('charaSet')).toBe(true)
    expect(commandRegistry.get('charaSet')?.name).toBe('charaSet')
  })

  it('parses standard, empty baseName, multi-word baseName, leading-zero ID, and unusual slot keys', () => {
    expect(parseCharaSetArgs(['A', '98001000', '0', 'マシュ'])).toEqual({
      slot: 'A',
      charaGraphId: '98001000',
      basePosition: 0,
      baseName: 'マシュ',
      invalidPosition: undefined,
    })

    // 3-arg empty baseName (JP/9400050110:L85)
    expect(parseCharaSetArgs(['D', '98006200', '1'])).toEqual({
      slot: 'D',
      charaGraphId: '98006200',
      basePosition: 1,
      baseName: '',
      invalidPosition: undefined,
    })

    // Multi-word baseName (JP/9170100120:L11)
    expect(
      parseCharaSetArgs(['F', '98016000', '1', 'ローマ兵', 'or', '連合兵']),
    ).toEqual({
      slot: 'F',
      charaGraphId: '98016000',
      basePosition: 1,
      baseName: 'ローマ兵 or 連合兵',
      invalidPosition: undefined,
    })

    // Leading-zero 11-digit charaGraphId (JP/9408790510:L10)
    expect(parseCharaSetArgs(['D', '00000000000', '1', '？？？'])).toEqual({
      slot: 'D',
      charaGraphId: '00000000000',
      basePosition: 1,
      baseName: '？？？',
      invalidPosition: undefined,
    })

    // Non-ASCII / multi-char slot keys (JP/0200030220:L10, JP/9401530510:L425, JP/9406900110:L11)
    expect(parseCharaSetArgs(['?', '1098118700', '1', 'セイバー・エンピレオ'])?.slot).toBe('?')
    expect(parseCharaSetArgs(['Ā', '98001000', '1', 'マシュ'])?.slot).toBe('Ā')
    expect(parseCharaSetArgs(['C195', '99502600', '1', 'マシュ'])?.slot).toBe('C195')

    // Missing required arguments
    expect(parseCharaSetArgs(['A', '98001000'])).toBeNull()
  })

  it('registers slots in hidden state without triggering texture fetches', async () => {
    const loader = new AssetLoader()
    const loadTextureSpy = vi.spyOn(loader, 'loadTexture')
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '[charaSet A 98001000 0 マシュ]',
      '[charaSet B 98003000 2 Dr.ロマン]',
      '[charaSet C 98002000 1 フォウ]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100000010'))

    const s1 = await runtime.nextStep()
    expect(s1.characters.A).toEqual({
      slot: 'A',
      charaGraphId: '98001000',
      basePosition: 0,
      baseName: 'マシュ',
      visible: false,
      alpha: 0,
      face: 0,
      depth: 0,
      scale: 1,
    })

    await runtime.nextStep()
    const s3 = await runtime.nextStep()
    expect(Object.keys(s3.characters)).toEqual(['A', 'B', 'C'])
    expect(s3.characters.B.basePosition).toBe(2)
    expect(s3.characters.C.basePosition).toBe(1)
    expect(loadTextureSpy).not.toHaveBeenCalled()

    runtime.dispose()
    audio.dispose()
  })

  it('replaces and resets slot state on mid-script re-assignment and restores on rollback', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '[charaSet A 98001000 1 ？？？]',
      '＠？？？',
      'はじめまして。',
      '[k]',
      '[charaSet A 8001000 0 マシュ]',
      '＠マシュ',
      'マシュ・キリエライトです。',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100000011'))

    // Step 1: initial [charaSet A]
    const s1 = await runtime.nextStep()
    expect(s1.characters.A.charaGraphId).toBe('98001000')
    expect(s1.characters.A.basePosition).toBe(1)
    expect(s1.characters.A.baseName).toBe('？？？')

    // Step 2: first [k]
    await runtime.nextStep()

    // Step 3: mid-script re-assignment of slot A
    const s3 = await runtime.nextStep()
    expect(s3.characters.A).toEqual({
      slot: 'A',
      charaGraphId: '8001000',
      basePosition: 0,
      baseName: 'マシュ',
      visible: false,
      alpha: 0,
      face: 0,
      depth: 0,
      scale: 1,
    })

    // Rollback to step 2 restores original slot A definition
    const rolledBack = await runtime.prevStep()
    expect(rolledBack.step).toBe(2)
    expect(rolledBack.characters.A.charaGraphId).toBe('98001000')
    expect(rolledBack.characters.A.basePosition).toBe(1)
    expect(rolledBack.characters.A.baseName).toBe('？？？')

    runtime.dispose()
    audio.dispose()
  })

  it('executes inline [charaSet] embedded inside dialogue lines', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '＠マシュ',
      '……。[charaSet E 3035001 1 秦良玉]',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0300031110'))
    const s1 = await runtime.nextStep()
    expect(s1.characters.E).toEqual({
      slot: 'E',
      charaGraphId: '3035001',
      basePosition: 1,
      baseName: '秦良玉',
      visible: false,
      alpha: 0,
      face: 0,
      depth: 0,
      scale: 1,
    })
    expect(s1.dialogue.rawText).toBe('……。')

    runtime.dispose()
    audio.dispose()
  })
})
