import { registerCommand } from '../core/registry.ts'

export interface ParsedCharaShakeStopArgs {
  slot: string
}

/**
 * Parses arguments for `[charaShakeStop <slot>]`:
 * - 1-arg `[charaShakeStop <slot>]`: stops any active shake on `<slot>`.
 * - 0-arg: returns `null` (0 hits in the JP corpus).
 */
export function parseCharaShakeStopArgs(
  args: string[],
): ParsedCharaShakeStopArgs | null {
  const slot = args[0]?.trim()
  if (!slot) {
    return null
  }
  return { slot }
}

/**
 * Command: `[charaShakeStop <slot>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 478 / 8,897 JP scripts (5.4%), 895 total occurrences
 *   (881 standalone + 14 inline inside dialogue lines) across all 7 eras
 *   (`01*` x21, `02*` x9, `03*` x42, `04*` x38, `05*` x6, `91*` x55, `94*` x307).
 * - **Case**: Strictly exact case `charaShakeStop` across all 895 hits.
 * - **Arity**: Strictly 1 argument (`[charaShakeStop <slot>]`) across all 895 hits
 *   (0-arg records a non-fatal gap).
 *
 * ## Semantics
 * Calls `ctx.stage?.stopCharacterShake?.(parsed.slot)` on `CharacterLayer`:
 * - Immediately terminates any active finite or indefinite (`durationSec === 0`)
 *   `[charaShake]` oscillation on `<slot>`, snaps the sprite back to its exact
 *   rest `(x, y)` coordinates (`shakeOffsetX = 0, shakeOffsetY = 0`), and resolves
 *   any pending `('charaShake', slot)` `WaitHandle` so `[wait charaShake]` never deadlocks.
 * - Preserves active shakes on all other character slots and background/camera shakes.
 * - Idempotent no-op when `<slot>` is not currently shaking or not mounted;
 *   deterministic under seek/rollback.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100052231:L918-919` (`[charaShakeStop H]` / `[charaShakeStop D]` — Part 1 America, first appearance)
 * - `JP/0100070741:L214` (`[charaShakeStop F]` — Part 1 Babylonia, stops indefinite tremble)
 * - `JP/0200041110:L381` (`[charaShakeStop E]` — Part 1.5 Salem, stops indefinite shake)
 * - `JP/0300021410:L299` (`[charaShakeStop D]` — Part 2 LB2, stops indefinite shake)
 * - `JP/0400021540:L854` (`[charaShakeStop A]` — Ordeal Call I, stops active shake)
 * - `JP/9403790140:L63` (`[charaShakeStop C]` — Event, stops indefinite shake)
 */
export const charaShakeStopCommand = registerCommand({
  name: 'charaShakeStop',
  description:
    'Stops an active character slot shake and restores its exact rest position.',
  execute(ctx, args, raw, line) {
    const parsed = parseCharaShakeStopArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'charaShakeStop',
        raw,
        `Missing [charaShakeStop] slot argument: ${raw}`,
      )
      return
    }

    ctx.stage?.stopCharacterShake?.(parsed.slot)
  },
})
