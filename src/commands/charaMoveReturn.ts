import { registerCommand } from '../core/registry.ts'
import { parseCharaMoveArgs } from './charaMove.ts'

/**
 * Command: `[charaMoveReturn <slot> <x,y|posIndex> <durationSec>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 2,307 / 8,897 JP scripts (25.9%), 7,981 total occurrences
 *   (6,619 standalone + 1,362 inline inside dialogue lines, e.g. `JP/0100070230:L311`,
 *   `JP/0100070410:L532`; 100% exact case `charaMoveReturn`, 100% 3-argument form).
 * - **Position forms (absolute stage coordinates, empirically verified across JP corpus)**:
 *   - Explicit `x,y` Unity coordinates (7,974 hits): characters at `pos 0` (`x = -256`) pass
 *     `-256,-5` / `-256,20` (e.g. `JP/0100070131:L85`, `JP/0100070511:L129`), and characters at
 *     `pos 2` (`x = +256`) pass `256,-5` / `256,20` (e.g. `JP/0100070250:L234`), confirming
 *     target coordinates are absolute stage coordinates rather than relative deltas.
 *   - Slot position index (7 hits, e.g. `JP/0100000621:L53` `[charaMoveReturn H 2 0]`):
 *     resolved via canonical `POSITION_LIST`.
 * - **Duration**: `0`..`2.0s` (no artificial upper cap).
 *
 * ## Semantics
 * Animates a round-trip lunge/nod/hop on the PixiJS v8 `CharacterLayer`:
 * - Translates from the slot's current rest `(x, y)` to the peak target `(toX, toY)` over the
 *   first half (`0..0.5`), then returns smoothly to the exact rest `(x, y)` over the second half
 *   (`0.5..1.0`) of `durationSec`.
 * - Preserves the slot's rest `(x, y)` in runtime state (net displacement is `(0, 0)`).
 * - Interrupting an in-flight round-trip lunge restores its rest anchor first so consecutive
 *   inline calls (e.g. `JP/0100070410:L532`) never drift.
 * - Registers `('charaMove', handle, slot)` for `[wait charaMove <slot>]` and snaps cleanly
 *   at the rest position during `ctx.instant` seek/rollback.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000621:L53` — `[charaMoveReturn H 2 0]` (Part 1 Fuyuki, first appearance in FGO)
 * - `JP/0100070230:L311` — inline `[charaMoveReturn C 0,62 0.5]` (Part 1 Babylonia, Fou hop)
 * - `JP/0200020120:L42` — `[charaMoveReturn E 0,15 0.2]` (Part 1.5 Agartha)
 * - `JP/0300000410:L46` — `[charaMoveReturn B 0,10 0.25]` (Part 2 LB0)
 * - `JP/0400020510:L78` — `[charaMoveReturn C 0,-15 0.5]` (Ordeal Call I)
 * - `JP/9401000211:L35,L42` — `[charaMoveReturn A 256,0 1.0]` & `-256,0 1.0` (Event)
 */
export const charaMoveReturnCommand = registerCommand({
  name: 'charaMoveReturn',
  description:
    'Animates a character slot from its rest position to a target (x, y) and back to rest.',
  execute(ctx, args, raw, line) {
    const slot = args[0]
    if (!slot) {
      ctx.recordGap(line, 'charaMoveReturn', raw, 'Missing character slot argument')
      return
    }

    const slotState = ctx.getState().characters[slot]
    if (!slotState) {
      ctx.recordGap(
        line,
        'charaMoveReturn',
        raw,
        `Unknown character slot "${slot}" (not registered via [charaSet])`,
      )
      return
    }

    const parsed = parseCharaMoveArgs(args, slotState)
    const returnEasing = args[4]?.trim() || undefined

    if (ctx.stage?.moveCharacter) {
      const handle = ctx.stage.moveCharacter({
        slot,
        toX: parsed.x,
        toY: parsed.y,
        durationSec: parsed.durationSec,
        easing: parsed.easing,
        returnEasing,
        returnToStart: true,
        instant: ctx.instant,
      })
      ctx.registerWait('charaMove', handle, slot)
    }
  },
})
