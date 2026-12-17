import { registerCommand } from '../core/registry.ts'

export interface ParsedLabelArgs {
  name: string
}

/**
 * Parses `[label <name>]` arguments.
 *
 * Returns `null` when `<name>` is missing.
 */
export function parseLabelArgs(args: string[]): ParsedLabelArgs | null {
  const name = args[0]?.trim()
  if (!name) {
    return null
  }
  return { name }
}

/**
 * Command: `[label]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 1,569 / 8,897 JP scripts (17.6%), 8,247 total occurrences.
 * - **Syntax**: Strictly 1 argument (`[label <name>]`), 100% standalone on its
 *   own line (8,247 / 8,247 hits; 0 inline occurrences, 0 multi-arg forms).
 * - **Label naming patterns** (1,315 distinct names):
 *   - Skip-recovery anchors: `selectBranch` (395), `inputName` (`JP/0100000011:L215`).
 *   - Branch convergence points: `lblConf01` (275), `lblConf` (259), `_branchEnd` (243),
 *     `lblConf2` (138), `lblConf02` (133), `lblConf1` (125).
 *   - Gender branches: `_Male` (266), `_Female` (266).
 *   - Quest-clear / material branches: `lblNotClear` (182), `lblNotClear1` (140),
 *     `lblClear01` (122), `lblMaterial` (95), `lblBranchMaterialEnd` (88).
 * - **Duplicate labels within a single script**: 7 scripts declare the same
 *   label name more than once (e.g. `JP/0400030110`, `JP/0400040110`,
 *   `JP/0400070720`, `JP/9409330010` with two `selectBranch` anchors, and
 *   `JP/9409330630` with five duplicated labels). Jump commands therefore
 *   resolve labels by scanning forward from the current `pc` rather than using
 *   a single global label map.
 *
 * ## Semantics
 * - Pure control-flow jump target anchor for `[branch]`, `[branchQuestNotClear]`,
 *   `[branchMaterial]`, and `[input]`.
 * - During sequential execution, `[label <name>]` is a clean no-op pass-through:
 *   it produces zero gaps and leaves visual, audio, character, and dialogue
 *   state untouched.
 * - Rollback (`prevStep`) and `?step=N` seek replay through `[label]` anchors
 *   deterministically with zero side effects.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000011:L215` (Part 1 Fuyuki Prologue — `[label inputName]`)
 * - `JP/0200010110:L1022` (Part 1.5 Shinjuku — `[label sel01a]`)
 * - `JP/0300000410:L420` (Part 2 Lostbelt Prologue — `[label _Male]` / `[label _Female]`)
 * - `JP/0400030110:L97,L383` (Ordeal Call — duplicate `[label selectBranch]` anchors)
 * - `JP/0500000010:L177` (Part 2 Finale — `[label lblClear01]`)
 * - `JP/9400616210:L171` (Event — `[label select01]`)
 */
export const labelCommand = registerCommand({
  name: 'label',
  description: 'Declares a named jump-target anchor (no-op during sequential playback).',
  execute(ctx, args, raw, line) {
    const parsed = parseLabelArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'label', raw, 'Missing required argument: <name>')
      return
    }
    ctx.clearTapSkipIfLabel?.(parsed.name)
  },
})
