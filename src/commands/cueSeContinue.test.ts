import { describe, expect, it, vi } from 'vitest'
import './cueSeContinue.ts'
import './k.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { AssetLoaderController, AudioController } from '../core/types.ts'
import {
  parseCueSeContinueArgs,
  parseCueSeContinueStopArgs,
  parseCueSeContinueVolumeArgs,
} from './cueSeContinue.ts'

function createMockAudio() {
  const volumes = new Map<string, number>()
  const playSe = vi.fn(
    async (
      id: string,
      _url: string,
      opts?: { volume?: number; fadeSec?: number; loop?: boolean; instant?: boolean },
    ) => {
      volumes.set(id, opts?.volume ?? 1)
      return { promise: Promise.resolve(), settleNow: () => {} }
    },
  )
  const stopSe = vi.fn((id?: string) => {
    if (id) volumes.delete(id)
    else volumes.clear()
  })
  const setSeTrackVolume = vi.fn((id: string, volume: number) => {
    if (volumes.has(id)) volumes.set(id, volume)
  })
  const audio: AudioController = {
    playBgm: async () => {},
    stopBgm: () => {},
    prefetchBgm: () => {},
    playSe,
    stopSe,
    setSeTrackVolume,
    getSeTrackVolume: (id: string) => volumes.get(id),
    playVoice: async () => {},
    stopVoice: () => {},
    stopAll: () => volumes.clear(),
    getBgmState: () => null,
    getTelemetry: () => ({
      bgm: null,
      seCount: volumes.size,
      activeSeIds: [...volumes.keys()],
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
  return { audio, playSe, stopSe, setSeTrackVolume, volumes }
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

describe('[cueSeContinue], [cueSeContinueStop], and [cueSeContinueVolume] commands', () => {
  it('registers all three commands in commandRegistry', () => {
    expect(commandRegistry.has('cueSeContinue')).toBe(true)
    expect(commandRegistry.has('cueSeContinueStop')).toBe(true)
    expect(commandRegistry.has('cueSeContinueVolume')).toBe(true)
  })

  it('parses all corpus arities cleanly and rejects malformed arguments', () => {
    expect(
      parseCueSeContinueArgs(['Servants_9943960', 'm23605', '1']),
    ).toEqual({
      cueSheet: 'Servants_9943960',
      cueName: 'm23605',
      fadeSec: 0,
      volume: 1.0,
      instanceId: '1',
    })
    expect(parseCueSeContinueArgs(['SE_23', '23_ad1314', '0.5', '2'])).toEqual({
      cueSheet: 'SE_23',
      cueName: '23_ad1314',
      fadeSec: 0,
      volume: 0.5,
      instanceId: '2',
    })
    expect(
      parseCueSeContinueArgs(['SE_21', '21_ade665', '0', '0.4', '1']),
    ).toEqual({
      cueSheet: 'SE_21',
      cueName: '21_ade665',
      fadeSec: 0,
      volume: 0.4,
      instanceId: '1',
    })
    expect(parseCueSeContinueStopArgs(['21_ade546', '0.5'])).toEqual({
      cueName: '21_ade546',
      fadeOutSec: 0.5,
      instanceId: undefined,
    })
    expect(parseCueSeContinueStopArgs(['21_ade665', '1.4', '1'])).toEqual({
      cueName: '21_ade665',
      fadeOutSec: 1.4,
      instanceId: '1',
    })
    expect(
      parseCueSeContinueStopArgs(['SE_26', '26_ade1429', '1.0', '1']),
    ).toEqual({
      cueName: '26_ade1429',
      fadeOutSec: 1.0,
      instanceId: '1',
    })
    expect(
      parseCueSeContinueVolumeArgs(['26_ad1550', '1.0', '0.7', '10']),
    ).toEqual({
      cueName: '26_ad1550',
      durationSec: 1.0,
      volume: 0.7,
      instanceId: '10',
    })
    expect(parseCueSeContinueArgs(['SE_21'])).toBeNull()
    expect(parseCueSeContinueStopArgs(['21_ade665', 'bad'])).toBeNull()
    expect(parseCueSeContinueVolumeArgs(['26_ad1550', '1.0'])).toBeNull()
  })

  it('plays concurrent cueSeContinue instances, ramps volume, stops targeted or all instances, and restores on rollback', async () => {
    const raw = [
      '[cueSeContinue SE_26 26_ad1550 0 1.0 10]',
      '[cueSeContinue SE_26 26_ad1550 0 1.0 11]',
      '＠マシュ',
      '2つのキューインスタンス再生中。',
      '[k]',
      '[cueSeContinueVolume 26_ad1550 1.0 0.5 10]',
      '＠マシュ',
      '10番だけ音量変更。',
      '[k]',
      '[cueSeContinueStop SE_26 26_ad1550 0.8 10]',
      '＠マシュ',
      '10番だけ停止。',
      '[k]',
      '[cueSeContinueStop 26_ad1550 0.4]',
      '＠マシュ',
      '残り全て停止。',
      '[k]',
    ].join('\n')

    const { audio, playSe, setSeTrackVolume, stopSe, volumes } = createMockAudio()
    const runtime = new ScriptRuntime(audio, createMockLoader())
    runtime.loadParsedScript(parseScript(raw, 'JP', 'test-cueSeContinue'))

    const s1 = await runtime.nextStep()
    expect(s1.audio.activeSeIds).toEqual(['26_ad1550#10', '26_ad1550#11'])
    expect(playSe).toHaveBeenCalledWith(
      '26_ad1550#10',
      'https://static.atlasacademy.io/JP/Audio/SE_26/26_ad1550.mp3',
      expect.objectContaining({ loop: true }),
    )

    await runtime.nextStep()
    expect(setSeTrackVolume).toHaveBeenCalledWith('26_ad1550#10', 0.5, 1.0, false)
    expect(volumes.get('26_ad1550#10')).toBe(0.5)
    expect(volumes.get('26_ad1550#11')).toBe(1.0)

    const s3 = await runtime.nextStep()
    expect(stopSe).toHaveBeenCalledWith('26_ad1550#10', 0.8)
    expect(s3.audio.activeSeIds).toEqual(['26_ad1550#11'])

    const s4 = await runtime.nextStep()
    expect(stopSe).toHaveBeenCalledWith('26_ad1550#11', 0.4)
    expect(s4.audio.activeSeIds).toEqual([])
    expect(s4.gaps).toHaveLength(0)

    // Rollback to step 1 restores both instances at volume 1.0
    const rb1 = await runtime.seekToStep(1)
    expect(rb1.audio.activeSeIds).toEqual(['26_ad1550#10', '26_ad1550#11'])
    expect(volumes.get('26_ad1550#10')).toBe(1.0)
  })

  it('records non-fatal gaps on invalid arguments across all three commands', async () => {
    const raw = [
      '[cueSeContinue SE_21]',
      '[cueSeContinueStop 21_ad1 bad]',
      '[cueSeContinueVolume 21_ad1 1.0]',
      '＠マシュ',
      'テスト。',
      '[k]',
    ].join('\n')
    const { audio } = createMockAudio()
    const runtime = new ScriptRuntime(audio, createMockLoader())
    runtime.loadParsedScript(parseScript(raw, 'JP', 'test-cueSeContinue-gaps'))

    const s1 = await runtime.nextStep()
    expect(s1.gaps.some((g) => g.command === 'cueSeContinue')).toBe(true)
    expect(s1.gaps.some((g) => g.command === 'cueSeContinueStop')).toBe(true)
    expect(s1.gaps.some((g) => g.command === 'cueSeContinueVolume')).toBe(true)
  })
})
