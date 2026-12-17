import { registerCommand } from '../core/registry.ts'

export type FlashMode = 'once' | 'loop'

export interface ParsedFlashColor {
  rgb: number
  alpha: number
}

export interface ParsedFlashInArgs {
  mode: FlashMode
  inSec: number
  outSec: number
  peakColor: ParsedFlashColor
  endColor: ParsedFlashColor
}

const HEX6_RE = /^[0-9a-fA-F]{6}$/
const HEX7_RE = /^[0-9a-fA-F]{7}$/
const HEX8_RE = /^[0-9a-fA-F]{8}$/

/**
 * Parses `[flashin]` RGBA hex color tokens:
 * - 8-digit `RRGGBBAA` (standard: e.g. `FFFFFFFF`, `FFFFFFAF`, `FF000080`, `00000000`)
 * - 6-digit `RRGGBB` (21 hits across JP corpus: e.g. `FFFFFF`, `BE0032`, `0C0C0C`) -> `alpha = 1`
 * - 7-digit hex typos (6 hits across JP corpus: `0000000` x3, `FFFFFF0` x1, `FFFFFFA` x2)
 *   -> right-padded with `'0'` to 8-digit `RRGGBBAA` (`00000000`, `FFFFFF00`, `FFFFFFA0`).
 */
export function parseFlashHexColor(token: string | undefined): ParsedFlashColor | null {
  if (!token) return null
  const normalized = token.trim().replace(/^#/, '')
  if (HEX8_RE.test(normalized)) {
    const rgb = Number.parseInt(normalized.slice(0, 6), 16)
    const alphaByte = Number.parseInt(normalized.slice(6, 8), 16)
    return { rgb, alpha: alphaByte / 255 }
  }
  if (HEX7_RE.test(normalized)) {
    const padded = `${normalized}0`
    const rgb = Number.parseInt(padded.slice(0, 6), 16)
    const alphaByte = Number.parseInt(padded.slice(6, 8), 16)
    return { rgb, alpha: alphaByte / 255 }
  }
  if (HEX6_RE.test(normalized)) {
    return { rgb: Number.parseInt(normalized, 16), alpha: 1 }
  }
  return null
}

export function parseFlashInArgs(args: string[]): ParsedFlashInArgs | null {
  if (args.length < 5) return null
  const rawMode = args[0]?.trim()
  if (rawMode !== 'once' && rawMode !== 'loop') return null

  const inSec = Number.parseFloat(args[1])
  const outSec = Number.parseFloat(args[2])
  if (!Number.isFinite(inSec) || !Number.isFinite(outSec)) return null

  const peakColor = parseFlashHexColor(args[3])
  const endColor = parseFlashHexColor(args[4])
  if (!peakColor || !endColor) return null

  return {
    mode: rawMode,
    inSec: Math.max(0, inSec),
    outSec: Math.max(0, outSec),
    peakColor,
    endColor,
  }
}

/**
 * Command: `[flashin]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 1,642 / 8,897 JP scripts (18.5%), 3,463 total occurrences
 *   (3,429 standalone lines + 34 inline dialogue occurrences).
 * - **Distinct related commands** (implemented separately): `[flashOff]` (276 hits)
 *   and `[flashout]` (97 hits); `[wait flash]` appears 59 times.
 * - **Syntax**: Strictly 5 arguments (3,463 / 3,463 = 100%):
 *   `[flashin <mode> <inSec> <outSec> <peakColor> <endColor>]`
 *   - `mode`: `once` (3,196 hits) or `loop` (267 hits).
 *   - `inSec`: `0` (`JP/0200021310:L61`) to `4.0` (`JP/0100081210:L160`), 0 non-numeric.
 *   - `outSec`: `0` (`JP/0100021430:L204`) to `100000000000` (`JP/9401880110:L22`,
 *     used to hold a persistent tinted overlay until `[flashOff]`); no artificial cap.
 *   - `peakColor` / `endColor`: 8-digit `RRGGBBAA` hex (233 distinct peak colors;
 *     non-zero-alpha `endColor` such as `FFFFFF50`, `EE000040`, `2D2D2D80` leaves a
 *     persistent tint after `once` settles or oscillates between `endColor` and `peakColor`
 *     in `loop` mode), plus 21 6-digit `RRGGBB` and 6 7-digit typo tokens.
 *
 * ## Semantics
 * Renders a full-stage PixiJS v8 `Sprite(Texture.WHITE)` overlay in `effectLayer`
 * (above background/characters, below `fadeLayer`):
 * - **`once`**: ramps linearly from transparent to `peakColor` over `inSec`, then from
 *   `peakColor` to `endColor` over `outSec`, settling at `endColor`. Registers its
 *   `WaitHandle` on the `"flash"` wait channel so `[wait flash]` blocks until completion.
 *   During seek/fast-forward (`ctx.instant === true`), snaps immediately to `endColor`.
 * - **`loop`**: oscillates continuously between `endColor` and `peakColor` with period
 *   `inSec + outSec` until cancelled by another `[flashin]`, `[flashOff]`, or scene clear.
 * - When one endpoint has `alpha = 0`, RGB stays pinned to the visible endpoint so flashes
 *   from/to `00000000` never pass through muddy dark grey.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000011:L488` (Part 1 Fuyuki Prologue — `[flashin once 1 0.4 FFFFFFFF 00000000]`)
 * - `JP/0100000011:L559` (Part 1 Fuyuki Prologue — `[flashin loop 0.7 0.4 FFFFFFFF 00000000]`)
 * - `JP/0100000841:L55` (Part 1 Fuyuki — `[flashin loop 1 1 FF000080 EE000040]`, red alert pulse)
 * - `JP/0200011311:L507` (Part 1.5 Shinjuku — inline `[flashin once 0.1 0.1 D2D2D2FF 2D2D2D80]`)
 * - `JP/0300000310:L594` (Part 2 Lostbelt Prologue — `[flashin loop 0.7 1 FF000080 FF000000]`)
 * - `JP/0400020210:L765` (Ordeal Call — `[flashin once 0.1 0.1 FFFFFFFA FFFFFF0]`, 7-digit typo)
 * - `JP/9400150610:L218` (Event — `[flashin once 0.1 1.2 FFFFFFEF 00000000]`)
 */
export const flashinCommand = registerCommand({
  name: 'flashin',
  description: 'Runs a one-shot or looping color flash overlay on the PixiJS v8 effect layer.',
  execute(ctx, args, raw, line) {
    const parsed = parseFlashInArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'flashin', raw, 'Invalid flashin arguments')
      return
    }

    if (!ctx.stage?.startFlash) return

    const handle = ctx.stage.startFlash({
      mode: parsed.mode,
      inSec: parsed.inSec,
      outSec: parsed.outSec,
      peakColor: parsed.peakColor.rgb,
      peakAlpha: parsed.peakColor.alpha,
      endColor: parsed.endColor.rgb,
      endAlpha: parsed.endColor.alpha,
      instant: ctx.instant,
    })

    if (parsed.mode === 'once') {
      ctx.registerWait('flash', handle)
    }
  },
})
