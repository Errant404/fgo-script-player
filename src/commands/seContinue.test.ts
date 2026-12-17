import { describe, expect, it, vi } from 'vitest'
import './k.ts'
import './seContinue.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { AssetLoaderController, AudioController } from '../core/types.ts'
import {
  parseSeContinueArgs,
  parseSeContinueStopArgs,
  parseSeContinueVolumeArgs,
} from './seContinue.ts'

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
    getSeUrl: (r, id) => `https://static.atlasacademy.io/${r}/Audio/SE/${id}.mp3`,
    loadScript: async () => '',
    loadTexture: async () => ({}) as never,
    clearCache: async () => {},
    getCachedCount: () => 0,
  }
}

describe('[seContinue], [seContinueStop], and [seContinueVolume] commands', () => {
  it('registers all three commands in commandRegistry', () => {
    expect(commandRegistry.has('seContinue')).toBe(true)
    expect(commandRegistry.has('seContinueStop')).toBe(true)
    expect(commandRegistry.has('seContinueVolume')).toBe(true)
  })

  it('parses all corpus arities cleanly and rejects malformed arguments', () => {
    expect(parseSeContinueArgs(['ad322', '1'])).toEqual({
      seId: 'ad322',
      fadeSec: 0,
      volume: 1.0,
      instanceId: '1',
    })
    expect(parseSeContinueArgs(['ade255', '0.5', '1'])).toEqual({
      seId: 'ade255',
      fadeSec: 0,
      volume: 0.5,
      instanceId: '1',
    })
    expect(parseSeContinueArgs(['ad864', '0', '1.0', '4'])).toEqual({
      seId: 'ad864',
      fadeSec: 0,
      volume: 1.0,
      instanceId: '4',
    })
    expect(parseSeContinueStopArgs(['ad284', '1.5'])).toEqual({
      seId: 'ad284',
      fadeOutSec: 1.5,
      instanceId: undefined,
    })
    expect(parseSeContinueStopArgs(['ad322', '1.5', '1'])).toEqual({
      seId: 'ad322',
      fadeOutSec: 1.5,
      instanceId: '1',
    })
    expect(parseSeContinueVolumeArgs(['ad59', '1.0', '0.6', '001'])).toEqual({
      seId: 'ad59',
      durationSec: 1.0,
      volume: 0.6,
      instanceId: '001',
    })
    expect(parseSeContinueArgs([])).toBeNull()
    expect(parseSeContinueStopArgs(['ad322', 'bad'])).toBeNull()
    expect(parseSeContinueVolumeArgs(['ad59', '1.0'])).toBeNull()
  })

  it('runs multiple overlapping instances independently, ramps volume, stops targeted or all instances, and restores on rollback', async () => {
    const raw = [
      '[seContinue ad322 0 1.0 1]',
      '[seContinue ad322 0 1.0 2]',
      '＠マシュ',
      '2つのインスタンスが再生中。',
      '[k]',
      '[seContinueVolume ad322 0.5 0.4 1]',
      '＠マシュ',
      '1番だけ音量変更。',
      '[k]',
      '[seContinueStop ad322 1.5 1]',
      '＠マシュ',
      '1番だけ停止。',
      '[k]',
      '[seContinueStop ad322 0.5]',
      '＠マシュ',
      '残り全て停止。',
      '[k]',
    ].join('\n')

    const { audio, setSeTrackVolume, stopSe, volumes } = createMockAudio()
    const runtime = new ScriptRuntime(audio, createMockLoader())
    runtime.loadParsedScript(parseScript(raw, 'JP', 'test-seContinue'))

    const s1 = await runtime.nextStep()
    expect(s1.audio.activeSeIds).toEqual(['ad322#1', 'ad322#2'])

    await runtime.nextStep()
    expect(setSeTrackVolume).toHaveBeenCalledWith('ad322#1', 0.4, 0.5, false)
    expect(volumes.get('ad322#1')).toBe(0.4)
    expect(volumes.get('ad322#2')).toBe(1.0)

    const s3 = await runtime.nextStep()
    expect(stopSe).toHaveBeenCalledWith('ad322#1', 1.5)
    expect(s3.audio.activeSeIds).toEqual(['ad322#2'])

    const s4 = await runtime.nextStep()
    expect(stopSe).toHaveBeenCalledWith('ad322#2', 0.5)
    expect(s4.audio.activeSeIds).toEqual([])
    expect(s4.gaps).toHaveLength(0)

    // Rollback to step 1 restores both instances at volume 1.0
    const rb1 = await runtime.seekToStep(1)
    expect(rb1.audio.activeSeIds).toEqual(['ad322#1', 'ad322#2'])
    expect(volumes.get('ad322#1')).toBe(1.0)
  })

  it('records non-fatal gaps for invalid arguments across all three commands', async () => {
    const raw = [
      '[seContinue]',
      '[seContinueStop ad1 bad]',
      '[seContinueVolume ad1 1.0]',
      '＠マシュ',
      'テスト。',
      '[k]',
    ].join('\n')
    const { audio } = createMockAudio()
    const runtime = new ScriptRuntime(audio, createMockLoader())
    runtime.loadParsedScript(parseScript(raw, 'JP', 'test-seContinue-gaps'))

    const s1 = await runtime.nextStep()
    expect(s1.gaps.some((g) => g.command === 'seContinue')).toBe(true)
    expect(s1.gaps.some((g) => g.command === 'seContinueStop')).toBe(true)
    expect(s1.gaps.some((g) => g.command === 'seContinueVolume')).toBe(true)
  })
})
