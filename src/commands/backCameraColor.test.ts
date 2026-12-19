import { describe, expect, it } from 'vitest'
import { AudioEngine } from '../core/audio.ts'
import { STAGE_HEIGHT, STAGE_WIDTH_STANDARD } from '../core/constants.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import {
  BackgroundLayer,
  DEFAULT_BACK_CAMERA_COLOR,
} from '../renderer/layers/Background.ts'
import './backCameraColor.ts'
import { parseBackCameraColorArgs } from './backCameraColor.ts'
import './k.ts'

function createRuntimeWithBackground() {
  const loader = new AssetLoader()
  const audio = new AudioEngine(loader, 'JP')
  const bg = new BackgroundLayer(STAGE_WIDTH_STANDARD, STAGE_HEIGHT)
  const stage: StageController = {
    logicalWidth: STAGE_WIDTH_STANDARD,
    logicalHeight: STAGE_HEIGHT,
    setFullScreen: () => {},
    setBackground: (opts) => bg.setBackground(opts),
    getBackgroundState: () => bg.getBackgroundState(),
    setBackCameraColor: (rgb) => bg.setBackCameraColor(rgb),
    getBackCameraColor: () => bg.getBackCameraColor(),
    startFade: () => ({ promise: Promise.resolve(), settleNow: () => {} }),
    waitFade: async () => {},
    getFadeState: () => ({
      active: false,
      color: 0,
      alpha: 0,
      progress: 1,
      withFrameFade: false,
    }),
    clearSceneAndOverlays: () => bg.clear(),
  }
  const runtime = new ScriptRuntime(audio, loader, stage)
  return { runtime, audio, bg }
}

describe('[backCameraColor] command', () => {
  it('registers backCameraColor in commandRegistry', () => {
    expect(commandRegistry.has('backCameraColor')).toBe(true)
  })

  it('parses 0-arg default black, named colors, hex colors, and rejects invalid tokens', () => {
    expect(parseBackCameraColorArgs([])).toEqual({
      rgb: DEFAULT_BACK_CAMERA_COLOR,
    })
    expect(parseBackCameraColorArgs(['white'])).toEqual({ rgb: 0xffffff })
    expect(parseBackCameraColorArgs(['black'])).toEqual({ rgb: 0x000000 })
    expect(parseBackCameraColorArgs(['1a2b3c'])).toEqual({ rgb: 0x1a2b3c })
    expect(parseBackCameraColorArgs(['#FF8800FF'])).toEqual({ rgb: 0xff8800 })
    expect(parseBackCameraColorArgs(['not-a-color'])).toBeNull()
  })

  it('sets clear color, resets on 0-arg [backCameraColor], and restores deterministically on rollback', async () => {
    const raw = [
      '[backCameraColor 224466]',
      '＠マシュ',
      '青背景クリアカラー',
      '[k]',
      '[backCameraColor]',
      '＠マシュ',
      'デフォルト黒に戻す',
      '[k]',
    ].join('\n')

    const { runtime, audio, bg } = createRuntimeWithBackground()
    runtime.loadParsedScript(parseScript(raw, 'JP', '0500010010'))

    const s1 = await runtime.nextStep()
    expect(s1.step).toBe(1)
    expect(bg.getBackCameraColor()).toBe(0x224466)
    expect(s1.gaps).toEqual([])

    const s2 = await runtime.nextStep()
    expect(s2.step).toBe(2)
    expect(bg.getBackCameraColor()).toBe(DEFAULT_BACK_CAMERA_COLOR)

    const rb = await runtime.prevStep()
    expect(rb.step).toBe(1)
    expect(bg.getBackCameraColor()).toBe(0x224466)

    bg.clear()
    expect(bg.getBackCameraColor()).toBe(DEFAULT_BACK_CAMERA_COLOR)

    bg.destroy()
    runtime.dispose()
    audio.dispose()
  })

  it('records a non-fatal gap on invalid color token', async () => {
    const raw = ['[backCameraColor invalidToken]', '＠マシュ', '継続', '[k]'].join(
      '\n',
    )
    const { runtime, audio, bg } = createRuntimeWithBackground()
    runtime.loadParsedScript(parseScript(raw, 'JP', '0500010010'))

    const s1 = await runtime.nextStep()
    expect(s1.gaps).toHaveLength(1)
    expect(s1.gaps[0].command).toBe('backCameraColor')
    expect(bg.getBackCameraColor()).toBe(DEFAULT_BACK_CAMERA_COLOR)

    bg.destroy()
    runtime.dispose()
    audio.dispose()
  })
})
