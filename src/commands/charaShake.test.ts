import { Texture } from 'pixi.js'
import { describe, expect, it } from 'vitest'
import './index.ts'
import { AudioEngine } from '../core/audio.ts'
import { AssetLoader } from '../core/loader.ts'
import { parseScript } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { ScriptRuntime } from '../core/runtime.ts'
import { MIN_SHAKE_CYCLE_SEC } from '../renderer/CameraController.ts'
import { CharacterLayer } from '../renderer/layers/Character.ts'
import { parseCharaShakeArgs } from './charaShake.ts'

describe('[charaShake] command', () => {
  it('is auto-registered in the command registry', () => {
    expect(commandRegistry.has('charaShake')).toBe(true)
    expect(commandRegistry.get('charaShake')?.name).toBe('charaShake')
  })

  it('parses finite, indefinite (dur=0), zero-cycle fallback, and rejects invalid args', () => {
    expect(parseCharaShakeArgs(['F', '0.05', '10', '0', '0.5'])).toEqual({
      ok: true,
      slot: 'F',
      cycleSec: 0.05,
      xAmp: 10,
      yAmp: 0,
      durationSec: 0.5,
    })

    // Indefinite shake (dur=0)
    expect(parseCharaShakeArgs(['G', '0.05', '3', '3', '0'])).toEqual({
      ok: true,
      slot: 'G',
      cycleSec: 0.05,
      xAmp: 3,
      yAmp: 3,
      durationSec: 0,
    })

    // Zero cycle fallback (JP/9110070111:L30)
    expect(parseCharaShakeArgs(['B', '0', '3', '3', '0.3'])).toEqual({
      ok: true,
      slot: 'B',
      cycleSec: MIN_SHAKE_CYCLE_SEC,
      xAmp: 3,
      yAmp: 3,
      durationSec: 0.3,
    })

    expect(parseCharaShakeArgs(['A', '0.05', '3']).ok).toBe(false)
    expect(parseCharaShakeArgs(['A', 'bad', '3', '3', '0.5']).ok).toBe(false)
  })

  it('oscillates only the target character slot, composes with move, and restores exact rest position', async () => {
    const layer = new CharacterLayer(1024, () => null)

    layer.fadeInCharacter({
      slot: 'A',
      charaGraphId: '98001000',
      texture: Texture.WHITE,
      x: -256,
      y: 0,
      depth: 1,
      scale: 1,
      durationSec: 0,
    })
    layer.fadeInCharacter({
      slot: 'B',
      charaGraphId: '98003000',
      texture: Texture.WHITE,
      x: 256,
      y: 0,
      depth: 1,
      scale: 1,
      durationSec: 0,
    })

    let resolved = false
    const handle = layer.shakeCharacter({
      slot: 'A',
      cycleSec: 0.05,
      xAmp: 10,
      yAmp: 0,
      durationSec: 0.2,
    })
    void handle.promise.then(() => {
      resolved = true
    })

    // Initial tick: A offset +10, B completely stationary at 0
    expect(layer.getCharacterSprites().A.shakeActive).toBe(true)
    expect(layer.getCharacterSprites().A.shakeOffsetX).toBe(10)
    expect(layer.getCharacterSprites().B.shakeActive).toBe(false)
    expect(layer.getCharacterSprites().B.shakeOffsetX).toBe(0)

    // Advance 0.06s -> sign flips to -10
    layer.update(0.06)
    expect(layer.getCharacterSprites().A.shakeOffsetX).toBe(-10)
    expect(layer.getCharacterSprites().B.shakeOffsetX).toBe(0)

    // Advance past 0.2s -> settles back to exact (0, 0) rest offset
    layer.update(0.16)
    await Promise.resolve()
    expect(resolved).toBe(true)
    expect(layer.getCharacterSprites().A.shakeActive).toBe(false)
    expect(layer.getCharacterSprites().A.shakeOffsetX).toBe(0)
    expect(layer.getCharacterSprites().A.shakeOffsetY).toBe(0)
    expect(layer.getCharacterSprites().A.x).toBe(-256)

    // Indefinite shake (dur=0) keeps oscillating until stopCharacterShake('A')
    layer.shakeCharacter({
      slot: 'A',
      cycleSec: 0.05,
      xAmp: 0,
      yAmp: 8,
      durationSec: 0,
    })
    layer.update(0.5)
    expect(layer.getCharacterSprites().A.shakeActive).toBe(true)
    expect(Math.abs(layer.getCharacterSprites().A.shakeOffsetY ?? 0)).toBe(8)
    layer.stopCharacterShake('A')
    expect(layer.getCharacterSprites().A.shakeActive).toBe(false)
    expect(layer.getCharacterSprites().A.shakeOffsetY).toBe(0)

    layer.clear()
  })

  it('records non-fatal gap for unknown slots and strips inline [charaShake] from dialogue text', async () => {
    const loader = new AssetLoader()
    const audio = new AudioEngine(loader, 'JP')
    const runtime = new ScriptRuntime(audio, loader)

    const sample = [
      '[charaShake Z 0.05 3 3 0.5]',
      '[charaSet E 98005000 1 敵]',
      '＠敵',
      'ガフッ、[charaShake E 0.05 0 3 0.25]ゴフッ……！',
      '[k]',
    ].join('\n')

    runtime.loadParsedScript(parseScript(sample, 'JP', '0100061011'))
    const s1 = await runtime.nextStep()
    expect(s1.dialogue.rawText).toBe('ガフッ、ゴフッ……！')
    expect(
      s1.gaps.some((g) => g.command === 'charaShake' && g.reason.includes('"Z"')),
    ).toBe(true)

    runtime.dispose()
    audio.dispose()
  })
})
