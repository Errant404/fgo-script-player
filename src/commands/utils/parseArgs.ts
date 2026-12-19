import { POSITION_LIST } from '../../core/positions.ts'

/**
 * Shared strict numeric and coordinate argument parsers for script commands.
 */

export const NON_NEGATIVE_INT_RE = /^\d+$/
export const NON_NEGATIVE_FLOAT_RE = /^(?:\d+(?:[.,]\d*)?|\.\d+)$/

/**
 * Parses a strictly non-negative integer token (e.g. face IDs `"0"`, `"70"`).
 * Returns `null` if missing, negative, fractional, or non-numeric.
 */
export function parseNonNegativeInt(raw: string | undefined): number | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed || !NON_NEGATIVE_INT_RE.test(trimmed)) {
    return null
  }
  const val = Number.parseInt(trimmed, 10)
  if (!Number.isSafeInteger(val) || val < 0) {
    return null
  }
  return val
}

/**
 * Parses a strictly non-negative floating-point token (accepting `.` or `,`
 * decimal separators, e.g. `"0"`, `"0.4"`, `".5"`, `"1,5"`).
 * Returns `null` if missing, negative, or non-numeric.
 */
export function parseNonNegativeFloat(raw: string | undefined): number | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed || !NON_NEGATIVE_FLOAT_RE.test(trimmed)) {
    return null
  }
  const val = Number.parseFloat(trimmed.replace(',', '.'))
  if (!Number.isFinite(val) || val < 0) {
    return null
  }
  return val
}

/**
 * Parses a comma-separated `x,y` coordinate pair (e.g. `"250,-100"`).
 * Returns `null` if missing or either component is non-finite.
 */
export function parseCoordPair(
  token: string | undefined,
): { x: number; y: number } | null {
  if (!token || !token.includes(',')) return null
  const [rawX, rawY] = token.split(',')
  const x = Number.parseFloat(rawX ?? '')
  const y = Number.parseFloat(rawY ?? '')
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  return { x, y }
}

/**
 * Parses a non-negative duration token (accepting `,` decimal typos) and
 * clamps negative numbers to `0`. Returns `null` when missing or non-numeric.
 */
export function parseDurationToken(token: string | undefined): number | null {
  if (!token) return null
  const parsed = Number.parseFloat(token.replace(',', '.'))
  return Number.isFinite(parsed) ? Math.max(0, parsed) : null
}

/**
 * Parses a character position token (`x,y`, slot index `0..6` in `POSITION_LIST`,
 * or bare X-offset typo) with fallback coordinates.
 */
export function parsePositionToken(
  token: string,
  fallbackX: number,
  fallbackY: number,
  bareXResetsY = false,
): { x: number; y: number } {
  if (token.includes(',')) {
    const [rawX, rawY] = token.split(',')
    const x = Number.parseFloat(rawX)
    const y = Number.parseFloat(rawY)
    return {
      x: Number.isFinite(x) ? x : fallbackX,
      y: Number.isFinite(y) ? y : fallbackY,
    }
  }
  const num = Number.parseFloat(token)
  if (!Number.isFinite(num)) {
    return { x: fallbackX, y: fallbackY }
  }
  if (Number.isInteger(num) && num in POSITION_LIST) {
    return { x: POSITION_LIST[num], y: 0 }
  }
  return { x: num, y: bareXResetsY ? 0 : fallbackY }
}

/**
 * Returns true when `token` is a `#A`..`#D` / `#MASK` sub-camera channel prefix.
 */
export function isChannelToken(token: string | undefined): boolean {
  return Boolean(token && token.startsWith('#'))
}

/**
 * Extracts an optional leading `#channel` prefix from `args`, defaulting to
 * `defaultChannel` (`#A`) when omitted.
 */
export function parseChannelPrefix(
  args: string[],
  defaultChannel = '#A',
): { channel: string; rest: string[] } {
  const first = args[0]?.trim() ?? ''
  if (isChannelToken(first)) {
    return { channel: first.toUpperCase(), rest: args.slice(1) }
  }
  return { channel: defaultChannel, rest: args }
}
