import { registerCommand } from '../core/registry.ts'

export interface ParsedIfClearArgs {
  questId: string
}

/**
 * Parses `[ifClear <questId>]` arguments.
 *
 * Across all 1,150 occurrences in the 8,897-script JP corpus, `[ifClear]` is
 * strictly 1-arg with a numeric quest/event clear ID (e.g. `JP/0400070720:L1233`
 * `[ifClear 60152100]`, `JP/9406880420:L16` `[ifClear 60154931]`).
 */
export function parseIfClearArgs(args: string[]): ParsedIfClearArgs | null {
  const questId = args[0]?.trim()
  if (!questId) {
    return null
  }
  return { questId }
}

/**
 * Command: `[ifClear <questId>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 87 / 8,897 JP scripts (1.0%), 1,150 `[ifClear]` occurrences
 *   paired with 122 `[else]` and 128 `[endIf]` (1,400 total block hits, 100%
 *   standalone, 0 inline) across 3 eras (`04*` x2, `91*` x1, `94*` x84).
 * - **Case & Arity**: 100% exact case `ifClear`, 100% 1-arg
 *   `[ifClear <questId>]`.
 * - **Block Structure (128 flat blocks, 0 unmatched/unclosed)**:
 *   - Consecutive `[ifClear <questId>]` directives before `[else]`/`[endIf]`
 *     form a flat multi-branch conditional block (chain lengths `1..38`).
 *   - 122 blocks include an `[else]` fallback; 6 blocks omit `[else]`
 *     (e.g. `JP/9406881510:L175-L289`, `JP/9413850020:L1055-L1062`).
 *
 * ## Semantics
 * - Evaluates whether `<questId>` is present in the runtime's cleared-quest
 *   set (`ctx.enterIfClear(questId)`):
 *   - When cleared, marks the current conditional block as matched and
 *     continues executing the branch body.
 *   - When not cleared, skips forward to the next `[ifClear]`, `[else]`, or
 *     `[endIf]` boundary.
 * - Cleared-quest state persists across `prevStep()` / `seekToStep()` replay.
 * - Records a non-fatal gap when `<questId>` is missing.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0400070720:L1233-L1238` (`[ifClear 60152100]` / `[else]` / `[endIf]` — Ordeal Call)
 * - `JP/9120530230:L9-L17` (`[ifClear 60162201]` / `[else]` / `[endIf]` — Interlude)
 * - `JP/9406880420:L16-L59` (6-branch `[ifClear]` chain + `[else]` + `[endIf]` — Event)
 * - `JP/9406881510:L175-L289` (38-branch `[ifClear]` chain without `[else]` — Event)
 * - `JP/9413850020:L1055-L1062` (1-branch dialogue `[ifClear]` without `[else]` — Event)
 */
export const ifClearCommand = registerCommand({
  name: 'ifClear',
  description:
    'Conditionally executes the following block if the specified quest ID is cleared.',
  execute(ctx, args, raw, line) {
    const parsed = parseIfClearArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'ifClear',
        raw,
        `Missing questId argument for [ifClear]: ${raw}`,
      )
      return
    }

    ctx.enterIfClear?.(parsed.questId)
  },
})
