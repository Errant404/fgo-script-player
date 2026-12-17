/**
 * Shared strict numeric argument parsers for script commands.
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
