import { registerCommand } from '../core/registry.ts'

export interface ParsedBranchQuestArgs {
  label: string
  questId: string
  phase?: number
}

/**
 * Parses `[branchQuestClear <label> <questId> [phase]]` and
 * `[branchQuestNotClear <label> <questId> [phase]]` arguments.
 *
 * Returns `null` when fewer than 2 arguments (`label`, `questId`) are provided.
 */
export function parseBranchQuestArgs(
  args: string[],
): ParsedBranchQuestArgs | null {
  if (args.length < 2) {
    return null
  }
  const label = args[0]?.trim()
  const questId = args[1]?.trim()
  if (!label || !questId) {
    return null
  }

  let phase: number | undefined
  if (args[2] !== undefined) {
    const parsedPhase = Number.parseInt(args[2].trim(), 10)
    if (Number.isFinite(parsedPhase) && parsedPhase >= 0) {
      phase = parsedPhase
    }
  }

  return { label, questId, phase }
}

/**
 * Command: `[branchQuestClear]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 282 / 8,897 JP scripts (3.2%), 994 total occurrences
 *   across 5 eras (`03*`: 4, `04*`: 15, `05*`: 1, `91*`: 51, `94*`: 211).
 * - **Placement**: 100% standalone (994 / 994), 100% exact case `branchQuestClear`.
 * - **Arities**:
 *   - 2-arg `[branchQuestClear <label> <questId>]`: 993 hits (e.g. `JP/0300051920:L1232`).
 *   - 3-arg `[branchQuestClear <label> <questId> <phase>]`: 1 hit
 *     (`JP/0300051431:L414` `[branchQuestClear ep1_5_user 02000309 4]`).
 *
 * ## Semantics
 * Jumps to `[label <label>]` when `<questId>` is cleared in the active runtime
 * quest-clear state (`ctx.isQuestCleared(questId, phase)`, defaulting to `true`
 * for Material/Story Viewer playback and configurable via `setDefaultQuestCleared`
 * / `setQuestCleared`). Falls through when not cleared.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300051431:L414` (`[branchQuestClear ep1_5_user 02000309 4]` — Part 2 LB5, first appearance)
 * - `JP/0300130250:L872` (`[branchQuestClear lblClear 2000216]` — Part 2 LB7)
 * - `JP/0400010110` — Ordeal Call quest-clear branch
 * - `JP/9110360120` — Interlude quest-clear branch
 * - `JP/9402752310` — Event quest-clear branch
 */
export const branchQuestClearCommand = registerCommand({
  name: 'branchQuestClear',
  description:
    'Conditionally jumps to <label> if <questId> is marked cleared.',
  execute(ctx, args, raw, line) {
    const parsed = parseBranchQuestArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'branchQuestClear',
        raw,
        'Expected 2-3 arguments: <label> <questId> [phase]',
      )
      return
    }

    const cleared = ctx.isQuestCleared
      ? ctx.isQuestCleared(parsed.questId, parsed.phase)
      : true
    if (!cleared) {
      return
    }

    const jumped = ctx.jumpToNextLabel(parsed.label)
    if (!jumped) {
      ctx.recordGap(
        line,
        'branchQuestClear',
        raw,
        `Target label "${parsed.label}" not found`,
      )
    }
  },
})

/**
 * Command: `[branchQuestNotClear]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 360 / 8,897 JP scripts (4.0%), 744 total occurrences
 *   across 4 eras (`03*`: 10, `04*`: 6, `91*`: 61, `94*`: 283).
 * - **Placement**: 100% standalone (744 / 744), 100% exact case `branchQuestNotClear`.
 * - **Arities**:
 *   - 2-arg `[branchQuestNotClear <label> <questId>]`: 704 hits.
 *   - 3-arg `[branchQuestNotClear <label> <questId> <phase>]`: 40 hits
 *     (e.g. `JP/0300051431:L415`, `JP/9110360120:L25`, `JP/9404300110:L11`).
 *
 * ## Semantics
 * Jumps to `[label <label>]` when `<questId>` is NOT cleared in the active runtime
 * quest-clear state (`!ctx.isQuestCleared(questId, phase)`). Falls through when cleared.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300051431:L415` (`[branchQuestNotClear ep1_5nc_user 02000309 4]` — Part 2 LB5, first appearance)
 * - `JP/9110360120:L25` (`[branchQuestNotClear lblNotClear1 91402801 1]` — Interlude)
 * - `JP/9404300110:L11` (`[branchQuestNotClear lblNotClear 3000320 4]` — Event)
 */
export const branchQuestNotClearCommand = registerCommand({
  name: 'branchQuestNotClear',
  description:
    'Conditionally jumps to <label> if <questId> is NOT marked cleared.',
  execute(ctx, args, raw, line) {
    const parsed = parseBranchQuestArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'branchQuestNotClear',
        raw,
        'Expected 2-3 arguments: <label> <questId> [phase]',
      )
      return
    }

    const cleared = ctx.isQuestCleared
      ? ctx.isQuestCleared(parsed.questId, parsed.phase)
      : true
    if (cleared) {
      return
    }

    const jumped = ctx.jumpToNextLabel(parsed.label)
    if (!jumped) {
      ctx.recordGap(
        line,
        'branchQuestNotClear',
        raw,
        `Target label "${parsed.label}" not found`,
      )
    }
  },
})
