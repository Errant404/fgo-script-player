/**
 * Shared color parsing utility for PixiJS v8 fade/overlay commands
 * (e.g. `[fadein]`, `[fadeout]`).
 *
 * Supported formats from the JP script corpus:
 * - Named colors: `black` (0x000000, alpha 1), `white` (0xffffff, alpha 1)
 * - 6-digit hex `RRGGBB` (e.g. `800000`, `dc143c`, `ffd700`) -> alpha 1
 * - 8-digit hex `RRGGBBAA` (e.g. `FF000080` -> alpha 0x80/255, `FF000000` -> alpha 0)
 */
export interface ParsedFadeColor {
  rgb: number
  alpha: number
  valid: boolean
}

const HEX6_RE = /^[0-9a-fA-F]{6}$/
const HEX8_RE = /^[0-9a-fA-F]{8}$/

export function parseFadeColor(token: string | undefined): ParsedFadeColor {
  if (!token) {
    return { rgb: 0x000000, alpha: 1, valid: false }
  }
  const normalized = token.trim().replace(/^#/, '')
  const lower = normalized.toLowerCase()
  if (lower === 'black') {
    return { rgb: 0x000000, alpha: 1, valid: true }
  }
  if (lower === 'white') {
    return { rgb: 0xffffff, alpha: 1, valid: true }
  }
  if (HEX6_RE.test(normalized)) {
    return { rgb: Number.parseInt(normalized, 16), alpha: 1, valid: true }
  }
  if (HEX8_RE.test(normalized)) {
    const rgb = Number.parseInt(normalized.slice(0, 6), 16)
    const alphaByte = Number.parseInt(normalized.slice(6, 8), 16)
    return { rgb, alpha: alphaByte / 255, valid: true }
  }
  return { rgb: 0x000000, alpha: 1, valid: false }
}
