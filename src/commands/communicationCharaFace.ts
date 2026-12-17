import { registerCommand } from '../core/registry.ts'

export interface ParsedCommunicationCharaFaceArgs {
  face: number
}

const NON_NEGATIVE_INT_RE = /^\d+$/

/**
 * Parses `[communicationCharaFace <faceId>]` arguments.
 *
 * Returns `null` when `<faceId>` is missing or not a non-negative integer.
 */
export function parseCommunicationCharaFaceArgs(
  args: string[],
): ParsedCommunicationCharaFaceArgs | null {
  const rawFace = args[0]?.trim()
  if (!rawFace || !NON_NEGATIVE_INT_RE.test(rawFace)) {
    return null
  }
  const face = Number.parseInt(rawFace, 10)
  if (!Number.isSafeInteger(face) || face < 0) {
    return null
  }
  return { face }
}

/**
 * Command: `[communicationCharaFace <faceId>]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 310 / 8,897 JP scripts (3.5%), 878 total occurrences
 *   (861 standalone + 17 inline inside dialogue lines; 100% lowercase
 *   `communicationCharaFace`; 100% 1-argument form).
 * - **Eras**: Part 1 (`01*`: 148 scripts), Interludes (`91*`: 98 scripts),
 *   Events (`94*`: 64 scripts).
 * - **`<faceId>` (`arg0`)**: Strictly non-negative integers in 100% of hits:
 *   `0`..`10` (`5` x230, `0` x221, `2` x117, `3` x111, `4` x100, `1` x87,
 *   `8` x3, `10` x3, `7` x2, `6` x1, `9` x1), plus 2 rare script typos passing
 *   Dr. Roman's `charaGraphId` (`98003003`, e.g. `JP/0100010421:L84`).
 * - **Inline occurrences**: 17 hits embedded mid-dialogue to switch the active
 *   hologram expression between clauses (e.g. `JP/0100050210:L387`,
 *   `JP/0100060620:L167`, `JP/0100070130:L66`, `JP/9140090210:L38`,
 *   `JP/9400640210:L528`).
 *
 * ## Semantics
 * - Updates the 0-indexed facial expression of the active communication hologram
 *   on `PixiStage` via `stage.setCommunicationCharaFace(face)`, recompositing
 *   the top 4:3 body + expression cutout into its `RenderTexture` while
 *   preserving position, tint, scanlines, and opening tween state.
 * - Calling `[communicationCharaFace]` when no hologram is active (for example
 *   after `[communicationCharaClear]` or alongside an unmounted loop) is a safe
 *   no-op and does not record a gap.
 * - Out-of-range face indices (such as the `98003003` script typo) safely fall
 *   back to the base expression inside `CommunicationLayer.composeTexture`.
 * - Deterministic seek and rollback replay `[communicationChara]` and
 *   `[communicationCharaFace]` in order, restoring the exact historical face.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000111:L73` — `[communicationCharaFace 4]` (Part 1 Fuyuki, Dr. Roman)
 * - `JP/0100050210:L387` — inline `[communicationCharaFace 4]` mid-dialogue (Part 1 America)
 * - `JP/0100060620:L167` — inline `[communicationCharaFace 2]` mid-dialogue (Part 1 Camelot)
 * - `JP/0100010421:L84` — `[communicationCharaFace 98003003]` (Part 1 Orleans script typo)
 * - `JP/9110010110:L38` — `[communicationCharaFace 0]` (Interlude)
 * - `JP/9400050111:L43` — `[communicationCharaFace 4]` (Event)
 */
export const communicationCharaFaceCommand = registerCommand({
  name: 'communicationCharaFace',
  description:
    'Switches the 0-indexed facial expression of the active hologram communication portrait.',
  execute(ctx, args, raw, line) {
    const parsed = parseCommunicationCharaFaceArgs(args)
    if (!parsed) {
      ctx.recordGap(
        line,
        'communicationCharaFace',
        raw,
        'Expected 1 argument: <non-negative integer faceId>',
      )
      return
    }

    ctx.stage?.setCommunicationCharaFace?.(parsed.face)
  },
})
