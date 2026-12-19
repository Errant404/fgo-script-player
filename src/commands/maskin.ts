import { parseFadeColor } from '../core/color.ts'
import { registerCommand } from '../core/registry.ts'

export interface ParsedMaskinArgs {
  color: number
  fromAlpha: number
  durationSec: number
  valid: boolean
}

export function parseMaskinArgs(args: string[]): ParsedMaskinArgs {
  const parsedColor = parseFadeColor(args[0])
  if (!parsedColor.valid) {
    return { color: 0x000000, fromAlpha: 1, durationSec: 0, valid: false }
  }

  const rawDur = args[1] !== undefined ? Number.parseFloat(args[1]) : 0
  const durationSec = Number.isFinite(rawDur) ? Math.max(0, rawDur) : 0

  return {
    color: parsedColor.rgb,
    fromAlpha: parsedColor.alpha,
    durationSec,
    valid: true,
  }
}

/**
 * Command: `[maskin]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 547 / 8,897 JP scripts, 641 occurrences (100% standalone, 0 inline).
 * - **Syntax**: 100% 2-arg `[maskin <color> <durationSec>]` (641 / 641 hits).
 * - **Colors**: `black` (522 hits, `0x000000`), `white` (119 hits, `0xffffff`);
 *   6-digit/8-digit hex also accepted via shared `parseFadeColor`.
 * - **Duration**: `0`..`3.0s` (no artificial duration cap; `0` snaps immediately).
 * - **Semantics**:
 *   Fades the full-stage PixiJS v8 mask overlay from opaque (`fromAlpha`, default `1`)
 *   down to transparent (`0`) over `durationSec` seconds on an independent mask layer
 *   (so `[maskin]`/`[maskout]` never clobbers `[fadein]`/`[fadeout]`).
 *   Registers the returned `WaitHandle` on the `'mask'` wait channel so `[wait mask]`
 *   blocks until completion during live playback and snaps cleanly to `alpha = 0`
 *   when `ctx.instant` is true during `?step=N` seek/rollback.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000011:L213` (`[maskin black 1]` + `[wait mask]` — Part 1 Fuyuki, first appearance)
 * - `JP/0200040240:L80` (`[maskin white 1.0]` + `[wait mask]` — Part 1.5 Salem, white reveal)
 * - `JP/0300011720:L92` (`[maskin black 1.0]` + `[wait mask]` — Part 2 Lostbelt 1)
 * - `JP/0400021730:L415` (`[maskin black 1.0]` + `[wait mask]` — Ordeal Call II)
 * - `JP/9400311510:L199` (`[maskin black 2.0]` + `[wait mask]` — Event, 2.0s reveal)
 */
export const maskinCommand = registerCommand({
  name: 'maskin',
  description: 'Reveals the stage by fading the full-stage mask overlay to transparent.',
  execute(ctx, args, raw, line) {
    const parsed = parseMaskinArgs(args)
    if (!parsed.valid) {
      ctx.recordGap(line, 'maskin', raw, `Invalid maskin color "${args[0] ?? ''}"`)
      return
    }

    if (ctx.stage?.startMask) {
      const handle = ctx.stage.startMask({
        color: parsed.color,
        fromAlpha: parsed.fromAlpha,
        toAlpha: 0,
        durationSec: parsed.durationSec,
        instant: ctx.instant,
      })
      ctx.registerWait('mask', handle)
    }
  },
})
