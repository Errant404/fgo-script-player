import { Texture } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type { StageController } from '../core/types.ts'
import { CommunicationLayer } from '../renderer/layers/Communication.ts'
import { parseCommunicationCharaLoopArgs } from './communicationCharaLoop.ts'

function createCommStage(): { stage: StageController; comm: CommunicationLayer } {
  const comm = new CommunicationLayer(1024, () => null)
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
    showCommunicationChara: (opts) => comm.show(opts),
    setCommunicationCharaFace: (face) => comm.setFace(face),
    clearCommunicationChara: () => comm.clear(),
    getCommunicationCharaState: () => comm.getState(),
    clearSceneAndOverlays: () => comm.clear(),
  }
  return { stage, comm }
}

describe('[communicationCharaLoop] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('communicationCharaLoop')).toBe(true)
    const handler = commandRegistry.get('communicationCharaLoop')
    expect(handler?.name).toBe('communicationCharaLoop')
  })

  it('parses slot indices and explicit x,y coordinate pairs', () => {
    expect(parseCommunicationCharaLoopArgs([])).toBeNull()
    expect(
      parseCommunicationCharaLoopArgs(['98003003', '0', '5', '0', '2']),
    ).toEqual({
      charaGraphId: '98003003',
      positionIndex: 0,
      effectType: 5,
      variant: 0,
      face: 2,
    })
    expect(
      parseCommunicationCharaLoopArgs(['98003003', '-256,0', '5', '0', '4']),
    ).toEqual({
      charaGraphId: '98003003',
      positionIndex: 1,
      x: -256,
      y: 0,
      effectType: 5,
      variant: 0,
      face: 4,
    })
    expect(
      parseCommunicationCharaLoopArgs(['98111500', '0,-50', '5', '0', '1']),
    ).toEqual({
      charaGraphId: '98111500',
      positionIndex: 1,
      x: 0,
      y: -50,
      effectType: 5,
      variant: 0,
      face: 1,
    })
  })

  it('mounts hologram directly in steady-state (skipIntro), supports [communicationCharaClear], and rolls back cleanly', async () => {
    const loader = new AssetLoader()
    vi.spyOn(loader, 'loadTexture').mockResolvedValue(Texture.WHITE)
    vi.spyOn(loader, 'loadSvtScript').mockResolvedValue(null)
    const audio = new AudioEngine(loader, 'JP')
    const { stage } = createCommStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      '＄01-00-02-04-2-0',
      'ステップ1',
      '[k]',
      '[communicationCharaLoop 98003003 0 5 0 3]',
      '[wait communicationChara]',
      '＠Dr.ロマン',
      'ループ通信テスト！',
      '[k]',
      '[communicationCharaClear]',
      'ステップ3',
      '[k]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100020420'))

    const s1 = await runtime.nextStep()
    expect(s1.communicationChara?.active).toBe(false)

    const s2 = await runtime.nextStep()
    expect(s2.communicationChara?.active).toBe(true)
    expect(s2.communicationChara?.charaGraphId).toBe('98003003')
    expect(s2.communicationChara?.positionIndex).toBe(0)
    expect(s2.communicationChara?.x).toBe(-256)
    expect(s2.communicationChara?.face).toBe(3)
    // skipIntro: immediately settled at full hologram alpha without opening tween
    expect(s2.communicationChara?.transitioning).toBe(false)
    expect(s2.communicationChara?.progress).toBe(1)
    expect(s2.communicationChara?.alpha).toBeGreaterThan(0.8)
    expect(s2.gaps.filter((g) => g.command === 'communicationCharaLoop')).toEqual([
      expect.objectContaining({ level: 'degraded' }),
    ])

    const s3 = await runtime.nextStep()
    expect(s3.communicationChara?.active).toBe(false)

    // Rollback to step 1 clears hologram; step 2 restores it
    const rb1 = await runtime.seekToStep(1)
    expect(rb1.communicationChara?.active).toBe(false)
    const rb2 = await runtime.seekToStep(2)
    expect(rb2.communicationChara?.active).toBe(true)
    expect(rb2.communicationChara?.charaGraphId).toBe('98003003')

    runtime.dispose()
    audio.dispose()
  })

  it('records a non-fatal gap when arguments are missing', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage } = createCommStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    runtime.loadParsedScript(parseScript('[communicationCharaLoop]\n[end]', 'JP', 'test'))
    const s1 = await runtime.nextStep()
    expect(s1.gaps.filter((g) => g.command === 'communicationCharaLoop')).toHaveLength(1)

    runtime.dispose()
    audio.dispose()
  })
})
