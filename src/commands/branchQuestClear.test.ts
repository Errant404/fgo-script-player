import { describe, expect, it } from 'vitest'
import './branch.ts'
import './branchQuestClear.ts'
import './flag.ts'
import './k.ts'
import './label.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { AssetLoaderController, AudioController } from '../core/types.ts'
import { parseBranchQuestArgs } from './branchQuestClear.ts'

function createMockAudio(): AudioController {
  return {
    playBgm: async () => {},
    stopBgm: () => {},
    prefetchBgm: () => {},
    playSe: async () => ({ promise: Promise.resolve(), settleNow: () => {} }),
    stopSe: () => {},
    playVoice: async () => {},
    stopVoice: () => {},
    stopAll: () => {},
    getBgmState: () => null,
    getTelemetry: () => ({
      bgm: null,
      seCount: 0,
      activeSeIds: [],
      seRms: 0,
      sePeak: 0,
      voicePlaying: false,
      muted: false,
      masterVolume: 1,
      bgmVolume: 1,
      seVolume: 1,
      voiceVolume: 1,
      masterRms: 0,
      masterPeak: 0,
      audioContextState: 'running',
      stopAllCount: 0,
      prefetchedBgmNames: [],
    }),
    setMuted: () => {},
    setMasterVolume: () => {},
    setBgmVolume: () => {},
    setSeVolume: () => {},
    setVoiceVolume: () => {},
    resumeOnUserGesture: async () => {},
    dispose: () => {},
  }
}

function createMockLoader(): AssetLoaderController {
  return {
    getBackgroundUrl: () => '',
    getBgmUrl: () => '',
    getSeUrl: () => '',
    loadScript: async () => '',
    loadTexture: async () => ({}) as never,
    clearCache: async () => {},
    getCachedCount: () => 0,
  }
}

describe('[branchQuestClear] and [branchQuestNotClear] commands', () => {
  it('registers both commands in commandRegistry', () => {
    expect(commandRegistry.has('branchQuestClear')).toBe(true)
    expect(commandRegistry.has('branchQuestNotClear')).toBe(true)
  })

  it('parses 2-arg and 3-arg phase forms cleanly', () => {
    expect(parseBranchQuestArgs(['lblClear', '2000216'])).toEqual({
      label: 'lblClear',
      questId: '2000216',
      phase: undefined,
    })
    expect(parseBranchQuestArgs(['ep1_5_user', '02000309', '4'])).toEqual({
      label: 'ep1_5_user',
      questId: '02000309',
      phase: 4,
    })
    expect(parseBranchQuestArgs(['onlyLabel'])).toBeNull()
    expect(parseBranchQuestArgs([])).toBeNull()
  })

  it('branches cleanly based on defaultQuestCleared, per-quest overrides, and preserves config on rollback', async () => {
    const raw = [
      '[branchQuestClear ep1_5_user 02000309 4]',
      '[branchQuestNotClear ep1_5nc_user 02000309 4]',
      '[label ep1_5_user]',
      '＠望月千代女',
      'クリア済みルート！',
      '[k]',
      '[branch user_join]',
      '[label ep1_5nc_user]',
      '＠望月千代女',
      '未クリアルート！',
      '[k]',
      '[label user_join]',
      '＠マシュ',
      '合流しました。',
      '[k]',
    ].join('\n')

    const runtime = new ScriptRuntime(createMockAudio(), createMockLoader())
    runtime.loadParsedScript(parseScript(raw, 'JP', 'test-branchQuestClear'))

    // Default: cleared (true) -> takes ep1_5_user
    const s1Clear = await runtime.nextStep()
    expect(s1Clear.dialogue.rawText).toBe('クリア済みルート！')
    const s2Clear = await runtime.nextStep()
    expect(s2Clear.dialogue.rawText).toBe('合流しました。')

    // Per-quest override (without leading zero) -> takes ep1_5nc_user
    runtime.setQuestCleared('2000309', false)
    const rb1 = await runtime.seekToStep(1)
    expect(rb1.dialogue.rawText).toBe('未クリアルート！')
    const rb2 = await runtime.nextStep()
    expect(rb2.dialogue.rawText).toBe('合流しました。')

    // prevStep() preserves the quest-clear override deterministically
    const prev1 = await runtime.prevStep()
    expect(prev1.dialogue.rawText).toBe('未クリアルート！')
    expect(prev1.gaps).toHaveLength(0)

    // Clearing override falls back to setDefaultQuestCleared(false) / (true)
    runtime.setQuestCleared('02000309', null)
    runtime.setDefaultQuestCleared(false)
    const s1DefaultFalse = await runtime.seekToStep(1)
    expect(s1DefaultFalse.dialogue.rawText).toBe('未クリアルート！')
  })

  it('records non-fatal gaps on missing arguments or unresolved target labels', async () => {
    const raw = [
      '[branchQuestClear]',
      '[branchQuestNotClear missing_only_one]',
      '[branchQuestClear nonexistent_label 10001]',
      '＠マシュ',
      '完了。',
      '[k]',
    ].join('\n')

    const runtime = new ScriptRuntime(createMockAudio(), createMockLoader())
    runtime.loadParsedScript(parseScript(raw, 'JP', 'test-branchQuestClear-gaps'))

    const s1 = await runtime.nextStep()
    expect(s1.gaps.filter((g) => g.command === 'branchQuestClear')).toHaveLength(2)
    expect(s1.gaps.filter((g) => g.command === 'branchQuestNotClear')).toHaveLength(1)
  })
})
