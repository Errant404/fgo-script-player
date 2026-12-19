import { registerCommand } from '../core/registry.ts'
import { parseEffectStopArgs } from './effectStop.ts'

/**
 * Command: `[backEffectStop [effectName]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 150 / 8,897 JP scripts, 177 total occurrences
 *   (176 standalone + 1 inline) across all 7 eras
 *   (`01*` x28, `02*` x2, `03*` x18, `04*` x7, `05*` x1, `91*` x4, `94*` x90).
 * - **Case**: Strictly camelCase `backEffectStop` across all 177 hits.
 * - **Arity**:
 *   - 1-arg `[backEffectStop <name>]`: 154 hits (87.0%) — stops the named
 *     background-plane effect while leaving other background effects, normal
 *     `[effect]` instances, and foreground `[fowardEffect]` instances untouched.
 *   - 0-arg `[backEffectStop]`: 7 hits (4.0%, e.g. `JP/0100062110:L59,L277`,
 *     `JP/0100062210:L465`) — stops all active background-plane effects while
 *     preserving normal and foreground effects.
 *   - 2-arg `[backEffectStop <name> <extra>]`: 16 hits (9.0%) — trailing fade
 *     token (`0.1`/`0.3`, e.g. `JP/0100080710:L328`, `JP/9400370120:L340`) or
 *     copy-pasted offset (`256,0`/`0,0`, e.g. `JP/9401761510:L959`); only
 *     `args[0]` identifies the effect.
 *
 * ## Semantics
 * Calls `ctx.stage?.stopEffect?.(name, false, undefined, true)` to stop the
 * named background-plane effect (or all background-plane effects when
 * `effectName` is omitted) on `EffectOverlay.backgroundContainer`. Normal
 * `[effect]` instances and foreground `[fowardEffect]` instances remain
 * unaffected. Any pending `'backEffect'` wait handle for a stopped instance
 * resolves immediately; stopping an inactive effect is a safe idempotent no-op;
 * seek/rollback replays deterministically.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100041141:L225` (Part 1 London — first appearance `[backEffectStop bit_talk_lightning_01t]`)
 * - `JP/0100062110:L59` (Part 1 Camelot — 0-arg `[backEffectStop]`)
 * - `JP/0100080710:L328` (Part 1 Solomon — 2-arg `[backEffectStop bit_talk_lightning_01t 0.1]`)
 * - `JP/0300060231:L140` (Part 2 LB6 — `[backEffectStop bit_talk_barrier_hms_01]`)
 * - `JP/0400051510:L310` (Ordeal Call — `[backEffectStop]`)
 * - `JP/9400370120:L340` (Event — `[backEffectStop bit_talk_sakura01 0.3]`)
 */
export const backEffectStopCommand = registerCommand({
  name: 'backEffectStop',
  description:
    'Stops a named active background-plane effect (or all background-plane effects when omitted).',
  execute(ctx, args) {
    const name = parseEffectStopArgs(args)
    ctx.stage?.stopEffect?.(name, false, undefined, true)
  },
})
