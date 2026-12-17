import { registerCommand } from '../core/registry.ts'

export interface ParsedMessageShakeArgs {
  cycleSec: number
  xAmp: number
  yAmp: number
  durationSec: number
}

// Modal [messageShake] cycle interval in the JP script corpus (0.05s = 20Hz) when cycleSec is 0.
const DEFAULT_SHAKE_CYCLE_SEC = 0.05

/**
 * Computes the deterministic 4-corner dialogue shake displacement `(x, y)`
 * in logical pixels at `elapsedSec` for `[messageShake <cycleSec> <xAmp> <yAmp> <durationSec>]`.
 */
export function computeMessageShakeOffset(
  elapsedSec: number,
  cycleSec: number,
  xAmp: number,
  yAmp: number,
): { x: number; y: number } {
  const safeCycle = cycleSec > 0 ? cycleSec : DEFAULT_SHAKE_CYCLE_SEC
  const stepIdx = Math.floor(Math.max(0, elapsedSec) / safeCycle)
  const signX = stepIdx % 2 === 0 ? 1 : -1
  const signY =
    xAmp > 0 && yAmp > 0
      ? Math.floor(stepIdx / 2) % 2 === 0
        ? 1
        : -1
      : signX
  return {
    x: xAmp > 0 ? xAmp * signX : 0,
    y: yAmp > 0 ? yAmp * signY : 0,
  }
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
 * Parses `[messageShake <cycleSec> <xAmp> <yAmp> <durationSec>]` arguments.
 *
 * Returns `null` when fewer than 4 non-negative numeric arguments are provided.
 */
export function parseMessageShakeArgs(
  args: string[],
): ParsedMessageShakeArgs | null {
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
 * Command: `[messageShake]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 2,021 / 8,897 JP scripts (22.7%), 3,582 total occurrences
 *   across all 7 eras (`01*`: 31, `02*`: 44, `03*`: 232, `04*`: 114, `05*`: 7,
 *   `91*`: 209, `94*`: 1,384).
 * - **Placement**: 3,088 inline inside dialogue lines (86.2%) + 494 standalone
 *   (13.8%); 100% exact case `messageShake`; 100% 4-argument numeric form.
 * - **Syntax**: `[messageShake <cycleSec> <xAmp> <yAmp> <durationSec>]`
 *   - `cycleSec`: oscillation interval in seconds (`0.005`..`0.1`, modal `0.05`).
 *   - `xAmp`: horizontal displacement amplitude in logical pixels (`0`..`15`).
 *   - `yAmp`: vertical displacement amplitude in logical pixels (`0`..`11`).
 *   - `durationSec`: total shake duration in seconds (`0`..`3.5`); `0` (14 hits,
 *     e.g. `JP/0100080710:L661`, `JP/0300012210:L1053`, `JP/9402751610:L356`)
 *     shakes indefinitely until `[messageOff]`, `[messageShakeStop]`, or the
 *     next dialogue step; positive durations stop and snap back to rest `(0, 0)`.
 *
 * ## Semantics
 * 1. Shakes the dialogue box (`DialogueBox`) by `(±xAmp, ±yAmp)` every
 *    `cycleSec` logical pixels scaled by `--ui-scale`, without disturbing the
 *    PixiJS stage background or character layers.
 * 2. Works both when placed standalone before a dialogue block (`[k]` commit
 *    preserves the armed shake for that step) and when embedded inline inside
 *    dialogue text (extracted and executed prior to `[k]` commit).
 * 3. Cleared cleanly on the next step, `[messageOff]`, `resetInternalState()`,
 *    or `instant` fast-forward seek / `prevStep()` rollback.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100060620:L167` (`[messageShake 0.05 5 5 0.4]` — Part 1 Camelot, first inline occurrence)
 * - `JP/0100070131:L29` (`[messageShake 0.05 4 4 0.7]` — Part 1 Babylonia, first standalone occurrence)
 * - `JP/0200010110` / `JP/0200010511` — Part 1.5 Shinjuku dialogue shake
 * - `JP/0300012210:L1053` (`[messageShake 0.05 5 5 0]` — Part 2 LB1, indefinite `durationSec = 0`)
 * - `JP/0400010110` — Ordeal Call dialogue shake
 * - `JP/9402751610:L356` (`[messageShake 0.01 3 3 0]` — Event standalone indefinite shake)
 */
export const messageShakeCommand = registerCommand({
  name: 'messageShake',
  description:
    'Oscillates the dialogue box by (xAmp, yAmp) every cycleSec for durationSec (0 = indefinite).',
  execute(ctx, args, raw, line) {
    const parsed = parseMessageShakeArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'messageShake',
        raw,
        'Expected 4 numeric arguments: <cycleSec> <xAmp> <yAmp> <durationSec>',
      )
      return
    }

    ctx.startMessageShake?.({
      cycleSec: parsed.cycleSec,
      xAmp: parsed.xAmp,
      yAmp: parsed.yAmp,
      durationSec: parsed.durationSec,
    })
  },
})
