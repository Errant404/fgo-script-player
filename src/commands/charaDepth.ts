import { registerCommand } from '../core/registry.ts'

export type ParsedCharaDepthResult =
  | { ok: true; slot: string; depth: number }
  | { ok: false; reason: string }

/**
 * Parses `[charaDepth <slot> <depth>]` arguments.
 *
 * Accepts signed integer depths (negative, zero, or positive).
 */
export function parseCharaDepthArgs(args: string[]): ParsedCharaDepthResult {
  if (args.length < 2) {
    return { ok: false, reason: 'Missing required arguments (<slot> <depth>)' }
  }
  const slot = args[0]?.trim()
  const rawDepth = args[1]?.trim()
  if (!slot || !rawDepth) {
    return { ok: false, reason: 'Missing required arguments (<slot> <depth>)' }
  }

  const depth = Number(rawDepth)
  if (!Number.isFinite(depth)) {
    return { ok: false, reason: `Invalid depth "${rawDepth}"` }
  }

  return { ok: true, slot, depth }
}

/**
 * Command: `[charaDepth <slot> <depth>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 5,655 / 8,897 JP scripts (63.6%), 88,128 total occurrences
 *   (88,126 standalone lines + 2 inline occurrences inside dialogue lines:
 *   `JP/9150300180:L778` and `JP/9414721910:L484`).
 * - **Case**: Strictly exact case `charaDepth` across all 88,128 hits.
 * - **Arity**: Strictly 2 arguments (`[charaDepth <slot> <depth>]`) across all 88,128 hits.
 * - **Depth values**: 100% integer values ranging from `-1` (`JP/0100062710:L378`,
 *   `JP/9401530210:L780`) through `0` (`1,191` hits, e.g. `JP/0100000011:L771`) up to `50`
 *   (`JP/0400070740:L683`). Higher depth values render in front of lower depth values.
 *
 * ## Semantics
 * - Updates `state.characters[slot].depth` and syncs the slot's `zIndex` on `PixiStage`
 *   immediately when the character sprite is already on stage, or stores it for subsequent
 *   `[charaFadein]` display.
 * - Composes cleanly with `[charaTalk]` z-order promotion: under `[charaTalk depthOn]`
 *   (default), active speaking slots receive `depth + 1000` without mutating their stored
 *   base `depth`; under `[charaTalk depthOff]` or `[charaTalk off]`, sprites sort strictly
 *   by their explicit `depth`.
 * - Unknown/unregistered slot keys record a non-fatal gap without crashing.
 * - Never triggers texture fetches; rollback/seek replays deterministically to restore exact z-order.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000011:L771` (Part 1 Fuyuki — `[charaDepth B 0]`, first appearance in FGO)
 * - `JP/0100000310:L236` (Part 1 Fuyuki — `[charaDepth A 12]` high foreground priority)
 * - `JP/0100062710:L378` (Part 1 Camelot — `[charaDepth E -1]` negative depth behind `0`)
 * - `JP/0200010810:L330` (Part 1.5 Shinjuku — `[charaDepth E 1]` overlapping staging)
 * - `JP/0300000210:L226` (Part 2 Prologue — `[charaDepth E 10]` multi-slot layering)
 * - `JP/0400000110:L547` (Ordeal Call Prologue — `[charaDepth F 5]` multi-character group)
 * - `JP/9400050741:L230` (Event — `[charaDepth A 4]` layered character entrance)
 */
export const charaDepthCommand = registerCommand({
  name: 'charaDepth',
  description: 'Sets the explicit base z-order depth of a character slot.',
  execute(ctx, args, raw, line) {
    const parsed = parseCharaDepthArgs(args)
    if (!parsed.ok) {
      ctx.recordGap(line, 'charaDepth', raw, parsed.reason)
      return
    }

    const existing = ctx.getState().characters[parsed.slot]
    if (!existing) {
      ctx.recordGap(
        line,
        'charaDepth',
        raw,
        `Unknown character slot "${parsed.slot}"`,
      )
      return
    }

    ctx.setCharacterSlot(parsed.slot, {
      ...existing,
      depth: parsed.depth,
    })
    ctx.stage?.setCharacterDepth?.(parsed.slot, parsed.depth)
  },
})
