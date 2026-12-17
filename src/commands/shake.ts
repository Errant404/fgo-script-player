import { registerCommand } from '../core/registry.ts'

export interface ParsedShakeArgs {
  cycleSec: number
  xAmp: number
  yAmp: number
  durationSec: number
}

function parseNonNegativeNumber(raw: string | undefined): number | null {
  if (!raw) return null
  const normalized = raw.trim().replace(',', '.')
  const val = Number.parseFloat(normalized)
  if (!Number.isFinite(val) || val < 0) {
    return null
  }
  return val
}

/**
 * Parses `[shake <cycleSec> <xAmp> <yAmp> <durationSec>]` arguments.
 *
 * Normalizes rare comma-decimal typos (e.g. `2,0` in `JP/9415280730:L1177`)
 * and returns `null` when fewer than 4 numeric arguments are provided.
 */
export function parseShakeArgs(args: string[]): ParsedShakeArgs | null {
  if (args.length < 4) {
    return null
  }
  const cycleSec = parseNonNegativeNumber(args[0])
  const xAmp = parseNonNegativeNumber(args[1])
  const yAmp = parseNonNegativeNumber(args[2])
  const durationSec = parseNonNegativeNumber(args[3])
  if (
    cycleSec === null ||
    xAmp === null ||
    yAmp === null ||
    durationSec === null
  ) {
    return null
  }
  return { cycleSec, xAmp, yAmp, durationSec }
}

/**
 * Command: `[shake]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 2,629 / 8,897 JP scripts (29.5%), 6,617 total occurrences
 *   (100% exact case `shake`, 100% 4-argument form; standalone + inline inside dialogue lines).
 * - **Distinct related command** (implemented separately): `[shakeStop]` (872 hits).
 * - **Syntax**: `[shake <cycleSec> <xAmp> <yAmp> <durationSec>]`
 *   - `cycleSec`: oscillation interval in seconds (`0.05` x3,396, `0.03` x1,507, `0.02` x746,
 *     `0.04` x368, `0.01` x344, `0.1` x102, `0` x3).
 *   - `xAmp`: horizontal displacement amplitude in logical pixels (`0`..`12`+; floats such as `1.2`, `0.5`).
 *   - `yAmp`: vertical displacement amplitude in logical pixels (`0`..`15`+; floats such as `1.0`, `3.0`).
 *   - `durationSec`: total shake duration in seconds; `0` (1,007 hits, e.g. `JP/0100001111:L545`)
 *     starts a continuous indefinite shake until `[shakeStop]` or another `[shake]`;
 *     positive durations (5,610 hits, `0.2`..`4.0`s+) automatically stop and restore `(0, 0)`.
 *   - Typo edge case: `JP/9415280730:L1177` (`[shake 0.03 3 2 2,0]`) uses a comma decimal separator.
 * - **Inline dialogue hits**: e.g. `JP/0100061010:L220`, `JP/0200011311:L507`.
 *
 * ## Semantics
 * 1. Oscillates the PixiJS stage `backgroundLayer` and `characterLayer` positions by `(±xAmp, ±yAmp)`
 *    every `cycleSec` seconds without shaking DOM dialogue or UI overlays.
 * 2. Registers a `'shake'` wait handle so `[wait shake]` synchronizes with finite shakes;
 *    continuous shakes (`durationSec = 0`) resolve their wait handle immediately and keep shaking
 *    until stopped.
 * 3. Restores `(0, 0)` cleanly upon completion, cancellation, `clearSceneAndOverlays()`, or
 *    `instant` fast-forward seek.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000011:L569` (`[shake 0.05 0 10 0.5]` — Part 1 Fuyuki, first appearance in FGO)
 * - `JP/0100010840:L41` (`[shake 0.05 0 10 0.5]` — Part 1 Orleans, 10px vertical shake + `[wt 0.5]`)
 * - `JP/0200010920:L60` (`[shake 0.05 0 5 1.0]` — Part 1.5 Shinjuku, 5px vertical shake + `[wt 1.5]`)
 * - `JP/0300012340:L51` (`[shake 0.05 5 4 1.0]` — Part 2 LB1, 5x4px 2D shake + `[wt 1.0]`)
 * - `JP/0400074410:L264` (`[shake 0.05 0 5 1.5]` — Ordeal Call, 5px vertical shake + `[wt 0.5]`)
 * - `JP/9401191730:L44` (`[shake 0.05 0 5 2.0]` — Event, 5px vertical 2.0s shake + `[wt 2.0]`)
 * - `JP/0100001111:L545` (`[shake 0.05 0 2 0]` — continuous indefinite shake with `durationSec = 0`)
 */
export const shakeCommand = registerCommand({
  name: 'shake',
  description: 'Oscillates stage background and character layers by (xAmp, yAmp) over durationSec.',
  execute(ctx, args, raw, line) {
    const parsed = parseShakeArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'shake',
        raw,
        'Expected 4 numeric arguments: <cycleSec> <xAmp> <yAmp> <durationSec>',
      )
      return
    }

    if (!ctx.stage?.startShake) {
      return
    }

    const handle = ctx.stage.startShake({
      cycleSec: parsed.cycleSec,
      xAmp: parsed.xAmp,
      yAmp: parsed.yAmp,
      durationSec: parsed.durationSec,
      instant: ctx.instant,
    })
    ctx.registerWait('shake', handle)
  },
})
