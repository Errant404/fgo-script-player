import { describe, expect, it, vi } from 'vitest'
import { AudioEngine } from '../core/audio.ts'
import type { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import { parseFsmLayerOffset } from './fsmObj.ts'
import './index.ts'

function createMockLoader(): AssetLoader {
  return {
    fetchScript: vi.fn(),
    loadTexture: vi.fn(),
    loadSvtScript: vi.fn(async () => null),
    loadAudioBuffer: vi.fn(),
    prefetchBgm: vi.fn(),
  } as unknown as AssetLoader
}

describe('[fsmObj*] command family', () => {
  it('parses optional x,y offsets for [fsmObjLayer]', () => {
    expect(parseFsmLayerOffset(undefined)).toEqual({ x: 0, y: 0 })
    expect(parseFsmLayerOffset('-269,15')).toEqual({ x: -269, y: 15 })
    expect(parseFsmLayerOffset('-2500,-2500')).toEqual({ x: -2500, y: -2500 })
    expect(parseFsmLayerOffset('bad')).toBeNull()
  })

  it('tracks full lifecycle (set/layer/float/string/state/event/destroy) and deterministic rollback', async () => {
    const loader = createMockLoader()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader)

    const script = [
      '＠マシュ',
      'ステップ1',
      '[k]',
      '[fsmObjSet L ScriptUI/Wipe/Roll obj]',
      '[fsmObjLayer L ui -269,15]',
      '[fsmObjSetFloat L TIME 0.01]',
      '[fsmObjSetFloat L LEVEL 1.0]',
      '[fsmObjSetString L MODE wipeout]',
      '[fsmObjSendEvent L START]',
      '[wait fsmObjFinished L]',
      '[fsmObjSetState L ROLL_RIGHT]',
      '[wait fsmObjFinished L]',
      '＠マシュ',
      'ステップ2',
      '[k]',
      '[fsmObjDestroy L]',
      '＠マシュ',
      'ステップ3',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', '9413890430'))

    await runtime.nextStep()
    expect(runtime.getState().step).toBe(1)
    expect(runtime.getState().fsmObjects).toEqual({})

    await runtime.nextStep()
    expect(runtime.getState().step).toBe(2)
    expect(runtime.getState().gaps).toHaveLength(7)
    expect(runtime.getState().gaps.every((g) => g.level === 'unimplemented')).toBe(true)
    expect(runtime.getState().fsmObjects?.L).toEqual({
      slot: 'L',
      assetPath: 'ScriptUI/Wipe/Roll',
      objectName: 'obj',
      layer: 'ui',
      x: -269,
      y: 15,
      state: 'ROLL_RIGHT',
      lastEvent: 'START',
      floats: { TIME: 0.01, LEVEL: 1.0 },
      strings: { MODE: 'wipeout' },
    })

    await runtime.nextStep()
    expect(runtime.getState().step).toBe(3)
    expect(runtime.getState().fsmObjects?.L).toBeUndefined()

    // Roll back from step 3 -> step 2 restores L cleanly
    await runtime.prevStep()
    expect(runtime.getState().step).toBe(2)
    expect(runtime.getState().fsmObjects?.L?.state).toBe('ROLL_RIGHT')

    // Roll back from step 2 -> step 1 clears L completely
    await runtime.prevStep()
    expect(runtime.getState().step).toBe(1)
    expect(runtime.getState().fsmObjects).toEqual({})
  })

  it('settles timed [wait fsmObjFinished] immediately during instant seekToStep', async () => {
    const loader = createMockLoader()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader)

    const script = [
      '[fsmObjSet L ScriptUI/Wipe/Roll obj]',
      '[fsmObjSetFloat L TIME 10.0]',
      '[fsmObjSetState L ROLL_RIGHT]',
      '[wait fsmObjFinished L]',
      '＠マシュ',
      'step1',
      '[k]',
      '＠マシュ',
      'step2',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', 'fsm_instant'))
    const t0 = Date.now()
    await runtime.seekToStep(2)
    expect(Date.now() - t0).toBeLessThan(500)
    expect(runtime.getState().step).toBe(2)
    expect(runtime.getState().gaps).toHaveLength(3)
    expect(runtime.getState().gaps.every((g) => g.level === 'unimplemented')).toBe(true)
    expect(runtime.getState().fsmObjects?.L?.state).toBe('ROLL_RIGHT')
  })

  it('records non-fatal gaps on malformed arguments', async () => {
    const loader = createMockLoader()
    const runtime = new ScriptRuntime(new AudioEngine(loader), loader)

    const script = [
      '[fsmObjSet K]',
      '[fsmObjLayer K ui bad]',
      '[fsmObjSetFloat K TIME NaN]',
      '[fsmObjSetString K MODE]',
      '[fsmObjSetState K]',
      '[fsmObjSendEvent K]',
      '[fsmObjDestroy]',
      '＠',
      'done',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(script, 'JP', 'fsm_gaps'))
    await runtime.nextStep()
    expect(runtime.getState().gaps.map((g) => g.command)).toEqual([
      'fsmObjSet',
      'fsmObjLayer',
      'fsmObjSetFloat',
      'fsmObjSetString',
      'fsmObjSetState',
      'fsmObjSendEvent',
      'fsmObjDestroy',
    ])
  })
})
