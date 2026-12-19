import { Texture } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import {
  parseWarCharaFadeinArgs,
  parseWarEffectPieceArgs,
  parseWarMoveCameraArgs,
} from './warBoard.ts'

describe('Grail Front warBoard commands', () => {
  it('parses all corpus parameter forms and rejects malformed arguments', () => {
    expect(parseWarCharaFadeinArgs(['A', '0.1', '250,0', '0,0,3'])).toEqual({
      slot: 'A',
      durationToken: '0.1',
      positionToken: '250,0',
      pieceRef: '0,0,3',
    })
    expect(parseWarCharaFadeinArgs(['A', '0.1', '250,0'])).toBeNull()
    expect(parseWarCharaFadeinArgs(['A', '-1', '250,0', '0,0,3'])).toBeNull()

    expect(parseWarEffectPieceArgs(['A', 'flash', '0,0,3'])).toEqual({
      slot: 'A',
      effectName: 'flash',
      pieceRef: '0,0,3',
    })
    expect(parseWarEffectPieceArgs(['A', 'flash'])).toBeNull()

    expect(
      parseWarMoveCameraArgs(
        ['0', '0.5', '0.8', 'easeInOutSine', '0,0,3'],
        'piece',
      ),
    ).toEqual({
      mode: 'piece',
      waitFlag: 0,
      durationSec: 0.5,
      scale: 0.8,
      easing: 'easeInOutSine',
      pieceRef: '0,0,3',
    })
    expect(
      parseWarMoveCameraArgs(
        ['0', '0.7', '1.0', 'easeInOutSine', '-172,-400'],
        'pos',
      ),
    ).toEqual({
      mode: 'pos',
      waitFlag: 0,
      durationSec: 0.7,
      scale: 1,
      easing: 'easeInOutSine',
      x: -172,
      y: -400,
    })
    expect(
      parseWarMoveCameraArgs(['0', '0.7', '0', 'easeInOutSine', '0,0'], 'pos'),
    ).toBeNull()
    expect(
      parseWarMoveCameraArgs(['0', '0.7', '1.0', 'easeInOutSine', 'bad'], 'pos'),
    ).toBeNull()
  })

  it('executes full Grail Front script with warCharaFadein delegation, state tracking, and rollback', async () => {
    const fadeInCharacter = vi.fn(() => ({
      promise: Promise.resolve(),
      settleNow: () => {},
    }))
    const fadeOutCharacter = vi.fn(() => ({
      promise: Promise.resolve(),
      settleNow: () => {},
    }))
    const stage: StageController = {
      logicalWidth: 1024,
      logicalHeight: 576,
      setFullScreen: vi.fn(),
      setBackground: vi.fn(() => ({
        promise: Promise.resolve(),
        settleNow: () => {},
      })),
      getBackgroundState: () => ({
        bgId: null,
        fullWidth: false,
        transitioning: false,
        progress: 1,
      }),
      startFade: vi.fn(() => ({
        promise: Promise.resolve(),
        settleNow: () => {},
      })),
      waitFade: async () => {},
      getFadeState: () => ({
        color: 0,
        alpha: 0,
        active: false,
        progress: 1,
        withFrameFade: false,
      }),
      fadeInCharacter,
      fadeOutCharacter,
      clearSceneAndOverlays: vi.fn(),
    }

    const loader = new AssetLoader()
    vi.spyOn(loader, 'loadTexture').mockResolvedValue(Texture.EMPTY)
    vi.spyOn(loader, 'loadSvtScript').mockResolvedValue(null)
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)

    const script = parseScript(
      [
        '[warBoardTalkScreen]',
        '[charaSet A 2050000 1 プトレマイオス]',
        '[warEventScript 94087003]',
        '[warMoveCameraPiece 0 0.5 0.8 easeInOutSine 0,0,3]',
        '[warEffectPiece A flash 0,0,3]',
        '[charaTalk A]',
        '[warCharaFadein A 0.1 250,0 0,0,3]',
        '＠プトレマイオス',
        '今回の目的は霊脈を押さえることだ。',
        '[k]',
        '[warMoveCameraPos 0 0.7 1.0 easeInOutSine -172,-400]',
        '[warEffectOff A]',
        '次の指示だ。',
        '[k]',
      ].join('\n'),
      'JP',
      '9408700110',
    )
    runtime.loadParsedScript(script)

    await runtime.nextStep()
    let st = runtime.getState()
    expect(st.gaps.map((g) => [g.command, g.level])).toEqual([
      ['warBoardTalkScreen', 'unimplemented'],
      ['warEventScript', 'unimplemented'],
      ['warMoveCameraPiece', 'unimplemented'],
      ['warEffectPiece', 'unimplemented'],
    ])
    expect(st.warBoard).toEqual({
      talkScreen: true,
      activePieceEffects: {
        A: { slot: 'A', effectName: 'flash', pieceRef: '0,0,3' },
      },
      pieceBindings: { A: '0,0,3' },
      lastCameraMove: {
        mode: 'piece',
        waitFlag: 0,
        durationSec: 0.5,
        scale: 0.8,
        easing: 'easeInOutSine',
        pieceRef: '0,0,3',
      },
      eventScriptId: '94087003',
    })
    expect(st.characters.A?.visible).toBe(true)
    expect(st.characters.A?.x).toBe(250)
    expect(fadeInCharacter).toHaveBeenCalledTimes(1)

    await runtime.nextStep()
    st = runtime.getState()
    expect(st.warBoard?.activePieceEffects).toEqual({})
    expect(st.warBoard?.lastCameraMove).toEqual({
      mode: 'pos',
      waitFlag: 0,
      durationSec: 0.7,
      scale: 1,
      easing: 'easeInOutSine',
      x: -172,
      y: -400,
    })

    // Roll back to step 1 and verify warBoard state is deterministically restored
    await runtime.prevStep()
    st = runtime.getState()
    expect(st.step).toBe(1)
    expect(st.warBoard?.activePieceEffects).toEqual({
      A: { slot: 'A', effectName: 'flash', pieceRef: '0,0,3' },
    })
    expect(st.warBoard?.lastCameraMove?.mode).toBe('piece')
  })

  it('records gaps on malformed arguments', async () => {
    const loader = new AssetLoader()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, null)
    runtime.loadParsedScript(
      parseScript(
        [
          '[warCharaFadein A]',
          '[warEffectPiece A]',
          '[warEffectOff]',
          '[warMoveCameraPiece 0]',
          '[warMoveCameraPos 0 0.5 1.0 easeInOutSine invalid]',
          '[warEventScript]',
          'done[k]',
        ].join('\n'),
        'JP',
        'test',
      ),
    )
    await runtime.nextStep()
    expect(runtime.getState().gaps.map((g) => g.command)).toEqual([
      'warCharaFadein',
      'warEffectPiece',
      'warEffectOff',
      'warMoveCameraPiece',
      'warMoveCameraPos',
      'warEventScript',
    ])
  })
})
