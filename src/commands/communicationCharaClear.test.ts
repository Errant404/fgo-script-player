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

function createCommStage(): {
  stage: StageController
  comm: CommunicationLayer
  clearSpy: ReturnType<typeof vi.fn>
} {
  const comm = new CommunicationLayer(1024, () => null)
  const clearSpy = vi.fn(() => comm.clear())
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
    clearCommunicationChara: clearSpy,
    getCommunicationCharaState: () => comm.getState(),
    clearSceneAndOverlays: () => {
      comm.clear()
    },
  }
  return { stage, comm, clearSpy }
}

describe('[communicationCharaClear] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('communicationCharaClear')).toBe(true)
    const handler = commandRegistry.get('communicationCharaClear')
    expect(handler?.name).toBe('communicationCharaClear')
  })

  it('clears active hologram, settles [wait communicationChara], and supports deterministic rollback', async () => {
    const loader = new AssetLoader()
    vi.spyOn(loader, 'loadTexture').mockResolvedValue(Texture.WHITE)
    vi.spyOn(loader, 'loadSvtScript').mockResolvedValue(null)
    const audio = new AudioEngine(loader, 'JP')
    const { stage, clearSpy } = createCommStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = [
      '＄01-00-01-14-2-0',
      '[communicationChara 98003003 1 5 0 2]',
      '＠Dr.ロマン',
      '通信テストだ！',
      '[k]',
      '[communicationCharaClear]',
      '[wait communicationChara]',
      '＠マシュ',
      '通信が切れました。',
      '[k]',
      '[end]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100011420'))

    const s1 = await runtime.nextStep()
    expect(s1.communicationChara?.active).toBe(true)
    expect(s1.communicationChara?.charaGraphId).toBe('98003003')

    const s2 = await runtime.nextStep()
    expect(clearSpy).toHaveBeenCalledTimes(1)
    expect(s2.communicationChara?.active).toBe(false)
    expect(s2.communicationChara?.charaGraphId).toBeNull()
    expect(s2.communicationChara?.alpha).toBe(0)
    expect(s2.gaps.filter((g) => g.command === 'communicationCharaClear')).toHaveLength(0)

    // Rollback to step 1 must restore the active hologram cleanly
    const rb = await runtime.prevStep()
    expect(rb.step).toBe(1)
    expect(rb.communicationChara?.active).toBe(true)
    expect(rb.communicationChara?.charaGraphId).toBe('98003003')

    runtime.dispose()
    audio.dispose()
  })

  it('is a clean idempotent no-op when no communication hologram is active', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const { stage, clearSpy } = createCommStage()
    const runtime = new ScriptRuntime(audio, loader, stage)

    const sample = ['[communicationCharaClear]', '[wait communicationChara]', '[end]'].join(
      '\n',
    )
    runtime.loadParsedScript(parseScript(sample, 'JP', 'test'))

    const s1 = await runtime.nextStep()
    expect(clearSpy).toHaveBeenCalledTimes(1)
    expect(s1.communicationChara?.active).toBe(false)
    expect(s1.gaps).toHaveLength(0)

    runtime.dispose()
    audio.dispose()
  })
})
