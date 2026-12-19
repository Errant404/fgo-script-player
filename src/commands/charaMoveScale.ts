import { registerCommand } from '../core/registry.ts'
import { parseNonNegativeFloat } from './utils/parseArgs.ts'

export interface ParsedCharaMoveScaleArgs {
  slot: string
  targetScale: number
  durationSec: number
  easing?: string
}

/**
 * Parses `[charaMoveScale <slot> <targetScale> <durationSec>]` arguments.
 *
 * Returns `null` when required arguments are missing or `<targetScale>` /
 * `<durationSec>` is not a finite non-negative number. No artificial upper
 * clamp is applied (JP corpus uses scales `0..10.0` and durations `0..100.0`).
 */
export function parseCharaMoveScaleArgs(
  args: string[],
): ParsedCharaMoveScaleArgs | null {
  if (args.length < 3) {
    return null
  }
  const slot = args[0]?.trim()
  const targetScale = parseNonNegativeFloat(args[1])
  const durationSec = parseNonNegativeFloat(args[2])
  if (!slot || targetScale === null || durationSec === null) {
    return null
  }
  const easing = args[3]?.trim() || undefined
  return easing
    ? { slot, targetScale, durationSec, easing }
    : { slot, targetScale, durationSec }
}

/**
 * Command: `[charaMoveScale <slot> <targetScale> <durationSec>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 2,026 / 8,897 JP scripts (22.8%), 5,411 total occurrences
 *   (5,339 standalone + 72 inline inside dialogue lines; 100% exact case
 *   `charaMoveScale`; 100% 3-arg form).
 * - **Eras**: 6 eras — Part 1.5 (`02*`: 19), Part 2 (`03*`: 330),
 *   Ordeal Call (`04*`: 229), Part 2 Finale (`05*`: 22), Interludes (`91*`: 163),
 *   Events (`94*`: 1,263).
 * - **Parameter ranges** (0 invalid values across all 5,411 hits):
 *   - `<slot>`: Exact registered character or image slot key (e.g. `A`–`Z`, `ast`, `mlt`).
 *   - `<targetScale>`: Non-negative finite float from `0` to `10.0` (no upper clamp).
 *   - `<durationSec>`: Non-negative finite float from `0` to `100.0` seconds (no upper clamp).
 * - **Wait synchronization**: Paired with `[wt <sec>]`, `[wait charaMoveScale]` (5 hits),
 *   and `[wait charaMove <slot>]` (2 hits), and frequently combined concurrently with
 *   `[charaMove <slot> <x,y> <durationSec>]` for simultaneous zoom + pan.
 *
 * ## Semantics
 * - Updates `state.characters[slot].scale = targetScale` when the slot is registered,
 *   preserving all other slot metadata (`x`, `y`, `depth`, `face`, `shadow`, `filter`,
 *   `visible`, `alpha`, `isImage`).
 * - Delegates to `stage.moveCharacterScale({ slot, toScale, durationSec, instant })` on
 *   `CharacterLayer`, which linearly tweens `entry.scale` from its current scale to
 *   `targetScale` over `durationSec` while composing multiplicatively with `svtScript.scale`
 *   and HD `baseScale` normalization (`layoutCharacterSprite`), without cancelling
 *   concurrent `[charaMove]` or `[charaShake]` tweens.
 * - Registers the returned `WaitHandle` on `'charaMoveScale'` and `'charaMove'` wait
 *   channels with target `slot` when animating live (`!instant && durationSec > 0`).
 * - During `?step=N` seek/rollback (`ctx.instant === true`) or when `durationSec <= 0`,
 *   snaps scale immediately to `targetScale`.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0200020110:L428` (`[charaMoveScale D 1.0 0.4]` — Part 1.5 Agartha, first occurrence)
 * - `JP/0200021170:L212` (inline stepped zoom `1.15 -> 1.20 -> 1.25` — Part 1.5 Agartha)
 * - `JP/0300000210:L367-L370` (`[charaMoveScale C/D/G/H 1.1 0.2]` — Part 2 Lostbelt Prologue)
 * - `JP/0400000110:L1129-L1133` (`[charaMoveScale Q/U/C 1.4 1.2]` — Ordeal Call Prologue)
 * - `JP/0500010010:L293` (`[charaMoveScale P 1.2 2.6]` — Part 2 Finale)
 * - `JP/9110060220:L100` (`[charaMoveScale B 1.2 0.2]` — Interlude)
 * - `JP/9401190321:L283` (`[charaMoveScale B 0.8 4.0]` — Event SE.RA.PH)
 */
export const charaMoveScaleCommand = registerCommand({
  name: 'charaMoveScale',
  description:
    'Smoothly animates a registered character or image slot scale to targetScale over durationSec.',
  execute(ctx, args, raw, line) {
    const parsed = parseCharaMoveScaleArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'charaMoveScale',
        raw,
        'Expected 3 arguments: <slot> <non-negative targetScale> <non-negative durationSec>',
      )
      return
    }

    const existing = ctx.getState().characters[parsed.slot]
    if (existing) {
      ctx.setCharacterSlot(parsed.slot, {
        ...existing,
        scale: parsed.targetScale,
      })
    }

    const instant = ctx.instant || parsed.durationSec <= 0
    if (ctx.stage?.moveCharacterScale) {
      const handle = ctx.stage.moveCharacterScale({
        slot: parsed.slot,
        toScale: parsed.targetScale,
        durationSec: parsed.durationSec,
        easing: parsed.easing,
        instant,
      })
      if (!instant) {
        ctx.registerWait('charaMoveScale', handle, parsed.slot)
        ctx.registerWait('charaMove', handle, parsed.slot)
      }
    }
  },
})
