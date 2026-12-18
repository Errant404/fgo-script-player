import { describe, expect, it } from 'vitest'
import { parseDialogueTokens, tokensToPlainText } from '../core/dialogueText.ts'
import { extractInlineCommands } from '../core/parser.ts'
import { commandRegistry } from '../core/registry.ts'
import { parseDistortionStartArgs } from './cameraDistortion.ts'
import { parseCameraMoveArgs } from './cameraMove.ts'
import { parseCharaFilterArgs } from './charaFilter.ts'
import { parseCharaRelativeLoopMoveArgs } from './charaLoops.ts'
import { parseCharaTalkArgs } from './charaTalk.ts'
import { parseSubRenderFadeInArgs } from './subCameraCore.ts'
import { parseSubRenderMoveArgs } from './subRenderMotion.ts'
import './wt.ts'

describe('JP corpus edge-case fixes', () => {
  it('registers [twt] and extracts inline [twt <sec>] from dialogue lines (JP/0300040341:L374)', () => {
    expect(commandRegistry.has('twt')).toBe(true)
    const { commands, cleanedText } = extractInlineCommands(
      '……[twt 0.5]……[twt 0.5]……[twt 0.5]……[twt 0.5]は？',
      374,
      (name) => commandRegistry.has(name),
    )
    expect(commands.map((c) => `${c.name}:${c.args[0]}`)).toEqual([
      'twt:0.5',
      'twt:0.5',
      'twt:0.5',
      'twt:0.5',
    ])
    expect(cleanedText).toBe('……………………は？')
  })

  it('renders [%5] dynamic count placeholder cleanly (JP/0300132330:L964)', () => {
    const tokens = parseDialogueTokens('[%5]騎による総力戦。')
    expect(tokensToPlainText(tokens)).toBe('？騎による総力戦。')
  })

  it('parses 3-arg [cameraMove <dur> <x> <scale>] without comma (JP/9110530110:L53, JP/9403660520:L408)', () => {
    expect(parseCameraMoveArgs(['0', '0', '1.01'])).toEqual({
      durationSec: 0,
      x: 0,
      y: 0,
      scale: 1.01,
    })
    expect(parseCameraMoveArgs(['0.5', '1', '1.2'])).toEqual({
      durationSec: 0.5,
      x: 1,
      y: 0,
      scale: 1.2,
    })
  })

  it('parses negative strength in [distortionstart] (JP/9408691110:L816, JP/9404191121:L531)', () => {
    expect(
      parseDistortionStartArgs(['1.6', '0.5', '0.5', '-3.0', '0.2', '10.0']),
    ).toEqual({
      durationSec: 1.6,
      centerX: 0.5,
      centerY: 0.5,
      strength: -3.0,
      scale: 0.2,
      angleDeg: 10.0,
    })
    expect(
      parseDistortionStartArgs(['1.1', '0.5', '0.5', '-0.8', '0.6', '15.0']),
    ).toMatchObject({ strength: -0.8 })
  })

  it('accepts 7-digit hex silhouette typos in [charaFilter] (JP/9413931020:L1148, JP/0100070920:L288)', () => {
    expect(parseCharaFilterArgs(['O', 'silhouette', '0000080'])).toEqual({
      ok: true,
      value: { slot: 'O', filter: { type: 'silhouette', color: 0x000008 } },
    })
    expect(parseCharaFilterArgs(['H', 'silhouette', '00000FF'])).toEqual({
      ok: true,
      value: { slot: 'H', filter: { type: 'silhouette', color: 0x00000f } },
    })
  })

  it('parses truncated [charaRelativeLoopMove] forms (JP/9415910111:L468,L471)', () => {
    expect(
      parseCharaRelativeLoopMoveArgs(
        ['A', '3', '0,-2', '0,2', '0,0', '0.2', '0.8'],
        false,
      ),
    ).toEqual({
      slot: 'A',
      keyframes: [
        { dx: 0, dy: -2, durationSec: 0.2 },
        { dx: 0, dy: 2, durationSec: 0.8 },
        { dx: 0, dy: 0, durationSec: 0.8 },
      ],
      loopCount: 0,
    })
  })

  it('parses space-separated x y in [subRenderMoveFSL/FSR] (JP/9415920210:L759,L778)', () => {
    expect(parseSubRenderMoveArgs(['#A', '-290', '-160', '4.0'], false)).toEqual({
      channel: '#A',
      x: -290,
      y: -160,
      durationSec: 4.0,
    })
    expect(parseSubRenderMoveArgs(['#B', '250', '-240', '4.0'], false)).toEqual({
      channel: '#B',
      x: 250,
      y: -240,
      durationSec: 4.0,
    })
  })

  it('parses swapped <x,y> <durationSec> in [subRenderFadein] (JP/9408690310:L588)', () => {
    expect(parseSubRenderFadeInArgs(['#C', '0,0', '0'])).toEqual({
      channel: '#C',
      durationSec: 0,
      x: 0,
      y: 0,
    })
  })

  it('normalizes [charaTalk] depthOn/depthOff script typos (JP/0400069120:L2999, JP/9406371231:L1129)', () => {
    expect(parseCharaTalkArgs(['dpthOn'])).toEqual({ kind: 'depth', depthEnabled: true })
    expect(parseCharaTalkArgs(['deothOn'])).toEqual({ kind: 'depth', depthEnabled: true })
    expect(parseCharaTalkArgs(['depthn'])).toEqual({ kind: 'depth', depthEnabled: true })
    expect(parseCharaTalkArgs(['deothOff'])).toEqual({ kind: 'depth', depthEnabled: false })
    expect(parseCharaTalkArgs(['dephtOff'])).toEqual({ kind: 'depth', depthEnabled: false })
  })
})
