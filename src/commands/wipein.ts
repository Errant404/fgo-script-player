import { registerCommand } from '../core/registry.ts'
import { inspectWipeGap } from './utils/gapInspectors.ts'

export interface ParsedWipeInArgs {
  pattern: string
  durationSec: number
  softness: number
}

/**
 * Parses arguments for `[wipein <pattern> <durationSec> [softness]]`.
 *
 * - `pattern`: wipe mask shape name (matched case-insensitively by `WipeOverlay`)
 * - `durationSec`: transition duration in seconds (`0` snaps immediately to clear; no artificial cap)
 * - `softness`: optional edge feather width (defaults to `1` when omitted, matching 13 2-arg JP hits)
 */
export function parseWipeInArgs(args: string[]): ParsedWipeInArgs | null {
  const pattern = args[0]?.trim()
  if (!pattern) {
    return null
  }
  const parsedDuration =
    args[1] !== undefined ? Number.parseFloat(args[1]) : 0
  const durationSec =
    Number.isFinite(parsedDuration) && parsedDuration > 0 ? parsedDuration : 0

  const parsedSoftness =
    args[2] !== undefined ? Number.parseFloat(args[2]) : 1
  const softness =
    Number.isFinite(parsedSoftness) && parsedSoftness > 0 ? parsedSoftness : 1

  return { pattern, durationSec, softness }
}

/**
 * Command: `[wipein <pattern> <durationSec> [softness]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 4,001 / 8,897 JP scripts (45.0%), 11,062 total occurrences
 *   (11,060 standalone + 2 inline dialogue occurrences: `JP/0100070730:L254` and `JP/9190010210:L44`).
 * - **Case**: Strictly lowercase `wipein` across all 11,062 hits.
 * - **Arity**:
 *   - 3-arg `[wipein <pattern> <durationSec> <softness>]`: 11,048 hits
 *     (softness values `0.1`..`4.0`, predominantly `1`/`1.0`, `0.5`, `2`).
 *   - 2-arg `[wipein <pattern> <durationSec>]`: 13 hits (softness defaults to `1`,
 *     e.g. `JP/0200040510:L217`, `JP/0300100740:L624`).
 *   - 4-arg trailing numeric: 1 hit (`JP/9409270510:L1280`, extra trailing `1.0` ignored).
 * - **Duration**: `0.0` to `7.0` seconds (0 non-numeric values; no artificial cap).
 * - **Patterns (53 distinct names observed, matched case-insensitively)**:
 *   - Horizontal: `rectangleStripRightToLeft` (2,175), `rectangleStripLeftToRight` (1,936),
 *     `rightToLeft` (1,588), `leftToRight` (778), `windRight` (4), `rectangleRightToLeft` (1).
 *   - Vertical: `rectangleStripDownToUp` (698), `rectangleStripUpToDown` (675),
 *     `upToDown` (108), `downToUp` (103).
 *   - Diagonal: `rightUpToLeftDown` (19), `leftDownToRightUp` (16),
 *     `rightDownToLeftUp` (12), `leftUpToRightDown` (10).
 *   - Circular / geometric: `circleIn` (730), `diaOut` (28), `circleOut` (25),
 *     `loveHeartIn` (11), `heartOutBig` (4), `loveHeartOut` (4), `heartOut` (2),
 *     `square` (2), `squareDia` (1).
 *   - Eye / split / blinds: `openEye` (826), `sideBlind` (55), `cutSide` (38),
 *     `cutVer` (26), `verBlind` (16), `cutAcross` (3), `lineAcross` (3), `lineAcrossBig` (1).
 *   - Rotational / spiral: `rollLeft` (795), `guruguru` (67), `rollFlashRight` (44),
 *     `uzumaki` (34), `rollRight` (19), `uzumakiBig` (11), `unGuruguru` (7),
 *     `windmill` (3), `noiseUzumaki` (2).
 *   - Dissolve / organic: `noise` (49), `magic` (33), `gunya` (28), `moya` (27),
 *     `mozaFade` (18), `clash` (7), `fire` (5), `blackFire` (5), `moza` (4),
 *     `polka02` (2), `sazanami` (2), `mezo` (1), `paper` (1).
 *
 * ## Semantics
 * - Starts an asynchronous GPU wipe-from-black reveal on the PixiJS v8 `effectLayer`
 *   (`stage.startWipe({ direction: 'in', ... })`), animating `WipeOverlay` range from `1 -> 0`
 *   over exact `durationSec`, then clearing and hiding the overlay cleanly on completion.
 * - Registers the returned `WaitHandle` on the `'wipe'` wait channel so subsequent
 *   `[wait wipe]` blocks until completion (and settles cleanly on skip or abort).
 * - When `ctx.instant` is true (seek/fast-forward) or `durationSec <= 0`, snaps
 *   immediately to the cleared (`active: false`, `range: 0`) state without blocking.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000011:L47` (Part 1 Fuyuki — `[wipein circleIn 1.5 2]` + `[wait wipe]`)
 * - `JP/0200010210:L866` (Part 1.5 Shinjuku — `[wipein leftToRight 0.3 1]`)
 * - `JP/0300000110:L69` (Part 2 Lostbelt Prologue — `[wipein openEye 1.5 1]`)
 * - `JP/0400020820:L83` (Ordeal Call I — `[wipein rectangleStripLeftToRight 0.4 1.0]`)
 * - `JP/9401940110:L322` (Event — `[wipein openEye 1.0 2]`)
 * - `JP/9190010210:L44` (Interlude — inline `[wipein openEye 1.0 1.0][wait wipe]`)
 */
export const wipeinCommand = registerCommand({
  name: 'wipein',
  description: 'Runs a GPU wipe-from-black reveal transition on the stage effectLayer.',
  inspectGap: (args) => inspectWipeGap(parseWipeInArgs(args)?.pattern),
  execute(ctx, args, raw, line) {
    const parsed = parseWipeInArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'wipein', raw, 'Missing wipein pattern argument')
      return
    }

    const handle = ctx.stage?.startWipe?.({
      pattern: parsed.pattern,
      direction: 'in',
      durationSec: parsed.durationSec,
      softness: parsed.softness,
      instant: ctx.instant,
    })

    if (handle) {
      ctx.registerWait('wipe', handle)
    }
  },
})
