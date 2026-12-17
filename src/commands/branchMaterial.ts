import { registerCommand } from '../core/registry.ts'

export interface ParsedBranchMaterialArgs {
  label: string
}

/**
 * Parses `[branchMaterial <label>]` arguments.
 *
 * Across all 113 occurrences in the 8,897-script JP corpus, `[branchMaterial]`
 * is strictly 1-arg with the destination label name (e.g. `lblMaterial`,
 * `lblMaterial2`).
 */
export function parseBranchMaterialArgs(
  args: string[],
): ParsedBranchMaterialArgs | null {
  const label = args[0]?.trim()
  if (!label) {
    return null
  }
  return { label }
}

/**
 * Command: `[branchMaterial <label>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 104 / 8,897 JP scripts (1.2%), 113 total occurrences
 *   (100% standalone, 0 inline, 100% exact case `branchMaterial`, 100% 1-arg)
 *   across 5 eras (`03*` x9, `04*` x5, `05*` x3, `91*` x2, `94*` x85).
 * - **Common usage**:
 *   - Skips live-quest-only opening splashes (`[fowardEffect bit_queststart*]`),
 *     battle-carryover BGM, or map-screen assumptions, and loads standalone
 *     backgrounds (`[scene ...]`) when replaying scripts in My Room / Material
 *     Story Viewer mode.
 *
 * ## Semantics
 * - Jumps to `[label <label>]` when Material / Story Viewer replay mode is
 *   active (`ctx.isMaterialReplay?.() ?? true`, defaulting to `true` and
 *   configurable via `runtime.setMaterialReplay(boolean)`).
 * - Falls through to live-quest path when `materialReplay === false`.
 * - `materialReplay` persists across `prevStep()` / `seekToStep()` replay.
 * - Records a non-fatal gap when `<label>` is missing or unresolved.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300090560:L246` (`[branchMaterial lblMaterial]` — Part 2 LB6, first appearance)
 * - `JP/0300091670:L195` (`[branchMaterial lblMaterial]` — Part 2 LB6, battle BGM vs Material stop)
 * - `JP/0400070910:L11` (`[branchMaterial lblMaterial]` — Ordeal Call IV, skips queststart splash)
 * - `JP/0500015321:L11` (`[branchMaterial lblMaterial]` — Part 2 Finale)
 * - `JP/9404770310:L13` (`[branchMaterial lblMaterial]` — Event, loads `[scene 95500]` for Material replay)
 */
export const branchMaterialCommand = registerCommand({
  name: 'branchMaterial',
  description:
    'Conditionally jumps to <label> when playing in Material / Story Viewer replay mode.',
  execute(ctx, args, raw, line) {
    const parsed = parseBranchMaterialArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'branchMaterial',
        raw,
        `Missing label argument for [branchMaterial]: ${raw}`,
      )
      return
    }

    const isMaterial = ctx.isMaterialReplay ? ctx.isMaterialReplay() : true
    if (!isMaterial) {
      return
    }

    const jumped = ctx.jumpToNextLabel(parsed.label)
    if (!jumped) {
      ctx.recordGap(
        line,
        'branchMaterial',
        raw,
        `Target label "${parsed.label}" not found`,
      )
    }
  },
})
