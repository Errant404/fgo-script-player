import { registerCommand } from '../core/registry.ts'

/**
 * Command: `[shakeStop]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 636 / 8,897 JP scripts (7.1%), 872 total occurrences
 *   (867 standalone + 5 inline inside dialogue lines).
 * - **Syntax**:
 *   - Standard 0-arg `[shakeStop]` (867 / 872 hits, 99.4%).
 *   - 5 rare parameterized script typos where authors left trailing numeric/shake tokens
 *     (e.g. `[shakeStop 1.0]` x2, `[shakeStop 0.1]` x1, `[shakeStop 0.05 1 1 0]` in
 *     `JP/0300012210:L278`, `[shakeStop 0.03 3 3]` x1); all execute identically by
 *     stopping the active stage shake immediately.
 * - **Inline dialogue hits**: 5 hits (e.g. `JP/0300012220:L803`, `JP/9401560311:L27`).
 *
 * ## Semantics
 * 1. Immediately cancels any active continuous (`[shake ... 0]`) or finite
 *    (`[shake ... durationSec]`) stage shake on PixiJS `backgroundLayer` and
 *    `characterLayer`.
 * 2. Resolves/settles the active `'shake'` wait handle so `[wait shake]` never deadlocks.
 * 3. Restores stage layer offsets cleanly to `(0, 0)`.
 * 4. Idempotent no-op when no shake is currently active.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000011:L1008` (Part 1 Fuyuki — first appearance in FGO)
 * - `JP/0100030421:L170` (Part 1 Okeanos — stops `[shake 0.05 0 5 0]` from L154)
 * - `JP/0200010310:L60` (Part 1.5 Shinjuku — stops `[shake 0.04 3 3 0]` from L49)
 * - `JP/0300020010:L103` (Part 2 LB2 — stops `[shake 0.05 0 2 0]` from L94)
 * - `JP/0400020740:L65` (Ordeal Call I — stops `[shake 0.08 1 1 0]` from L34)
 * - `JP/9400560620:L36` (Event — stops `[shake 0.2 0 4 0]` from L14)
 */
export const shakeStopCommand = registerCommand({
  name: 'shakeStop',
  description: 'Immediately stops any active stage shake and restores (0, 0) offset.',
  execute(ctx) {
    ctx.stage?.stopShake?.()
  },
})
