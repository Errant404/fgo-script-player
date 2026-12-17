import { registerCommand } from '../core/registry.ts'
import { normalizeFlagValue } from './flag.ts'

export interface ParsedBranchArgs {
  label: string
  key?: string
  expectedValue?: string
}

/**
 * Parses `[branch <label> [key] [expectedValue]]` arguments:
 * - 1-arg `[branch <label>]`: unconditional jump to `[label <label>]`.
 * - 2-arg `[branch <label> <key>]`: jump if flag `<key>` is truthy (`!== '0'`).
 * - 3-arg `[branch <label> <key> <expectedValue>]`: jump if flag `<key>` equals
 *   `<expectedValue>` under boolean/numeric normalization (`true` <-> `1`, `false` <-> `0`).
 */
export function parseBranchArgs(args: string[]): ParsedBranchArgs | null {
  const label = args[0]?.trim()
  if (!label) {
    return null
  }
  const key = args[1]?.trim()
  const expectedValue = args[2]?.trim()
  if (!key) {
    return { label }
  }
  if (!expectedValue) {
    return { label, key }
  }
  return { label, key, expectedValue }
}

/**
 * Command: `[branch <label> [key] [expectedValue]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 1,371 / 8,897 JP scripts (15.4%), 5,009 total occurrences
 *   (100% standalone, 0 inline, 100% exact case `branch`) across all 7 eras
 *   (`01*` x6, `02*` x19, `03*` x334, `04*` x401, `05*` x56, `91*` x597, `94*` x3,596).
 * - **Arities**:
 *   - 1-arg `[branch <label>]` (4,093 hits) — unconditional jump to convergence/target label.
 *   - 2-arg `[branch <label> <key>]` (13 hits, e.g. `JP/0300091940:L113 [branch _sel01a SEL01]`,
 *     `JP/0400031420:L128 [branch lbl_sel01b SEL01]`) — jump if flag `<key>` is truthy.
 *   - 3-arg `[branch <label> <key> <value>]` (903 hits, e.g. `JP/0100071240:L374 [branch sel01 SEL01 1]`,
 *     `JP/0200030210:L461 [branch _Male IsMale true]`) — jump if flag `<key>` matches `<value>`.
 * - **Jump direction**: Primarily forward to the nearest matching `[label <name>]` (preserving
 *   duplicate-label scoping); 58 occurrences jump backward to an earlier shared/loop label
 *   (e.g. `JP/0300120210:L155 [branch clear1]` -> `L139`, `JP/0300061410:L538 [branch lblLoop1 IsLoop true]`).
 *
 * ## Semantics
 * Evaluates the optional flag condition against `ctx.getFlag(key)` (unset flags default to
 * `'0'` / `false`; `'true'` <-> `'1'` and `'false'` <-> `'0'` compare equal). When the
 * condition holds (or is unconditional), jumps the runtime PC to `[label <label>]` via
 * `ctx.jumpToNextLabel(label)`. Records a non-fatal gap if `<label>` is missing or not found.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100071240:L374-L375` (`[branch sel01 SEL01 1]` — Part 1 Babylonia, first appearance)
 * - `JP/0100072051:L468-L477` (`[branch play01 MALE 1]` / `[branch play03]` — Part 1 Babylonia)
 * - `JP/0200010110:L1015-L1037` (`[branch sel01a]` — Part 1.5 Shinjuku unconditional jump)
 * - `JP/0300091940:L113` (`[branch _sel01a SEL01]` — Part 2 LB6 2-arg truthy check)
 * - `JP/0300120210:L138,L152,L155` (`[branch clear1]` / `[branch lblConf]` — Part 2 shared label)
 * - `JP/0400031420:L128` (`[branch lbl_sel01b SEL01]` — Ordeal Call II)
 */
export const branchCommand = registerCommand({
  name: 'branch',
  description: 'Unconditionally or conditionally jumps to a matching [label <name>] based on runtime flags.',
  execute(ctx, args, raw, line) {
    const parsed = parseBranchArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'branch', raw, `Missing required [branch] target label: ${raw}`)
      return
    }

    let shouldJump = true
    if (parsed.key !== undefined) {
      const actual = normalizeFlagValue(ctx.getFlag?.(parsed.key))
      if (parsed.expectedValue !== undefined) {
        const expected = normalizeFlagValue(parsed.expectedValue)
        shouldJump = actual === expected
      } else {
        shouldJump = actual !== '0'
      }
    }

    if (!shouldJump) {
      return
    }

    const jumped = ctx.jumpToNextLabel(parsed.label)
    if (!jumped) {
      ctx.recordGap(
        line,
        'branch',
        raw,
        `Target [label ${parsed.label}] not found for [branch]`,
      )
    }
  },
})
