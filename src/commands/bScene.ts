import { registerCommand } from '../core/registry.ts'
import type { CommandContext } from '../core/types.ts'
import { sceneCommand } from './scene.ts'

export interface BranchSceneEntry {
  bgId: string
  /** Quest ID required for this branch, or `null` for the trailing fallback background. */
  questId: string | null
}

/**
 * Parses `[bScene <bgId>：<questId>,<bgId>：<questId>,...,<fallbackBgId>]` entries.
 * Supports both fullwidth `：` (`U+FF1A`, 100% of JP corpus) and ASCII `:`.
 */
export function parseBranchSceneEntries(rawList: string): BranchSceneEntry[] {
  const entries: BranchSceneEntry[] = []
  for (const part of rawList.split(',')) {
    const trimmed = part.trim()
    if (!trimmed) continue
    const sepMatch = trimmed.match(/[:：]/)
    if (sepMatch && sepMatch.index !== undefined) {
      const bgId = trimmed.slice(0, sepMatch.index).trim()
      const questId = trimmed.slice(sepMatch.index + 1).trim()
      if (bgId) {
        entries.push({ bgId, questId: questId || null })
      }
    } else {
      entries.push({ bgId: trimmed, questId: null })
    }
  }
  return entries
}

/**
 * Resolves the active background ID from a `[bScene]` branch list using
 * `ctx.isQuestCleared(questId)` in left-to-right priority order, falling back
 * to the first unconditional entry (or the last entry if none is unconditional).
 */
export function selectBranchSceneBgId(
  ctx: Pick<CommandContext, 'isQuestCleared'>,
  entries: BranchSceneEntry[],
): string | null {
  if (entries.length === 0) return null
  for (const entry of entries) {
    if (entry.questId === null) {
      return entry.bgId
    }
    if (ctx.isQuestCleared?.(entry.questId) ?? false) {
      return entry.bgId
    }
  }
  return entries[entries.length - 1].bgId
}

/**
 * Command: `[bScene <bgId>：<questId>,...,<fallbackBgId> [durationSec]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 11 / 8,897 JP scripts (0.1%), 28 total occurrences
 *   (100% standalone, 0 inline, 100% exact camelCase `bScene`, 100% 1-arg)
 *   across `91*` (4 hits) and `94*` (24 hits).
 * - **Syntax**: Comma-separated list of `<bgId>：<questId>` pairs (fullwidth colon
 *   `：` U+FF1A) evaluated in left-to-right priority order against quest-clear state
 *   (e.g. Part 2 Finale `05000000` -> Storm Border `94064915`/`3001101` -> Wandering
 *   Sea `3000303` -> Part 1 Chaldea fallback), terminating with an unconditional
 *   fallback `<bgId>`.
 * - **Semantics**: Resolves the first matching `<bgId>` via `ctx.isQuestCleared`
 *   and delegates directly to `[scene]`, preserving strict texture readiness,
 *   GPU crossfade, `'scene'` wait handle, and deterministic `prevStep()` rollback
 *   when `defaultQuestCleared` or `questClearOverrides` change.
 *
 * ## Classic Real JP Script Examples
 * - `JP/9120530210:L259` (`[bScene 106000：05000000,157900：94064915,157900：3001101,105800：3000303,106000]` — Interlude)
 * - `JP/9408692110:L30` (`[bScene 158100：94064915,158100：3001101,105900：3000303,105900]` — Event)
 * - `JP/9409330010:L141` (`[bScene 203800：94064915,203800：3001101,104200：3000303,105500]` — Event)
 * - `JP/9413660010:L85` (`[bScene 157900：94064915,157900：3001101,105800]` — Event)
 */
export const bSceneCommand = registerCommand({
  name: 'bScene',
  description:
    'Selects a quest-clear-branched background ID and delegates directly to [scene].',
  async execute(ctx, args, raw, line) {
    const rawList = args[0]?.trim()
    if (!rawList) {
      ctx.recordGap(
        line,
        'bScene',
        raw,
        'Missing branch-scene specification argument for [bScene]',
      )
      return
    }

    const entries = parseBranchSceneEntries(rawList)
    const bgId = selectBranchSceneBgId(ctx, entries)
    if (!bgId) {
      ctx.recordGap(line, 'bScene', raw, `Invalid [bScene] specification: ${rawList}`)
      return
    }

    await sceneCommand.execute(ctx, [bgId, ...args.slice(1)], raw, line)
  },
})

/**
 * Command: `[useSimpleMeshFigure <charaGraphIdsCsv>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 5 / 8,897 JP scripts (0.06%), 5 total occurrences
 *   (100% standalone, 0 inline, 100% exact camelCase, 100% 1-arg comma-separated
 *   list of `charaGraphId`s) across `04*` (1 hit) and `94*` (4 hits).
 * - **Semantics**: Unity sprite-mesh hint instructing the native client to render
 *   listed CharaFigure textures on a simple quad mesh rather than a tight polygon
 *   mesh. PixiJS v8 `Sprite` already renders all figures on a simple quad mesh, so
 *   this command is a clean explicit no-op.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0400051911:L15` (`[useSimpleMeshFigure 1009000,1098321800]` — Ordeal Call IV)
 * - `JP/9410121011:L7` (`[useSimpleMeshFigure 1098239320,1098304300]` — Event)
 * - `JP/9413890540:L9` (`[useSimpleMeshFigure 28009001,1098313230]` — Event)
 */
export const useSimpleMeshFigureCommand = registerCommand({
  name: 'useSimpleMeshFigure',
  description:
    'Unity quad-mesh rendering hint for CharaFigure sprites (explicit no-op on PixiJS v8).',
  execute() {
    // PixiJS v8 Sprites already render on simple quad meshes; no stage mutation required.
  },
})
