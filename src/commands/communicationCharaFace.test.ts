import { Texture } from 'pixi.js'
import { describe, expect, it, vi } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import type {
  AssetLoaderController,
  BackgroundState,
  CommunicationCharaState,
  FadeState,
  StageCommunicationCharaOptions,
  StageController,
  WaitHandle,
  WipeState,
} from '../core/types.ts'
import { POSITION_LIST } from '../core/positions.ts'
import { parseCommunicationCharaFaceArgs } from './communicationCharaFace.ts'

function createMockStage() {
  let commState: CommunicationCharaState = {
    active: false,
    charaGraphId: null,
    positionIndex: 1,
    x: 0,
    effectType: 5,
    variant: 0,
    face: 0,
    alpha: 0,
    transitioning: false,
    progress: 1,
  }
  const bgState: BackgroundState = {
    bgId: null,
    fullWidth: false,
    transitioning: false,
    progress: 1,
  }
  const fadeState: FadeState = {
    color: 0x000000,
    alpha: 0,
    active: false,
    progress: 1,
    withFrameFade: false,
  }
  const wipeState: WipeState = {
    active: false,
    pattern: null,
    range: 0,
    softness: 0,
  }

  const showCommunicationChara = vi.fn(
    (options: StageCommunicationCharaOptions): WaitHandle => {
      commState = {
        active: true,
        charaGraphId: options.charaGraphId,
        positionIndex: options.positionIndex,
        x: POSITION_LIST[options.positionIndex] ?? 0,
        effectType: options.effectType,
        variant: options.variant,
        face: options.face,
        alpha: 0.88,
        transitioning: false,
        progress: 1,
      }
      return { promise: Promise.resolve(), settleNow: () => {} }
    },
  )

  const setCommunicationCharaFace = vi.fn((face: number) => {
    if (!commState.active) return
    commState = { ...commState, face: Math.max(0, Math.floor(face)) }
  })

  const clearSceneAndOverlays = vi.fn(() => {
    commState = {
      active: false,
      charaGraphId: null,
      positionIndex: 1,
      x: 0,
      effectType: 5,
      variant: 0,
      face: 0,
      alpha: 0,
      transitioning: false,
      progress: 1,
    }
  })

  const stage: StageController = {
    logicalWidth: 1024,
    logicalHeight: 576,
    setFullScreen: vi.fn(),
    setBackground: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    getBackgroundState: () => ({ ...bgState }),
    startFade: vi.fn(() => ({ promise: Promise.resolve(), settleNow: () => {} })),
    waitFade: vi.fn(() => Promise.resolve()),
    getFadeState: () => ({ ...fadeState }),
    getWipeState: () => ({ ...wipeState }),
    showCommunicationChara,
    setCommunicationCharaFace,
    getCommunicationCharaState: () => ({ ...commState }),
    clearSceneAndOverlays,
  }

  return { stage, showCommunicationChara, setCommunicationCharaFace }
}

function createMockLoader(): AssetLoaderController {
  const real = new AssetLoader()
  vi.spyOn(real, 'loadTexture').mockResolvedValue(Texture.WHITE)
  vi.spyOn(real, 'loadSvtScript').mockResolvedValue({
    id: 98003003,
    form: 0,
    faceX: 128,
    faceY: 96,
    faceSize: 256,
    offsetX: 0,
    offsetY: 0,
    scale: 1,
  })
  return real
}

describe('parseCommunicationCharaFaceArgs', () => {
  it('parses valid non-negative integer face IDs', () => {
    expect(parseCommunicationCharaFaceArgs(['0'])).toEqual({ face: 0 })
    expect(parseCommunicationCharaFaceArgs(['4'])).toEqual({ face: 4 })
    expect(parseCommunicationCharaFaceArgs(['10'])).toEqual({ face: 10 })
    expect(parseCommunicationCharaFaceArgs(['98003003'])).toEqual({ face: 98003003 })
  })

  it('rejects missing, negative, non-numeric, or decimal face IDs', () => {
    expect(parseCommunicationCharaFaceArgs([])).toBeNull()
    expect(parseCommunicationCharaFaceArgs([''])).toBeNull()
    expect(parseCommunicationCharaFaceArgs(['-1'])).toBeNull()
    expect(parseCommunicationCharaFaceArgs(['1.5'])).toBeNull()
    expect(parseCommunicationCharaFaceArgs(['abc'])).toBeNull()
  })
})

describe('[communicationCharaFace] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('communicationCharaFace')).toBe(true)
  })

  it('switches the active communication hologram expression and rolls back cleanly', async () => {
    const loader = createMockLoader()
    const { stage, setCommunicationCharaFace } = createMockStage()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)

    const script = parseScript(
      [
        '[communicationChara 98003003 0 5 0 2]',
        '＠Dr.ロマン',
        '最初は表情2だ。',
        '[k]',
        '[communicationCharaFace 4]',
        '＠Dr.ロマン',
        '次に表情4に変わる。',
        '[k]',
        '[communicationCharaFace 0]',
        '＠Dr.ロマン',
        '最後は表情0に戻る。',
        '[k]',
      ].join('\n'),
      'JP',
      '0100000111',
    )
    runtime.loadParsedScript(script)

    const s1 = await runtime.nextStep()
    expect(s1.communicationChara?.active).toBe(true)
    expect(s1.communicationChara?.face).toBe(2)
    expect(s1.communicationChara?.positionIndex).toBe(0)
    expect(s1.gaps).toEqual([
      expect.objectContaining({ command: 'communicationChara', level: 'degraded' }),
    ])

    const s2 = await runtime.nextStep()
    expect(setCommunicationCharaFace).toHaveBeenCalledWith(4)
    expect(s2.communicationChara?.face).toBe(4)
    expect(s2.communicationChara?.positionIndex).toBe(0)
    expect(s2.gaps).toEqual([
      expect.objectContaining({ command: 'communicationChara', level: 'degraded' }),
    ])

    const s3 = await runtime.nextStep()
    expect(setCommunicationCharaFace).toHaveBeenCalledWith(0)
    expect(s3.communicationChara?.face).toBe(0)
    expect(s3.gaps).toEqual([
      expect.objectContaining({ command: 'communicationChara', level: 'degraded' }),
    ])

    // Rollback to step 2 restores face 4; rollback to step 1 restores face 2
    const rb2 = await runtime.prevStep()
    expect(rb2.communicationChara?.face).toBe(4)

    const rb1 = await runtime.prevStep()
    expect(rb1.communicationChara?.face).toBe(2)
  })

  it('executes inline [communicationCharaFace] inside dialogue lines and strips the tag from text', async () => {
    const loader = createMockLoader()
    const { stage, setCommunicationCharaFace } = createMockStage()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)

    const script = parseScript(
      [
        '[communicationChara 98003003 1 5 0 0]',
        '＠Dr.ロマン',
        'やあ。[r]その[communicationCharaFace 4]……災難だったね。',
        '[k]',
      ].join('\n'),
      'JP',
      '0100050210',
    )
    runtime.loadParsedScript(script)

    const state = await runtime.nextStep()
    expect(setCommunicationCharaFace).toHaveBeenCalledWith(4)
    expect(state.communicationChara?.face).toBe(4)
    expect(state.dialogue.rawText).not.toContain('communicationCharaFace')
    expect(state.dialogue.rawText).toContain('その……災難だったね。')
    expect(state.gaps).toEqual([
      expect.objectContaining({ command: 'communicationChara', level: 'degraded' }),
    ])
  })

  it('acts as a safe no-op without recording a gap when no hologram is active', async () => {
    const loader = createMockLoader()
    const { stage, setCommunicationCharaFace } = createMockStage()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)

    const script = parseScript(
      ['[communicationCharaFace 2]', '＠Dr.ロマン', '通信中だ。', '[k]'].join('\n'),
      'JP',
      '0100000520',
    )
    runtime.loadParsedScript(script)

    const state = await runtime.nextStep()
    expect(setCommunicationCharaFace).toHaveBeenCalledWith(2)
    expect(state.communicationChara?.active).toBe(false)
    expect(state.gaps).toHaveLength(0)
  })

  it('records a non-fatal gap when arguments are missing or invalid', async () => {
    const loader = createMockLoader()
    const { stage, setCommunicationCharaFace } = createMockStage()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader, stage)

    const script = parseScript(
      ['[communicationCharaFace]', '[communicationCharaFace bad]', '[k]'].join('\n'),
      'JP',
      'test_invalid',
    )
    runtime.loadParsedScript(script)

    const state = await runtime.nextStep()
    expect(setCommunicationCharaFace).not.toHaveBeenCalled()
    expect(state.gaps).toHaveLength(2)
    expect(state.gaps[0].command).toBe('communicationCharaFace')
    expect(state.gaps[1].command).toBe('communicationCharaFace')
  })
})
