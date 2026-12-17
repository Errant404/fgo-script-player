import { registerCommand } from '../core/registry.ts'

export interface ParsedSeVolumeArgs {
  seId: string
  durationSec: number
  volume: number
}

/**
 * Parses `[seVolume <seId> <durationSec> <volume>]` arguments.
 *
 * Across all 27,794 occurrences in the 8,897-script JP corpus, `[seVolume]` is
 * strictly 3-arg with `<durationSec>` (`0..10s`) first and linear `<volume>`
 * (`0..3.0`) second (e.g. `JP/0100070110:L557` `[seVolume ad2 0 0.05]`,
 * `JP/0300010210:L48` `[seVolume ad555 1.0 0.7]`).
 */
export function parseSeVolumeArgs(args: string[]): ParsedSeVolumeArgs | null {
  const seId = args[0]?.trim()
  if (!seId || args.length < 3) {
    return null
  }
  const parsedDur = Number.parseFloat((args[1] ?? '').replace(',', '.'))
  const parsedVol = Number.parseFloat((args[2] ?? '').replace(',', '.'))
  if (!Number.isFinite(parsedDur) || !Number.isFinite(parsedVol)) {
    return null
  }
  return {
    seId,
    durationSec: Math.max(0, parsedDur),
    volume: Math.max(0, parsedVol),
  }
}

/**
 * Command: `[seVolume <seId> <durationSec> <volume>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 4,793 / 8,897 JP scripts (53.9%), 27,794 total occurrences
 *   (27,426 standalone + 368 inline inside dialogue lines) across all 7 eras
 *   (`01*` x95, `02*` x164, `03*` x900, `04*` x400, `05*` x25, `91*` x395, `94*` x2,814).
 * - **Case & Arity**: 100% exact case `seVolume`, 100% 3-arg
 *   `[seVolume <seId> <durationSec> <volume>]`.
 * - **Parameter ranges**:
 *   - `<durationSec>`: `0` to `10.0s` (`0` x16,203, `1.0` x4,593, `0.5` x1,539, `1.5` x1,037).
 *   - `<volume>`: `0` to `3.0` linear gain (`0` x4,897, `1.0` x3,652, `0.5` x3,412,
 *     `0.4` x3,189, `0.6` x2,686, `0.3` x2,327, `0.2` x1,776, `0.7` x1,682).
 *
 * ## Semantics
 * - Adjusts the linear gain of all currently active Web Audio SE tracks matching
 *   `<seId>` via `GainNode.linearRampToValueAtTime` over `<durationSec>` seconds
 *   (or snaps immediately when `durationSec === 0` or `ctx.instant === true`).
 * - Idempotent no-op if `<seId>` is not currently playing.
 * - Records a non-fatal gap when required arguments are missing or non-numeric.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100070110:L557` (`[seVolume ad2 0 0.05]` — Part 1 Babylonia, first appearance)
 * - `JP/0200010621:L91` (`[seVolume ad17 0 0.01]` — Part 1.5 Shinjuku)
 * - `JP/0300010210:L48,L50` (`[seVolume ad555 1.0 0.7]` -> `[seVolume ad555 1.0 0.3]` — Part 2 LB1)
 * - `JP/0400000110:L18` (`[seVolume ad556 0 0.3]` — Ordeal Call Prologue)
 * - `JP/9400370120:L19` (`[seVolume ad31 0 0.5]` — Event)
 */
export const seVolumeCommand = registerCommand({
  name: 'seVolume',
  description:
    'Adjusts or smoothly ramps the gain of an active sound effect track over durationSec.',
  execute(ctx, args, raw, line) {
    const parsed = parseSeVolumeArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'seVolume',
        raw,
        `Invalid arguments for [seVolume]: ${raw}`,
      )
      return
    }

    ctx.audio.setSeTrackVolume?.(
      parsed.seId,
      parsed.volume,
      parsed.durationSec,
      ctx.instant,
    )
  },
})
