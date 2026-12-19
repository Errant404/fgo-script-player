import { registerCommand } from '../core/registry.ts'

/**
 * Command: `[endIf]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 87 / 8,897 JP scripts, 128 occurrences (100% standalone,
 *   100% exact camelCase `endIf`, 100% 0-arg) across `04*`, `91*`, `94*`.
 * - Terminates every `[ifClear ...]` (and optional `[else]`) conditional block.
 *
 * ## Semantics
 * - Resets the active conditional-block match flag so subsequent `[ifClear]`
 *   blocks evaluate independently.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0400070720:L1238` (`[endIf]` — Ordeal Call)
 * - `JP/9120530230:L17` (`[endIf]` — Interlude)
 * - `JP/9406880420:L59` (`[endIf]` — Event)
 */
export const endIfCommand = registerCommand({
  name: 'endIf',
  description: 'Terminates an [ifClear] / [else] conditional block.',
  execute(ctx) {
    ctx.exitIfClear?.()
  },
})
