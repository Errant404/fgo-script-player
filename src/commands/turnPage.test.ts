import { describe, expect, it } from 'vitest'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import './index.ts'

describe('[turnPageOff] / [turnPageOn]', () => {
  it('auto-registers both turnPageOff and turnPageOn commands', () => {
    expect(commandRegistry.has('turnPageOff')).toBe(true)
    expect(commandRegistry.has('turnPageOn')).toBe(true)
  })

  it('toggles dialogue.turnPageEnabled across [k] commits, supports [turnPageOn f], and rolls back cleanly', async () => {
    const raw = [
      '＠ダ・ヴィンチ',
      '通常表示。',
      '[k]',
      '[turnPageOff]',
      '＠？？？',
      'ページ送りアイコン非表示。',
      '[k]',
      '＠？？？',
      '次の行でも維持される。',
      '[k]',
      '[turnPageOn]',
      '＠ダ・ヴィンチ',
      '再表示。',
      '[k]',
      '[turnPageOff]',
      '[turnPageOn f]',
      '＠',
      '強制表示。',
      '[k]',
    ].join('\n')

    const loader = new AssetLoader()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader)
    runtime.loadParsedScript(parseScript(raw, 'JP', '0300030110'))

    const s1 = await runtime.nextStep()
    expect(s1.dialogue.turnPageEnabled).toBe(true)

    const s2 = await runtime.nextStep()
    expect(s2.dialogue.turnPageEnabled).toBe(false)

    // Persists across subsequent [k] commits until [turnPageOn]
    const s3 = await runtime.nextStep()
    expect(s3.dialogue.turnPageEnabled).toBe(false)

    const s4 = await runtime.nextStep()
    expect(s4.dialogue.turnPageEnabled).toBe(true)

    const s5 = await runtime.nextStep()
    expect(s5.dialogue.turnPageEnabled).toBe(true)
    expect(
      s5.gaps.filter(
        (g) => g.command === 'turnPageOff' || g.command === 'turnPageOn',
      ),
    ).toEqual([
      expect.objectContaining({ command: 'turnPageOn', line: 16, level: 'unimplemented' }),
    ])

    // Rollback to step 3 restores turnPageEnabled = false
    const rb3 = await runtime.seekToStep(3)
    expect(rb3.dialogue.turnPageEnabled).toBe(false)

    // Rollback to step 1 restores turnPageEnabled = true
    const rb1 = await runtime.seekToStep(1)
    expect(rb1.dialogue.turnPageEnabled).toBe(true)
  })
})
