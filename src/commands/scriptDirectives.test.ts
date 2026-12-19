import { describe, expect, it, vi } from 'vitest'
import { AudioEngine } from '../core/audio.ts'
import { STAGE_HEIGHT, STAGE_WIDTH_STANDARD } from '../core/constants.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController, StageFadeOptions } from '../core/types.ts'
import './k.ts'
import './scriptDirectives.ts'
import { parseSelectionCenteringArgs } from './scriptDirectives.ts'

function createRuntime() {
  const loader = new AssetLoader()
  const audio = new AudioEngine(loader, 'JP')
  const playBgmSpy = vi.spyOn(audio, 'playBgm').mockResolvedValue()
  const fadeCalls: StageFadeOptions[] = []
  const stage: StageController = {
    logicalWidth: STAGE_WIDTH_STANDARD,
    logicalHeight: STAGE_HEIGHT,
    setFullScreen: () => {},
    setBackground: () => ({ promise: Promise.resolve(), settleNow: () => {} }),
    getBackgroundState: () => ({
      bgId: null,
      fullWidth: false,
      transitioning: false,
      progress: 1,
    }),
    startFade: (opts) => {
      fadeCalls.push(opts)
      return { promise: Promise.resolve(), settleNow: () => {} }
    },
    waitFade: async () => {},
    getFadeState: () => ({
      active: fadeCalls.length > 0,
      color: fadeCalls.at(-1)?.color ?? 0,
      alpha: fadeCalls.at(-1)?.toAlpha ?? 0,
      progress: 1,
      withFrameFade: false,
    }),
    clearSceneAndOverlays: () => {},
  }
  const runtime = new ScriptRuntime(audio, loader, stage)
  return { runtime, audio, playBgmSpy, fadeCalls }
}

describe('scriptDirectives command batch', () => {
  it('registers all 5 commands in commandRegistry', () => {
    expect(commandRegistry.has('enableWaitLoadAssetWhenResume')).toBe(true)
    expect(commandRegistry.has('page')).toBe(true)
    expect(commandRegistry.has('selectionCentering')).toBe(true)
    expect(commandRegistry.has('jingle')).toBe(true)
    expect(commandRegistry.has('endFade')).toBe(true)

    expect(parseSelectionCenteringArgs(['true'])).toBe(true)
    expect(parseSelectionCenteringArgs(['false'])).toBe(false)
    expect(parseSelectionCenteringArgs(['invalid'])).toBeNull()
  })

  it('executes [enableWaitLoadAssetWhenResume], [page], and [selectionCentering] cleanly with zero gaps', async () => {
    const raw = [
      '[enableWaitLoadAssetWhenResume]',
      '[selectionCentering true]',
      '＠マシュ',
      '会話1',
      '[k]',
      '[page]',
      'ナレーション行',
      '[k]',
      '[selectionCentering false]',
    ].join('\n')

    const { runtime, audio } = createRuntime()
    runtime.loadParsedScript(parseScript(raw, 'JP', '9125010150'))

    const s1 = await runtime.nextStep()
    expect(s1.dialogue.speaker).toBe('マシュ')
    expect(s1.gaps).toEqual([])

    const s2 = await runtime.nextStep()
    expect(s2.dialogue.speaker).toBe('')
    expect(s2.dialogue.rawText).toBe('ナレーション行')
    expect(s2.gaps).toEqual([])

    runtime.dispose()
    audio.dispose()
  })

  it('plays [jingle] via audio.playBgm and sets terminal curtain via [endFade]', async () => {
    const raw = [
      '[jingle BGM_ENDING_1]',
      '[endFade white]',
      '＠',
      '終局特異点クリア',
      '[k]',
    ].join('\n')

    const { runtime, audio, playBgmSpy, fadeCalls } = createRuntime()
    runtime.loadParsedScript(parseScript(raw, 'JP', '0100082211'))

    const s1 = await runtime.nextStep()
    expect(playBgmSpy).toHaveBeenCalledWith('BGM_ENDING_1', 0, 1.0, {
      instant: false,
      region: 'JP',
    })
    expect(fadeCalls).toHaveLength(1)
    expect(fadeCalls[0]).toMatchObject({
      color: 0xffffff,
      toAlpha: 1,
      durationSec: 0,
      instant: true,
    })
    expect(s1.gaps).toEqual([])

    runtime.dispose()
    audio.dispose()
  })

  it('records non-fatal gaps on invalid arguments', async () => {
    const raw = [
      '[selectionCentering maybe]',
      '[jingle]',
      '[endFade notAColor]',
      '＠マシュ',
      '継続',
      '[k]',
    ].join('\n')
    const { runtime, audio } = createRuntime()
    runtime.loadParsedScript(parseScript(raw, 'JP', '0100082211'))

    const s1 = await runtime.nextStep()
    expect(s1.gaps).toHaveLength(3)
    expect(s1.gaps.map((g) => g.command)).toEqual([
      'selectionCentering',
      'jingle',
      'endFade',
    ])

    runtime.dispose()
    audio.dispose()
  })
})
