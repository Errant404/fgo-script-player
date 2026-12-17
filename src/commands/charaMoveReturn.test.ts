import { Texture } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import { CharacterLayer } from '../renderer/layers/Character.ts'

function createCharacterStage(): { stage: StageController; chars: CharacterLayer } {
  const chars = new CharacterLayer(1024, () => null)
  const stage: StageController = {
    logicalWidth: 1024,
    logicalHeight: 576,
    setFullScreen: vi.fn(),
    setBackground: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    getBackgroundState: () => ({
      bgId: null,
      fullWidth: false,
      alpha: 1,
      transitioning: false,
      progress: 1,
    }),
    startFade: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    waitFade: vi.fn(async () => {}),
    getFadeState: () => ({
      color: 0,
      alpha: 0,
      active: false,
      progress: 1,
      withFrameFade: false,
    }),
    fadeInCharacter: (opts) => chars.fadeInCharacter(opts),
    fadeOutCharacter: (opts) => chars.fadeOutCharacter(opts),
    moveCharacter: (opts) => chars.moveCharacter(opts),
    getCharacterSprites: () => chars.getCharacterSprites(),
    clearSceneAndOverlays: () => chars.clear(),
  }
  return { stage, chars }
}

describe('[charaMoveReturn] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('charaMoveReturn')).toBe(true)
    const handler = commandRegistry.get('charaMoveReturn')
    expect(handler?.name).toBe('charaMoveReturn')
  })

  it('lunges to peak target at t=0.5 and returns to exact rest (x, y) at t=1.0 without mutating rest state', async () => {
    const loader = new AssetLoader()
    vi.spyOn(loader, 'loadTexture').mockResolvedValue(Texture.WHITE)
    vi.spyOn(loader, 'loadSvtScript').mockResolvedValue(null)
    const audio = new AudioEngine(loader, 'JP')
    const { stage, chars } = createCharacterStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      '＄94-01-00-02-1-1',
      '[charaSet A 98001000 1 マシュ]',
      '[charaFadein A 0.0 1]',
      'ステップ1',
      '[k]',
      '[charaMoveReturn A 256,40 1.0]',
      'ステップ2',
      '[k]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '9401000211'))
    const s1 = await runtime.nextStep()
    expect(s1.characters.A.x).toBe(0)
    expect(s1.characters.A.y).toBe(0)

    const s2 = await runtime.nextStep()
    expect(s2.gaps.filter((g) => g.command === 'charaMoveReturn')).toHaveLength(0)
    // Runtime rest state stays at (0, 0)
    expect(s2.characters.A.x).toBe(0)
    expect(s2.characters.A.y).toBe(0)

    // Midpoint (t = 0.5s of 1.0s): peaks at (256, 40)
    chars.update(0.5)
    const mid = chars.getCharacterSprites().A
    expect(mid.transitioning).toBe(true)
    expect(mid.x).toBeCloseTo(256, 2)
    expect(mid.y).toBeCloseTo(40, 2)

    // Completion (t = 1.0s): returns cleanly to exact rest (0, 0)
    chars.update(0.5)
    const end = chars.getCharacterSprites().A
    expect(end.transitioning).toBe(false)
    expect(end.x).toBeCloseTo(0, 5)
    expect(end.y).toBeCloseTo(0, 5)

    runtime.dispose()
    audio.dispose()
  })

  it('prevents drift when interrupting an in-flight [charaMoveReturn] and snaps cleanly on instant seek', async () => {
    const loader = new AssetLoader()
    vi.spyOn(loader, 'loadTexture').mockResolvedValue(Texture.WHITE)
    vi.spyOn(loader, 'loadSvtScript').mockResolvedValue(null)
    const audio = new AudioEngine(loader, 'JP')
    const { stage, chars } = createCharacterStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      '[charaSet B 98001000 0 マシュ]',
      '[charaFadein B 0.0 0]',
      'ごっ[charaMoveReturn B -256,-20 0.4]ごっご[charaMoveReturn B -256,-20 0.4]',
      '[k]',
      'ステップ2',
      '[k]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100070410'))
    await runtime.nextStep()

    // Halfway through 2nd lunge, peak is (-256, -20), then returns to exact (-256, 0)
    chars.update(0.2)
    expect(chars.getCharacterSprites().B.x).toBeCloseTo(-256, 2)
    expect(chars.getCharacterSprites().B.y).toBeCloseTo(-20, 2)
    chars.update(0.2)
    expect(chars.getCharacterSprites().B.x).toBeCloseTo(-256, 5)
    expect(chars.getCharacterSprites().B.y).toBeCloseTo(0, 5)

    // Instant seek to step 2 snaps cleanly at rest (-256, 0)
    await runtime.seekToStep(2)
    expect(chars.getCharacterSprites().B.x).toBe(-256)
    expect(chars.getCharacterSprites().B.y).toBe(0)
    expect(chars.getCharacterSprites().B.transitioning).toBe(false)

    runtime.dispose()
    audio.dispose()
  })

  it('records a non-fatal gap for missing or unregistered slots', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage } = createCharacterStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = ['[charaMoveReturn]', '[charaMoveReturn Z 0,20 0.4]', '[end]'].join('\n')
    runtime.loadParsedScript(parseScript(sample, 'JP', 'test'))
    const s1 = await runtime.nextStep()
    expect(s1.gaps.filter((g) => g.command === 'charaMoveReturn')).toHaveLength(2)

    runtime.dispose()
    audio.dispose()
  })
})
