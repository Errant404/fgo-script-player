import { registerCommand } from '../core/registry.ts'
import { inspectWipeGap } from './utils/gapInspectors.ts'

/**
 * Command: `[wipeout <pattern> <durationSec> [softness]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 4,006 / 8,897 JP scripts (45.0%), 11,098 total occurrences
 *   (11,097 standalone + 1 inline dialogue occurrence at `JP/0100070730:L254`).
 * - **Case**: Strictly lowercase `wipeout` across all 11,098 hits.
 * - **Arity**:
 *   - 3-arg `[wipeout <pattern> <durationSec> <softness>]`: 11,090 hits
 *     (softness values `0.1`..`4`, predominantly `1.0`/`1`, `0.5`, `2`).
 *   - 2-arg `[wipeout <pattern> <durationSec>]`: 8 hits (softness defaults to `1`).
 * - **Duration**: `0.0` to `45.0` seconds (0 non-numeric values; no artificial cap).
 * - **Patterns (55 distinct names observed, matched case-insensitively)**:
 *   - Horizontal: `rectangleStripLeftToRight` (2,185), `rectangleStripRightToLeft` (1,925),
 *     `leftToRight` (1,534), `rightToLeft` (849), `windLeft` (4), `LeftToright` (2),
 *     `rectangleLeftToRight` (1).
 *   - Vertical: `rectangleStripUpToDown` (686), `rectangleStripDownToUp` (683),
 *     `upToDown` (115), `downToUp` (104).
 *   - Diagonal: `leftDownToRightUp` (20), `leftUpToRightDown` (18),
 *     `rightUpToLeftDown` (15), `rightDownToLeftUp` (7).
 *   - Circular / geometric: `circleIn` (708), `circleOut` (48), `diaOut` (28),
 *     `loveHeartIn` (11), `loveHeartOut` (4), `heartOutBig` (3), `heartOut` (2),
 *     `square` (2), `squareDia` (1).
 *   - Eye / split / blinds: `openEye` (826), `sideBlind` (54), `cutSide` (40),
 *     `cutVer` (25), `verBlind` (16), `cutAcross` (3), `lineAcross` (2), `lineAcrossBig` (1).
 *   - Rotational / spiral: `rollRight` (780), `guruguru` (74), `rollFlashRight` (43),
 *     `rollLeft` (37), `uzumaki` (35), `uzumakiBig` (13), `windmill` (3),
 *     `unGuruguru` (3), `noiseUzumaki` (2).
 *   - Dissolve / organic: `noise` (51), `magic` (36), `gunya` (31), `moya` (26),
 *     `mozaFade` (18), `fire` (5), `blackFire` (5), `moza` (4), `clash` (3),
 *     `polka04` (2), `sazanami` (2), `damage` (1), `mezo` (1), `paper` (1).
 *
 * ## Semantics
 * - Starts an asynchronous GPU wipe-to-black transition on the PixiJS v8 `effectLayer`
 *   covering the logical stage (`1024x576` or `1344x576`) over exact `durationSec`.
 * - Registers the returned `WaitHandle` on the `'wipe'` wait channel so subsequent
 *   `[wait wipe]` blocks until completion (and settles cleanly on skip or abort).
 * - When `ctx.instant` is true (seek/fast-forward) or `durationSec <= 0`, snaps
 *   immediately to the fully covered black wipe state without blocking.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000011:L41` (Part 1 Fuyuki — `[wipeout circleIn 2 2]` + `[wait wipe]`)
 * - `JP/0100070730:L254` (Part 1 Babylonia — inline `[wipeout sideBlind 0.02 1][wait wipe]`)
 * - `JP/0200011410:L1418` (Part 1.5 Shinjuku — `[wipeout cutSide 0.7 1.0]`)
 * - `JP/0300010010:L134` & `L142` (Part 2 Lostbelt 1 — `[wipeout noise 0.1 1]` & `1.0`)
 * - `JP/0400021720:L417` (Ordeal Call — `[wipeout square 1.0 1.0]`)
 * - `JP/9405140210:L189` (Event — `[wipeout loveHeartOut 2.0 1.0]`)
 */
export const wipeoutCommand = registerCommand({
  name: 'wipeout',
  description: 'Runs a GPU wipe-to-black transition on the stage effectLayer.',
  inspectGap: (args) => inspectWipeGap(args[0]?.trim()),
  execute(ctx, args, raw, line) {
    const pattern = args[0]
    if (!pattern) {
      ctx.recordGap(line, 'wipeout', raw, 'Missing wipeout pattern argument')
      return
    }

    const parsedDuration =
      args[1] !== undefined ? Number.parseFloat(args[1]) : 0
    const durationSec =
      Number.isFinite(parsedDuration) && parsedDuration > 0 ? parsedDuration : 0

    // Default softness = 1 matches JP corpus 2-arg `[wipeout <pattern> <duration>]` calls.
    const DEFAULT_WIPE_SOFTNESS = 1
    const parsedSoftness =
      args[2] !== undefined ? Number.parseFloat(args[2]) : DEFAULT_WIPE_SOFTNESS
    const softness =
      Number.isFinite(parsedSoftness) && parsedSoftness > 0
        ? parsedSoftness
        : DEFAULT_WIPE_SOFTNESS

    const handle = ctx.stage?.startWipe?.({
      pattern,
      direction: 'out',
      durationSec,
      softness,
      instant: ctx.instant,
    })

    if (handle) {
      ctx.registerWait('wipe', handle)
    }
  },
})
