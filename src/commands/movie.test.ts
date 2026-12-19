import { describe, expect, it, vi } from 'vitest'
import { AudioEngine } from '../core/audio.ts'
import { STAGE_HEIGHT, STAGE_WIDTH_STANDARD } from '../core/constants.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController, StageMovieOptions } from '../core/types.ts'
import { MovieLayer } from '../renderer/layers/Movie.ts'
import './k.ts'
import './movie.ts'
import { parseMovieArgs } from './movie.ts'

function createRuntimeWithMovieMock() {
  const loader = new AssetLoader()
  const audio = new AudioEngine(loader, 'JP')
  const stopBgmSpy = vi.spyOn(audio, 'stopBgm')
  let pendingResolve: (() => void) | null = null
  const playMovieCalls: StageMovieOptions[] = []
  const stopMovieSpy = vi.fn()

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
    startFade: () => ({ promise: Promise.resolve(), settleNow: () => {} }),
    waitFade: async () => {},
    getFadeState: () => ({
      active: false,
      color: 0,
      alpha: 0,
      progress: 1,
      withFrameFade: false,
    }),
    playMovie: (opts) => {
      playMovieCalls.push(opts)
      let settled = false
      const promise = new Promise<void>((resolve) => {
        pendingResolve = () => {
          if (settled) return
          settled = true
          resolve()
        }
      })
      return {
        promise,
        settleNow: () => {
          pendingResolve?.()
        },
      }
    },
    stopMovie: stopMovieSpy,
    clearSceneAndOverlays: () => {},
  }

  const runtime = new ScriptRuntime(audio, loader, stage)
  return {
    runtime,
    audio,
    loader,
    stopBgmSpy,
    playMovieCalls,
    stopMovieSpy,
    finishMovie: () => pendingResolve?.(),
  }
}

describe('[movie] and [criMovie] commands', () => {
  it('registers both movie and criMovie in commandRegistry and resolves CDN URL', () => {
    expect(commandRegistry.has('movie')).toBe(true)
    expect(commandRegistry.has('criMovie')).toBe(true)

    const loader = new AssetLoader()
    expect(loader.getMovieUrl('JP', 'talk_mov043')).toBe(
      'https://static.atlasacademy.io/JP/Movie/talk_mov043.mp4',
    )
  })

  it('parses all corpus arities cleanly and rejects missing movie name', () => {
    expect(parseMovieArgs([])).toBeNull()
    expect(parseMovieArgs(['talk_mov010'])).toEqual({
      movieName: 'talk_mov010',
      audioMode: 'bgmPlay',
      skippable: true,
    })
    expect(parseMovieArgs(['talk_mov040', 'seStop'])).toEqual({
      movieName: 'talk_mov040',
      audioMode: 'seStop',
      skippable: true,
    })
    expect(parseMovieArgs(['talk_mov043', 'bgmPlay', 'false'])).toEqual({
      movieName: 'talk_mov043',
      audioMode: 'bgmPlay',
      skippable: false,
    })
    expect(parseMovieArgs(['talk_mov099', 'bgmStop', 'true'])).toEqual({
      movieName: 'talk_mov099',
      audioMode: 'bgmStop',
      skippable: true,
    })
  })

  it('awaits movie playback, allows Next skip via settleAll, handles bgmStop, and skips cleanly on instant seek/rollback', async () => {
    const raw = [
      '＠マシュ',
      'ムービー前',
      '[k]',
      '[criMovie talk_mov043 bgmStop false]',
      '＠マシュ',
      'ムービー後',
      '[k]',
      '＠マシュ',
      'ステップ3',
      '[k]',
    ].join('\n')

    const { runtime, audio, stopBgmSpy, playMovieCalls, stopMovieSpy } =
      createRuntimeWithMovieMock()
    runtime.loadParsedScript(parseScript(raw, 'JP', '0300060620'))

    const s1 = await runtime.nextStep()
    expect(s1.step).toBe(1)

    // Step 2 starts movie playback and suspends until finished or skipped
    const step2Promise = runtime.nextStep()
    await Promise.resolve()
    expect(stopBgmSpy).toHaveBeenCalledWith(0)
    expect(playMovieCalls).toHaveLength(1)
    expect(playMovieCalls[0]).toMatchObject({
      name: 'talk_mov043',
      url: 'https://static.atlasacademy.io/JP/Movie/talk_mov043.mp4',
      instant: false,
    })

    // Calling nextStep() while in-flight settles the 'movie' wait handle immediately
    const s2 = await runtime.nextStep()
    await step2Promise
    expect(s2.step).toBe(2)
    expect(s2.dialogue.rawText).toBe('ムービー後')
    expect(s2.gaps).toEqual([
      expect.objectContaining({ command: 'criMovie', level: 'degraded' }),
    ])

    // Seeking past the movie (to step 3) runs step 2 with instant: true and never blocks
    const s3Seek = await runtime.seekToStep(3)
    expect(s3Seek.step).toBe(3)
    expect(playMovieCalls).toHaveLength(1)
    expect(stopMovieSpy).toHaveBeenCalled()

    const rb = await runtime.seekToStep(1)
    expect(rb.step).toBe(1)

    runtime.dispose()
    audio.dispose()
  })

  it('MovieLayer skips cleanly on instant=true and reports idle state', () => {
    const layer = new MovieLayer(STAGE_WIDTH_STANDARD, STAGE_HEIGHT)
    expect(layer.getState().active).toBe(false)
    const handle = layer.play({
      name: 'talk_mov010',
      url: 'https://static.atlasacademy.io/JP/Movie/talk_mov010.mp4',
      instant: true,
    })
    expect(layer.getState().active).toBe(false)
    expect(layer.getState().ended).toBe(true)
    handle.settleNow()
    layer.resize(1344, 576)
    layer.clear()
    layer.destroy()
  })
})
