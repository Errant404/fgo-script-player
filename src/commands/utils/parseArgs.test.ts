import { describe, expect, it } from 'vitest'
import { parseFadeColor, parseHexRgba } from '../../core/color.ts'
import {
  parseCoordPair,
  parseDurationToken,
  parseNonNegativeFloat,
  parseNonNegativeInt,
  parsePositionToken,
} from './parseArgs.ts'

describe('shared arg & hex parsers', () => {
  it('parses strictly non-negative integers', () => {
    expect(parseNonNegativeInt('0')).toBe(0)
    expect(parseNonNegativeInt('70')).toBe(70)
    expect(parseNonNegativeInt(' 12 ')).toBe(12)
    expect(parseNonNegativeInt('-1')).toBeNull()
    expect(parseNonNegativeInt('1.5')).toBeNull()
    expect(parseNonNegativeInt('abc')).toBeNull()
    expect(parseNonNegativeInt(undefined)).toBeNull()
  })

  it('parses strictly non-negative floats with dot or comma decimals', () => {
    expect(parseNonNegativeFloat('0')).toBe(0)
    expect(parseNonNegativeFloat('0.4')).toBeCloseTo(0.4)
    expect(parseNonNegativeFloat('.5')).toBeCloseTo(0.5)
    expect(parseNonNegativeFloat('1,5')).toBeCloseTo(1.5)
    expect(parseNonNegativeFloat('-0.1')).toBeNull()
    expect(parseNonNegativeFloat('nope')).toBeNull()
    expect(parseNonNegativeFloat('')).toBeNull()
  })

  it('parses 6/8-digit hex colors and optional 7-digit typo padding', () => {
    expect(parseHexRgba('FFFFFF')).toEqual({ rgb: 0xffffff, alpha: 1 })
    expect(parseHexRgba('#FF000080')).toEqual({
      rgb: 0xff0000,
      alpha: 0x80 / 255,
    })
    expect(parseHexRgba('FFFFFFA', false)).toBeNull()
    expect(parseHexRgba('FFFFFFA', true)).toEqual({
      rgb: 0xffffff,
      alpha: 0xa0 / 255,
    })
    expect(parseFadeColor('black')).toEqual({
      rgb: 0x000000,
      alpha: 1,
      valid: true,
    })
    expect(parseFadeColor('FF000080')).toEqual({
      rgb: 0xff0000,
      alpha: 0x80 / 255,
      valid: true,
    })
  })

  it('parses coordinate pairs, durations, and character position tokens', () => {
    expect(parseCoordPair('250,-100')).toEqual({ x: 250, y: -100 })
    expect(parseCoordPair('bad')).toBeNull()
    expect(parseCoordPair(undefined)).toBeNull()

    expect(parseDurationToken('0,4')).toBeCloseTo(0.4)
    expect(parseDurationToken('-2')).toBe(0)
    expect(parseDurationToken('bad')).toBeNull()

    expect(parsePositionToken('2', 0, 10)).toEqual({ x: 256, y: 0 })
    expect(parsePositionToken('270', 0, 15)).toEqual({ x: 270, y: 15 })
    expect(parsePositionToken('270', 0, 15, true)).toEqual({ x: 270, y: 0 })
    expect(parsePositionToken('-120,40', 0, 0)).toEqual({ x: -120, y: 40 })
  })
})
