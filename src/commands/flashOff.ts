import { registerCommand } from '../core/registry.ts'
import { parseFlashOutArgs } from './flashout.ts'

/**
 * Command: `[flashOff [durationSec]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 179 / 8,897 JP scripts (2.0%), 276 total occurrences
 *   (100% standalone, 0 inline; 100% exact case `flashOff`).
 * - **Eras**: All 7 eras — Part 1 (`01*`: 28), Part 1.5 (`02*`: 23),
 *   Part 2 (`03*`: 29), Ordeal Call (`04*`: 11), Part 2 Finale (`05*`: 4),
 *   Interludes (`91*`: 10), Events (`94*`: 74).
 * - **Arities**:
 *   - 0-arg `[flashOff]` (274 hits): immediate flash clear (`durationSec = 0`).
 *   - 1-arg `[flashOff 0.4]` (2 hits: `JP/9405710320:L723,L803`): optional
 *     fade-out duration in seconds.
 *
 * ## Semantics
 * Immediately stops any active looping `[flashin loop ...]` pulse or persistent
 * `[flashin once ... <endColor>]` overlay on the PixiJS v8 `OverlayLayer`
 * (`stage.stopFlash(0, true)` for 0-arg, or `stage.stopFlash(durationSec, ctx.instant)`
 * when an explicit duration is provided), resetting `flashState` to `alpha = 0`,
 * `active = false`, `phase = 'idle'` and settling any pending `'flash'` wait handle.
 * Safe idempotent no-op when no flash is active.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100031430:L258` — `[flashOff]` (Part 1 Okeanos, first appearance)
 * - `JP/0200011010:L795,L811` — `[flashOff]` (Part 1.5 Shinjuku)
 * - `JP/0300000310:L626,L748` — `[flashOff]` (Part 2 Lostbelt Prologue)
 * - `JP/0400030220:L269` — `[flashOff]` (Ordeal Call II)
 * - `JP/0500010320:L669` — `[flashOff]` (Part 2 Finale)
 * - `JP/9110070111:L90` — `[flashOff]` (Interlude)
 * - `JP/9405710320:L723,L803` — `[flashOff 0.4]` (Event, rare 1-arg duration form)
 */
export const flashOffCommand = registerCommand({
  name: 'flashOff',
  description:
    'Immediately turns off any active looping or persistent flash overlay on the PixiJS v8 stage.',
  execute(ctx, args, raw, line) {
    const parsed = parseFlashOutArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'flashOff', raw, `Invalid [flashOff] duration: ${args[0] ?? ''}`)
      return
    }

    if (!ctx.stage?.stopFlash) {
      return
    }

    const immediate = parsed.durationSec <= 0 || ctx.instant
    const handle = ctx.stage.stopFlash(parsed.durationSec, immediate)
    if (handle) {
      ctx.registerWait('flash', handle)
    }
  },
})
