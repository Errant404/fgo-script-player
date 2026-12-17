import { registerCommand } from '../core/registry.ts'

/**
 * Command: `[messageShakeStop]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 151 / 8,897 JP scripts (1.7%), 204 total occurrences
 *   (194 standalone + 10 inline inside dialogue lines) across 6 eras
 *   (`01*` x1, `02*` x1, `03*` x16, `04*` x7, `91*` x37, `94*` x89).
 * - **Syntax**: 100% exact case `messageShakeStop`, 100% 0-argument form
 *   `[messageShakeStop]` (0 occurrences with arguments).
 * - **Usage patterns**:
 *   - Standalone after an indefinite (`durationSec = 0`) or timed
 *     `[messageShake]` dialogue step to halt oscillation cleanly before
 *     subsequent dialogue or transitions (e.g. `JP/0100080710:L668`,
 *     `JP/0200011720:L273`, `JP/0300011910:L269`, `JP/0400051111:L304`).
 *   - Inline inside dialogue text after `[messageShake ...]` (often after
 *     `[wt ...]` or at the end of a line) to stop shaking mid-block
 *     (e.g. `JP/0300012210:L1053`, `JP/9140030211:L28`, `JP/9401940310:L1508`).
 *
 * ## Semantics
 * - Immediately stops any active dialogue box shake via `ctx.stopMessageShake?.()`,
 *   clearing `state.dialogue.shake` to `null` and returning `DialogueBox` to rest
 *   offset `(0, 0)`.
 * - Clean idempotent no-op when no message shake is currently active.
 * - Deterministic on `?step=N` seek and `prevStep()` rollback.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100080710:L668` (Part 1 Solomon — first occurrence, stops indefinite `[messageShake 0.05 3 3 0]`)
 * - `JP/0200011720:L273` (Part 1.5 Shinjuku — stops `[messageShake 0.05 7 7 1.0]`)
 * - `JP/0300011910:L269` (Part 2 LB1 — standalone `[messageShakeStop]`)
 * - `JP/0300012210:L1053` (Part 2 LB1 — inline `[messageShake 0.05 5 5 0]` ... `[messageShakeStop]`)
 * - `JP/0400051111:L304` (Ordeal Call — stops `[messageShake 0.05 3 3 1.0]`)
 * - `JP/9110330131:L83` (Interlude — stops Hokusai `[messageShake 0.04 3 4 0.6]`)
 * - `JP/9402750220:L45` (Event — stops ServFes `[messageShake 0.03 3 3 0.4]`)
 */
export const messageShakeStopCommand = registerCommand({
  name: 'messageShakeStop',
  description:
    'Stops any active dialogue box shake started by [messageShake] and resets offset to rest.',
  execute(ctx) {
    ctx.stopMessageShake?.()
  },
})
