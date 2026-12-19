import { describe, expect, it, vi } from 'vitest'
import './cueSe.ts'
import './cueSeStop.ts'
import './k.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { AssetLoaderController, AudioController } from '../core/types.ts'
import { parseCueSeStopArgs } from './cueSeStop.ts'

function createMockAudio() {
  const active = new Set<string>()
  const stopSe = vi.fn((id?: string) => {
    if (id) active.delete(id)
    else active.clear()
  })
  const playSe = vi.fn(async (id: string) => {
    active.add(id)
    return { promise: Promise.resolve(), settleNow: () => {} }
  })
  const audio: AudioController = {
    playBgm: async () => {},
    stopBgm: () => {},
    prefetchBgm: () => {},
    playSe,
    stopSe,
    playVoice: async () => {},
    stopVoice: () => {},
    stopAll: () => active.clear(),
    getBgmState: () => null,
    getTelemetry: () => ({
      bgm: null,
      seCount: active.size,
      activeSeIds: [...active],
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
  return { audio, playSe, stopSe, active }
}

function createMockLoader(): AssetLoaderController {
  return {
    getBackgroundUrl: () => '',
    getBgmUrl: () => '',
    getSeUrl: () => '',
    getCueSeUrl: (r, sheet, name) =>
      `https://static.atlasacademy.io/${r}/Audio/${sheet}/${name}.mp3`,
    loadScript: async () => '',
    loadTexture: async () => ({}) as never,
    clearCache: async () => {},
    getCachedCount: () => 0,
  }
}

describe('[cueSeStop] command', () => {
  it('registers cueSeStop in commandRegistry', () => {
    expect(commandRegistry.has('cueSeStop')).toBe(true)
  })

  it('parses 1-arg, 2-arg, 3-arg cueSheet form, and typo variants', () => {
    expect(parseCueSeStopArgs(['bac233'])).toEqual({
      cueName: 'bac233',
      fadeOutSec: 0,
    })
    expect(parseCueSeStopArgs(['bac233', '0.2'])).toEqual({
      cueName: 'bac233',
      fadeOutSec: 0.2,
    })
    expect(parseCueSeStopArgs(['Battle', 'bac434', '1.5'])).toEqual({
      cueName: 'bac434',
      fadeOutSec: 1.5,
    })
    expect(parseCueSeStopArgs(['bac343', '0.5', '0.3'])).toEqual({
      cueName: 'bac343',
      fadeOutSec: 0.5,
    })
    expect(parseCueSeStopArgs([])).toBeNull()
    expect(parseCueSeStopArgs(['bac233', 'bad'])).toBeNull()
  })

  it('stops matching cueSe tracks (both 2-arg and 3-arg), preserves others, and restores on rollback', async () => {
    const raw = [
      '[cueSe Battle bac434]',
      '[cueSe SE_21 21_ad1107]',
      '＠マシュ',
      '両方のSEが再生中。',
      '[k]',
      '[cueSeStop Battle bac434 1.5]',
      '＠マシュ',
      'bac434だけ停止。',
      '[k]',
      '[cueSeStop 21_ad1107 0.2]',
      '＠マシュ',
      '両方停止。',
      '[k]',
    ].join('\n')

    const { audio, playSe, stopSe } = createMockAudio()
    const runtime = new ScriptRuntime(audio, createMockLoader())
    runtime.loadParsedScript(parseScript(raw, 'JP', 'test-cueSeStop'))

    const s1 = await runtime.nextStep()
    expect(s1.audio.activeSeIds).toEqual(['bac434', '21_ad1107'])
    // Both cues recognized as having a later [cueSeStop] -> auto-loop enabled
    expect(playSe).toHaveBeenCalledWith(
      'bac434',
      expect.stringContaining('/Battle/bac434.mp3'),
      expect.objectContaining({ loop: true }),
    )

    const s2 = await runtime.nextStep()
    expect(stopSe).toHaveBeenCalledWith('bac434', 1.5)
    expect(s2.audio.activeSeIds).toEqual(['21_ad1107'])

    const s3 = await runtime.nextStep()
    expect(stopSe).toHaveBeenCalledWith('21_ad1107', 0.2)
    expect(s3.audio.activeSeIds).toEqual([])
    expect(s3.gaps).toHaveLength(0)

    // Rollback to step 1 restores both active tracks
    const rb1 = await runtime.seekToStep(1)
    expect(rb1.audio.activeSeIds).toEqual(['bac434', '21_ad1107'])
  })

  it('records a non-fatal gap when arguments are missing or invalid', async () => {
    const raw = ['[cueSeStop]', '[cueSeStop bac1 invalid]', '＠マシュ', 'テスト', '[k]'].join('\n')
    const { audio } = createMockAudio()
    const runtime = new ScriptRuntime(audio, createMockLoader())
    runtime.loadParsedScript(parseScript(raw, 'JP', 'test-cueSeStop-gap'))

    const s1 = await runtime.nextStep()
    expect(s1.gaps.filter((g) => g.command === 'cueSeStop')).toHaveLength(2)
  })
})
