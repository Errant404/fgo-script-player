import { registerCommand } from '../core/registry.ts'

export interface ParsedFlashOutArgs {
  durationSec: number
}

const NON_NEGATIVE_FLOAT_RE = /^(?:\d+(?:[.,]\d*)?|\.\d+)$/

/**
 * Parses `[flashout [durationSec]]` arguments:
 * - 1-arg `[flashout <durationSec>]`: fades active `flashOverlay` to `alpha = 0` over `durationSec` seconds.
 * - 0-arg `[flashout]` (defensive fallback): snaps `flashOverlay` immediately to `alpha = 0`.
 * - Returns `null` when an explicit argument is non-numeric.
 */
export function parseFlashOutArgs(args: string[]): ParsedFlashOutArgs | null {
  if (args.length === 0) {
    return { durationSec: 0 }
  }
  const raw = args[0]?.trim()
  if (!raw || !NON_NEGATIVE_FLOAT_RE.test(raw)) {
    return null
  }
  const val = Number.parseFloat(raw.replace(',', '.'))
  if (!Number.isFinite(val) || val < 0) {
    return null
  }
  return { durationSec: val }
}

/**
 * Command: `[flashout]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 66 / 8,897 JP scripts, 97 total occurrences
 *   (96 standalone lines + 1 inline dialogue occurrence at `JP/9404190721:L610`).
 * - **Syntax**: 100% 1-argument `[flashout <durationSec>]`, exact case `flashout`.
 * - **Duration distribution**: `0.7` (29), `0.5` (27), `0.1` (10), `1.0` (10), `0.4` (8),
 *   `0` (5), `0.3` (2), `0.2` (2), `1` (2), `0.15` (1), `4.0` (1) — 0 non-numeric values,
 *   no artificial duration ceiling.
 * - **Pairing**: Stops looping `[flashin loop ...]` pulses or fades out persistent non-zero-alpha
 *   `[flashin once ... <endColor>]` tints.
 *
 * ## Semantics
 * 1. If `flashOverlay` is currently visible (`alpha > 0`) during live playback and `durationSec > 0`,
 *    cancels any active `[flashin]` tween and smoothly fades `flashOverlay` from its current color
 *    and alpha down to `alpha = 0` over `durationSec` seconds with zero initial-frame blink.
 * 2. Registers its `WaitHandle` on the `"flash"` wait channel so `[wait flash]` synchronizes cleanly.
 * 3. When `ctx.instant === true` (seek/rollback), `durationSec <= 0`, or `flashOverlay` is already
 *    transparent, cancels any looping flash and snaps immediately to `alpha = 0`.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000011:L490` (`[flashout 0.7]` — Part 1 Fuyuki Prologue, first appearance in FGO)
 * - `JP/0200030211:L850` (`[flashout 0.4]` — Part 1.5 Shimousa)
 * - `JP/0300021711:L83` (`[flashout 0.5]` — Part 2 LB2, fading persistent red `FF0000AA` after `L81`)
 * - `JP/0400042350:L453` (`[flashout 1.0]` — Ordeal Call, stopping looping `fffacd80` flash from `L447`)
 * - `JP/0400069110:L213` (`[flashout 0.5]` — Ordeal Call, stopping looping red alert `FF000080` from `L188`)
 * - `JP/9400770310:L175` (`[flashout 0.5]` — Event, fading persistent solid red `FF0000FF` from `L168`)
 * - `JP/9404190721:L610` (`[flashout 0.1]` — Event, inline dialogue occurrence)
 */
export const flashoutCommand = registerCommand({
  name: 'flashout',
  description: 'Stops any active flashin effect and fades the PixiJS v8 flash overlay to transparent.',
  execute(ctx, args, raw, line) {
    const parsed = parseFlashOutArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'flashout', raw, `Invalid [flashout] duration: ${args[0] ?? ''}`)
      return
    }

    if (!ctx.stage?.stopFlash) {
      return
    }

    const handle = ctx.stage.stopFlash(parsed.durationSec, ctx.instant)
    if (handle) {
      ctx.registerWait('flash', handle)
    }
  },
})
