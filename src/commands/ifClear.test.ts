import { describe, expect, it } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import { parseIfClearArgs } from './ifClear.ts'

describe('[ifClear] / [else] / [endIf] commands', () => {
  it('auto-registers ifClear, else, and endIf in the command registry', () => {
    expect(commandRegistry.has('ifClear')).toBe(true)
    expect(commandRegistry.has('else')).toBe(true)
    expect(commandRegistry.has('endIf')).toBe(true)
    expect(parseIfClearArgs(['60152100'])).toEqual({ questId: '60152100' })
    expect(parseIfClearArgs([])).toBeNull()
  })

  it('evaluates [ifClear] / [else] / [endIf] cleanly in both cleared and uncleared states and preserves clearedQuests on rollback', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const script = [
      '[ifClear 60162201]',
      '[flag quest_t true]',
      '[else]',
      '[flag notquest_t true]',
      '[endIf]',
      '＠マシュ',
      '確認しました。',
      '[k]',
      '＠マシュ',
      '次へ進みましょう。',
      '[k]',
    ].join('\n')

    // Default (uncleared): executes [else] branch
    runtime.loadParsedScript(parseScript(script, 'JP', '9120530230'))
    const s1Unclear = await runtime.nextStep()
    expect(s1Unclear.gaps).toHaveLength(0)
    expect(s1Unclear.flags).toEqual({ notquest_t: 'true' })

    // Cleared: executes [ifClear] branch and skips [else]
    runtime.setClearedQuests(['60162201'])
    expect(runtime.getClearedQuests()).toEqual(['60162201'])
    runtime.loadParsedScript(parseScript(script, 'JP', '9120530230'))
    const s1Clear = await runtime.nextStep()
    expect(s1Clear.gaps).toHaveLength(0)
    expect(s1Clear.flags).toEqual({ quest_t: 'true' })

    // Advance and rollback: clearedQuests persists across replay
    await runtime.nextStep()
    const rb = await runtime.prevStep()
    expect(rb.step).toBe(1)
    expect(rb.flags).toEqual({ quest_t: 'true' })

    runtime.dispose()
    audio.dispose()
  })

  it('handles multi-branch [ifClear] chains with [else] fallback (JP/9406880420)', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const script = [
      '[ifClear 60154931]',
      '[flag Seisaku_B 1]',
      '[ifClear 60154932]',
      '[flag Seisaku_B 2]',
      '[ifClear 60154933]',
      '[flag Seisaku_B 3]',
      '[else]',
      '[flag Seisaku_B default]',
      '[endIf]',
      '＠コン',
      'こんにちは！',
      '[k]',
    ].join('\n')

    // None cleared -> [else]
    runtime.loadParsedScript(parseScript(script, 'JP', '9406880420'))
    const stDefault = await runtime.nextStep()
    expect(stDefault.flags?.Seisaku_B).toBe('default')

    // Second branch cleared -> sets 2 and skips [else]
    runtime.setClearedQuests(['60154932'])
    runtime.loadParsedScript(parseScript(script, 'JP', '9406880420'))
    const stBranch2 = await runtime.nextStep()
    expect(stBranch2.flags?.Seisaku_B).toBe('2')

    runtime.dispose()
    audio.dispose()
  })

  it('handles multi-branch [ifClear] without [else] (JP/9406881510) and dialogue-wrapping [ifClear] (JP/9413850020)', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const script = [
      '[ifClear 60068830]',
      '[flag KonSkin 8480]',
      '[ifClear 60155009]',
      '[flag VimQuestClear true]',
      '[endIf]',
      '[ifClear 60138501]',
      '＠マシュ',
      'クリア済み専用セリフです。',
      '[k]',
      '[endIf]',
      '＠マシュ',
      '共通セリフです。',
      '[k]',
    ].join('\n')

    // Uncleared: skips all [ifClear] bodies and lands directly on common line
    runtime.loadParsedScript(parseScript(script, 'JP', '9406881510'))
    const stUnclear = await runtime.nextStep()
    expect(stUnclear.flags).toEqual({})
    expect(stUnclear.dialogue.rawText).toBe('共通セリフです。')

    // Both quests cleared + dialogue quest cleared: runs all matching branches
    runtime.setClearedQuests(['60068830', '60155009', '60138501'])
    runtime.loadParsedScript(parseScript(script, 'JP', '9406881510'))
    const stClear = await runtime.nextStep()
    expect(stClear.flags).toEqual({ KonSkin: '8480', VimQuestClear: 'true' })
    expect(stClear.dialogue.rawText).toBe('クリア済み専用セリフです。')

    runtime.dispose()
    audio.dispose()
  })

  it('records a non-fatal gap when [ifClear] is missing questId', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const script = ['[ifClear]', '[endIf]', '＠マシュ', 'テスト。', '[k]'].join(
      '\n',
    )
    runtime.loadParsedScript(parseScript(script, 'JP', '0400070720'))
    const st = await runtime.nextStep()
    expect(st.gaps.filter((g) => g.command === 'ifClear')).toHaveLength(1)

    runtime.dispose()
    audio.dispose()
  })
})
