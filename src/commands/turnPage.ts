import { registerCommand } from '../core/registry.ts'

/**
 * Command: `[turnPageOff]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 26 / 8,897 JP scripts (0.3%), 67 total occurrences across
 *   3 eras (`03*` x3, `05*` x1, `94*` x22).
 * - **Syntax**: Strictly 0 arguments (`[turnPageOff]`), 100% exact case,
 *   100% standalone on its own line (0 parameterized forms, 0 inline hits).
 * - **Usage patterns**: Paired with `[turnPageOn]` around trailing/interrupted
 *   dialogue lines (e.g. `JP/0300030110:L744..L786`, `JP/0500010410:L621..L652`,
 *   `JP/9403130110:L305..L316`) to suppress the bouncing page-turn indicator
 *   (`▾`) on the dialogue box while keeping `[k]` step advancement intact.
 *
 * ## Semantics
 * - Sets `state.dialogue.turnPageEnabled = false` via `ctx.setTurnPageEnabled?.(false)`,
 *   hiding `DialogueBox`'s `.dialogue-turn-page` indicator across subsequent
 *   `[k]` commits until `[turnPageOn]` restores it.
 * - Deterministic on `?step=N` seek and `prevStep()` rollback.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300030110:L744` (Part 2 LB3 — first occurrence, paired with `L786 [turnPageOn]`)
 * - `JP/0300030310:L310` (Part 2 LB3 — paired with `L343 [turnPageOn]`)
 * - `JP/0500010410:L621` (Part 2 Finale — paired with `L652 [turnPageOn]`)
 * - `JP/9403130110:L305` (Event Christmas 2018 — Quetzalcoatl Samba, paired with `L316 [turnPageOn]`)
 */
export const turnPageOffCommand = registerCommand({
  name: 'turnPageOff',
  description:
    'Hides the dialogue box page-turn advance indicator until [turnPageOn] is executed.',
  execute(ctx) {
    ctx.setTurnPageEnabled?.(false)
  },
})

/**
 * Command: `[turnPageOn]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 48 / 8,897 JP scripts (0.5%), 121 total occurrences across
 *   4 eras (`03*` x3, `04*` x1, `05*` x1, `94*` x43).
 * - **Syntax**: 100% exact case `turnPageOn`, 100% standalone on its own line:
 *   - 0-arg `[turnPageOn]` (91 hits) — restores the page-turn indicator after `[turnPageOff]`.
 *   - 1-arg `[turnPageOn f]` (30 hits, e.g. `JP/0400070720:L1218`) — force-enables
 *     the page-turn indicator (commonly paired with `[messageChange cinema]`).
 *
 * ## Semantics
 * - Sets `state.dialogue.turnPageEnabled = true` via `ctx.setTurnPageEnabled?.(true)`,
 *   restoring `DialogueBox`'s `.dialogue-turn-page` indicator.
 * - Deterministic on `?step=N` seek and `prevStep()` rollback.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300030110:L786` (Part 2 LB3 — first occurrence, restores indicator before Da Vinci)
 * - `JP/0400070720:L1218` (Ordeal Call — `[turnPageOn f]` force-enable in cinema prompt)
 * - `JP/0500010410:L652` (Part 2 Finale — restores indicator after `[turnPageOff]`)
 * - `JP/9403130110:L316` (Event Christmas 2018 — restores indicator before Altera Santa)
 */
export const turnPageOnCommand = registerCommand({
  name: 'turnPageOn',
  description:
    'Enables (or force-enables with `f`) the dialogue box page-turn advance indicator.',
  inspectGap(args) {
    const modifier = args[0]?.trim()
    if (modifier) {
      return {
        level: 'unimplemented',
        reason: `Unimplemented: [turnPageOn] argument "${modifier}" is ignored`,
      }
    }
    return null
  },
  execute(ctx) {
    ctx.setTurnPageEnabled?.(true)
  },
})
