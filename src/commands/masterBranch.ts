import { registerCommand } from '../core/registry.ts'

export interface ParsedMasterBranchArgs {
  maleLabel: string
  femaleLabel: string
}

/**
 * Parses `[masterBranch <maleLabel> <femaleLabel>]` arguments.
 *
 * Returns `null` when either label is missing.
 */
export function parseMasterBranchArgs(args: string[]): ParsedMasterBranchArgs | null {
  const maleLabel = args[0]?.trim()
  const femaleLabel = args[1]?.trim()
  if (!maleLabel || !femaleLabel) {
    return null
  }
  return { maleLabel, femaleLabel }
}

/**
 * Command: `[masterBranch <maleLabel> <femaleLabel>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 350 / 8,897 JP scripts (3.9%), 490 total occurrences
 *   (100% standalone, 0 inline, 100% exact case `masterBranch`, 100% 2-arg) across 5 eras
 *   (`03*` x48, `04*` x75, `05*` x18, `91*` x12, `94*` x337).
 * - **Label conventions**: Most commonly `[masterBranch _Male _Female]` (e.g. `JP/0300050620:L409`)
 *   or `[masterBranch lblBoy lblGirl]` (e.g. `JP/0300061421:L324`).
 *
 * ## Semantics
 * Jumps the runtime PC to `[label <maleLabel>]` when `ctx.masterGender !== 'female'`
 * (default `'male'`) or to `[label <femaleLabel>]` when `ctx.masterGender === 'female'`.
 * `masterGender` is preserved across `prevStep()` / `seekToStep()` replay so rollback
 * deterministically replays the active gender branch. Records a non-fatal gap if
 * arguments are missing or the selected target label does not exist.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300050620:L409` (`[masterBranch _Male _Female]` — Part 2 LB5 Atlantis, first appearance)
 * - `JP/0300061421:L324` (`[masterBranch lblBoy lblGirl]` — Part 2 LB6)
 * - `JP/0400020110` (`[masterBranch _Male _Female]` — Ordeal Call I)
 * - `JP/0500010320` (`[masterBranch _Male _Female]` — Part 2 Finale)
 * - `JP/9110330110` (`[masterBranch _Male _Female]` — Interlude)
 * - `JP/9404190110` (`[masterBranch _Male _Female]` — Event)
 */
export const masterBranchCommand = registerCommand({
  name: 'masterBranch',
  description:
    'Branches to <maleLabel> or <femaleLabel> based on the active Master gender setting.',
  execute(ctx, args, raw, line) {
    const parsed = parseMasterBranchArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'masterBranch', raw, `Expected 2 label arguments for [masterBranch]: ${raw}`)
      return
    }

    const targetLabel =
      ctx.masterGender === 'female' ? parsed.femaleLabel : parsed.maleLabel

    const jumped = ctx.jumpToNextLabel(targetLabel)
    if (!jumped) {
      ctx.recordGap(
        line,
        'masterBranch',
        raw,
        `Target [label ${targetLabel}] not found for [masterBranch]`,
      )
    }
  },
})
