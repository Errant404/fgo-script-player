import { registerCommand } from '../core/registry.ts'

export type InputMode = 'name' | 'selectBranch' | 'selectBranchSkipTrueColor'

export interface ParsedInputArgs {
  mode: InputMode
  targetLabel: string | null
  skipStop: boolean
  condition: string | null
}

/**
 * Parses `[input]` positional arguments:
 * - `[input name]` -> `{ mode: 'name', targetLabel: null, skipStop: false, condition: null }`
 * - `[input selectBranch]` -> `{ mode: 'selectBranch', targetLabel: 'selectBranch', ... }`
 * - `[input selectBranchSkipTrueColor]` -> jumps to `[label selectBranch]`
 * - `[input selectBranch skipStop "<condition>"]` -> jumps to `[label selectBranch]`
 */
export function parseInputArgs(args: string[]): ParsedInputArgs | null {
  const mode = args[0]?.trim()
  if (mode === 'name') {
    return { mode: 'name', targetLabel: 'inputName', skipStop: false, condition: null }
  }
  if (mode === 'selectBranch' || mode === 'selectBranchSkipTrueColor') {
    const skipStop = args[1]?.trim() === 'skipStop'
    const condition =
      args.length >= 3
        ? args
            .slice(2)
            .join(' ')
            .trim()
            .replace(/^"|"$/g, '')
        : null
    return {
      mode,
      targetLabel: 'selectBranch',
      skipStop,
      condition: condition || null,
    }
  }
  return null
}

/**
 * Command: `[input]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 390 / 8,897 JP scripts (4.4%), 396 total occurrences (100% standalone, 0 inline).
 * - **Parameter forms (exhaustive across all 396 JP hits)**:
 *   - `[input selectBranch]` (391 hits): marks the start of a skip-recovery restoration block
 *     that ends at the next forward `[label selectBranch]`.
 *   - `[input selectBranch skipStop "<condition>"]` (3 hits:
 *     `JP/0400051740:L529`, `JP/9406041120:L508`, `JP/9409671120:L510`): conditional skip-stop
 *     variant that also pairs with the next forward `[label selectBranch]`.
 *   - `[input selectBranchSkipTrueColor]` (1 hit: `JP/9404190110:L834`): true-color skip-recovery
 *     variant that also pairs with the next forward `[label selectBranch]`.
 *   - `[input name]` (1 hit: `JP/0100000011:L201`): Master name registration prompt in the
 *     Part 1 Fuyuki Prologue.
 * - **Forward-label pairing invariant**:
 *   - 395 / 395 `selectBranch*` occurrences have a matching forward `[label selectBranch]` in
 *     the same script. Six scripts contain two `[input]` directives (e.g. `JP/0400030110:L83,L357`
 *     with `[label selectBranch]` at `L97,L383`), so jumping MUST scan forward from the current
 *     program counter rather than resolving the first label in the file.
 *
 * ## Semantics
 * - **`selectBranch` / `selectBranchSkipTrueColor`**: During normal step playback and
 *   seek/rollback replay, the stage state is already up to date, so `[input selectBranch*]`
 *   jumps directly past the next forward `[label selectBranch]`, bypassing the skip-recovery
 *   restoration block (`[charaSet]`/`[scene]`/`[bgm]`/`[maskin]` commands used only when
 *   resuming after a full-scene skip).
 * - **`name`**: Preserves the Master name and gender configured in Settings and jumps past
 *   the next forward `[label inputName]` (`JP/0100000011:L215`) if present, skipping the
 *   skip-recovery restoration block and continuing cleanly into the following dialogue.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000011:L201` (Part 1 Fuyuki Prologue — `[input name]`)
 * - `JP/0100000011:L1382` (Part 1 Fuyuki Prologue — `[input selectBranch]` -> `L1402 [label selectBranch]`)
 * - `JP/0200030010:L1097` (Part 1.5 Shimousa — `[input selectBranch]` -> `[label selectBranch]`)
 * - `JP/0300010910:L171` (Part 2 LB1 Anastasia — `[input selectBranch]` -> `L201 [label selectBranch]` before choice)
 * - `JP/0400030110:L83,L357` (Ordeal Call — two sequential `[input selectBranch]` -> `L97,L383 [label selectBranch]`)
 * - `JP/0400051740:L529` (Ordeal Call — `[input selectBranch skipStop "branchNotRouteSelect 4000517 4000574"]`)
 * - `JP/9404190110:L834` (Event — `[input selectBranchSkipTrueColor]` -> `[label selectBranch]`)
 */
export const inputCommand = registerCommand({
  name: 'input',
  description: 'Handles Master name prompt and skips skip-recovery blocks up to [label selectBranch].',
  inspectGap(args) {
    const parsed = parseInputArgs(args)
    if (!parsed) return null
    if (parsed.mode === 'name') {
      return {
        level: 'unimplemented',
        reason: 'Unimplemented: Master name prompt dialog skipped',
      }
    }
    if (parsed.skipStop) {
      return {
        level: 'unimplemented',
        reason: 'Unimplemented: skipStop condition is ignored and bypassed unconditionally',
      }
    }
    return null
  },
  execute(ctx, args, raw, line) {
    const parsed = parseInputArgs(args)
    if (!parsed) {
      ctx.recordGap(line, 'input', raw, `Unrecognized input mode: ${args[0] ?? '(missing)'}`)
      return
    }

    if (parsed.mode === 'name') {
      ctx.jumpToNextLabel('inputName')
      return
    }

    if (parsed.targetLabel) {
      const jumped = ctx.jumpToNextLabel(parsed.targetLabel)
      if (!jumped) {
        ctx.recordGap(
          line,
          'input',
          raw,
          `Missing forward [label ${parsed.targetLabel}]`,
        )
      }
    }
  },
})
