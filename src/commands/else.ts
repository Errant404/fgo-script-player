import { registerCommand } from '../core/registry.ts'

/**
 * Command: `[else]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 84 / 8,897 JP scripts, 122 occurrences (100% standalone,
 *   100% exact lowercase `else`, 100% 0-arg) across `04*`, `91*`, `94*`.
 * - Always paired inside an `[ifClear ...]` .. `[endIf]` conditional block.
 *
 * ## Semantics
 * - If any preceding `[ifClear]` branch in the current block matched, skips
 *   forward to `[endIf]`.
 * - Otherwise executes the fallback `[else]` body until `[endIf]`.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0400070720:L1236` (`[else]` — Ordeal Call)
 * - `JP/9120530230:L13` (`[else]` — Interlude)
 * - `JP/9406880420:L53` (`[else]` — Event)
 */
export const elseCommand = registerCommand({
  name: 'else',
  description:
    'Executes the fallback branch when no preceding [ifClear] branch in the block matched.',
  execute(ctx) {
    ctx.enterElse?.()
  },
})
