import { registerCommand } from '../core/registry.ts'
import type { CommandContext } from '../core/types.ts'
import { parseNonNegativeInt } from './utils/parseArgs.ts'

export interface ParsedBranchRouteSelectArgs {
  label: string
  questId: string
  routeId: string
}

export interface ParsedBranchRouteSelectCountArgs {
  label: string
  count: number
  operator: 'EQUAL' | 'ABOVE' | 'BELOW' | 'NOT_EQUAL'
  questIds: string[]
  routeIds: string[]
}

export interface ParsedRevivalBranchArgs {
  normalLabel: string
  revivalLabel: string
}

/**
 * Parses `[branchRouteSelect <label> <questId> <routeId>]` and
 * `[branchNotRouteSelect <label> <questId> <routeId>]` (100% 3-arg in JP corpus).
 */
export function parseBranchRouteSelectArgs(
  args: string[],
): ParsedBranchRouteSelectArgs | null {
  if (args.length < 3) return null
  const label = args[0]?.trim()
  const questId = args[1]?.trim()
  const routeId = args[2]?.trim()
  if (!label || !questId || !routeId) return null
  return { label, questId, routeId }
}

/**
 * Parses `[branchRouteSelectCount <label> <count> <operator> <questIdsCsv> <routeIdsCsv>]`
 * (100% 5-arg in JP corpus; operators `EQUAL` x15, `ABOVE` x17).
 */
export function parseBranchRouteSelectCountArgs(
  args: string[],
): ParsedBranchRouteSelectCountArgs | null {
  if (args.length < 5) return null
  const label = args[0]?.trim()
  const count = parseNonNegativeInt(args[1])
  const rawOp = (args[2] ?? '').trim().toUpperCase()
  const questIds = (args[3] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const routeIds = (args[4] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)

  if (!label || count === null || questIds.length === 0 || routeIds.length === 0) {
    return null
  }
  if (
    rawOp !== 'EQUAL' &&
    rawOp !== 'ABOVE' &&
    rawOp !== 'BELOW' &&
    rawOp !== 'NOT_EQUAL'
  ) {
    return null
  }
  return { label, count, operator: rawOp, questIds, routeIds }
}

/**
 * Parses `[revivalBranch <normalLabel> <revivalLabel>]` (100% 2-arg in JP corpus).
 */
export function parseRevivalBranchArgs(
  args: string[],
): ParsedRevivalBranchArgs | null {
  if (args.length < 2) return null
  const normalLabel = args[0]?.trim()
  const revivalLabel = args[1]?.trim()
  if (!normalLabel || !revivalLabel) return null
  return { normalLabel, revivalLabel }
}

function jumpOrRecordGap(
  ctx: CommandContext,
  line: number,
  commandName: string,
  raw: string,
  label: string,
): void {
  const jumped = ctx.jumpToNextLabel(label)
  if (!jumped) {
    ctx.recordGap(line, commandName, raw, `Target label "${label}" not found`)
  }
}

function executeBranchRouteSelect(
  ctx: CommandContext,
  args: string[],
  raw: string,
  line: number,
  commandName: 'branchRouteSelect' | 'branchNotRouteSelect',
  negate: boolean,
): void {
  const parsed = parseBranchRouteSelectArgs(args)
  if (!parsed) {
    ctx.recordGap(
      line,
      commandName,
      raw,
      `Expected 3 arguments (<label> <questId> <routeId>) for [${commandName}]: ${raw}`,
    )
    return
  }

  const selected = ctx.isRouteSelected
    ? ctx.isRouteSelected(parsed.questId, parsed.routeId)
    : false
  const shouldJump = negate ? !selected : selected
  if (!shouldJump) return

  jumpOrRecordGap(ctx, line, commandName, raw, parsed.label)
}

/**
 * Command: `[branchRouteSelect <label> <questId> <routeId>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 65 / 8,897 JP scripts (0.7%), 100 total occurrences
 *   (100% standalone, 0 inline, 100% exact case `branchRouteSelect`, 100% 3-arg)
 *   across all 5 eras (`03*` x5, `04*` x8, `05*` x5, `91*` x1, `94*` x81).
 *
 * ## Semantics
 * Jumps to `[label <label>]` when `(questId, routeId)` is marked selected in the
 * active runtime route-selection state (`ctx.isRouteSelected(questId, routeId)`,
 * defaulting to `false` and configurable via `runtime.setRouteSelected` /
 * `runtime.setDefaultRouteSelected`). Leading zeros on `questId` are normalized
 * (e.g. `03001204` matches `3001204`).
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300091720:L1180` (`[branchRouteSelect select_answer_01 3000810 5000]` — Part 2 LB6, first appearance)
 * - `JP/0300131140:L13` (`[branchRouteSelect skill_activated 03001311 1000]` — Part 2 LB7)
 * - `JP/0400031010` — Ordeal Call II route branch
 * - `JP/0500010530` — Part 2 Finale route branch
 */
export const branchRouteSelectCommand = registerCommand({
  name: 'branchRouteSelect',
  description:
    'Conditionally jumps to <label> when the specified quest route choice (questId, routeId) was selected.',
  execute(ctx, args, raw, line) {
    executeBranchRouteSelect(ctx, args, raw, line, 'branchRouteSelect', false)
  },
})

/**
 * Command: `[branchNotRouteSelect <label> <questId> <routeId>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 46 / 8,897 JP scripts (0.5%), 54 total occurrences
 *   (100% standalone, 0 inline, 100% exact case `branchNotRouteSelect`, 100% 3-arg)
 *   across all 5 eras (`03*` x5, `04*` x6, `05*` x3, `91*` x1, `94*` x39).
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300091720:L1181` (`[branchNotRouteSelect select_answer_02 3000810 5000]` — Part 2 LB6, first appearance)
 * - `JP/0300131140:L15` (`[branchNotRouteSelect skill_not_activate 03001311 1000]` — Part 2 LB7)
 */
export const branchNotRouteSelectCommand = registerCommand({
  name: 'branchNotRouteSelect',
  description:
    'Conditionally jumps to <label> when the specified quest route choice (questId, routeId) was NOT selected.',
  execute(ctx, args, raw, line) {
    executeBranchRouteSelect(ctx, args, raw, line, 'branchNotRouteSelect', true)
  },
})

/**
 * Command: `[branchRouteSelectCount <label> <count> <operator> <questIdsCsv> <routeIdsCsv>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 10 / 8,897 JP scripts (0.1%), 32 total occurrences
 *   (100% standalone, 0 inline, 100% exact case `branchRouteSelectCount`, 100% 5-arg)
 *   across 3 eras (`03*` x16, `05*` x6, `94*` x10).
 * - **Operators**: `EQUAL` (15 hits, `matched === count`) and `ABOVE` (17 hits,
 *   `matched >= count`, matching FGO `CondType.Kind.ABOVE`).
 *
 * ## Classic Real JP Script Examples
 * - `JP/0300100790:L2214` (`[branchRouteSelectCount truthflag1 2 EQUAL 3000910,3000919 2030,2060]` — Part 2 LB6.5, first appearance)
 * - `JP/0300100790:L2218` (`[branchRouteSelectCount FLAG_ON1 3 ABOVE 3000902,... 2000,...]` — Part 2 LB6.5)
 */
export const branchRouteSelectCountCommand = registerCommand({
  name: 'branchRouteSelectCount',
  description:
    'Counts selected (questId, routeId) pairs and jumps to <label> when the count satisfies <operator> <count>.',
  execute(ctx, args, raw, line) {
    const parsed = parseBranchRouteSelectCountArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'branchRouteSelectCount',
        raw,
        `Invalid arguments for [branchRouteSelectCount]: ${raw}`,
      )
      return
    }

    const pairCount = Math.max(parsed.questIds.length, parsed.routeIds.length)
    let matched = 0
    for (let i = 0; i < pairCount; i++) {
      const qId = parsed.questIds[i] ?? parsed.questIds[0]
      const rId = parsed.routeIds[i] ?? parsed.routeIds[0]
      const selected = ctx.isRouteSelected
        ? ctx.isRouteSelected(qId, rId)
        : false
      if (selected) matched += 1
    }

    let shouldJump = false
    switch (parsed.operator) {
      case 'EQUAL':
        shouldJump = matched === parsed.count
        break
      case 'ABOVE':
        shouldJump = matched >= parsed.count
        break
      case 'BELOW':
        shouldJump = matched <= parsed.count
        break
      case 'NOT_EQUAL':
        shouldJump = matched !== parsed.count
        break
    }

    if (!shouldJump) return
    jumpOrRecordGap(ctx, line, 'branchRouteSelectCount', raw, parsed.label)
  },
})

/**
 * Command: `[revivalBranch <normalLabel> <revivalLabel>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 67 / 8,897 JP scripts (0.8%), 67 total occurrences
 *   (100% standalone, 0 inline, 100% exact case `revivalBranch`, 100% 2-arg)
 *   in `94*` Event scripts.
 *
 * ## Semantics
 * Jumps to `[label <revivalLabel>]` when rerun/revival event mode is active
 * (`ctx.isRevivalEvent?.() ?? false`, configurable via `runtime.setRevivalEvent`),
 * otherwise jumps to `[label <normalLabel>]`.
 *
 * ## Classic Real JP Script Examples
 * - `JP/9402490111:L499` (`[revivalBranch lblNormal lblRevival]` — Event, first appearance)
 * - `JP/9402490210:L359` (`[revivalBranch lblNormal lblRevival]` — Event)
 */
export const revivalBranchCommand = registerCommand({
  name: 'revivalBranch',
  description:
    'Jumps to <normalLabel> for original event playback or <revivalLabel> when revival/rerun mode is enabled.',
  execute(ctx, args, raw, line) {
    const parsed = parseRevivalBranchArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'revivalBranch',
        raw,
        `Expected 2 arguments (<normalLabel> <revivalLabel>) for [revivalBranch]: ${raw}`,
      )
      return
    }

    const isRevival = ctx.isRevivalEvent ? ctx.isRevivalEvent() : false
    const targetLabel = isRevival ? parsed.revivalLabel : parsed.normalLabel
    jumpOrRecordGap(ctx, line, 'revivalBranch', raw, targetLabel)
  },
})
