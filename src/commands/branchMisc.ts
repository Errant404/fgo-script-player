import { registerCommand } from '../core/registry.ts'
import { parseNonNegativeInt } from './utils/parseArgs.ts'

export type SelectionUseGender = 'masterMale' | 'masterFemale'
export type GrandSvtComparison = 'ABOVE' | 'BELOW' | 'EQUAL'

export interface ParsedSelectionUseArgs {
  condition: SelectionUseGender
}

export interface ParsedBranchNotHaveSvtEquipArgs {
  label: string
  svtEquipId: string
}

export interface ParsedBranchSetGrandSvtCountArgs {
  label: string
  count: number
  comparison: GrandSvtComparison
}

const VALID_COMPARISONS = new Set<GrandSvtComparison>([
  'ABOVE',
  'BELOW',
  'EQUAL',
])

/**
 * Parses `[selectionUse <masterMale|masterFemale>]`.
 */
export function parseSelectionUseArgs(
  args: string[],
): ParsedSelectionUseArgs | null {
  const cond = args[0]?.trim()
  if (cond === 'masterMale' || cond === 'masterFemale') {
    return { condition: cond }
  }
  return null
}

/**
 * Parses `[branchNotHaveSvtEquip <label> <svtEquipId>]`.
 */
export function parseBranchNotHaveSvtEquipArgs(
  args: string[],
): ParsedBranchNotHaveSvtEquipArgs | null {
  if (args.length < 2) return null
  const label = args[0]?.trim()
  const svtEquipId = args[1]?.trim()
  if (!label || !svtEquipId) return null
  return { label, svtEquipId }
}

/**
 * Parses `[branchSetGrandSvtCount <label> <count> <ABOVE|BELOW|EQUAL>]`.
 */
export function parseBranchSetGrandSvtCountArgs(
  args: string[],
): ParsedBranchSetGrandSvtCountArgs | null {
  if (args.length < 3) return null
  const label = args[0]?.trim()
  const count = parseNonNegativeInt(args[1])
  const comp = args[2]?.trim().toUpperCase() as GrandSvtComparison
  if (!label || count === null || !VALID_COMPARISONS.has(comp)) {
    return null
  }
  return { label, count, comparison: comp }
}

/**
 * Command: `[selectionUse <masterMale|masterFemale>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 27 / 8,897 JP scripts (0.3%), 51 total occurrences
 *   (100% standalone, 0 inline, 100% exact camelCase, 100% 1-arg across 5 eras:
 *   `01*` x4, `02*` x12, `03*` x14, `91*` x2, `94*` x19; `masterMale` x26,
 *   `masterFemale` x25).
 *
 * ## Semantics
 * Gates the immediately following `？1：... ？！` selection block by `ctx.masterGender`:
 * when the gender does not match, advances `pc` past the closing `？！` line via
 * `ctx.skipNextSelectionBlock()` so opposite-gender choice branches and their
 * side effects (`[flag]`, `[charaEffect]`) do not execute.
 */
export const selectionUseCommand = registerCommand({
  name: 'selectionUse',
  description:
    'Gates the immediately following choice block by Master gender (masterMale / masterFemale).',
  execute(ctx, args, raw, line) {
    const parsed = parseSelectionUseArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'selectionUse',
        raw,
        `Expected [selectionUse masterMale|masterFemale]: ${raw}`,
      )
      return
    }
    const matches =
      (parsed.condition === 'masterMale' && ctx.masterGender === 'male') ||
      (parsed.condition === 'masterFemale' && ctx.masterGender === 'female')
    if (!matches) {
      ctx.skipNextSelectionBlock?.()
    }
  },
})

/**
 * Command: `[branchNotHaveSvtEquip <label> <svtEquipId>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 6 / 8,897 JP scripts, 7 total occurrences (100% standalone,
 *   0 inline, 100% exact camelCase, 100% 2-arg across `91*` x4, `94*` x3;
 *   first seen `JP/9130350141:L373`).
 *
 * ## Semantics
 * Jumps to `[label <label>]` when `!ctx.hasSvtEquip(svtEquipId)` (player does
 * not own Craft Essence `<svtEquipId>`), otherwise falls through.
 */
export const branchNotHaveSvtEquipCommand = registerCommand({
  name: 'branchNotHaveSvtEquip',
  description:
    'Conditionally jumps to <label> when the player does not own Craft Essence <svtEquipId>.',
  execute(ctx, args, raw, line) {
    const parsed = parseBranchNotHaveSvtEquipArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'branchNotHaveSvtEquip',
        raw,
        `Expected [branchNotHaveSvtEquip <label> <svtEquipId>]: ${raw}`,
      )
      return
    }
    const owned = ctx.hasSvtEquip?.(parsed.svtEquipId) ?? true
    if (!owned) {
      const jumped = ctx.jumpToNextLabel(parsed.label)
      if (!jumped) {
        ctx.recordGap(
          line,
          'branchNotHaveSvtEquip',
          raw,
          `Unresolved jump label "${parsed.label}"`,
        )
      }
    }
  },
})

/**
 * Command: `[branchSetGrandSvtCount <label> <count> <ABOVE|BELOW|EQUAL>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 2 / 8,897 JP scripts, 2 total occurrences (100% standalone,
 *   0 inline, 100% exact camelCase, 100% 3-arg in `04*`:
 *   `JP/0400070620:L498` and `JP/0400070640:L93`, both `lblSetGrandSvt 1 ABOVE`).
 *
 * ## Semantics
 * Compares `ctx.getGrandSvtCount()` against `<count>` (`ABOVE` -> `>=`,
 * `BELOW` -> `<=`, `EQUAL` -> `===`) and jumps to `[label <label>]` when true.
 */
export const branchSetGrandSvtCountCommand = registerCommand({
  name: 'branchSetGrandSvtCount',
  description:
    'Conditionally jumps to <label> based on the configured Grand Servant count.',
  execute(ctx, args, raw, line) {
    const parsed = parseBranchSetGrandSvtCountArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'branchSetGrandSvtCount',
        raw,
        `Expected [branchSetGrandSvtCount <label> <count> <ABOVE|BELOW|EQUAL>]: ${raw}`,
      )
      return
    }
    const current = ctx.getGrandSvtCount?.() ?? 1
    const matched =
      parsed.comparison === 'ABOVE'
        ? current >= parsed.count
        : parsed.comparison === 'BELOW'
          ? current <= parsed.count
          : current === parsed.count
    if (matched) {
      const jumped = ctx.jumpToNextLabel(parsed.label)
      if (!jumped) {
        ctx.recordGap(
          line,
          'branchSetGrandSvtCount',
          raw,
          `Unresolved jump label "${parsed.label}"`,
        )
      }
    }
  },
})
