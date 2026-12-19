import { registerCommand } from '../core/registry.ts'
import { parseSeVolumeArgs } from './seVolume.ts'

export interface ParsedCueSeVolumeArgs {
  cueName: string
  durationSec: number
  volume: number
}

/**
 * Parses `[cueSeVolume <cueName> <durationSec> <volume>]` arguments.
 *
 * Across all 4,019 occurrences in the 8,897-script JP corpus, `[cueSeVolume]`
 * is strictly 3-arg with `<durationSec>` (`0..30.0s`) first and linear
 * `<volume>` (`0..2.0`) second (e.g. `JP/0300010610:L1066`
 * `[cueSeVolume bac512 0 0.4]`, `JP/9408690410:L228`
 * `[cueSeVolume 22_ad1219 1.0 1.9]`).
 */
export function parseCueSeVolumeArgs(
  args: string[],
): ParsedCueSeVolumeArgs | null {
  const parsed = parseSeVolumeArgs(args)
  if (!parsed) {
    return null
  }
  return {
    cueName: parsed.seId,
    durationSec: parsed.durationSec,
    volume: parsed.volume,
  }
}

/**
 * Command: `[cueSeVolume <cueName> <durationSec> <volume>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 1,071 / 8,897 JP scripts (12.0%), 4,019 total occurrences
 *   (3,998 standalone + 21 inline inside dialogue lines) across 5 eras
 *   (`03*` x126, `04*` x151, `05*` x23, `91*` x32, `94*` x739).
 * - **Case & Arity**: 100% exact case `cueSeVolume`, 100% 3-arg
 *   `[cueSeVolume <cueName> <durationSec> <volume>]`.
 * - **Parameter ranges**:
 *   - `<durationSec>`: `0` to `30.0s` (`0` x1,721 immediate, `> 0` x2,298 ramp).
 *   - `<volume>`: `0` to `2.0` linear gain (`0` x789 mute, `> 1.0` x13 boost).
 *
 * ## Semantics
 * - Adjusts the linear gain of all currently active Web Audio SE tracks matching
 *   `<cueName>` via `GainNode.linearRampToValueAtTime` over `<durationSec>`
 *   seconds (or snaps immediately when `durationSec === 0` or `ctx.instant === true`).
 * - Because `[cueSe <cueSheet> <cueName>]` and `[se <seId>]` share the same
 *   SE track table keyed by `<cueName>`/`<seId>`, this handles both CRI Atom
 *   cue-sheet tracks (3,945 hits) and standard SE tracks adjusted via
 *   `[cueSeVolume]` (74 hits, e.g. `JP/0300021041:L612` `[se ad671]` ->
 *   `[cueSeVolume ad671 0 0.7]`).
 * - Idempotent no-op if `<cueName>` is not currently playing.
 * - Records a non-fatal gap when required arguments are missing or non-numeric.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300010610:L1066` (`[cueSeVolume bac512 0 0.4]` — Part 2 LB1, first appearance)
 * - `JP/0300021041:L612` (`[se ad671]` + `[cueSeVolume ad671 0 0.7]` — Part 2 LB2)
 * - `JP/0400075711:L879` (inline `[cueSeVolume ...]` — Ordeal Call)
 * - `JP/9408690410:L131,L228` (`[cueSeVolume 22_ad1219 0 1.9]` / `1.0 1.9` — Event boost > 1.0)
 * - `JP/9413850910:L985` (inline `[cueSeVolume 22_ad1180 2.0 0.3]` — Event)
 */
export const cueSeVolumeCommand = registerCommand({
  name: 'cueSeVolume',
  description:
    'Adjusts or smoothly ramps the gain of an active cue-sheet SE track over durationSec.',
  execute(ctx, args, raw, line) {
    const parsed = parseCueSeVolumeArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'cueSeVolume',
        raw,
        `Invalid arguments for [cueSeVolume]: ${raw}`,
      )
      return
    }

    ctx.audio.setSeTrackVolume?.(
      parsed.cueName,
      parsed.volume,
      parsed.durationSec,
      ctx.instant,
    )
  },
})
