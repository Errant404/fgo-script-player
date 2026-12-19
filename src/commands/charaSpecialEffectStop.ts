import { registerCommand } from '../core/registry.ts'

export interface ParsedCharaSpecialEffectStopArgs {
  slot: string
  effectType?: string
}

/**
 * Parses arguments for `[charaSpecialEffectStop <slot> [effectType]]`:
 * - 1-arg `[charaSpecialEffectStop <slot>]`: stops any active special effect on `<slot>`.
 * - 2-arg `[charaSpecialEffectStop <slot> <effectType>]`: stops `<effectType>` on `<slot>`,
 *   with `'0'` treated as a wildcard matching any active special effect on `<slot>`.
 * - 4-arg trailing copy-pasted `[charaSpecialEffect]` args (e.g. `JP/9415281120:L158`
 *   `[charaSpecialEffectStop P enemyErasure 1 1.5]`): resolves cleanly to `(args[0], args[1])`.
 * - 0-arg: returns `null` (0 hits in the JP corpus).
 */
export function parseCharaSpecialEffectStopArgs(
  args: string[],
): ParsedCharaSpecialEffectStopArgs | null {
  const slot = args[0]?.trim()
  if (!slot) {
    return null
  }
  const rawType = args[1]?.trim()
  const effectType = rawType && rawType !== '0' ? rawType : undefined
  return effectType !== undefined ? { slot, effectType } : { slot }
}

/**
 * Command: `[charaSpecialEffectStop <slot> [effectType]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 23 / 8,897 JP scripts, 32 total occurrences (100% standalone,
 *   100% exact case `charaSpecialEffectStop`) spanning Part 1 (`01*` x3),
 *   Part 2 (`03*` x1), Interludes (`91*` x5), and Events (`94*` x14).
 * - **Arities**:
 *   - 2-arg `[charaSpecialEffectStop <slot> <effectType>]`: 25 hits (including 2 wildcard `'0'`
 *     hits at `JP/0100040450:L433` and `JP/9401610210:L237`).
 *   - 1-arg `[charaSpecialEffectStop <slot>]`: 4 hits (`JP/0100021431:L252`,
 *     `JP/0100052231:L724`, `JP/9401530210:L284,L293`) — stops any active special effect on `<slot>`.
 *   - 4-arg `[charaSpecialEffectStop <slot> <effectType> <param> <duration>]`: 3 hits
 *     (`JP/9415281120:L158-L160`) — trailing copy-pasted `[charaSpecialEffect]` tokens ignored.
 *   - 0-arg: 0 corpus hits (records a non-fatal gap).
 * - **Effect types observed**: `darkEnemyErasure` (10), `flashErasure` (6), `enemyErasure` (4),
 *   `flash` (3), `0` wildcard (2), `erasure` (1), `appearance` (1), `wipeTimeRe` (1).
 *
 * ## Semantics
 * Calls `ctx.stage?.stopCharacterSpecialEffect?.(parsed.slot, parsed.effectType)`:
 * - Settles the matching active `specialEffectTween` on `<slot>` immediately (restoring normal
 *   character tint/shadow via `applyCharaTalkToEntry`, finalizing erase/appear visibility, and
 *   resolving any pending `[wait charaSpecialEffect]` handle).
 * - Preserves non-matching effect types when an explicit `<effectType>` is provided and preserves
 *   active special effects on all other slots.
 * - Idempotent no-op when no matching special effect is active on `<slot>`; deterministic under
 *   seek/rollback.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100010810:L319` (`[charaSpecialEffectStop G flash]` — Part 1 Orleans, first appearance in FGO)
 * - `JP/0100040450:L433` (`[charaSpecialEffectStop E 0]` — Part 1 London, `'0'` wildcard)
 * - `JP/0300012120:L1478` (`[charaSpecialEffectStop A darkEnemyErasure]` — Part 2 LB1)
 * - `JP/9111010111:L39` (`[charaSpecialEffectStop C darkEnemyErasure]` — Interlude, stops dissolve after `[wt 1.5]`)
 * - `JP/9400050431:L28` (`[charaSpecialEffectStop E flashErasure]` — Event, stops 3s `flashErasure` mid-tween)
 * - `JP/9404775040:L40` (`[charaSpecialEffectStop A wipeTimeRe]` — Event, stops `wipeTimeRe` materialization)
 * - `JP/9415281120:L158` (`[charaSpecialEffectStop P enemyErasure 1 1.5]` — Event, 4-arg trailing args)
 */
export const charaSpecialEffectStopCommand = registerCommand({
  name: 'charaSpecialEffectStop',
  description:
    'Stops an active character special effect (erasure, materialization, wipe, or flash) on a slot.',
  execute(ctx, args, raw, line) {
    const parsed = parseCharaSpecialEffectStopArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'charaSpecialEffectStop',
        raw,
        `Missing [charaSpecialEffectStop] slot argument: ${raw}`,
      )
      return
    }

    ctx.stage?.stopCharacterSpecialEffect?.(parsed.slot, parsed.effectType)
  },
})
