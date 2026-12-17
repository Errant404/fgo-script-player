import { registerCommand } from '../core/registry.ts'

/**
 * Parses the optional effect name for `[effectStop [effectName]]`.
 *
 * - 0-arg `[effectStop]` returns `undefined` (stop all active stage effects).
 * - 1-arg `[effectStop <name>]` returns `<name>`.
 * - 2-arg / 3-arg copy-pasted trailing position/duration/flip tokens (e.g.
 *   `[effectStop bit_talk_41 0,30]`, `[effectStop bit_talk_blood_stay 0,0 H]`)
 *   resolve to `args[0]`.
 */
export function parseEffectStopArgs(args: string[]): string | undefined {
  const name = args[0]?.trim()
  return name && name.length > 0 ? name : undefined
}

/**
 * Command: `[effectStop [effectName]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 1,780 / 8,897 JP scripts (20.0%), 2,883 total occurrences
 *   (2,868 standalone + 15 inline dialogue occurrences, e.g. `JP/0100070530:L269`).
 * - **Case**: Strictly camelCase `effectStop` across all 2,883 hits.
 * - **Arity**:
 *   - 1-arg `[effectStop <name>]`: 2,794 hits (96.9%) — stops the named effect
 *     while leaving other active stage effects running.
 *   - 0-arg `[effectStop]`: 56 hits (1.9%) — stops all active stage effects
 *     (e.g. `JP/0100011521:L97`, `JP/9400040511:L73`).
 *   - 2-arg (30 hits) / 3-arg (3 hits): trailing copy-pasted position, duration,
 *     or flip tokens from `[effect]` (e.g. `JP/0300012210:L3058`, `JP/0300121940:L221`);
 *     only `args[0]` is used to identify the effect.
 *
 * ## Semantics
 * Stops the named active effect on `effectLayer` (or all active effects when
 * `effectName` is omitted) via `stage.stopEffect(name)`. Any pending `'effect'`
 * wait handle for the stopped instance resolves immediately, and stopping an
 * inactive or already-completed effect is a safe no-op. Seeking/rollback replays
 * `[effect]` and `[effectStop]` deterministically.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000011:L1365` (Part 1 Fuyuki — `[effectStop bit_talk_06]`)
 * - `JP/0100001111:L75` (Part 1 Fuyuki — `[effect bit_talk_06]` -> `[effectStop bit_talk_06]`)
 * - `JP/0100011521:L97` (Part 1 Orleans — 0-arg `[effectStop]`)
 * - `JP/0200010310:L58` (Part 1.5 Shinjuku — `[effectStop bit_talk_41]`)
 * - `JP/0300010720:L28` (Part 2 LB1 — `[effectStop bit_talk_snowstorm_02]`)
 * - `JP/0400021310:L56` (Ordeal Call I — `[effectStop bit_sepia01_fade_fs]`)
 * - `JP/9400040511:L73` (Event — 0-arg `[effectStop]`)
 */
export const effectStopCommand = registerCommand({
  name: 'effectStop',
  description: 'Stops a named active stage effect (or all active effects when omitted).',
  execute(ctx, args) {
    const name = parseEffectStopArgs(args)
    ctx.stage?.stopEffect?.(name)
  },
})
