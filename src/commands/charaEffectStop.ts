import { registerCommand } from '../core/registry.ts'

export interface ParsedCharaEffectStopArgs {
  slot: string
  name?: string
}

/**
 * Parses arguments for `[charaEffectStop <slot> [effectName]]`:
 * - 1-arg `[charaEffectStop <slot>]`: stops all active effects attached to `<slot>`.
 * - 2-arg `[charaEffectStop <slot> <effectName>]`: stops `<effectName>` on `<slot>`.
 * - 3/4-arg trailing copy-pasted offset/flip tokens: resolves cleanly to `(args[0], args[1])`.
 * - 0-arg: returns `null` (0 hits in the JP corpus).
 */
export function parseCharaEffectStopArgs(
  args: string[],
): ParsedCharaEffectStopArgs | null {
  const slot = args[0]?.trim()
  if (!slot) {
    return null
  }
  const name = args[1]?.trim() || undefined
  return name !== undefined ? { slot, name } : { slot }
}

/**
 * Command: `[charaEffectStop <slot> [effectName]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 2,789 / 8,897 JP scripts (31.3%), 6,377 total occurrences
 *   (6,355 standalone + 22 inline dialogue occurrences, e.g. `JP/0200010921:L133`,
 *   `JP/0300012220:L151`; 100% exact case `charaEffectStop`).
 * - **Arity**:
 *   - 2-arg `[charaEffectStop <slot> <effectName>]`: 6,201 hits — stops the named effect on `<slot>`.
 *   - 1-arg `[charaEffectStop <slot>]`: 152 hits (e.g. `JP/0100000611:L29` `[charaEffectStop F]`) —
 *     stops all active effects on `<slot>`.
 *   - 3-arg (14 hits) & 4-arg (10 hits): trailing copy-pasted `[charaEffect]` offset/flip tokens
 *     resolved cleanly to `(slot = args[0], name = args[1])`.
 *   - 0-arg: 0 corpus hits (records a non-fatal gap).
 *
 * ## Semantics
 * Calls `ctx.stage?.stopEffect?.(parsed.name, false, parsed.slot)` on `EffectOverlay`:
 * - Removes matching slot-scoped effects on the normal effect plane and settles their pending
 *   `('charaEffect', slot, name)` `WaitHandle`s so `[wait charaEffect]` never deadlocks.
 * - Preserves effects attached to other character slots, unslotted stage `[effect]` instances,
 *   and foreground `[fowardEffect]` instances.
 * - Idempotent no-op when no matching effect is active on `<slot>`; deterministic under
 *   seek/rollback.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000611:L29` (`[charaEffectStop F]` — Part 1 Fuyuki, first appearance in FGO, 1-arg)
 * - `JP/0100061130:L29` (`[charaEffectStop F bit_talk_06]` — Part 1 Camelot, stops aura on `F`)
 * - `JP/0200010211:L34` (`[charaEffectStop F bit_talk_10_LowLevel]` — Part 1.5 Shinjuku, stops scanline noise)
 * - `JP/0300010510:L25` (`[charaEffectStop H bit_talk_snowstorm_02]` — Part 2 LB1, stops snowstorm)
 * - `JP/0400042340:L54` (`[charaEffectStop B bit_talk_06]` — Ordeal Call, stops aura on `B`)
 * - `JP/9408700920:L30` (`[charaEffectStop B bit_talk_10_LowLevel]` — Event, stops scanline noise on `B`)
 */
export const charaEffectStopCommand = registerCommand({
  name: 'charaEffectStop',
  description: 'Stops a named visual effect (or all effects) attached to a character slot.',
  execute(ctx, args, raw, line) {
    const parsed = parseCharaEffectStopArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'charaEffectStop', raw, `Missing [charaEffectStop] slot argument: ${raw}`)
      return
    }

    ctx.stage?.stopEffect?.(parsed.name, false, parsed.slot)
  },
})
